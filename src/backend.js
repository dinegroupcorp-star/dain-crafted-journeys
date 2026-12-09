/* 백엔드 어댑터
 * - SupabaseBackend: Supabase Auth(Kakao OAuth) + PostgREST + RPC
 * - DemoBackend: localStorage 기반. 키 미설정 시 자동 사용.
 * 두 구현은 같은 인터페이스를 가진다.
 *
 *   init()                 앱 시작 시 1회
 *   mode                   'supabase' | 'demo'
 *   getUser()              {id, nickname, avatarUrl, provider} | null
 *   signIn()               카카오 로그인 (supabase: 리다이렉트, demo: 즉시)
 *   signOut()
 *   listCoupons()          [{coupon}]
 *   issueCoupon(store)     {coupon, reused}
 *   redeemCoupon(code,pin) {ok, reason, attemptsLeft, coupon, storeName}
 */
import { CONFIG, isSupabaseConfigured } from './config.js?v=30';

const SESSION_KEY = 'owhoo2.session';
const DEMO_USER_KEY = 'owhoo2.demo.user';
const DEMO_COUPONS_KEY = 'owhoo2.demo.coupons';

const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));

function couponCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return 'OW2-' + s;
}

function daysFromNow(days) {
  return new Date(Date.now() + days * 86400000).toISOString();
}

/* ────────────────────────────── Demo ────────────────────────────── */
class DemoBackend {
  constructor() {
    this.mode = 'demo';
    this.user = null;
    this.listeners = [];
  }
  async init() {
    try {
      this.user = JSON.parse(localStorage.getItem(DEMO_USER_KEY) || 'null');
    } catch (e) {
      this.user = null;
    }
    return this;
  }
  onAuth(cb) {
    this.listeners.push(cb);
  }
  async getToken() {
    return null;
  }
  _emit() {
    this.listeners.forEach((f) => f(this.user));
  }
  async signIn(provider = 'demo') {
    this.user = {
      id: 'demo-' + (localStorage.getItem('owhoo2.demo.device') || (() => {
        const v = uid().slice(0, 8);
        localStorage.setItem('owhoo2.demo.device', v);
        return v;
      })()),
      nickname: '데모 손님',
      avatarUrl: '',
      provider: provider || 'demo',
    };
    localStorage.setItem(DEMO_USER_KEY, JSON.stringify(this.user));
    this._emit();
    return this.user;
  }
  /** 데모 모드의 이메일 로그인 — 서버 없이 이메일 앞부분을 닉네임으로 */
  async signInWithEmail(email) {
    const u = await this.signIn('email');
    const nick = String(email || '').split('@')[0];
    if (nick) {
      this.user.nickname = nick;
      localStorage.setItem(DEMO_USER_KEY, JSON.stringify(this.user));
      this._emit();
    }
    return this.user;
  }
  async signOut() {
    this.user = null;
    localStorage.removeItem(DEMO_USER_KEY);
    this._emit();
  }
  _all() {
    try {
      return JSON.parse(localStorage.getItem(DEMO_COUPONS_KEY) || '[]') || [];
    } catch (e) {
      return [];
    }
  }
  _save(list) {
    localStorage.setItem(DEMO_COUPONS_KEY, JSON.stringify(list));
  }
  async listCoupons() {
    if (!this.user) return [];
    const now = Date.now();
    const list = this._all().filter((c) => c.userId === this.user.id);
    let changed = false;
    list.forEach((c) => {
      if (c.status === 'active' && new Date(c.expiresAt).getTime() < now) {
        c.status = 'expired';
        changed = true;
      }
    });
    if (changed) this._save(this._all().map((c) => list.find((x) => x.id === c.id) || c));
    return list.sort((a, b) => new Date(b.issuedAt) - new Date(a.issuedAt));
  }
  async issueCoupon(store) {
    if (!this.user) throw Object.assign(new Error('login_required'), { code: 'login_required' });
    const list = this._all();
    const existing = list.find(
      (c) => c.userId === this.user.id && c.storeId === store.id && c.status === 'active'
    );
    if (existing) return { coupon: existing, reused: true };
    const coupon = {
      id: uid(),
      code: couponCode(),
      userId: this.user.id,
      storeId: store.id,
      storeName: store.name,
      storeArea: store.area,
      benefitTitle: store.passBenefit.title,
      benefitNote: store.passBenefit.note,
      status: 'active',
      issuedAt: new Date().toISOString(),
      expiresAt: daysFromNow(CONFIG.COUPON_DAYS),
      usedAt: null,
      attempts: 0,
    };
    list.push(coupon);
    this._save(list);
    return { coupon, reused: false };
  }
  async redeemCoupon(code, pin) {
    const list = this._all();
    const norm = String(code || '').trim().toUpperCase();
    const c = list.find((x) => x.code === norm);
    if (!c) return { ok: false, reason: 'not_found' };
    if (c.status === 'used') return { ok: false, reason: 'already_used', coupon: c };
    if (c.status === 'expired' || new Date(c.expiresAt).getTime() < Date.now())
      return { ok: false, reason: 'expired', coupon: c };
    if (c.attempts >= (CONFIG.DEMO_PIN_ATTEMPTS || 5)) return { ok: false, reason: 'locked', coupon: c };
    if (!/^\d{4}$/.test(String(pin || ''))) return { ok: false, reason: 'pin_required', coupon: c };
    if (String(pin) !== String(CONFIG.DEMO_PIN || '1234')) {
      c.attempts += 1;
      this._save(list);
      return {
        ok: false,
        reason: 'pin_mismatch',
        attemptsLeft: Math.max(0, (CONFIG.DEMO_PIN_ATTEMPTS || 5) - c.attempts),
        coupon: c,
      };
    }
    c.status = 'used';
    c.usedAt = new Date().toISOString();
    c.attempts = 0;
    this._save(list);
    return { ok: true, coupon: c, storeName: c.storeName };
  }
}

