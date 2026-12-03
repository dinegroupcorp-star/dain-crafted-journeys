/* 오후 2시 v2.0 — 낮술 지도 + 낮술패스
 * Vanilla ES module. No build step.
 */
import DATA from './data.js?v=24';
import { statusAt, parseHours, parseBreak, dayHours, hm, hasBreakToday, hoursLines } from './hours.js?v=23';
import { createBackend, REASON_TEXT } from './backend.js?v=24';
import { createMapEngine, openNaverMap, openKakaoMap, directionLinks } from './map.js?v=30';
import { CONFIG, APP, isSupabaseConfigured, saveConfig } from './config.js?v=25';
import {
  t, getLang, setLang, LANGS, langLabel, applyStaticI18n, isKo,
  translateArea, translateZone, shortArea, translateDrink, translateCategory, localizeDays, benefitTitle, benefitNote,
} from './i18n.js?v=29';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ───────── PC 2단 레이아웃 (900px 이상) ─────────
 * 헤더(.topbar)와 목록(#listPanel)을 왼쪽 컬럼(#sideCol)으로 옮겨
 * 왼쪽 = 검색·필터·목록, 오른쪽 = 넓은 지도 의 2단 화면을 만든다.
 * 모바일(899px 이하)에서는 원래 DOM 자리로 되돌린다.
 */
const DESK_MQ = window.matchMedia('(min-width: 900px)');
function isDesk() {
  return DESK_MQ.matches;
}
function syncLayout() {
  const side = $('#sideCol');
  const app = $('#app');
  const mapWrap = $('#mapWrap');
  const map = $('#map');
  const topbar = $('.topbar');
  const list = $('#listPanel');
  const filter = $('#filterPanel');
  if (!side || !app || !mapWrap || !map || !topbar || !list || !filter) return;
  if (isDesk()) {
    if (list.parentElement !== side) {
      side.appendChild(topbar);
      side.appendChild(list);
    }
    // 목록은 상시 보이는 영역이라 스크린리더에도 항상 노출
    list.setAttribute('aria-hidden', 'false');
    // 모바일에서 목록 시트가 열린 채 넓어진 경우: 목록은 컬럼이 되었으므로 시트·스크림만 닫는다
    if (document.body.dataset.panel === 'listPanel') {
      list.classList.remove('isOpen');
      delete document.body.dataset.panel;
      const scrim = $('#scrim');
      if (scrim && !$$('.panel.isOpen').length) {
        scrim.classList.remove('isOn');
        scrim.setAttribute('aria-hidden', 'true');
      }
    }
  } else {
    if (topbar.parentElement !== mapWrap) mapWrap.insertBefore(topbar, map.nextSibling);
    if (list.parentElement !== app) app.insertBefore(list, filter);
    const open = document.body.dataset.panel === 'listPanel';
    list.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (!open) list.classList.remove('isOpen');
  }
}

const S = {
  stores: DATA.stores.map((s) => Object.assign({}, s)),
  view: [],
  area: 'all',
  mode: 'sim',
  filters: { open: false, nobreak: false, terrace: false },
  drinks: new Set(),
  q: '',
  user: null,
  coupons: [],
  selectedId: null,
  me: null,
  near: false,
  nearRadius: 0,
  locAsked: false,
  engine: null,
  backend: null,
  pendingStore: null,
  pendingAction: null,
  pendingCoupon: null,
  pin: { code: '', digits: '', coupon: null, fromOwner: false },
  tick: null,
};

/* ───────────── 유틸 ───────────── */
function toast(msg, ms = 2400) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}
let toastTimer;

function haversine(a, b) {
  if (!a || !b) return null;
  const R = 6371000;
  const toR = Math.PI / 180;
  const dLat = (b[0] - a[0]) * toR;
  const dLng = (b[1] - a[1]) * toR;
  const la1 = a[0] * toR;
  const la2 = b[0] * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function fmtDist(m) {
  if (m == null) return '';
  return m < 1000 ? Math.round(m / 10) * 10 + 'm' : (m / 1000).toFixed(1) + 'km';
}
function dday(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  const d = Math.ceil(ms / 86400000);
  if (d < 0) return t('pass.expired');
  if (d === 0) return t('pass.today');
  return t('pass.dday', { n: d });
}
function fmtDate(iso) {
  const d = new Date(iso);
  return String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
}
function fmtTime(iso) {
  const d = new Date(iso);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function basisDate() {
  if (S.mode === 'now') return new Date();
  const d = new Date();
  d.setHours(14, 0, 0, 0);
  return d;
}
function simDate() {
  const d = new Date();
  d.setHours(14, 0, 0, 0);
  return d;
}
function basisLabel() {
  const d = basisDate();
  const DAY_KO = ['일', '월', '화', '수', '목', '금', '토'];
  const DAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DAY_JA = ['日', '月', '火', '水', '木', '金', '土'];
  const DAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];
  const lang = getLang();
  const dn = (lang === 'en' ? DAY_EN : lang === 'ja' ? DAY_JA : lang === 'zh' ? DAY_ZH : DAY_KO)[d.getDay()];
  return (
    d.getMonth() + 1 + '/' + d.getDate() + ' (' + dn + ') ' +
    (S.mode === 'sim' ? '14:00' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'))
  );
}
function areaName(a) {
  return a === 'all' ? t('area.all') : translateArea(a);
}
function placeLabel(s) {
  const area = translateArea(s.area);
  return s.zone ? area + ' · ' + translateZone(s.zone) : area;
}
function hoursSummary(s) {
  // 카드·상세에서 쓰는 한 줄 요약 (비한국어에서 설명문 대신)
  const wd = s.hoursWeekday || s.hoursWeekend || '';
  const we = s.hoursWeekend || wd;
  const brk = s.breakRaw && s.breakRaw !== '없음' ? ' · ' + t('detail.breakSummary', { time: s.breakWeekday || s.breakWeekend }) : ' · ' + t('detail.noBreak');
  return t('hours.weekday') + ' ' + wd + ' / ' + t('hours.weekend') + ' ' + we + brk;
}
function storeById(id) {
  return S.stores.find((s) => s.id === id);
}
function phoneFirst(s) {
  return (s.phone || '').split(/[\/,]/)[0].trim();
}
function telHref(s) {
  const p = phoneFirst(s);
  return p ? 'tel:' + p.replace(/[^\d+]/g, '') : '';
}
function activeCouponFor(storeId) {
  return S.coupons.find((c) => c.storeId === storeId && c.status === 'active') || null;
}

/* ───────────── 상태·필터 ───────────── */
const RANK = { open: 0, break: 1, before: 2, after: 3, dayoff: 4 };

function refreshStatuses() {
  const base = basisDate();
  const sim = simDate();
  const now = new Date();
  S.stores.forEach((s) => {
    s.st = statusAt(s, base);
    s.stSim = statusAt(s, sim);
    s.stNow = statusAt(s, now);
    s.rank = RANK[s.st.code];
    s.breakNow = !!s.stNow.brk;
  });
}

function drinkMatch(s) {
  if (!S.drinks.size) return true;
  return s.drinks.some((d) => S.drinks.has(d));
}
function textMatch(s) {
  const q = S.q.trim().toLowerCase();
  if (!q) return true;
  const hay = [s.name, s.short, s.area, s.category, s.signature, s.point, s.address, s.drinks.join(' '), s.terrace === 'O' ? '테라스' : '']
    .join(' ')
    .toLowerCase();
  return q.split(/\s+/).every((t) => !t || hay.includes(t));
}
function applyFilters() {
  const d = basisDate().getDay();
  let out = S.stores.filter((s) => {
    if (S.area !== 'all' && s.area !== S.area) return false;
    if (S.filters.open && s.st.code !== 'open') return false;
    if (S.filters.nobreak && hasBreakToday(s, d)) return false;
    if (S.filters.terrace && s.terrace !== 'O') return false;
    if (!drinkMatch(s)) return false;
    if (!textMatch(s)) return false;
    return true;
  });
  const areaOrder = {};
  DATA.areas.forEach((a, i) => { areaOrder[a.key] = i; });
  out.forEach((s) => {
    s.dist = S.me ? haversine(S.me, [s.lat, s.lng]) : null;
  });
  // 내 주변 모드: 가까운 곳이 보이는 반경만 남킨다 (3km → 8km → 제한 없음)
  if (S.near && S.me) {
    S.nearRadius = nearRadiusFor(out);
    if (S.nearRadius) out = out.filter((s) => s.dist != null && s.dist <= S.nearRadius);
  } else {
    S.nearRadius = 0;
  }
  const nearMode = S.near && !!S.me;
  out.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (nearMode && a.dist != null && b.dist != null && Math.abs(a.dist - b.dist) > 20) return a.dist - b.dist;
    if (a.pilot !== b.pilot) return a.pilot ? -1 : 1;
    if (a.dist != null && b.dist != null && Math.abs(a.dist - b.dist) > 120) return a.dist - b.dist;
    if (areaOrder[a.area] !== areaOrder[b.area]) return areaOrder[a.area] - areaOrder[b.area];
    return a.id - b.id;
  });
  S.view = out;
}

/** 내 주변 반경 — 가까운 곳 몇 곳은 반드시 보이도록 넓힌다 */
function nearRadiusFor(list) {
  if (!S.me) return 0;
  const d = list
    .map((s) => haversine(S.me, [s.lat, s.lng]))
    .filter((x) => x != null)
    .sort((a, b) => a - b);
  if (!d.length) return 0;
  if (d.length >= 4 && d[3] <= 3000) return 3000;
  if (d[0] <= 8000) return 8000;
  return 0;
}

function activeFilterCount() {
  let n = 0;
  if (S.filters.open) n++;
  if (S.filters.nobreak) n++;
  if (S.filters.terrace) n++;
  n += S.drinks.size;
  if (S.area !== 'all') n++;
  return n;
}

/* ───────────── 상단 칩 ───────────── */
const QUICK = [
  { key: 'open', label: '지금 영업중', kind: 'filter' },
  { key: 'nobreak', label: '브레이크 없음', kind: 'filter' },
  { key: 'terrace', label: '테라스', kind: 'filter' },
];
const DRINK_LABEL = { 요리주점: '요리주점' };

