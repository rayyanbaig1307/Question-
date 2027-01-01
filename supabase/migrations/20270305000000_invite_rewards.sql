-- =====================================================================
-- Bring 5 friends, get Peekaboo+ free 🎁 (1 Jan 2027, the owner: "if they bring in five friends, they get free
-- Peekaboo Premium" – 3 months for every 5 friends).
--
-- How a friend counts: a brand-new account (made in the last 14 days) says once who invited it, by username
-- ("Who invited you?"). That is one friend for the inviter. Every 5 friends = 3 more months of Peekaboo+.
--
-- Against cheating:
--  * only new accounts can say it, once each, never for themselves, and the inviter's account must be older;
--  * the Apple / Google login behind a new account counts once, ever – deleting the account and making it again
--    with the same login does not count a second time (only a scrambled mark of the login is kept, not the login);
--  * the count never goes down, and months that were given are never taken back.
--
-- The free months are written into public.plus_members (the one place that decides who has Peekaboo+), with the
-- product 'friends'. A paid plan and free months don't add up: whichever ends later counts.
-- Everything is closed: the app only reaches it through say_who_invited_me and my_invite_reward.
-- =====================================================================
begin;

-- The numbers, in one place.
create or replace function private.invite_reward_friends() returns int language sql immutable as $$ select 5 $$;
create or replace function private.invite_reward_months() returns int language sql immutable as $$ select 3 $$;
create or replace function private.invite_reward_days_new() returns int language sql immutable as $$ select 14 $$;
revoke all on function private.invite_reward_friends() from public, anon, authenticated;
revoke all on function private.invite_reward_months() from public, anon, authenticated;
revoke all on function private.invite_reward_days_new() from public, anon, authenticated;

-- Who said who invited them (one row per new account).
create table if not exists private.invite_credits (
  new_user uuid primary key references public.profiles (id) on delete cascade,
  inviter uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists invite_credits_inviter on private.invite_credits (inviter);

-- Logins that already counted once (a scrambled mark only).
create table if not exists private.invite_logins_used (
  mark text primary key,
  created_at timestamptz not null default now()
);

-- How many friends each person brought (never goes down), how many rewards they got, and until when the free
-- months run.
create table if not exists private.invite_rewards (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  friends int not null default 0,
  rewards int not null default 0,
  gift_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table private.invite_credits enable row level security;
alter table private.invite_logins_used enable row level security;
alter table private.invite_rewards enable row level security;
revoke all on table private.invite_credits, private.invite_logins_used, private.invite_rewards from public, anon, authenticated;

-- The scrambled mark of the Apple / Google login behind an account (the account's own id where the login
-- can't be read, e.g. in the local tests).
create or replace function private.invite_login_mark(person uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  login text;
begin
  if to_regclass('auth.identities') is not null then
    execute 'select i.provider || '':'' || i.provider_id from auth.identities i
              where i.user_id = $1 and i.provider in (''apple'', ''google'') order by i.provider limit 1'
      into login using person;
  end if;
  return encode(sha256(convert_to(coalesce(login, 'account:' || person::text), 'UTF8')), 'hex');
end;
$$;
revoke all on function private.invite_login_mark(uuid) from public, anon, authenticated;

-- Free months are never cut short: when something (a payment message, say) sets an earlier end, the end of the
-- free months is kept.
create or replace function private.keep_invite_gift()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  gift timestamptz;
begin
  select r.gift_until into gift from private.invite_rewards r where r.user_id = new.user_id;
  if gift is not null and gift > now() and new.expires_at < gift then
    new.expires_at := gift;
  end if;
  return new;
end;
$$;
revoke all on function private.keep_invite_gift() from public, anon, authenticated;
drop trigger if exists plus_members_keep_invite_gift on public.plus_members;
create trigger plus_members_keep_invite_gift
  before insert or update on public.plus_members
  for each row execute function private.keep_invite_gift();

-- "Who invited you?" – a new account names the friend who brought it in. It tells the new account nothing
-- about the friend: only 'ok'.
create or replace function public.say_who_invited_me(inviter_username text, expected_user_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  name text := lower(btrim(ltrim(btrim(coalesce(inviter_username, '')), '@')));
  friend_id uuid;
  friend_made timestamptz;
  i_was_made timestamptz;
  mark text;
  tally private.invite_rewards%rowtype;
  until_now timestamptz;
  new_until timestamptz;
begin
  select p.created_at into i_was_made from public.profiles p where p.id = me;
  if i_was_made is null then raise exception 'Finish setting up your profile first'; end if;
  if i_was_made < now() - make_interval(days => private.invite_reward_days_new()) then
    raise exception 'This is only for new accounts';
  end if;
  -- One at a time per new account, so two taps can't count twice.
  perform pg_advisory_xact_lock(hashtextextended('invite-credit:' || me::text, 0));
  if exists (select 1 from private.invite_credits c where c.new_user = me) then
    raise exception 'You already said who invited you';
  end if;
  if name = '' then raise exception 'Type your friend''s username'; end if;

  select p.id, p.created_at into friend_id, friend_made from public.profiles p where p.username = name;
  -- The same words whether there is no such person, they are banned, or one of you blocked the other.
  if friend_id is null or private.is_banned(friend_id) or private.is_blocked(me, friend_id) then
    raise exception 'We couldn''t find that username';
  end if;
  if friend_id = me then raise exception 'That''s you - type the friend who invited you'; end if;
  if friend_made >= i_was_made then raise exception 'That friend joined after you, so they can''t have invited you'; end if;

  mark := private.invite_login_mark(me);
  insert into private.invite_credits (new_user, inviter) values (me, friend_id);
  -- A login that already counted once (an account deleted and made again) is thanked but doesn't count again.
  insert into private.invite_logins_used (mark) values (mark) on conflict do nothing;
  if not found then return 'ok'; end if;

  -- Count it for the friend (one at a time per friend, so two new accounts at once both count).
  perform pg_advisory_xact_lock(hashtextextended('invite-reward:' || friend_id::text, 0));
  insert into private.invite_rewards (user_id, friends) values (friend_id, 1)
    on conflict (user_id) do update set friends = private.invite_rewards.friends + 1, updated_at = now()
    returning * into tally;

  if tally.friends / private.invite_reward_friends() > tally.rewards then
    -- 3 more months, starting where their Peekaboo+ (paid or free) ends, or now.
    select m.expires_at into until_now from public.plus_members m where m.user_id = friend_id;
    new_until := greatest(now(), coalesce(until_now, now()), coalesce(tally.gift_until, now()))
                 + make_interval(months => private.invite_reward_months());
    update private.invite_rewards set rewards = rewards + 1, gift_until = new_until, updated_at = now() where user_id = friend_id;
    insert into public.plus_members (user_id, expires_at, product_id) values (friend_id, new_until, 'friends')
      on conflict (user_id) do update
        set expires_at = greatest(public.plus_members.expires_at, excluded.expires_at),
            product_id = case when public.plus_members.expires_at > now() then public.plus_members.product_id else 'friends' end,
            updated_at = now();
    perform private.send_push(friend_id, 'other', 'Peekaboo+ is yours, free 🎁',
      private.invite_reward_friends() || ' friends joined with your username. You have ' || private.invite_reward_months() || ' months of Peekaboo+ on us.',
      jsonb_build_object('type', 'invite_reward'));
  else
    perform private.send_push(friend_id, 'other', 'A friend joined with your username 👀',
      (tally.friends % private.invite_reward_friends()) || ' of ' || private.invite_reward_friends() || ' for free Peekaboo+',
      jsonb_build_object('type', 'invite_reward'));
  end if;
  return 'ok';
end;
$$;
revoke execute on function public.say_who_invited_me(text, uuid) from public, anon;
grant execute on function public.say_who_invited_me(text, uuid) to authenticated;

-- What the app shows you: how far you are, what you get, and whether you can still say who invited you.
create or replace function public.my_invite_reward()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  tally private.invite_rewards%rowtype;
  made timestamptz;
begin
  if me is null then raise exception 'Please log in again'; end if;
  select * into tally from private.invite_rewards r where r.user_id = me;
  select p.created_at into made from public.profiles p where p.id = me;
  return jsonb_build_object(
    'friends', coalesce(tally.friends, 0),
    'need', private.invite_reward_friends(),
    'months', private.invite_reward_months(),
    'rewards', coalesce(tally.rewards, 0),
    'gift_until', case when tally.gift_until > now() then tally.gift_until end,
    'can_say', made is not null
               and made >= now() - make_interval(days => private.invite_reward_days_new())
               and not exists (select 1 from private.invite_credits c where c.new_user = me)
  );
end;
$$;
revoke execute on function public.my_invite_reward() from public, anon;
grant execute on function public.my_invite_reward() to authenticated;

commit;
