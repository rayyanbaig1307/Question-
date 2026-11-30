-- =====================================================================
-- World map 🌍, part 2: check-ins 📍, My map and the friends ranking 🏆 (the owner, 30 Nov 2026).
-- Safe to run more than once. Run 20270112000000_world_map.sql first (it has private.rough_spot and
-- private.rough_area_on).
--
-- * A check-in is one photo with a spot: a place name and/or an area ("Milton"). Friends see it for 24 hours, in a
--   list and (if you're on the map) on the map. After 24 hours it's gone: nobody is shown it any more, the hourly
--   tidy-up deletes the row, and the daily cleanup deletes the photo file.
-- * Who sees it: your friends, or only your Close friends if you pick that. Never: someone blocked (either way),
--   a banned account, or – for under-18s – friends from an older one-tap add (private.live_friends, the same rule
--   as lives, Down now and the friend map).
-- * Where it shows on the map: THE SERVER decides. The exact spot only for an adult who shares their exact spot
--   and picked a place. Everyone else gets the middle of their rough area (private.rough_spot). Hidden from the
--   map: no spot is saved at all, and friends only see it in the list.
-- * Under 18 (or no birthday saved): never a place name, only the area. The server drops a place name they send.
-- * Place names: never a street address, and never a school, daycare, playground or hospital – the server drops
--   those names too (the check-in is still posted, with just the area). Slurs are refused (the word filter).
-- * 10 check-ins a day. A deleted one still counts for the limit.
-- * My map: how many check-ins this week, how many places (cities) you ever checked in from, and your place in
--   the friends ranking. For that the server keeps a small note per check-in (who, when, which city – no photo, no
--   spot) for 8 days, and the list of your cities until you clear it or delete your account.
-- * The ranking: you and your friends only, by check-ins since Monday (Toronto time). Only people who are on the
--   map are in it, and only check-ins shared with all friends count (a Close-friends one never shows in a number).
-- * Nobody can read or write the tables through the app – only the functions below can.
-- * Photos live in their own private store ("check-ins"). Only you and the people who may see the check-in can
--   get a link to its photo.
--
-- Emergency off switch (SQL Editor): the app hides check-ins, My map and the ranking when it can't run this.
--   revoke execute on function public.check_ins_feed() from authenticated;
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The check-ins
-- ---------------------------------------------------------------------
create table if not exists public.check_ins (
  id uuid primary key,                                   -- chosen by the phone, so a send that is tried twice stays one
  user_id uuid not null references public.profiles (id) on delete cascade,
  photo_path text not null,
  place_name text,
  area_name text not null,
  city text,
  latitude double precision,                             -- no spot at all = only in the list
  longitude double precision,
  rough boolean not null default true,
  audience text not null default 'friends',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  held_until timestamptz,                                -- reported: kept (hidden) for the review
  constraint check_ins_audience check (audience in ('friends', 'close_friends')),
  constraint check_ins_one_day check (expires_at > created_at and expires_at <= created_at + interval '24 hours'),
  constraint check_ins_own_photo check (split_part(photo_path, '/', 1) = user_id::text),
  constraint check_ins_names check (
    char_length(area_name) between 1 and 60
    and (place_name is null or char_length(place_name) between 1 and 60)
    and (city is null or char_length(city) between 1 and 60)),
  constraint check_ins_spot check (
    (latitude is null and longitude is null)
    or (latitude between -90 and 90 and longitude between -180 and 180))
);
create index if not exists check_ins_user_idx on public.check_ins (user_id, created_at desc);
create unique index if not exists check_ins_photo_idx on public.check_ins (photo_path);
alter table public.check_ins enable row level security;
revoke all on table public.check_ins from public, anon, authenticated;

create table if not exists public.check_in_reactions (
  check_in_id uuid not null references public.check_ins (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null check (emoji in ('❤️', '😂', '🔥', '😮', '😢', '👍')),
  created_at timestamptz not null default now(),
  primary key (check_in_id, user_id)
);
alter table public.check_in_reactions enable row level security;
revoke all on table public.check_in_reactions from public, anon, authenticated;

-- One note per check-in, for the daily limit, "this week" and the ranking. No photo and no spot. Kept 8 days.
create table if not exists private.check_in_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  check_in_id uuid,
  at timestamptz not null default now(),
  audience text not null default 'friends',
  counts boolean not null default true                   -- false once the check-in was deleted by its owner
);
create index if not exists check_in_log_user_idx on private.check_in_log (user_id, at);
alter table private.check_in_log enable row level security;
revoke all on table private.check_in_log from public, anon, authenticated;

-- The cities you ever checked in from (only the names). Kept until you clear them or delete your account.
create table if not exists private.check_in_places (
  user_id uuid not null references public.profiles (id) on delete cascade,
  city text not null,
  first_at timestamptz not null default now(),
  primary key (user_id, city)
);
alter table private.check_in_places enable row level security;
revoke all on table private.check_in_places from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. The rules
-- ---------------------------------------------------------------------
-- May the logged-in person see this check-in? You see your own. Others: only while it's up, and only the friends
-- it was shared with.
create or replace function private.can_see_check_in(poster uuid, shared_with text, ends timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    ends > now()
    and (
      poster = auth.uid()
      or (
        private.live_friends(poster, auth.uid())
        and not private.is_banned(poster)
        and not private.is_banned(auth.uid())
        and (shared_with = 'friends'
             or exists (select 1 from public.close_friends c where c.owner = poster and c.friend = auth.uid()))
      )
    ), false);
$$;
revoke all on function private.can_see_check_in(uuid, text, timestamptz) from public, anon, authenticated;

-- May this name be shown as a place? Not a street address, and not a school, daycare, playground or hospital.
create or replace function private.check_in_place_ok(place text)
returns boolean language sql immutable set search_path = '' as $$
  select place is not null
     and btrim(place) <> ''
     -- A street address: starts with a house number, or has "12 Main St" in it.
     and place !~ '^[[:space:]]*[0-9#]'
     and lower(place) !~ '[0-9]+[[:space:]]+[^[:space:]]+([[:space:]]+[^[:space:]]+)?[[:space:]]+(st|street|ave|avenue|av|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|cres|crescent|way|pl|place|pkwy|parkway|hwy|highway|rue|chemin)([^a-z]|$)'
     and lower(place) !~ '(^|[^a-z])(apt|apartment|unit|suite)[[:space:]]*#?[[:space:]]*[0-9]'
     -- Places for children, and places where people are unwell.
     and lower(place) !~ '(^|[^a-zà-ÿ])(school|schools|elementary|kindergarten|preschool|pre-school|daycare|day care|childcare|child care|nursery|playground|play ground|hospital|clinic|medical|emergency|hospice|shelter|école|ecole|garderie|hôpital|hopital|clinique)([^a-zà-ÿ]|$)';
$$;
revoke all on function private.check_in_place_ok(text) from public, anon, authenticated;

-- Tidies a name: one line, single spaces, no spaces at the ends. Empty gives nothing (null).
create or replace function private.check_in_tidy(words text)
returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(coalesce(words, ''), '[[:space:]]+', ' ', 'g')), '');
$$;
revoke all on function private.check_in_tidy(text) from public, anon, authenticated;

