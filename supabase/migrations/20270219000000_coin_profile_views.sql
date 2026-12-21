-- =====================================================================
-- Gold coins 🪙 – "Who viewed you": see the names for a week by paying coins.
--
-- * Before: everyone sees how many people viewed their profile plus small clues; only Glimpse+ members see
--   the names.
-- * Now: someone without Glimpse+ can pay coins (50 to start with) to see the names for 7 days. Both numbers
--   are rows in public.coin_settings – change a row and the app follows.
-- * The server remembers until when the names are unlocked (private.profile_view_unlocks). The app can't
--   read or change that table; it can only ask public.unlock_profile_views() to pay.
-- * A second tap while the names are still unlocked costs nothing. Glimpse+ members are never charged.
-- * "Show me in Profile views" off still hides everything, and such a person can't pay by mistake.
-- * Older versions of the app keep working: nothing they read has changed.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The two numbers.
-- ---------------------------------------------------------------------
insert into public.coin_settings (key, value, note) values
  ('who_viewed_price', 50, 'How many coins it costs to see the names of the people who viewed your profile.'),
  ('who_viewed_days', 7, 'How many days the names stay unlocked after paying.')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 2. Until when each person's names are unlocked. One row for each person who has ever paid.
--    Only the server touches this table.
-- ---------------------------------------------------------------------
create table if not exists private.profile_view_unlocks (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  -- The names show until this moment. In the past = run out.
  unlocked_until timestamptz not null,
  updated_at timestamptz not null default now()
);
alter table private.profile_view_unlocks enable row level security;
revoke all on table private.profile_view_unlocks from public, anon, authenticated;
grant all on table private.profile_view_unlocks to service_role;

-- Until when this person's names are unlocked by coins, or nothing when they never paid or it has run out.
create or replace function private.profile_views_unlocked_until(person uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select u.unlocked_until from private.profile_view_unlocks u
   where u.user_id = person and u.unlocked_until > now();
$$;
revoke all on function private.profile_views_unlocked_until(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Pay coins to see who viewed you.
--    Answers with { "unlocked_until": the end time, "balance": your coins now, "charged": true or false }.
--    * Already unlocked and not run out: costs nothing, answers with the same end time (so a double tap can
--      never charge twice).
--    * Glimpse+ member: costs nothing (they already see the names). "unlocked_until" is then the end of an
--      earlier coin unlock if one is still running, otherwise empty.
--    * "Show me in Profile views" off: stops with "sharing_off" and takes no coins (there would be nobody
--      to see).
--    * Too few coins: stops with "not_enough_coins" and nothing is unlocked.
--    * No profile, or a banned account: stops with "not_allowed".
--    expected_user_id: the account the screen belongs to, so a phone that just switched accounts can't spend
--    the new account's coins by mistake.
-- ---------------------------------------------------------------------
create or replace function public.unlock_profile_views(expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  ends timestamptz;
  price integer;
  days integer;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  -- No profile, or a banned account. The short word 'not_allowed' is turned into plain words by the app.
  if not private.invite_user_ok(me) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if not private.shows_in_profile_views(me) then
    raise exception 'sharing_off' using errcode = 'P0001';
  end if;

  -- One thing at a time for this person's coins. Taken BEFORE looking at the unlock, so two taps at the very
  -- same moment go one after the other: the second one then sees the first one's unlock and pays nothing.
  perform private.coin_lock(me);

  ends := private.profile_views_unlocked_until(me);
  if ends is not null or private.is_plus(me) then
    return jsonb_build_object('unlocked_until', ends, 'balance', private.coin_balance(me), 'charged', false);
  end if;

  price := private.coin_setting('who_viewed_price');
  days := private.coin_setting('who_viewed_days');
  if days < 1 then
    raise exception 'Coin setting "who_viewed_days" must be at least 1' using errcode = 'P0001';
  end if;
  -- A price of 0 means it is free for now: nothing to take.
  if price > 0 then
    perform private.coin_spend(me, price, 'who_viewed', null);
  end if;

  ends := now() + make_interval(days => days);
  insert into private.profile_view_unlocks as u (user_id, unlocked_until, updated_at)
  values (me, ends, now())
  on conflict (user_id) do update set unlocked_until = excluded.unlocked_until, updated_at = excluded.updated_at;

  return jsonb_build_object('unlocked_until', ends, 'balance', private.coin_balance(me), 'charged', price > 0);
end $$;
revoke all on function public.unlock_profile_views(uuid) from public, anon, authenticated;
grant execute on function public.unlock_profile_views(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Who viewed your profile in the last 30 days. The same as before (20270126000000_profile_view_hints.sql),
--    plus the coin unlock:
--    * Everyone gets the counts.
--    * Glimpse+ members AND people with a running coin unlock get the list of people (newest first), no hints.
--    * Everyone else: "hints" – one clue for each of the newest 20 viewers, and nothing that says who it is.
--    * Left out: people you blocked or who blocked you, and people who turned "Show me in Profile views" off.
--    New pieces in the answer (older apps simply don't read them):
--      "unlocked":       true while a coin unlock is running.
--      "unlocked_until": when it ends, or empty.
--      "unlock_price":   what unlocking costs right now, for the button ("See who · 50 coins").
--    "plus" still means Glimpse+ only.
-- ---------------------------------------------------------------------
create or replace function public.my_profile_views()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  has_plus boolean;
  coin_until timestamptz;
  price integer;
  people_count integer;
  visit_count integer;
  people jsonb := '[]'::jsonb;
  hints jsonb := '[]'::jsonb;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  has_plus := private.is_plus(me);
  coin_until := private.profile_views_unlocked_until(me);
  -- Read straight from the table: a missing row leaves the price empty instead of breaking this screen.
  select s.value into price from public.coin_settings s where s.key = 'who_viewed_price';

  if not private.shows_in_profile_views(me) then
    return jsonb_build_object('sharing', false, 'plus', has_plus, 'people', 0, 'visits', 0, 'viewers', '[]'::jsonb,
                              'hints', '[]'::jsonb,
                              'unlocked', coin_until is not null, 'unlocked_until', coin_until, 'unlock_price', price);
  end if;

  select count(distinct v.viewer_id)::int, count(*)::int into people_count, visit_count
  from private.profile_views v
  where v.profile_id = me
    and v.viewed_at > now() - interval '30 days'
    and not private.is_blocked(me, v.viewer_id)
    and private.shows_in_profile_views(v.viewer_id);

  if has_plus or coin_until is not null then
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
                            'viewers', people, 'hints', hints,
                            'unlocked', coin_until is not null, 'unlocked_until', coin_until, 'unlock_price', price);
end;
$$;
revoke all on function public.my_profile_views() from public, anon, authenticated;
grant execute on function public.my_profile_views() to authenticated;
