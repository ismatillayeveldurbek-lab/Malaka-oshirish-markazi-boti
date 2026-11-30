"""Qashqadaryo PMM boti: o'qituvchilarni 1-5 baholash (Telegram Mini App).

Bot faqat Mini App ni ochib beradi. Baholash, natijalar, murojaatlar va admin
paneli webapp.py (HTTP API) + webapp/ (interfeys) orqali ishlaydi; bu fayl
ma'lumotlar bazasi, kanal obunasi, eksport va botning o'zini saqlaydi.
"""

import os
import sys
import csv
import re
import asyncio
import logging
import zipfile
from datetime import datetime, timezone, timedelta
from typing import Optional

from asyncpg.exceptions import UniqueViolationError as PgIntegrityError
from cachetools import TTLCache

from aiogram import Bot, Dispatcher
from aiogram.enums import ChatMemberStatus
from aiogram.filters import Command
from aiogram.exceptions import TelegramBadRequest
from aiogram.types import (
    Message,
    CallbackQuery,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
    WebAppInfo,
    MenuButtonWebApp,
    MenuButtonDefault,
)
from aiogram.utils.keyboard import InlineKeyboardBuilder

from db import close_pool, execute_sync, fetch_sync, fetchrow_sync, init_pool, parse_rowcount

try:
    from openpyxl import Workbook
except ImportError:
    Workbook = None

try:
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Pt
except ImportError:
    Document = None

# =========================
# SOZLAMALAR
# =========================
BOT_TOKEN = os.getenv("BOT_TOKEN")
if not BOT_TOKEN:
    raise ValueError("BOT_TOKEN muhit o'zgaruvchisi topilmadi. Iltimos, BOT_TOKEN ni o'rnating.")

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise ValueError("DATABASE_URL muhit o'zgaruvchisi topilmadi. Iltimos, Railway PostgreSQL DATABASE_URL ni o'rnating.")

# Majburiy obuna kanali. Admin uni bot yoki Mini App orqali almashtira oladi
# (bazadagi settings.channel_username). Bu yerdagi qiymat faqat boshlang'ich.
DEFAULT_CHANNEL_USERNAME = os.getenv("CHANNEL_USERNAME", "@Qashqadaryo_PMM")

ADMIN_IDS_RAW = os.getenv("ADMIN_IDS", "5298063089,7361393654")
ADMIN_IDS = [int(x.strip()) for x in ADMIN_IDS_RAW.split(",") if x.strip().isdigit()]


# Telegram Mini App: WEBAPP_URL berilmasa Railway public domeni ishlatiladi
_railway_domain = os.getenv("RAILWAY_PUBLIC_DOMAIN", "").strip()
WEBAPP_URL = (os.getenv("WEBAPP_URL", "").strip() or (f"https://{_railway_domain}" if _railway_domain else "")).rstrip("/")
WEBAPP_PORT = int(os.getenv("PORT", "8080"))

DATA_DIR = os.getenv("DATA_DIR", "/app/data")
os.makedirs(DATA_DIR, exist_ok=True)

USERS_XLSX_FILE = os.path.join(DATA_DIR, "users_export.xlsx")
COMPLAINTS_DOCX_FILE = os.path.join(DATA_DIR, "complaints_export.docx")
BACKUP_ZIP_FILE = os.path.join(DATA_DIR, "bot_backup.zip")

SUBJECTS = {
    "s1": {
        "name": "Tillarni o'qitish metodikasi",
        "old_key": "tillarni_oqitish_metodikasi",
        "teachers": {
            "tom_1": "Norov Otajon Shomurodovich",
            "tom_2": "Abdixolikov Abdulazizxon Abduvohob o'g'li",
            "tom_3": "Azimova Nigora Anvar qizi",
            "tom_4": "Abatov Doston Ro'zimurod o'g'li",
            "tom_5": "Jalilova Komila Abdullayevna",
            "tom_6": "Oqboyeva Zulfiya Bobonazarovna",
            "tom_7": "Sevastyanova Nadejda Aleksandrovna",
            "tom_8": "Xidirova Feruza To'rayevna",
            "tom_9": "Ergasheva Dilorom Muradilloyevna",
        },
    },
    "s2": {
        "name": "Pedagogika, psixologiya va ta'lim menejmenti",
        "old_key": "pedagogika_psixologiya_va_talim_menejmenti",
        "teachers": {
            "pptm_1": "Umarov Lutfillo Murodilloyevich",
            "pptm_2": "Baratova Nasiba Turobovna",
            "pptm_3": "Bekmurodova Dilnoza Pirimovna",
            "pptm_4": "Meyliyev Lobar Nurmatovna",
            "pptm_5": "Ochilov Og'abek Narzullayevich",
            "pptm_6": "Shoniyozova Dilafruz Sabirovna",
            "pptm_7": "Yaratov Xamidjon Muxtorovich",
            "pptm_8": "Nazarov Asliddin Faxriddin o'g'li",
            "pptm_9": "Ergasheva Dilafruz Ergamqulovna",
            "pptm_10": "Soatov Asadulloh Jabborovich",
        },
    },
    "s3": {
        "name": "Aniq va tabiiy fanlar",
        "old_key": "aniq_va_tabiiy_fanlar",
        "teachers": {
            "atf_1": "Jobborov Farhod Bo'riyevich",
            "atf_2": "Karimova Habiba Abduraxmonovna",
            "atf_3": "Quldoshova Maftuna Jumanzar qizi",
            "atf_4": "Mallaev Xamro Ro'ziboyevich",
            "atf_5": "Mamatov Bekzod Farxotovich",
            "atf_6": "Pardaeva Muqaddas Zafar qizi",
            "atf_7": "Parmanov Jahongir Rayhonovich",
            "atf_8": "Rahmatullayev Erkin Shokirovich",
            "atf_9": "Suyarov Zoir Shojmardonovich",
            "atf_10": "Tursunova Maftuna Sulton qizi",
            "atf_11": "Umarov Ibrohimxon Norxuja o'g'li",
            "atf_12": "Chariev Rashid Ravshanovich",
            "atf_13": "Elmurodov Sherdil Ergashyevich",
            "atf_14": "Eshmonov Laziz Norxo'rja o'g'li",
            "atf_15": "Karaeva Dilfuzaxon Mamasharipovna",
            "atf_16": "Salomova Madina Sodiq qizi",
        },
    },
    "s4": {
        "name": "Amaliy va ijtimoiy fanlar",
        "old_key": "amaliy_va_ijtimoiy_fanlar",
        "teachers": {
            "aif_1": "Yo'ldashev Bekmirza Elmurodovich",
            "aif_2": "Jabboborov Laziz Hamza o'g'li",
            "aif_3": "Nurmatov Samandar Fayratovich",
            "aif_4": "Batoshov Inatillo Kungirovich",
            "aif_5": "Rajabov Ruslan Bozorovich",
            "aif_6": "Sanaev Azamat Alponovich",
            "aif_7": "Shamsiev Jahongir Qulmurod o'g'li",
            "aif_8": "Xudoyberdiev Axrorboy Nabi o'g'li",
            "aif_9": "Xasanova Gulnora Qorshanbiyevna",
            "aif_10": "Eshnazarova Maziya Allanazarovna",
        },
    },
    "s5": {
        "name": "Maktabgacha, boshlang'ich va maxsus ta'lim",
        "old_key": "maktabgacha_boshlangich_va_maxsus_talim",
        "teachers": {
            "mbmt_1": "Irisova Sayyora Rajabovna",
            "mbmt_2": "Azizova Dilnoz Yo'ldoshevna",
            "mbmt_3": "G'oyimov Umar Eshmurodovich",
            "mbmt_4": "Ziyotova Madina Mansur qizi",
            "mbmt_5": "Karimova Umida Sharopovna",
            "mbmt_6": "Qarshiyeva Guzal Alimardonovna",
            "mbmt_7": "Qurbanova Xusnora Xudoyberdi qizi",
            "mbmt_8": "Rajabova Xurshida Hakimovna",
            "mbmt_9": "Razzaqova Dilnoza Akramovna",
            "mbmt_10": "Sadinova Marjona Akmal qizi",
            "mbmt_11": "Shaxmurodova Dilxaxon Almardanovna",
            "mbmt_12": "Ergasheva Xusniya Mirzoxid qizi",
            "mbmt_13": "Zaripova Muslima Qurbonovna",
        },
    },
}
OLD_TO_NEW_SUBJECT = {v["old_key"]: k for k, v in SUBJECTS.items()}

