-- =====================================================================
-- The rich list: every week, a board of who GAVE AWAY the most coins.
--
-- How it works, in plain words:
-- * A week runs from Monday 00:00 (UTC) to the next Monday 00:00 (UTC). Then the board starts over.
-- * Your score for a week: for each person you sent coins to that week, the coins you sent them MINUS the
--   coins they sent back to you that week (never below zero), all added up. So two friends passing the same
--   coins back and forth get nothing for it.
-- * Everything is worked out from the coin history (public.coin_ledger). There is no separate "score" number
--   that could drift away from the truth.
-- * Last week's winners wear a crown (number 1) or a top-10 badge (numbers 2-10) for the whole of this week.
-- * A week that is over can never change again, so its final scores are saved once in a small server-only
--   table. That makes the crown and badges cheap to show on profiles and feed rows. The app can't read or
--   write that table. (Deleted accounts fall out of it by themselves.)
--
-- 'school' boards are NOT built yet (the app has no schools) - asking for one is refused.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Finding one week's gifts quickly.
-- ---------------------------------------------------------------------
create index if not exists coin_ledger_gifts_by_time
  on public.coin_ledger (created_at, user_id)
  where kind in ('gift_sent', 'gift_received');

-- ---------------------------------------------------------------------
-- 2. The saved final scores of weeks that are over (server-only).
-- ---------------------------------------------------------------------
-- One row per week that has been saved. (Needed because a week where nobody gave anything has no score rows.)
create table if not exists private.rich_list_weeks (
  -- The Monday 00:00 (UTC) the week started.
  week_start timestamptz primary key,
  saved_at timestamptz not null default now()
);

-- One row per person who gave something that week.
create table if not exists private.rich_list_scores (
  week_start timestamptz not null references private.rich_list_weeks (week_start) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Their score: coins given away that week, after taking off what came straight back.
  given bigint not null check (given > 0),
  -- When (and which history row) their last gift that counted was. Only used to settle ties:
  -- whoever got to the score first is higher.
  last_at timestamptz not null,
  last_id bigint not null,
  primary key (week_start, user_id)
);
-- The board in its order, ready to read from the top.
create index if not exists rich_list_scores_board
  on private.rich_list_scores (week_start, given desc, last_at, last_id, user_id);
create index if not exists rich_list_scores_user_idx on private.rich_list_scores (user_id);

