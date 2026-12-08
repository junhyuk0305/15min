-- 테스트 모드(2026-12-08): 사용자별 서버 시계(test_clock, now_for)와 test_ RPC 4개
-- 트랜잭션 안에서 now()는 고정이다. 날짜는 T(지금의 서울 하루 키) 기준으로 만든다.
begin;
create extension if not exists pgtap with schema extensions;
select plan(44);

create function pg_temp.t() returns date language sql as $$
  select ((now() at time zone 'Asia/Seoul') - interval '4 hours')::date
$$;

create function pg_temp.as_user(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true)
$$;

-- 사용자와 목표를 한 번에 만든다. 목표 id = 사용자 id. 22:00, 10분
create function pg_temp.mk(p_id uuid, p_first date, p_weekdays int[] default '{0,1,2,3,4,5,6}')
returns uuid language plpgsql as $$
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', p_id::text || '@test.local',
          '{"age_confirmed": true, "ai_consent": true, "timezone": "Asia/Seoul"}', now(), now());
  insert into public.goals (id, user_id, name, reason, period_days, weekdays, start_minutes, target_minutes, situation,
                            first_day, settled_day)
  values (p_id, p_id, '스타벅스에서 막힘없이 주문하기', '외국 손님 앞에서 주문을 막힘없이 하고 싶어서 시작합니다', 30,
          p_weekdays, 1320, 10, '{"place":"카페","my_role":"손님","partner":"바리스타","task":"주문"}',
          p_first, p_first - 1);
  return p_id;
end;
$$;

-- 그날 22:00에 시작, 학습, 회고, 완료를 차례로 한다
create function pg_temp.seq(p_uid uuid, p_day date) returns void language plpgsql as $$
declare
  v_at timestamptz := (p_day::timestamp + interval '22 hours') at time zone 'Asia/Seoul';
begin
  perform app_private.start_day(p_uid, p_uid, '차례로 완료하는 테스트용 이유입니다 ' || p_day::text, v_at);
  perform app_private.save_progress(p_uid, p_uid, p_day, 600, 'C', v_at);
  perform app_private.start_retro(p_uid, p_uid, p_day, v_at);
  perform app_private.save_retro_progress(p_uid, p_uid, p_day, 180, v_at);
  perform app_private.complete_day(p_uid, p_uid, p_day, v_at);
end;
$$;

create function pg_temp.coupon_state(p_goal uuid) returns int[] language sql as $$
  select array[coupons, coupon_progress_days, coupon_streak_goal_weeks] from public.goals where id = p_goal
$$;

create function pg_temp.history(p_goal uuid) returns text[] language sql as $$
  select coalesce(array_agg(day::text || ' ' || status || ' ' || coupon_earned order by day), '{}')
  from public.days where goal_id = p_goal
$$;

create function pg_temp.writes(p_goal uuid, p_after date) returns text[] language sql as $$
  select coalesce(array_agg((day - pg_temp.t())::text || ' ' || status order by day), '{}')
  from public.days where goal_id = p_goal and day > p_after
$$;

-- ───────── 권한 ─────────

select ok(has_function_privilege('authenticated', 'public.test_set_clock(timestamptz)', 'execute')
  and has_function_privilege('authenticated', 'public.test_fill_day(uuid, date)', 'execute')
  and has_function_privilege('authenticated', 'public.test_end_giveup(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.test_end_suspension()', 'execute'),
  '로그인 계정은 test_ RPC를 부를 수 있다');
select ok(not has_function_privilege('anon', 'public.test_set_clock(timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.test_fill_day(uuid, date)', 'execute')
  and not has_function_privilege('anon', 'public.test_end_giveup(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.test_end_suspension()', 'execute'),
  '로그인 전(anon)은 test_ RPC를 부를 수 없다');
select ok(not has_table_privilege('authenticated', 'public.test_clock', 'select')
  and not has_table_privilege('authenticated', 'public.test_clock', 'insert')
  and not has_table_privilege('anon', 'public.test_clock', 'select'),
  '시계 표는 클라이언트가 직접 읽고 쓰지 못한다');
select ok(not has_function_privilege('authenticated', 'app_private.now_for(uuid)', 'execute'), 'now_for는 내부 함수');
select is(app_private.now_for(null), now(), 'now_for(null)은 now()');

-- ───────── 시계 옮기기 ─────────

