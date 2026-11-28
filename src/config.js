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
  // 예: 'https://abcdefghijk.supabase.co'
  SUPABASE_URL: '',
  // Supabase 대시보드 > Project Settings > API > anon public
  SUPABASE_ANON_KEY: '',
  // Kakao JavaScript 키 (지도·공유 SDK용, 선택)
  KAKAO_JS_KEY: '',
  // 지도 타일: 'osm'(기본·키 불필요) | 'carto' | 'cartoLight'(키 필요) | 'kakao'
  TILE_PROVIDER: 'osm',
  // CartoDB 베이스맵 API 키 (2026년부터 필요). 발급 시 TILE_PROVIDER='carto' 와 함께 사용.
  CARTO_API_KEY: '',
  // 데모 모드 설정
  DEMO_PIN: '1234',
  DEMO_PIN_ATTEMPTS: 5,
  COUPON_DAYS: 7,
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

export const APP = {
  name: '오후 2시',
  nameEn: 'Owhoo 2',
  slogan: '여유, 한가, 자유의 최고 기준은 낮술',
  version: '2.1.0',
};
