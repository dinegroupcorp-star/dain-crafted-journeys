-- =====================================================================
-- 오후 2시 (Owhoo 2) · 마이그레이션 2026-12-10
-- 「사장님 센터 — 우리 매장 PIN 확인·변경 + 오늘 낮술패스 발급·방문 집계」
--
-- 바뀌는 것
--   RPC(점주)   owner_store_dashboard(매장 PIN + 오늘/누적 집계, 비식별 count만)
--               owner_set_pin(본인 매장 PIN 4자리 변경)
--   RPC(어드민) admin_store_pins(매장별 PIN 목록 — 어드민 키 필요)
--               admin_decide_owner_claim — 승인 시 PIN이 비어 있으면 랜덤 4자리 부여,
--                                           응답에 store_pin 을 함께 돌려준다
--   헬퍼        random_store_pin() — 0000·1111·1234 같은 단순 번호를 피한 4자리
--   보안        stores.pin 을 anon·authenticated 의 SELECT 권한에서 제외
--               (지금까지 anon 키로 /rest/v1/stores?select=pin 을 부르면 전 매장 PIN이
--                그대로 읽혔다 → 손님이 스스로 쿠폰을 사용 처리할 수 있는 구멍)
--                PIN 은 SECURITY DEFINER 함수(owner_store_dashboard·admin_store_pins·
--                redeem_coupon)로만 읽는다.
--
-- 원칙: 기존 매장 행의 pin 값은 바꾸지 않는다(빈 값만 채운다). 테이블 구조 변경 없음.
-- 주의: select=* 로 stores 를 읽던 화면은 권한 오류가 난다 → 컬럼을 명시해서 읽는다.
--       앞으로 stores 에 컬럼을 추가하면 anon·authenticated 에게 그 컬럼 SELECT 를
--       따로 grant 해야 앱에서 읽을 수 있다(pin 은 제외).
-- 적용: Supabase SQL Editor 또는 Management API /v1/projects/{ref}/database/query
-- =====================================================================

-- ── 1. 단순 번호를 피한 4자리 PIN ────────────────────────────────────
create or replace function public.random_store_pin()
returns text
language plpgsql
volatile
set search_path = public
as $$
declare
  v_pin text;
  v_try int := 0;
begin
  loop
    v_try := v_try + 1;
    v_pin := lpad((floor(random() * 10000))::int::text, 4, '0');
    exit when v_pin not in (
      '0000','1111','2222','3333','4444','5555','6666','7777','8888','9999',
      '1234','4321','0123','1212','1004'
    ) or v_try >= 20;
  end loop;
  return v_pin;
end;
$$;

revoke execute on function public.random_store_pin() from public, anon, authenticated;

-- ── 2. 점주: 우리 매장 PIN + 오늘 발급·사용(방문)·누적 집계 ──────────
--    손님 이름·전화·이메일은 절대 돌려주지 않는다. 숫자(count)만.
create or replace function public.owner_store_dashboard(p_store_id integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid          uuid := auth.uid();
  v_store        public.stores%rowtype;
  v_today        date := (now() at time zone 'Asia/Seoul')::date;
  v_today_issued integer := 0;
  v_today_used   integer := 0;
  v_total_issued integer := 0;
  v_total_used   integer := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;
  if not public.is_store_owner(p_store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;

  select * into v_store from public.stores s where s.id = p_store_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;

  select
    count(*) filter (where (c.issued_at at time zone 'Asia/Seoul')::date = v_today),
    count(*) filter (where c.status = 'used'
                       and (c.used_at at time zone 'Asia/Seoul')::date = v_today),
    count(*),
    count(*) filter (where c.status = 'used')
    into v_today_issued, v_today_used, v_total_issued, v_total_used
    from public.coupons c
   where c.store_id = p_store_id;

  return jsonb_build_object(
    'ok', true,
    'store_id', p_store_id,
    'pin', coalesce(nullif(btrim(coalesce(v_store.pin, '')), ''), '1234'),
    'pin_is_default', coalesce(btrim(coalesce(v_store.pin, '')), '') in ('', '1234'),
    'today', v_today,
    'today_issued', v_today_issued,
    'today_used', v_today_used,
    'total_issued', v_total_issued,
    'total_used', v_total_used
  );
end;
$$;

grant execute on function public.owner_store_dashboard(integer) to authenticated;
revoke execute on function public.owner_store_dashboard(integer) from public, anon;

-- ── 3. 점주: 우리 매장 PIN 변경(4자리 숫자) ──────────────────────────
create or replace function public.owner_set_pin(p_store_id integer, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_pin text := btrim(coalesce(p_pin, ''));
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;
  if not public.is_store_owner(p_store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;
  if v_pin !~ '^[0-9]{4}$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_pin');
  end if;

  update public.stores
     set pin = v_pin, updated_at = now()
   where id = p_store_id;

  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'pin', v_pin);
end;
$$;

grant execute on function public.owner_set_pin(integer, text) to authenticated;
revoke execute on function public.owner_set_pin(integer, text) from public, anon;

-- ── 4. 어드민: 매장별 PIN 목록(어드민 키 필요) ───────────────────────
--    stores.pin 을 공개 SELECT 에서 빼는 대신, 어드민 화면은 이 함수로 PIN 을 읽는다.
create or replace function public.admin_store_pins(p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_out jsonb;
begin
  if (select value from public.app_settings where key = 'admin_key') is distinct from p_key then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'store_id', s.id,
           'pin', coalesce(nullif(btrim(coalesce(s.pin, '')), ''), '1234'),
           'is_default', coalesce(btrim(coalesce(s.pin, '')), '') in ('', '1234')
         ) order by s.id), '[]'::jsonb)
    into v_out
    from public.stores s;

  return jsonb_build_object('ok', true, 'pins', v_out);
