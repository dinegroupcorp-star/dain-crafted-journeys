/* 오후 2시 v2 — 런타임 설정
 *
 * 우선순위: localStorage 'owhoo2.config'(앱 내 설정 화면에서 입력) > 이 파일의 기본값
 * 값이 비어 있으면 자동으로 '데모 모드'로 동작한다. (로그인·쿠폰·PIN 모두 로컬)
 *
 * 실서비스 전환:
 *   1) Supabase 프로젝트 생성 → supabase/schema.sql 실행
 *   2) 아래 SUPABASE_URL / SUPABASE_ANON_KEY 입력 (anon key는 공개용 키)
 *   3) Supabase Auth > Providers > Kakao 에서 REST API 키·시크릿 등록,
 *      Redirect URL 에 배포 도메인 등록
 *   4) Kakao Developers > 앱 > 플랫폼 > Web 에 배포 도메인 등록 후 KAKAO_JS_KEY 입력
 *      (카카오 지도/로그인 SDK 어댑터는 src/map.js 안에서 켜진다)
 */
const DEFAULTS = {
  // 오후 2시 실서버 (Supabase 프로젝트 owhoo2 · ap-northeast-2 Seoul)
  SUPABASE_URL: 'https://haoneatvwiliwueuunds.supabase.co',
  // Supabase 대시보드 > Project Settings > API > anon public (공개용 키. service_role 은 절대 넣지 않는다)
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhhb25lYXR2d2lsaXd1ZXV1bmRzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNjg5NjksImV4cCI6MjExMTg0NDk2OX0.pKqhfY6Sc-6uV2ARlUKTDjzzR1lUQR0wM_EtRQ3ZpcQ',
  // Kakao JavaScript 키 (오후 2시 Kakao Developers 앱 '오후 2시' ID 1670107 · 지도 SDK)
  KAKAO_JS_KEY: '60ccc41679dc987886944bcc69497a11',
  // 지도 엔진: 'kakao'(카카오 지도 SDK) | 'osm'(Leaflet+OSM, 키 불필요 폴백) | 'carto' | 'cartoLight'
  TILE_PROVIDER: 'kakao',
  // CartoDB 베이스맵 API 키 (2026년부터 필요). 발급 시 TILE_PROVIDER='carto' 와 함께 사용.
  CARTO_API_KEY: '',
  // 데모 모드 설정
  DEMO_PIN: '1234',
  DEMO_PIN_ATTEMPTS: 5,
  COUPON_DAYS: 7,
  // 네이버 로그인 노출 스위치.
  // Supabase Auth 는 네이버를 OAuth provider 로 지원하지 않는다(provider=naver → "Unsupported provider").
  // 그래서 네이버 OAuth ↔ Supabase 세션 교환을 Edge Function(naver-auth)이 처리한다.
  // 코드 교환에는 NAVER_CLIENT_SECRET 이 필요해 함수 시크릿에만 두고, 프론트엔드는 아래 공개값만 안다.
  NAVER_LOGIN: true,
  // 네이버 개발자센터 앱 '오후 2시' Client ID (공개값 — authorize 주소에 그대로 둔다)
  NAVER_CLIENT_ID: 'ckW4RGjzTnwoVmRM_G5t',
  // 네이버 code ↔ Supabase 세션 교환 Edge Function
  NAVER_AUTH_URL: 'https://haoneatvwiliwueuunds.supabase.co/functions/v1/naver-auth',
  // 네이버 개발자센터에 등록한 Callback URL (이 주소로 돌아온다)
  NAVER_CALLBACK_URL: 'https://owhoo2.com/auth/naver/callback.html',
  // 점주 가입(소유 확인·신규 매장) 승인 요청 메일 Edge Function (owner-approval)
  // 신청 접수 성공 직후 POST {application_id} → hoyoul@dinegroup.net 으로 원클릭 승인/반려 메일 발송
  OWNER_APPROVAL_URL: 'https://haoneatvwiliwueuunds.supabase.co/functions/v1/owner-approval',
};

function readStored() {
  try {
    return JSON.parse(localStorage.getItem('owhoo2.config') || '{}') || {};
  } catch (e) {
    return {};
  }
}

export const CONFIG = Object.assign({}, DEFAULTS, readStored());

export function saveConfig(patch) {
  const next = Object.assign({}, readStored(), patch);
  Object.keys(next).forEach((k) => {
    if (next[k] === '' || next[k] == null) delete next[k];
  });
  localStorage.setItem('owhoo2.config', JSON.stringify(next));
  Object.assign(CONFIG, DEFAULTS, next);
  return CONFIG;
}

export function isSupabaseConfigured() {
  return /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test((CONFIG.SUPABASE_URL || '').trim()) && (CONFIG.SUPABASE_ANON_KEY || '').length > 40;
}

export function isKakaoConfigured() {
  return !!(CONFIG.KAKAO_JS_KEY || '').trim();
}

/** 네이버 로그인이 실제로 동작할 수 있는 상태인지 (네이버 계속하기 버튼 노출 조건) */
export function isNaverConfigured() {
  return !!CONFIG.NAVER_LOGIN && !!(CONFIG.NAVER_CLIENT_ID || '').trim();
}

export const APP = {
  name: '오후 2시',
  nameEn: 'Owhoo 2',
  slogan: '여유, 한가, 자유의 최고 기준은 낮술',
  version: '3.0.1',
};