logging.basicConfig(level=logging.INFO)

bot = Bot(token=BOT_TOKEN)
dp = Dispatcher()

# =========================
# CACHE
# =========================
SETTINGS_CACHE: TTLCache = TTLCache(maxsize=256, ttl=60)
USER_PREFS_CACHE: TTLCache = TTLCache(maxsize=20000, ttl=300)
SUBSCRIPTION_CACHE: TTLCache = TTLCache(maxsize=20000, ttl=600)
SUBJECTS_CACHE: TTLCache = TTLCache(maxsize=4, ttl=60)
STATS_CACHE: TTLCache = TTLCache(maxsize=512, ttl=30)


def invalidate_stats_cache() -> None:
    STATS_CACHE.clear()


def invalidate_subjects_cache() -> None:
    SUBJECTS_CACHE.clear()
    invalidate_stats_cache()


db_lock = asyncio.Lock()
SUGGESTION_SPAM_LIMIT = 5
SUGGESTION_BREAK_SECONDS = 300
COMPLAINT_MAX_LENGTH = 1000

# =========================
# O'ZBEKISTON VAQTI
# =========================
UZ_TZ = timezone(timedelta(hours=5), name="Asia/Tashkent")


def uz_now() -> datetime:
    return datetime.now(UZ_TZ)


# =========================
# POSTGRESQL (asyncpg pool ustidagi sinxron yordamchilar)
# =========================
def _params(params):
    if params is None:
        return ()
    if isinstance(params, (list, tuple)):
        return tuple(params)
    return (params,)


def execute_query(sql: str, params=None, fetch: str = None):
    """Legacy-compatible helper backed by asyncpg global pool.

    fetch=None  -> execute and return affected row count
    fetch='one' -> return dict row
    fetch='all' -> return list[dict]
    """
    args = _params(params)
    if fetch == 'one':
        row = fetchrow_sync(sql, *args)
        return dict(row) if row else None
    if fetch == 'all':
        rows = fetch_sync(sql, *args)
        return [dict(r) for r in rows]
    status = execute_sync(sql, *args)
    return parse_rowcount(status)


def execute_query_plain(sql: str, params=None, fetch: str = None):
    """Tuple-style legacy helper backed by asyncpg global pool."""
    args = _params(params)
    if fetch == 'one':
        row = fetchrow_sync(sql, *args)
        return tuple(row) if row else None
    if fetch == 'all':
        rows = fetch_sync(sql, *args)
        return [tuple(r) for r in rows]
    status = execute_sync(sql, *args)
    return parse_rowcount(status)


# =========================
# LOTIN / KIRILL
# =========================
def latin_to_cyrillic_text(text: str) -> str:
    pairs = [
        ("O\u2018", "\u040e"), ("o\u2018", "\u045e"),
        ("G\u2018", "\u0492"), ("g\u2018", "\u0493"),
        ("O'", "\u040e"), ("o'", "\u045e"),
        ("G'", "\u0492"), ("g'", "\u0493"),
        ("Sh", "\u0428"), ("sh", "\u0448"),
        ("Ch", "\u0427"), ("ch", "\u0447"),
        ("Ya", "\u042f"), ("ya", "\u044f"),
        ("Yo", "\u0401"), ("yo", "\u0451"),
        ("Yu", "\u042e"), ("yu", "\u044e"),
        ("Ts", "\u0426"), ("ts", "\u0446"),
    ]
    for old, new in pairs:
        text = text.replace(old, new)

    table = str.maketrans({
        "A": "\u0410", "a": "\u0430",
        "B": "\u0411", "b": "\u0431",
        "D": "\u0414", "d": "\u0434",
        "E": "\u0415", "e": "\u0435",
        "F": "\u0424", "f": "\u0444",
        "G": "\u0413", "g": "\u0433",
        "H": "\u04b2", "h": "\u04b3",
        "I": "\u0418", "i": "\u0438",
        "J": "\u0416", "j": "\u0436",
        "K": "\u041a", "k": "\u043a",
        "L": "\u041b", "l": "\u043b",
        "M": "\u041c", "m": "\u043c",
        "N": "\u041d", "n": "\u043d",
        "O": "\u041e", "o": "\u043e",
        "P": "\u041f", "p": "\u043f",
        "Q": "\u049a", "q": "\u049b",
        "R": "\u0420", "r": "\u0440",
        "S": "\u0421", "s": "\u0441",
        "T": "\u0422", "t": "\u0442",
        "U": "\u0423", "u": "\u0443",
        "V": "\u0412", "v": "\u0432",
        "X": "\u0425", "x": "\u0445",
        "Y": "\u0419", "y": "\u0439",
        "Z": "\u0417", "z": "\u0437",
        "`": "\u044a", "'": "\u044a", "\u2019": "\u044a",
    })
    return text.translate(table)


def translit_html_safe(text: str, script: str) -> str:
    parts = re.split(r"(<[^>]+>)", text)
    result = []
    for part in parts:
        if part.startswith("<") and part.endswith(">"):
            result.append(part)
        else:
            result.append(latin_to_cyrillic_text(part) if script == "cyrillic" else part)
    return "".join(result)


def get_user_script(user_id: int) -> str:
    cached = USER_PREFS_CACHE.get(user_id)
    if cached:
        script = cached.get("script", "latin")
        return script if script in ("latin", "cyrillic") else "latin"
    row = execute_query_plain("SELECT script, access_granted FROM user_prefs WHERE user_id = $1", (user_id,), fetch='one')
    if row:
        USER_PREFS_CACHE[user_id] = {"script": row[0] or "latin", "access_granted": int(row[1] or 0)}
        return row[0] if row[0] in ("latin", "cyrillic") else "latin"
    return "latin"


