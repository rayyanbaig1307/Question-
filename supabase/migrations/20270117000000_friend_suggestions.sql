-- =====================================================================
-- People you may know 👯 (the owner, 2 Dec 2026). Safe to run more than once.
--
-- Why: real numbers showed people sign up and don't stay – the middle user has 2 friends, 35 have none. New accounts
-- now get an "Add your friends" step, and anyone with fewer than 3 friends gets a card at the top of Home. Both need
-- a list of people you may know.
--
-- public.friend_suggestions(expected_user_id, how_many) gives that list: only ids, how many friends you share, and
-- why. The app then loads the profiles the normal way (so the usual privacy rules decide what it sees).
--
-- Who is suggested:
-- * Friends of your friends (most friends in common first). You can already see these people in your friends'
--   friends lists, so this shows nothing new.
-- * Someone whose old invite link you used, or who used yours (invite links from before 22 Nov).
-- Who is NEVER suggested:
-- * Anyone you are already friends with, asked, or were asked by.
-- * Anyone blocked (either way) or banned.
-- * Anyone in a different age group: under-18s are only suggested other under-18s, and people 18 and over only
--   other people 18 and over. It goes by the saved birthday. No birthday saved = no suggestions at all, for you
--   and of you. (Nobody under 13 has an account; the age gate is not touched.)
-- Adding someone from the list goes through public.send_friend_request like every other Add button, so the rules
-- about private accounts and under-18s (a request they must accept) are the same as always.
--
-- * Nothing is saved: no new table. It only reads.
-- * The App Store app from before this update keeps working: it simply doesn't ask for the list.
-- * It only uses things that are live (private.age_group, is_blocked, is_banned, private.invite_uses).
--
-- Emergency off switch (SQL Editor): the app then shows no suggestions (search and invite still work).
--   revoke execute on function public.friend_suggestions(uuid, integer) from authenticated;
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- People you may know: [{ "id": "…", "mutual": 3, "reason": "mutual" | "invite" }, …], best first.
-- expected_user_id: the account the screen belongs to (a phone that just switched accounts gets nothing).
create or replace function public.friend_suggestions(expected_user_id uuid, how_many integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_group text;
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
  ), candidates as (
    select c.person, max(c.mutual) as mutual, bool_or(c.invited) as invited
      from (
        select person, mutual, false as invited from friends_of_friends
        union all
        select person, 0, true from by_invite
      ) c
     group by c.person
  ), picked as (
    select c.person, c.mutual, c.invited, p.created_at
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
     order by c.invited desc, c.mutual desc, p.created_at desc, c.person
     limit least(greatest(coalesce(how_many, 20), 1), 30)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', k.person, 'mutual', k.mutual, 'reason', case when k.invited then 'invite' else 'mutual' end)
           order by k.invited desc, k.mutual desc, k.created_at desc, k.person), '[]'::jsonb)
    into result
    from picked k;
  return result;
end;
$$;
revoke execute on function public.friend_suggestions(uuid, integer) from public, anon;
grant execute on function public.friend_suggestions(uuid, integer) to authenticated;

commit;
