/* 오후 2시 — 점주 가입(소유 확인 · 신규 매장 등록) 어드민 승인 메일 (Supabase Edge Function `owner-approval`)
 *
 *  POST /functions/v1/owner-approval/notify   { application_id }
 *       → 신청자(로그인 사용자) 본인 확인 후 DB(owner_applications)에서 신청 정보를 조회해
 *         hoyoul@dinegroup.net 으로 [✅ 승인하기] / [❌ 반려하기] 원클릭 링크가 담긴 HTML 메일을 보낸다.
 *         링크에는 application_id·decision·만료시각을 묶은 HMAC-SHA256 서명(sig)이 붙는다.
 *  GET  /functions/v1/owner-approval/decide?id=...&decision=approve|reject&exp=...&sig=...&format=json
 *       → 서명·만료 검증 후 admin_decide_owner_claim RPC(어드민 화면과 동일 로직: store_owners 연결,
 *         new_store 매장 생성·PIN 부여, 다른 대기 신청 정리)를 실행하고 결과 JSON 을 돌려준다.
 *         메일 버튼 링크는 https://owhoo2.com/owner/approval/ 정적 페이지를 거치고, 그 페이지가
 *         이 JSON 엔드포인트를 불러 깔끔한 한글 결과 화면을 그린다(프로젝트 호스트명은 GET HTML 을
 *         text/plain 으로 바꿔 내보내기 때문). format=html 이면 같은 결과를 HTML 로도 돌려준다.
 *  GET  /functions/v1/owner-approval          → 설정 상태(health, 비밀값은 노출하지 않음)
 *
 * 필요한 시크릿 (Supabase 대시보드 > Edge Functions > Secrets)
 *   RESEND_API_KEY         Resend API 키 (메일 발송)
 *   OWNER_APPROVAL_SECRET  원클릭 링크 서명용 랜덤 문자열(32바이트 이상)
 *   OWNER_APPROVAL_TO      (선택) 받는 사람, 기본 hoyoul@dinegroup.net
 *   OWNER_APPROVAL_FROM    (선택) 보내는 사람, 기본 `오후 2시 <onboarding@resend.dev>`
 *   OWNER_APPROVAL_SITE    (선택) 기본 https://owhoo2.com
 *   OWNER_APPROVAL_TTL_DAYS (선택) 링크 유효일, 기본 30
 *
 * 보안:
 *   - service_role 키와 RESEND_API_KEY·OWNER_APPROVAL_SECRET 은 함수 안에서만 쓰고 응답·로그·메일에 내보내지 않는다.
 *   - notify 는 로그인한 신청자 본인(token 의 user.id == owner_applications.user_id)만 호출할 수 있다.
 *   - decide 는 서명이 맞고 만료 전인 링크만 처리한다. 이미 처리된 신청은 다시 처리하지 않는다.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || '';
const APPROVAL_SECRET = Deno.env.get('OWNER_APPROVAL_SECRET') || '';
const ADMIN_TO = Deno.env.get('OWNER_APPROVAL_TO') || 'hoyoul@dinegroup.net';
const MAIL_FROM = Deno.env.get('OWNER_APPROVAL_FROM') || '오후 2시 <onboarding@resend.dev>';
const SITE = (Deno.env.get('OWNER_APPROVAL_SITE') || 'https://owhoo2.com').replace(/\/+$/, '');
const TTL_DAYS = Math.min(365, Math.max(1, parseInt(Deno.env.get('OWNER_APPROVAL_TTL_DAYS') || '30', 10) || 30));
const NOTIFY_COOLDOWN_MS = 5 * 60 * 1000; // 같은 신청 메일은 5분에 한 번만
const LICENSE_URL_SECONDS = 7 * 24 * 60 * 60; // 사업자등록증 임시 열람 링크 7일

const ALLOWED_ORIGINS = [
  'https://owhoo2.com',
  'https://www.owhoo2.com',
  'http://localhost:3000',
  'http://127.0.0.1:5500',
];

function corsHeaders(origin: string | null) {
  const allow = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
  };
}

function json(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function htmlResponse(html: string, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
    },
  });
}

function adminClient() {
  return createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
}

/* ───────────── 공통 유틸 ───────────── */
const enc = new TextEncoder();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esc(v: unknown): string {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** HMAC-SHA256(secret, "v1.{id}.{decision}.{exp}") → base64url */
async function signPayload(id: string, decision: string, exp: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(APPROVAL_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`v1.${id}.${decision}.${exp}`));
  return b64url(new Uint8Array(mac));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function fmtKst(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch (_) {
    return String(iso);
  }
}

type StoreJoin = { id: number; name: string; area: string | null; address: string | null };

type AppRow = {
  id: string;
  kind: string;
  status: string;
  store_id: number | null;
  business_name: string | null;
  business_number: string | null;
  owner_name: string | null;
  phone: string | null;
  address: string | null;
  license_path: string | null;
  note: string | null;
  payload: Record<string, any> | null;
  created_at: string;
  decided_at?: string | null;
  reject_reason?: string | null;
  user_id: string | null;
  notify_sent_at?: string | null;
  user_email?: string;
  store?: StoreJoin | StoreJoin[] | null;
};

function storeOf(app: AppRow): StoreJoin | null {
  const s = app.store;
  if (!s) return null;
  return Array.isArray(s) ? s[0] || null : s;
}

function storeName(app: AppRow): string {
  const s = storeOf(app);
  return s?.name || app.business_name || (app.payload && app.payload.name) || '이름 없는 매장';
}

function storeArea(app: AppRow): string {
  const s = storeOf(app);
  return (s && s.area) || (app.payload && app.payload.area) || '';
}

function kindLabel(kind: string): string {
  return kind === 'new_store' ? '새 매장 등록 신청' : '매장 소유 확인 신청';
}

function reasonKo(reason: string): string {
  const map: Record<string, string> = {
    claim_not_found: '신청을 찾을 수 없습니다.',
    not_pending: '이미 처리된 신청입니다.',
    store_missing: '연결할 매장이 없어 처리하지 못했습니다.',
    store_not_found: '매장을 찾을 수 없습니다.',
    store_taken: '이미 다른 점주가 소유 확인된 매장입니다. admin.html에서 확인해 주세요.',
    bad_decision: '잘못된 처리 요청입니다.',
    unauthorized: '서버 설정(admin_key)을 확인할 수 없어 처리하지 못했습니다.',
  };
  return map[reason] || reason;
}

/* ───────────── 신청 정보 조회 ───────────── */
async function loadApplication(admin: ReturnType<typeof adminClient>, id: string): Promise<AppRow | null> {
  const { data, error } = await admin
    .from('owner_applications')
    .select(
      'id,kind,status,store_id,business_name,business_number,owner_name,phone,address,license_path,note,payload,created_at,decided_at,reject_reason,user_id,notify_sent_at,store:stores(id,name,area,address)'
    )
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`load_application:${error.message}`);
  return (data as unknown as AppRow) || null;
}

