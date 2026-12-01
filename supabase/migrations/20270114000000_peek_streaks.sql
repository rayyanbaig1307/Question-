-- =====================================================================
-- Peek streak ⚡ (the owner, 1 Dec 2026). Safe to run more than once.
--
-- You and a friend each send the other a peek (taken with the camera) on the same day: that day counts. Days that
-- count in a row are your peek streak with that friend. It shows next to their name straight away: the moment the
-- second of you has sent a peek, it says 1 (the owner, 1 Dec: "as soon as two people send peeks").
--
-- * ONE free missed day: miss a day and the streak lives on (the app shows sleepy eyes 😴 on the day after, which is
--   the last chance). Miss two days in a row and it has ended. There is nothing to buy to get it back.
-- * A "day" starts at 10:00 UTC (early morning in North America) – the same moment the daily dare changes – so a peek
--   sent after midnight still counts for the evening it belongs to.
-- * What counts: a peek in a 1-on-1 chat. NOT a photo picked from the camera roll (it arrives saved in the chat),
--   not texts, stickers or voice notes, and nothing in a group chat.
-- * THE SERVER counts (a trigger notes each peek's day), so a streak can't be faked from the app, and it stays right
--   when a peek is opened, disappears or is unsent later.
-- * No alerts are sent about streaks ("you're about to lose it" pressure is left out on purpose).
-- * Only the two of you can see your streak. Not friends any more, blocked or banned: no streak is shown.
-- * The App Store app keeps working before it has the update: it still sends peeks the way it always did, and they
--   are counted here all the same. It just doesn't show the number yet.
-- * It only uses things that are live (private.are_friends, private.is_blocked, private.is_banned). 20270111000000
--   is kept for Dare Vote.
--
-- Emergency off switch (SQL Editor): the app hides peek streaks when it can't run this. Days are still counted.
--   revoke execute on function public.peek_streaks() from authenticated;
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- 1. The days: one row for two friends and a day, saying who of the two sent a peek that day
-- ---------------------------------------------------------------------
-- "low" and "high" are the two people, always in the same order (the smaller id first), so there is one row a day
-- for a pair whoever sent first.
create table if not exists private.peek_streak_days (
  low uuid not null references public.profiles (id) on delete cascade,
  high uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  low_sent boolean not null default false,
  high_sent boolean not null default false,
  primary key (low, high, day),
  constraint peek_streak_days_order check (low < high)
);
create index if not exists peek_streak_days_high_idx on private.peek_streak_days (high, day);
alter table private.peek_streak_days enable row level security;
revoke all on table private.peek_streak_days from public, anon, authenticated;

-- Which streak day a moment belongs to (the day starts at 10:00 UTC).
create or replace function private.peek_streak_day(at timestamptz)
returns date language sql immutable set search_path = '' as $$
  select ((at at time zone 'UTC') - interval '10 hours')::date;
$$;
revoke all on function private.peek_streak_day(timestamptz) from public, anon, authenticated;

-- Every new 1-on-1 message goes through here after it is saved. A real peek marks the day for its sender.
-- (A photo from the camera roll arrives saved – see private.prepare_message_state – so it is left out.)
-- Whatever happens in here, the message itself is never stopped.
create or replace function private.note_peek_for_streak()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a uuid;
  b uuid;
begin
  if new.kind is distinct from 'snap' or new.saved_at is not null
     or new.sender_id is null or new.recipient_id is null or new.sender_id = new.recipient_id then
    return new;
  end if;
  begin
    a := least(new.sender_id, new.recipient_id);
    b := greatest(new.sender_id, new.recipient_id);
    insert into private.peek_streak_days as s (low, high, day, low_sent, high_sent)
    values (a, b, private.peek_streak_day(coalesce(new.created_at, now())), new.sender_id = a, new.sender_id = b)
    on conflict (low, high, day) do update
      set low_sent = s.low_sent or excluded.low_sent,
          high_sent = s.high_sent or excluded.high_sent;
  exception when others then
    raise warning 'peek streak day not noted: %', sqlerrm;
  end;
  return new;
end;
$$;
revoke all on function private.note_peek_for_streak() from public, anon, authenticated;
drop trigger if exists messages_note_peek_streak on public.messages;
create trigger messages_note_peek_streak after insert on public.messages
  for each row execute function private.note_peek_for_streak();

-- Peeks from the last two weeks that are still there count too, so friends who already peek each other every day
-- start with the streak they have.
insert into private.peek_streak_days as s (low, high, day, low_sent, high_sent)
select least(m.sender_id, m.recipient_id),
       greatest(m.sender_id, m.recipient_id),
       private.peek_streak_day(m.created_at),
       bool_or(m.sender_id = least(m.sender_id, m.recipient_id)),
       bool_or(m.sender_id = greatest(m.sender_id, m.recipient_id))
  from public.messages m
 where m.kind = 'snap'
   and m.created_at > now() - interval '14 days'
   and m.sender_id <> m.recipient_id
   -- not a photo from the camera roll (saved by its sender at the moment it was sent)
   and not (m.saved_at is not null and m.saved_by = m.sender_id and m.saved_at = m.created_at)
 group by 1, 2, 3
on conflict (low, high, day) do update
  set low_sent = s.low_sent or excluded.low_sent,
      high_sent = s.high_sent or excluded.high_sent;

-- ---------------------------------------------------------------------
-- 2. The streak of two people
-- ---------------------------------------------------------------------
-- days: how many days count, going back from the newest one, with never more than ONE missed day in between – and
--       the newest one is today, yesterday or the day before (after that it has ended: 0).
-- sleepy: yesterday was missed, so today is the last chance.
create or replace function private.peek_streak(a uuid, b uuid, out days int, out sleepy boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  lo uuid := least(a, b);
  hi uuid := greatest(a, b);
  today date := private.peek_streak_day(now());
  newest date := null;
  previous date := null;
  d record;
begin
  days := 0;
  sleepy := false;
  if a is null or b is null or a = b then
    return;
  end if;
  for d in
    select s.day from private.peek_streak_days s
     where s.low = lo and s.high = hi and s.low_sent and s.high_sent and s.day <= today
     order by s.day desc
  loop
    if previous is null then
      exit when today - d.day > 2;
      newest := d.day;
    else
      exit when previous - d.day > 2;
    end if;
    days := days + 1;
    previous := d.day;
  end loop;
  sleepy := days > 0 and today - newest = 2;
end;
$$;
revoke all on function private.peek_streak(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Your peek streaks (what the app asks for)
-- ---------------------------------------------------------------------
-- One entry for each friend you have a streak with (1 day or more):
--   friend_id, days, sleepy (today is the last chance), sent_today (you sent them a peek today),
--   got_today (they sent you one today).
create or replace function public.peek_streaks()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  today date := private.peek_streak_day(now());
  result jsonb;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if private.is_banned(me) then
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'friend_id', p.friend, 'days', p.days, 'sleepy', p.sleepy,
           'sent_today', p.sent_today, 'got_today', p.got_today) order by p.days desc, p.friend), '[]'::jsonb)
    into result
    from (
      select c.friend, k.days, k.sleepy,
             coalesce((select case when me < c.friend then t.low_sent else t.high_sent end
                         from private.peek_streak_days t
                        where t.low = least(me, c.friend) and t.high = greatest(me, c.friend) and t.day = today), false) as sent_today,
             coalesce((select case when me < c.friend then t.high_sent else t.low_sent end
                         from private.peek_streak_days t
                        where t.low = least(me, c.friend) and t.high = greatest(me, c.friend) and t.day = today), false) as got_today
        from (
          -- everyone you have a day that counts with, today or in the last two days (an older streak has ended)
          select distinct case when s.low = me then s.high else s.low end as friend
            from private.peek_streak_days s
           where (s.low = me or s.high = me) and s.low_sent and s.high_sent
             and s.day between today - 2 and today
        ) c
        cross join lateral private.peek_streak(me, c.friend) k
       where k.days >= 1
         and coalesce(private.are_friends(me, c.friend), false)
         and not private.is_blocked(me, c.friend)
         and not private.is_banned(c.friend)
    ) p;
  return result;
end;
$$;
revoke execute on function public.peek_streaks() from public, anon;
grant execute on function public.peek_streaks() to authenticated;

-- ---------------------------------------------------------------------
-- 4. The daily tidy-up
-- ---------------------------------------------------------------------
-- A pair with nothing in the last 3 days has no streak any more: its old days are deleted.
create or replace function private.peek_streaks_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from private.peek_streak_days d
   where d.day < private.peek_streak_day(now()) - 3
     and not exists (
       select 1 from private.peek_streak_days n
        where n.low = d.low and n.high = d.high and n.day >= private.peek_streak_day(now()) - 3);
$$;
revoke all on function private.peek_streaks_tidy() from public, anon, authenticated;

-- Every day at 10:13 UTC, just after the streak day changes (Supabase's built-in pg_cron). Skipped where pg_cron
-- isn't available.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'peekaboo-peek-streaks-tidy';
  perform cron.schedule('peekaboo-peek-streaks-tidy', '13 10 * * *', 'select private.peek_streaks_tidy()');
exception when others then
  raise notice 'pg_cron not available here – the peek streak tidy-up is not scheduled: %', sqlerrm;
end $$;

commit;
