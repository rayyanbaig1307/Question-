-- =====================================================================
-- The daily drop alert: no missed day for someone who was away a week (the owner, 5 Dec 2026: "I should be
-- getting notifications every day"). Safe to run more than once.
--
-- How the daily alert reaches a phone (20261208000000_drop_reminders.sql):
-- * the phone sets its own alerts for 7 days: the day it was last opened and the 6 days after;
-- * after that the server sends the alert as a push, for people who last opened Peekaboo 7 to 45 days ago.
--
-- The hole: the server counted "7 days" in hours (7 × 24 since the phone last checked in), the phone counts in
-- calendar days. Someone who last opened Peekaboo in the evening, and whose drop a week later was at lunchtime, had
-- run out of phone alerts that morning – but for the server it wasn't "7 days" yet. That day had no alert at all.
--
-- Now the server counts calendar days too, on the person's own clock: it takes over on the 7th day after the day
-- the phone last checked in – exactly where the phone's own alerts stop. Still at most one a day, still up to 45
-- days, still respecting the "Drops" switch in Settings.
--
-- * No table changes; nothing is deleted. Same job (peekaboo-drop-reminders, every minute).
-- * The App Store app from before the update keeps working: nothing in it changes.
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- Runs every minute: sends the drop alert to people away from the app whose local drop time is right now.
create or replace function private.send_drop_reminders()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  person record;
  sent integer := 0;
begin
  for person in
    with away as (
      select t.user_id,
             max(t.updated_at) as last_open,
             -- The time zone from the phone they used most recently.
             (array_agg(t.utc_offset_minutes order by t.updated_at desc) filter (where t.utc_offset_minutes is not null))[1] as offset_minutes
        from public.push_tokens t
       group by t.user_id
    ),
    local_time as (
      select a.user_id,
             (now() at time zone 'utc') + make_interval(mins => a.offset_minutes) as local_now,
             -- the day (on their own clock) their phone last checked in: its own alerts cover that day and the 6 after
             ((a.last_open at time zone 'utc') + make_interval(mins => a.offset_minutes))::date as last_open_day
        from away a
       where a.offset_minutes is not null
         and a.last_open > now() - interval '45 days'
    )
    select l.user_id, l.local_now::date as day
      from local_time l
     where l.local_now::date - l.last_open_day >= 7
       and floor(extract(epoch from (l.local_now - l.local_now::date)) / 60)::int = private.drop_minute(l.local_now::date)
       and not exists (select 1 from private.drop_reminders_sent s where s.user_id = l.user_id and s.day = l.local_now::date)
  loop
    insert into private.drop_reminders_sent (user_id, day) values (person.user_id, person.day) on conflict do nothing;
    perform private.send_push(person.user_id, 'drops', '⏰ Peekaboo drop!', 'You have 2 minutes to post your drop 👀',
      jsonb_build_object('type', 'drop'));
    sent := sent + 1;
  end loop;
  delete from private.drop_reminders_sent where day < current_date - 3;
  return sent;
end;
$$;
revoke execute on function private.send_drop_reminders() from public, anon, authenticated;

commit;