/* ───────────── 메일 본문 ───────────── */
function buildEmailHtml(app: AppRow, approveUrl: string, rejectUrl: string, licenseUrl: string, exp: number): string {
  const name = storeName(app);
  const area = storeArea(app);
  const kind = kindLabel(app.kind);
  const payload = app.payload || {};
  const category = payload.category || '';
  const rows: Array<[string, string]> = [
    ['구분', kind],
    ['매장명', name],
    ['지역', area || '—'],
    ['주소', app.address || '—'],
    ['사업자등록번호', app.business_number || '—'],
    ['대표자', app.owner_name || '—'],
    ['연락처', app.phone || '—'],
    ['신청자 이메일', app.user_email || '—'],
    ['신청 시각', fmtKst(app.created_at)],
  ];
  if (category) rows.push(['업종', category]);
  if (app.note) rows.push(['메모', app.note]);
  const beerstacksJoin =
    payload.beerstacksSignup === true ||
    /비어스택스/.test(String(app.note || '')) ||
    /비어스택스/.test(String(payload.note || ''));
  if (beerstacksJoin) rows.push(['비어스택스 동시 가입', '신청 포함 ✓ (사업자등록증 정보 연계 동의)']);

  const detailRows = rows
    .map(
      ([k, v]) =>
        `<tr>
          <td style="padding:9px 0;border-bottom:1px solid #EFECE6;width:122px;color:#71717A;font-size:13px;vertical-align:top;white-space:nowrap;">${esc(k)}</td>
          <td style="padding:9px 0;border-bottom:1px solid #EFECE6;color:#18181B;font-size:14px;font-weight:600;word-break:break-word;">${esc(v)}</td>
        </tr>`
    )
    .join('');

  const licenseBlock = app.license_path
    ? `<div style="margin:18px 0 0;padding:14px 16px;background:#FAF9F6;border:1px solid #EFECE6;border-radius:12px;">
        <div style="font-size:12px;color:#71717A;margin-bottom:6px;">사업자등록증</div>
        ${
          licenseUrl
            ? `<a href="${esc(licenseUrl)}" target="_blank" style="color:#EA580C;font-weight:700;font-size:14px;text-decoration:underline;">📄 사업자등록증 보기 (7일 유효)</a>`
            : `<span style="font-size:13px;color:#52525B;">첨부 파일 경로: <code>${esc(app.license_path)}</code></span>`
        }
        <div style="font-size:11px;color:#A1A1AA;margin-top:6px;word-break:break-all;">${esc(app.license_path)}</div>
      </div>`
    : '';

  const expDate = fmtKst(new Date(exp * 1000).toISOString());

  return `<!DOCTYPE html>
<html lang="ko">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${esc(kind)} — ${esc(name)}</title></head>
<body style="margin:0;padding:0;background:#F4F1EA;font-family:'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',Arial,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(name)} · ${esc(kind)} — 승인 또는 반려를 눌러 주세요.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F1EA;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF;border-radius:18px;overflow:hidden;border:1px solid #E7E2D8;">
        <tr><td style="background:#18181B;padding:20px 26px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
            <td style="color:#FFFFFF;font-size:20px;font-weight:800;letter-spacing:-0.3px;">오후 <span style="color:#FB923C;">2</span>시</td>
            <td align="right" style="color:#A1A1AA;font-size:12px;">점주 승인 요청</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:26px 26px 8px;">
          <div style="display:inline-block;background:#FFF7ED;color:#C2410C;font-size:12px;font-weight:700;padding:5px 10px;border-radius:999px;">${esc(kind)}</div>
          <h1 style="margin:12px 0 4px;font-size:22px;line-height:1.35;color:#18181B;letter-spacing:-0.4px;">${esc(name)}</h1>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#52525B;">점주가 매장 확인을 신청했습니다. 아래 내용을 확인하고 <b>승인</b> 또는 <b>반려</b>를 눌러 주세요. 버튼을 누르면 <b>즉시 처리</b>됩니다.</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #EFECE6;">${detailRows}</table>
          ${licenseBlock}
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 6px;"><tr>
            <td align="center" style="padding:0 6px 0 0;width:50%;">
              <a href="${esc(approveUrl)}" target="_blank" rel="noopener" style="display:block;padding:15px 10px;background:#16A34A;color:#FFFFFF;font-size:16px;font-weight:800;text-decoration:none;border-radius:12px;text-align:center;">✅ 승인하기</a>
            </td>
            <td align="center" style="padding:0 0 0 6px;width:50%;">
              <a href="${esc(rejectUrl)}" target="_blank" rel="noopener" style="display:block;padding:15px 10px;background:#DC2626;color:#FFFFFF;font-size:16px;font-weight:800;text-decoration:none;border-radius:12px;text-align:center;">❌ 반려하기</a>
            </td>
          </tr></table>
          <p style="margin:12px 0 0;font-size:12px;line-height:1.6;color:#71717A;">
            · 승인하면 이 계정이 <b>${esc(name)}</b>의 점주로 연결되어 혜택·영업시간·사진을 바로 고칠 수 있게 됩니다.<br/>
            · 반려는 사유 입력 없이 처리됩니다. 반려 사유를 남기려면 <a href="${SITE}/admin.html#claims" style="color:#EA580C;">어드민 페이지</a>에서 처리해 주세요.<br/>
            · 이 링크는 <b>${expDate}</b>까지 유효합니다. 만료되면 어드민 페이지에서 처리할 수 있습니다.
          </p>
        </td></tr>
        <tr><td style="padding:8px 26px 24px;">
          <a href="${SITE}/admin.html#claims" style="display:inline-block;font-size:13px;color:#52525B;text-decoration:underline;">어드민 페이지에서 보기 ↗</a>
        </td></tr>
        <tr><td style="background:#FAF9F6;padding:16px 26px;border-top:1px solid #EFECE6;">
          <div style="font-size:11px;line-height:1.6;color:#A1A1AA;">이 메일은 오후 2시(owhoo2.com) 점주 가입 신청이 접수되면 자동으로 발송됩니다.<br/>문의: hoyoul@dinegroup.net</div>
        </td></tr>
      </table>
      <div style="font-size:11px;color:#A1A1AA;margin-top:14px;">© 오후 2시 · Owhoo 2</div>
    </td></tr>
  </table>
</body>
</html>`;
}

