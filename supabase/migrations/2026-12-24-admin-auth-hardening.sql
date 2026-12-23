-- =====================================================================
-- 오후 2시 (Owhoo 2) · 마이그레이션 2026-12-24
-- 「어드민 인증 서버화 — 공개 admin.html 에서 동기화 키·비밀번호 해시 제거」
--
-- 문제
--   admin.html(공개 gh-pages)에 어드민 동기화 키와 비밀번호 해시가 그대로 있어,
--   소스를 읽은 사람이 어드민 RPC(매장 PIN 목록·점주 신청 목록·승인/반려·방문 통계 등)를
--   직접 호출할 수 있었다.
--
-- 바뀌는 것
--   RPC admin_unlock(p_pass_hash text)
--     app_settings.admin_pass_hash 와 일치할 때만 app_settings.admin_key 를 돌려준다.
--     비밀번호 해시·키 값 자체는 이 파일에도, 공개 저장소 어디에도 적지 않는다.
--   app_settings
--     · admin_pass_hash : sha256('owhoo2-admin-v2:' + 어드민 비밀번호) — 운영자가 SQL Editor 에서 설정
--     · admin_key       : 새 랜덤 값으로 회전 (기존 노출 값은 폐기) — 운영자가 SQL Editor 에서 실행
--   anon·authenticated 의 app_settings 직접 접근 권한 회수(정책 없음 유지)
--
-- 운영 메모
--   · admin_key 를 쓰는 RPC·Edge Function(owner-approval)의 시그니처는 그대로다.
--     owner-approval 은 app_settings.admin_key 를 실행 시점에 읽으므로 회전 후에도 그대로 동작한다.
--   · admin_unlock 은 비밀번호 해시를 받아 비교하므로 해시를 아는 사람만 키를 얻는다.
--     해시는 공개 파일 어디에도 남기지 않는다(admin.html 에서도 제거).
--   · 배포 후에는 예전 admin.html(캐시)이 보내던 옛 키·옛 해시가 모두 거절된다.
--
-- 적용: Supabase SQL Editor (project haoneatvwiliwueuunds)
-- =====================================================================

-- ── 1. admin_unlock — 서버에서 비밀번호 해시를 검증하고 세션용 어드민 키를 돌려준다
create or replace function public.admin_unlock(p_pass_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stored text := (select value from public.app_settings where key = 'admin_pass_hash');
  v_key    text := (select value from public.app_settings where key = 'admin_key');
  v_try    text := lower(btrim(coalesce(p_pass_hash, '')));
begin
  if v_stored is null or btrim(v_stored) = '' or v_key is null or btrim(v_key) = '' then
    return jsonb_build_object('ok', false, 'reason', 'not_configured');
  end if;
  if v_try = '' or v_try <> lower(btrim(v_stored)) then
    perform pg_sleep(0.4);   -- 온라인 대입 시도 지연
    return jsonb_build_object('ok', false, 'reason', 'bad_password');
  end if;
  return jsonb_build_object('ok', true, 'key', v_key);
end;
$$;

revoke all on function public.admin_unlock(text) from public;
grant execute on function public.admin_unlock(text) to anon, authenticated;

-- ── 2. app_settings 는 SECURITY DEFINER 함수로만 읽힌다(직접 select 금지 유지)
revoke all on table public.app_settings from public, anon, authenticated;
grant select on table public.app_settings to service_role;

comment on table public.app_settings is
  '서버 설정(admin_key·admin_pass_hash 등). RLS 켜짐·직접 접근 권한 없음 — SECURITY DEFINER 함수(admin_unlock 등)로만 읽는다.';
