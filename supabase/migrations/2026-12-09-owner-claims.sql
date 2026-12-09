-- =====================================================================
-- 오후 2시 (Owhoo 2) · 마이그레이션 2026-12-09
-- 「점주 센터 인증 강화 — 카카오/구글 로그인 + 매장 소유 확인 + 사진 + 요일별 영업시간」
--
-- 바뀌는 것
--   stores.hours_json      점주가 정한 요일별 영업시간·브레이크(공개 정보)
--   stores.photos          점주가 올린 매장 사진 경로(공개 버킷 store-photos)
--   store_owners           매장 ↔ 로그인 계정 소유 매핑(어드민 승인으로만 생성)
--   owner_applications     user_id·kind·license_path·결정 필드 추가, 본인 신청만 조회
--   Storage                store-photos(공개 읽기·본인 폴더만 쓰기), business-licenses 업로드 잠금
--   RPC(점주)              owner_center_state / owner_claim_store / owner_claim_new_store /
--                          owner_update_hours / owner_set_benefit / owner_add_photo /
--                          owner_remove_photo / owner_set_status / owner_redeem_coupon
--   RPC(어드민)            admin_list_owner_claims / admin_decide_owner_claim / admin_unlink_owner
--   기존 PIN만 보던 쓰기 함수(update_store_benefit, owner_set_status, register_owner_store)는
--   실행 권한을 회수해 로그인·소유 확인을 거치지 않는 수정을 막는다.
--
-- 원칙: 기존 매장 행은 수정·삭제하지 않는다(컬럼 추가와 신규 테이블만).
-- 적용: Supabase Management API /v1/projects/{ref}/database/query 또는 SQL Editor
-- =====================================================================

-- ── 1. 매장: 점주 설정 영업시간·사진 ─────────────────────────────────
alter table public.stores add column if not exists hours_json jsonb;
alter table public.stores add column if not exists photos text[] not null default '{}';
comment on column public.stores.hours_json is
  '점주가 정한 요일별 영업시간 {"mon":{"closed":false,"open":"12:00","close":"22:00","break_start":"15:00","break_end":"17:00"}, ...}';
comment on column public.stores.photos is
  '점주가 올린 매장 사진 오브젝트 경로(버킷 store-photos). 첫 번째가 대표 사진.';

-- ── 2. 매장 소유 매핑 (승인된 계정만) ────────────────────────────────
create table if not exists public.store_owners (
  store_id   integer primary key references public.stores (id) on delete cascade,
  user_id    uuid not null,
  linked_at  timestamptz not null default now(),
  linked_via text not null default 'admin',      -- admin | migration
  status     text not null default 'active'      -- active | revoked
);
create index if not exists store_owners_user_idx on public.store_owners (user_id) where status = 'active';

alter table public.store_owners enable row level security;
revoke all on public.store_owners from anon, authenticated;
-- 정책 없음 = 표 직접 접근 불가. 아래 SECURITY DEFINER 함수로만 읽고 쓴다.

-- ── 3. 점주 신청: 로그인 계정·심사 필드 ──────────────────────────────
alter table public.owner_applications add column if not exists user_id uuid;
alter table public.owner_applications add column if not exists kind text not null default 'claim';
alter table public.owner_applications add column if not exists license_path text;
alter table public.owner_applications add column if not exists decided_at timestamptz;
alter table public.owner_applications add column if not exists decided_by text;
alter table public.owner_applications add column if not exists reject_reason text;
create index if not exists owner_applications_user_idx   on public.owner_applications (user_id, created_at desc);
create index if not exists owner_applications_status_idx on public.owner_applications (status, created_at desc);

drop policy if exists "owner_applications_insert_any" on public.owner_applications;
drop policy if exists "owner_applications_select_own" on public.owner_applications;
create policy "owner_applications_select_own" on public.owner_applications
  for select to authenticated using (user_id = auth.uid());
