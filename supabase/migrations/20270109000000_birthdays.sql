-- =====================================================================
-- Friends' birthdays 🎂 (the owner, 29 Nov 2026: "feature to see whos birthday it is"). Safe to run more than once.
--
-- * Only if you say yes. Nobody's birthday is shown unless they turn on "Let friends know when it's my birthday"
--   (Settings → Privacy & safety, or the one-time card at the top of the Chat page). It is OFF unless you turn it on.
-- * On your birthday, your friends see 🎂 next to your name. The only thing that ever leaves the server is "it's
--   their birthday today": never the year, never the age, never the date on any other day.
-- * "Today" is the date on the phone of the person looking (their own time zone). The app sends it, and the server
--   only takes a date within 1 day of its own (UTC) date – so nobody can try every day of the year to find out
--   someone's birthday.
-- * Born on 29 February: shown on 28 February in years without a 29 February.
-- * Friends only: an accepted friend request, nobody blocked anybody (either way), not a banned account. Under-18s:
--   friends from an older one-tap add (before 6 Nov, when adding a teen didn't need their OK yet) don't see it – the
--   same rule as lives, Down now and the green dot (private.live_friends, 20261226000000_livestreams.sql, live).
-- * The birthday itself stays in public.age_checks, exactly as before, so the 18+ rules (public chat, hit ups) don't
--   change at all. The switch and "we already asked you" live in a private table that nobody can read through the
--   app – only the functions below use it.
-- * Deleting your account deletes your row.
-- * It only uses things that are live: it doesn't need 20270108000000_online.sql or 20261231000000_main_character.sql,
--   so it is safe to run straight after 20270107000000 (or after 20270108000000).
--
-- Emergency off switch (SQL Editor): the app hides the 🎂, the card and the switch when it can't run these.
--   revoke execute on function public.friends_birthdays_today(date) from authenticated;
--   revoke execute on function public.birthday_sharing_status() from authenticated;
-- (Running this file again brings it all back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The "Let friends know when it's my birthday" switch
-- ---------------------------------------------------------------------
-- Only people who answered have a row: "Yes, show it" or "No thanks" on the card, or the switch in Settings. No row =
-- off, and the card may still ask (once).
create table if not exists private.birthday_sharing (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  share_birthday boolean not null default false,
  birthday_asked_at timestamptz not null default now(),   -- when you first answered (the card never asks again)
  updated_at timestamptz not null default now()
);
alter table private.birthday_sharing enable row level security;
revoke all on table private.birthday_sharing from public, anon, authenticated;

-- Off (false) unless the person turned it on.
create or replace function private.shares_birthday(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.share_birthday from private.birthday_sharing s where s.user_id = person), false);
$$;
revoke all on function private.shares_birthday(uuid) from public, anon, authenticated;

-- Is `on_day` this birthday? Same day and month (the year doesn't matter). Born on 29 February: 28 February in
-- years without a 29 February.
create or replace function private.birthday_on(born date, on_day date)
returns boolean language sql immutable security definer set search_path = '' as $$
  select born is not null and on_day is not null and (
    (extract(month from born) = extract(month from on_day) and extract(day from born) = extract(day from on_day))
    or (extract(month from born) = 2 and extract(day from born) = 29
        and extract(month from on_day) = 2 and extract(day from on_day) = 28
        and extract(month from on_day + 1) = 3)
  );
$$;
revoke all on function private.birthday_on(date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Which friends have their birthday on a day
-- ---------------------------------------------------------------------
-- Only the friend's id – no date, no year, no age. Only friends who turned the switch on and saved a birthday, never
-- anyone in a block (either way), a banned account, or an older one-tap add a teen never said yes to (the lives rule).
-- Not for the app (no date check here): public.friends_birthdays_today below is.
create or replace function private.friends_birthdays_on(me uuid, on_day date)
returns table (friend_id uuid)
language sql stable security definer set search_path = '' as $$
  select a.user_id
    from public.friendships f
    join public.age_checks a
      on a.user_id = case when f.requester_id = me then f.addressee_id else f.requester_id end
    join private.birthday_sharing s on s.user_id = a.user_id
   where f.status = 'accepted'
     and (f.requester_id = me or f.addressee_id = me)
     and s.share_birthday
     and private.birthday_on(a.birthday, on_day)
     and private.live_friends(a.user_id, me)
     and not private.is_banned(a.user_id)
   order by a.user_id;
$$;
revoke all on function private.friends_birthdays_on(uuid, date) from public, anon, authenticated;

-- For the app: your friends whose birthday it is today. `local_day` is today's date on your phone ('YYYY-MM-DD'). Only
-- a date within 1 day of the server's own date (UTC) is taken – the time zones go from 1 day behind to 1 day ahead –
-- so it can't be used to look up any other day. (So an app that sends tomorrow's date could see a 🎂 up to a day
-- early; the Privacy Policy says "around your birthday".) Nothing for a banned account.
create or replace function public.friends_birthdays_today(local_day date)
returns table (friend_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  server_day date := (now() at time zone 'utc')::date;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if local_day is null or local_day < server_day - 1 or local_day > server_day + 1 then
    raise exception 'That isn''t today''s date – check the date on your phone' using errcode = '22023';
  end if;
  -- A banned account sees nobody's 🎂.
  if not private.invite_user_ok(me) then
    return;
  end if;
  return query select b.friend_id from private.friends_birthdays_on(me, local_day) b;
end;
$$;
revoke all on function public.friends_birthdays_today(date) from public, anon, authenticated;
grant execute on function public.friends_birthdays_today(date) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Your own switch
-- ---------------------------------------------------------------------
-- { sharing: is your switch on, asked: did you already answer (the card never asks again), has_birthday: did you save
-- a birthday (the card only asks people who did) }. Only about you.
create or replace function public.birthday_sharing_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  saved private.birthday_sharing%rowtype;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  select * into saved from private.birthday_sharing s where s.user_id = me;
  return jsonb_build_object(
    'sharing', coalesce(saved.share_birthday, false),
    'asked', saved.user_id is not null,
    'has_birthday', exists (select 1 from public.age_checks a where a.user_id = me)
  );
end;
$$;
revoke all on function public.birthday_sharing_status() from public, anon, authenticated;
grant execute on function public.birthday_sharing_status() to authenticated;

-- Turn your switch on or off ("Yes, show it" / "No thanks" on the card count too). Either answer is remembered, so the
-- card never asks again on any phone. Gives back the new setting.
-- expected_user_id: the account the screen belongs to, so a phone that just switched accounts can't change the new
-- account by mistake.
create or replace function public.set_birthday_sharing(turn_on boolean, expected_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if turn_on is null then
    raise exception 'Pick on or off';
  end if;
  if not exists (select 1 from public.profiles p where p.id = me) then
    raise exception 'Please log in again';
  end if;
  insert into private.birthday_sharing as s (user_id, share_birthday, birthday_asked_at, updated_at)
  values (me, turn_on, now(), now())
  on conflict (user_id) do update set share_birthday = excluded.share_birthday, updated_at = now();
  return turn_on;
end;
$$;
revoke all on function public.set_birthday_sharing(boolean, uuid) from public, anon, authenticated;
grant execute on function public.set_birthday_sharing(boolean, uuid) to authenticated;

commit;
