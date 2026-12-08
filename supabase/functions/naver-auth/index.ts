/* 오후 2시 — 네이버 로그인 ↔ Supabase 세션 교환 (Supabase Edge Function)
 *
 * Supabase Auth 는 네이버를 OAuth provider 로 지원하지 않는다(provider=naver → Unsupported provider).
 * 그래서 네이버 OAuth 는 이 함수가 직접 처리하고, 끝에서 Supabase 사용자·세션을 발급한다.
 *
 *   GET  ?start=1&state=<hex>&next=/경로   → 네이버 로그인 화면으로 302
 *   POST { code, state }                  → { ok, session:{access_token,refresh_token,expires_in,token_type}, user:{...} }
 *   GET  (파라미터 없음)                   → 설정 상태(health) — 비밀값은 노출하지 않는다
 *
 * 필요한 시크릿 (Supabase 대시보드 > Edge Functions > Secrets)
 *   NAVER_CLIENT_ID      네이버 개발자센터 앱 Client ID
 *   NAVER_CLIENT_SECRET  네이버 개발자센터 앱 Client Secret  (코드·리포지토리에 절대 넣지 않는다)
 *   NAVER_SITE_URL       (선택) 기본 https://owhoo2.com
 *   NAVER_EMAIL_DOMAIN   (선택) 기본 naver.oauth.owhoo2.com — 네이버 계정의 내부 식별 이메일 도메인
 *
 * 네이버 개발자센터 앱 설정값
 *   사용 API: 네이버 로그인 / 제공 정보: 별명·프로필사진 (회원이름·이메일은 검수 필요 → 쓰지 않음)
 *   Callback URL: https://owhoo2.com/auth/naver/callback.html
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const SITE = (Deno.env.get('NAVER_SITE_URL') || 'https://owhoo2.com').replace(/\/+$/, '');
const CALLBACK = `${SITE}/auth/naver/callback.html`;
const EMAIL_DOMAIN = Deno.env.get('NAVER_EMAIL_DOMAIN') || 'naver.oauth.owhoo2.com';
const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';
const CLIENT_ID = Deno.env.get('NAVER_CLIENT_ID') || '';
const CLIENT_SECRET = Deno.env.get('NAVER_CLIENT_SECRET') || '';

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

function fail(code: string, message: string, status = 400, origin: string | null = null, extra: Record<string, unknown> = {}) {
  return json({ ok: false, error: code, message, ...extra }, status, origin);
}

function randomState() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 네이버 code → access_token */
async function exchangeCode(code: string, state: string) {
  const qs = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    code,
    state,
  });
  const r = await fetch(`https://nid.naver.com/oauth2.0/token?${qs.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
  });
  const text = await r.text();
  let body: Record<string, any> = {};
  try {
    body = JSON.parse(text);
  } catch (_) {
    /* 네이버는 가끔 폼 인코딩으로도 답한다 */
    body = Object.fromEntries(new URLSearchParams(text));
  }
  if (body.error || !body.access_token) {
    throw new Error(`naver_token:${body.error || 'no_access_token'} ${body.error_description || ''}`.trim());
  }
  return body.access_token as string;
}

/** 네이버 access_token → 프로필 */
async function fetchProfile(accessToken: string) {
  const r = await fetch('https://openapi.naver.com/v1/nid/me', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const body = await r.json();
  if (!r.ok || body.resultcode !== '00' || !body.response || !body.response.id) {
    throw new Error(`naver_profile:${body.resultcode || r.status} ${body.message || ''}`.trim());
  }
  return body.response as { id: string; nickname?: string; name?: string; profile_image?: string; email?: string };
}

/** Supabase 사용자 확보(없으면 생성) → 매직링크 토큰으로 실제 세션 발급 */
async function issueSession(profile: { id: string; nickname?: string; name?: string; profile_image?: string }) {
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const email = `naver_${profile.id}@${EMAIL_DOMAIN}`;
  const userMetadata = {
    nickname: profile.nickname || profile.name || '낮술 친구',
    name: profile.name || profile.nickname || '',
    avatar_url: profile.profile_image || '',
    provider: 'naver',
    naver_id: profile.id,
  };

  let link = await admin.auth.admin.generateLink({ type: 'magiclink', email });

  if (link.error || !link.data?.properties?.hashed_token) {
    const created = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: userMetadata,
      app_metadata: { provider: 'naver', providers: ['naver'] },
    });
    if (created.error && !/already/i.test(created.error.message)) {
      throw new Error(`supabase_create:${created.error.message}`);
    }
    link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    if (link.error || !link.data?.properties?.hashed_token) {
      throw new Error(`supabase_link:${link.error?.message || 'no_hashed_token'}`);
    }
  } else if (link.data?.user?.id) {
    // 닉네임·프로필 사진이 바뀌었을 수 있으니 갱신(실패해도 로그인은 계속)
    await admin.auth.admin.updateUserById(link.data.user.id, { user_metadata: userMetadata }).catch(() => {});
  }

  const hashedToken = link.data!.properties!.hashed_token as string;
  const actionLink = (link.data!.properties as any).action_link as string | undefined;

  // hashed_token → 세션 (서버에서 바로 교환해 URL 해시로 토큰을 흘리지 않는다)
  const verifyBodies = [
    { type: 'magiclink', token: hashedToken, email },
    { type: 'magiclink', token: hashedToken },
  ];
  for (const key of [SERVICE_KEY, ANON_KEY]) {
    if (!key) continue;
    for (const payload of verifyBodies) {
      const vr = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify(payload),
      });
      const text = await vr.text();
      let body: any = {};
      try {
        body = JSON.parse(text);
      } catch (_) {
        body = {};
      }
      if (vr.ok && body.access_token) {
        return {
          session: {
            access_token: body.access_token,
            refresh_token: body.refresh_token,
            expires_in: body.expires_in || 3600,
            token_type: body.token_type || 'bearer',
          },
          user: body.user || link.data!.user || null,
        };
      }
    }
  }

  // 마지막 수단: 액션 링크를 그대로 넘겨 브라우저가 Supabase 를 거쳐 해시로 세션을 받게 한다.
  if (actionLink) {
    return { action_link: actionLink, user: link.data!.user || null };
  }
  throw new Error('supabase_verify:세션을 만들지 못했습니다');
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin');
  const url = new URL(req.url);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(origin) });
  }

  try {
    // 1) 로그인 시작 — 네이버 인증 화면으로 302
    if (req.method === 'GET' && url.searchParams.get('start')) {
      if (!CLIENT_ID || !CLIENT_SECRET) {
        return fail(
          'not_configured',
          '네이버 앱 키(NAVER_CLIENT_ID/NAVER_CLIENT_SECRET)가 Supabase 시크릿에 등록되지 않았습니다.',
          503,
          origin
        );
      }
      const rawState = url.searchParams.get('state') || '';
      const state = /^[a-f0-9]{8,64}$/i.test(rawState) ? rawState : randomState();
      const authorize =
        'https://nid.naver.com/oauth2.0/authorize?' +
        new URLSearchParams({
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: CALLBACK,
          state,
        }).toString();
      return new Response(null, {
        status: 302,
        headers: { ...corsHeaders(origin), Location: authorize, 'Cache-Control': 'no-store' },
      });
    }

    // 2) 콜백 — code 를 세션으로 교환
    if (req.method === 'POST') {
      let payload: any = {};
      try {
        payload = await req.json();
      } catch (_) {
        return fail('bad_request', 'JSON 본문이 필요합니다.', 400, origin);
      }
      const code = String(payload.code || '').trim();
      const state = String(payload.state || '').trim();
      if (!code) return fail('no_code', '네이버 인증 코드가 없습니다.', 400, origin);
      if (!CLIENT_ID || !CLIENT_SECRET) {
        return fail(
          'not_configured',
          '네이버 앱 키(NAVER_CLIENT_ID/NAVER_CLIENT_SECRET)가 Supabase 시크릿에 등록되지 않았습니다.',
          503,
          origin
        );
      }

      const accessToken = await exchangeCode(code, state);
      const profile = await fetchProfile(accessToken);
      const result = await issueSession(profile);

      return json(
        {
          ok: true,
          ...result,
          profile: {
            id: profile.id,
            nickname: profile.nickname || profile.name || '',
            avatar_url: profile.profile_image || '',
          },
        },
        200,
        origin
      );
    }

    // 3) 설정 상태 확인 (비밀값 자체는 절대 내보내지 않는다)
    return json(
      {
        ok: true,
        service: 'owhoo2-naver-auth',
        client_id_set: !!CLIENT_ID,
        client_secret_set: !!CLIENT_SECRET,
        callback_url: CALLBACK,
        site: SITE,
        email_domain: EMAIL_DOMAIN,
      },
      200,
      origin
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[naver-auth]', message);
    return fail('server_error', message, 500, origin);
  }
});