-- 신청 접수는 owner_claim_store / owner_claim_new_store(SECURITY DEFINER)로만.

-- ── 4. 저장소 버킷: 매장 사진(공개 읽기) ─────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('store-photos', 'store-photos', true, 8388608,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "store_photos_insert" on storage.objects;
create policy "store_photos_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'store-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "store_photos_update" on storage.objects;
create policy "store_photos_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'store-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'store-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "store_photos_delete" on storage.objects;
create policy "store_photos_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'store-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ── 5. 사업자등록증: 로그인한 본인 폴더에만 올리고 볼 수 있게 ────────
drop policy if exists "license_upload" on storage.objects;
create policy "license_upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'business-licenses' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "license_read_own" on storage.objects;
create policy "license_read_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'business-licenses' and (storage.foldername(name))[1] = auth.uid()::text);

-- ── 6. 내부 헬퍼 ─────────────────────────────────────────────────────
create or replace function public.hours_text(p_day jsonb)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_day is null then null
    when coalesce((p_day->>'closed')::boolean, false) then '휴무'
    else (p_day->>'open') || ' ~ ' || (p_day->>'close')
  end;
$$;

create or replace function public.is_store_owner(p_store_id integer, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.store_owners o
     where o.store_id = p_store_id and o.user_id = p_uid and o.status = 'active'
  );
$$;

revoke execute on function public.hours_text(jsonb)                from public, anon, authenticated;
revoke execute on function public.is_store_owner(integer, uuid)     from public, anon, authenticated;

-- ── 7. 점주 센터 상태(내 매장·내 신청) ───────────────────────────────
create or replace function public.owner_center_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_stores jsonb;
  v_claims jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'store_id', s.id,
           'name', s.name,
           'area', s.area,
           'zone', s.zone,
           'address', s.address,
           'phone', s.phone,
           'status', s.status,
           'pass_enabled', s.pass_enabled,
           'benefit_title', s.pass_benefit_title,
           'benefit_note', s.pass_benefit_note,
           'hours_json', s.hours_json,
           'photos', to_jsonb(s.photos),
           'verified_at', s.verified_at,
           'hours_weekday', s.hours_weekday,
           'hours_weekend', s.hours_weekend,
           'hours_fri', s.hours_fri,
           'hours_sat', s.hours_sat,
           'hours_sun', s.hours_sun,
           'break_weekday', s.break_weekday,
           'break_weekend', s.break_weekend,
           'break_raw', s.break_raw
         ) order by o.linked_at), '[]'::jsonb)
    into v_stores
    from public.store_owners o
    join public.stores s on s.id = o.store_id
   where o.user_id = v_uid and o.status = 'active';

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id,
           'kind', a.kind,
           'store_id', a.store_id,
           'store_name', coalesce(s.name, a.business_name),
           'store_area', s.area,
           'status', a.status,
           'created_at', a.created_at,
           'decided_at', a.decided_at,
           'reject_reason', a.reject_reason,
           'license_path', a.license_path
         ) order by a.created_at desc), '[]'::jsonb)
    into v_claims
    from public.owner_applications a
    left join public.stores s on s.id = a.store_id
   where a.user_id = v_uid;

  return jsonb_build_object('ok', true, 'stores', v_stores, 'claims', v_claims);
end;
$$;

grant execute on function public.owner_center_state() to authenticated;

