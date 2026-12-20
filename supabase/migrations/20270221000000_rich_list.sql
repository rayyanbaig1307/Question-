-- =====================================================================
-- The rich list: every week, a board of who GAVE AWAY the most coins.
--
-- How it works, in plain words:
-- * A week runs from Monday 00:00 (UTC) to the next Monday 00:00 (UTC). Then the board starts over.
-- * Your score for a week: all the coins you SENT that week, MINUS the coins other people had sent YOU
--   before your last gift of that week (counting from 7 days before the week started). Never below zero.
--   In other words: coins that were handed to you and that you then passed on are not "giving". Only coins
--   you got some other way (bought them) and then gave away make a score.
--
--   What this stops:
--   - Counting the same coins again and again. Two friends sending 100 coins back and forth ten times, or a
--     ring of three or more (A to B to C and back to A) going round ten times, score 100 in all – for the
--     one the coins started with – not 1,000 or 3,000. Nobody can score more than the coins that exist.
--   - Sending on Sunday and getting the coins back on Monday to score with them again the next week.
--   - Knocking the leader off: coins a rival sends TO the leader after the leader's last gift change nothing.
--
--   What this does NOT stop (for the owner to know):
--   - Coins that come back to you AFTER your last gift of the week. Your score stays, although you hold the
--     coins again. So two friends who planned it can put one of them on the board with coins that are handed
--     straight back. The board can't tell that from a real thank-you gift. It is never more than the coins
--     they really bought, and it does not work again the week after (see the next point).
--   - Coins that come back to you MORE than a week before the next week starts are no longer taken off. So
--     the same coins can score again about every second week. (Each time only one account scores.)
--   - If the leader is sent coins and then gives AGAIN in the same week, the coins that came in before that
--     gift do come off. So the leader's score drops until they have given those coins away too (or sent them
--     back) – and if that happens just before Monday and they don't, it stays lower for that week.
--     Whoever does this has to be the leader's friend (they follow each other) and really loses the coins.
-- * Coins from test purchases can't be sent at all (20270218000000_coin_gifts.sql), so they never count.
-- * Who you see: banned accounts are never on a board, and neither are people you blocked or who blocked
--   you. Someone whose coins are below zero (they got their money back from Apple after giving the coins
--   away) is not on any board and wears no crown, for as long as they are below zero.
--   On the 'everyone' board you only see people in your own age group (under 18 / 18 and over), your
--   friends, and yourself. Someone whose birthday was ever changed across 18 sees only friends and
--   themselves there, and is shown only to friends (the same rule as Quick Add). The places are numbered
--   1, 2, 3 … among the people YOU see. A community board shows all of its members (a community is one
--   space for all ages).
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
  -- Their score: coins sent that week, after taking off the coins they had been sent before their last gift.
  given bigint not null check (given > 0),
  -- When (and which history row) the last gift they sent that week was. Only used to settle ties:
  -- whoever finished giving first is higher.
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

