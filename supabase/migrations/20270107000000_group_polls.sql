-- =====================================================================
-- Quick polls in group chats 📊 (the owner, 27 Nov 2026). Safe to run more than once.
--
-- * Anyone in a group chat can make a poll: a short question (up to 120 characters) and 2 to 4 short options
--   (up to 40 characters each, no two the same). The word filter checks the question and every option (slurs
--   aren't allowed; swearing is, the same as display names). Normal group chat text stays unfiltered.
-- * A poll is a normal group chat message (kind 'text'). Its text (body) is a readable version made by the server
--   for older app versions: "📊 Poll: Where should we eat?" then "• Pizza", "• Tacos" and "Reopen or update Peekaboo to vote",
--   each on its own line. So App Store and TestFlight builds without the update show it as a normal message, never
--   an empty bubble. The poll itself sits in four new columns on the same row: poll_question, poll_options,
--   poll_counts (the votes for each option, in the same order) and poll_closed_at (empty = still open).
-- * Who sees it: exactly the people who see the message – everyone in the group, but not people blocked with the
--   person who made it (either way). The group chat's own rules already do this; nothing new is needed.
-- * Voting: everyone in the group NOW can vote (also people added later – they already see the whole chat), the
--   person who made it too. One vote each: tap another option to move your vote, tap your own vote again to take
--   it back. Nobody blocked with the person who made it (either way) can vote.
-- * Leaving the group (or being taken out) does NOT take your vote off, on purpose: otherwise everyone would see
--   which total went down the moment you left, and the group's maker (who can take people out and add them back)
--   could find out anyone's vote. You can't change it while you're out of the group. Deleting your account deletes
--   your votes (the totals of polls that are still open are counted again).
-- * Votes are anonymous: everyone sees the totals, you see your own vote, nobody sees who voted for what (in a very
--   small group people may be able to work it out from the totals). The totals sit on the message row, so they go
--   live to everyone in the chat through the live updates the app already listens to. The votes table is NOT live,
--   on purpose (see step 2).
-- * Closing: only the person who made it can close it, for good: the totals stay exactly as they are (even if a voter
--   later deletes their account), and nobody can vote or take a vote back. Deleting it is the normal "Delete for
--   everyone"; its votes go with it. Polls don't run out.
-- * Notifications: a new poll sends the normal group message notification ("👯 Squad" / "Sam: 📊 Poll: Where should
--   we eat?") – the Messages switch, the group mute and blocks work as before. Voting and closing send nothing, so
--   there is no new kind of notification and no new switch.
-- * Only the server writes the poll columns and the votes: post_group_poll, vote_group_poll and close_group_poll.
--   App users can't add or change them (a guard on the message, and no rules for the votes table).
-- * Limits: 5 polls in 10 minutes per person (deleting one doesn't give it back), and 30 vote changes in 10 minutes
--   per person (taking a vote back always works). The private note behind the limits is tidied every hour: lines
--   older than a day are deleted (step 14).
-- * Making the same poll again (the phone makes its id; a lost answer is tried again) keeps one poll, with no second
--   notification and no second count.
-- * Reporting: the normal group message report (content type 'group_message') – the reports list is not changed.
-- * It doesn't need 20261231000000, 20270102000000, 20270104000000, 20270105000000 or 20270106000000: it only uses
--   things that are live. So it is safe to run straight after 20270103000000.
--
-- Emergency off switches (SQL Editor). To switch polls off fully, run all three lines. Only the first one hides the
-- 📊 button; the other two make sending a poll and voting say "Polls aren't available right now".
-- Hide the 📊 button (the app hides it when it can't read the votes table):
--   revoke select on public.group_poll_votes from authenticated;
-- Stop new polls:
--   revoke execute on function public.post_group_poll(uuid, uuid, text, text[], uuid) from authenticated;
-- Stop voting:
--   revoke execute on function public.vote_group_poll(uuid, integer, uuid) from authenticated;
-- (Polls already made still show. Old app versions show them as text.) Running this file again brings it all back.
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The poll's parts on the message row
-- ---------------------------------------------------------------------
alter table public.group_messages
  add column if not exists poll_question text,           -- 1 to 120 characters, already tidied
  add column if not exists poll_options text[],          -- 2 to 4 options, 1 to 40 characters each, no repeats
  add column if not exists poll_counts integer[],        -- the votes for each option, same order (counted again by the server)
  add column if not exists poll_closed_at timestamptz;   -- empty = still open

-- A poll is a text message with a question, 2 to 4 options and a count for each option. Every other message has no
-- poll parts at all. Only built-in functions here, never a private helper: a check needs the right to run what it
-- uses for whoever adds the row, and old app versions add text messages themselves. Every part is true or false,
-- never "unknown" (a check lets "unknown" through). Each option's length and repeats are checked by post_group_poll,
-- the only place that makes polls.
alter table public.group_messages drop constraint if exists group_messages_poll_shape;
alter table public.group_messages add constraint group_messages_poll_shape check (
  (poll_question is null and poll_options is null and poll_counts is null and poll_closed_at is null)
  or (kind = 'text' and poll_question is not null and poll_options is not null and poll_counts is not null
      and char_length(poll_question) between 1 and 120
      and coalesce(array_ndims(poll_options), 0) = 1 and cardinality(poll_options) between 2 and 4
      and coalesce(array_ndims(poll_counts), 0) = 1 and cardinality(poll_counts) = cardinality(poll_options)
      and array_position(poll_options, null) is null and array_position(poll_counts, null) is null
      and 0 <= all (poll_counts))
) not valid;
alter table public.group_messages validate constraint group_messages_poll_shape;

-- For the limits and for deleting an account: someone's polls, quickly.
create index if not exists group_messages_poll_sender_idx on public.group_messages (sender_id) where poll_question is not null;

-- ---------------------------------------------------------------------
-- 2. The votes (you can only see your own)
-- ---------------------------------------------------------------------
create table if not exists public.group_poll_votes (
  message_id uuid not null constraint group_poll_votes_message_id_fkey references public.group_messages (id) on delete cascade,
  user_id uuid not null constraint group_poll_votes_user_id_fkey references public.profiles (id) on delete cascade,
  choice smallint not null constraint group_poll_votes_choice_range check (choice between 0 and 3),  -- 0 = the first option
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
-- Quick clean-up when an account is deleted.
create index if not exists group_poll_votes_user_idx on public.group_poll_votes (user_id);
alter table public.group_poll_votes enable row level security;

drop policy if exists "You can see your own poll votes" on public.group_poll_votes;
create policy "You can see your own poll votes"
  on public.group_poll_votes for select to authenticated
  using (user_id = (select auth.uid()));
-- No rules for adding, changing or removing votes: only vote_group_poll (and leaving a group, and deleting an
-- account) changes them. App users may only read (their own), visitors nothing.
revoke all on table public.group_poll_votes from anon, authenticated;
grant select on table public.group_poll_votes to authenticated;
-- This table is not added to supabase_realtime (it is NOT live), on purpose: a removed vote's live update would carry
-- the message and the person (its key), so it would show who voted. The totals go live on the message row instead.

-- ---------------------------------------------------------------------
-- 3. A private note for the limits (nobody can read it; deleting a poll doesn't give one back)
-- ---------------------------------------------------------------------
-- One line for each poll someone made ('poll') and each vote change ('vote'). Lines older than a day are deleted by
-- the hourly tidy-up (step 14), and each new poll or vote also deletes that person's own old lines. It points at the
-- profile (not auth.users), so deleting an account only reaches it after the profile is locked – the same order as
-- voting. (No index on the time: the table only holds about a day of lines, so the tidy-up reads it all quickly,
-- and one index fewer keeps deleting an account light.)
create table if not exists private.group_poll_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('poll', 'vote')),
  at timestamptz not null default now()
);
create index if not exists group_poll_log_user_idx on private.group_poll_log (user_id, kind, at);
revoke all on table private.group_poll_log from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Only the server writes the poll parts (a second lock next to "there is no rule for changing messages")
-- ---------------------------------------------------------------------
-- It does NOT run "as the server" on purpose: `current_user` is then whoever saves the message – an app user
-- ('authenticated') when the app adds a message itself, or the server inside post_group_poll, vote_group_poll and
-- close_group_poll. (The same idea as private.mark_reporter_words.) A normal text message from any app version
-- doesn't name the poll parts, so it passes unchanged.
create or replace function private.guard_group_poll_columns()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' and (new.poll_question is not null or new.poll_options is not null
        or new.poll_counts is not null or new.poll_closed_at is not null) then
      raise exception 'Polls can only be made with the poll button' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and (new.poll_question, new.poll_options, new.poll_counts, new.poll_closed_at)
        is distinct from (old.poll_question, old.poll_options, old.poll_counts, old.poll_closed_at) then
      raise exception 'Polls can only be changed by the server' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists group_messages_poll_guard on public.group_messages;
create trigger group_messages_poll_guard
  before insert or update of poll_question, poll_options, poll_counts, poll_closed_at on public.group_messages
  for each row execute function private.guard_group_poll_columns();

-- ---------------------------------------------------------------------
-- 5. The readable text for older app versions
-- ---------------------------------------------------------------------
-- "📊 Poll: Where should we eat?", then one "• option" line for each option, then "Reopen or update Peekaboo to vote".
-- At most about 330 characters, well inside a text message's 2000.
create or replace function private.group_poll_text(question text, options text[])
returns text language sql immutable set search_path = '' as $$
  select '📊 Poll: ' || question || E'\n'
      || (select string_agg('• ' || x.o, E'\n' order by x.n) from unnest(options) with ordinality as x(o, n))
      || E'\nReopen or update Peekaboo to vote';
$$;

-- ---------------------------------------------------------------------
-- 6. Count a poll's votes again (never add to the old number), with the poll locked
-- ---------------------------------------------------------------------
create or replace function private.recount_group_poll(poll uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  size_now integer;
  closed timestamptz;
  fresh integer[];
begin
  -- Wait for anyone else who is changing this poll's votes, so the count below includes theirs.
  select cardinality(g.poll_options), g.poll_closed_at into size_now, closed from public.group_messages g
   where g.id = poll and g.poll_options is not null
     for no key update;
  if not found then
    return;   -- the poll is gone (or being deleted): nothing to count
  end if;
  -- A closed poll's results stay exactly as they were when it was closed. (Nobody can vote on it, so a vote can only
  -- go from it when its voter deletes their account: the vote is deleted, the anonymous total stays.)
  if closed is not null then
    return;
  end if;
  select array_agg(coalesce(c.votes, 0) order by s.i) into fresh
    from generate_series(0, size_now - 1) as s(i)
    left join (select v.choice, count(*)::int as votes from public.group_poll_votes v
                where v.message_id = poll group by v.choice) c on c.choice = s.i;
  -- Only a real change is saved (and goes live to everyone in the chat).
  update public.group_messages g set poll_counts = fresh
   where g.id = poll and g.poll_counts is distinct from fresh;
end;
$$;

-- This also keeps the totals right when votes disappear without anyone voting: a deleted account takes its votes
-- with it, and the open polls it voted on are counted again.
create or replace function private.recount_group_poll_votes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform private.recount_group_poll(old.message_id);
  end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.message_id is distinct from old.message_id) then
    perform private.recount_group_poll(new.message_id);
  end if;
  return null;
end;
$$;
drop trigger if exists group_poll_votes_recount on public.group_poll_votes;
create trigger group_poll_votes_recount after insert or update or delete on public.group_poll_votes
  for each row execute function private.recount_group_poll_votes();

-- ---------------------------------------------------------------------
-- 7. Make a poll
-- ---------------------------------------------------------------------
-- poll: the message's id, made on the phone. Sending the same one again (after a lost answer) gives back the same
-- message and changes nothing – no second notification and no second count. grp: the group. question and options:
-- what the person typed (tidied here: spaces, tabs and new lines are squeezed to one space and trimmed off both
-- ends). expected_user_id: the account the screen belongs to, so a phone that just switched accounts can't post
-- from the new account by mistake. Returns the new message (the same row everyone in the chat gets live).
create or replace function public.post_group_poll(poll uuid, grp uuid, question text, options text[], expected_user_id uuid)
returns public.group_messages language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  earlier public.group_messages;
  made public.group_messages;
  clean_question text;
  clean_options text[];
  recent integer;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if poll is null or grp is null then
    raise exception 'Something went wrong – please try again.';
  end if;
  -- No profile, or a banned account.
  if not private.invite_user_ok(me) then
    raise exception 'Polls aren''t available on your account right now.';
  end if;

  -- One poll at a time for each person (two phones at once, or a retry while the first is still going).
  perform pg_advisory_xact_lock(hashtextextended('group_poll:' || me::text, 0));

  -- Made already (the answer got lost on the way back): the same message again. Nothing new is counted or sent.
  -- This comes before the "are you in the group" check on purpose, so a retry after leaving still ends well.
  select * into earlier from public.group_messages g where g.id = poll;
  if found then
    if earlier.sender_id = me and earlier.group_id = grp and earlier.poll_question is not null then
      return earlier;
    end if;
    -- Someone else's id, or a message that isn't this poll (only possible from a made-up request).
    raise exception 'Something went wrong – please try again.';
  end if;

  -- Your account, then the group, then your place in it – the same order as deleting an account (step 11) and as
  -- leaving or deleting the group (the group first). So none of them wait for each other forever, and you can't
  -- leave halfway through: leaving waits for the poll. (The group is only held lightly: others can still post.)
  perform 1 from public.profiles pr where pr.id = me for key share;
  if not found then
    raise exception 'Please log in again';
  end if;
  perform 1 from public.peek_groups g where g.id = grp for key share;
  if not found then
    raise exception 'Only people in this group can make a poll';
  end if;
  perform 1 from public.peek_group_members m where m.group_id = grp and m.user_id = me for key share;
  if not found then
    raise exception 'Only people in this group can make a poll';
  end if;

  -- The question. Very long text is refused before it is looked at.
  if char_length(question) > 2000 then
    raise exception 'Write a short question (up to 120 characters).';
  end if;
  clean_question := btrim(regexp_replace(coalesce(question, ''), '\s+', ' ', 'g'));
  if clean_question = '' or char_length(clean_question) > 120 then
    raise exception 'Write a short question (up to 120 characters).';
  end if;

  -- The options: 2 to 4, each 1 to 40 characters once tidied (in the same order), no two the same.
  if options is null or coalesce(array_ndims(options), 0) <> 1 or cardinality(options) not between 2 and 4 then
    raise exception 'A poll needs 2 to 4 options.';
  end if;
  if exists (select 1 from unnest(options) o where o is null or char_length(o) > 2000) then
    raise exception 'Fill in every option (up to 40 characters each).';
  end if;
  select array_agg(btrim(regexp_replace(x.o, '\s+', ' ', 'g')) order by x.n) into clean_options
    from unnest(options) with ordinality as x(o, n);
  if exists (select 1 from unnest(clean_options) o where o = '' or char_length(o) > 40) then
    raise exception 'Fill in every option (up to 40 characters each).';
  end if;
  if (select count(distinct lower(o)) from unnest(clean_options) o) < cardinality(clean_options) then
    raise exception 'Two options are the same – change one.';
  end if;

  -- The word filter, the same as other words other people see: slurs aren't allowed, swearing is.
  if private.blocked_word(clean_question, 'content') is not null
     or exists (select 1 from unnest(clean_options) o where private.blocked_word(o, 'content') is not null) then
    raise exception '%', private.word_filter_message('content') using errcode = 'check_violation';
  end if;

  -- At most 5 polls in 10 minutes. (An error below undoes the new line too, so a refused poll is never counted.
  -- Deleting a poll doesn't take its line back.)
  delete from private.group_poll_log l where l.user_id = me and l.at < now() - interval '1 day';
  select count(*) into recent from private.group_poll_log l
   where l.user_id = me and l.kind = 'poll' and l.at > now() - interval '10 minutes';
  if recent >= 5 then
    raise exception 'Slow down! You''ve made lots of polls – try again in a few minutes. 🙏'
      using errcode = '23514', hint = 'poll_spam';
  end if;
  insert into private.group_poll_log (user_id, kind) values (me, 'poll');

  -- Save it. The usual steps for a new group message run as always: the server's time, the message rules, and
  -- the normal group message notification (step 12). The guard in step 4 lets this through: it runs as the server.
  insert into public.group_messages (id, group_id, sender_id, kind, body, poll_question, poll_options, poll_counts)
  values (poll, grp, me, 'text', private.group_poll_text(clean_question, clean_options), clean_question, clean_options,
          array_fill(0, array[cardinality(clean_options)]))
  on conflict (id) do nothing
  returning * into made;
  if made.id is null then
    raise exception 'Something went wrong – please try again.';
  end if;
  return made;
end;
$$;
revoke execute on function public.post_group_poll(uuid, uuid, text, text[], uuid) from public, anon;
grant execute on function public.post_group_poll(uuid, uuid, text, text[], uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 8. Vote: pick = the option (0 = the first one), or null to take your vote back
-- ---------------------------------------------------------------------
-- Returns the new totals, your vote and when it was closed (always empty here: a closed poll refuses votes).
-- Picking the option you already have changes nothing (nothing is saved, counted or sent live).
create or replace function public.vote_group_poll(poll uuid, pick integer, expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  p public.group_messages;
  closed timestamptz;
  size_now integer;
  old_pick integer;
  recent integer;
  totals integer[];
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  -- One answer for every message you can't see or vote on – not there, not in your group, by someone blocked with you
  -- (either way), or not a poll – so the answer never tells you whether a message you can't see still exists.
  select * into p from public.group_messages g where g.id = poll;
  if not found or p.poll_options is null or not private.is_group_member(p.group_id, me)
     or private.is_blocked(p.sender_id, me) then
    raise exception 'This poll is gone';
  end if;
  -- A banned account can still take its vote back, but not vote.
  if pick is not null and not private.invite_user_ok(me) then
    raise exception 'Polls aren''t available on your account right now.';
  end if;

  -- One vote at a time for each person (so the limit below counts exactly).
  perform pg_advisory_xact_lock(hashtextextended('group_poll_vote:' || me::text, 0));
  -- Your account, then your place in the group, then the poll: the same order as deleting an account (which takes
  -- your votes away), so a vote and a deletion can't wait for each other forever. Holding your place in the group
  -- also means you can't leave halfway through a vote: leaving waits for the vote.
  perform 1 from public.profiles pr where pr.id = me for key share;
  if not found then
    raise exception 'Please log in again';
  end if;
  perform 1 from public.peek_group_members m where m.group_id = p.group_id and m.user_id = me for key share;
  if not found then
    raise exception 'Only people in this group can vote';   -- they left a moment ago
  end if;
  -- Votes on one poll take turns from here on (see recount_group_poll). Read it again now that it's locked.
  select g.poll_closed_at, cardinality(g.poll_options) into closed, size_now from public.group_messages g
   where g.id = p.id and g.poll_options is not null
     for no key update;
  if not found then
    raise exception 'This poll is gone';
  end if;
  if closed is not null then
    raise exception 'This poll is closed';
  end if;
  if pick is not null and (pick < 0 or pick >= size_now) then
    raise exception 'Pick one of the options';
  end if;

  select v.choice into old_pick from public.group_poll_votes v where v.message_id = p.id and v.user_id = me;
  if pick is distinct from old_pick then
    if pick is not null then
      -- At most 30 vote changes in 10 minutes (taking a vote back always works).
      select count(*) into recent from private.group_poll_log l
       where l.user_id = me and l.kind = 'vote' and l.at > now() - interval '10 minutes';
      if recent >= 30 then
        raise exception 'Slow down – try again in a few minutes.'
          using errcode = '23514', hint = 'poll_vote_spam';
      end if;
      insert into public.group_poll_votes as v (message_id, user_id, choice)
      values (p.id, me, pick)
      on conflict (message_id, user_id) do update set choice = excluded.choice, created_at = now();
    else
      delete from public.group_poll_votes v where v.message_id = p.id and v.user_id = me;
    end if;
    delete from private.group_poll_log l where l.user_id = me and l.at < now() - interval '1 day';
    insert into private.group_poll_log (user_id, kind) values (me, 'vote');
  end if;
  -- (The trigger in step 6 has counted the votes again, and the message's change goes live to everyone.)
  select g.poll_counts into totals from public.group_messages g where g.id = p.id;
  return jsonb_build_object('counts', to_jsonb(totals), 'mine', pick, 'closed_at', null);
end;
$$;
revoke execute on function public.vote_group_poll(uuid, integer, uuid) from public, anon;
grant execute on function public.vote_group_poll(uuid, integer, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 9. Close a poll (only the person who made it; for good)
-- ---------------------------------------------------------------------
-- Returns when it was closed. Closing it again gives the same time. No notification.
create or replace function public.close_group_poll(poll uuid, expected_user_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  p public.group_messages;
  closed timestamptz;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  -- The same answer for every message you can't see: not there, not a poll, not in your group, or by someone blocked
  -- with you (either way).
  select * into p from public.group_messages g where g.id = poll;
  if not found or p.poll_options is null or not private.is_group_member(p.group_id, me)
     or private.is_blocked(p.sender_id, me) then
    raise exception 'This poll is gone';
  end if;
  if p.sender_id <> me then
    raise exception 'Only the person who made this poll can close it';
  end if;

  -- The same order as voting: your account, your place in the group, then the poll.
  perform 1 from public.profiles pr where pr.id = me for key share;
  if not found then
    raise exception 'Please log in again';
  end if;
  perform 1 from public.peek_group_members m where m.group_id = p.group_id and m.user_id = me for key share;
  if not found then
    raise exception 'This poll is gone';
  end if;
  select g.poll_closed_at into closed from public.group_messages g
   where g.id = p.id and g.poll_options is not null
     for no key update;
  if not found then
    raise exception 'This poll is gone';
  end if;
  if closed is not null then
    return closed;
  end if;
  update public.group_messages g set poll_closed_at = now() where g.id = p.id
  returning g.poll_closed_at into closed;
  return closed;
end;
$$;
revoke execute on function public.close_group_poll(uuid, uuid) from public, anon;
grant execute on function public.close_group_poll(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 10. Leaving the group keeps your vote in the totals (on purpose)
-- ---------------------------------------------------------------------
-- If leaving took a vote off, everyone with the chat open would see which total went down the moment a named person
-- left – and the group's maker, who can take people out and add them back, could find out anyone's vote that way.
-- So a vote stays counted after its voter leaves or is taken out. They can't change it or take it back while they
-- are out (only people in the group can vote); if they are added back, they can again. Deleting an account still
-- deletes its votes (step 11). Nothing here runs when someone leaves: the two lines below only remove an earlier test
-- version of this rule (which took votes off), so running this file again is safe everywhere.
drop trigger if exists group_poll_votes_leaver on public.peek_group_members;
drop function if exists private.drop_poll_votes_of_leaver();

-- ---------------------------------------------------------------------
-- 11. Deleting an account: take its group places and polls in a fixed order first
-- ---------------------------------------------------------------------
-- Deleting an account removes its group places, its votes (open polls are counted again) and its polls. Removing
-- the votes and the polls locks polls, and removing its places locks group dare proofs (20261216000000: leaving
-- takes proof votes off). Other rows change too: a group it made loses its maker, and the places of everyone it
-- added to a group lose their "added by". Taking them all here first – the account's groups (in id order, held
-- lightly: others can still post and vote in them), then its own places and the places it added (in group, then
-- person order), then the polls in id order – is the same order as leaving and deleting a group (the group, then the
-- place, then proofs), as being taken out of a group (the place, then proofs), as making a poll (the account, the
-- group, then your place) and as voting or closing (your account, your place, then the poll). So a deletion and
-- someone voting, leaving, being taken out, closing or deleting at the same moment take turns instead of waiting for
-- each other forever. Its name sorts before group_proofs_lock_before_delete, which does the same for proofs next
-- (its places, then proofs in id order), so all of this is held for that one too.
create or replace function private.lock_group_polls_of_account()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  perform 1 from public.peek_groups g
   where g.created_by = old.id
      or exists (select 1 from public.peek_group_members m where m.group_id = g.id and m.user_id = old.id)
   order by g.id
     for key share;
  perform 1 from public.peek_group_members m
   where m.user_id = old.id or m.added_by = old.id
   order by m.group_id, m.user_id
     for update;
  for r in
    select x.id, bool_or(x.goes) as goes from (
      -- Their polls: these are deleted.
      select g.id, true as goes from public.group_messages g where g.sender_id = old.id and g.poll_question is not null
      union all
      -- Polls they voted on: these are counted again.
      select v.message_id, false from public.group_poll_votes v where v.user_id = old.id
    ) x
    group by x.id
    order by x.id
  loop
    if r.goes then
      perform 1 from public.group_messages g where g.id = r.id for update;
    else
      perform 1 from public.group_messages g where g.id = r.id for no key update;
    end if;
  end loop;
  return old;
end;
$$;
drop trigger if exists group_polls_lock_before_delete on public.profiles;
create trigger group_polls_lock_before_delete before delete on public.profiles
  for each row execute function private.lock_group_polls_of_account();

-- ---------------------------------------------------------------------
-- 12. The notification for a new poll says its question
-- ---------------------------------------------------------------------
-- Exactly the same as 20261211000000_group_chat_more.sql (the live one: the same people – everyone in the group
-- except the sender, not muted, no block either way – the same title, kind 'messages' and what opening it does),
-- except that a poll's notification reads "Sam: 📊 Poll: Where should we eat?" instead of the text for older app
-- versions. (Any later file that changes this function must keep the poll line.) The trigger group_messages_push
-- stays as it is.
create or replace function private.push_group_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  member record;
  group_name text;
begin
  select name into group_name from public.peek_groups where id = new.group_id;
  for member in
    select m.user_id from public.peek_group_members m
     where m.group_id = new.group_id and m.user_id <> new.sender_id and not m.chat_muted
       and not private.is_blocked(m.user_id, new.sender_id)
  loop
    perform private.send_push(member.user_id, 'messages', '👯 ' || coalesce(group_name, 'Group'),
      private.push_name(new.sender_id) || ': ' ||
        case when new.poll_question is not null then '📊 Poll: ' || left(new.poll_question, 110)
             else private.group_message_preview(new.kind, new.body) end,
      jsonb_build_object('type', 'group_chat', 'group', new.group_id));
  end loop;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 13. App users never call these helpers themselves (the functions above still use them)
-- ---------------------------------------------------------------------
revoke all on function private.guard_group_poll_columns() from public, anon, authenticated;
revoke all on function private.group_poll_text(text, text[]) from public, anon, authenticated;
revoke all on function private.recount_group_poll(uuid) from public, anon, authenticated;
revoke all on function private.recount_group_poll_votes() from public, anon, authenticated;
revoke all on function private.lock_group_polls_of_account() from public, anon, authenticated;
revoke all on function private.push_group_message() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 14. The hourly tidy-up of the private note
-- ---------------------------------------------------------------------
-- Deletes the note's lines older than a day, so they are gone about a day later even for someone who never makes a
-- poll or votes again (the Privacy Policy promises this). Lines someone's poll or vote is deleting at that very
-- moment are left for the next hour, so the tidy-up never waits for anyone.
create or replace function private.group_poll_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from private.group_poll_log l
   where l.id in (select q.id from private.group_poll_log q where q.at < now() - interval '1 day' for update skip locked);
$$;
revoke all on function private.group_poll_tidy() from public, anon, authenticated;

-- Every hour, at 47 minutes past (Supabase's built-in pg_cron). Skipped where pg_cron isn't available.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'peekaboo-group-polls-tidy';
  perform cron.schedule('peekaboo-group-polls-tidy', '47 * * * *', 'select private.group_poll_tidy()');
exception when others then
  raise notice 'pg_cron not available here – the poll note tidy-up is not scheduled: %', sqlerrm;
end $$;

commit;
