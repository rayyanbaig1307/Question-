-- =====================================================================
-- Quick Add ➕ (the owner, 8 Dec 2026). Safe to run more than once.
--
-- Why: the Friends tab showed almost nobody. "People you may know" only listed friends of your friends, and most
-- people's friends already know each other (the owner has 140 friends and got 1 suggestion). The owner: "in
-- Friends, allow me to see users that I have not added yet, and allow users to add each other with quick add
-- options". Asked who should show up, the owner chose "Everyone their own age".
--
-- public.friend_suggestions(expected_user_id, how_many) is the same function as before (same name, same inputs,
-- the same answer: only ids, how many friends you share, and why). Only WHO it lists changes. The app then loads
-- the profiles the normal way (so the usual privacy rules decide what it sees).
--
-- Who is suggested, in this order:
-- 1. Someone whose old invite link you used, or who used yours (invite links from before 22 Nov). As before.
-- 2. Friends of your friends, most friends in common first. As before.
-- 3. NEW: everyone else in your own age group you are not linked with yet, newest accounts first
--    (reason 'new', 0 friends in common).
-- Up to 100 people (it was 30). The app asks for more than it shows, because the people you hid with ✕ are
-- only known to your phone.
-- Who is NEVER suggested:
-- * You yourself.
-- * Anyone you are already friends with, asked, or were asked by.
-- * Anyone blocked (either way) or banned.
-- * Anyone in a different age group: under-18s are only suggested other under-18s, and people 18 and over only
--   other people 18 and over. An adult never sees an under-18 here and an under-18 never sees an adult. It goes
--   by the saved birthday. No birthday saved = no suggestions at all, for you and of you. (Nobody under 13 has
--   an account; the age gate is not touched.)
-- * Not in part 3 (strangers): anyone whose birthday was ever changed across 18, either way
--   (private.birthday_changes, was_adult <> is_adult). A birthday is only what someone typed, and it can be
--   changed. Without this, an adult could change their birthday to look 15 and get a list of the newest teen
--   accounts. Such an account doesn't get strangers and isn't shown to strangers; friends of friends and invite
--   people still work as before.
-- * A deleted account (its profile is gone) or one that is half made (no birthday saved yet: see above).
-- Adding someone from the list goes through public.send_friend_request like every other Add button, so the rules
-- about private accounts and under-18s (a request they must accept) are the same as always.
--
-- * Nothing is saved: no new table. It only reads.
-- * The App Store app from before this update keeps working: it asks the same function (for 30 at most) and shows
--   the new people too, with "You may know them" under their name (it doesn't know the reason 'new').
-- * It only uses things that are live (private.age_group, is_blocked, is_banned, private.invite_uses).
--
-- Emergency off switch (SQL Editor): the app then shows no Quick Add (search and invite still work).
--   revoke execute on function public.friend_suggestions(uuid, integer) from authenticated;
-- (Running this file again brings it back.)
-- To go back to friends of friends only: run 20270117000000_friend_suggestions.sql again.
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- Quick Add: [{ "id": "…", "mutual": 3, "reason": "invite" | "mutual" | "new" }, …], best first.
-- expected_user_id: the account the screen belongs to (a phone that just switched accounts gets nothing).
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
       -- Nobody whose birthday was changed across 18 is shown to strangers (see the top of this file).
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

commit;