function buildEmailText(app: AppRow, approveUrl: string, rejectUrl: string, licenseUrl: string, exp: number): string {
  const payload = app.payload || {};
  const lines = [
    `[오후 2시] ${kindLabel(app.kind)} — ${storeName(app)}`,
    '',
    `매장명: ${storeName(app)}`,
    `지역: ${storeArea(app) || '—'}`,
    `주소: ${app.address || '—'}`,
    `사업자등록번호: ${app.business_number || '—'}`,
    `대표자: ${app.owner_name || '—'}`,
    `연락처: ${app.phone || '—'}`,
    `신청자 이메일: ${app.user_email || '—'}`,
    `신청 시각: ${fmtKst(app.created_at)}`,
    app.license_path ? `사업자등록증: ${licenseUrl || app.license_path}` : '',
    (payload.beerstacksSignup === true || /비어스택스/.test(String(app.note || '')) || /비어스택스/.test(String(payload.note || '')))
      ? '비어스택스 동시 가입: 신청 포함 ✓ (사업자등록증 정보 연계 동의)'
      : '',
    app.note ? `메모: ${app.note}` : '',
    '',
    `승인하기: ${approveUrl}`,
    `반려하기: ${rejectUrl}`,
    '',
    `링크 유효기간: ${fmtKst(new Date(exp * 1000).toISOString())}까지` ,
    `어드민 페이지: ${SITE}/admin.html#claims`,
  ].filter((x) => x !== '');
  return lines.join('\n');
}