function renderRail() {
  const rail = $('#quickRail');
  if (!rail) return;
  rail.setAttribute('aria-label', t('rail.aria'));
  let html =
    '<button class="railBtn' + (S.area === 'all' ? ' isActive' : '') + '" data-jump="all" aria-label="' + esc(t('rail.all')) + '">' +
    '<span class="railIcon" aria-hidden="true">⤢</span><span class="railTxt">' + esc(t('rail.all')) + '</span></button>';
  DATA.areas.forEach((a) => {
    html +=
      '<button class="railBtn' + (S.area === a.key ? ' isActive' : '') + '" data-jump="' + esc(a.key) + '" aria-label="' + esc(t('rail.moveTo', { area: translateArea(a.key) })) + '">' +
      '<span class="railIcon railIcon--num">' + a.count + '</span><span class="railTxt">' + esc(shortArea(a.key)) + '</span></button>';
  });
  html +=
    '<button class="railBtn railBtn--loc" id="locBtn" aria-label="' + esc(t('rail.current')) + '">' +
    '<span class="railIcon" aria-hidden="true">◎</span><span class="railTxt">' + esc(t('rail.loc')) + '</span></button>';
  rail.innerHTML = html;
  $$('#quickRail .railBtn[data-jump]').forEach((b) => {
    b.onclick = () => {
      const a = b.getAttribute('data-jump');
      S.area = a;
      S.near = false;
      renderAreaRow();
      renderRail();
      refreshAll();
      jumpToArea(a);
    };
  });
  const act = $('#quickRail .railBtn.isActive');
  if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
  const loc = $('#locBtn');
  if (loc) loc.onclick = locate;
}

function renderAreaRow() {
  const total = S.stores.length;
  let html = '<button class="chip' + (S.area === 'all' ? ' isActive' : '') + '" data-area="all">' + esc(t('area.all')) + ' <b>' + total + '</b></button>';
  DATA.areas.forEach((a) => {
    html +=
      '<button class="chip' + (S.area === a.key ? ' isActive' : '') + '" data-area="' + esc(a.key) + '">' +
      esc(translateArea(a.key)) + ' <b>' + a.count + '</b></button>';
  });
  $('#areaRow').innerHTML = html;
  $('#areaRow').setAttribute('aria-label', t('chip.areaAria'));
  const active = $('#areaRow .chip.isActive');
  if (active && active.scrollIntoView) active.scrollIntoView({ inline: 'center', block: 'nearest' });
  $$('#areaRow .chip').forEach((b) => {
    b.onclick = () => {
      S.area = b.getAttribute('data-area');
      S.near = false;
      renderAreaRow();
      renderRail();
      refreshAll({ fit: true });
    };
  });
}

function renderQuickChips() {
  let html = '';
  if (S.me) {
    html += '<button class="chip chip--near' + (S.near ? ' isActive' : '') + '" data-near="1">' + esc(t('chip.near')) + '</button>';
  }
  html += QUICK.map(
    (f) =>
      '<button class="chip' + (S.filters[f.key] ? ' isActive' : '') + '" data-quick="' + f.key + '">' + esc(t('chip.' + f.key)) + '</button>'
  ).join('');
  html += DATA.drinks
    .map(
      (d) =>
        '<button class="chip' + (S.drinks.has(d) ? ' isActive' : '') + '" data-drink="' + esc(d) + '">' +
        esc(translateDrink(d)) + '</button>'
    )
    .join('');
  if (activeFilterCount() > 0) {
    html += '<button class="chip chip--filter isActive" data-quick="clear">' + esc(t('chip.clear')) + ' <span class="chipX">✕</span></button>';
  }
  $('#quickChips').innerHTML = html;
  $('#quickChips').setAttribute('aria-label', t('chip.quickAria'));
  const nearBtn = $('#quickChips [data-near]');
  if (nearBtn) {
    nearBtn.onclick = () => {
      if (!S.me) { locate(); return; }
      S.near = !S.near;
      refreshAll();
      if (S.near) focusNearby();
    };
  }
  $$('#quickChips [data-quick]').forEach((b) => {
    b.onclick = () => {
      const k = b.getAttribute('data-quick');
      if (k === 'clear') {
        S.filters = { open: false, nobreak: false, terrace: false };
        S.drinks.clear();
      } else {
        S.filters[k] = !S.filters[k];
      }
      syncFilterInputs();
      refreshAll();
    };
  });
  $$('#quickChips [data-drink]').forEach((b) => {
    b.onclick = () => {
      const d = b.getAttribute('data-drink');
      if (S.drinks.has(d)) S.drinks.delete(d);
      else S.drinks.add(d);
      syncFilterInputs();
      refreshAll();
    };
  });
}

/* ───────────── 필터 패널 ───────────── */
function renderFilterPanel() {
  const d = basisDate().getDay();
  const base = S.stores.filter((s) => S.area === 'all' || s.area === S.area);
  $('#fOpenCount').textContent = t('unit.places', { n: base.filter((s) => s.st.code === 'open').length });
  $('#fNoBreakCount').textContent = t('unit.places', { n: base.filter((s) => !hasBreakToday(s, d)).length });
  $('#fTerraceCount').textContent = t('unit.places', { n: base.filter((s) => s.terrace === 'O').length });
  const counts = {};
  base.forEach((s) => s.drinks.forEach((x) => (counts[x] = (counts[x] || 0) + 1)));
  $('#drinkGrid').innerHTML = DATA.drinks
    .map(
      (x) =>
        '<button class="drinkBtn' + (S.drinks.has(x) ? ' isOn' : '') + '" data-fdrink="' + esc(x) + '">' +
        esc(translateDrink(x)) + ' <em>' + (counts[x] || 0) + '</em></button>'
    )
    .join('');
  $('#areaGrid').innerHTML =
    '<button class="drinkBtn' + (S.area === 'all' ? ' isOn' : '') + '" data-farea="all">' + esc(t('area.all')) + ' <em>' + S.stores.length + '</em></button>' +
    DATA.areas
      .map(
        (a) =>
          '<button class="drinkBtn' + (S.area === a.key ? ' isOn' : '') + '" data-farea="' + esc(a.key) + '">' + esc(translateArea(a.key)) + ' <em>' + a.count + '</em></button>'
      )
      .join('');
  $$('#drinkGrid [data-fdrink]').forEach((b) => {
    b.onclick = () => {
      const x = b.getAttribute('data-fdrink');
      if (S.drinks.has(x)) S.drinks.delete(x);
      else S.drinks.add(x);
      renderFilterPanel();
      updateFilterPreview();
    };
  });
  $$('#areaGrid [data-farea]').forEach((b) => {
    b.onclick = () => {
      S.area = b.getAttribute('data-farea');
      renderFilterPanel();
      updateFilterPreview();
    };
  });
  updateFilterPreview();
}
function updateFilterPreview() {
  const saved = { view: S.view };
  const prevArea = S.area;
  applyFilters();
  $('#filterResult').textContent = S.view.length;
  S.view = saved.view;
  S.area = prevArea;
}
function syncFilterInputs() {
  $$('#filterPanel [data-filter]').forEach((i) => {
    i.checked = !!S.filters[i.getAttribute('data-filter')];
  });
}

/* ───────────── 목록 ───────────── */
function shortStatus(st) {
  if (st.code === 'open') return t('status.open');
  if (st.code === 'break') return t('status.break');
  if (st.code === 'after') return t('status.after');
  if (st.code === 'dayoff') return t('status.dayoff');
  if (st.code === 'before') return t('status.before', { time: hm(st.open) });
  return st.label;
}

function badgeHtml(s) {
  let h = '';
  if (s.pilot) h += '<span class="tag tag--gold">' + esc(t('detail.recommended')) + '</span>';
  if (s.pilot) h += '<span class="tag tag--amber">' + esc(t('detail.passPartner')) + '</span>';
  if (s.terrace === 'O') h += '<span class="tag tag--green">' + esc(t('chip.terrace')) + '</span>';
  return h;
}
function renderList() {
  const nearOn = S.near && !!S.me;
  const sub = (nearOn ? t('list.near') + ' · ' : '') + areaName(S.area) + ' ' + t('unit.places', { n: S.view.length });
  $('#listSub').textContent = sub + ' · ' + basisLabel();
  if (!S.view.length) {
    $('#listBody').innerHTML =
      '<div class="empty">' + esc(t('list.empty')) + '<br><b>' + esc(t('list.emptyHint')) + '</b></div>';
    return;
  }
  $('#listBody').innerHTML = S.view
    .map((s, i) => {
      const tags = s.drinks.map((d) => '<span class="tag">' + esc(translateDrink(d)) + '</span>').join('');
      const brTxt = s.breakRaw && s.breakRaw !== '없음'
        ? s.breakWeekday || s.breakWeekend || s.breakRaw
        : '';
      const br = brTxt ? '<span class="tag">' + esc(t('status.breakRange', { from: brTxt.split('~')[0].trim(), to: (brTxt.split('~')[1] || '').trim() })) + '</span>' : '';
      return (
        '<article class="card' + (s.pilot ? ' card--pilot' : '') + (s.id === S.selectedId ? ' isSelected' : '') + '" data-store="' + s.id + '" tabindex="0" role="button">' +
        '<div class="cardRank">' + (i + 1) + '</div>' +
        '<div class="cardMain">' +
        '<div class="cardTop"><span class="cardName">' + esc(s.name) + '</span><span class="cardArea">' + esc(translateArea(s.area)) + (s.zone ? '<i class="cardZone">' + esc(translateZone(s.zone)) + '</i>' : '') + '</span></div>' +
        '<div class="cardMeta">' + badgeHtml(s) + tags + br + '</div>' +
        '<div class="cardPoint">' + esc(isKo() ? s.point : hoursSummary(s)) + '</div>' +
        '</div>' +
        '<div class="cardRight">' +
        '<span class="statusPill statusPill--' + s.st.code + '">' + esc(shortStatus(s.st)) + '</span>' +
        (s.dist != null ? '<span class="dist">' + fmtDist(s.dist) + '</span>' : '') +
        '</div></article>'
      );
    })
    .join('');
  $$('#listBody [data-store]').forEach((el) => {
    const id = +el.getAttribute('data-store');
    el.onclick = () => openDetail(id);
    el.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openDetail(id);
      }
    };
  });
}

/* ───────────── 지도 ───────────── */
function renderPins() {
  if (!S.engine) return;
  S.engine.setPins(
    S.view.map((s) => ({
      store: s,
      lat: s.lat,
      lng: s.lng,
      status: s.st,
      onClick: (store) => openDetail(store.id),
    })),
    { singleArea: S.area !== 'all' }
  );
}

function pointsOf(list) {
  return list.map((s) => ({ lat: s.lat, lng: s.lng }));
}

function jumpToArea(area, opts = {}) {
  const list = S.stores.filter((s) => area === 'all' || s.area === area);
  if (!list.length) return;
  if (area === 'all') {
    // 전국을 한 번에 맞추면 화면 위로 북한이 들어오거나 수도권이 상단에 가린다 → 수도권 기본 화면
    S.engine.setHome();
  } else {
    S.engine.fitPoints(pointsOf(list), { maxZoom: 15 });
  }
  $$('.railBtn').forEach((b) => b.classList.toggle('isActive', b.getAttribute('data-jump') === area));
}