-- Everyone's score for the time between two moments (one week), worked out fresh from the coin history.
-- Score = coins sent in that time MINUS coins received as gifts BEFORE the person's last gift of that time
-- (looking back to 7 days before its start). People with a score of 0 or less are left out.
-- * "Before" goes by the order the rows were written to the history (their id), not by the clock, so two
--   gifts in the same second are still in the right order.
-- * Coins that arrive after someone's last gift are NOT taken off. That is what stops a rival from wiping
--   the leader's score by sending them coins. If the person gives again, those coins count as "came in
--   before" from then on, so passing them on scores nothing.
-- * It doesn't matter who the coins went to or came from, or whether that account still exists: a gift whose
--   other person was deleted is taken off in just the same way.
create or replace function private.rich_scores_live(from_time timestamptz, to_time timestamptz)
returns table (user_id uuid, given bigint, last_at timestamptz, last_id bigint)
language sql stable security definer set search_path = '' as $$
  with sent as (
    select l.user_id,
           sum(-l.amount::bigint) as coins,
           max(l.created_at) as last_at,
           max(l.id) as last_id
      from public.coin_ledger l
     where l.kind = 'gift_sent'
       and l.created_at >= from_time and l.created_at < to_time
     group by l.user_id
  ), scored as (
    select s.user_id, s.last_at, s.last_id,
           s.coins - coalesce((
             select sum(l.amount::bigint)
               from public.coin_ledger l
              where l.user_id = s.user_id
                and l.kind = 'gift_received'
                and l.created_at >= from_time - interval '7 days' and l.created_at < to_time
                -- Only what came in before this person's last gift of the week.
                and l.id < s.last_id), 0) as given
      from sent s
  )
  select c.user_id, c.given::bigint, c.last_at, c.last_id
    from scored c
   where c.given > 0;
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
-- Never on a board: banned accounts, people you blocked or who blocked you, and anyone whose coins are below
-- zero right now (a refund took back coins they had already given away). All three are checked each time the
-- board is read, so a ban or a refund that comes later still takes someone off a saved week.
-- 'everyone': you only see people in your own age group, your friends and yourself. (Someone with no birthday
-- saved sees only their friends and themselves, and is shown only to their friends. The same goes for someone
-- whose birthday was ever changed across 18, either way – private.birthday_changes, like Quick Add: a
-- birthday is only what someone typed, so changing it must not open the other age group's board.)
-- 'community': all of its members, whatever their age. A member's score is the same number as on the
-- 'everyone' board (ALL the coins they sent and were sent, not only to and from other members). Counting
-- only gifts between members would open the ring trick again: pass the coins round through one account
-- outside the community and they would never be taken off.
-- The places (rank) are numbered among the people you see, so there are no gaps. `me` is your own place on
-- that same board.
create or replace function public.rich_list(scope text, community uuid default null, week_offset integer default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_age text;
  -- Your birthday was changed across 18 at some point (either way): no strangers for you.
  me_crossed boolean;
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
  -- 'adult', 'teen', or empty when no birthday is saved (the same helper Quick Add and Boosts use).
  my_age := private.age_group(me);
  me_crossed := exists (select 1 from private.birthday_changes b where b.user_id = me and b.was_adult <> b.is_adult);

  with seen as (
    -- The people this person may see on this board.
    select s.user_id, s.given, s.last_at, s.last_id
      from private.rich_scores(week, saved) s
     where not private.is_banned(s.user_id)
       -- Below zero = a refund took back coins that were already given away. (Also hides you from yourself.)
       and private.coin_balance(s.user_id) >= 0
       and (s.user_id = me or not private.is_blocked(me, s.user_id))
       and case
             when community is not null then
               exists (select 1 from public.community_members m
                        where m.community_id = community and m.user_id = s.user_id)
             else
               s.user_id = me
               or private.are_friends(me, s.user_id)
               -- Strangers: only your own age group, and never across a birthday that was changed over 18.
               or (not me_crossed
                   and coalesce(private.age_group(s.user_id) = my_age, false)
                   and not exists (
                     select 1 from private.birthday_changes b
                      where b.user_id = s.user_id and b.was_adult <> b.is_adult))
           end
  ), ranked as (
    select s.user_id, s.given,
           row_number() over (order by s.given desc, s.last_at, s.last_id, s.user_id) as rank
      from seen s
  )
  select jsonb_build_object(
    'week_start', week,
    'week_end', week + interval '7 days',
    'top', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', r.user_id, 'rank', r.rank, 'given', r.given) order by r.rank)
        from ranked r
       where r.rank <= 50), '[]'::jsonb),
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
-- week across all of Glimpse, as [ { user_id, rank, given } ... ]. Rank 1 wears the gold crown, 2-10 the
-- top-10 badge. Everyone else is simply not in the answer.
-- * A banned account never wears one: it is taken out first, and the people below it move up a place.
--   The same for an account whose coins are below zero right now (a refund after giving the coins away).
-- * The crown is the same for everyone who looks (it is not worked out per age group like the board), so it
--   shows on any profile you can open. People you blocked, or who blocked you, are left out of YOUR answer.
create or replace function public.rich_badges(people uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  week timestamptz := private.rich_week_start(-1);
  asked uuid[] := people[1:200];
  result jsonb;
begin
  if me is null then raise exception 'Please log in again' using errcode = '28000'; end if;
  if asked is null or cardinality(asked) = 0 then return '[]'::jsonb; end if;

  if private.rich_save_week(week) then
    -- The usual case: read the first 10 lines of the saved board (skipping banned and below-zero accounts).
    with winners as (
      select s.user_id, s.given,
             row_number() over (order by s.given desc, s.last_at, s.last_id, s.user_id) as rank
        from (select t.user_id, t.given, t.last_at, t.last_id
                from private.rich_list_scores t
               where t.week_start = week
                 and not private.is_banned(t.user_id)
                 and private.coin_balance(t.user_id) >= 0
               order by t.given desc, t.last_at, t.last_id, t.user_id
               limit 10) s
    )
    select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'rank', w.rank, 'given', w.given) order by w.rank), '[]'::jsonb)
      into result
      from winners w
     where w.user_id = any (asked)
       and (w.user_id = me or not private.is_blocked(me, w.user_id));
  else
    -- Only in the first minutes of a new week, before last week is saved.
    with winners as (
      select s.user_id, s.given,
             row_number() over (order by s.given desc, s.last_at, s.last_id, s.user_id) as rank
        from private.rich_scores(week, false) s
       where not private.is_banned(s.user_id)
         and private.coin_balance(s.user_id) >= 0
    )
    select coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'rank', w.rank, 'given', w.given) order by w.rank), '[]'::jsonb)
      into result
      from winners w
     where w.rank <= 10 and w.user_id = any (asked)
       and (w.user_id = me or not private.is_blocked(me, w.user_id));
  end if;
  return result;
end;
$$;
revoke all on function public.rich_badges(uuid[]) from public, anon, authenticated;
grant execute on function public.rich_badges(uuid[]) to authenticated;
