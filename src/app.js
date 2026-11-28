/* 오후 2시 v2.0 — 낮술 지도 + 낮술패스
 * Vanilla ES module. No build step.
 */
import DATA from './data.js';
import { statusAt, parseHours, parseBreak, dayHours, hm, hasBreakToday, hoursLines } from './hours.js';
import { createBackend, REASON_TEXT } from './backend.js';
import { createMapEngine, openNaverMap, openKakaoMap, directionLinks } from './map.js';
import { CONFIG, APP, isSupabaseConfigured, saveConfig } from './config.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
  if (d < 0) return '만료';
  if (d === 0) return '오늘까지';
  return 'D-' + d;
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
  const DAY = ['일', '월', '화', '수', '목', '금', '토'];
  return (
    d.getMonth() + 1 + '/' + d.getDate() + ' (' + DAY[d.getDay()] + ') ' +
    (S.mode === 'sim' ? '14:00' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'))
  );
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
  const out = S.stores.filter((s) => {
    if (S.area !== 'all' && s.area !== S.area) return false;
    if (S.filters.open && s.st.code !== 'open') return false;
    if (S.filters.nobreak && hasBreakToday(s, d)) return false;
    if (S.filters.terrace && s.terrace !== 'O') return false;
    if (!drinkMatch(s)) return false;
    if (!textMatch(s)) return false;
    return true;
  });
  const areaOrder = { 성수: 0, 을지로: 1, 마포: 2 };
  out.forEach((s) => {
    s.dist = S.me ? haversine(S.me, [s.lat, s.lng]) : null;
  });
  out.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.pilot !== b.pilot) return a.pilot ? -1 : 1;
    if (a.dist != null && b.dist != null && Math.abs(a.dist - b.dist) > 120) return a.dist - b.dist;
    if (areaOrder[a.area] !== areaOrder[b.area]) return areaOrder[a.area] - areaOrder[b.area];
    return a.id - b.id;
  });
  S.view = out;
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
  const map = { '성수': 'railSeongsu', '을지로': 'railEuljiro', '마포': 'railMapo' };
  DATA.areas.forEach((a) => {
    const el = document.getElementById(map[a.key]);
    if (el) el.textContent = a.count;
  });
}

function renderAreaRow() {
  const total = S.stores.length;
  let html = '<button class="chip' + (S.area === 'all' ? ' isActive' : '') + '" data-area="all">전체 <b>' + total + '</b></button>';
  DATA.areas.forEach((a) => {
    html +=
      '<button class="chip' + (S.area === a.key ? ' isActive' : '') + '" data-area="' + a.key + '">' +
      a.key + ' <b>' + a.count + '</b></button>';
  });
  $('#areaRow').innerHTML = html;
  $$('#areaRow .chip').forEach((b) => {
    b.onclick = () => {
      S.area = b.getAttribute('data-area');
      renderAreaRow();
      refreshAll({ fit: true });
    };
  });
}