alter table private.rich_list_weeks enable row level security;
alter table private.rich_list_scores enable row level security;
-- (No policies at all: only the server's own functions touch these.)
revoke all on table private.rich_list_weeks, private.rich_list_scores from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Helpers (server-only)
-- ---------------------------------------------------------------------
-- The Monday 00:00 (UTC) that starts this week (0) or an earlier/later week (-1 = last week).
create or replace function private.rich_week_start(week_offset integer default 0)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select (date_trunc('week', now() at time zone 'UTC') + make_interval(days => 7 * week_offset)) at time zone 'UTC';
$$;
revoke all on function private.rich_week_start(integer) from public, anon, authenticated;

-- Everyone's score for the time between two moments, worked out fresh from the coin history.
-- People with a score of 0 are left out.
create or replace function private.rich_scores_live(from_time timestamptz, to_time timestamptz)
returns table (user_id uuid, given bigint, last_at timestamptz, last_id bigint)
language sql stable security definer set search_path = '' as $$
  with pairs as (
    -- One line per giver and per person they dealt with: what the giver sent them, and what came back.
    select l.user_id, l.other_user,
           coalesce(sum(-l.amount::bigint) filter (where l.kind = 'gift_sent'), 0) as sent,
           coalesce(sum(l.amount::bigint) filter (where l.kind = 'gift_received'), 0) as came_back,
           max(l.created_at) filter (where l.kind = 'gift_sent') as last_at,
           max(l.id) filter (where l.kind = 'gift_sent') as last_id
      from public.coin_ledger l
     where l.kind in ('gift_sent', 'gift_received')
       and l.created_at >= from_time and l.created_at < to_time
     group by l.user_id, l.other_user
  ), counted as (
    -- Gifts to an account that was deleted since (no "other person" any more) count in full.
    select p.user_id, p.last_at, p.last_id,
           case when p.other_user is null then p.sent else greatest(p.sent - p.came_back, 0) end as net
      from pairs p
  )
  select c.user_id, sum(c.net)::bigint, max(c.last_at), max(c.last_id)
    from counted c
   where c.net > 0
   group by c.user_id;
$$;
revoke all on function private.rich_scores_live(timestamptz, timestamptz) from public, anon, authenticated;

-- Makes sure the final scores of a week that is over are saved, and says whether they are (true = read the
-- saved scores, false = work them out fresh).
-- * A week is only saved once it has been over for 5 minutes, so a gift made in its very last second has
--   certainly landed in the history first.
-- * Two calls at the very same moment can't both save: the second waits for the first, then sees it is done.
-- * Saving a week also throws away older saved weeks (nobody can look at them any more).
create or replace function private.rich_save_week(week timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  week_end timestamptz := week + interval '7 days';
begin
  if exists (select 1 from private.rich_list_weeks w where w.week_start = week) then
    return true;
  end if;
  if now() < week_end + interval '5 minutes' then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('rich_list:' || extract(epoch from week)::bigint::text, 0));
  if exists (select 1 from private.rich_list_weeks w where w.week_start = week) then
    return true;
  end if;
  delete from private.rich_list_weeks w where w.week_start < week;
  insert into private.rich_list_weeks (week_start) values (week) on conflict do nothing;
  insert into private.rich_list_scores (week_start, user_id, given, last_at, last_id)
  select week, s.user_id, s.given, s.last_at, s.last_id
    from private.rich_scores_live(week, week_end) s
  on conflict do nothing;
  return true;
end;
$$;
revoke all on function private.rich_save_week(timestamptz) from public, anon, authenticated;

-- One week's scores: the saved ones when `saved` is true, otherwise worked out fresh.
create or replace function private.rich_scores(week timestamptz, saved boolean)
returns table (user_id uuid, given bigint, last_at timestamptz, last_id bigint)
language sql stable security definer set search_path = '' as $$
  select s.user_id, s.given, s.last_at, s.last_id
    from private.rich_list_scores s
   where saved and s.week_start = week
  union all
  select l.user_id, l.given, l.last_at, l.last_id
    from private.rich_scores_live(week, week + interval '7 days') l
   where not saved;
$$;
revoke all on function private.rich_scores(timestamptz, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. The board
-- ---------------------------------------------------------------------
-- scope: 'everyone', or 'community' (then `community` says which one, and only its members are ranked).
-- week_offset: 0 = this week so far, -1 = last week's final board.
-- Gives back: { week_start, week_end, top: [ { user_id, rank, given } ... up to 50 ], me: { rank, given } }.
-- People you blocked (or who blocked you) are left out of `top`; everyone else keeps their real rank.
create or replace function public.rich_list(scope text, community uuid default null, week_offset integer default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  week timestamptz;
  saved boolean := false;
  result jsonb;
begin
  if me is null then raise exception 'Please log in again' using errcode = '28000'; end if;
  if scope is null or scope not in ('everyone', 'community') then
    raise exception 'Unknown board' using errcode = '22023';
  end if;
  if week_offset is null or week_offset not in (0, -1) then
    raise exception 'Only this week and last week can be shown' using errcode = '22023';
  end if;
  if scope = 'community' then
    if community is null then raise exception 'Pick a community' using errcode = '22023'; end if;
    -- The same answer for "doesn't exist" and "you were removed from it", so nothing leaks.
    if not exists (select 1 from public.communities c where c.id = community)
       or exists (select 1 from private.community_bans b where b.community_id = community and b.user_id = me) then
      raise exception 'You can''t see this community' using errcode = '42501';
    end if;
  else
    community := null;
  end if;

  week := private.rich_week_start(week_offset);
  if week_offset < 0 then
    saved := private.rich_save_week(week);
  end if;

  with ranked as (
    select s.user_id, s.given,
           row_number() over (order by s.given desc, s.last_at, s.last_id, s.user_id) as rank
      from private.rich_scores(week, saved) s
     where community is null
        or exists (select 1 from public.community_members m
                    where m.community_id = community and m.user_id = s.user_id)
  )
  select jsonb_build_object(
    'week_start', week,
    'week_end', week + interval '7 days',
    'top', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', r.user_id, 'rank', r.rank, 'given', r.given) order by r.rank)
        from ranked r
       where r.rank <= 50
         and (r.user_id = me or not private.is_blocked(me, r.user_id))), '[]'::jsonb),
    'me', jsonb_build_object(
      'rank', (select r.rank from ranked r where r.user_id = me),
      'given', coalesce((select r.given from ranked r where r.user_id = me), 0))
  ) into result;
  return result;
end;
$$;
revoke all on function public.rich_list(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.rich_list(text, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 5. The crown and the top-10 badges
-- ---------------------------------------------------------------------
-- For the people asked about (at most 200; any more are ignored): those who finished in the top 10 of LAST
-- week's 'everyone' board, as [ { user_id, rank, given } ... ]. Rank 1 wears the gold crown, 2-10 the
-- top-10 badge. Everyone else is simply not in the answer.
create or replace function public.rich_badges(people uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  week timestamptz := private.rich_week_start(-1);
  asked uuid[] := people[1:200];
  result jsonb;
begin
  if auth.uid() is null then raise exception 'Please log in again' using errcode = '28000'; end if;
  if asked is null or cardinality(asked) = 0 then return '[]'::jsonb; end if;

  if private.rich_save_week(week) then
    -- The usual case: read the first 10 lines of the saved board.
    with winners as (
      select s.user_id, s.given,
             row_number() over (order by s.given desc, s.last_at, s.last_id, s.user_id) as rank
        from (select t.user_id, t.given, t.last_at, t.last_id
                from private.rich_list_scores t
               where t.week_start = week
               order by t.given desc, t.last_at, t.last_id, t.user_id
               limit 10) s
    )
    select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'rank', w.rank, 'given', w.given) order by w.rank), '[]'::jsonb)
      into result
      from winners w
     where w.user_id = any (asked);
  else
    -- Only in the first minutes of a new week, before last week is saved.
    with winners as (
      select s.user_id, s.given,
             row_number() over (order by s.given desc, s.last_at, s.last_id, s.user_id) as rank
        from private.rich_scores(week, false) s
    )
    select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'rank', w.rank, 'given', w.given) order by w.rank), '[]'::jsonb)
      into result
      from winners w
     where w.rank <= 10 and w.user_id = any (asked);
  end if;
  return result;
end;
$$;
revoke all on function public.rich_badges(uuid[]) from public, anon, authenticated;
grant execute on function public.rich_badges(uuid[]) to authenticated;
