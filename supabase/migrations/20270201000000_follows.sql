-- =====================================================================
-- Followers and Following (the owner, 8 Dec 2026: "Make it followers and following"). Safe to run more than once.
--
-- Why: the owner wants profiles to show Followers and Following instead of Friends, with real one-way following.
-- What the owner chose:
-- 1. "Follow back = friends". The Add button becomes Follow. When two people follow each other (both accepted)
--    they are FRIENDS, exactly like today's friends: chat, map, peeks, close friends, everything that asks
--    private.are_friends / private.live_friends / public.friendships keeps working as it is.
-- 2. Someone who follows you, but you don't follow back, sees your posts and stories that are for "Everyone".
--    Not close friends ones, not "specific people" ones, no chat, no map, no peeks, nothing else that is for
--    friends only.
-- 3. A private account (any age): following it always sends a follow REQUEST. Nobody sees its posts, stories or
--    profile link before the request is accepted. (Picture, name, @username and the two numbers can show, so
--    people can ask.)
-- 4. Under 18 (or no birthday saved): anyone may ask to follow them, but it is ALWAYS a request they must accept,
--    even when their account is public. Every older under-18 rule stays (20261220000000_launch_safety.sql: a
--    friendship with someone under 18 needs their yes; private.live_friends; the age wall in Quick Add).
-- 5. An adult (18+) with a public account: a follow counts at once.
--
-- How it works:
-- * public.follows: one row per "A follows B", 'pending' (a request) or 'accepted'. The app can read the rows it
--   is part of (as the follower or as the one followed). Nobody can write the table directly: only the functions
--   below do (and a second lock checks every accepted follow, see "private.follow_needs_their_ok").
-- * public.friendships stays the table for FRIENDS (both ways). The two tables are kept in step:
--   - A friendship becomes accepted, by ANY path (the App Store app's Add and Accept, hit ups, invite links,
--     follow back) -> both people follow each other (accepted).
--   - A new friend request (the App Store app) -> a follow request from the person asking. An accepted follow is
--     never turned back into a request.
--   - A friendship removed the OLD ways (the App Store app's Remove friend, a block, an account deleted) -> both
--     follows go: in the App Store app "remove friend" means "stop everything". A friend request taken back or
--     declined the old way -> that waiting follow request goes too (an accepted follow stays).
--   - The new unfollow / remove_follower do their own thing: the friendship ends, the other person's follow stays.
--     (They set a flag, peekaboo.follows_own_write, only for their own transaction, so the steps above don't
--     run for their own changes.)
--   - A block removes the follows both ways (whichever way the block is made).
-- * Two follows that are both accepted = friends. The friendship row is made by the person acting at that moment
--   (auth.uid()) as the one ACCEPTING it, so the under-18 check on public.friendships (launch_safety) passes only
--   when it should. Why that is safe: an accepted follow of someone under 18 (or private) only exists if they
--   accepted it themselves, or it came from a friendship that already passed the under-18 check. And the other
--   person's follow of you means they asked. So both people always said yes. The under-18 rule is NOT changed.
-- * Following back a person who sent you an OLD friend request (from the App Store app) says yes to it: you are
--   friends at once, like "Add" did before. Following back someone's follow REQUEST does not accept it: you
--   accept it with answer_follow_request (so a private account is never opened by accident).
-- * Who sees what:
--   - private.can_see_posts: also yes for an accepted follower. Posts are always checked together with
--     private.in_audience, which gives non-friends only "Everyone" posts. To be sure, in_audience now also asks
--     for a friendship for "Close friends" (someone taken off your friends could still be on your old close
--     friends list). So likes, comments and "who peeked" on a post follow the post: a follower can like and
--     comment on the "Everyone" posts they can see, nothing more.
--   - private.can_see_stories: also yes for an accepted follower; again only "Everyone" stories (in_audience).
--   - Private accounts: someone who doesn't follow them still sees no posts and no stories (as before).
--   - public.socials_of: a PRIVATE account's profile link only goes to them, their friends and accepted
--     followers. Public accounts: as before. The Snapchat / Instagram / TikTok names: friends only, as before.
--   - public.friend_suggestions (Quick Add): also leaves out people you follow or asked to follow.
--   - Not changed here: the bio and the profile song are columns of public.profiles, which anyone logged in can
--     read (as before). Locking those columns would break the App Store app, so the new app hides them on a
--     private account you don't follow.
-- * Pushes (the same "Friend requests" setting the friend request push uses, and quiet while
--   peekaboo.quiet_push is on):
--   - "<name> started following you" (a follow that counts at once), "<name> wants to follow you" (a request),
--     "<name> accepted your follow request".
--   - When a follow makes you friends, ONE push: "<name> followed you back - you're friends now" (or "accepted
--     your follow request - you're friends now"). The friendship's own push is kept quiet for that change.
--   - Following back an OLD friend request (App Store app): only the friendship's own push ("accepted your
--     friend request"), which the App Store app already understands.
--   - Pushes about a follow carry { "type": "follows", "from": <who> }; the "friends now" ones { "type": "friends" }.
-- * A speed limit on following, the same as on adding people: 100 an hour, 250 a day.
-- * Old friendships are copied once (only rows are ADDED, nothing is changed or deleted): every accepted friendship
--   -> two accepted follows; every friend request -> one follow request from the person who asked.
--
-- Functions for the app (all need a login; all are for the person logged in):
--   public.follow(target, expected_user_id)                       -> 'following' | 'requested' | 'friends'
--   public.answer_follow_request(follower, accept, expected_user_id) -> 'accepted' | 'friends' | 'declined'
--   public.unfollow(target, expected_user_id)                     -> nothing
--   public.remove_follower(follower, expected_user_id)            -> nothing
--   public.follow_counts(person)                                  -> { "followers": n, "following": n } or null
--   public.followers_of(person, how_many, before_at, before_id)   -> [ { id, since, you_follow }, ... ] or null
--   public.following_of(person, how_many, before_at, before_id)   -> the same
--
-- The App Store app (from before the update) keeps working: it never calls these functions; its Add, Accept,
-- Decline and Remove friend still use public.friendships, and the follows follow along by themselves.
-- It doesn't know about followers, so a follow request sent to someone still on the old app waits until they update.
--
-- Emergency off switch (SQL Editor), in this order:
--   revoke execute on function public.follow(uuid, uuid) from authenticated;
--   create or replace function private.follows(a uuid, b uuid) returns boolean language sql stable
--     security definer set search_path = '' as 'select false';
-- Then nobody can follow, and followers who aren't friends stop seeing anything (friends keep everything).
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The table
-- ---------------------------------------------------------------------
create table if not exists public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  followee_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  primary key (follower_id, followee_id),
  constraint follows_not_self check (follower_id <> followee_id),
  constraint follows_status check (status in ('pending', 'accepted'))
);
create index if not exists follows_followee_status_idx on public.follows (followee_id, status);
create index if not exists follows_follower_status_idx on public.follows (follower_id, status);

alter table public.follows enable row level security;
revoke all on table public.follows from public, anon, authenticated;
grant select on table public.follows to authenticated;
drop policy if exists "You see the follows you are part of" on public.follows;
create policy "You see the follows you are part of" on public.follows for select to authenticated
  using ((select auth.uid()) in (follower_id, followee_id));

-- Live updates for the app (new followers, requests), like friendships. The usual privacy rule decides who gets them.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'follows') then
    alter publication supabase_realtime add table public.follows;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Small helpers
