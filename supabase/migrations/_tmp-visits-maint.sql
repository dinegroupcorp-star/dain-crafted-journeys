-- 오후 2시 방문자 통계 — 운영 점검용 임시 SQL (적용 후 레포에서 삭제)
-- 1) service_role 권한(운영 정리·점검용)
grant all on public.visit_events to service_role;
grant all on public.daily_visits to service_role;

-- 2) 검증 중 합성 UUID 로 넣은 테스트 방문 2건 정리
delete from public.visit_events
 where visit_date = '2026-12-19'
   and visitor_id in ('11111111-2222-4333-8444-555555555555', '22222222-3333-4444-8555-666666666666');

-- 3) 일별 롤업을 남은 이벤트 기준으로 다시 맞춘다
update public.daily_visits d
   set uv = s.uv, pv = s.pv, updated_at = now()
  from (
    select visit_date, count(distinct visitor_id)::int as uv, count(*)::int as pv
      from public.visit_events
     where visit_date = '2026-12-19'
     group by visit_date
  ) s
 where d.visit_date = s.visit_date;

select visit_date, uv, pv from public.daily_visits where visit_date = '2026-12-19';
