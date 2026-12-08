-- =====================================================================
-- 📦 Save a post to your Keeps (the owner, 8 Dec 2026: "add ... options to save posts to keeps"). Safe to run more
-- than once.
--
-- * Any post you can see (yours or a friend's) can be saved from its ⋯ menu. It then shows in Keeps, under
--   "Saved posts". Only you see what you saved. Nobody is told.
-- * It is a bookmark, NOT a copy: the photo stays the poster's. If they delete the post, change who sees it, or one
--   of you blocks the other or unfriends, the post is gone from your Keeps too (the posts' own rules decide, every
--   time the list is loaded). The saved row itself is deleted with the post or with either account.
-- * You can only save a post you can see right now (private.can_see_post – the same rule as liking it).
-- * No new function. One table, three rules.
--
-- Emergency off switch (SQL Editor): the app hides "Save to Keeps" when it can't use the table.
--   revoke all on public.kept_posts from authenticated;
-- To bring it back (running this file again brings it back too):
--   grant select, insert, delete on public.kept_posts to authenticated;
-- =====================================================================
begin;
set local lock_timeout = '15s';

create table if not exists public.kept_posts (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists kept_posts_user_created_idx on public.kept_posts (user_id, created_at desc);
-- So deleting a post finds its saved rows quickly.
create index if not exists kept_posts_post_idx on public.kept_posts (post_id);
alter table public.kept_posts enable row level security;

-- App users may read, add and remove their own saves – never change one. Visitors get nothing.
revoke all on table public.kept_posts from anon, authenticated;
grant select, insert, delete on table public.kept_posts to authenticated;

drop policy if exists "You see only your own saved posts" on public.kept_posts;
create policy "You see only your own saved posts" on public.kept_posts for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "You can save posts you can see" on public.kept_posts;
create policy "You can save posts you can see" on public.kept_posts for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_see_post(post_id));

drop policy if exists "You can take a post out of your Keeps" on public.kept_posts;
create policy "You can take a post out of your Keeps" on public.kept_posts for delete to authenticated
  using (user_id = (select auth.uid()));

commit;