end;
$$;

grant execute on function public.admin_store_pins(text) to anon, authenticated;

-- ── 5. 어드민: 승인 시 PIN이 비어 있으면 랜덤 4자리 부여 + PIN 반환 ──
create or replace function public.admin_decide_owner_claim(
  p_claim_id uuid,
  p_decision text,
  p_key      text,
  p_reason   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim public.owner_applications%rowtype;
  v_store public.stores%rowtype;
  v_new_id integer;
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if (select value from public.app_settings where key = 'admin_key') is distinct from p_key then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized');
  end if;
  if v_decision not in ('approve', 'reject') then
    return jsonb_build_object('ok', false, 'reason', 'bad_decision');
  end if;

  select * into v_claim from public.owner_applications a where a.id = p_claim_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'claim_not_found');
  end if;
  if v_claim.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'not_pending', 'status', v_claim.status);
  end if;

  if v_decision = 'reject' then
    update public.owner_applications
       set status = 'rejected', decided_at = now(), decided_by = 'admin',
           reject_reason = nullif(btrim(coalesce(p_reason, '')), '')
     where id = p_claim_id;
    return jsonb_build_object('ok', true, 'decision', 'reject', 'claim_id', p_claim_id);
  end if;

  if v_claim.kind = 'new_store' then
    select coalesce(max(id), 1000) + 1 into v_new_id from public.stores;
    insert into public.stores (
      id, area, name, short, category, drinks, address, phone,
      pass_enabled, pass_benefit_title, pass_benefit_note, pin,
      status, source, verified_at
    ) values (
      v_new_id,
      coalesce(nullif(btrim(v_claim.payload->>'area'), ''), '신규'),
      coalesce(v_claim.business_name, v_claim.payload->>'name', '신규 신청 매장'),
      left(coalesce(v_claim.business_name, v_claim.payload->>'name', '신규 신청 매장'), 12),
      coalesce(nullif(btrim(v_claim.payload->>'category'), ''), '일반음식점·주점'),
      '{}'::text[],
      coalesce(v_claim.address, ''),
      coalesce(v_claim.phone, ''),
      false,
      '제휴 혜택 준비 중',
      '점주 센터에서 혜택을 정하면 손님 화면에 표시됩니다',
      public.random_store_pin(),
      'pending',            -- 권역·좌표 보정 전에는 앱 목록에 노출하지 않는다
      'owner-app',
      v_today
    );
    update public.owner_applications set store_id = v_new_id where id = p_claim_id;
    v_claim.store_id := v_new_id;
  end if;

  if v_claim.store_id is null then
    return jsonb_build_object('ok', false, 'reason', 'store_missing');
  end if;

  select * into v_store from public.stores s where s.id = v_claim.store_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;

  -- PIN 이 비어 있으면(직접 넣은 매장 등) 승인 시점에 랜덤 4자리 부여. 이미 있는 PIN 은 건드리지 않는다.
  if coalesce(btrim(coalesce(v_store.pin, '')), '') = '' then
    update public.stores set pin = public.random_store_pin(), updated_at = now()
     where id = v_store.id
    returning pin into v_store.pin;
  end if;

  if exists (select 1 from public.store_owners o
              where o.store_id = v_claim.store_id and o.status = 'active' and o.user_id <> v_claim.user_id) then
    return jsonb_build_object('ok', false, 'reason', 'store_taken');
  end if;

  insert into public.store_owners (store_id, user_id, linked_at, linked_via, status)
  values (v_claim.store_id, v_claim.user_id, now(), 'admin', 'active')
  on conflict (store_id) do update
    set user_id = excluded.user_id, linked_at = now(), linked_via = 'admin', status = 'active';

  update public.owner_applications
     set status = 'approved', decided_at = now(), decided_by = 'admin'
   where id = p_claim_id;

  -- 같은 매장에 다른 사람이 낸 대기 신청은 정리
  update public.owner_applications
     set status = 'rejected', decided_at = now(), decided_by = 'admin', reject_reason = 'approved_other'
   where store_id = v_claim.store_id and status = 'pending' and id <> p_claim_id and user_id is not null;

  update public.stores set verified_at = coalesce(verified_at, v_today), updated_at = now()
   where id = v_claim.store_id;

  return jsonb_build_object('ok', true, 'decision', 'approve',
                            'claim_id', p_claim_id, 'store_id', v_claim.store_id,
                            'store_name', v_store.name,
                            'store_pin', coalesce(nullif(btrim(coalesce(v_store.pin, '')), ''), '1234'),
                            'user_id', v_claim.user_id);
end;
$$;

grant execute on function public.admin_decide_owner_claim(uuid, text, text, text) to anon, authenticated;

-- ── 6. stores.pin 을 공개 읽기에서 제외 ──────────────────────────────
--    테이블 단위 SELECT 를 회수하고, pin 만 뺀 모든 컬럼을 다시 grant 한다.
revoke select on public.stores from anon, authenticated;

do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
    from information_schema.columns
   where table_schema = 'public'
     and table_name   = 'stores'
     and column_name <> 'pin';

  execute format('grant select (%s) on public.stores to anon, authenticated', v_cols);
end;
$$;

comment on column public.stores.pin is
  '점주 쿠폰 확인용 4자리. 공개 SELECT 권한 없음 — owner_store_dashboard / admin_store_pins / redeem_coupon(SECURITY DEFINER)로만 읽는다.';