def set_user_script(user_id: int, script: str):
    if script not in ("latin", "cyrillic"):
        script = "latin"
    ensure_user(user_id)
    execute_query("UPDATE user_prefs SET script = $1 WHERE user_id = $2", (script, user_id))
    cached = USER_PREFS_CACHE.get(user_id, {"access_granted": 0})
    USER_PREFS_CACHE[user_id] = {"script": script, "access_granted": int(cached.get("access_granted", 0))}


def tr(user_id: int, text: str) -> str:
    return translit_html_safe(text, get_user_script(user_id))


# =========================
# DB: kafedra, sozlamalar, foydalanuvchi
# =========================
def normalize_subject_key(subject_key: str) -> str:
    if subject_key == "general":
        return "general"
    return OLD_TO_NEW_SUBJECT.get(subject_key, subject_key)


def apply_indexes():
    with open(os.path.join(os.path.dirname(__file__), "migrations_indexes.sql"), "r", encoding="utf-8") as f:
        execute_query(f.read())


def load_settings_cache() -> None:
    SETTINGS_CACHE.clear()
    rows = execute_query_plain("SELECT key, value FROM settings", fetch='all') or []
    for key, value in rows:
        SETTINGS_CACHE[key] = value


def _sync_subjects_to_db():
    row = execute_query_plain("SELECT COUNT(*) FROM db_subjects", fetch='one')
    count = row[0] if row else 0
    if count == 0:
        for i, (skey, sdata) in enumerate(SUBJECTS.items()):
            execute_query(
                "INSERT INTO db_subjects (subject_key, subject_name, sort_order) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
                (skey, sdata["name"], i)
            )
            for tkey, tname in sdata["teachers"].items():
                execute_query(
                    "INSERT INTO db_teachers (teacher_key, subject_key, teacher_name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
                    (tkey, skey, tname)
                )
    invalidate_subjects_cache()


def get_subjects_from_db(force: bool = False) -> dict:
    if not force and "subjects" in SUBJECTS_CACHE:
        return SUBJECTS_CACHE["subjects"]
    rows = execute_query_plain("SELECT subject_key, subject_name FROM db_subjects ORDER BY sort_order, subject_key", fetch='all')
    subjects = {}
    if rows:
        for skey, sname in rows:
            subjects[skey] = {"name": sname, "teachers": {}}
    teacher_rows = execute_query_plain(
        "SELECT subject_key, teacher_key, teacher_name, COALESCE(student_count, 0) FROM db_teachers ORDER BY subject_key, teacher_key",
        fetch='all'
    ) or []
    for skey, tkey, tname, student_count in teacher_rows:
        if skey not in subjects:
            subjects[skey] = {"name": skey, "teachers": {}}
        subjects[skey]["teachers"][tkey] = tname
        subjects[skey].setdefault("student_counts", {})[tkey] = int(student_count or 0)
    SUBJECTS_CACHE["subjects"] = subjects
    return subjects


def get_setting(key: str, default: str = "") -> str:
    if key in SETTINGS_CACHE:
        return SETTINGS_CACHE.get(key, default)
    row = execute_query_plain("SELECT value FROM settings WHERE key = $1", (key,), fetch='one')
    if row:
        SETTINGS_CACHE[key] = row[0]
        return row[0]
    return default


def set_setting(key: str, value: str):
    execute_query(
        "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
        (key, value)
    )
    SETTINGS_CACHE[key] = value


def ensure_user(user_id: int):
    if user_id in USER_PREFS_CACHE:
        return
    execute_query(
        "INSERT INTO user_prefs (user_id, script, access_granted) VALUES ($1, 'latin', 0) ON CONFLICT (user_id) DO NOTHING",
        (user_id,)
    )
    row = execute_query_plain("SELECT script, access_granted FROM user_prefs WHERE user_id = $1", (user_id,), fetch='one')
    if row:
        USER_PREFS_CACHE[user_id] = {"script": row[0] or "latin", "access_granted": int(row[1] or 0)}
    else:
        USER_PREFS_CACHE[user_id] = {"script": "latin", "access_granted": 0}


def has_access(user_id: int) -> bool:
    ensure_user(user_id)
    cached = USER_PREFS_CACHE.get(user_id, {})
    return bool(cached.get("access_granted", 0))


def grant_access(user_id: int):
    ensure_user(user_id)
    execute_query("UPDATE user_prefs SET access_granted = 1 WHERE user_id = $1", (user_id,))
    cached = USER_PREFS_CACHE.get(user_id, {"script": "latin"})
    USER_PREFS_CACHE[user_id] = {"script": cached.get("script", "latin"), "access_granted": 1}
    SUBSCRIPTION_CACHE[user_id] = True


def reset_access(user_id: int):
    ensure_user(user_id)
    execute_query("UPDATE user_prefs SET access_granted = 0 WHERE user_id = $1", (user_id,))
    cached = USER_PREFS_CACHE.get(user_id, {"script": "latin"})
    USER_PREFS_CACHE[user_id] = {"script": cached.get("script", "latin"), "access_granted": 0}
    SUBSCRIPTION_CACHE[user_id] = False


def is_admin(user_id: int) -> bool:
    return user_id in ADMIN_IDS


# =========================
# MAJBURIY OBUNA KANALI
# =========================
_CHANNEL_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{3,31}$")


def normalize_channel_input(value: str) -> Optional[str]:
    """'@kanal', 'kanal', 't.me/kanal', 'https://t.me/kanal' -> '@kanal'."""
    v = (value or "").strip()
    v = re.sub(r"^(https?://)?(www\.)?(t\.me|telegram\.me|telegram\.dog)/", "", v, flags=re.I)
    v = v.split("?")[0].strip("/").lstrip("@").strip()
    return f"@{v}" if _CHANNEL_RE.fullmatch(v) else None


def get_channel_username() -> str:
    return get_setting("channel_username", "") or normalize_channel_input(DEFAULT_CHANNEL_USERNAME) or DEFAULT_CHANNEL_USERNAME


def get_channel_url() -> str:
    return f"https://t.me/{get_channel_username().lstrip('@')}"


def get_channel_title() -> str:
    return get_setting("channel_title", "") or get_channel_username()


