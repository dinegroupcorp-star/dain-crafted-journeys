/* 오후 2시 — 사장님 센터 (점주 전용)
 *
 * 인증: ③ 카카오/구글 로그인 + 매장 소유 확인
 *   1) 점주가 카카오·구글(또는 네이버)로 로그인한다
 *   2) 「내 매장 연결」에서 우리 매장을 고르고 사업자등록증 1장을 올려 신청한다
 *   3) 어드민(admin.html)에서 승인하면 그 계정이 그 매장의 소유자로 연결된다
 *   4) 승인된 계정만 혜택·오늘 영업상태·요일별 영업시간·사진을 고칠 수 있다
 *
 * 저장은 전부 Supabase RPC(owner_*)로만 한다. 서버가 auth.uid() 와 store_owners 를
 * 확인하므로, 남의 매장 id 를 넣어도 거절된다. 이 기기(localStorage)에는 아무 권한도 없다.
 * 「둘러보기 체험」은 로그인 없이 화면만 보는 모드로, 어떤 저장도 하지 않는다.
 */
import { CONFIG, isSupabaseConfigured, isNaverConfigured } from './config.js?v=31';
import { dayHours, breakFor, hm, applyHoursToStore, photoUrl, HOURS_DAY } from './hours.js?v=27';

export function createOwnerCenter(ctx) {
  const { S, $, $$, esc, benefitTitle, openPanel, openModal, closeModal, toast, refreshAll, renderDetail, storeById, openDetail } = ctx;

  const OWNER_KEY = 'owhoo2.owner';
  const BEERSTACKS = 'https://www.beerstacks.com/signup';
  const MAX_PHOTOS = 3;
  const AUTH_NEXT_KEY = 'owhoo2.auth.next';

  const CHIPS = [
    { key: 'beer', emoji: '🍺', title: '웰컴 미니 생맥주 1잔' },
    { key: 'tapas', emoji: '🫒', title: '웰컴 타파스/기본안주 1종' },
    { key: 'discount', emoji: '💸', title: '낮 시간(14~17시) 10% 할인' },
    { key: 'custom', emoji: '✏️', title: '직접 입력' },
  ];
  const TIMES = ['12:00~17:00', '14:00~17:00', '상시'];
  /* 배리어프리(이동약자 접근성) — 점주가 해당되는 항목만 자율적으로 체크한다 */
  const ACC_ITEMS = [
    { key: 'no_step', label: '입구 단차 없음' },
    { key: 'ramp', label: '입구 경사로 있음' },
    { key: 'elevator', label: '엘리베이터 있음' },
  ];
  const ACC_NOTE = '체크하시면 배리어프리 필터와 매장 카드에 표시돼, 유모차·어르신·휠체어 손님께 더 잘 노출돼요.';
  const ACC_PREVIEW_BADGE = '배리어프리';
  const STATUS_OPTS = [
    { key: 'normal', emoji: '🟢', label: '정상영업' },
    { key: 'closed', emoji: '⚪', label: '오늘 휴무' },
    { key: 'no_break', emoji: '🟠', label: '브레이크 없이' },
  ];
  const REASON = {
    not_found: '쿠폰을 찾을 수 없어요',
    already_used: '이미 사용된 쿠폰이에요',
    expired: '사용 기간이 지난 쿠폰이에요',
    not_owner: '이 매장의 점주 계정이 아니에요',
    login_required: '로그인 후 이용할 수 있어요',
  };
  const CLAIM_REASON = {
    login_required: '로그인 후 신청할 수 있어요',
    store_not_found: '매장을 찾을 수 없어요',
    store_taken: '이미 다른 점주가 확인된 매장이에요. 1:1 문의로 알려주세요.',
    already_owner: '이미 내 매장으로 연결돼 있어요',
    bad_pin: '4자리 숫자로 넣어 주세요',
    too_many: '오늘 신청이 너무 많아요. 내일 다시 시도해 주세요',
    not_owner: '이 매장의 점주 계정이 아니에요',
    bad_path: '사진 경로가 올바르지 않아요',
    file_not_found: '업로드한 사진을 찾을 수 없어요. 다시 올려주세요',
    too_many_photos: '사진은 최대 3장까지 올릴 수 있어요',
  };

  const st = {
    ready: false,
    loading: false,
    error: '',
    tab: 'benefit',
    demo: false,
    stores: [],          // 서버가 확인한 내 매장(store_owners)
    claims: [],          // 내가 낸 신청
    storeId: null,
    benefits: {},        // 이 기기에 마지막으로 반영한 혜택(목록 카드용 힌트)
    selected: 'beer',
    time: '14:00~17:00',
    custom: '',
    pin: null,           // 우리 매장 PIN (서버/체험 모드에서 불러온 값)
    pinDefault: false,   // 아직 기본값(1234)인지
    pinEdit: false,
    pinDraft: '',
    pinBusy: false,
    stats: null,         // {todayIssued, todayUsed, totalUsed, totalIssued, today}
    dashFor: null,       // 어느 매장의 PIN·집계를 불러왔는지
    dashBusy: false,
    dashError: '',
    formFor: null,
    hours: null,
    hoursDirty: false,
    hoursFor: null,
    photos: [],
    photoBusy: false,
    busy: false,
    ownerCheck: null,
    ownerCheckFor: null,
    justApproved: false,
    access: {},          // 이 매장의 배리어프리 체크 상태 {no_step, ramp, elevator}
    accessFor: null,
    accessDirty: false,
    accessBusy: false,
  };

  /* ───────────── 실서버(Supabase) ───────────── */
  function sbOn() {
    return isSupabaseConfigured();
  }
  function sbBase() {
    return String(CONFIG.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  }
  function logged() {
    return !!(S.backend && S.backend.user);
  }
  async function accessToken() {
    if (!S.backend || typeof S.backend.getToken !== 'function') return null;
    try {
      return await S.backend.getToken();
    } catch (e) {
      return null;
    }
  }
  async function sbRpcAuth(fn, body) {
    const t = await accessToken();
    if (!t) throw new Error('login_required');
    const r = await fetch(sbBase() + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error((j && (j.message || j.hint || j.error_description)) || 'HTTP ' + r.status);
    if (!j) throw new Error('empty');
    return j;
  }
  /** 로그인 사용자 폴더({uid}/...)에만 올릴 수 있다 */
  async function uploadObject(bucket, file, dir) {
    const t = await accessToken();
    if (!t) throw new Error('login_required');
    const uid = (S.backend.user && S.backend.user.id) || '';
    if (!uid) throw new Error('login_required');
    const ext = (/\.([a-z0-9]+)$/i.exec(file.name || '') || [])[1] || (file.type === 'image/png' ? 'png' : 'jpg');
    const path = uid + '/' + (dir ? dir + '-' : '') + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7) + '.' + ext.toLowerCase();
    const r = await fetch(sbBase() + '/storage/v1/object/' + bucket + '/' + path.split('/').map(encodeURIComponent).join('/'), {
      method: 'POST',
      headers: {
        apikey: CONFIG.SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + t,
        'Content-Type': file.type || 'application/octet-stream',
        'x-upsert': 'false',
      },
      body: file,
    });
    if (!r.ok) {
      const j = await r.json().catch(() => null);
      throw new Error((j && (j.message || j.error)) || '업로드 실패 (' + r.status + ')');
    }
    return path;
  }
  /** 큰 사진은 올리기 전에 줄인다(가로 1400px, JPEG). 실패하면 원본 그대로 */
  function shrink(file) {
    return new Promise((resolve) => {
      if (!/^image\//.test(file.type) || !window.FileReader || !document.createElement('canvas').toBlob) return resolve(file);
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = Math.max(img.width, img.height);
          const scale = Math.min(1, 1400 / maxSide);
          if (scale >= 1 && file.size < 500000) {
            URL.revokeObjectURL(url);
            return resolve(file);
          }
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          const g = c.getContext('2d');
          g.drawImage(img, 0, 0, c.width, c.height);
          c.toBlob(
            (b) => {
              URL.revokeObjectURL(url);
              resolve(b ? new File([b], (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file);
            },
            'image/jpeg',
            0.82
          );
        } catch (e) {
          URL.revokeObjectURL(url);
          resolve(file);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(file);
      };
      img.src = url;
    });
  }

  /* ───────────── 우리 매장 PIN·오늘 집계 ───────────── */
  const DEMO_PIN_KEY = 'owhoo2.owner.pins';
  function demoPins() {
    try {
      const v = JSON.parse(localStorage.getItem(DEMO_PIN_KEY) || '{}');
      return v && typeof v === 'object' ? v : {};
    } catch (e) {
      return {};
    }
  }
  function demoPin(id) {
    const p = demoPins();
    const v = p[id] != null ? String(p[id]) : '';
    return /^\d{4}$/.test(v) ? v : CONFIG.DEMO_PIN || '1234';
  }
  function saveDemoPin(id, pin) {
    try {
      const p = demoPins();
      p[id] = pin;
      localStorage.setItem(DEMO_PIN_KEY, JSON.stringify(p));
    } catch (e) {}
  }
  /** 체험 모드 집계 — 이 기기에 남아 있는 데모 낮술패스 기준(비식별 숫자만) */
  function demoStats(id) {
    let list = [];
    try {
      list = JSON.parse(localStorage.getItem('owhoo2.demo.coupons') || '[]') || [];
    } catch (e) {
      list = [];
    }
    const mine = list.filter((c) => c && c.storeId === id);
    const today = todayKst();
    const dayOf = (iso) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10) : '');
    return {
      todayIssued: mine.filter((c) => dayOf(c.issuedAt) === today).length,
      todayUsed: mine.filter((c) => c.status === 'used' && dayOf(c.usedAt) === today).length,
      totalUsed: mine.filter((c) => c.status === 'used').length,
      totalIssued: mine.length,
      today,
    };
  }
  function dashKey(demo, id) {
    return (demo ? 'demo:' : 'live:') + id;
  }
  function ensureDash(demo) {
    const id = demo ? st.storeId : activeRow() && activeRow().store_id;
    if (!id) return;
    if (demo) {
      if (st.dashFor !== dashKey(true, id)) {
        st.pin = demoPin(id);
        st.pinDefault = st.pin === (CONFIG.DEMO_PIN || '1234');
        st.stats = demoStats(id);
        st.dashFor = dashKey(true, id);
      }
      return;
    }
    if (st.dashFor === dashKey(false, id) || st.dashBusy) return;
    loadDashboard(id);
  }
  async function loadDashboard(id) {
    if (!sbOn() || !id) return;
    st.dashBusy = true;
    st.dashError = '';
    try {
      const res = await sbRpcAuth('owner_store_dashboard', { p_store_id: id });
      if (res && res.ok) {
        st.pin = res.pin || CONFIG.DEMO_PIN || '1234';
        st.pinDefault = !!res.pin_is_default;
        st.stats = {
          todayIssued: +res.today_issued || 0,
          todayUsed: +res.today_used || 0,
          totalUsed: +res.total_used || 0,
          totalIssued: +res.total_issued || 0,
          today: res.today,
        };
        st.dashFor = dashKey(false, id);
      } else {
        st.dashError = CLAIM_REASON[res && res.reason] || 'PIN·집계를 불러오지 못했어요';
      }
    } catch (e) {
      st.dashError = failText(e);
    }
    // 실패해도 다시 부르지 않게 표시해 둔다(무한 재요청 방지). 새로고침하면 다시 시도한다.
    st.dashFor = dashKey(false, id);
    st.dashBusy = false;
    render();
  }
  async function savePin() {
    const id = st.demo ? st.storeId : activeRow() && activeRow().store_id;
    const digits = String(st.pinDraft || '').replace(/\D/g, '').slice(0, 4);
    if (!id) return;
    if (!/^\d{4}$/.test(digits)) {
      toast('4자리 숫자를 넣어 주세요 (예: 4821)');
      const inp = $('#obPinInput');
      if (inp) inp.focus();
      return;
    }
    if (st.demo) {
      saveDemoPin(id, digits);
      st.pin = digits;
      st.pinDefault = digits === (CONFIG.DEMO_PIN || '1234');
      st.pinEdit = false;
      st.pinDraft = '';
      render();
      toast('체험 모드에 PIN ' + digits + ' 저장했어요');
      return;
    }
    st.pinBusy = true;
    render();
    try {
      const res = await sbRpcAuth('owner_set_pin', { p_store_id: id, p_pin: digits });
      if (res && res.ok) {
        st.pin = res.pin || digits;
        st.pinDefault = st.pin === '1234';
        st.pinEdit = false;
        st.pinDraft = '';
        toast('매장 PIN을 ' + (res.pin || digits) + '로 바꿨어요');
      } else {
        toast(CLAIM_REASON[res && res.reason] || 'PIN을 바꾸지 못했어요', 3000);
      }
    } catch (e) {
      toast(failText(e), 3200);
    } finally {
      st.pinBusy = false;
      render();
    }
  }

  /* ───────────── 이 기기 기억(권한 아님) ───────────── */
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(OWNER_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        st.benefits = raw.benefits || {};
        st.storeId = raw.storeId != null ? raw.storeId : null;
      }
    } catch (e) {}
  }
  function saveLocal() {
    try {
      localStorage.setItem(OWNER_KEY, JSON.stringify({ storeId: st.storeId, benefits: st.benefits }));
    } catch (e) {}
  }

  /* ───────────── 상태 조회 ───────────── */
  function localStore(id) {
    return S.stores.find((x) => x.id === id) || null;
  }
  function rowOf(id) {
    return st.stores.find((x) => x.store_id === id) || null;
  }
  function activeRow() {
    return rowOf(st.storeId) || st.stores[0] || null;
  }
  function activeStore() {
    if (st.demo) return localStore(st.storeId) || S.stores[0] || null;
    const row = activeRow();
    if (!row) return null;
    return localStore(row.store_id) || {
      id: row.store_id,
      name: row.name,
      area: row.area,
      address: row.address,
      phone: row.phone,
      passBenefit: { title: row.benefit_title || '', note: row.benefit_note || '' },
    };
  }
  function pendingClaims() {
    return st.claims.filter((c) => c.status === 'pending');
  }

  async function refresh() {
    st.error = '';
    if (!logged()) {
      st.stores = [];
      st.claims = [];
      st.storeId = null;
      st.ready = true;
      render();
      return;
    }
    st.loading = true;
    render();
    try {
      const res = await sbRpcAuth('owner_center_state');
      if (res && res.ok) {
        const before = st.stores.length;
        const prevStore = st.storeId;
        st.stores = res.stores || [];
        st.claims = res.claims || [];
        if (!st.storeId || !st.stores.some((x) => x.store_id === st.storeId)) {
          st.storeId = st.stores.length ? st.stores[0].store_id : null;
        }
        if (st.storeId !== prevStore) {
          st.dashFor = null;
          st.pin = null;
          st.stats = null;
          st.pinEdit = false;
          st.pinDraft = '';
        }
        if (before === 0 && st.stores.length > 0) st.justApproved = true;
        if (st.tab === 'link' && st.stores.length) st.tab = 'benefit';
      }
    } catch (e) {
      st.error = e && e.message === 'login_required' ? '' : String((e && e.message) || e);
      st.stores = [];
      st.claims = [];
    }
    st.loading = false;
    st.ready = true;
    render();
  }

  function initBenefitForm() {
    const row = activeRow();
    const id = row ? row.store_id : null;
    if (st.formFor === id) return;
    st.formFor = id;
    const title = (row && row.benefit_title) || '';
    const chip = CHIPS.find((c) => c.title === title);
    st.selected = chip ? chip.key : title ? 'custom' : 'beer';
    st.custom = chip || !title ? '' : title;
    const note = (row && row.benefit_note) || '';
    const tm = TIMES.find((x) => note.indexOf(x) === 0);
    st.time = tm || '14:00~17:00';
  }

  function currentTitle() {
    if (st.selected === 'custom') return (st.custom || '').trim();
    const c = CHIPS.find((x) => x.key === st.selected) || CHIPS[0];
    return c.title;
  }

  /* ───────────── 열기 ───────────── */
  function openCenter(opts = {}) {
    const appEl = $('#app');
    if (appEl) appEl.scrollTop = 0;
    st.demo = !!opts.demo;
    const tab = opts.tab === 'ai' ? 'link' : opts.tab;
    if (tab) st.tab = tab;
    if (st.demo && st.storeId == null) st.storeId = (S.stores[3] || S.stores[0] || {}).id || null;
    render();
    openPanel('ownerPanel');
    if (logged() && !st.demo && (!st.ready || !st.stores.length) && !st.loading) refresh();
  }

  function openLogin(opts = {}) {
    openCenter(Object.assign({ tab: 'link' }, opts));
  }

  /* ───────────── 화면 ───────────── */
  function render() {
    const body = $('#ownerBody');
    if (!body) return;
    const tabs = $('#ownerTabs');
    const bar = $('#ownerBar');

    const row = activeRow();
    const sr = !st.demo ? activeStore() : null;
    $('#ownerHeadTitle').textContent = st.demo
      ? (localStore(st.storeId) ? localStore(st.storeId).name : '사장님 센터')
      : row
      ? row.name
      : '사장님 센터';
    $('#ownerHeadSub').textContent = st.demo
      ? '둘러보기 체험 · 저장되지 않아요'
      : !logged()
      ? '카카오·구글 로그인 후 사업자등록증 1장으로 매장을 확인해요'
      : row
      ? [row.area, '✓ 매장 소유 확인'].filter(Boolean).join(' · ')
      : '내 매장을 연결하면 혜택·영업시간·사진을 고칠 수 있어요';

    if (tabs) {
      const defs = tabDefs();
      tabs.innerHTML = defs
        .map(
          (d) =>
            '<button class="ownerTab' + (st.tab === d.k ? ' isOn' : '') + '" data-otab="' + d.k + '" role="tab" aria-selected="' +
            (st.tab === d.k ? 'true' : 'false') + '">' + d.label + '</button>'
        )
        .join('');
      tabs.hidden = !defs.length;
      $$('#ownerTabs [data-otab]').forEach((b) => {
        b.onclick = () => {
          const t = b.getAttribute('data-otab');
          if (t === st.tab) return;
          st.tab = t;
          render();
        };
      });
    }

    let html = '';
    if (st.demo) html = manageHtml(true);
    else if (!logged()) html = gateHtml();
    else if (st.loading && !st.ready) html = '<div class="obCard"><div class="obCardDesc">사장님 매장을 불러오고 있어요…</div></div>';
    else if (!st.stores.length) html = linkHtml();
    else html = manageHtml(false);

    body.innerHTML = html;
    bindView();
    if (bar) {
      const showBar = !st.demo && logged() && st.stores.length > 0 && st.tab === 'benefit';
      bar.hidden = !showBar;
      const panel = $('#ownerPanel');
      if (panel) panel.classList.toggle('hasBar', showBar);
      if (showBar) paintBar();
    }
    if (!st.demo && logged() && st.stores.length && st.tab === 'benefit' && row && st.ownerCheckFor !== row.store_id) {
      st.ownerCheckFor = row.store_id;
      loadOwnerCheck(row.store_id).then(() => {
        if (st.tab === 'benefit') render();
      });
    }
  }

  function tabDefs() {
    const tabs = [
      { k: 'benefit', label: '혜택·영업상태' },
      { k: 'hours', label: '영업시간' },
      { k: 'photos', label: '사진' },
      { k: 'access', label: '♿ 배리어프리' },
    ];
    if (st.demo) return tabs;
    if (!logged() || !st.stores.length) return [];
    return tabs;
  }

  /* ───────────── ① 로그인 안내 ───────────── */
  function providersHtml() {
    const list = isNaverConfigured() ? ['kakao', 'google', 'naver'] : ['kakao', 'google'];
    return list
      .map(
        (p) =>
          '<button class="obProv obProv--' + p + '" data-prov="' + p + '">' +
          '<span class="obProvMark">' + (p === 'kakao' ? 'K' : p === 'google' ? 'G' : 'N') + '</span>' +
          '<b>' + (p === 'kakao' ? '카카오로 시작하기' : p === 'google' ? '구글로 시작하기' : '네이버로 시작하기') + '</b>' +
          '</button>'
      )
      .join('');
  }

  function gateHtml() {
    const pending = pendingClaims();
    return (
      '<div class="obGate">' +
      '<div class="obGateIcon" aria-hidden="true">🏪</div>' +
      '<h3>사장님, 매장 주인 확인만 하면 돼요</h3>' +
      '<p>카카오·구글로 로그인하고 <b>사업자등록증 1장</b>을 올리면, 확인 후 내 매장의 혜택·영업시간·사진을 직접 고칠 수 있어요.</p>' +
      (sbOn()
        ? '<div class="obProvList">' + providersHtml() + '</div>'
        : '<div class="obDemoNote">지금은 실서버가 연결되지 않아 로그인할 수 없어요.</div>') +
      '<button class="obTextBtn" id="obDemoStart">로그인 없이 화면만 둘러보기</button>' +
      '<div class="obHint">점주 전용 화면이에요. 손님 계정으로는 수정할 수 없습니다.</div>' +
      (pending.length
        ? '<div class="obClaimRow"><b>' + esc(pending[0].store_name || '신청한 매장') + '</b><span>확인 중이에요</span></div>'
        : '') +
      '</div>' +
      beerCardHtml()
    );
  }

  /* ───────────── ② 매장 연결(로그인 했지만 내 매장 없음) ───────────── */
  function claimRowHtml(c) {
    const badge =
      c.status === 'pending'
        ? '<span class="obClaimBadge obClaimBadge--wait">확인 중</span>'
        : c.status === 'approved'
        ? '<span class="obClaimBadge obClaimBadge--ok">승인</span>'
        : '<span class="obClaimBadge obClaimBadge--no">반려</span>';
    const when = c.created_at ? String(c.created_at).slice(0, 10) : '';
    return (
      '<div class="obClaimRow">' +
      '<div class="obClaimText"><b>' + esc(c.store_name || '신청 매장') + '</b>' +
      '<span>' + esc(when) + (c.status === 'rejected' && c.reject_reason ? ' · ' + esc(reasonText(c.reject_reason)) : '') + '</span></div>' +
      badge +
      '</div>'
    );
  }
  function reasonText(r) {
    const map = { approved_other: '다른 점주가 먼저 확인됐어요', '': '사업자등록증 확인이 되지 않았어요' };
    return map[r] || r;
  }

  function linkHtml() {
    const mine = st.claims.slice(0, 6);
    return (
      '<div class="obCard obCard--main">' +
      '<div class="obCardTitle">내 매장 연결하기</div>' +
      '<p class="obCardDesc">오후 2시에 등록된 매장을 고르고 사업자등록증을 올려 주세요. 확인되면 바로 수정할 수 있어요.</p>' +
      '<button class="btn btn--amber" id="obFindStore">내 매장 찾기 · 소유 확인 신청</button>' +
      '<button class="obTextBtn obTextBtn--small" id="obNewStore">오후 2시에 우리 매장이 없어요 (새로 등록)</button>' +
      (st.error ? '<div class="obCouponMsg isErr">' + esc(st.error) + '</div>' : '') +
      '</div>' +
      (mine.length
        ? '<div class="obCard"><div class="obCardTitle">내 신청</div>' + mine.map(claimRowHtml).join('') + '</div>'
        : '') +
      '<div class="obCard"><div class="obCardTitle">확인 절차</div>' +
      '<ol class="obSteps"><li>카카오·구글 로그인</li><li>매장 고르기 + 사업자등록증 1장</li><li>오후 2시 운영팀 확인(영업일 기준 하루)</li><li>승인 후 혜택·영업시간·사진 수정</li></ol>' +
      '<div class="obHint">올린 사업자등록증은 매장 확인에만 쓰고, 비공개 저장소에 보관해요.</div></div>' +
      beerCardHtml()
    );
  }

  /* ───────────── ③ 매장 관리 ───────────── */
  function manageHtml(demo) {
    const s = activeStore();
    if (!s) return linkHtml();
    if (demo && !localStore(s.id)) return linkHtml();
    if (st.tab === 'hours') return hoursHtml(s, demo);
    if (st.tab === 'photos') return photosHtml(s, demo);
    if (st.tab === 'access') return accessHtml(s, demo);
    return benefitHtml(s, demo);
  }

  function demoBanner() {
    return (
      '<div class="obDemoBanner">둘러보기 체험 중이에요 · 여기서 바꾼 내용은 <b>저장되지 않습니다</b>. ' +
      '<button class="obInline" id="obDemoExit">로그인하기</button></div>'
    );
  }

  function storeRowHtml(s, demo) {
    const row = activeRow();
    return (
      '<div class="obStoreRow">' +
      '<span class="obStoreIcon" aria-hidden="true">🏪</span>' +
      '<div class="obStoreText"><em>내 매장</em><b>' + esc(s.name) + '</b>' +
      '<span>' + esc((row && row.area) || s.area || '') + (demo ? ' · 체험' : ' · ✓ 소유 확인') + '</span></div>' +
      (!demo && st.stores.length > 1 ? '<button class="obMiniBtn" id="obSwitchStore">변경</button>' : '') +
      '</div>'
    );
  }

  function statusCardHtml(s, demo) {
    const c = st.ownerCheck || {};
    const sameDay = c.owner_checked_on === todayKst();
    const cur = STATUS_OPTS.find((o) => o.key === c.owner_status);
    return (
      '<div class="obCard">' +
      '<div class="obCardTitle">오늘 영업 상태 <span class="obCardTitleHint">터치 한 번</span></div>' +
      '<p class="obCardDesc">오늘 영업 여부만 눌러 주세요. 손님 화면에 “점주 확인”으로 바로 표시돼요.</p>' +
      '<div class="obStatusRow">' +
      STATUS_OPTS.map(
        (o) =>
          '<button class="obStatus' + (sameDay && c.owner_status === o.key ? ' isOn' : '') + '" data-ostatus="' + o.key + '">' +
          '<span aria-hidden="true">' + o.emoji + '</span><b>' + o.label + '</b></button>'
      ).join('') +
      '</div>' +
      (sameDay && cur
        ? '<div class="obApplied">✓ 점주 확인 · ' + esc(cur.label) + ' <em>' + esc(c.owner_checked_on) + '</em></div>'
        : '<div class="obAppliedHint">' + (demo ? '체험 모드에서는 저장되지 않아요.' : '오늘 상태를 아직 확인하지 않았어요.') + '</div>') +
      '</div>'
    );
  }

  function benefitHtml(s, demo) {
    initBenefitForm();
    ensureDash(demo);
    const row = activeRow();
    const title = currentTitle();
    return (
      (demo ? demoBanner() : '') +
      storeRowHtml(s, demo) +
      statusCardHtml(s, demo) +
      '<div class="obCard obCard--main">' +
      '<div class="obCardTitle">오늘 손님께 줄 혜택 <span class="obCardTitleHint">터치 한 번</span></div>' +
      '<p class="obCardDesc">어렵게 생각 마세요. 하나만 골라도 손님이 바로 알아봐요.</p>' +
      '<div class="obChipGrid">' +
      CHIPS.map(
        (c) =>
          '<button class="obChip' + (st.selected === c.key ? ' isOn' : '') + '" data-chip="' + c.key + '">' +
          '<span class="obChipEmoji" aria-hidden="true">' + c.emoji + '</span>' +
          '<b>' + (c.key === 'custom' ? '직접 입력' : esc(c.title)) + '</b>' +
          '<i class="obChipCheck" aria-hidden="true">✓</i></button>'
      ).join('') +
      '</div>' +
      (st.selected === 'custom'
        ? '<input id="obCustom" class="obCustomInput" maxlength="40" placeholder="예: 웰컴 안주 1접시 (2인 이상)" value="' + esc(st.custom) + '" />'
        : '') +
      '<div class="obMiniLabel">적용 시간</div>' +
      '<div class="obTimeRow">' +
      TIMES.map((tm) => '<button class="obTime' + (st.time === tm ? ' isOn' : '') + '" data-time="' + esc(tm) + '">' + esc(tm) + '</button>').join('') +
      '</div>' +
      '<div class="obApplyHint">' + (demo ? '체험 모드예요.' : '아래 <b>내 매장에 바로 반영하기</b>를 누르면 손님 화면까지 바로 바뀌어요.') + '</div>' +
      (row && row.benefit_title && !demo
        ? '<div class="obApplied">✓ 지금 손님 화면 · ' + esc(benefitTitle(row.benefit_title)) +
          (row.benefit_note ? ' <em>' + esc(row.benefit_note) + '</em>' : '') +
          '<button id="obViewStore">손님 화면 보기 →</button></div>'
        : '') +
      '</div>' +
      '<div class="obPreview">' +
      '<div class="obPreviewLabel">손님 화면 미리보기</div>' +
      '<div class="obPreviewCard">' +
      '<div class="obPreviewTop"><b>' + esc(s.name) + '</b><span>지금 영업중</span></div>' +
      '<div class="obPreviewBenefit">🎁 ' + esc(title || '혜택을 골라 주세요') + '<em>' + esc(st.time) + '</em></div>' +
      '</div></div>' +
      pinCardHtml(demo) +
      statsCardHtml(demo) +
      couponCardHtml(s, demo) +
      beerCardHtml() +
      '<div class="obFoot">' + footNote(s, demo) + '</div>'
    );
  }

  function footNote(s, demo) {
    if (demo) return '체험 모드 · 실제로 저장되지 않아요.';
    const user = (S.backend && S.backend.user) || {};
    const email = String(user.email || '').trim();
    return '점주 전용 화면 · 수정한 내용은 매장 정보(stores)에 저장되고 손님 화면에 바로 반영돼요.<br>로그인 계정 ' + (email ? esc(email) : '소셜 계정 연결됨');
  }

  /* ───────────── ♿ 배리어프리 (이동약자 접근성) ─────────────
   * 점주가 매장 입구·이동 편의를 직접 확인해 해당 항목만 체크한다.
   * 확인되지 않은 매장은 손님 화면에 아무것도 표시되지 않는다(추측으로 채우지 않는다).
   */
  function accOf(src) {
    const a = (src && src.accessibility) || {};
    const out = {};
    ACC_ITEMS.forEach((i) => { out[i.key] = a[i.key] === true; });
    return out;
  }
  function readAccessForm() {
    const out = {};
    ACC_ITEMS.forEach((i) => { out[i.key] = !!st.access[i.key]; });
    return out;
  }
  function ensureAccess(s) {
    const id = s.id;
    if (st.accessFor === id) return;
    st.accessFor = id;
    const row = activeRow();
    const src = st.demo ? localStore(id) : (row && row.store_id === id ? row : null);
    st.access = accOf(src);
    st.accessDirty = false;
  }
  /** 이 매장의 접근성 값을 손님 화면 매장 객체에 바로 반영 */
  function applyAccessToStore(id, acc) {
    const s = localStore(id);
    if (!s) return;
    const next = {};
    ACC_ITEMS.forEach((i) => { next[i.key] = !!(acc && acc[i.key]); });
    s.accessibility = next;
  }
  function accessHtml(s, demo) {
    ensureAccess(s);
    const on = ACC_ITEMS.filter((i) => st.access[i.key]);
    return (
      (demo ? demoBanner() : '') +
      storeRowHtml(s, demo) +
      '<div class="obCard obCard--main">' +
      '<div class="obCardTitle">♿ 배리어프리 <span class="obCardTitleHint">' + (demo ? '체험' : '직접 체크') + '</span></div>' +
      '<p class="obCardDesc">우리 매장 입구·이동 편의를 직접 확인해 주세요. 해당되는 항목만 체크하시면 돼요.</p>' +
      '<div class="obAccList">' +
      ACC_ITEMS.map(
        (i) =>
          '<label class="obAccRow' + (st.access[i.key] ? ' isOn' : '') + '">' +
          '<input type="checkbox" data-acc="' + i.key + '"' + (st.access[i.key] ? ' checked' : '') + ' />' +
          '<b>' + esc(i.label) + '</b>' +
          '<i class="obAccCheck" aria-hidden="true">✓</i>' +
          '</label>'
      ).join('') +
      '</div>' +
      '<p class="obAccNudge">' + esc(ACC_NOTE) + '</p>' +
      (on.length
        ? '<div class="obAccPreview"><span class="obAccPreviewLabel">손님 화면에 이렇게 표시돼요</span>' +
          '<span class="cardAcc">♿ ' + esc(ACC_PREVIEW_BADGE) + '</span>' +
          '<span class="obAccPreviewItems">' + on.map((i) => '✓ ' + esc(i.label)).join(' · ') + '</span></div>'
        : '<div class="obAccPreview obAccPreview--none"><span class="obAccPreviewLabel">지금은 손님 화면에 표시되지 않아요</span></div>') +
      '<div class="obApplyHint" id="obAccHint">' +
      (demo ? '체험 모드예요.' : st.accessDirty ? '체크를 바꿨어요. 저장을 눌러 손님 화면에 반영하세요.' : '체크 후 저장을 누르면 손님 화면에 바로 반영돼요.') +
      '</div>' +
      '<button class="btn btn--amber" id="obSaveAcc"' + (st.accessBusy ? ' disabled' : '') + '>' +
      (st.accessBusy ? '저장 중…' : demo ? '체험 — 손님 화면에 미리보기' : '배리어프리 저장') +
      '</button>' +
      '</div>' +
      '<div class="obFoot">' + footNote(s, demo) + '</div>'
    );
  }
  function accFailText(e) {
    const m = String((e && e.message) || e);
    if (/owner_update_accessibility|Could not find the function|schema cache|does not exist/i.test(m)) {
      return '배리어프리 저장 기능이 아직 서버에 준비되지 않았어요. 잠시 후 다시 시도해 주세요.';
    }
    return failText(e);
  }
  async function saveAccessibility() {
    if (st.demo) return demoToast();
    const row = activeRow();
    if (!row) return;
    if (!st.accessDirty) {
      toast('바꾼 내용이 없어요');
      return;
    }
    st.accessBusy = true;
    render();
    const payload = readAccessForm();
    try {
      const res = await sbRpcAuth('owner_update_accessibility', { p_store_id: row.store_id, p_accessibility: payload });
      if (res && res.ok) {
        const saved = res.accessibility && typeof res.accessibility === 'object' ? res.accessibility : payload;
        row.accessibility = saved;
        applyAccessToStore(row.store_id, saved);
        st.access = accOf(row);
        st.accessDirty = false;
        refreshAll();
        if (S.selectedId) {
          const sel = storeById(S.selectedId);
          if (sel) renderDetail(sel);
        }
        toast('배리어프리를 저장했어요 · 손님 화면에 바로 반영');
      } else {
        toast(CLAIM_REASON[res && res.reason] || '저장하지 못했어요', 3000);
      }
    } catch (e) {
      toast(accFailText(e), 3600);
    } finally {
      st.accessBusy = false;
      render();
    }
  }

  /* ───────────── 우리 매장 PIN 카드 ───────────── */
  function pinCardHtml(demo) {
    const pin = st.pin == null ? '' : String(st.pin);
    const head =
      '<div class="obCardTitle">🔑 우리 매장 PIN <span class="obCardTitleHint">' +
      (demo ? '체험' : '손님 패스 확인') +
      '</span></div>';
    if (st.pinEdit) {
      return (
        '<div class="obCard obCard--pin">' +
        head +
        '<p class="obCardDesc">새 4자리 숫자를 넣고 저장을 눌러 주세요. 카운터에 적어 둔 번호도 함께 바꿔 주세요.</p>' +
        '<div class="obPinInputRow">' +
        '<input id="obPinInput" class="obPinInput" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000" value="' +
        esc(st.pinDraft) +
        '" aria-label="새 매장 PIN 4자리" />' +
        '<button class="obPinCta" id="obPinSave"' + (st.pinBusy ? ' disabled' : '') + '>' +
        (st.pinBusy ? '저장 중…' : '저장') +
        '</button>' +
        '<button class="obPinCta obPinCta--ghost" id="obPinCancel"' + (st.pinBusy ? ' disabled' : '') + '>취소</button>' +
        '</div></div>'
      );
    }
    const digits = pin
      ? pin
          .split('')
          .map((d) => '<b>' + esc(d) + '</b>')
          .join('')
      : '<b>·</b><b>·</b><b>·</b><b>·</b>';
    return (
      '<div class="obCard obCard--pin">' +
      head +
      '<div class="obPinBig" aria-label="현재 매장 PIN ' + esc(pin || '불러오는 중') + '">' + digits + '</div>' +
      '<div class="obPinFoot">' +
      '<button class="obMiniBtn" id="obPinEdit"' + (pin ? '' : ' hidden') + '>PIN 변경</button>' +
      '<span class="obPinFootText">카운터에 이 번호를 적어 두면 손님이 낮술패스를 쓸 때 3초면 확인돼요</span>' +
      '</div>' +
      (st.pinDefault && pin ? '<div class="obPinWarn">아직 기본 PIN(1234)이에요. 우리 매장만의 번호로 바꿔 주세요.</div>' : '') +
      (st.dashError ? '<div class="obCouponMsg isErr">' + esc(st.dashError) + '</div>' : '') +
      '</div>'
    );
  }

  /* ───────────── 오늘 발급·방문 집계 카드(비식별) ───────────── */
  function statsCardHtml(demo) {
    const s = st.stats;
    const n = (v) => (v == null ? '—' : String(v));
    const foot = s
      ? '누적 발급 ' +
        n(s.totalIssued) +
        '건 · ' +
        (demo ? '체험 모드(이 기기의 데모 패스 기준)' : '오늘 ' + esc(s.today || todayKst()) + ' 기준')
      : st.dashBusy
      ? '집계를 불러오는 중이에요…'
      : st.dashError
      ? ''
      : '집계를 불러오는 중이에요…';
    return (
      '<div class="obCard">' +
      '<div class="obCardTitle">📊 오늘 낮술패스 <span class="obCardTitleHint">비식별 집계</span></div>' +
      '<div class="obStatGrid">' +
      '<div class="obStat"><b>' +
      n(s && s.todayIssued) +
      '</b><span>오늘 발급</span></div>' +
      '<div class="obStat obStat--key"><b>' +
      n(s && s.todayUsed) +
      '</b><span>오늘 사용(방문)</span></div>' +
      '<div class="obStat"><b>' +
      n(s && s.totalUsed) +
      '</b><span>누적 사용</span></div>' +
      '</div>' +
      (foot ? '<div class="obStatFoot">' + foot + '</div>' : '') +
      '<p class="obCardDesc">손님 이름·연락처는 보이지 않아요. 몇 명이 받고 몇 번 왔는지만 숫자로 보여요.</p>' +
      '</div>'
    );
  }

  function couponCardHtml(s, demo) {
    return (
      '<div class="obCard">' +
      '<div class="obCardTitle">🎟️ 쿠폰 사용 처리</div>' +
      '<p class="obCardDesc">손님이 보여준 쿠폰 번호를 넣으면 사용 완료로 기록돼요.' + (demo ? '' : ' 내 매장 쿠폰은 PIN 없이 처리됩니다.') + '</p>' +
      '<div class="obCouponRow">' +
      '<input id="obCode" placeholder="OW2-XXXXXX" maxlength="12" autocapitalize="characters" autocomplete="off" aria-label="쿠폰 번호" />' +
      (demo ? '<input id="obCouponPin" class="obCouponPin" inputmode="numeric" maxlength="4" placeholder="PIN" autocomplete="off" aria-label="쿠폰 PIN" />' : '') +
      '</div>' +
      '<button class="btn btn--primary obCouponBtn" id="obRedeem">사용 처리</button>' +
      '<div id="obCouponMsg" class="obCouponMsg" role="status" aria-live="polite"></div>' +
      '</div>'
    );
  }

  function beerCardHtml() {
    return (
      '<a class="beerJoin obBeer" href="' + BEERSTACKS + '" target="_blank" rel="noopener">' +
      '<span class="beerJoinBadge" aria-hidden="true">🍺</span>' +
      '<span class="beerJoinText"><b>비어스택스(BEERSTACKS) 무료 가입</b>' +
      '<em>사업자등록증 하나로 주류를 도매가에 직발주 · 오후 2시와 같은 사업자로 바로 연동</em></span>' +
      '<span class="beerJoinChev" aria-hidden="true">↗</span></a>'
    );
  }

  /* ───────────── 영업시간 ───────────── */
  function pad2(v) {
    return String(v).padStart(2, '0');
  }
  function minutesToHHMM(m) {
    if (m == null || isNaN(m)) return '';
    return pad2(Math.floor((m % 1440) / 60)) + ':' + pad2(m % 60);
  }
  function hoursFromStore(s) {
    const out = {};
    if (s && s.hoursJson) {
      HOURS_DAY.forEach((d) => {
        const v = s.hoursJson[d.k] || { closed: true };
        out[d.k] = v.closed
          ? { closed: true, open: '12:00', close: '22:00', break_start: '', break_end: '' }
          : {
              closed: false,
              open: v.open || '12:00',
              close: v.close || '22:00',
              break_start: v.break_start || '',
              break_end: v.break_end || '',
            };
      });
      return out;
    }
    HOURS_DAY.forEach((d) => {
      const idx = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 0 }[d.k];
      const raw = (s && dayHours(s, idx)) || '';
      const m = /(\d{1,2}:\d{2})\s*[~\-–]\s*(\d{1,2}:\d{2})/.exec(raw);
      const closed = !raw || /휴무/.test(raw) || !m;
      const brk = closed ? null : breakFor(s, idx);
      out[d.k] = {
        closed: closed,
        open: closed ? '12:00' : m[1].padStart(5, '0'),
        close: closed ? '22:00' : m[2].padStart(5, '0'),
        break_start: brk ? minutesToHHMM(brk.open) : '',
        break_end: brk ? minutesToHHMM(brk.close) : '',
      };
    });
    return out;
  }
  function ensureHours(s) {
    const key = s ? s.id : null;
    if (st.hoursFor !== key || !st.hours) {
      st.hours = hoursFromStore(s);
      st.hoursFor = key;
      st.hoursDirty = false;
    }
    return st.hours;
  }

  function hoursHtml(s, demo) {
    const h = ensureHours(s);
    return (
      (demo ? demoBanner() : '') +
      storeRowHtml(s, demo) +
      '<div class="obCard obCard--main">' +
      '<div class="obCardTitle">요일별 영업시간 <span class="obCardTitleHint">저장하면 손님 화면에 바로</span></div>' +
      '<p class="obCardDesc">요일마다 영업·휴무와 브레이크타임을 정할 수 있어요. 지금 영업중 표시도 이 시간으로 계산돼요.</p>' +
      '<div class="obQuickRow">' +
      '<button class="obQuick" data-quick="mon-thu">월~목 같게</button>' +
      '<button class="obQuick" data-quick="fri-sun">금~일 같게</button>' +
      '<button class="obQuick" data-quick="all">매일 같게</button>' +
      '</div>' +
      '<div class="obHourList">' +
      HOURS_DAY.map((d) => {
        const v = h[d.k];
        return (
          '<div class="obHourRow' + (v.closed ? ' isClosed' : '') + '" data-day="' + d.k + '">' +
          '<div class="obHourTop">' +
          '<b class="obHourDay">' + d.ko + '</b>' +
          '<button class="obHourToggle" data-toggle="' + d.k + '" aria-pressed="' + (v.closed ? 'false' : 'true') + '">' +
          (v.closed ? '휴무' : '영업') + '</button>' +
          '<div class="obHourTime">' +
          '<input type="time" data-open="' + d.k + '" value="' + esc(v.open) + '" aria-label="' + d.ko + '요일 오픈" />' +
          '<span>~</span>' +
          '<input type="time" data-close="' + d.k + '" value="' + esc(v.close) + '" aria-label="' + d.ko + '요일 마감" />' +
          '</div>' +
          '</div>' +
          '<div class="obHourBreak">' +
          '<label class="obCheck"><input type="checkbox" data-break-on="' + d.k + '"' + (v.break_start && v.break_end ? ' checked' : '') + ' /> 브레이크</label>' +
          '<input type="time" data-bs="' + d.k + '" value="' + esc(v.break_start || '15:00') + '" aria-label="' + d.ko + '요일 브레이크 시작"' + (v.break_start && v.break_end ? '' : ' disabled') + ' />' +
          '<span>~</span>' +
          '<input type="time" data-be="' + d.k + '" value="' + esc(v.break_end || '17:00') + '" aria-label="' + d.ko + '요일 브레이크 끝"' + (v.break_start && v.break_end ? '' : ' disabled') + ' />' +
          '</div>' +
          '</div>'
        );
      }).join('') +
      '</div>' +
      '<div class="obApplyHint" id="obHoursHint">' + (demo ? '체험 모드예요.' : '고친 뒤 아래 저장을 눌러 주세요.') + '</div>' +
      '<button class="btn btn--amber" id="obSaveHours">영업시간 저장</button>' +
      '</div>' +
      '<div class="obFoot">' + footNote(s, demo) + '</div>'
    );
  }

  /* ───────────── 사진 ───────────── */
  function photosHtml(s, demo) {
    const row = activeRow();
    const paths = (!demo && row && Array.isArray(row.photos) ? row.photos : st.photos) || [];
    const urls = paths.map((p) => photoUrl(p, CONFIG.SUPABASE_URL));
    let slots = '';
    for (let i = 0; i < MAX_PHOTOS; i++) {
      if (urls[i]) {
        slots +=
          '<div class="obPhotoSlot has">' +
          '<img src="' + esc(urls[i]) + '" alt="' + esc(s.name) + ' 사진 ' + (i + 1) + '" />' +
          (i === 0 ? '<span class="obPhotoMain">대표</span>' : '') +
          (demo ? '' : '<button class="obPhotoDel" data-del-photo="' + esc(paths[i]) + '" aria-label="사진 삭제">✕</button>') +
          '</div>';
      } else {
        slots +=
          (demo ? '<div class="obPhotoSlot empty"><span>사진 ' + (i + 1) + '</span></div>' :
          '<label class="obPhotoSlot empty" for="obPhotoFile' + (i + 1) + '"><span aria-hidden="true">＋</span><em>사진 추가</em>' +
            '<input type="file" id="obPhotoFile' + (i + 1) + '" data-photo-input="' + (i + 1) + '" accept="image/*" hidden /></label>');
      }
    }
    return (
      (demo ? demoBanner() : '') +
      storeRowHtml(s, demo) +
      '<div class="obCard obCard--main">' +
      '<div class="obCardTitle">매장 사진 <span class="obCardTitleHint">최대 3장</span></div>' +
      '<p class="obCardDesc">가게 안·간판·대표 메뉴 사진을 올려 주세요. 첫 번째 사진이 지도 카드의 대표 사진이 돼요.</p>' +
      '<div class="obPhotoGrid">' + slots + '</div>' +
      '<div class="obApplyHint">' + (st.photoBusy ? '사진을 올리는 중이에요…' : demo ? '체험 모드에서는 올릴 수 없어요.' : 'JPG·PNG · 장당 최대 8MB (큰 사진은 자동으로 줄여 올려요)') + '</div>' +
      '</div>' +
      '<div class="obFoot">' + footNote(s, demo) + '</div>'
    );
  }

  /* ───────────── 오늘 영업 상태 ───────────── */
  function todayKst() {
    return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  }
  async function loadOwnerCheck(id) {
    if (!sbOn() || !id) return;
    try {
      const r = await fetch(sbBase() + '/rest/v1/rpc/store_status', {
        method: 'POST',
        headers: { apikey: CONFIG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_store_ids: [id] }),
      });
      const rows = await r.json();
      st.ownerCheck = (rows && rows[0]) || null;
    } catch (e) {
      st.ownerCheck = null;
    }
  }
  async function setOwnerStatus(key) {
    if (st.demo) return demoToast();
    const row = activeRow();
    if (!row) return;
    try {
      const res = await sbRpcAuth('owner_set_status', { p_store_id: row.store_id, p_status: key, p_note: null });
      if (res && res.ok) {
        await loadOwnerCheck(row.store_id);
        toast('오늘 영업 상태를 반영했어요');
        render();
      } else {
        toast(CLAIM_REASON[res && res.reason] || '반영하지 못했어요', 3000);
      }
    } catch (e) {
      toast(failText(e), 3200);
    }
  }

  /* ───────────── 혜택 저장 ───────────── */
  function paintBar() {
    const title = currentTitle() || '혜택을 골라 주세요';
    const row = activeRow();
    const el = $('#ownerBarTitle');
    if (el) el.textContent = '🎁 ' + title;
    const sub = $('#ownerBarSub');
    if (sub) sub.textContent = (row && row.benefit_title === title ? '지금 손님 화면에 표시 중 · ' : '') + st.time;
    const btn = $('#ownerBarBtn');
    if (btn) {
      const same = !!(row && row.benefit_title === title);
      btn.textContent = same ? '✓ 반영됨 · 다시 저장' : '내 매장에 바로 반영하기';
      btn.classList.toggle('isApplied', same);
      btn.onclick = () => applyBenefit();
    }
  }

  async function applyBenefit() {
    if (st.demo) return demoToast();
    const row = activeRow();
    if (!row) return;
    const title = currentTitle();
    if (!title) {
      toast('직접 입력할 혜택을 한 줄로 적어 주세요');
      const inp = $('#obCustom');
      if (inp) inp.focus();
      return;
    }
    try {
      const res = await sbRpcAuth('owner_set_benefit', { p_store_id: row.store_id, p_title: title, p_note: st.time + ' 적용' });
      if (res && res.ok) {
        row.benefit_title = res.title;
        row.benefit_note = res.note;
        const s = localStore(row.store_id);
        if (s) s.passBenefit = { title: res.title, note: res.note || '' };
        st.benefits[row.store_id] = { title: res.title, time: st.time, updatedAt: new Date().toISOString() };
        saveLocal();
        refreshAll();
        if (S.selectedId) {
          const sel = storeById(S.selectedId);
          if (sel) renderDetail(sel);
        }
        toast('반영 완료! 손님 화면 카드에 혜택이 보여요');
        render();
      } else {
        toast(CLAIM_REASON[res && res.reason] || '반영하지 못했어요', 3000);
      }
    } catch (e) {
      toast(failText(e), 3200);
    }
  }

  /* ───────────── 영업시간 저장 ───────────── */
  function readHoursForm() {
    const out = {};
    HOURS_DAY.forEach((d) => {
      const cur = st.hours[d.k];
      out[d.k] = cur.closed
        ? { closed: true }
        : {
            closed: false,
            open: cur.open,
            close: cur.close,
            break_start: cur.break_start || '',
            break_end: cur.break_end || '',
          };
    });
    return out;
  }

  async function saveHours() {
    if (st.demo) return demoToast();
    const row = activeRow();
    if (!row) return;
    const payload = readHoursForm();
    for (const d of HOURS_DAY) {
      const v = payload[d.k];
      if (!v.closed && !v.open) {
        toast(d.ko + '요일 오픈 시간을 넣어 주세요');
        return;
      }
      if (!v.closed && !v.close) {
        toast(d.ko + '요일 마감 시간을 넣어 주세요');
        return;
      }
      if (v.break_start && v.break_end && v.break_start >= v.break_end) {
        toast(d.ko + '요일 브레이크 시간을 확인해 주세요');
        return;
      }
    }
    const btn = $('#obSaveHours');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '저장 중…';
    }
    try {
      const res = await sbRpcAuth('owner_update_hours', { p_store_id: row.store_id, p_hours: payload });
      if (res && res.ok) {
        row.hours_json = res.hours;
        const s = localStore(row.store_id);
        if (s) applyHoursToStore(s, res.hours);
        const prev = st.hours;
        st.hours = hoursFromStore({ id: row.store_id, hoursJson: res.hours });
        // 휴무로 바꾼 요일도 원래 시간을 기억해 둔다(다시 영업으로 돌릴 때 그대로)
        Object.keys(st.hours).forEach((k) => {
          if (st.hours[k].closed && prev && prev[k] && !prev[k].closed) {
            st.hours[k].open = prev[k].open;
            st.hours[k].close = prev[k].close;
          }
        });
        st.hoursDirty = false;
        refreshAll();
        if (S.selectedId) {
          const sel = storeById(S.selectedId);
          if (sel) renderDetail(sel);
        }
        toast('영업시간을 저장했어요 · 손님 화면에 바로 반영');
        render();
      } else {
        toast(CLAIM_REASON[res && res.reason] || '저장하지 못했어요', 3000);
      }
    } catch (e) {
      toast(failText(e), 3200);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '영업시간 저장';
      }
    }
  }

  /* ───────────── 사진 업로드 ───────────── */
  async function addPhoto(file) {
    if (st.demo) return demoToast();
    const row = activeRow();
    if (!row) return;
    const have = (Array.isArray(row.photos) ? row.photos : []).length;
    if (have >= MAX_PHOTOS) {
      toast('사진은 최대 3장까지 올릴 수 있어요', 3000);
      return;
    }
    st.photoBusy = true;
    render();
    try {
      const small = await shrink(file);
      const path = await uploadObject('store-photos', small, 'store' + row.store_id);
      const res = await sbRpcAuth('owner_add_photo', { p_store_id: row.store_id, p_path: path });
      if (res && res.ok) {
        row.photos = res.photos || [];
        const s = localStore(row.store_id);
        if (s) s.photos = row.photos.map((p) => photoUrl(p, CONFIG.SUPABASE_URL));
        refreshAll();
        toast('사진을 올렸어요');
      } else {
        toast(CLAIM_REASON[res && res.reason] || '사진을 올리지 못했어요', 3200);
      }
    } catch (e) {
      toast(failText(e), 3600);
    } finally {
      st.photoBusy = false;
      render();
    }
  }

  async function removePhoto(path) {
    if (st.demo) return demoToast();
    const row = activeRow();
    if (!row || !path) return;
    st.photoBusy = true;
    render();
    try {
      const res = await sbRpcAuth('owner_remove_photo', { p_store_id: row.store_id, p_path: path });
      if (res && res.ok) {
        row.photos = res.photos || [];
        const s = localStore(row.store_id);
        if (s) s.photos = row.photos.map((p) => photoUrl(p, CONFIG.SUPABASE_URL));
        refreshAll();
        toast('사진을 지웠어요');
      } else {
        toast('사진을 지우지 못했어요', 3000);
      }
    } catch (e) {
      toast(failText(e), 3200);
    } finally {
      st.photoBusy = false;
      render();
    }
  }

  /* ───────────── 쿠폰 사용 ───────────── */
  async function redeemCoupon() {
    const row = activeRow();
    const code = ($('#obCode').value || '').trim().toUpperCase();
    const msg = $('#obCouponMsg');
    if (!row) {
      toast('내 매장을 먼저 연결해 주세요');
      return;
    }
    if (!/^OW2-[A-Z0-9]{4,8}$/.test(code)) {
      msg.className = 'obCouponMsg isErr';
      msg.textContent = '쿠폰 번호를 확인해 주세요 (예: OW2-ABC123)';
      return;
    }
    if (st.demo) return demoToast();
    msg.className = 'obCouponMsg';
    msg.textContent = '확인 중…';
    try {
      const res = await sbRpcAuth('owner_redeem_coupon', { p_code: code });
      if (res && res.ok) {
        const c = res.coupon || {};
        msg.className = 'obCouponMsg isOk';
        msg.innerHTML = '✓ 사용 처리 완료 · <b>' + esc(res.store_name || '') + '</b><br>' + esc(benefitTitle(c.benefit_title || ''));
        const el = $('#obCode');
        if (el) el.value = '';
      } else {
        msg.className = 'obCouponMsg isErr';
        msg.textContent = REASON[res && res.reason] || '사용 처리하지 못했어요';
      }
    } catch (e) {
      msg.className = 'obCouponMsg isErr';
      msg.textContent = failText(e);
    }
  }

  /* ───────────── 화면 이벤트 ───────────── */
  function demoToast() {
    toast('체험 모드예요. 실제로 저장되지 않아요.', 2600);
  }
  function failText(e) {
    const m = String((e && e.message) || e);
    if (m === 'login_required' || /permission denied|JWT/i.test(m)) return '로그인이 풀렸어요. 다시 로그인해 주세요';
    if (CLAIM_REASON[m]) return CLAIM_REASON[m];
    return '처리하지 못했어요 · ' + m;
  }

  /** 점주 신청 접수 직후 운영팀(hoyoul@dinegroup.net) 승인 요청 메일 발송을 Edge Function 에 맡긴다.
      실패해도 신청 자체는 이미 접수된 상태라 화면 흐름은 막지 않는다. */
  async function notifyOwnerApproval(claimId, beerJoin) {
    if (!claimId) return;
    try {
      const base = String(CONFIG.OWNER_APPROVAL_URL || '').trim().replace(/\/+$/, '');
      if (!base) return;
      const t = await accessToken();
      const headers = { 'Content-Type': 'application/json', apikey: CONFIG.SUPABASE_ANON_KEY };
      if (t) headers.Authorization = 'Bearer ' + t;
      await fetch(base + '/notify', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          application_id: claimId,
          beerstacks_signup: !!beerJoin,
          note: beerJoin ? BEER_CONSENT_NOTE : '',
        }),
      });
    } catch (e) {}
  }

  function bindView() {
    // 로그인 / 체험
    $$('#ownerBody [data-prov]').forEach((b) => {
      b.onclick = () => startLogin(b.getAttribute('data-prov'));
    });
    const demoStart = $('#obDemoStart');
    if (demoStart)
      demoStart.onclick = () => {
        closeModal && closeModal();
        openCenter({ tab: 'benefit', demo: true });
      };
    const demoExit = $('#obDemoExit');
    if (demoExit) demoExit.onclick = () => { st.demo = false; st.storeId = null; st.tab = 'link'; render(); };
    const goLogin = $('#obGoLogin');
    if (goLogin) goLogin.onclick = () => startLogin('kakao');

    // 매장 연결
    const find = $('#obFindStore');
    if (find) find.onclick = openStorePicker;
    const nw = $('#obNewStore');
    if (nw) nw.onclick = () => openNewStoreForm();

    // 혜택
    $$('#ownerBody [data-chip]').forEach((b) => {
      b.onclick = () => {
        st.selected = b.getAttribute('data-chip');
        if (st.selected === 'discount') st.time = '14:00~17:00';
        render();
      };
    });
    const custom = $('#obCustom');
    if (custom)
      custom.oninput = () => {
        st.custom = custom.value;
        paintBar();
      };
    $$('#ownerBody [data-time]').forEach((b) => {
      b.onclick = () => {
        st.time = b.getAttribute('data-time');
        $$('#ownerBody [data-time]').forEach((x) => x.classList.toggle('isOn', x === b));
        paintBar();
      };
    });
    $$('#ownerBody [data-ostatus]').forEach((b) => {
      b.onclick = () => setOwnerStatus(b.getAttribute('data-ostatus'));
    });
    const view = $('#obViewStore');
    if (view)
      view.onclick = () => {
        const s = activeStore();
        if (s) openDetail(s.id);
      };
    const sw = $('#obSwitchStore');
    if (sw) sw.onclick = openSwitchStore;
    const redeem = $('#obRedeem');
    if (redeem) redeem.onclick = redeemCoupon;

    // 우리 매장 PIN
    const pinEdit = $('#obPinEdit');
    if (pinEdit)
      pinEdit.onclick = () => {
        st.pinEdit = true;
        st.pinDraft = '';
        render();
        const i = $('#obPinInput');
        if (i) i.focus();
      };
    const pinInput = $('#obPinInput');
    if (pinInput) {
      pinInput.oninput = () => {
        pinInput.value = pinInput.value.replace(/\D/g, '').slice(0, 4);
        st.pinDraft = pinInput.value;
      };
      pinInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          savePin();
        }
      };
    }
    const pinSave = $('#obPinSave');
    if (pinSave) pinSave.onclick = () => savePin();
    const pinCancel = $('#obPinCancel');
    if (pinCancel)
      pinCancel.onclick = () => {
        st.pinEdit = false;
        st.pinDraft = '';
        render();
      };
    const code = $('#obCode');
    if (code) code.oninput = () => { code.value = code.value.toUpperCase(); };

    // 영업시간
    $$('#ownerBody [data-toggle]').forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute('data-toggle');
        const v = st.hours[k];
        v.closed = !v.closed;
        st.hoursDirty = true;
        render();
      };
    });
    $$('#ownerBody [data-open]').forEach((inp) => {
      inp.onchange = () => {
        st.hours[inp.getAttribute('data-open')].open = inp.value;
        st.hoursDirty = true;
      };
    });
    $$('#ownerBody [data-close]').forEach((inp) => {
      inp.onchange = () => {
        st.hours[inp.getAttribute('data-close')].close = inp.value;
        st.hoursDirty = true;
      };
    });
    $$('#ownerBody [data-break-on]').forEach((cb) => {
      cb.onchange = () => {
        const k = cb.getAttribute('data-break-on');
        const v = st.hours[k];
        if (cb.checked) {
          if (!v.break_start) v.break_start = '15:00';
          if (!v.break_end) v.break_end = '17:00';
        } else {
          v.break_start = '';
          v.break_end = '';
        }
        st.hoursDirty = true;
        render();
      };
    });
    $$('#ownerBody [data-bs]').forEach((inp) => {
      inp.onchange = () => {
        st.hours[inp.getAttribute('data-bs')].break_start = inp.value;
        st.hoursDirty = true;
      };
    });
    $$('#ownerBody [data-be]').forEach((inp) => {
      inp.onchange = () => {
        st.hours[inp.getAttribute('data-be')].break_end = inp.value;
        st.hoursDirty = true;
      };
    });
    $$('#ownerBody [data-quick]').forEach((b) => {
      b.onclick = () => {
        const mode = b.getAttribute('data-quick');
        const src = st.hours.mon;
        const targets = mode === 'mon-thu' ? ['mon', 'tue', 'wed', 'thu'] : mode === 'fri-sun' ? ['fri', 'sat', 'sun'] : HOURS_DAY.map((d) => d.k);
        targets.forEach((k) => {
          st.hours[k] = Object.assign({}, src);
        });
        st.hoursDirty = true;
        toast(mode === 'all' ? '월요일 시간을 매일로 복사했어요' : mode === 'mon-thu' ? '월요일 시간을 월~목에 복사했어요' : '월요일 시간을 금~일에 복사했어요');
        render();
      };
    });
    const saveH = $('#obSaveHours');
    if (saveH) saveH.onclick = saveHours;

    // ♿ 배리어프리 — 항목별 체크. 체험 모드에서는 바로 손님 화면 매장에 반영해 미리 보여준다.
    $$('#ownerBody [data-acc]').forEach((cb) => {
      cb.onchange = () => {
        const k = cb.getAttribute('data-acc');
        st.access[k] = cb.checked;
        st.accessDirty = true;
        if (st.demo) {
          const s = activeStore();
          if (s) {
            applyAccessToStore(s.id, st.access);
            refreshAll();
            if (S.selectedId) {
              const sel = storeById(S.selectedId);
              if (sel) renderDetail(sel);
            }
          }
        }
        render();
      };
    });
    const saveAcc = $('#obSaveAcc');
    if (saveAcc) saveAcc.onclick = saveAccessibility;

    // 사진 — 빈 슬롯마다 고유 id(obPhotoFile1~3)라 각각 파일을 고를 수 있다
    $$('#ownerBody [data-photo-input]').forEach((inp) => {
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (f) addPhoto(f);
      };
    });
    $$('#ownerBody [data-del-photo]').forEach((b) => {
      b.onclick = () => {
        const p = b.getAttribute('data-del-photo');
        if (window.confirm('이 사진을 지울까요?')) removePhoto(p);
      };
    });
  }

  /* ───────────── 로그인 ───────────── */
  function startLogin(provider) {
    if (!S.backend || S.backend.mode !== 'supabase') {
      toast('지금은 실서버가 연결되지 않아 로그인할 수 없어요', 3000);
      return;
    }
    try {
      sessionStorage.setItem(AUTH_NEXT_KEY, 'owner');
    } catch (e) {}
    try {
      S.backend.signIn(provider, 'owner');
    } catch (e) {
      toast('로그인을 시작하지 못했어요 · ' + ((e && e.message) || e), 3200);
    }
  }

  /** 로그인하고 돌아왔을 때 사장님 센터를 다시 열어 준다 */
  function resumeAfterLogin() {
    let next = null;
    try {
      next = sessionStorage.getItem(AUTH_NEXT_KEY);
      sessionStorage.removeItem(AUTH_NEXT_KEY);
    } catch (e) {}
    if (next !== 'owner' || !S.backend || !S.backend.user) return false;
    setTimeout(() => {
      openCenter({ tab: 'link' });
      setTimeout(() => {
        if (st.stores.length) {
          st.tab = 'benefit';
          render();
        }
      }, 900);
    }, 420);
    return true;
  }

  /* ───────────── 매장 고르기 · 신청 ───────────── */
  function openStorePicker() {
    openModal(
      '<h2 class="modalTitle">내 매장 찾기</h2>' +
        '<p class="modalDesc">오후 2시에 등록된 매장 중 우리 가게를 골라 주세요.</p>' +
        '<input id="obPickQ" class="obSearch" placeholder="매장명 · 주소로 찾기" autocomplete="off" />' +
        '<div id="obPickList" class="obStoreList"></div>' +
        '<button class="btn btn--ghostLine" id="obPickNew">찾는 매장이 없어요 · 새 매장 등록 신청</button>' +
        '<button class="obTextBtn modalClose" id="obPickCancel">닫기</button>'
    );
    const paint = () => {
      const q = ($('#obPickQ').value || '').trim().toLowerCase();
      const list = S.stores
        .filter((s) => !q || (s.name || '').toLowerCase().includes(q) || (s.area || '').toLowerCase().includes(q) || (s.address || '').toLowerCase().includes(q))
        .slice(0, 40);
      $('#obPickList').innerHTML = list.length
        ? list
            .map(
              (s) =>
                '<button class="obStoreItem" data-pick="' + s.id + '"><b>' + esc(s.name) + '</b><span>' +
                esc((s.area || '') + (s.address ? ' · ' + s.address : '')) + '</span></button>'
            )
            .join('')
        : '<div class="obStoreEmpty">찾는 매장이 없어요. 아래 「새 매장 등록 신청」으로 알려 주세요.</div>';
      $$('#obPickList [data-pick]').forEach((b) => {
        b.onclick = () => {
          const s = S.stores.find((x) => x.id === +b.getAttribute('data-pick'));
          if (s) openClaimForm(s);
        };
      });
    };
    paint();
    $('#obPickQ').oninput = paint;
    $('#obPickNew').onclick = () => openNewStoreForm();
    $('#obPickCancel').onclick = closeModal;
  }

  function licenseFieldHtml() {
    return (
      '<label class="obFileDrop" for="obLicenseFile">' +
      '<input type="file" id="obLicenseFile" accept="image/*,.pdf" hidden />' +
      '<span aria-hidden="true">📄</span><b>사업자등록증 사진 또는 PDF</b>' +
      '<em id="obLicenseName">눌러서 올리기 · 매장 확인용으로만 써요</em>' +
      '</label>'
    );
  }
  const BEER_CONSENT_NOTE = '비어스택스(BEERSTACKS) 동시 가입 신청 포함 (사업자등록증 정보 연계 동의)';
  function beerConsentHtml() {
    return (
      '<label class="obBeerConsent" for="obBeerJoin">' +
      '<input type="checkbox" id="obBeerJoin" />' +
      '<span class="obBeerConsentText">' +
      '<b>[선택] 비어스택스(BEERSTACKS) 도매 직발주 무료 동시 가입 및 사업자 정보 연계 동의</b>' +
      '<em>선택 항목에 동의하지 않으셔도 오후 2시 입점 및 서비스 이용에는 어떠한 제한이나 불이익도 없습니다. ' +
      '오후 2시와 비어스택스는 모두 다인그룹 주식회사가 운영하는 서비스입니다. ' +
      '제출한 사업자등록증 정보(상호·사업자등록번호·대표자명·사업장 소재지·업태·종목·담당자 연락처·이메일·사업자등록증 사본)는 ' +
      '비어스택스(B2B 주류 직발주 플랫폼) 회원가입 심사·계정 연동 및 이용 안내 목적으로만 이용되며, ' +
      '비어스택스 회원 탈퇴 또는 연계 동의 철회 시까지 보유합니다(관계 법령에 따라 보존할 필요가 있는 경우 해당 기간). ' +
      '동의는 언제든 hoyoul@dinegroup.net 으로 철회할 수 있습니다.</em>' +
      '</span>' +
      '</label>'
    );
  }
  function bindLicenseName() {
    const f = $('#obLicenseFile');
    if (!f) return;
    f.onchange = () => {
      const file = f.files && f.files[0];
      const el = $('#obLicenseName');
      if (el) el.textContent = file ? file.name : '눌러서 올리기 · 매장 확인용으로만 써요';
    };
  }

  function openClaimForm(store) {
    openModal(
      '<h2 class="modalTitle">매장 소유 확인 신청</h2>' +
        '<p class="modalDesc"><b>' + esc(store.name) + '</b> · ' + esc(store.address || store.area || '') + '<br>사업자등록증 1장이면 확인 후 바로 수정할 수 있어요.</p>' +
        '<div class="field"><label for="obClaimBizNo">사업자등록번호</label><input id="obClaimBizNo" inputmode="numeric" placeholder="123-45-67890" autocomplete="off" /></div>' +
        '<div class="field"><label for="obClaimName">대표자명</label><input id="obClaimName" placeholder="홍길동" autocomplete="name" /></div>' +
        '<div class="field"><label for="obClaimPhone">연락처</label><input id="obClaimPhone" inputmode="tel" placeholder="010-0000-0000" autocomplete="tel" /></div>' +
        licenseFieldHtml() +
        beerConsentHtml() +
        '<div class="modalActions"><button class="btn btn--ghostLine" id="obClaimCancel">취소</button>' +
        '<button class="btn btn--amber" id="obClaimGo">소유 확인 신청</button></div>' +
        '<div class="loginNote">올린 서류는 매장 확인 목적으로만 쓰고 비공개 저장소에 보관해요.</div>'
    );
    bindLicenseName();
    $('#obClaimCancel').onclick = closeModal;
    $('#obClaimGo').onclick = () => submitClaim(store);
  }

  async function submitClaim(store) {
    const bizNo = ($('#obClaimBizNo').value || '').replace(/\D/g, '');
    const name = ($('#obClaimName').value || '').trim();
    const phone = ($('#obClaimPhone').value || '').trim();
    const file = ($('#obLicenseFile').files || [])[0];
    const beerJoin = !!($('#obBeerJoin') && $('#obBeerJoin').checked);
    if (bizNo.length !== 10) {
      toast('사업자등록번호 10자리를 입력해 주세요');
      $('#obClaimBizNo').focus();
      return;
    }
    if (!file) {
      toast('사업자등록증 사진 1장을 올려 주세요');
      return;
    }
    const btn = $('#obClaimGo');
    btn.disabled = true;
    btn.textContent = '신청 중…';
    try {
      const path = await uploadObject('business-licenses', file, 'license');
      const res = await sbRpcAuth('owner_claim_store', {
        p_store_id: store.id,
        p_owner_name: name,
        p_business_number: bizNo.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3'),
        p_phone: phone,
        p_license_path: path,
        p_note: beerJoin ? BEER_CONSENT_NOTE : null,
      });
      if (res && (res.ok || res.reason === 'pending')) {
        if (res.ok && res.reason !== 'pending') notifyOwnerApproval(res.claim_id, beerJoin);
        closeModal();
        st.tab = 'link';
        toast('소유 확인을 신청했어요. 확인되면 알려드릴게요', 3200);
        await refresh();
      } else {
        toast(CLAIM_REASON[res && res.reason] || '신청하지 못했어요', 3400);
      }
    } catch (e) {
      toast(failText(e), 3600);
    } finally {
      btn.disabled = false;
      btn.textContent = '소유 확인 신청';
    }
  }

  function openNewStoreForm() {
    openModal(
      '<h2 class="modalTitle">새 매장 등록 신청</h2>' +
        '<p class="modalDesc">오후 2시에 아직 없는 매장이에요. 확인 후 지도에 등록해 드리고, 등록되면 내 매장으로 연결해요.</p>' +
        '<div class="field"><label for="obNewName">상호명</label><input id="obNewName" placeholder="예: 성수 골목집" autocomplete="organization" /></div>' +
        '<div class="field"><label for="obNewAddr">주소</label><input id="obNewAddr" placeholder="서울 성동구 ..." autocomplete="street-address" /></div>' +
        '<div class="field"><label for="obNewBizNo">사업자등록번호</label><input id="obNewBizNo" inputmode="numeric" placeholder="123-45-67890" /></div>' +
        '<div class="field"><label for="obNewOwner">대표자명</label><input id="obNewOwner" placeholder="홍길동" /></div>' +
        '<div class="field"><label for="obNewPhone">연락처</label><input id="obNewPhone" inputmode="tel" placeholder="010-0000-0000" /></div>' +
        licenseFieldHtml() +
        beerConsentHtml() +
        '<div class="modalActions"><button class="btn btn--ghostLine" id="obNewCancel">취소</button>' +
        '<button class="btn btn--amber" id="obNewGo">등록 신청</button></div>'
    );
    bindLicenseName();
    $('#obNewCancel').onclick = closeModal;
    $('#obNewGo').onclick = submitNewStore;
  }

  async function submitNewStore() {
    const name = ($('#obNewName').value || '').trim();
    const address = ($('#obNewAddr').value || '').trim();
    const bizNo = ($('#obNewBizNo').value || '').replace(/\D/g, '');
    const owner = ($('#obNewOwner').value || '').trim();
    const phone = ($('#obNewPhone').value || '').trim();
    const file = ($('#obLicenseFile').files || [])[0];
    const beerJoin = !!($('#obBeerJoin') && $('#obBeerJoin').checked);
    if (!name) { toast('상호명을 입력해 주세요'); $('#obNewName').focus(); return; }
    if (!address) { toast('주소를 입력해 주세요'); $('#obNewAddr').focus(); return; }
    if (!file) { toast('사업자등록증 사진 1장을 올려 주세요'); return; }
    const btn = $('#obNewGo');
    btn.disabled = true;
    btn.textContent = '신청 중…';
    try {
      const path = await uploadObject('business-licenses', file, 'license');
      const res = await sbRpcAuth('owner_claim_new_store', {
        payload: {
          name: name,
          address: address,
          businessNumber: bizNo,
          ownerName: owner,
          phone: phone,
          licensePath: path,
          area: '신규',
          category: '일반음식점·주점',
          note: beerJoin ? BEER_CONSENT_NOTE : '',
          beerstacksSignup: beerJoin,
        },
      });
      if (res && res.ok) {
        notifyOwnerApproval(res.claim_id, beerJoin);
        closeModal();
        st.tab = 'link';
        toast('등록 신청을 접수했어요. 확인 후 연락드릴게요', 3400);
        await refresh();
      } else {
        toast(CLAIM_REASON[res && res.reason] || '신청하지 못했어요', 3400);
      }
    } catch (e) {
      toast(failText(e), 3600);
    } finally {
      btn.disabled = false;
      btn.textContent = '등록 신청';
    }
  }

  function openSwitchStore() {
    openModal(
      '<h2 class="modalTitle">내 매장 바꾸기</h2>' +
        '<div class="obStoreList">' +
        st.stores
          .map(
            (r) =>
              '<button class="obStoreItem' + (r.store_id === st.storeId ? ' isOn' : '') + '" data-sw="' + r.store_id + '">' +
              '<b>' + esc(r.name) + '</b><span>' + esc(r.area || '') + '</span></button>'
          )
          .join('') +
        '</div>' +
        '<button class="btn btn--ghostLine modalClose" id="obSwitchCancel">닫기</button>'
    );
    $$('#modalCard [data-sw]').forEach((b) => {
      b.onclick = () => {
        st.storeId = +b.getAttribute('data-sw');
        st.formFor = null;
        st.hoursFor = null;
        st.photos = [];
        st.dashFor = null;
        st.pin = null;
        st.stats = null;
        st.pinEdit = false;
        st.pinDraft = '';
        closeModal();
        render();
      };
    });
    $('#obSwitchCancel').onclick = closeModal;
  }

  /* ───────────── 목록 카드용 혜택 조회 ───────────── */
  function benefitFor(id) {
    const b = st.benefits[id];
    if (!b || !b.title) return null;
    const s = localStore(id);
    if (!s || !s.passBenefit || s.passBenefit.title !== b.title) return null;
    return b;
  }

  /* ───────────── 딥링크 ───────────── */
  function readLink() {
    const qs = new URLSearchParams(location.search);
    const hash = (location.hash || '').toLowerCase();
    let intent = qs.get('owner');
    let tab = qs.get('tab');
    if (hash.indexOf('#owner') === 0) {
      intent = intent || '1';
      if (hash.indexOf('signup') > -1 || hash.indexOf('ai') > -1) tab = 'link';
      if (hash.indexOf('benefit') > -1) tab = 'benefit';
      if (hash.indexOf('hours') > -1) tab = 'hours';
      if (hash.indexOf('photo') > -1) tab = 'photos';
    }
    if (!intent && !tab) return null;
    return { tab: tab || 'benefit' };
  }
  function handleLink() {
    const link = readLink();
    if (!link) return false;
    openCenter(link);
    return true;
  }
  function hasLink() {
    return !!readLink();
  }

  /* ───────────── 공개 API ───────────── */
  return { load, render, openCenter, openLogin, benefitFor, handleLink, hasLink, resumeAfterLogin, refresh };
}
