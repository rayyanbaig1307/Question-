-- =====================================================================
-- Communities, part 2 (the owner, 14 Dec 2026): "Add the option to add images from camera roll, take pictures and
-- post it from here, reply to other people's comments and posts in communities. Allow me to add a gym community
-- display pic. As well as add moderators and add people to the community if I want."
-- Safe to run more than once.
--
-- * A photo on a community post (community_posts.photo_path). Pictures are in the "avatars" storage like profile
--   and group pictures – anyone logged in can see them, the same as the community's posts. Only 18 and over may post a
--   photo (a community is open to everyone, strangers included); under-18s post words. A post needs words or a photo.
-- * Replies to replies: a reply can now be answered too (it must be in the same community).
-- * A community's own picture (communities.photo_path), set by the owner or a mod (set_community_photo).
-- * Adding people: the owner or a mod can add one of THEIR friends (add_to_community). Someone removed before can be
--   added back that way. They can leave at any time.
-- * Mods: set_community_role (part 1) already lets the owner make someone a mod; nothing changes there.
-- * Old pictures (a deleted post or community, or a changed community picture) go to the daily cleanup list.
-- =====================================================================
begin;
set local lock_timeout = '15s';

alter table public.communities add column if not exists photo_path text;
alter table public.community_posts add column if not exists photo_path text;

