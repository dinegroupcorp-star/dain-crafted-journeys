-- =====================================================================
-- 오후 2시 (Owhoo 2) · 마이그레이션 2026-12-08
-- 「지금 열려 있음」 최종 확인일 표시 + 사용자 제보 + 점주 보증 레이어
--
-- 추가되는 것
--   public.store_reports        사용자 제보 (지금 열려 있어요 / 문 닫혀 있어요)
--   public.store_owner_checks   점주 보증 (오늘 정상영업 / 오늘 휴무 / 브레이크 없음)
--   RPC report_store_status()   제보 저장 (익명·회원 모두, 기기별 쿨타임)
--   RPC store_status()          매장별 최근 상태 요약 (앱·정적 페이지가 읽는 공개 창구)
--   RPC owner_set_status()      점주 PIN 확인 후 오늘 영업 상태 갱신
--
-- 적용: Supabase SQL Editor 또는 Management API(/v1/projects/{ref}/database/query)
-- 두 테이블 모두 RLS 를 켜고 정책을 두지 않는다 → anon/authenticated 는 표를 직접 읽거나
-- 쓸 수 없고, 위 SECURITY DEFINER 함수로만 접근한다(원문 기기 ID·제보 이력 비노출).
-- =====================================================================

-- ── 1. 사용자 제보 ────────────────────────────────────────────────────
create table if not exists public.store_reports (
  id          bigserial primary key,
  store_id    integer not null references public.stores (id) on delete cascade,
  status      text not null check (status in ('open', 'closed')),
  reporter    text not null default 'guest',      -- guest | member
  device_id   text,                                -- 앱이 만든 익명 기기 ID (쿨타임용, 개인정보 아님)
  created_at  timestamptz not null default now()
);
create index if not exists store_reports_store_idx  on public.store_reports (store_id, created_at desc);
create index if not exists store_reports_device_idx on public.store_reports (device_id, store_id, created_at desc);

alter table public.store_reports enable row level security;
revoke all on public.store_reports from anon, authenticated;

-- ── 2. 점주 보증 (오늘 영업 상태) ─────────────────────────────────────
create table if not exists public.store_owner_checks (
  store_id    integer primary key references public.stores (id) on delete cascade,
  status      text not null check (status in ('normal', 'closed', 'no_break')),
  note        text,
  checked_on  date not null default ((now() at time zone 'Asia/Seoul')::date),
  updated_at  timestamptz not null default now()
);

alter table public.store_owner_checks enable row level security;
revoke all on public.store_owner_checks from anon, authenticated;

