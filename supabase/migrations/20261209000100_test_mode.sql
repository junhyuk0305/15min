-- 테스트 모드(2026-12-08). 시간과 날짜를 기다리지 않고 화면을 확인하려고 넣는다. 출시 전에 되돌린다.
-- 1) 사용자별 서버 시계: test_clock에 이동량을 두고, 공개 RPC는 now() 대신 app_private.now_for(auth.uid())를 넘긴다.
--    시계를 안 옮긴 사용자는 now()와 같다. 시계는 앞으로만 간다.
-- 2) cron(판정, 포기 확정, 정지 해제)은 실제 시각으로 돈다. 앞서 간 사용자의 미래 날은 건드리지 않는다.
-- 3) 테스트 RPC 4개: test_set_clock, test_fill_day, test_end_giveup, test_end_suspension.
-- 되돌릴 때: 아래 test_ 함수와 now_for, test_clock 표를 지우고, 공개 함수를 now()로 다시 만드는 마이그레이션을 새로 만든다.
--            Edge 함수 server.ts의 이동량과 앱의 "테스트 모드(2026-12-08)" 주석 자리도 지운다.
--            시계를 옮긴 계정의 기록은 미래 날짜로 남는다. 되돌린 뒤에는 그 계정을 지운다.

-- ───────── 1. 시계 ─────────

create table public.test_clock (
  user_id uuid primary key references auth.users (id) on delete cascade,
  offset_ms bigint not null default 0
);

-- 클라이언트는 표를 직접 읽거나 쓰지 않는다. 아래 RPC로만 바꾼다. Edge 함수는 service role로 읽는다
alter table public.test_clock enable row level security;
revoke all on table public.test_clock from anon, authenticated;

-- 그 사용자의 지금. 시계 행이 없거나 p_uid가 null이면 now()
create function app_private.now_for(p_uid uuid)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select now() + coalesce((select c.offset_ms from public.test_clock c where c.user_id = p_uid), 0) * interval '1 millisecond';
$$;

-- 시계를 p_at으로 옮긴다. 이동량은 줄이지 않는다. 같은 계정 요청이 동시에 와도 시계가 뒤로 가지 않는다
create function app_private.move_clock(p_uid uuid, p_at timestamptz)
returns void
language sql
set search_path = ''
as $$
  insert into public.test_clock (user_id, offset_ms)
  values (p_uid, floor(extract(epoch from p_at - now()) * 1000)::bigint)
  on conflict (user_id) do update set offset_ms = greatest(public.test_clock.offset_ms, excluded.offset_ms);
$$;

revoke all on function
  app_private.now_for(uuid),
  app_private.move_clock(uuid, timestamptz)
from public, anon, authenticated;

-- ───────── 2. 공개 RPC: now()를 now_for(auth.uid())로 ─────────
-- 본문은 각 함수의 가장 최근 정의(20261018000400_rpc.sql)와 같다. now()만 바꿨다.
-- create or replace라 실행 권한은 그대로 남는다.

create or replace function public.server_now()
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.now_for(auth.uid());
$$;

create or replace function public.create_goal(
  p_name text,
  p_reason text,
  p_period_days int,
  p_weekdays int[],
  p_start_minutes int,
  p_target_minutes int,
  p_situation jsonb,
  p_subsituations jsonb
)
returns public.goals
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.create_goal(
    auth.uid(), p_name, p_reason, p_period_days, p_weekdays, p_start_minutes, p_target_minutes,
    p_situation, p_subsituations, app_private.now_for(auth.uid())
  );
end;
$$;

