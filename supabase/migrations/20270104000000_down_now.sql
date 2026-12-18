-- =====================================================================
-- Down now 🟢 (the owner, 27 Nov 2026). Safe to run more than once.
--
-- Note (18 Dec 2026, the Plans tab): running this file again after 20270214000000_plans_tab.sql is safe. The "Real
-- friends only" rule, the 3-hour "I'm down" (set_down) and the check that allows 3 hours all stay as they are, and
-- nothing from that file goes back (tests/database/plans-tab.test.mjs checks this).
--
-- * One tap tells your friends you're free to hang out right now.
-- * It turns off by itself after 1 hour, or when you tap it off.
-- * Only your friends see it: people you're friends with (an accepted friend request), and nobody who
--   blocked you or who you blocked. Under-18s: friends from an older one-tap add (before 6 Nov, when adding a teen
--   didn't need their OK yet) don't see it either – the same rule as lives (private.live_friends,
--   20261226000000_livestreams.sql, which is live). To give one of those friends back, delete their row in
--   private.live_unconfirmed_friends (that also gives back the teen's lives).
-- * Friends see it on the friend map next to your spot, and in their friends list.
-- * Ghost mode (location sharing off) means you have no spot on the map, so it can't show there. Friends
--   still see it in their friends list.
-- * The server sets the times. The app can't write the table itself – only set_down_now can.
-- * One that has ended is never sent to anyone, even before the hourly tidy-up deletes it.
-- * You can turn it on at most 10 times an hour (turning it off is always fine).
-- * No notifications.
--
-- Emergency off switch (SQL Editor): the app hides Down now when it can't read the table.
--   revoke select on public.down_now from authenticated;
-- To bring it back (running this file again brings it back too):
--   grant select on public.down_now to authenticated;
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. Who is down now
-- ---------------------------------------------------------------------
-- One row per person while it's on. A new row (with a new random id) each time it's turned on, so the
-- live updates for a removed row only ever carry that random id – never who turned it off.
create table if not exists public.down_now (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles (id) on delete cascade,
  started_at timestamptz not null default now(),
  until timestamptz not null,
  -- It never lasts more than 1 hour, whatever is saved.
  constraint down_now_one_hour check (until > started_at and until <= started_at + interval '1 hour')
);
create index if not exists down_now_until_idx on public.down_now (until);
alter table public.down_now enable row level security;

-- App users may only read it (and only what the rule below lets them see). Visitors get nothing.
revoke all on table public.down_now from anon, authenticated;
grant select on table public.down_now to authenticated;

-- Can the logged-in person see `owner`'s Down now? You, or your friends (no block either way) – minus the older
-- one-tap adds an under-18 never said yes to (the same rule as who may watch a live).
create or replace function private.can_see_down_now(owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(owner = auth.uid() or private.live_friends(owner, auth.uid()), false);
$$;
revoke all on function private.can_see_down_now(uuid) from public, anon, authenticated;
grant execute on function private.can_see_down_now(uuid) to authenticated;

-- Never one that has ended.
drop policy if exists "Friends can see who is down now" on public.down_now;
create policy "Friends can see who is down now" on public.down_now for select to authenticated
  using (until > now() and private.can_see_down_now(user_id));
-- No insert, update or delete rules: only set_down_now (below) writes this table.

-- ---------------------------------------------------------------------
-- 2. The 10-an-hour limit (private: nobody can read it through the app)
-- ---------------------------------------------------------------------
create table if not exists private.down_now_turn_ons (
  user_id uuid primary key references auth.users (id) on delete cascade,
  since timestamptz not null default now(),   -- when this hour's count started
  times integer not null default 0            -- how often it was turned on since then
);
revoke all on table private.down_now_turn_ons from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Turn it on or off
-- ---------------------------------------------------------------------
-- turn_on = true: on for 1 hour from now. If it's already on, nothing changes (same end time, nothing new
-- is sent to friends). Returns when it turns off by itself.
-- turn_on = false: off. Always allowed (also for a banned account). Returns nothing (null).
-- expected_user_id: the account the screen belongs to, so a phone that just switched accounts can't
-- change the new account by mistake.
create or replace function public.set_down_now(turn_on boolean, expected_user_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  ends timestamptz;
  used integer;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;

  -- Off: always allowed.
  if not coalesce(turn_on, false) then
    delete from public.down_now d where d.user_id = me;
    return null;
  end if;

  -- No profile, or a banned account.
  if not private.invite_user_ok(me) then
    raise exception 'Down now isn''t available on your account right now.';
  end if;

  -- Already on: keep the same hour. No new row, so nothing is sent to friends and it doesn't count.
  select d.until into ends from public.down_now d where d.user_id = me and d.until > now();
  if ends is not null then
    return ends;
  end if;

  -- Count this turn-on. The count starts again 1 hour after it started.
  insert into private.down_now_turn_ons as t (user_id, since, times) values (me, now(), 1)
  on conflict (user_id) do update
    set since = case when t.since <= now() - interval '1 hour' then now() else t.since end,
        times = case when t.since <= now() - interval '1 hour' then 1 else t.times + 1 end
  returning t.times into used;
  if used > 10 then
    -- (The error also undoes the count above, so it stays at 10.)
    raise exception 'You''ve turned on Down now a lot this hour – try again a bit later.';
  end if;

  -- An old one that ended but wasn't tidied up yet makes way for the new one.
  delete from public.down_now d where d.user_id = me and d.until <= now();
  insert into public.down_now (user_id, started_at, until) values (me, now(), now() + interval '1 hour')
  on conflict (user_id) do nothing
  returning until into ends;
  if ends is null then
    -- Turned on from another phone at the very same moment: use that one.
    select d.until into ends from public.down_now d where d.user_id = me;
  end if;
  return ends;
end;
$$;
revoke execute on function public.set_down_now(boolean, uuid) from public, anon;
grant execute on function public.set_down_now(boolean, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Live updates and the hourly tidy-up
-- ---------------------------------------------------------------------
-- Friends' screens hear about changes live. The table keeps the normal "replica identity", so a removed
-- row only carries its random id.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'down_now') then
      alter publication supabase_realtime add table public.down_now;
    end if;
  end if;
end;
$$;

-- Deletes ended ones and old counts. Only to keep less data: an ended one is never shown anyway.
create or replace function private.down_now_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from public.down_now d where d.until <= now();
  delete from private.down_now_turn_ons t where t.since <= now() - interval '1 hour';
$$;
revoke all on function private.down_now_tidy() from public, anon, authenticated;

-- Every hour, at 23 minutes past (Supabase's built-in pg_cron). Skipped where pg_cron isn't available.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'peekaboo-down-now-tidy';
  perform cron.schedule('peekaboo-down-now-tidy', '23 * * * *', 'select private.down_now_tidy()');
exception when others then
  raise notice 'pg_cron not available here – the Down now tidy-up is not scheduled: %', sqlerrm;
end $$;

commit;
