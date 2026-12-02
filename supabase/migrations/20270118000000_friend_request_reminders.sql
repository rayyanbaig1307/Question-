-- =====================================================================
-- Friend request reminders 👀 (the owner, 2 Dec 2026). Safe to run more than once.
--
-- Why: 42 friend requests had been waiting for more than a day. A request nobody answers is a friendship that
-- never starts. So once a day, people with a request waiting for more than 24 hours get ONE push:
--   "You have 3 friend requests waiting 👀"
--
-- The rules:
-- * Only when at least one request has been waiting for more than 24 hours. The number in the push counts every
--   request that is waiting.
-- * At most ONE reminder a day for a person. It is sent in their late afternoon (4pm–9pm on their own clock, from
--   the time zone their phone saved; a phone with no time zone saved gets it when it is afternoon in North America).
-- * It never nags for ever: after 3 reminders it stops, until a NEW request arrives.
-- * It respects the "Friend requests" switch in Settings → Notifications (notification_prefs.friend_requests):
--   switched off = no reminder, and nothing is counted.
-- * Requests from someone banned, or blocked (either way), are not counted. A banned person gets no reminder.
-- * A person with no phone signed up for pushes gets nothing (and nothing is counted, so the first reminder comes
--   once they turn notifications on).
-- * The push says no names. Tapping it opens Friends (the 'friends' type the App Store app already knows).
-- * The App Store app from before this update keeps working: nothing in it changes.
-- * It only uses things that are live (private.send_push, is_blocked, is_banned, public.push_tokens).
--
-- Emergency off switch (SQL Editor): no more reminders are sent.
--   select cron.unschedule('peekaboo-friend-request-reminders');
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- When each person was last reminded, how many reminders they have had for the requests waiting now, and how new
-- the newest of those requests was. The app can't read or change it.
create table if not exists private.friend_request_reminders (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  last_sent_at timestamptz not null default now(),
  times integer not null default 1,
  newest_request_at timestamptz not null
);
alter table private.friend_request_reminders enable row level security;
revoke all on table private.friend_request_reminders from public, anon, authenticated;

-- Sends today's reminders. Returns how many were sent. Run by the hourly job below (never by the app).
create or replace function private.send_friend_request_reminders()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  sent integer := 0;
  w record;
begin
  for w in
    select p.addressee, p.waiting, p.newest, r.times as times_before, r.newest_request_at as newest_before
      from (
        -- everyone with a request that has waited more than a day, and how many are waiting in all
        select f.addressee_id as addressee,
               count(*)::integer as waiting,
               max(f.created_at) as newest,
               min(f.created_at) as oldest
          from public.friendships f
         where f.status = 'pending'
           and not private.is_banned(f.requester_id)
           and not private.is_blocked(f.requester_id, f.addressee_id)
         group by f.addressee_id
      ) p
      left join private.friend_request_reminders r on r.user_id = p.addressee
      left join public.notification_prefs n on n.user_id = p.addressee
      -- the time zone of the phone they used last
      left join lateral (
        select t.utc_offset_minutes
          from public.push_tokens t
         where t.user_id = p.addressee
         order by t.updated_at desc nulls last
         limit 1
      ) phone on true
     where p.oldest < now() - interval '24 hours'
       and not private.is_banned(p.addressee)
       and exists (select 1 from public.push_tokens t where t.user_id = p.addressee)
       and n.friend_requests is distinct from false
       -- at most one a day (the afternoon rule below keeps it to the same part of each day)
       and (r.user_id is null or r.last_sent_at < now() - interval '20 hours')
       -- stop after 3, until a newer request arrives
       and (r.user_id is null or r.times < 3 or p.newest > r.newest_request_at)
       -- their late afternoon: 16:00–20:59 on their own clock (no time zone saved: North America's afternoon)
       and extract(hour from (now() at time zone 'UTC')
                 + make_interval(mins => coalesce(phone.utc_offset_minutes, -300))) between 16 and 20
     order by p.oldest
     limit 200
  loop
    perform private.send_push(
      w.addressee, 'friend_requests',
      'Friend requests',
      case when w.waiting = 1 then 'You have 1 friend request waiting 👀'
           else 'You have ' || w.waiting || ' friend requests waiting 👀' end,
      jsonb_build_object('type', 'friends')
    );
    insert into private.friend_request_reminders as r (user_id, last_sent_at, times, newest_request_at)
    values (w.addressee, now(), 1, w.newest)
    on conflict (user_id) do update
      set last_sent_at = now(),
          -- a newer request since the last reminder starts the count again
          times = case when excluded.newest_request_at > r.newest_request_at then 1 else r.times + 1 end,
          newest_request_at = greatest(r.newest_request_at, excluded.newest_request_at);
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke all on function private.send_friend_request_reminders() from public, anon, authenticated;

-- Every hour at 19 minutes past (Supabase's built-in pg_cron; a minute no other Peekaboo job uses). Skipped where
-- pg_cron isn't available.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'peekaboo-friend-request-reminders';
  perform cron.schedule('peekaboo-friend-request-reminders', '19 * * * *', 'select private.send_friend_request_reminders()');
exception when others then
  raise notice 'pg_cron not available here – friend request reminders are not scheduled: %', sqlerrm;
end $$;

commit;
