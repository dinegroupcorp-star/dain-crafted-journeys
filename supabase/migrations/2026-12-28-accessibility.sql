-- =====================================================================
-- 오후 2시 (Owhoo 2) · 마이그레이션 2026-12-28
-- 「♿ 배리어프리(이동약자 접근성) — 점주 3항목 자율 체크 · 손님 필터/배지」
--
-- 바뀌는 것
--   stores.accessibility   점주가 사장님 센터에서 직접 체크한 접근성 정보(공개 정보)
--                          {"no_step": bool, "ramp": bool, "elevator": bool}
--                          · no_step  = 입구 단차 없음
--                          · ramp     = 입구 경사로 있음
--                          · elevator = 엘리베이터 있음
--                          기본값 '{}' — 기존 매장 576곳은 전부 미확인(체크 없음) 상태로 시작한다.
--                          (확인되지 않은 매장은 손님 화면에 배지도 표시도 나오지 않는다)
--   RPC owner_update_accessibility(p_store_id integer, p_accessibility jsonb)
--                          owner_update_hours 와 같은 보안 모델:
--                          auth.uid() 로그인 + store_owners 소유 확인(public.is_store_owner) 후
--                          정해진 3개 키의 불리언만 정규화해 저장한다.
--   RPC owner_center_state()  반환 매장 항목에 'accessibility' 추가(기존 필드는 그대로).
--
-- 원칙: 기존 매장 행은 수정·삭제하지 않는다(컬럼 추가와 함수 교체만). 데이터 백필·추측 채움 없음.
-- 적용: Supabase SQL Editor 또는 Management API /v1/projects/{ref}/database/query
--       (project haoneatvwiliwueuunds) — 이 파일 전체를 한 번 실행하면 된다. 여러 번 실행해도 안전.
-- =====================================================================

-- ── 1. 매장: 점주 확인 접근성(배리어프리) 3항목 ──────────────────────
alter table public.stores add column if not exists accessibility jsonb not null default '{}'::jsonb;
comment on column public.stores.accessibility is
  '점주가 사장님 센터에서 직접 확인해 체크한 접근성(배리어프리) 정보 {"no_step":bool,"ramp":bool,"elevator":bool}. 미확인 매장은 {}.';

-- 공개 읽기: stores 는 이미 anon/authenticated 에 select 권한 + RLS(status <> hidden) 이다(컬럼 추가라 그대로 읽힌다).
grant select on public.stores to anon, authenticated;

-- ── 2. 점주: 배리어프리 저장(소유 확인) ──────────────────────────────
create or replace function public.owner_update_accessibility(p_store_id integer, p_accessibility jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb := '{}'::jsonb;
  v_key text;
  v_val text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login_required');
  end if;
  if not public.is_store_owner(p_store_id, v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;
  if p_accessibility is null or jsonb_typeof(p_accessibility) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_accessibility');
  end if;

  -- 정해진 3개 키만 불리언으로 정규화한다(임의 키·문자열이 들어와도 저장하지 않는다).
  foreach v_key in array array['no_step', 'ramp', 'elevator']::text[] loop
    v_val := lower(btrim(coalesce(p_accessibility ->> v_key, '')));
    v_out := v_out || jsonb_build_object(v_key, v_val in ('true', 't', '1', 'yes', 'on'));
  end loop;

  update public.stores
     set accessibility = v_out,
         updated_at    = now()
   where id = p_store_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;

  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'accessibility', v_out);
end;
$$;

revoke execute on function public.owner_update_accessibility(integer, jsonb) from public, anon;
grant execute on function public.owner_update_accessibility(integer, jsonb) to authenticated;

-- ── 3. 점주 센터 상태 — 내 매장 항목에 accessibility 추가 ────────────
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
           'accessibility', coalesce(s.accessibility, '{}'::jsonb),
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

revoke execute on function public.owner_center_state() from public, anon;
grant execute on function public.owner_center_state() to authenticated;

-- ── 4. 확인용(참고) ──────────────────────────────────────────────────
-- select column_name, data_type, column_default
--   from information_schema.columns
--  where table_schema = 'public' and table_name = 'stores' and column_name = 'accessibility';
-- select id, accessibility from public.stores order by id limit 5;   -- 전부 '{}' 이어야 한다(미확인)
-- 끝.