-- ── 3. RPC: 사용자 제보 ───────────────────────────────────────────────
create or replace function public.report_store_status(
  p_store_id integer,
  p_status   text,
  p_device   text default null,
  p_reporter text default 'guest'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status  text := lower(btrim(coalesce(p_status, '')));
  v_device  text := nullif(left(btrim(coalesce(p_device, '')), 64), '');
  v_store   public.stores%rowtype;
  v_last    timestamptz;
  v_day_cnt integer;
  v_open    integer;
  v_closed  integer;
begin
  if v_status not in ('open', 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'bad_status');
  end if;

  select * into v_store from public.stores s where s.id = p_store_id;
  if not found or v_store.status = 'hidden' then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;

  -- 도배 방지 ①: 같은 기기·같은 매장 10분 쿨타임
  if v_device is not null then
    select max(r.created_at) into v_last
      from public.store_reports r
     where r.store_id = p_store_id and r.device_id = v_device
       and r.created_at > now() - interval '10 minutes';
    if v_last is not null then
      return jsonb_build_object('ok', false, 'reason', 'cooldown',
        'retry_after_sec', greatest(1, 600 - extract(epoch from (now() - v_last))::int));
    end if;

    -- 도배 방지 ②: 같은 기기·같은 매장 하루 5회
    select count(*) into v_day_cnt
      from public.store_reports r
     where r.store_id = p_store_id and r.device_id = v_device
       and r.created_at > now() - interval '1 day';
    if v_day_cnt >= 5 then
      return jsonb_build_object('ok', false, 'reason', 'daily_limit');
    end if;
  end if;

  -- 도배 방지 ③: 기기 ID 없이도 매장당 1시간 40건까지만
  select count(*) into v_day_cnt
    from public.store_reports r
   where r.store_id = p_store_id and r.created_at > now() - interval '1 hour';
  if v_day_cnt >= 40 then
    return jsonb_build_object('ok', false, 'reason', 'busy');
  end if;

  insert into public.store_reports (store_id, status, reporter, device_id)
  values (p_store_id, v_status,
          case when p_reporter = 'member' then 'member' else 'guest' end,
          v_device);

  select count(*) filter (where r.status = 'open'),
         count(*) filter (where r.status = 'closed')
    into v_open, v_closed
    from public.store_reports r
   where r.store_id = p_store_id and r.created_at > now() - interval '6 hours';

  return jsonb_build_object('ok', true, 'status', v_status, 'at', now(),
                            'open_count_6h', coalesce(v_open, 0),
                            'closed_count_6h', coalesce(v_closed, 0));
end;
$$;

grant execute on function public.report_store_status(integer, text, text, text) to anon, authenticated;

-- ── 4. RPC: 매장별 최근 상태 요약 (공개 읽기) ─────────────────────────
create or replace function public.store_status(p_store_ids integer[] default null)
returns table (
  store_id         integer,
  last_status      text,
  last_report_at   timestamptz,
  open_count_6h    integer,
  closed_count_6h  integer,
  owner_status     text,
  owner_note       text,
  owner_checked_on date,
  owner_updated_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
  with ids as (
    select s.id
      from public.stores s
     where (p_store_ids is null or s.id = any (p_store_ids))
       and s.status <> 'hidden'
  ), recent as (
    select r.store_id, r.status, r.created_at,
           row_number() over (partition by r.store_id order by r.created_at desc) as rn
      from public.store_reports r
      join ids on ids.id = r.store_id
     where r.created_at > now() - interval '6 hours'
  )
  select i.id as store_id,
         (select r.status from recent r where r.store_id = i.id and r.rn = 1) as last_status,
         (select r.created_at from recent r where r.store_id = i.id and r.rn = 1) as last_report_at,
         (select count(*)::int from recent r where r.store_id = i.id and r.status = 'open') as open_count_6h,
         (select count(*)::int from recent r where r.store_id = i.id and r.status = 'closed') as closed_count_6h,
         c.status as owner_status,
         c.note as owner_note,
         c.checked_on as owner_checked_on,
         c.updated_at as owner_updated_at
    from ids i
    left join public.store_owner_checks c on c.store_id = i.id;
$$;

grant execute on function public.store_status(integer[]) to anon, authenticated;

-- ── 5. RPC: 점주 보증 (오늘 영업 상태) ────────────────────────────────
create or replace function public.owner_set_status(
  p_store_id integer,
  p_status   text,
  p_pin      text,
  p_note     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_store  public.stores%rowtype;
  v_today  date := (now() at time zone 'Asia/Seoul')::date;
begin
  if v_status not in ('normal', 'closed', 'no_break') then
    return jsonb_build_object('ok', false, 'reason', 'bad_status');
  end if;

  select * into v_store from public.stores s where s.id = p_store_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'store_not_found');
  end if;
  if coalesce(p_pin, '') <> coalesce(v_store.pin, '') then
    return jsonb_build_object('ok', false, 'reason', 'pin_mismatch');
  end if;

  insert into public.store_owner_checks (store_id, status, note, checked_on, updated_at)
  values (p_store_id, v_status, nullif(btrim(coalesce(p_note, '')), ''), v_today, now())
  on conflict (store_id) do update
    set status = excluded.status,
        note = excluded.note,
        checked_on = excluded.checked_on,
        updated_at = now();

  -- 점주가 오늘 영업 상태를 확인했으므로 매장 데이터 확인일도 오늘로 올린다
  if v_status = 'normal' then
    update public.stores set verified_at = v_today, updated_at = now() where id = p_store_id;
  end if;

  return jsonb_build_object('ok', true, 'store_id', p_store_id, 'status', v_status,
                            'checked_on', v_today);
end;
$$;

grant execute on function public.owner_set_status(integer, text, text, text) to anon, authenticated;