/* ───────────── 상세 ───────────── */
function statusLine(st, mode) {
  const when = mode === 'sim' ? t('mode.sim') : t('mode.now');
  switch (st.code) {
    case 'open':
      return { dot: 'open', label: t('status.openNow', { when }), detail: t('status.until', { time: hm(st.close) }) };
    case 'break':
      return { dot: 'break', label: t('status.break'), detail: t('status.breakRange', { from: hm(st.brk.open), to: hm(st.brk.close) }) };
    case 'before':
      return { dot: 'before', label: t('status.before', { time: hm(st.open) }), detail: hm(st.open) + ' ~ ' + hm(st.close) };
    case 'after':
      return { dot: 'after', label: t('status.closedToday'), detail: t('status.until', { time: hm(st.close) }) };
    default:
      return { dot: 'dayoff', label: t('status.dayoff'), detail: t('status.regClosed') };
  }
}

function scrollWithin(box, el, offset) {
  if (!box || !el) return;
  const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - (offset || 0);
  box.scrollTo({ top, behavior: 'smooth' });
}

function openDetail(id) {
  const s = storeById(id);
  if (!s) return;
  S.selectedId = id;
  refreshStatuses();
  renderDetail(s);
  openPanel('detailPanel');
  ensureVisible(s);
  // PC: 왼쪽 목록에서도 고른 매장이 보이게 표시하고 스크롤한다
  if (isDesk()) {
    $$('#listBody [data-store]').forEach((el) => {
      el.classList.toggle('isSelected', +el.getAttribute('data-store') === id);
    });
    const card = $('#listBody [data-store="' + id + '"]');
    if (card) scrollWithin($('#listBody'), card, 10);
  }
}

function ensureVisible(s) {
  if (!S.engine) return;
  S.engine.setCenter(s.lat, s.lng);
}

function renderDetail(s) {
  const now = statusLine(s.st, S.mode);
  const sim = S.mode === 'sim' ? s.stNow : s.stSim;
  const altLabel = S.mode === 'sim' ? t('mode.now') : t('mode.sim');
  const simTxt =
    sim.code === 'open'
      ? t('status.open') + ' · ' + t('status.until', { time: hm(sim.close) }) + (sim.brk ? ' (' + t('status.breakRange', { from: hm(sim.brk.open), to: hm(sim.brk.close) }) + ')' : ' · ' + t('detail.noBreak'))
      : sim.code === 'break'
      ? t('status.breakRange', { from: hm(sim.brk.open), to: hm(sim.brk.close) })
      : sim.code === 'dayoff'
      ? t('status.dayoff')
      : sim.code === 'before'
      ? t('status.before', { time: hm(sim.open) })
      : t('status.after');
  const cp = activeCouponFor(s.id);
  const tel = telHref(s);
  const ig = s.instagram && s.instagram !== '-' ? s.instagram : '';

  let passBlock = '';
  if (cp) {
    passBlock =
      '<div class="passCard">' +
      '<div class="passCardTop"><span class="passCardLabel">' + esc(t('pass.issued')) + '</span>' +
      '<span class="passDday">' + dday(cp.expiresAt) + '</span></div>' +
      '<div class="passCardTitle">' + esc(benefitTitle(cp.benefitTitle)) + '</div>' +
      '<div class="passCardNote">' + esc(benefitNote(cp.benefitNote)) + '</div>' +
      '<div class="passCodeRow"><div class="passCode">' + esc(cp.code) + '</div>' +
      '<div class="passCodeHint">' + esc(t('pass.showCode')) + '</div></div>' +
      '<button class="passCardBtn" data-use="' + esc(cp.code) + '">' + esc(t('pass.use')) + '</button>' +
      '</div>';
  } else {
    passBlock =
      '<div class="passCard">' +
      '<div class="passCardTop"><span class="passCardLabel">' + esc(t('pass.title')) + '</span></div>' +
      '<div class="passCardTitle">' + esc(benefitTitle(s.passBenefit.title)) + '</div>' +
      '<div class="passCardNote">' + esc(benefitNote(s.passBenefit.note)) + ' · Owhoo 2' + '</div>' +
      '<button class="passCardBtn" data-get-pass="' + s.id + '">' + esc(t('pass.getBtn')) + '</button>' +
      '</div>';
  }

  const brkRaw = s.breakWeekday || s.breakWeekend || '';
  $('#detailBody').innerHTML =
    '<div class="detailTop">' +
    '<div class="badgeRow">' +
    (s.pilot ? '<span class="badge badge--pilot">' + esc(t('detail.recommended')) + '</span><span class="badge badge--pass">' + esc(t('detail.passPartner')) + '</span>' + (s.verifiedAt ? '<span class="badge badge--muted">' + esc(t('detail.verified', { date: s.verifiedAt })) + '</span>' : '') : '<span class="badge badge--muted">' + esc(translateCategory(s.category)) + '</span>') +
    '</div>' +
    '<h2 class="detailName">' + esc(s.name) + '</h2>' +
    '<div class="detailCat">' + esc(translateCategory(s.category)) + ' · ' + esc(placeLabel(s)) + (s.dist != null ? ' · ' + fmtDist(s.dist) : '') + '</div>' +
    '<div class="statusCard">' +
    '<div class="statusHead"><span class="statusDot statusDot--' + now.dot + '"></span>' +
    '<span class="statusLabel">' + esc(now.label) + '</span>' +
    '<span class="statusDetail">' + esc(now.detail) + '</span></div>' +
    '<div class="statusRow2"><span>' + esc(altLabel) + '</span><span class="statusRow2v">' + esc(simTxt) + '</span></div>' +
    '</div>' +
    '<div class="infoGrid">' +
    '<div class="infoRow"><div class="infoKey">' + esc(t('detail.hours')) + '</div><div class="infoVal">' +
      hoursLines(s).map((l) => '<div><b>' + esc(localizeDays(l.days)) + '</b> ' + esc(l.time === '휴무' ? t('hours.closed') : l.time) + '</div>').join('') +
      (s.verifiedAt ? '<div class="infoSub">' + esc(t('detail.verified', { date: s.verifiedAt })) + '</div>' : '') +
      '</div></div>' +
    '<div class="infoRow"><div class="infoKey">' + esc(t('detail.break')) + '</div><div class="infoVal">' + (brkRaw ? esc(isKo() ? s.breakRaw : brkRaw.split('~')[0].trim() + '–' + (brkRaw.split('~')[1] || '').trim()) : '<span class="muted">' + esc(t('detail.breakNone')) + '</span>') + '</div></div>' +
    '<div class="infoRow"><div class="infoKey">' + esc(t('detail.terrace')) + '</div><div class="infoVal">' + (s.terrace === 'O' ? '<b>' + esc(t('detail.terraceYes')) + '</b>' : s.terrace === '△' ? esc(t('detail.terraceSome')) : '<span class="muted">' + esc(t('detail.terraceNo')) + '</span>') + '</div></div>' +
    '<div class="infoRow"><div class="infoKey">' + esc(t('detail.address')) + '</div><div class="infoVal">' + esc(s.address) + '<button class="copyBtn" data-copy="' + esc(s.address) + '">' + esc(t('detail.copy')) + '</button></div></div>' +
    '<div class="infoRow"><div class="infoKey">' + esc(t('detail.contact')) + '</div><div class="infoVal">' +
    (tel ? '<a href="' + tel + '" style="color:inherit;font-weight:900">' + esc(s.phone) + '</a>' : '<span class="muted">' + esc(t('detail.noPhone')) + '</span>') +
    (ig ? '<div class="infoSub">' + esc(ig) + '</div>' : '') +
    '</div></div>' +
    '<div class="infoRow"><div class="infoKey">' + esc(t('detail.signature')) + '</div><div class="infoVal">' + esc(s.signature || '—') + '</div></div>' +
    '</div>' +
    passBlock +
    '<div class="pointBox"><b>' + esc(t('detail.point')) + '</b><br>' + esc(isKo() ? s.point : hoursSummary(s)) + '</div>' +
    '<div class="dirRow">' +
    '<button class="dirBtn dirBtn--kakao" data-dir="kakao"><span class="dirIcon">🟡</span>' + esc(t('detail.dir.kakao')) + '</button>' +
    '<button class="dirBtn dirBtn--naver" data-dir="naver"><span class="dirIcon">🟢</span>' + esc(t('detail.dir.naver')) + '</button>' +
    (tel ? '<a class="dirBtn dirBtn--plain" href="' + tel + '"><span class="dirIcon">📞</span>' + esc(t('detail.dir.call')) + '</a>' : '') +
    '<button class="dirBtn dirBtn--plain" data-dir="share"><span class="dirIcon">↗</span>' + esc(t('detail.dir.share')) + '</button>' +
    '</div>' +
    '<div class="detailFoot">' + esc(t('detail.foot')) + '<br>' + esc(t('detail.passFoot', { days: CONFIG.COUPON_DAYS })) + '</div>' +
    '</div>';

  $$('#detailBody [data-get-pass]').forEach((b) => {
    b.onclick = () => startIssue(s);
  });
  $$('#detailBody [data-use]').forEach((b) => {
    b.onclick = () => {
      const c = S.coupons.find((x) => x.code === b.getAttribute('data-use'));
      if (c) openPinModal(c);
    };
  });
  $$('#detailBody [data-copy]').forEach((b) => {
    b.onclick = async () => {
      try {
        await navigator.clipboard.writeText(b.getAttribute('data-copy'));
        toast(t('detail.copied'));
      } catch (e) {
        toast(t('detail.address') + ': ' + b.getAttribute('data-copy'));
      }
    };
  });
  $$('#detailBody [data-dir]').forEach((b) => {
    b.onclick = () => {
      const k = b.getAttribute('data-dir');
      if (k === 'kakao') openKakaoMap(s);
      else if (k === 'naver') openNaverMap(s);
      else shareStore(s);
    };
  });
}

async function shareStore(s) {
  const url = location.origin + location.pathname + '#store=' + s.id;
  const text = 'Owhoo 2 · ' + s.name + ' (' + placeLabel(s) + ') — ' + benefitTitle(s.passBenefit.title);
  if (navigator.share) {
    try {
      await navigator.share({ title: s.name, text, url });
      return;
    } catch (e) {}
  }
  try {
    await navigator.clipboard.writeText(text + ' ' + url);
    toast(t('toast.shareCopied'));
  } catch (e) {
    toast(t('toast.shareLink', { url }));
  }
}

