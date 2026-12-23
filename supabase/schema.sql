-- =====================================================================
-- 오후 2시 (Owhoo 2) · Supabase 스키마 v1
-- 프로젝트: owhoo2 (ref haoneatvwiliwueuunds, ap-northeast-2 Seoul)
-- 적용: Supabase Dashboard > SQL Editor 에서 이 파일 전체 실행
-- 구성: stores(매장·제휴·점주정보) / coupons(낮술패스) /
--       owner_applications(점주 가입·사업자등록증) / app_settings /
--       Storage 버킷 business-licenses / RLS / RPC 5종
-- =====================================================================

create extension if not exists pgcrypto;

-- ── 1. 매장 ────────────────────────────────────────────────────────────
create table if not exists public.stores (
  id                  integer primary key,
  area                text not null,
  name                text not null,
  short               text,
  category            text,
  drinks              text[] not null default '{}',
  hours_weekday       text,
  hours_weekend       text,
  break_weekday       text,
  break_weekend       text,
  break_raw           text,
  hours_lines         jsonb,
  hours_sun           text,
  hours_fri           text,
  hours_sat           text,
  terrace             text,
  signature           text,
  address             text,
  phone               text,
  instagram           text,
  naver               text,
  point               text,
  lat                 double precision,
  lng                 double precision,
  zone                text,
  pilot               boolean not null default false,   -- 대표 추천(파일럿) 여부
  pass_enabled        boolean not null default true,    -- 낮술패스 제휴 여부(어드민 토글)
  pass_benefit_title  text,                             -- 카드에 보이는 혜택 한 줄
  pass_benefit_note   text,
  pin                 text not null default '1234',     -- 점주 쿠폰 확인용 4자리
  status              text not null default 'active',   -- active | pending | hidden
  owner_name          text,
  business_number     text,
  license_url         text,
  source              text default 'master-db',
  verified_at         date,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists stores_area_idx on public.stores (area);
create index if not exists stores_pass_idx on public.stores (pass_enabled) where pass_enabled;

-- ── 2. 낮술패스 쿠폰 ──────────────────────────────────────────────────
create table if not exists public.coupons (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  store_id       integer not null references public.stores (id) on delete cascade,
  code           text not null unique,
  benefit_title  text,
  benefit_note   text,
  status         text not null default 'active',   -- active | used | expired
  issued_at      timestamptz not null default now(),
  expires_at     timestamptz not null,
  used_at        timestamptz,
  attempts       integer not null default 0,
  pin_attempts   integer not null default 0
);
create index if not exists coupons_user_idx on public.coupons (user_id, issued_at desc);
create index if not exists coupons_store_idx on public.coupons (store_id);

-- ── 3. 점주 가입 신청(사업자등록증) ────────────────────────────────────
create table if not exists public.owner_applications (
  id               uuid primary key default gen_random_uuid(),
  store_id         integer references public.stores (id) on delete set null,
  business_name    text,
  business_number  text,
  owner_name       text,
  phone            text,
  address          text,
  license_url      text,
  note             text,
  payload          jsonb not null default '{}'::jsonb,
  status           text not null default 'pending',  -- pending | approved | rejected
  created_at       timestamptz not null default now(),
  reviewed_at      timestamptz
);

-- ── 4. 앱 설정(어드민 동기화 키 등) ───────────────────────────────────
create table if not exists public.app_settings (
  key    text primary key,
  value  text not null
);

-- ── 5. RLS ────────────────────────────────────────────────────────────
alter table public.stores             enable row level security;
alter table public.coupons            enable row level security;
alter table public.owner_applications enable row level security;
alter table public.app_settings       enable row level security;

drop policy if exists "stores_public_read" on public.stores;
create policy "stores_public_read" on public.stores
  for select to anon, authenticated
  using (status <> 'hidden');

drop policy if exists "coupons_own_read" on public.coupons;
create policy "coupons_own_read" on public.coupons
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "owner_applications_insert_any" on public.owner_applications;
create policy "owner_applications_insert_any" on public.owner_applications
  for insert to anon, authenticated
  with check (true);

-- app_settings: 정책 없음 = anon/authenticated 직접 접근 불가(SECURITY DEFINER 함수로만)

grant select on public.stores to anon, authenticated;
-- 쿠폰함 조회: RLS(coupons_own_read)는 본인 행만 보이게 하므로 테이블 SELECT 권한은 로그인 사용자에게 부여
-- (이 GRANT가 없으면 로그인해도 ``permission denied for table coupons``로 쿠폰함이 비어 보인다)
grant select on public.coupons to authenticated;

-- ── 6. 저장소 버킷(사업자등록증) ──────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('business-licenses', 'business-licenses', false, 10485760,
        array['image/png','image/jpeg','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "license_upload" on storage.objects;
create policy "license_upload" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'business-licenses');

-- 열람은 비공개(대시보드 Storage 또는 service_role 서명 URL로만 확인)

-- ── 7. RPC: 쿠폰 발급 ─────────────────────────────────────────────────
create or replace function public.issue_coupon(p_store_id integer)
returns table (
  id uuid, code text, store_id integer, benefit_title text, benefit_note text,
  status text, issued_at timestamptz, expires_at timestamptz, used_at timestamptz,
  attempts integer, reused boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_store public.stores%rowtype;
  v_coupon public.coupons%rowtype;
  v_code text;
begin
  if v_uid is null then
    raise exception 'login_required' using errcode = 'P0001';
  end if;

  select * into v_store from public.stores where stores.id = p_store_id;
  if not found or v_store.status = 'hidden' or not v_store.pass_enabled then
    raise exception 'store_unavailable' using errcode = 'P0001';
  end if;

  select * into v_coupon from public.coupons c
   where c.user_id = v_uid and c.store_id = p_store_id and c.status = 'active'
     and c.expires_at > now()
   order by c.issued_at desc limit 1;

  if found then
    return query select v_coupon.id, v_coupon.code, v_coupon.store_id,
      v_coupon.benefit_title, v_coupon.benefit_note, v_coupon.status,
      v_coupon.issued_at, v_coupon.expires_at, v_coupon.used_at,
      v_coupon.attempts, true;
    return;
  end if;

  loop
    v_code := 'OW2-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    exit when not exists (select 1 from public.coupons where coupons.code = v_code);
  end loop;

  insert into public.coupons (user_id, store_id, code, benefit_title, benefit_note, expires_at)
  values (v_uid, p_store_id, v_code,
          coalesce(v_store.pass_benefit_title, '낮술패스 혜택'),
          coalesce(v_store.pass_benefit_note, ''),
          now() + interval '7 days')
  returning * into v_coupon;

  return query select v_coupon.id, v_coupon.code, v_coupon.store_id,
    v_coupon.benefit_title, v_coupon.benefit_note, v_coupon.status,
    v_coupon.issued_at, v_coupon.expires_at, v_coupon.used_at,
    v_coupon.attempts, false;
end;
$$;

-- ── 8. RPC: 쿠폰 사용(점주 4자리 PIN 확인) ────────────────────────────
create or replace function public.redeem_coupon(p_code text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_coupon public.coupons%rowtype;
  v_store  public.stores%rowtype;
  v_left   integer;
begin
  p_code := upper(btrim(coalesce(p_code, '')));

  select * into v_coupon from public.coupons c where c.code = p_code;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select * into v_store from public.stores s where s.id = v_coupon.store_id;

  if v_coupon.status = 'used' then
    return jsonb_build_object('ok', false, 'reason', 'already_used', 'store_name', v_store.name);
  end if;
  if v_coupon.expires_at < now() then
    update public.coupons set status = 'expired' where id = v_coupon.id;
    return jsonb_build_object('ok', false, 'reason', 'expired', 'store_name', v_store.name);
  end if;
  if coalesce(p_pin, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'pin_required', 'store_name', v_store.name);
  end if;
  if v_coupon.pin_attempts >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'attempts_left', 0, 'store_name', v_store.name);
  end if;

  if coalesce(v_store.pin, '') <> p_pin then
    update public.coupons set pin_attempts = pin_attempts + 1 where id = v_coupon.id;
    v_left := greatest(0, 5 - (v_coupon.pin_attempts + 1));
    return jsonb_build_object('ok', false, 'reason', 'pin_mismatch',
                              'attempts_left', v_left, 'store_name', v_store.name);
  end if;

  update public.coupons
     set status = 'used', used_at = now(), attempts = attempts + 1
   where id = v_coupon.id
  returning * into v_coupon;

  return jsonb_build_object(
    'ok', true, 'reason', null, 'attempts_left', 5, 'store_name', v_store.name,
    'coupon', jsonb_build_object(
      'id', v_coupon.id, 'code', v_coupon.code, 'store_id', v_coupon.store_id,
      'benefit_title', v_coupon.benefit_title, 'status', v_coupon.status,
      'used_at', v_coupon.used_at
    )
  );
end;
$$;

-- ── 9. RPC: 점주 혜택 변경(PIN 확인) ──────────────────────────────────
create or replace function public.update_store_benefit(
  p_store_id integer, p_title text, p_note text, p_pin text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store public.stores%rowtype;
begin
  select * into v_store from public.stores s where s.id = p_store_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;
  if coalesce(p_pin, '') <> coalesce(v_store.pin, '') then
    return jsonb_build_object('ok', false, 'reason', 'pin_mismatch');
  end if;
  if coalesce(btrim(p_title), '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'title_required');
  end if;

  update public.stores
     set pass_benefit_title = btrim(p_title),
         pass_benefit_note  = coalesce(p_note, ''),
         pass_enabled       = true,
         updated_at         = now()
   where id = p_store_id;

  return jsonb_build_object('ok', true, 'store_id', p_store_id,
                            'title', btrim(p_title), 'note', coalesce(p_note, ''));
end;
$$;

-- ── 10. RPC: 점주 가입(사업자등록증 1장 + 매장 등록) ──────────────────
create or replace function public.register_owner_store(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id integer;
  v_pin text;
begin
  select coalesce(max(id), 1000) + 1 into v_id from public.stores;
  v_pin := lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');

  insert into public.stores (
    id, area, name, short, category, drinks, address, phone,
    pass_enabled, pass_benefit_title, pass_benefit_note, pin,
    status, owner_name, business_number, license_url, source
  ) values (
    v_id,
    coalesce(nullif(btrim(payload->>'area'), ''), '신규'),
    coalesce(nullif(btrim(payload->>'name'), ''), '신규 신청 매장'),
    coalesce(nullif(btrim(payload->>'name'), ''), '신규 신청 매장'),
    coalesce(nullif(btrim(payload->>'category'), ''), '신규 제휴'),
    '{}'::text[],
    coalesce(payload->>'address', ''),
    coalesce(payload->>'phone', ''),
    false,
    coalesce(nullif(btrim(payload->>'benefitTitle'), ''), '안주 1접시 서비스'),
    coalesce(payload->>'benefitNote', '가입 승인 후 적용'),
    v_pin,
    'pending',
    coalesce(payload->>'ownerName', ''),
    coalesce(payload->>'businessNumber', ''),
    coalesce(payload->>'licenseUrl', ''),
    'owner-app'
  );

  insert into public.owner_applications (
    store_id, business_name, business_number, owner_name, phone, address,
    license_url, note, payload
  ) values (
    v_id,
    coalesce(payload->>'bizName', payload->>'name', ''),
    coalesce(payload->>'businessNumber', ''),
    coalesce(payload->>'ownerName', ''),
    coalesce(payload->>'phone', ''),
    coalesce(payload->>'address', ''),
    coalesce(payload->>'licenseUrl', ''),
    coalesce(payload->>'note', ''),
    payload
  );

  return jsonb_build_object('ok', true, 'store_id', v_id, 'pin', v_pin,
                            'benefit_title', coalesce(payload->>'benefitTitle', '안주 1접시 서비스'));
end;
$$;

-- ── 11. RPC: 어드민 동기화(제휴 토글·쿠폰 조회) ───────────────────────
create or replace function public.admin_set_partner(p_store_id integer, p_enabled boolean, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select value from public.app_settings where key = 'admin_key') is distinct from p_key then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized');
  end if;
  update public.stores set pass_enabled = p_enabled, updated_at = now() where id = p_store_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;
  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'pass_enabled', p_enabled);
end;
$$;

create or replace function public.admin_coupon_stats(p_key text)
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
  select jsonb_build_object(
    'ok', true,
    'counts', jsonb_build_object(
      'active', count(*) filter (where status = 'active'),
      'used',   count(*) filter (where status = 'used'),
      'expired',count(*) filter (where status = 'expired'),
      'total',  count(*)
    ),
    'recent', coalesce(jsonb_agg(row_to_json(t) order by t.issued_at desc), '[]'::jsonb)
  ) into v_out
  from (
    select c.id, left(c.code, 8) || '****' as code_masked, s.name as store_name, s.area,
           c.benefit_title, c.status, c.issued_at, c.used_at
      from public.coupons c join public.stores s on s.id = c.store_id
     order by c.issued_at desc
     limit 100
  ) t;
  return v_out;
end;
$$;

-- ── 11-1. RPC: 어드민 잠금 해제(비밀번호 해시 검증 → 동기화 키 반환) ──
--    비밀번호 해시·동기화 키 값은 공개 저장소에 적지 않는다. SQL Editor 에서 따로 설정한다.
--      admin_pass_hash : sha256('owhoo2-admin-v2:' + 어드민 비밀번호)
--      admin_key       : 32자리 랜덤 hex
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
    perform pg_sleep(0.4);
    return jsonb_build_object('ok', false, 'reason', 'bad_password');
  end if;
  return jsonb_build_object('ok', true, 'key', v_key);
end;
$$;

-- ── 12. 권한 ──────────────────────────────────────────────────────────
grant execute on function public.issue_coupon(integer)                     to anon, authenticated;
grant execute on function public.redeem_coupon(text, text)                 to anon, authenticated;
grant execute on function public.update_store_benefit(integer, text, text, text) to anon, authenticated;
grant execute on function public.register_owner_store(jsonb)               to anon, authenticated;
grant execute on function public.admin_set_partner(integer, boolean, text) to anon, authenticated;
grant execute on function public.admin_coupon_stats(text)                  to anon, authenticated;
grant execute on function public.admin_unlock(text)                       to anon, authenticated;

-- 시드 후 시퀀스 불필요(앱은 max(id)+1 로 신규 id 부여)

-- ── 13. 어드민 동기화 키 ──────────────────────────────────────────────
-- 값은 여기 적지 않는다. 최초 설정 때 랜덤 키를 하나 만들어 두고,
-- admin_pass_hash 는 운영자가 SQL Editor 에서 설정한다(미설정이면 admin_unlock 이 not_configured 를 반환).
insert into public.app_settings (key, value)
values ('admin_key', replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- 끝.