async def resolve_channel(raw: str) -> tuple[Optional[str], str]:
    """Kanalni tekshiradi: mavjudmi va bot unda adminmi.

    Muvaffaqiyatda (username, title), aks holda (None, xato matni) qaytaradi.
    """
    username = normalize_channel_input(raw)
    if not username:
        return None, "Kanal manzili noto'g'ri. Masalan: @kanal_nomi yoki https://t.me/kanal_nomi"
    try:
        chat = await bot.get_chat(username)
    except Exception as e:
        logging.warning("Kanal topilmadi %s: %s", username, e)
        return None, f"{username} kanali topilmadi. Kanal ochiq (public) bo'lishi va manzil to'g'ri yozilishi kerak."
    if chat.type not in ("channel", "supergroup"):
        return None, f"{username} kanal emas. Telegram kanal manzilini kiriting."
    try:
        member = await bot.get_chat_member(chat.id, bot.id)
        is_bot_admin = member.status in {ChatMemberStatus.ADMINISTRATOR, ChatMemberStatus.CREATOR}
    except Exception as e:
        logging.warning("Bot kanal a'zoligini tekshirib bo'lmadi %s: %s", username, e)
        is_bot_admin = False
    if not is_bot_admin:
        return None, f"Bot {username} kanalida admin emas. Avval botni kanalga admin qilib qo'shing, keyin qayta urinib ko'ring."
    canonical = f"@{chat.username}" if chat.username else username
    return canonical, chat.title or canonical


def set_channel(username: str, title: str) -> None:
    """Kanalni saqlaydi va hammaning obunasini yangi kanal bo'yicha qayta tekshirishga majbur qiladi."""
    set_setting("channel_username", username)
    set_setting("channel_title", title)
    execute_query("UPDATE user_prefs SET access_granted = 0")
    USER_PREFS_CACHE.clear()
    SUBSCRIPTION_CACHE.clear()
    logging.info("Majburiy obuna kanali o'zgardi: %s (%s)", username, title)


async def check_user_subscription(user_id: int, *, force: bool = False, allow_cached_on_error: bool = True) -> bool:
    if not force:
        cached = SUBSCRIPTION_CACHE.get(user_id)
        if cached is not None:
            return bool(cached)
        if has_access(user_id):
            SUBSCRIPTION_CACHE[user_id] = True
            return True

    try:
        member = await bot.get_chat_member(get_channel_username(), user_id)
        if member.status in {ChatMemberStatus.CREATOR, ChatMemberStatus.ADMINISTRATOR, ChatMemberStatus.MEMBER}:
            SUBSCRIPTION_CACHE[user_id] = True
            return True
        if member.status == ChatMemberStatus.RESTRICTED:
            ok = bool(getattr(member, "is_member", False))
            SUBSCRIPTION_CACHE[user_id] = ok
            return ok
        SUBSCRIPTION_CACHE[user_id] = False
        return False
    except Exception as e:
        logging.error(f"Obunani tekshirishda xatolik: {e}")
        if allow_cached_on_error and has_access(user_id):
            SUBSCRIPTION_CACHE[user_id] = True
            return True
        return False


async def refresh_access_from_channel(user_id: int) -> bool:
    """Force-check channel membership and update local access cache.

    Used on voting-critical paths so a user who leaves the channel cannot vote
    using an old cached access flag.
    """
    ok = await check_user_subscription(user_id, force=True, allow_cached_on_error=False)
    if ok:
        await asyncio.to_thread(grant_access, user_id)
    else:
        await asyncio.to_thread(reset_access, user_id)
    return ok


# =========================
# BAHOLASH OCHIQ/YOPIQ (qo'lda va avto jadval)
# =========================
def is_voting_open() -> bool:
    return get_setting("voting_open", "1") == "1"


def open_voting():
    set_setting("voting_open", "1")


def close_voting():
    set_setting("voting_open", "0")


def is_auto_voting_enabled() -> bool:
    return get_setting("auto_voting_enabled", "0") == "1"


def set_auto_voting_enabled(enabled: bool):
    set_setting("auto_voting_enabled", "1" if enabled else "0")


def get_auto_voting_start() -> str:
    return get_setting("auto_voting_start", "09:00")


def get_auto_voting_end() -> str:
    return get_setting("auto_voting_end", "18:00")


def parse_hhmm(value: str) -> Optional[tuple[int, int]]:
    value = (value or "").strip()
    m = re.fullmatch(r"([01]?\d|2[0-3]):([0-5]\d)", value)
    if not m:
        return None
    return int(m.group(1)), int(m.group(2))


def set_auto_voting_schedule(start_time: str, end_time: str) -> bool:
    if not parse_hhmm(start_time) or not parse_hhmm(end_time):
        return False
    set_setting("auto_voting_start", start_time.strip())
    set_setting("auto_voting_end", end_time.strip())
    return True


def should_auto_voting_be_open(now: Optional[datetime] = None) -> bool:
    now = now or uz_now()
    start = parse_hhmm(get_auto_voting_start()) or (9, 0)
    end = parse_hhmm(get_auto_voting_end()) or (18, 0)
    current_minutes = now.hour * 60 + now.minute
    start_minutes = start[0] * 60 + start[1]
    end_minutes = end[0] * 60 + end[1]

    if start_minutes == end_minutes:
        return True  # 00:00-00:00 kabi bir xil vaqt 24 soat ochiq deb olinadi
    if start_minutes < end_minutes:
        return start_minutes <= current_minutes < end_minutes
    return current_minutes >= start_minutes or current_minutes < end_minutes


def apply_auto_voting_status() -> bool:
    """Avtomatik rejim yoqilgan bo'lsa, vaqtga qarab ovozni ochadi/yopadi."""
    if not is_auto_voting_enabled():
        return False
    target_open = should_auto_voting_be_open()
    current_open = is_voting_open()
    if target_open != current_open:
        set_setting("voting_open", "1" if target_open else "0")
        logging.info("Auto voting status changed: %s", "open" if target_open else "closed")
    return target_open


async def auto_voting_scheduler():
    while True:
        try:
            apply_auto_voting_status()
        except Exception as e:
            logging.exception("Auto voting scheduler xatosi: %s", e)
        await asyncio.sleep(30)


# =========================
# KAFEDRA VA O'QITUVCHILAR
# =========================
def get_subject_name(subject_key: str) -> str:
    subject_key = normalize_subject_key(subject_key or "")
    subjects = get_subjects_from_db()
    if subject_key in subjects:
        return subjects[subject_key].get("name", subject_key)
    return SUBJECTS.get(subject_key, {}).get("name", subject_key)


def get_teacher_name(subject_key: str, teacher_key: str) -> str:
    subject_key = normalize_subject_key(subject_key or "")
    subjects = get_subjects_from_db()
    if subject_key in subjects:
        name = subjects[subject_key].get("teachers", {}).get(teacher_key)
        if name:
            return name
    return SUBJECTS.get(subject_key, {}).get("teachers", {}).get(teacher_key, teacher_key)


def get_teacher_student_count(subject_key: str, teacher_key: str) -> int:
    subject_key = normalize_subject_key(subject_key or "")
    subjects = get_subjects_from_db()
    if subject_key in subjects:
        return int(subjects[subject_key].get("student_counts", {}).get(teacher_key, 0) or 0)
    return 0


def set_teacher_student_count(subject_key: str, teacher_key: str, student_count: int) -> bool:
    subject_key = normalize_subject_key(subject_key)
    student_count = max(0, int(student_count))
    rowcount = execute_query(
        "UPDATE db_teachers SET student_count = $1 WHERE subject_key = $2 AND teacher_key = $3",
        (student_count, subject_key, teacher_key)
    )
    invalidate_subjects_cache()
    return rowcount > 0