/* ───────────── 패널 관리 ───────────── */
function openPanel(id) {
  $$('.panel').forEach((p) => {
    if (p.id !== id) {
      p.classList.remove('isOpen');
      p.setAttribute('aria-hidden', 'true');
    }
  });
  const el = document.getElementById(id);
  el.classList.add('isOpen');
  el.setAttribute('aria-hidden', 'false');
  document.body.dataset.panel = id;
  const scrim = $('#scrim');
  if (scrim) {
    scrim.classList.add('isOn');
    scrim.setAttribute('aria-hidden', 'false');
    scrim.onclick = () => closeAllPanels();
  }
  // PC에서는 목록 패널이 상시 보이는 컬럼이므로 열림/닫힘과 무관하게 노출
  const lp = $('#listPanel');
  if (lp && isDesk()) lp.setAttribute('aria-hidden', 'false');
}
function closePanel(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('isOpen');
  el.setAttribute('aria-hidden', 'true');
  if (document.body.dataset.panel === id) delete document.body.dataset.panel;
  const scrim = $('#scrim');
  if (scrim && !$$('.panel.isOpen').length) {
    scrim.classList.remove('isOn');
    scrim.setAttribute('aria-hidden', 'true');
  }
  const lp = $('#listPanel');
  if (lp && isDesk()) lp.setAttribute('aria-hidden', 'false');
}
function closeAllPanels() {
  $$('.panel').forEach((p) => {
    p.classList.remove('isOpen');
    p.setAttribute('aria-hidden', 'true');
  });
  delete document.body.dataset.panel;
  const scrim = $('#scrim');
  if (scrim) {
    scrim.classList.remove('isOn');
    scrim.setAttribute('aria-hidden', 'true');
  }
  const lp = $('#listPanel');
  if (lp && isDesk()) lp.setAttribute('aria-hidden', 'false');
}

function openModal(html, cls = '') {
  const m = $('#modal');
  $('#modalCard').className = 'modalCard' + (cls ? ' ' + cls : '');
  $('#modalCard').innerHTML = html;
  m.classList.add('isOpen');
  m.setAttribute('aria-hidden', 'false');
  m.onclick = (e) => {
    if (e.target === m) closeModal();
  };
}
function closeModal() {
  const m = $('#modal');
  m.classList.remove('isOpen');
  m.setAttribute('aria-hidden', 'true');
  $('#modalCard').innerHTML = '';
  S.pin = { code: '', digits: '', coupon: null, fromOwner: false };
}

/* ───────────── 낮술패스 ───────────── */
function updatePassBadge() {
  const n = S.coupons.filter((c) => c.status === 'active').length;
  const badge = $('#passBadge');
  badge.textContent = n;
  badge.hidden = !n;
}

async function loadCoupons() {
  if (!S.backend || !S.user) {
    S.coupons = [];
    updatePassBadge();
    return;
  }
  try {
    S.coupons = await S.backend.listCoupons();
  } catch (e) {
    console.warn('[pass] 쿠폰을 불러오지 못했습니다.', e.message);
    S.coupons = [];
    toast(t('pass.loadFail'));
  }
  updatePassBadge();
}

function setUser(user) {
  S.user = user;
  const btn = $('#meBtn');
  btn.classList.toggle('hasUser', !!user);
  $('#meDot').hidden = !user;
  btn.setAttribute('aria-label', user ? user.nickname + ' · ' + t('info.login') : t('info.login'));
  loadCoupons().then(() => {
    renderPass();
    if (S.selectedId) renderDetail(storeById(S.selectedId));
  });
}

function requireLogin(next) {
  if (S.user) return true;
  S.pendingAction = next;
  openLoginModal();
  return false;
}

function openLoginModal(purpose) {
  const demo = S.backend.mode === 'demo';
  const ko = isKo();

  const kakaoBtn =
    '<button class="btn btn--kakao loginProvider" id="loginKakao">' +
    '<span class="loginProviderMark" aria-hidden="true">💬</span>' + esc(t('login.kakao')) +
    '</button>';
  const googleBtn =
    '<button class="btn btn--google loginProvider" id="loginGoogle">' +
    '<span class="loginProviderMark loginProviderMark--g" aria-hidden="true">G</span>' + esc(t('login.google')) +
    '</button>';

  const emailBlock =
    '<div class="loginOr"><span>' + esc(t('login.or')) + '</span></div>' +
    '<div class="loginEmailRow">' +
    '<input id="loginEmail" class="loginEmail" type="email" inputmode="email" autocomplete="email" ' +
    'placeholder="' + esc(t('login.emailPh')) + '" aria-label="' + esc(t('login.emailPh')) + '" />' +
    '<button class="btn btn--primary loginEmailBtn" id="loginEmailGo">' + esc(t('login.emailGo')) + '</button>' +
    '</div>';

  // 한국어: 카카오가 기본 / 그 외 언어: 구글·이메일이 기본, 카카오는 보조
  const mainProviders = ko ? kakaoBtn : googleBtn;
  const subProvider = ko
    ? googleBtn
    : '<button class="loginSmall" id="loginKakao">' + esc(t('login.kakaoSmall')) + '</button>';

  openModal(
    '<div class="loginHead">' +
      '<div class="loginEmojiLogin" aria-hidden="true">🍶</div>' +
      '<h2 class="modalTitle">' + esc(ko ? t('pass.loginTitle') : t('login.titleIntl')) + '</h2>' +
      '<p class="modalDesc">' + esc(ko ? t('pass.loginDesc') : t('login.descIntl')) + '</p>' +
      '</div>' +
      '<div class="loginStack">' +
      mainProviders +
      emailBlock +
      subProvider +
      '</div>' +
      (demo
        ? '<div class="loginNote">' + esc(t('pass.loginNoteDemo', { pin: CONFIG.DEMO_PIN })) + '</div>'
        : '<div class="loginNote">' + esc(t('login.note')) + '</div>') +
      '<a class="loginOwnerBeer" href="https://www.beerstacks.com/signup" target="_blank" rel="noopener">' + esc(t('login.ownerBeer')) + '</a>' +
      '<button class="btn btn--ghostLine modalClose" id="loginCancel">' + esc(t('pass.later')) + '</button>',
    'modalCard--login'
  );

  $('#loginCancel').onclick = () => {
    S.pendingAction = null;
    closeModal();
  };
  const kakao = $('#loginKakao');
  if (kakao) kakao.onclick = () => startProvider('kakao');
  const google = $('#loginGoogle');
  if (google) google.onclick = () => startProvider('google');
  const mailGo = $('#loginEmailGo');
  if (mailGo) mailGo.onclick = () => startEmailLogin();
  const mail = $('#loginEmail');
  if (mail) {
    mail.onkeydown = (e) => {
      if (e.key === 'Enter') startEmailLogin();
    };
  }
}

/** 로그인 완료 공통 처리: 사용자 반영 → 모달 닫기 → 대기 중이던 동작 실행 */
function finishLogin(u, msg) {
  setUser(u);
  closeModal();
  toast(msg || t('pass.startDemo'));
  const next = S.pendingAction;
  S.pendingAction = null;
  if (typeof next === 'function') setTimeout(next, 260);
}

function startProvider(provider) {
  if (S.backend.mode !== 'supabase') {
    // 데모 모드: 실제 OAuth 대신 이 기기에만 저장되는 데모 계정으로 진행
    demoSignIn();
    return;
  }
  try {
    S.backend.signIn(provider);
  } catch (e) {
    toast(t('toast.loginFail', { msg: e.message }));
  }
}

function startEmailLogin() {
  const input = $('#loginEmail');
  const email = ((input && input.value) || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    toast(t('login.emailInvalid'));
    if (input) input.focus();
    return;
  }
  if (S.backend.mode !== 'supabase') {
    demoSignIn();
    return;
  }
  const btn = $('#loginEmailGo');
  if (btn) btn.disabled = true;
  Promise.resolve(S.backend.signInWithEmail(email))
    .then(() => {
      toast(t('login.emailSent', { email }), 4200);
      const note = $('#modalCard .loginNote');
      if (note) note.textContent = t('login.emailSent', { email });
    })
    .catch((e) => {
      if (btn) btn.disabled = false;
      toast(t('toast.loginFail', { msg: e.message }));
    });
}

async function demoSignIn() {
  const btn = $('#modalCard .loginProvider');
  if (btn) btn.disabled = true;
  try {
    const u = await S.backend.signIn();
    finishLogin(u, S.backend.mode === 'supabase' ? null : t('pass.startDemo'));
  } catch (e) {
    if (btn) btn.disabled = false;
    toast(t('toast.loginFail', { msg: e.message }));
  }
}

async function startIssue(store) {
  if (!requireLogin(() => startIssue(store))) return;
  try {
    const res = await S.backend.issueCoupon(store);
    await loadCoupons();
    renderDetail(store);
    renderPass();
    toast(res.reused ? t('pass.reused') : t('pass.newIssued'));
    const card = $('#detailBody .passCard');
    if (card) setTimeout(() => scrollWithin($('#detailBody'), card, 90), 120);
  } catch (e) {
    if (e.code === 'login_required') {
      S.user = null;
      openLoginModal();
      return;
    }
    toast(t('pass.issueFail', { msg: e.message }));
  }
}

function renderPass() {
  if (!S.backend) return;
  const demo = S.backend.mode === 'demo';
  const body = $('#passBody');
  if (!S.user) {
    body.innerHTML =
      '<div class="loginCard">' +
      '<div class="loginEmoji">🎟️</div>' +
      '<div class="loginTitle">' + esc(t('pass.loginTitle2')) + '</div>' +
      '<div class="loginDesc">' + esc(t('pass.loginDesc2')) + '</div>' +
      '<button class="btn btn--' + (demo || !isKo() ? 'amber' : 'kakao') + '" id="passLogin">' + esc(demo ? t('pass.demoStart') : isKo() ? t('pass.kakaoStart') : t('info.login')) + '</button>' +
      '<div class="loginNote">' + esc(demo ? t('pass.loginNoteDemo', { pin: CONFIG.DEMO_PIN }) : isKo() ? t('pass.loginNoteKakao') : t('login.note')) + '</div>' +
      '</div>' +
      ownerRowHtml();
    $('#passLogin').onclick = () => openLoginModal();
    bindOwnerRow();
    return;
  }
  const active = S.coupons.filter((c) => c.status === 'active');
  const done = S.coupons.filter((c) => c.status !== 'active');
  $('#passSub').textContent = S.user.nickname + ' · ' + t('pass.available') + ' ' + active.length;
  let html = '';
  html += '<div class="passSectionTitle">' + esc(t('pass.available')) + ' <span>' + active.length + '</span></div>';
  html += active.length
    ? active.map(couponHtml).join('')
    : done.length
    ? '<div class="passEmpty">' + esc(t('pass.emptyNone')) + '<br><b>' + esc(t('pass.emptyNoneHint')) + '</b></div>'
    : '<div class="passEmpty">' + esc(t('pass.emptyNo')) + '<br><b>' + esc(t('pass.emptyNoHint')) + '</b></div>';
  if (done.length) {
    html += '<div class="passSectionTitle">' + esc(t('pass.past')) + ' <span>' + done.length + '</span></div>';
    html += done.map(couponHtml).join('');
  }
  html += ownerRowHtml();
  html += passGuideHtml();
  body.innerHTML = html;
  $$('#passBody [data-passuse]').forEach((b) => {
    b.onclick = () => {
      const c = S.coupons.find((x) => x.code === b.getAttribute('data-passuse'));
      if (c) openPinModal(c);
    };
  });
  $$('#passBody [data-passstore]').forEach((b) => {
    b.onclick = () => {
      closePanel('passPanel');
      openDetail(+b.getAttribute('data-passstore'));
    };
  });
  bindOwnerRow();
}

