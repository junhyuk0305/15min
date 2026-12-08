-- 테스트용 우회(2026-11-25). 개인 사용과 소수 테스트로 범위를 줄이면서 시간 검사를 푼다.
-- 1) 학습 시작: 첫 학습일, 학습 요일, 약속 시각 30분 전 검사를 뺀다.
-- 2) 진행 저장: 센 시간이 서버 경과 시간을 넘어도 된다. 앱의 "다음 단계로" 버튼이 단계 끝까지 건너뛴다.
-- 3) 완료: 학습 분과 회고 3분은 센 시간으로만 본다. 서버 경과 시간은 보지 않는다.
-- 4) 목표: 하루 학습 분 5~30분, 학습 요일 주 1일 이상. src/lib/rules.ts TARGET_MIN, MIN_WEEKDAYS와 같다.

-- 표 제약도 같이 푼다. 이름은 20261018000200_tables.sql 열 제약의 자동 이름이다
alter table public.goals
  drop constraint goals_weekdays_check,
  drop constraint goals_target_minutes_check,
  add constraint goals_weekdays_check check (cardinality(weekdays) >= 1 and weekdays <@ array[0, 1, 2, 3, 4, 5, 6]),
  add constraint goals_target_minutes_check check (target_minutes between 5 and 30);

-- 요일 배열 정리: 중복 제거, 정렬. 0~6 밖 값이 있거나 비어 있으면 null
create or replace function app_private.norm_weekdays(p_weekdays int[])
returns int[]
language sql
immutable
set search_path = ''
as $$
  select case
    when p_weekdays is null then null
    when exists (select 1 from unnest(p_weekdays) w where w is null or w < 0 or w > 6) then null
    when (select count(distinct w) from unnest(p_weekdays) w) < 1 then null
    else (select array_agg(distinct w order by w) from unnest(p_weekdays) w)
  end;
$$;

create or replace function app_private.create_goal(
  p_uid uuid,
  p_name text,
  p_reason text,
  p_period_days int,
  p_weekdays int[],
  p_start_minutes int,
  p_target_minutes int,
  p_situation jsonb,
  p_subsituations jsonb,
  p_now timestamptz
)
returns public.goals
language plpgsql
set search_path = ''
as $$
declare
  p public.profiles;
  g public.goals;
  v_name text := app_private.clean(p_name);
  v_reason text := app_private.clean(p_reason);
  v_weekdays int[] := app_private.norm_weekdays(p_weekdays);
  v_subs jsonb := coalesce(p_subsituations, '[]'::jsonb);
  v_first date;
begin
  perform app_private.settle_user(p_uid, p_now);
  p := app_private.check_profile(p_uid, p_now);

  -- 같은 요청이 다시 오면(이름과 이유가 같으면) 이미 만든 목표를 돌려준다.
  select * into g from public.goals where user_id = p_uid and status = 'active';
  if found then
    if g.name = v_name and g.reason = v_reason then
      return g;
    end if;
    perform app_private.err('invalid');
  end if;

  if char_length(v_reason) < 20 then
    perform app_private.err('reason_short');
  end if;
  if char_length(v_reason) > 1000 then
    perform app_private.err('reason_long');
  end if;
  if char_length(v_name) not between 1 and 60
     or p_period_days is null or p_period_days not between 7 and 90
     or v_weekdays is null
     or p_start_minutes is null or p_start_minutes not between 0 and 1439
     or p_target_minutes is null or p_target_minutes not between 5 and 30
     or not app_private.valid_situation(p_situation)
     or not app_private.valid_subsituations(v_subs, 3) then
    perform app_private.err('invalid');
  end if;
  if app_private.crosses_boundary(p_start_minutes, p_target_minutes) then
    perform app_private.err('crosses_boundary');
  end if;

  v_first := app_private.day_key(p_now, p.timezone) + 1;

  insert into public.goals (
    user_id, name, reason, period_days, weekdays, start_minutes, target_minutes,
    situation, subsituations, first_day, settled_day, created_at
  ) values (
    p_uid, v_name, v_reason, p_period_days, v_weekdays, p_start_minutes, p_target_minutes,
    p_situation, v_subs, v_first, v_first - 1, p_now
  )
  returning * into g;

  insert into public.episodes (goal_id, index, user_id, subsituations)
  values (g.id, 0, p_uid, v_subs);

  return g;
end;
$$;

create or replace function app_private.change_schedule(
  p_uid uuid,
  p_goal uuid,
  p_start_minutes int,
  p_target_minutes int,
  p_weekdays int[],
  p_now timestamptz
)
returns public.goals
language plpgsql
set search_path = ''
as $$
declare
  g public.goals;
  v_weekdays int[] := app_private.norm_weekdays(p_weekdays);
  v_today date;
begin
  g := app_private.own_goal(p_uid, p_goal, p_now);
  perform app_private.require_active(g, p_now);
  if v_weekdays is null
     or p_start_minutes is null or p_start_minutes not between 0 and 1439
     or p_target_minutes is null or p_target_minutes not between 5 and 30 then
    perform app_private.err('invalid');
  end if;
  if app_private.crosses_boundary(p_start_minutes, p_target_minutes) then
    perform app_private.err('crosses_boundary');
  end if;
  v_today := app_private.day_key(p_now, app_private.tz_of(p_uid));

  update public.goals
  set pending_change = jsonb_build_object(
        'start_minutes', p_start_minutes,
        'target_minutes', p_target_minutes,
        'weekdays', to_jsonb(v_weekdays),
        'from_day', v_today + 1
      )
  where id = g.id
  returning * into g;
  return g;
end;
$$;