-- Monday 00:00 in Toronto: when this week's count started.
create or replace function private.check_in_week_start()
returns timestamptz language sql stable set search_path = '' as $$
  select date_trunc('week', now() at time zone 'America/Toronto') at time zone 'America/Toronto';
$$;
revoke all on function private.check_in_week_start() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. The photos: their own private store
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('check-ins', 'check-ins', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- May the logged-in person get this photo? Their own files, or the photo of a check-in they may see.
create or replace function private.can_read_check_in_photo(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    auth.uid() is not null
    and (
      split_part(object_name, '/', 1) = auth.uid()::text
      or exists (select 1 from public.check_ins c
                  where c.photo_path = object_name
                    and private.can_see_check_in(c.user_id, c.audience, c.expires_at))
    ), false);
$$;
revoke all on function private.can_read_check_in_photo(text) from public, anon, authenticated;
grant execute on function private.can_read_check_in_photo(text) to authenticated;

drop policy if exists "You can upload your check-in photos" on storage.objects;
create policy "You can upload your check-in photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'check-ins' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Check-in photos are for the people who may see the check-in" on storage.objects;
create policy "Check-in photos are for the people who may see the check-in" on storage.objects for select to authenticated
  using (bucket_id = 'check-ins' and private.can_read_check_in_photo(name));
-- No update or delete rule: the daily cleanup deletes the files (cleanup-media, step 8 below).

-- ---------------------------------------------------------------------
-- 4. Posting a check-in
-- ---------------------------------------------------------------------
-- check_in: the id the phone chose (the same id again gives the same check-in back – nothing is posted twice).
-- photo: the file's name in the "check-ins" store (already uploaded, in your own folder).
-- spot_place: a place name, or nothing for "Just the area". spot_area: the area shown ("Milton").
-- spot_city: the city, for My map.
-- lat/lng: where the phone is. They are only kept the way the rules at the top say.
-- Gives the saved check-in back (what was really saved – a dropped place name comes back as nothing).
create or replace function public.post_check_in(
  check_in uuid, photo text, spot_place text, spot_area text, spot_city text,
  lat double precision, lng double precision, shared_with text, expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  earlier public.check_ins;
  made public.check_ins;
  clean_place text := private.check_in_tidy(spot_place);
  clean_area text := private.check_in_tidy(spot_area);
  clean_city text := private.check_in_tidy(spot_city);
  adult boolean;
  sharing boolean;
  spot record;
  spot_lat double precision;
  spot_lng double precision;
  spot_rough boolean := true;
  used integer;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if check_in is null or photo is null then
    raise exception 'Something went wrong – please try again.';
  end if;
  -- No profile, or a banned account.
  if not private.invite_user_ok(me) then
    raise exception 'Check-ins aren''t available on your account right now.';
  end if;

  -- One check-in at a time for each person (two phones at once, or a retry while the first is still going).
  perform pg_advisory_xact_lock(hashtextextended('check_in:' || me::text, 0));

  -- Posted already (the answer got lost on the way back): the same check-in again.
  select * into earlier from public.check_ins c where c.id = check_in;
  if found then
    if earlier.user_id = me then
      return private.check_in_json(earlier, me);
    end if;
    raise exception 'Something went wrong – please try again.';
  end if;

  -- The photo: in your own folder, and really uploaded.
  if split_part(photo, '/', 1) <> me::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'check-ins' and o.name = photo) then
    raise exception 'The photo didn''t upload – please try again.';
  end if;
  if shared_with is null or shared_with not in ('friends', 'close_friends') then
    raise exception 'Pick who can see it: friends or close friends.';
  end if;

  -- The names. Very long text is refused before it is looked at.
  if char_length(coalesce(spot_place, '')) > 200 or char_length(coalesce(spot_area, '')) > 200 or char_length(coalesce(spot_city, '')) > 200 then
    raise exception 'That place name is too long.';
  end if;
  if clean_area is null or char_length(clean_area) > 60 then
    raise exception 'Pick an area for your check-in.';
  end if;
  if clean_city is not null and char_length(clean_city) > 60 then
    clean_city := null;
  end if;
  adult := private.age_group(me) is not distinct from 'adult';
  -- Under 18: only the area. Anyone: no address, school, daycare, playground or hospital, and nothing too long.
  if not adult or clean_place is null or char_length(clean_place) > 60 or not private.check_in_place_ok(clean_place) then
    clean_place := null;
  end if;
  -- The word filter, the same as other words other people see: slurs aren't allowed.
  if private.blocked_word(clean_area, 'content') is not null
     or (clean_place is not null and private.blocked_word(clean_place, 'content') is not null)
     or (clean_city is not null and private.blocked_word(clean_city, 'content') is not null) then
    raise exception '%', private.word_filter_message('content') using errcode = 'check_violation';
  end if;

  -- 10 a day (the last 24 hours). A deleted check-in still counts.
  select count(*) into used from private.check_in_log l where l.user_id = me and l.at > now() - interval '24 hours';
  if used >= 10 then
    raise exception 'You''ve checked in 10 times today – try again tomorrow. 🙏' using errcode = '23514', hint = 'check_in_limit';
  end if;

  -- Where it shows on the map. Hidden from the map: nowhere. The exact spot only for an adult who shares their
  -- exact spot and picked a place. Everyone else: the middle of their rough area.
  sharing := private.is_sharing_location(me);
  if sharing and lat is not null and lng is not null and lat between -90 and 90 and lng between -180 and 180 then
    if adult and clean_place is not null and not private.rough_area_on(me) then
      spot_lat := round(lat::numeric, 5)::double precision;
      spot_lng := round(lng::numeric, 5)::double precision;
      spot_rough := false;
    else
      select * into spot from private.rough_spot(lat, lng);
      spot_lat := spot.rough_lat;
      spot_lng := spot.rough_lng;
    end if;
  end if;

  insert into public.check_ins (id, user_id, photo_path, place_name, area_name, city, latitude, longitude, rough, audience, created_at, expires_at)
  values (check_in, me, photo, clean_place, clean_area, clean_city, spot_lat, spot_lng, spot_rough, shared_with, now(), now() + interval '24 hours')
  on conflict (id) do nothing
  returning * into made;
  if made.id is null then
    raise exception 'Something went wrong – please try again.';
  end if;
  insert into private.check_in_log (user_id, check_in_id, at, audience) values (me, made.id, now(), shared_with);
  if clean_city is not null then
    insert into private.check_in_places (user_id, city) values (me, clean_city) on conflict (user_id, city) do nothing;
  end if;
  return private.check_in_json(made, me);
end;
$$;

-- One check-in the way the app gets it. Only for a check-in the viewer may see (the callers check that).
-- The spot is left out while its owner is hidden from the map. Who reacted is only told to the owner.
create or replace function private.check_in_json(c public.check_ins, viewer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id,
    'user_id', c.user_id,
    'photo_path', c.photo_path,
    'place_name', c.place_name,
    'area_name', c.area_name,
    'latitude', case when private.is_sharing_location(c.user_id) then c.latitude end,
    'longitude', case when private.is_sharing_location(c.user_id) then c.longitude end,
    'rough', c.rough,
    'audience', case when c.user_id = viewer then c.audience end,
    'created_at', c.created_at,
    'expires_at', c.expires_at,
    'mine', c.user_id = viewer,
    'username', p.username,
    'display_name', p.display_name,
    'avatar_path', p.avatar_path,
    'my_reaction', (select r.emoji from public.check_in_reactions r where r.check_in_id = c.id and r.user_id = viewer),
    'reactions', case when c.user_id = viewer then coalesce((
        select jsonb_agg(jsonb_build_object('user_id', r.user_id, 'emoji', r.emoji, 'name', coalesce(rp.display_name, rp.username)) order by r.created_at)
          from public.check_in_reactions r
          join public.profiles rp on rp.id = r.user_id
         where r.check_in_id = c.id and not private.is_blocked(r.user_id, viewer)), '[]'::jsonb) end)
    from public.profiles p where p.id = c.user_id;
$$;
revoke all on function private.check_in_json(public.check_ins, uuid) from public, anon, authenticated;

revoke execute on function public.post_check_in(uuid, text, text, text, text, double precision, double precision, text, uuid) from public, anon;
grant execute on function public.post_check_in(uuid, text, text, text, text, double precision, double precision, text, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Reading, deleting, reacting, reporting
-- ---------------------------------------------------------------------
-- Every check-in you may see right now (yours and your friends'), newest first.
create or replace function public.check_ins_feed()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  return coalesce((
    select jsonb_agg(private.check_in_json(c, me) order by c.created_at desc)
      from public.check_ins c
     where c.expires_at > now()
       and private.can_see_check_in(c.user_id, c.audience, c.expires_at)), '[]'::jsonb);
end;
$$;
revoke execute on function public.check_ins_feed() from public, anon;
grant execute on function public.check_ins_feed() to authenticated;

-- Delete your own check-in (any time). It no longer counts for "this week" or the ranking; it still counts for
-- the 10 a day.
create or replace function public.delete_check_in(check_in uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  update private.check_in_log l set counts = false where l.check_in_id = check_in and l.user_id = me;
  -- A reported one stays (hidden) for the review: it just ends now.
  update public.check_ins c set expires_at = greatest(c.created_at + interval '1 millisecond', least(c.expires_at, now()))
   where c.id = check_in and c.user_id = me and c.held_until is not null;
  delete from public.check_ins c where c.id = check_in and c.user_id = me and c.held_until is null;
end;
$$;
revoke execute on function public.delete_check_in(uuid, uuid) from public, anon;
grant execute on function public.delete_check_in(uuid, uuid) to authenticated;

-- React to a friend's check-in with one of ❤️ 😂 🔥 😮 😢 👍 (nothing = take it back). One reaction each.
create or replace function public.react_to_check_in(check_in uuid, reaction text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.check_ins;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if reaction is null then
    delete from public.check_in_reactions r where r.check_in_id = check_in and r.user_id = me;
    return;
  end if;
  if reaction not in ('❤️', '😂', '🔥', '😮', '😢', '👍') then
    raise exception 'Pick one of the reactions';
  end if;
  if not private.invite_user_ok(me) then
    raise exception 'Check-ins aren''t available on your account right now.';
  end if;
  -- The same answer for every check-in you can't see: gone, not shared with you, or by someone blocked.
  select * into c from public.check_ins x where x.id = check_in;
  if not found or c.user_id = me or not private.can_see_check_in(c.user_id, c.audience, c.expires_at) then
    raise exception 'This check-in is gone';
  end if;
  insert into public.check_in_reactions as r (check_in_id, user_id, emoji) values (c.id, me, reaction)
  on conflict (check_in_id, user_id) do update set emoji = excluded.emoji, created_at = now();
end;
$$;
revoke execute on function public.react_to_check_in(uuid, text, uuid) from public, anon;
grant execute on function public.react_to_check_in(uuid, text, uuid) to authenticated;

-- Report a check-in you can see. It is filed as a report about the person (with the check-in's details in the
-- notes), and the check-in and its photo are kept – hidden once it has ended – for 14 days so it can be looked at.
create or replace function public.report_check_in(check_in uuid, reason text, details text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.check_ins;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  select * into c from public.check_ins x where x.id = check_in;
  if not found or c.user_id = me or not private.can_see_check_in(c.user_id, c.audience, c.expires_at) then
    raise exception 'This can''t be reported - it is gone or you can''t see it';
  end if;
  update public.check_ins x set held_until = greatest(coalesce(x.held_until, now()), now() + interval '14 days') where x.id = c.id;
  insert into public.reports (reporter_id, reported_user_id, content_type, content_id, reason, details)
  values (me, c.user_id, 'user', c.user_id, left(coalesce(nullif(btrim(reason), ''), 'Other'), 100),
          left('Check-in ' || c.id::text || ' at ' || coalesce(c.place_name || ', ', '') || c.area_name
               || ' (photo: check-ins/' || c.photo_path || ')'
               || coalesce(chr(10) || nullif(btrim(details), ''), ''), 1000));
end;
$$;
revoke execute on function public.report_check_in(uuid, text, text, uuid) from public, anon;
grant execute on function public.report_check_in(uuid, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. My map and the friends ranking
-- ---------------------------------------------------------------------
-- The ranking: you and your friends who are on the map, by check-ins since Monday that were shared with all
-- friends. Hidden from the map: not in it (you too – then your own place is nothing).
create or replace function public.check_in_ranking()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  since timestamptz := private.check_in_week_start();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if not private.invite_user_ok(me) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    with people as (
      select me as id
       where private.is_sharing_location(me)
      union
      select case when f.requester_id = me then f.addressee_id else f.requester_id end
        from public.friendships f
       where f.status = 'accepted' and (f.requester_id = me or f.addressee_id = me)
    ), counted as (
      select p.id,
             (select count(*)::int from private.check_in_log l
               where l.user_id = p.id and l.counts and l.audience = 'friends' and l.at >= since) as check_ins
        from people p
       where p.id = me
          or (private.is_sharing_location(p.id) and private.live_friends(p.id, me) and not private.is_banned(p.id))
    ), ranked as (
      select c.id, c.check_ins, rank() over (order by c.check_ins desc)::int as place from counted c
    )
    select jsonb_agg(jsonb_build_object(
             'user_id', r.id, 'check_ins', r.check_ins, 'place', r.place, 'me', r.id = me,
             'username', pr.username, 'display_name', pr.display_name, 'avatar_path', pr.avatar_path)
             order by r.place, lower(coalesce(pr.display_name, pr.username)))
      from ranked r join public.profiles pr on pr.id = r.id), '[]'::jsonb);
end;
$$;
revoke execute on function public.check_in_ranking() from public, anon;
grant execute on function public.check_in_ranking() to authenticated;

-- My map's three numbers: check-ins this week (all of yours), your cities, and your place in the ranking
-- (nothing while you're hidden from the map). Plus what's left of today's 10.
create or replace function public.my_map_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  ranking jsonb;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  ranking := public.check_in_ranking();
  return jsonb_build_object(
    'week', (select count(*)::int from private.check_in_log l
              where l.user_id = me and l.counts and l.at >= private.check_in_week_start()),
    'places', (select count(*)::int from private.check_in_places p where p.user_id = me),
    'cities', coalesce((select jsonb_agg(p.city order by p.first_at desc) from private.check_in_places p where p.user_id = me), '[]'::jsonb),
    'rank', (select (r ->> 'place')::int from jsonb_array_elements(ranking) r where (r ->> 'me')::boolean limit 1),
    'ranked', jsonb_array_length(ranking),
    'left_today', greatest(0, 10 - (select count(*)::int from private.check_in_log l where l.user_id = me and l.at > now() - interval '24 hours')));
end;
$$;
revoke execute on function public.my_map_stats() from public, anon;
grant execute on function public.my_map_stats() to authenticated;

-- "Clear my places": forgets the list of cities.
create or replace function public.clear_my_places(expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  delete from private.check_in_places p where p.user_id = me;
end;
$$;
revoke execute on function public.clear_my_places(uuid) from public, anon;
grant execute on function public.clear_my_places(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 7. The hourly tidy-up
-- ---------------------------------------------------------------------
-- Ended check-ins are deleted (a reported one once its 14 days are over), and notes older than 8 days.
create or replace function private.check_ins_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from public.check_ins c
   where c.expires_at <= now() and (c.held_until is null or c.held_until <= now());
  delete from private.check_in_log l where l.at <= now() - interval '8 days';
$$;
revoke all on function private.check_ins_tidy() from public, anon, authenticated;

-- Every hour, at 29 minutes past (Supabase's built-in pg_cron). Skipped where pg_cron isn't available.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'peekaboo-check-ins-tidy';
  perform cron.schedule('peekaboo-check-ins-tidy', '29 * * * *', 'select private.check_ins_tidy()');
exception when others then
  raise notice 'pg_cron not available here – the check-ins tidy-up is not scheduled: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------------
-- 8. For the daily cleanup (the cleanup-media function, with the server's own key)
-- ---------------------------------------------------------------------
-- Photo files no check-in uses any more: its check-in ended and was tidied away, was deleted, or was never
-- posted. Files younger than 2 hours are left alone (an upload whose check-in is just being saved).
create or replace function public.check_in_cleanup_candidates(max_files integer default 500)
returns setof text language sql stable security definer set search_path = '' as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'check-ins'
     and o.created_at < now() - interval '2 hours'
     and not exists (select 1 from public.check_ins c where c.photo_path = o.name)
   order by o.created_at
   limit greatest(1, least(coalesce(max_files, 500), 1000));
$$;
revoke execute on function public.check_in_cleanup_candidates(integer) from public, anon, authenticated;
grant execute on function public.check_in_cleanup_candidates(integer) to service_role;

commit;
