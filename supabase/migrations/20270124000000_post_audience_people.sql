-- =====================================================================
-- Choose who sees a post: "Specific people" (the owner, 6 Dec 2026). Safe to run more than once.
--
-- When you post, "Who sees this?" now has three answers:
--   * All friends      – as before (posts.audience = 'everyone': your account's privacy setting decides);
--   * Close friends    – as before (posts.audience = 'close_friends': the list in Settings);
--   * Specific people  – NEW: only the friends you tick for this one post.
--
-- How "Specific people" is stored: the post's audience says 'list:<id>', and public.audience_people holds who is
-- on that list. Every rule that already decides who may see a post or a story asks ONE question,
-- private.in_audience(poster, audience) – the feed, the profile grid, a single post, its photo and video files and
-- the blurry preview, likes, comments, comment likes, activity, dare votes and reports. This file teaches that one
-- function about lists, so all of those follow at once and a person outside the audience can never load the post.
--
-- The rules of a list:
-- * Only the poster can make it (public.save_audience_list), and only with their accepted friends who aren't
--   blocked either way. At least 1, at most 50.
-- * Only the poster can read who is on it. The people on it are never told who else is (they can ask how MANY,
--   so the app can say "Just you" – public.audience_info).
-- * Someone on the list who stops being a friend stops seeing the post, and comes off every list (both ways).
-- * A list is never changed after it is made. Deleting your account deletes your lists.
--
-- Also here, so nothing counts people who couldn't see a post:
-- * "Who peeked" (public.mark_drop_seen) only writes down someone the post was shared with.
-- * The number of posts on a profile (public.get_profile_stats) only counts the posts you may see.
--
-- What does NOT change: posting to close friends or to one person is still a post – it still counts for your
-- drop, your dare, your streaks and Group Peek, which never looked at who a post was shared with.
--
-- * The App Store app from before the update keeps working: it only knows the first two answers, and a post
--   shared with specific people that it is allowed to see shows there without a label.
-- * It only uses things that are live (private.are_friends, is_blocked, can_see_post, drop_open_for,
--   group_holds_drop).
--
-- Emergency off switch (SQL Editor): nobody can make a NEW "Specific people" post (the app hides that choice).
-- Posts already shared that way stay limited to their people.
--   revoke execute on function public.save_audience_list(uuid, uuid[], uuid) from authenticated;
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- Who is on each "Specific people" list. One row for each person on a list.
create table if not exists public.audience_people (
  list_id uuid not null,
  owner uuid not null references public.profiles (id) on delete cascade,
  member uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (list_id, member),
  constraint audience_people_not_yourself check (owner <> member)
);
create index if not exists audience_people_member_owner on public.audience_people (member, owner);
create index if not exists audience_people_owner on public.audience_people (owner);
alter table public.audience_people enable row level security;
revoke all on table public.audience_people from public, anon, authenticated;
-- The poster can read their own lists. Nobody else can read any row, and nobody can write the table directly.
grant select on table public.audience_people to authenticated;
drop policy if exists "You can see the lists you made" on public.audience_people;
create policy "You can see the lists you made" on public.audience_people for select to authenticated
  using (owner = (select auth.uid()));

-- A post or a story is for everyone, for close friends, or for one list.
alter table public.posts drop constraint if exists posts_audience_check;
alter table public.posts add constraint posts_audience_check check (
  audience in ('everyone', 'close_friends')
  or audience ~ '^list:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
);
alter table public.stories drop constraint if exists stories_audience_check;
alter table public.stories add constraint stories_audience_check check (
  audience in ('everyone', 'close_friends')
  or audience ~ '^list:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
);

-- Is the person asking allowed to see something `poster` shared with `who`?
-- 'everyone' → yes (the other rules decide the rest); your own → yes; 'close_friends' → only if you are on their
-- close friends list; 'list:<id>' → only if you are on that list of theirs AND still their friend.
-- Anything else → no.
create or replace function private.in_audience(poster uuid, who text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when who = 'everyone' then true
    when poster = auth.uid() then true
    when who = 'close_friends' then
      exists (select 1 from public.close_friends c where c.owner = poster and c.friend = auth.uid())
    when who like 'list:%' then
      exists (select 1 from public.audience_people a
               where a.member = auth.uid() and a.owner = poster and a.list_id::text = substr(who, 6))
      and private.are_friends(poster, auth.uid())
    else false
  end;
$$;
revoke all on function private.in_audience(uuid, text) from public, anon;
grant execute on function private.in_audience(uuid, text) to authenticated;

-- Makes a "Specific people" list for one send. The phone picks the id, so a send that is tried again makes the
-- same list (and never a second one). People who aren't your friends (or are blocked) are left out; if nobody is
-- left, it says so. Gives back how many people are on the list.
-- expected_user_id: the account the screen belongs to (a phone that just switched accounts changes nothing).
create or replace function public.save_audience_list(list uuid, people uuid[], expected_user_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  allowed uuid[];
  size integer;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if list is null then
    raise exception 'Pick who sees it';
  end if;
  -- one at a time for each person, so two tries of the same send can't both write
  perform pg_advisory_xact_lock(hashtextextended('audience_list:' || me::text, 0));

  if exists (select 1 from public.audience_people a where a.list_id = list and a.owner <> me) then
    raise exception 'Pick who sees it';
  end if;
  -- already made (the send is being tried again): leave it exactly as it is
  select count(*)::integer into size from public.audience_people a where a.list_id = list and a.owner = me;
  if size > 0 then
    return size;
  end if;

  select coalesce(array_agg(distinct p), '{}') into allowed
    from unnest(coalesce(people, '{}'::uuid[])) as p
   where p is not null and p <> me
     and private.are_friends(me, p) and not private.is_blocked(me, p);
  size := coalesce(array_length(allowed, 1), 0);
  if size = 0 then
    raise exception 'Pick at least one friend';
  end if;
  if size > 50 then
    raise exception 'You can pick up to 50 friends';
  end if;

  -- tidy up: your lists from before yesterday that no post or story of yours uses any more
  delete from public.audience_people a
   where a.owner = me and a.created_at < now() - interval '1 day'
     and not exists (select 1 from public.posts p where p.user_id = me and p.audience = 'list:' || a.list_id::text)
     and not exists (select 1 from public.stories s where s.user_id = me and s.audience = 'list:' || a.list_id::text);

  insert into public.audience_people (list_id, owner, member)
  select list, me, p from unnest(allowed) as p
  on conflict (list_id, member) do nothing;
  return size;
end;
$$;
revoke execute on function public.save_audience_list(uuid, uuid[], uuid) from public, anon;
grant execute on function public.save_audience_list(uuid, uuid[], uuid) to authenticated;

-- What the app needs to write the little label on a post: for each list asked about,
--   { "list": id, "size": how many people, "mine": true|false, "people": [ids] }
-- "people" is only there for the poster. Someone on the list only learns how many – never who.
-- Lists you aren't on (and didn't make) are simply left out.
create or replace function public.audience_info(lists uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(one.info), '[]'::jsonb)
    from (
      select case
               when bool_or(a.owner = auth.uid()) then
                 jsonb_build_object('list', a.list_id, 'size', count(*), 'mine', true,
                                    'people', jsonb_agg(a.member order by a.created_at, a.member))
               else jsonb_build_object('list', a.list_id, 'size', count(*), 'mine', false)
             end as info
        from public.audience_people a
       where auth.uid() is not null
         and a.list_id = any (coalesce(lists, '{}'::uuid[]))
       group by a.list_id
      having bool_or(a.owner = auth.uid())
          or bool_or(a.member = auth.uid() and private.are_friends(a.owner, auth.uid()))
    ) one;
$$;
revoke execute on function public.audience_info(uuid[]) from public, anon;
grant execute on function public.audience_info(uuid[]) to authenticated;

-- When a friendship ends (unfriending, or a block – which ends the friendship), the two come off each other's lists.
create or replace function private.audience_unfriended()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.audience_people a
   where (a.owner = old.requester_id and a.member = old.addressee_id)
      or (a.owner = old.addressee_id and a.member = old.requester_id);
  return old;
end;
$$;
revoke all on function private.audience_unfriended() from public, anon, authenticated;
drop trigger if exists friendships_audience_unfriended on public.friendships;
create trigger friendships_audience_unfriended
  after delete on public.friendships
  for each row execute function private.audience_unfriended();

-- "Who peeked": writes down that you looked at someone's drop. Now only for a post that was shared with you
-- (before: any post of someone whose posts you can see). Everything else is as it was.
create or replace function public.mark_drop_seen(post uuid, did_reveal boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  owner uuid;
  day date;
begin
  select p.user_id, p.drop_day into owner, day from public.posts p where p.id = post;
  if me is null or owner is null or day is null or owner = me or not private.can_see_post(post) then
    return;
  end if;
  if did_reveal and (
    not private.drop_open_for(me, day)
    or private.group_holds_drop(me, owner, day)
  ) then
    did_reveal := false;
  end if;
  insert into public.drop_views as v (post_id, viewer_id, revealed, revealed_at)
  values (post, me, did_reveal, case when did_reveal then now() end)
  on conflict (post_id, viewer_id) do update
    set revealed = true, revealed_at = now()
    where excluded.revealed and not v.revealed;
end;
$$;
revoke execute on function public.mark_drop_seen(uuid, boolean) from public, anon;
grant execute on function public.mark_drop_seen(uuid, boolean) to authenticated;

-- The numbers on a profile. Posts: only the ones shared with you (your own profile: all of them).
create or replace function public.get_profile_stats(target uuid)
returns table (posts bigint, friends bigint) language sql stable security definer set search_path = '' as $$
  select
    (select count(*) from public.posts p where p.user_id = target and private.in_audience(p.user_id, p.audience)),
    (select count(*) from public.friendships
       where status = 'accepted' and target in (requester_id, addressee_id));
$$;

commit;