type SendResult = { ok: boolean; id?: string; error?: string };

async function sendMail(subject: string, html: string, text: string): Promise<SendResult> {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: MAIL_FROM, to: [ADMIN_TO], subject, html, text }),
  });
  let body: any = null;
  try {
    body = await r.json();
  } catch (_) {
    body = null;
  }
  if (!r.ok) {
    const msg = (body && (body.message || body.name)) || `HTTP ${r.status}`;
    return { ok: false, error: String(msg) };
  }
  return { ok: true, id: body && body.id };
}

/* ───────────── POST /notify ───────────── */
async function handleNotify(req: Request, origin: string | null) {
  if (!RESEND_API_KEY || !APPROVAL_SECRET) {
    return json(
      {
        ok: false,
        error: 'not_configured',
        message: '메일 발송 키(RESEND_API_KEY) 또는 서명 비밀값(OWNER_APPROVAL_SECRET)이 Supabase 시크릿에 없습니다.',
      },
      503,
      origin
    );
  }
  let body: any = {};
  try {
    body = await req.json();
  } catch (_) {
    return json({ ok: false, error: 'bad_request' }, 400, origin);
  }
  const id = String(body.application_id || '').trim().toLowerCase();
  if (!UUID_RE.test(id)) return json({ ok: false, error: 'bad_application_id' }, 400, origin);

  const authHeader = req.headers.get('authorization') || '';
  const token = /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim() || '';
  if (!token) return json({ ok: false, error: 'unauthorized' }, 401, origin);

  const admin = adminClient();
  let user: { id: string; email?: string } | null = null;
  try {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user) return json({ ok: false, error: 'unauthorized' }, 401, origin);
    user = data.user as any;
  } catch (_) {
    return json({ ok: false, error: 'unauthorized' }, 401, origin);
  }

  let app: AppRow | null = null;
  try {
    app = await loadApplication(admin, id);
  } catch (e) {
    console.error('[owner-approval] load failed', e instanceof Error ? e.message : String(e));
    return json({ ok: false, error: 'load_failed' }, 500, origin);
  }
  if (!app) return json({ ok: false, error: 'claim_not_found' }, 404, origin);
  if (!app.user_id || app.user_id !== user.id) return json({ ok: false, error: 'forbidden' }, 403, origin);
  if (app.status !== 'pending') return json({ ok: true, sent: false, reason: 'not_pending' }, 200, origin);

  if (app.notify_sent_at) {
    const last = Date.parse(app.notify_sent_at);
    if (Number.isFinite(last) && Date.now() - last < NOTIFY_COOLDOWN_MS) {
      return json({ ok: true, sent: false, reason: 'recently_notified' }, 200, origin);
    }
  }

  // 신청자 이메일
  let applicantEmail = '';
  if (app.user_id) {
    try {
      const { data: u } = await admin.auth.admin.getUserById(app.user_id);
      applicantEmail = (u && u.user && u.user.email) || '';
    } catch (_) {
      applicantEmail = '';
    }
  }
  app.user_email = applicantEmail || user.email || '';

  // 사업자등록증 임시 열람 링크(비공개 버킷, 7일)
  let licenseUrl = '';
  if (app.license_path) {
    try {
      const { data: signed } = await admin.storage.from('business-licenses').createSignedUrl(app.license_path, LICENSE_URL_SECONDS);
      if (signed && signed.signedUrl) licenseUrl = signed.signedUrl;
    } catch (_) {
      licenseUrl = '';
    }
  }

  const exp = Math.floor(Date.now() / 1000) + TTL_DAYS * 86400;
  const sigApprove = await signPayload(id, 'approve', exp);
  const sigReject = await signPayload(id, 'reject', exp);
  const q = (decision: string, sig: string) =>
    `${SITE}/owner/approval/?id=${encodeURIComponent(id)}&decision=${decision}&exp=${exp}&sig=${encodeURIComponent(sig)}`;
  const approveUrl = q('approve', sigApprove);
  const rejectUrl = q('reject', sigReject);

  const subject = `[오후 2시] ${kindLabel(app.kind)} — ${storeName(app)}${storeArea(app) ? ' (' + storeArea(app) + ')' : ''}`;
  const html = buildEmailHtml(app, approveUrl, rejectUrl, licenseUrl, exp);
  const text = buildEmailText(app, approveUrl, rejectUrl, licenseUrl, exp);

  let sent: SendResult;
  try {
    sent = await sendMail(subject, html, text);
  } catch (e) {
    console.error('[owner-approval] resend failed', e instanceof Error ? e.message : String(e));
    sent = { ok: false, error: 'network' };
  }
  if (!sent.ok) {
    console.error('[owner-approval] mail send failed:', sent.error);
    return json({ ok: false, error: 'mail_send_failed', message: sent.error || '' }, 502, origin);
  }

  try {
    await admin.from('owner_applications').update({ notify_sent_at: new Date().toISOString() }).eq('id', id);
  } catch (_) {
    /* 발송 기록 실패는 메일 발송 성공을 되돌리지 않는다 */
  }

  return json({ ok: true, sent: true, application_id: id }, 200, origin);
}

