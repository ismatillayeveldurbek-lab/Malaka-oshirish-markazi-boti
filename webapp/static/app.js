/* Qashqadaryo PMM — Telegram Mini App */
(() => {
  'use strict';

  const tg = window.Telegram && window.Telegram.WebApp;
  const initData = (tg && tg.initData) || '';
  const app = document.getElementById('app');
  const sheetRoot = document.getElementById('sheet-root');
  const toastEl = document.getElementById('toast');

  const S = {
    me: null,
    sheetCancel: null,
    script: 'latin',
    stack: [],
    results: null,
    myComplaints: null,
    drafts: {},
    admin: { overview: null, complaints: null, scores: null, subjects: null },
    timers: [],
    renderId: 0,
    mainHandler: null,
    busy: false,
  };

  const SUBJECT_ICONS = ['🗣️', '🧠', '🔬', '🛠️', '🧸', '📚', '🎨', '🌍', '🧪', '📐'];
  const MEDALS = ['🥇', '🥈', '🥉'];

  // ---------- Telegram helpers ----------
  const ver = (v) => !!(tg && tg.isVersionAtLeast && tg.isVersionAtLeast(v));
  const hasMain = !!(tg && tg.MainButton && initData && ver('6.0'));
  const hasBack = !!(tg && tg.BackButton && initData && ver('6.1'));

  function hap(kind) {
    try {
      if (!tg || !tg.HapticFeedback || !ver('6.1')) return;
      if (kind === 'success' || kind === 'error' || kind === 'warning') tg.HapticFeedback.notificationOccurred(kind);
      else if (kind === 'select') tg.HapticFeedback.selectionChanged();
      else tg.HapticFeedback.impactOccurred(kind || 'light');
    } catch (_) { /* ignore */ }
  }

  function confirmDialog(message) {
    return new Promise((resolve) => {
      if (tg && initData && ver('6.2')) tg.showConfirm(T(message), (okPressed) => resolve(!!okPressed));
      else resolve(window.confirm(T(message)));
    });
  }

  function openLink(url) {
    if (!url) return;
    hap('light');
    if (tg && initData) {
      if (/^https:\/\/t\.me\//.test(url) && ver('6.1')) tg.openTelegramLink(url);
      else tg.openLink(url);
    } else {
      window.open(url, '_blank', 'noopener');
    }
  }

  // ---------- Lotin -> Kirill ----------
  const PAIRS = [
    ['O‘', 'Ў'], ['o‘', 'ў'], ['G‘', 'Ғ'], ['g‘', 'ғ'],
    ["O'", 'Ў'], ["o'", 'ў'], ["G'", 'Ғ'], ["g'", 'ғ'],
    ['Sh', 'Ш'], ['sh', 'ш'], ['Ch', 'Ч'], ['ch', 'ч'],
    ['Ya', 'Я'], ['ya', 'я'], ['Yo', 'Ё'], ['yo', 'ё'],
    ['Yu', 'Ю'], ['yu', 'ю'], ['Ts', 'Ц'], ['ts', 'ц'],
  ];
  const MAP = {
    A: 'А', a: 'а', B: 'Б', b: 'б', D: 'Д', d: 'д', E: 'Е', e: 'е', F: 'Ф', f: 'ф',
    G: 'Г', g: 'г', H: 'Ҳ', h: 'ҳ', I: 'И', i: 'и', J: 'Ж', j: 'ж', K: 'К', k: 'к',
    L: 'Л', l: 'л', M: 'М', m: 'м', N: 'Н', n: 'н', O: 'О', o: 'о', P: 'П', p: 'п',
    Q: 'Қ', q: 'қ', R: 'Р', r: 'р', S: 'С', s: 'с', T: 'Т', t: 'т', U: 'У', u: 'у',
    V: 'В', v: 'в', X: 'Х', x: 'х', Y: 'Й', y: 'й', Z: 'З', z: 'з',
    '`': 'ъ', "'": 'ъ', '’': 'ъ',
  };
  function toCyr(text) {
    let s = String(text);
    for (const [a, b] of PAIRS) s = s.split(a).join(b);
    let out = '';
    for (const ch of s) out += MAP[ch] || ch;
    return out;
  }
  const T = (s) => (S.script === 'cyrillic' ? toCyr(s) : String(s));

  // ---------- utils ----------
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  const t = (s) => esc(T(s)); // tarjima + escape
  const pct = (v) => `${(Number(v) || 0).toFixed(1)}%`;
  const plural = (n, word) => `${n} ta ${word}`;
  function initials(name) {
    const p = String(name || '?').trim().split(/\s+/);
    return ((p[0] || '?')[0] + ((p[1] || '')[0] || '')).toUpperCase();
  }
  function fmtDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(s || '');
    if (!m) return s || '';
    return `${m[3]}.${m[2]}.${m[1]}${m[4] ? `, ${m[4]}:${m[5]}` : ''}`;
  }
  function norm(s) {
    return String(s || '').toLowerCase().replace(/[‘’`ʻʼ]/g, "'");
  }
  function debounce(fn, ms) {
    let id;
    return (...a) => { clearTimeout(id); id = setTimeout(() => fn(...a), ms); };
  }
  function subjectIcon(key) {
    const subjects = (S.me && S.me.subjects) || [];
    const i = subjects.findIndex((s) => s.key === key);
    return SUBJECT_ICONS[(i < 0 ? 0 : i) % SUBJECT_ICONS.length];
  }
  function findSubject(key) {
    return ((S.me && S.me.subjects) || []).find((s) => s.key === key);
  }
  function findTeacher(sKey, tKey) {
    const s = findSubject(sKey);
    return s && s.teachers.find((x) => x.key === tKey);
  }

  let toastTimer;
  function toast(msg, kind) {
    toastEl.textContent = T(msg);
    toastEl.className = `toast show ${kind || ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, Math.min(7000, Math.max(2600, String(msg).length * 55)));
  }

  // ---------- API ----------
  async function api(path, body) {
    let res;
    try {
      res = await fetch(path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `tma ${initData}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (_) {
      const e = new Error("Internet aloqasini tekshiring.");
      e.code = 'network';
      throw e;
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* ignore */ }
    if (!res.ok || !data || !data.ok) {
      const e = new Error((data && data.message) || 'Xatolik yuz berdi.');
      e.code = (data && data.error) || 'error';
      e.status = res.status;
      throw e;
    }
    return data;
  }

  async function loadMe() {
    const data = await api('/api/me');
    S.me = data;
    S.script = data.script || 'latin';
    return data;
  }

  async function loadResults(force) {
    if (!force && S.results && Date.now() - S.results._at < 5000) return S.results;
    const data = await api('/api/results');
    data._at = Date.now();
    S.results = data;
    if (S.me) {
      S.me.totals = data.totals;
      S.me.voting = data.voting;
    }
    return data;
  }

  // ---------- navigation ----------
  const SCREENS = {};
  const current = () => S.stack[S.stack.length - 1];

  function go(name, params) {
    hap('light');
    S.stack.push({ name, params: params || {} });
    render();
  }
  function back() {
    if (S.sheetCancel) { S.sheetCancel(); return; }
    if (S.stack.length > 1) {
      S.stack.pop();
      render(true);
    } else if (tg && initData) {
      tg.close();
    }
  }
  function reset(stack) {
    S.stack = stack.map((x) => (typeof x === 'string' ? { name: x, params: {} } : x));
    render(true);
  }
  function setParams(patch) {
    Object.assign(current().params, patch);
    render(false, true);
  }

  function setMain(text, handler, opts) {
    S.mainHandler = handler || null;
    const o = opts || {};
    if (hasMain) {
      const mb = tg.MainButton;
      if (!text) {
        mb.hideProgress();
        mb.hide();
        return;
      }
      mb.setParams({
        text: T(text),
        is_active: !o.disabled,
        is_visible: true,
        color: o.color || tg.themeParams.button_color || '#2481cc',
        text_color: o.textColor || tg.themeParams.button_text_color || '#ffffff',
      });
      if (o.progress) mb.showProgress(false); else mb.hideProgress();
    } else {
      const old = document.getElementById('fallback-main');
      if (old) old.remove();
      if (!text) return;
      const scr = app.querySelector('.screen');
      if (!scr) return;
      const b = document.createElement('button');
      b.id = 'fallback-main';
      b.className = 'btn fallback-btn';
      b.textContent = o.progress ? T('Kuting...') : T(text);
      b.disabled = !!(o.disabled || o.progress);
      b.addEventListener('click', () => S.mainHandler && S.mainHandler());
      scr.appendChild(b);
    }
  }
  function mainProgress(on) {
    if (hasMain) {
      if (on) { tg.MainButton.showProgress(false); tg.MainButton.disable(); } else { tg.MainButton.hideProgress(); tg.MainButton.enable(); }
    } else {
      const b = document.getElementById('fallback-main');
      if (b) { b.disabled = on; if (on) b.dataset.text = b.textContent; b.textContent = on ? T('Kuting...') : (b.dataset.text || b.textContent); }
    }
  }

  function clearTimers() {
    S.timers.forEach((id) => clearInterval(id));
    S.timers = [];
  }

  function render(isBack, keepScroll) {
    clearTimers();
    const cur = current();
    const screen = SCREENS[cur.name] || SCREENS.home;
    const rid = ++S.renderId;
    const scroll = window.scrollY;
    S.mainHandler = null;
    const html = screen.view(cur.params);
    const navbar = S.stack.length > 1 ? navbarView(SCREEN_TITLES[cur.name] || '') : '';
    app.innerHTML = `${navbar}<div class="screen ${isBack ? 'back' : ''}${keepScroll ? ' keep' : ''}">${html}</div>`;
    if (keepScroll) {
      app.querySelector('.screen').style.animation = 'none';
      window.scrollTo(0, scroll);
    } else {
      window.scrollTo(0, 0);
    }
    if (hasBack) {
      if (S.stack.length > 1) tg.BackButton.show(); else tg.BackButton.hide();
    }
    setMain(null);
    updateFsUi();
    onScroll();
    const chip = app.querySelector('.chips .chip.active');
    if (chip) {
      const box = chip.parentElement;
      box.scrollLeft = Math.max(0, chip.offsetLeft - (box.clientWidth - chip.offsetWidth) / 2);
    }
    if (screen.mount) screen.mount(cur.params, rid);
  }
  const alive = (rid) => rid === S.renderId;

  // ---------- sheet (prompt) ----------
  function closeSheet() { sheetRoot.innerHTML = ''; S.sheetCancel = null; }
  function sheetPrompt({ title, value, placeholder, okText, type, hint }) {
    return new Promise((resolve) => {
      sheetRoot.innerHTML = `
        <div class="sheet-backdrop" data-close>
          <div class="sheet" role="dialog" aria-modal="true">
            <div class="grip"></div>
            <div class="h2">${t(title)}</div>
            ${hint ? `<p class="sub">${t(hint)}</p>` : ''}
            <input class="input" id="sheet-input" type="${type || 'text'}" ${type === 'number' ? 'inputmode="numeric" min="0"' : ''}
              value="${esc(value == null ? '' : value)}" placeholder="${t(placeholder || '')}" autocomplete="off">
            <div class="btn-row" style="margin-top:14px">
              <button class="btn secondary" data-sheet="cancel">${t('Bekor qilish')}</button>
              <button class="btn" data-sheet="ok">${t(okText || 'Saqlash')}</button>
            </div>
          </div>
        </div>`;
      const input = sheetRoot.querySelector('#sheet-input');
      setTimeout(() => { input.focus(); input.select && input.select(); }, 60);
      const done = (v) => { closeSheet(); resolve(v); };
      S.sheetCancel = () => done(null);
      sheetRoot.querySelector('[data-sheet="ok"]').onclick = () => done(input.value.trim());
      sheetRoot.querySelector('[data-sheet="cancel"]').onclick = () => done(null);
      sheetRoot.querySelector('.sheet-backdrop').onclick = (e) => { if (e.target.hasAttribute('data-close')) done(null); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value.trim()); });
    });
  }

  function sheetMenu(title, items) {
    return new Promise((resolve) => {
      sheetRoot.innerHTML = `
        <div class="sheet-backdrop" data-close>
          <div class="sheet" role="dialog" aria-modal="true">
            <div class="grip"></div>
            <div class="h2 ellipsis">${t(title)}</div>
            <div class="list" style="box-shadow:none;background:var(--bg)">
              ${items.map((it, i) => `
                <button class="row tap" data-i="${i}">
                  <span class="icon-box ${it.danger ? 'danger' : ''}">${it.icon}</span>
                  <span class="grow title" style="${it.danger ? 'color:var(--danger)' : ''}">${t(it.label)}</span>
                </button>`).join('')}
            </div>
            <button class="btn secondary" style="margin-top:12px" data-i="-1">${t('Yopish')}</button>
          </div>
        </div>`;
      S.sheetCancel = () => { closeSheet(); resolve(null); };
      sheetRoot.querySelectorAll('[data-i]').forEach((el) => {
        el.onclick = () => { const i = Number(el.dataset.i); closeSheet(); resolve(i >= 0 ? items[i].value : null); };
      });
      sheetRoot.querySelector('.sheet-backdrop').onclick = (e) => { if (e.target.hasAttribute('data-close')) { closeSheet(); resolve(null); } };
    });
  }

  // ---------- tanlash paneli (native <select> o'rniga) ----------
  const CHECK_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
  const CHEVRON_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';

  function pickerField({ act, label, value, placeholder, icon, disabled, data }) {
    const attrs = Object.entries(data || {}).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
    return `<button type="button" class="picker ${value ? '' : 'empty'}" data-act="${act}" ${attrs} ${disabled ? 'disabled' : ''} aria-haspopup="dialog">
      ${icon ? `<span class="picker-icon">${icon}</span>` : ''}
      <span class="picker-text">${label ? `<span class="picker-label">${t(label)}</span>` : ''}<span class="picker-value">${value ? t(value) : t(placeholder || 'Tanlang')}</span></span>
      <span class="picker-chev">${CHEVRON_SVG}</span>
    </button>`;
  }

  function sheetPick({ title, items, value, searchPlaceholder }) {
    return new Promise((resolve) => {
      const withSearch = items.length > 7;
      sheetRoot.innerHTML = `
        <div class="sheet-backdrop" data-close>
          <div class="sheet pick-sheet" role="dialog" aria-modal="true" aria-label="${t(title)}">
            <div class="grip"></div>
            <div class="pick-head">
              <div class="h2" style="margin:0">${t(title)}</div>
              <button class="icon-btn" data-pick-close aria-label="${t('Yopish')}">✕</button>
            </div>
            ${withSearch ? `<div class="search pick-search"><span class="muted">🔍</span><input id="pick-q" placeholder="${t(searchPlaceholder || 'Qidirish')}" autocomplete="off"></div>` : ''}
            <div class="pick-list" role="listbox">
              ${items.map((it, i) => `
                <button class="pick-row ${String(it.value) === String(value) ? 'selected' : ''}" data-i="${i}" role="option" aria-selected="${String(it.value) === String(value)}" data-name="${esc(norm(`${it.label} ${T(it.label)}`))}">
                  ${it.icon ? `<span class="pick-icon">${it.icon}</span>` : ''}
                  <span class="pick-text"><span class="pick-title">${it.raw ? it.label : t(it.label)}</span>${it.desc ? `<span class="pick-desc">${t(it.desc)}</span>` : ''}</span>
                  <span class="pick-check">${CHECK_SVG}</span>
                </button>`).join('')}
              <div class="pick-empty" style="display:none">${t('Hech narsa topilmadi')}</div>
            </div>
          </div>
        </div>`;
      const done = (v) => { closeSheet(); resolve(v); };
      S.sheetCancel = () => done(undefined);
      sheetRoot.querySelectorAll('.pick-row').forEach((el) => {
        el.onclick = () => {
          hap('select');
          el.classList.add('tapped');
          setTimeout(() => done(items[Number(el.dataset.i)].value), 120);
        };
      });
      sheetRoot.querySelector('[data-pick-close]').onclick = () => done(undefined);
      sheetRoot.querySelector('.sheet-backdrop').onclick = (e) => { if (e.target.hasAttribute('data-close')) done(undefined); };
      const q = sheetRoot.querySelector('#pick-q');
      if (q) {
        q.addEventListener('input', () => {
          const needle = norm(q.value.trim());
          let shown = 0;
          sheetRoot.querySelectorAll('.pick-row').forEach((r) => {
            const hit = !needle || r.dataset.name.includes(needle);
            r.style.display = hit ? '' : 'none';
            if (hit) shown++;
          });
          sheetRoot.querySelector('.pick-empty').style.display = shown ? 'none' : '';
        });
      }
      const sel = sheetRoot.querySelector('.pick-row.selected');
      if (sel) sel.scrollIntoView({ block: 'center' });
    });
  }

  // ---------- to'liq ekran ----------
  const FS_KEY = 'pmm_fullscreen';
  const tgFs = () => !!(tg && initData && ver('8.0') && typeof tg.requestFullscreen === 'function');
  const docFs = () => !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
  const fsSupported = () => tgFs() || docFs();
  const isFs = () => (tgFs() ? !!tg.isFullscreen : !!document.fullscreenElement);
  const isMobile = () => !!(tg && /^(ios|android|android_x)$/.test(tg.platform || ''));
  function fsPref() {
    try {
      const v = localStorage.getItem(FS_KEY);
      if (v === '1' || v === '0') return v === '1';
    } catch (_) { /* ignore */ }
    return isMobile();
  }
  function saveFsPref(on) {
    try { localStorage.setItem(FS_KEY, on ? '1' : '0'); } catch (_) { /* ignore */ }
  }
  let fsByUser = false;
  function fsFailed(reason) {
    if (reason === 'ALREADY_FULLSCREEN') { updateFsUi(); return; }
    if (fsByUser) { hap('error'); toast('Qurilmangiz to\'liq ekran rejimini qo\'llab-quvvatlamaydi', 'error'); }
    fsByUser = false;
    updateFsUi();
  }
  function setFullscreen(on, byUser) {
    fsByUser = !!byUser;
    if (byUser) { hap('light'); saveFsPref(on); }
    if (!fsSupported()) { fsFailed('UNSUPPORTED'); return; }
    try {
      if (tgFs()) {
        if (on) tg.requestFullscreen(); else tg.exitFullscreen();
      } else if (on) {
        const pr = document.documentElement.requestFullscreen();
        if (pr && pr.catch) pr.catch(() => fsFailed('UNSUPPORTED'));
      } else if (document.fullscreenElement) {
        const pr = document.exitFullscreen();
        if (pr && pr.catch) pr.catch(() => {});
      }
    } catch (_) {
      fsFailed('UNSUPPORTED');
    }
  }
  const FS_ENTER = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
  const FS_EXIT = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';
  function fsButton() {
    if (!fsSupported()) return '';
    const on = isFs();
    const label = t(on ? 'To\'liq ekrandan chiqish' : 'To\'liq ekran');
    return `<button class="icon-btn fs-btn" data-act="fullscreen" aria-label="${label}" title="${label}">${on ? FS_EXIT : FS_ENTER}</button>`;
  }
  function updateFsUi() {
    const on = fsSupported() && isFs();
    document.documentElement.classList.toggle('is-fs', on);
    const label = T(on ? 'To\'liq ekrandan chiqish' : 'To\'liq ekran');
    document.querySelectorAll('[data-act="fullscreen"]').forEach((b) => {
      b.innerHTML = on ? FS_EXIT : FS_ENTER;
      b.setAttribute('aria-label', label);
      b.title = label;
    });
    const sw = document.getElementById('sw-fs');
    if (sw) sw.checked = on;
  }

  // ---------- navigatsiya paneli ----------
  const SCREEN_TITLES = {
    rate_subjects: 'Baholash', rate_teachers: 'Baholash', rate_teacher: 'Baholash', rate_done: 'Baho qabul qilindi',
    my_scores: 'Mening baholarim', teacher: 'O\'qituvchi', results: 'Natijalar', top: 'TOP 10', complaint: 'Murojaatlar',
    complaint_form: 'Murojaat', settings: 'Sozlamalar', admin: 'Admin panel', gate: 'Obuna',
  };
  const BACK_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
  function navbarView(title) {
    return `<div class="navbar">
      <button class="nav-back" data-act="back" aria-label="${t('Orqaga')}">${BACK_ICON}<span>${t('Orqaga')}</span></button>
      <span class="nav-title ellipsis">${t(title)}</span>
      <span class="nav-right">${fsButton()}</span>
    </div>`;
  }
  function onScroll() {
    document.documentElement.classList.toggle('scrolled', window.scrollY > 36);
  }
  window.addEventListener('scroll', onScroll, { passive: true });

  // ---------- shared views ----------
  function votingPill(v, compact) {
    if (!v) return '';
    const title = t(v.open ? 'Baholash ochiq' : 'Baholash yopiq');
    const label = compact ? t(v.open ? 'Ochiq' : 'Yopiq') : title;
    return v.open
      ? `<span class="pill ok" title="${title}"><span class="dot"></span>${label}</span>`
      : `<span class="pill danger" title="${title}"><span class="dot"></span>${label}</span>`;
  }
  function emptyView(icon, title, text) {
    return `<div class="empty"><div class="e-icon">${icon}</div><div class="title" style="font-weight:650;color:var(--text)">${t(title)}</div>${text ? `<div class="small" style="margin-top:4px">${t(text)}</div>` : ''}</div>`;
  }
  const skeleton = (n, h) => Array.from({ length: n }, () => `<div class="skeleton" style="height:${h || 64}px;margin-bottom:10px"></div>`).join('');
  const refreshIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>';

  function errorView(err, retryAct) {
    return `<div class="card center" style="padding:28px 16px">
      <div style="font-size:38px">😕</div>
      <div class="title" style="font-weight:650;margin:6px 0 4px">${t('Ma\'lumotni yuklab bo\'lmadi')}</div>
      <div class="muted small" style="margin-bottom:14px">${t(err.message || '')}</div>
      <button class="btn secondary sm" data-act="${retryAct || 'reload'}">${t('Qayta urinish')}</button>
    </div>`;
  }

  // =====================================================================
  // SCREENS
  // =====================================================================

  // ----- Telegramdan tashqarida ochilganda -----
  SCREENS.outside = {
    view: (p) => `
      <div class="success">
        <div style="font-size:56px">📱</div>
        <div class="h1">Qashqadaryo PMM</div>
        <p class="sub">Bu ilova Telegram ichida ishlaydi. Botni oching va «Ilova» tugmasini bosing.</p>
        ${p.bot ? `<a class="btn" href="https://t.me/${esc(p.bot)}">@${esc(p.bot)} botini ochish</a>` : ''}
      </div>`,
  };

  // ----- Obuna sharti -----
  SCREENS.gate = {
    view: () => {
      const ch = S.me.channel;
      return `
        <div class="gate-top">${fsButton()}</div>
        <div class="center" style="padding:14px 0 6px">
          <div style="font-size:56px;animation:float 2.4s ease-in-out infinite">🎓</div>
          <div class="h1">${t('Xush kelibsiz!')}</div>
          <p class="sub">${t('Qashqadaryo viloyati Pedagogik mahorat markazi. Ovoz berish uchun Telegram kanalimizga obuna bo\'ling.')}</p>
        </div>
        <div class="card center" style="padding:22px 16px">
          <div class="icon-box" style="width:64px;height:64px;font-size:32px;border-radius:20px;margin:0 auto 10px">📢</div>
          <div class="title" style="font-weight:750;font-size:18px">${t(ch.title)}</div>
          <div class="muted" style="margin-bottom:16px">${esc(ch.username)}</div>
          <button class="btn secondary" data-act="link" data-url="${esc(ch.url)}">${t('Kanalga o\'tish')} ›</button>
        </div>
        <div class="list steps" style="margin-top:12px">
          <div class="row"><span class="step-num">1</span><span class="grow">${t('Kanalga o\'ting va «Obuna bo\'lish» tugmasini bosing')}</span></div>
          <div class="row"><span class="step-num">2</span><span class="grow">${t('Shu yerga qaytib, «Obunani tekshirish» tugmasini bosing')}</span></div>
        </div>
        <div class="section-title">${t('Obunasiz ham mumkin')}</div>
        <div class="list">
          <button class="row tap" data-act="go" data-to="results">
            <span class="icon-box">📊</span>
            <span class="grow"><div class="title">${t('Natijalarni ko\'rish')}</div></span>
            <span class="chev">›</span>
          </button>
        </div>`;
    },
    mount: () => setMain('✅ Obunani tekshirish', checkSubscription),
  };

  async function checkSubscription() {
    if (S.busy) return;
    S.busy = true;
    mainProgress(true);
    try {
      const r = await api('/api/check_subscription', {});
      if (r.access) {
        hap('success');
        await loadMe();
        toast('Obuna tasdiqlandi!', 'success');
        reset(['home']);
      } else {
        hap('error');
        toast('Siz hali Telegram kanalga obuna bo\'lmagansiz.', 'error');
        mainProgress(false);
      }
    } catch (e) {
      hap('error');
      toast(e.message, 'error');
      mainProgress(false);
    } finally {
      S.busy = false;
    }
  }

  // ----- Yulduzlar -----
  const STAR_PATH = 'M12 2.6l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.4l-5.9 3.3 1.3-6.6L2.5 9.5l6.6-.8z';
  function starsView(value, size) {
    const w = Math.max(0, Math.min(100, (Number(value) || 0) / 5 * 100));
    return `<span class="stars ${size || ''}" role="img" aria-label="${esc(`${(Number(value) || 0).toFixed(1)} / 5`)}"><span class="stars-bg">★★★★★</span><span class="stars-fg" style="width:${w}%">★★★★★</span></span>`;
  }
  function scoreTone(v) {
    if (!v) return '';
    if (v >= 4) return 'ok';
    if (v >= 3) return 'warn';
    return 'danger';
  }
  const avgText = (v, count) => (count ? (Number(v) || 0).toFixed(1) : '—');
  const scoreLabel = (n) => (S.me && S.me.score_labels && S.me.score_labels[String(n)]) || '';
  const myScore = (sk, tk) => (S.me && S.me.my_scores && S.me.my_scores[`${sk}/${tk}`]) || null;
  const myScoreCount = () => Object.keys((S.me && S.me.my_scores) || {}).length;

  // ----- Bosh sahifa -----
  SCREENS.home = {
    view: () => {
      const me = S.me;
      const v = me.voting;
      const firstName = (me.user.name || '').split(' ')[0];
      const teachersCount = me.subjects.reduce((a, s) => a + s.teachers.length, 0);
      const mine = myScoreCount();
      let hero;
      if (!v.open) {
        hero = `
          <div class="hero closed">
            <div class="hero-title">🔒 ${t('Baholash hozircha yopiq')}</div>
            <div class="hero-text">${v.auto_enabled
              ? t(`Baholash har kuni ${v.auto_start} — ${v.auto_end} oralig'ida ochiq bo'ladi.`)
              : t('Admin baholashni ochgach, shu yerda o\'qituvchilarni baholashingiz mumkin.')}</div>
            <button class="hero-btn" data-act="go" data-to="results">📊 ${t('Natijalar')}</button>
          </div>`;
      } else {
        hero = `
          <div class="hero">
            <div class="pill" style="background:rgba(255,255,255,.2);color:#fff">⭐ ${t('Dars sifatini baholang')}</div>
            <div class="hero-title">${t(mine ? 'Yana baholaysizmi?' : 'O\'qituvchilarni baholang')}</div>
            <div class="hero-text">${t(mine
              ? `Siz ${mine} ta o'qituvchini baholadingiz. Boshqa o'qituvchilarni ham baholashingiz yoki bahoyingizni o'zgartirishingiz mumkin.`
              : 'O\'qituvchi qanday dars o\'tayotganini 1 dan 5 gacha baholang. Fikringiz ta\'lim sifatini yaxshilashga yordam beradi.')}</div>
            <button class="hero-btn" data-act="go" data-to="rate_subjects">⭐ ${t('Baholash')} →</button>
          </div>`;
      }
      return `
        <div class="topbar">
          <div class="avatar">${me.user.photo_url ? `<img src="${esc(me.user.photo_url)}" alt="">` : esc(initials(me.user.name))}</div>
          <div style="flex:1;min-width:0">
            <div class="hello">${t('Assalomu alaykum,')}</div>
            <div class="name ellipsis">${esc(T(firstName || me.user.name))}</div>
          </div>
          ${votingPill(v, true)}
          ${fsButton()}
        </div>
        ${hero}
        <div class="stats" style="margin-top:10px">
          <div class="stat"><div class="v">${me.totals.ratings ? `${(me.totals.avg || 0).toFixed(1)} <span class="stars sm">${starsView(me.totals.avg, 'sm')}</span>` : '—'}</div><div class="l">${t('O\'rtacha baho')}</div></div>
          <div class="stat"><div class="v">${me.totals.ratings}</div><div class="l">${t(`Baho • ${teachersCount} o'qituvchi`)}</div></div>
        </div>
        <div class="section-title">${t('Bo\'limlar')}</div>
        <div class="tiles">
          <button class="tile" data-act="go" data-to="results">
            <span class="icon-box">📊</span>
            <span class="tile-title">${t('Natijalar')}</span>
            <span class="tile-desc">${t('O\'rtacha baholar')}</span>
          </button>
          <button class="tile" data-act="go" data-to="top">
            <span class="icon-box warn">🏆</span>
            <span class="tile-title">${t('TOP 10')}</span>
            <span class="tile-desc">${t('Eng yaxshi o\'qituvchilar')}</span>
          </button>
          <button class="tile" data-act="go" data-to="my_scores">
            <span class="icon-box ok">⭐</span>
            <span class="tile-title">${t('Mening baholarim')}</span>
            <span class="tile-desc">${t(mine ? `${mine} ta baho` : 'Hali baho bermagansiz')}</span>
          </button>
          <button class="tile" data-act="go" data-to="complaint">
            <span class="icon-box">📩</span>
            <span class="tile-title">${t('Murojaat')}</span>
            <span class="tile-desc">${t('Shikoyat va taklif')}</span>
          </button>
          <button class="tile wide" data-act="go" data-to="settings">
            <span class="icon-box">⚙️</span>
            <span class="grow" style="flex:1"><div class="tile-title">${t('Sozlamalar')}</div><div class="tile-desc" style="margin-top:2px">${t('Yozuv, to\'liq ekran')}</div></span>
            <span class="chev">›</span>
          </button>
          ${me.is_admin ? `
          <button class="tile wide" data-act="go" data-to="admin">
            <span class="icon-box ok">🛠</span>
            <span class="grow" style="flex:1"><div class="tile-title">${t('Admin panel')}</div><div class="tile-desc" style="margin-top:2px">${t('Statistika, baholar, fayllar')}</div></span>
            <span class="chev">›</span>
          </button>` : ''}
        </div>
        <div class="footer-note">
          <a href="#" data-act="link" data-url="${esc(me.channel.url)}">📢 ${t(me.channel.title)}</a>
        </div>`;
    },
    mount: (p, rid) => {
      S.timers.push(setInterval(async () => {
        try {
          await loadResults(true);
          if (alive(rid)) render(false, true);
        } catch (_) { /* ignore */ }
      }, 30000));
    },
  };

  // ----- Baholash: shartlar -----
  function rateGuard() {
    const me = S.me;
    if (!me.access) return `${emptyView('🔐', 'Avval obuna bo\'ling', 'Baholash uchun Telegram kanalga obuna bo\'lish kerak.')}<button class="btn" data-act="reset" data-to="gate">${t('Obuna bo\'lish')}</button>`;
    if (!me.voting.open) return `${emptyView('🔒', 'Baholash hozircha yopiq', 'Keyinroq qayta urinib ko\'ring.')}<button class="btn secondary" data-act="go" data-to="results">${t('Natijalarni ko\'rish')}</button>`;
    return '';
  }

  // ----- Baholash: kafedra -----
  SCREENS.rate_subjects = {
    view: () => {
      const guard = rateGuard();
      if (guard) return guard;
      return `
        <div class="pill">1 / 2 ${t('qadam')}</div>
        <div class="h1">${t('Kafedrani tanlang')}</div>
        <p class="sub">${t('Qaysi kafedra o\'qituvchisini baholamoqchisiz?')}</p>
        <div class="list">
          ${S.me.subjects.map((s) => {
            const done = s.teachers.filter((x) => myScore(s.key, x.key)).length;
            return `
            <button class="row tap" data-act="go" data-to="rate_teachers" data-subject="${esc(s.key)}">
              <span class="icon-box">${subjectIcon(s.key)}</span>
              <span class="grow"><div class="title">${t(s.name)}</div><div class="desc">${t(`${s.teachers.length} ta o'qituvchi`)}${done ? ` • <span style="color:var(--ok)">${t(`${done} tasini baholadingiz`)}</span>` : ''}</div></span>
              <span class="chev">›</span>
            </button>`;
          }).join('')}
        </div>`;
    },
  };

  // ----- Baholash: o'qituvchi -----
  SCREENS.rate_teachers = {
    view: (p) => {
      const guard = rateGuard();
      if (guard) return guard;
      const s = findSubject(p.subject);
      if (!s) return emptyView('🤔', 'Kafedra topilmadi');
      return `
        <div class="pill">2 / 2 ${t('qadam')}</div>
        <div class="h1">${t('O\'qituvchini tanlang')}</div>
        <p class="sub">${subjectIcon(s.key)} ${t(s.name)}</p>
        ${s.teachers.length > 6 ? `<div class="search"><span class="muted">🔍</span><input id="tsearch" placeholder="${t('Ism bo\'yicha qidirish')}" autocomplete="off"></div>` : ''}
        <div class="list" id="tlist">
          ${s.teachers.map((x) => {
            const m = myScore(s.key, x.key);
            return `
            <button class="row tap" data-act="go" data-to="rate_teacher" data-subject="${esc(s.key)}" data-teacher="${esc(x.key)}" data-name="${esc(norm(x.name))}">
              <span class="avatar" style="width:40px;height:40px;font-size:14px">${esc(initials(x.name))}</span>
              <span class="grow"><div class="title">${t(x.name)}</div>${m ? `<div class="desc">${starsView(m.score, 'sm')} <span style="margin-left:4px">${t('Siz baholagansiz')}</span></div>` : ''}</span>
              ${m ? '<span class="pill ok" style="padding:3px 8px">✓</span>' : `<span class="link-btn small">${t('Baholash')} ›</span>`}
            </button>`;
          }).join('')}
        </div>
        <div id="tempty" style="display:none">${emptyView('🔍', 'Hech narsa topilmadi')}</div>`;
    },
    mount: () => {
      const inp = document.getElementById('tsearch');
      if (!inp) return;
      inp.addEventListener('input', () => {
        const q = norm(inp.value.trim());
        let shown = 0;
        document.querySelectorAll('#tlist .row').forEach((r) => {
          const hit = !q || r.dataset.name.includes(q) || norm(r.textContent).includes(q);
          r.style.display = hit ? '' : 'none';
          if (hit) shown++;
        });
        document.getElementById('tempty').style.display = shown ? 'none' : '';
      });
    },
  };

  // ----- Baholash: yulduzlar + izoh -----
  const STAR_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR_PATH}"/></svg>`;
  SCREENS.rate_teacher = {
    view: (p) => {
      const guard = rateGuard();
      if (guard) return guard;
      const s = findSubject(p.subject);
      const x = findTeacher(p.subject, p.teacher);
      if (!s || !x) return emptyView('🤔', 'O\'qituvchi topilmadi');
      const key = `${s.key}/${x.key}`;
      const m = myScore(s.key, x.key);
      const d = S.drafts[key] || (S.drafts[key] = { score: m ? m.score : 0, comment: m ? m.comment : '' });
      const max = S.me.comment_max_length || 500;
      return `
        <div class="card confirm-card" style="padding:22px 16px">
          <div class="avatar" style="width:72px;height:72px;font-size:26px;margin:0 auto">${esc(initials(x.name))}</div>
          <div class="teacher">${t(x.name)}</div>
          <div class="muted">${subjectIcon(s.key)} ${t(s.name)}</div>
        </div>
        <div class="card" style="margin-top:10px;text-align:center">
          <div class="title" style="font-weight:650">${t('Dars o\'tishini qanday baholaysiz?')}</div>
          <div class="star-picker" role="radiogroup" aria-label="${t('Baho')}">
            ${[1, 2, 3, 4, 5].map((n) => `<button class="star-btn ${n <= d.score ? 'on' : ''}" data-act="pick-star" data-n="${n}" role="radio" aria-checked="${n === d.score}" aria-label="${n} — ${t(scoreLabel(n))}">${STAR_SVG}</button>`).join('')}
          </div>
          <div class="star-label ${scoreTone(d.score)}" id="star-label">${d.score ? `${d.score} — ${t(scoreLabel(d.score))}` : t('Yulduzchani bosing')}</div>
        </div>
        <div class="field" style="margin-top:12px">
          <label>${t('Izoh (ixtiyoriy)')}</label>
          <textarea class="textarea" id="r-comment" style="min-height:110px" maxlength="${max + 100}" placeholder="${t(d.score && d.score <= 3 ? 'Nimani yaxshilash kerak? Fikringizni yozing...' : 'Nima yoqdi? Fikringizni yozing...')}">${esc(d.comment)}</textarea>
          <div class="counter" id="r-counter">${d.comment.length} / ${max}</div>
        </div>
        ${m ? `<p class="muted small center">${t(`Siz avval ${m.score} baho bergansiz (${fmtDate(m.updated_at)}). Bahoni o'zgartirishingiz mumkin.`)}</p>` : `<p class="muted small center">${t('Bahoni keyinroq o\'zgartirishingiz mumkin.')}</p>`}`;
    },
    mount: (p) => {
      if (rateGuard()) return;
      const key = `${p.subject}/${p.teacher}`;
      const d = S.drafts[key];
      if (!d) return;
      const max = S.me.comment_max_length || 500;
      const m = myScore(p.subject, p.teacher);
      const txt = document.getElementById('r-comment');
      const counter = document.getElementById('r-counter');
      const refreshMain = () => setMain(
        m ? '⭐ Bahoni yangilash' : '⭐ Bahoni yuborish',
        () => submitScore(p.subject, p.teacher),
        { disabled: !d.score || d.comment.length > max },
      );
      txt.addEventListener('input', () => {
        d.comment = txt.value;
        counter.textContent = `${d.comment.length} / ${max}`;
        counter.classList.toggle('over', d.comment.length > max);
        refreshMain();
      });
      refreshMain();
    },
  };

  async function submitScore(subject, teacher) {
    const key = `${subject}/${teacher}`;
    const d = S.drafts[key];
    if (S.busy || !d || !d.score) return;
    S.busy = true;
    mainProgress(true);
    hap('medium');
    try {
      const r = await api('/api/rate', { subject_key: subject, teacher_key: teacher, score: d.score, comment: d.comment.trim() });
      S.me.my_scores = r.my_scores;
      S.me.totals = r.totals;
      S.results = null;
      S.drafts[key] = null;
      hap('success');
      S.stack.pop();
      S.stack.push({ name: 'rate_done', params: { subject, teacher } });
      render();
    } catch (e) {
      hap('error');
      toast(e.message, 'error');
      if (e.code === 'not_subscribed') { S.me.access = false; reset(['gate']); }
      else if (e.code === 'closed') { try { await loadMe(); } catch (_) { /* ignore */ } reset(['home']); }
      else mainProgress(false);
    } finally {
      S.busy = false;
    }
  }

  // ----- Baho qabul qilindi -----
  SCREENS.rate_done = {
    view: (p) => {
      const x = findTeacher(p.subject, p.teacher) || {};
      const m = myScore(p.subject, p.teacher) || {};
      return `
        <div class="success">
          <div class="check"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7"/></svg></div>
          <div class="h1">${t('Rahmat!')}</div>
          <p class="sub" style="margin-bottom:18px">${t('Bahoyingiz qabul qilindi.')}</p>
        </div>
        <div class="card confirm-card" style="padding:20px">
          <div class="teacher" style="margin-top:0">${t(x.name || '')}</div>
          <div style="margin:8px 0 2px">${starsView(m.score || 0, 'lg')}</div>
          <div class="star-label ${scoreTone(m.score)}">${m.score ? `${m.score} — ${t(scoreLabel(m.score))}` : ''}</div>
        </div>
        <div class="stack" style="margin-top:14px">
          <button class="btn" data-act="back">⭐ ${t('Boshqa o\'qituvchini baholash')}</button>
          <button class="btn secondary" data-act="reset" data-to="home">🏠 ${t('Bosh sahifa')}</button>
        </div>`;
    },
    mount: (p) => {
      const m = myScore(p.subject, p.teacher);
      if (m && m.score >= 4) confetti();
    },
  };

  function confetti() {
    const colors = ['#f5b301', '#22a06b', '#2481cc', '#e5484d', '#8b5cf6', '#14b8a6'];
    const box = document.createElement('div');
    box.className = 'confetti';
    for (let i = 0; i < 70; i++) {
      const c = document.createElement('i');
      c.style.left = `${Math.random() * 100}%`;
      c.style.background = colors[i % colors.length];
      c.style.animationDuration = `${1.6 + Math.random() * 1.6}s`;
      c.style.animationDelay = `${Math.random() * 0.4}s`;
      c.style.transform = `rotate(${Math.random() * 360}deg)`;
      box.appendChild(c);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 3800);
  }

  // ----- Mening baholarim -----
  SCREENS.my_scores = {
    view: () => {
      const items = [];
      S.me.subjects.forEach((s) => s.teachers.forEach((x) => {
        const m = myScore(s.key, x.key);
        if (m) items.push({ s, x, m });
      }));
      items.sort((a, b) => String(b.m.updated_at).localeCompare(String(a.m.updated_at)));
      const head = `<div class="h1">${t('Mening baholarim')}</div><p class="sub">${t(items.length ? `${items.length} ta o'qituvchini baholagansiz. O'zgartirish uchun bosing.` : 'Siz hali hech kimni baholamagansiz.')}</p>`;
      if (!items.length) {
        return `${head}${emptyView('⭐', 'Baholar yo\'q', 'O\'qituvchilarni baholash uchun quyidagi tugmani bosing.')}
          ${S.me.access && S.me.voting.open ? `<button class="btn" data-act="go" data-to="rate_subjects">⭐ ${t('Baholash')}</button>` : ''}`;
      }
      return `${head}${items.map(({ s, x, m }) => `
        <button class="msg tap-card" data-act="go" data-to="${S.me.voting.open && S.me.access ? 'rate_teacher' : 'teacher'}" data-subject="${esc(s.key)}" data-teacher="${esc(x.key)}" style="width:100%;text-align:left;display:block">
          <div class="msg-head">
            <span class="title ellipsis" style="font-weight:650">${t(x.name)}</span>
            ${starsView(m.score, 'sm')}
          </div>
          <div class="muted small">${subjectIcon(s.key)} ${t(s.name)} · ${esc(fmtDate(m.updated_at))}</div>
          ${m.comment ? `<div class="msg-text small" style="margin-top:8px">“${esc(m.comment)}”</div>` : ''}
        </button>`).join('')}`;
    },
  };

  // ----- Natijalar -----
  function resultRow(x, rank, showSubject) {
    const mine = myScore(x.subject_key, x.key);
    const has = x.count > 0;
    return `
      <button class="res tap" data-act="go" data-to="teacher" data-subject="${esc(x.subject_key)}" data-teacher="${esc(x.key)}" style="width:100%;text-align:left;display:block">
        <div class="res-head">
          <span class="rank">${rank <= 3 && has ? MEDALS[rank - 1] : (has ? rank : '·')}</span>
          <span class="res-name">${t(x.name)}${mine ? ` <span class="pill ok" style="padding:2px 8px;font-size:11px">✓ ${t('Siz')}: ${mine.score}</span>` : ''}</span>
          <span class="res-pct ${scoreTone(has ? x.avg : 0)}-text">${avgText(x.avg, x.count)}</span>
        </div>
        <div style="padding-left:36px">${starsView(has ? x.avg : 0)}</div>
        <div class="res-meta">
          <span class="ellipsis">${showSubject ? `${subjectIcon(x.subject_key)} ${t(x.subject_name)}` : ''}</span>
          <span style="flex:none;margin-left:8px">${has ? t(`${x.count} ta baho`) : t('Hali baholanmagan')}</span>
        </div>
      </button>`;
  }

  function sortTeachers(list) {
    return list.sort((a, b) => ((b.count > 0) - (a.count > 0)) || (b.weighted - a.weighted) || (b.count - a.count) || a.name.localeCompare(b.name));
  }

  function animateBars() {
    requestAnimationFrame(() => {
      document.querySelectorAll('.bar > i[data-w]').forEach((el) => { el.style.width = `${el.dataset.w}%`; });
    });
  }

  function flatTeachers(R, tab) {
    const out = [];
    R.subjects.forEach((s) => {
      if (tab && tab !== 'all' && s.key !== tab) return;
      s.teachers.forEach((x) => out.push({ ...x, subject_key: s.key, subject_name: s.name }));
    });
    return out;
  }

  SCREENS.results = {
    view: (p) => {
      const R = S.results;
      const tab = p.tab || 'all';
      const subjects = (S.me && S.me.subjects) || [];
      const chips = `
        <div class="chips">
          <button class="chip ${tab === 'all' ? 'active' : ''}" data-act="tab" data-tab="all">${t('Umumiy')}</button>
          ${subjects.map((s) => `<button class="chip ${tab === s.key ? 'active' : ''}" data-act="tab" data-tab="${esc(s.key)}">${subjectIcon(s.key)} ${t(s.name)}</button>`).join('')}
        </div>`;
      const head = `<div class="h1">${t('Natijalar')}</div>`;
      if (p.error) return head + chips + errorView(p.error, 'refresh');
      if (!R) return `${head}<p class="sub">${t('Yuklanmoqda...')}</p>${chips}${skeleton(6, 70)}`;
      let count = R.totals.ratings;
      let avg = R.totals.avg;
      if (tab !== 'all') {
        const s = R.subjects.find((x) => x.key === tab);
        count = s ? s.count : 0;
        avg = s ? s.avg : 0;
      }
      const teachers = sortTeachers(flatTeachers(R, tab));
      const q = norm(p.q || '');
      const filtered = q ? teachers.filter((x) => norm(x.name).includes(q) || norm(T(x.name)).includes(q)) : teachers;
      const rankOf = new Map(teachers.map((x, i) => [`${x.subject_key}/${x.key}`, i + 1]));
      return `
        ${head}
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:8px">
          ${votingPill(R.voting)}
          <button class="refresh" data-act="refresh" id="refresh-btn">${refreshIcon} ${t('Yangilandi')} ${esc(R.updated_at)}</button>
        </div>
        ${chips}
        <div class="stats" style="margin-bottom:12px">
          <div class="stat"><div class="v">${count ? avg.toFixed(1) : '—'} ${count ? starsView(avg, 'sm') : ''}</div><div class="l">${t('O\'rtacha baho')}</div></div>
          <div class="stat"><div class="v">${count}</div><div class="l">${t(tab === 'all' ? `Baho • ${R.totals.raters} kishi` : 'Kafedra baholari')}</div></div>
        </div>
        <div class="search"><span class="muted">🔍</span><input id="rsearch" value="${esc(p.q || '')}" placeholder="${t('O\'qituvchini qidirish')}" autocomplete="off"></div>
        ${filtered.length ? `<div class="list">${filtered.map((x) => resultRow(x, rankOf.get(`${x.subject_key}/${x.key}`), tab === 'all')).join('')}</div>` : emptyView('🔍', 'Hech narsa topilmadi')}
        <p class="footer-note">${t('O\'qituvchi ustiga bosib batafsil ko\'ring. Tartib baholar soni hisobga olingan vaznli o\'rtacha bo\'yicha. Natijalar har 20 soniyada yangilanadi.')}</p>`;
    },
    mount: async (p, rid) => {
      const inp = document.getElementById('rsearch');
      if (inp) {
        inp.addEventListener('input', debounce(() => {
          const pos = inp.selectionStart;
          setParams({ q: inp.value });
          const n = document.getElementById('rsearch');
          if (n) { n.focus(); n.setSelectionRange(pos, pos); }
        }, 250));
      }
      if (!S.results || Date.now() - S.results._at > 15000) {
        try {
          await loadResults(true);
          if (alive(rid)) { current().params.error = null; render(false, true); }
        } catch (e) {
          if (alive(rid)) { current().params.error = e; render(false, true); }
        }
        return;
      }
      S.timers.push(setInterval(async () => {
        try {
          await loadResults(true);
          if (alive(rid) && document.activeElement !== document.getElementById('rsearch')) render(false, true);
        } catch (_) { /* ignore */ }
      }, 20000));
    },
  };

  // ----- O'qituvchi sahifasi -----
  function distView(dist, count) {
    return `<div class="dist">${[5, 4, 3, 2, 1].map((n) => {
      const c = dist[n - 1] || 0;
      const w = count ? Math.round((c / count) * 100) : 0;
      return `<div class="dist-row"><span class="dist-n">${n} ★</span><div class="bar ${n >= 4 ? 'ok' : n === 3 ? 'warn' : 'danger'}"><i data-w="${w}"></i></div><span class="dist-c">${c}</span></div>`;
    }).join('')}</div>`;
  }

  SCREENS.teacher = {
    view: (p) => {
      const D = p.data;
      const x = findTeacher(p.subject, p.teacher);
      const s = findSubject(p.subject);
      if (!x || !s) return emptyView('🤔', 'O\'qituvchi topilmadi');
      const m = myScore(s.key, x.key);
      const canRate = S.me.access && S.me.voting.open;
      const top = `
        <div class="card confirm-card" style="padding:22px 16px">
          <div class="avatar" style="width:72px;height:72px;font-size:26px;margin:0 auto">${esc(initials(x.name))}</div>
          <div class="teacher">${t(x.name)}</div>
          <div class="muted">${subjectIcon(s.key)} ${t(s.name)}</div>
        </div>`;
      if (p.error) return top + errorView(p.error, 'refresh');
      if (!D) return top + skeleton(2, 120);
      return `
        ${top}
        <div class="card" style="margin-top:10px">
          <div style="display:flex;align-items:center;gap:16px">
            <div class="center" style="min-width:96px">
              <div class="big-avg ${scoreTone(D.count ? D.avg : 0)}-text">${avgText(D.avg, D.count)}</div>
              ${starsView(D.count ? D.avg : 0, 'sm')}
              <div class="muted small" style="margin-top:4px">${t(D.count ? `${D.count} ta baho` : 'Hali baho yo\'q')}</div>
            </div>
            <div style="flex:1;min-width:0">${distView(D.dist, D.count)}</div>
          </div>
          ${D.students ? `<div class="muted small" style="margin-top:12px">👥 ${t(`${D.students} o'quvchidan ${D.count} tasi baholagan (${D.participation}%)`)}</div>` : ''}
        </div>
        ${m ? `<div class="note" style="background:var(--ok-soft)"><span>⭐</span><span>${t(`Sizning bahoyingiz: ${m.score} — ${scoreLabel(m.score)}`)}${m.comment ? `<br><span class="muted">“${esc(m.comment)}”</span>` : ''}</span></div>` : ''}
        ${canRate ? `<button class="btn" style="margin-top:12px" data-act="go" data-to="rate_teacher" data-subject="${esc(s.key)}" data-teacher="${esc(x.key)}">⭐ ${t(m ? 'Bahoni o\'zgartirish' : 'Baholash')}</button>` : ''}
        ${Array.isArray(D.comments) ? `
          <div class="section-title">${t(`Izohlar (faqat admin) • ${D.comments.length}`)}</div>
          ${D.comments.length ? D.comments.map((c) => `
            <div class="msg">
              <div class="msg-head"><span class="title small ellipsis" style="font-weight:650">${esc(c.full_name || 'Noma\'lum')}${c.username ? ` <span class="muted">@${esc(c.username)}</span>` : ''}</span>${starsView(c.score, 'sm')}</div>
              <div class="msg-text">${esc(c.comment)}</div>
              <div class="msg-meta">${esc(fmtDate(c.updated_at))}</div>
            </div>`).join('') : emptyView('💬', 'Izohlar yo\'q')}` : ''}`;
    },
    mount: async (p, rid) => {
      animateBars();
      if (p.data || p.error) return;
      try {
        const qs = new URLSearchParams({ subject_key: p.subject, teacher_key: p.teacher });
        const r = await api(`/api/teacher?${qs}`);
        if (alive(rid)) { current().params.data = r; render(false, true); }
      } catch (e) {
        if (alive(rid)) { current().params.error = e; render(false, true); }
      }
    },
  };

  // ----- TOP 10 -----
  SCREENS.top = {
    view: (p) => {
      const R = S.results;
      const tab = p.tab || 'teachers';
      const seg = `
        <div class="seg">
          <button class="${tab === 'teachers' ? 'active' : ''}" data-act="tab" data-tab="teachers">👨‍🏫 ${t('O\'qituvchilar')}</button>
          <button class="${tab === 'subjects' ? 'active' : ''}" data-act="tab" data-tab="subjects">🏫 ${t('Kafedralar')}</button>
        </div>`;
      const head = `<div class="h1">🏆 ${t('TOP 10')}</div><p class="sub">${t('O\'rtacha baho bo\'yicha reyting')}</p>`;
      if (p.error) return head + seg + errorView(p.error, 'refresh');
      if (!R) return head + seg + skeleton(5, 70);
      if (!R.totals.ratings) return head + seg + emptyView('⭐', 'Hali hech kim baholamagan', 'Birinchilardan bo\'lib baholang!');

      if (tab === 'subjects') {
        const rows = R.subjects.filter((s) => s.count).sort((a, b) => (b.avg - a.avg) || (b.count - a.count));
        return `${head}${seg}<div class="list">${rows.map((s, i) => `
          <button class="res tap" data-act="results-subject" data-tab="${esc(s.key)}" style="width:100%;text-align:left;display:block">
            <div class="res-head">
              <span class="rank">${i < 3 ? MEDALS[i] : i + 1}</span>
              <span class="res-name">${subjectIcon(s.key)} ${t(s.name)}</span>
              <span class="res-pct ${scoreTone(s.avg)}-text">${s.avg.toFixed(1)}</span>
            </div>
            <div style="padding-left:36px">${starsView(s.avg)}</div>
            <div class="res-meta"><span>${t(`${s.rated_teachers} / ${s.teachers.length} o'qituvchi baholangan`)}</span><span>${t(`${s.count} ta baho`)}</span></div>
          </button>`).join('')}</div>`;
      }

      const top = sortTeachers(flatTeachers(R)).filter((x) => x.count > 0).slice(0, 10);
      const pod = (x, i) => (x ? `
        <button class="pod p${i + 1}" data-act="go" data-to="teacher" data-subject="${esc(x.subject_key)}" data-teacher="${esc(x.key)}">
          <div class="medal">${MEDALS[i]}</div>
          <div class="pod-name">${t(x.name)}</div>
          <div class="pod-pct">${x.avg.toFixed(1)} <span style="color:var(--gold)">★</span></div>
          <div class="pod-votes">${t(`${x.count} ta baho`)}</div>
        </button>` : '<div></div>');
      return `
        ${head}${seg}
        <div class="podium">${pod(top[1], 1)}${pod(top[0], 0)}${pod(top[2], 2)}</div>
        ${top.length > 3 ? `<div class="list">${top.slice(3).map((x, i) => resultRow(x, i + 4, true)).join('')}</div>` : ''}
        <p class="footer-note">${t('Kam baho olgan o\'qituvchi tasodifan yuqoriga chiqib qolmasligi uchun tartib baholar sonini ham hisobga oladi.')}</p>`;
    },
    mount: async (p, rid) => {
      if (!S.results || Date.now() - S.results._at > 15000) {
        try {
          await loadResults(true);
          if (alive(rid)) { current().params.error = null; render(false, true); }
        } catch (e) {
          if (alive(rid)) { current().params.error = e; render(false, true); }
        }
        return;
      }
      S.timers.push(setInterval(async () => {
        try { await loadResults(true); if (alive(rid)) render(false, true); } catch (_) { /* ignore */ }
      }, 20000));
    },
  };

  // ----- Murojaatlar -----
  function complaintItem(c, admin) {
    const isT = c.type === 'teacher_complaint';
    return `
      <div class="msg">
        <div class="msg-head">
          <span class="pill ${isT ? 'danger' : ''}">${isT ? '👤 ' + t('Shikoyat') : '💡 ' + t('Taklif')}</span>
          <span class="muted small">${esc(fmtDate(c.created_at))}</span>
        </div>
        ${admin ? `<div class="title" style="font-weight:650">${esc(c.full_name || 'Noma\'lum')}${c.username ? ` <a href="#" data-act="link" data-url="https://t.me/${esc(c.username)}" class="small">@${esc(c.username)}</a>` : ''}</div>
          <div class="muted small" style="margin-bottom:6px">ID: ${esc(c.user_id)}</div>` : ''}
        ${isT && c.teacher_name ? `<div class="small" style="margin-bottom:6px"><b>${t(c.teacher_name)}</b> <span class="muted">· ${t(c.subject_name)}</span></div>` : ''}
        <div class="msg-text">${esc(c.text)}</div>
        ${admin ? `<div style="margin-top:10px;text-align:right"><button class="btn danger sm" data-act="del-complaint" data-id="${esc(c.id)}">🗑 ${t('O\'chirish')}</button></div>` : ''}
      </div>`;
  }

  SCREENS.complaint = {
    view: () => {
      if (!S.me.access) return `${emptyView('🔐', 'Avval obuna bo\'ling', 'Murojaat yuborish uchun Telegram kanalga obuna bo\'lish kerak.')}<button class="btn" data-act="reset" data-to="gate">${t('Obuna bo\'lish')}</button>`;
      const list = S.myComplaints;
      return `
        <div class="h1">${t('Murojaatlar')}</div>
        <p class="sub">${t('Fikringiz biz uchun muhim. Murojaatlar faqat adminlarga ko\'rinadi.')}</p>
        <button class="option" data-act="go" data-to="complaint_form" data-type="teacher_complaint">
          <span class="icon-box danger">👤</span>
          <span class="grow" style="flex:1"><div class="title" style="font-weight:650">${t('O\'qituvchi ustidan shikoyat')}</div><div class="desc muted small">${t('Kafedra va o\'qituvchini tanlab yozing')}</div></span>
          <span class="chev muted">›</span>
        </button>
        <button class="option" data-act="go" data-to="complaint_form" data-type="suggestion">
          <span class="icon-box warn">💡</span>
          <span class="grow" style="flex:1"><div class="title" style="font-weight:650">${t('Taklif yuborish')}</div><div class="desc muted small">${t('Markaz faoliyatini yaxshilash bo\'yicha g\'oyalar')}</div></span>
          <span class="chev muted">›</span>
        </button>
        <div class="section-title">${t('Mening murojaatlarim')}</div>
        ${list == null ? skeleton(2, 90) : list.length ? list.map((c) => complaintItem(c, false)).join('') : emptyView('📭', 'Hali murojaat yubormagansiz')}`;
    },
    mount: async (p, rid) => {
      if (!S.me.access || S.myComplaints) return;
      try {
        const r = await api('/api/my_complaints');
        S.myComplaints = r.items;
        if (alive(rid)) render(false, true);
      } catch (_) {
        S.myComplaints = [];
        if (alive(rid)) render(false, true);
      }
    },
  };

  SCREENS.complaint_form = {
    view: (p) => {
      const isT = p.type === 'teacher_complaint';
      const d = S.drafts[p.type] || (S.drafts[p.type] = { text: '', subject: '', teacher: '' });
      const max = S.me.complaint_max_length || 1000;
      const subj = findSubject(d.subject);
      return `
        <div class="h1">${isT ? t('O\'qituvchi ustidan shikoyat') : t('Taklif yuborish')}</div>
        <p class="sub">${isT ? t('Shikoyatingiz maxfiy saqlanadi va faqat adminlarga yetkaziladi.') : t('Taklifingizni batafsil yozing.')}</p>
        ${isT ? `
          <div class="field">
            ${pickerField({ act: 'pick-complaint-subject', label: 'Kafedra', value: subj ? subj.name : '', placeholder: 'Kafedrani tanlang', icon: subj ? subjectIcon(subj.key) : '🏫' })}
          </div>
          <div class="field">
            ${pickerField({ act: 'pick-complaint-teacher', label: 'O\'qituvchi', value: (findTeacher(d.subject, d.teacher) || {}).name || '', placeholder: subj ? 'O\'qituvchini tanlang' : 'Avval kafedrani tanlang', icon: d.teacher ? esc(initials((findTeacher(d.subject, d.teacher) || {}).name)) : '👤', disabled: !subj })}
          </div>` : ''}
        <div class="field">
          <label>${t('Xabar matni')}</label>
          <textarea class="textarea" id="f-text" maxlength="${max + 200}" placeholder="${t(isT ? 'Vaziyatni batafsil yozing...' : 'Taklifingizni yozing...')}">${esc(d.text)}</textarea>
          <div class="counter" id="f-counter">${d.text.length} / ${max}</div>
        </div>`;
    },
    mount: (p) => {
      const isT = p.type === 'teacher_complaint';
      const d = S.drafts[p.type];
      const max = S.me.complaint_max_length || 1000;
      const txt = document.getElementById('f-text');
      const counter = document.getElementById('f-counter');
      const valid = () => d.text.trim().length > 0 && d.text.length <= max && (!isT || (d.subject && d.teacher));
      const refreshMain = () => setMain('📨 Yuborish', () => submitComplaint(p.type), { disabled: !valid() });
      txt.addEventListener('input', () => {
        d.text = txt.value;
        counter.textContent = `${d.text.length} / ${max}`;
        counter.classList.toggle('over', d.text.length > max);
        refreshMain();
      });
      refreshMain();
    },
  };

  async function submitComplaint(type) {
    const d = S.drafts[type];
    if (S.busy || !d) return;
    if (!(await confirmDialog('Murojaatni yuborishni tasdiqlaysizmi?'))) return;
    S.busy = true;
    mainProgress(true);
    try {
      const r = await api('/api/complaint', { type, text: d.text.trim(), subject_key: d.subject, teacher_key: d.teacher });
      S.myComplaints = r.items;
      S.drafts[type] = null;
      hap('success');
      toast('Murojaatingiz adminlarga yuborildi. Rahmat!', 'success');
      back();
    } catch (e) {
      hap('error');
      toast(e.message, 'error');
      mainProgress(false);
      if (e.code === 'not_subscribed') { S.me.access = false; reset(['gate']); }
    } finally {
      S.busy = false;
    }
  }

  // ----- Sozlamalar -----
  SCREENS.settings = {
    view: () => `
      <div class="h1">${t('Sozlamalar')}</div>
      <p class="sub">${t('Ilova ko\'rinishini o\'zingizga moslang.')}</p>
      <div class="section-title">${t('Yozuv')}</div>
      <button class="option ${S.script === 'latin' ? 'selected' : ''}" data-act="script" data-script="latin">
        <span class="icon-box">🔤</span>
        <span class="grow" style="flex:1"><div class="title" style="font-weight:650">Lotin</div><div class="muted small">O'zbekcha lotin yozuvi</div></span>
        ${S.script === 'latin' ? '<span class="pill ok">✓</span>' : ''}
      </button>
      <button class="option ${S.script === 'cyrillic' ? 'selected' : ''}" data-act="script" data-script="cyrillic">
        <span class="icon-box">🔠</span>
        <span class="grow" style="flex:1"><div class="title" style="font-weight:650">Кирилл</div><div class="muted small">Ўзбекча кирилл ёзуви</div></span>
        ${S.script === 'cyrillic' ? '<span class="pill ok">✓</span>' : ''}
      </button>
      <div class="section-title">${t('Ekran')}</div>
      <div class="list">
        <div class="row">
          <span class="icon-box">${FS_ENTER}</span>
          <span class="grow"><div class="title">${t('To\'liq ekran')}</div><div class="desc">${t(fsSupported() ? 'Ilova butun ekranni egallaydi. Tanlovingiz eslab qolinadi.' : 'Telegram ilovangizni yangilang — bu versiyada mavjud emas.')}</div></span>
          <label class="switch"><input type="checkbox" id="sw-fs" ${isFs() ? 'checked' : ''} ${fsSupported() ? '' : 'disabled'} aria-label="${t('To\'liq ekran')}"><span></span></label>
        </div>
      </div>
      <div class="section-title">${t('Ma\'lumot')}</div>
      <div class="list">
        <div class="row"><span class="icon-box">🪪</span><span class="grow"><div class="title">${t('Telegram ID')}</div><div class="desc">${esc(S.me.user.id)}</div></span></div>
        <button class="row tap" data-act="link" data-url="${esc(S.me.channel.url)}"><span class="icon-box">📢</span><span class="grow"><div class="title">${t(S.me.channel.title)}</div><div class="desc">${esc(S.me.channel.username)}</div></span><span class="chev">›</span></button>
      </div>
      <p class="footer-note">${t('Qashqadaryo viloyati Pedagogik mahorat markazi')}<br>${t('Mavzu Telegram sozlamalariga moslashadi')}</p>`,
    mount: () => {
      const sw = document.getElementById('sw-fs');
      if (sw) sw.addEventListener('change', () => setFullscreen(sw.checked, true));
    },
  };

  // =====================================================================
  // ADMIN
  // =====================================================================
  const ADMIN_TABS = [
    ['overview', '📈', 'Umumiy'],
    ['teachers', '👨‍🏫', 'O\'qituvchilar'],
    ['complaints', '📩', 'Murojaatlar'],
    ['scores', '⭐', 'Baholar'],
    ['files', '📥', 'Fayllar'],
  ];

  SCREENS.admin = {
    view: (p) => {
      if (!S.me.is_admin) return emptyView('⛔️', 'Bu bo\'lim faqat adminlar uchun');
      const tab = p.tab || 'overview';
      const chips = `<div class="chips">${ADMIN_TABS.map(([k, i, l]) => `<button class="chip ${tab === k ? 'active' : ''}" data-act="tab" data-tab="${k}">${i} ${t(l)}</button>`).join('')}</div>`;
      const body = (ADMIN_VIEWS[tab] || ADMIN_VIEWS.overview)(p);
      return `<div class="h1">🛠 ${t('Admin panel')}</div><p class="sub">${t('Baholash statistikasi va boshqaruv')}</p>${chips}${body}`;
    },
    mount: (p, rid) => {
      if (!S.me.is_admin) return;
      const tab = p.tab || 'overview';
      const m = ADMIN_MOUNTS[tab];
      if (m) m(p, rid);
    },
  };

  const ADMIN_VIEWS = {};
  const ADMIN_MOUNTS = {};

  // --- overview ---
  ADMIN_VIEWS.overview = (p) => {
    const o = S.admin.overview;
    if (p.error) return errorView(p.error, 'refresh');
    if (!o) return skeleton(2, 84) + skeleton(1, 200);
    const v = o.voting;
    const maxDay = Math.max(1, ...o.by_day.map((d) => d.count));
    const complaintsTotal = o.complaints.teacher_complaint + o.complaints.suggestion;
    return `
      <div class="stats">
        <div class="stat"><div class="v">${o.totals.ratings ? o.totals.avg.toFixed(2) : '—'}</div><div class="l">${t('O\'rtacha baho')}</div></div>
        <div class="stat"><div class="v">${o.totals.ratings}</div><div class="l">${t(`Jami baho • bugun ${o.today_ratings}`)}</div></div>
        <div class="stat"><div class="v">${o.totals.raters}</div><div class="l">${t(`Baholagan • ${o.users} foydalanuvchi`)}</div></div>
        <div class="stat"><div class="v">${complaintsTotal}</div><div class="l">${t(`Murojaat • ${o.complaints.teacher_complaint} shikoyat`)}</div></div>
      </div>
      ${o.totals.ratings ? `<div class="card" style="margin-top:10px">${distView(o.dist, o.totals.ratings)}</div>` : ''}
      ${o.low_rated.length ? `
        <div class="section-title">⚠️ ${t('E\'tibor talab qiladi (o\'rtacha < 3.5)')}</div>
        <div class="list">${o.low_rated.map((x) => `
          <button class="row tap" data-act="go" data-to="teacher" data-subject="${esc(x.subject_key)}" data-teacher="${esc(x.teacher_key)}">
            <span class="icon-box danger">${esc(initials(x.name))}</span>
            <span class="grow"><div class="title ellipsis">${t(x.name)}</div><div class="desc ellipsis">${t(x.subject_name)} · ${t(`${x.count} ta baho`)}</div></span>
            <span class="res-pct ${scoreTone(x.avg)}-text">${x.avg.toFixed(1)}</span>
          </button>`).join('')}</div>` : ''}
      ${o.teachers_without_students ? `
        <button class="note" style="width:100%;text-align:left;background:var(--soft)" data-act="tab" data-tab="teachers">
          <span>💡</span><span>${t(`${o.teachers_without_students} ta o'qituvchining o'quvchilar soni kiritilmagan — ishtirok foizi hisoblanmaydi. Kiritish uchun bosing.`)}</span>
        </button>` : ''}
      <div class="section-title">${t('Baholash holati')}</div>
      <div class="list">
        <div class="row">
          <span class="icon-box ${v.open ? 'ok' : 'danger'}">${v.open ? '🔓' : '🔒'}</span>
          <span class="grow"><div class="title">${t(v.open ? 'Baholash ochiq' : 'Baholash yopiq')}</div><div class="desc">${t(v.auto_enabled ? 'Avto rejim boshqaryapti' : 'Qo\'lda boshqariladi')}</div></span>
          <label class="switch"><input type="checkbox" id="sw-open" ${v.open ? 'checked' : ''}><span></span></label>
        </div>
        <div class="row">
          <span class="icon-box">⏰</span>
          <span class="grow"><div class="title">${t('Avto rejim')}</div><div class="desc">${t(`Har kuni ${v.auto_start} — ${v.auto_end} (Toshkent)`)}</div></span>
          <label class="switch"><input type="checkbox" id="sw-auto" ${v.auto_enabled ? 'checked' : ''}><span></span></label>
        </div>
        <div class="row" style="flex-wrap:wrap">
          <div class="time-row" style="width:100%">
            <input class="input" type="text" inputmode="numeric" maxlength="5" placeholder="09:00" id="t-start" value="${esc(v.auto_start)}" aria-label="${t('Boshlanish vaqti')}">
            <span class="muted">—</span>
            <input class="input" type="text" inputmode="numeric" maxlength="5" placeholder="18:00" id="t-end" value="${esc(v.auto_end)}" aria-label="${t('Tugash vaqti')}">
            <button class="btn secondary" data-act="save-time">💾 ${t('Vaqtni saqlash')}</button>
          </div>
        </div>
      </div>
      <div class="section-title">${t('Majburiy obuna kanali')}</div>
      <div class="list">
        <div class="row">
          <span class="icon-box">📢</span>
          <span class="grow"><div class="title ellipsis">${t(o.channel.title)}</div><div class="desc">${esc(o.channel.username)}</div></span>
          <button class="btn secondary sm" data-act="change-channel">${t('Almashtirish')}</button>
        </div>
      </div>
      <div class="section-title">${t('So\'nggi 14 kun (yangi baholar)')}</div>
      <div class="card">
        ${o.by_day.length ? `<div class="chart">${o.by_day.map((d) => `
          <div class="col"><i style="height:${Math.max(3, Math.round((d.count / maxDay) * 100))}%"><b>${d.count}</b></i><span>${esc(d.date.slice(8, 10))}</span></div>`).join('')}</div>`
          : `<div class="muted center small">${t('Hali baholar yo\'q')}</div>`}
      </div>
      <div class="section-title">${t('Kafedralar')}</div>
      <div class="list">${o.subjects.map((s) => `
        <button class="res tap" data-act="results-subject" data-tab="${esc(s.key)}" style="width:100%;text-align:left;display:block">
          <div class="res-head"><span class="rank">${subjectIcon(s.key)}</span><span class="res-name">${t(s.name)}</span><span class="res-pct ${scoreTone(s.count ? s.avg : 0)}-text">${avgText(s.avg, s.count)}</span></div>
          <div style="padding-left:36px">${starsView(s.count ? s.avg : 0, 'sm')}</div>
          <div class="res-meta"><span>${t(`${s.rated_teachers} / ${s.teachers} o'qituvchi baholangan`)}</span><span>${t(`${s.count} ta baho`)}</span></div>
        </button>`).join('')}</div>
      <div class="section-title" style="color:var(--danger)">${t('Xavfli amallar')}</div>
      <button class="btn danger" data-act="reset-scores">🗑 ${t('Barcha baholarni o\'chirish')}</button>
      <p class="muted small" style="margin:8px 4px 0">${t('Yangi davr (masalan, yangi kurs) boshlanganda ishlatiladi. Avval «Fayllar» bo\'limidan backup oling.')}</p>`;
  };

  async function loadOverview(rid) {
    try {
      const r = await api('/api/admin/overview');
      S.admin.overview = r;
      S.me.voting = r.voting;
      S.me.totals = r.totals;
      if (alive(rid)) { current().params.error = null; render(false, true); }
    } catch (e) {
      if (alive(rid)) { current().params.error = e; render(false, true); }
    }
  }

  ADMIN_MOUNTS.overview = (p, rid) => {
    animateBars();
    if (!S.admin.overview || p.error) { if (!p.error) loadOverview(rid); return; }
    const swOpen = document.getElementById('sw-open');
    const swAuto = document.getElementById('sw-auto');
    if (swOpen) swOpen.onchange = async () => {
      const want = swOpen.checked;
      const o = S.admin.overview;
      if (o.voting.auto_enabled && !(await confirmDialog('Avto rejim yoqilgan. Qo\'lda o\'zgartirish uchun avto rejim o\'chiriladi. Davom etamizmi?'))) {
        swOpen.checked = !want; return;
      }
      await updateVoting(o.voting.auto_enabled ? { open: want, auto_enabled: false } : { open: want }, want ? 'Ovoz berish ochildi' : 'Ovoz berish yopildi');
    };
    if (swAuto) swAuto.onchange = () => updateVoting({ auto_enabled: swAuto.checked }, swAuto.checked ? 'Avto rejim yoqildi' : 'Avto rejim o\'chirildi');
    S.timers.push(setInterval(() => loadOverview(rid), 30000));
  };

  async function updateVoting(body, msg) {
    try {
      const r = await api('/api/admin/voting', body);
      S.admin.overview.voting = r.voting;
      S.me.voting = r.voting;
      hap('success');
      toast(msg, 'success');
    } catch (e) {
      hap('error');
      toast(e.message, 'error');
    }
    render(false, true);
  }

  // --- teachers ---
  ADMIN_VIEWS.teachers = () => {
    const subjects = S.me.subjects;
    return `
      <div class="note" style="background:var(--soft);margin-top:0;margin-bottom:6px"><span>💡</span><span>${t('O\'quvchilar sonini kiriting — foiz shu songa nisbatan hisoblanadi. Ism ustiga bosib tahrirlash yoki o\'chirish mumkin.')}</span></div>
      ${subjects.map((s) => `
        <div class="section-title">
          <span class="ellipsis" style="min-width:0">${subjectIcon(s.key)} ${t(s.name)}</span>
          <button class="link-btn" data-act="subject-menu" data-subject="${esc(s.key)}">${t('Amallar')}</button>
        </div>
        <div class="list">
          ${s.teachers.map((x) => `
            <div class="trow">
              <button class="grow" style="text-align:left" data-act="teacher-menu" data-subject="${esc(s.key)}" data-teacher="${esc(x.key)}">
                <div class="title" style="font-weight:600">${t(x.name)}</div>
                <div class="muted small">${t('O\'quvchilar soni')}</div>
              </button>
              <input class="students ${x.students ? '' : 'missing'}" type="number" inputmode="numeric" min="0" placeholder="0"
                value="${x.students || ''}" data-subject="${esc(s.key)}" data-teacher="${esc(x.key)}" aria-label="${t('O\'quvchilar soni')}">
            </div>`).join('')}
          <button class="row tap" data-act="add-teacher" data-subject="${esc(s.key)}">
            <span class="icon-box">➕</span><span class="grow title" style="color:var(--link)">${t('O\'qituvchi qo\'shish')}</span>
          </button>
        </div>`).join('')}
      <button class="btn secondary" style="margin-top:16px" data-act="add-subject">➕ ${t('Kafedra qo\'shish')}</button>`;
  };

  ADMIN_MOUNTS.teachers = () => {
    document.querySelectorAll('input.students').forEach((inp) => {
      const save = async () => {
        const val = inp.value === '' ? 0 : Number(inp.value);
        const x = findTeacher(inp.dataset.subject, inp.dataset.teacher);
        if (!x || !Number.isFinite(val) || val < 0) return;
        if (val === (x.students || 0)) return;
        try {
          await adminTeacher({ action: 'students', subject_key: inp.dataset.subject, teacher_key: inp.dataset.teacher, students: Math.floor(val) }, null, true);
          inp.classList.remove('missing');
          inp.classList.add('saved');
          hap('success');
          setTimeout(() => inp.classList.remove('saved'), 1200);
        } catch (_) { /* toast shown */ }
      };
      inp.addEventListener('change', save);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
    });
  };

  async function adminTeacher(body, okMsg, silent) {
    try {
      const r = await api('/api/admin/teacher', body);
      S.me.subjects = r.subjects;
      S.results = null;
      S.admin.overview = null;
      if (okMsg) toast(okMsg, 'success');
      if (!silent) { hap('success'); render(false, true); }
      return r;
    } catch (e) {
      hap('error');
      toast(e.message, 'error');
      throw e;
    }
  }

  // --- complaints ---
  ADMIN_VIEWS.complaints = (p) => {
    const f = p.filter || 'all';
    const C = S.admin.complaints;
    const seg = `
      <div class="seg">
        <button class="${f === 'all' ? 'active' : ''}" data-act="filter" data-filter="all">${t('Barchasi')}</button>
        <button class="${f === 'teacher_complaint' ? 'active' : ''}" data-act="filter" data-filter="teacher_complaint">👤 ${t('Shikoyatlar')}</button>
        <button class="${f === 'suggestion' ? 'active' : ''}" data-act="filter" data-filter="suggestion">💡 ${t('Takliflar')}</button>
      </div>`;
    if (p.error) return seg + errorView(p.error, 'refresh');
    if (!C || C.filter !== f) return seg + skeleton(3, 110);
    if (!C.items.length) return seg + emptyView('📭', 'Murojaatlar yo\'q');
    return `${seg}<p class="muted small" style="margin:0 4px 10px">${t(`Jami: ${C.total} ta`)}</p>
      ${C.items.map((c) => complaintItem(c, true)).join('')}
      ${C.items.length < C.total ? `<button class="btn secondary" style="margin-top:12px" data-act="more-complaints">${t('Yana yuklash')}</button>` : ''}`;
  };

  async function loadComplaints(rid, append) {
    const p = current().params;
    const f = p.filter || 'all';
    const offset = append && S.admin.complaints ? S.admin.complaints.items.length : 0;
    try {
      const r = await api(`/api/admin/complaints?type=${encodeURIComponent(f)}&offset=${offset}`);
      const prev = append && S.admin.complaints ? S.admin.complaints.items : [];
      S.admin.complaints = { filter: f, total: r.total, items: prev.concat(r.items) };
      if (alive(rid)) { p.error = null; render(false, true); }
    } catch (e) {
      if (alive(rid)) { p.error = e; render(false, true); }
    }
  }
  ADMIN_MOUNTS.complaints = (p, rid) => {
    const C = S.admin.complaints;
    if (!p.error && (!C || C.filter !== (p.filter || 'all'))) loadComplaints(rid);
  };

  // --- baholar ---
  const scoresKey = (p) => `${p.q || ''}|${p.subject || ''}|${p.score || ''}|${p.with_comment ? 1 : 0}`;
  ADMIN_VIEWS.scores = (p) => {
    const V = S.admin.scores;
    const subjects = S.me.subjects;
    const controls = `
      <div class="search"><span class="muted">🔍</span><input id="sq" value="${esc(p.q || '')}" placeholder="${t('Ism, @username, ID yoki izoh')}" autocomplete="off"></div>
      <div class="picker-row" style="margin-bottom:10px">
        ${pickerField({ act: 'pick-score-subject', value: p.subject ? (findSubject(p.subject) || {}).name : 'Barcha kafedralar', icon: p.subject ? subjectIcon(p.subject) : '🏫' })}
        ${pickerField({ act: 'pick-score-value', value: p.score ? `${p.score} ★` : 'Baho', icon: '⭐' })}
      </div>
      <label class="row" style="padding:0 4px 12px;gap:10px;cursor:pointer" id="lbl-comment">
        <span class="switch" style="transform:scale(.85);transform-origin:left"><input type="checkbox" id="sw-comment" ${p.with_comment ? 'checked' : ''}><span></span></span>
        <span>${t('Faqat izohli baholar')}</span>
      </label>`;
    if (p.error) return controls + errorView(p.error, 'refresh');
    if (!V || V.key !== scoresKey(p)) return controls + skeleton(4, 90);
    if (!V.items.length) return controls + emptyView('⭐', 'Baholar topilmadi');
    return `${controls}<p class="muted small" style="margin:0 4px 10px">${t(`Topildi: ${V.total} ta`)}</p>
      ${V.items.map((x) => `
        <div class="msg">
          <div class="msg-head">
            <span class="title ellipsis" style="font-weight:650">${esc(x.full_name || 'Noma\'lum')}${x.username ? ` <a href="#" class="small" data-act="link" data-url="https://t.me/${esc(x.username)}">@${esc(x.username)}</a>` : ''}</span>
            ${starsView(x.score, 'sm')}
          </div>
          <div class="small" style="margin-bottom:4px">→ <b>${t(x.teacher_name)}</b> <span class="muted">· ${t(x.subject_name)}</span></div>
          ${x.comment ? `<div class="msg-text">${esc(x.comment)}</div>` : ''}
          <div class="msg-meta" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <span>${esc(fmtDate(x.updated_at))} · ID ${esc(x.user_id)}</span>
            <button class="btn danger sm" data-act="del-score" data-uid="${esc(x.user_id)}" data-subject="${esc(x.subject_key)}" data-teacher="${esc(x.teacher_key)}">🗑</button>
          </div>
        </div>`).join('')}
      ${V.items.length < V.total ? `<button class="btn secondary" style="margin-top:12px" data-act="more-scores">${t('Yana yuklash')}</button>` : ''}`;
  };

  async function loadScores(rid, append) {
    const p = current().params;
    const key = scoresKey(p);
    const offset = append && S.admin.scores ? S.admin.scores.items.length : 0;
    try {
      const qs = new URLSearchParams({ q: p.q || '', subject_key: p.subject || '', score: p.score || '', with_comment: p.with_comment ? '1' : '', offset: String(offset) });
      const r = await api(`/api/admin/scores?${qs}`);
      if (scoresKey(current().params) !== key) return;
      const prev = append && S.admin.scores ? S.admin.scores.items : [];
      S.admin.scores = { key, total: r.total, items: prev.concat(r.items) };
      if (alive(rid)) { p.error = null; render(false, true); }
    } catch (e) {
      if (alive(rid)) { p.error = e; render(false, true); }
    }
  }
  ADMIN_MOUNTS.scores = (p, rid) => {
    const q = document.getElementById('sq');
    const change = (patch) => { Object.assign(current().params, patch); S.admin.scores = null; render(false, true); };
    if (q) {
      q.addEventListener('input', debounce(() => {
        const pos = q.selectionStart;
        change({ q: q.value.trim() });
        const n = document.getElementById('sq');
        if (n) { n.focus(); n.setSelectionRange(pos, pos); }
      }, 400));
    }
    const sw = document.getElementById('sw-comment');
    if (sw) sw.addEventListener('change', () => change({ with_comment: sw.checked }));
    const V = S.admin.scores;
    if (!p.error && (!V || V.key !== scoresKey(p))) loadScores(rid);
  };

  // --- files ---
  const FILES = [
    ['teacher_ratings', '🏆', 'O\'qituvchilar reytingi', 'O\'rtacha baho, taqsimot, ishtirok (Excel)'],
    ['scores', '⭐', 'Barcha baholar', 'Kim kimga qanday baho bergani va izohlar (Excel)'],
    ['users', '👥', 'Foydalanuvchilar', 'Obuna va bergan baholari (Excel)'],
    ['teacher_complaints', '👤', 'Shikoyatlar', 'O\'qituvchilar ustidan (Excel)'],
    ['suggestions', '💡', 'Takliflar', 'Barcha takliflar (Excel)'],
    ['complaints_docx', '📄', 'Murojaatlar hisoboti', 'Word hujjat'],
    ['backup', '💾', 'To\'liq backup', 'Barcha fayllar ZIP arxivda'],
  ];
  ADMIN_VIEWS.files = () => `
    <div class="note" style="background:var(--soft);margin-top:0;margin-bottom:12px"><span>📥</span><span>${t('Tanlangan fayl tayyorlanib, bot orqali sizning chatingizga yuboriladi.')}</span></div>
    <div class="list">${FILES.map(([k, i, l, d]) => `
      <button class="row tap" data-act="export" data-kind="${k}">
        <span class="icon-box">${i}</span>
        <span class="grow"><div class="title">${t(l)}</div><div class="desc">${t(d)}</div></span>
        <span class="chev" data-spin>›</span>
      </button>`).join('')}</div>`;

  // =====================================================================
  // ACTIONS (event delegation)
  // =====================================================================
  const ACTIONS = {
    back: () => { hap('light'); back(); },
    fullscreen: () => setFullscreen(!isFs(), true),
    reload: () => boot(),
    go: (d) => {
      const params = {};
      if (d.subject) params.subject = d.subject;
      if (d.teacher) params.teacher = d.teacher;
      if (d.type) params.type = d.type;
      go(d.to, params);
    },
    reset: (d) => reset(d.to.split(',')),
    link: (d) => openLink(d.url),
    tab: (d) => {
      hap('select');
      const p = current().params;
      p.tab = d.tab;
      p.error = null;
      p.q = '';
      render(false, current().name !== 'admin');
    },
    filter: (d) => { hap('select'); current().params.filter = d.filter; current().params.error = null; render(false, true); },
    refresh: async () => {
      hap('light');
      const btn = document.getElementById('refresh-btn');
      if (btn) btn.classList.add('spin');
      const cur = current();
      cur.params.error = null;
      if (cur.name === 'teacher') {
        cur.params.data = null;
        render(false, true);
        return;
      }
      if (cur.name === 'admin') {
        if ((cur.params.tab || 'overview') === 'overview') S.admin.overview = null;
        if (cur.params.tab === 'complaints') S.admin.complaints = null;
        if (cur.params.tab === 'scores') S.admin.scores = null;
        render(false, true);
        return;
      }
      try { await loadResults(true); } catch (e) { cur.params.error = e; }
      render(false, true);
    },
    script: async (d) => {
      if (d.script === S.script) return;
      hap('select');
      const prev = S.script;
      S.script = d.script;
      render(false, true);
      try { await api('/api/settings', { script: d.script }); } catch (e) { S.script = prev; render(false, true); toast(e.message, 'error'); }
    },
    'pick-star': (d) => {
      const p = current().params;
      const key = `${p.subject}/${p.teacher}`;
      const dr = S.drafts[key];
      if (!dr) return;
      dr.score = Number(d.n);
      hap('select');
      document.querySelectorAll('.star-btn').forEach((b) => {
        const n = Number(b.dataset.n);
        b.classList.toggle('on', n <= dr.score);
        b.setAttribute('aria-checked', String(n === dr.score));
      });
      const lbl = document.getElementById('star-label');
      if (lbl) { lbl.textContent = `${dr.score} — ${T(scoreLabel(dr.score))}`; lbl.className = `star-label ${scoreTone(dr.score)} pop`; }
      const txt = document.getElementById('r-comment');
      if (txt) txt.placeholder = T(dr.score <= 3 ? 'Nimani yaxshilash kerak? Fikringizni yozing...' : 'Nima yoqdi? Fikringizni yozing...');
      const m = myScore(p.subject, p.teacher);
      setMain(m ? '⭐ Bahoni yangilash' : '⭐ Bahoni yuborish', () => submitScore(p.subject, p.teacher), { disabled: dr.comment.length > (S.me.comment_max_length || 500) });
    },
    'results-subject': (d) => go('results', { tab: d.tab }),
    'pick-complaint-subject': async () => {
      const d = S.drafts.teacher_complaint;
      if (!d) return;
      hap('light');
      const v = await sheetPick({
        title: 'Kafedrani tanlang',
        value: d.subject,
        items: S.me.subjects.map((s) => ({ value: s.key, label: s.name, desc: `${s.teachers.length} ta o'qituvchi`, icon: subjectIcon(s.key) })),
      });
      if (v === undefined) return;
      if (v !== d.subject) { d.subject = v; d.teacher = ''; }
      render(false, true);
      if (!d.teacher) setTimeout(() => ACTIONS['pick-complaint-teacher'](), 180);
    },
    'pick-complaint-teacher': async () => {
      const d = S.drafts.teacher_complaint;
      const subj = d && findSubject(d.subject);
      if (!subj) return;
      hap('light');
      const v = await sheetPick({
        title: 'O\'qituvchini tanlang',
        value: d.teacher,
        searchPlaceholder: 'Ism bo\'yicha qidirish',
        items: subj.teachers.map((x) => ({ value: x.key, label: x.name, icon: `<span class="pick-avatar">${esc(initials(x.name))}</span>` })),
      });
      if (v === undefined) return;
      d.teacher = v;
      render(false, true);
    },
    'pick-score-subject': async () => {
      const p = current().params;
      const v = await sheetPick({
        title: 'Kafedra bo\'yicha filtr',
        value: p.subject || '',
        items: [{ value: '', label: 'Barcha kafedralar', icon: '🏫' }].concat(S.me.subjects.map((s) => ({ value: s.key, label: s.name, icon: subjectIcon(s.key) }))),
      });
      if (v === undefined || v === (p.subject || '')) return;
      p.subject = v;
      S.admin.scores = null;
      render(false, true);
    },
    'pick-score-value': async () => {
      const p = current().params;
      const v = await sheetPick({
        title: 'Baho bo\'yicha filtr',
        value: p.score || '',
        items: [{ value: '', label: 'Barcha baholar', icon: '⭐' }].concat([5, 4, 3, 2, 1].map((n) => ({
          value: String(n), raw: true, label: `${starsView(n, 'sm')} <span style="margin-left:6px">${esc(n)} — ${t(scoreLabel(n))}</span>`,
        }))),
      });
      if (v === undefined || String(v) === String(p.score || '')) return;
      p.score = v;
      S.admin.scores = null;
      render(false, true);
    },
    'del-score': async (d) => {
      if (!(await confirmDialog('Bu baho o\'chirilsinmi?'))) return;
      try {
        await api('/api/admin/score_delete', { user_id: Number(d.uid), subject_key: d.subject, teacher_key: d.teacher });
        const V = S.admin.scores;
        if (V) {
          V.items = V.items.filter((x) => !(String(x.user_id) === d.uid && x.subject_key === d.subject && x.teacher_key === d.teacher));
          V.total = Math.max(0, V.total - 1);
        }
        S.admin.overview = null;
        S.results = null;
        hap('success');
        toast('O\'chirildi', 'success');
        render(false, true);
      } catch (e) { hap('error'); toast(e.message, 'error'); }
    },
    'more-scores': () => loadScores(S.renderId, true),
    'reset-scores': async () => {
      if (!(await confirmDialog('Barcha baholar butunlay o\'chiriladi. Bu amalni qaytarib bo\'lmaydi. Davom etamizmi?'))) return;
      if (!(await confirmDialog('Ishonchingiz komilmi? Avval backup olganingizga ishonch hosil qiling.'))) return;
      try {
        await api('/api/admin/reset_scores', { confirm: 'RESET' });
        S.admin.overview = null;
        S.admin.scores = null;
        S.results = null;
        S.me.my_scores = {};
        hap('success');
        toast('Barcha baholar o\'chirildi', 'success');
        render(false, true);
      } catch (e) { hap('error'); toast(e.message, 'error'); }
    },
    'change-channel': async () => {
      const cur = (S.admin.overview && S.admin.overview.channel) || S.me.channel;
      let value = '';
      let error = '';
      for (;;) {
        const raw = await sheetPrompt({
          title: 'Yangi obuna kanali',
          hint: error
            ? `❌ ${error}`
            : `Hozirgi: ${cur.username}. Kanal ochiq bo'lishi va bot unda admin bo'lishi kerak. Almashtirilgach, barcha foydalanuvchilar yangi kanal bo'yicha qayta tekshiriladi.`,
          value,
          placeholder: '@kanal_nomi yoki https://t.me/kanal_nomi',
          okText: 'Tekshirish va saqlash',
        });
        if (!raw) return;
        value = raw;
        try {
          const r = await api('/api/admin/channel', { channel: raw });
          S.me.channel = r.channel;
          if (S.admin.overview) S.admin.overview.channel = r.channel;
          hap('success');
          toast(`Kanal o'zgartirildi: ${r.channel.username}`, 'success');
          render(false, true);
          return;
        } catch (e) {
          hap('error');
          error = e.message;
        }
      }
    },
    'save-time': async () => {
      const fix = (x) => {
        const m = /^(\d{1,2})[:.\s]?(\d{2})$/.exec(String(x).trim());
        return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
      };
      const s = fix(document.getElementById('t-start').value);
      const e = fix(document.getElementById('t-end').value);
      if (!s || !e) { hap('error'); toast('Vaqtni 24 soat formatida kiriting, masalan 09:00', 'error'); return; }
      await updateVoting({ auto_start: s, auto_end: e }, `Vaqt saqlandi: ${s} — ${e}`);
    },
    'teacher-menu': async (d) => {
      const x = findTeacher(d.subject, d.teacher);
      if (!x) return;
      hap('light');
      const choice = await sheetMenu(x.name, [
        { icon: '✏️', label: 'Ismini tahrirlash', value: 'edit' },
        { icon: '👥', label: `O'quvchilar soni: ${x.students || 0}`, value: 'students' },
        { icon: '🗑', label: 'O\'chirish', value: 'delete', danger: true },
      ]);
      if (choice === 'edit') {
        const name = await sheetPrompt({ title: 'O\'qituvchi ismi', value: x.name, placeholder: 'F.I.Sh' });
        if (name && name !== x.name) await adminTeacher({ action: 'edit_teacher', subject_key: d.subject, teacher_key: d.teacher, name }, 'Saqlandi').catch(() => {});
      } else if (choice === 'students') {
        const v = await sheetPrompt({ title: 'O\'quvchilar soni', value: x.students || '', type: 'number', placeholder: 'Masalan: 120' });
        if (v !== null && v !== '') await adminTeacher({ action: 'students', subject_key: d.subject, teacher_key: d.teacher, students: Number(v) }, 'Saqlandi').catch(() => {});
      } else if (choice === 'delete') {
        if (await confirmDialog(`«${x.name}» o'chirilsinmi? Unga berilgan ovozlar natijalarda ko'rinmay qoladi.`)) {
          await adminTeacher({ action: 'delete_teacher', subject_key: d.subject, teacher_key: d.teacher }, 'O\'chirildi').catch(() => {});
        }
      }
    },
    'subject-menu': async (d) => {
      const s = findSubject(d.subject);
      if (!s) return;
      hap('light');
      const choice = await sheetMenu(s.name, [
        { icon: '✏️', label: 'Nomini tahrirlash', value: 'edit' },
        { icon: '🗑', label: 'Kafedrani o\'chirish', value: 'delete', danger: true },
      ]);
      if (choice === 'edit') {
        const name = await sheetPrompt({ title: 'Kafedra nomi', value: s.name });
        if (name && name !== s.name) await adminTeacher({ action: 'edit_subject', subject_key: d.subject, name }, 'Saqlandi').catch(() => {});
      } else if (choice === 'delete') {
        if (await confirmDialog(`«${s.name}» kafedrasi va undagi ${s.teachers.length} ta o'qituvchi o'chirilsinmi?`)) {
          await adminTeacher({ action: 'delete_subject', subject_key: d.subject }, 'Kafedra o\'chirildi').catch(() => {});
        }
      }
    },
    'add-teacher': async (d) => {
      const name = await sheetPrompt({ title: 'Yangi o\'qituvchi', placeholder: 'Familiya Ism Sharif', okText: 'Qo\'shish' });
      if (name) await adminTeacher({ action: 'add_teacher', subject_key: d.subject, name }, 'O\'qituvchi qo\'shildi').catch(() => {});
    },
    'add-subject': async () => {
      const name = await sheetPrompt({ title: 'Yangi kafedra', placeholder: 'Kafedra nomi', okText: 'Qo\'shish' });
      if (name) await adminTeacher({ action: 'add_subject', name }, 'Kafedra qo\'shildi').catch(() => {});
    },
    'del-complaint': async (d) => {
      if (!(await confirmDialog('Bu murojaat o\'chirilsinmi?'))) return;
      try {
        await api('/api/admin/complaint_delete', { id: Number(d.id) });
        const C = S.admin.complaints;
        if (C) { C.items = C.items.filter((c) => String(c.id) !== String(d.id)); C.total = Math.max(0, C.total - 1); }
        S.admin.overview = null;
        hap('success');
        toast('O\'chirildi', 'success');
        render(false, true);
      } catch (e) { hap('error'); toast(e.message, 'error'); }
    },
    'more-complaints': () => loadComplaints(S.renderId, true),
    export: async (d, el) => {
      if (el.dataset.loading) return;
      el.dataset.loading = '1';
      const chev = el.querySelector('[data-spin]');
      if (chev) chev.innerHTML = '<span class="spinner" style="width:18px;height:18px;border-width:2px;display:inline-block"></span>';
      hap('light');
      try {
        await api('/api/admin/export', { kind: d.kind });
        hap('success');
        toast('Fayl chatga yuborildi ✓', 'success');
      } catch (e) {
        hap('error');
        toast(e.message, 'error');
      } finally {
        delete el.dataset.loading;
        if (chev) chev.textContent = '›';
      }
    },
  };

  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || !app.contains(el)) return;
    e.preventDefault();
    const fn = ACTIONS[el.dataset.act];
    if (fn) fn(el.dataset, el);
  });

  // =====================================================================
  // BOOT
  // =====================================================================
  function setupTelegram() {
    if (!tg) return;
    try {
      tg.ready();
      tg.expand();
      if (ver('6.1')) {
        tg.setHeaderColor('secondary_bg_color');
        tg.setBackgroundColor('secondary_bg_color');
      }
      if (ver('7.7') && tg.disableVerticalSwipes) tg.disableVerticalSwipes();
      if (hasBack) tg.BackButton.onClick(back);
      if (hasMain) tg.MainButton.onClick(() => { if (S.mainHandler) S.mainHandler(); });
      if (tg.onEvent) {
        tg.onEvent('themeChanged', () => render(false, true));
        tg.onEvent('fullscreenChanged', () => { fsByUser = false; updateFsUi(); });
        tg.onEvent('fullscreenFailed', (e) => fsFailed(e && e.error));
      }
    } catch (_) { /* ignore */ }
  }

  document.addEventListener('fullscreenchange', updateFsUi);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (S.sheetCancel) { e.preventDefault(); S.sheetCancel(); return; }
    if (S.stack.length > 1 && !document.fullscreenElement) { e.preventDefault(); back(); }
  });

  async function boot() {
    setupTelegram();
    if (tgFs() && fsPref() && !isFs()) setFullscreen(true, false);
    if (!initData) {
      let bot = '';
      try { bot = (await (await fetch('/api/public')).json()).bot_username || ''; } catch (_) { /* ignore */ }
      S.stack = [{ name: 'outside', params: { bot } }];
      render();
      return;
    }
    try {
      await loadMe();
    } catch (e) {
      app.innerHTML = `<div class="screen" style="padding-top:40px">${errorView(e, 'reload')}</div>`;
      return;
    }
    let start = (tg.initDataUnsafe && tg.initDataUnsafe.start_param) || '';
    try { start = start || new URLSearchParams(window.location.search).get('screen') || ''; } catch (_) { /* ignore */ }
    if (!S.me.access) S.stack = [{ name: 'gate', params: {} }];
    else S.stack = [{ name: 'home', params: {} }];
    if (start === 'results') S.stack.push({ name: 'results', params: {} });
    else if (start === 'admin' && S.me.is_admin) S.stack.push({ name: 'admin', params: {} });
    else if ((start === 'rate' || start === 'vote') && S.me.access) S.stack.push({ name: 'rate_subjects', params: {} });
    else if (start === 'my_scores') S.stack.push({ name: 'my_scores', params: {} });
    render();
  }

  boot();
})();