function couponHtml(c) {
  const isActive = c.status === 'active';
  const used = c.status === 'used';
  return (
    '<article class="coupon' + (isActive ? '' : used ? ' coupon--used' : ' coupon--expired') + '">' +
    '<div class="couponMain">' +
    '<div class="couponTop"><div><div class="couponStore">' + esc(c.storeName) + '</div>' +
    '<div class="couponArea">' + esc(translateArea(c.storeArea || '')) + ' · ' + (used ? t('pass.usedAt', { date: fmtDate(c.usedAt), time: fmtTime(c.usedAt) }) : t('pass.issuedAt', { date: fmtDate(c.issuedAt) })) + '</div></div>' +
    '<span class="couponDday">' + (isActive ? dday(c.expiresAt) : used ? t('pass.useDone') : t('pass.expired')) + '</span></div>' +
    '<div class="couponBenefit">' + esc(benefitTitle(c.benefitTitle)) + '</div>' +
    '<div class="couponNote">' + esc(benefitNote(c.benefitNote || '')) + '</div>' +
    (isActive
      ? '<div class="couponCodeBox"><div><div class="couponCodeLabel">' + esc(t('pass.code')) + '</div><div class="couponCodeVal">' + esc(c.code) + '</div></div>' +
        '<div style="font-size:9.5px;font-weight:700;color:#9A8B74;text-align:right;line-height:1.4">' + esc(t('pass.showOwner')) + '</div></div>' +
        '<div class="couponActions"><button class="btn btn--ghostLine" data-passstore="' + c.storeId + '">' + esc(t('bottom.list')) + '</button>' +
        '<button class="btn btn--amber" data-passuse="' + esc(c.code) + '">' + esc(t('pass.use')) + '</button></div>'
      : '') +
    '</div></article>'
  );
}

function passGuideHtml() {
  return (
    '<div class="passGuide">' +
    '<div class="passGuideTitle">' + esc(t('pass.guideTitle')) + '</div>' +
    '<ol class="passGuideList">' +
    '<li>' + esc(t('pass.guide1')) + '</li>' +
    '<li>' + esc(t('pass.guide2')) + '</li>' +
    '<li>' + esc(t('pass.guide3')) + '</li>' +
    '</ol>' +
    '<div class="passGuideNote">' + esc(t('pass.guideNote', { days: CONFIG.COUPON_DAYS })) + '</div>' +
    '</div>'
  );
}

function ownerRowHtml() {
  return (
    '<div class="ownerRow"><button class="ownerLink" id="ownerMode">' + esc(t('pass.ownerLink')) + '</button></div>'
  );
}
function bindOwnerRow() {
  const b = $('#ownerMode');
  if (b) b.onclick = openOwnerModal;
}

function openOwnerModal() {
  openModal(
    '<h2 class="modalTitle">' + esc(t('pass.ownerTitle')) + '</h2>' +
      '<p class="modalDesc">' + esc(t('pass.ownerDesc')) + '</p>' +
      '<div class="field"><label for="ownerCode">' + esc(t('pass.ownerCode')) + '</label>' +
      '<input id="ownerCode" placeholder="OW2-XXXXXX" autocomplete="off" autocapitalize="characters" style="letter-spacing:1.5px;font-family:ui-monospace,monospace" /></div>' +
      '<div class="modalActions"><button class="btn btn--ghostLine" id="ownerCancel">' + esc(t('detail.close')) + '</button>' +
      '<button class="btn btn--primary" id="ownerNext">' + esc(t('pass.ownerNext')) + '</button></div>' +
      '<div class="loginNote">' +
      (S.backend && S.backend.mode === 'demo'
        ? esc(t('pass.ownerNoteDemo', { pin: CONFIG.DEMO_PIN }))
        : esc(t('pass.ownerNote'))) +
      '</div>' +
      // 점주 로그인 화면에서 비어스택스 가입 링크를 함께 노출한다
      '<a class="beerJoin" href="https://www.beerstacks.com/signup" target="_blank" rel="noopener">' +
      '<span class="beerJoinBadge" aria-hidden="true">🍺</span>' +
      '<span class="beerJoinText"><b>' + esc(t('owner.beerTitle')) + '</b>' +
      '<em>' + esc(t('owner.beerDesc')) + '</em></span>' +
      '<span class="beerJoinChev" aria-hidden="true">↗</span>' +
      '</a>'
  );
  $('#ownerCancel').onclick = closeModal;
  $('#ownerNext').onclick = () => {
    const code = ($('#ownerCode').value || '').trim().toUpperCase();
    if (!/^OW2-[A-Z0-9]{4,8}$/.test(code)) {
      toast(t('toast.pinFormat'));
      $('#ownerCode').focus();
      return;
    }
    S.pendingCoupon = null;
    S.pin = { code, digits: '', coupon: null, fromOwner: true };
    renderPinModal();
  };
}

function openPinModal(coupon) {
  S.pin = { code: coupon.code, digits: '', coupon, fromOwner: false };
  renderPinModal();
}

function renderPinModal() {
  const c = S.pin.coupon;
  const demoNote =
    S.backend && S.backend.mode === 'demo'
      ? '<div class="pinFoot">' + esc(t('pass.pinDemo', { pin: CONFIG.DEMO_PIN })) + '</div>'
      : '<div class="pinFoot">' + esc(t('pass.pinFoot', { n: CONFIG.DEMO_PIN_ATTEMPTS || 5 })) + '</div>';
  openModal(
    '<div class="pinWrapBox">' +
      '<h2 class="modalTitle">' + esc(t('pass.pinTitle')) + '</h2>' +
      '<p class="modalDesc">' + esc(S.pin.fromOwner ? t('pass.pinDescOwner') : t('pass.pinDescSelf')) + '</p>' +
      (c
        ? '<div class="pinCoupon"><div class="pinCouponCode">' + esc(c.code) + '</div>' +
          '<div class="pinCouponBenefit">' + esc(c.storeName) + ' · ' + esc(benefitTitle(c.benefitTitle)) + '</div></div>'
        : '<div class="pinCoupon"><div class="pinCouponCode">' + esc(S.pin.code) + '</div>' +
          '<div class="pinCouponBenefit">' + esc(t('pass.pinOwnerUse')) + '</div></div>') +
      '<div class="pinDots" id="pinDots">' + '<span class="pinDotItem"></span>'.repeat(4) + '</div>' +
      '<div class="pinMsg" id="pinMsg"></div>' +
      '<div class="keypad" id="keypad">' +
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => '<button class="key" data-key="' + n + '">' + n + '</button>').join('') +
      '<button class="key key--fn" data-key="cancel">' + esc(t('pass.pinCancel')) + '</button>' +
      '<button class="key" data-key="0">0</button>' +
      '<button class="key key--fn" data-key="back">⌫</button>' +
      '</div>' +
      demoNote +
      '</div>'
  );
  bindKeypad();
}

function bindKeypad() {
  const dots = $$('#pinDots .pinDotItem');
  const msg = $('#pinMsg');
  const paint = () => dots.forEach((d, i) => d.classList.toggle('filled', i < S.pin.digits.length));
  $$('#keypad [data-key]').forEach((b) => {
    b.onclick = async () => {
      const k = b.getAttribute('data-key');
      if (k === 'cancel') {
        closeModal();
        return;
      }
      if (k === 'back') {
        S.pin.digits = S.pin.digits.slice(0, -1);
        paint();
        return;
      }
      if (S.pin.digits.length >= 4) return;
      if (k === 'cancel') return;
      S.pin.digits += k;
      paint();
      msg.textContent = '';
      if (S.pin.digits.length === 4) {
        await submitPin();
      }
    };
  });
}

async function submitPin() {
  const btnLock = $('#keypad');
  if (btnLock) btnLock.style.pointerEvents = 'none';
  const msg = $('#pinMsg');
  msg.className = 'pinMsg';
  msg.textContent = t('pass.pinChecking');
  try {
    const res = await S.backend.redeemCoupon(S.pin.code, S.pin.digits);
    if (res.ok) {
      await loadCoupons();
      renderPass();
      if (S.selectedId) renderDetail(storeById(S.selectedId));
      showPinSuccess(res);
      return;
    }
    const left = res.attemptsLeft;
    msg.textContent = (REASON_TEXT[res.reason] || t('toast.useFail', { msg: '' })) + (left != null ? ' ' + t('pass.attemptsLeft', { n: left }) : '');
    $('#pinDots').classList.add('shake');
    setTimeout(() => $('#pinDots').classList.remove('shake'), 340);
    S.pin.digits = '';
    $$('#pinDots .pinDotItem').forEach((d) => d.classList.remove('filled'));
    if (btnLock) btnLock.style.pointerEvents = '';
    if (res.reason === 'already_used' || res.reason === 'expired' || res.reason === 'locked') {
      await loadCoupons();
      renderPass();
      setTimeout(() => {
        closeModal();
        openPanel('passPanel');
      }, 1400);
    }
  } catch (e) {
    msg.textContent = t('toast.pinFail', { msg: e.message });
    if (btnLock) btnLock.style.pointerEvents = '';
  }
}

function showPinSuccess(res) {
  const c = res.coupon || S.pin.coupon;
  const storeName = res.storeName || (c && c.storeName) || t('detail.title');
  const when = c && c.usedAt ? fmtDate(c.usedAt) + ' ' + fmtTime(c.usedAt) : t('pass.justNow');
  openModal(
    '<div class="pinSuccess">' +
      '<div class="successRing">✓</div>' +
      '<div class="successTitle">' + esc(t('pass.pinSuccess')) + '</div>' +
      '<div class="successDesc">' + esc(t('pass.pinSuccessDesc', { store: storeName })) + '</div>' +
      '<div class="successReceipt">' +
      '<div><span>' + esc(t('pass.receiptNo')) + '</span><b>' + esc(S.pin.code) + '</b></div>' +
      '<div><span>' + esc(t('pass.receiptBenefit')) + '</span><b>' + esc(benefitTitle((c && c.benefitTitle) || t('pass.title'))) + '</b></div>' +
      '<div><span>' + esc(t('pass.receiptTime')) + '</span><b>' + esc(when) + '</b></div>' +
      '</div>' +
      '<button class="btn btn--primary modalClose" id="successClose">' + esc(t('pass.confirm')) + '</button>' +
      '</div>',
    'modalCard--center'
  );
  $('#successClose').onclick = () => {
    closeModal();
    openPanel('passPanel');
  };
}

