/* 오후 2시 — 사장님 센터 (점주 전용)
 * · 점주 로그인(사업자번호 / 데모 PIN) · 사업자등록증 1장 초간단 가입(AI 매니저)
 * · 고객 혜택 원클릭 설정 → 지도·목록 카드에 즉시 반영
 * · 쿠폰 PIN 사용 처리 · 비어스택스 연계
 *
 * 저장은 localStorage 기반 데모. 실서비스에서는 사업자등록증 OCR·국세청 진위확인 API와
 * Supabase(매장·혜택·쿠폰 테이블)로 같은 화면 흐름을 그대로 연결하면 된다.
 */
import { CONFIG, isSupabaseConfigured } from './config.js?v=29';

export function createOwnerCenter(ctx) {
  const { S, $, $$, esc, benefitTitle, openPanel, openModal, closeModal, toast, refreshAll, renderDetail, storeById, openDetail } = ctx;

  const OWNER_KEY = 'owhoo2.owner';
  const CUSTOM_KEY = 'owhoo2.owner.store';
  const BEERSTACKS = 'https://www.beerstacks.com/signup';

  const CHIPS = [
    { key: 'beer', emoji: '🍺', title: '웰컴 미니 생맥주 1잔' },
    { key: 'tapas', emoji: '🫒', title: '웰컴 타파스/기본안주 1종' },
    { key: 'discount', emoji: '💸', title: '낮 시간(14~17시) 10% 할인' },
    { key: 'custom', emoji: '✏️', title: '직접 입력' },
  ];
  const TIMES = ['12:00~17:00', '14:00~17:00', '상시'];
  const SAMPLE = {
    bizName: '성수 골목집',
    repName: '홍길동',
    bizNo: '123-45-67890',
    address: '서울 성동구 성수동2가 315-12 1층',
  };
  const REASON = {
    not_found: '쿠폰을 찾을 수 없어요',
    already_used: '이미 사용된 쿠폰이에요',
    expired: '사용 기간이 지난 쿠폰이에요',
    locked: '시도 횟수를 넘었어요',
    pin_mismatch: 'PIN이 맞지 않아요',
    pin_required: 'PIN 4자리를 입력해 주세요',
  };

  const st = {
    profile: null,
    storeId: null,
    benefits: {},
    joinedAt: null,
    tab: 'benefit',
    ai: 'idle', // idle | scanning | filled | done
    fields: null,
    fileName: '',
    previewUrl: '',
    selected: 'beer',
    time: '14:00~17:00',
    pin: '1234',
    custom: '',
    chat: [],
    appliedAt: null,
    justJoined: false,
    ownerCheck: null,
    ownerCheckFor: null,
  };
  let scanTimer = null;
  let pendingFile = null;   // 가입 시 Supabase Storage 로 올릴 사업자등록증 원본

  /* ───────────── 실서버(Supabase) 어댑터 ───────────── */
  function sbOn() {
    return isSupabaseConfigured();
  }
  function sbBase() {
    return String(CONFIG.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  }
  async function sbRpc(fn, body) {
    const r = await fetch(sbBase() + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { apikey: CONFIG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error((j && (j.message || j.error_description)) || 'HTTP ' + r.status);
    return j;
  }
  async function uploadLicense(file) {
    const safe = String(file.name || 'license').replace(/[^\w.\-가-힣]/g, '_').slice(-60);
    const path = 'owner/' + Date.now() + '-' + Math.random().toString(16).slice(2, 8) + '-' + safe;
    const r = await fetch(sbBase() + '/storage/v1/object/business-licenses/' + encodeURIComponent(path), {
      method: 'POST',
      headers: {
        apikey: CONFIG.SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + CONFIG.SUPABASE_ANON_KEY,
        'Content-Type': file.type || 'application/octet-stream',
        'x-upsert': 'true',
      },
      body: file,
    });
    if (!r.ok) throw new Error('storage ' + r.status);
    return path;   // 버킷은 비공개 — 경로만 DB에 저장한다
  }

  /* ───────────── 저장 · 불러오기 ───────────── */
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(OWNER_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        st.profile = raw.profile || null;
        st.storeId = raw.storeId != null ? raw.storeId : null;
        st.benefits = raw.benefits || {};
        st.joinedAt = raw.joinedAt || null;
      }
    } catch (e) {}
    try {
      const cs = JSON.parse(localStorage.getItem(CUSTOM_KEY) || 'null');
      if (cs && cs.id != null && !S.stores.some((x) => x.id === cs.id)) S.stores.push(cs);
    } catch (e) {}
    if (st.profile && st.storeId == null && st.profile.demo) st.storeId = 4;
    if (st.profile) st.ai = 'done';
    // 저장된 혜택을 매장 대표 혜택과 맞춰 상세 화면도 일관되게
    Object.keys(st.benefits).forEach((id) => {
      const b = st.benefits[id];
      const s = S.stores.find((x) => x.id === +id);
      if (s && b && b.title) s.passBenefit = { title: b.title, note: b.time + ' 적용 · 사장님 설정' };
    });
    const b = st.benefits[st.storeId];
    if (b) applyBenefitToForm(b);
  }

  function save() {
    try {
      localStorage.setItem(
        OWNER_KEY,
        JSON.stringify({ profile: st.profile, storeId: st.storeId, benefits: st.benefits, joinedAt: st.joinedAt })
      );
    } catch (e) {}
  }

  function applyBenefitToForm(b) {
    if (!b) return;
    const byTitle = CHIPS.find((c) => c.title === b.title);
    st.selected = b.chip || (byTitle ? byTitle.key : 'custom');
    st.time = b.time || '14:00~17:00';
    st.pin = b.pin || '1234';
    st.custom = st.selected === 'custom' ? b.title : '';
    st.appliedAt = b.updatedAt || null;
  }

  /* ───────────── 조회 헬퍼 ───────────── */
  function norm(v) {
    return String(v || '').replace(/\(주\)|주식회사|\s/g, '').toLowerCase();
  }
  function store() {
    return S.stores.find((s) => s.id === st.storeId) || null;
  }
  /** ownerBody 안에서만 부드럽게 이동 (페이지·#app 스크롤을 건드리지 않는다) */
  function scrollBodyTo(el) {
    const body = $('#ownerBody');
    if (!body || !el) return;
    const br = body.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    body.scrollTop += er.top - br.top - 10;
  }
  function chipDef(key) {
    return CHIPS.find((c) => c.key === key) || CHIPS[0];
  }
  function currentTitle() {
    if (st.selected === 'custom') return (st.custom || '').trim() || '사장님 지정 혜택';
    return chipDef(st.selected).title;
  }
  function fmt(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0') + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  /** 다른 화면(목록 카드·상세)에서 쓰는 혜택 조회 */
  function benefitFor(id) {
    return st.benefits[id] || null;
  }

  function ensureChat() {
    if (st.chat.length) return;
    st.chat.push({
      who: 'ai',
      text: '사장님 안녕하세요! 복잡한 입력 없이 사업자등록증 사진 1장만 올려주세요. 주류 판매 가능 업소인지 확인하고 30초 만에 가입 끝내드릴게요!',
    });
  }

  /* ───────────── 사장님 센터 열기 ───────────── */
  function openCenter(opts = {}) {
    ensureChat();
    const appEl = $('#app');
    if (appEl) appEl.scrollTop = 0;
    st.tab = opts.tab || (st.profile ? 'benefit' : 'ai');
    if (st.profile) {
      if (st.ai !== 'scanning' && st.ai !== 'filled') st.ai = 'done';
    } else if (st.tab === 'ai') {
      st.ai = 'idle';
    }
    if (opts.benefit) {
      st.tab = 'benefit';
      const c = CHIPS.find((x) => x.key === opts.benefit);
      if (c) {
        st.selected = c.key;
        if (c.key === 'discount') st.time = '14:00~17:00';
      }
    }
    render();
    openPanel('ownerPanel');
    if (opts.cmd) setTimeout(() => runCmd(opts.cmd), 420);
  }

  function openLogin() {
    openModal(
      '<div class="obLoginHead">' +
        '<div class="obLoginEmoji" aria-hidden="true">🏪</div>' +
        '<h2 class="modalTitle">사장님 센터</h2>' +
        '<p class="modalDesc">점주 로그인 · 초간단 가입<br>사업자등록증 1장이면 30초에 끝나요.</p>' +
        '</div>' +
        '<button class="btn btn--amber obLoginPrimary" id="obStartJoin">📄 사업자등록증 1장으로 시작하기</button>' +
        '<button class="btn btn--ghostLine obLoginSecond" id="obBizLogin">사업자번호로 로그인</button>' +
        '<button class="obTextBtn" id="obDemoLogin">데모 PIN 1234로 먼저 둘러보기</button>' +
        '<div class="loginNote">사업자등록증은 주류판매 가능 업소(일반음식점·주점) 확인에만 사용해요.</div>' +
        '<a class="beerJoin" href="' + BEERSTACKS + '" target="_blank" rel="noopener">' +
        '<span class="beerJoinBadge" aria-hidden="true">🍺</span>' +
        '<span class="beerJoinText"><b>비어스택스(BEERSTACKS)도 함께 가입</b>' +
        '<em>사업자등록증 하나로 주류를 도매가에 직발주</em></span>' +
        '<span class="beerJoinChev" aria-hidden="true">↗</span></a>'
    );
    $('#obStartJoin').onclick = () => {
      closeModal();
      openCenter({ tab: 'ai' });
    };
    $('#obBizLogin').onclick = openBizLogin;
    $('#obDemoLogin').onclick = () => {
      closeModal();
      demoLogin();
    };
  }

  function openBizLogin() {
    openModal(
      '<h2 class="modalTitle">사업자번호로 로그인</h2>' +
        '<p class="modalDesc">가입할 때 쓴 사업자등록번호 10자리와 매장 PIN 4자리를 입력해 주세요.</p>' +
        '<div class="field"><label for="obLoginBiz">사업자등록번호</label>' +
        '<input id="obLoginBiz" inputmode="numeric" autocomplete="off" placeholder="123-45-67890" /></div>' +
        '<div class="field"><label for="obLoginPin">매장 PIN</label>' +
        '<input id="obLoginPin" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="1234" /></div>' +
        '<div class="modalActions"><button class="btn btn--ghostLine" id="obLoginCancel">닫기</button>' +
        '<button class="btn btn--primary" id="obLoginGo">로그인</button></div>' +
        '<div class="loginNote">데모 모드: 사업자번호 10자리 + PIN 1234로 체험할 수 있어요.</div>'
    );
    $('#obLoginCancel').onclick = closeModal;
    $('#obLoginGo').onclick = () => {
      const digits = ($('#obLoginBiz').value || '').replace(/\D/g, '');
      const pin = ($('#obLoginPin').value || '').trim();
      if (digits.length !== 10) {
        toast('사업자등록번호 10자리를 입력해 주세요');
        $('#obLoginBiz').focus();
        return;
      }
      if (pin !== '1234') {
        toast('PIN이 맞지 않아요 · 데모 PIN은 1234예요');
        $('#obLoginPin').focus();
        return;
      }
      if (!st.profile || String(st.profile.bizNo || '').replace(/\D/g, '') !== digits) {
        const s = S.stores.find((x) => x.id === 4) || S.stores[0];
        st.profile = {
          bizName: s.name,
          repName: '데모 사장님',
          bizNo: digits.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3'),
          address: s.address || '',
          verifiedAt: null,
          demo: true,
        };
        st.storeId = s.id;
        st.joinedAt = new Date().toISOString();
        st.ai = 'done';
        save();
        refreshAll();
      }
      closeModal();
      openCenter({ tab: 'benefit' });
      toast('사장님 센터에 로그인했어요');
    };
  }

  function demoLogin() {
    const s = S.stores.find((x) => x.id === 4) || S.stores[0];
    st.profile = st.profile || {
      bizName: s.name,
      repName: '데모 사장님',
      bizNo: '000-00-00000',
      address: s.address || '',
      verifiedAt: null,
      demo: true,
    };
    st.storeId = s.id;
    st.joinedAt = st.joinedAt || new Date().toISOString();
    st.ai = 'done';
    wseedDemoCoupon();
    save();
    openCenter({ tab: 'benefit' });
    toast('데모 매장 \'' + s.name + '\' 카드로 혜택 반영을 확인할 수 있어요', 3200);
  }

  function bindTabs() {
    $$('#ownerTabs [data-otab]').forEach((b) => {
      b.onclick = () => {
        const tab = b.getAttribute('data-otab');
        if (tab === st.tab) return;
        st.tab = tab;
        if (tab === 'ai' && st.profile && st.ai !== 'scanning' && st.ai !== 'filled') st.ai = 'done';
        render();
      };
    });
  }

  /* ───────────── 화면 렌더 ───────────── */
  function render() {
    const body = $('#ownerBody');
    if (!body) return;
    bindTabs();
    const s = store();
    const verified = !!(st.profile && st.profile.verifiedAt);
    $('#ownerHeadTitle').textContent = st.profile ? st.profile.bizName : '사장님 센터';
    $('#ownerHeadSub').textContent = st.profile
      ? s
        ? [s.area, s.zone].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ') + ' · ' + (verified ? '사업자등록증 확인 완료' : '데모 체험 모드')
        : '내 매장을 골라주세요'
      : '점주 로그인 · 사업자등록증 1장으로 30초 가입';
    $$('#ownerTabs [data-otab]').forEach((b) => {
      const on = b.getAttribute('data-otab') === st.tab;
      b.classList.toggle('isOn', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const bar = $('#ownerBar');
    if (bar) {
      const canApply = st.tab === 'benefit' && !!st.profile && !!store();
      bar.hidden = !canApply;
      const panel = $('#ownerPanel');
      if (panel) panel.classList.toggle('hasBar', canApply);
      if (canApply) {
        const cur = store();
        const applied = cur ? st.benefits[cur.id] : null;
        const same = !!(applied && applied.chip === st.selected && applied.time === st.time && applied.pin === st.pin && applied.title === currentTitle());
        $('#ownerBarTitle').textContent = '🎁 ' + currentTitle();
        $('#ownerBarSub').textContent = same
          ? '지도·목록에 표시 중 · PIN ' + st.pin
          : st.time + ' · PIN ' + st.pin;
        const btn = $('#ownerBarBtn');
        btn.textContent = same ? '✓ 반영됨' : '내 매장에 바로 반영하기';
        btn.classList.toggle('isApplied', same);
        btn.onclick = () => { if (applyBenefit()) render(); };
      }
    }
    if (st.tab === 'benefit' && s && sbOn() && st.ownerCheckFor !== s.id) {
      st.ownerCheckFor = s.id;
      loadOwnerCheck(s.id).then(() => { if (st.tab === 'benefit') render(); });
    }
    body.innerHTML = st.tab === 'ai' ? aiHtml() : benefitHtml();
    if (st.tab === 'ai') {
      bindAI();
      const chat = $('#obChat');
      if (chat) chat.scrollTop = chat.scrollHeight;
    } else {
      bindBenefit();
    }
  }

  function ownerChip() {    if (!st.profile) return '';
    return st.profile.verifiedAt
      ? '<span class="obStateChip">✓ 사업자등록증 확인</span>'
      : '<span class="obStateChip obStateChip--demo">데모 체험</span>';
  }

  /* ───────────── 오늘 영업 상태(점주 보증) ───────────── */
  function todayKst() {
    return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  }

  async function loadOwnerCheck(id) {
    if (!sbOn() || !id) return;
    try {
      const rows = await sbRpc('store_status', { p_store_ids: [id] });
      st.ownerCheck = (rows && rows[0]) || null;
    } catch (e) {
      st.ownerCheck = null;
    }
  }

  const STATUS_OPTS = [
    { key: 'normal', emoji: '🟢', label: '정상영업' },
    { key: 'closed', emoji: '⚪', label: '오늘 휴무' },
    { key: 'no_break', emoji: '🟠', label: '브레이크 없이' },
  ];

  function statusCardHtml(s) {
    if (!s) return '';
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
        : '<div class="obAppliedHint">' + (sbOn() ? '오늘 상태를 아직 확인하지 않았어요.' : '데모 모드에서는 저장되지 않아요.') + '</div>') +
      '</div>'
    );
  }

  async function setOwnerStatus(key) {
    const s = store();
    if (!st.profile) {
      toast('먼저 사업자등록증 1장으로 가입해 주세요');
      openCenter({ tab: 'ai' });
      return;
    }
    if (!s) {
      toast('내 매장을 먼저 골라주세요');
      openStorePicker();
      return;
    }
    if (!sbOn()) {
      toast('데모 모드에서는 저장되지 않아요. 실서버 연결 후 사용할 수 있어요.', 3000);
      return;
    }
    const pin = /^\d{4}$/.test(st.pin) ? st.pin : '1234';
    try {
      const res = await sbRpc('owner_set_status', { p_store_id: s.id, p_status: key, p_pin: pin, p_note: null });
      if (res && res.ok) {
        st.ownerCheckFor = s.id;
        await loadOwnerCheck(s.id);
        toast('오늘 영업 상태를 반영했어요');
        render();
      } else if (res && res.reason === 'pin_mismatch') {
        toast('매장 PIN이 달라요', 3000);
      } else {
        toast('반영하지 못했어요', 3000);
      }
    } catch (e) {
      toast('반영하지 못했어요 · ' + (e && e.message ? e.message : e), 3000);
    }
  }

  function benefitHtml() {
    if (!st.profile) {
      return (
        '<div class="obGate">' +
        '<div class="obGateIcon" aria-hidden="true">🧑‍🍳</div>' +
        '<h3>사장님, 30초면 시작할 수 있어요</h3>' +
        '<p>사업자등록증 사진 1장만 올리면 주류 판매 가능 업소인지 확인하고 바로 가입돼요. 그다음 오늘 손님께 줄 혜택을 터치 한 번으로 정하면 끝!</p>' +
        '<button class="btn btn--amber" id="obGateStart">사업자등록증 1장으로 시작하기</button>' +
        '<button class="obTextBtn" id="obGateDemo">데모 PIN 1234로 먼저 둘러보기</button>' +
        '<div class="obHint">이미 가입했다면 <button class="obInline" id="obGateBiz">사업자번호로 로그인</button></div>' +
        '</div>' +
        beerCardHtml()
      );
    }

    const s = store();
    const obApply = s ? st.benefits[s.id] : null;

    let html = '<div class="obTopRow"><div class="obWelcome">' + ownerChip() +
      '<span class="obWelcomeText">오늘도 좋은 하루예요, 사장님!</span></div>' +
      '<button class="obAILink" id="obGoAI">💬 AI 매니저</button></div>';

    if (st.justJoined) {
      html += '<div class="obJoinDone">🎉 가입 완료! 사업자등록증 확인을 마쳤어요.<br>아래에서 오늘 손님께 줄 혜택만 골라주세요.</div>';
    }

    if (!s) {
      html +=
        '<div class="obCard obCard--warn">' +
        '<div class="obCardTitle">내 매장을 골라주세요</div>' +
        '<p class="obCardDesc">오후 2시에 등록된 매장을 고르면 그 카드에 혜택이 바로 반영돼요.</p>' +
        '<button class="btn btn--amber" id="obPickStore">내 매장 고르기</button>' +
        '</div>';
    } else {
      html +=
        '<div class="obStoreRow">' +
        '<span class="obStoreIcon" aria-hidden="true">🏪</span>' +
        '<div class="obStoreText"><em>내 매장</em><b>' + esc(s.name) + '</b>' +
        '<span>' + esc(s.area) + ' · 사업자 ' + esc((st.profile && st.profile.bizNo) || '—') + '</span></div>' +
        '<button class="obMiniBtn" id="obStoreChange">변경</button>' +
        '</div>';
    }

    if (s) html += statusCardHtml(s);

    html +=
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
      TIMES.map(
        (tm) =>
          '<button class="obTime' + (st.time === tm ? ' isOn' : '') + '" data-time="' + esc(tm) + '">' + esc(tm) + '</button>'
      ).join('') +
      '</div>' +
      '<div class="obPinRow">' +
      '<div class="obPinText"><b>매장 확인 PIN</b><em>손님이 쿠폰을 쓸 때 필요한 4자리</em></div>' +
      '<input id="obPin" inputmode="numeric" maxlength="4" value="' + esc(st.pin) + '" aria-label="매장 확인 PIN 4자리" />' +
      '<button class="obPinReset" id="obPinReset" title="1234로 되돌리기">1234</button>' +
      '</div>' +
      '<div class="obApplyHint">아래 <b>내 매장에 바로 반영하기</b>를 누르면 손님 화면까지 바로 바뀌어요.</div>' +
      (obApply
        ? '<div class="obApplied">✓ 반영됨 · ' + esc(obApply.title) + ' <em>' + esc(obApply.time) + ' · PIN ' + esc(obApply.pin) + '</em>' +
          '<button id="obViewStore">손님 화면 보기 →</button></div>'
        : '') +
      '</div>';

    if (s) {
      html +=
        '<div class="obPreview">' +
        '<div class="obPreviewLabel">손님 화면 미리보기</div>' +
        '<div class="obPreviewCard">' +
        '<div class="obPreviewTop"><b>' + esc(s.name) + '</b><span>지금 영업중</span></div>' +
        '<div class="obPreviewBenefit">🎁 ' + esc(currentTitle()) + '<em>' + esc(st.time) + '</em></div>' +
        '</div></div>';
    }

    html += couponCardHtml(s);
    html += beerCardHtml();
    html += '<div class="obFoot">' + (sbOn()
      ? '점주 전용 화면 · 반영한 혜택은 Supabase 매장 정보(stores)에 저장돼요.'
      : '점주 전용 화면 · 입력한 내용은 이 기기에만 저장돼요.') + '</div>';
    return html;
  }

  function couponCardHtml(s) {
    return (
      '<div class="obCard">' +
      '<div class="obCardTitle">🎟️ 쿠폰 PIN 사용 처리</div>' +
      '<p class="obCardDesc">손님이 보여준 쿠폰 번호와 PIN을 넣으면 사용 완료로 기록돼요.</p>' +
      '<div class="obCouponRow">' +
      '<input id="obCode" placeholder="OW2-XXXXXX" maxlength="12" autocapitalize="characters" autocomplete="off" aria-label="쿠폰 번호" />' +
      '<input id="obCouponPin" inputmode="numeric" maxlength="4" placeholder="PIN" autocomplete="off" aria-label="쿠폰 PIN" />' +
      '</div>' +
      '<button class="btn btn--primary obCouponBtn" id="obRedeem"' + (s ? '' : ' disabled') + '>사용 처리</button>' +
      '<div id="obCouponMsg" class="obCouponMsg" role="status" aria-live="polite"></div>' +
      '<button class="obTextBtn obTextBtn--small" id="obDemoCoupon">체험용 쿠폰 코드 채우기 (데모)</button>' +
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

  /* ───────────── 혜택 화면 이벤트 ───────────── */
  function bindBenefit() {
    const gateStart = $('#obGateStart');
    if (gateStart) gateStart.onclick = () => openCenter({ tab: 'ai' });
    const gateDemo = $('#obGateDemo');
    if (gateDemo) gateDemo.onclick = demoLogin;
    const gateBiz = $('#obGateBiz');
    if (gateBiz) gateBiz.onclick = openBizLogin;

    $$('#ownerBody [data-chip]').forEach((b) => {
      b.onclick = () => {
        st.selected = b.getAttribute('data-chip');
        if (st.selected === 'discount') st.time = '14:00~17:00';
        render();
      };
    });
    const custom = $('#obCustom');
    if (custom) {
      custom.oninput = () => {
        st.custom = custom.value;
        const pv = $('.obPreviewBenefit');
        if (pv) pv.textContent = '🎁 ' + currentTitle() + st.time;
      };
    }
    $$('#ownerBody [data-ostatus]').forEach((b) => {
      b.onclick = () => { setOwnerStatus(b.getAttribute('data-ostatus')); };
    });
    $$('#ownerBody [data-time]').forEach((b) => {
      b.onclick = () => {
        st.time = b.getAttribute('data-time');
        $$('#ownerBody [data-time]').forEach((x) => x.classList.toggle('isOn', x === b));
        const pv = $('.obPreviewBenefit');
        if (pv) pv.innerHTML = '🎁 ' + esc(currentTitle()) + '<em>' + esc(st.time) + '</em>';
      };
    });
    const pin = $('#obPin');
    if (pin) {
      pin.oninput = () => {
        pin.value = pin.value.replace(/\D/g, '').slice(0, 4);
        st.pin = pin.value;
      };
    }
    const pinReset = $('#obPinReset');
    if (pinReset) {
      pinReset.onclick = () => {
        st.pin = '1234';
        if (pin) pin.value = '1234';
      };
    }
    const apply = $('#obApply');
    if (apply) apply.onclick = () => {
      if (applyBenefit()) render();
    };
    const barBtn = $('#ownerBarBtn');
    if (barBtn) barBtn.onclick = () => { if (applyBenefit()) render(); };
    const view = $('#obViewStore');
    if (view) view.onclick = () => { const s = store(); if (s) openDetail(s.id); };
    const change = $('#obStoreChange');
    if (change) change.onclick = openStorePicker;
    const pick = $('#obPickStore');
    if (pick) pick.onclick = openStorePicker;
    const goAI = $('#obGoAI');
    if (goAI) goAI.onclick = () => { st.tab = 'ai'; if (st.profile) st.ai = 'done'; render(); };

    const redeem = $('#obRedeem');
    if (redeem) redeem.onclick = redeemCoupon;
    const demoCoupon = $('#obDemoCoupon');
    if (demoCoupon) demoCoupon.onclick = () => {
      wseedDemoCoupon();
      const c = $('#obCode');
      const p = $('#obCouponPin');
      if (c) c.value = 'OW2-DEMO12';
      if (p) p.value = '1234';
      toast('데모 쿠폰을 채웠어요. PIN 1234로 사용 처리해 보세요.');
    };
    const code = $('#obCode');
    if (code) code.oninput = () => { code.value = code.value.toUpperCase(); };
  }

  async function redeemCoupon() {
    const s = store();
    const code = ($('#obCode').value || '').trim().toUpperCase();
    const pin = ($('#obCouponPin').value || '').trim();
    const msg = $('#obCouponMsg');
    if (!s) { toast('내 매장을 먼저 골라주세요'); return; }
    if (!/^OW2-[A-Z0-9]{4,8}$/.test(code)) {
      msg.className = 'obCouponMsg isErr';
      msg.textContent = '쿠폰 번호를 확인해 주세요 (예: OW2-DEMO12)';
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      msg.className = 'obCouponMsg isErr';
      msg.textContent = 'PIN 4자리를 입력해 주세요';
      return;
    }
    if (!S.backend) {
      msg.className = 'obCouponMsg isErr';
      msg.textContent = '잠시 후 다시 시도해 주세요';
      return;
    }
    msg.className = 'obCouponMsg';
    msg.textContent = '확인 중…';
    try {
      const res = await S.backend.redeemCoupon(code, pin);
      if (res.ok) {
        const c = res.coupon || {};
        msg.className = 'obCouponMsg isOk';
        msg.innerHTML =
          '✓ 사용 처리 완료 · <b>' + esc(res.storeName || s.name) + '</b><br>' +
          esc(benefitTitle(c.benefitTitle || '')) + (c.usedAt ? ' · ' + esc(fmt(c.usedAt)) : '');
        $('#obCode').value = '';
        $('#obCouponPin').value = '';
      } else {
        msg.className = 'obCouponMsg isErr';
        msg.textContent = (REASON[res.reason] || '사용 처리하지 못했어요') +
          (res.attemptsLeft != null ? ' · 남은 시도 ' + res.attemptsLeft + '회' : '');
      }
    } catch (e) {
      msg.className = 'obCouponMsg isErr';
      msg.textContent = '사용 처리에 실패했어요: ' + e.message;
    }
  }

  /* ───────────── 매장 고르기 ───────────── */
  function openStorePicker() {
    openModal(
      '<h2 class="modalTitle">내 매장 고르기</h2>' +
        '<p class="modalDesc">오후 2시에 등록된 매장을 고르면 그 카드에 혜택이 반영돼요.</p>' +
        '<input id="obStoreQ" class="obSearch" placeholder="매장명으로 찾기" autocomplete="off" />' +
        '<div id="obStoreList" class="obStoreList"></div>' +
        '<button class="btn btn--ghostLine modalClose" id="obStoreCancel">닫기</button>'
    );
    const paint = () => {
      const q = ($('#obStoreQ').value || '').trim().toLowerCase();
      const list = S.stores
        .filter((s) => !q || (s.name || '').toLowerCase().includes(q) || (s.area || '').toLowerCase().includes(q))
        .sort((a, b) => (b.ownerDemo ? 1 : 0) - (a.ownerDemo ? 1 : 0) || a.name.localeCompare(b.name, 'ko'))
        .slice(0, 40);
      $('#obStoreList').innerHTML = list.length
        ? list.map(
            (s) => '<button class="obStoreItem" data-pick="' + s.id + '">' +
              '<b>' + esc(s.name) + '</b>' +
              '<span>' + esc(s.area) + (s.ownerDemo ? ' · 내가 등록한 매장' : s.pilot ? ' · 파일럿' : '') + '</span></button>'
          ).join('')
        : '<div class="obStoreEmpty">찾는 매장이 없어요. AI 매니저에게 가입을 말하면 내 매장이 새로 등록돼요.</div>';
      $$('#obStoreList [data-pick]').forEach((b) => {
        b.onclick = () => {
          pickStore(+b.getAttribute('data-pick'));
          closeModal();
        };
      });
    };
    paint();
    $('#obStoreQ').oninput = paint;
    $('#obStoreCancel').onclick = closeModal;
  }

  function pickStore(id) {
    const s = S.stores.find((x) => x.id === id);
    if (!s) return;
    st.storeId = id;
    const b = st.benefits[id];
    if (b) applyBenefitToForm(b);
    save();
    render();
    refreshAll();
    if (S.selectedId) {
      const sel = storeById(S.selectedId);
      if (sel) renderDetail(sel);
    }
    toast('\'' + s.name + '\' 카드에 혜택을 반영할 준비가 됐어요');
  }

  /* ───────────── 혜택 저장 ───────────── */
  function applyBenefit(opts = {}) {
    const s = store();
    if (!st.profile) {
      toast('먼저 사업자등록증 1장으로 가입해 주세요');
      openCenter({ tab: 'ai' });
      return false;
    }
    if (!s) {
      toast('내 매장을 먼저 골라주세요');
      openStorePicker();
      return false;
    }
    if (st.selected === 'custom' && !(st.custom || '').trim()) {
      toast('직접 입력할 혜택을 한 줄로 적어 주세요');
      const inp = $('#obCustom');
      if (inp) inp.focus();
      return false;
    }
    const title = currentTitle();
    const pin = /^\d{4}$/.test(st.pin) ? st.pin : '1234';
    st.pin = pin;
    st.justJoined = false;
    const at = new Date().toISOString();
    st.benefits[s.id] = { chip: st.selected, title, time: st.time, pin, updatedAt: at, bizName: st.profile.bizName };
    st.appliedAt = at;
    // 데모 매장의 대표 혜택도 함께 맞춰 상세 화면과 일관되게 보여준다
    s.passBenefit = { title, note: st.time + ' 적용 · 사장님 설정' };
    save();
    refreshAll();
    if (S.selectedId) {
      const sel = storeById(S.selectedId);
      if (sel) renderDetail(sel);
    }
    if (!opts.silent) toast('반영 완료! 지도·목록 카드에 혜택이 보여요');
    // 실서버 모드: Supabase stores 에도 저장 (점주 PIN 확인 RPC)
    if (sbOn()) {
      sbRpc('update_store_benefit', {
        p_store_id: s.id, p_title: title, p_note: st.time + ' 적용', p_pin: pin,
      })
        .then((res) => {
          if (res && res.ok) {
            toast('실서버에도 저장했어요 · ' + title);
          } else {
            const why = res && res.reason === 'pin_mismatch' ? '매장 PIN이 달라요' : ((res && res.reason) || '알 수 없는 오류');
            toast('실서버 저장 실패 · ' + why, 3200);
          }
        })
        .catch((e) => toast('실서버 저장 실패 · ' + (e && e.message ? e.message : e), 3200));
    }
    return true;
  }

  /* ───────────── AI 가입 도우미 ───────────── */
  function aiHtml() {
    return (
      '<div class="obAIHead">' +
      '<span class="obAIAvatar" aria-hidden="true">🤖</span>' +
      '<div><b>오후 2시 AI 매니저</b><em>' + (st.profile ? '가입 확인 완료 · 혜택도 말로 바꿔요' : '가입부터 혜택까지 30초') + '</em></div>' +
      ownerChip() +
      '</div>' +
      cmdBarHtml() +
      '<div class="obChat" id="obChat" aria-live="polite">' + chatHtml() + '</div>' +
      aiActionHtml() +
      '<div class="obFoot">' + (sbOn()
        ? '사업자등록증은 주류판매 가능 업소 확인에만 써요. 올린 사진은 비공개 버킷(business-licenses)에 저장되고 대표만 확인합니다.'
        : '사업자등록증은 주류판매 가능 업소 확인에만 써요. 데모에서는 서버로 전송되지 않아요.') + '</div>'
    );
  }

  function cmdBarHtml() {
    return (
      '<div class="obCmdBar">' +
      '<div class="obCmdLabel">🗣️ 한 줄로 말해보세요</div>' +
      '<div class="obCmdRow">' +
      '<input id="obCmd" placeholder="\'오후 2시 가입해줘\' 처럼 입력" autocomplete="off" enterkeyhint="send" />' +
      '<button id="obCmdSend" aria-label="명령 실행">↑</button>' +
      '</div>' +
      '<div class="obCmdChips">' +
      '<button data-cmd="오후 2시 가입해줘">오후 2시 가입해줘</button>' +
      '<button data-cmd="혜택 설정하기">혜택 설정하기</button>' +
      '<button data-cmd="비어스택스도 같이 가입">비어스택스도 같이 가입</button>' +
      '</div>' +
      '</div>'
    );
  }

  function chatHtml() {
    return st.chat
      .map((m) => {
        if (m.who === 'me') return '<div class="obMsg obMsg--me"><div class="obBubble">' + esc(m.text) + '</div></div>';
        let extra = '';
        if (m.card === 'hints') {
          extra =
            '<div class="obQuick">' +
            '<button data-cmd="오후 2시 가입해줘">오후 2시 가입해줘</button>' +
            '<button data-cmd="혜택 설정하기">혜택 설정하기</button>' +
            '<button data-cmd="비어스택스도 같이 가입">비어스택스</button>' +
            '</div>';
        } else if (m.card === 'beer') {
          extra =
            '<a class="obBeerMini" href="' + BEERSTACKS + '" target="_blank" rel="noopener">' +
            '🍺 비어스택스 무료 가입 ↗<em>사업자등록증 하나로 주류 도매 직발주</em></a>';
        } else if (m.card === 'signupCta') {
          extra = '<button class="obChatCta" data-ai-upload>사업자등록증 올리기 ↓</button>';
        }
        return (
          '<div class="obMsg obMsg--ai"><span class="obMsgAvatar" aria-hidden="true">🤖</span>' +
          '<div class="obBubbleWrap"><div class="obBubble">' + esc(m.text) + '</div>' + extra + '</div></div>'
        );
      })
      .join('');
  }

  function aiActionHtml() {
    if (st.ai === 'scanning') {
      return '<div class="obScan"><span class="obSpinner" aria-hidden="true"></span><b>사업자등록증을 확인하고 있어요…</b><em>주류 판매 가능 업소인지 보고 있어요 (데모 2초)</em></div>';
    }
    if (st.ai === 'filled' && st.fields) {
      return (
        '<div class="obAIForm">' +
        '<div class="obVerifiedLine">✓ 주류 판매 가능 업소 확인 · 일반음식점/주점</div>' +
        '<label>상호명<input id="obBizName" value="' + esc(st.fields.bizName) + '" autocomplete="organization" /></label>' +
        '<label>대표자<input id="obRepName" value="' + esc(st.fields.repName) + '" autocomplete="name" /></label>' +
        '<label>사업자등록번호<input id="obBizNo" inputmode="numeric" value="' + esc(st.fields.bizNo) + '" /></label>' +
        '<label>사업장 주소<input id="obAddr" value="' + esc(st.fields.address) + '" autocomplete="street-address" /></label>' +
        '<button class="btn btn--amber" id="obJoin">바로 가입 완료하기</button>' +
        '<div class="obDemoNote">' + (sbOn()
          ? 'OCR은 아직 샘플 값으로 채워요 — 필요하면 직접 고쳐 주세요. 가입을 누르면 매장과 신청서가 Supabase에 저장됩니다.'
          : '데모 모드예요. 실제 OCR 전에는 샘플 값으로 채워요 — 필요하면 직접 고쳐 주세요. 실서비스에서는 OCR·국세청 진위확인 API로 자동 검증합니다.') + '</div>' +
        '</div>'
      );
    }
    if (st.ai === 'done' && st.profile) {
      const s = store();
      return (
        '<div class="obDone">' +
        '<div class="obDoneIcon" aria-hidden="true">🎉</div>' +
        '<b>가입 완료!</b>' +
        '<p><strong>' + esc(st.profile.bizName) + '</strong> 매장이 오후 2시에 등록됐어요.<br>이제 오늘 손님께 줄 혜택을 정해볼까요?</p>' +
        '<div class="obDoneMeta"><span>사업자 ' + esc(st.profile.bizNo) + '</span>' +
        '<span>' + (st.profile.verifiedAt ? '✓ 주류판매 가능 업소' : '데모 체험') + '</span>' +
        (s ? '<span>' + esc(s.name) + '</span>' : '') + '</div>' +
        '<button class="btn btn--amber" id="obGoBenefit">혜택 설정하러 가기 →</button>' +
        '<button class="obTextBtn" id="obRecheck">다른 사업자등록증으로 다시 확인</button>' +
        '</div>'
      );
    }
    return (
      '<div class="obDropWrap">' +
      '<label class="obDrop" id="obDrop" for="obFile">' +
      '<input type="file" id="obFile" accept="image/*,.pdf" hidden />' +
      '<span class="obDropIcon" aria-hidden="true">📄</span>' +
      '<b>사업자등록증 사진 1장 올리기</b>' +
      '<em>주류판매 가능 업소(일반음식점·주점) 확인용 · 사진 촬영 또는 PDF</em>' +
      '<span class="obDropFake">파일 선택</span>' +
      '</label>' +
      '<button class="obSample" id="obSample">샘플 사업자등록증으로 체험하기</button>' +
      '<div class="obDropNote">가입은 사업자등록증 1장이면 끝. 따로 입력할 서류가 없어요.</div>' +
      '</div>'
    );
  }

  function bindAI() {
    const cmd = $('#obCmd');
    const send = () => {
      const v = cmd ? cmd.value : '';
      if (cmd) cmd.value = '';
      runCmd(v);
    };
    if (cmd) {
      cmd.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          send();
        }
      };
    }
    const btn = $('#obCmdSend');
    if (btn) btn.onclick = send;
    $$('#ownerBody [data-cmd]').forEach((b) => {
      b.onclick = () => runCmd(b.getAttribute('data-cmd'));
    });
    $$('#ownerBody [data-ai-upload]').forEach((b) => {
      b.onclick = () => {
        const drop = $('#obDrop');
        if (drop) {
          drop.classList.add('isPulse');
          scrollBodyTo(drop);
          setTimeout(() => drop.classList.remove('isPulse'), 1600);
        }
        const file = $('#obFile');
        if (file) file.click();
      };
    });
    const file = $('#obFile');
    if (file) {
      file.onchange = () => {
        const f = file.files && file.files[0];
        if (!f) return;
        pendingFile = f;
        let url = '';
        if (/^image\//.test(f.type) && URL.createObjectURL) url = URL.createObjectURL(f);
        startScan(f.name, url);
      };
    }
    const sample = $('#obSample');
    if (sample) sample.onclick = () => startScan('샘플_사업자등록증.png', '');
    const join = $('#obJoin');
    if (join) join.onclick = joinOwner;
    const go = $('#obGoBenefit');
    if (go) go.onclick = () => { st.tab = 'benefit'; render(); };
    const re = $('#obRecheck');
    if (re) re.onclick = () => {
      st.ai = 'idle';
      st.fields = null;
      st.fileName = '';
      st.previewUrl = '';
      st.chat.push({ who: 'ai', text: '네, 다른 사업자등록증으로 다시 확인할게요. 사진 1장만 올려주세요!' });
      render();
    };
  }

  function startScan(fileName, previewUrl) {
    if (scanTimer) clearTimeout(scanTimer);
    st.ai = 'scanning';
    st.fileName = fileName || '';
    st.previewUrl = previewUrl || '';
    st.chat.push({ who: 'me', text: fileName ? '사업자등록증 올렸어요 · ' + fileName : '샘플 사업자등록증으로 체험할게요' });
    st.chat.push({ who: 'ai', text: '확인 중이에요… 사업자등록증에서 상호·사업자번호와 주류 판매 가능 업종을 보고 있어요.' });
    render();
    scanTimer = setTimeout(() => {
      st.fields = Object.assign({}, SAMPLE);
      st.ai = 'filled';
      st.chat.push({
        who: 'ai',
        text: '확인 완료! 주류 판매 가능 업소(일반음식점/주점)로 확인됐어요. 상호·사업자번호 자동 입력을 마쳤습니다!',
      });
      render();
      const form = $('.obAIForm');
      if (form) scrollBodyTo(form);
    }, 1600);
  }

  async function joinOwner() {
    const bizName = ($('#obBizName').value || '').trim();
    const repName = ($('#obRepName').value || '').trim();
    let bizNo = ($('#obBizNo').value || '').replace(/[^\d]/g, '');
    const address = ($('#obAddr').value || '').trim();
    if (!bizName) { toast('상호명을 입력해 주세요'); $('#obBizName').focus(); return; }
    if (bizNo.length !== 10) { toast('사업자등록번호 10자리를 입력해 주세요'); $('#obBizNo').focus(); return; }
    bizNo = bizNo.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3');

    st.profile = {
      bizName,
      repName: repName || '대표자',
      bizNo,
      address,
      verifiedAt: new Date().toISOString(),
      demo: true,
      source: 'license-1photo',
    };
    st.joinedAt = new Date().toISOString();

    // 상호가 이미 오후 2시에 있으면 그 매장에 연결, 없으면 내 매장을 새로 등록한다
    let s =
      S.stores.find((x) => norm(x.name) === norm(bizName)) ||
      S.stores.find((x) => norm(bizName).length >= 2 && (norm(x.name).includes(norm(bizName)) || norm(x.short) === norm(bizName)));
    if (!s) s = createOwnerStore(bizName, address);

    // 실서버 모드: 사업자등록증 Storage 저장 + 매장·가입신청을 Supabase 에 등록
    if (sbOn()) {
      try {
        let licenseUrl = '';
        if (pendingFile) licenseUrl = await uploadLicense(pendingFile);
        const res = await sbRpc('register_owner_store', {
          payload: {
            name: bizName,
            bizName,
            ownerName: repName || '대표자',
            businessNumber: bizNo,
            address,
            phone: '',
            area: '신규',
            category: '일반음식점·주점',
            benefitTitle: currentTitle(),
            benefitNote: (st.time || '14:00~17:00') + ' 적용',
            licenseUrl,
            note: '사장님 센터 가입',
          },
        });
        if (res && res.ok && res.store_id) {
          s.id = res.store_id;
          s.pin = res.pin || '1234';
          st.storeId = res.store_id;
          st.pin = res.pin || st.pin;
          st.profile.serverId = res.store_id;
          st.profile.licenseUrl = licenseUrl;
          st.profile.synced = true;
          st.chat.push({
            who: 'ai',
            text: '서버에도 등록됐어요! 매장 번호 #' + res.store_id + ' · 점주 확인 PIN ' + res.pin + ' 로 쿠폰 사용 처리가 돼요.',
          });
        }
      } catch (e) {
        st.chat.push({
          who: 'ai',
          text: '서버 등록이 지연되고 있어요. 혜택 저장을 한 번 더 눌러 주세요. (' + (e && e.message ? e.message : e) + ')',
        });
      }
    }
    st.storeId = s.id;
    st.selected = st.selected || 'beer';
    st.time = st.time || '14:00~17:00';
    st.pin = st.pin || '1234';
    st.ai = 'done';
    st.justJoined = true;
    st.chat.push({
      who: 'ai',
      text: '가입 완료! \'' + bizName + '\' 매장을 오후 2시에 등록했어요. 이제 오늘 손님께 줄 혜택을 골라볼까요?',
    });
    save();
    refreshAll();
    // 가입 버튼 한 번으로 혜택 설정 화면까지 이동한다
    st.tab = 'benefit';
    render();
    const body = $('#ownerBody');
    if (body) body.scrollTop = 0;
    toast('가입 완료! 이제 손님께 줄 혜택을 골라주세요', 3200);
  }

  function createOwnerStore(name, address) {
    const maxId = S.stores.reduce((m, s) => (s.id >= 9000 ? Math.max(m, s.id) : m), 9000);
    const s = {
      id: maxId + 1,
      area: '성수',
      zone: '',
      name,
      short: name.slice(0, 10),
      category: '일반음식점·주점',
      drinks: ['맥주'],
      hoursWeekday: '12:00 ~ 22:00',
      hoursWeekend: '12:00 ~ 22:00',
      breakWeekday: '',
      breakWeekend: '',
      breakRaw: '없음',
      terrace: 'X',
      signature: '사장님 등록 매장',
      address: address || '서울 성동구 성수동',
      phone: '',
      instagram: '-',
      naver: '',
      point: '사장님이 오후 2시에 직접 등록한 매장입니다. 사업자등록증 확인을 마쳤어요.',
      lat: 37.5449,
      lng: 127.0554,
      pilot: false,
      ownerDemo: true,
      passBenefit: { title: CHIPS[0].title, note: '14:00~17:00 적용 · 사장님 설정' },
    };
    S.stores.push(s);
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(s)); } catch (e) {}
    return s;
  }

  /* ───────────── 한 줄 명령 ───────────── */
  function runCmd(text) {
    const q = String(text || '').trim();
    if (!q) return;
    ensureChat();
    st.chat.push({ who: 'me', text: q });
    const beer = /비어스택스|beerstacks/i.test(q);
    const join = /가입|join|sign\s?up|등록/i.test(q);
    const benefit = /혜택|생맥주|타파스|안주|할인|바꿔|설정/i.test(q);

    if (beer) {
      st.tab = 'ai';
      st.chat.push({
        who: 'ai',
        text: '비어스택스는 사업자등록증 하나로 주류를 도매가에 직발주하는 B2B 플랫폼이에요. 아래 버튼으로 바로 가입할 수 있어요.',
        card: 'beer',
      });
    } else if (join) {
      st.tab = 'ai';
      if (st.profile) {
        st.chat.push({ who: 'ai', text: '이미 가입이 완료돼 있어요! 혜택을 바꾸거나 쿠폰을 처리해 보세요.', card: 'hints' });
      } else {
        st.ai = 'idle';
        st.chat.push({
          who: 'ai',
          text: '네! 사업자등록증 사진 1장만 올려주세요. 주류 판매 가능 업소인지 확인하고 30초 만에 가입 끝내드릴게요. 아래 업로드 칸을 눌러주세요.',
          card: 'signupCta',
        });
      }
    } else if (benefit) {
      if (!st.profile) {
        st.tab = 'ai';
        st.ai = 'idle';
        st.chat.push({
          who: 'ai',
          text: '혜택을 바꾸려면 먼저 30초 가입이 필요해요. 사업자등록증 사진 1장만 올려주세요!',
          card: 'signupCta',
        });
      } else {
        const key = /생맥주|맥주|beer/i.test(q) ? 'beer' : /타파스|안주|tapas/i.test(q) ? 'tapas' : /할인|10\s*%|discount/i.test(q) ? 'discount' : null;
        if (!key) {
          st.tab = 'benefit';
          render();
          return;
        }
        st.selected = key;
        if (key === 'discount') st.time = '14:00~17:00';
        st.tab = 'benefit';
        const ok = applyBenefit({ silent: true });
        render();
        if (ok) toast('혜택을 \'' + currentTitle() + '\'(으)로 바꿨어요 · 카드에 바로 반영', 3000);
        return;
      }
    } else {
      st.tab = 'ai';
      st.chat.push({ who: 'ai', text: '이렇게 한 줄로 말해보세요. 아래 버튼을 눌러도 돼요!', card: 'hints' });
    }
    render();
    const chat = $('#obChat');
    if (chat) chat.scrollTop = chat.scrollHeight;
  }

  /* ───────────── 데모 쿠폰 ───────────── */
  function wseedDemoCoupon() {
    const s = store();
    if (!s) return;
    let list = [];
    try {
      list = JSON.parse(localStorage.getItem('owhoo2.demo.coupons') || '[]') || [];
    } catch (e) {
      list = [];
    }
    const code = 'OW2-DEMO12';
    let c = list.find((x) => x.code === code);
    if (!c) {
      c = { id: 'owner-demo-coupon', code, userId: 'demo-owner' };
      list.push(c);
    }
    Object.assign(c, {
      storeId: s.id,
      storeName: s.name,
      storeArea: s.area,
      benefitTitle: s.passBenefit ? s.passBenefit.title : currentTitle(),
      benefitNote: '사장님 설정 혜택',
      status: 'active',
      issuedAt: c.issuedAt || new Date().toISOString(),
      expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
      usedAt: null,
      attempts: 0,
    });
    try {
      localStorage.setItem('owhoo2.demo.coupons', JSON.stringify(list));
    } catch (e) {}
  }

  /* ───────────── 딥링크 ───────────── */
  function readLink() {
    const qs = new URLSearchParams(location.search);
    const hash = (location.hash || '').toLowerCase();
    let intent = qs.get('owner');
    let tab = qs.get('tab');
    let benefit = qs.get('benefit');
    const cmd = qs.get('cmd');
    if (hash.indexOf('#owner') === 0) {
      intent = intent || '1';
      if (hash.indexOf('signup') > -1 || hash.indexOf('ai') > -1) tab = 'ai';
      if (hash.indexOf('benefit') > -1) tab = 'benefit';
      const m = /benefit=([a-z]+)/.exec(hash);
      if (m) benefit = m[1];
    }
    if (!intent && !benefit && !cmd) return null;
    return { tab, benefit, cmd };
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
  return { load, render, openCenter, openLogin, benefitFor, handleLink, hasLink };
}
