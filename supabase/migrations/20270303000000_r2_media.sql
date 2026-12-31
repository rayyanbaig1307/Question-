-- Photos and videos on Cloudflare R2 ☁️ (31 Dec 2026, the owner: "move photo storage … to Cloudflare R2",
-- to cut the bandwidth bill). docs/R2.md has the owner's steps and the whole picture.
--
-- How it works, in plain words:
--   * The real file goes to a PRIVATE Cloudflare R2 store, under the very same name it has today
--     (for example "<your id>/posts/<a random name>.jpg").
--   * The "media" store here still gets a file with that name – a small stand-in (or, while the owner keeps
--     "keep a copy" switched on, the whole file). That row in storage.objects is what every rule in this
--     database already looks at: who uploaded it, who may see it, reports, the daily cleanup. NONE of those
--     rules change. If you may not see the stand-in, you never get a link to the real file either.
--   * This file only adds the bookkeeping: which names are on R2, and which R2 files must be deleted because
--     their stand-in was deleted.
--
-- Nothing here moves or deletes a file by itself. Until the two Edge Functions (media-upload, media-links)
-- are deployed and their secrets are set, the app keeps using Supabase Storage exactly as before.
--
-- Rollback (nothing is lost while "keep a copy" is on):
--   drop trigger if exists objects_queue_r2_delete on storage.objects;
--   drop function if exists public.media_visible(text[]), public.r2_begin_upload(text[]), public.r2_my_pending(text[]),
--     public.r2_finish_upload(text, bigint, boolean), public.r2_lookup(text[]), public.r2_claim_deletes(integer),
--     public.r2_deletes_done(bigint[]), public.r2_migration_candidates(text, integer, text),
--     public.r2_register_migrated(text[], boolean[]), public.r2_unregister_migrated(), private.queue_r2_delete(),
--     private.r2_name_ok(uuid, text);
--   drop table if exists private.r2_delete_queue, private.r2_files;

begin;