/* ───────────── 회사 정보(사업자 정보·법적 고지) ───────────── */
function openSiteInfo() {
  openModal(
    '<h2 class="modalTitle">' + esc(t('foot.title')) + '</h2>' +
      '<p class="modalDesc">오후 2시 · Owhoo 2 — ' + esc(t('app.slogan')) + '</p>' +
      '<div class="footModal">' +
      '<section><h3>고객 지원</h3><dl>' +
      '<div><dt>영업시간</dt><dd>평일 10:00~18:30 (점심시간 12:30~13:30)</dd></div>' +
      '<div><dt>이메일</dt><dd><a href="mailto:help@dinegroup.net">help@dinegroup.net</a></dd></div>' +
      '</dl></section>' +
      '<section><h3>사업자 정보</h3><dl>' +
      '<div><dt>상호</dt><dd>다인그룹 주식회사</dd></div>' +
      '<div><dt>대표</dt><dd>최호열</dd></div>' +
      '<div><dt>사업자등록번호</dt><dd>836-87-02937</dd></div>' +
      '<div><dt>통신판매업신고번호</dt><dd>2023-경기시흥-1577</dd></div>' +
      '<div><dt>주소</dt><dd>경기도 시흥시 산현마을길 15, 101호</dd></div>' +
      '<div><dt>개인정보 관리 책임자</dt><dd>최호열</dd></div>' +
      '</dl>' +
      '<div class="footModalBtns">' +
      '<a class="btn btn--ghostLine" href="mailto:hoyoul@dinegroup.net?subject=' + encodeURIComponent('오후 2시 입점·제휴 문의') + '">입점·제휴 문의</a>' +
      '<a class="btn btn--ghostLine" href="mailto:help@dinegroup.net?subject=' + encodeURIComponent('오후 2시 문의') + '">고객 문의</a>' +
      '</div></section>' +
      '<section><h3>법적 고지 · 정보의 책임</h3>' +
      '<p>다인그룹 주식회사가 운영하는 오후 2시는 매장 정보를 소개하는 플랫폼으로, 주류의 판매·배달 등 거래의 당사자가 아닙니다. 매장의 영업시간·주종·혜택 등 정보는 매장 사정에 따라 달라질 수 있으니 방문 전 매장에 확인해 주세요.</p>' +
      '<h3 style="margin-top:10px">법적 고지 · 저작권</h3>' +
      '<p>다인그룹 주식회사 사이트의 모든 정보, 콘텐츠 및 UI 등에 대한 무단 복제, 배포, 스크래핑 등의 행위는 저작권법, 콘텐츠산업 진흥법 등에 의하여 엄격히 금지되며 법적 조치를 받을 수 있습니다.</p>' +
      '</section>' +
      '<a class="btn btn--amber" style="display:block;margin-top:13px;text-align:center;text-decoration:none;line-height:42px;height:42px;border-radius:12px;font-size:12px;font-weight:900" href="https://www.beerstacks.com/signup" target="_blank" rel="noopener">' + esc(t('owner.beerCta')) + '</a>' +
      '<p class="footCopy">© 2026 Dine Group Inc. All Rights Reserved.</p>' +
      '</div>' +
      '<button class="btn btn--ghostLine modalClose" id="footInfoClose">' + esc(t('detail.close')) + '</button>',
    'modalCard--center'
  );
  $('#footInfoClose').onclick = closeModal;
}

/* ───────────── 정보/설정 ───────────── */
function openInfo() {
  const demoBackend = !S.backend || S.backend.mode === 'demo';
  const kakao = !!CONFIG.KAKAO_JS_KEY;
  openModal(
    '<div class="infoHero">' +
      '<div class="logoMark">2</div>' +
      '<h2>' + esc(t('info.title')) + '</h2>' +
      '<p>' + esc(t('app.slogan')) + '<br>' + esc(t('info.count', { n: S.stores.length, version: APP.version })) + '</p>' +
      '</div>' +
      '<div class="infoList">' +
      '<div class="infoListItem"><span>' + esc(t('info.backend')) + '</span><span class="state ' + (demoBackend ? 'state--demo' : 'state--on') + '">' + esc(demoBackend ? t('info.demoLocal') : t('info.supabase')) + '</span></div>' +
      '<div class="infoListItem"><span>' + esc(t('info.login')) + '</span><span class="state ' + (demoBackend ? 'state--demo' : 'state--on') + '">' + esc(S.user ? S.user.nickname : demoBackend ? t('info.demoLogin') : t('info.kakaoLogin')) + '</span></div>' +
      '<div class="infoListItem"><span>' + esc(t('info.map')) + '</span><span class="state state--on">' + esc(CONFIG.TILE_PROVIDER === 'kakao' && kakao ? t('info.kakaoMap') : CONFIG.TILE_PROVIDER === 'osm' || !CONFIG.TILE_PROVIDER ? t('info.osm') : t('info.carto')) + '</span></div>' +
      '<div class="infoListItem"><span>' + esc(t('info.data')) + '</span><span class="state state--on">' + esc(t('info.dataCount', { n: S.stores.length })) + '</span></div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:12px">' +
      '<button class="btn btn--ghostLine" id="infoOwner" style="height:42px;font-size:12px">' + esc(t('info.ownerBtn')) + '</button>' +
      '<button class="btn btn--ghostLine" id="infoSettings" style="height:42px;font-size:12px">' + esc(t('info.settings')) + '</button>' +
      '</div>' +
      (S.user
        ? '<button class="btn btn--ghostLine modalClose" id="infoLogout" style="color:var(--red)">' + esc(t('info.logout')) + '</button>'
        : '') +
      '<button class="btn btn--primary modalClose" id="infoClose">' + esc(t('info.close')) + '</button>' +
      '<div class="loginNote" style="text-align:center">' + esc(t('info.source')) + '</div>'
  );
  $('#infoClose').onclick = closeModal;
  $('#infoOwner').onclick = openOwnerModal;
  $('#infoSettings').onclick = openSettings;
  const lo = $('#infoLogout');
  if (lo)
    lo.onclick = async () => {
      await S.backend.signOut();
      setUser(null);
      closeModal();
      toast(t('toast.loggedOut'));
    };
}

function openSettings() {
  openModal(
    '<h2 class="modalTitle">' + esc(t('settings.title')) + '</h2>' +
      '<p class="modalDesc">' + esc(t('settings.desc')) + '</p>' +
      '<div class="field"><label>' + esc(t('settings.supabaseUrl')) + '</label><input id="cfgUrl" placeholder="https://xxxx.supabase.co" value="' + esc(CONFIG.SUPABASE_URL || '') + '"></div>' +
      '<div class="field"><label>' + esc(t('settings.anonKey')) + '</label><input id="cfgKey" placeholder="eyJhbGciOi..." value="' + esc(CONFIG.SUPABASE_ANON_KEY || '') + '"></div>' +
      '<div class="field"><label>' + esc(t('settings.kakaoKey')) + '</label><input id="cfgKakao" placeholder="Kakao JavaScript key" value="' + esc(CONFIG.KAKAO_JS_KEY || '') + '"></div>' +
      '<div class="field"><label>' + esc(t('settings.tile')) + '</label><select id="cfgTile">' +
      [['osm', 'OpenStreetMap (default)'], ['carto', 'CartoDB Voyager'], ['cartoLight', 'CartoDB Positron'], ['kakao', 'Kakao Map']]
        .map(([k, label]) => '<option value="' + k + '"' + (CONFIG.TILE_PROVIDER === k ? ' selected' : '') + '>' + label + '</option>')
        .join('') +
      '</select></div>' +
      '<div class="field"><label>' + esc(t('settings.cartoKey')) + '</label><input id="cfgCarto" placeholder="CartoDB API key" value="' + esc(CONFIG.CARTO_API_KEY || '') + '"></div>' +
      '<div class="fieldHint">' + esc(t('settings.hint')) + '</div>' +
      '<div class="modalActions"><button class="btn btn--ghostLine" id="cfgCancel">' + esc(t('settings.cancel')) + '</button><button class="btn btn--primary" id="cfgSave">' + esc(t('settings.save')) + '</button></div>'
  );
  $('#cfgCancel').onclick = closeModal;
  $('#cfgSave').onclick = () => {
    saveConfig({
      SUPABASE_URL: $('#cfgUrl').value.trim(),
      SUPABASE_ANON_KEY: $('#cfgKey').value.trim(),
      KAKAO_JS_KEY: $('#cfgKakao').value.trim(),
      TILE_PROVIDER: $('#cfgTile').value,
      CARTO_API_KEY: $('#cfgCarto').value.trim(),
    });
    location.reload();
  };
}

/* ───────────── 전체 갱신 ───────────── */
function updateCounts() {
  const open = S.view.filter((s) => s.st.code === 'open').length;
  $('#countNum').textContent = S.view.length;
  $('#countUnit').textContent = t('unit.places', { n: '' }).trim();
  const whenTxt = S.mode === 'sim' ? t('mode.sim') : t('mode.now');
  const nearOn = S.near && !!S.me;
  $('#countSub').textContent = nearOn
    ? t('bottom.near')
    : open ? t('bottom.nowOpen', { when: whenTxt, n: open }) : t('bottom.noOpen', { when: whenTxt });
  const n = activeFilterCount();
  $('#filterBadge').textContent = n;
  $('#filterBadge').hidden = !n;
  $('#filterBtn').classList.toggle('isOn', n > 0);
  $('#basisLabel').textContent = basisLabel();
  $('#modeChip').hidden = !(S.backend && S.backend.mode === 'demo');
}

function refreshAll(opts = {}) {
  refreshStatuses();
  applyFilters();
  renderPins();
  renderList();
  updateCounts();
  renderQuickChips();
  if ($('#filterPanel').classList.contains('isOpen')) renderFilterPanel();
  if (opts.fit) {
    if (S.area === 'all') S.engine.setHome();
    else if (S.view.length) S.engine.fitPoints(pointsOf(S.view), { maxZoom: 15 });
  }
}

/* ───────────── 언어 전환 ───────────── */
function renderLangMenu() {
  const menu = $('#langMenu');
  if (!menu) return;
  menu.innerHTML = LANGS.map(
    (l) =>
      '<button class="langOpt' + (getLang() === l.code ? ' isOn' : '') + '" role="menuitem" data-lang="' + l.code + '">' +
      '<b>' + l.label + '</b><span>' + esc(l.name) + '</span></button>'
  ).join('');
  $$('#langMenu [data-lang]').forEach((b) => {
    b.onclick = () => {
      setLanguage(b.getAttribute('data-lang'));
      closeLangMenu();
    };
  });
}
function closeLangMenu() {
  const menu = $('#langMenu');
  const btn = $('#langBtn');
  if (menu) menu.hidden = true;
  if (btn) btn.setAttribute('aria-expanded', 'false');
}
/** 상단 언어 버튼 상태 동기화 — 현재 언어 코드 표시 + 외국어 선택 시 강조 */
function syncLangBtn() {
  const btn = $('#langBtn');
  if (!btn) return;
  const code = getLang();
  const meta = LANGS.find((l) => l.code === code);
  const el = $('#langCode');
  if (el) el.textContent = meta ? meta.label : String(code).toUpperCase();
  btn.classList.toggle('isIntl', code !== 'ko');
  btn.setAttribute('aria-label', t('lang.label') + ' · ' + (meta ? meta.name : code));
  btn.title = meta ? meta.name : code;
}

