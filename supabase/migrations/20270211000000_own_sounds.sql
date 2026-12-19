-- ---------------------------------------------------------------------
-- Your own sound 🔊 (the owner, 15 Dec 2026). Safe to run more than once.
-- If you run this file again, run 20270215000000_teens_always_private.sql and then 20270216000000_teens_private_by_default.sql
-- right after it (they put back the private-account rule: under 18 starts private, no birthday = private).
--
-- Music from Apple is switched off in the app. Instead you can pick a sound file from your phone and put it on
-- your profile or on a post. People hear it only when they tap play.
--
-- How it is kept:
-- * The file goes in its own private store called "sounds" (not in "media": that store has its own cleanup
--   rules, which stay untouched). Each person has one folder, named by their id. Files are 5 MB at most and
--   must be sound files (mp3, m4a, aac, wav).
-- * profiles.sound_path / posts.sound_path say which file. It must be a file in your OWN folder.
-- * Uploading: only into your own folder, 100 files at most. Deleting: only your own files.
-- * Listening: your own files always. Someone else's file only when it is
--     - their profile sound and you may see their profile's details (a private account: followers only), or
--     - the sound of a post you are allowed to see.
--   Never for a blocked or banned person.
-- * The App Store app doesn't know the new columns and just shows no sound.
--
-- To undo:
--   drop policy "You can upload your own sounds" on storage.objects;
--   drop policy "Sounds are for the people who may hear them" on storage.objects;
--   drop policy "You can delete your own sounds" on storage.objects;
--   alter table public.posts drop column sound_path;  alter table public.profiles drop column sound_path;
--   drop function private.can_read_sound(text);  drop function private.sound_room_left();
-- ---------------------------------------------------------------------
begin;
set local lock_timeout = '5s';

-- 1. Where the sound of a profile or a post is written down.
alter table public.profiles add column if not exists sound_path text;
alter table public.posts add column if not exists sound_path text;

alter table public.profiles drop constraint if exists profiles_sound_check;
alter table public.profiles add constraint profiles_sound_check check (
  sound_path is null
  or sound_path ~ ('^' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a|aac|wav)$')
);
alter table public.posts drop constraint if exists posts_sound_check;
alter table public.posts add constraint posts_sound_check check (
  sound_path is null
  or sound_path ~ ('^' || user_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a|aac|wav)$')
);

-- 2. The store for the files: private, small files, sound only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sounds', 'sounds', false, 5242880,
        array['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/x-wav'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- May the logged-in person hear this file?
create or replace function private.can_read_sound(object_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  owner_text text := split_part(object_name, '/', 1);
  owner uuid;
begin
  if me is null then return false; end if;
  if owner_text = me::text then return true; end if;
  if owner_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  owner := owner_text::uuid;
  if private.is_banned(me) or private.is_banned(owner) or private.is_blocked(owner, me) then return false; end if;
  -- Their profile sound (a private account: only for friends and followers – the same rule as the bio).
  if exists (
    select 1 from public.profiles p
     where p.id = owner and p.sound_path = object_name
       and (not p.is_private or private.are_friends(owner, me) or private.follows(me, owner))
  ) then
    return true;
  end if;
  -- The sound of a post you may see.
  return private.can_see_posts(owner) and exists (
    select 1 from public.posts p
     where p.user_id = owner and p.sound_path = object_name and private.in_audience(p.user_id, p.audience)
  );
end;
$$;
revoke all on function private.can_read_sound(text) from public, anon, authenticated;
grant execute on function private.can_read_sound(text) to authenticated;

-- Is there still room in your folder? (100 files at most, so nobody can fill the store.)
create or replace function private.sound_room_left()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select count(*) from storage.objects o
           where o.bucket_id = 'sounds' and split_part(o.name, '/', 1) = auth.uid()::text) < 100;
$$;
revoke all on function private.sound_room_left() from public, anon, authenticated;
grant execute on function private.sound_room_left() to authenticated;

drop policy if exists "You can upload your own sounds" on storage.objects;
create policy "You can upload your own sounds" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'sounds'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.sound_room_left()
  );

drop policy if exists "Sounds are for the people who may hear them" on storage.objects;
create policy "Sounds are for the people who may hear them" on storage.objects for select to authenticated
  using (bucket_id = 'sounds' and private.can_read_sound(name));

drop policy if exists "You can delete your own sounds" on storage.objects;
create policy "You can delete your own sounds" on storage.objects for delete to authenticated
  using (bucket_id = 'sounds' and (storage.foldername(name))[1] = (select auth.uid())::text);

notify pgrst, 'reload schema';

commit;
