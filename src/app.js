/* 오후 2시 v2.0 — 낮술 지도 + 낮술패스
 * Vanilla ES module. No build step.
 */
import DATA from './data.js?v=35';
import { statusAt, parseHours, parseBreak, dayHours, hm, hasBreakToday, hoursLines, applyHoursToStore, photoUrl } from './hours.js?v=27';
import { createBackend, REASON_TEXT } from './backend.js?v=30';
import { createMapEngine, openNaverMap, openKakaoMap, directionLinks } from './map.js?v=39';
import { CONFIG, APP, isSupabaseConfigured, isNaverConfigured, saveConfig } from './config.js?v=31';
import {
  t, getLang, setLang, LANGS, langLabel, applyStaticI18n, isKo,
  translateArea, translateZone, shortArea, translateDrink, translateCategory, localizeDays, benefitTitle, benefitNote,
} from './i18n.js?v=58';
import { createOwnerCenter } from './owner.js?v=16';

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
  mode: 'now',
  filters: { open: false, nobreak: false, terrace: false, benefit: false, evening: false, acc: false },
  drinks: new Set(),
  q: '',
  user: null,
  coupons: [],
  selectedId: null,
  me: null,
  near: false,
  nearRadius: 0,
  mapRect: null, // 사용자가 지도를 직접 옮긴 뒤: 지금 화면 안(남한 범위)에 보이는 매장만 목록에 보여준다
  filtered: [], // 현재 필터(영업중·혜택·권역…)에 맞는 전국 매장 — 지도 핀은 항상 이 목록을 그린다
  locAsked: false,
  sheetOpen: false,
  engine: null,
  backend: null,
  pendingStore: null,
  pendingAction: null,
  pendingCoupon: null,
  pin: { code: '', digits: '', coupon: null, fromOwner: false },
  tick: null,
};

/* ───────────── 사장님 센터 (점주 혜택 툴 · AI 가입 도우미) ───────────── */
const OWNER = createOwnerCenter({
  S, $, $$, esc, benefitTitle, openPanel, openModal, closeModal, toast, refreshAll, renderDetail, storeById, openDetail,
});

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

/* ───────────── 영업 상태 제보 (Supabase RPC) ───────────── */
function sbRpcUrl(fn) {
  return String(CONFIG.SUPABASE_URL || '').trim().replace(/\/+$/, '') + '/rest/v1/rpc/' + fn;
}

function deviceId() {
  try {
    let v = localStorage.getItem('owhoo2.device');
    if (!v) {
      v = 'd-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem('owhoo2.device', v);
    }
    return v;
  } catch (e) {
    return null;
  }
}

/* ───────────── 방문자 통계 (비식별 · 개인정보 없음) ─────────────
 * 브라우저마다 랜덤 UUID 하나(visitor_id)만 localStorage 에 두고, 화면이 열릴 때 1회 기록한다.
 * IP·이름·이메일·쿠키 등 식별 정보는 보내지 않는다. 봇·관리자 화면은 세지 않는다.
 * 실패해도 앱 동작에는 아무 영향이 없다(try/catch·catch 무시). */
const VISITOR_KEY = 'owhoo2.visitor';
function visitorId() {
  try {
    let v = localStorage.getItem(VISITOR_KEY);
    if (!v || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
      v = crypto.randomUUID
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0;
            return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
          });
      localStorage.setItem(VISITOR_KEY, v);
    }
    return v;
  } catch (e) {
    return null;
  }
}
function isBotVisit() {
  try {
    if (navigator.webdriver) return true;
    const ua = navigator.userAgent || '';
    if (/bot|crawler|spider|slurp|bingpreview|facebookexternalhit|kakaotalk-scrap|yeti|daumoa|googlebot|petalbot|gptbot|claudebot|anthropic|ccbot|curl|wget|python-|node-fetch|headlesschrome|lighthouse|pagespeed/i.test(ua)) return true;
    if (/^\/admin(\.html)?(\/|$)/i.test(location.pathname || '')) return true;
    if (document.prerendering) return true;
  } catch (e) {}
  return false;
}
const visitSent = new Set();   // 이 화면(세션)에서 이미 보낸 기록 — 같은 경로·상권은 한 번만
function recordVisit(path, area, referrer) {
  try {
    if (!isSupabaseConfigured() || isBotVisit()) return;
    const vid = visitorId();
    if (!vid) return;
    const p = String(path || '/').slice(0, 120);
    const a = area && area !== 'all' ? String(area).slice(0, 40) : null;
    const key = p + '|' + (a || '');
    if (visitSent.has(key)) return;
    visitSent.add(key);
    fetch(sbRpcUrl('record_visit'), {
      method: 'POST',
      headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + CONFIG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_visitor_id: vid, p_path: p, p_area: a, p_referrer: referrer || null }),
      keepalive: true,
    }).catch(() => {});
  } catch (e) { /* 통계 기록 실패는 조용히 무시 */ }
}
function trackPageLoad() {
  const path = location.pathname && location.pathname !== '/index.html' ? location.pathname : '/';
  recordVisit(path, S.area, document.referrer || null);
}
function trackArea(area) {
  if (area && area !== 'all') recordVisit('/area/' + area, area, null);
}
function trackStore(s) {
  if (s) recordVisit('/store/' + s.id, s.area, null);
}

function agoText(iso) {
  const t0 = new Date(iso).getTime();
  if (!t0) return '';
  const m = Math.max(0, Math.round((Date.now() - t0) / 60000));
  if (m < 1) return t('report.agoJust');
  if (m < 60) return t('report.agoMin', { n: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('report.agoHour', { n: h });
  return t('report.agoDay', { n: Math.round(h / 24) });
}

function ownerStatusLabel(code) {
  if (code === 'normal') return t('report.ownerNormal');
  if (code === 'closed') return t('report.ownerClosed');
  if (code === 'no_break') return t('report.ownerNoBreak');
  return '';
}

function renderStatusLine(el, row) {
  if (!el) return;
  const bits = [];
  if (row && row.owner_status) {
    bits.push('<b>' + esc(ownerStatusLabel(row.owner_status)) + '</b> · ' + esc(row.owner_checked_on || ''));
  }
  if (row && row.last_status) {
    const ago = agoText(row.last_report_at);
    bits.push('<b>' + esc(row.last_status === 'open' ? t('report.recentOpen') : t('report.recentClosed')) + '</b>' +
      (ago && ago !== t('report.agoJust') ? ' · ' + esc(ago) : ''));
  }
  if (row && (row.open_count_6h || row.closed_count_6h)) {
    bits.push(esc(t('report.counts', { open: row.open_count_6h || 0, closed: row.closed_count_6h || 0 })));
  }
  el.innerHTML = bits.length ? bits.join('<br>') : esc(t('report.none'));
}

async function loadStoreStatus(id) {
  const el = $('#reportNow');
  if (!el || !isSupabaseConfigured()) return;
  try {
    const r = await fetch(sbRpcUrl('store_status'), {
      method: 'POST',
      headers: { apikey: CONFIG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_store_ids: [id] }),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const rows = await r.json();
    if (S.selectedId !== id) return;
    renderStatusLine($('#reportNow'), rows && rows[0]);
  } catch (e) {
    if (S.selectedId === id) renderStatusLine($('#reportNow'), null);
  }
}

async function submitReport(id, status) {
  const note = $('#reportNote');
  $$('#detailBody [data-report]').forEach((b) => (b.disabled = true));
  try {
    const r = await fetch(sbRpcUrl('report_store_status'), {
      method: 'POST',
      headers: { apikey: CONFIG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_store_id: id, p_status: status, p_device: deviceId(), p_reporter: S.user ? 'member' : 'guest' }),
    });
    const res = await r.json().catch(() => null);
    if (res && res.ok) {
      if (note) note.textContent = t('report.thanks');
      loadStoreStatus(id);
    } else if (res && res.reason === 'cooldown') {
      if (note) note.textContent = t('report.cooldown', { min: Math.ceil((res.retry_after_sec || 600) / 60) });
    } else if (res && res.reason === 'daily_limit') {
      if (note) note.textContent = t('report.dailyLimit');
    } else {
      if (note) note.textContent = t('report.fail');
    }
  } catch (e) {
    if (note) note.textContent = t('report.fail');
  } finally {
    $$('#detailBody [data-report]').forEach((b) => (b.disabled = false));
  }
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
    s.evening = isEveningOpen(s);
  });
}

/* 저녁 오픈 — 평일(월~금)에 문을 여는 가장 이른 시각이 16시 이후인 곳.
 * 등록 데이터에 openSlot('2시'|'5시')이 있으면 그 값을 그대로 쓴다(2026-12-18 몰트바부터).
 * 평일에 문을 여는 날이 없으면 모든 요일을 본다.
 */
function isEveningOpen(s) {
  if (s.openSlot) return s.openSlot === '5시';
  const openOf = (d) => {
    const h = parseHours(dayHours(s, d));
    return h.open;
  };
  const wd = [1, 2, 3, 4, 5].map(openOf).filter((x) => x != null);
  const all = wd.length ? wd : [0, 1, 2, 3, 4, 5, 6].map(openOf).filter((x) => x != null);
  return all.length ? Math.min.apply(null, all) > 16 * 60 : false;
}

function drinkMatch(s) {
  if (!S.drinks.size) return true;
  return s.drinks.some((d) => S.drinks.has(d));
}
function textMatch(s) {
  const q = S.q.trim().toLowerCase();
  if (!q) return true;
  const hay = [s.name, s.short, s.area, s.zone || '', s.category, s.signature, s.point, s.address, s.drinks.join(' '), s.terrace === 'O' ? '테라스' : '']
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
    if (S.filters.benefit && !cardBenefit(s)) return false;
    if (S.filters.evening && !s.evening) return false;
    if (S.filters.acc && !hasAcc(s)) return false;
    if (!drinkMatch(s)) return false;
    if (!textMatch(s)) return false;
    return true;
  });
  const areaOrder = {};
  DATA.areas.forEach((a, i) => { areaOrder[a.key] = i; });
  out.forEach((s) => {
    s.dist = S.me ? haversine(S.me, [s.lat, s.lng]) : null;
  });
  const nearMode = !!(S.near && S.me);
  // 내 주변 모드: 가까운 곳이 보이는 반경만 목록에 남긴다 (3km → 8km → 제한 없음)
  let view = out;
  if (nearMode) {
    S.nearRadius = nearRadiusFor(out);
    if (S.nearRadius) view = out.filter((s) => s.dist != null && s.dist <= S.nearRadius);
  } else {
    S.nearRadius = 0;
  }
  // 지도를 직접 옮긴 뒤에는 지금 화면(mapRect) 안에 보이는 매장만 목록에 남긴다
  const mapMode = !nearMode && !!S.mapRect;
  if (mapMode) view = view.filter((s) => inRect(s, S.mapRect));
  view.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (nearMode && a.dist != null && b.dist != null && Math.abs(a.dist - b.dist) > 20) return a.dist - b.dist;
    if (a.pilot !== b.pilot) return a.pilot ? -1 : 1;
    if (!mapMode && a.dist != null && b.dist != null && Math.abs(a.dist - b.dist) > 120) return a.dist - b.dist;
    if (areaOrder[a.area] !== areaOrder[b.area]) return areaOrder[a.area] - areaOrder[b.area];
    return a.id - b.id;
  });
  // 지도 핀은 반경·화면과 무관하게 현재 필터에 맞는 전국 매장을 모두 그린다
  S.filtered = out;
  S.view = view;
}

