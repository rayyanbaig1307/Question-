-- =====================================================================
-- Quick Add shows the people who just joined 🔄 (1 Jan 2027, the owner: "make sure it's rotating new users on the
-- quick add so people can see new users that are joining").
--
-- Before: people you may know came first (up to 100 of them), then new people, always the very newest first - so
-- with enough friends of friends you never saw anyone new, and everybody saw the same newest few.
-- Now: every third place is a new person. New people who joined in the last 14 days come first, in a shuffle
-- that is different for each person looking and changes every 6 hours - and at once when you pull down to refresh
-- (public.shuffle_quick_add).
-- Who may be shown to whom is unchanged (same age rules, blocks, bans, nobody you already follow or asked).
-- Re-running an older quick add file puts the old order back - run this file again right after.
-- =====================================================================
begin;

-- Pull down to refresh = a new shuffle. Each person has a number that goes up by one every time they refresh
-- Quick Add; the shuffle of new people uses it, so a refresh brings other people to the top.
create table if not exists private.quick_add_turns (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  turn integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table private.quick_add_turns enable row level security;
revoke all on table private.quick_add_turns from public, anon, authenticated;

create or replace function public.shuffle_quick_add(expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Please log in again'; end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  insert into private.quick_add_turns (user_id, turn) values (me, 1)
    on conflict (user_id) do update set turn = (private.quick_add_turns.turn + 1) % 1000000, updated_at = now();
end;
$$;
revoke execute on function public.shuffle_quick_add(uuid) from public, anon;
grant execute on function public.shuffle_quick_add(uuid) to authenticated;

create or replace function public.friend_suggestions(expected_user_id uuid, how_many integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_group text;
  wanted integer;
  -- Your birthday was changed across 18 at some point (either way): no strangers for you.
  me_crossed boolean;
  result jsonb;
  -- How many times you refreshed Quick Add (see shuffle_quick_add).
  my_turn integer;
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
  select t.turn into my_turn from private.quick_add_turns t where t.user_id = me;
  my_turn := coalesce(my_turn, 0);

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
  ), lined_up as (
    -- People you may know (invite, then friends in common) keep their order. New people: the ones who joined in
    -- the last 14 days first, and inside that a shuffle that is different for every person looking and changes
    -- every 6 hours - so everybody who just joined gets seen by someone, not only the very newest few.
    select k.*,
           row_number() over (
             partition by (k.tier = 2)
             order by k.tier,
                      k.mutual desc,
                      case when k.tier = 2 then (k.created_at < now() - interval '14 days') end,
                      case when k.tier = 2 then md5(k.person::text || me::text || floor(extract(epoch from now()) / 21600)::text || ':' || my_turn::text) end,
                      k.created_at desc,
                      k.person) as spot
      from picked k
  ), mixed as (
    -- Mixed together: two people you may know, then one new person, and so on (places 3, 6, 9 ... are new
    -- people). When one kind runs out the other simply carries on.
    select l.*, case when l.tier = 2 then l.spot * 3 else l.spot + (l.spot - 1) / 2 end as place
      from lined_up l
  ), shown as (
    select * from mixed m order by m.place, m.tier, m.person limit wanted
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', k.person, 'mutual', k.mutual,
           'reason', case k.tier when 0 then 'invite' when 1 then 'mutual' else 'new' end)
           order by k.place, k.tier, k.person), '[]'::jsonb)
    into result
    from shown k;
  return result;
end;
$$;
revoke execute on function public.friend_suggestions(uuid, integer) from public, anon;
grant execute on function public.friend_suggestions(uuid, integer) to authenticated;

commit;
