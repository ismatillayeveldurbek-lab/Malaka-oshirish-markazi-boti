"""Telegram Mini App: HTTP server (aiohttp) + JSON API.

Bot jarayonining o'zida ishlaydi va main.py dagi tayyor funksiyalardan
(ovoz saqlash, natijalar, shikoyatlar, eksport) foydalanadi.  Har bir API
so'rovi Telegram yuborgan ``initData`` imzosi bilan tekshiriladi, shuning
uchun foydalanuvchi ID sini soxtalashtirib bo'lmaydi.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import time
from types import ModuleType
from typing import Optional
from urllib.parse import parse_qsl

from aiohttp import web

WEBAPP_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "webapp")
INIT_DATA_MAX_AGE = int(os.getenv("WEBAPP_INIT_DATA_MAX_AGE", str(24 * 3600)))
COMPLAINT_TYPES = ("teacher_complaint", "suggestion")
EXPORT_KINDS = {
    "scores": "export_scores_to_excel",
    "teacher_ratings": "export_teacher_ratings_to_excel",
    "users": "export_users_to_excel",
    "teacher_complaints": ("export_complaints_filtered_to_excel", "teacher_complaint"),
    "suggestions": ("export_complaints_filtered_to_excel", "suggestion"),
    "complaints_docx": "export_complaints_to_docx",
    "backup": "create_backup_zip",
}

core: ModuleType  # main.py moduli (create_web_app ichida o'rnatiladi)
_export_busy: set[int] = set()


# =========================
# AUTH
# =========================
def validate_init_data(init_data: str, bot_token: str, max_age: int = INIT_DATA_MAX_AGE) -> Optional[dict]:
    """Telegram WebApp initData imzosini tekshiradi va user obyektini qaytaradi."""
    if not init_data:
        return None
    try:
        pairs = dict(parse_qsl(init_data, keep_blank_values=True, strict_parsing=True))
    except ValueError:
        return None
    received_hash = pairs.pop("hash", "")
    if not received_hash:
        return None
    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(pairs.items()))
    secret_key = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
    calculated = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(calculated, received_hash):
        return None
    try:
        auth_date = int(pairs.get("auth_date", "0"))
    except ValueError:
        return None
    if max_age and time.time() - auth_date > max_age:
        return None
    try:
        user = json.loads(pairs.get("user", "{}"))
    except json.JSONDecodeError:
        return None
    if not isinstance(user, dict) or not isinstance(user.get("id"), int):
        return None
    return user


def _user_from_request(request: web.Request) -> dict:
    header = request.headers.get("Authorization", "")
    init_data = header[4:] if header.startswith("tma ") else ""
    user = validate_init_data(init_data, core.BOT_TOKEN)
    if user is None:
        raise ApiError(401, "unauthorized", "Ilovani Telegram ichidan qayta oching.")
    return user


def _full_name(user: dict) -> str:
    name = " ".join(p for p in (user.get("first_name"), user.get("last_name")) if p).strip()
    return name or "Noma'lum"


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str = ""):
        super().__init__(message or code)
        self.status = status
        self.code = code
        self.message = message or code


def ok(data: Optional[dict] = None) -> web.Response:
    payload = {"ok": True}
    if data:
        payload.update(data)
    return web.json_response(payload, dumps=lambda o: json.dumps(o, ensure_ascii=False, default=str))


async def _json_body(request: web.Request) -> dict:
    try:
        body = await request.json()
    except Exception:
        raise ApiError(400, "bad_request", "Noto'g'ri so'rov.")
    if not isinstance(body, dict):
        raise ApiError(400, "bad_request", "Noto'g'ri so'rov.")
    return body


def _run(func, *args, **kwargs):
    return asyncio.to_thread(func, *args, **kwargs)


@web.middleware
async def error_middleware(request: web.Request, handler):
    try:
        return await handler(request)
    except ApiError as e:
        return web.json_response({"ok": False, "error": e.code, "message": e.message}, status=e.status)
    except web.HTTPException:
        raise
    except Exception:
        logging.exception("WebApp API xatosi: %s %s", request.method, request.path)
        return web.json_response(
            {"ok": False, "error": "server_error", "message": "Serverda xatolik. Birozdan so'ng urinib ko'ring."},
            status=500,
        )


def require_admin(user: dict) -> int:
    uid = user["id"]
    if not core.is_admin(uid):
        raise ApiError(403, "forbidden", "Bu bo'lim faqat adminlar uchun.")
    return uid


# =========================
# DATA BUILDERS (sync, worker thread ichida chaqiriladi)
# =========================
def _subjects_payload() -> list[dict]:
    subjects = core.get_subjects_from_db()
    result = []
    for skey, sdata in subjects.items():
        counts = sdata.get("student_counts", {})
        result.append({
            "key": skey,
            "name": sdata.get("name", skey),
            "teachers": [
                {"key": tkey, "name": tname, "students": int(counts.get(tkey, 0) or 0)}
                for tkey, tname in sdata.get("teachers", {}).items()
            ],
        })
    return result


def _score_key(subject_key: str, teacher_key: str) -> str:
    return f"{subject_key}/{teacher_key}"


def _channel_payload() -> dict:
    return {
        "username": core.get_channel_username(),
        "title": core.get_channel_title(),
        "url": core.get_channel_url(),
    }


def _voting_state() -> dict:
    return {
        "open": core.is_voting_open(),
        "auto_enabled": core.is_auto_voting_enabled(),
        "auto_start": core.get_auto_voting_start(),
        "auto_end": core.get_auto_voting_end(),
    }


def _me_payload(user: dict) -> dict:
    uid = user["id"]
    core.ensure_user(uid)
    return {
        "user": {
            "id": uid,
            "name": _full_name(user),
            "username": user.get("username") or "",
            "photo_url": user.get("photo_url") or "",
        },
        "script": core.get_user_script(uid),
        "is_admin": core.is_admin(uid),
        "access": core.has_access(uid),
        "my_scores": core.get_user_scores(uid),
        "voting": _voting_state(),
        "totals": core.get_score_totals(),
        "subjects": _subjects_payload(),
        "channel": _channel_payload(),
        "complaint_max_length": core.COMPLAINT_MAX_LENGTH,
        "comment_max_length": core.SCORE_COMMENT_MAX_LENGTH,
        "score_labels": core.SCORE_LABELS,
    }


def _results_payload() -> dict:
    stats = core.get_score_stats()
    totals = core.get_score_totals()
    subjects = []
    for s in _subjects_payload():
        s_count, s_sum = 0, 0
        s_dist = [0, 0, 0, 0, 0]
        for t in s["teachers"]:
            st = stats.get((s["key"], t["key"]))
            t.update(core.teacher_score_summary(st, totals["avg"]))
            t["participation"] = round(t["count"] / t["students"] * 100, 1) if t["students"] else None
            if st:
                s_count += st["count"]
                s_sum += st["sum"]
                s_dist = [a + b for a, b in zip(s_dist, st["dist"])]
        s["count"] = s_count
        s["avg"] = round(s_sum / s_count, 2) if s_count else 0.0
        s["dist"] = s_dist
        s["rated_teachers"] = sum(1 for t in s["teachers"] if t["count"])
        subjects.append(s)
    return {
        "totals": totals,
        "voting": _voting_state(),
        "subjects": subjects,
        "updated_at": core.uz_now().strftime("%H:%M:%S"),
    }


def _complaint_row(r: tuple) -> dict:
    cid, uid, full_name, username, ctype, skey, tkey, text, created_at = r
    return {
        "id": cid,
        "user_id": uid,
        "full_name": full_name or "",
        "username": username or "",
        "type": ctype or "general",
        "subject_name": core.get_subject_name(skey) if skey else "",
        "teacher_name": core.get_teacher_name(skey or "", tkey) if tkey else "",
        "text": text or "",
        "created_at": created_at or "",
    }


def _my_complaints(user_id: int) -> list[dict]:
    rows = core.execute_query_plain(
        """
        SELECT id, user_id, full_name, username, type, subject_key, teacher_key, message_text, created_at
        FROM complaints WHERE user_id = $1 ORDER BY id DESC LIMIT 20
        """,
        (user_id,), fetch="all",
    ) or []
    return [_complaint_row(r) for r in rows]


def _admin_overview() -> dict:
    users_row = core.execute_query_plain(
        "SELECT COUNT(*), COALESCE(SUM(CASE WHEN access_granted = 1 THEN 1 ELSE 0 END), 0) FROM user_prefs",
        fetch="one",
    )
    complaint_rows = core.execute_query_plain(
        "SELECT COALESCE(type, 'general'), COUNT(*) FROM complaints GROUP BY 1", fetch="all"
    ) or []
    day_rows = core.execute_query_plain(
        """
        SELECT SUBSTRING(created_at FROM 1 FOR 10) AS d, COUNT(*)
        FROM teacher_scores WHERE created_at IS NOT NULL
        GROUP BY d ORDER BY d DESC LIMIT 14
        """,
        fetch="all",
    ) or []
    today = core.uz_now().strftime("%Y-%m-%d")
    by_day = [{"date": d, "count": int(c)} for d, c in reversed(day_rows)]
    complaints = {ctype: int(c) for ctype, c in complaint_rows}
    results = _results_payload()
    all_dist = [0, 0, 0, 0, 0]
    for s in results["subjects"]:
        all_dist = [a + b for a, b in zip(all_dist, s["dist"])]
    teachers_without_students = sum(1 for s in results["subjects"] for t in s["teachers"] if not t["students"])
    low = sorted(
        ({"subject_key": s["key"], "teacher_key": t["key"], "name": t["name"], "subject_name": s["name"],
          "avg": t["avg"], "count": t["count"]}
         for s in results["subjects"] for t in s["teachers"] if t["count"] >= 3 and t["avg"] < 3.5),
        key=lambda x: (x["avg"], -x["count"]),
    )[:5]
    return {
        "totals": results["totals"],
        "today_ratings": next((d["count"] for d in by_day if d["date"] == today), 0),
        "dist": all_dist,
        "users": int(users_row[0] or 0) if users_row else 0,
        "users_with_access": int(users_row[1] or 0) if users_row else 0,
        "complaints": {
            "teacher_complaint": complaints.get("teacher_complaint", 0),
            "suggestion": complaints.get("suggestion", 0) + complaints.get("general", 0),
        },
        "by_day": by_day,
        "voting": results["voting"],
        "subjects": [
            {"key": s["key"], "name": s["name"], "count": s["count"], "avg": s["avg"],
             "teachers": len(s["teachers"]), "rated_teachers": s["rated_teachers"]}
            for s in results["subjects"]
        ],
        "low_rated": low,
        "teachers_without_students": teachers_without_students,
        "channel": _channel_payload(),
    }


def _admin_complaints(ctype: str, offset: int) -> dict:
    where = ""
    params: tuple = ()
    if ctype == "teacher_complaint":
        where, params = "WHERE type = $1", ("teacher_complaint",)
    elif ctype == "suggestion":
        where, params = "WHERE type IN ($1, $2)", ("suggestion", "general")
    n = len(params)
    rows = core.execute_query_plain(
        f"""
        SELECT id, user_id, full_name, username, type, subject_key, teacher_key, message_text, created_at
        FROM complaints {where} ORDER BY id DESC LIMIT ${n + 1} OFFSET ${n + 2}
        """,
        params + (50, offset), fetch="all",
    ) or []
    total = core.execute_query_plain(f"SELECT COUNT(*) FROM complaints {where}", params, fetch="one")
    return {"items": [_complaint_row(r) for r in rows], "total": int(total[0] or 0) if total else 0}


def _admin_scores(q: str, subject_key: str, teacher_key: str, score: int, with_comment: bool, offset: int) -> dict:
    conditions, params = [], []
    if q:
        params.append(f"%{q}%")
        i = len(params)
        conditions.append(f"(full_name ILIKE ${i} OR username ILIKE ${i} OR comment ILIKE ${i} OR CAST(user_id AS TEXT) LIKE ${i})")
    if subject_key:
        params.append(core.normalize_subject_key(subject_key))
        conditions.append(f"subject_key = ${len(params)}")
    if teacher_key:
        params.append(teacher_key)
        conditions.append(f"teacher_key = ${len(params)}")
    if score in (1, 2, 3, 4, 5):
        params.append(score)
        conditions.append(f"score = ${len(params)}")
    if with_comment:
        conditions.append("COALESCE(comment, '') <> ''")
    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    n = len(params)
    rows = core.execute_query_plain(
        f"""
        SELECT user_id, full_name, username, subject_key, teacher_key, score, comment, updated_at
        FROM teacher_scores {where} ORDER BY updated_at DESC NULLS LAST LIMIT ${n + 1} OFFSET ${n + 2}
        """,
        tuple(params) + (50, offset), fetch="all",
    ) or []
    total = core.execute_query_plain(f"SELECT COUNT(*) FROM teacher_scores {where}", tuple(params), fetch="one")
    items = []
    for uid, full_name, username, sk, tk, sc, comment, updated_at in rows:
        items.append({
            "user_id": uid,
            "full_name": full_name or "",
            "username": username or "",
            "subject_key": sk,
            "teacher_key": tk,
            "subject_name": core.get_subject_name(sk),
            "teacher_name": core.get_teacher_name(sk, tk),
            "score": int(sc),
            "comment": comment or "",
            "updated_at": updated_at or "",
        })
    return {"items": items, "total": int(total[0] or 0) if total else 0}


def _teacher_detail(subject_key: str, teacher_key: str, with_comments: bool) -> dict:
    subjects = core.get_subjects_from_db()
    if subject_key not in subjects or teacher_key not in subjects[subject_key].get("teachers", {}):
        raise ApiError(404, "not_found", "O'qituvchi topilmadi.")
    totals = core.get_score_totals()
    st = core.get_score_stats().get((subject_key, teacher_key))
    summary = core.teacher_score_summary(st, totals["avg"])
    students = core.get_teacher_student_count(subject_key, teacher_key)
    result = {
        "subject_key": subject_key,
        "teacher_key": teacher_key,
        "name": core.get_teacher_name(subject_key, teacher_key),
        "subject_name": core.get_subject_name(subject_key),
        "students": students,
        "participation": round(summary["count"] / students * 100, 1) if students else None,
        **summary,
    }
    if with_comments:
        rows = core.execute_query_plain(
            """
            SELECT full_name, username, score, comment, updated_at FROM teacher_scores
            WHERE subject_key = $1 AND teacher_key = $2 AND COALESCE(comment, '') <> ''
            ORDER BY updated_at DESC NULLS LAST LIMIT 100
            """,
            (subject_key, teacher_key), fetch="all",
        ) or []
        result["comments"] = [
            {"full_name": fn or "", "username": un or "", "score": int(sc), "comment": cm or "", "updated_at": ua or ""}
            for fn, un, sc, cm, ua in rows
        ]
    return result


# =========================
# USER API
# =========================
async def api_public(request: web.Request) -> web.Response:
    return ok({"bot_username": request.app.get("bot_username", "")})


async def api_me(request: web.Request) -> web.Response:
    user = _user_from_request(request)
    uid = user["id"]
    await _run(core.ensure_user, uid)
    if not await _run(core.has_access, uid):
        # /start dagi kabi: obuna bo'lgan bo'lsa, darhol kirish beriladi
        if await core.check_user_subscription(uid):
            await _run(core.grant_access, uid)
    return ok(await _run(_me_payload, user))


async def api_check_subscription(request: web.Request) -> web.Response:
    user = _user_from_request(request)
    access = await core.refresh_access_from_channel(user["id"])
    return ok({"access": access})


async def api_rate(request: web.Request) -> web.Response:
    user = _user_from_request(request)
    uid = user["id"]
    body = await _json_body(request)
    subject_key = core.normalize_subject_key(str(body.get("subject_key", "")))
    teacher_key = str(body.get("teacher_key", ""))
    comment = str(body.get("comment", "") or "").strip()
    try:
        score = int(body.get("score", 0))
    except (TypeError, ValueError):
        score = 0

    if score not in (1, 2, 3, 4, 5):
        raise ApiError(400, "invalid_score", "Bahoni 1 dan 5 gacha tanlang.")
    if len(comment) > core.SCORE_COMMENT_MAX_LENGTH:
        raise ApiError(400, "too_long", f"Izoh {core.SCORE_COMMENT_MAX_LENGTH} belgidan oshmasin.")
    subjects = await _run(core.get_subjects_from_db)
    if subject_key not in subjects or teacher_key not in subjects[subject_key].get("teachers", {}):
        raise ApiError(400, "invalid", "Noto'g'ri tanlov.")
    if not await _run(core.is_rating_open):
        raise ApiError(409, "closed", "Baholash hozircha yopilgan.")
    if not await core.refresh_access_from_channel(uid):
        raise ApiError(403, "not_subscribed", "Avval Telegram kanalga obuna bo'ling.")

    async with core.db_lock:
        await _run(
            core.save_score,
            user_id=uid,
            full_name=_full_name(user),
            username=user.get("username") or "",
            subject_key=subject_key,
            teacher_key=teacher_key,
            score=score,
            comment=comment,
        )
    logging.info("WEBAPP score saved user=%s %s/%s score=%s", uid, subject_key, teacher_key, score)
    return ok({
        "my_scores": await _run(core.get_user_scores, uid),
        "totals": await _run(core.get_score_totals),
    })


async def api_teacher(request: web.Request) -> web.Response:
    user = _user_from_request(request)
    subject_key = core.normalize_subject_key(request.query.get("subject_key", ""))
    teacher_key = request.query.get("teacher_key", "")
    is_admin = await _run(core.is_admin, user["id"])
    return ok(await _run(_teacher_detail, subject_key, teacher_key, is_admin))


async def api_results(request: web.Request) -> web.Response:
    _user_from_request(request)
    return ok(await _run(_results_payload))


async def api_complaint(request: web.Request) -> web.Response:
    user = _user_from_request(request)
    uid = user["id"]
    body = await _json_body(request)
    ctype = str(body.get("type", ""))
    text = str(body.get("text", "")).strip()
    subject_key = core.normalize_subject_key(str(body.get("subject_key", ""))) if body.get("subject_key") else ""
    teacher_key = str(body.get("teacher_key", "")) if body.get("teacher_key") else ""

    if not await _run(core.has_access, uid):
        raise ApiError(403, "not_subscribed", "Avval Telegram kanalga obuna bo'ling.")
    if ctype not in COMPLAINT_TYPES:
        raise ApiError(400, "invalid", "Murojaat turi noto'g'ri.")
    if not text:
        raise ApiError(400, "empty", "Matn yozilmagan.")
    if ctype == "teacher_complaint":
        subjects = await _run(core.get_subjects_from_db)
        if subject_key not in subjects or teacher_key not in subjects[subject_key].get("teachers", {}):
            raise ApiError(400, "invalid", "O'qituvchi tanlanmagan.")
    else:
        subject_key, teacher_key = "", ""

    allowed, reason = await _run(core.complaint_allowed, uid, text, ctype)
    if not allowed:
        raise ApiError(429, "not_allowed", reason)
    async with core.db_lock:
        await _run(
            core.save_complaint,
            user_id=uid,
            full_name=_full_name(user),
            username=user.get("username") or "",
            message_text=text,
            complaint_type=ctype,
            subject_key=subject_key,
            teacher_key=teacher_key,
        )
    return ok({"items": await _run(_my_complaints, uid)})


async def api_my_complaints(request: web.Request) -> web.Response:
    user = _user_from_request(request)
    return ok({"items": await _run(_my_complaints, user["id"])})


async def api_settings(request: web.Request) -> web.Response:
    user = _user_from_request(request)
    body = await _json_body(request)
    script = "cyrillic" if body.get("script") == "cyrillic" else "latin"
    await _run(core.set_user_script, user["id"], script)
    return ok({"script": script})


# =========================
# ADMIN API
# =========================
async def api_admin_overview(request: web.Request) -> web.Response:
    require_admin(_user_from_request(request))
    return ok(await _run(_admin_overview))


async def api_admin_voting(request: web.Request) -> web.Response:
    require_admin(_user_from_request(request))
    body = await _json_body(request)

    def apply() -> dict:
        if "auto_enabled" in body:
            core.set_auto_voting_enabled(bool(body["auto_enabled"]))
        if "auto_start" in body or "auto_end" in body:
            start = str(body.get("auto_start", core.get_auto_voting_start()))
            end = str(body.get("auto_end", core.get_auto_voting_end()))
            if not core.set_auto_voting_schedule(start, end):
                raise ApiError(400, "invalid_time", "Vaqt formati noto'g'ri. Masalan: 09:00")
        if "open" in body:
            if bool(body["open"]):
                core.open_voting()
            else:
                core.close_voting()
        if core.is_auto_voting_enabled():
            core.apply_auto_voting_status()
        return _voting_state()

    async with core.db_lock:
        state = await _run(apply)
    return ok({"voting": state})


async def api_admin_channel(request: web.Request) -> web.Response:
    require_admin(_user_from_request(request))
    body = await _json_body(request)
    raw = str(body.get("channel", "")).strip()[:200]
    username, info = await core.resolve_channel(raw)
    if not username:
        raise ApiError(400, "invalid_channel", info)
    async with core.db_lock:
        await _run(core.set_channel, username, info)
    return ok({"channel": await _run(_channel_payload)})


async def api_admin_complaints(request: web.Request) -> web.Response:
    require_admin(_user_from_request(request))
    ctype = request.query.get("type", "all")
    offset = max(0, int(request.query.get("offset", "0") or 0))
    return ok(await _run(_admin_complaints, ctype, offset))


async def api_admin_complaint_delete(request: web.Request) -> web.Response:
    require_admin(_user_from_request(request))
    body = await _json_body(request)
    cid = int(body.get("id", 0) or 0)
    async with core.db_lock:
        await _run(core.execute_query, "DELETE FROM complaints WHERE id = $1", (cid,))
    await _run(core.invalidate_stats_cache)
    return ok()


async def api_admin_scores(request: web.Request) -> web.Response:
    require_admin(_user_from_request(request))
    q = request.query.get("q", "").strip()[:64]
    offset = max(0, int(request.query.get("offset", "0") or 0))
    try:
        score = int(request.query.get("score", "0") or 0)
    except ValueError:
        score = 0
    return ok(await _run(
        _admin_scores, q, request.query.get("subject_key", ""), request.query.get("teacher_key", ""),
        score, request.query.get("with_comment") == "1", offset,
    ))


async def api_admin_score_delete(request: web.Request) -> web.Response:
    require_admin(_user_from_request(request))
    body = await _json_body(request)
    try:
        uid = int(body.get("user_id", 0))
    except (TypeError, ValueError):
        raise ApiError(400, "invalid", "Noto'g'ri so'rov.")
    async with core.db_lock:
        n = await _run(core.delete_score, uid, str(body.get("subject_key", "")), str(body.get("teacher_key", "")))
    if not n:
        raise ApiError(404, "not_found", "Baho topilmadi.")
    return ok()


async def api_admin_reset_scores(request: web.Request) -> web.Response:
    require_admin(_user_from_request(request))
    body = await _json_body(request)
    if body.get("confirm") != "RESET":
        raise ApiError(400, "confirm_required", "Tasdiqlash talab qilinadi.")
    async with core.db_lock:
        await _run(core.reset_scores)
    logging.warning("Barcha baholar o'chirildi (admin)")
    return ok()


async def api_admin_teacher(request: web.Request) -> web.Response:
    require_admin(_user_from_request(request))
    body = await _json_body(request)
    action = body.get("action")
    subject_key = core.normalize_subject_key(str(body.get("subject_key", "")))
    teacher_key = str(body.get("teacher_key", ""))
    name = str(body.get("name", "")).strip()[:200]

    def apply() -> None:
        subjects = core.get_subjects_from_db()
        if action == "add_subject":
            if not name:
                raise ApiError(400, "empty", "Kafedra nomini kiriting.")
            if not core.db_add_subject(core.generate_subject_key(name), name):
                raise ApiError(409, "exists", "Bunday kafedra allaqachon bor.")
            return
        if subject_key not in subjects:
            raise ApiError(404, "not_found", "Kafedra topilmadi.")
        teachers = subjects[subject_key].get("teachers", {})
        if action == "edit_subject":
            if not name:
                raise ApiError(400, "empty", "Kafedra nomini kiriting.")
            core.db_edit_subject(subject_key, name)
        elif action == "delete_subject":
            core.db_delete_subject(subject_key)
        elif action == "add_teacher":
            if not name:
                raise ApiError(400, "empty", "O'qituvchi ismini kiriting.")
            core.db_add_teacher(subject_key, core.generate_teacher_key(subject_key), name)
        elif action in ("edit_teacher", "delete_teacher", "students"):
            if teacher_key not in teachers:
                raise ApiError(404, "not_found", "O'qituvchi topilmadi.")
            if action == "edit_teacher":
                if not name:
                    raise ApiError(400, "empty", "O'qituvchi ismini kiriting.")
                core.db_edit_teacher(subject_key, teacher_key, name)
            elif action == "delete_teacher":
                core.db_delete_teacher(subject_key, teacher_key)
            else:
                try:
                    count = int(body.get("students", 0))
                except (TypeError, ValueError):
                    raise ApiError(400, "invalid", "Faqat raqam kiriting.")
                if count < 0 or count > 100000:
                    raise ApiError(400, "invalid", "O'quvchilar soni noto'g'ri.")
                core.set_teacher_student_count(subject_key, teacher_key, count)
        else:
            raise ApiError(400, "invalid", "Noma'lum amal.")

    async with core.db_lock:
        await _run(apply)
    return ok({"subjects": await _run(_subjects_payload)})


async def api_admin_export(request: web.Request) -> web.Response:
    uid = require_admin(_user_from_request(request))
    body = await _json_body(request)
    kind = str(body.get("kind", ""))
    spec = EXPORT_KINDS.get(kind)
    if not spec:
        raise ApiError(400, "invalid", "Noma'lum fayl turi.")
    if uid in _export_busy:
        raise ApiError(429, "busy", "Oldingi fayl hali tayyorlanmoqda.")
    _export_busy.add(uid)
    try:
        func_name, args = (spec, ()) if isinstance(spec, str) else (spec[0], spec[1:])
        path = await _run(getattr(core, func_name), *args)
        if not path or not os.path.exists(path):
            raise ApiError(500, "export_failed", "Faylni tayyorlab bo'lmadi.")
        from aiogram.types import FSInputFile
        await core.bot.send_document(
            uid,
            FSInputFile(path),
            caption=f"📥 Mini App orqali yuklandi • {core.uz_now().strftime('%Y-%m-%d %H:%M')}",
        )
    finally:
        _export_busy.discard(uid)
    return ok()


# =========================
# STATIC
# =========================
async def index(request: web.Request) -> web.Response:
    return web.FileResponse(os.path.join(WEBAPP_DIR, "index.html"), headers={"Cache-Control": "no-cache"})


async def health(request: web.Request) -> web.Response:
    return web.json_response({"ok": True})


@web.middleware
async def headers_middleware(request: web.Request, handler):
    response = await handler(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


def create_web_app(core_module: ModuleType, bot_username: str = "") -> web.Application:
    global core
    core = core_module
    app = web.Application(middlewares=[headers_middleware, error_middleware], client_max_size=64 * 1024)
    app["bot_username"] = bot_username
    app.router.add_get("/", index)
    app.router.add_get("/health", health)
    app.router.add_get("/favicon.ico", lambda request: web.Response(status=204))
    app.router.add_static("/static/", os.path.join(WEBAPP_DIR, "static"), append_version=False)

    app.router.add_get("/api/public", api_public)
    app.router.add_get("/api/me", api_me)
    app.router.add_post("/api/check_subscription", api_check_subscription)
    app.router.add_post("/api/rate", api_rate)
    app.router.add_get("/api/teacher", api_teacher)
    app.router.add_get("/api/results", api_results)
    app.router.add_post("/api/complaint", api_complaint)
    app.router.add_get("/api/my_complaints", api_my_complaints)
    app.router.add_post("/api/settings", api_settings)

    app.router.add_get("/api/admin/overview", api_admin_overview)
    app.router.add_post("/api/admin/voting", api_admin_voting)
    app.router.add_post("/api/admin/channel", api_admin_channel)
    app.router.add_get("/api/admin/complaints", api_admin_complaints)
    app.router.add_post("/api/admin/complaint_delete", api_admin_complaint_delete)
    app.router.add_get("/api/admin/scores", api_admin_scores)
    app.router.add_post("/api/admin/score_delete", api_admin_score_delete)
    app.router.add_post("/api/admin/reset_scores", api_admin_reset_scores)
    app.router.add_post("/api/admin/teacher", api_admin_teacher)
    app.router.add_post("/api/admin/export", api_admin_export)
    return app


async def start_web_server(core_module: ModuleType, port: int, bot_username: str = "") -> web.AppRunner:
    app = create_web_app(core_module, bot_username)
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    site = web.TCPSite(runner, host="0.0.0.0", port=port)
    await site.start()
    logging.info("Mini App web server ishga tushdi: port=%s", port)
    return runner