def get_all_teachers_flat():
    items = []
    subjects = get_subjects_from_db()
    for subject_key, subject_data in subjects.items():
        for teacher_key, teacher_name in subject_data["teachers"].items():
            items.append((subject_key, teacher_key, teacher_name))
    return items


def db_add_subject(subject_key: str, subject_name: str) -> bool:
    try:
        row = execute_query_plain("SELECT MAX(sort_order) FROM db_subjects", fetch='one')
        max_order = (row[0] or 0) + 1
        execute_query(
            "INSERT INTO db_subjects (subject_key, subject_name, sort_order) VALUES ($1, $2, $3)",
            (subject_key, subject_name, max_order)
        )
        invalidate_subjects_cache()
        return True
    except PgIntegrityError:
        return False


def db_edit_subject(subject_key: str, new_name: str) -> bool:
    rowcount = execute_query("UPDATE db_subjects SET subject_name = $1 WHERE subject_key = $2", (new_name, subject_key))
    invalidate_subjects_cache()
    return rowcount > 0


def db_delete_subject(subject_key: str) -> bool:
    execute_query("DELETE FROM db_teachers WHERE subject_key = $1", (subject_key,))
    execute_query("DELETE FROM db_subjects WHERE subject_key = $1", (subject_key,))
    invalidate_subjects_cache()
    return True


def db_add_teacher(subject_key: str, teacher_key: str, teacher_name: str) -> bool:
    try:
        execute_query(
            "INSERT INTO db_teachers (teacher_key, subject_key, teacher_name) VALUES ($1, $2, $3)",
            (teacher_key, subject_key, teacher_name)
        )
        invalidate_subjects_cache()
        return True
    except PgIntegrityError:
        return False


def db_edit_teacher(subject_key: str, teacher_key: str, new_name: str) -> bool:
    rowcount = execute_query(
        "UPDATE db_teachers SET teacher_name = $1 WHERE subject_key = $2 AND teacher_key = $3",
        (new_name, subject_key, teacher_key)
    )
    invalidate_subjects_cache()
    return rowcount > 0


def db_delete_teacher(subject_key: str, teacher_key: str) -> bool:
    rowcount = execute_query("DELETE FROM db_teachers WHERE subject_key = $1 AND teacher_key = $2", (subject_key, teacher_key))
    invalidate_subjects_cache()
    return rowcount > 0


def generate_teacher_key(subject_key: str) -> str:
    prefix = subject_key[:3]
    subjects = get_subjects_from_db()
    existing = set(subjects.get(subject_key, {}).get("teachers", {}).keys())
    i = 1
    while f"{prefix}_{i}" in existing:
        i += 1
    return f"{prefix}_{i}"


def generate_subject_key(name: str) -> str:
    import re as _re
    base = _re.sub(r"[^a-zA-Z0-9]", "", name.lower().replace(" ", "_"))[:8] or "subj"
    existing = set(get_subjects_from_db().keys())
    key = base
    i = 1
    while key in existing:
        key = f"{base}{i}"
        i += 1
    return key