-- ---------------------------------------------------------------------
-- 1. Which file names are on R2.
--    'pending' = a phone was given permission to upload it; 'ready' = the server looked and the file is there.
--    Only 'ready' rows count when links are handed out.
-- ---------------------------------------------------------------------
create table if not exists private.r2_files (
  object_name text primary key,
  owner_id uuid not null,
  state text not null default 'pending' check (state in ('pending', 'ready')),
  -- A small copy (for grids) sits next to it on R2, named "<object_name>.small".
  has_small boolean not null default false,
  bytes bigint,
  -- Copied over by the one-time move (scripts/r2-migrate.mjs), not uploaded by a phone.
  migrated boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists r2_files_owner_pending_idx on private.r2_files (owner_id) where state = 'pending';
create index if not exists r2_files_pending_age_idx on private.r2_files (created_at) where state = 'pending';
alter table private.r2_files enable row level security;
revoke all on table private.r2_files from public, anon, authenticated;
grant all on table private.r2_files to service_role;

-- R2 files waiting to be deleted by the daily cleanup (the cleanup-media function).
create table if not exists private.r2_delete_queue (
  id bigint generated always as identity primary key,
  object_name text not null,
  has_small boolean not null default false,
  queued_at timestamptz not null default now()
);
alter table private.r2_delete_queue enable row level security;
revoke all on table private.r2_delete_queue from public, anon, authenticated;
grant all on table private.r2_delete_queue to service_role;

-- ---------------------------------------------------------------------
-- 2. When a file really leaves the "media" store, its R2 file is put on the delete list.
--    (An app delete only hides the file until the daily cleanup – see guard_claimed_media_delete – so a
--    reported file stays on R2 for exactly as long as it stays here.)
-- ---------------------------------------------------------------------
create or replace function private.queue_r2_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  gone private.r2_files%rowtype;
begin
  if old.bucket_id <> 'media' then return null; end if;
  delete from private.r2_files f where f.object_name = old.name returning * into gone;
  if gone.object_name is not null then
    insert into private.r2_delete_queue(object_name, has_small) values (gone.object_name, gone.has_small);
  end if;
  return null;
end;
$$;
revoke execute on function private.queue_r2_delete() from public, anon, authenticated;

drop trigger if exists objects_queue_r2_delete on storage.objects;
create trigger objects_queue_r2_delete after delete on storage.objects
  for each row execute function private.queue_r2_delete();

-- ---------------------------------------------------------------------
-- 3. Which file names a person may upload to R2: the same folders the "media" store takes
--    ("You can upload your own photos" and "You can upload Guess Who files"), and a plain random file name.
--    The small 'blurs' previews stay in Supabase only (they are about 1 KB).
-- ---------------------------------------------------------------------
create or replace function private.r2_name_ok(person uuid, object_name text)
returns boolean language sql immutable set search_path = '' as $$
  select object_name is not null and person is not null and (
    object_name ~ ('^' || person::text || '/(posts|stories|snaps|voice|keeps|group|public)/[0-9a-f-]{36}\.(jpg|png|mp4|mov|m4a)$')
    or object_name ~ '^mystery/[0-9a-f-]{36}\.(jpg|png|mp4|mov)$'
  );
$$;
revoke execute on function private.r2_name_ok(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. A phone asks: "may I upload these files to R2?" (called by the media-upload function with the person's
--    own login, so the database itself knows who is asking).
--    Answers, per name:
--      'go'      – yes, upload it
--      'ready'   – it is already on R2; only the stand-in in the "media" store is still missing
--      'done'    – everything is there already (an earlier try finished)
--      'expired' – that name was cleaned up before; use a new name
--      'no'      – not a name you may use (or somebody else's file has it)
--      'busy'    – too many unfinished uploads right now; send this one the old way
-- ---------------------------------------------------------------------
create or replace function public.r2_begin_upload(names text[])
returns table(name text, status text) language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  wanted text;
  holder text;
  known private.r2_files%rowtype;
  waiting integer;
begin
  if me is null or not exists (select 1 from public.profiles p where p.id = me) then
    raise exception 'Please log in again';
  end if;
  if names is null or cardinality(names) = 0 or cardinality(names) > 12 then
    raise exception 'Ask for 1 to 12 files at a time';
  end if;
  select count(*) into waiting from private.r2_files f where f.owner_id = me and f.state = 'pending';
  foreach wanted in array names loop
    name := wanted;
    if not private.r2_name_ok(me, wanted) then
      status := 'no';
    elsif exists (select 1 from private.media_cleanup_claims c where c.object_name = wanted) then
      status := 'expired';
    else
      select o.owner_id into holder from storage.objects o where o.bucket_id = 'media' and o.name = wanted;
      select * into known from private.r2_files f where f.object_name = wanted;
      if found and known.owner_id <> me then
        status := 'no';
      elsif holder is not null then
        -- The stand-in exists: the upload finished before (or the name belongs to somebody else's file).
        status := case when holder = me::text then 'done' else 'no' end;
      elsif known.object_name is not null and known.state = 'ready' then
        status := 'ready';
      elsif known.object_name is not null then
        status := 'go';
      elsif waiting >= 200 then
        status := 'busy';
      else
        insert into private.r2_files(object_name, owner_id) values (wanted, me) on conflict (object_name) do nothing;
        -- Somebody else asked for the very same name in the same instant: it is theirs.
        if exists (select 1 from private.r2_files f where f.object_name = wanted and f.owner_id = me) then
          waiting := waiting + 1;
          status := 'go';
        else
          status := 'no';
        end if;
      end if;
    end if;
    return next;
  end loop;
end;
$$;
revoke execute on function public.r2_begin_upload(text[]) from public, anon;
grant execute on function public.r2_begin_upload(text[]) to authenticated;

-- "Which of these unfinished uploads are mine?" (the media-upload function asks this with the person's own
-- login before it marks anything as finished, so nobody can finish somebody else's upload).
create or replace function public.r2_my_pending(names text[])
returns setof text language sql stable security definer set search_path = '' as $$
  select f.object_name from private.r2_files f
   where f.owner_id = (select auth.uid()) and f.state = 'pending'
     and f.object_name = any(names[1:12]);
$$;
revoke execute on function public.r2_my_pending(text[]) from public, anon;
grant execute on function public.r2_my_pending(text[]) to authenticated;

-- The server looked at R2 and the file is there: from now on it counts. (Server only.)
create or replace function public.r2_finish_upload(object_name text, bytes bigint, has_small boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update private.r2_files f set state = 'ready', bytes = r2_finish_upload.bytes, has_small = coalesce(r2_finish_upload.has_small, false)
   where f.object_name = r2_finish_upload.object_name and f.state = 'pending';
  return found;
end;
$$;
revoke execute on function public.r2_finish_upload(text, bigint, boolean) from public, anon, authenticated;
grant execute on function public.r2_finish_upload(text, bigint, boolean) to service_role;

-- ---------------------------------------------------------------------
-- 5. Links. "Which of these files may I see?" – answered by the very same rules Storage uses today,
--    because it simply reads storage.objects as the person asking (security invoker = their own rights).
-- ---------------------------------------------------------------------
create or replace function public.media_visible(paths text[])
returns setof text language sql stable security invoker set search_path = '' as $$
  select o.name from storage.objects o
   where o.bucket_id = 'media' and o.name = any(paths[1:200]);
$$;
revoke execute on function public.media_visible(text[]) from public, anon;
grant execute on function public.media_visible(text[]) to authenticated;

-- Which of these names are on R2 (and have a small copy). Server only: the media-links function asks it AFTER
-- media_visible said the person may see them. A file with no stand-in yet is never listed.
create or replace function public.r2_lookup(names text[])
returns table(name text, has_small boolean) language sql stable security definer set search_path = '' as $$
  select f.object_name, f.has_small from private.r2_files f
   where f.state = 'ready' and f.object_name = any(names)
     -- The stand-in in the "media" store must have been saved by the same person who uploaded to R2
     -- (so saving a stand-in under somebody else's file name never opens their file).
     and exists (
       select 1 from storage.objects o
        where o.bucket_id = 'media' and o.name = f.object_name
          and (f.migrated or o.owner_id = f.owner_id::text)
     );
$$;
revoke execute on function public.r2_lookup(text[]) from public, anon, authenticated;
grant execute on function public.r2_lookup(text[]) to service_role;

-- ---------------------------------------------------------------------
-- 6. The daily cleanup's part. (Server only.)
--    First, uploads that were started but whose stand-in never arrived (the app was closed, or it sent the file
--    the old way instead) are let go after a day. Then the next files to delete from R2 are handed out.
-- ---------------------------------------------------------------------
create or replace function public.r2_claim_deletes(max_files integer default 500)
returns table(id bigint, name text, has_small boolean) language plpgsql security definer set search_path = '' as $$
begin
  with stale as (
    delete from private.r2_files f
     where f.created_at < now() - interval '1 day' and not f.migrated
       and not exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = f.object_name)
    returning f.object_name
  )
  -- A small copy may or may not have been uploaded: deleting a file that isn't there does no harm.
  insert into private.r2_delete_queue(object_name, has_small) select s.object_name, true from stale s;

  -- Started as an R2 upload, but the whole file went to Supabase in the end: it simply isn't on R2.
  delete from private.r2_files f
   where f.state = 'pending' and f.created_at < now() - interval '1 day'
     and exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = f.object_name);

  return query
    select q.id, q.object_name, q.has_small from private.r2_delete_queue q
     -- A name that is in use again (it never is: names are random and never reused) is not deleted.
     where not exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = q.object_name)
     order by q.id limit least(1000, greatest(coalesce(max_files, 0), 0));
end;
$$;
revoke execute on function public.r2_claim_deletes(integer) from public, anon, authenticated;
grant execute on function public.r2_claim_deletes(integer) to service_role;

create or replace function public.r2_deletes_done(ids bigint[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  removed integer;
begin
  delete from private.r2_delete_queue q where q.id = any(ids);
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke execute on function public.r2_deletes_done(bigint[]) from public, anon, authenticated;
grant execute on function public.r2_deletes_done(bigint[]) to service_role;

-- ---------------------------------------------------------------------
-- 7. The one-time move of the files that are already here (scripts/r2-migrate.mjs). (Server only.)
-- ---------------------------------------------------------------------
-- The next files in the "media" store that are not on R2 yet, in name order. `folder`: only one kind, for a
-- first small try (for example 'posts').
create or replace function public.r2_migration_candidates(after_name text default '', max_files integer default 100, folder text default null)
returns table(name text, bytes bigint, mime text) language sql stable security definer set search_path = '' as $$
  select o.name, nullif(o.metadata->>'size', '')::bigint, o.metadata->>'mimetype'
    from storage.objects o
   where o.bucket_id = 'media' and o.name > coalesce(after_name, '')
     and (folder is null or split_part(o.name, '/', 2) = folder or (folder = 'mystery' and split_part(o.name, '/', 1) = 'mystery'))
     and split_part(o.name, '/', 2) <> 'blurs'
     and not exists (select 1 from private.r2_files f where f.object_name = o.name)
     and not exists (select 1 from private.media_deferred_deletions d where d.object_name = o.name)
   order by o.name limit least(1000, greatest(coalesce(max_files, 0), 0));
$$;
revoke execute on function public.r2_migration_candidates(text, integer, text) from public, anon, authenticated;
grant execute on function public.r2_migration_candidates(text, integer, text) to service_role;

-- "These files are on R2 now" (the script checked each copy first). Only names that are really in the "media"
-- store are taken. From this moment the app gets its links for them from R2; the files here are not touched.
create or replace function public.r2_register_migrated(names text[], smalls boolean[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  added integer;
begin
  if cardinality(names) is distinct from cardinality(smalls) then raise exception 'The two lists must be the same length'; end if;
  insert into private.r2_files(object_name, owner_id, state, has_small, bytes, migrated)
    select o.name, coalesce(nullif(o.owner_id, '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid), 'ready', given.small,
           nullif(o.metadata->>'size', '')::bigint, true
      from unnest(names, smalls) as given(name, small)
      join storage.objects o on o.bucket_id = 'media' and o.name = given.name
    on conflict (object_name) do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;
revoke execute on function public.r2_register_migrated(text[], boolean[]) from public, anon, authenticated;
grant execute on function public.r2_register_migrated(text[], boolean[]) to service_role;

-- Undo the move: the app goes back to the Supabase copies of the moved files at once. Nothing is deleted
-- anywhere (the R2 copies stay; run the move again to use them again).
create or replace function public.r2_unregister_migrated()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  removed integer;
begin
  delete from private.r2_files f where f.migrated;
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke execute on function public.r2_unregister_migrated() from public, anon, authenticated;
grant execute on function public.r2_unregister_migrated() to service_role;

commit;
