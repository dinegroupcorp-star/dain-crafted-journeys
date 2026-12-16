-- =====================================================================
-- 오후 2시 (Owhoo 2) · 마이그레이션 2026-12-16
-- 「점주 가입 승인 요청 메일(owner-approval Edge Function)」
--
--   owner_applications.notify_sent_at  어드민 승인 요청 메일 마지막 발송 시각
--     - owner.js 가 신청 접수 성공 직후 owner-approval Edge Function /notify 를 호출하면
--       함수가 메일 발송 후 이 컬럼을 갱신한다(같은 신청 메일에 대한 중복 발송 방지용).
--     - 기존 행은 null(아직 메일 발송 기록 없음). 기존 데이터는 건드리지 않는다.
--
-- 적용: Supabase Management API /v1/projects/{ref}/database/query 또는 SQL Editor
-- =====================================================================

alter table public.owner_applications add column if not exists notify_sent_at timestamptz;

comment on column public.owner_applications.notify_sent_at is
  '어드민 승인 요청 메일 마지막 발송 시각 (owner-approval Edge Function /notify)';

-- owner-approval Edge Function 은 service_role 로 신청·설정·매장을 읽고 발송 시각을 기록한다.
-- (이 프로젝트의 public 테이블들은 service_role 에 SELECT/DML 이 빠져 있어 명시적으로 부여)
grant select, update on public.owner_applications to service_role;
grant select on public.app_settings to service_role;
grant select on public.stores to service_role;

-- 끝.