function inRect(s, r) {
  return !!r && s.lat >= r.south && s.lat <= r.north && s.lng >= r.west && s.lng <= r.east;
}

/* ───────────── 배리어프리(이동약자 접근성) ─────────────
 * 점주가 사장님 센터에서 직접 체크한 항목만 보여준다. 확인되지 않은 매장은 아무것도 표시하지 않는다.
 *   no_step 입구 단차 없음 / ramp 입구 경사로 있음 / elevator 엘리베이터 있음
 */
const ACC_KEYS = ['no_step', 'ramp', 'elevator'];
function accItems(s) {
  const a = (s && s.accessibility) || null;
  if (!a || typeof a !== 'object') return [];
  return ACC_KEYS.filter((k) => a[k] === true);
}
function hasAcc(s) {
  return accItems(s).length > 0;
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
  if (S.filters.benefit) n++;
  if (S.filters.evening) n++;
  if (S.filters.acc) n++;
  n += S.drinks.size;
  if (S.area !== 'all') n++;
  return n;
}

/* ───────────── 매장 대표 사진 (실사 확보 매장만) ─────────────
 * 구글 플레이스에서 받은 실제 매장 사진을 assets/stores/store-{id}-*.jpg 로 저장한 매장만 사진을 쓴다.
 * 사진이 없는 매장은 가짜 이미지·회색 플레이스홀더 없이 텍스트 카드로 보여준다.
 */
const STORE_PHOTO_IDS = [1, 2, 4, 12, 14, 21, 44, 87, 94, 208, 209, 220, 228, 231, 237, 238, 243, 245, 249, 250, 254, 256, 259, 264, 265, 266, 267, 268, 269, 270, 271, 272, 273, 274, 275, 276, 277, 278, 279, 280, 281, 282, 283, 284, 285, 286, 287, 288, 289, 290, 291, 292, 293, 294, 295, 296, 297, 298, 299, 300, 301, 302, 303, 304, 305, 306, 307, 308, 309, 310, 311, 312, 313, 314, 315, 316, 317, 318];
const STORE_PHOTO = {};
STORE_PHOTO_IDS.forEach((id) => { STORE_PHOTO[id] = 'assets/stores/store-' + id; });
function storeImage(s, size) {
  // 점주가 올린 사진(Supabase Storage 공개 버킷)이 있으면 그것을 먼저 쓴다
  if (s.photos && s.photos.length) return s.photos[0];
  const base = STORE_PHOTO[s.id];
  if (!base) return '';
  return base + (size >= 1000 ? '-1200' : '-480') + '.jpg';
}

/* ───────────── 점주가 고친 매장 정보(영업시간·사진·혜택) 덮어쓰기 ─────────────
 * 매장 원본은 src/data.js 이고, 점주 센터에서 저장한 값만 Supabase stores 에서 읽어
 * 그 위에 얹는다(원본 파일은 건드리지 않는다). 값이 없으면 아무것도 바꾸지 않는다.
 */
function applyStoreOverride(s, row) {
  let changed = false;
  if (applyHoursToStore(s, row.hours_json)) changed = true;
  if (Array.isArray(row.photos) && row.photos.length) {
    s.photos = row.photos.map((p) => photoUrl(p, CONFIG.SUPABASE_URL)).filter(Boolean);
    changed = true;
  }
  if (row.pass_enabled && row.pass_benefit_title && !/준비 중/.test(row.pass_benefit_title)) {
    s.passBenefit = { title: row.pass_benefit_title, note: row.pass_benefit_note || '' };
    changed = true;
  }
  if (row.verified_at && (!s.verifiedAt || String(row.verified_at) > String(s.verifiedAt))) {
    s.verifiedAt = String(row.verified_at);
  }
  if (row.accessibility && typeof row.accessibility === 'object') {
    const acc = {};
    ACC_KEYS.forEach((k) => { acc[k] = row.accessibility[k] === true; });
    s.accessibility = acc;
    if (ACC_KEYS.some((k) => acc[k])) changed = true;
  }
  return changed;
}
async function loadStoreOverrides() {
  if (!isSupabaseConfigured()) return 0;
  try {
    const base = String(CONFIG.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const headers = { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + CONFIG.SUPABASE_ANON_KEY };
    const baseCols = 'id,hours_json,photos,pass_benefit_title,pass_benefit_note,pass_enabled,verified_at';
    // 접근성(accessibility) 컬럼은 2026-12-28 마이그레이션으로 추가된다.
    // 아직 적용 전인 DB에서는 컬럼이 없다고 400이 오므로, 그때는 접근성 없이 다시 읽어 기존 값이 끊기지 않게 한다.
    let r = await fetch(base + '/rest/v1/stores?select=' + baseCols + ',accessibility&limit=1000', {
      cache: 'no-store', // 점주가 방금 고친 값이 브라우저 캐시에 가리지 않게
      headers,
    });
    if (!r.ok) {
      r = await fetch(base + '/rest/v1/stores?select=' + baseCols + '&limit=1000', { cache: 'no-store', headers });
    }
    if (!r.ok) return 0;
    const rows = await r.json();
    let n = 0;
    (rows || []).forEach((row) => {
      const s = S.stores.find((x) => x.id === row.id);
      if (s && applyStoreOverride(s, row)) n++;
    });
    return n;
  } catch (e) {
    return 0;
  }
}
/** 카드·상세에 보여줄 대표 혜택 한 줄 (사장님 설정 > 낮술패스 기본) */
/* ───────────── 매장 상세 구조화 데이터(JSON-LD) ─────────────
 * 지도 앱은 매장 상세를 해시(#store=12)로 열기 때문에 크롤러가 보는 HTML 은 늘 같다.
 * 그래서 상세를 열 때 schema.org BarOrPub 을 head 에 넣어, JS 를 실행하는 검색·AI 에이전트가
 * 매장명·주소·좌표·요일별 영업시간을 구조화 데이터로 읽게 한다. (정적 상세 페이지 /store/{id}/ 도 같은 내용)
 */
const DAY_EN = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const DAY_KO = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };
function clockPair(v) {
  const m = /(\d{1,2}:\d{2})\s*[~\-–]\s*(\d{1,2}:\d{2})/.exec(v || '');
  return m ? { opens: m[1], closes: m[2] === '24:00' ? '00:00' : m[2] } : null;
}
function dayRaw(s, day) {
  const idx = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 0 }[day];
  if (idx != null) return dayHours(s, idx) || '';
  return s.hoursWeekday || s.hoursWeekend || '';
}
function syncStoreSeo(s) {
  let el = document.getElementById('storeJsonLd');
  if (!el) {
    el = document.createElement('script');
    el.type = 'application/ld+json';
    el.id = 'storeJsonLd';
    document.head.appendChild(el);
  }
  const spec = [];
  ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].forEach((d) => {
    const raw = dayRaw(s, d);
    const closed = /휴무/.test(raw) && new RegExp(DAY_KO[d]).test((/휴무\s*\(?([^)]*)\)?/.exec(raw) || [, ''])[1]);
    const p = closed ? null : clockPair(raw);
    if (p) spec.push({ '@type': 'OpeningHoursSpecification', dayOfWeek: DAY_EN[d], opens: p.opens, closes: p.closes });
  });
  const addr = (s.address || '').split(' ');
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'BarOrPub',
    '@id': location.origin + '/store/' + s.id + '/#venue',
    name: s.name,
    url: location.origin + '/store/' + s.id + '/',
    description: s.point || '',
    address: {
      '@type': 'PostalAddress',
      addressCountry: 'KR',
      addressRegion: addr[0] || '',
      addressLocality: addr[1] || '',
      streetAddress: addr.slice(2).join(' '),
    },
    geo: { '@type': 'GeoCoordinates', latitude: s.lat, longitude: s.lng },
    openingHoursSpecification: spec,
    servesCuisine: (s.drinks || []).join(' · '),
    telephone: s.phone || undefined,
    image: storeImage(s, 1200) ? location.origin + '/' + storeImage(s, 1200) : location.origin + '/og-image.jpg',
    sameAs: s.naver || undefined,
    isPartOf: { '@id': location.origin + '/#website' },
  };
  el.textContent = JSON.stringify(ld);
  const desc = [s.area + (s.zone ? ' ' + s.zone : ''), s.category, s.hoursWeekday ? '평일 ' + s.hoursWeekday : ''].filter(Boolean).join(' · ');
  const title = s.name + ' — ' + s.area + ' 낮술집 | 오후 2시';
  document.title = title;
  const setMeta = (sel, attr, val) => { const m = document.querySelector(sel); if (m) m.setAttribute(attr, val); };
  setMeta('link[rel="canonical"]', 'href', ld.url);
  setMeta('meta[property="og:url"]', 'content', ld.url);
  setMeta('meta[property="og:title"]', 'content', title);
  setMeta('meta[property="og:description"]', 'content', desc);
  setMeta('meta[property="og:image"]', 'content', ld.image);
}

function cardBenefit(s) {
  const ob = OWNER.benefitFor(s.id);
  if (ob) return ob.title;
  const b = s.passBenefit || {};
  if (b.title && !/준비 중/.test(b.title)) return benefitTitle(b.title);
  return '';
}

/* ───────────── 상단 칩 ─────────────
 * v3: 지도를 가리지 않도록 핵심 칩만 — 영업중 / 브레이크 없음 / 혜택 / 권역 드롭다운
 */
const QUICK = [];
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
      S.mapRect = null;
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
  const row = $('#areaRow');
  if (!row) return;
  const row2 = $('#areaRow');
  if (!row2) return;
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
      S.mapRect = null;
      trackArea(S.area);
      renderAreaRow();
      renderRail();
      refreshAll({ fit: true });
    };
  });
}

