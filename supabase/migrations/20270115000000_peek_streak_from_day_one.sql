-- =====================================================================
-- Peek streak ⚡: it shows from the very first day (the owner, 1 Dec 2026). Safe to run more than once.
--
-- The first version (20270114000000_peek_streaks.sql, as it went live) only showed a streak from 2 days. The owner:
-- "do it so as soon as two people send peeks it's triggered right away". So the app now gets a streak as soon as one
-- day counts – the moment the second of the two has sent their peek – and shows "1".
--
-- Only this one function changes (the same text is in 20270114000000 now, so a new setup gets it either way).
-- An app from before this update still waits for 2 days by itself (it leaves a 1 out), so nothing breaks.
-- =====================================================================
begin;
set local lock_timeout = '15s';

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

commit;