select pg_temp.mk('00000000-0000-4000-8000-00000000e004', pg_temp.t() + 1);
select pg_temp.as_user('00000000-0000-4000-8000-00000000e004');
select is(public.server_now(), now(), '시계를 안 옮기면 server_now는 now()');
select is(public.test_set_clock(now() + interval '3 days'), now() + interval '3 days', 'test_set_clock은 새 시각을 돌려준다');
select is(public.server_now(), now() + interval '3 days', '옮긴 뒤 server_now는 옮긴 시각');
select is(pg_temp.writes('00000000-0000-4000-8000-00000000e004', pg_temp.t()), array['1 failed', '2 failed'],
  '건너뛴 학습일은 failed');
select throws_ok($$select public.test_set_clock(now() + interval '1 day')$$, 'P0001', 'invalid', '과거로는 못 간다');
select throws_ok($$select public.test_set_clock(null)$$, 'P0001', 'invalid', 'null은 받지 않는다');
select lives_ok($$select public.test_set_clock(now() + interval '3 days')$$, '같은 시각은 그대로 둔다');
select throws_ok($$select public.test_set_clock(now() + interval '3 days' + interval '366 days')$$, 'P0001', 'invalid',
  '지금 내 시각에서 365일보다 먼 미래로는 못 간다');
-- 동시에 온 요청이 가까운 시각을 늦게 써도 시계는 뒤로 가지 않는다
select app_private.move_clock('00000000-0000-4000-8000-00000000e004', now() + interval '1 day');
select is(public.server_now(), now() + interval '3 days', 'move_clock은 이동량을 줄이지 않는다');

-- 옮긴 시각으로 공개 RPC가 돈다
select is((public.start_day('00000000-0000-4000-8000-00000000e004', '시계를 옮긴 날에 학습을 시작해 봅니다')).day,
  pg_temp.t() + 3, 'start_day는 옮긴 시각의 하루 키를 쓴다');
select is((public.request_giveup('00000000-0000-4000-8000-00000000e004')).giveup_requested_at, now() + interval '3 days',
  'request_giveup은 옮긴 시각을 남긴다');

-- 다른 사용자의 시계는 그대로다
select pg_temp.mk('00000000-0000-4000-8000-00000000e005', pg_temp.t() + 1);
select pg_temp.as_user('00000000-0000-4000-8000-00000000e005');
select is(public.server_now(), now(), '다른 사용자의 server_now는 now()');
select is((select count(*) from public.test_clock where user_id = '00000000-0000-4000-8000-00000000e005'), 0::bigint,
  '다른 사용자는 시계 행이 없다');

-- cron은 실제 시각으로 돈다. 앞서 간 사용자의 미래 날과 포기 신청을 건드리지 않는다
select app_private.settle_all(now());
select is(app_private.confirm_giveups(now()), 0, 'cron 포기 확정은 앞서 간 사용자의 신청을 확정하지 않는다');
select app_private.release_suspensions(now());
select is(pg_temp.writes('00000000-0000-4000-8000-00000000e004', pg_temp.t()), array['1 failed', '2 failed', '3 progress'],
  'cron 판정은 앞서 간 사용자의 오늘(T+3)을 건드리지 않는다');
select is((select settled_day from public.goals where id = '00000000-0000-4000-8000-00000000e004'), pg_temp.t() + 2,
  'cron 판정은 settled_day를 되돌리지 않는다');
select is((select status from public.goals where id = '00000000-0000-4000-8000-00000000e004'), 'active', '목표는 아직 활성');

-- ───────── 포기 대기와 정지 끝내기 ─────────

select pg_temp.as_user('00000000-0000-4000-8000-00000000e004');
select lives_ok($$select public.test_end_giveup('00000000-0000-4000-8000-00000000e004')$$, 'test_end_giveup');
select is((select status from public.goals where id = '00000000-0000-4000-8000-00000000e004'), 'given_up', '목표가 given_up');
select is((select suspended_until from public.profiles where user_id = '00000000-0000-4000-8000-00000000e004'),
  now() + interval '10 days 24 hours 1 second', '첫 포기 확정은 7일 정지');
select is(public.server_now(), now() + interval '3 days 24 hours 1 second', '시계는 신청 + 24시간 + 1초');
select throws_ok($$select public.test_end_giveup('00000000-0000-4000-8000-00000000e004')$$, 'P0001', 'not_active',
  '포기 신청 중이 아니면 not_active');
select throws_ok($$select public.test_fill_day('00000000-0000-4000-8000-00000000e004', pg_temp.t() + 4)$$, 'P0001', 'invalid',
  '진행 중이 아닌 목표는 채우지 못한다');

