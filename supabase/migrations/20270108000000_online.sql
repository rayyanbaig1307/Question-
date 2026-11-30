-- =====================================================================
-- See who's online 🟢 (the owner, 29 Nov 2026: "feature see whos online"). Safe to run more than once.
--
-- * Friends only. A friend counts as online when their app was open in the last 3 minutes (the app works that out
--   from how long ago the server saved their time – the server's own clock, so a phone with a wrong clock still gets
--   it right). The app shows a small green dot on their picture in the Chat list and in My friends, and
--   "Online now" (or "Active 5m ago", up to 1 hour) under their name in a one-on-one chat. Group chats: nothing.
-- * While the app is open, it tells the server "I'm here" (i_am_here) when it comes to the front and every
--   minute after that. The server keeps ONE time per person: when they last had the app open. It saves a new time
--   at most every 30 seconds, so calling it more often costs almost nothing.
-- * friends_online hands out those times (and how many seconds ago each was), only for your friends: an accepted
--   friend request, nobody blocked anybody, and not a banned account (a banned account sees nobody either). Under-18s: friends from an older one-tap add (before 6 Nov, when adding a
--   teen didn't need their OK yet) don't see the teen's – the same rule as lives and Down now (private.live_friends,
--   20261226000000_livestreams.sql, which is live). Only times from the last 60 minutes are handed out.
-- * The switch "Show when I'm online" (Settings → Privacy & safety) is ON unless you turn it off. Off is fair both
--   ways: nobody sees you, you don't see anyone, and your saved time is deleted straight away. While it's off, the
--   server saves nothing.
-- * Ghost mode on the friend map is a different switch: it doesn't change this, and this doesn't change it.
-- * Nobody can read or write the two tables through the app – only the four functions below can. They live in
--   the "private" part of the database.
-- * Old times are deleted every hour (step 5), so none is ever kept longer than 2 days. Deleting your account
--   deletes both rows.
-- * It only uses things that are live (it doesn't need 20261231000000), so it is safe to run straight after
--   20270107000000.
--
-- Emergency off switch (SQL Editor): the app hides the dots and the switch when it can't run these.
--   revoke execute on function public.friends_online() from authenticated;
--   revoke execute on function public.i_am_here() from authenticated;
--   revoke execute on function public.my_show_online() from authenticated;
-- (Running this file again brings it all back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The "Show when I'm online" switch (only people who turned it off, or back on, have a row)
-- ---------------------------------------------------------------------
create table if not exists private.online_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  show_online boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table private.online_settings enable row level security;
revoke all on table private.online_settings from public, anon, authenticated;

-- On (true) unless the person turned it off.
create or replace function private.shows_online(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.show_online from private.online_settings s where s.user_id = person), true);
$$;
revoke all on function private.shows_online(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. When each person last had the app open (one row per person)
-- ---------------------------------------------------------------------
-- No extra index on seen_at, on purpose: the hourly tidy-up can read the whole (small) table, and every index on a
-- table tied to accounts makes deleting an account hold one more lock (tests/database/concurrency.mjs counts them).
create table if not exists private.last_seen (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table private.last_seen enable row level security;
revoke all on table private.last_seen from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. "I'm here" (the app calls it when it comes to the front, and every minute while it's open)
-- ---------------------------------------------------------------------
-- Gives back true when friends can see you're online (the switch is on), false when nothing was saved (the switch
-- is off, or the account is banned or has no profile).
create or replace function public.i_am_here()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;

  -- Saved less than 30 seconds ago: nothing to do (so calling it often costs almost nothing).
  if exists (select 1 from private.last_seen l where l.user_id = me and l.seen_at > now() - interval '30 seconds') then
    return true;
  end if;

  -- One at a time per person, so turning the switch off at the same moment can never leave a time behind.
  perform pg_advisory_xact_lock(hashtextextended('online:' || me::text, 0));

  -- Switch off, a banned account, or no profile: nothing is saved.
  if not private.shows_online(me) or not private.invite_user_ok(me) then
    return false;
  end if;

  insert into private.last_seen as l (user_id, seen_at) values (me, now())
  on conflict (user_id) do update set seen_at = excluded.seen_at
    where l.seen_at <= now() - interval '30 seconds';
  return true;
end;
$$;
revoke all on function public.i_am_here() from public, anon, authenticated;
grant execute on function public.i_am_here() to authenticated;

-- ---------------------------------------------------------------------
-- 4. Which friends had the app open in the last hour, and when
-- ---------------------------------------------------------------------
-- Nothing at all while your own switch is off (fair both ways), or for a banned account. Never a friend whose switch
-- is off, anyone in a block (either way), a banned account, or an older one-tap add a teen never said yes to (the
-- lives rule). seconds_ago: how long ago, by the server's clock – the app uses this (not seen_at), so "Online now"
-- is right even when the phone's own clock is a few minutes off.
create or replace function public.friends_online()
returns table (friend_id uuid, seen_at timestamptz, seconds_ago integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if not private.shows_online(me) or not private.invite_user_ok(me) then
    return;
  end if;
  return query
    select l.user_id, l.seen_at, greatest(0, floor(extract(epoch from now() - l.seen_at)))::integer
      from public.friendships f
      join private.last_seen l
        on l.user_id = case when f.requester_id = me then f.addressee_id else f.requester_id end
     where f.status = 'accepted'
       and (f.requester_id = me or f.addressee_id = me)
       and l.seen_at > now() - interval '60 minutes'
       and private.shows_online(l.user_id)
       and private.live_friends(l.user_id, me)
       and not private.is_banned(l.user_id)
     order by l.seen_at desc;
end;
$$;
revoke all on function public.friends_online() from public, anon, authenticated;
grant execute on function public.friends_online() to authenticated;

-- Your own switch: true (on, the default) or false (off).
create or replace function public.my_show_online()
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  return private.shows_online(me);
end;
$$;
revoke all on function public.my_show_online() from public, anon, authenticated;
grant execute on function public.my_show_online() to authenticated;

-- Turn your switch on or off. Off deletes your saved time straight away. Gives back the new setting.
-- expected_user_id: the account the screen belongs to, so a phone that just switched accounts can't change the new
-- account by mistake.
create or replace function public.set_show_online(show boolean, expected_user_id uuid)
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
  if show is null then
    raise exception 'Pick on or off';
  end if;
  if not exists (select 1 from public.profiles p where p.id = me) then
    raise exception 'Please log in again';
  end if;

  -- The same lock as i_am_here: a time being saved right now waits for this, or this waits for it.
  perform pg_advisory_xact_lock(hashtextextended('online:' || me::text, 0));
  insert into private.online_settings as s (user_id, show_online, updated_at) values (me, show, now())
  on conflict (user_id) do update set show_online = excluded.show_online, updated_at = now();
  if not show then
    delete from private.last_seen l where l.user_id = me;
  end if;
  return show;
end;
$$;
revoke all on function public.set_show_online(boolean, uuid) from public, anon, authenticated;
grant execute on function public.set_show_online(boolean, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. The hourly tidy-up
-- ---------------------------------------------------------------------
-- Deletes times older than 47 hours, and any time kept for someone whose switch is off (there shouldn't be one –
-- it's never shown anyway). It runs every hour, so no time is ever kept longer than 2 days (the Privacy Policy says
-- 2 days).
create or replace function private.online_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from private.last_seen l where l.seen_at <= now() - interval '47 hours';
  delete from private.last_seen l
   where exists (select 1 from private.online_settings s where s.user_id = l.user_id and not s.show_online);
$$;
revoke all on function private.online_tidy() from public, anon, authenticated;

-- Every hour at :37, with Supabase's built-in pg_cron (no other job uses minute 37; the other hourly ones run at :23,
-- :41, :47 and :53). Skipped where pg_cron isn't available.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'peekaboo-online-tidy';
  perform cron.schedule('peekaboo-online-tidy', '37 * * * *', 'select private.online_tidy()');
exception when others then
  raise notice 'pg_cron not available here – the online tidy-up is not scheduled: %', sqlerrm;
end $$;

commit;
