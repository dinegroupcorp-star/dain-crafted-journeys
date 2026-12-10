-- 임시 E2E 준비 (실행 후 정리) — 사장님 센터 PIN·집계 실서버 확인
update auth.users
   set email_confirmed_at = coalesce(email_confirmed_at, now())
 where email = 'pin-e2e-20261210@owhoo2.com';

insert into public.store_owners (store_id, user_id, linked_via, status)
select 1, u.id, 'migration', 'active' from auth.users u where u.email = 'pin-e2e-20261210@owhoo2.com'
on conflict (store_id) do update set user_id = excluded.user_id, status = 'active', linked_via = 'migration';

delete from public.coupons where code like 'OW2-E2E%';
insert into public.coupons (user_id, store_id, code, benefit_title, benefit_note, status, issued_at, expires_at, used_at)
select u.id, 1, 'OW2-E2E001', 'E2E 오늘 발급', '테스트', 'active', now(), now() + interval '7 days', null
  from auth.users u where u.email = 'pin-e2e-20261210@owhoo2.com';
insert into public.coupons (user_id, store_id, code, benefit_title, benefit_note, status, issued_at, expires_at, used_at)
select u.id, 1, 'OW2-E2E002', 'E2E 오늘 사용', '테스트', 'used', now() - interval '1 hour', now() + interval '7 days', now()
  from auth.users u where u.email = 'pin-e2e-20261210@owhoo2.com';

select (select count(*) from public.store_owners where store_id = 1 and status = 'active') as owners_store1,
       (select count(*) from public.coupons where code like 'OW2-E2E%') as coupons,
       (select pin from public.stores where id = 1) as pin_store1;
