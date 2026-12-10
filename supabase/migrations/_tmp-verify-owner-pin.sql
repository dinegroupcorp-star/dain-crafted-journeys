-- 임시 검증용 (실행 후 삭제) — 사장님 센터 PIN·집계 RPC 점검
begin;
insert into public.store_owners (store_id, user_id, linked_via, status)
values (2, '11111111-1111-1111-1111-111111111111', 'migration', 'active');
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true) as claims;
select public.owner_store_dashboard(2) as dashboard;
select public.owner_set_pin(2, '4821') as set_pin_ok;
select public.owner_store_dashboard(2)->>'pin' as pin_after_change;
select public.owner_set_pin(2, '1a') as set_pin_bad;
select public.owner_store_dashboard(3) as other_store_should_fail;
rollback;
