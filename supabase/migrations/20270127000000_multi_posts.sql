-- =====================================================================
-- Posts with several photos and videos 📸📸 (the owner, 6 Dec 2026). Safe to run more than once.
--
-- Before: a post was one photo or one video.
-- Now: a post can have up to 10 – photos, videos, or a mix. You swipe sideways through them.
--
-- How it's stored:
-- * The FIRST photo/video stays exactly where it always was (media_path, media_type, poster_path, overlay_path).
-- * The others (up to 9) go in one new column, "more": a list, each item shaped like the first one
--     [{"media_path": "...", "media_type": "photo"|"video", "poster_path": ..., "overlay_path": ...}, ...]
-- * "more_paths" is every file name in that list, kept by the server (the app can't set it). It is what the
--   privacy rules look files up in.
--
-- Who can open the extra files: exactly the people who can see the post (same friends / private account / blocked /
-- "who sees this" rules as the first photo). Nobody else.
--
-- * Nothing is deleted and no existing post changes (every old post simply has an empty list).
-- * The App Store app keeps working: it doesn't know the new column, so it shows these posts as their first
--   photo/video – as it shows every post today.
-- * A drop 👀 is always one photo/video (the server says no to a list on a drop).
-- * Reports: a reported post keeps ALL its photos/videos as evidence, not only the first.
--
-- To undo (SQL Editor) – only safe while no post has a list:
--   drop trigger posts_check_more on public.posts; drop trigger posts_release_more_files on public.posts;
--   alter table public.posts drop column more, drop column more_paths;
--   (and run the four older functions again: see section 4)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The two new columns
-- ---------------------------------------------------------------------
alter table public.posts add column if not exists more jsonb not null default '[]'::jsonb;
alter table public.posts add column if not exists more_paths text[] not null default '{}'::text[];
-- "Which post is this file in?" stays quick.
create index if not exists posts_more_paths_idx on public.posts using gin (more_paths);

-- Every file name in a "more" list (anything that isn't a proper list gives no names).
create or replace function private.post_more_paths(more jsonb)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(v.path), '{}'::text[])
    from jsonb_array_elements(case when jsonb_typeof(more) = 'array' then more else '[]'::jsonb end) as e(item)
   cross join lateral unnest(array[e.item->>'media_path', e.item->>'poster_path', e.item->>'overlay_path']) as v(path)
   where v.path is not null;
$$;
revoke all on function private.post_more_paths(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. The server checks every list before it's saved
--    * at most 9 extra items (10 with the first);
--    * each one is a photo or a video, with files in the poster's OWN posts folder;
--    * no file twice;
--    * never on a drop.
--    It also fills in more_paths itself.
-- ---------------------------------------------------------------------
create or replace function private.check_post_more()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  field text;
  path_value text;
  folder text := new.user_id::text || '/posts/';
  paths text[] := '{}';
  first_paths text[] := array_remove(array[new.media_path, new.poster_path, new.overlay_path], null);
begin
  if new.more is null or new.more = '[]'::jsonb then
    new.more := '[]'::jsonb;
    new.more_paths := '{}'::text[];
    return new;
  end if;
  if jsonb_typeof(new.more) <> 'array' then
    raise exception 'That post could not be saved – please try again' using errcode = '23514', hint = 'post_more_shape';
  end if;
  if jsonb_array_length(new.more) > 9 then
    raise exception 'A post can have up to 10 photos and videos' using errcode = '23514', hint = 'post_more_too_many';
  end if;
  if new.drop_day is not null or new.drop_offset_minutes is not null
     or (tg_op = 'UPDATE' and (old.drop_day is not null or old.drop_offset_minutes is not null)) then
    raise exception 'A drop is one photo or video' using errcode = '23514', hint = 'post_more_drop';
  end if;
  for item in select value from jsonb_array_elements(new.more) loop
    if jsonb_typeof(item) <> 'object'
       or (item - 'media_path' - 'media_type' - 'poster_path' - 'overlay_path') <> '{}'::jsonb
       or jsonb_typeof(item->'media_path') is distinct from 'string'
       or coalesce(item->>'media_type', '') not in ('photo', 'video') then
      raise exception 'That post could not be saved – please try again' using errcode = '23514', hint = 'post_more_shape';
    end if;
    foreach field in array array['media_path', 'poster_path', 'overlay_path'] loop
      if item ? field and jsonb_typeof(item->field) not in ('string', 'null') then
        raise exception 'That post could not be saved – please try again' using errcode = '23514', hint = 'post_more_shape';
      end if;
      path_value := item->>field;
      if path_value is null then
        continue;
      end if;
      -- Only files in your own posts folder (same rule as the first photo).
      if char_length(path_value) > 200
         or left(path_value, char_length(folder)) <> folder
         or position('/' in substr(path_value, char_length(folder) + 1)) > 0
         or char_length(path_value) = char_length(folder) then
        raise exception 'That post could not be saved – please try again' using errcode = '42501', hint = 'post_more_folder';
      end if;
      if path_value = any(paths) or path_value = any(first_paths) then
        raise exception 'The same photo or video is in this post twice' using errcode = '23514', hint = 'post_more_twice';
      end if;
      paths := paths || path_value;
    end loop;
  end loop;
  new.more_paths := paths;
  return new;
end;
$$;
revoke all on function private.check_post_more() from public, anon, authenticated;
drop trigger if exists posts_check_more on public.posts;
create trigger posts_check_more
  before insert or update on public.posts
  for each row execute function private.check_post_more();

-- ---------------------------------------------------------------------
-- 3. Deleting a post: its extra files are handed to the daily cleanup
--    (the same two notes the app leaves when it deletes a file itself). So they look deleted at once and are
--    removed by the cleanup – also when an older app, which only knows the first photo, deletes the post.
--    Files a report still needs are kept by the cleanup, as always.
-- ---------------------------------------------------------------------
create or replace function private.release_post_more_files()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if cardinality(old.more_paths) = 0 then
    return null;
  end if;
  insert into private.media_cleanup_claims (object_name, reason)
    select o.name, 'client' from storage.objects o
     where o.bucket_id = 'media' and o.name = any(old.more_paths)
     order by o.name
    on conflict (object_name) do nothing;
  insert into private.media_deferred_deletions (object_name)
    select o.name from storage.objects o
     where o.bucket_id = 'media' and o.name = any(old.more_paths)
     order by o.name
    on conflict (object_name) do nothing;
  return null;
end;
$$;
revoke all on function private.release_post_more_files() from public, anon, authenticated;
drop trigger if exists posts_release_more_files on public.posts;
create trigger posts_release_more_files
  after delete on public.posts
  for each row execute function private.release_post_more_files();

-- ---------------------------------------------------------------------
-- 4. The file rules learn about the extra files
-- ---------------------------------------------------------------------
-- 4a. Three small guards that every table with photos shares (posts, stories, chats…). They are the same as
--     before, and now also look at a post's extra files. (Other tables have no "more" column: nothing changes.)
create or replace function private.guard_cleanup_media_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  path_value text;
  old_paths text[] := '{}';
  new_paths text[];
begin
  if tg_op = 'UPDATE' then
    old_paths := array_remove(array[to_jsonb(old)->>'media_path', to_jsonb(old)->>'poster_path',
      to_jsonb(old)->>'overlay_path', to_jsonb(old)->>'blur_path'], null)
      || private.post_more_paths(to_jsonb(old)->'more');
  end if;
  select coalesce(array_agg(distinct p), '{}') into new_paths from unnest(array[to_jsonb(new)->>'media_path', to_jsonb(new)->>'poster_path',
      to_jsonb(new)->>'overlay_path', to_jsonb(new)->>'blur_path'] || private.post_more_paths(to_jsonb(new)->'more')) p
    where p is not null and not (p = any(old_paths));
  if cardinality(new_paths) = 0 then return new; end if;
  perform private.lock_media_paths(new_paths, false);
  foreach path_value in array new_paths loop
    if exists (select 1 from private.media_cleanup_claims c where c.object_name = path_value)
      and not exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = path_value) then
      raise exception 'That media has expired - choose another photo or video';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function private.guard_cleanup_media_reference() from public, anon, authenticated;

create or replace function private.guard_deferred_media_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  path_value text;
  old_paths text[] := '{}';
begin
  if tg_op = 'UPDATE' then
    old_paths := array_remove(array[to_jsonb(old)->>'media_path', to_jsonb(old)->>'poster_path',
      to_jsonb(old)->>'overlay_path', to_jsonb(old)->>'blur_path'], null)
      || private.post_more_paths(to_jsonb(old)->'more');
  end if;
  for path_value in select distinct p from unnest(array[to_jsonb(new)->>'media_path', to_jsonb(new)->>'poster_path',
      to_jsonb(new)->>'overlay_path', to_jsonb(new)->>'blur_path'] || private.post_more_paths(to_jsonb(new)->'more')) p
    where p is not null and not (p = any(old_paths)) order by p loop
    if private.media_deletion_deferred(path_value) then
      raise exception 'That media has expired - choose another photo or video';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function private.guard_deferred_media_reference() from public, anon, authenticated;

create or replace function private.lock_deleted_content_media()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_media_paths(array[to_jsonb(old)->>'media_path', to_jsonb(old)->>'poster_path',
    to_jsonb(old)->>'overlay_path', to_jsonb(old)->>'blur_path'] || private.post_more_paths(to_jsonb(old)->'more'), true);
  return old;
end;
$$;
revoke all on function private.lock_deleted_content_media() from public, anon, authenticated;

-- 4b. Four functions that later changes already touched (public chat, group snaps, the drop rule). Instead of
--     copying them here (and risking an old copy) this reads each one as it is now, changes it at its known spot,
--     and saves it back. If the spot isn't there the right number of times, the whole migration stops and nothing
--     is changed. Running it again does nothing (it sees its own change).
--     * private.can_read_media       – who may open a file: also the extra files of a post you can see;
--     * private.media_path_in_use    – a post's extra files count as "still in use";
--     * private.report_evidence_paths, private.report_media_paths – a reported post keeps all its files.
do $patch$
declare
  item record;
  body text;
  found integer;
begin
  for item in
    select * from (values
      ('private.can_read_media(text)'::regprocedure, 2,
       $a$object_name in (p.media_path,p.poster_path,p.overlay_path)$a$,
       $b$(object_name in (p.media_path,p.poster_path,p.overlay_path) or p.more_paths @> array[object_name])$b$),
      ('private.media_path_in_use(text,integer)'::regprocedure, 1,
       $a$p.overlay_path = path_value or p.blur_path = path_value)$a$,
       $b$p.overlay_path = path_value or p.blur_path = path_value or p.more_paths @> array[path_value])$b$),
      ('private.report_evidence_paths(text,uuid,uuid)'::regprocedure, 1,
       $a$else array[p.media_path, p.poster_path, p.overlay_path, p.blur_path] end)$a$,
       $b$else array[p.media_path, p.poster_path, p.overlay_path, p.blur_path] || p.more_paths end)$b$),
      ('private.report_media_paths(text,uuid)'::regprocedure, 1,
       $a$select unnest(array[p.media_path, p.poster_path, p.overlay_path, p.blur_path]) from public.posts p$a$,
       $b$select unnest(array[p.media_path, p.poster_path, p.overlay_path, p.blur_path] || p.more_paths) from public.posts p$b$)
    ) as t(fn, times, anchor, replacement)
  loop
    body := pg_get_functiondef(item.fn);
    if position('p.more_paths' in body) > 0 then
      continue;
    end if;
    found := (char_length(body) - char_length(replace(body, item.anchor, ''))) / char_length(item.anchor);
    if found <> item.times then
      raise exception 'multi posts: expected % spot(s) to change in %, found %', item.times, item.fn, found;
    end if;
    execute replace(body, item.anchor, item.replacement);
  end loop;
end;
$patch$;

notify pgrst, 'reload schema';

commit;
