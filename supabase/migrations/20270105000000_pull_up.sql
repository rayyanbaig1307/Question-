-- =====================================================================
-- Pull up 📍 (the owner, 27 Nov 2026). Safe to run more than once.
--
-- Note (18 Dec 2026, the Plans tab): running this file again after 20270214000000_plans_tab.sql is safe. The "Real
-- friends only" rules, plans for picked friends (invite_to_plan, 3 hours, a place that may be empty) and the checks
-- all stay as they are. Only one thing goes back until 20270214000000_plans_tab.sql is run again: the words of the
-- "is in" notification (answer_pull_up below has the older "is coming" words).
--
-- * Invite one friend or a few friends (up to 12) to a hangout: a short note, a place and a time.
-- * Friends get a notification and tap "I'm coming" or "Can't make it". The sender sees everyone's answers.
-- * Only friends: people you're friends with (an accepted friend request), and nobody who blocked you or who
--   you blocked, checked both ways. Under-18s: friends from an older one-tap add (before 6 Nov, when adding a
--   teen didn't need their OK yet) can't invite them or be invited by them – the same rule as Down now and
--   lives (private.live_friends, 20261226000000_livestreams.sql, which is live).
-- * Who sees what:
--   - the sender sees the note, place, time and every answer;
--   - an invited friend sees the note, place, time and their own answer, and the names and answers of the
--     other invited people only if they're friends with them too. For everyone else they only see totals
--     (how many are invited, coming and can't make it).
--   - Nobody else sees anything.
-- * If you unfriend or block someone, they stop seeing your pull ups and you stop seeing theirs.
-- * The server sets the times. A pull up ends 6 hours after its start time; an ended one is never sent to
--   anyone, even before the hourly tidy-up deletes it.
-- * The app can't write the tables itself – only send_pull_up, answer_pull_up and cancel_pull_up can.
-- * Limits: 1 to 12 friends per pull up, at most 10 pull ups and 60 people in any 24 hours, a note up to 100
--   characters and a place up to 60. The word filter checks the note and the place.
-- * Reporting: an invited friend's report is saved with a copy of the note, place and time (written by the
--   server), so the owner can still read what was sent after the pull up is called off or tidied away. It's a
--   normal report about the person who sent it (content type 'user') – the list of report kinds is not changed.
--   Words that someone sends into a report about a person themselves (only a made-up request can) start with
--   "Written by the reporter: ", so a copy can't be faked.
-- * Notifications (each with the "Pull up invites" switch in Settings → Notifications, on unless turned off):
--   - each invited friend gets one;
--   - the sender gets "is coming" at most once for each friend, and at most once every 10 minutes for each
--     pull up;
--   - when a pull up is called off, only the friends who said "I'm coming" get one.
-- * It doesn't need 20261231000000, 20270102000000 or 20270104000000 (it uses private.live_friends directly).
--
-- Emergency off switch (SQL Editor): the app hides Pull up everywhere when it can't read the table.
--   revoke select on public.pull_ups from authenticated;
-- Stop new pull ups being sent (people can still see and answer the ones already sent):
--   revoke execute on function public.send_pull_up(uuid, uuid[], text, text, timestamptz, uuid) from authenticated;
-- Running this file again brings both back.
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The tables
-- ---------------------------------------------------------------------
-- One row per pull up. The id is made on the phone, so trying again after a lost answer can't send twice.
create table if not exists public.pull_ups (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles (id) on delete cascade,
  note text not null constraint pull_ups_note_length check (char_length(note) between 1 and 100),
  place text not null constraint pull_ups_place_length check (char_length(place) between 1 and 60),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  -- Totals for everyone invited (kept right by the recount below), so a friend who can't see some names still
  -- sees how many are coming.
  invited_count integer not null default 0 check (invited_count >= 0),
  going_count integer not null default 0 check (going_count >= 0),
  cant_count integer not null default 0 check (cant_count >= 0),
  -- It always ends 6 hours after it starts, and it starts between 5 minutes ago and 3 days from when it was sent.
  constraint pull_ups_six_hours check (ends_at = starts_at + interval '6 hours'),
  constraint pull_ups_start_window check (starts_at >= created_at - interval '5 minutes'
                                          and starts_at <= created_at + interval '3 days')
);
create index if not exists pull_ups_sender_idx on public.pull_ups (sender_id);
create index if not exists pull_ups_ends_idx on public.pull_ups (ends_at);

-- One row per invited friend, with their answer. The id is random, so a removed row's live update only ever
-- carries that random id – never who it was.
create table if not exists public.pull_up_invitees (
  id uuid primary key default gen_random_uuid(),
  pull_up_id uuid not null references public.pull_ups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  answer text not null default 'waiting' check (answer in ('waiting', 'going', 'cant')),
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  constraint pull_up_invitees_once unique (pull_up_id, user_id)
);
create index if not exists pull_up_invitees_user_idx on public.pull_up_invitees (user_id);

-- Private (nobody can read these through the app):
-- one line for each pull up someone sent, with when and to how many friends, for the "10 pull ups and 60 people
-- in any 24 hours" limit (calling one off doesn't take it back). Lines older than a day are tidied away …
create table if not exists private.pull_up_send_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  sent_at timestamptz not null default now(),
  people integer not null check (people > 0)
);
create index if not exists pull_up_send_log_user_idx on private.pull_up_send_log (user_id, sent_at);
-- … and who already said "I'm coming" (so the sender gets that notification once per friend), and when the
-- sender last got one for that pull up (at most one every 10 minutes). Each line belongs to that friend's invited
-- row, so it goes with it (calling off, unfriending, blocking, a deleted account). Linking it to the invited row –
-- which answering has already locked – rather than to the account means answering never waits for an account
-- deletion that is waiting for the answer.
create table if not exists private.pull_up_coming_pushes (
  pull_up_id uuid not null,
  user_id uuid not null,
  said_at timestamptz not null default now(),
  pushed_at timestamptz,
  primary key (pull_up_id, user_id),
  constraint pull_up_coming_pushes_invitee_fkey foreign key (pull_up_id, user_id)
    references public.pull_up_invitees (pull_up_id, user_id) on delete cascade
);
revoke all on table private.pull_up_send_log, private.pull_up_coming_pushes from public, anon, authenticated;