select lives_ok($$select public.test_end_suspension()$$, 'test_end_suspension');
select is((select suspended_until from public.profiles where user_id = '00000000-0000-4000-8000-00000000e004'), null::timestamptz,
  '정지가 풀린다');
select is(public.server_now(), now() + interval '10 days 24 hours 2 seconds', '시계는 정지 끝 + 1초');
select throws_ok($$select public.test_end_suspension()$$, 'P0001', 'invalid', '정지 중이 아니면 invalid');

-- ───────── 날 채우기: 거꾸로 채워도 차례로 완료한 것과 같다 ─────────
-- 매일 학습, 기준 2주 × 7일 = 14일. T-20 ~ T-15 완료(진행 6), T-14 실패(진행 0), T-13 ~ T 완료(14일째인 T에 쿠폰 +1)
-- 채운 횟수만 더하면 쿠폰 4, 진행 6이 나온다. 날 순서로 다시 세야 쿠폰 4, 진행 0이다

select pg_temp.mk('00000000-0000-4000-8000-00000000e001', pg_temp.t() - 20);
select pg_temp.mk('00000000-0000-4000-8000-00000000e002', pg_temp.t() - 20);

select pg_temp.seq('00000000-0000-4000-8000-00000000e002', d::date)
from generate_series(pg_temp.t() - 20, pg_temp.t(), interval '1 day') d
where d::date <> pg_temp.t() - 14;

select pg_temp.as_user('00000000-0000-4000-8000-00000000e001');
select public.test_fill_day('00000000-0000-4000-8000-00000000e001', pg_temp.t() - k)
from generate_series(0, 5) k;
select is(pg_temp.coupon_state('00000000-0000-4000-8000-00000000e001'), array[3, 6, 2], '뒤 6일만 채우면 쿠폰 3, 진행 6');

select public.test_fill_day('00000000-0000-4000-8000-00000000e001', pg_temp.t() - k)
from generate_series(6, 19) k where k <> 14;
create temp table last_fill as
select public.test_fill_day('00000000-0000-4000-8000-00000000e001', pg_temp.t() - 20) as v;

select is((select v ->> 'coupons' from last_fill)::int, 4, '돌려주는 coupons');
select is((select v -> 'day' ->> 'status' from last_fill), 'done', '돌려주는 day는 done');
select is((select v ->> 'coupon_earned' from last_fill)::boolean, false, '돌려주는 coupon_earned');
select is(pg_temp.coupon_state('00000000-0000-4000-8000-00000000e002'), array[4, 0, 3], '차례로 완료: 쿠폰 4, 진행 0, 기준 3주');
select is(pg_temp.coupon_state('00000000-0000-4000-8000-00000000e001'), pg_temp.coupon_state('00000000-0000-4000-8000-00000000e002'),
  '거꾸로 채운 쿠폰, 진행일, 기준 주 수가 차례로 완료한 것과 같다');
select is(pg_temp.history('00000000-0000-4000-8000-00000000e001'), pg_temp.history('00000000-0000-4000-8000-00000000e002'),
  '날마다 상태와 쿠폰 받은 날이 같다');

-- ───────── 날 채우기: 막는 경우 ─────────

select throws_ok($$select public.test_fill_day('00000000-0000-4000-8000-00000000e002', pg_temp.t() - 14)$$, 'P0001', 'invalid',
  '남의 목표는 invalid');
select throws_ok($$select public.test_fill_day('00000000-0000-4000-8000-00000000e001', pg_temp.t() + 1)$$, 'P0001', 'invalid',
  '미래 날은 invalid');
select throws_ok($$select public.test_fill_day('00000000-0000-4000-8000-00000000e001', pg_temp.t() - 21)$$, 'P0001', 'invalid',
  '첫 학습일 전은 invalid');
select throws_ok($$select public.test_fill_day('00000000-0000-4000-8000-00000000e001', pg_temp.t())$$, 'P0001', 'invalid',
  '이미 완료한 날은 invalid');

-- 쉬는 요일: T-1의 요일만 뺀 목표
select pg_temp.mk('00000000-0000-4000-8000-00000000e003', pg_temp.t() - 5,
  array(select w from generate_series(0, 6) w where w <> extract(dow from pg_temp.t() - 1)::int));
select pg_temp.as_user('00000000-0000-4000-8000-00000000e003');
select throws_ok($$select public.test_fill_day('00000000-0000-4000-8000-00000000e003', pg_temp.t() - 1)$$, 'P0001', 'invalid',
  '쉬는 요일은 invalid');

select * from finish();
rollback;
