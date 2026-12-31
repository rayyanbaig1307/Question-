-- Comments 💬 and hearts ♡ on a journal page (31 Dec 2026, the owner: "allow people to comment under other people's notebooks
-- … and to view them").
--
-- * Anyone who can see a journal page can read its comments and write one (never on an "only me" page of
--   someone else – they can't see it).
-- * Everything goes through the functions below; nobody reads or writes the table itself.
-- * You never see comments from someone you blocked or who blocked you, or from a banned person.
-- * You can delete your own comment; the owner of the journal can delete any comment on their pages.
-- * A comment reported by 3 different people is hidden. A report is filed about the person with the words in it.
-- * Limits: 300 letters, 100 comments a day per person, 500 per page.
-- * The owner gets a push by the same rule as comments on a post (private.may_push_comment).
--
--   public.journal_comments_of(entry)                              -> the comments, oldest first
--   public.add_journal_comment(entry, body, expected_user_id)      -> the new comment's id
--   public.delete_journal_comment(comment, expected_user_id)       -> nothing
--   public.report_journal_comment(comment, reason, expected_user_id) -> nothing
--   public.set_journal_like(entry, liked, expected_user_id)        -> nothing (a small pencil heart ♡)
--   public.journal_marks(person)                                   -> hearts and comment counts for each page
--
-- Safe to run again.
begin;

create table if not exists public.journal_comments (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.journal_entries (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  body text not null constraint journal_comments_body
    check (char_length(body) between 1 and 300 and body = btrim(body)),
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists journal_comments_entry_idx on public.journal_comments (entry_id, created_at);
create index if not exists journal_comments_user_idx on public.journal_comments (user_id, created_at);

create table if not exists private.journal_comment_reports (
  comment_id uuid not null,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, reporter_id)
);
create index if not exists journal_comment_reports_reporter_idx on private.journal_comment_reports (reporter_id);

-- Nobody touches the tables directly: no policies, no rights.
alter table public.journal_comments enable row level security;
alter table private.journal_comment_reports enable row level security;
revoke all on table public.journal_comments from public, anon, authenticated;
revoke all on table private.journal_comment_reports from public, anon, authenticated;

-- May the person asking see this journal page at all?
create or replace function private.can_open_journal_entry(entry uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.journal_entries e
     where e.id = entry
       and (e.user_id = auth.uid() or (not e.hidden and private.can_see_journal(e.user_id, e.audience)))
  );
$$;
revoke all on function private.can_open_journal_entry(uuid) from public, anon, authenticated;

create or replace function public.journal_comments_of(entry uuid)
returns table (id uuid, user_id uuid, username text, display_name text, avatar_path text, body text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.id, c.user_id, p.username::text, p.display_name, p.avatar_path, c.body, c.created_at
    from public.journal_comments c
    join public.profiles p on p.id = c.user_id
   where c.entry_id = entry
     and private.can_open_journal_entry(entry)
     and (c.user_id = auth.uid()
          or (not c.hidden and not private.is_banned(c.user_id) and not private.is_blocked(c.user_id, auth.uid())))
   order by c.created_at
   limit 500;
$$;

create or replace function public.add_journal_comment(entry uuid, body text, expected_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  words text := btrim(coalesce(body, ''));
  owner uuid;
  new_id uuid;
begin
  if not private.can_open_journal_entry(entry) then raise exception 'That page is gone or you can''t see it'; end if;
  if words = '' then raise exception 'Write something first'; end if;
  if char_length(words) > 300 then raise exception 'That is too long - make it a bit shorter'; end if;
  perform private.check_community_text(words);
  select e.user_id into owner from public.journal_entries e where e.id = entry;
  if private.is_blocked(me, owner) then raise exception 'You can''t comment here' using errcode = '42501'; end if;
  -- One at a time per person, so the limits can't be passed by tapping fast.
  perform pg_advisory_xact_lock(hashtextextended('journal-comment:' || me::text, 0));
  if (select count(*) from public.journal_comments c where c.user_id = me and c.created_at > now() - interval '1 day') >= 100 then
    raise exception 'That''s a lot for one day - try again tomorrow';
  end if;
  if (select count(*) from public.journal_comments c where c.entry_id = entry) >= 500 then
    raise exception 'This page is full of comments';
  end if;
  insert into public.journal_comments (entry_id, user_id, body) values (entry, me, words) returning id into new_id;
  if private.may_push_comment(me, owner) then
    perform private.send_push(owner, 'comments', private.push_name(me), 'Wrote in your journal: ' || left(words, 120),
      jsonb_build_object('type', 'journal', 'person', owner));
  end if;
  return new_id;
end;
$$;

create or replace function public.delete_journal_comment(comment uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Please log in again'; end if;
  if me is distinct from expected_user_id then raise exception 'Your login has changed - please try again'; end if;
  delete from public.journal_comments c
   where c.id = comment
     and (c.user_id = me or exists (select 1 from public.journal_entries e where e.id = c.entry_id and e.user_id = me));
end;
$$;

create or replace function public.report_journal_comment(comment uuid, reason text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  c public.journal_comments;
  added integer;
begin
  select * into c from public.journal_comments x where x.id = comment;
  if not found or c.user_id = me or c.hidden or not private.can_open_journal_entry(c.entry_id) then
    raise exception 'This can''t be reported - it is gone or you can''t see it';
  end if;
  insert into private.journal_comment_reports (comment_id, reporter_id) values (comment, me) on conflict do nothing;
  get diagnostics added = row_count;
  if added = 0 then return; end if;   -- you already reported it
  insert into public.reports (reporter_id, reported_user_id, content_type, content_id, reason, details)
  values (me, c.user_id, 'user', c.user_id, left(coalesce(nullif(btrim(reason), ''), 'Other'), 100),
          left('Journal comment ' || c.id::text || ' on page ' || c.entry_id::text || ': "' || c.body || '"', 1000));
  perform pg_advisory_xact_lock(hashtextextended('journal-comment-report:' || comment::text, 0));
  if (select count(*) from private.journal_comment_reports r where r.comment_id = comment) >= 3 then
    update public.journal_comments x set hidden = true where x.id = comment and not x.hidden;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Likes ♡: a small pencil heart on a page. One per person per page. Anyone who can see the page can leave one
-- (also on their own). Nobody reads the table; the numbers come from journal_marks.
-- ---------------------------------------------------------------------------
create table if not exists public.journal_likes (
  entry_id uuid not null references public.journal_entries (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (entry_id, user_id)
);
create index if not exists journal_likes_user_idx on public.journal_likes (user_id);
alter table public.journal_likes enable row level security;
revoke all on table public.journal_likes from public, anon, authenticated;

create or replace function public.set_journal_like(entry uuid, liked boolean, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  owner uuid;
  added integer;
begin
  if not coalesce(liked, false) then
    delete from public.journal_likes l where l.entry_id = entry and l.user_id = me;
    return;
  end if;
  if not private.can_open_journal_entry(entry) then raise exception 'That page is gone or you can''t see it'; end if;
  select e.user_id into owner from public.journal_entries e where e.id = entry;
  if private.is_blocked(me, owner) then raise exception 'You can''t do that here' using errcode = '42501'; end if;
  insert into public.journal_likes (entry_id, user_id) values (entry, me) on conflict do nothing;
  get diagnostics added = row_count;
  if added = 1 and private.may_push_comment(me, owner) then
    perform private.send_push(owner, 'likes', private.push_name(me), 'Left a heart in your journal ♡',
      jsonb_build_object('type', 'journal', 'person', owner));
  end if;
end;
$$;

-- For every page of someone's journal that you can see: how many hearts, is one of them yours, how many comments.
create or replace function public.journal_marks(person uuid)
returns table (entry_id uuid, likes integer, liked boolean, comments integer)
language sql stable security definer set search_path = '' as $$
  select e.id,
         (select count(*)::int from public.journal_likes l where l.entry_id = e.id),
         exists (select 1 from public.journal_likes l where l.entry_id = e.id and l.user_id = auth.uid()),
         (select count(*)::int from public.journal_comments c
           where c.entry_id = e.id
             and (c.user_id = auth.uid()
                  or (not c.hidden and not private.is_banned(c.user_id) and not private.is_blocked(c.user_id, auth.uid()))))
    from public.journal_entries e
   where e.user_id = person
     and auth.uid() is not null
     and (e.user_id = auth.uid() or (not e.hidden and private.can_see_journal(e.user_id, e.audience)));
$$;

revoke all on function public.set_journal_like(uuid, boolean, uuid) from public, anon;
revoke all on function public.journal_marks(uuid) from public, anon;
grant execute on function public.set_journal_like(uuid, boolean, uuid) to authenticated;
grant execute on function public.journal_marks(uuid) to authenticated;

revoke all on function public.journal_comments_of(uuid) from public, anon;
revoke all on function public.add_journal_comment(uuid, text, uuid) from public, anon;
revoke all on function public.delete_journal_comment(uuid, uuid) from public, anon;
revoke all on function public.report_journal_comment(uuid, text, uuid) from public, anon;
grant execute on function public.journal_comments_of(uuid) to authenticated;
grant execute on function public.add_journal_comment(uuid, text, uuid) to authenticated;
grant execute on function public.delete_journal_comment(uuid, uuid) to authenticated;
grant execute on function public.report_journal_comment(uuid, text, uuid) to authenticated;

commit;
