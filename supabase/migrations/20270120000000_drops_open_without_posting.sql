-- =====================================================================
-- You don't have to post to see drops any more (the owner, 3 Dec 2026). Safe to run more than once.
--
-- The owner: "a bunch of people don't want to post, they just want to view other people's things … remove the
-- feature where a person has to post in order to view."
--
-- Before:
-- * "Give a peek to get a peek": a friend's drop stayed blurry until you had posted your own drop
--   (20261228000000_drop_unlock.sql – private.drop_open_for).
-- * Group Peek: a group's drops stayed hidden from each other until the WHOLE group had posted that day
--   (private.group_holds_drop) – so one person who never posts kept everyone waiting all day.
--
-- Now both answers are fixed:
-- * private.drop_open_for says yes for everyone who is logged in.
-- * private.group_holds_drop says no: nothing is held back for a group.
-- Every place on the server that asks them follows by itself: opening a drop's photo or video, likes and comments
-- on it, "Who Peeked", and what is kept with a report.
--
-- NOT changed: WHO may see a drop at all. Friends, close friends, private accounts and blocks work exactly as
-- before – this only takes away "you have to post first".
--
-- * Nothing is deleted and no table changes.
-- * The App Store app from before the update keeps working: it still shows the blurry preview to someone who
--   hasn't posted (it decides that itself) until it gets the app update. Nothing breaks.
--
-- To bring "post to see" back (SQL Editor): run 20261228000000_drop_unlock.sql again (it is safe to run again) –
-- and set DROPS_NEED_A_POST back to true in src/lib/drop.ts.
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- Is a drop from `day` open for `viewer`? For everyone who is logged in. (Who may see the post at all is checked
-- separately, first – as before.)
create or replace function private.drop_open_for(viewer uuid, day date)
returns boolean language sql stable security definer set search_path = '' as $$
  select viewer is not null;
$$;
revoke all on function private.drop_open_for(uuid, date) from public, anon, authenticated;

-- Is `poster`'s drop for `day` held back from `viewer` by a group they're both in? Never any more.
create or replace function private.group_holds_drop(viewer uuid, poster uuid, day date)
returns boolean language sql stable security definer set search_path = '' as $$
  select false;
$$;

commit;
