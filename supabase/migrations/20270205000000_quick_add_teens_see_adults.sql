-- =====================================================================
-- Quick Add: under-18s may also see adults (the owner, 10 Dec 2026: "don't make Quick Adds separate").
-- One way only: an under-18 can be shown adults (friends of friends, invite people and the "new" list), but an
-- adult is never shown an under-18 they aren't linked with. Everything else is the same as
-- 20270204000000_quick_add_teens_back.sql. Undo: run that file again. Safe to run more than once.
-- =====================================================================
begin;
set local lock_timeout = '15s';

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
       -- 10 Dec: under-18s may also be shown adults. Adults are still never shown under-18s.
       and (private.age_group(c.person) = my_group
            or (my_group = 'teen' and private.age_group(c.person) = 'adult'))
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