-- 학습 시작. 첫 학습일 전, 쉬는 요일, 약속 시각 전에도 시작할 수 있다.
create or replace function app_private.start_day(p_uid uuid, p_goal uuid, p_reason text, p_now timestamptz)
returns public.days
language plpgsql
set search_path = ''
as $$
declare
  g public.goals;
  p public.profiles;
  r public.days;
  v_set record;
  v_today date;
  v_reason text := app_private.clean(p_reason);
  v_prev text;
begin
  g := app_private.own_goal(p_uid, p_goal, p_now);
  p := app_private.check_profile(p_uid, p_now);
  perform app_private.require_active(g, p_now);

  v_today := app_private.day_key(p_now, p.timezone);
  select * into v_set from app_private.settings_for(g, v_today);

  -- 이미 시작했으면 그 행을 그대로 돌려준다(session_started_at 유지).
  select * into r from public.days where goal_id = g.id and day = v_today;
  if found then
    if r.status = 'progress' then
      return r;
    elsif r.status in ('done', 'coupon') then
      perform app_private.err('already_done');
    end if;
    perform app_private.err('invalid');
  end if;

  if char_length(v_reason) < 20 then
    perform app_private.err('reason_short');
  end if;
  if char_length(v_reason) > 500 then
    perform app_private.err('reason_long');
  end if;
  -- 직전에 쓴 오늘의 이유와 같으면 안 된다.
  select d.today_reason into v_prev
  from public.days d
  where d.goal_id = g.id and d.day < v_today and d.today_reason is not null
  order by d.day desc
  limit 1;
  if v_prev is not null and v_prev = v_reason then
    perform app_private.err('reason_same');
  end if;

  insert into public.days (goal_id, day, user_id, status, today_reason, phase, target_minutes, session_started_at)
  values (g.id, v_today, p_uid, 'progress', v_reason, 'A', v_set.target_minutes, p_now)
  returning * into r;
  return r;
end;
$$;

-- 진행 저장. 센 시간은 학습 분까지만. 서버 경과 시간으로 자르지 않는다.
create or replace function app_private.save_progress(
  p_uid uuid,
  p_goal uuid,
  p_day date,
  p_active_seconds int,
  p_phase text,
  p_now timestamptz
)
returns public.days
language plpgsql
set search_path = ''
as $$
declare
  g public.goals;
  r public.days;
begin
  g := app_private.own_goal(p_uid, p_goal, p_now);
  r := app_private.own_day(g, p_day);
  if r.status <> 'progress' then
    return r;
  end if;
  perform app_private.require_active(g, p_now);
  if p_phase is not null and p_phase not in ('A', 'B', 'C') then
    perform app_private.err('invalid');
  end if;

  update public.days
  set active_seconds = least(r.target_minutes * 60, greatest(r.active_seconds, coalesce(p_active_seconds, 0))),
      phase = case when app_private.phase_rank(p_phase) > app_private.phase_rank(r.phase) then p_phase else r.phase end
  where goal_id = g.id and day = p_day
  returning * into r;
  return r;
end;
$$;

-- 회고 진행 저장. 180초까지만. 서버 경과 시간으로 자르지 않는다.
create or replace function app_private.save_retro_progress(p_uid uuid, p_goal uuid, p_day date, p_seconds int, p_now timestamptz)
returns public.days
language plpgsql
set search_path = ''
as $$
declare
  g public.goals;
  r public.days;
begin
  g := app_private.own_goal(p_uid, p_goal, p_now);
  r := app_private.own_day(g, p_day);
  if r.status <> 'progress' then
    return r;
  end if;
  perform app_private.require_active(g, p_now);
  if r.retro_started_at is null then
    perform app_private.err('invalid');
  end if;

  update public.days
  set retro_seconds = least(180, greatest(r.retro_seconds, coalesce(p_seconds, 0)))
  where goal_id = g.id and day = p_day
  returning * into r;
  return r;
end;
$$;

-- 하루 완료. 학습 분과 회고 3분을 센 시간으로 확인한다.
-- 쿠폰 진행 +1, 기준(주 수 × 주당 학습 요일 수)에 닿으면 쿠폰 +1, 주 수 +1, 진행 0.
-- 이미 done이면 같은 결과를 돌려준다(두 번 세지 않음).
create or replace function app_private.complete_day(p_uid uuid, p_goal uuid, p_day date, p_now timestamptz)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  g public.goals;
  r public.days;
  v_progress int;
  v_earned boolean := false;
begin
  g := app_private.own_goal(p_uid, p_goal, p_now);
  r := app_private.own_day(g, p_day);

  if r.status = 'done' then
    return jsonb_build_object('day', to_jsonb(r), 'coupon_earned', r.coupon_earned, 'coupons', g.coupons);
  elsif r.status = 'coupon' then
    perform app_private.err('already_done');
  elsif r.status <> 'progress' then
    perform app_private.err('invalid');
  end if;
  perform app_private.require_active(g, p_now);

  if r.active_seconds < r.target_minutes * 60
     or r.retro_started_at is null
     or r.retro_seconds < 180 then
    perform app_private.err('not_enough_time');
  end if;

  v_progress := g.coupon_progress_days + 1;
  if v_progress >= g.coupon_streak_goal_weeks * cardinality(g.weekdays) then
    v_earned := true;
    update public.goals
    set coupons = coupons + 1,
        coupon_streak_goal_weeks = coupon_streak_goal_weeks + 1,
        coupon_progress_days = 0
    where id = g.id
    returning * into g;
  else
    update public.goals
    set coupon_progress_days = v_progress
    where id = g.id
    returning * into g;
  end if;

  update public.days
  set status = 'done', completed_at = p_now, coupon_earned = v_earned
  where goal_id = g.id and day = p_day
  returning * into r;

  return jsonb_build_object('day', to_jsonb(r), 'coupon_earned', v_earned, 'coupons', g.coupons);
end;
$$;