function renderQuickChips() {
  const box = $('#quickChips');
  if (!box) return;
  let html = '';
  html +=
    '<button class="chip' + (S.filters.open ? ' isActive' : '') + '" data-quick="open" aria-pressed="' + (S.filters.open ? 'true' : 'false') + '">' +
    esc(t('chip.open')) + '</button>';
  html +=
    '<button class="chip' + (S.filters.nobreak ? ' isActive' : '') + '" data-quick="nobreak" aria-pressed="' + (S.filters.nobreak ? 'true' : 'false') + '">' +
    esc(t('chip.nobreak')) + '</button>';
  html +=
    '<button class="chip' + (S.filters.benefit ? ' isActive' : '') + '" data-quick="benefit" aria-pressed="' + (S.filters.benefit ? 'true' : 'false') + '">' +
    esc(t('chip.benefit')) + '</button>';
  html +=
    '<button class="chip' + (S.filters.evening ? ' isActive' : '') + '" data-quick="evening" aria-pressed="' + (S.filters.evening ? 'true' : 'false') + '">' +
    esc(t('chip.evening')) + '</button>';
  html +=
    '<button class="chip chip--acc' + (S.filters.acc ? ' isActive' : '') + '" data-quick="acc" aria-pressed="' + (S.filters.acc ? 'true' : 'false') + '">' +
    esc(t('chip.acc')) + '</button>';
  html +=
    '<button id="areaChip" class="chip chip--area' + (S.area !== 'all' ? ' isActive' : '') + '" data-area-pick="1" aria-haspopup="dialog" aria-label="' + esc(t('chip.areaAria')) + '">' +
    esc(S.area === 'all' ? t('chip.area') : shortArea(S.area)) +
    '<span class="chev" aria-hidden="true">▾</span></button>';
  if (activeFilterCount() > 0) {
    html += '<button class="chip chip--filter isActive" data-quick="clear">' + esc(t('chip.clear')) + ' <span class="chipX">✕</span></button>';
  }
  box.innerHTML = html;
  box.setAttribute('aria-label', t('chip.quickAria'));
  $$('#quickChips [data-quick]').forEach((b) => {
    b.onclick = () => {
      const k = b.getAttribute('data-quick');
      if (k === 'clear') {
        S.filters = { open: false, nobreak: false, terrace: false, benefit: false, evening: false, acc: false };
        S.drinks.clear();
        S.area = 'all';
      } else {
        S.filters[k] = !S.filters[k];
      }
      syncFilterInputs();
      renderAreaRow();
      refreshAll();
    };
  });
  const areaChip = $('#areaChip');
  if (areaChip) areaChip.onclick = openAreaPicker;
}

/** 권역 선택 드롭다운(모달 시트) — 지도 위 세로 레일을 대신한다 */
function openAreaPicker() {
  const opt = (key, label, count) =>
    '<button class="areaOpt' + (S.area === key ? ' isOn' : '') + '" data-pick="' + esc(key) + '">' +
    '<span>' + esc(label) + '</span><em>' + count + '</em></button>';
  const html =
    '<h2 class="modalTitle">' + esc(t('area.pickTitle')) + '</h2>' +
    '<p class="modalDesc">' + esc(t('area.pickDesc')) + '</p>' +
    '<div class="areaGrid2">' +
    opt('all', t('area.all'), S.stores.length) +
    DATA.areas.map((a) => opt(a.key, translateArea(a.key), a.count)).join('') +
    '</div>' +
    '<button class="areaNear" id="areaNear"><span aria-hidden="true">◎</span>' + esc(t('area.near')) + '</button>' +
    '<button class="btn btn--ghost modalClose" id="areaClose">' + esc(t('detail.close')) + '</button>';
  openModal(html);
  $$('#modalCard [data-pick]').forEach((b) => {
    b.onclick = () => {
      S.area = b.getAttribute('data-pick');
      S.near = false;
      S.mapRect = null;
      trackArea(S.area);
      closeModal();
      renderAreaRow();
      refreshAll({ fit: true });
    };
  });
  const near = $('#areaNear');
  if (near) near.onclick = () => { closeModal(); locate(); };
  const close = $('#areaClose');
  if (close) close.onclick = closeModal;
}

/* ───────────── 필터 패널 ───────────── */
function renderFilterPanel() {
  const d = basisDate().getDay();
  const base = S.stores.filter((s) => S.area === 'all' || s.area === S.area);
  $('#fOpenCount').textContent = t('unit.places', { n: base.filter((s) => s.st.code === 'open').length });
  $('#fNoBreakCount').textContent = t('unit.places', { n: base.filter((s) => !hasBreakToday(s, d)).length });
  $('#fTerraceCount').textContent = t('unit.places', { n: base.filter((s) => s.terrace === 'O').length });
  const fBenefit = $('#fBenefitCount');
  if (fBenefit) fBenefit.textContent = t('unit.places', { n: base.filter((s) => !!cardBenefit(s)).length });
  const fEvening = $('#fEveningCount');
  if (fEvening) fEvening.textContent = t('unit.places', { n: base.filter((s) => s.evening).length });
  const fAcc = $('#fAccCount');
  if (fAcc) fAcc.textContent = t('unit.places', { n: base.filter((s) => hasAcc(s)).length });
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
      trackArea(S.area);
      renderFilterPanel();
      updateFilterPreview();
    };
  });
  updateFilterPreview();
}
function updateFilterPreview() {
  const saved = { view: S.view, filtered: S.filtered, nearRadius: S.nearRadius };
  const prevArea = S.area;
  applyFilters();
  $('#filterResult').textContent = S.view.length;
  S.view = saved.view;
  S.filtered = saved.filtered;
  S.nearRadius = saved.nearRadius;
  S.area = prevArea;
}
function syncFilterInputs() {
  $$('#filterPanel [data-filter]').forEach((i) => {
    i.checked = !!S.filters[i.getAttribute('data-filter')];
  });
}

/* ───────────── 목록 ───────────── */
function shortStatus(st, mode) {
  // 오후 2시(기준 시각 14:00) 모드에서는 카드 배지가 '지금 영업중'으로 오해되지 않게 문구를 구분한다
  if (st.code === 'open') return mode === 'sim' ? t('status.openSim') : t('status.open');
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
  const mapOn = !nearOn && !!S.mapRect;
  const sub =
    (nearOn ? t('list.near') + ' · ' : mapOn ? t('list.mapArea') + ' · ' : '') +
    areaName(S.area) + ' ' + t('unit.places', { n: S.view.length });
  const subEl = $('#listSub');
  if (subEl) subEl.textContent = sub;
  if (!S.view.length) {
    const emptyTitle = S.filters.acc && !S.stores.some((s) => hasAcc(s)) ? t('list.emptyAcc') : '';
    $('#listBody').innerHTML =
      '<div class="empty">' + esc(emptyTitle || t('list.empty')) + '<br><b>' + esc(t(mapOn ? 'list.emptyMapHint' : 'list.emptyHint')) + '</b></div>' +
      listLegalHtml();
    bindListFoot();
    return;
  }
  const cards = S.view
    .map((s) => {
      const bt = cardBenefit(s);
      const meta = [translateArea(s.area), s.dist != null ? fmtDist(s.dist) : translateCategory(s.category)];
      if (s.evening) meta.unshift('<span class="metaEvening">' + esc(t('tag.evening')) + '</span>');
      if (s.verifiedAt) meta.push(isKo() ? s.verifiedAt.slice(5).replace('-', '.') + ' 확인' : 'checked ' + s.verifiedAt);
      const photo = storeImage(s, 480);
      // 혜택이 없는 매장(예: 몰트바)은 카드에 낮술패스 문구를 아예 넣지 않는다
      const benefit = bt ? '<span class="cardBenefit">' + esc(bt) + '</span>' : '';
      // 배리어프리: 점주가 항목을 하나라도 체크한 매장만 작은 배지를 보여준다
      const accBadge = hasAcc(s) ? '<div class="cardAccRow"><span class="cardAcc">♿ ' + esc(t('acc.badge')) + '</span></div>' : '';
      return (
        '<article class="card' + (photo ? '' : ' card--text') + (s.id === S.selectedId ? ' isSelected' : '') + '" data-store="' + s.id + '" tabindex="0" role="button" aria-label="' + esc(s.name + ' · ' + shortStatus(s.st, S.mode)) + '">' +
        (photo
          ? '<div class="cardThumb">' +
            '<img src="' + photo + '" alt="" width="480" height="372" loading="lazy" decoding="async" />' +
            (s.pilot ? '<span class="cardPilot">' + esc(t('card.pick')) + '</span>' : '') +
            '<span class="cardStatus cardStatus--' + s.st.code + '">' + esc(shortStatus(s.st, S.mode)) + '</span>' +
            '</div>'
          : '') +
        '<div class="cardBody">' +
        (photo
          ? ''
          : '<div class="cardFlatTop">' +
            '<span class="cardStatusFlat cardStatusFlat--' + s.st.code + '">' + esc(shortStatus(s.st, S.mode)) + '</span>' +
            (s.pilot ? '<span class="cardPickFlat">' + esc(t('card.pick')) + '</span>' : '') +
            '</div>') +
        '<h3 class="cardName">' + esc(s.name) + '</h3>' +
        '<div class="cardMeta">' + meta.map((x) => (String(x).indexOf('<span') === 0 ? x : '<i>' + esc(x) + '</i>')).join(' · ') + '</div>' +
        benefit +
        accBadge +
        '</div></article>'
      );
    })
    .join('');
  $('#listBody').innerHTML =
    '<div class="cardGrid">' + cards + '</div>' +
    '<button class="listPartner" data-partner type="button">' +
    '<span><b>' + esc(t('partner.title')) + '</b><em>' + esc(t('partner.freeTitle')) + '</em></span>' +
    '<span class="chev" aria-hidden="true">›</span></button>' +
    listLegalHtml();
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
  bindListFoot();
}

/** 목록 맨 끝 법적 고지 — 모바일에서 화면 하단을 늘 차지하던 푸터를 대신한다 */
function listLegalHtml() {
  return (
    '<div class="listLegal">' +
    '<b>다인그룹 주식회사</b> · 대표 최호열 · 사업자등록번호 836-87-02937 · 통신판매업신고번호 2023-경기시흥-1577<br>' +
    '경기도 부천시 원미구 부일로342번길 37, 1층 별관 · help@dinegroup.net<br>© 2026 Dine Group Inc. All Rights Reserved.' +
    '<div class="listLegalLinks">' +
    '<button type="button" data-footmore>' + esc(t('foot.more')) + '</button>' +
    '<a href="/area/">상권별 낮술집</a>' +
    '<a href="/guide/">' + esc(t('foot.guide')) + '</a>' +
    '<a href="/terms/">' + esc(t('foot.terms')) + '</a>' +
    '<a href="/privacy/">개인정보처리방침</a>' +
    '<a href="/llms.txt" target="_blank" rel="noopener">AI 안내</a>' +
    '<a href="https://www.beerstacks.com/signup" target="_blank" rel="noopener">' + esc(t('foot.beer')) + '</a>' +
    '</div></div>'
  );
}

function bindListFoot() {
  $$('#listBody [data-partner]').forEach((b) => { b.onclick = openPartnerModal; });
  $$('#listBody [data-footmore]').forEach((b) => { b.onclick = openSiteInfo; });
}

