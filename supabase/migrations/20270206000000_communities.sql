-- =====================================================================
-- Communities 👥 (the owner, 12 Dec 2026). Safe to run more than once.
--
-- A community is about one topic (Dark Souls, making ads, crypto…). Anyone logged in can make one, find them,
-- join them and post in them. The owner chose "one space for all": every age sees and joins every community.
--
-- What is in it:
-- * public.communities: name, @handle (unique), description, topic, who made it, and two counts.
-- * public.community_members: who is in, and their role: 'owner' (exactly one), 'mod' or 'member'.
-- * public.community_posts: short text posts (up to 280 characters) and replies to them (reply_to).
-- * public.community_likes: one like per person per post.
-- * private.community_bans: people removed by the owner or a mod can't join again.
-- * private.community_post_reports: who reported which post. 3 different people hide it.
--
-- Rules:
-- * Reading: anyone logged in can see every community, its members and its posts. Someone who blocked you (or
--   you blocked) never sees your posts, replies or membership, and you never see theirs.
-- * Writing: nobody writes the tables directly. Only the functions below do, and each checks who you are
--   (expected_user_id, like the rest of the app).
-- * Posting needs you to be a member. A banned account can't make, join or post.
-- * Words: names and @handles use the username word filter; descriptions and posts use the word filter for
--   content (no slurs) AND the harmful-content filter the app already has (private.dare_problem: no violence,
--   self-harm, sexual stuff, hate or spam links). The app checks the same first, so people see why at once.
-- * Speed limits: 3 new communities a day, 20 posts in 10 minutes and 300 a day, per person.
-- * Owners and mods: the owner can make members mods (or take it away), hand the community to someone else, edit it,
--   remove anyone and delete it. Mods can edit it, remove members (not mods or the owner) and delete posts.
-- * An owner whose account is deleted hands the community to the oldest mod, else the oldest member. A
--   community left with nobody in it is deleted.
-- * Reports: report_community_post files a normal report about the person (with the post's words in it, so the
--   owner of Peekaboo sees what was said) and hides the post once 3 different people reported it.
--
-- Functions for the app (all need a login; all are for the person logged in):
--   public.create_community(name, handle, description, topic, expected_user_id)    -> the new community's id
--   public.update_community(community, name, description, topic, expected_user_id)  -> nothing
--   public.delete_community(community, expected_user_id)                             -> nothing
--   public.join_community(community, expected_user_id)                               -> nothing
--   public.leave_community(community, expected_user_id)                              -> nothing
--   public.set_community_role(community, person, role, expected_user_id)             -> nothing
--   public.remove_from_community(community, person, expected_user_id)               -> nothing
--   public.post_in_community(community, body, reply_to, expected_user_id)           -> the new post's id
--   public.delete_community_post(post, expected_user_id)                             -> nothing
--   public.like_community_post(post, liked, expected_user_id)                        -> the new like count
--   public.report_community_post(post, reason, details, expected_user_id)          -> nothing
--
-- Emergency off switch (SQL Editor):
--   revoke execute on function public.post_in_community(uuid, text, uuid, uuid) from authenticated;
--   revoke execute on function public.create_community(text, text, text, text, uuid) from authenticated;
-- Then nobody can post or make new communities; reading still works. (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The tables
-- ---------------------------------------------------------------------
-- The topics. The app has the same list (src/lib/communities.ts, COMMUNITY_TOPICS) – change both together.
create or replace function private.community_topics()
returns text[] language sql immutable parallel safe set search_path = '' as $$
  select array['gaming', 'creators', 'crypto', 'tech', 'music', 'sports', 'art', 'fashion', 'food', 'fitness',
               'study', 'anime', 'movies', 'memes', 'other'];
$$;
revoke all on function private.community_topics() from public, anon, authenticated;

create table if not exists public.communities (
  id uuid primary key default gen_random_uuid(),
  handle text not null unique constraint communities_handle_format check (handle ~ '^[a-z0-9_]{3,30}$'),
  name text not null constraint communities_name_format
    check (name = btrim(name) and char_length(name) between 3 and 50),
  description text not null default '' constraint communities_description_length check (char_length(description) <= 300),
  topic text not null constraint communities_topic check (topic = any (private.community_topics())),
  creator_id uuid references public.profiles (id) on delete set null,
  member_count integer not null default 0,
  post_count integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists communities_members_idx on public.communities (member_count desc, created_at desc);
create index if not exists communities_topic_idx on public.communities (topic, member_count desc);
create index if not exists communities_creator_idx on public.communities (creator_id, created_at desc);

create table if not exists public.community_members (
  community_id uuid not null references public.communities (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' constraint community_members_role check (role in ('owner', 'mod', 'member')),
  joined_at timestamptz not null default now(),
  primary key (community_id, user_id)
);
-- Exactly one owner (at most one here; the functions always keep one).
create unique index if not exists community_members_one_owner on public.community_members (community_id) where role = 'owner';
create index if not exists community_members_user_idx on public.community_members (user_id, joined_at desc);

create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reply_to uuid references public.community_posts (id) on delete cascade,
  -- The raw length (spaces too) is limited, so long padding can't skip the word filter.
  body text not null constraint community_posts_body_length check (char_length(body) <= 280 and char_length(btrim(body)) >= 1),
  like_count integer not null default 0,
  reply_count integer not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists community_posts_feed_idx on public.community_posts (community_id, created_at desc) where reply_to is null;
create index if not exists community_posts_replies_idx on public.community_posts (reply_to, created_at);
create index if not exists community_posts_user_idx on public.community_posts (user_id, created_at desc);

create table if not exists public.community_likes (
  post_id uuid not null references public.community_posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists community_likes_user_idx on public.community_likes (user_id);

create table if not exists private.community_bans (
  community_id uuid not null references public.communities (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  banned_at timestamptz not null default now(),
  primary key (community_id, user_id)
);
create index if not exists community_bans_user_idx on private.community_bans (user_id);

create table if not exists private.community_post_reports (
  post_id uuid not null references public.community_posts (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, reporter_id)
);
create index if not exists community_post_reports_reporter_idx on private.community_post_reports (reporter_id);

-- ---------------------------------------------------------------------
-- 2. Who can read what (nobody writes directly)
-- ---------------------------------------------------------------------
alter table public.communities enable row level security;
alter table public.community_members enable row level security;
alter table public.community_posts enable row level security;
alter table public.community_likes enable row level security;
alter table private.community_bans enable row level security;
alter table private.community_post_reports enable row level security;

drop policy if exists "Anyone logged in can see communities" on public.communities;
create policy "Anyone logged in can see communities"
  on public.communities for select to authenticated using (true);

drop policy if exists "Members are seen, except across a block" on public.community_members;
create policy "Members are seen, except across a block"
  on public.community_members for select to authenticated
  using (user_id = (select auth.uid()) or not private.is_blocked((select auth.uid()), user_id));

drop policy if exists "Posts are seen, except hidden ones and across a block" on public.community_posts;
create policy "Posts are seen, except hidden ones and across a block"
  on public.community_posts for select to authenticated
  using (user_id = (select auth.uid())
         or (not hidden and not private.is_blocked((select auth.uid()), user_id)));

drop policy if exists "You see your own likes" on public.community_likes;
create policy "You see your own likes"
  on public.community_likes for select to authenticated using (user_id = (select auth.uid()));

revoke all on table public.communities, public.community_members, public.community_posts, public.community_likes from anon;
revoke insert, update, delete, truncate, references, trigger
  on table public.communities, public.community_members, public.community_posts, public.community_likes from authenticated;
revoke all on table private.community_bans, private.community_post_reports from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Words: the word filter, and the harmful-content filter
-- ---------------------------------------------------------------------
drop trigger if exists word_filter on public.communities;
create trigger word_filter before insert or update on public.communities
  for each row execute function private.enforce_word_filter('name', 'name', 'handle', 'name', 'description', 'content');
drop trigger if exists word_filter on public.community_posts;
create trigger word_filter before insert or update on public.community_posts
  for each row execute function private.enforce_word_filter('body', 'content');

-- The sentences people see (the same as COMMUNITY_NOT_ALLOWED in src/lib/communities.ts).
create or replace function private.community_problem_message(problem text)
returns text language sql immutable strict parallel safe set search_path = '' as $$
  select case problem
    when 'harm' then 'That isn''t allowed – no hurting anyone (or yourself), no violence and no abuse.'
    when 'sexual' then 'That isn''t allowed – nothing sexual and no nudity.'
    when 'hate' then 'That isn''t allowed – no hate, bullying or slurs.'
    else 'That looks like spam – no links, phone numbers or the same thing over and over.'
  end;
$$;
revoke all on function private.community_problem_message(text) from public, anon, authenticated;

-- Checks text other people will read in a community. Raises the plain sentence, or does nothing.
create or replace function private.check_community_text(value text)
returns void language plpgsql stable set search_path = '' as $$
declare
  problem text;
begin
  if value is null or char_length(value) > 2000 then return; end if;
  problem := private.dare_problem(value);
  if problem is not null then
    raise exception '%', private.community_problem_message(problem) using errcode = '23514', hint = 'community_' || problem;
  end if;
end;
$$;
revoke all on function private.check_community_text(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Counts, kept by the server
-- ---------------------------------------------------------------------
create or replace function private.community_members_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c uuid := coalesce(new.community_id, old.community_id);
  heir uuid;
begin
  update public.communities x
     set member_count = (select count(*) from public.community_members m where m.community_id = c)
   where x.id = c;
  -- The owner is gone (their account was deleted): the oldest mod, else the oldest member, takes over.
  -- Nobody left: the community goes. (Inside a community delete the community is already gone: nothing to do.)
  if tg_op = 'DELETE' and old.role = 'owner' and exists (select 1 from public.communities x where x.id = c)
     and not exists (select 1 from public.community_members m where m.community_id = c and m.role = 'owner') then
    select m.user_id into heir from public.community_members m
     where m.community_id = c
     order by (m.role = 'mod') desc, m.joined_at, m.user_id
     limit 1;
    if heir is null then
      delete from public.communities x where x.id = c;
    else
      update public.community_members m set role = 'owner' where m.community_id = c and m.user_id = heir;
    end if;
  end if;
  return null;
end;
$$;
revoke all on function private.community_members_changed() from public, anon, authenticated;
drop trigger if exists community_members_changed on public.community_members;
create trigger community_members_changed after insert or delete on public.community_members
  for each row execute function private.community_members_changed();

create or replace function private.community_posts_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  row_now public.community_posts;
begin
  if tg_op = 'DELETE' then row_now := old; else row_now := new; end if;
  if row_now.reply_to is null then
    update public.communities x
       set post_count = (select count(*) from public.community_posts p
                          where p.community_id = row_now.community_id and p.reply_to is null)
     where x.id = row_now.community_id;
  else
    update public.community_posts p
       set reply_count = (select count(*) from public.community_posts r where r.reply_to = row_now.reply_to)
     where p.id = row_now.reply_to;
  end if;
  return null;
end;
$$;
revoke all on function private.community_posts_changed() from public, anon, authenticated;
drop trigger if exists community_posts_changed on public.community_posts;
create trigger community_posts_changed after insert or delete on public.community_posts
  for each row execute function private.community_posts_changed();

create or replace function private.community_likes_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p uuid := coalesce(new.post_id, old.post_id);
begin
  update public.community_posts x
     set like_count = (select count(*) from public.community_likes l where l.post_id = p)
   where x.id = p;
  return null;
end;
$$;
revoke all on function private.community_likes_changed() from public, anon, authenticated;
drop trigger if exists community_likes_changed on public.community_likes;
create trigger community_likes_changed after insert or delete on public.community_likes
  for each row execute function private.community_likes_changed();

-- ---------------------------------------------------------------------
-- 5. Helpers
-- ---------------------------------------------------------------------
-- The person logged in, checked against the one the app thinks is logged in. Banned accounts are refused.
create or replace function private.community_me(expected_user_id uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Please log in again'; end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if private.is_banned(me) then raise exception 'Your account can''t do this right now'; end if;
  return me;
end;
$$;
revoke all on function private.community_me(uuid) from public, anon, authenticated;

create or replace function private.community_role(community uuid, person uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.role from public.community_members m where m.community_id = community and m.user_id = person;
$$;
revoke all on function private.community_role(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. Making, editing and deleting a community
-- ---------------------------------------------------------------------
create or replace function public.create_community(name text, handle text, description text, topic text, expected_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  clean_name text := btrim(coalesce(name, ''));
  clean_handle text := lower(btrim(coalesce(handle, ''), ' @'));
  clean_about text := btrim(coalesce(description, ''));
  new_id uuid;
begin
  if char_length(clean_name) < 3 or char_length(clean_name) > 50 then
    raise exception 'The name needs 3 to 50 characters';
  end if;
  if clean_handle !~ '^[a-z0-9_]{3,30}$' then
    raise exception 'The @handle needs 3 to 30 letters, numbers or _';
  end if;
  if char_length(clean_about) > 300 then raise exception 'The description can be 300 characters at most'; end if;
  if topic is null or not (topic = any (private.community_topics())) then raise exception 'Pick a topic'; end if;
  perform private.check_community_text(clean_about);
  perform private.check_community_text(clean_name);
  -- One at a time per person, so the daily limit can't be passed by tapping fast.
  perform pg_advisory_xact_lock(hashtextextended('community-create:' || me::text, 0));
  if (select count(*) from public.communities c where c.creator_id = me and c.created_at > now() - interval '1 day') >= 3 then
    raise exception 'You can make 3 communities a day – try again tomorrow';
  end if;
  if exists (select 1 from public.communities c where c.handle = clean_handle) then
    raise exception 'That @handle is taken – try another one';
  end if;
  insert into public.communities (handle, name, description, topic, creator_id)
  values (clean_handle, clean_name, clean_about, topic, me)
  returning id into new_id;
  insert into public.community_members (community_id, user_id, role) values (new_id, me, 'owner');
  return new_id;
exception when unique_violation then
  raise exception 'That @handle is taken – try another one';
end;
$$;

create or replace function public.update_community(community uuid, name text, description text, topic text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  clean_name text := btrim(coalesce(name, ''));
  clean_about text := btrim(coalesce(description, ''));
begin
  if coalesce(private.community_role(community, me), '') not in ('owner', 'mod') then
    raise exception 'Only the owner and mods can edit this community';
  end if;
  if char_length(clean_name) < 3 or char_length(clean_name) > 50 then
    raise exception 'The name needs 3 to 50 characters';
  end if;
  if char_length(clean_about) > 300 then raise exception 'The description can be 300 characters at most'; end if;
  if topic is null or not (topic = any (private.community_topics())) then raise exception 'Pick a topic'; end if;
  perform private.check_community_text(clean_about);
  perform private.check_community_text(clean_name);
  update public.communities c set name = clean_name, description = clean_about, topic = update_community.topic
   where c.id = community;
end;
$$;

create or replace function public.delete_community(community uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
begin
  if private.community_role(community, me) is distinct from 'owner' then
    raise exception 'Only the owner can delete this community';
  end if;
  delete from public.communities c where c.id = community;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Joining, leaving, roles and removing people
-- ---------------------------------------------------------------------
create or replace function public.join_community(community uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
begin
  perform 1 from public.communities c where c.id = community for key share;
  if not found then raise exception 'That community is gone'; end if;
  if exists (select 1 from private.community_bans b where b.community_id = community and b.user_id = me) then
    raise exception 'You can''t join this community';
  end if;
  insert into public.community_members (community_id, user_id, role) values (community, me, 'member')
  on conflict (community_id, user_id) do nothing;
end;
$$;

create or replace function public.leave_community(community uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
begin
  if private.community_role(community, me) = 'owner' then
    raise exception 'You own this community – give it to someone else first, or delete it';
  end if;
  delete from public.community_members m where m.community_id = community and m.user_id = me;
end;
$$;

-- The owner only. 'mod' / 'member': change someone's role. 'owner': hand the community over (you become a mod).
create or replace function public.set_community_role(community uuid, person uuid, role text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
begin
  if role is null or role not in ('owner', 'mod', 'member') then raise exception 'Pick a role'; end if;
  perform 1 from public.communities c where c.id = community for update;
  if private.community_role(community, me) is distinct from 'owner' then
    raise exception 'Only the owner can change roles';
  end if;
  if person = me then raise exception 'You are the owner'; end if;
  if private.community_role(community, person) is null then raise exception 'They aren''t in this community'; end if;
  if role = 'owner' then
    if private.is_banned(person) then raise exception 'They can''t take over right now'; end if;
    update public.community_members m set role = 'mod' where m.community_id = community and m.user_id = me;
    update public.community_members m set role = 'owner' where m.community_id = community and m.user_id = person;
  else
    update public.community_members m set role = set_community_role.role
     where m.community_id = community and m.user_id = person;
  end if;
end;
$$;

-- The owner removes anyone; a mod removes members. They can't join again.
create or replace function public.remove_from_community(community uuid, person uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  mine text := private.community_role(community, me);
  theirs text := private.community_role(community, person);
begin
  if person = me then raise exception 'Use Leave to leave a community'; end if;
  if coalesce(mine, '') not in ('owner', 'mod') then raise exception 'Only the owner and mods can remove people'; end if;
  if theirs = 'owner' or (mine = 'mod' and theirs = 'mod') then
    raise exception 'You can''t remove them';
  end if;
  delete from public.community_members m where m.community_id = community and m.user_id = person;
  insert into private.community_bans (community_id, user_id) values (community, person)
  on conflict do nothing;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Posts, replies, likes and reports
-- ---------------------------------------------------------------------
create or replace function public.post_in_community(community uuid, body text, reply_to uuid, expected_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  words text := btrim(coalesce(body, ''));
  parent public.community_posts;
  new_id uuid;
begin
  if char_length(words) = 0 then raise exception 'Write something first'; end if;
  if char_length(words) > 280 then raise exception 'A post can be 280 characters at most'; end if;
  if private.community_role(community, me) is null then raise exception 'Join this community to post in it'; end if;
  if reply_to is not null then
    select * into parent from public.community_posts p where p.id = post_in_community.reply_to;
    if not found or parent.community_id is distinct from community or parent.reply_to is not null
       or (parent.hidden and parent.user_id <> me) or private.is_blocked(me, parent.user_id) then
      raise exception 'That post is gone';
    end if;
  end if;
  perform private.check_community_text(words);
  -- One at a time per person, so the limits can't be passed by tapping fast.
  perform pg_advisory_xact_lock(hashtextextended('community-post:' || me::text, 0));
  if (select count(*) from public.community_posts p where p.user_id = me and p.created_at > now() - interval '10 minutes') >= 20
     or (select count(*) from public.community_posts p where p.user_id = me and p.created_at > now() - interval '1 day') >= 300 then
    raise exception 'Slow down – you''ve posted a lot. Try again in a few minutes';
  end if;
  insert into public.community_posts (community_id, user_id, reply_to, body)
  values (community, me, post_in_community.reply_to, words)
  returning id into new_id;
  return new_id;
end;
$$;

-- Your own post, or any post in a community where you are the owner or a mod.
create or replace function public.delete_community_post(post uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  p public.community_posts;
begin
  select * into p from public.community_posts x where x.id = post;
  if not found then return; end if;
  if p.user_id <> me and coalesce(private.community_role(p.community_id, me), '') not in ('owner', 'mod') then
    raise exception 'You can only delete your own posts';
  end if;
  delete from public.community_posts x where x.id = post;
end;
$$;

create or replace function public.like_community_post(post uuid, liked boolean, expected_user_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  p public.community_posts;
begin
  select * into p from public.community_posts x where x.id = post;
  if not found or (p.hidden and p.user_id <> me) or private.is_blocked(me, p.user_id) then
    raise exception 'That post is gone';
  end if;
  if coalesce(liked, false) then
    insert into public.community_likes (post_id, user_id) values (post, me) on conflict do nothing;
  else
    delete from public.community_likes l where l.post_id = post and l.user_id = me;
  end if;
  return (select x.like_count from public.community_posts x where x.id = post);
end;
$$;

create or replace function public.report_community_post(post uuid, reason text, details text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  p public.community_posts;
  place text;
  added integer;
begin
  select * into p from public.community_posts x where x.id = post;
  if not found or p.user_id = me or p.hidden or private.is_blocked(me, p.user_id) then
    raise exception 'This can''t be reported - it is gone or you can''t see it';
  end if;
  insert into private.community_post_reports (post_id, reporter_id) values (post, me) on conflict do nothing;
  get diagnostics added = row_count;
  if added = 0 then return; end if;   -- you already reported it
  select c.handle into place from public.communities c where c.id = p.community_id;
  insert into public.reports (reporter_id, reported_user_id, content_type, content_id, reason, details)
  values (me, p.user_id, 'user', p.user_id, left(coalesce(nullif(btrim(reason), ''), 'Other'), 100),
          left('Community post ' || p.id::text || ' in @' || coalesce(place, '?') || ': "' || p.body || '"'
               || coalesce(chr(10) || nullif(btrim(details), ''), ''), 1000));
  -- 3 different people: hidden until the owner of Peekaboo looks at it.
  perform pg_advisory_xact_lock(hashtextextended('community-post-report:' || post::text, 0));
  if (select count(*) from private.community_post_reports r where r.post_id = post) >= 3 then
    update public.community_posts x set hidden = true where x.id = post and not x.hidden;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Who can run what
-- ---------------------------------------------------------------------
revoke all on function public.create_community(text, text, text, text, uuid) from public, anon;
revoke all on function public.update_community(uuid, text, text, text, uuid) from public, anon;
revoke all on function public.delete_community(uuid, uuid) from public, anon;
revoke all on function public.join_community(uuid, uuid) from public, anon;
revoke all on function public.leave_community(uuid, uuid) from public, anon;
revoke all on function public.set_community_role(uuid, uuid, text, uuid) from public, anon;
revoke all on function public.remove_from_community(uuid, uuid, uuid) from public, anon;
revoke all on function public.post_in_community(uuid, text, uuid, uuid) from public, anon;
revoke all on function public.delete_community_post(uuid, uuid) from public, anon;
revoke all on function public.like_community_post(uuid, boolean, uuid) from public, anon;
revoke all on function public.report_community_post(uuid, text, text, uuid) from public, anon;
grant execute on function public.create_community(text, text, text, text, uuid) to authenticated;
grant execute on function public.update_community(uuid, text, text, text, uuid) to authenticated;
grant execute on function public.delete_community(uuid, uuid) to authenticated;
grant execute on function public.join_community(uuid, uuid) to authenticated;
grant execute on function public.leave_community(uuid, uuid) to authenticated;
grant execute on function public.set_community_role(uuid, uuid, text, uuid) to authenticated;
grant execute on function public.remove_from_community(uuid, uuid, uuid) to authenticated;
grant execute on function public.post_in_community(uuid, text, uuid, uuid) to authenticated;
grant execute on function public.delete_community_post(uuid, uuid) to authenticated;
grant execute on function public.like_community_post(uuid, boolean, uuid) to authenticated;
grant execute on function public.report_community_post(uuid, text, text, uuid) to authenticated;

commit;