/* ──────────────────────────── Supabase ──────────────────────────── */
class SupabaseBackend {
  constructor() {
    this.mode = 'supabase';
    this.base = CONFIG.SUPABASE_URL.replace(/\/+$/, '');
    this.key = CONFIG.SUPABASE_ANON_KEY;
    this.session = null;
    this.user = null;
    this.listeners = [];
    this.authError = null;
  }
  onAuth(cb) {
    this.listeners.push(cb);
  }
  /** 로그인 세션의 access token (점주 센터 RPC 는 로그인 사용자만 부를 수 있다) */
  async getToken() {
    return this._token();
  }
  _emit() {
    this.listeners.forEach((f) => f(this.user));
  }
  _loadSession() {
    try {
      this.session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    } catch (e) {
      this.session = null;
    }
  }
  _saveSession(s) {
    this.session = s;
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  }
  async init() {
    this._loadSession();
    this._readRedirect();
    if (this.session && this.session.expires_at && this.session.expires_at * 1000 < Date.now() + 30000) {
      await this._refresh().catch(() => this._saveSession(null));
    }
    if (this.session) {
      try {
        this.user = await this._fetchUser();
      } catch (e) {
        this.user = null;
      }
    }
    return this;
  }
  _readRedirect() {
    const hash = location.hash || '';
    if (!hash || hash.length < 3) return;
    const p = new URLSearchParams(hash.slice(1));
    if (p.get('error')) this.authError = p.get('error_description') || p.get('error');
    const access = p.get('access_token');
    if (access) {
      this._saveSession({
        access_token: access,
        refresh_token: p.get('refresh_token'),
        expires_at: Math.floor(Date.now() / 1000) + parseInt(p.get('expires_in') || '3600', 10),
        token_type: p.get('token_type') || 'bearer',
      });
    }
    if (access || p.get('error')) {
      history.replaceState(null, '', location.pathname + location.search);
    }
  }
  async _refresh() {
    const r = await fetch(this.base + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { apikey: this.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: this.session.refresh_token }),
    });
    if (!r.ok) throw new Error('refresh_failed');
    const j = await r.json();
    this._saveSession({
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600),
      token_type: j.token_type || 'bearer',
    });
    return this.session;
  }
  async _token() {
    if (!this.session) return null;
    if (this.session.expires_at && this.session.expires_at * 1000 < Date.now() + 30000) {
      try {
        await this._refresh();
      } catch (e) {
        return null;
      }
    }
    return this.session.access_token;
  }
  async _fetchUser() {
    const t = await this._token();
    if (!t) return null;
    const r = await fetch(this.base + '/auth/v1/user', {
      headers: { apikey: this.key, Authorization: 'Bearer ' + t },
    });
    if (!r.ok) return null;
    const u = await r.json();
    const meta = u.user_metadata || {};
    return {
      id: u.id,
      nickname: meta.nickname || meta.name || meta.preferred_username || (u.email || '').split('@')[0] || '낮술 친구',
      avatarUrl: meta.avatar_url || meta.picture || '',
      provider: (u.app_metadata && u.app_metadata.provider) || 'kakao',
      email: u.email || '',
    };
  }
  /** 네이버 로그인 — Supabase Auth 에 provider 가 없어 Edge Function(naver-auth)이 코드↔세션을 교환한다.
   *  Client ID·Callback URL 은 공개값이라 여기서 바로 authorize 주소를 만들어 이동하고,
   *  돌아오는 곳은 auth/naver/callback.html (네이버 개발자센터에 등록된 Callback URL).
   */
  signInWithNaver() {
    const clientId = (CONFIG.NAVER_CLIENT_ID || '').trim();
    const callback = (CONFIG.NAVER_CALLBACK_URL || location.origin + '/auth/naver/callback.html').trim();
    const state = (() => {
      try {
        const b = new Uint8Array(16);
        crypto.getRandomValues(b);
        return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
      } catch (e) {
        return String(Date.now()) + Math.random().toString(16).slice(2, 10);
      }
    })();
    try {
      sessionStorage.setItem('owhoo2.naver.state', state);
      sessionStorage.setItem('owhoo2.naver.next', location.pathname + location.search);
    } catch (e) {}

    if (clientId) {
      location.href =
        'https://nid.naver.com/oauth2.0/authorize?response_type=code' +
        '&client_id=' + encodeURIComponent(clientId) +
        '&redirect_uri=' + encodeURIComponent(callback) +
        '&state=' + encodeURIComponent(state);
      return;
    }
    // Client ID 를 프론트에 두지 않는 환경에서는 함수가 authorize 주소로 302 한다.
    const base = (CONFIG.NAVER_AUTH_URL || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('네이버 로그인이 아직 준비되지 않았습니다.');
    location.href = base + '?start=1&state=' + encodeURIComponent(state);
  }
  /** OAuth 로그인 — provider: 'kakao' | 'google' | 'naver' (기본 kakao)
   *  next: 로그인 후 돌아왔을 때 열어 줄 화면 표시(예 'owner'). 세션 저장소에 남겨 둔다.
   */
  async signIn(provider = 'kakao', next = null) {
    try {
      if (next) sessionStorage.setItem('owhoo2.auth.next', next);
      sessionStorage.setItem('owhoo2.auth.from', location.pathname);
    } catch (e) {}
    if (provider === 'naver') {
      this.signInWithNaver();
      return;
    }
    const redirect = location.origin + location.pathname;
    // 카카오 이메일(account_email)은 비즈 앱만 동의항목 설정이 가능하므로,
    // 이메일을 요청하면 카카오가 KOE205로 막는다. 닉네임·프로필만 요청한다.
    // (Supabase 프로젝트의 「Allow users without an email」이 켜져 있어야 한다)
    const scope =
      provider === 'kakao' ? '&scope=' + encodeURIComponent('profile_nickname profile_image') : '';
    location.href =
      this.base +
      '/auth/v1/authorize?provider=' +
      encodeURIComponent(provider) +
      '&redirect_to=' +
      encodeURIComponent(redirect) +
      scope;
  }
  /** 이메일 매직링크 로그인 — Supabase /auth/v1/otp */
  async signInWithEmail(email) {
    const redirect = location.origin + location.pathname;
    const r = await fetch(this.base + '/auth/v1/otp?redirect_to=' + encodeURIComponent(redirect), {
      method: 'POST',
      headers: { apikey: this.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, create_user: true }),
    });
    if (!r.ok) {
      let msg = 'HTTP ' + r.status;
      try {
        const j = await r.json();
        msg = j.msg || j.error_description || j.error || msg;
      } catch (e) {}
      throw new Error(msg);
    }
    return true;
  }
  async signOut() {
    // 화면·세션을 먼저 즉시 비운 뒤, 서버 로그아웃은 뒤에서 마저 보낸다(로그아웃이 네트워크에 묶여 늦어지지 않게).
    const s = this.session;
    const token = s && s.access_token;
    const fresh = !!(s && s.expires_at && s.expires_at * 1000 > Date.now());
    this._saveSession(null);
    this.user = null;
    this.authError = null;
    this._emit();
    if (token && fresh) {
      fetch(this.base + '/auth/v1/logout', {
        method: 'POST',
        headers: { apikey: this.key, Authorization: 'Bearer ' + token },
      }).catch(() => {});
    }
  }
  async _rest(path, options = {}) {
    const t = await this._token();
    const headers = Object.assign(
      { apikey: this.key, 'Content-Type': 'application/json' },
      t ? { Authorization: 'Bearer ' + t } : {},
      options.headers || {}
    );
    const r = await fetch(this.base + '/rest/v1/' + path, Object.assign({}, options, { headers }));
    const text = await r.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch (e) {
      body = text;
    }
    if (!r.ok) {
      const msg = (body && (body.message || body.hint || body.error_description)) || r.status + ' ' + r.statusText;
      throw Object.assign(new Error(msg), { code: 'rest_error', status: r.status, body });
    }
    return body;
  }
  async listCoupons() {
    if (!this.user) return [];
    const rows = await this._rest(
      'coupons?select=id,code,store_id,benefit_title,benefit_note,status,issued_at,expires_at,used_at,attempts,store:stores(name,area)&order=issued_at.desc'
    );
    return (rows || []).map((r) => ({
      id: r.id,
      code: r.code,
      storeId: r.store_id,
      storeName: r.store ? r.store.name : '매장',
      storeArea: r.store ? r.store.area : '',
      benefitTitle: r.benefit_title,
      benefitNote: r.benefit_note,
      status: r.status,
      issuedAt: r.issued_at,
      expiresAt: r.expires_at,
      usedAt: r.used_at,
      attempts: r.attempts || 0,
    }));
  }
  async issueCoupon(store) {
    if (!this.user) throw Object.assign(new Error('login_required'), { code: 'login_required' });
    const res = await this._rest('rpc/issue_coupon', {
      method: 'POST',
      body: JSON.stringify({ p_store_id: store.id }),
    });
    const row = Array.isArray(res) ? res[0] : res;
    const coupon = {
      id: row.id,
      code: row.code,
      storeId: row.store_id,
      storeName: store.name,
      storeArea: store.area,
      benefitTitle: row.benefit_title,
      benefitNote: row.benefit_note,
      status: row.status,
      issuedAt: row.issued_at,
      expiresAt: row.expires_at,
      usedAt: row.used_at,
      attempts: row.attempts || 0,
    };
    return { coupon, reused: !!row.reused };
  }
  async redeemCoupon(code, pin) {
    const res = await this._rest('rpc/redeem_coupon', {
      method: 'POST',
      body: JSON.stringify({ p_code: String(code || '').trim().toUpperCase(), p_pin: String(pin || '') }),
    });
    const j = Array.isArray(res) ? res[0] : res;
    return {
      ok: !!j.ok,
      reason: j.reason || null,
      attemptsLeft: j.attempts_left,
      storeName: j.store_name,
      coupon: j.coupon
        ? {
            id: j.coupon.id,
            code: j.coupon.code,
            storeId: j.coupon.store_id,
            storeName: j.store_name,
            benefitTitle: j.coupon.benefit_title,
            status: j.coupon.status,
            usedAt: j.coupon.used_at,
          }
        : null,
    };
  }
}

export async function createBackend() {
  const b = isSupabaseConfigured() ? new SupabaseBackend() : new DemoBackend();
  await b.init();
  return b;
}

export const REASON_TEXT = {
  not_found: '쿠폰 번호를 찾을 수 없어요. 점주님께 번호를 다시 확인해 주세요.',
  already_used: '이미 사용 완료된 쿠폰이에요.',
  expired: '유효기간이 지난 쿠폰이에요.',
  locked: 'PIN 입력 횟수를 초과했어요. 매장에 문의해 주세요.',
  pin_required: '4자리 PIN을 입력해 주세요.',
  pin_mismatch: 'PIN이 맞지 않아요.',
  login_required: '로그인 후 이용할 수 있어요.',
};