-- A picture name: "<someone's id>/<file>". On a post it must be the poster's own folder.
alter table public.communities drop constraint if exists communities_photo_format;
alter table public.communities add constraint communities_photo_format check (
  photo_path is null or photo_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$'
);
alter table public.community_posts drop constraint if exists community_posts_photo_format;
alter table public.community_posts add constraint community_posts_photo_format check (
  photo_path is null or (photo_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$' and split_part(photo_path, '/', 1) = user_id::text)
);
-- Words or a photo (or both).
alter table public.community_posts drop constraint if exists community_posts_body_length;
alter table public.community_posts add constraint community_posts_body_length check (
  char_length(body) <= 280 and (char_length(btrim(body)) >= 1 or photo_path is not null)
);

-- ---------------------------------------------------------------------
-- Pictures still in use are never deleted by the cleanup.
-- ---------------------------------------------------------------------
create or replace function private.avatar_in_use(path_value text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.avatar_path = path_value)
      or exists (select 1 from public.peek_groups g where g.photo_path = path_value)
      or exists (select 1 from public.communities c where c.photo_path = path_value)
      or exists (select 1 from public.community_posts x where x.photo_path = path_value);
$$;
revoke all on function private.avatar_in_use(text) from public, anon, authenticated;

-- The same trigger as for group pictures (it only looks at photo_path).
drop trigger if exists communities_queue_old_photo on public.communities;
create trigger communities_queue_old_photo after delete or update of photo_path on public.communities
  for each row when (old.photo_path is not null)
  execute function private.queue_old_group_photo();
drop trigger if exists community_posts_queue_old_photo on public.community_posts;
create trigger community_posts_queue_old_photo after delete on public.community_posts
  for each row when (old.photo_path is not null)
  execute function private.queue_old_group_photo();

-- ---------------------------------------------------------------------
-- Posting: words and/or a photo, and replies to replies.
-- ---------------------------------------------------------------------
create or replace function public.post_in_community(community uuid, body text, reply_to uuid, photo text, expected_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  words text := btrim(coalesce(body, ''));
  picture text := nullif(btrim(coalesce(photo, '')), '');
  parent public.community_posts;
  new_id uuid;
begin
  if char_length(words) = 0 and picture is null then raise exception 'Write something first'; end if;
  if char_length(words) > 280 then raise exception 'A post can be 280 characters at most'; end if;
  if private.community_role(community, me) is null then raise exception 'Join this community to post in it'; end if;
  if picture is not null then
    if private.age_group(me) is distinct from 'adult' then
      raise exception 'Photos in communities are for 18 and over – you can still post words';
    end if;
    if split_part(picture, '/', 1) <> me::text or picture !~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$' then
      raise exception 'That picture isn''t yours';
    end if;
  end if;
  if reply_to is not null then
    select * into parent from public.community_posts p where p.id = post_in_community.reply_to;
    if not found or parent.community_id is distinct from community
       or (parent.hidden and parent.user_id <> me) or private.is_blocked(me, parent.user_id) then
      raise exception 'That post is gone';
    end if;
  end if;
  if char_length(words) > 0 then perform private.check_community_text(words); end if;
  -- One at a time per person, so the limits can't be passed by tapping fast.
  perform pg_advisory_xact_lock(hashtextextended('community-post:' || me::text, 0));
  if (select count(*) from public.community_posts p where p.user_id = me and p.created_at > now() - interval '10 minutes') >= 20
     or (select count(*) from public.community_posts p where p.user_id = me and p.created_at > now() - interval '1 day') >= 300 then
    raise exception 'Slow down – you''ve posted a lot. Try again in a few minutes';
  end if;
  insert into public.community_posts (community_id, user_id, reply_to, body, photo_path)
  values (community, me, post_in_community.reply_to, words, picture)
  returning id into new_id;
  return new_id;
end;
$$;

-- The first version (words only) keeps working.
create or replace function public.post_in_community(community uuid, body text, reply_to uuid, expected_user_id uuid)
returns uuid language sql security definer set search_path = '' as $$
  select public.post_in_community(community, body, reply_to, null::text, expected_user_id);
$$;

-- ---------------------------------------------------------------------
-- The community's picture (owner and mods). `photo`: a picture you uploaded to your own folder, or null to remove it.
-- ---------------------------------------------------------------------
create or replace function public.set_community_photo(community uuid, photo text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  picture text := nullif(btrim(coalesce(photo, '')), '');
begin
  if coalesce(private.community_role(community, me), '') not in ('owner', 'mod') then
    raise exception 'Only the owner and mods can change the community picture';
  end if;
  if picture is not null and (split_part(picture, '/', 1) <> me::text or picture !~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$') then
    raise exception 'That picture isn''t yours';
  end if;
  update public.communities c set photo_path = picture where c.id = community;
end;
$$;

-- ---------------------------------------------------------------------
-- Adding people (owner and mods): only your own friends, never across a block, never a banned account.
-- ---------------------------------------------------------------------
create or replace function public.add_to_community(community uuid, person uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
begin
  perform 1 from public.communities c where c.id = community for key share;
  if not found then raise exception 'That community is gone'; end if;
  if coalesce(private.community_role(community, me), '') not in ('owner', 'mod') then
    raise exception 'Only the owner and mods can add people';
  end if;
  if person is null or person = me then raise exception 'Pick a friend to add'; end if;
  if not private.are_friends(me, person) or private.is_blocked(me, person) then
    raise exception 'You can only add your friends';
  end if;
  if private.is_banned(person) then raise exception 'They can''t be added right now'; end if;
  -- Removed before: adding them back lets them in again.
  delete from private.community_bans b where b.community_id = community and b.user_id = person;
  insert into public.community_members (community_id, user_id, role) values (community, person, 'member')
  on conflict (community_id, user_id) do nothing;
end;
$$;

revoke all on function public.post_in_community(uuid, text, uuid, text, uuid) from public, anon;
revoke all on function public.post_in_community(uuid, text, uuid, uuid) from public, anon;
revoke all on function public.set_community_photo(uuid, text, uuid) from public, anon;
revoke all on function public.add_to_community(uuid, uuid, uuid) from public, anon;
grant execute on function public.post_in_community(uuid, text, uuid, text, uuid) to authenticated;
grant execute on function public.post_in_community(uuid, text, uuid, uuid) to authenticated;
grant execute on function public.set_community_photo(uuid, text, uuid) to authenticated;
grant execute on function public.add_to_community(uuid, uuid, uuid) to authenticated;

commit;
