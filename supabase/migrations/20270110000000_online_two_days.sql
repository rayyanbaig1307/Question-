-- =====================================================================
-- See who's online 🟢 – "how long ago" for up to 2 days (the owner, 30 Nov 2026: "it should show how long ago the
-- user was on the app"). Safe to run more than once.
--
-- * Only ONE thing changes: friends_online() now hands out times from the last 47 hours, not only the last
--   60 minutes. That is every time the server still keeps (the hourly tidy-up in 20270108000000_online.sql deletes
--   older ones). The app then shows "Active 3h ago" or "Active 1d ago" in the chat, and a small "3h" next to the
--   name in the Chat list.
-- * Everything else is exactly as in 20270108000000_online.sql: the same name, the same three columns, friends only,
--   both switches on, no blocks, no banned accounts, the lives rule for under-18s, and only logged-in app users can
--   run it (visitors can't). No new table, no new data: the same one time per person is kept, for at most 2 days.
-- * It needs 20270108000000_online.sql first (live since 29 Nov).
-- * Safe to run BEFORE the app update: the App Store app (and every older one) still hides any time older than
--   1 hour, so people with it see exactly what they see today.
--
-- Undoing 20270108000000's emergency off switch: give the three functions back to app users (SQL Editor), instead
-- of running that file again:
--   grant execute on function public.friends_online() to authenticated;
--   grant execute on function public.i_am_here() to authenticated;
--   grant execute on function public.my_show_online() to authenticated;
-- (Running 20270108000000_online.sql again also works, but it brings back the 1-hour friends_online(): then run
-- this file again after it.)
-- To go back to 1 hour on purpose: run the "4." part of 20270108000000_online.sql again (or the whole file).
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- Stops here, changing nothing, if See who's online isn't on this database yet.
do $$
begin
  if to_regclass('private.last_seen') is null or to_regprocedure('private.shows_online(uuid)') is null then
    raise exception 'Run 20270108000000_online.sql first';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Which friends had the app open in the last 47 hours, and when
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
       and l.seen_at > now() - interval '47 hours'
       and private.shows_online(l.user_id)
       and private.live_friends(l.user_id, me)
       and not private.is_banned(l.user_id)
     order by l.seen_at desc;
end;
$$;
revoke all on function public.friends_online() from public, anon, authenticated;
grant execute on function public.friends_online() to authenticated;

commit;
