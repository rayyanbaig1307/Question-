-- =====================================================================
-- Plans board 📋 (the owner, 27 Nov 2026). Safe to run more than once.
--
-- Note (18 Dec 2026, the Plans tab): running this file again after 20270214000000_plans_tab.sql is safe. The "Real
-- friends only" rules, the place on a plan, the 3 hours (make_plan) and the checks all stay as they are. Only two
-- things go back until 20270214000000_plans_tab.sql is run again: the words of the "is in" notification (join_plan
-- below has the older words), and the place in the server's copy of a reported plan (report_plan below leaves it out).
--
-- * Post a quick plan, like "gym at 6" or "anyone down for food?": a short note (up to 100 characters) and, if you
--   want, a time (from 5 minutes to 24 hours from now).
-- * Friends tap "I'm in" (and can take it back). The person who posted it sees everyone who is in.
-- * Who sees it: every friend (an accepted friend request) – also people who added a public account in one tap –
--   and nobody who blocked you or who you blocked, checked both ways. Under-18s: friends from an older one-tap add
--   (before 6 Nov, when adding a teen didn't need their OK yet) don't see the teen's plans, and the teen doesn't see
--   theirs – the same rule as Down now, Pull up and lives (private.live_friends, 20261226000000_livestreams.sql,
--   which is live).
-- * Who's in:
--   - the person who posted it sees everyone who is in (that they're still friends with);
--   - a friend sees their own "I'm in", and the names of other people who are in only if they're friends with them
--     too. Otherwise they only see how many are in.
--   - Nobody else sees anything.
-- * If you unfriend or block someone, they stop seeing your plans and you stop seeing theirs, and their "I'm in" on
--   your plans (and yours on theirs) is taken off.
-- * It disappears for everyone when its time has passed, or 24 hours after it was posted (whichever comes first).
--   The server sets the times. One that is over is never sent to anyone, even before the hourly tidy-up deletes it.
-- * The app can't write the tables itself – only post_plan, join_plan and delete_plan can.
-- * Limits: at most 3 plans up at once, and at most 10 posted in any 24 hours (counted from the real post times;
--   deleting a plan doesn't give one back). The word filter checks the note.
-- * Notifications (each with the "New plans" switch in Settings → Notifications, on unless turned off, and never to
--   someone who muted that friend, blocked them or is under the teen rule):
--   - friends get one for your first 3 plans in any 24 hours (plans after that are posted quietly). Only phones
--     with the app update that can open a plan get it (push_tokens.can_plans, set by the app);
--   - you get "is in" at most once for each friend, and at most once every 10 minutes for each plan (taking it
--     back and joining again never sends it again);
--   - nothing is sent when a plan is deleted.
-- * Reporting: a friend's report is saved with a copy of the note and time (written by the server), so the owner can
--   still read what it said after the plan is gone. It's a normal report about the person who posted it (content
--   type 'user') – the list of report kinds is not changed. Words that someone sends into a report about a person
--   themselves (only a made-up request can) start with "Written by the reporter: ", so a copy can't be faked.
-- * "I'm in" and taking it back: at most 10 changes in 10 minutes for each person and plan (taking it back always
--   works), so nobody can make everyone's screens load again and again.
-- * It doesn't need 20261231000000, 20270102000000, 20270104000000 (Down now) or 20270105000000 (Pull up): it has
--   its own copies of the two Pull up helpers it would use (private.plan_friends and private.plan_when) and uses only
--   things that are live. So it is safe to run straight after 20270103000000, before or after Down now and Pull up.
--
-- Emergency off switches (SQL Editor):
-- Hide Plans everywhere (the app hides Plans when it can't read the table):
--   revoke select on public.plans from authenticated;
-- Stop new plans (people can still see, join and delete the ones already up):
--   revoke execute on function public.post_plan(uuid, text, timestamptz, uuid) from authenticated;
-- Stop only the "posted a plan" notifications:
--   revoke execute on function public.set_plans_push_ok(text, boolean) from authenticated;
--   update public.push_tokens set can_plans = false;
-- Running this file again brings them back (phones get "posted a plan" notifications again once the app is opened).
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The tables
-- ---------------------------------------------------------------------
-- One row per plan. The id is made on the phone, so trying again after a lost answer can't post twice.
create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null constraint plans_user_id_fkey references public.profiles (id) on delete cascade,
  note text not null constraint plans_note_length check (char_length(note) between 1 and 100),
  starts_at timestamptz,          -- empty: no set time
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  -- How many people are in (kept right by the recount below), so a friend who can't see some names still sees how
  -- many are in.
  joined_count integer not null default 0 check (joined_count >= 0),
  -- It's over at its time, or 24 hours after it was posted – whichever comes first.
  constraint plans_gone_by check (expires_at = least(coalesce(starts_at, created_at + interval '24 hours'), created_at + interval '24 hours')),
  -- Its time (if it has one) is after it was posted, and at most 24 hours later.
  constraint plans_time_window check (starts_at is null or (starts_at > created_at and starts_at <= created_at + interval '24 hours'))
);
create index if not exists plans_user_idx on public.plans (user_id, expires_at);
create index if not exists plans_expires_idx on public.plans (expires_at);

-- One row per person who is in. The id is random, so a removed row's live update only ever carries that random id –
-- never who left.
create table if not exists public.plan_joins (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null constraint plan_joins_plan_id_fkey references public.plans (id) on delete cascade,
  user_id uuid not null constraint plan_joins_user_id_fkey references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint plan_joins_once unique (plan_id, user_id)
);
create index if not exists plan_joins_user_idx on public.plan_joins (user_id);

-- Private (nobody can read these through the app):
-- one line for each plan someone posted, with when, and whether it was one of the first 3 that day (those send a
-- notification), for the "3 up at once, 10 a day, 3 notifications a day" limits (deleting a plan doesn't take its
-- line back). Lines older than a day are tidied away …
create table if not exists private.plan_post_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  posted_at timestamptz not null default now(),
  pushed boolean not null default false
);
create index if not exists plan_post_log_user_idx on private.plan_post_log (user_id, posted_at);
-- … and who already said "I'm in" (so the person who posted it is told once per friend, even if they take it back
-- and join again), when that person was last told for that plan (at most once every 10 minutes), and how many
-- times this friend changed their answer lately (at most 10 "I'm in"s and take-backs in 10 minutes, counted from
-- changes_since). The lines go with the plan, and with the account (the deletion trigger below removes them). They
-- are not linked to the "I'm in" row on purpose: then taking it back and joining again would send the notification
-- again, and start the count again.
create table if not exists private.plan_join_pushes (
  plan_id uuid not null references public.plans (id) on delete cascade,
  user_id uuid not null,
  said_at timestamptz not null default now(),
  pushed_at timestamptz,
  changes integer not null default 0,
  changes_since timestamptz not null default now(),
  primary key (plan_id, user_id)
);
create index if not exists plan_join_pushes_user_idx on private.plan_join_pushes (user_id);
revoke all on table private.plan_post_log, private.plan_join_pushes from public, anon, authenticated;

-- The "New plans" switch in Settings → Notifications (on unless turned off).
alter table public.notification_prefs add column if not exists plans boolean not null default true;
-- Can this phone open a plan? Set by the app with set_plans_push_ok (below). Phones without the app update never
-- set it, so they don't get "posted a plan" notifications they can't open.
alter table public.push_tokens add column if not exists can_plans boolean not null default false;

-- ---------------------------------------------------------------------
-- 2. Who can see what
-- ---------------------------------------------------------------------
alter table public.plans enable row level security;
alter table public.plan_joins enable row level security;

-- App users may only read them (and only what the rules below let them see). Visitors get nothing.
revoke all on table public.plans, public.plan_joins from anon, authenticated;
grant select on table public.plans, public.plan_joins to authenticated;

-- Are these two people friends who may see each other's plans? Accepted friends, no block either way, and not an
-- older one-tap add an under-18 never said yes to – checked both ways round. (A copy of private.pull_up_friends,
-- so this file doesn't need the Pull up one.)
create or replace function private.plan_friends(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.live_friends(a, b) and private.live_friends(b, a), false);
$$;
revoke all on function private.plan_friends(uuid, uuid) from public, anon, authenticated;

-- Can the logged-in person see `poster`'s plans? The poster, or their friends. Never a banned poster's (not even
-- the poster's own, the same as Pull up).
create or replace function private.can_see_plan(poster uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.invite_user_ok(poster) and (poster = auth.uid() or private.plan_friends(poster, auth.uid())), false);
$$;
revoke all on function private.can_see_plan(uuid) from public, anon;
grant execute on function private.can_see_plan(uuid) to authenticated;

-- Can the logged-in person see that `person` is in on this plan? The poster sees everyone they're still friends
-- with. A friend sees their own row, and other people only if they're friends with them too (and the poster is
-- still friends with them). Never for a plan that is over, or a banned poster's. Only for someone who really is in,
-- so it can't be used to check who is friends with whom.
create or replace function private.can_see_plan_join(plan uuid, person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p.expires_at > now() and private.invite_user_ok(p.user_id) and (
             (p.user_id = auth.uid() and private.plan_friends(p.user_id, person))
             or (p.user_id <> auth.uid() and private.plan_friends(p.user_id, auth.uid())
                 and (person = auth.uid() or (private.plan_friends(auth.uid(), person) and private.plan_friends(p.user_id, person)))))
           and exists (select 1 from public.plan_joins j where j.plan_id = p.id and j.user_id = person)
      from public.plans p
     where p.id = plan), false);
$$;
revoke all on function private.can_see_plan_join(uuid, uuid) from public, anon;
grant execute on function private.can_see_plan_join(uuid, uuid) to authenticated;

-- Never one that is over.
drop policy if exists "Friends can see plans" on public.plans;
create policy "Friends can see plans" on public.plans for select to authenticated
  using (expires_at > now() and private.can_see_plan(user_id));
drop policy if exists "Friends can see who is in" on public.plan_joins;
create policy "Friends can see who is in" on public.plan_joins for select to authenticated
  using (private.can_see_plan_join(plan_id, user_id));
-- No insert, update or delete rules: only the functions below write these tables.

-- ---------------------------------------------------------------------
-- 3. Keeping the count right, the word filter, unfriending and deleted accounts
-- ---------------------------------------------------------------------
-- Counts who is in on a plan again (whenever an "I'm in" row is added, changed or removed).
create or replace function private.plan_recount(plan uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  total integer;
begin
  -- Wait for anyone else who is changing this plan, so the count below includes their change.
  perform 1 from public.plans p where p.id = plan for no key update;
  if not found then
    return;   -- the plan is gone (or being deleted): nothing to count
  end if;
  select count(*) into total from public.plan_joins j where j.plan_id = plan;
  update public.plans p set joined_count = total
   where p.id = plan and p.joined_count is distinct from total;
end;
$$;
revoke all on function private.plan_recount(uuid) from public, anon, authenticated;

create or replace function private.plan_joins_recount()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform private.plan_recount(old.plan_id);
  end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.plan_id is distinct from old.plan_id) then
    perform private.plan_recount(new.plan_id);
  end if;
  return null;
end;
$$;
revoke all on function private.plan_joins_recount() from public, anon, authenticated;
drop trigger if exists plan_joins_recount on public.plan_joins;
create trigger plan_joins_recount after insert or update or delete on public.plan_joins
  for each row execute function private.plan_joins_recount();

-- The same word filter as other text other people see. Swearing is fine, slurs aren't.
drop trigger if exists word_filter on public.plans;
create trigger word_filter before insert or update on public.plans
  for each row execute function private.enforce_word_filter('note', 'content');

-- Unfriending or blocking (block_user deletes the friendship): the two stop seeing each other's plans (the rules
-- above), and their "I'm in" on each other's plans is taken off (and the count is done again). The plans are locked
-- first, in id order – the same order as joining – so the two never wait for each other forever. An "I'm in" that
-- is being saved at this very moment can't slip past this: join_plan holds the friendship first (see there), so
-- the unfriend waits for it to finish and then takes it off here.
create or replace function private.plan_unfriended()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.plans p
   where (p.user_id = old.requester_id
          and exists (select 1 from public.plan_joins j where j.plan_id = p.id and j.user_id = old.addressee_id))
      or (p.user_id = old.addressee_id
          and exists (select 1 from public.plan_joins j where j.plan_id = p.id and j.user_id = old.requester_id))
   order by p.id
     for no key update;
  delete from public.plan_joins j
   using public.plans p
   where p.id = j.plan_id
     and ((p.user_id = old.requester_id and j.user_id = old.addressee_id)
       or (p.user_id = old.addressee_id and j.user_id = old.requester_id));
  return null;
