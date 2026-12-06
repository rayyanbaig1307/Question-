-- =====================================================================
-- Hints on Profile views 👀 (the owner, 6 Dec 2026). Safe to run more than once.
--
-- Before: without Peekaboo+ the Profile views screen showed only a number and blank rows.
-- Now: each person who viewed you gives ONE small clue, for example
--     "L•••• viewed you"                    (the first letter of their name)
--     "A friend of Bentley's viewed you"    (someone you are both friends with)
--     "Someone viewed you 3 times 👀"        (how often)
-- The app never gets the viewer's id, username, full name or photo without Peekaboo+ – the clue is worked out here,
-- on the server, and only the clue is sent.
--
-- One clue per viewer, for good: which clue a viewer gives you is decided the first time they view you and saved
-- (private.profile_view_clues). So pulling to refresh, more visits or a new friendship never turn one clue into
-- two – two clues together ("starts with L" + "friend of Bentley") could give the person away.
--
-- * Peekaboo+ members still get the full list, exactly as before.
-- * Nothing is deleted. Existing visits get their clue once, at the bottom of this file.
-- * The App Store app keeps working: it ignores the new "hints" part of the answer and shows the blank rows.
--
-- To switch the hints off again (SQL Editor): run the old my_profile_views() from 20261217000000_plus_insights.sql.
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The saved clue: one row for each (whose profile, who viewed it).
--    kind = 'letter' (first letter of their name), 'friend' (a friend you both have) or 'count' (how often).
-- ---------------------------------------------------------------------
create table if not exists private.profile_view_clues (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('letter', 'friend', 'count')),
  -- For 'friend': the friend you both have, whose name the clue shows. Gone friend = the clue turns plain.
  friend_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (profile_id, viewer_id)
);
create index if not exists profile_view_clues_viewer_idx on private.profile_view_clues (viewer_id);
create index if not exists profile_view_clues_friend_idx on private.profile_view_clues (friend_id) where friend_id is not null;
alter table private.profile_view_clues enable row level security;
revoke all on table private.profile_view_clues from public, anon, authenticated;
grant all on table private.profile_view_clues to service_role;

-- Which clue this viewer would LIKE to give this person: 2 in 5 the first letter, 2 in 5 a friend you both have,
-- 1 in 5 how often. Always the same answer for the same two people.
create or replace function private.profile_view_clue_wish(owner uuid, viewer uuid)
returns text language sql immutable set search_path = '' as $$
  select case (('x' || substr(md5(owner::text || ':' || viewer::text), 1, 8))::bit(32)::bigint % 5)
           when 0 then 'letter' when 1 then 'letter'
           when 2 then 'friend' when 3 then 'friend'
           else 'count'
         end;
$$;
revoke all on function private.profile_view_clue_wish(uuid, uuid) from public, anon, authenticated;

