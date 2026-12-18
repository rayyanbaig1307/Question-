-- =====================================================================
-- Plans tab 📋 (the owner, 18 Dec 2026). Safe to run more than once.
--
-- The new Plans tab shows ONE list made of the two things we already have:
--   * a plan for all friends        = a row in public.plans      (+ public.plan_joins for "I'm in")
--   * a plan for picked friends     = a row in public.pull_ups   (+ public.pull_up_invitees with "I'm in" / "Can't")
-- and the "I'm down" switch is public.down_now. No new tables.
--
-- EVERYTHING THIS FILE TOUCHES (one line each):
--   function private.meet_up_friends(uuid,uuid)   NEW helper: these two are friends both ways and neither is banned
--   function private.meet_up_ok(uuid)             NEW helper: may the person looking see this owner's row?
--   function private.meet_up_plan_ok(uuid)        NEW helper: the same, for the person who made that plan
--   function private.meet_up_invite_ok(uuid)      NEW helper: the same, for the person who sent that invite
--   function private.meet_up_place_problem(text)  NEW helper: says what is wrong with a place (too long, an address)
--   function private.invite_time_words(timestamptz,uuid)  NEW helper: "now" / "at 7 PM" / "tomorrow at 9 AM" for a push
--   table    public.down_now                      check "down_now_one_hour" -> "down_now_three_hours" (up to 3 hours;
--                                                 a 1-hour one still fits)
--   policy   "Real friends only" on public.down_now          NEW, restrictive (it can only hide rows)
--   function public.set_down(boolean,uuid)        NEW, for the new app: "I'm down" for 3 hours
--   table    public.plans                         NEW column "place" (text, '' = no place, up to 60 characters),
--                                                 NEW check "plans_place_length"
--   table    public.plans                         checks "plans_gone_by" + "plans_time_window" -> "plans_end_time" +
--                                                 "plans_start_window" (the old shape and the new one both fit)
--   trigger  plan_place_word_filter on public.plans    NEW: the word filter also looks at the place
--   policy   "Real friends only" on public.plans             NEW, restrictive
--   policy   "Real friends only" on public.plan_joins        NEW, restrictive
--   function private.push_plan_invite(uuid)       NEW private: "Ray invited you: 🍔 Food at 7 PM" to each friend
--   function public.make_plan(uuid,text,text,timestamptz,uuid)  NEW, for the new app: a plan for all friends
--   function public.join_plan(uuid,boolean,uuid)  body: ONLY the notification's words ("Sam is in for 🍔 Food")
--   function public.report_plan(uuid,text,uuid)   body: ONLY that the report's copy also holds the place
--   table    public.pull_ups                      check "pull_ups_place_length": the place may be empty (still up to 60)
--   table    public.pull_ups                      check "pull_ups_six_hours" -> "pull_ups_end_time" (3 hours or 6 hours
--                                                 after its start – both fit)
--   policy   "Real friends only" on public.pull_ups          NEW, restrictive
--   policy   "Real friends only" on public.pull_up_invitees  NEW, restrictive
--   function public.invite_to_plan(uuid,uuid[],text,text,timestamptz,uuid)  NEW, for the new app: a plan for picked friends
--   function public.answer_pull_up(uuid,boolean,uuid)  body: ONLY the notification's words ("Sam is in for 🍔 Food")
--
-- NOT touched (same name, same text, same timing as before):
--   * public.set_down_now (1 hour), public.post_plan (gone at its time, or after 24 hours), public.send_pull_up
--     (a place is needed, ends 6 hours after its start) and their notifications – phones that haven't loaded the new
--     app yet keep working exactly as today.
--   * the five "who can see" rules that were already there (same names, same text) and their helpers.
--   * delete_plan, cancel_pull_up, report_pull_up, set_plans_push_ok, the three hourly tidy-ups, the live updates.
--   * No row that is already saved is changed or deleted by this file.
--
-- Who can see what (the new "Real friends only" rules):
--   A row is shown only when BOTH the old rule and the new rule say yes. The new rule says yes when the row is
--   your own, or when its owner and you are friends both ways (you follow each other; no block either way; not an
--   older one-tap add an under-18 never said yes to) AND neither of you is banned. For "who's in" and "who's
--   invited" both the person in the row and the person who made the plan must pass. A not-invited friend still
--   sees nothing of a picked-friends plan (the old rule already says so). There is no age rule (the owner, 18 Dec).
--   These rules have their own names and their own helpers, so running one of the three first files again
--   (20270104000000_down_now.sql, 20270105000000_pull_up.sql, 20270106000000_plans.sql) cannot undo them.
--
-- What is new for people on the new app:
--   * "I'm down" 🟢 lasts 3 hours (set_down). Still no location, still NO notification, still 10 turn-ons an hour.
--   * A plan can have a place (optional). Its time can be "now". It stays up until 3 hours after it starts.
--     A place that looks like a street address or a flat number ("12 Main St", "12a Oak Street", "Apt. 4") is
--     refused, so nobody posts a home address by mistake. A time or a count is not a house number ("5 pm Oak
--     Street", "2 min from Main St" are fine). This is NOT the long check-in list: "7-Eleven" and "school gym" are fine.
--     The word filter is switched off for everything since 14 Dec, so no word check runs on the note or the place
--     today (it would look at both again if the owner switches it back on).
--   * Notifications: "Ray invited you: 🍔 Food at 7 PM" (title "📋 New plan") and "Sam is in for 🍔 Food" (title
--     "🙌 Your plan"). The time is in the clock of the person who GETS it (their phone's saved time zone); "now"
--     when it starts now; without a saved time zone "in 40 min" / "in about 2 hours". The place is never in a
--     notification. Who gets one, how often, and what a tap opens are the same as before.
--
-- Each part is skipped (with a notice) when its table isn't on this database.
--
-- Emergency off switches (SQL Editor) – the ones in the three first files still work, plus:
--   revoke execute on function public.set_down(boolean, uuid) from authenticated;
--   revoke execute on function public.make_plan(uuid, text, text, timestamptz, uuid) from authenticated;
--   revoke execute on function public.invite_to_plan(uuid, uuid[], text, text, timestamptz, uuid) from authenticated;
-- Running this file again brings them back.
--
-- Running one of the three first files again after this one is fine: their functions still fit the tables, and
-- the "Real friends only" rules stay. Only two small things go back until THIS file is run again: the words of
-- the "is in" notifications (20270105 and 20270106), and the place in a plan report's copy (20270106).
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 0. The helpers every part uses
-- ---------------------------------------------------------------------
do $shared$
begin
  if to_regclass('public.down_now') is null and to_regclass('public.plans') is null
     and to_regclass('public.pull_ups') is null then
    raise notice 'Down now, Plans and Pull up are not on this database – nothing to do.';
    return;
  end if;

  -- Are these two people real friends who may meet up? Friends both ways (accepted friends = they follow each
  -- other, no block either way, not an older one-tap add an under-18 never said yes to), and neither is banned or
  -- without an account.
  create or replace function private.meet_up_friends(a uuid, b uuid)
  returns boolean language sql stable security definer set search_path = '' as $fn$
    select coalesce(
      private.invite_user_ok(a) and private.invite_user_ok(b)
      and private.live_friends(a, b) and private.live_friends(b, a), false);
  $fn$;
  revoke all on function private.meet_up_friends(uuid, uuid) from public, anon, authenticated;

  -- May the logged-in person see a row that belongs to `owner`? Their own, always. Someone else's only when the
  -- two are real friends (the rule above).
  create or replace function private.meet_up_ok(owner uuid)
  returns boolean language sql stable security definer set search_path = '' as $fn$
    select coalesce(owner = auth.uid() or private.meet_up_friends(owner, auth.uid()), false);
  $fn$;
  revoke all on function private.meet_up_ok(uuid) from public, anon, authenticated;
  grant execute on function private.meet_up_ok(uuid) to authenticated;

  -- What is wrong with this place? Nothing (null) when it is fine. Empty is fine: a place is optional.
  -- Refused: more than 60 characters, and text that looks like a home address:
  --   1. a house number, then one to three words, then a street word: "12 Main St", "12a Oak Street",
  --      "12, Oak Street", "1200 west pine road", "12 North Oak Hill Street".
  --      The number must stand on its own (not the "30" of "7:30", not "7-Eleven"), and the word right after it must
  --      not be a time, a count or a small joining word: "5 pm Oak Street", "2 min from Oak Road",
  --      "4 people at Park Place", "5 Guys on Main St" and "at 7 on Main St" are all fine.
  --   2. a house number right before rue / chemin / avenue / boulevard: "12 rue Principale", "8, chemin des Pins".
  --   3. a flat number: "apt 4", "Apt. 4", "Apartment #12", "unit 7", "Suite 200", "flat 2b".
  -- A shop or a spot is fine, also one with a number in its name ("7-Eleven", "Court 3", "Room 12", "Pier 39",
  -- "Studio 54", "24 Hour Fitness"). It is a helper against posting a home address by mistake, not a wall: it can't
  -- know every way to write one.
  create or replace function private.meet_up_place_problem(place text)
  returns text language sql immutable set search_path = '' as $fn$
    select case
      when place is null or place = '' then null
      when char_length(place) > 60 then 'Write a shorter place (up to 60 characters).'
      when lower(place) ~ ('(^|[^0-9a-z:.])[0-9]+[a-z]?,?[[:space:]]+'
          || '(?!(am|pm|a[.]m|p[.]m|min|mins|minute|minutes|hr|hrs|hour|hours|people|ppl|friends|guys|girls|boys|of|us|or|to|and|at|on|in|by|near|from|for|the|a|more|block|blocks|km|mile|miles|mi|times|ish|oclock|o''clock)([^a-z]|$))'
          || '([^[:space:]]+[[:space:]]+){1,3}'
          || '(st|street|ave|avenue|av|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|cres|crescent|way|pl|place|pkwy|parkway|hwy|highway|rue|chemin)([^a-z]|$)')
        or lower(place) ~ '(^|[^0-9a-z:.])[0-9]+[a-z]?[[:space:]]*,?[[:space:]]+(rue|chemin|avenue|av|boulevard|boul)[[:space:]]+[^[:space:]]'
        or lower(place) ~ '(^|[^a-z])(apt|apartment|unit|suite|flat)[.]?[[:space:]]*#?[[:space:]]*[0-9]'
        then 'Name a spot, not an address.'
    end;
  $fn$;
  revoke all on function private.meet_up_place_problem(text) from public, anon, authenticated;

  -- A start time in the clock of the person who gets the notification:
  --   "now"                 – it starts now (or within 2 minutes)
  --   "at 7 PM"             – later today ("at 7:30 PM" when it isn't on the hour)
  --   "tomorrow at 9 AM"    – tomorrow
  --   "Saturday at 7 PM"    – after that
  -- The time zone comes from the phone they used most recently (push_tokens.utc_offset_minutes, saved by the
  -- app). Without one, a clock time could be wrong, so it says "in 40 min" or "in about 2 hours" instead.
  create or replace function private.invite_time_words(starts timestamptz, person uuid)
  returns text language plpgsql stable security definer set search_path = '' as $fn$
  declare
    off integer;
    local_start timestamp;
    local_now timestamp;
    clock text;
    minutes integer;
    hours integer;
  begin
    if starts is null or starts <= now() + interval '2 minutes' then
      return 'now';
    end if;
    select t.utc_offset_minutes into off
      from public.push_tokens t
     where t.user_id = person and t.utc_offset_minutes is not null
     order by t.updated_at desc
     limit 1;
    if off is not null then
      local_start := (starts at time zone 'UTC') + make_interval(mins => off);
      local_now := (now() at time zone 'UTC') + make_interval(mins => off);
      clock := case when extract(minute from local_start) = 0
                    then to_char(local_start, 'FMHH12 AM')
                    else to_char(local_start, 'FMHH12:MI AM') end;
      return case local_start::date - local_now::date
               when 0 then 'at ' || clock
               when 1 then 'tomorrow at ' || clock
               else to_char(local_start, 'FMDay') || ' at ' || clock
             end;
    end if;
    minutes := round(extract(epoch from (starts - now())) / 60);
    if minutes < 60 then
      return 'in ' || minutes || ' min';
    end if;
    hours := round(minutes / 60.0);
    return 'in about ' || hours || case when hours = 1 then ' hour' else ' hours' end;
  end;
  $fn$;
  revoke all on function private.invite_time_words(timestamptz, uuid) from public, anon, authenticated;
end $shared$;

-- ---------------------------------------------------------------------
-- 1. "I'm down": up to 3 hours, real friends only
-- ---------------------------------------------------------------------
do $down$
begin
  if to_regclass('public.down_now') is null then
    raise notice 'Down now is not on this database – part 1 is skipped.';
    return;
  end if;

  -- It never lasts more than 3 hours, whatever is saved. A 1-hour one (set_down_now, older phones) still fits.
  alter table public.down_now drop constraint if exists down_now_one_hour;
  alter table public.down_now drop constraint if exists down_now_three_hours;
  alter table public.down_now add constraint down_now_three_hours
    check (until > started_at and until <= started_at + interval '3 hours');

  -- On top of the rule that was already there ("Friends can see who is down now"): only your own, or a real
  -- friend's (both ways, nobody banned). It can only hide rows, never show more.
  drop policy if exists "Real friends only" on public.down_now;
  create policy "Real friends only" on public.down_now as restrictive for select
    using (private.meet_up_ok(user_id));

  -- The new app's switch. Exactly like set_down_now, but on for 3 hours.
  -- turn_on = true: on for 3 hours from now. If it's already on, nothing changes (the same end time comes back,
  -- nothing new is sent to friends' screens). Returns when it turns off by itself.
  -- turn_on = false: off. Always allowed (also for a banned account). Returns nothing (null).
  -- expected_user_id: the account the screen belongs to, so a phone that just switched accounts can't change the
  -- new account by mistake.
  -- No location is read or needed. No notification is sent. At most 10 turn-ons an hour, counted together with
  -- set_down_now.
  create or replace function public.set_down(turn_on boolean, expected_user_id uuid)
  returns timestamptz language plpgsql security definer set search_path = '' as $fn$
  declare
    me uuid := auth.uid();
    ends timestamptz;
    used integer;
  begin
    if me is null then
      raise exception 'Please log in again';
    end if;
    if expected_user_id is null or me is distinct from expected_user_id then
      raise exception 'Your login has changed - please try again';
    end if;

    -- Off: always allowed.
    if not coalesce(turn_on, false) then
      delete from public.down_now d where d.user_id = me;
      return null;
    end if;

    -- No profile, or a banned account.
    if not private.invite_user_ok(me) then
      raise exception 'Down now isn''t available on your account right now.';
    end if;

    -- Already on: keep the same end time. No new row, so nothing is sent to friends and it doesn't count.
    select d.until into ends from public.down_now d where d.user_id = me and d.until > now();
    if ends is not null then
      return ends;
    end if;

    -- Count this turn-on. The count starts again 1 hour after it started.
    insert into private.down_now_turn_ons as t (user_id, since, times) values (me, now(), 1)
    on conflict (user_id) do update
      set since = case when t.since <= now() - interval '1 hour' then now() else t.since end,
          times = case when t.since <= now() - interval '1 hour' then 1 else t.times + 1 end
    returning t.times into used;
    if used > 10 then
      -- (The error also undoes the count above, so it stays at 10.)
      raise exception 'You''ve turned on Down now a lot this hour – try again a bit later.';
    end if;

    -- An old one that ended but wasn't tidied up yet makes way for the new one.
    delete from public.down_now d where d.user_id = me and d.until <= now();
    insert into public.down_now (user_id, started_at, until) values (me, now(), now() + interval '3 hours')
    on conflict (user_id) do nothing
    returning until into ends;
    if ends is null then
      -- Turned on from another phone at the very same moment: use that one.
      select d.until into ends from public.down_now d where d.user_id = me;
    end if;
    return ends;
  end;
  $fn$;
  revoke all on function public.set_down(boolean, uuid) from public, anon, authenticated;
  grant execute on function public.set_down(boolean, uuid) to authenticated;
end $down$;

-- ---------------------------------------------------------------------
-- 2. A plan for all friends: a place, "now", and 3 hours after the start
-- ---------------------------------------------------------------------
do $plans$
begin
  if to_regclass('public.plans') is null or to_regclass('public.plan_joins') is null then
    raise notice 'Plans is not on this database – part 2 is skipped.';
    return;
  end if;

  -- The place: '' = no place. Never "nothing" (null), the same as a pull up's place, so the app reads both the
  -- same way. Phones on the older app don't ask for this column.
  alter table public.plans add column if not exists place text not null default '';
  alter table public.plans drop constraint if exists plans_place_length;
  alter table public.plans add constraint plans_place_length check (char_length(place) <= 60);

  -- When a plan is over. Both shapes fit:
  --   the older app (post_plan):  no time -> 24 hours after it was posted;  a time -> at that time.
  --   the new app (make_plan):    always a time -> 3 hours after that time.
  alter table public.plans drop constraint if exists plans_gone_by;
  alter table public.plans drop constraint if exists plans_end_time;
  alter table public.plans add constraint plans_end_time
    check ((starts_at is null and expires_at = created_at + interval '24 hours')
           or (starts_at is not null and (expires_at = starts_at or expires_at = starts_at + interval '3 hours')));
  -- Its time (if it has one) is from the moment it was posted ("now") to 24 hours later.
  alter table public.plans drop constraint if exists plans_time_window;
  alter table public.plans drop constraint if exists plans_start_window;
  alter table public.plans add constraint plans_start_window
    check (starts_at is null or (starts_at >= created_at and starts_at <= created_at + interval '24 hours'));

  -- The word filter also looks at the place (its own trigger, next to the one for the note). The filter is
  -- switched off for everything since 14 Dec, so today this lets every word through.
  drop trigger if exists plan_place_word_filter on public.plans;
  create trigger plan_place_word_filter before insert or update on public.plans
    for each row execute function private.enforce_word_filter('place', 'content');

  -- May the logged-in person see things about this plan? Only when the person who made it passes the rule
  -- (their own plan, or a real friend's). Nothing for a plan that isn't there.
  create or replace function private.meet_up_plan_ok(plan uuid)
  returns boolean language sql stable security definer set search_path = '' as $fn$
    select coalesce((select private.meet_up_ok(p.user_id) from public.plans p where p.id = plan), false);
  $fn$;
  revoke all on function private.meet_up_plan_ok(uuid) from public, anon, authenticated;
  grant execute on function private.meet_up_plan_ok(uuid) to authenticated;

  -- On top of the rules that were already there: a plan only when it is yours or a real friend's; an "I'm in"
  -- only when both the person who is in and the person who made the plan pass. They can only hide rows.
  drop policy if exists "Real friends only" on public.plans;
  create policy "Real friends only" on public.plans as restrictive for select
    using (private.meet_up_ok(user_id));
  drop policy if exists "Real friends only" on public.plan_joins;
  create policy "Real friends only" on public.plan_joins as restrictive for select
    using (private.meet_up_ok(user_id) and private.meet_up_plan_ok(plan_id));

  -- "Ray invited you: 🍔 Food at 7 PM" to each real friend, on phones that can open a plan, who have "New plans"
  -- on and haven't muted the person. The time is in each friend's own clock. 100 messages per request (Expo's
  -- limit). A problem never stops the plan being saved. The place is not in it.
  create or replace function private.push_plan_invite(plan uuid)
  returns void language plpgsql security definer set search_path = '' as $fn$
  declare
    p public.plans;
    words text;
    batch jsonb;
  begin
    select * into p from public.plans x where x.id = plan;
    if not found then
      return;
    end if;
    words := coalesce(private.push_name(p.user_id), 'A friend') || ' invited you: ' || p.note || ' ';
    for batch in
      with phones as (
        select distinct t.token, t.user_id
          from public.friendships f
          join public.push_tokens t
            on t.user_id = case when f.requester_id = p.user_id then f.addressee_id else f.requester_id end
         where f.status = 'accepted' and (f.requester_id = p.user_id or f.addressee_id = p.user_id)
           and t.can_plans
           and t.user_id <> p.user_id
           and private.meet_up_friends(p.user_id, t.user_id)
           and coalesce((select n.plans from public.notification_prefs n where n.user_id = t.user_id), true)
           and not coalesce((select s.mute_messages from public.friend_settings s
                              where s.user_id = t.user_id and s.friend_id = p.user_id), false)
      ),
      numbered as (
        select ph.token, ph.user_id, (row_number() over (order by ph.token) - 1) as n from phones ph
      )
      select jsonb_agg(jsonb_build_object(
               'to', nb.token, 'title', '📋 New plan',
               'body', words || private.invite_time_words(p.starts_at, nb.user_id),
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
  $fn$;
  revoke all on function private.push_plan_invite(uuid) from public, anon, authenticated;

  -- The new app makes a plan for all friends. Returns when it disappears: 3 hours after it starts.
  -- plan: the id, made on the phone. Making the same one again (after a lost answer) changes nothing and returns
  -- the same time. note_text: what the plan is (1 to 100 characters). place_text: where (empty = no place, up to
  -- 60 characters, not an address). starts: when it starts – empty, or anything from 5 minutes ago to 5 minutes
  -- ahead, means now; at most 24 hours ahead. expected_user_id: the account the screen belongs to, so a phone that
  -- just switched accounts can't post from the new account by mistake.
  -- The limits are the same as post_plan's and are counted together with it: at most 3 plans up at once, at most
  -- 10 in any 24 hours, and friends get a notification for the first 3 in any 24 hours.
  create or replace function public.make_plan(plan uuid, note_text text, place_text text, starts timestamptz,
                                              expected_user_id uuid)
  returns timestamptz language plpgsql security definer set search_path = '' as $fn$
  declare
    me uuid := auth.uid();
    earlier record;
    clean_note text;
    clean_place text;
    problem text;
    start_at timestamptz;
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

    -- One post at a time for each person (two phones at once, or a retry while the first is still going). The
    -- same lock as post_plan, so the two never slip past each other's limits.
    perform pg_advisory_xact_lock(hashtextextended('plan:' || me::text, 0));

    -- Made already (the answer got lost on the way back): the same time again. Nothing new is counted or sent.
    select p.user_id, p.expires_at into earlier from public.plans p where p.id = plan;
    if found then
      if earlier.user_id = me then
        return earlier.expires_at;
      end if;
      raise exception 'Something went wrong – please try again.';
    end if;

    -- The note and the place: spaces, tabs and new lines are squeezed to one space and trimmed off both ends.
    -- Very long text is refused before it is looked at.
    if char_length(note_text) > 2000 then
      raise exception 'Write a short plan (up to 100 characters).';
    end if;
    if char_length(place_text) > 2000 then
      raise exception 'Write a shorter place (up to 60 characters).';
    end if;
    clean_note := btrim(regexp_replace(coalesce(note_text, ''), '\s+', ' ', 'g'));
    clean_place := btrim(regexp_replace(coalesce(place_text, ''), '\s+', ' ', 'g'));
    if clean_note = '' or char_length(clean_note) > 100 then
      raise exception 'Write a short plan (up to 100 characters).';
    end if;
    problem := private.meet_up_place_problem(clean_place);
    if problem is not null then
      raise exception '%', problem;
    end if;

    -- The time: now, or up to 24 hours from now. "Now" from a phone always arrives a moment late (and phone
    -- clocks are a little off), so anything from 5 minutes ago to 5 minutes ahead is saved as the server's now.
    start_at := coalesce(starts, now());
    if start_at < now() - interval '5 minutes' then
      raise exception 'That time has already passed – pick a new time.';
    end if;
    if start_at > now() + interval '24 hours' then
      raise exception 'Pick a time in the next 24 hours.';
    end if;
    if start_at <= now() + interval '5 minutes' then
      start_at := now();
    end if;

    -- At most 3 plans up at once.
    select count(*) into open_now from public.plans p where p.user_id = me and p.expires_at > now();
    if open_now >= 3 then
      raise exception 'You have 3 plans up already – delete one first.';
    end if;

    -- At most 10 plans in any 24 hours, and only the first 3 send a notification (counted from the real post
    -- times). Deleting a plan doesn't give one back.
    select count(*), count(*) filter (where l.pushed) into posted, pushed
      from private.plan_post_log l
     where l.user_id = me and l.posted_at > now() - interval '24 hours';
    if posted + 1 > 10 then
      raise exception 'You''ve posted a lot of plans today – try again tomorrow.';
    end if;
    tell := pushed < 3;
    -- (An error below undoes this line too, so a refused plan is never counted.)
    insert into private.plan_post_log (user_id, pushed) values (me, tell);

    -- Save it. It stays up until 3 hours after it starts.
    ends := start_at + interval '3 hours';
    insert into public.plans (id, user_id, note, place, starts_at, expires_at, created_at)
    values (plan, me, clean_note, clean_place, start_at, ends, now())
    on conflict (id) do nothing
    returning id into made;
    if made is null then
      -- Someone else's id (only possible from a made-up request).
      raise exception 'Something went wrong – please try again.';
    end if;

    -- One notification for each real friend (only for the first 3 plans in any 24 hours).
    if tell then
      perform private.push_plan_invite(plan);
    end if;
    return ends;
  end;
  $fn$;
  revoke all on function public.make_plan(uuid, text, text, timestamptz, uuid) from public, anon, authenticated;
  grant execute on function public.make_plan(uuid, text, text, timestamptz, uuid) to authenticated;

  -- A friend taps "I'm in" (joining = true) or takes it back (false). Returns true when they're in.
  -- The person who made it gets "Sam is in for 🍔 Food" the first time each friend is in, at most once every
  -- 10 minutes for each plan. Taking it back never sends anything. At most 10 changes in 10 minutes for each person
  -- and plan, then "I'm in" says to slow down – taking it back always works.
  -- (A copy of the one in 20270106000000_plans.sql. ONLY the notification's words are different.)
  create or replace function public.join_plan(plan uuid, joining boolean, expected_user_id uuid)
  returns boolean language plpgsql security definer set search_path = '' as $fn$
  declare
    me uuid := auth.uid();
    poster uuid;
    p public.plans;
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
    -- they never wait for each other forever.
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
      if private.plan_push(p.user_id, me,
           '🙌 Your plan',
           coalesce(private.push_name(me), 'A friend') || ' is in for ' || p.note,
           plan) then
        update private.plan_join_pushes c set pushed_at = now()
         where c.plan_id = plan and c.user_id = me;
      end if;
    end if;
    return true;
  end;
  $fn$;
  revoke execute on function public.join_plan(uuid, boolean, uuid) from public, anon;
  grant execute on function public.join_plan(uuid, boolean, uuid) to authenticated;

  -- A friend reports a plan. (A copy of the one in 20270106000000_plans.sql. ONLY this is different: the server's
  -- copy also holds the place when the plan has one, so the owner can still read where it said to meet after the
  -- plan is gone. With no place the copy reads exactly as before.)
  create or replace function public.report_plan(plan uuid, reason text, expected_user_id uuid)
  returns void language plpgsql security definer set search_path = '' as $fn$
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
                 || coalesce(' · place: ' || nullif(p.place, ''), '')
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
  $fn$;
  revoke execute on function public.report_plan(uuid, text, uuid) from public, anon;
  grant execute on function public.report_plan(uuid, text, uuid) to authenticated;
end $plans$;

-- ---------------------------------------------------------------------
-- 3. A plan for picked friends (saved as a pull up): the place may be empty, 3 hours after the start
-- ---------------------------------------------------------------------
do $pull$
begin
  if to_regclass('public.pull_ups') is null or to_regclass('public.pull_up_invitees') is null then
    raise notice 'Pull up is not on this database – part 3 is skipped.';
    return;
  end if;

  -- The place may be empty text (never "nothing", so the older app always reads text). send_pull_up still asks
  -- for a place itself.
  alter table public.pull_ups drop constraint if exists pull_ups_place_length;
  alter table public.pull_ups add constraint pull_ups_place_length check (char_length(place) <= 60);

  -- When it ends. Both shapes fit: 6 hours after its start (send_pull_up, older phones) or 3 hours after its
  -- start (invite_to_plan, the new app).
  alter table public.pull_ups drop constraint if exists pull_ups_six_hours;
  alter table public.pull_ups drop constraint if exists pull_ups_end_time;
  alter table public.pull_ups add constraint pull_ups_end_time
    check (ends_at = starts_at + interval '6 hours' or ends_at = starts_at + interval '3 hours');

  -- May the logged-in person see things about this invite? Only when the person who sent it passes the rule
  -- (their own, or a real friend's). Nothing for one that isn't there.
  create or replace function private.meet_up_invite_ok(pull_up uuid)
  returns boolean language sql stable security definer set search_path = '' as $fn$
    select coalesce((select private.meet_up_ok(p.sender_id) from public.pull_ups p where p.id = pull_up), false);
  $fn$;
  revoke all on function private.meet_up_invite_ok(uuid) from public, anon, authenticated;
  grant execute on function private.meet_up_invite_ok(uuid) to authenticated;

  -- On top of the rules that were already there (the sender, or an INVITED friend – a friend who wasn't picked
  -- sees nothing): only your own or a real friend's; an invited person's row only when both that person and the
  -- sender pass. They can only hide rows.
  drop policy if exists "Real friends only" on public.pull_ups;
  create policy "Real friends only" on public.pull_ups as restrictive for select
    using (private.meet_up_ok(sender_id));
  drop policy if exists "Real friends only" on public.pull_up_invitees;
  create policy "Real friends only" on public.pull_up_invitees as restrictive for select
    using (private.meet_up_ok(user_id) and private.meet_up_invite_ok(pull_up_id));

  -- The new app makes a plan for picked friends. It is saved as a pull up, so only the picked friends ever see
  -- it. Returns how many friends got it: friends who can't get one from you right now (not friends, only a
  -- request, a block either way, the teen rule, a banned account) are left out quietly. When none of them can,
  -- it is refused – it never turns into a plan for all friends.
  -- invite_id: made on the phone. Sending the same one again (after a lost answer) changes nothing and returns
  -- the same number. friend_ids: 1 to 12 friends. note_text: what the plan is (1 to 100 characters). place_text:
  -- where (empty = no place, up to 60 characters, not an address). starts: when it starts – empty, or anything
  -- from 5 minutes ago to 5 minutes ahead, means now; at most 24 hours ahead. It ends 3 hours after its start.
  -- expected_user_id: the account the screen belongs to.
  -- The limits are the same as send_pull_up's and are counted together with it: at most 10 and 60 people in any
  -- 24 hours.
  create or replace function public.invite_to_plan(invite_id uuid, friend_ids uuid[], note_text text, place_text text,
                                                   starts timestamptz, expected_user_id uuid)
  returns integer language plpgsql security definer set search_path = '' as $fn$
  declare
    me uuid := auth.uid();
    earlier record;
    clean_note text;
    clean_place text;
    problem text;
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
      raise exception 'Plans aren''t available on your account right now.';
    end if;

    -- One send at a time for each person (two phones at once, or a retry while the first is still going). The
    -- same lock as send_pull_up, so the two never slip past each other's limits.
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
    -- Very long text is refused before it is looked at. The place may be empty.
    if char_length(note_text) > 2000 then
      raise exception 'Write a short plan (up to 100 characters).';
    end if;
    if char_length(place_text) > 2000 then
      raise exception 'Write a shorter place (up to 60 characters).';
    end if;
    clean_note := btrim(regexp_replace(coalesce(note_text, ''), '\s+', ' ', 'g'));
    clean_place := btrim(regexp_replace(coalesce(place_text, ''), '\s+', ' ', 'g'));
    if clean_note = '' or char_length(clean_note) > 100 then
      raise exception 'Write a short plan (up to 100 characters).';
    end if;
    problem := private.meet_up_place_problem(clean_place);
    if problem is not null then
      raise exception '%', problem;
    end if;

    -- The time: now, or up to 24 hours from now (the same as a plan for all friends). Anything from 5 minutes ago
    -- to 5 minutes ahead is saved as the server's now.
    start_at := coalesce(starts, now());
    if start_at < now() - interval '5 minutes' then
      raise exception 'That time has already passed – pick a new time.';
    end if;
    if start_at > now() + interval '24 hours' then
      raise exception 'Pick a time in the next 24 hours.';
    end if;
    if start_at <= now() + interval '5 minutes' then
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
    -- Hold the friendships first, so an unfriend or block at the same moment can't slip past this send. The locks
    -- are taken in the same order as deleting an account and unfriending: your own login, then the profiles (in id
    -- order), then the friendships (in id order).
    perform 1 from auth.users u where u.id = me for key share;
    perform 1 from public.profiles x where x.id = me or x.id = any(wanted) order by x.id for key share;
    perform 1 from public.friendships fr
     where (fr.requester_id = me and fr.addressee_id = any(wanted)) or (fr.addressee_id = me and fr.requester_id = any(wanted))
     order by fr.id
       for key share;
    select coalesce(array_agg(x order by x), '{}') into invited
      from unnest(wanted) x
     where private.meet_up_friends(me, x);
    if cardinality(invited) = 0 then
      raise exception 'None of the friends you picked can get a plan from you right now.';
    end if;

    -- The limit: at most 10 invites and 60 people in any 24 hours. Calling one off doesn't take it back.
    select count(*), coalesce(sum(l.people), 0) into sent_invites, sent_people
      from private.pull_up_send_log l
     where l.user_id = me and l.sent_at > now() - interval '24 hours';
    if sent_invites + 1 > 10 then
      raise exception 'You''ve invited friends to a lot of plans today – try again tomorrow.';
    end if;
    if sent_people + cardinality(invited) > 60 then
      raise exception 'You''ve invited a lot of people today – try again tomorrow.';
    end if;
    -- (An error below undoes this line too, so a refused send is never counted.)
    insert into private.pull_up_send_log (user_id, people) values (me, cardinality(invited));

    -- Save it. It ends 3 hours after it starts.
    insert into public.pull_ups (id, sender_id, note, place, starts_at, ends_at)
    values (invite_id, me, clean_note, clean_place, start_at, start_at + interval '3 hours')
    on conflict (id) do nothing
    returning id into made;
    if made is null then
      -- Someone else's id (only possible from a made-up request).
      raise exception 'Something went wrong – please try again.';
    end if;
    insert into public.pull_up_invitees (pull_up_id, user_id)
    select invite_id, x from unnest(invited) x;

    -- One notification for each invited friend, with the time in their own clock. The place is not in it.
    foreach f in array invited loop
      perform private.pull_up_push(f, me,
        '📋 New plan',
        coalesce(private.push_name(me), 'A friend') || ' invited you: ' || clean_note || ' '
          || private.invite_time_words(start_at, f),
        invite_id);
    end loop;
    return cardinality(invited);
  end;
  $fn$;
  revoke all on function public.invite_to_plan(uuid, uuid[], text, text, timestamptz, uuid) from public, anon, authenticated;
  grant execute on function public.invite_to_plan(uuid, uuid[], text, text, timestamptz, uuid) to authenticated;

  -- An invited friend answers: coming = true is "I'm in", false is "Can't". They can change their answer until
  -- it ends. Returns 'going' or 'cant'.
  -- The sender gets "Sam is in for 🍔 Food" the first time each friend says they're in, at most once every
  -- 10 minutes for each one. "Can't" never sends anything.
  -- (A copy of the one in 20270105000000_pull_up.sql. ONLY the notification's words are different.)
  create or replace function public.answer_pull_up(invite_id uuid, coming boolean, expected_user_id uuid)
  returns text language plpgsql security definer set search_path = '' as $fn$
  declare
    me uuid := auth.uid();
    p public.pull_ups;
    mine public.pull_up_invitees;
    choice text;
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
      -- Only the first time this friend says they're in, and not within 10 minutes of the last one.
      if found and not exists (select 1 from private.pull_up_coming_pushes c
                                where c.pull_up_id = invite_id and c.pushed_at > now() - interval '10 minutes') then
        if private.pull_up_push(p.sender_id, me,
             '🙌 Your plan',
             coalesce(private.push_name(me), 'A friend') || ' is in for ' || p.note,
             invite_id) then
          update private.pull_up_coming_pushes c set pushed_at = now()
           where c.pull_up_id = invite_id and c.user_id = me;
        end if;
      end if;
    end if;
    return choice;
  end;
  $fn$;
  revoke execute on function public.answer_pull_up(uuid, boolean, uuid) from public, anon;
  grant execute on function public.answer_pull_up(uuid, boolean, uuid) to authenticated;
end $pull$;

-- The app's API learns about the new functions and the new column.
notify pgrst, 'reload schema';

commit;