end;
$$;
revoke all on function private.plan_unfriended() from public, anon, authenticated;
drop trigger if exists plans_unfriended on public.friendships;
create trigger plans_unfriended after delete on public.friendships
  for each row execute function private.plan_unfriended();

-- Deleting an account deletes its plans, its "I'm in"s (and the counts are done again) and its private "is in"
-- lines. The locks are taken here first, in the same order as everything else (the profile, then friendships, then
-- plans): the account's friendships (in id order, like unfriending or blocking, and like joining, which holds the
-- friendship before the plan), then the plans (in id order, like joining and deleting). So a deletion and someone unfriending, blocking, joining or deleting at the same moment
-- take turns instead of waiting for each other forever. Nothing is locked for an account with no plans and no
-- "I'm in". (Triggers run in name order, so this one runs before the Pull up one: friendships, then plans, then
-- pull ups.)
create or replace function private.lock_plans_of_account()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  if not exists (select 1 from public.plans p where p.user_id = old.id)
     and not exists (select 1 from public.plan_joins j where j.user_id = old.id) then
    delete from private.plan_join_pushes c where c.user_id = old.id;
    return old;
  end if;
  perform 1 from public.friendships f
   where f.requester_id = old.id or f.addressee_id = old.id
   order by f.id
     for update;
  for r in
    select x.id, bool_or(x.mine) as mine from (
      select p.id, true as mine from public.plans p where p.user_id = old.id
      union all
      select j.plan_id, false from public.plan_joins j where j.user_id = old.id
    ) x
    group by x.id
    order by x.id
  loop
    if r.mine then
      perform 1 from public.plans p where p.id = r.id for update;            -- theirs: deleted
    else
      perform 1 from public.plans p where p.id = r.id for no key update;     -- they're in: counted again
    end if;
  end loop;
  delete from private.plan_join_pushes c where c.user_id = old.id;
  return old;
