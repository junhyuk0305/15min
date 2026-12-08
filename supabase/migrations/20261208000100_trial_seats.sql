-- 체험 입장(2026-12-08). 수업 시연과 테스트용이다. 이메일 대신 1~100 번호 하나로 들어온다.
-- 1) 앱은 익명 로그인(signInAnonymously)으로 계정을 만들고 claim_trial_seat로 번호를 잡는다.
--    가입 트리거(handle_new_user)는 그대로 돈다. 이메일이 없으면 email_hash가 null이고 탈퇴 기록 승계를 건너뛴다.
-- 2) 번호 하나는 한 계정만 가진다. 동시에 잡아도 seat 기본 키가 하나만 통과시킨다.
-- 3) 로그아웃하면 release_trial_seat로 번호를 놓는다. 예전 계정의 데이터는 남지만 다시 들어갈 길이 없다.
-- 4) 계정이 지워지면(delete-account) 외래 키 cascade로 번호도 풀린다.
-- 되돌릴 때: 앱의 TRIAL_ENTRY를 false로 두고, 아래 함수와 표를 지우는 마이그레이션을 새로 만든다.

create table public.trial_seats (
  seat int primary key check (seat between 1 and 100),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  claimed_at timestamptz not null default now()
);

-- 클라이언트는 표를 직접 읽거나 쓰지 않는다. 아래 RPC로만 바꾼다
alter table public.trial_seats enable row level security;
revoke all on table public.trial_seats from anon, authenticated;

-- 번호 잡기. 이미 내 번호면 그대로 성공한다(재시도). 남이 가졌으면 seat_taken.
create function public.claim_trial_seat(p_seat int)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mine int;
begin
  if v_uid is null or p_seat is null or p_seat < 1 or p_seat > 100 then
    perform app_private.err('invalid');
  end if;

  select t.seat into v_mine from public.trial_seats t where t.user_id = v_uid;
  if v_mine = p_seat then
    return p_seat;
  end if;
  -- 한 계정은 번호 하나만 가진다. 앱은 로그인 중에 다른 번호를 잡지 않는다
  if v_mine is not null then
    perform app_private.err('invalid');
  end if;

  -- 동시에 같은 번호를 잡으면 뒤 요청은 앞 요청이 끝날 때까지 기다렸다가 아무것도 넣지 않는다
  insert into public.trial_seats (seat, user_id) values (p_seat, v_uid)
  on conflict (seat) do nothing;
  if not found then
    perform app_private.err('seat_taken');
  end if;
  return p_seat;
end;
$$;

-- 번호 놓기. 번호가 없으면 아무 일도 하지 않는다
create function public.release_trial_seat()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.trial_seats where user_id = auth.uid();
end;
$$;

revoke execute on function
  public.claim_trial_seat(int),
  public.release_trial_seat()
from public, anon, authenticated;

-- 익명 로그인 계정도 역할은 authenticated다
grant execute on function
  public.claim_trial_seat(int),
  public.release_trial_seat()
to authenticated;