-- The "Pull up invites" switch in Settings → Notifications (on unless turned off).
alter table public.notification_prefs add column if not exists pull_ups boolean not null default true;

-- ---------------------------------------------------------------------
-- 2. Who can see what
-- ---------------------------------------------------------------------
alter table public.pull_ups enable row level security;
alter table public.pull_up_invitees enable row level security;

-- App users may only read them (and only what the rules below let them see). Visitors get nothing.
revoke all on table public.pull_ups, public.pull_up_invitees from anon, authenticated;
grant select on table public.pull_ups, public.pull_up_invitees to authenticated;

-- Are these two people friends who may send each other pull ups? Accepted friends, no block either way, and
-- not an older one-tap add an under-18 never said yes to – checked both ways round.
create or replace function private.pull_up_friends(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.live_friends(a, b) and private.live_friends(b, a), false);
$$;
revoke all on function private.pull_up_friends(uuid, uuid) from public, anon, authenticated;

-- Can the logged-in person see this pull up? The sender, or an invited friend who is still friends with the
-- sender. Never a banned sender's.
create or replace function private.can_see_pull_up(pull_up uuid, sender uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select private.invite_user_ok(p.sender_id) and (
             p.sender_id = auth.uid()
             or (exists (select 1 from public.pull_up_invitees i where i.pull_up_id = p.id and i.user_id = auth.uid())
                 and private.pull_up_friends(p.sender_id, auth.uid())))
      from public.pull_ups p
     where p.id = pull_up and p.sender_id = sender), false);
$$;
revoke all on function private.can_see_pull_up(uuid, uuid) from public, anon;
grant execute on function private.can_see_pull_up(uuid, uuid) to authenticated;