-- ── 8. 매장 연결 신청(사업자등록증 1장) ──────────────────────────────
create or replace function public.owner_claim_store(
  p_store_id        integer,
  p_owner_name      text default null,
  p_business_number text default null,
  p_phone           text default null,
  p_license_path    text default null,
  p_note            text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_store    public.stores%rowtype;
  v_claim_id uuid;
  v_pending  integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;

  select * into v_store from public.stores s where s.id = p_store_id;
  if not found or v_store.status = 'hidden' then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;

  if public.is_store_owner(p_store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'already_owner', 'store_id', p_store_id);
  end if;

  if exists (select 1 from public.store_owners o where o.store_id = p_store_id and o.status = 'active') then
    return jsonb_build_object('ok', false, 'reason', 'store_taken');
  end if;

  select id into v_claim_id
    from public.owner_applications a
   where a.user_id = v_uid and a.store_id = p_store_id and a.status = 'pending'
   order by a.created_at desc limit 1;
  if v_claim_id is not null then
    return jsonb_build_object('ok', true, 'reason', 'pending', 'claim_id', v_claim_id);
  end if;

  select count(*) into v_pending
    from public.owner_applications a
   where a.user_id = v_uid and a.status = 'pending'
     and a.created_at > now() - interval '1 day';
  if v_pending >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;

  insert into public.owner_applications (
    user_id, kind, store_id, business_name, business_number, owner_name, phone,
    address, license_url, license_path, note, payload, status
  ) values (
    v_uid, 'claim', p_store_id, v_store.name,
    nullif(btrim(coalesce(p_business_number, '')), ''),
    nullif(btrim(coalesce(p_owner_name, '')), ''),
    nullif(btrim(coalesce(p_phone, '')), ''),
    v_store.address,
    nullif(btrim(coalesce(p_license_path, '')), ''),
    nullif(btrim(coalesce(p_license_path, '')), ''),
    nullif(btrim(coalesce(p_note, '')), ''),
    jsonb_build_object('store_name', v_store.name, 'area', v_store.area, 'source', 'owner-center-1209'),
    'pending'
  )
  returning id into v_claim_id;

  return jsonb_build_object('ok', true, 'reason', 'submitted', 'claim_id', v_claim_id, 'store_id', p_store_id);
end;
$$;

grant execute on function public.owner_claim_store(integer, text, text, text, text, text) to authenticated;

-- ── 9. 새 매장 등록 신청(오후 2시에 아직 없는 매장) ──────────────────
create or replace function public.owner_claim_new_store(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_name     text := btrim(coalesce(payload->>'name', ''));
  v_bizno    text := nullif(btrim(coalesce(payload->>'businessNumber', '')), '');
  v_claim_id uuid;
  v_pending  integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;
  if v_name = '' then
    return jsonb_build_object('ok', false, 'reason', 'name_required');
  end if;

  select count(*) into v_pending
    from public.owner_applications a
   where a.user_id = v_uid and a.status = 'pending'
     and a.created_at > now() - interval '1 day';
  if v_pending >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;

  insert into public.owner_applications (
    user_id, kind, store_id, business_name, business_number, owner_name, phone,
    address, license_url, license_path, note, payload, status
  ) values (
    v_uid, 'new_store', null, v_name, v_bizno,
    nullif(btrim(coalesce(payload->>'ownerName', '')), ''),
    nullif(btrim(coalesce(payload->>'phone', '')), ''),
    nullif(btrim(coalesce(payload->>'address', '')), ''),
    nullif(btrim(coalesce(payload->>'licensePath', '')), ''),
    nullif(btrim(coalesce(payload->>'licensePath', '')), ''),
    nullif(btrim(coalesce(payload->>'note', '')), ''),
    payload, 'pending'
  )
  returning id into v_claim_id;

  return jsonb_build_object('ok', true, 'reason', 'submitted', 'claim_id', v_claim_id);
end;
$$;

grant execute on function public.owner_claim_new_store(jsonb) to authenticated;

-- ── 10. 점주: 요일별 영업시간·브레이크 저장 ──────────────────────────
create or replace function public.owner_update_hours(p_store_id integer, p_hours jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_days  text[] := array['mon','tue','wed','thu','fri','sat','sun'];
  v_day   text;
  v_val   jsonb;
  v_out   jsonb := '{}'::jsonb;
  v_closed boolean;
  v_open  text;
  v_close text;
  v_bs    text;
  v_be    text;
  v_break text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;
  if not public.is_store_owner(p_store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;
  if p_hours is null or jsonb_typeof(p_hours) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_hours');
  end if;

  foreach v_day in array v_days loop
    v_val := p_hours -> v_day;
    if v_val is null or jsonb_typeof(v_val) <> 'object' then
      return jsonb_build_object('ok', false, 'reason', 'bad_day', 'day', v_day);
    end if;

    v_closed := coalesce((v_val->>'closed')::boolean, false);
    if v_closed then
      v_out := v_out || jsonb_build_object(v_day, jsonb_build_object('closed', true));
      continue;
    end if;

    v_open  := btrim(coalesce(v_val->>'open', ''));
    v_close := btrim(coalesce(v_val->>'close', ''));
    if v_open !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_close !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      return jsonb_build_object('ok', false, 'reason', 'bad_time', 'day', v_day);
    end if;

    v_bs := btrim(coalesce(v_val->>'break_start', ''));
    v_be := btrim(coalesce(v_val->>'break_end', ''));
    if v_bs <> '' or v_be <> '' then
      if v_bs !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_be !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_bs >= v_be then
        return jsonb_build_object('ok', false, 'reason', 'bad_break', 'day', v_day);
      end if;
    else
      v_bs := null;
      v_be := null;
    end if;

    v_out := v_out || jsonb_build_object(v_day, jsonb_build_object(
      'closed', false, 'open', v_open, 'close', v_close,
      'break_start', v_bs, 'break_end', v_be
    ));
  end loop;

  v_break := nullif(concat_ws(' / ',
      case when v_out->'mon'->>'break_start' is not null
           then '평일 ' || (v_out->'mon'->>'break_start') || ' ~ ' || (v_out->'mon'->>'break_end') end,
      case when v_out->'sat'->>'break_start' is not null
           then '주말 ' || (v_out->'sat'->>'break_start') || ' ~ ' || (v_out->'sat'->>'break_end') end
    ), '');

  update public.stores
     set hours_json     = v_out,
         hours_weekday  = public.hours_text(v_out->'mon'),
         hours_weekend  = public.hours_text(v_out->'sat'),
         hours_fri      = public.hours_text(v_out->'fri'),
         hours_sat      = public.hours_text(v_out->'sat'),
         hours_sun      = public.hours_text(v_out->'sun'),
         break_weekday  = concat_ws('', case when v_out->'mon'->>'break_start' is not null
              then (v_out->'mon'->>'break_start') || ' ~ ' || (v_out->'mon'->>'break_end') end),
         break_weekend  = concat_ws('', case when v_out->'sat'->>'break_start' is not null
              then (v_out->'sat'->>'break_start') || ' ~ ' || (v_out->'sat'->>'break_end') end),
         break_raw      = coalesce(v_break, '없음'),
         updated_at     = now()
   where id = p_store_id;

  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'hours', v_out);
end;
$$;

grant execute on function public.owner_update_hours(integer, jsonb) to authenticated;

-- ── 11. 점주: 오늘의 혜택 저장(소유 확인) ────────────────────────────
create or replace function public.owner_set_benefit(p_store_id integer, p_title text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;
  if not public.is_store_owner(p_store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;
  if v_title = '' then
    return jsonb_build_object('ok', false, 'reason', 'title_required');
  end if;
  if char_length(v_title) > 60 then
    return jsonb_build_object('ok', false, 'reason', 'title_too_long');
  end if;

  update public.stores
     set pass_benefit_title = v_title,
         pass_benefit_note  = nullif(btrim(coalesce(p_note, '')), ''),
         pass_enabled       = true,
         updated_at         = now()
   where id = p_store_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;

  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'title', v_title,
                            'note', nullif(btrim(coalesce(p_note, '')), ''));
end;
$$;

grant execute on function public.owner_set_benefit(integer, text, text) to authenticated;

-- ── 12. 점주: 매장 사진 추가·삭제 ───────────────────────────────────
create or replace function public.owner_add_photo(p_store_id integer, p_path text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_path  text := btrim(coalesce(p_path, ''));
  v_photos text[];
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;
  if not public.is_store_owner(p_store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;
  if v_path = '' or split_part(v_path, '/', 1) <> v_uid::text then
    return jsonb_build_object('ok', false, 'reason', 'bad_path');
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'store-photos' and o.name = v_path) then
    return jsonb_build_object('ok', false, 'reason', 'file_not_found');
  end if;

  select s.photos into v_photos from public.stores s where s.id = p_store_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;
  v_photos := coalesce(v_photos, '{}'::text[]);
  if v_path = any (v_photos) then
    return jsonb_build_object('ok', true, 'photos', to_jsonb(v_photos));
  end if;
  if array_length(v_photos, 1) >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'too_many', 'photos', to_jsonb(v_photos));
  end if;

  v_photos := v_photos || v_path;
  update public.stores set photos = v_photos, updated_at = now() where id = p_store_id;

  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'photos', to_jsonb(v_photos));
end;
$$;

grant execute on function public.owner_add_photo(integer, text) to authenticated;

create or replace function public.owner_remove_photo(p_store_id integer, p_path text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_path   text := btrim(coalesce(p_path, ''));
  v_photos text[];
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;
  if not public.is_store_owner(p_store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;

  select s.photos into v_photos from public.stores s where s.id = p_store_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;
  v_photos := array_remove(coalesce(v_photos, '{}'::text[]), v_path);
  update public.stores set photos = v_photos, updated_at = now() where id = p_store_id;

  if split_part(v_path, '/', 1) = v_uid::text then
    delete from storage.objects o where o.bucket_id = 'store-photos' and o.name = v_path;
  end if;

  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'photos', to_jsonb(v_photos));
end;
$$;

grant execute on function public.owner_remove_photo(integer, text) to authenticated;

-- ── 13. 점주: 오늘 영업 상태(소유 확인, PIN 불필요) ──────────────────
create or replace function public.owner_set_status(p_store_id integer, p_status text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_today  date := (now() at time zone 'Asia/Seoul')::date;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;
  if v_status not in ('normal', 'closed', 'no_break') then
    return jsonb_build_object('ok', false, 'reason', 'bad_status');
  end if;
  if not public.is_store_owner(p_store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;

  insert into public.store_owner_checks (store_id, status, note, checked_on, updated_at)
  values (p_store_id, v_status, nullif(btrim(coalesce(p_note, '')), ''), v_today, now())
  on conflict (store_id) do update
    set status = excluded.status,
        note = excluded.note,
        checked_on = excluded.checked_on,
        updated_at = now();

  if v_status = 'normal' then
    update public.stores set verified_at = v_today, updated_at = now() where id = p_store_id;
  end if;

  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'status', v_status, 'checked_on', v_today);
end;
$$;

grant execute on function public.owner_set_status(integer, text, text) to authenticated;

-- ── 14. 점주: 쿠폰 사용 처리(소유 확인 — PIN 없이) ───────────────────
create or replace function public.owner_redeem_coupon(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_coupon public.coupons%rowtype;
  v_store  public.stores%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;

  p_code := upper(btrim(coalesce(p_code, '')));
  select * into v_coupon from public.coupons c where c.code = p_code;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  select * into v_store from public.stores s where s.id = v_coupon.store_id;
  if not public.is_store_owner(v_coupon.store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;

  if v_coupon.status = 'used' then
    return jsonb_build_object('ok', false, 'reason', 'already_used', 'store_name', v_store.name);
  end if;
  if v_coupon.expires_at < now() then
    update public.coupons set status = 'expired' where id = v_coupon.id;
    return jsonb_build_object('ok', false, 'reason', 'expired', 'store_name', v_store.name);
  end if;

  update public.coupons
     set status = 'used', used_at = now(), attempts = attempts + 1
   where id = v_coupon.id
  returning * into v_coupon;

  return jsonb_build_object(
    'ok', true, 'store_name', v_store.name,
    'coupon', jsonb_build_object(
      'id', v_coupon.id, 'code', v_coupon.code, 'store_id', v_coupon.store_id,
      'benefit_title', v_coupon.benefit_title, 'status', v_coupon.status, 'used_at', v_coupon.used_at
    )
  );
end;
$$;

grant execute on function public.owner_redeem_coupon(text) to authenticated;

-- ── 15. 어드민: 점주 연결 신청 목록 ─────────────────────────────────
create or replace function public.admin_list_owner_claims(p_key text, p_status text default null)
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

  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at desc), '[]'::jsonb)
    into v_out
  from (
    select a.id, a.kind, a.status, a.store_id,
           coalesce(s.name, a.business_name) as store_name,
           s.area as store_area,
           a.business_name, a.business_number, a.owner_name, a.phone, a.address,
           a.license_path, a.note, a.created_at, a.decided_at, a.reject_reason,
           a.user_id, u.email as user_email,
           (select o.user_id from public.store_owners o where o.store_id = a.store_id and o.status = 'active') as current_owner,
           (select count(*) from public.owner_applications x
             where x.store_id = a.store_id and x.status = 'pending') as pending_count
      from public.owner_applications a
      left join public.stores s on s.id = a.store_id
      left join auth.users u on u.id = a.user_id
     where a.user_id is not null
       and (p_status is null or a.status = p_status)
     limit 200
  ) t;

  return jsonb_build_object('ok', true, 'claims', v_out);
end;
$$;

grant execute on function public.admin_list_owner_claims(text, text) to anon, authenticated;

-- ── 16. 어드민: 승인·반려 ────────────────────────────────────────────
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
      lpad((floor(random() * 9000) + 1000)::int::text, 4, '0'),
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
                            'user_id', v_claim.user_id);
end;
$$;

grant execute on function public.admin_decide_owner_claim(uuid, text, text, text) to anon, authenticated;

-- ── 17. 어드민: 소유 연결 해제 ───────────────────────────────────────
create or replace function public.admin_unlink_owner(p_store_id integer, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select value from public.app_settings where key = 'admin_key') is distinct from p_key then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized');
  end if;
  update public.store_owners set status = 'revoked' where store_id = p_store_id and status = 'active';
  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'revoked', found);
end;
$$;

grant execute on function public.admin_unlink_owner(integer, text) to anon, authenticated;

-- ── 18. 옛 PIN 전용 쓰기 함수 잠금 ──────────────────────────────────
--    (로그인·소유 확인 없이 아무 매장이나 고칠 수 있어 더 이상 쓰지 않는다)
revoke execute on function public.update_store_benefit(integer, text, text, text) from public, anon, authenticated;
revoke execute on function public.register_owner_store(jsonb)                          from public, anon, authenticated;

-- ── 19. 점주 RPC 는 로그인 사용자(authenticated)만 실행 ─────────────
--    (기본 PUBLIC 실행 권한을 되돌려, anon 키로는 호출 자체가 막힌다)
revoke execute on function public.owner_center_state()                                     from public, anon;
revoke execute on function public.owner_claim_store(integer, text, text, text, text, text) from public, anon;
revoke execute on function public.owner_claim_new_store(jsonb)                             from public, anon;
revoke execute on function public.owner_update_hours(integer, jsonb)                        from public, anon;
revoke execute on function public.owner_set_benefit(integer, text, text)                   from public, anon;
revoke execute on function public.owner_add_photo(integer, text)                            from public, anon;
revoke execute on function public.owner_remove_photo(integer, text)                         from public, anon;
revoke execute on function public.owner_set_status(integer, text, text)                     from public, anon;
revoke execute on function public.owner_redeem_coupon(text)                                 from public, anon;

-- 끝.