function toggleLangMenu() {
  const menu = $('#langMenu');
  const btn = $('#langBtn');
  if (!menu || !btn) return;
  const open = menu.hidden;
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}
function setLanguage(lang) {
  setLang(lang);
  applyStaticI18n();
  syncLangBtn();
  syncTourBtn();
  if (tourOpen) renderTour();
  renderLangMenu();
  renderAreaRow();
  renderRail();
  renderQuickChips();
  refreshStatuses();
  applyFilters();
  renderPins();
  renderList();
  updateCounts();
  if (S.selectedId) renderDetail(storeById(S.selectedId));
  if ($('#filterPanel').classList.contains('isOpen')) renderFilterPanel();
  if ($('#passPanel').classList.contains('isOpen')) renderPass();
}

/* ───────────── 사장님 입점 · 비어스택스 ───────────── */
function openPartnerModal() {
  openModal(
    '<div class="partnerHead">' +
      '<div class="partnerEmoji" aria-hidden="true">🏬</div>' +
      '<h2 class="modalTitle">' + esc(t('partner.title')) + '</h2>' +
      '<p class="modalDesc">' + esc(t('partner.sub')) + '</p>' +
      '</div>' +
      '<div class="partnerCard">' +
      '<div class="partnerCardTitle">' + esc(t('partner.freeTitle')) + '</div>' +
      '<ul class="partnerList">' +
      '<li>' + esc(t('partner.free1')) + '</li>' +
      '<li>' + esc(t('partner.free2')) + '</li>' +
      '<li>' + esc(t('partner.free3')) + '</li>' +
      '</ul>' +
      '</div>' +
      '<div class="partnerCard partnerCard--brand">' +
      '<div class="partnerCardTitle">' + esc(t('partner.beerTitle')) + '</div>' +
      '<p class="partnerCardDesc">' + esc(t('partner.beerDesc')) + '</p>' +
      '<a class="btn btn--amber partnerCta" href="https://www.beerstacks.com/signup" target="_blank" rel="noopener">' + esc(t('partner.signup')) + ' ↗</a>' +
      '</div>' +
      '<div class="partnerContact">' +
      '<div><b>' + esc(t('partner.contact')) + '</b><span>' + esc(t('partner.contactDesc')) + '</span></div>' +
      '<a class="btn btn--ghostLine" href="mailto:hoyoul@dinegroup.net">✉️</a>' +
      '</div>' +
      '<div class="loginNote">' + esc(t('partner.note')) + '</div>' +
      '<button class="btn btn--ghostLine modalClose" id="partnerClose">' + esc(t('partner.close')) + '</button>'
  );
  const c = $('#partnerClose');
  if (c) c.onclick = closeModal;
}

/* ───────────── 이벤트 ───────────── */
function bindUI() {
  // 검색
  const q = $('#searchInput');
  let qTimer;
  q.oninput = () => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      S.q = q.value;
      $('#clearSearch').hidden = !q.value;
      refreshAll();
    }, 140);
  };
  q.onkeydown = (e) => {
    if (e.key === 'Enter') q.blur();
  };
  $('#clearSearch').onclick = () => {
    q.value = '';
    S.q = '';
    $('#clearSearch').hidden = true;
    refreshAll();
  };

  // 기준 시각
  $$('.seg').forEach((b) => {
    b.onclick = () => setMode(b.getAttribute('data-mode'));
  });

  // 패널 열기/닫기
  $$('[data-close]').forEach((b) => {
    b.onclick = () => closePanel(b.getAttribute('data-close'));
  });
  $('#countPill').onclick = () => {
    renderList();
    openPanel('listPanel');
  };
  $('#filterBtn').onclick = () => {
    syncFilterInputs();
    renderFilterPanel();
    openPanel('filterPanel');
  };
  $$('#filterPanel [data-filter]').forEach((i) => {
    i.onchange = () => {
      S.filters[i.getAttribute('data-filter')] = i.checked;
      renderFilterPanel();
    };
  });
  $('#filterReset').onclick = () => {
    S.filters = { open: false, nobreak: false, terrace: false };
    S.drinks.clear();
    S.area = 'all';
    syncFilterInputs();
    renderFilterPanel();
    renderAreaRow();
    refreshAll();
  };
  $('#filterApply').onclick = () => {
    closePanel('filterPanel');
    renderAreaRow();
    refreshAll({ fit: true });
  };

  // 레일은 renderRail() 이 직접 바인딩한다.
  // 인근 위치 안내
  const locAskYes = $('#locAskYes');
  if (locAskYes) locAskYes.onclick = () => { hideLocAsk(); locate(); };
  const locAskNo = $('#locAskNo');
  if (locAskNo) locAskNo.onclick = () => hideLocAsk();
  // 첫 방문 가이드 다시보기 (?)
  const tourBtn = $('#tourBtn');
  if (tourBtn) tourBtn.onclick = () => openTour({});
  const tourNextBtn = $('#tourNext');
  if (tourNextBtn) tourNextBtn.onclick = () => tourStep(1);
  const tourSkipBtn = $('#tourSkip');
  if (tourSkipBtn) tourSkipBtn.onclick = () => closeTour(true);
  // 언어 전환 · 사장님 입점
  const langBtn = $('#langBtn');
  if (langBtn) langBtn.onclick = (e) => { e.stopPropagation(); toggleLangMenu(); };
  document.addEventListener('click', (e) => {
    const menu = $('#langMenu');
    if (menu && !menu.hidden && !e.target.closest('.langWrap')) closeLangMenu();
  });
  const pb = $('#partnerBtn');
  if (pb) pb.onclick = openPartnerModal;
  const banner = $('#partnerBanner');
  if (banner) banner.onclick = openPartnerModal;
  const footMore = $('#footMore');
  if (footMore) footMore.onclick = openSiteInfo;

  // 낮술패스 · 로그인
  $('#passBtn').onclick = () => {
    renderPass();
    openPanel('passPanel');
  };
  $('#meBtn').onclick = () => {
    if (S.user) openInfo();
    else openLoginModal();
  };

  // 스와이프로 패널 닫기 (핸들)
  $$('.panelHandle').forEach((h) => {
    let startY = null;
    const panel = h.parentElement;
    h.addEventListener('pointerdown', (e) => {
      startY = e.clientY;
      h.setPointerCapture(e.pointerId);
    });
    h.addEventListener('pointermove', (e) => {
      if (startY == null) return;
      const dy = Math.max(0, e.clientY - startY);
      panel.style.transform = 'translateY(' + dy + 'px)';
    });
    h.addEventListener('pointerup', (e) => {
      if (startY == null) return;
      const dy = Math.max(0, e.clientY - startY);
      panel.style.transform = '';
      startY = null;
      if (dy > 70) closePanel(panel.id);
    });
  });

  // 해시로 매장 열기 (#store=14)
  window.addEventListener('hashchange', handleHash);
  window.addEventListener('resize', () => S.engine && S.engine.invalidate());

  // PC ↔ 모바일 폭 전환: DOM을 옮기고 지도를 다시 잡는다 (카카오 relayout 누락 방지)
  const onDeskChange = () => {
    syncLayout();
    if (S.engine) {
      S.engine.invalidate();
      setTimeout(() => S.engine && S.engine.invalidate(), 260);
    }
    if (tourOpen) renderTour();
  };
  if (DESK_MQ.addEventListener) DESK_MQ.addEventListener('change', onDeskChange);
  else if (DESK_MQ.addListener) DESK_MQ.addListener(onDeskChange);

  // PC 키보드: Esc 로 모달·시트·언어 메뉴 닫기
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || tourOpen) return;
    const menu = $('#langMenu');
    if (menu && !menu.hidden) { closeLangMenu(); return; }
    const modal = $('#modal');
    if (modal && modal.classList.contains('isOpen')) { closeModal(); return; }
    closeAllPanels();
  });
}