-- Can the logged-in person see that `person` is invited (and their answer)? The sender sees everyone they're
-- still friends with. An invited friend sees their own row, and other invited people only if they're friends
-- with them too. Never for a pull up that has ended, or a banned sender's.
create or replace function private.can_see_pull_up_invitee(pull_up uuid, person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p.ends_at > now() and private.invite_user_ok(p.sender_id) and (
             (p.sender_id = auth.uid() and private.pull_up_friends(p.sender_id, person))
             or (exists (select 1 from public.pull_up_invitees m where m.pull_up_id = p.id and m.user_id = auth.uid())
                 and private.pull_up_friends(p.sender_id, auth.uid())
                 and (person = auth.uid() or private.pull_up_friends(auth.uid(), person))))
      from public.pull_ups p
     where p.id = pull_up), false);
$$;
revoke all on function private.can_see_pull_up_invitee(uuid, uuid) from public, anon;
grant execute on function private.can_see_pull_up_invitee(uuid, uuid) to authenticated;

-- Never one that has ended.
drop policy if exists "Sender and invited friends can see a pull up" on public.pull_ups;
create policy "Sender and invited friends can see a pull up" on public.pull_ups for select to authenticated
  using (ends_at > now() and private.can_see_pull_up(id, sender_id));
drop policy if exists "Sender and invited friends can see who is invited" on public.pull_up_invitees;
create policy "Sender and invited friends can see who is invited" on public.pull_up_invitees for select to authenticated
  using (private.can_see_pull_up_invitee(pull_up_id, user_id));
-- No insert, update or delete rules: only the functions below write these tables.

-- ---------------------------------------------------------------------
-- 3. Keeping the totals right, the word filter, unfriending and deleted accounts
-- ---------------------------------------------------------------------
-- Counts a pull up's answers again (whenever an invited row is added, changed or removed).
create or replace function private.pull_up_recount(pull_up uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  everyone integer;
  going integer;
  cant integer;
begin
  -- Wait for anyone else who is changing this pull up, so the count below includes their change.
  perform 1 from public.pull_ups p where p.id = pull_up for no key update;
  if not found then
    return;   -- the pull up is gone (or being deleted): nothing to count
  end if;
  select count(*), count(*) filter (where i.answer = 'going'), count(*) filter (where i.answer = 'cant')
    into everyone, going, cant
    from public.pull_up_invitees i where i.pull_up_id = pull_up;
  update public.pull_ups p
     set invited_count = everyone, going_count = going, cant_count = cant
   where p.id = pull_up
     and (p.invited_count, p.going_count, p.cant_count) is distinct from (everyone, going, cant);
end;
$$;
revoke all on function private.pull_up_recount(uuid) from public, anon, authenticated;

create or replace function private.pull_up_invitees_recount()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform private.pull_up_recount(old.pull_up_id);
  end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.pull_up_id is distinct from old.pull_up_id) then
    perform private.pull_up_recount(new.pull_up_id);
  end if;
  return null;
end;
$$;
revoke all on function private.pull_up_invitees_recount() from public, anon, authenticated;
drop trigger if exists pull_up_invitees_recount on public.pull_up_invitees;
create trigger pull_up_invitees_recount after insert or update or delete on public.pull_up_invitees
  for each row execute function private.pull_up_invitees_recount();

-- The same word filter as other text other people see (the note and the place). Swearing is fine, slurs aren't.
drop trigger if exists word_filter on public.pull_ups;
create trigger word_filter before insert or update on public.pull_ups
  for each row execute function private.enforce_word_filter('note', 'content', 'place', 'content');

-- Unfriending or blocking (block_user deletes the friendship): the two stop seeing each other's pull ups, and
-- the totals are counted again. The pull ups are locked first, in id order – the same order as answering – so
-- the two never wait for each other forever.
create or replace function private.pull_up_unfriended()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.pull_ups p
   where (p.sender_id = old.requester_id
          and exists (select 1 from public.pull_up_invitees i where i.pull_up_id = p.id and i.user_id = old.addressee_id))
      or (p.sender_id = old.addressee_id
          and exists (select 1 from public.pull_up_invitees i where i.pull_up_id = p.id and i.user_id = old.requester_id))
   order by p.id
     for no key update;
  delete from public.pull_up_invitees i
   using public.pull_ups p
   where p.id = i.pull_up_id
     and ((p.sender_id = old.requester_id and i.user_id = old.addressee_id)
       or (p.sender_id = old.addressee_id and i.user_id = old.requester_id));
  return null;
