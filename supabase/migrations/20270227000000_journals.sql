-- =====================================================================
-- Journals 📓 (the owner, 28 Dec 2026: "people can tweet inside the book … also write text … add pictures to it
-- and show other people"). Safe to run more than once.
--
-- Everyone has one journal: a little book on their profile. A page can hold three kinds of things:
-- * 'tweet' – a short post (up to 280 characters), shown in a little window with your picture and name. It can
--             have a photo.
-- * 'note'  – words written straight on the page, like handwriting (up to 600 characters).
-- * 'photo' – a picture taped on the page, with a few words under it if you like (up to 140 characters).
--
-- Who sees a page (audience), picked for each one:
-- * 'me' – only you.   * 'friends' – people you follow who follow you back (the usual choice).
-- * 'everyone' – whoever may see your 'everyone' posts (private.can_see_posts: a private account = followers only).
-- Never anyone you blocked or who blocked you, and nothing of a banned account.
--
-- Rules:
-- * Nobody writes the table directly – only the functions below, and each checks who you are.
-- * Photos go in their own private store "journal" (JPEG, 8 MB at most), in your own folder. A photo opens only for
--   people who can see the page it is on.
-- * 'everyone' pages can't have links or phone numbers (the same rule as communities).
-- * Speed limits: 60 things a day, 1,000 in one journal, 1,200 photo files in one folder.
-- * Reports: a report about the person is filed with the page's words in it; 3 different people hide the page.
--   A photo that was reported can't be deleted by its owner from the store until it was looked at (the page itself
--   can be deleted; then nobody but the owner of Peekaboo can still find the picture).
--
-- Functions for the app (all need a login):
--   public.add_journal_entry(kind, body, photo, audience, expected_user_id)  -> the new entry's id
--   public.edit_journal_entry(entry, body, audience, expected_user_id)       -> nothing
--   public.delete_journal_entry(entry, expected_user_id)                     -> nothing
--   public.report_journal_entry(entry, reason, expected_user_id)             -> nothing
--
-- Emergency off switch (SQL Editor):
--   revoke execute on function public.add_journal_entry(text, text, text, text, uuid) from authenticated;
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- 1. The table
create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null constraint journal_entries_kind check (kind in ('tweet', 'note', 'photo')),
  body text not null default '',
  photo_path text,
  audience text not null default 'friends' constraint journal_entries_audience check (audience in ('me', 'friends', 'everyone')),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  constraint journal_entries_photo_path check (
    photo_path is null
    or photo_path ~ ('^' || user_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
  ),
  constraint journal_entries_shape check (
    (kind = 'tweet' and char_length(body) <= 280 and (char_length(btrim(body)) >= 1 or photo_path is not null))
    or (kind = 'note' and char_length(body) <= 600 and char_length(btrim(body)) >= 1 and photo_path is null)
    or (kind = 'photo' and char_length(body) <= 140 and photo_path is not null)
  )
);
create index if not exists journal_entries_user_idx on public.journal_entries (user_id, created_at);
create unique index if not exists journal_entries_photo_idx on public.journal_entries (photo_path) where photo_path is not null;

-- Who reported what. Kept when the page is deleted (no link to the table), so the photo stays for the report.
create table if not exists private.journal_reports (
  entry_id uuid not null,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  photo_path text,
  created_at timestamptz not null default now(),
  primary key (entry_id, reporter_id)
);
create index if not exists journal_reports_photo_idx on private.journal_reports (photo_path) where photo_path is not null;
create index if not exists journal_reports_reporter_idx on private.journal_reports (reporter_id);

-- 2. Who can see a page
create or replace function private.can_see_journal(owner uuid, audience text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    owner = auth.uid()
    or (
      not private.is_banned(auth.uid()) and not private.is_banned(owner)
      and not private.is_blocked(owner, auth.uid())
      and case audience
            when 'friends' then private.are_friends(owner, auth.uid())
            when 'everyone' then private.can_see_posts(owner)
            else false
          end
    )
  );
$$;
revoke all on function private.can_see_journal(uuid, text) from public, anon, authenticated;
grant execute on function private.can_see_journal(uuid, text) to authenticated;

alter table public.journal_entries enable row level security;
alter table private.journal_reports enable row level security;
drop policy if exists "Journal pages are for the people they were shared with" on public.journal_entries;
create policy "Journal pages are for the people they were shared with"
  on public.journal_entries for select to authenticated
  using (user_id = (select auth.uid()) or (not hidden and private.can_see_journal(user_id, audience)));
revoke all on table public.journal_entries from anon;
revoke insert, update, delete, truncate, references, trigger on table public.journal_entries from authenticated;
grant select on table public.journal_entries to authenticated;
revoke all on table private.journal_reports from public, anon, authenticated;

-- 3. The photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('journal', 'journal', false, 8388608, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_read_journal_photo(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    split_part(object_name, '/', 1) = auth.uid()::text
    or exists (
      select 1 from public.journal_entries e
       where e.photo_path = object_name and not e.hidden and private.can_see_journal(e.user_id, e.audience)
    )
  );
$$;
revoke all on function private.can_read_journal_photo(text) from public, anon, authenticated;
grant execute on function private.can_read_journal_photo(text) to authenticated;

create or replace function private.journal_room_left()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select count(*) from storage.objects o
           where o.bucket_id = 'journal' and split_part(o.name, '/', 1) = auth.uid()::text) < 1200;
$$;
revoke all on function private.journal_room_left() from public, anon, authenticated;
grant execute on function private.journal_room_left() to authenticated;

create or replace function private.journal_photo_reported(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.journal_reports r where r.photo_path = object_name);
$$;
revoke all on function private.journal_photo_reported(text) from public, anon, authenticated;
grant execute on function private.journal_photo_reported(text) to authenticated;