-- Saves the clue for (owner, viewer) if there isn't one yet. A viewer who would like to give "a friend you both
-- have" but has none gives the first letter instead.
create or replace function private.save_profile_view_clue(owner uuid, viewer uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  wish text := private.profile_view_clue_wish(owner, viewer);
  shared uuid;
begin
  if exists (select 1 from private.profile_view_clues c where c.profile_id = owner and c.viewer_id = viewer) then
    return;
  end if;
  if wish = 'friend' then
    -- A friend of both, always the same one for the same two people.
    select f.friend into shared
      from (
        select case when a.requester_id = owner then a.addressee_id else a.requester_id end as friend
          from public.friendships a
         where a.status = 'accepted' and (a.requester_id = owner or a.addressee_id = owner)
      ) f
     where f.friend <> viewer
       and private.are_friends(f.friend, viewer)
       and not private.is_blocked(owner, f.friend)
     order by md5(owner::text || ':' || viewer::text || ':' || f.friend::text)
     limit 1;
    if shared is null then
      wish := 'letter';
    end if;
  end if;
  insert into private.profile_view_clues (profile_id, viewer_id, kind, friend_id)
  values (owner, viewer, wish, shared)
  on conflict (profile_id, viewer_id) do nothing;
end;
$$;
revoke all on function private.save_profile_view_clue(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Opening a profile: the same as before, and the clue is saved with the first visit.
-- ---------------------------------------------------------------------
create or replace function public.record_profile_view(target uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null or target is null or target = me then
    return false;
  end if;
  if not exists (select 1 from public.profiles where id = target)
     or not exists (select 1 from public.profiles where id = me) then
    return false;
  end if;
  if private.is_blocked(me, target) or not private.shows_in_profile_views(me) then
    return false;
  end if;
  -- Two taps at the same moment still make only one visit.
  perform pg_advisory_xact_lock(hashtextextended('profile-view:' || me::text || ':' || target::text, 0));
  if exists (
    select 1 from private.profile_views v
    where v.viewer_id = me and v.profile_id = target and v.viewed_at > now() - interval '1 hour'
  ) then
    return false;
  end if;
  insert into private.profile_views (profile_id, viewer_id) values (target, me);
  -- The one clue this visit gives a person without Peekaboo+ (kept from the first visit on).
  perform private.save_profile_view_clue(target, me);
  -- Visits older than 30 days are never shown, so tidy them away.
  delete from private.profile_views v where v.profile_id = target and v.viewed_at < now() - interval '30 days';
  return true;
end;
$$;
revoke all on function public.record_profile_view(uuid) from public, anon, authenticated;
grant execute on function public.record_profile_view(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Who viewed your profile in the last 30 days.
--    Everyone gets the counts. Peekaboo+ members get the list of people (newest first), as before.
--    Without Peekaboo+: "hints" – one clue for each of the newest 20 viewers, and nothing that says who it is.
--    Left out: people you blocked or who blocked you, and people who turned "Show me in Profile views" off.
-- ---------------------------------------------------------------------
create or replace function public.my_profile_views()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  has_plus boolean;
  people_count integer;
  visit_count integer;
  people jsonb := '[]'::jsonb;
  hints jsonb := '[]'::jsonb;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  has_plus := private.is_plus(me);
  if not private.shows_in_profile_views(me) then
    return jsonb_build_object('sharing', false, 'plus', has_plus, 'people', 0, 'visits', 0, 'viewers', '[]'::jsonb,
                              'hints', '[]'::jsonb);
  end if;

  select count(distinct v.viewer_id)::int, count(*)::int into people_count, visit_count
  from private.profile_views v
  where v.profile_id = me
    and v.viewed_at > now() - interval '30 days'
    and not private.is_blocked(me, v.viewer_id)
    and private.shows_in_profile_views(v.viewer_id);

  if has_plus then
    select coalesce(jsonb_agg(jsonb_build_object('viewer_id', s.viewer_id, 'visits', s.visits, 'last_viewed_at', s.last_at)
                              order by s.last_at desc), '[]'::jsonb)
      into people
    from (
      select v.viewer_id, count(*)::int as visits, max(v.viewed_at) as last_at
      from private.profile_views v
      where v.profile_id = me
        and v.viewed_at > now() - interval '30 days'
        and not private.is_blocked(me, v.viewer_id)
        and private.shows_in_profile_views(v.viewer_id)
      group by v.viewer_id
      order by max(v.viewed_at) desc
      limit 500
    ) s;
  else
    -- One clue each. Only the clue's own piece is sent: the letter, OR the friend's first name, OR the number.
    select coalesce(jsonb_agg(h.hint order by h.last_at desc), '[]'::jsonb)
      into hints
    from (
      select s.last_at,
             jsonb_strip_nulls(jsonb_build_object(
               'kind', case
                         when c.kind = 'letter' and l.letter is not null then 'letter'
                         when c.kind = 'friend' and fr.first_name is not null then 'friend'
                         when c.kind = 'count' and s.visits > 1 then 'count'
                         else 'someone'
                       end,
               'letter', case when c.kind = 'letter' then l.letter end,
               'friend', case when c.kind = 'friend' then fr.first_name end,
               'visits', case when c.kind = 'count' and s.visits > 1 then s.visits end,
               'last_viewed_at', s.last_at)) as hint
      from (
        select v.viewer_id, count(*)::int as visits, max(v.viewed_at) as last_at
        from private.profile_views v
        where v.profile_id = me
          and v.viewed_at > now() - interval '30 days'
          and not private.is_blocked(me, v.viewer_id)
          and private.shows_in_profile_views(v.viewer_id)
        group by v.viewer_id
        order by max(v.viewed_at) desc
        limit 20
      ) s
      left join private.profile_view_clues c on c.profile_id = me and c.viewer_id = s.viewer_id
      left join public.profiles p on p.id = s.viewer_id
      -- The first letter of their name; of their username when the name starts with an emoji or a sign.
      left join lateral (
        select upper(coalesce(substring(btrim(p.display_name) from '^[[:alpha:]]'),
                              substring(p.username from '^[[:alnum:]]'))) as letter
      ) l on true
      -- The friend you both have: only while they are still YOUR friend, and only their first name.
      left join lateral (
        select nullif(left(split_part(btrim(coalesce(nullif(btrim(f.display_name), ''), f.username)), ' ', 1), 20), '') as first_name
          from public.profiles f
         where f.id = c.friend_id
           and private.are_friends(me, f.id)
           and not private.is_blocked(me, f.id)
      ) fr on true
    ) h;
  end if;

  return jsonb_build_object('sharing', true, 'plus', has_plus, 'people', people_count, 'visits', visit_count,
                            'viewers', people, 'hints', hints);
end;
$$;
revoke all on function public.my_profile_views() from public, anon, authenticated;
grant execute on function public.my_profile_views() to authenticated;

-- ---------------------------------------------------------------------
-- 4. Visits from before today get their clue once (only for the last 30 days – older ones are never shown).
-- ---------------------------------------------------------------------
-- backfill:start
select private.save_profile_view_clue(v.profile_id, v.viewer_id)
  from (select distinct profile_id, viewer_id from private.profile_views
         where viewed_at > now() - interval '30 days') v;
-- backfill:end

commit;