end;
$$;
revoke all on function private.pull_up_unfriended() from public, anon, authenticated;
drop trigger if exists pull_ups_unfriended on public.friendships;
create trigger pull_ups_unfriended after delete on public.friendships
  for each row execute function private.pull_up_unfriended();

-- Deleting an account deletes its pull ups and its answers (and the totals are counted again). The locks are taken
-- here first, in the same order as everything else: the account's friendships (in id order, like unfriending or
-- blocking: the friendship first, then the pull up), then the pull ups (in id order, like answering and calling
-- off). So a deletion and someone unfriending, blocking, answering or calling off at the same moment take turns
-- instead of waiting for each other forever. Nothing is locked for an account with no pull ups.
create or replace function private.lock_pull_ups_of_account()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  if not exists (select 1 from public.pull_ups p where p.sender_id = old.id)
     and not exists (select 1 from public.pull_up_invitees i where i.user_id = old.id) then
    return old;
  end if;
  perform 1 from public.friendships f
   where f.requester_id = old.id or f.addressee_id = old.id
   order by f.id
     for update;
  for r in
    select x.id, bool_or(x.goes) as goes from (
      select p.id, true as goes from public.pull_ups p where p.sender_id = old.id
      union all
      select i.pull_up_id, false from public.pull_up_invitees i where i.user_id = old.id
    ) x
    group by x.id
    order by x.id
  loop
    if r.goes then
      perform 1 from public.pull_ups p where p.id = r.id for update;            -- theirs: deleted
    else
      perform 1 from public.pull_ups p where p.id = r.id for no key update;     -- invited: counted again
    end if;
  end loop;
  return old;
end;
$$;
revoke all on function private.lock_pull_ups_of_account() from public, anon, authenticated;
drop trigger if exists pull_ups_lock_before_delete on public.profiles;
create trigger pull_ups_lock_before_delete before delete on public.profiles
  for each row execute function private.lock_pull_ups_of_account();