/* ───────────── GET /decide ───────────── */
type DecideOutcome = {
  ok: boolean;
  decision?: string;
  store_id?: number;
  store_name?: string;
  store_pin?: string;
  status?: number;
  title: string;
  message: string;
  details?: Array<[string, string]>;
  tone: 'ok' | 'reject' | 'info' | 'error';
};

function resultPage(outcome: DecideOutcome): string {
  const toneColor: Record<string, string> = {
    ok: '#16A34A',
    reject: '#DC2626',
    info: '#EA580C',
    error: '#DC2626',
  };
  const icon: Record<string, string> = { ok: '✅', reject: '❌', info: 'ℹ️', error: '⚠️' };
  const color = toneColor[outcome.tone] || '#EA580C';
  const rows = (outcome.details || [])
    .filter(([, v]) => v != null && String(v) !== '')
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #EFECE6;color:#71717A;font-size:13px;white-space:nowrap;width:110px;vertical-align:top;">${esc(k)}</td><td style="padding:8px 0;border-bottom:1px solid #EFECE6;color:#18181B;font-size:14px;font-weight:600;word-break:break-word;">${esc(v)}</td></tr>`
    )
    .join('');
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>${esc(outcome.title)} · 오후 2시</title>
</head>
<body style="margin:0;padding:0;background:#F4F1EA;font-family:'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',Arial,sans-serif;">
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 14px;box-sizing:border-box;">
    <div style="width:100%;max-width:460px;background:#FFFFFF;border:1px solid #E7E2D8;border-radius:20px;overflow:hidden;box-shadow:0 8px 30px rgba(24,24,27,0.06);">
      <div style="background:#18181B;padding:16px 22px;color:#FFFFFF;font-size:18px;font-weight:800;letter-spacing:-0.3px;">오후 <span style="color:#FB923C;">2</span>시 <span style="font-size:12px;font-weight:500;color:#A1A1AA;margin-left:4px;">점주 승인</span></div>
      <div style="padding:28px 22px 24px;text-align:center;">
        <div style="width:64px;height:64px;border-radius:50%;background:${color}14;margin:0 auto 14px;line-height:64px;font-size:30px;">${icon[outcome.tone] || 'ℹ️'}</div>
        <h1 style="margin:0 0 8px;font-size:21px;line-height:1.35;color:#18181B;letter-spacing:-0.4px;">${esc(outcome.title)}</h1>
        <p style="margin:0 0 18px;font-size:14px;line-height:1.65;color:#52525B;white-space:pre-line;">${esc(outcome.message)}</p>
        ${rows ? `<table style="width:100%;text-align:left;border-top:1px solid #EFECE6;margin-bottom:18px;">${rows}</table>` : ''}
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          <a href="${SITE}/admin.html#claims" style="display:inline-block;padding:12px 18px;background:#18181B;color:#FFFFFF;font-size:14px;font-weight:700;text-decoration:none;border-radius:11px;">어드민 페이지에서 보기</a>
          <a href="${SITE}/" style="display:inline-block;padding:12px 18px;background:#FFFFFF;color:#18181B;font-size:14px;font-weight:700;text-decoration:none;border-radius:11px;border:1px solid #E4E4E7;">오후 2시 홈</a>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function handleDecide(url: URL, wantsHtml: boolean, origin: string | null): Promise<Response> {
  const id = (url.searchParams.get('id') || '').trim().toLowerCase();
  const decision = (url.searchParams.get('decision') || '').trim().toLowerCase();
  const expRaw = (url.searchParams.get('exp') || '').trim();
  const sig = (url.searchParams.get('sig') || '').trim();

  // CORS 응답은 요청 Origin 을 그대로 돌려준다(owhoo2.com 정적 결과 페이지가 fetch 로 부른다).
  const respond = (outcome: DecideOutcome, status: number, html: boolean) => {
    if (html) return htmlResponse(resultPage(outcome), status);
    return new Response(
      JSON.stringify({
        ok: outcome.ok,
        tone: outcome.tone,
        title: outcome.title,
        message: outcome.message,
        details: (outcome.details || []).map(([label, value]) => ({ label, value })),
        decision: outcome.decision || '',
        store_name: outcome.store_name || '',
        store_id: outcome.store_id ?? null,
        store_pin: outcome.store_pin || '',
      }),
      {
        status,
        headers: {
          'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
          'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          Vary: 'Origin',
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      }
    );
  };

  if (!APPROVAL_SECRET) {
    return respond(
      {
        ok: false,
        tone: 'error',
        title: '메일 링크 설정 오류',
        message: '서명 비밀값(OWNER_APPROVAL_SECRET)이 설정되지 않아 링크를 확인할 수 없습니다.',
      },
      503,
      wantsHtml
    );
  }
  if (!UUID_RE.test(id) || (decision !== 'approve' && decision !== 'reject') || !/^\d{9,12}$/.test(expRaw) || !sig) {
    return respond(
      { ok: false, tone: 'error', title: '잘못된 링크입니다', message: '주소가 올바르지 않습니다. 메일의 버튼을 다시 눌러 주세요.' },
      400,
      wantsHtml
    );
  }
  const exp = parseInt(expRaw, 10);
  const expected = await signPayload(id, decision, exp);
  if (!safeEqual(sig, expected)) {
    return respond(
      {
        ok: false,
        tone: 'error',
        title: '유효하지 않은 링크입니다',
        message: '서명이 일치하지 않습니다. 메일의 버튼을 그대로 눌러 주셨는지 확인해 주세요.',
      },
      403,
      wantsHtml
    );
  }
  if (Math.floor(Date.now() / 1000) > exp) {
    return respond(
      {
        ok: false,
        tone: 'error',
        title: '링크가 만료되었습니다',
        message: '메일의 승인 링크 유효기간이 지났습니다. 어드민 페이지에서 직접 처리해 주세요.',
      },
      410,
      wantsHtml
    );
  }

  const admin = adminClient();
  let app: AppRow | null = null;
  try {
    app = await loadApplication(admin, id);
  } catch (e) {
    console.error('[owner-approval] decide load failed', e instanceof Error ? e.message : String(e));
    return respond(
      { ok: false, tone: 'error', title: '신청 정보를 읽지 못했습니다', message: '잠시 후 다시 시도하거나 어드민 페이지에서 처리해 주세요.' },
      500,
      wantsHtml
    );
  }
  if (!app) {
    return respond(
      { ok: false, tone: 'error', title: '신청을 찾을 수 없습니다', message: '삭제되었거나 존재하지 않는 신청입니다.' },
      404,
      wantsHtml
    );
  }

  const name = storeName(app);
  if (app.status !== 'pending') {
    const done = app.status === 'approved';
    return respond(
      {
        ok: true,
        tone: done ? 'ok' : 'reject',
        decision: done ? 'approve' : 'reject',
        store_name: name,
        title: done ? '이미 승인 처리된 신청입니다' : '이미 반려 처리된 신청입니다',
        message: '이 신청은 이미 처리되어 다시 바꾸지 않았습니다.',
        details: [
          ['매장명', name],
          ['상태', done ? '승인' : '반려'],
          ['처리 시각', fmtKst(app.decided_at)],
          ...(app.reject_reason ? ([['사유', app.reject_reason]] as Array<[string, string]>) : []),
        ],
      },
      200,
      wantsHtml
    );
  }

  // 어드민 화면과 같은 RPC(admin_decide_owner_claim)를 호출한다 — 매장 소유 연결·신규 매장 생성·PIN 부여 로직 그대로.
  let adminKey = '';
  try {
    const { data: keyRow } = await admin.from('app_settings').select('value').eq('key', 'admin_key').maybeSingle();
    adminKey = (keyRow && (keyRow as any).value) || '';
  } catch (_) {
    adminKey = '';
  }
  if (!adminKey) {
    return respond(
      { ok: false, tone: 'error', title: '처리하지 못했습니다', message: 'admin_key 설정을 읽지 못했습니다. 어드민 페이지에서 처리해 주세요.' },
      500,
      wantsHtml
    );
  }

  const { data: rpc, error: rpcError } = await admin.rpc('admin_decide_owner_claim', {
    p_claim_id: id,
    p_decision: decision,
    p_key: adminKey,
    p_reason: null,
  });
  if (rpcError) {
    console.error('[owner-approval] decide rpc failed', rpcError.message);
    return respond(
      { ok: false, tone: 'error', title: '처리하지 못했습니다', message: '일시적인 오류가 났습니다. 어드민 페이지에서 다시 시도해 주세요.' },
      500,
      wantsHtml
    );
  }
  const res = (rpc || {}) as Record<string, any>;
  if (!res.ok) {
    if (res.reason === 'not_pending') {
      return respond(
        {
          ok: true,
          tone: 'info',
          store_name: name,
          title: '이미 처리된 신청입니다',
          message: '다른 곳에서 먼저 처리되어 상태를 바꾸지 않았습니다.',
          details: [
            ['매장명', name],
            ['현재 상태', String(res.status || '')],
          ],
        },
        200,
        wantsHtml
      );
    }
    return respond(
      {
        ok: false,
        tone: 'error',
        title: '처리하지 못했습니다',
        message: reasonKo(String(res.reason || 'unknown')),
        details: [['매장명', name]],
      },
      400,
      wantsHtml
    );
  }

  if (decision === 'reject') {
    return respond(
      {
        ok: true,
        tone: 'reject',
        decision: 'reject',
        store_name: name,
        title: '반려 처리되었습니다',
        message: '신청자에게는 사장님 센터에 「반려」로 표시됩니다. 반려 사유를 남기려면 어드민 페이지에서 신청을 확인해 주세요.',
        details: [
          ['매장명', name],
          ['구분', kindLabel(app.kind)],
          ['처리 시각', fmtKst(new Date().toISOString())],
        ],
      },
      200,
      wantsHtml
    );
  }

  const isNew = app.kind === 'new_store';
  const details: Array<[string, string]> = [
    ['매장명', String(res.store_name || name)],
    ['구분', kindLabel(app.kind)],
    ['매장 번호', res.store_id != null ? '#' + String(res.store_id) : ''],
  ];
  if (res.store_pin) details.push(['매장 PIN', String(res.store_pin) + ' (점주에게 안내해 주세요)']);
  details.push(['처리 시각', fmtKst(new Date().toISOString())]);

  return respond(
    {
      ok: true,
      tone: 'ok',
      decision: 'approve',
      store_id: res.store_id != null ? Number(res.store_id) : undefined,
      store_name: String(res.store_name || name),
      store_pin: res.store_pin ? String(res.store_pin) : '',
      title: '승인 처리되었습니다',
      message: isNew
        ? '새 매장이 생성되고 신청 계정에 점주 권한이 연결되었습니다.\n매장은 권역·좌표 보정 후 손님 화면 목록에 노출됩니다. 점주가 사장님 센터를 새로고침하면 바로 혜택·영업시간·사진을 고칠 수 있어요.'
        : '신청 계정이 이 매장의 점주로 연결되었습니다.\n점주가 사장님 센터를 새로고침하면 바로 혜택·영업시간·사진을 고칠 수 있어요.',
      details,
    },
    200,
    wantsHtml
  );
}

/* ───────────── 엔트리 ───────────── */
Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin');
  const url = new URL(req.url);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(origin) });
  }

  try {
    const path = url.pathname.replace(/\/+$/, '');
    const afterFn = path.includes('/owner-approval') ? path.slice(path.indexOf('/owner-approval') + '/owner-approval'.length) : path;

    // health / 설정 상태 (비밀값 자체는 노출하지 않는다)
    if (req.method === 'GET' && (afterFn === '' || afterFn === '/' || url.searchParams.has('health'))) {
      return json(
        {
          ok: true,
          service: 'owhoo2-owner-approval',
          mail_configured: !!RESEND_API_KEY,
          secret_configured: !!APPROVAL_SECRET,
          to_set: !!ADMIN_TO,
          from_set: !!MAIL_FROM,
          site: SITE,
          link_ttl_days: TTL_DAYS,
        },
        200,
        origin
      );
    }

    if (req.method === 'GET' && (afterFn === '/decide' || url.searchParams.get('action') === 'decide')) {
      const fmt = (url.searchParams.get('format') || '').toLowerCase();
      const accept = (req.headers.get('accept') || '').toLowerCase();
      const wantsHtml = fmt === 'html' || (fmt !== 'json' && accept.includes('text/html') && !accept.includes('application/json'));
      return await handleDecide(url, wantsHtml, origin);
    }

    if (req.method === 'POST' && (afterFn === '/notify' || url.searchParams.get('action') === 'notify')) {
      return await handleNotify(req, origin);
    }

    return json({ ok: false, error: 'not_found' }, 404, origin);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[owner-approval]', message);
    return json({ ok: false, error: 'server_error', message }, 500, origin);
  }
});