drop policy if exists "You can upload your own journal photos" on storage.objects;
create policy "You can upload your own journal photos" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'journal'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.journal_room_left()
  );
drop policy if exists "Journal photos are for the people who can see the page" on storage.objects;
create policy "Journal photos are for the people who can see the page" on storage.objects for select to authenticated
  using (bucket_id = 'journal' and private.can_read_journal_photo(name));
drop policy if exists "You can delete your own journal photos" on storage.objects;
create policy "You can delete your own journal photos" on storage.objects for delete to authenticated
  using (
    bucket_id = 'journal'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not private.journal_photo_reported(name)
  );

-- 4. Doing things
create or replace function public.add_journal_entry(kind text, body text, photo text, audience text, expected_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  words text := btrim(coalesce(body, ''));
  new_id uuid;
begin
  if kind is null or kind not in ('tweet', 'note', 'photo') then raise exception 'Pick what to add'; end if;
  if audience is null or audience not in ('me', 'friends', 'everyone') then raise exception 'Pick who can see it'; end if;
  if char_length(words) > (case kind when 'tweet' then 280 when 'note' then 600 else 140 end) then
    raise exception 'That is too long - make it a bit shorter';
  end if;
  if kind = 'note' and photo is not null then raise exception 'A note is only words'; end if;
  if kind = 'photo' and photo is null then raise exception 'Pick a photo first'; end if;
  if words = '' and photo is null then raise exception 'Write something first'; end if;
  if photo is not null then
    if split_part(photo, '/', 1) <> me::text
       or not exists (select 1 from storage.objects o where o.bucket_id = 'journal' and o.name = photo) then
      raise exception 'That photo did not upload - try again';
    end if;
    if exists (select 1 from public.journal_entries e where e.photo_path = photo) then
      raise exception 'That photo is already in your journal';
    end if;
  end if;
  if audience = 'everyone' then perform private.check_community_text(words); end if;
  -- One at a time per person, so the limits can't be passed by tapping fast.
  perform pg_advisory_xact_lock(hashtextextended('journal:' || me::text, 0));
  if (select count(*) from public.journal_entries e where e.user_id = me and e.created_at > now() - interval '1 day') >= 60 then
    raise exception 'That''s a lot for one day - try again tomorrow';
  end if;
  if (select count(*) from public.journal_entries e where e.user_id = me) >= 1000 then
    raise exception 'Your journal is full - delete something old first';
  end if;
  insert into public.journal_entries (user_id, kind, body, photo_path, audience)
  values (me, add_journal_entry.kind, words, photo, add_journal_entry.audience)
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.edit_journal_entry(entry uuid, body text, audience text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  words text := btrim(coalesce(body, ''));
  e public.journal_entries;
begin
  select * into e from public.journal_entries x where x.id = entry and x.user_id = me for update;
  if not found then raise exception 'That page is gone'; end if;
  if audience is null or audience not in ('me', 'friends', 'everyone') then raise exception 'Pick who can see it'; end if;
  if char_length(words) > (case e.kind when 'tweet' then 280 when 'note' then 600 else 140 end) then
    raise exception 'That is too long - make it a bit shorter';
  end if;
  if words = '' and e.photo_path is null then raise exception 'Write something first'; end if;
  if audience = 'everyone' then perform private.check_community_text(words); end if;
  update public.journal_entries x set body = words, audience = edit_journal_entry.audience where x.id = entry;
end;
$$;

create or replace function public.delete_journal_entry(entry uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Please log in again'; end if;
  if me is distinct from expected_user_id then raise exception 'Your login has changed - please try again'; end if;
  delete from public.journal_entries x where x.id = entry and x.user_id = me;
end;
$$;

create or replace function public.report_journal_entry(entry uuid, reason text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.community_me(expected_user_id);
  e public.journal_entries;
  added integer;
begin
  select * into e from public.journal_entries x where x.id = entry;
  if not found or e.user_id = me or e.hidden or not private.can_see_journal(e.user_id, e.audience) then
    raise exception 'This can''t be reported - it is gone or you can''t see it';
  end if;
  insert into private.journal_reports (entry_id, reporter_id, photo_path) values (entry, me, e.photo_path) on conflict do nothing;
  get diagnostics added = row_count;
  if added = 0 then return; end if;   -- you already reported it
  insert into public.reports (reporter_id, reported_user_id, content_type, content_id, reason, details)
  values (me, e.user_id, 'user', e.user_id, left(coalesce(nullif(btrim(reason), ''), 'Other'), 100),
          left('Journal page ' || e.id::text || ' (' || e.kind || ')'
               || coalesce(' photo: journal/' || e.photo_path, '') || ': "' || e.body || '"', 1000));
  perform pg_advisory_xact_lock(hashtextextended('journal-report:' || entry::text, 0));
  if (select count(*) from private.journal_reports r where r.entry_id = entry) >= 3 then
    update public.journal_entries x set hidden = true where x.id = entry and not x.hidden;
  end if;
end;
$$;

revoke all on function public.add_journal_entry(text, text, text, text, uuid) from public, anon;
revoke all on function public.edit_journal_entry(uuid, text, text, uuid) from public, anon;
revoke all on function public.delete_journal_entry(uuid, uuid) from public, anon;
revoke all on function public.report_journal_entry(uuid, text, uuid) from public, anon;
grant execute on function public.add_journal_entry(text, text, text, text, uuid) to authenticated;
grant execute on function public.edit_journal_entry(uuid, text, text, uuid) to authenticated;
grant execute on function public.delete_journal_entry(uuid, uuid) to authenticated;
grant execute on function public.report_journal_entry(uuid, text, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