function renderQuickChips() {
  let html = QUICK.map(
    (f) =>
      '<button class="chip' + (S.filters[f.key] ? ' isActive' : '') + '" data-quick="' + f.key + '">' + f.label + '</button>'
  ).join('');
  html += DATA.drinks
    .map(
      (d) =>
        '<button class="chip' + (S.drinks.has(d) ? ' isActive' : '') + '" data-drink="' + d + '">' +
        (DRINK_LABEL[d] || d) + '</button>'
    )
    .join('');
  if (activeFilterCount() > 0) {
    html += '<button class="chip chip--filter isActive" data-quick="clear">전체 해제 <span class="chipX">✕</span></button>';
  }
  $('#quickChips').innerHTML = html;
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
  $('#fOpenCount').textContent = base.filter((s) => s.st.code === 'open').length + '곳';
  $('#fNoBreakCount').textContent = base.filter((s) => !hasBreakToday(s, d)).length + '곳';
  $('#fTerraceCount').textContent = base.filter((s) => s.terrace === 'O').length + '곳';
  const counts = {};
  base.forEach((s) => s.drinks.forEach((x) => (counts[x] = (counts[x] || 0) + 1)));
  $('#drinkGrid').innerHTML = DATA.drinks
    .map(
      (x) =>
        '<button class="drinkBtn' + (S.drinks.has(x) ? ' isOn' : '') + '" data-fdrink="' + x + '">' +
        (DRINK_LABEL[x] || x) + ' <em>' + (counts[x] || 0) + '</em></button>'
    )
    .join('');
  $('#areaGrid').innerHTML =
    '<button class="drinkBtn' + (S.area === 'all' ? ' isOn' : '') + '" data-farea="all">전체 <em>' + S.stores.length + '</em></button>' +
    DATA.areas
      .map(
        (a) =>
          '<button class="drinkBtn' + (S.area === a.key ? ' isOn' : '') + '" data-farea="' + a.key + '">' + a.key + ' <em>' + a.count + '</em></button>'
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
  if (st.code === 'open') return '영업중';
  if (st.code === 'break') return '브레이크';
  if (st.code === 'after') return '영업종료';
  if (st.code === 'dayoff') return '휴무';
  return st.label; // 12:00 오픈
}

function badgeHtml(s) {
  let h = '';
  if (s.pilot) h += '<span class="tag tag--gold">★ 오후2시 추천</span>';
  if (s.pilot) h += '<span class="tag tag--amber">낮술패스</span>';
  if (s.terrace === 'O') h += '<span class="tag tag--green">테라스</span>';
  return h;
}
function renderList() {
  const sub = (S.area === 'all' ? '전체' : S.area) + ' ' + S.view.length + '곳';
  $('#listSub').textContent = sub + ' · ' + basisLabel();
  if (!S.view.length) {
    $('#listBody').innerHTML =
      '<div class="empty">조건에 맞는 낮술집이 없어요.<br><b>필터를 줄이거나 다른 권역</b>을 골라보세요.</div>';
    return;
  }
  $('#listBody').innerHTML = S.view
    .map((s, i) => {
      const tags = s.drinks.map((d) => '<span class="tag">' + esc(d) + '</span>').join('');
      const br = s.breakRaw && s.breakRaw !== '없음' ? '<span class="tag">브레이크 ' + esc(s.breakRaw.replace(/평일 |주말 /g, '').split('/')[0].trim()) + '</span>' : '';
      return (
        '<article class="card' + (s.pilot ? ' card--pilot' : '') + '" data-store="' + s.id + '">' +
        '<div class="cardRank">' + (i + 1) + '</div>' +
        '<div class="cardMain">' +
        '<div class="cardTop"><span class="cardName">' + esc(s.name) + '</span><span class="cardArea">' + esc(s.area) + '</span></div>' +
        '<div class="cardMeta">' + badgeHtml(s) + tags + br + '</div>' +
        '<div class="cardPoint">' + esc(s.point) + '</div>' +
        '</div>' +
        '<div class="cardRight">' +
        '<span class="statusPill statusPill--' + s.st.code + '">' + esc(shortStatus(s.st)) + '</span>' +
        (s.dist != null ? '<span class="dist">' + fmtDist(s.dist) + '</span>' : '') +
        '</div></article>'
      );
    })
    .join('');
  $$('#listBody [data-store]').forEach((el) => {
    el.onclick = () => openDetail(+el.getAttribute('data-store'));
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
    }))
  );
}

function pointsOf(list) {
  return list.map((s) => ({ lat: s.lat, lng: s.lng }));
}

function jumpToArea(area, opts = {}) {
  const list = S.stores.filter((s) => area === 'all' || s.area === area);
  if (!list.length) return;
  if (area === 'all') {
    S.engine.fitPoints(pointsOf(list), { maxZoom: 12 });
  } else {
    S.engine.fitPoints(pointsOf(list), { maxZoom: 15 });
  }
  $$('.railBtn').forEach((b) => b.classList.toggle('isActive', b.getAttribute('data-jump') === area));
}