-- ---------------------------------------------------------------------
-- 4. Notifications
-- ---------------------------------------------------------------------
-- The start time for a notification, in that person's own clock: "today at 9:00 PM", "tomorrow at 8:30 AM",
-- "Saturday at 7:00 PM", or "right now". The time zone comes from the phone they used most recently. Without
-- one it says "in 40 min" or "in about 2 hours".
create or replace function private.pull_up_when(starts timestamptz, person uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  off integer;
  local_start timestamp;
  local_now timestamp;
  minutes integer;
  hours integer;
begin
  if starts <= now() + interval '2 minutes' then
    return 'right now';
  end if;
  select t.utc_offset_minutes into off
    from public.push_tokens t
   where t.user_id = person and t.utc_offset_minutes is not null
   order by t.updated_at desc
   limit 1;
  if off is not null then
    local_start := (starts at time zone 'UTC') + make_interval(mins => off);
    local_now := (now() at time zone 'UTC') + make_interval(mins => off);
    return case local_start::date - local_now::date
             when 0 then 'today'
             when 1 then 'tomorrow'
             else to_char(local_start, 'FMDay')
           end || ' at ' || to_char(local_start, 'FMHH12:MI AM');
  end if;
  minutes := round(extract(epoch from (starts - now())) / 60);
  if minutes < 60 then
    return 'in ' || minutes || ' min';
  end if;
  hours := round(minutes / 60.0);
  return 'in about ' || hours || case when hours = 1 then ' hour' else ' hours' end;
end;
$$;
revoke all on function private.pull_up_when(timestamptz, uuid) from public, anon, authenticated;

-- Sends a Pull up notification to `person` about `about` (who sent it, is coming or called it off). Nothing is
-- sent (and false is returned) to a banned person or one without an account, about a banned person, when the two
-- aren't friends who may send each other pull ups (blocks either way, the teen rule), when `person` turned
-- "Pull up invites" off, or when they muted `about`'s notifications.
create or replace function private.pull_up_push(person uuid, about uuid, title text, body text, pull_up uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not private.invite_user_ok(person)
     or not private.invite_user_ok(about)
     or not private.pull_up_friends(person, about)
     or not coalesce((select p.pull_ups from public.notification_prefs p where p.user_id = person), true)
     or coalesce((select s.mute_messages from public.friend_settings s
                   where s.user_id = person and s.friend_id = about), false) then
    return false;
  end if;
  -- send_push lets any type it doesn't know through, so the switch is checked above.
  perform private.send_push(person, 'pull_ups', title, body,
    jsonb_build_object('type', 'pull_up', 'pull_up', pull_up));
  return true;
end;
$$;
revoke all on function private.pull_up_push(uuid, uuid, text, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Send, answer, call off and report
-- ---------------------------------------------------------------------
-- Sends a pull up to some friends. Returns how many friends got it: friends who can't get one from you right
-- now (not friends, only a request, a block either way, the teen rule, a banned account) are left out quietly.
-- invite_id: made on the phone. Sending the same one again (after a lost answer) changes nothing and returns
-- the same number. starts: when it starts (empty = now). expected_user_id: the account the screen belongs to,
-- so a phone that just switched accounts can't send from the new account by mistake.
create or replace function public.send_pull_up(invite_id uuid, friend_ids uuid[], note_text text, place_text text,
                                               starts timestamptz, expected_user_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  earlier record;
  clean_note text;
  clean_place text;
  start_at timestamptz;
  wanted uuid[];
  invited uuid[];
  sent_invites integer;
  sent_people integer;
  made uuid;
  f uuid;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if invite_id is null then
    raise exception 'Something went wrong – please try again.';
  end if;
  -- No profile, or a banned account.
  if not private.invite_user_ok(me) then
    raise exception 'Pull ups aren''t available on your account right now.';
  end if;

  -- One send at a time for each person (two phones at once, or a retry while the first is still going).
  perform pg_advisory_xact_lock(hashtextextended('pull_up:' || me::text, 0));

  -- Sent already (the answer got lost on the way back): the same number again. Nothing new is counted or sent.
  select p.sender_id, p.invited_count into earlier from public.pull_ups p where p.id = invite_id;
  if found then
    if earlier.sender_id = me then
      return earlier.invited_count;
    end if;
    raise exception 'Something went wrong – please try again.';
  end if;

  -- The note and the place: spaces, tabs and new lines are squeezed to one space and trimmed off both ends.
  -- Very long text is refused before it is looked at.
  if char_length(note_text) > 2000 then
    raise exception 'Add a short note (up to 100 characters).';
  end if;
  if char_length(place_text) > 2000 then
    raise exception 'Add a place (up to 60 characters).';
  end if;
  clean_note := btrim(regexp_replace(coalesce(note_text, ''), '\s+', ' ', 'g'));
  clean_place := btrim(regexp_replace(coalesce(place_text, ''), '\s+', ' ', 'g'));
  if clean_note = '' or char_length(clean_note) > 100 then
    raise exception 'Add a short note (up to 100 characters).';
  end if;
  if clean_place = '' or char_length(clean_place) > 60 then
    raise exception 'Add a place (up to 60 characters).';
  end if;

  -- The time: from now up to 3 days ahead. A few minutes in the past (a slow phone clock) counts as now.
  start_at := coalesce(starts, now());
  if start_at < now() - interval '5 minutes' then
    raise exception 'That time has already passed – pick a new time.';
  end if;
  if start_at > now() + interval '3 days' then
    raise exception 'Pick a time in the next 3 days.';
  end if;
  if start_at < now() then
    start_at := now();
  end if;

  -- The friends: each once, never yourself, at most 12.
  if coalesce(cardinality(friend_ids), 0) > 100 then
    raise exception 'You can invite up to 12 friends at a time.';
  end if;
  select coalesce(array_agg(distinct x), '{}') into wanted
    from unnest(friend_ids) x
   where x is not null and x <> me;
  if cardinality(wanted) = 0 then
    raise exception 'Pick at least one friend.';
  end if;
  if cardinality(wanted) > 12 then
    raise exception 'You can invite up to 12 friends at a time.';
  end if;
  -- Hold the friendships first, so an unfriend or block at the same moment can't slip past this send: it waits until
  -- this is saved and then takes the friend off it (or this waits for it, and then leaves that friend out). The
  -- locks are taken in the same order as deleting an account and unfriending, so they never wait for each other
  -- forever: your own login, then the profiles (yours and the friends', in id order – the invited rows below point at
  -- them), then the friendships (in id order).
  perform 1 from auth.users u where u.id = me for key share;
  perform 1 from public.profiles x where x.id = me or x.id = any(wanted) order by x.id for key share;
  perform 1 from public.friendships fr
   where (fr.requester_id = me and fr.addressee_id = any(wanted)) or (fr.addressee_id = me and fr.requester_id = any(wanted))
   order by fr.id
     for key share;
  select coalesce(array_agg(x order by x), '{}') into invited
    from unnest(wanted) x
   where private.pull_up_friends(me, x) and private.invite_user_ok(x);
  if cardinality(invited) = 0 then
    raise exception 'None of the friends you picked can get a pull up from you right now.';
  end if;

  -- The limit: at most 10 pull ups and 60 people in any 24 hours (counted from the real send times, so sending
  -- just before and just after a day boundary still counts as one day). Calling a pull up off doesn't take it back.
  select count(*), coalesce(sum(l.people), 0) into sent_invites, sent_people
    from private.pull_up_send_log l
   where l.user_id = me and l.sent_at > now() - interval '24 hours';
  if sent_invites + 1 > 10 then
    raise exception 'You''ve sent a lot of pull ups today – try again tomorrow.';
  end if;
  if sent_people + cardinality(invited) > 60 then
    raise exception 'You''ve invited a lot of people today – try again tomorrow.';
  end if;
  -- (An error below undoes this line too, so a refused send is never counted.)
  insert into private.pull_up_send_log (user_id, people) values (me, cardinality(invited));

  -- Save it (the word filter checks the note and the place here; a bad word undoes everything).
  insert into public.pull_ups (id, sender_id, note, place, starts_at, ends_at)
  values (invite_id, me, clean_note, clean_place, start_at, start_at + interval '6 hours')
  on conflict (id) do nothing
  returning id into made;
  if made is null then
    -- Someone else's id (only possible from a made-up request).
    raise exception 'Something went wrong – please try again.';
  end if;
  insert into public.pull_up_invitees (pull_up_id, user_id)
  select invite_id, x from unnest(invited) x;

  -- One notification for each invited friend, with the time in their own clock.
  foreach f in array invited loop
    perform private.pull_up_push(f, me,
      '📍 ' || coalesce(private.push_name(me), 'A friend') || ' invited you to pull up',
      clean_note || ' · ' || clean_place || ' · ' || private.pull_up_when(start_at, f),
      invite_id);
  end loop;
  return cardinality(invited);
end;
$$;
revoke execute on function public.send_pull_up(uuid, uuid[], text, text, timestamptz, uuid) from public, anon;
grant execute on function public.send_pull_up(uuid, uuid[], text, text, timestamptz, uuid) to authenticated;

-- An invited friend answers: coming = true is "I'm coming", false is "Can't make it". They can change their
-- answer until the pull up ends. Returns 'going' or 'cant'.
-- The sender gets "is coming" the first time each friend says they're coming, at most once every 10 minutes
-- for each pull up. "Can't make it" never sends anything.
create or replace function public.answer_pull_up(invite_id uuid, coming boolean, expected_user_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  p public.pull_ups;
  mine public.pull_up_invitees;
  choice text;
  going integer;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if coming is null then
    raise exception 'Something went wrong – please try again.';
  end if;

  -- The pull up first, then your row: the same order as everything else that changes it.
  select * into p from public.pull_ups x where x.id = invite_id for no key update;
  if not found or p.ends_at <= now() then
    raise exception 'This pull up has ended or was called off.';
  end if;
  -- Not invited (the sender isn't invited to their own), no longer friends, or a banned sender: the same words,
  -- so nobody learns whether a pull up they can't see exists.
  select * into mine from public.pull_up_invitees i where i.pull_up_id = invite_id and i.user_id = me for update;
  if not found or not private.pull_up_friends(p.sender_id, me) or not private.invite_user_ok(p.sender_id) then
    raise exception 'This pull up has ended or was called off.';
  end if;
  if not private.invite_user_ok(me) then
    raise exception 'Pull ups aren''t available on your account right now.';
  end if;

  choice := case when coming then 'going' else 'cant' end;
  if mine.answer = choice then
    return choice;   -- the same answer again: nothing changes, nothing is sent
  end if;
  update public.pull_up_invitees i set answer = choice, answered_at = now() where i.id = mine.id;

  if coming then
    insert into private.pull_up_coming_pushes (pull_up_id, user_id) values (invite_id, me)
    on conflict do nothing;
    -- Only the first time this friend says they're coming, and not within 10 minutes of the last one.
    if found and not exists (select 1 from private.pull_up_coming_pushes c
                              where c.pull_up_id = invite_id and c.pushed_at > now() - interval '10 minutes') then
      select x.going_count into going from public.pull_ups x where x.id = invite_id;
      if private.pull_up_push(p.sender_id, me,
           '✅ ' || coalesce(private.push_name(me), 'A friend') || ' is coming',
           p.note || ' · ' || going || ' coming so far',
           invite_id) then
        update private.pull_up_coming_pushes c set pushed_at = now()
         where c.pull_up_id = invite_id and c.user_id = me;
      end if;
    end if;
  end if;
  return choice;
end;
$$;
revoke execute on function public.answer_pull_up(uuid, boolean, uuid) from public, anon;
grant execute on function public.answer_pull_up(uuid, boolean, uuid) to authenticated;

-- The sender calls it off: it's deleted for everyone at once. Friends who said "I'm coming" get a notification
-- (only while it hadn't ended). Always allowed for your own pull up (also for a banned account). Someone else's,
-- or one that's already gone, changes nothing.
create or replace function public.cancel_pull_up(invite_id uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  p public.pull_ups;
  coming uuid[];
  f uuid;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  select * into p from public.pull_ups x where x.id = invite_id and x.sender_id = me for update;
  if not found then
    return;
  end if;
  select coalesce(array_agg(i.user_id order by i.user_id), '{}') into coming
    from public.pull_up_invitees i where i.pull_up_id = invite_id and i.answer = 'going';
  delete from public.pull_ups x where x.id = invite_id;
  if p.ends_at > now() then
    foreach f in array coming loop
      perform private.pull_up_push(f, me,
        '❌ ' || coalesce(private.push_name(me), 'A friend') || ' called off the pull up',
        p.note, invite_id);
    end loop;
  end if;
end;
$$;
revoke execute on function public.cancel_pull_up(uuid, uuid) from public, anon;
grant execute on function public.cancel_pull_up(uuid, uuid) to authenticated;

-- Words in any report that the reporter sent in themselves (the app never sends any – only a made-up request can)
-- start with "Written by the reporter: ", whatever the report is about (a person, a message, a post…). So words that
-- don't start that way were written by the server: the copy of a plan ("Plan <id>: …", from report_plan) or of a
-- pull up ("Pull up <id>: …", from report_pull_up), which the owner can trust. (For a live comment or a public chat
-- message the server puts its own copy first – "Comment: …" or "Message: …" – and any words the reporter sent in
-- come after it, marked.) Exactly the same in 20270106000000_plans.sql, so either file is enough
-- (tests/unit/plans-client.test.mjs checks they match).
-- It does NOT run "as the server" on purpose: `current_user` is then whoever saves the report – an app user
-- ('authenticated') when the report comes straight from the app, or the server when report_plan, report_pull_up or
-- another of the server's own report functions saves it.
create or replace function private.mark_reporter_words()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and new.details is not null
     and new.details not like 'Written by the reporter: %' then
    new.details := left('Written by the reporter: ' || new.details, 1000);
  end if;
  return new;
end;
$$;
revoke all on function private.mark_reporter_words() from public, anon, authenticated;
drop trigger if exists reports_mark_reporter_words on public.reports;
create trigger reports_mark_reporter_words before insert on public.reports
  for each row when (new.details is not null)
  execute function private.mark_reporter_words();

-- An invited friend reports a pull up (the ⋯ menu → Report). The report is about the person who sent it (content
-- type 'user', the same as reporting a profile or a hit up), and the server copies the pull up's note, place and
-- start time into it. Nobody can fake that copy (words a reporter sends in themselves are marked "Written by the
-- reporter: ", above, and a marked, made-up copy doesn't count as "already reported"), and it stays with the report
-- after the pull up is called off or tidied away. Only someone who is invited (and still friends with the sender) can do this; anyone
-- else gets the usual "ended or was called off" words. Reporting the same pull up again saves nothing new.
create or replace function public.report_pull_up(invite_id uuid, reason text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  p public.pull_ups;
  evidence text;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  select * into p from public.pull_ups x where x.id = invite_id;
  if not found or p.ends_at <= now()
     or not exists (select 1 from public.pull_up_invitees i where i.pull_up_id = p.id and i.user_id = me)
     or not private.pull_up_friends(p.sender_id, me) then
    raise exception 'This pull up has ended or was called off.';
  end if;
  -- One report at a time for each person and pull up (a second tap, or another phone, at the same moment).
  perform pg_advisory_xact_lock(hashtextextended('pull_up_report:' || me::text || ':' || p.id::text, 0));
  evidence := left('Pull up ' || p.id || ': ' || p.note || ' · ' || p.place || ' · starts '
               || to_char(p.starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', 1000);
  -- Already reported by you (a second tap, or trying again after a lost answer): saved once.
  if exists (select 1 from public.reports r
              where r.reporter_id = me and r.content_type = 'user' and r.content_id = p.sender_id
                and r.details like 'Pull up ' || p.id || ':%') then
    return;
  end if;
  insert into public.reports (reporter_id, reported_user_id, content_type, content_id, reason, details)
  values (me, p.sender_id, 'user', p.sender_id, left(coalesce(nullif(btrim(reason), ''), 'other'), 100), evidence);
end;
$$;
revoke execute on function public.report_pull_up(uuid, text, uuid) from public, anon;
grant execute on function public.report_pull_up(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Live updates and the hourly tidy-up
-- ---------------------------------------------------------------------
-- Screens hear about changes live (only what the rules above let them see). Both tables keep the normal
-- "replica identity", so a removed row only carries its random id.
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['pull_ups', 'pull_up_invitees'] loop
      if not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end;
$$;

-- Deletes ended pull ups (with their answers) and send lines older than a day. Only to keep less data: an ended one is never
-- shown anyway. One that someone is changing at that very moment is left for the next hour, so the tidy-up
-- never waits for anyone.
create or replace function private.pull_up_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from public.pull_ups p
   where p.id in (select q.id from public.pull_ups q where q.ends_at <= now() order by q.id for update skip locked);
  delete from private.pull_up_send_log l where l.sent_at <= now() - interval '24 hours';
$$;
revoke all on function private.pull_up_tidy() from public, anon, authenticated;

-- Every hour, at 41 minutes past (Supabase's built-in pg_cron). Skipped where pg_cron isn't available.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'peekaboo-pull-up-tidy';
  perform cron.schedule('peekaboo-pull-up-tidy', '41 * * * *', 'select private.pull_up_tidy()');
exception when others then
  raise notice 'pg_cron not available here – the Pull up tidy-up is not scheduled: %', sqlerrm;
end $$;

commit;