end;
$$;
revoke all on function private.lock_plans_of_account() from public, anon, authenticated;
drop trigger if exists plans_lock_before_delete on public.profiles;
create trigger plans_lock_before_delete before delete on public.profiles
  for each row execute function private.lock_plans_of_account();

-- ---------------------------------------------------------------------
-- 4. Notifications
-- ---------------------------------------------------------------------
-- A plan's time for a notification, in that person's own clock: "today at 6:00 PM", "tomorrow at 8:30 AM",
-- "Saturday at 7:00 PM", or "right now". The time zone comes from the phone they used most recently. Without one it
-- says "in 40 min" or "in about 2 hours". Nothing (null) for a plan with no set time. (A copy of
-- private.pull_up_when, so this file doesn't need the Pull up one.)
create or replace function private.plan_when(starts timestamptz, person uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  off integer;
  local_start timestamp;
  local_now timestamp;
  minutes integer;
  hours integer;
begin
  if starts is null then
    return null;
  end if;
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
revoke all on function private.plan_when(timestamptz, uuid) from public, anon, authenticated;

-- Sends a Plans notification to `person` about `about` (who is in). Nothing is sent (and false is returned) to a
-- banned person or one without an account, about a banned person, when the two aren't friends who may see each
-- other's plans (blocks either way, the teen rule), when `person` turned "New plans" off, or when they muted
-- `about`'s notifications.
create or replace function private.plan_push(person uuid, about uuid, title text, body text, plan uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not private.invite_user_ok(person)
     or not private.invite_user_ok(about)
     or not private.plan_friends(person, about)
     or not coalesce((select n.plans from public.notification_prefs n where n.user_id = person), true)
     or coalesce((select s.mute_messages from public.friend_settings s
                   where s.user_id = person and s.friend_id = about), false) then
    return false;
  end if;
  -- send_push lets unknown kinds through, so the switch is checked above.
  perform private.send_push(person, 'plans', title, body,
    jsonb_build_object('type', 'plan', 'plan', plan));
  return true;
end;
$$;
revoke all on function private.plan_push(uuid, uuid, text, text, uuid) from public, anon, authenticated;

-- "📋 Sam posted a plan" to each friend who can see it, on phones that can open a plan, who have "New plans" on and
-- haven't muted the poster. The time is in each friend's own clock. 100 messages per request (Expo's limit). A
-- problem never stops the plan being posted.
create or replace function private.push_new_plan(plan uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.plans;
  title_words text;
  batch jsonb;
begin
  select * into p from public.plans x where x.id = plan;
  if not found then
    return;
  end if;
  title_words := '📋 ' || coalesce(private.push_name(p.user_id), 'A friend') || ' posted a plan';
  for batch in
    with phones as (
      select distinct t.token, t.user_id
        from public.friendships f
        join public.push_tokens t
          on t.user_id = case when f.requester_id = p.user_id then f.addressee_id else f.requester_id end
       where f.status = 'accepted' and (f.requester_id = p.user_id or f.addressee_id = p.user_id)
         and t.can_plans
         and t.user_id <> p.user_id
         and private.plan_friends(p.user_id, t.user_id)
         and private.invite_user_ok(t.user_id)
         and coalesce((select n.plans from public.notification_prefs n where n.user_id = t.user_id), true)
         and not coalesce((select s.mute_messages from public.friend_settings s
                            where s.user_id = t.user_id and s.friend_id = p.user_id), false)
    ),
    numbered as (
      select ph.token, ph.user_id, (row_number() over (order by ph.token) - 1) as n from phones ph
    )
    select jsonb_agg(jsonb_build_object(
             'to', nb.token, 'title', title_words,
             'body', p.note || coalesce(' · ' || private.plan_when(p.starts_at, nb.user_id), ''),
             'data', jsonb_build_object('type', 'plan', 'plan', p.id),
             'sound', 'default', 'channelId', 'default') order by nb.n)
      from numbered nb group by nb.n / 100 order by nb.n / 100
  loop
    begin
      perform net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        body := batch,
        headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb
      );
    exception when others then
      raise warning 'Plans: a notification batch could not be queued: %', sqlerrm;
    end;
  end loop;
end;
$$;
revoke all on function private.push_new_plan(uuid) from public, anon, authenticated;

-- The app says whether this phone can open a plan (sent after register_push_token; only your own phone).
create or replace function public.set_plans_push_ok(push_token text, plans_ok boolean)
returns void language sql security definer set search_path = '' as $$
  update public.push_tokens set can_plans = coalesce(plans_ok, false)
   where token = push_token and user_id = (select auth.uid());
$$;
revoke execute on function public.set_plans_push_ok(text, boolean) from public, anon;
grant execute on function public.set_plans_push_ok(text, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Post, join, delete and report
-- ---------------------------------------------------------------------
-- Posts a plan. Returns when it disappears (its time, or 24 hours from now).
-- plan: the id, made on the phone. Posting the same one again (after a lost answer) changes nothing and returns
-- the same time. note_text: what the plan is. starts: its time (empty = no set time). expected_user_id: the
-- account the screen belongs to, so a phone that just switched accounts can't post from the new account by mistake.
create or replace function public.post_plan(plan uuid, note_text text, starts timestamptz, expected_user_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  earlier record;
  clean_note text;
  open_now integer;
  posted integer;
  pushed integer;
  tell boolean;
  ends timestamptz;
  made uuid;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if plan is null then
    raise exception 'Something went wrong – please try again.';
  end if;
  -- No profile, or a banned account.
  if not private.invite_user_ok(me) then
    raise exception 'Plans aren''t available on your account right now.';
  end if;

  -- One post at a time for each person (two phones at once, or a retry while the first is still going).
  perform pg_advisory_xact_lock(hashtextextended('plan:' || me::text, 0));

  -- Posted already (the answer got lost on the way back): the same time again. Nothing new is counted or sent.
  select p.user_id, p.expires_at into earlier from public.plans p where p.id = plan;
  if found then
    if earlier.user_id = me then
      return earlier.expires_at;
    end if;
    raise exception 'Something went wrong – please try again.';
  end if;

  -- The note: spaces, tabs and new lines are squeezed to one space and trimmed off both ends. Very long text is
  -- refused before it is looked at.
  if char_length(note_text) > 2000 then
    raise exception 'Write a short plan (up to 100 characters).';
  end if;
  clean_note := btrim(regexp_replace(coalesce(note_text, ''), '\s+', ' ', 'g'));
  if clean_note = '' or char_length(clean_note) > 100 then
    raise exception 'Write a short plan (up to 100 characters).';
  end if;

  -- The time (if there is one): from 5 minutes to 24 hours from now.
  if starts is not null then
    if starts < now() + interval '5 minutes' then
      raise exception 'That time is too soon or has passed – pick a later one.';
    end if;
    if starts > now() + interval '24 hours' then
      raise exception 'Pick a time in the next 24 hours.';
    end if;
  end if;

  -- At most 3 plans up at once.
  select count(*) into open_now from public.plans p where p.user_id = me and p.expires_at > now();
  if open_now >= 3 then
    raise exception 'You have 3 plans up already – delete one first.';
  end if;

  -- At most 10 plans in any 24 hours, and only the first 3 send a notification (counted from the real post times,
  -- so posting just before and just after a day boundary still counts as one day). Deleting a plan doesn't give
  -- one back.
  select count(*), count(*) filter (where l.pushed) into posted, pushed
    from private.plan_post_log l
   where l.user_id = me and l.posted_at > now() - interval '24 hours';
  if posted + 1 > 10 then
    raise exception 'You''ve posted a lot of plans today – try again tomorrow.';
  end if;
  tell := pushed < 3;
  -- (An error below undoes this line too, so a refused post is never counted.)
  insert into private.plan_post_log (user_id, pushed) values (me, tell);

  -- Save it (the word filter checks the note here; a bad word undoes everything).
  ends := least(coalesce(starts, now() + interval '24 hours'), now() + interval '24 hours');
  insert into public.plans (id, user_id, note, starts_at, expires_at, created_at)
  values (plan, me, clean_note, starts, ends, now())
  on conflict (id) do nothing
  returning id into made;
  if made is null then
    -- Someone else's id (only possible from a made-up request).
    raise exception 'Something went wrong – please try again.';
  end if;

  -- One notification for each friend who can see it (only for the first 3 plans in any 24 hours).
  if tell then
    perform private.push_new_plan(plan);
  end if;
  return ends;
end;
$$;
revoke execute on function public.post_plan(uuid, text, timestamptz, uuid) from public, anon;
grant execute on function public.post_plan(uuid, text, timestamptz, uuid) to authenticated;

-- Counts one change ("I'm in" or taking it back) by `person` on a plan, for the limit in join_plan: the count
-- starts again 10 minutes after its first change.
create or replace function private.plan_count_change(plan uuid, person uuid)
returns void language sql security definer set search_path = '' as $$
  update private.plan_join_pushes c
     set changes = case when c.changes_since > now() - interval '10 minutes' then c.changes + 1 else 1 end,
         changes_since = case when c.changes_since > now() - interval '10 minutes' then c.changes_since else now() end
   where c.plan_id = plan and c.user_id = person;
$$;
revoke all on function private.plan_count_change(uuid, uuid) from public, anon, authenticated;

-- A friend taps "I'm in" (joining = true) or takes it back (false). Returns true when they're in.
-- The person who posted it gets "is in" the first time each friend is in, at most once every 10 minutes for each
-- plan. Taking it back never sends anything. At most 10 changes in 10 minutes for each person and plan (each one
-- makes the screens of everyone looking at the plan load again), then "I'm in" says to slow down – taking it back
-- always works.
create or replace function public.join_plan(plan uuid, joining boolean, expected_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  poster uuid;
  p public.plans;
  total integer;
  known boolean;
  changes_now integer;
  since timestamptz;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if joining is null then
    raise exception 'Something went wrong – please try again.';
  end if;

  -- The locks, in the same order as deleting an account and unfriending (profile, then friendship, then plan), so
  -- they never wait for each other forever: your own profile (joining from a second phone while the account is being
  -- deleted waits for that), then your friendship with the poster (an unfriend or block at the same moment waits
  -- until this is saved, and then takes the "I'm in" off – or this waits for it, and finds you're not friends any
  -- more), then the plan.
  perform 1 from public.profiles x where x.id = me for key share;
  select x.user_id into poster from public.plans x where x.id = plan;
  if poster is not null and poster <> me then
    perform 1 from public.friendships f
     where (f.requester_id = poster and f.addressee_id = me) or (f.requester_id = me and f.addressee_id = poster)
       for key share;
  end if;
  select * into p from public.plans x where x.id = plan for no key update;
  if not found or p.expires_at <= now() then
    raise exception 'This plan is over or was deleted.';
  end if;
  if p.user_id = me then
    raise exception 'You can''t join your own plan.';
  end if;
  -- Not friends (any more), or a banned poster: the same words, so nobody learns whether a plan they can't see
  -- exists.
  if not private.plan_friends(p.user_id, me) or not private.invite_user_ok(p.user_id) then
    raise exception 'This plan is over or was deleted.';
  end if;

  -- Taking it back: always allowed (also for a banned account, and also after 10 changes). Counted as a change.
  if not joining then
    delete from public.plan_joins j where j.plan_id = plan and j.user_id = me;
    if found then
      perform private.plan_count_change(plan, me);
    end if;
    return false;
  end if;
  if not private.invite_user_ok(me) then
    raise exception 'Plans aren''t available on your account right now.';
  end if;
  if exists (select 1 from public.plan_joins j where j.plan_id = plan and j.user_id = me) then
    return true;   -- already in: nothing changes, nothing is counted or sent
  end if;

  -- At most 10 changes in 10 minutes (nothing is saved, and nobody's screen loads again, when it says no).
  select c.changes, c.changes_since into changes_now, since
    from private.plan_join_pushes c where c.plan_id = plan and c.user_id = me;
  known := found;
  if known and since > now() - interval '10 minutes' and changes_now >= 10 then
    raise exception 'Slow down – try again in a few minutes.';
  end if;

  insert into public.plan_joins (plan_id, user_id) values (plan, me)
  on conflict (plan_id, user_id) do nothing;
  if not found then
    return true;
  end if;
  if known then
    perform private.plan_count_change(plan, me);
  else
    insert into private.plan_join_pushes (plan_id, user_id, changes, changes_since) values (plan, me, 1, now())
    on conflict do nothing;
  end if;

  -- Only the first time this friend is in, and not within 10 minutes of the last one for this plan.
  if not known and not exists (select 1 from private.plan_join_pushes c
                                where c.plan_id = plan and c.pushed_at > now() - interval '10 minutes') then
    select x.joined_count into total from public.plans x where x.id = plan;
    if private.plan_push(p.user_id, me,
         '🙌 ' || coalesce(private.push_name(me), 'A friend') || ' is in',
         p.note || ' · ' || total || ' in so far',
         plan) then
      update private.plan_join_pushes c set pushed_at = now()
       where c.plan_id = plan and c.user_id = me;
    end if;
  end if;
  return true;
end;
$$;
revoke execute on function public.join_plan(uuid, boolean, uuid) from public, anon;
grant execute on function public.join_plan(uuid, boolean, uuid) to authenticated;

-- The person who posted it deletes it: it's gone for everyone at once (with who's in). Always allowed for your own
-- plan (also for a banned account). Someone else's, or one that's already gone, changes nothing. No notification.
create or replace function public.delete_plan(plan uuid, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  perform 1 from public.plans x where x.id = plan and x.user_id = me for update;
  if not found then
    return;
  end if;
  delete from public.plans x where x.id = plan;
end;
$$;
revoke execute on function public.delete_plan(uuid, uuid) from public, anon;
grant execute on function public.delete_plan(uuid, uuid) to authenticated;

-- Words in any report that the reporter sent in themselves (the app never sends any – only a made-up request can)
-- start with "Written by the reporter: ", whatever the report is about (a person, a message, a post…). So words that
-- don't start that way were written by the server: the copy of a plan ("Plan <id>: …", from report_plan) or of a
-- pull up ("Pull up <id>: …", from report_pull_up), which the owner can trust. (For a live comment or a public chat
-- message the server puts its own copy first – "Comment: …" or "Message: …" – and any words the reporter sent in
-- come after it, marked.) Exactly the same in 20270105000000_pull_up.sql, so either file is enough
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

-- A friend reports a plan (the ⋯ menu → Report). The report is about the person who posted it (content type 'user',
-- the same as reporting a profile or a pull up), and the server copies the plan's note and time into it. Nobody can
-- fake that copy (words a reporter sends in themselves are marked "Written by the reporter: ", above), and it stays
-- with the report after the plan is deleted or tidied away. Only a friend who can see the plan can do this; anyone
-- else gets the usual "over or was deleted" words. Reporting the same plan again saves nothing new (a marked, made-up
-- copy doesn't count, so it can never stop the real one being saved).
create or replace function public.report_plan(plan uuid, reason text, expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  p public.plans;
  evidence text;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  select * into p from public.plans x where x.id = plan;
  if not found or p.expires_at <= now() or p.user_id = me or not private.plan_friends(p.user_id, me) then
    raise exception 'This plan is over or was deleted.';
  end if;
  -- One report at a time for each person and plan (a second tap at the same moment).
  perform pg_advisory_xact_lock(hashtextextended('plan_report:' || me::text || ':' || p.id::text, 0));
  evidence := left('Plan ' || p.id || ': ' || p.note
               || coalesce(' · at ' || to_char(p.starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', ' · no time')
               || ' · posted ' || to_char(p.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', 1000);
  -- Already reported by you (a second tap, or trying again after a lost answer): saved once.
  if exists (select 1 from public.reports r
              where r.reporter_id = me and r.content_type = 'user' and r.content_id = p.user_id
                and r.details like 'Plan ' || p.id || ':%') then
    return;
  end if;
  insert into public.reports (reporter_id, reported_user_id, content_type, content_id, reason, details)
  values (me, p.user_id, 'user', p.user_id, left(coalesce(nullif(btrim(reason), ''), 'other'), 100), evidence);
end;
$$;
revoke execute on function public.report_plan(uuid, text, uuid) from public, anon;
grant execute on function public.report_plan(uuid, text, uuid) to authenticated;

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
    foreach t in array array['plans', 'plan_joins'] loop
      if not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end;
$$;

-- Deletes plans that are over (with who's in and the private "is in" lines) and post lines older than a day. Only
-- to keep less data: one that is over is never shown anyway. One that someone is changing at that very moment is
-- left for the next hour, so the tidy-up never waits for anyone.
create or replace function private.plan_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from public.plans p
   where p.id in (select q.id from public.plans q where q.expires_at <= now() order by q.id for update skip locked);
  delete from private.plan_post_log l where l.posted_at <= now() - interval '24 hours';
$$;
revoke all on function private.plan_tidy() from public, anon, authenticated;

-- Every hour, at 53 minutes past (Supabase's built-in pg_cron). Skipped where pg_cron isn't available.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'peekaboo-plans-tidy';
  perform cron.schedule('peekaboo-plans-tidy', '53 * * * *', 'select private.plan_tidy()');
exception when others then
  raise notice 'pg_cron not available here – the Plans tidy-up is not scheduled: %', sqlerrm;
end $$;

commit;