function setMode(mode) {
  S.mode = mode;
  const seg = $('.segmented');
  seg.dataset.active = mode;
  $$('.seg').forEach((b) => {
    const on = b.getAttribute('data-mode') === mode;
    b.classList.toggle('isActive', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  refreshAll();
}

function locate() {
  if (!navigator.geolocation) {
    toast(t('toast.noGeo'));
    return;
  }
  toast(t('toast.locating'), 1500);
  navigator.geolocation.getCurrentPosition(
    (pos) => applyMyLocation(pos.coords.latitude, pos.coords.longitude),
    (err) => {
      // 1 = 사용자가 거부·브라우저 차단, 그 외는 일시적 확인 실패
      toast(t(err && err.code === 1 ? 'toast.locDenied' : 'toast.locUnavailable'), 3400);
    },
    { timeout: 9000, maximumAge: 60000, enableHighAccuracy: false }
  );
}

/** 지도 표시 범위(남한) 안의 좌표인지 — 해외에서는 지도를 옮기지 않는다 */
function inServiceArea(lat, lng) {
  return lat >= 32.9 && lat <= 38.45 && lng >= 124.0 && lng <= 132.4;
}

/** 현위치를 받은 뒤: 내 주변 모드로 전환하고 가까운 낮술집이 보이게 지도를 움직인다 */
function applyMyLocation(lat, lng) {
  if (!S.engine) return;
  if (!inServiceArea(lat, lng)) {
    // 한국 밖(출장·여행 중) — 지도는 수도권 화면을 유지하고 이유만 알려준다
    S.near = false;
    refreshAll();
    toast(t('toast.locNone'), 4200);
    return;
  }
  S.me = [lat, lng];
  S.near = true;
  S.engine.setMe(lat, lng);
  refreshAll();
  const near = S.view.filter((s) => s.dist != null).sort((a, b) => a.dist - b.dist)[0];
  if (near && near.dist <= 8000) {
    focusNearby();
    toast(t('toast.locNear'));
  } else {
    S.engine.setCenter(lat, lng, 13);
    toast(t('toast.locNone'), 3800);
  }
}

/** 내 위치와 가까운 매장 몇 곳이 함께 보이도록 맞춘다 */
function focusNearby() {
  if (!S.engine || !S.me) return;
  const near = S.view.filter((s) => s.dist != null).sort((a, b) => a.dist - b.dist);
  if (!near.length) {
    S.engine.setCenter(S.me[0], S.me[1], 14);
    return;
  }
  if (near[0].dist <= 700) {
    S.engine.setCenter(S.me[0], S.me[1], 15);
    return;
  }
  const pts = [{ lat: S.me[0], lng: S.me[1] }].concat(near.slice(0, 6).map((s) => ({ lat: s.lat, lng: s.lng })));
  S.engine.fitPoints(pts, { maxZoom: 15, paddingTopLeft: [30, 260], paddingBottomRight: [30, 150] });
}

/* ─── 인근 위치 안내 (접속 시 먼저 물어본다) ─── */
function askedThisSession() {
  if (S.locAsked) return true;
  try {
    if (sessionStorage.getItem('owhoo2.locAsked') === '1') {
      S.locAsked = true;
      return true;
    }
  } catch (e) {}
  return false;
}

function showLocAsk() {
  const el = $('#locAsk');
  if (!el || S.locAsked) return;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
}

function hideLocAsk() {
  const el = $('#locAsk');
  S.locAsked = true;
  try { sessionStorage.setItem('owhoo2.locAsked', '1'); } catch (e) {}
  if (!el) return;
  el.classList.remove('show');
  setTimeout(() => { el.hidden = true; }, 300);
}

function maybeAskLocation() {
  if (!navigator.geolocation) return;
  if (askedThisSession()) return;
  const start = () => setTimeout(showLocAsk, 900);
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((st) => {
        // 이미 차단된 기기라면 브라우저 권한창이 바로 뜨지 않으므로 묻지 않는다
        if (st.state === 'denied') {
          S.locAsked = true;
          return;
        }
        start();
      })
      .catch(start);
  } else {
    start();
  }
}

/* ───────────── 첫 방문 3스텝 가이드(코치마크) ───────────── */
const TOUR_KEY = 'owhoo2.tourDone';
const TOUR_STEPS = ['area', 'map', 'pass'];
let tourIdx = 0;
let tourOpen = false;
let tourAfter = null;
let tourReturnFocus = null;
let tourLocPaused = false;

function tourSeen() {
  try { return localStorage.getItem(TOUR_KEY) === '1'; } catch (e) { return false; }
}
function markTourSeen() {
  try { localStorage.setItem(TOUR_KEY, '1'); } catch (e) {}
}
function syncTourBtn() {
  const b = $('#tourBtn');
  if (b) b.title = t('tour.replayTitle');
}

/** 스텝이 가리킬 영역을 앱 좌표계로 계산한다 */
function tourTargetRect(step) {
  const ar = $('#app').getBoundingClientRect();
  if (step === 'map' && isDesk()) {
    // PC: 왼쪽 컬럼을 피해 넓은 지도 영역만 스포트라이트
    const railW = 404;
    return {
      top: 82,
      left: railW + 22,
      width: Math.max(240, ar.width - railW - 108),
      height: Math.max(180, Math.min(380, ar.height - 300)),
    };
  }
  if (step === 'map') {
    // 매장 핀을 눌러 보는 지도 영역 — 상단 바 아래부터 하단 바 위까지
    const topbar = $('.topbar');
    const top = (topbar ? topbar.getBoundingClientRect().bottom - ar.top : 230) + 20;
    const bar = $('#countPill');
    const barTop = bar ? bar.getBoundingClientRect().top - ar.top : ar.height - 90;
    const h = Math.max(140, Math.min(270, barTop - top - 28));
    return { top, left: 14, width: Math.max(120, ar.width - 88), height: h };
  }
  const el = $(step === 'pass' ? '#passBtn' : '#areaRow');
  if (!el) return { top: 130, left: 14, width: Math.max(120, ar.width - 28), height: 56 };
  const r = el.getBoundingClientRect();
  const pad = step === 'pass' ? 7 : 6;
  return {
    top: r.top - ar.top - pad,
    left: Math.max(0, r.left - ar.left - pad),
    width: r.width + pad * 2,
    height: r.height + pad * 2,
  };
}

function renderTour() {
  const card = $('#tourCard');
  const hole = $('#tourHole');
  if (!card || !hole) return;
  const ar = $('#app').getBoundingClientRect();
  const n = TOUR_STEPS.length;
  const i = tourIdx + 1;

  $('#tourTitle').textContent = t('tour.step' + i + 'Title');
  $('#tourDesc').textContent = t('tour.step' + i + 'Desc');
  $('#tourStepNo').textContent = t('tour.stepOf', { i, n });
  $('#tourSkip').textContent = t('tour.skip');
  $('#tourNext').textContent = tourIdx === n - 1 ? t('tour.start') : t('tour.nextN', { i, n });
  $('#tourDots').innerHTML = TOUR_STEPS.map((_, k) => '<i' + (k === tourIdx ? ' class="on"' : '') + '></i>').join('');

  const r = tourTargetRect(TOUR_STEPS[tourIdx]);
  const first = !card.style.left;
  if (first) { card.style.transition = 'none'; hole.style.transition = 'none'; }

  hole.style.left = Math.round(r.left) + 'px';
  hole.style.top = Math.round(r.top) + 'px';
  hole.style.width = Math.round(r.width) + 'px';
  hole.style.height = Math.round(r.height) + 'px';

  const cw = Math.min(324, ar.width - 28);
  const ch = card.offsetHeight || 190;
  let top = r.top + r.height + 15;
  if (top + ch > ar.height - 14) top = Math.max(12, r.top - 15 - ch);
  let left = r.left + r.width / 2 - cw / 2;
  left = Math.max(14, Math.min(left, ar.width - cw - 14));
  card.style.left = Math.round(left) + 'px';
  card.style.top = Math.round(top) + 'px';

  if (first) {
    requestAnimationFrame(() => { card.style.transition = ''; hole.style.transition = ''; });
  }
}

function openTour(opts) {
  opts = opts || {};
  const el = $('#tour');
  if (!el) return;
  if (tourOpen) { tourIdx = 0; renderTour(); return; }
  tourReturnFocus = document.activeElement;
  tourIdx = 0;
  tourAfter = typeof opts.onDone === 'function' ? opts.onDone : null;
  // "인근 위치를 확인할까요?" 카드와 겹치지 않게: 떠 있으면 가이드 뒤에 잠시 숨긴다
  const loc = $('#locAsk');
  tourLocPaused = !!(loc && loc.classList.contains('show'));
  if (tourLocPaused) hideLocAskQuiet();
  tourOpen = true;
  el.hidden = false;
  renderTour();
  requestAnimationFrame(() => el.classList.add('isOn'));
  window.addEventListener('resize', renderTour);
  document.addEventListener('keydown', onTourKey);
  setTimeout(() => {
    const b = $('#tourNext');
    if (b && tourOpen) b.focus({ preventScroll: true });
  }, 90);
}

function closeTour(seen) {
  if (!tourOpen) return;
  tourOpen = false;
  if (seen) markTourSeen();
  const el = $('#tour');
  if (el) {
    el.classList.remove('isOn');
    setTimeout(() => { if (!tourOpen) el.hidden = true; }, 240);
  }
  window.removeEventListener('resize', renderTour);
  document.removeEventListener('keydown', onTourKey);
  const card = $('#tourCard');
  if (card) { card.style.left = ''; card.style.top = ''; }
  const after = tourAfter;
  tourAfter = null;
  if (tourReturnFocus && tourReturnFocus.focus) {
    try { tourReturnFocus.focus({ preventScroll: true }); } catch (e) {}
  }
  tourReturnFocus = null;
  if (after) setTimeout(after, 300);
  else if (tourLocPaused && !askedThisSession()) setTimeout(showLocAsk, 320);
  tourLocPaused = false;
}

function tourStep(dir) {
  if (dir > 0) {
    if (tourIdx >= TOUR_STEPS.length - 1) { closeTour(true); return; }
    tourIdx += 1;
  } else {
    if (tourIdx === 0) return;
    tourIdx -= 1;
  }
  renderTour();
}

function onTourKey(e) {
  if (!tourOpen) return;
  if (e.key === 'Escape') { e.preventDefault(); closeTour(true); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); tourStep(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); tourStep(-1); }
}

/** 위치 확인 카드를 "물어본 것으로" 기록하지 않고 잠시 내린다 */
function hideLocAskQuiet() {
  const el = $('#locAsk');
  if (!el) return;
  el.classList.remove('show');
  setTimeout(() => { if (!el.classList.contains('show')) el.hidden = true; }, 300);
}

function handleHash() {
  const m = /store=(\d+)/.exec(location.hash || '');
  if (m) openDetail(+m[1]);
}

/* ───────────── 부팅 ───────────── */
async function boot() {
  syncLayout();
  applyStaticI18n();
  syncLangBtn();
  renderLangMenu();
  renderAreaRow();
  renderRail();
  refreshStatuses();
  applyFilters();
  renderQuickChips();
  renderList();
  updateCounts();

  S.backend = await createBackend();
  updateCounts();
  setUser(S.backend.user || null);
  S.backend.onAuth((u) => setUser(u));
  if (S.backend.authError) toast(t('toast.loginFail', { msg: S.backend.authError }), 4000);

  S.engine = await createMapEngine($('#map'));
  S.engine.onMoveEnd(() => renderPins());
  // 첫 화면은 수도권(서울) — 전국에 맞추면 화면 위로 북한 지역이 들어온다
  S.engine.setHome();
  renderPins();
  S.engine.invalidate();

  bindUI();
  syncTourBtn();
  if (!tourSeen() && !/store=(\d+)/.test(location.hash || '')) {
    // 첫 방문: 가이드가 먼저, 끝나면(건너뛰면) 인근 위치 카드가 이어진다
    setTimeout(() => {
      openTour({ onDone: () => setTimeout(maybeAskLocation, 340) });
    }, 520);
  } else {
    maybeAskLocation();
  }

  // 기준 시각 30초마다 갱신 (지금 모드)
  clearInterval(S.tick);
  S.tick = setInterval(() => {
    if (S.mode === 'now') refreshAll();
    else updateCounts();
  }, 30000);

  const seg = $('.segmented');
  if (seg) {
    seg.dataset.active = S.mode;
    $$('.seg').forEach((b) => {
      const on = b.getAttribute('data-mode') === S.mode;
      b.classList.toggle('isActive', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  document.getElementById('app').setAttribute('aria-busy', 'false');
  handleHash();
  if (S.pendingAction) {
    const fn = S.pendingAction;
    S.pendingAction = null;
    fn();
  }
  if (S.user) {
    toast(t('toast.welcome', { name: S.user.nickname }), 2000);
  }

  // PWA
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

/* 디버그·검수용 핸들 (읽기 전용으로만 쓸 것) */
window.__owhoo2 = S;

boot().catch((e) => {
  console.error('[owhoo2] boot failed', e);
  document.getElementById('app').setAttribute('aria-busy', 'false');
  toast(t('toast.bootFail', { msg: e.message }), 5000);
});