create or replace function public.settle_me()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    perform app_private.err('invalid');
  end if;
  perform app_private.settle_user(auth.uid(), app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.start_day(p_goal uuid, p_reason text)
returns public.days
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.start_day(auth.uid(), p_goal, p_reason, app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.save_progress(p_goal uuid, p_day date, p_active_seconds int, p_phase text)
returns public.days
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.save_progress(auth.uid(), p_goal, p_day, p_active_seconds, p_phase, app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.start_retro(p_goal uuid, p_day date)
returns public.days
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.start_retro(auth.uid(), p_goal, p_day, app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.save_retro_progress(p_goal uuid, p_day date, p_seconds int)
returns public.days
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.save_retro_progress(auth.uid(), p_goal, p_day, p_seconds, app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.complete_day(p_goal uuid, p_day date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.complete_day(auth.uid(), p_goal, p_day, app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.use_coupon(p_goal uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.use_coupon(auth.uid(), p_goal, app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.request_giveup(p_goal uuid)
returns public.goals
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.request_giveup(auth.uid(), p_goal, app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.withdraw_giveup(p_goal uuid)
returns public.goals
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.withdraw_giveup(auth.uid(), p_goal, app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.declare_achievement(p_goal uuid)
returns public.goals
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.declare_achievement(auth.uid(), p_goal, app_private.now_for(auth.uid()));
end;
$$;

create or replace function public.change_schedule(p_goal uuid, p_start_minutes int, p_target_minutes int, p_weekdays int[])
returns public.goals
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.change_schedule(auth.uid(), p_goal, p_start_minutes, p_target_minutes, p_weekdays, app_private.now_for(auth.uid()));
end;
$$;

-- ───────── 3. 테스트 RPC ─────────

-- 내 시각을 p_at으로 옮기고 그 시각으로 정리(판정, 포기 확정, 정지 해제)한다. 과거로는 못 간다.
create function public.test_set_clock(p_at timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  -- 365일 상한: 먼 미래로 가면 settle_user가 하루마다 날 행을 만들어 쓰기가 폭증한다
  if v_uid is null or p_at is null or p_at < app_private.now_for(v_uid)
     or p_at > app_private.now_for(v_uid) + interval '365 days' then
    perform app_private.err('invalid');
  end if;
  perform app_private.move_clock(v_uid, p_at);
  perform app_private.settle_user(v_uid, p_at);
  return p_at;
end;
$$;

-- 그날을 완료로 채운다. 학습 분과 회고 3분을 채운 것으로 친다.
-- 채운 뒤 쿠폰, 쿠폰 진행일, 기준 주 수를 first_day부터 날 순서대로 다시 센다(complete_day, use_coupon, settle과 같은 규칙).
-- 그래서 날짜를 거꾸로 채워도 차례로 완료한 것과 같다.
create function public.test_fill_day(p_goal uuid, p_day date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := app_private.now_for(auth.uid());
  g public.goals;
  r public.days;
  v_set record;
  v_today date;
  v_coupons int;
  v_weeks int;
  v_progress int := 0;
  v_earned boolean;
begin
  if v_uid is null or not exists (
    select 1 from public.goals where id = p_goal and user_id = v_uid and status = 'active'
  ) then
    perform app_private.err('invalid');
  end if;
  g := app_private.own_goal(v_uid, p_goal, v_now);
  if g.giveup_requested_at is not null and g.giveup_requested_at + interval '24 hours' <= v_now then
    perform app_private.err('invalid');
  end if;

  v_today := app_private.day_key(v_now, app_private.tz_of(v_uid));
  if p_day is null or p_day < g.first_day or p_day > v_today then
    perform app_private.err('invalid');
  end if;
  select * into v_set from app_private.settings_for(g, p_day);
  select * into r from public.days where goal_id = g.id and day = p_day for update;
  if not app_private.is_study_day(p_day, v_set.weekdays)
     or r.status in ('done', 'coupon', 'rest') then
    perform app_private.err('invalid');
  end if;

  -- 다시 세기의 출발점: 지금 값에서 지금까지 받은 쿠폰과 쓴 쿠폰을 되돌린다
  select g.coupons - count(*) filter (where d.status = 'done' and d.coupon_earned) + count(*) filter (where d.status = 'coupon'),
         g.coupon_streak_goal_weeks - count(*) filter (where d.status = 'done' and d.coupon_earned)
  into v_coupons, v_weeks
  from public.days d
  where d.goal_id = g.id;

  insert into public.days as d (goal_id, day, user_id, status, phase, target_minutes, active_seconds, retro_seconds, completed_at)
  values (g.id, p_day, v_uid, 'done', 'retro', v_set.target_minutes, v_set.target_minutes * 60, 180, v_now)
  on conflict (goal_id, day) do update
  set status = 'done',
      phase = 'retro',
      active_seconds = d.target_minutes * 60,
      retro_seconds = 180,
      completed_at = v_now;

  for r in select * from public.days where goal_id = g.id and day >= g.first_day order by day loop
    if r.status = 'done' then
      v_progress := v_progress + 1;
      v_earned := v_progress >= v_weeks * cardinality(g.weekdays);
      if v_earned then
        v_coupons := v_coupons + 1;
        v_weeks := v_weeks + 1;
        v_progress := 0;
      end if;
      if r.coupon_earned is distinct from v_earned then
        update public.days set coupon_earned = v_earned where goal_id = g.id and day = r.day;
      end if;
    elsif r.status = 'coupon' then
      v_coupons := v_coupons - 1;
      v_progress := 0;
    elsif r.status = 'failed' then
      v_progress := 0;
    end if;
  end loop;

  update public.goals
  set coupons = v_coupons, coupon_streak_goal_weeks = v_weeks, coupon_progress_days = v_progress
  where id = g.id
  returning * into g;

  select * into r from public.days where goal_id = g.id and day = p_day;
  return jsonb_build_object('day', to_jsonb(r), 'coupon_earned', r.coupon_earned, 'coupons', g.coupons);
end;
$$;

-- 포기 대기를 바로 끝낸다: 신청 + 24시간 + 1초로 시계를 옮기고 확정한다.
-- 시계가 이미 그보다 앞이면 지금 시각으로 확정한다(시계는 앞으로만 간다).
create function public.test_end_giveup(p_goal uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_requested timestamptz;
  v_at timestamptz;
begin
  select giveup_requested_at into v_requested
  from public.goals
  where id = p_goal and user_id = v_uid and status = 'active';
  if v_requested is null then
    perform app_private.err('not_active');
  end if;
  v_at := greatest(v_requested + interval '24 hours 1 second', app_private.now_for(v_uid));
  perform app_private.move_clock(v_uid, v_at);
  perform app_private.confirm_goal_giveup(p_goal, v_at);
end;
$$;

-- 정지를 바로 푼다: 정지 끝 + 1초로 시계를 옮기고 해제한다.
create function public.test_end_suspension()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_until timestamptz;
  v_at timestamptz;
begin
  select suspended_until into v_until from public.profiles where user_id = v_uid;
  if v_until is null or v_until < app_private.now_for(v_uid) then
    perform app_private.err('invalid');
  end if;
  v_at := v_until + interval '1 second';
  perform app_private.move_clock(v_uid, v_at);
  perform app_private.release_suspensions(v_at, v_uid);
end;
$$;

revoke execute on function
  public.test_set_clock(timestamptz),
  public.test_fill_day(uuid, date),
  public.test_end_giveup(uuid),
  public.test_end_suspension()
from public, anon, authenticated;

-- 모든 로그인 계정(체험 입장 포함)이 부른다(오너 결정 19번)
grant execute on function
  public.test_set_clock(timestamptz),
  public.test_fill_day(uuid, date),
  public.test_end_giveup(uuid),
  public.test_end_suspension()
to authenticated;
