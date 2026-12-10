-- 임시 검증용 (실행 후 삭제) — 사장님 센터 PIN·집계 RPC 점검 (한 줄 요약 출력)
begin;
insert into public.store_owners (store_id, user_id, linked_via, status)
values (2, '11111111-1111-1111-1111-111111111111', 'migration', 'active');
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true) as claims;
create temp table tmp_check (k text, v jsonb) on commit drop;
insert into tmp_check select '1_dashboard', public.owner_store_dashboard(2);
insert into tmp_check select '2_set_pin', public.owner_set_pin(2, '4821');
insert into tmp_check select '3_pin_after', jsonb_build_object('pin', public.owner_store_dashboard(2)->>'pin', 'is_default', public.owner_store_dashboard(2)->>'pin_is_default');
insert into tmp_check select '4_set_pin_bad', public.owner_set_pin(2, '1a');
insert into tmp_check select '5_other_store', public.owner_store_dashboard(3);
insert into tmp_check select '6_set_pin_other', public.owner_set_pin(3, '5555');
select jsonb_object_agg(k, v) as result from tmp_check;
rollback;
