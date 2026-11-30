-- =====================================================================
-- World map 🌍, part 1: rough area and old spots (the owner, 30 Nov 2026). Safe to run more than once.
--
-- * Rough area: a new choice next to "Hide me on the map" – "Show my exact spot" or "Only my rough area".
--   With rough area on, friends see a soft blob about 2 km wide, not a dot.
-- * THE SERVER makes it rough, before anything is saved: the spot is moved to the middle of a fixed square about
--   2 km wide (step 2 – a fixed grid, not a random wobble, so many updates can never be averaged back to the
--   real spot). With rough area on, the exact spot is never stored and never sent to anyone. The app is not
--   trusted for this: the App Store app, which doesn't know about rough area yet, saves spots the way it always
--   did, and they are made rough here all the same.
-- * Under 18 (and anyone with no birthday saved): always rough area. They can't switch to the exact spot
--   (the owner's choice, 30 Nov). Adults: the exact spot unless they pick rough area.
-- * Old spots: a spot that wasn't updated for 24 hours is no longer shown to friends, and the hourly tidy-up
--   deletes it. The server sets the time itself now (the phone's clock isn't used any more).
-- * Who sees a spot: friends only (an accepted friend request), nobody blocked either way, no banned account
--   (a banned account sees nobody either), and for under-18s not the friends from an older one-tap add – the same
--   rule as lives, Down now and "online" (private.live_friends). Until now the map only checked friends and blocks.
-- * The App Store app keeps working: it still reads and writes public.locations itself. It shows a rough spot as
--   a normal bubble in the middle of its area until it has the update.
-- * It only uses things that are live (private.live_friends, private.is_banned, private.age_group,
--   private.invite_user_ok), so it is safe to run straight after 20270110000000. 20270111000000 is kept for
--   Dare Vote.
--
-- Emergency off switch (SQL Editor): the app hides the rough-area choice when it can't run this. Spots are still
-- made rough for everyone who had it on, and for under-18s.
--   revoke execute on function public.my_location_settings() from authenticated;
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The rough-area choice (only adults who picked one have a row)
-- ---------------------------------------------------------------------
create table if not exists private.location_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  rough_area boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table private.location_settings enable row level security;
revoke all on table private.location_settings from public, anon, authenticated;

-- Is this person's spot made rough? Under 18 or no birthday saved: always. Adults: only if they picked it.
create or replace function private.rough_area_on(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when private.age_group(person) is distinct from 'adult' then true
    else coalesce((select s.rough_area from private.location_settings s where s.user_id = person), false)
  end;
$$;
revoke all on function private.rough_area_on(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Making a spot rough: the middle of its square on a fixed grid
-- ---------------------------------------------------------------------
-- The squares are 0.02 degrees tall (about 2.2 km everywhere). Sideways a degree gets shorter towards the poles,
-- so the squares get more degrees wide there to stay about 2.2 km wide. The same spot always gives the same answer.
create or replace function private.rough_spot(lat double precision, lng double precision,
                                               out rough_lat double precision, out rough_lng double precision)
language plpgsql immutable set search_path = '' as $$
declare
  tall constant double precision := 0.02;
  wide double precision;
begin
  if lat is null or lng is null then
    return;
  end if;
  rough_lat := least(89.99, greatest(-89.99, (floor(lat / tall) + 0.5) * tall));
  -- Near the poles the squares would get endlessly wide: there they stop at 0.5 degrees.
  wide := least(0.5, tall / greatest(cos(radians(rough_lat)), 0.04));
  rough_lng := least(179.99, greatest(-179.99, (floor(lng / wide) + 0.5) * wide));
  rough_lat := round(rough_lat::numeric, 5)::double precision;
  rough_lng := round(rough_lng::numeric, 5)::double precision;
end;
$$;
revoke all on function private.rough_spot(double precision, double precision) from public, anon, authenticated;

-- "rough": this spot is the middle of a rough area, so the app draws a blob instead of a dot.
alter table public.locations add column if not exists rough boolean not null default false;

-- Every spot goes through here before it is saved, whoever saves it (the app writes this table itself).
create or replace function private.prepare_location()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  spot record;
begin
  -- The server's own time. (The tidy-ups in this file keep the old time: they only make an old spot rough.)
  if coalesce(current_setting('peekaboo.keep_location_time', true), '') <> '1' then
    new.updated_at := now();
  end if;
  -- A spot that isn't on Earth is left as it is, so the table's own checks refuse it.
  if new.latitude is null or new.longitude is null
     or new.latitude not between -90 and 90 or new.longitude not between -180 and 180 then
    return new;
  end if;
  if private.rough_area_on(new.user_id) then
    select * into spot from private.rough_spot(new.latitude, new.longitude);
    new.latitude := spot.rough_lat;
    new.longitude := spot.rough_lng;
    new.rough := true;
  else
    new.rough := false;
  end if;
  return new;
end;
$$;
revoke all on function private.prepare_location() from public, anon, authenticated;
drop trigger if exists locations_prepare on public.locations;
create trigger locations_prepare before insert or update on public.locations
  for each row execute function private.prepare_location();

-- Spots saved before today, of people who are on rough area (under-18s): made rough now, keeping their time.
do $$
begin
  perform set_config('peekaboo.keep_location_time', '1', true);
  update public.locations l set latitude = l.latitude
   where not l.rough and private.rough_area_on(l.user_id);
  perform set_config('peekaboo.keep_location_time', '', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Who sees a spot, and for how long
-- ---------------------------------------------------------------------
-- You always see your own. Friends see it for 24 hours after its last update, while you share.
-- (One function for the whole rule, because the app's own role may not run private.live_friends itself.)
create or replace function private.can_see_location(owner uuid, updated timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    owner = auth.uid()
    or (
      updated > now() - interval '24 hours'
      and private.is_sharing_location(owner)
      and private.live_friends(owner, auth.uid())
      and not private.is_banned(owner)
      and not private.is_banned(auth.uid())
    ), false);
$$;
revoke all on function private.can_see_location(uuid, timestamptz) from public, anon, authenticated;
grant execute on function private.can_see_location(uuid, timestamptz) to authenticated;

drop policy if exists "Friends can see your location only while you share it" on public.locations;
create policy "Friends can see your location only while you share it"
  on public.locations for select to authenticated
  using (private.can_see_location(user_id, updated_at));

-- ---------------------------------------------------------------------
-- 4. Reading and changing the choice
-- ---------------------------------------------------------------------
-- rough_area: is your spot made rough. can_choose: may you switch (false for under-18s: always rough).
create or replace function public.my_location_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  return jsonb_build_object(
    'rough_area', private.rough_area_on(me),
    'can_choose', private.age_group(me) is not distinct from 'adult');
end;
$$;
revoke execute on function public.my_location_settings() from public, anon;
grant execute on function public.my_location_settings() to authenticated;

-- rough = true: only your rough area from now on. The spot that is saved right now is made rough straight away,
-- so the exact one is gone. rough = false: your exact spot again – the saved (rough) spot is deleted, and the app
-- saves your real one the next moment. Gives back what is on now.
-- expected_user_id: the account the screen belongs to (a phone that just switched accounts changes nothing).
create or replace function public.set_rough_area(rough boolean, expected_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  wanted boolean := coalesce(rough, true);
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if not exists (select 1 from public.profiles p where p.id = me) then
    raise exception 'Please log in again';
  end if;
  if not wanted and private.age_group(me) is distinct from 'adult' then
    raise exception 'If you''re under 18, friends only ever see your rough area.' using errcode = '23514', hint = 'rough_only';
  end if;

  insert into private.location_settings as s (user_id, rough_area, updated_at) values (me, wanted, now())
  on conflict (user_id) do update set rough_area = excluded.rough_area, updated_at = now();

  if wanted then
    perform set_config('peekaboo.keep_location_time', '1', true);
    update public.locations l set latitude = l.latitude where l.user_id = me;
    perform set_config('peekaboo.keep_location_time', '', true);
  else
    delete from public.locations l where l.user_id = me and l.rough;
  end if;
  return private.rough_area_on(me);
end;
$$;
revoke execute on function public.set_rough_area(boolean, uuid) from public, anon;
grant execute on function public.set_rough_area(boolean, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. The hourly tidy-up
-- ---------------------------------------------------------------------
-- Spots nobody is shown any more (not updated for 24 hours) are deleted. Opening the app saves a new one.
create or replace function private.world_map_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from public.locations l where l.updated_at <= now() - interval '24 hours';
$$;
revoke all on function private.world_map_tidy() from public, anon, authenticated;

-- Every hour, at 11 minutes past (Supabase's built-in pg_cron). Skipped where pg_cron isn't available.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'peekaboo-world-map-tidy';
  perform cron.schedule('peekaboo-world-map-tidy', '11 * * * *', 'select private.world_map_tidy()');
exception when others then
  raise notice 'pg_cron not available here – the world map tidy-up is not scheduled: %', sqlerrm;
end $$;

commit;