# =========================
# MUROJAATLAR
# =========================
def save_complaint(user_id: int, full_name: str, username: str, message_text: str, complaint_type: str = "general", subject_key: str = "", teacher_key: str = ""):
    execute_query(
        """
        INSERT INTO complaints (user_id, full_name, username, type, subject_key, teacher_key, message_text, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            user_id,
            full_name,
            username,
            complaint_type,
            normalize_subject_key(subject_key) if subject_key else "",
            teacher_key or "",
            message_text,
            uz_now().strftime("%Y-%m-%d %H:%M:%S")
        )
    )
    invalidate_stats_cache()


def get_last_complaint_for_user(user_id: int):
    row = execute_query_plain(
        "SELECT message_text, created_at FROM complaints WHERE user_id = %s ORDER BY id DESC LIMIT 1",
        (user_id,), fetch='one'
    )
    return row


def get_recent_suggestion_count(user_id: int) -> int:
    since = (uz_now() - timedelta(seconds=SUGGESTION_BREAK_SECONDS)).strftime("%Y-%m-%d %H:%M:%S")
    row = execute_query_plain(
        "SELECT COUNT(*) FROM complaints WHERE user_id = %s AND type = 'suggestion' AND created_at >= %s",
        (user_id, since), fetch='one'
    )
    return int(row[0] or 0) if row else 0


def complaint_allowed(user_id: int, message_text: str, complaint_type: str = "general"):
    text = (message_text or "").strip()
    if len(text) > COMPLAINT_MAX_LENGTH:
        return False, f"Xabar juda uzun. Iltimos, {COMPLAINT_MAX_LENGTH} ta belgidan oshirmang."

    last = get_last_complaint_for_user(user_id)
    if last:
        last_text = last[0]
        if (last_text or "").strip() == text:
            return False, "Siz aynan shu xabarni avval yuborgansiz. Iltimos, takroriy xabar yubormang."

    if complaint_type == "suggestion":
        recent_count = get_recent_suggestion_count(user_id)
        if recent_count >= SUGGESTION_SPAM_LIMIT:
            return False, "Takliflar uchun spam limiti: 5 ta xabardan keyin 5 daqiqa tanaffus qiling."

    return True, ""


def reset_complaints():
    execute_query("DELETE FROM complaints")
    invalidate_stats_cache()


def get_complaints_rows(limit: Optional[int] = None):
    sql = """
        SELECT id, user_id, full_name, username, type, subject_key, teacher_key, message_text, created_at
        FROM complaints
        ORDER BY id DESC
    """
    params = ()
    if limit:
        sql += " LIMIT %s"
        params = (limit,)
    return execute_query_plain(sql, params, fetch='all') or []


def export_complaints_to_docx() -> str:
    if Document is None:
        path = os.path.join(DATA_DIR, "complaints_export.txt")
        rows = get_complaints_rows()
        with open(path, "w", encoding="utf-8") as f:
            f.write("Shikoyat va takliflar\n")
            f.write(f"Jami: {len(rows)} ta\n\n")
            for i, (cid, uid, full_name, username, complaint_type, subject_key, teacher_key, message_text, created_at) in enumerate(rows, start=1):
                name = full_name or "Noma'lum"
                uname = f"@{username}" if username else ""
                type_label = "O'qituvchi ustidan shikoyat" if complaint_type == "teacher_complaint" else "Taklif" if complaint_type == "suggestion" else "Murojaat"
                teacher = get_teacher_name(subject_key or "", teacher_key or "") if teacher_key else ""
                f.write(f"{i}. {name} ({uname})\n")
                f.write(f"ID: {uid}\nTuri: {type_label}\nO'qituvchi: {teacher}\nSana: {created_at or ''}\nXabar: {message_text or ''}\n\n")
        return path

    rows = get_complaints_rows()
    doc = Document()

    title = doc.add_heading("Shikoyat va takliflar", 0)
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER

    p = doc.add_paragraph()
    p.add_run("Jami xabarlar soni: ").bold = True
    p.add_run(str(len(rows)))

    p = doc.add_paragraph()
    p.add_run("Yaratilgan sana: ").bold = True
    p.add_run(uz_now().strftime("%Y-%m-%d %H:%M:%S"))

    if not rows:
        doc.add_paragraph("Hali hech qanday shikoyat yoki taklif kelmagan.")
    else:
        table = doc.add_table(rows=1, cols=8)
        table.style = "Table Grid"
        headers = ["№", "F.I.Sh", "Username", "Telegram ID", "Turi", "O'qituvchi", "Sana", "Xabar"]
        for idx, header in enumerate(headers):
            run = table.rows[0].cells[idx].paragraphs[0].add_run(header)
            run.bold = True

        for i, (cid, uid, full_name, username, complaint_type, subject_key, teacher_key, message_text, created_at) in enumerate(rows, start=1):
            cells = table.add_row().cells
            type_label = "O'qituvchi ustidan shikoyat" if complaint_type == "teacher_complaint" else "Taklif" if complaint_type == "suggestion" else "Murojaat"
            cells[0].text = str(i)
            cells[1].text = full_name or "Noma'lum"
            cells[2].text = f"@{username}" if username else ""
            cells[3].text = str(uid)
            cells[4].text = type_label
            cells[5].text = get_teacher_name(subject_key or "", teacher_key or "") if teacher_key else ""
            cells[6].text = created_at or ""
            cells[7].text = message_text or ""

    for paragraph in doc.paragraphs:
        for run in paragraph.runs:
            run.font.name = "Arial"
            run.font.size = Pt(11)

    doc.save(COMPLAINTS_DOCX_FILE)
    return COMPLAINTS_DOCX_FILE


def ws_append_header(ws, headers):
    ws.append(headers)
    for cell in ws[1]:
        cell.style = "Headline 4"


def export_complaints_filtered_to_excel(complaint_type: str) -> str:
    complaint_type = "suggestion" if complaint_type == "suggestion" else "teacher_complaint"
    filename = "suggestions_export.xlsx" if complaint_type == "suggestion" else "teacher_complaints_export.xlsx"
    path = os.path.join(DATA_DIR, filename)
    rows = execute_query_plain(
        """
        SELECT id, user_id, full_name, username, type, subject_key, teacher_key, message_text, created_at
        FROM complaints
        WHERE type = %s
        ORDER BY id DESC
        """,
        (complaint_type,), fetch='all'
    ) or []

    if Workbook is None:
        path = path.replace(".xlsx", ".csv")
        with open(path, "w", newline="", encoding="utf-8-sig") as f:
            writer = csv.writer(f)
            writer.writerow(["ID", "Telegram ID", "F.I.Sh", "Username", "Kafedra", "O'qituvchi", "Sana", "Xabar"])
            for cid, uid, full_name, username, _ctype, subject_key, teacher_key, message_text, created_at in rows:
                writer.writerow([cid, uid, full_name or "", username or "", get_subject_name(subject_key or ""), get_teacher_name(subject_key or "", teacher_key or "") if teacher_key else "", created_at or "", message_text or ""])
        return path

    wb = Workbook()
    ws = wb.active
    ws.title = "Takliflar" if complaint_type == "suggestion" else "Shikoyatlar"
    ws_append_header(ws, ["ID", "Telegram ID", "F.I.Sh", "Username", "Kafedra", "O'qituvchi", "Sana", "Xabar"])
    for cid, uid, full_name, username, _ctype, subject_key, teacher_key, message_text, created_at in rows:
        ws.append([cid, uid, full_name or "", username or "", get_subject_name(subject_key or ""), get_teacher_name(subject_key or "", teacher_key or "") if teacher_key else "", created_at or "", message_text or ""])
    wb.save(path)
    return path


# =========================
# DB SXEMA
# =========================
def init_db():
    execute_query("""
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT
        );

        CREATE TABLE IF NOT EXISTS user_prefs (
            user_id BIGINT PRIMARY KEY,
            script TEXT DEFAULT 'latin',
            access_granted INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS complaints (
            id SERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            full_name TEXT,
            username TEXT,
            type TEXT DEFAULT 'general',
            subject_key TEXT,
            teacher_key TEXT,
            message_text TEXT NOT NULL,
            created_at TEXT
        );

        CREATE TABLE IF NOT EXISTS db_subjects (
            subject_key TEXT PRIMARY KEY,
            subject_name TEXT NOT NULL,
            sort_order INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS db_teachers (
            teacher_key TEXT NOT NULL,
            subject_key TEXT NOT NULL,
            teacher_name TEXT NOT NULL,
            student_count INTEGER DEFAULT 0,
            PRIMARY KEY (subject_key, teacher_key)
        );

        CREATE TABLE IF NOT EXISTS teacher_scores (
            user_id BIGINT NOT NULL,
            full_name TEXT,
            username TEXT,
            subject_key TEXT NOT NULL,
            teacher_key TEXT NOT NULL,
            score SMALLINT NOT NULL CHECK (score BETWEEN 1 AND 5),
            comment TEXT DEFAULT '',
            created_at TEXT,
            updated_at TEXT,
            PRIMARY KEY (user_id, subject_key, teacher_key)
        );
    """)

    for alter_sql in [
        "ALTER TABLE user_prefs ALTER COLUMN user_id TYPE BIGINT",
        "ALTER TABLE complaints ALTER COLUMN user_id TYPE BIGINT",
    ]:
        try:
            execute_query(alter_sql)
        except Exception:
            pass

    _sync_subjects_to_db()
    apply_indexes()
    load_settings_cache()
    defaults = {
        "voting_open": "1",
        "auto_voting_enabled": "0",
        "auto_voting_start": "09:00",
        "auto_voting_end": "18:00",
    }
    for key, value in defaults.items():
        if get_setting(key, "") == "":
            set_setting(key, value)
    load_settings_cache()
    get_subjects_from_db(force=True)


# =========================
# BAHOLASH (1-5)
# =========================
SCORE_LABELS = {1: "Juda yomon", 2: "Yomon", 3: "O'rtacha", 4: "Yaxshi", 5: "A'lo"}
SCORE_COMMENT_MAX_LENGTH = 500
# Reyting uchun vaznli o'rtacha (Bayes): kam baho olgan o'qituvchi tasodifan
# birinchi o'ringa chiqib qolmasligi uchun umumiy o'rtachaga tortiladi.
SCORE_PRIOR_WEIGHT = 3


def is_rating_open() -> bool:
    return is_voting_open()


def save_score(user_id: int, full_name: str, username: str, subject_key: str, teacher_key: str,
               score: int, comment: str = "") -> None:
    now = uz_now().strftime("%Y-%m-%d %H:%M:%S")
    execute_query(
        """
        INSERT INTO teacher_scores (user_id, full_name, username, subject_key, teacher_key, score, comment, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
        ON CONFLICT (user_id, subject_key, teacher_key) DO UPDATE SET
            full_name = EXCLUDED.full_name,
            username = EXCLUDED.username,
            score = EXCLUDED.score,
            comment = EXCLUDED.comment,
            updated_at = EXCLUDED.updated_at
        """,
        (user_id, full_name, username, normalize_subject_key(subject_key), teacher_key, int(score), comment or "", now),
    )
    invalidate_stats_cache()


def get_user_scores(user_id: int) -> dict[str, dict]:
    rows = execute_query_plain(
        "SELECT subject_key, teacher_key, score, comment, updated_at FROM teacher_scores WHERE user_id = $1",
        (user_id,), fetch='all'
    ) or []
    return {
        f"{sk}/{tk}": {"score": int(score), "comment": comment or "", "updated_at": updated_at or ""}
        for sk, tk, score, comment, updated_at in rows
    }


def get_score_stats() -> dict[tuple[str, str], dict]:
    """{(subject_key, teacher_key): {count, sum, dist:[n1..n5]}} — keshlangan."""
    cache_key = "score_stats"
    if cache_key in STATS_CACHE:
        return STATS_CACHE[cache_key]
    rows = execute_query_plain(
        "SELECT subject_key, teacher_key, score, COUNT(*) FROM teacher_scores GROUP BY subject_key, teacher_key, score",
        fetch='all'
    ) or []
    stats: dict[tuple[str, str], dict] = {}
    for sk, tk, score, cnt in rows:
        st = stats.setdefault((sk, tk), {"count": 0, "sum": 0, "dist": [0, 0, 0, 0, 0]})
        st["count"] += int(cnt)
        st["sum"] += int(score) * int(cnt)
        st["dist"][int(score) - 1] += int(cnt)
    STATS_CACHE[cache_key] = stats
    return stats


def get_score_totals() -> dict:
    cache_key = "score_totals"
    if cache_key in STATS_CACHE:
        return STATS_CACHE[cache_key]
    row = execute_query_plain(
        "SELECT COUNT(*), COUNT(DISTINCT user_id), COALESCE(AVG(score), 0) FROM teacher_scores", fetch='one'
    )
    totals = {
        "ratings": int(row[0] or 0) if row else 0,
        "raters": int(row[1] or 0) if row else 0,
        "avg": round(float(row[2] or 0), 2) if row else 0.0,
    }
    STATS_CACHE[cache_key] = totals
    return totals


def teacher_score_summary(stat: Optional[dict], global_avg: float) -> dict:
    count = stat["count"] if stat else 0
    total = stat["sum"] if stat else 0
    avg = round(total / count, 2) if count else 0.0
    prior = global_avg or 3.0
    weighted = round((SCORE_PRIOR_WEIGHT * prior + total) / (SCORE_PRIOR_WEIGHT + count), 3) if count else 0.0
    return {
        "count": count,
        "avg": avg,
        "weighted": weighted,
        "dist": list(stat["dist"]) if stat else [0, 0, 0, 0, 0],
    }


def delete_score(user_id: int, subject_key: str, teacher_key: str) -> int:
    n = execute_query(
        "DELETE FROM teacher_scores WHERE user_id = $1 AND subject_key = $2 AND teacher_key = $3",
        (user_id, normalize_subject_key(subject_key), teacher_key),
    )
    invalidate_stats_cache()
    return n


def reset_scores() -> None:
    execute_query("DELETE FROM teacher_scores")
    invalidate_stats_cache()


# =========================
# EKSPORT: BAHOLAR
# =========================
SCORES_XLSX_FILE = os.path.join(DATA_DIR, "baholar.xlsx")
TEACHER_RATINGS_XLSX_FILE = os.path.join(DATA_DIR, "oqituvchilar_reytingi.xlsx")


def _save_table(path_xlsx: str, sheet_title: str, headers: list, rows: list) -> str:
    if Workbook is None:
        path = path_xlsx.replace(".xlsx", ".csv")
        with open(path, "w", newline="", encoding="utf-8-sig") as f:
            writer = csv.writer(f)
            writer.writerow(headers)
            writer.writerows(rows)
        return path
    wb = Workbook()
    ws = wb.active
    ws.title = sheet_title[:31]
    ws_append_header(ws, headers)
    for r in rows:
        ws.append(r)
    for col in ws.columns:
        width = max(len(str(c.value or "")) for c in col)
        ws.column_dimensions[col[0].column_letter].width = min(60, max(10, width + 2))
    ws.freeze_panes = "A2"
    wb.save(path_xlsx)
    return path_xlsx


def export_scores_to_excel() -> str:
    rows = execute_query_plain(
        """
        SELECT user_id, full_name, username, subject_key, teacher_key, score, comment, created_at, updated_at
        FROM teacher_scores ORDER BY updated_at DESC NULLS LAST
        """,
        fetch='all'
    ) or []
    data = []
    for uid, full_name, username, sk, tk, score, comment, created_at, updated_at in rows:
        data.append([
            uid, full_name or "", f"@{username}" if username else "",
            get_subject_name(sk), get_teacher_name(sk, tk),
            int(score), SCORE_LABELS.get(int(score), ""), comment or "", created_at or "", updated_at or "",
        ])
    headers = ["Telegram ID", "F.I.Sh", "Username", "Kafedra", "O'qituvchi", "Baho", "Baho matni", "Izoh", "Birinchi baho", "Oxirgi o'zgarish"]
    return _save_table(SCORES_XLSX_FILE, "Baholar", headers, data)


def export_teacher_ratings_to_excel() -> str:
    stats = get_score_stats()
    global_avg = get_score_totals()["avg"]
    items = []
    for sk, tk, tname in get_all_teachers_flat():
        s = teacher_score_summary(stats.get((sk, tk)), global_avg)
        students = get_teacher_student_count(sk, tk)
        participation = round(s["count"] / students * 100, 1) if students else ""
        items.append((s["weighted"], s["count"], [
            get_subject_name(sk), tname, s["avg"] or "", s["count"], *s["dist"], students or "", participation,
        ]))
    items.sort(key=lambda x: (x[0], x[1]), reverse=True)
    data = [[i + 1, *row] for i, (_, _, row) in enumerate(items)]
    headers = ["O'rin", "Kafedra", "O'qituvchi", "O'rtacha baho", "Baholar soni",
               "1 ⭐", "2 ⭐", "3 ⭐", "4 ⭐", "5 ⭐", "O'quvchilar soni", "Ishtirok, %"]
    return _save_table(TEACHER_RATINGS_XLSX_FILE, "O'qituvchilar reytingi", headers, data)


def export_users_to_excel() -> str:
    rows = execute_query_plain(
        """
        SELECT up.user_id, up.script, up.access_granted,
               MAX(ts.full_name), MAX(ts.username), COUNT(ts.score), ROUND(AVG(ts.score)::numeric, 2), MAX(ts.updated_at)
        FROM user_prefs up
        LEFT JOIN teacher_scores ts ON ts.user_id = up.user_id
        GROUP BY up.user_id, up.script, up.access_granted
        ORDER BY COUNT(ts.score) DESC, up.user_id
        """,
        fetch='all'
    ) or []
    data = [
        [uid, full_name or "", f"@{username}" if username else "", "Kirill" if script == "cyrillic" else "Lotin",
         "Ha" if access else "Yo'q", int(cnt or 0), float(avg) if avg is not None else "", last or ""]
        for uid, script, access, full_name, username, cnt, avg, last in rows
    ]
    headers = ["Telegram ID", "F.I.Sh", "Username", "Yozuv", "Obuna tasdiqlangan", "Bergan baholari", "O'rtacha bergan bahosi", "Oxirgi baho"]
    return _save_table(USERS_XLSX_FILE, "Foydalanuvchilar", headers, data)


def create_backup_zip() -> str:
    paths = [
        export_scores_to_excel(),
        export_teacher_ratings_to_excel(),
        export_users_to_excel(),
        export_complaints_to_docx(),
        export_complaints_filtered_to_excel("teacher_complaint"),
        export_complaints_filtered_to_excel("suggestion"),
    ]
    with zipfile.ZipFile(BACKUP_ZIP_FILE, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in paths:
            if path and os.path.exists(path):
                zf.write(path, arcname=os.path.basename(path))
    return BACKUP_ZIP_FILE


# =========================
# BOT: faqat Mini App ni ochib beradi
# =========================
def app_keyboard(user_id: int, screen: str = "") -> Optional[InlineKeyboardMarkup]:
    if not WEBAPP_URL:
        return None
    url = WEBAPP_URL + (f"/?screen={screen}" if screen else "/")
    kb = InlineKeyboardBuilder()
    kb.row(InlineKeyboardButton(text=tr(user_id, "📱 Ilovani ochish"), web_app=WebAppInfo(url=url)))
    if is_admin(user_id):
        kb.row(InlineKeyboardButton(text="🛠 Admin panel", web_app=WebAppInfo(url=WEBAPP_URL + "/?screen=admin")))
    return kb.as_markup()


def get_app_text(user_id: int) -> str:
    if not WEBAPP_URL:
        return tr(user_id, "⚙️ Ilova hozircha sozlanmoqda. Birozdan so'ng qayta urinib ko'ring.")
    return tr(
        user_id,
        "🎓 <b>Qashqadaryo viloyati Pedagogik mahorat markazi</b>\n\n"
        "O'qituvchilarning dars o'tishini <b>1 dan 5 gacha</b> baholang. "
        "Fikringiz ta'lim sifatini yaxshilashga yordam beradi.\n\n"
        "⭐ Baholash, 📊 natijalar va 📩 murojaatlar — barchasi ilovada.\n\n"
        "👇 Boshlash uchun <b>«📱 Ilovani ochish»</b> tugmasini bosing."
    )


async def send_app_message(message: Message) -> None:
    user_id = message.from_user.id
    await asyncio.to_thread(ensure_user, user_id)
    text = await asyncio.to_thread(get_app_text, user_id)
    markup = await asyncio.to_thread(app_keyboard, user_id)
    await message.answer(text, parse_mode="HTML", reply_markup=markup)


@dp.message(Command("start", "help", "menu"))
async def start_handler(message: Message):
    await send_app_message(message)


@dp.message(Command("admin"))
async def admin_handler(message: Message):
    if not is_admin(message.from_user.id):
        await send_app_message(message)
        return
    markup = await asyncio.to_thread(app_keyboard, message.from_user.id, "admin")
    await message.answer(
        "🛠 <b>Admin panel</b> ilovada: statistika, baholar, o'qituvchilar, murojaatlar va fayllar.",
        parse_mode="HTML",
        reply_markup=markup,
    )


@dp.message(Command("check_channel"))
async def check_channel_handler(message: Message):
    if not is_admin(message.from_user.id):
        return
    channel = await asyncio.to_thread(get_channel_username)
    try:
        member = await bot.get_chat_member(channel, bot.id)
        if member.status in {ChatMemberStatus.ADMINISTRATOR, ChatMemberStatus.CREATOR}:
            await message.answer(f"✅ Bot {channel} kanalida admin. Obuna tekshiruvi ishlaydi.")
        else:
            await message.answer(f"⚠️ Bot {channel} kanalini ko'ryapti, lekin admin emas. Botni kanalga admin qiling.")
    except Exception as e:
        await message.answer(f"❌ {channel} kanalini tekshirib bo'lmadi. Botni kanalga admin qiling.\nXato: {e}")


@dp.message()
async def any_message_handler(message: Message):
    await send_app_message(message)


@dp.callback_query()
async def old_buttons_handler(callback: CallbackQuery):
    """Eski xabarlardagi tugmalar: endi hamma narsa ilovada."""
    user_id = callback.from_user.id
    await callback.answer(tr(user_id, "Bot yangilandi — endi hamma narsa ilovada."), show_alert=False)
    if callback.message:
        text = await asyncio.to_thread(get_app_text, user_id)
        markup = await asyncio.to_thread(app_keyboard, user_id)
        try:
            await callback.message.edit_text(text, parse_mode="HTML", reply_markup=markup)
        except TelegramBadRequest:
            await callback.message.answer(text, parse_mode="HTML", reply_markup=markup)


# =========================
# MAIN
# =========================
WEB_RUNNER = None


async def setup_webapp() -> None:
    """Mini App web serverini ishga tushiradi va bot menyusiga tugma qo'yadi."""
    global WEB_RUNNER
    from webapp import start_web_server

    bot_username = ""
    try:
        bot_username = (await bot.get_me()).username or ""
    except Exception as e:
        logging.warning("get_me xatosi: %s", e)
    WEB_RUNNER = await start_web_server(sys.modules[__name__], WEBAPP_PORT, bot_username)

    try:
        if WEBAPP_URL:
            await bot.set_chat_menu_button(
                menu_button=MenuButtonWebApp(text="Ilova", web_app=WebAppInfo(url=WEBAPP_URL))
            )
            logging.info("Mini App menyu tugmasi o'rnatildi: %s", WEBAPP_URL)
        else:
            await bot.set_chat_menu_button(menu_button=MenuButtonDefault())
            logging.warning("WEBAPP_URL topilmadi: Mini App tugmalari ko'rsatilmaydi.")
    except Exception as e:
        logging.warning("Menyu tugmasini o'rnatib bo'lmadi: %s", e)


async def on_startup():
    await init_pool(DATABASE_URL, min_size=5, max_size=20, command_timeout=30)
    await asyncio.to_thread(init_db)
    asyncio.create_task(auto_voting_scheduler())
    await setup_webapp()
    logging.info("Bot ishga tushdi. PostgreSQL asyncpg pool, cache va indexes tayyor.")


async def main():
    await on_startup()
    try:
        await dp.start_polling(bot)
    finally:
        if WEB_RUNNER is not None:
            await WEB_RUNNER.cleanup()
        await close_pool()

if __name__ == "__main__":
    asyncio.run(main())