/* ───────────── 상세 ───────────── */
function statusLine(st, mode) {
  const when = mode === 'sim' ? '오후 2시' : '지금';
  switch (st.code) {
    case 'open':
      return { dot: 'open', label: when + ' 영업중', detail: hm(st.close) + '까지' };
    case 'break':
      return { dot: 'break', label: '브레이크타임', detail: '브레이크 ' + hm(st.brk.open) + '~' + hm(st.brk.close) };
    case 'before':
      return { dot: 'before', label: hm(st.open) + ' 오픈', detail: hm(st.open) + ' ~ ' + hm(st.close) };
    case 'after':
      return { dot: 'after', label: '오늘 영업 종료', detail: hm(st.close) + '까지였어요' };
    default:
      return { dot: 'dayoff', label: '오늘 휴무', detail: '정기휴무' };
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
}

function ensureVisible(s) {
  if (!S.engine) return;
  S.engine.setCenter(s.lat, s.lng);
}

function renderDetail(s) {
  const now = statusLine(s.st, S.mode);
  const sim = S.mode === 'sim' ? s.stNow : s.stSim;
  const altLabel = S.mode === 'sim' ? '지금' : '오후 2시';
  const simTxt =
    sim.code === 'open'
      ? '영업중 · ' + hm(sim.close) + '까지' + (sim.brk ? ' (브레이크 ' + hm(sim.brk.open) + '~' + hm(sim.brk.close) + ')' : ' · 브레이크 없음')
      : sim.code === 'break'
      ? '브레이크 (' + hm(sim.brk.open) + '~' + hm(sim.brk.close) + ')'
      : sim.code === 'dayoff'
      ? '휴무'
      : sim.code === 'before'
      ? hm(sim.open) + ' 오픈'
      : '영업 종료';
  const cp = activeCouponFor(s.id);
  const tel = telHref(s);
  const ig = s.instagram && s.instagram !== '-' ? s.instagram : '';

  let passBlock = '';
  if (cp) {
    passBlock =
      '<div class="passCard">' +
      '<div class="passCardTop"><span class="passCardLabel">낮술패스 발급됨</span>' +
      '<span class="passDday">' + dday(cp.expiresAt) + '</span></div>' +
      '<div class="passCardTitle">' + esc(cp.benefitTitle) + '</div>' +
      '<div class="passCardNote">' + esc(cp.benefitNote) + '</div>' +
      '<div class="passCodeRow"><div class="passCode">' + esc(cp.code) + '</div>' +
      '<div class="passCodeHint">점주님께 이 번호를 보여주고 사용 처리를 눌러주세요</div></div>' +
      '<button class="passCardBtn" data-use="' + esc(cp.code) + '">사용 처리</button>' +
      '</div>';
  } else {
    passBlock =
      '<div class="passCard">' +
      '<div class="passCardTop"><span class="passCardLabel">낮술패스</span></div>' +
      '<div class="passCardTitle">' + esc(s.passBenefit.title) + '</div>' +
      '<div class="passCardNote">' + esc(s.passBenefit.note) + ' · 오후 2시 앱 전용</div>' +
      '<button class="passCardBtn" data-get-pass="' + s.id + '">이 매장 낮술패스 받기</button>' +
      '</div>';
  }

  $('#detailBody').innerHTML =
    '<div class="detailTop">' +
    '<div class="badgeRow">' +
    (s.pilot ? '<span class="badge badge--pilot">★ 오후2시 추천 매장</span><span class="badge badge--pass">낮술패스 제휴</span>' + (s.verifiedAt ? '<span class="badge badge--muted">영업시간 실사 확인</span>' : '') : '<span class="badge badge--muted">' + esc(s.category) + '</span>') +
    '</div>' +
    '<h2 class="detailName">' + esc(s.name) + '</h2>' +
    '<div class="detailCat">' + esc(s.category) + ' · ' + esc(s.area) + (s.dist != null ? ' · ' + fmtDist(s.dist) : '') + '</div>' +
    '<div class="statusCard">' +
    '<div class="statusHead"><span class="statusDot statusDot--' + now.dot + '"></span>' +
    '<span class="statusLabel">' + esc(now.label) + '</span>' +
    '<span class="statusDetail">' + esc(now.detail) + '</span></div>' +
    '<div class="statusRow2"><span>' + esc(altLabel) + '</span><span class="statusRow2v">' + esc(simTxt) + '</span></div>' +
    '</div>' +
    '<div class="infoGrid">' +
    '<div class="infoRow"><div class="infoKey">영업시간</div><div class="infoVal">' +
      hoursLines(s).map((l) => '<div><b>' + esc(l.days) + '</b> ' + esc(l.time) + '</div>').join('') +
      (s.verifiedAt ? '<div class="infoSub">' + esc(s.verifiedAt) + ' 실사 확인</div>' : '') +
      '</div></div>' +
    '<div class="infoRow"><div class="infoKey">브레이크</div><div class="infoVal">' + (s.breakRaw && s.breakRaw !== '없음' ? esc(s.breakRaw) : '<span class="muted">없음 · 낮술 내내 이용 가능</span>') + '</div></div>' +
    '<div class="infoRow"><div class="infoKey">테라스</div><div class="infoVal">' + (s.terrace === 'O' ? '<b>있음</b> · 야외석 운영' : s.terrace === '△' ? '일부·조건부' : '<span class="muted">없음</span>') + '</div></div>' +
    '<div class="infoRow"><div class="infoKey">주소</div><div class="infoVal">' + esc(s.address) + '<button class="copyBtn" data-copy="' + esc(s.address) + '">복사</button></div></div>' +
    '<div class="infoRow"><div class="infoKey">연락</div><div class="infoVal">' +
    (tel ? '<a href="' + tel + '" style="color:inherit;font-weight:900">' + esc(s.phone) + '</a>' : '<span class="muted">전화번호 없음</span>') +
    (ig ? '<div class="infoSub">' + esc(ig) + '</div>' : '') +
    '</div></div>' +
    '<div class="infoRow"><div class="infoKey">시그니처</div><div class="infoVal">' + esc(s.signature || '—') + '</div></div>' +
    '</div>' +
    passBlock +
    '<div class="pointBox"><b>낮술 포인트</b><br>' + esc(s.point) + '</div>' +
    '<div class="dirRow">' +
    '<button class="dirBtn dirBtn--kakao" data-dir="kakao"><span class="dirIcon">🟡</span>카카오맵</button>' +
    '<button class="dirBtn dirBtn--naver" data-dir="naver"><span class="dirIcon">🟢</span>네이버맵</button>' +
    (tel ? '<a class="dirBtn dirBtn--plain" href="' + tel + '"><span class="dirIcon">📞</span>전화</a>' : '') +
    '<button class="dirBtn dirBtn--plain" data-dir="share"><span class="dirIcon">↗</span>공유</button>' +
    '</div>' +
    '<div class="detailFoot">영업시간·브레이크는 매장 사정에 따라 달라질 수 있어요. 방문 전 전화 확인을 권합니다.<br>낮술패스는 1인 1매, 매장당 1장이며 발급 후 ' + CONFIG.COUPON_DAYS + '일간 사용할 수 있습니다.</div>' +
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
        toast('주소를 복사했어요');
      } catch (e) {
        toast('주소: ' + b.getAttribute('data-copy'));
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
  const text = '오후 2시 · ' + s.name + ' (' + s.area + ') — ' + s.passBenefit.title;
  if (navigator.share) {
    try {
      await navigator.share({ title: s.name, text, url });
      return;
    } catch (e) {}
  }
  try {
    await navigator.clipboard.writeText(text + ' ' + url);
    toast('매장 정보를 복사했어요');
  } catch (e) {
    toast('공유 링크: ' + url);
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
    toast('쿠폰함을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  updatePassBadge();
}

function setUser(user) {
  S.user = user;
  const btn = $('#meBtn');
  btn.classList.toggle('hasUser', !!user);
  $('#meDot').hidden = !user;
  btn.setAttribute('aria-label', user ? user.nickname + ' · 내 정보' : '로그인');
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
  openModal(
    '<div style="text-align:center">' +
      '<div style="font-size:32px">🍶</div>' +
      '<h2 class="modalTitle" style="margin-top:10px">낮술패스를 받아보세요</h2>' +
      '<p class="modalDesc">카카오로 시작하면 받은 쿠폰이 보관되고,<br>매장에서 4자리 PIN으로 바로 사용할 수 있어요.</p>' +
      '</div>' +
      '<div style="margin-top:18px">' +
      (demo
        ? '<button class="btn btn--amber" id="loginGo" style="width:100%">데모로 시작하기</button>' +
          '<div class="loginNote">지금은 <b>데모 모드</b>예요. 실제 카카오 로그인·DB 대신 이 기기에만 저장되며, 매장 확인용 데모 PIN은 <b>' +
          esc(CONFIG.DEMO_PIN) +
          '</b> 입니다. Supabase·카카오 키를 넣으면 실제 서비스로 전환됩니다.</div>'
        : '<button class="btn btn--kakao" id="loginGo" style="width:100%">카카오로 시작하기</button>' +
          '<div class="loginNote">카카오 계정으로 로그인하면 닉네임만 가져옵니다.</div>') +
      '<button class="btn btn--ghostLine modalClose" id="loginCancel">나중에 할게요</button>' +
      '</div>'
  );
  $('#loginCancel').onclick = () => {
    S.pendingAction = null;
    closeModal();
  };
  $('#loginGo').onclick = async () => {
    const btn = $('#loginGo');
    btn.disabled = true;
    try {
      const u = await S.backend.signIn();
      if (S.backend.mode === 'supabase') return; // 리다이렉트
      setUser(u);
      closeModal();
      toast('데모 계정으로 시작했어요');
      const next = S.pendingAction;
      S.pendingAction = null;
      if (typeof next === 'function') setTimeout(next, 260);
    } catch (e) {
      btn.disabled = false;
      toast('로그인에 실패했어요: ' + e.message);
    }
  };
}

async function startIssue(store) {
  if (!requireLogin(() => startIssue(store))) return;
  try {
    const res = await S.backend.issueCoupon(store);
    await loadCoupons();
    renderDetail(store);
    renderPass();
    toast(res.reused ? '이미 받은 낮술패스가 있어요' : '낮술패스가 발급됐어요 🎟️');
    const card = $('#detailBody .passCard');
    if (card) setTimeout(() => scrollWithin($('#detailBody'), card, 90), 120);
  } catch (e) {
    if (e.code === 'login_required') {
      S.user = null;
      openLoginModal();
      return;
    }
    toast('쿠폰 발급에 실패했어요: ' + e.message);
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
      '<div class="loginTitle">로그인하고 낮술패스를 모아보세요</div>' +
      '<div class="loginDesc">오후 2시 제휴 매장에서 쓸 수 있는 웰컴 쿠폰을<br>매장당 1장씩 받을 수 있어요. 사용 이력도 여기에 쌓입니다.</div>' +
      '<button class="btn btn--' + (demo ? 'amber' : 'kakao') + '" id="passLogin">' + (demo ? '데모로 시작하기' : '카카오로 시작하기') + '</button>' +
      '<div class="loginNote">' + (demo ? '데모 모드 · 기기에만 저장됩니다 (PIN ' + esc(CONFIG.DEMO_PIN) + ')' : '카카오 계정의 닉네임만 사용합니다') + '</div>' +
      '</div>' +
      ownerRowHtml();
    $('#passLogin').onclick = () => openLoginModal();
    bindOwnerRow();
    return;
  }
  const active = S.coupons.filter((c) => c.status === 'active');
  const done = S.coupons.filter((c) => c.status !== 'active');
  $('#passSub').textContent = S.user.nickname + '님 · 사용 가능 ' + active.length + '장';
  let html = '';
  html += '<div class="passSectionTitle">사용 가능 <span>' + active.length + '장</span></div>';
  html += active.length
    ? active.map(couponHtml).join('')
    : done.length
    ? '<div class="passEmpty">지금은 사용 가능한 낮술패스가 없어요.<br>지도에서 <b>★ 오후2시 추천</b> 매장을 열면 새 쿠폰을 받을 수 있어요.</div>'
    : '<div class="passEmpty">아직 받은 낮술패스가 없어요.<br>지도에서 <b>★ 오후2시 추천</b> 매장을 열고<br>낮술패스를 받아보세요.</div>';
  if (done.length) {
    html += '<div class="passSectionTitle">지난 쿠폰 <span>' + done.length + '장</span></div>';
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
    '<div class="couponArea">' + esc(c.storeArea || '') + ' · ' + (used ? fmtDate(c.usedAt) + ' ' + fmtTime(c.usedAt) + ' 사용' : fmtDate(c.issuedAt) + ' 발급') + '</div></div>' +
    '<span class="couponDday">' + (isActive ? dday(c.expiresAt) : used ? '사용완료' : '만료') + '</span></div>' +
    '<div class="couponBenefit">' + esc(c.benefitTitle) + '</div>' +
    '<div class="couponNote">' + esc(c.benefitNote || '') + '</div>' +
    (isActive
      ? '<div class="couponCodeBox"><div><div class="couponCodeLabel">COUPON CODE</div><div class="couponCodeVal">' + esc(c.code) + '</div></div>' +
        '<div style="font-size:9.5px;font-weight:700;color:#9A8B74;text-align:right;line-heheight:1.4">점주님께<br>번호를 보여주세요</div></div>' +
        '<div class="couponActions"><button class="btn btn--ghostLine" data-passstore="' + c.storeId + '">매장 보기</button>' +
        '<button class="btn btn--amber" data-passuse="' + esc(c.code) + '">사용 처리</button></div>'
      : '') +
    '</div></article>'
  );
}

function passGuideHtml() {
  return (
    '<div class="passGuide">' +
    '<div class="passGuideTitle">낮술패스 사용 방법</div>' +
    '<ol class="passGuideList">' +
    '<li><b>쿠폰 받기</b> — 지도에서 ★ 오후2시 추천 매장을 열고 받아요.</li>' +
    '<li><b>매장에서 코드 제시</b> — 점주님께 OW2-XXXXXX 번호를 보여주세요.</li>' +
    '<li><b>점주 PIN 입력</b> — 점주님이 4자리 PIN을 넣으면 사용 완료로 기록됩니다.</li>' +
    '</ol>' +
    '<div class="passGuideNote">쿠폰 1장은 매장당 1회, 발급 후 ' + CONFIG.COUPON_DAYS + '일간 사용할 수 있어요.</div>' +
    '</div>'
  );
}

function ownerRowHtml() {
  return (
    '<div class="ownerRow"><button class="ownerLink" id="ownerMode">점주이신가요? 매장 코드로 사용 처리 →</button></div>'
  );
}
function bindOwnerRow() {
  const b = $('#ownerMode');
  if (b) b.onclick = openOwnerModal;
}

function openOwnerModal() {
  openModal(
    '<h2 class="modalTitle">점주용 사용 처리</h2>' +
      '<p class="modalDesc">손님이 보여준 쿠폰 번호와 매장 PIN을 입력하면 사용 완료로 기록됩니다.</p>' +
      '<div class="field"><label for="ownerCode">쿠폰 번호</label>' +
      '<input id="ownerCode" placeholder="OW2-XXXXXX" autocomplete="off" autocapitalize="characters" style="letter-spacing:1.5px;font-family:ui-monospace,monospace" /></div>' +
      '<div class="modalActions"><button class="btn btn--ghostLine" id="ownerCancel">닫기</button>' +
      '<button class="btn btn--primary" id="ownerNext">PIN 입력</button></div>' +
      '<div class="loginNote">' +
      (S.backend && S.backend.mode === 'demo'
        ? '데모 모드에서는 이 기기에서 발급한 쿠폰만 사용 처리할 수 있고, PIN은 <b>' + esc(CONFIG.DEMO_PIN) + '</b>입니다.'
        : '쿠폰은 1회만 사용 처리됩니다. PIN 5회 오류 시 잠깁니다.') +
      '</div>'
  );
  $('#ownerCancel').onclick = closeModal;
  $('#ownerNext').onclick = () => {
    const code = ($('#ownerCode').value || '').trim().toUpperCase();
    if (!/^OW2-[A-Z0-9]{4,8}$/.test(code)) {
      toast('쿠폰 번호 형식을 확인해 주세요 (예: OW2-AB12CD)');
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
      ? '<div class="pinFoot">데모 모드 · 매장 확인용 PIN은 <b>' + esc(CONFIG.DEMO_PIN) + '</b> 입니다.</div>'
      : '<div class="pinFoot">PIN은 매장 점주만 알고 있습니다. ' + (CONFIG.DEMO_PIN_ATTEMPTS || 5) + '회 틀리면 잠깁니다.</div>';
  openModal(
    '<div class="pinWrapBox">' +
      '<h2 class="modalTitle">점주 확인</h2>' +
      '<p class="modalDesc">' + (S.pin.fromOwner ? '쿠폰 번호를 확인했어요. 매장 PIN 4자리를 입력해 주세요.' : '점주님께 화면을 건네고 PIN 4자리를 입력해 주세요.') + '</p>' +
      (c
        ? '<div class="pinCoupon"><div class="pinCouponCode">' + esc(c.code) + '</div>' +
          '<div class="pinCouponBenefit">' + esc(c.storeName) + ' · ' + esc(c.benefitTitle) + '</div></div>'
        : '<div class="pinCoupon"><div class="pinCouponCode">' + esc(S.pin.code) + '</div>' +
          '<div class="pinCouponBenefit">점주용 사용 처리</div></div>') +
      '<div class="pinDots" id="pinDots">' + '<span class="pinDotItem"></span>'.repeat(4) + '</div>' +
      '<div class="pinMsg" id="pinMsg"></div>' +
      '<div class="keypad" id="keypad">' +
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => '<button class="key" data-key="' + n + '">' + n + '</button>').join('') +
      '<button class="key key--fn" data-key="cancel">취소</button>' +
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
  msg.textContent = '확인 중…';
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
    msg.textContent = (REASON_TEXT[res.reason] || '사용 처리에 실패했어요.') + (left != null ? ' (' + left + '회 남음)' : '');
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
    msg.textContent = '사용 처리에 실패했어요: ' + e.message;
    if (btnLock) btnLock.style.pointerEvents = '';
  }
}

function showPinSuccess(res) {
  const c = res.coupon || S.pin.coupon;
  const storeName = res.storeName || (c && c.storeName) || '매장';
  const when = c && c.usedAt ? fmtDate(c.usedAt) + ' ' + fmtTime(c.usedAt) : '방금';
  openModal(
    '<div class="pinSuccess">' +
      '<div class="successRing">✓</div>' +
      '<div class="successTitle">사용 완료!</div>' +
      '<div class="successDesc">' + esc(storeName) + '에서 낮술패스를 사용했어요.<br>맛있는 낮술 되세요 🍶</div>' +
      '<div class="successReceipt">' +
      '<div><span>쿠폰 번호</span><b>' + esc(S.pin.code) + '</b></div>' +
      '<div><span>혜택</span><b>' + esc((c && c.benefitTitle) || '낮술패스') + '</b></div>' +
      '<div><span>사용 시각</span><b>' + esc(when) + '</b></div>' +
      '</div>' +
      '<button class="btn btn--primary modalClose" id="successClose">확인</button>' +
      '</div>',
    'modalCard--center'
  );
  $('#successClose').onclick = () => {
    closeModal();
    openPanel('passPanel');
  };
}

/* ───────────── 정보/설정 ───────────── */
function openInfo() {
  const demoBackend = !S.backend || S.backend.mode === 'demo';
  const kakao = !!CONFIG.KAKAO_JS_KEY;
  openModal(
    '<div class="infoHero">' +
      '<div class="logoMark">2</div>' +
      '<h2>오후 2시</h2>' +
      '<p>' + esc(APP.slogan) + '<br>성수·을지로·마포 낮술집 ' + S.stores.length + '곳 · v' + APP.version + '</p>' +
      '</div>' +
      '<div class="infoList">' +
      '<div class="infoListItem"><span>백엔드</span><span class="state ' + (demoBackend ? 'state--demo' : 'state--on') + '">' + (demoBackend ? '데모 (localStorage)' : 'Supabase 연결됨') + '</span></div>' +
      '<div class="infoListItem"><span>로그인</span><span class="state ' + (demoBackend ? 'state--demo' : 'state--on') + '">' + (S.user ? esc(S.user.nickname) : demoBackend ? '데모 로그인' : '카카오 로그인') + '</span></div>' +
      '<div class="infoListItem"><span>지도</span><span class="state state--on">' + (CONFIG.TILE_PROVIDER === 'kakao' && kakao ? '카카오 지도' : CONFIG.TILE_PROVIDER === 'osm' || !CONFIG.TILE_PROVIDER ? 'OSM (키 불필요)' : 'CartoDB') + '</span></div>' +
      '<div class="infoListItem"><span>매장 데이터</span><span class="state state--on">' + S.stores.length + '곳 · 2026.11</span></div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:12px">' +
      '<button class="btn btn--ghostLine" id="infoOwner" style="height:42px;font-size:12px">점주용 사용 처리</button>' +
      '<button class="btn btn--ghostLine" id="infoSettings" style="height:42px;font-size:12px">연결 설정</button>' +
      '</div>' +
      (S.user
        ? '<button class="btn btn--ghostLine modalClose" id="infoLogout" style="color:var(--red)">로그아웃</button>'
        : '') +
      '<button class="btn btn--primary modalClose" id="infoClose">닫기</button>' +
      '<div class="loginNote" style="text-align:center">데이터 출처: 낮술매장 마스터DB(2026-11-07 수집) · 좌표 카카오 지오코딩</div>'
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
      toast('로그아웃했어요');
    };
}

function openSettings() {
  openModal(
    '<h2 class="modalTitle">연결 설정</h2>' +
      '<p class="modalDesc">값을 비우면 데모 모드로 동작합니다. anon key는 공개용 키라 앱에 넣어도 됩니다.</p>' +
      '<div class="field"><label>Supabase URL</label><input id="cfgUrl" placeholder="https://xxxx.supabase.co" value="' + esc(CONFIG.SUPABASE_URL || '') + '"></div>' +
      '<div class="field"><label>Supabase anon key</label><input id="cfgKey" placeholder="eyJhbGciOi..." value="' + esc(CONFIG.SUPABASE_ANON_KEY || '') + '"></div>' +
      '<div class="field"><label>카카오 JavaScript 키 (선택)</label><input id="cfgKakao" placeholder="카카오 앱 JavaScript 키" value="' + esc(CONFIG.KAKAO_JS_KEY || '') + '"></div>' +
      '<div class="field"><label>지도 타일</label><select id="cfgTile">' +
      [['osm', 'OpenStreetMap (키 불필요·기본)'], ['carto', 'CartoDB Voyager (키 필요)'], ['cartoLight', 'CartoDB Positron (키 필요)'], ['kakao', '카카오 지도 (JS 키 필요)']]
        .map(([k, label]) => '<option value="' + k + '"' + (CONFIG.TILE_PROVIDER === k ? ' selected' : '') + '>' + label + '</option>')
        .join('') +
      '</select></div>' +
      '<div class="field"><label>CartoDB API 키 (선택)</label><input id="cfgCarto" placeholder="CartoDB 베이스맵 API 키" value="' + esc(CONFIG.CARTO_API_KEY || '') + '"></div>' +
      '<div class="fieldHint">저장하면 새로고침되며, Supabase 값이 유효하면 카카오 로그인·실제 쿠폰 DB로 전환됩니다.<br>Supabase 쪽 설정: supabase/schema.sql 실행 + Auth &gt; Providers &gt; Kakao 등록.</div>' +
      '<div class="modalActions"><button class="btn btn--ghostLine" id="cfgCancel">닫기</button><button class="btn btn--primary" id="cfgSave">저장</button></div>'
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
  const whenTxt = S.mode === 'sim' ? '오후 2시' : '지금';
  $('#countSub').textContent = open ? whenTxt + ' 영업 ' + open + '곳' : whenTxt + ' 영업 없음';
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
    if (S.view.length) S.engine.fitPoints(pointsOf(S.view), { maxZoom: S.area === 'all' ? 12 : 15 });
  }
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

  // 레일
  $$('.railBtn[data-jump]').forEach((b) => {
    b.onclick = () => {
      const a = b.getAttribute('data-jump');
      S.area = a;
      renderAreaRow();
      refreshAll();
      jumpToArea(a);
    };
  });
  $('#locBtn').onclick = locate;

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
    toast('이 기기에서 위치를 사용할 수 없어요');
    return;
  }
  toast('현재 위치를 확인하는 중…', 1500);
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      S.me = [pos.coords.latitude, pos.coords.longitude];
      S.engine.setMe(S.me[0], S.me[1]);
      refreshAll();
      const near = S.view.filter((s) => s.dist != null)[0];
      if (near) S.engine.setCenter(near.lat, near.lng, 15);
      else S.engine.setCenter(S.me[0], S.me[1], 14);
      toast('가까운 낮술집부터 보여드릴게요');
    },
    () => toast('위치 권한이 꺼져 있어요. 브라우저 설정에서 허용해 주세요.'),
    { timeout: 8000, maximumAge: 60000 }
  );
}

function handleHash() {
  const m = /store=(\d+)/.exec(location.hash || '');
  if (m) openDetail(+m[1]);
}

/* ───────────── 부팅 ───────────── */
async function boot() {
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
  if (S.backend.authError) toast('로그인 오류: ' + S.backend.authError, 4000);

  S.engine = await createMapEngine($('#map'));
  S.engine.onMoveEnd(() => renderPins());
  // 상단 오버레이(약 230px) 아래 영역에 권역 묶음이 오도록 여백을 준다
  S.engine.fitPoints(pointsOf(S.stores), { maxZoom: 12, paddingTopLeft: [24, 360], paddingBottomRight: [24, 170] });
  renderPins();
  S.engine.invalidate();

  bindUI();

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
    toast(S.user.nickname + '님, 오늘도 좋은 낮술 되세요 🍶', 2000);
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
  toast('앱을 불러오지 못했어요: ' + e.message, 5000);
});