/* ───────────── 지도 ───────────── */
function renderPins() {
  if (!S.engine) return;
  // 핀은 목록(내 주변 반경·화면 안)과 무관하게 현재 필터에 맞는 전국 매장을 모두 그린다 —
  // 지도를 다른 지역으로 옮겨도 그 지역 매장 핀이 바로 보이게 한다.
  const list = S.filtered && S.filtered.length ? S.filtered : S.view;
  S.engine.setPins(
    list.map((s) => ({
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

/* 지도 맞춤 여백 — 모바일에서는 하단 시트(38vh) 아래로 핀이 깔리지 않게 위쪽으로 밀어준다 */
function fitPad() {
  if (isDesk()) return { paddingTopLeft: [46, 40], paddingBottomRight: [84, 90] };
  const sheet = $('#listPanel') ? $('#listPanel').getBoundingClientRect().height : 320;
  return { paddingTopLeft: [36, 168], paddingBottomRight: [36, Math.round(sheet + 26)] };
}

/* 기본 화면(수도권)도 시트 위쪽 절반에 오도록 지도를 살짝 올린다 */
function nudgeForSheet() {
  if (isDesk() || !S.engine || !S.engine.nudge) return;
  const sheet = $('#listPanel') ? $('#listPanel').getBoundingClientRect().height : 320;
  S.engine.nudge(Math.round(sheet / 2));
}

/* ───────────── 지도를 직접 옮겼을 때 — 지금 화면 기준으로 목록 갱신 ─────────────
 * 내 주변 모드에서 지도를 드래그·줌하면 반경 고정을 풀고, 지금 화면에 보이는 매장을
 * 목록·개수에 바로 반영한다. 지도 핀은 이미 전국 매장(filtered)을 그리고 있어 그 지역 핀이 바로 보인다.
 * ⌖ 현위치 버튼을 누르면 다시 내 주변 가까운 순으로 돌아온다.
 */
function mapBottomInset() {
  if (isDesk()) return 0;
  const list = $('#listPanel');
  const mapEl = $('#map');
  if (!list || !mapEl) return 0;
  const lr = list.getBoundingClientRect();
  const mr = mapEl.getBoundingClientRect();
  return Math.max(0, Math.round(mr.bottom - lr.top)); // 시트에 가려진 아래쪽 높이
}

function currentMapRect() {
  if (!S.engine || !S.engine.getBounds) return null;
  return S.engine.getBounds(mapBottomInset());
}

function handleUserMapMove() {
  if (!S.engine) return;
  const rect = currentMapRect();
  if (!rect) return;
  if (S.area !== 'all') {
    // 권역을 골라 둔 상태: 그 권역 매장이 아직 화면에 보이면 권역 보기를 유지한다.
    // 크게 옮겨 고른 권역이 화면 밖으로 벗어나면 전체 권역으로 바꾸고 화면 안 매장을 보여준다.
    const kept = S.stores.some((s) => s.area === S.area && inRect(s, rect));
    if (kept) { renderPins(); return; }
    S.area = 'all';
    renderAreaRow();
    renderRail();
  }
  if (S.near) S.near = false;
  S.mapRect = rect;
  refreshAll();
}

function onMapMove(info) {
  if (!S.engine) return;
  if (info && info.user) handleUserMapMove();
  else renderPins();
}

function jumpToArea(area, opts = {}) {
  const list = S.stores.filter((s) => area === 'all' || s.area === area);
  if (!list.length) return;
  if (area === 'all') {
    // 전국을 한 번에 맞추면 화면 위로 북한이 들어오거나 수도권이 상단에 가린다 → 수도권 기본 화면
    S.engine.setHome();
    nudgeForSheet();
  } else {
    S.engine.fitPoints(pointsOf(list), Object.assign({ maxZoom: 15 }, fitPad()));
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

/* ───────────── 상세 히스토리 (안드로이드 시스템 뒤로가기) ─────────────
 * 상세는 DOM 오버레이라 예전에는 히스토리 항목을 쌓지 않았다. 그래서 안드로이드 PWA 에서
 * 상세를 연 채 시스템 뒤로가기를 누르면 상세가 닫히는 대신 앱이 종료돼 홈 화면으로 나갔다.
 * 상세를 열 때 항목을 하나 쌓고(주소는 기존 딥링크 규칙 #store=ID), 뒤로가기(popstate·hashchange)로
 * 해시가 사라지면 상세를 닫아 메인 화면으로 돌아온다. 메인 화면에는 항목이 하나뿐이라
 * 거기서 뒤로가기는 기존처럼 앱을 나간다.
 */
const DETAIL_HASH_RE = /store=(\d+)/;
function detailHashId() {
  const m = DETAIL_HASH_RE.exec(location.hash || '');
  return m ? +m[1] : null;
}
function detailHistoryEntry() {
  return !!(history.state && history.state.owhoo2Detail != null);
}
function detailPanelOpen() {
  const el = document.getElementById('detailPanel');
  return !!(el && el.classList.contains('isOpen'));
}
function baseDetailUrl() {
  return location.pathname + location.search;
}
function pushDetailHistory(id) {
  try {
    const url = baseDetailUrl() + '#store=' + id;
    if (detailHashId() != null) history.replaceState({ owhoo2Detail: id }, '', url);
    else history.pushState({ owhoo2Detail: id }, '', url);
  } catch (e) {}
}
/** 공유 링크·주소로 #store=ID 를 바로 연 경우, 바닥에 메인 항목을 깔고 상세 항목을 쌓는다 */
function initDetailHistory() {
  const id = detailHashId();
  if (id == null) return;
  const st = history.state;
  if (st && st.owhoo2Detail === id) return; // 이미 쌓아 둔 항목(새로고침·앞뒤 이동)
  try {
    history.replaceState({ owhoo2: 'base' }, '', baseDetailUrl());
    history.pushState({ owhoo2Detail: id }, '', baseDetailUrl() + '#store=' + id);
  } catch (e) {}
}

function openDetail(id, opts) {
  const s = storeById(id);
  if (!s) return;
  S.selectedId = id;
  trackStore(s);
  refreshStatuses();
  renderDetail(s);
  syncStoreSeo(s);
  openPanel('detailPanel');
  if (!(opts && opts.fromHistory)) pushDetailHistory(id);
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
  const ob = OWNER.benefitFor(s.id);
  const bt = cardBenefit(s);
  const bnote = ob ? ob.time + ' ' + t('detail.apply') : s.passBenefit && !/준비 중/.test(s.passBenefit.title) ? benefitNote(s.passBenefit.note) : t('detail.benefitNoneNote');

  const brkRaw = s.breakWeekday || s.breakWeekend || '';
  const addrSub = [s.zone ? translateZone(s.zone) : '', s.dist != null ? fmtDist(s.dist) : ''].filter(Boolean).join(' · ');
  const brkTag = brkRaw
    ? t('status.breakRange', { from: brkRaw.split('~')[0].trim(), to: (brkRaw.split('~')[1] || '').trim() })
    : t('detail.noBreak');
  const accOn = accItems(s); // 점주가 체크한 접근성 항목만 — 하나도 없으면 상세에서 아예 숨김
  const tags =
    s.drinks.map((d) => '<span class="tag">' + esc(translateDrink(d)) + '</span>').join('') +
    (s.evening ? '<span class="tag tag--evening">' + esc(t('tag.evening')) + '</span>' : '') +
    (s.terrace === 'O' ? '<span class="tag tag--green">' + esc(t('detail.terraceYes')) + '</span>' : '') +
    '<span class="tag">' + esc(brkTag) + '</span>';

  const hours = hoursLines(s)
    .map((l) => '<div><b>' + esc(localizeDays(l.days)) + '</b> ' + esc(l.time === '휴무' ? t('hours.closed') : l.time) + '</div>')
    .join('');

  const passCard = cp
    ? '<div class="passCard">' +
      '<div class="passCardTop"><span class="passCardLabel">' + esc(t('pass.issued')) + '</span>' +
      '<span class="passDday">' + dday(cp.expiresAt) + '</span></div>' +
      '<div class="passCardTitle">' + esc(benefitTitle(cp.benefitTitle)) + '</div>' +
      '<div class="passCardNote">' + esc(benefitNote(cp.benefitNote)) + '</div>' +
      '<div class="passCodeRow"><div class="passCode">' + esc(cp.code) + '</div>' +
      '<div class="passCodeHint">' + esc(t('pass.showCode')) + '</div></div>' +
      '</div>'
    : '';

  // 혜택(낮술패스·사장님 혜택)이 없는 매장은 쿠폰 버튼을 노출하지 않는다 — 순수 영업 정보만 안내
  const cta = cp
    ? '<button class="ctaBtn ctaBtn--issued" type="button" data-use="' + esc(cp.code) + '">' + esc(t('detail.ctaIssued')) + '</button>'
    : bt
    ? '<button class="ctaBtn" type="button" data-get-pass="' + s.id + '">' + esc(t('detail.cta')) + '</button>'
    : '';

  const photo = storeImage(s, 1200);
  const backBtn =
    '<button class="heroBtn heroBtn--back" type="button" data-close="detailPanel" aria-label="' + esc(t('detail.close')) + '">' +
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>';
  const shareBtn =
    '<button class="heroBtn heroBtn--share" type="button" data-dir="share" aria-label="' + esc(t('detail.dir.share')) + '">' +
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6"/></svg></button>';

  $('#detailBody').innerHTML =
    (photo
      ? '<div class="detailHero">' +
        '<img src="' + photo + '" alt="' + esc(s.name + ' ' + translateCategory(s.category)) + '" width="1200" height="800" />' +
        backBtn + shareBtn +
        '</div>'
      : '') +
    (s.photos && s.photos.length > 1
      ? '<div class="detailPhotos">' +
        s.photos.slice(1).map((p) => '<img src="' + esc(p) + '" alt="' + esc(s.name) + '" loading="lazy" decoding="async" />').join('') +
        '</div>'
      : '') +
    '<div class="detailMain' + (photo ? '' : ' detailMain--noPhoto') + '">' +
    (photo ? '' : '<div class="detailHeadBar">' + backBtn + shareBtn + '</div>') +
    '<div class="detailTop">' +
    '<div class="badgeRow">' +
    (ob ? '<span class="badge badge--owner">' + esc(t('detail.ownerBenefit')) + '</span>' : '') +
    (s.pilot ? '<span class="badge badge--pilot">' + esc(t('detail.recommended')) + '</span><span class="badge badge--pass">' + esc(t('detail.passPartner')) + '</span>' : '') +
    '</div>' +
    '<h2 class="detailName">' + esc(s.name) + '</h2>' +
    '<div class="detailCat">' + esc(placeLabel(s)) + ' · ' + esc(translateCategory(s.category)) + (s.dist != null ? ' · ' + fmtDist(s.dist) : '') + '</div>' +
    '<div class="statusLine"><span class="statusDot statusDot--' + now.dot + '"></span>' +
    '<span class="statusLabel' + (now.dot === 'open' ? ' statusLabel--open' : '') + '">' + esc(now.dot === 'open' ? (S.mode === 'sim' ? t('status.openSim') : t('status.open')) : now.label) + '</span>' +
    '<span class="statusDetail">' + esc(now.detail) + '</span></div>' +
    '<div class="statusAlt"><b>' + esc(altLabel) + '</b> · ' + esc(simTxt) + '</div>' +
    '</div>' +
    (bt || cp
      ? '<div class="benefitBox">' +
        '<div class="benefitLabel">' + esc(t('detail.benefit')) + '</div>' +
        '<div class="benefitText"><b>' + esc(bt) + '</b>' +
        (bnote ? '<div class="benefitNote">' + esc(bnote) + '</div>' : '') + '</div>' +
        '</div>'
      : '') +
    '<button class="shareCta" type="button" data-share="' + s.id + '">' +
    SHARE_ICONS.native + esc(t('share.cta')) + '</button>' +
    '<div class="detailInfo">' +
    '<div class="infoRow">' +
    '<svg class="infoIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>' +
    '<div class="infoVal">' + esc(s.address) +
    (addrSub ? '<div class="infoSub">' + esc(addrSub) + '</div>' : '') + '</div>' +
    '<button class="copyBtn" type="button" data-copy="' + esc(s.address) + '">' + esc(t('detail.copy')) + '</button>' +
    '</div>' +
    '<div class="infoRow">' +
    '<svg class="infoIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v4.4l3 1.8"/></svg>' +
    '<div class="infoVal">' + hours + '</div>' +
    '</div>' +
    (tel
      ? '<div class="infoRow">' +
        '<svg class="infoIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h3l2 5-2.4 1.6a12 12 0 0 0 5.8 5.8L16 13l5 2v3a2 2 0 0 1-2.2 2A16.8 16.8 0 0 1 4 6.2 2 2 0 0 1 6 3z"/></svg>' +
        '<div class="infoVal"><a href="' + tel + '">' + esc(s.phone) + '</a>' + (ig ? '<div class="infoSub">' + esc(ig) + '</div>' : '') + '</div>' +
        '</div>'
      : '') +
    (s.signature
      ? '<div class="infoRow">' +
        '<svg class="infoIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3v18M5 5h11l-1.6 3.5L16 12H5"/></svg>' +
        '<div class="infoVal">' + esc(s.signature) + '</div>' +
        '</div>'
      : '') +
    '</div>' +
    (accOn.length
      ? '<div class="accBox"><span class="accBoxHead">♿ ' + esc(t('acc.title')) + '</span>' +
        '<span class="accBoxList">' + accOn.map((k) => '✓ ' + esc(t('acc.' + k))).join(' · ') + '</span></div>'
      : '') +
    '<div class="tagRow">' + tags + '</div>' +
    '<div class="pointBox"><b>' + esc(t('detail.point')) + '</b>' + esc(isKo() ? s.point : hoursSummary(s)) + '</div>' +
    (isSupabaseConfigured()
      ? '<div class="reportBox">' +
        '<div class="reportTop"><b>' + esc(t('report.title')) + '</b>' +
        (s.verifiedAt ? '<span class="reportVerified">✓ ' + esc(t('detail.verified', { date: s.verifiedAt })) + '</span>' : '') +
        '</div>' +
        '<div class="reportNow" id="reportNow">' + esc(t('report.loading')) + '</div>' +
        '<div class="reportBtns">' +
        '<button type="button" class="reportBtn reportBtn--open" data-report="open">' + esc(t('report.open')) + '</button>' +
        '<button type="button" class="reportBtn reportBtn--closed" data-report="closed">' + esc(t('report.closed')) + '</button>' +
        '</div>' +
        '<p class="reportNote" id="reportNote">' + esc(t('report.hint')) + '</p>' +
        '</div>'
      : '') +
    passCard +
    '<div class="dirRow">' +
    '<button class="dirBtn dirBtn--kakao" type="button" data-dir="kakao">' +
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3C6.9 3 3 6.2 3 10.2c0 2.6 1.7 4.8 4.3 6.1l-1 3.4 3.6-2.1c.7.1 1.4.2 2.1.2 5.1 0 9-3.2 9-7.6S17.1 3 12 3z"/></svg>' +
    esc(t('detail.dir.kakao')) + '</button>' +
    '<button class="dirBtn dirBtn--naver" type="button" data-dir="naver">' +
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 4h4.7l4.6 6.9V4H19v16h-4.7l-4.6-6.9V20H5V4z"/></svg>' +
    esc(t('detail.dir.naver')) + '</button>' +
    (tel
      ? '<a class="dirBtn" href="' + tel + '">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h3l2 5-2.4 1.6a12 12 0 0 0 5.8 5.8L16 13l5 2v3a2 2 0 0 1-2.2 2A16.8 16.8 0 0 1 4 6.2 2 2 0 0 1 6 3z"/></svg>' +
        esc(t('detail.dir.call')) + '</a>'
      : '') +
    '</div>' +
    '<div class="detailFoot">' + esc(t('detail.foot')) +
    (bt || cp ? '<br>' + esc(t('detail.passFoot', { days: CONFIG.COUPON_DAYS })) : '') +
    '</div>' +
    '</div>' +
    (cta ? '<div class="ctaBar">' + cta + '</div>' : '');

  $$('#detailBody [data-close]').forEach((b) => {
    b.onclick = () => closePanel(b.getAttribute('data-close'));
  });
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
    b.onclick = (e) => {
      if (b.tagName === 'A') e.preventDefault();
      const k = b.getAttribute('data-dir');
      if (k === 'kakao') openKakaoMap(s);
      else if (k === 'naver') openNaverMap(s);
      else openShareSheet(s);
    };
  });
  $$('#detailBody [data-share]').forEach((b) => {
    b.onclick = () => openShareSheet(s);
  });
  $$('#detailBody [data-report]').forEach((b) => {
    b.onclick = () => submitReport(s.id, b.getAttribute('data-report'));
  });
  if ($('#reportNow') && isSupabaseConfigured()) loadStoreStatus(s.id);
}

/* ───────────── 매장 공유 (카카오톡 · 링크 · 초대 문구)
 * 공유 링크는 정적 매장 페이지 https://owhoo2.com/store/{id}/ 를 가리킨다.
 * 그 페이지에는 매장 사진·이름이 박힌 OG 태그가 있어서, 링크만 붙여넣어도
 * 카톡·SNS 에 매장 카드가 뜬다. (앱 해시 #store=12 는 미리보기가 안 뜬다)
 */
const KAKAO_SHARE_SDK = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js';

/** 공유 링크의 기준 주소 — 실서비스 도메인이면 현재 주소, 그 밖(로컬·프리뷰)은 운영 도메인 */
function shareOrigin() {
  const h = location.hostname;
  if (/(^|\.)owhoo2\.com$/i.test(h) || h === 'localhost' || h === '127.0.0.1') return location.origin;
  return 'https://owhoo2.com';
}
function storeShareUrl(s) {
  return new URL('store/' + encodeURIComponent(s.id) + '/', shareOrigin() + '/').href;
}
/** https 절대 주소 — 카톡은 http 이미지·링크를 받지 않는다(로컬 프리뷰에서도 운영 도메인으로) */
function absShareUrl(path) {
  const base = /^https:/i.test(location.origin) ? location.origin : 'https://owhoo2.com';
  return new URL(String(path).replace(/^\//, ''), base + '/').href;
}
/** 사진 없는 매장의 기본 카드 이미지 — 정사각 800×800 (카톡 피드 카드는 정사각 틀이라 가로형은 양옆이 잘린다) */
const SHARE_DEFAULT_IMAGE = { path: 'assets/share-default-800.jpg', width: 800, height: 800 };
/** 카톡 카드 이미지 — 매장 사진이 있으면 그 사진(1200×800), 없으면 정사각 브랜드 카드 */
function shareImage(s) {
  const p = storeImage(s, 1200);
  if (p) return { url: absShareUrl(p), width: 1200, height: 800 };
  return { url: absShareUrl(SHARE_DEFAULT_IMAGE.path), width: SHARE_DEFAULT_IMAGE.width, height: SHARE_DEFAULT_IMAGE.height };
}
/** 카드 설명 한 줄 — 상권 · 영업시간 · 대표 혜택 */
function shareSummary(s) {
  const wd = s.hoursWeekday || s.hoursWeekend || '';
  return [placeLabel(s), wd.replace(/\s*~\s*/, '~'), cardBenefit(s)].filter(Boolean).join(' · ');
}
/** 단톡방에 붙여넣기 좋은 초대 문구 */
function inviteText(s) {
  return t('share.inviteText', { name: s.name, place: placeLabel(s), address: s.address, url: storeShareUrl(s) });
}

/** 클립보드 복사 — 인앱 브라우저·비보안 컨텍스트에서도 되도록 textarea 폴백을 둔다 */
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}

/* 카카오톡 공유 — Kakao JS SDK 를 눌렀을 때만 불러온다(앱 첫 로딩을 무겁게 하지 않음).
 * 지도 SDK(dapi.kakao.com)와는 다른 파일이지만 globals 가 겹치지 않아 함께 써도 된다.
 */
let kakaoShareLoader = null;
function loadKakaoShareSdk() {
  // Kakao.Share 는 Kakao.init() 후에 생긴다 — 로드 여부는 init 함수로 판단한다.
  if (window.Kakao && window.Kakao.init) return Promise.resolve(window.Kakao);
  if (kakaoShareLoader) return kakaoShareLoader;
  kakaoShareLoader = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = KAKAO_SHARE_SDK;
    s.async = true;
    s.onload = () => (window.Kakao && window.Kakao.init ? resolve(window.Kakao) : reject(new Error('Kakao SDK missing')));
    s.onerror = () => reject(new Error('Kakao SDK load failed'));
    document.head.appendChild(s);
    setTimeout(() => { if (!(window.Kakao && window.Kakao.init)) reject(new Error('Kakao SDK timeout')); }, 8000);
  }).catch((e) => {
    kakaoShareLoader = null;
    throw e;
  });
  return kakaoShareLoader;
}

const SHARE_ICONS = {
  kakao: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3C6.9 3 3 6.2 3 10.2c0 2.6 1.7 4.8 4.3 6.1l-1 3.4 3.6-2.1c.7.1 1.4.2 2.1.2 5.1 0 9-3.2 9-7.6S17.1 3 12 3z"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 1 0-5.7-5.7L11.4 6"/><path d="M14 11a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 1 0 5.7 5.7L12.6 18"/></svg>',
  invite: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a7 7 0 0 1-7 7H8l-4 3v-4.6A7 7 0 0 1 4 12a7 7 0 0 1 7-7h2a7 7 0 0 1 7 7z"/><path d="M8.5 11.5h7M8.5 14.5h4"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.5 3h3.1l-6.8 7.8L21.8 21h-6.2l-4.9-6.4L5 21H1.9l7.3-8.3L2.6 3h6.4l4.4 5.8L17.5 3zm-1.1 16.1h1.7L7.7 4.8H5.9l10.5 14.3z"/></svg>',
  native: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6"/></svg>',
};

function shareOptHtml(act, icon, label) {
  return '<button class="shareOpt shareOpt--' + act + '" type="button" data-share-act="' + act + '">' +
    '<span class="shareOptIcon">' + icon + '</span>' +
    '<span class="shareOptLabel">' + esc(label) + '</span></button>';
}

/** 매장 공유 시트 — 링크 미리보기 + 카카오톡/링크 복사/초대 문구/X/다른 앱 */
function openShareSheet(s) {
  const url = storeShareUrl(s);
  const photo = storeImage(s, 480);
  const opts =
    shareOptHtml('kakao', SHARE_ICONS.kakao, t('share.kakao')) +
    shareOptHtml('link', SHARE_ICONS.link, t('share.link')) +
    shareOptHtml('invite', SHARE_ICONS.invite, t('share.invite')) +
    shareOptHtml('x', SHARE_ICONS.x, t('share.x')) +
    (navigator.share ? shareOptHtml('native', SHARE_ICONS.native, t('share.native')) : '');

  openModal(
    '<div class="shareSheet">' +
      '<div class="shareGrab" aria-hidden="true"></div>' +
      '<div class="shareHead">' +
        '<h3 class="shareTitle">' + esc(t('share.title')) + '</h3>' +
        '<button class="shareClose" type="button" data-share-close aria-label="' + esc(t('detail.close')) + '">✕</button>' +
      '</div>' +
      '<p class="shareSub">' + esc(t('share.sub')) + '</p>' +
      '<div class="shareCard">' +
        (photo
          ? '<img class="shareThumb" src="' + photo + '" alt="" width="56" height="56" loading="lazy" />'
          : '<span class="shareThumb shareThumb--none">2</span>') +
        '<div class="shareCardText"><b>' + esc(s.name) + '</b>' +
        '<span>' + esc(shareSummary(s)) + '</span></div>' +
      '</div>' +
      '<div class="shareUrlBox">' +
        '<span class="shareUrlLabel">' + esc(t('share.urlLabel')) + '</span>' +
        '<b class="shareUrlVal">' + esc(url.replace(/^https?:\/\//, '')) + '</b>' +
        '<button class="shareUrlCopy" type="button" data-share-act="link">' + esc(t('share.copy')) + '</button>' +
      '</div>' +
      '<div class="shareOpts">' + opts + '</div>' +
      '<p class="shareNote">' + esc(t('share.note')) + '</p>' +
    '</div>',
    'modalCard--share'
  );

  $$('#modalCard [data-share-close]').forEach((b) => {
    b.onclick = () => closeModal();
  });
  $$('#modalCard [data-share-act]').forEach((b) => {
    b.onclick = () => handleShareAction(b.getAttribute('data-share-act'), s, b);
  });
  // 카톡 공유 창은 클릭 순간(사용자 제스처) 안에서 열려야 팝업 차단을 피한다.
  // 시트를 여는 김에 SDK 를 미리 받아 두면 '카카오톡' 탭 시점엔 이미 준비돼 있다.
  loadKakaoShareSdk().catch(() => {});
}

async function handleShareAction(act, s, btn) {
  const url = storeShareUrl(s);
  if (act === 'kakao') return shareToKakao(s, btn);
  if (act === 'link') {
    const ok = await copyText(url);
    if (ok) flashDone(btn, t('share.copiedShort'));
    toast(ok ? t('share.copied') : t('share.copyFail'));
    return;
  }
  if (act === 'invite') {
    const ok = await copyText(inviteText(s));
    if (ok) flashDone(btn, t('share.copiedShort'));
    toast(ok ? t('share.inviteCopied') : t('share.copyFail'));
    return;
  }
  if (act === 'x') {
    const text = t('share.xText', { name: s.name, place: placeLabel(s) });
    window.open(
      'https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) + '&url=' + encodeURIComponent(url),
      '_blank',
      'noopener,noreferrer'
    );
    return;
  }
  if (act === 'native') {
    try {
      await navigator.share({ title: s.name, text: inviteText(s) });
      closeModal();
    } catch (e) {
      if (e && e.name === 'AbortError') return; // 사용자가 취소
      const ok = await copyText(url);
      toast(ok ? t('share.copied') : t('share.copyFail'));
    }
  }
}

/** 복사한 버튼에 '복사됨' 표시 — 모달 위에서는 토스트가 가려질 수 있어 버튼 자체로도 알려 준다 */
function flashDone(btn, text) {
  if (!btn) return;
  const label = btn.querySelector('.shareOptLabel');
  const prev = label ? label.textContent : btn.textContent;
  btn.classList.add('isDone');
  if (label) label.textContent = text;
  else btn.textContent = text;
  setTimeout(() => {
    btn.classList.remove('isDone');
    if (label) label.textContent = prev;
    else btn.textContent = prev;
  }, 1600);
}

/** 카톡 피드 카드 한 장 — 비어스택스 공유와 같은 모양(사진·매장명·요약·[매장 보기])
 *  imageWidth/imageHeight 를 같이 보내야 카드가 그 비율로 그려진다.
 *  (안 보내면 카톡이 400×400 정사각으로 잘라 버린다 — 가로 사진의 양끝이 날아간다)
 */
function sendKakaoFeed(Kakao, s) {
  const url = storeShareUrl(s);
  const img = shareImage(s);
  if (!Kakao.isInitialized()) Kakao.init(CONFIG.KAKAO_JS_KEY);
  if (!Kakao.Share || !Kakao.Share.sendDefault) throw new Error('Kakao.Share unavailable');
  Kakao.Share.sendDefault({
    objectType: 'feed',
    content: {
      title: s.name,
      description: shareSummary(s),
      imageUrl: img.url,
      imageWidth: img.width,
      imageHeight: img.height,
      link: { mobileWebUrl: url, webUrl: url },
    },
    buttons: [{ title: t('share.more'), link: { mobileWebUrl: url, webUrl: url } }],
    installTalk: true,
  });
}

async function kakaoShareFallback(s) {
  const ok = await copyText(inviteText(s));
  toast(ok ? t('share.kakaoFallback') : t('share.copyFail'));
}

/** 카카오톡 피드 카드 공유 — SDK·초기화·전송이 막히면 링크 복사로 조용히 폴백 */
async function shareToKakao(s, btn) {
  const ready = window.Kakao && window.Kakao.init ? window.Kakao : null;
  if (ready) {
    // 이미 받아 둔 SDK — 클릭 제스처 안에서 바로 호출해 팝업 차단을 피한다
    try {
      sendKakaoFeed(ready, s);
      toast(t('share.kakaoOpened'));
    } catch (e) {
      await kakaoShareFallback(s);
    }
    return;
  }
  if (btn) btn.classList.add('isBusy');
  try {
    const Kakao = await loadKakaoShareSdk();
    sendKakaoFeed(Kakao, s);
    toast(t('share.kakaoOpened'));
  } catch (e) {
    await kakaoShareFallback(s);
  } finally {
    if (btn) btn.classList.remove('isBusy');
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
function closePanel(id, opts) {
  const el = document.getElementById(id);
  if (!el) return;
  // 매장 상세를 X·뒤로 화살표·스크림·Esc 로 닫을 때는 열 때 쌓아 둔 히스토리 항목을 되돌린다.
  // history.back() → popstate·hashchange → handleHash 가 실제로 패널을 닫는다.
  if (id === 'detailPanel' && !(opts && opts.fromHistory)) {
    if (detailHistoryEntry()) {
      history.back();
      return;
    }
    // 히스토리 항목 없이 해시만 남은 경우(직접 주소 입력 등) — 해시를 지워 메인 주소로 맞춘다
    if (detailHashId() != null) {
      try {
        history.replaceState({ owhoo2: 'base' }, '', baseDetailUrl());
      } catch (e) {}
    }
  }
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
  // 매장 상세가 열려 있으면 상세 닫기 규칙(히스토리 되돌리기 포함)을 따른다
  if (detailPanelOpen()) {
    closePanel('detailPanel');
    return;
  }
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
  document.body.classList.add('isModal'); // 모달 위로 토스트가 보이도록
  m.onclick = (e) => {
    if (e.target === m) closeModal();
  };
}
function closeModal() {
  const m = $('#modal');
  m.classList.remove('isOpen');
  m.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('isModal');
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

function resetPassHeader() {
  const sub = $('#passSub');
  if (sub) sub.textContent = t('pass.sub');
}

function setUser(user) {
  const had = !!S.user;
  S.user = user;
  const btn = $('#meBtn');
  if (btn) {
    btn.classList.toggle('hasUser', !!user);
    btn.setAttribute('aria-label', user ? user.nickname + ' · ' + t('info.login') : t('info.login'));
  }
  const dot = $('#meDot');
  if (dot) dot.hidden = !user;

  if (!user) {
    // 로그아웃: 새로고침 전까지 이름이 남지 않도록 화면 전체를 즉시 비로그인 상태로 되돌린다.
    S.coupons = [];
    S.pendingAction = null;
    updatePassBadge();
    resetPassHeader();
    renderPass();
    if (S.selectedId) {
      const st = storeById(S.selectedId);
      if (st) renderDetail(st);
    }
    if (had) {
      const m = $('#modal');
      if (m && m.classList.contains('isOpen')) closeModal();
    }
  }

  loadCoupons().then(() => {
    renderPass();
    if (S.selectedId) {
      const st = storeById(S.selectedId);
      if (st) renderDetail(st);
    }
  });
}

function requireLogin(next) {
  if (S.user) return true;
  S.pendingAction = next;
  openLoginModal();
  return false;
}

/* SNS 로그인 버튼 — 낮술패스 카드와 로그인/가입 모달이 같은 버튼을 함께 쓴다.
 * 네이버는 Supabase Auth 기본 provider 가 아니라 Edge Function(naver-auth)이 세션을 교환한다.
 * CONFIG.NAVER_LOGIN 이 켜지고 NAVER_AUTH_URL 이 채워져 있을 때만 버튼을 낸다(눌러도 안 되는 버튼 방지).
 */
const SNS_ICONS = {
  kakao:
    '<span class="loginProviderMark loginProviderMark--k" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 3.5C6.9 3.5 3 6.7 3 10.7c0 2.6 1.7 4.8 4.3 6.1l-1 3.4 3.6-2.1c.7.1 1.4.2 2.1.2 5.1 0 9-3.2 9-7.6S17.1 3.5 12 3.5z"/></svg></span>',
  naver: '<span class="loginProviderMark loginProviderMark--n" aria-hidden="true">N</span>',
  google: '<span class="loginProviderMark loginProviderMark--g" aria-hidden="true">G</span>',
};

function snsProviders() {
  return isNaverConfigured() ? ['kakao', 'naver', 'google'] : ['kakao', 'google'];
}

/** 문구용 SNS 이름 — 네이버가 켜지면 세 개로 안내한다 */
function snsPhrase() {
  if (isNaverConfigured()) return isKo() ? '카카오·네이버·구글' : t('login.snsPhrase3');
  return isKo() ? '카카오·구글' : t('login.snsPhrase2');
}

function snsButtonsHtml() {
  return snsProviders()
    .map(
      (p) =>
        '<button class="btn loginProvider loginProvider--' + p + '" type="button" data-sns="' + p + '" aria-label="' +
        esc(t('login.' + p)) + '">' +
        SNS_ICONS[p] +
        '<span class="loginProviderLabel">' + esc(t('login.' + p)) + '</span>' +
        '</button>'
    )
    .join('');
}

function bindSnsButtons(scope) {
  $$(scope + ' [data-sns]').forEach((b) => {
    b.onclick = () => startProvider(b.getAttribute('data-sns'));
  });
}

function openLoginModal(purpose) {
  const demo = S.backend.mode === 'demo';

  const emailBlock =
    '<div class="loginOr"><span>' + esc(t('login.or')) + '</span></div>' +
    '<div class="loginEmailRow">' +
    '<input id="loginEmail" class="loginEmail" type="email" inputmode="email" autocomplete="email" ' +
    'placeholder="' + esc(t('login.emailPh')) + '" aria-label="' + esc(t('login.emailPh')) + '" />' +
    '<button class="btn btn--primary loginEmailBtn" id="loginEmailGo">' + esc(t('login.emailGo')) + '</button>' +
    '</div>';

  openModal(
    '<div class="loginHead">' +
      '<div class="loginEmojiLogin" aria-hidden="true"><img class="loginMark" src="icons/logo-192.png" alt="" width="52" height="52" /></div>' +
      '<h2 class="modalTitle">' + esc(isKo() ? t('pass.loginTitle') : t('login.titleIntl')) + '</h2>' +
      '<p class="modalDesc">' + esc(isKo() ? t('pass.loginDesc', { sns: snsPhrase() }) : t('login.descIntl')) + '</p>' +
      '</div>' +
      '<div class="loginStack loginSns">' +
      snsButtonsHtml() +
      '</div>' +
      emailBlock +
      (demo
        ? '<div class="loginNote">' + esc(t('pass.loginNoteDemo', { pin: CONFIG.DEMO_PIN })) + '</div>'
        : '<div class="loginNote">' + esc(t('login.note')) + '</div>') +
      '<div class="loginOwnerBlock">' +
      '<div class="loginOwnerAsk">' + esc(t('login.ownerAsk')) + '</div>' +
      '<button type="button" class="loginOwnerCenter" id="loginOwnerCenter">' + esc(t('login.ownerCenter')) + '</button>' +
      '<a class="loginOwnerBeer" href="https://www.beerstacks.com/signup" target="_blank" rel="noopener">' + esc(t('login.ownerBeer')) + '</a>' +
      '</div>' +
      '<button class="btn btn--ghostLine modalClose" id="loginCancel">' + esc(t('pass.later')) + '</button>',
    'modalCard--login'
  );

  $('#loginCancel').onclick = () => {
    S.pendingAction = null;
    closeModal();
  };
  const ownerCenterGo = $('#loginOwnerCenter');
  if (ownerCenterGo) {
    ownerCenterGo.onclick = () => {
      S.pendingAction = null;
      closeModal();
      OWNER.openCenter({ tab: 'link' });
    };
  }
  bindSnsButtons('#modalCard');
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
      setUser(null);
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
    resetPassHeader();
    body.innerHTML =
      '<div class="loginCard">' +
      '<div class="loginEmoji" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v3a2.5 2.5 0 0 0 0 5v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a2.5 2.5 0 0 0 0-5V8z"/><path d="M10 7v10" stroke-dasharray="2 2.4"/></svg></div>' +
      '<div class="loginTitle">' + esc(t('pass.loginTitle2')) + '</div>' +
      '<div class="loginDesc">' + esc(t('pass.loginDesc2')) + '</div>' +
      '<div class="loginSns">' + snsButtonsHtml() + '</div>' +
      '<div class="loginNote">' + esc(demo ? t('pass.loginNoteDemo', { pin: CONFIG.DEMO_PIN }) : t('pass.loginNoteKakao', { sns: snsPhrase() })) + '</div>' +
      '</div>' +
      ownerRowHtml();
    bindSnsButtons('#passBody');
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
  if (b) b.onclick = () => OWNER.openCenter({ tab: 'benefit' });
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
      '<div><dt>주소</dt><dd>경기도 부천시 원미구 부일로342번길 37, 1층 별관</dd></div>' +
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
      '<p class="footModalLinks"><a href="/terms/">' + esc(t('foot.terms')) + '</a> · <a href="/privacy/">개인정보처리방침</a></p>' +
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
      '<img class="logoMark" src="icons/logo-192.png" alt="" width="46" height="46" aria-hidden="true" />' +
      '<h2>' + esc(t('info.title')) + '</h2>' +
      '<p>' + esc(t('app.slogan')) + '<br>' + esc(t('info.count', { n: S.stores.length, version: APP.version })) + '</p>' +
      '</div>' +
      '<div class="infoList">' +
      '<div class="infoListItem"><span>' + esc(t('info.backend')) + '</span><span class="state ' + (demoBackend ? 'state--demo' : 'state--on') + '">' + esc(demoBackend ? t('info.demoLocal') : t('info.supabase')) + '</span></div>' +
      '<div class="infoListItem"><span>' + esc(t('info.login')) + '</span><span class="state ' + (demoBackend ? 'state--demo' : 'state--on') + '">' + esc(S.user ? S.user.nickname : demoBackend ? t('info.demoLogin') : t('info.kakaoLogin', { sns: snsPhrase() })) + '</span></div>' +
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
  $('#infoOwner').onclick = () => {
    closeModal();
    OWNER.openCenter({ tab: 'benefit' });
  };
  $('#infoSettings').onclick = openSettings;
  const lo = $('#infoLogout');
  if (lo)
    lo.onclick = () => {
      if (lo.disabled) return;
      lo.disabled = true;
      // 화면부터 즉시 비로그인 상태로 그리고, 세션 정리는 뒤에서 마무리한다(새로고침 없이 이름이 사라짐)
      setUser(null);
      closeModal();
      toast(t('toast.loggedOut'));
      try {
        const p = S.backend && S.backend.signOut();
        if (p && p.catch) p.catch(() => {});
      } catch (e) {}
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
  const num = $('#countNum');
  if (!num) return;
  num.textContent = S.view.length;
  $('#countUnit').textContent = t('unit.places', { n: '' }).trim();
  const whenTxt = S.mode === 'sim' ? t('mode.sim') : t('mode.now');
  const nearOn = S.near && !!S.me;
  const mapOn = !nearOn && !!S.mapRect;
  $('#countSub').textContent = nearOn
    ? t('bottom.near')
    : mapOn ? t('bottom.mapArea')
    : open ? t('bottom.nowOpen', { when: whenTxt, n: open }) : t('bottom.noOpen', { when: whenTxt });
  const n = activeFilterCount();
  $('#filterBadge').textContent = n;
  $('#filterBadge').hidden = !n;
  $('#filterBtn').classList.toggle('isOn', n > 0);
  $('#basisLabel').textContent = basisLabel();
  $('#modeChip').hidden = !(S.backend && S.backend.mode === 'demo');
}

/* ───────────── 바텀시트 (모바일 목록) ─────────────
 * 모바일에서는 목록이 항상 보이는 드래그 시트다. 접힌 높이 38vh 로 지도가 화면의 62%를 쓴다.
 * PC(900px+)에서는 #listPanel 이 좌측 컬럼 안의 일반 리스트가 되므로 이 함수는 무해하다.
 */
function setSheet(open) {
  S.sheetOpen = !!open && !isDesk();
  const p = $('#listPanel');
  if (!p) return;
  p.classList.toggle('isExpanded', S.sheetOpen);
  document.body.classList.toggle('is-sheet-open', S.sheetOpen);
  const btn = $('#countPill');
  if (btn) btn.setAttribute('aria-expanded', S.sheetOpen ? 'true' : 'false');
  const grip = $('#sheetGrip');
  if (grip) grip.setAttribute('aria-label', t(S.sheetOpen ? 'sheet.collapse' : 'sheet.expand'));
}
function toggleSheet() {
  setSheet(!S.sheetOpen);
}

function refreshAll(opts = {}) {
  refreshStatuses();
  applyFilters();
  renderPins();
  renderList();
  updateCounts();
  renderQuickChips();
  if ($('#filterPanel').classList.contains('isOpen')) renderFilterPanel();
  if (opts.fit && S.engine) {
    const pad = fitPad();
    if (S.near && S.me) {
      focusNearby(); // 내 주변 모드 유지
    } else if (S.mapRect) {
      // 지도 화면 기준 보기 유지 — 지도를 옮기지 않고 지금 화면 안 매장만 다시 고른다
      S.mapRect = currentMapRect() || S.mapRect;
      applyFilters();
      renderPins();
      renderList();
      updateCounts();
    } else if (S.area === 'all') {
      S.engine.setHome();
      nudgeForSheet();
    } else if (S.view.length) {
      S.engine.fitPoints(pointsOf(S.view), Object.assign({ maxZoom: 15 }, pad));
    }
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
      '<div class="partnerCard partnerCard--main">' +
      '<div class="partnerCardTitle">' + esc(t('partner.freeTitle')) + '</div>' +
      '<ul class="partnerList">' +
      '<li>' + esc(t('partner.free1')) + '</li>' +
      '<li>' + esc(t('partner.free2')) + '</li>' +
      '<li>' + esc(t('partner.free3')) + '</li>' +
      '</ul>' +
      '<p class="partnerSummary">' + esc(t('partner.freeSummary')) + '</p>' +
      '<button class="btn partnerCta partnerCta--main" id="partnerStart" type="button">' + esc(t('partner.freeCta')) + '</button>' +
      '</div>' +
      '<div class="partnerCard partnerCard--sub">' +
      '<div class="partnerCardTitle">' + esc(t('partner.beerTitle')) + '</div>' +
      '<p class="partnerCardDesc">' + esc(t('partner.beerDesc')) + '</p>' +
      '<a class="btn partnerCta partnerCta--sub" href="https://www.beerstacks.com/signup" target="_blank" rel="noopener">' + esc(t('partner.signup')) + ' ↗</a>' +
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
  const start = $('#partnerStart');
  if (start) start.onclick = () => {
    closeModal();
    OWNER.openCenter({ tab: 'link' });
  };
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
    if (isDesk()) {
      const body = $('#listBody');
      if (body) body.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    toggleSheet();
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
    S.filters = { open: false, nobreak: false, terrace: false, benefit: false, evening: false, acc: false };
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
  // 현위치 버튼 (지도 위)
  const mapLoc = $('#mapLocBtn');
  if (mapLoc) mapLoc.onclick = locate;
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

  // 바텀시트 손잡이 — 위로 올리면 펼침, 내리면 접힘
  const grip = $('#sheetGrip');
  if (grip) {
    let sy = null;
    grip.addEventListener('pointerdown', (e) => {
      sy = e.clientY;
      try { grip.setPointerCapture(e.pointerId); } catch (err) {}
    });
    grip.addEventListener('pointerup', (e) => {
      if (sy == null) return;
      const dy = e.clientY - sy;
      sy = null;
      if (dy < -36) setSheet(true);
      else if (dy > 36) setSheet(false);
      else if (Math.abs(dy) < 8) toggleSheet();
    });
    grip.addEventListener('pointercancel', () => { sy = null; });
    grip.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleSheet();
      }
    });
  }

  // 해시로 매장 열기 (#store=14) · 안드로이드·브라우저 뒤로가기(popstate)
  window.addEventListener('hashchange', handleHash);
  window.addEventListener('popstate', handleHash);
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
    if (S.sheetOpen) { setSheet(false); return; }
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

function locate(opts) {
  const auto = !!(opts && opts.silent);
  if (!navigator.geolocation) {
    if (auto) return;
    openLocHelp({ kind: 'unsupported' });
    return;
  }
  // http 로 열린 페이지는 브라우저가 위치를 아예 주지 않는다 (권한창도 뜨지 않음) — 원인을 짚어 안내
  if (!window.isSecureContext) {
    if (auto) return;
    openLocHelp({ kind: 'insecure' });
    return;
  }
  const env = browserEnv();
  // 자동으로 잡을 때(이미 허용된 방문자)는 토스트를 띄우지 않는다
  if (!auto) toast(t('toast.locating'), env.inapp ? 1200 : 1500);
  navigator.geolocation.getCurrentPosition(
    (pos) => applyMyLocation(pos.coords.latitude, pos.coords.longitude),
    (err) => {
      // 자동으로 잡던 중이면 안내 시트를 띄우지 않는다 (⌖ 를 눌렀을 때만 안내)
      if (auto) return;
      // 1 = 사용자가 거부·브라우저 차단, 그 외는 일시적 확인 실패
      // 인앱 브라우저(카카오톡·네이버 등)는 권한창 자체가 막혀 있으므로 그 환경에 맞는 안내를 띄운다
      if (env.inapp) openLocHelp({ kind: env.ios ? 'ios' : 'android', app: env.app });
      else openLocHelp({ kind: err && err.code === 1 ? 'denied' : 'unavailable' });
    },
    { timeout: env.inapp ? 4000 : 9000, maximumAge: 60000, enableHighAccuracy: false }
  );
}

/* ─── 위치 권한 도움 시트 ───
 * 위치가 막혔을 때 토스트 한 줄로 끝내지 않고, ① 지금 환경에 맞는 해결 방법
 * ② 위치 없이 바로 이동하는 상권 바로가기를 한 화면에서 보여준다.
 */
const INAPP_APPS = [
  [/KAKAOTALK/i, 'locHelp.appKakao'],
  [/NAVER\(inapp|NAVER\(search|NaverSearch/i, 'locHelp.appNaver'],
  [/Instagram/i, 'locHelp.appInstagram'],
  [/FBAN|FBAV|FB_IAB/i, 'locHelp.appFacebook'],
  [/\bLine\//i, 'locHelp.appLine'],
];
/** 위치 없이 바로 갈 상권 — 국내에서 가장 많이 찾는 순서 */
const LOC_HELP_AREAS = ['성수', '을지로', '마포', '강남·잠실', '용산·종로', '분당·판교'];

/** 지금 브라우저가 어떤 앱 안에 떠 있는지 — 인앱이면 열 이름과 iOS 여부를 돌려준다 */
function browserEnv() {
  const ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/i.test(ua);
  const android = /Android/i.test(ua);
  const named = INAPP_APPS.find(([re]) => re.test(ua));
  const iosInapp = ios && !/Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
  const androidWebview = android && /; wv\)/.test(ua);
  return {
    ios,
    android,
    inapp: !!(named || iosInapp || androidWebview),
    app: named ? t(named[1]) : t('locHelp.appInapp'),
  };
}

/** 안드로이드에서 현재 화면을 크롬으로 다시 여는 intent:// 링크 (크롬이 없으면 원래 URL로 폴백) */
function chromeIntentUrl() {
  const u = new URL(location.href);
  const target = u.host + u.pathname + u.search + u.hash;
  return (
    'intent://' + target + '#Intent;scheme=' + u.protocol.replace(':', '') +
    ';package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent(u.href) + ';end'
  );
}

/* 이미 위치 권한을 허용해 둔 방문자라면 묻지도 팝업도 없이 바로 내 주변으로 이동한다.
 * (prompt·denied 에서는 아무것도 띄우지 않는다 — 위치는 ⌖ 버튼을 눌렀을 때만 확인한다)
 */
function autoLocateIfGranted() {
  if (!navigator.geolocation) return;
  if (!window.isSecureContext) return;
  if (OWNER.hasLink()) return;
  if (/store=(\d+)/.test(location.hash || '')) return;
  if (!(navigator.permissions && navigator.permissions.query)) return;
  navigator.permissions
    .query({ name: 'geolocation' })
    .then((st) => {
      if (st.state === 'granted') locate({ silent: true });
    })
    .catch(() => {});
}

function openLocHelp(opts = {}) {
  const kind = opts.kind || 'denied';
  const app = opts.app || t('locHelp.appInapp');
  let title = t('locHelp.titleDenied');
  let desc = t('locHelp.descDenied');
  let actions = '';
  if (kind === 'android') {
    title = t('locHelp.titleAndroid', { app });
    desc = t('locHelp.descAndroid', { app });
    actions =
      '<a class="btn btn--primary locHelpOpen" id="locHelpChrome" href="' + esc(chromeIntentUrl()) + '" rel="noopener">' +
      '<span aria-hidden="true">🌐</span>' + esc(t('locHelp.openChrome')) + '</a>' +
      '<p class="locHelpHint">' + esc(t('locHelp.hintAndroid')) + '</p>';
  } else if (kind === 'ios') {
    title = t('locHelp.titleIos', { app });
    desc = t('locHelp.descIos', { app });
    actions = '<p class="locHelpHint locHelpHint--ios">' + esc(t('locHelp.hintIos')) + '</p>';
  } else if (kind === 'insecure') {
    title = t('locHelp.titleInsecure');
    desc = t('locHelp.descInsecure');
    actions = '<a class="btn btn--primary" href="https://owhoo2.com" rel="noopener">' + esc(t('locHelp.openSecure')) + '</a>';
  } else if (kind === 'unavailable') {
    title = t('locHelp.titleUnavailable');
    desc = t('locHelp.descUnavailable');
  } else if (kind === 'unsupported') {
    title = t('locHelp.titleUnsupported');
    desc = t('locHelp.descUnsupported');
  }

  const chips = LOC_HELP_AREAS.filter((k) => DATA.areas.some((a) => a.key === k))
    .map((k) => '<button class="locChip" type="button" data-loc-area="' + esc(k) + '">' + esc(translateArea(k)) + '</button>')
    .join('');

  const html =
    '<div class="locHelp">' +
    '<div class="locHelpIcon" aria-hidden="true">📍</div>' +
    '<h2 class="modalTitle">' + esc(title) + '</h2>' +
    '<p class="modalDesc">' + esc(desc) + '</p>' +
    actions +
    '<div class="locHelpAlt">' +
    '<b>' + esc(t('locHelp.areaTitle')) + '</b>' +
    '<p>' + esc(t('locHelp.areaDesc')) + '</p>' +
    '<div class="locChips">' + chips + '</div>' +
    '<button class="locHelpAll" id="locHelpAll" type="button">' + esc(t('locHelp.allAreas')) + '</button>' +
    '</div>' +
    '<div class="modalActions">' +
    '<button class="btn btn--ghost" id="locHelpRetry" type="button">' + esc(t('locHelp.retry')) + '</button>' +
    '<button class="btn btn--primary" id="locHelpClose" type="button">' + esc(t('locHelp.close')) + '</button>' +
    '</div>' +
    '</div>';
  openModal(html, 'modalCard--locHelp');

  $$('#modalCard [data-loc-area]').forEach((b) => {
    b.onclick = () => {
      const a = b.getAttribute('data-loc-area');
      S.area = a;
      S.near = false;
      S.mapRect = null;
      closeModal();
      renderAreaRow();
      renderRail();
      refreshAll({ fit: true });
      toast(t('locHelp.areaToast', { area: translateArea(a) }));
    };
  });
  const all = $('#locHelpAll');
  if (all) all.onclick = () => { closeModal(); openAreaPicker(); };
  const retry = $('#locHelpRetry');
  if (retry) retry.onclick = () => { closeModal(); locate(); };
  const close = $('#locHelpClose');
  if (close) close.onclick = closeModal;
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
  S.mapRect = null;
  // 어느 권역을 보고 있었든 ⌖ 현위치를 누르면 내 주변 가까운 순으로 돌아온다
  if (S.area !== 'all') {
    S.area = 'all';
    renderAreaRow();
    renderRail();
  }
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
  S.engine.fitPoints(pts, Object.assign({ maxZoom: 15 }, fitPad()));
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

/** index.html 이 띄운 PPL 스플래시가 닫힐 때까지 기다리는 약속 (스플래시가 없으면 바로 끝난다) */
function pplSplashDone() {
  const s = window.__owhoo2PplSplash;
  return s && s.done ? s.done : Promise.resolve();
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
    // 매장 핀을 눌러 보는 지도 영역 — 검색·칩 아래부터 바텀시트 위까지
    const topbar = $('.topbar');
    const top = (topbar ? topbar.getBoundingClientRect().bottom - ar.top : 190) + 16;
    const sheet = $('#listPanel');
    const sheetTop = sheet && !isDesk() ? sheet.getBoundingClientRect().top - ar.top : ar.height - 90;
    const h = Math.max(140, Math.min(300, sheetTop - top - 24));
    return { top, left: 14, width: Math.max(120, ar.width - 80), height: h };
  }
  const el = $(step === 'pass' ? '#passBtn' : '#areaChip');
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
  if (OWNER.handleLink()) return;
  const id = detailHashId();
  if (id != null) {
    if (!(detailPanelOpen() && S.selectedId === id)) openDetail(id, { fromHistory: true });
    return;
  }
  // 해시가 사라졌다 = 뒤로가기로 상세 항목을 되돌렸다 → 상세를 닫아 메인 화면으로
  if (detailPanelOpen()) closePanel('detailPanel', { fromHistory: true });
}

/* ───────────── 부팅 ───────────── */
async function boot() {
  trackPageLoad(); // 방문자 통계(비식별) — 실패해도 앱에는 영향 없음
  OWNER.load(); // 점주 매장·혜택(localStorage)을 먼저 불러와 목록·지도에 반영
  await loadStoreOverrides(); // 점주가 고친 영업시간·사진·혜택을 서버에서 얹는다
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
  OWNER.resumeAfterLogin(); // 카카오·구글 로그인하고 돌아오면 사장님 센터를 다시 연다

  S.engine = await createMapEngine($('#map'));
  S.engine.onMoveEnd((info) => onMapMove(info));
  // 첫 화면은 수도권(서울) — 전국에 맞추면 화면 위로 북한 지역이 들어온다
  S.engine.setHome();
  nudgeForSheet();
  renderPins();
  S.engine.invalidate();

  bindUI();
  syncTourBtn();
  // 권한을 이미 허용한 방문자는 접속 즉시 내 주변으로 (팝업 없음)
  autoLocateIfGranted();
  // 브라우저 설정에서 권한을 켜고 돌아온 경우: 화면이 다시 보이면 한 번 더 확인
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !S.me) autoLocateIfGranted();
  });
  const ownerLink = OWNER.hasLink();
  if (!ownerLink && !tourSeen() && !/store=(\d+)/.test(location.hash || '')) {
    // 첫 방문: 가이드만 띄운다. '인근 위치를 확인할까요?' 카드는 첫 화면 지도를 가려
    // 답답해 보였으므로 자동으로 띄우지 않는다 — 위치는 지도의 ⌖ 버튼을 눌렀을 때만 확인한다.
    // PPL 스플래시(월계관 준마이 750)가 떠 있으면 닫힌 뒤에 가이드를 띄운다 — 겹치지 않게.
    pplSplashDone().then(() => {
      if (!tourSeen() && !tourOpen) setTimeout(() => { if (!tourSeen() && !tourOpen) openTour(); }, 520);
    });
  }

  // 기준 시각 30초마다 갱신 (지금 모드)
  clearInterval(S.tick);
  S.tick = setInterval(() => {
    if (S.mode === 'now') refreshAll();
    else updateCounts();
  }, 30000);

  setSheet(false);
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
  initDetailHistory();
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
