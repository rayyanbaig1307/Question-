-- =====================================================================
-- QA pass, 6 Dec 2026: small locks found by a break-in test. Safe to run more than once.
--
-- A test with made-up accounts tried to read, change and fake everything as a stranger, a blocked person, a teen
-- and someone not logged in. Nobody's private things could be read or changed. These are the loose ends it found –
-- none of them let anyone see or change someone else's things, they just shouldn't be left open:
--
-- 1. Every table now has row level security switched on. 28 behind-the-scenes tables (logs, counters, settings in
--    the "private" area) had it off. The app could never reach them anyway (no access is given to them); this is a
--    second lock.
-- 2. Someone who is NOT logged in has no access to any table any more, and can't ask "is this username taken?".
--    (They could not read a single row before either – the rules gave them nothing. The app only asks about
--    usernames after you log in.)
-- 3. Peekaboo+ and birthdays: the app's own login can't write these two tables at all (only the server can).
--    Before, only the rules stopped it; now the door is locked too.
-- 4. Nobody can truncate (empty) a table, or add triggers or links to it, through the app's login.
-- 5. You can't change the day your account was made (it is used for "new account" rules, like going live).
-- 6. Adding people has a speed limit: 100 an hour and 250 a day for one account. (The busiest real account so far
--    added 48 in an hour and 74 in a day.) This stops a script from sending a friend request to everybody.
-- 7. Five indexes, so the feed, the unread badge, stories and the "are we friends?" check stay quick as the app grows.
--
-- * Nothing is deleted and no existing row is changed.
-- * The App Store app keeps working: it never used any of the things locked here.
--
-- To undo the speed limit (SQL Editor):  drop trigger friendships_speed_limit on public.friendships;
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- 1. Row level security on every table in the private area.
do $$
declare
  t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'private' and c.relkind = 'r' and not c.relrowsecurity
  loop
    execute format('alter table private.%I enable row level security', t.relname);
  end loop;
end $$;
revoke all on all tables in schema private from public, anon, authenticated;

-- 2. Not logged in: no table access, and no username check.
revoke all on all tables in schema public from anon;
revoke execute on function public.username_available(text) from public, anon;
grant execute on function public.username_available(text) to authenticated, service_role;

-- 3. Peekaboo+ and birthdays are written by the server only.
revoke insert, update, delete on table public.plus_members from authenticated;
revoke insert, update, delete on table public.age_checks from authenticated;

-- 4. The app's login can never empty a table, or add triggers or links to one.
revoke truncate, references, trigger on all tables in schema public from authenticated;

-- 5. The day an account was made stays as it is when a logged-in person edits their profile.
create or replace function private.profiles_keep_created_at()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is not null then
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;
revoke all on function private.profiles_keep_created_at() from public, anon, authenticated;
drop trigger if exists profiles_keep_created_at on public.profiles;
create trigger profiles_keep_created_at
  before update on public.profiles
  for each row execute function private.profiles_keep_created_at();

-- 6. A speed limit on adding people. Counts what the logged-in person asked for (friend requests, adds, invite
--    links). The owner in the dashboard and the server aren't limited.
create or replace function private.friendships_speed_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  last_hour integer;
  last_day integer;
begin
  if me is null or new.requester_id is distinct from me then
    return new;
  end if;
  select count(*) filter (where f.created_at > now() - interval '1 hour'), count(*)
    into last_hour, last_day
    from public.friendships f
   where f.requester_id = me and f.created_at > now() - interval '1 day';
  if last_hour >= 100 or last_day >= 250 then
    raise exception 'Slow down! You''ve added lots of people – try again in a little while. 🙏'
      using errcode = '23514', hint = 'friend_speed_limit';
  end if;
  return new;
end;
$$;
revoke all on function private.friendships_speed_limit() from public, anon, authenticated;
drop trigger if exists friendships_speed_limit on public.friendships;
create trigger friendships_speed_limit
  before insert on public.friendships
  for each row execute function private.friendships_speed_limit();
create index if not exists friendships_requester_created on public.friendships (requester_id, created_at desc);

-- 7. Faster look-ups for the busiest screens (found by the speed review). They only make the same answers come
--    back quicker as the app grows; nothing about who can see what changes.
-- "Are these two friends?" – asked by almost every privacy rule (stories, map, chat, plans).
create index if not exists friendships_requester_addressee_idx on public.friendships (requester_id, addressee_id);
-- Home's "everyone" feed: newest posts first.
create index if not exists posts_created_idx on public.posts (created_at desc);
-- The unread badge and "mark as read".
create index if not exists messages_unread_idx on public.messages (recipient_id, sender_id) where opened_at is null;
-- Stories that are still up.
create index if not exists stories_expires_idx on public.stories (expires_at);
-- Deleting a story (or an account) no longer reads every message to clear story replies.
create index if not exists messages_story_id_idx on public.messages (story_id) where story_id is not null;

commit;