-- ---------------------------------------------------------------------
-- Does a follow b (accepted)? Used by the "who sees what" rules.
create or replace function private.follows(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.follows f where f.follower_id = a and f.followee_id = b and f.status = 'accepted'
  );
$$;
revoke all on function private.follows(uuid, uuid) from public, anon, authenticated;

-- Must following `person` be a request they accept? Yes for a private account, and for anyone under 18 or
-- without a saved birthday (the same rule as launch_safety's friend requests).
create or replace function private.follow_needs_request(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_private from public.profiles p where p.id = person), true)
      or private.age_group(person) is distinct from 'adult';
$$;
revoke all on function private.follow_needs_request(uuid) from public, anon, authenticated;

-- One change at a time for the same two people (follow functions and the friendship sync both take it).
create or replace function private.lock_follow_pair(a uuid, b uuid)
returns void language sql volatile security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('follow-pair:' || least(a, b)::text || ':' || greatest(a, b)::text, 0));
$$;
revoke all on function private.lock_follow_pair(uuid, uuid) from public, anon, authenticated;

-- A push about a follow, unless pushes are kept quiet for this change.
create or replace function private.push_follow(target uuid, title text, body text, data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('peekaboo.quiet_push', true) = 'on' then
    return;
  end if;
  perform private.send_push(target, 'friend_requests', title, body, data);
end;
$$;
revoke all on function private.push_follow(uuid, text, text, jsonb) from public, anon, authenticated;

-- Makes `me` and `other` friends, after checking they follow each other (both accepted). `me` is the person
-- logged in, and is saved as the one accepting, so the under-18 check on public.friendships passes only when
-- both said yes (see the header). The friendship's own push is kept quiet: the follow functions send one push.
create or replace function private.follow_make_friends(me uuid, other uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  existing public.friendships%rowtype;
  had_row boolean;
  was_quiet text := coalesce(current_setting('peekaboo.quiet_push', true), 'off');
  was_own text := coalesce(current_setting('peekaboo.follows_own_write', true), 'off');
begin
  if me is null or other is null or me = other
     or not private.follows(me, other) or not private.follows(other, me) then
    return;
  end if;
  select * into existing from public.friendships f
   where least(f.requester_id, f.addressee_id) = least(me, other)
     and greatest(f.requester_id, f.addressee_id) = greatest(me, other)
   for update;
  had_row := found;
  if had_row and existing.status = 'accepted' then
    return;
  end if;
  perform set_config('peekaboo.quiet_push', 'on', true);
  perform set_config('peekaboo.follows_own_write', 'on', true);
  if not had_row then
    insert into public.friendships (requester_id, addressee_id) values (other, me)
    returning * into existing;
  end if;
  -- The person logged in accepts it (also when they were the one who asked, long ago, in the App Store app).
  update public.friendships
     set requester_id = other, addressee_id = me, status = 'accepted', accepted_at = now()
   where id = existing.id;
  perform set_config('peekaboo.follows_own_write', was_own, true);
  perform set_config('peekaboo.quiet_push', was_quiet, true);
end;
$$;
revoke all on function private.follow_make_friends(uuid, uuid) from public, anon, authenticated;

-- Unfollow: ends the friendship (and takes back your own old friend request, if any) WITHOUT the old "stop
-- everything": only the friendship row goes; the follows are handled by public.unfollow itself.
create or replace function private.follow_end_friendship(me uuid, other uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  was_own text := coalesce(current_setting('peekaboo.follows_own_write', true), 'off');
begin
  perform set_config('peekaboo.follows_own_write', 'on', true);
  delete from public.friendships f
   where least(f.requester_id, f.addressee_id) = least(me, other)
     and greatest(f.requester_id, f.addressee_id) = greatest(me, other)
     and (f.status = 'accepted' or f.requester_id = me);
  perform set_config('peekaboo.follows_own_write', was_own, true);
end;
$$;
revoke all on function private.follow_end_friendship(uuid, uuid) from public, anon, authenticated;

-- The start of every follow function: logged in, the right account, not banned.
create or replace function private.follow_me(expected_user_id uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if private.is_banned(me) then
    raise exception 'Please log in again';
  end if;
  return me;
end;
$$;
revoke all on function private.follow_me(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Second lock: an accepted follow needs their OK
-- ---------------------------------------------------------------------
-- Runs before a follow is saved. When someone logged in saves a follow:
-- * a new row must be theirs (they follow, or they are the one followed);
-- * an ACCEPTED follow of someone under 18 (or without a birthday), or of a private account, needs that person's
--   own yes (they are the one logging in), or a friendship that already passed its own under-18 check.
-- So no other way in, now or later, can skip a teen's OK. Nobody logged in (the owner, the server): not checked.
create or replace function private.follow_needs_their_ok()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    return new;
  end if;
  if tg_op = 'INSERT' and me <> new.follower_id and me <> new.followee_id
     and not private.are_friends(new.follower_id, new.followee_id) then
    raise exception 'You cannot follow for someone else';
  end if;
  if new.status is distinct from 'accepted' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'accepted' then
    return new;
  end if;
  if me = new.followee_id or private.are_friends(new.follower_id, new.followee_id) then
    return new;
  end if;
  if me = new.follower_id and not private.follow_needs_request(new.followee_id) then
    return new;
  end if;
  raise exception 'They need to accept your follow request first';
end;
$$;
revoke all on function private.follow_needs_their_ok() from public, anon, authenticated;
drop trigger if exists follows_need_their_ok on public.follows;
create trigger follows_need_their_ok before insert or update of status on public.follows
  for each row execute function private.follow_needs_their_ok();

-- ---------------------------------------------------------------------
-- 4. Keeping friendships and follows in step
-- ---------------------------------------------------------------------
-- A friendship saved (any path): accepted -> both follow each other; a new request -> a follow request.
create or replace function private.friendship_to_follows()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('peekaboo.follows_own_write', true) = 'on' then
    return new;
  end if;
  perform private.lock_follow_pair(new.requester_id, new.addressee_id);
  if new.status = 'accepted' then
    insert into public.follows as f (follower_id, followee_id, status, accepted_at)
    values (new.requester_id, new.addressee_id, 'accepted', coalesce(new.accepted_at, now())),
           (new.addressee_id, new.requester_id, 'accepted', coalesce(new.accepted_at, now()))
    on conflict (follower_id, followee_id) do update
      set status = 'accepted', accepted_at = coalesce(excluded.accepted_at, now())
      where f.status <> 'accepted';
  elsif tg_op = 'INSERT' then
    insert into public.follows (follower_id, followee_id, status)
    values (new.requester_id, new.addressee_id, 'pending')
    on conflict (follower_id, followee_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.friendship_to_follows() from public, anon, authenticated;
drop trigger if exists friendships_to_follows on public.friendships;
create trigger friendships_to_follows after insert or update of status on public.friendships
  for each row execute function private.friendship_to_follows();

-- A friendship removed the old ways (App Store app's Remove friend, Decline, taking a request back, a block,
-- a deleted account): friends -> both follows go; a request -> that waiting follow request goes.
create or replace function private.friendship_gone_to_follows()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('peekaboo.follows_own_write', true) = 'on' then
    return old;
  end if;
  if old.status = 'accepted' then
    delete from public.follows f
     where (f.follower_id = old.requester_id and f.followee_id = old.addressee_id)
        or (f.follower_id = old.addressee_id and f.followee_id = old.requester_id);
  else
    delete from public.follows f
     where f.follower_id = old.requester_id and f.followee_id = old.addressee_id and f.status = 'pending';
  end if;
  return old;
end;
$$;
revoke all on function private.friendship_gone_to_follows() from public, anon, authenticated;
drop trigger if exists friendships_gone_to_follows on public.friendships;
create trigger friendships_gone_to_follows after delete on public.friendships
  for each row execute function private.friendship_gone_to_follows();

-- A block (made any way): no follows either way.
create or replace function private.block_removes_follows()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.follows f
   where (f.follower_id = new.blocker_id and f.followee_id = new.blocked_id)
      or (f.follower_id = new.blocked_id and f.followee_id = new.blocker_id);
  return new;
end;
$$;
revoke all on function private.block_removes_follows() from public, anon, authenticated;
drop trigger if exists blocks_remove_follows on public.blocks;
create trigger blocks_remove_follows after insert on public.blocks
  for each row execute function private.block_removes_follows();

-- ---------------------------------------------------------------------
-- 5. What the app calls
-- ---------------------------------------------------------------------
-- Follow someone. Gives back 'following' (it counts now), 'requested' (they must accept) or 'friends' (you
-- follow each other now). Already following or asked: gives back how things are and changes nothing.
-- expected_user_id: the account the screen belongs to (a phone that just switched accounts changes nothing).
create or replace function public.follow(target uuid, expected_user_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.follow_me(expected_user_id);
  mine public.follows%rowtype;
  old_request uuid;
  last_hour integer;
  last_day integer;
  new_status text;
  name text;
begin
  if target is null or target = me then
    raise exception 'You cannot follow yourself';
  end if;
  if not exists (select 1 from public.profiles p where p.id = target)
     or private.is_blocked(me, target) or private.is_banned(target) then
    raise exception 'You cannot follow this user';
  end if;
  perform private.lock_follow_pair(me, target);

  if private.are_friends(me, target) then
    return 'friends';
  end if;

  -- They sent you a friend request in the App Store app: following them back says yes to it (like Add did).
  select f.id into old_request from public.friendships f
   where f.requester_id = target and f.addressee_id = me and f.status = 'pending';
  if old_request is not null then
    update public.friendships set status = 'accepted', accepted_at = now() where id = old_request;
    return 'friends';
  end if;

  select * into mine from public.follows f where f.follower_id = me and f.followee_id = target;
  if found then
    return case when mine.status = 'accepted' then 'following' else 'requested' end;
  end if;

  -- The same speed limit as adding people.
  select count(*) filter (where f.created_at > now() - interval '1 hour'), count(*)
    into last_hour, last_day
    from public.follows f
   where f.follower_id = me and f.created_at > now() - interval '1 day';
  if last_hour >= 100 or last_day >= 250 then
    raise exception 'Slow down! You''ve added lots of people – try again in a little while. 🙏'
      using errcode = '23514', hint = 'friend_speed_limit';
  end if;

  new_status := case when private.follow_needs_request(target) then 'pending' else 'accepted' end;
  insert into public.follows (follower_id, followee_id, status, accepted_at)
  values (me, target, new_status, case when new_status = 'accepted' then now() end);

  name := private.push_name(me);
  if new_status = 'pending' then
    perform private.push_follow(target, 'New follow request 👋', name || ' wants to follow you',
      jsonb_build_object('type', 'follows', 'from', me));
    return 'requested';
  end if;
  if private.follows(target, me) then
    perform private.follow_make_friends(me, target);
    perform private.push_follow(target, 'You have a new friend 🎉', name || ' followed you back - you''re friends now',
      jsonb_build_object('type', 'friends'));
    return 'friends';
  end if;
  perform private.push_follow(target, 'New follower 👋', name || ' started following you',
    jsonb_build_object('type', 'follows', 'from', me));
  return 'following';
end;
$$;
revoke execute on function public.follow(uuid, uuid) from public, anon;
grant execute on function public.follow(uuid, uuid) to authenticated;

-- Say yes (accept = true) or no to someone's request to follow you. Only you can answer your own requests.
-- Gives back 'accepted' (they follow you now), 'friends' (you already follow them, so you're friends now) or
-- 'declined'. Saying yes to a request that is already accepted gives back how things are.
create or replace function public.answer_follow_request(follower uuid, accept boolean, expected_user_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.follow_me(expected_user_id);
  theirs public.follows%rowtype;
  name text;
begin
  if follower is null or follower = me or accept is null then
    raise exception 'That request is gone';
  end if;
  perform private.lock_follow_pair(me, follower);
  select * into theirs from public.follows f where f.follower_id = follower and f.followee_id = me;

  if not accept then
    if theirs.status = 'pending' then
      delete from public.follows f where f.follower_id = follower and f.followee_id = me;
      -- Their old friend request (App Store app), if any, is declined too. Your own request (if any) stays.
      perform set_config('peekaboo.follows_own_write', 'on', true);
      delete from public.friendships f
       where f.requester_id = follower and f.addressee_id = me and f.status = 'pending';
      perform set_config('peekaboo.follows_own_write', 'off', true);
    end if;
    return 'declined';
  end if;

  if theirs.follower_id is null then
    raise exception 'That request is gone';
  end if;
  if theirs.status = 'accepted' then
    return case when private.are_friends(me, follower) then 'friends' else 'accepted' end;
  end if;
  if private.is_blocked(me, follower) or private.is_banned(follower) then
    raise exception 'That request is gone';
  end if;

  update public.follows f set status = 'accepted', accepted_at = now()
   where f.follower_id = follower and f.followee_id = me;

  name := private.push_name(me);
  if private.follows(me, follower) then
    perform private.follow_make_friends(me, follower);
    perform private.push_follow(follower, 'You have a new friend 🎉',
      name || ' accepted your follow request - you''re friends now', jsonb_build_object('type', 'friends'));
    return 'friends';
  end if;
  perform private.push_follow(follower, 'Follow request accepted 🎉', name || ' accepted your follow request',
    jsonb_build_object('type', 'follows', 'from', me));
  return 'accepted';
end;
$$;
revoke execute on function public.answer_follow_request(uuid, boolean, uuid) from public, anon;
grant execute on function public.answer_follow_request(uuid, boolean, uuid) to authenticated;

-- Stop following someone (or take back your request). If you were friends, the friendship ends, but THEIR
-- follow of you stays. (One exception: an older one-tap friendship that an under-18 never said yes to, see
-- private.live_unconfirmed_friends: when the under-18 unfollows, that person's follow of them goes too.)
create or replace function public.unfollow(target uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.follow_me(expected_user_id);
begin
  if target is null or target = me then
    return;
  end if;
  perform private.lock_follow_pair(me, target);
  delete from public.follows f where f.follower_id = me and f.followee_id = target;
  perform private.follow_end_friendship(me, target);
  if private.age_group(me) is distinct from 'adult'
     and exists (select 1 from private.live_unconfirmed_friends u where u.teen = me and u.other = target) then
    delete from public.follows f where f.follower_id = target and f.followee_id = me;
  end if;
end;
$$;
revoke execute on function public.unfollow(uuid, uuid) from public, anon;
grant execute on function public.unfollow(uuid, uuid) to authenticated;

-- Remove someone who follows you. If you were friends, the friendship ends, but YOUR follow of them stays.
create or replace function public.remove_follower(follower uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.follow_me(expected_user_id);
begin
  if follower is null or follower = me then
    return;
  end if;
  perform private.lock_follow_pair(me, follower);
  delete from public.follows f where f.follower_id = follower and f.followee_id = me;
  -- The friendship and their old friend request (if any) end; your own old request stays.
  perform set_config('peekaboo.follows_own_write', 'on', true);
  delete from public.friendships f
   where least(f.requester_id, f.addressee_id) = least(me, follower)
     and greatest(f.requester_id, f.addressee_id) = greatest(me, follower)
     and (f.status = 'accepted' or f.requester_id = follower);
  perform set_config('peekaboo.follows_own_write', 'off', true);
end;
$$;
revoke execute on function public.remove_follower(uuid, uuid) from public, anon;
grant execute on function public.remove_follower(uuid, uuid) to authenticated;

-- The two numbers on a profile: { "followers": n, "following": n } (accepted follows only, banned accounts not
-- counted). Anyone logged in can see them, also for a private account. Blocked either way, or logged out: null.
create or replace function public.follow_counts(person uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null or person is null or not exists (select 1 from public.profiles p where p.id = person)
     or private.is_blocked(me, person) then
    return null;
  end if;
  return jsonb_build_object(
    'followers', (select count(*) from public.follows f
                   where f.followee_id = person and f.status = 'accepted' and not private.is_banned(f.follower_id)),
    'following', (select count(*) from public.follows f
                   where f.follower_id = person and f.status = 'accepted' and not private.is_banned(f.followee_id)));
end;
$$;
revoke execute on function public.follow_counts(uuid) from public, anon;
grant execute on function public.follow_counts(uuid) to authenticated;

-- May the person logged in see `person`'s followers and following lists? Your own: yes. Someone else's: the same
-- rule as their friends list (you must be friends, not blocked either way), and a private account's lists only
-- for its accepted followers.
create or replace function private.can_see_follow_lists(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and person is not null
     and exists (select 1 from public.profiles p where p.id = person)
     and (person = auth.uid()
          or (not private.is_blocked(auth.uid(), person)
              and private.are_friends(auth.uid(), person)
              and (not coalesce((select p.is_private from public.profiles p where p.id = person), true)
                   or private.follows(auth.uid(), person))));
$$;
revoke all on function private.can_see_follow_lists(uuid) from public, anon, authenticated;

-- One page of a followers or following list, newest first:
--   [ { "id": …, "since": <when the follow was accepted>, "you_follow": "following" | "requested" | null }, … ]
-- `followers` true = people who follow `person`; false = people `person` follows.
-- Paging: pass the last row's "since" and "id" as before_at / before_id to get the next page. 1 to 100 a page.
-- Not allowed to see it: null. People blocked (either way with you) and banned accounts are left out.
create or replace function private.follow_list(person uuid, followers boolean, how_many integer,
                                               before_at timestamptz, before_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  wanted integer := least(greatest(coalesce(how_many, 50), 1), 100);
  result jsonb;
begin
  if not private.can_see_follow_lists(person) then
    return null;
  end if;
  with listed as (
    select case when followers then f.follower_id else f.followee_id end as id,
           coalesce(f.accepted_at, f.created_at) as since
      from public.follows f
     where f.status = 'accepted'
       and ((followers and f.followee_id = person) or (not followers and f.follower_id = person))
  ), page as (
    select r.id, r.since
      from listed r
     where (before_at is null or r.since < before_at
            or (before_id is not null and r.since = before_at and r.id < before_id))
       and (r.id = me or not private.is_blocked(me, r.id))
       and not private.is_banned(r.id)
     order by r.since desc, r.id desc
     limit wanted
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'since', p.since,
           'you_follow', (select case m.status when 'accepted' then 'following' else 'requested' end
                            from public.follows m where m.follower_id = me and m.followee_id = p.id))
           order by p.since desc, p.id desc), '[]'::jsonb)
    into result
    from page p;
  return result;
end;
$$;
revoke all on function private.follow_list(uuid, boolean, integer, timestamptz, uuid) from public, anon, authenticated;

create or replace function public.followers_of(person uuid, how_many integer default 50,
                                               before_at timestamptz default null, before_id uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.follow_list(person, true, how_many, before_at, before_id);
$$;
revoke execute on function public.followers_of(uuid, integer, timestamptz, uuid) from public, anon;
grant execute on function public.followers_of(uuid, integer, timestamptz, uuid) to authenticated;

create or replace function public.following_of(person uuid, how_many integer default 50,
                                               before_at timestamptz default null, before_id uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.follow_list(person, false, how_many, before_at, before_id);
$$;
revoke execute on function public.following_of(uuid, integer, timestamptz, uuid) from public, anon;
grant execute on function public.following_of(uuid, integer, timestamptz, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Who sees what
-- ---------------------------------------------------------------------
-- Posts: yourself; or (nobody blocked anybody AND (friends OR you follow them, accepted OR their account is
-- public)). Every post rule also asks private.in_audience, which gives non-friends only "Everyone" posts.
create or replace function private.can_see_posts(owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select
    owner = auth.uid()
    or (
      not private.is_blocked(owner, auth.uid())
      and (
        private.are_friends(owner, auth.uid())
        or private.follows(auth.uid(), owner)
        or exists (select 1 from public.profiles p where p.id = owner and not p.is_private)
      )
    );
$$;

-- Stories: yourself; or (nobody blocked anybody AND (friends OR you follow them, accepted)). Every story rule also
-- asks private.in_audience, which gives non-friends only "Everyone" stories.
create or replace function private.can_see_stories(owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select
    owner = auth.uid()
    or (
      not private.is_blocked(owner, auth.uid())
      and (private.are_friends(owner, auth.uid()) or private.follows(auth.uid(), owner))
    );
$$;

-- Same as 20270124000000_post_audience_people.sql, plus: "Close friends" also needs a friendship now (someone
-- taken off your friends could still be on your old close friends list, and may still follow you).
create or replace function private.in_audience(poster uuid, who text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when who = 'everyone' then true
    when poster = auth.uid() then true
    when who = 'close_friends' then
      exists (select 1 from public.close_friends c where c.owner = poster and c.friend = auth.uid())
      and private.are_friends(poster, auth.uid())
    when who like 'list:%' then
      exists (select 1 from public.audience_people a
               where a.member = auth.uid() and a.owner = poster and a.list_id::text = substr(who, 6))
      and private.are_friends(poster, auth.uid())
    else false
  end;
$$;
revoke all on function private.in_audience(uuid, text) from public, anon;
grant execute on function private.in_audience(uuid, text) to authenticated;

-- Same as 20270131000000_profile_link.sql, plus: a PRIVATE account's link only goes to its friends and accepted
-- followers (and itself).
create or replace function public.socials_of(person uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  found public.profile_socials%rowtype;
begin
  if me is null or person is null then
    return null;
  end if;
  select * into found from public.profile_socials s where s.user_id = person;
  if person = me then
    return jsonb_build_object('snapchat', found.snapchat, 'instagram', found.instagram, 'tiktok', found.tiktok,
                              'link', found.link, 'shown', coalesce(found.show_to_friends, true));
  end if;
  if found.user_id is null or private.is_banned(me) or private.is_banned(person)
     or private.is_blocked(me, person) then
    return null;
  end if;
  -- The usernames: friends only, while the switch is on (as before).
  if found.show_to_friends
     and (found.snapchat is not null or found.instagram is not null or found.tiktok is not null)
     and private.live_friends(person, me) then
    return jsonb_build_object('snapchat', found.snapchat, 'instagram', found.instagram, 'tiktok', found.tiktok,
                              'link', found.link, 'shown', true);
  end if;
  -- The link: public, except on a private account (then only friends and accepted followers).
  if found.link is not null
     and (not coalesce((select p.is_private from public.profiles p where p.id = person), true)
          or private.are_friends(person, me) or private.follows(me, person)) then
    return jsonb_build_object('snapchat', null, 'instagram', null, 'tiktok', null, 'link', found.link, 'shown', true);
  end if;
  return null;
end;
$$;
revoke execute on function public.socials_of(uuid) from public, anon;
grant execute on function public.socials_of(uuid) to authenticated;

-- Quick Add: the same as 20270129000000_quick_add.sql, plus: people you follow or asked to follow are left out.
create or replace function public.friend_suggestions(expected_user_id uuid, how_many integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_group text;
  wanted integer;
  -- Your birthday was changed across 18 at some point (either way): no strangers for you.
  me_crossed boolean;
  result jsonb;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if private.is_banned(me) then
    return '[]'::jsonb;
  end if;
  my_group := private.age_group(me);
  if my_group is null then
    return '[]'::jsonb;
  end if;
  me_crossed := exists (select 1 from private.birthday_changes b where b.user_id = me and b.was_adult <> b.is_adult);
  -- At least 1, at most 100.
  wanted := least(greatest(coalesce(how_many, 20), 1), 100);

  with my_friends as (
    select case when f.requester_id = me then f.addressee_id else f.requester_id end as friend
      from public.friendships f
     where f.status = 'accepted' and me in (f.requester_id, f.addressee_id)
  ), friends_of_friends as (
    select case when f.requester_id = m.friend then f.addressee_id else f.requester_id end as person,
           count(distinct m.friend)::integer as mutual
      from my_friends m
      join public.friendships f
        on f.status = 'accepted' and m.friend in (f.requester_id, f.addressee_id)
     where not private.is_blocked(me, m.friend)
     group by 1
  ), by_invite as (
    select case when u.inviter = me then u.invitee else u.inviter end as person
      from private.invite_uses u
     where me in (u.inviter, u.invitee)
  ), known as (
    -- 1 and 2: the invite people and friends of friends, exactly as before.
    select c.person, max(c.mutual) as mutual, bool_or(c.invited) as invited
      from (
        select person, mutual, false as invited from friends_of_friends
        union all
        select person, 0, true from by_invite
      ) c
     group by c.person
  ), candidates as (
    -- 0 = invite, 1 = friends in common, 2 = new (everyone else in your own age group).
    select k.person, k.mutual, case when k.invited then 0 else 1 end as tier
      from known k
    union all
    select a.user_id, 0, 2
      from public.age_checks a
     where not me_crossed
       and not exists (select 1 from known k where k.person = a.user_id)
       -- Nobody whose birthday was changed across 18 is shown to strangers (see 20270129000000_quick_add.sql).
       and not exists (
         select 1 from private.birthday_changes b where b.user_id = a.user_id and b.was_adult <> b.is_adult)
  ), picked as (
    select c.person, c.mutual, c.tier, p.created_at
      from candidates c
      join public.profiles p on p.id = c.person
     where c.person <> me
       and not exists (
         select 1 from public.friendships x
          where (x.requester_id = me and x.addressee_id = c.person)
             or (x.requester_id = c.person and x.addressee_id = me))
       -- New: nobody you follow or asked to follow.
       and not exists (
         select 1 from public.follows fo where fo.follower_id = me and fo.followee_id = c.person)
       and not private.is_blocked(me, c.person)
       and not private.is_banned(c.person)
       and private.age_group(c.person) = my_group
     order by c.tier, c.mutual desc, p.created_at desc, c.person
     limit wanted
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', k.person, 'mutual', k.mutual,
           'reason', case k.tier when 0 then 'invite' when 1 then 'mutual' else 'new' end)
           order by k.tier, k.mutual desc, k.created_at desc, k.person), '[]'::jsonb)
    into result
    from picked k;
  return result;
end;
$$;
revoke execute on function public.friend_suggestions(uuid, integer) from public, anon;
grant execute on function public.friend_suggestions(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Copy the friendships that are already there (only ADDS rows; running again adds nothing new)
-- ---------------------------------------------------------------------
insert into public.follows (follower_id, followee_id, status, created_at, accepted_at)
select f.requester_id, f.addressee_id, 'accepted', f.created_at, coalesce(f.accepted_at, f.created_at)
  from public.friendships f where f.status = 'accepted'
union all
select f.addressee_id, f.requester_id, 'accepted', f.created_at, coalesce(f.accepted_at, f.created_at)
  from public.friendships f where f.status = 'accepted'
on conflict (follower_id, followee_id) do nothing;

insert into public.follows (follower_id, followee_id, status, created_at)
select f.requester_id, f.addressee_id, 'pending', f.created_at
  from public.friendships f where f.status = 'pending'
on conflict (follower_id, followee_id) do nothing;

commit;
