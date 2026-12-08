-- 체험 입장(2026-12-08): 이메일 없는 가입, 번호 잡기와 놓기, 권한, 계정 삭제 때 cascade
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

-- 익명 로그인 계정처럼 이메일 없이 만든다
create function pg_temp.new_user(p_id uuid)
returns uuid language sql as $$
  insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', null,
          '{"age_confirmed": true, "ai_consent": true, "terms_version": "v1"}', now(), now())
  returning id
$$;

-- 가입: 이메일이 없어도 프로필이 생기고 해시는 비어 있다
select pg_temp.new_user('00000000-0000-4000-8000-00000000c501');
select pg_temp.new_user('00000000-0000-4000-8000-00000000c502');
select pg_temp.new_user('00000000-0000-4000-8000-00000000c503');
select is((select count(*) from public.profiles where user_id = '00000000-0000-4000-8000-00000000c501'), 1::bigint,
  '이메일 없는 계정도 프로필이 생긴다');
select is((select email_hash from public.profiles where user_id = '00000000-0000-4000-8000-00000000c501'), null::text,
  '이메일이 없으면 email_hash는 null');

-- 권한
select ok(has_function_privilege('authenticated', 'public.claim_trial_seat(int)', 'execute')
  and has_function_privilege('authenticated', 'public.release_trial_seat()', 'execute'),
  '로그인 계정은 번호 RPC를 부를 수 있다');
select ok(not has_function_privilege('anon', 'public.claim_trial_seat(int)', 'execute')
  and not has_function_privilege('anon', 'public.release_trial_seat()', 'execute'),
  '로그인 전(anon)은 번호 RPC를 부를 수 없다');

set local role authenticated;

-- 첫 사람이 번호를 갖는다
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-00000000c501", "role": "authenticated"}', true);
select is(public.claim_trial_seat(7), 7, 'A가 7번을 잡는다');
select is(public.claim_trial_seat(7), 7, '같은 사람이 같은 번호를 다시 잡아도 성공(재시도)');
select throws_ok($$select public.claim_trial_seat(8)$$, 'P0001', 'invalid', '이미 번호가 있으면 다른 번호를 못 잡는다');
select throws_ok($$select * from public.trial_seats$$, '42501', null, '번호 표를 직접 읽을 수 없다');
select throws_ok($$insert into public.trial_seats (seat, user_id) values (9, '00000000-0000-4000-8000-00000000c501')$$,
  '42501', null, '번호 표에 직접 쓸 수 없다');

-- 다른 사람은 같은 번호를 못 잡는다
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-00000000c502", "role": "authenticated"}', true);
select throws_ok($$select public.claim_trial_seat(7)$$, 'P0001', 'seat_taken', '남이 가진 번호는 seat_taken');
select throws_ok($$select public.claim_trial_seat(0)$$, 'P0001', 'invalid', '0은 범위 밖');
select throws_ok($$select public.claim_trial_seat(101)$$, 'P0001', 'invalid', '101은 범위 밖');
select throws_ok($$select public.claim_trial_seat(null)$$, 'P0001', 'invalid', 'null은 받지 않는다');
select lives_ok($$select public.release_trial_seat()$$, '번호가 없어도 놓기는 성공');

-- 놓으면 다른 사람이 쓸 수 있다
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-00000000c501", "role": "authenticated"}', true);
select public.release_trial_seat();
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-00000000c502", "role": "authenticated"}', true);
select is(public.claim_trial_seat(7), 7, 'A가 놓은 7번을 B가 잡는다');

-- C가 100번을 잡은 뒤 계정이 지워진다(delete-account 순서: 데이터 삭제 → auth 사용자 삭제)
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-00000000c503", "role": "authenticated"}', true);
select is(public.claim_trial_seat(100), 100, 'C가 100번을 잡는다');

reset role;

select is((select user_id from public.trial_seats where seat = 7), '00000000-0000-4000-8000-00000000c502'::uuid,
  '7번은 B 한 사람만 가진다');

select app_private.delete_user_data('00000000-0000-4000-8000-00000000c503');
delete from auth.users where id = '00000000-0000-4000-8000-00000000c503';
select is((select count(*) from public.trial_seats where seat = 100), 0::bigint, '계정이 지워지면 번호도 풀린다');

select * from finish();
rollback;
