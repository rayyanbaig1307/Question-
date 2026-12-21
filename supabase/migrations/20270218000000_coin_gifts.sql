-- =====================================================================
-- Gold coins 🪙 – sending coins to a friend.
--
-- * You can send coins to anyone you FOLLOW EACH OTHER with (in Glimpse that means "friends"), as long as
--   neither of you has blocked the other. Any amount from 1 coin up to everything you have.
--   There is no daily limit and no age rule.
-- * Two kinds of coins stay with you and can't be sent (they can still be SPENT inside the app):
--   1. Coins from test purchases (TestFlight, Apple's reviewers – no real money was paid). Always.
--      Spending inside the app uses up your test coins first, so once they are spent nothing is held back.
--   2. Coins you bought in the last few hours – ONLY while the setting 'gift_hold_hours' is above 0.
--      It starts at 0, which means this rule is off and nothing is held back.
-- * One gift is TWO rows in the coin history (public.coin_ledger), written together: "sent" (minus) for the
--   sender and "received" (plus) for the receiver. So coins are never made and never lost – they only move.
-- * The app makes up a random id for every gift (gift_id). The same id can only ever be used once, so a
--   double tap, or a phone that asks again after a bad connection, never sends the coins twice.
-- * public.coin_history gives the app your own coin history, a page at a time.
--
-- Needs 20270217000000_coins.sql (the piggy bank). Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The same gift id can only ever be used once – by anyone.
-- ---------------------------------------------------------------------
create unique index if not exists coin_ledger_one_gift_sent on public.coin_ledger (ref) where kind = 'gift_sent';
create unique index if not exists coin_ledger_one_gift_received on public.coin_ledger (ref) where kind = 'gift_received';

-- ---------------------------------------------------------------------
-- 2. Coins that can't be sent.
-- ---------------------------------------------------------------------
-- The switch against "buy coins, send them to a friend, then get the money back from Apple".
-- It is OFF (0) to start with, because the owner wants no limit on sending. (Since
-- 20270223000000_coin_refund_follows.sql a refund takes such coins back from the friend anyway.) To switch it on, put a number
-- of hours in the row, e.g.  update public.coin_settings set value = 72 where key = 'gift_hold_hours';
-- A bigger number protects better (people can ask Apple for a refund for a long time after buying), but
-- everyone then waits that long before they can send coins they just bought.
insert into public.coin_settings (key, value, note) values
  ('gift_hold_hours', 0, 'Sending coins: for how many hours freshly bought coins can''t be sent to someone else (they can still be spent). 0 = off: bought coins can be sent at once.')
on conflict (key) do nothing;

-- How many test coins (from test purchases – no real money) this person still has. These can be spent but
-- never sent: someone who made test purchases can only send what they have ABOVE this number.
--
-- Spending inside the app uses up test coins FIRST. The history is read in the order it happened:
--   a test purchase         adds its coins to the test coins
--   spending (kind 'spend') takes from the test coins that are there at that moment, never below zero
--   a test purchase taken back (refund) takes its coins off again, never below zero
-- So a tester who spent all their test coins can send real coins they buy later.
--
-- Why this can't turn test coins into coins that can be sent:
-- * A spent coin is gone for good. Spending only ever takes coins out (boosts, profile views, badges) –
--   nobody gets them, and nothing gives them back. So "spent test coins" can't come back as other coins.
-- * What someone can send is their balance minus this number. Worked through, the coins a person has sent
--   in all can never be more than their REAL coins (bought with real money, or sent to them by friends):
--   every test coin either is still here (held back) or was spent (gone).
-- * Spending only counts against test coins that were ALREADY there. Otherwise someone could buy 100 real
--   coins, spend them, then get 3,000 test coins and send 100 of those – the earlier spending would be
--   counted a second time. That is why the order matters and a plain "test coins minus everything ever
--   spent" is not used.
-- * If a later change ever GIVES BACK spent coins (say, a boost that is cancelled), it must put test coins
--   back as test coins. Giving them back as a plain row would make them sendable.
--
-- (How it is worked out: a running total of the rows above that is never allowed below zero. That equals
-- the plain total minus the lowest point the running total ever reached, when that point is below zero.)
create or replace function private.coin_test_coins(person uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(max(w.total) - least(min(w.so_far), 0), 0)::bigint
    from (
      select sum(l.amount::bigint) over (order by l.id) as so_far,
             sum(l.amount::bigint) over () as total
        from public.coin_ledger l
       where l.user_id = person
         and (l.kind = 'spend' or (l.sandbox and l.kind in ('purchase', 'refund')))
         -- Nearly everyone never made a test purchase: then there is nothing to add up.
         and exists (select 1 from public.coin_ledger t
                      where t.user_id = person and t.sandbox and t.kind = 'purchase')
    ) w;
$$;
revoke all on function private.coin_test_coins(uuid) from public, anon, authenticated;

-- How many of this person's coins are "on hold": bought with real money in the last 'gift_hold_hours' hours
-- and not refunded. Always 0 while the setting is 0.
create or replace function private.coin_held_coins(person uuid)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare
  hours integer := private.coin_setting('gift_hold_hours');
  held bigint;
begin
  if hours <= 0 then
    return 0;
  end if;
  select coalesce(sum(l.amount), 0)::bigint into held
    from public.coin_ledger l
   where l.user_id = person and l.kind = 'purchase' and not l.sandbox
     and l.created_at > now() - make_interval(hours => hours)
     and not exists (select 1 from public.coin_ledger r where r.kind = 'refund' and r.ref = l.ref);
  return held;
end $$;
revoke all on function private.coin_held_coins(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Send coins to a friend.
-- ---------------------------------------------------------------------
-- receiver: who gets them. coins: how many. gift_id: a random id the app makes for this one gift.
-- expected_user_id: the account the screen belongs to, so a phone that just switched accounts can't send from
-- the wrong one.
--
-- Answers with { "balance": your coins now, "sent": true }. If this gift_id was already sent by you, nothing
-- happens again and the answer is { "balance": ..., "sent": false }.
--
-- When it says no, the message is one short word the app turns into friendly text:
--   'bad_amount'        not a whole number of 1 or more
--   'bad_gift'          no gift id
--   'not_yourself'      you can't send coins to yourself
--   'not_allowed'       your account is banned
--   'gift_id_used'      someone else already used this gift id (never happens with a real random id)
--   'no_such_person'    the receiver doesn't exist (or is banned)
--   'blocked'           one of you has blocked the other
--   'not_friends'       you don't follow each other
--   'not_enough_coins'  you have fewer coins than that (also when a refund left you below zero)
--   'test_coins_stay'   you have enough coins, but only by counting test coins you still have (from test
--                       purchases, not yet spent) – and those can't be sent
--   'coins_on_hold'     you have enough coins, but only by counting coins you bought in the last
--                       'gift_hold_hours' hours (never happens while that setting is 0)
create or replace function public.send_coins(receiver uuid, coins integer, gift_id uuid, expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  earlier_sender uuid;
  added bigint;
  can_send bigint;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if coins is null or coins < 1 then
    raise exception 'bad_amount' using errcode = 'P0001';
  end if;
  if gift_id is null then
    raise exception 'bad_gift' using errcode = 'P0001';
  end if;
  if receiver is null then
    raise exception 'no_such_person' using errcode = 'P0001';
  end if;
  if receiver = me then
    raise exception 'not_yourself' using errcode = 'P0001';
  end if;

  -- Both people's coins are held until this is finished, always the smaller id first. So two friends sending
  -- to each other at the very same moment wait for each other in the same order and never get stuck.
  perform private.coin_lock(least(me, receiver));
  perform private.coin_lock(greatest(me, receiver));

  -- Was this gift already sent? Then do nothing more (this is what makes a double tap harmless).
  select l.user_id into earlier_sender from public.coin_ledger l
   where l.kind = 'gift_sent' and l.ref = gift_id::text;
  if earlier_sender = me then
    return jsonb_build_object('balance', private.coin_balance(me), 'sent', false);
  elsif earlier_sender is not null then
    raise exception 'gift_id_used' using errcode = 'P0001';
  end if;

  if private.is_banned(me) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles p where p.id = receiver) or private.is_banned(receiver) then
    raise exception 'no_such_person' using errcode = 'P0001';
  end if;
  if private.is_blocked(me, receiver) then
    raise exception 'blocked' using errcode = 'P0001';
  end if;
  if not private.are_friends(me, receiver) then
    raise exception 'not_friends' using errcode = 'P0001';
  end if;
  can_send := private.coin_balance(me);
  if can_send < coins then
    raise exception 'not_enough_coins' using errcode = 'P0001';
  end if;
  -- Coins from test purchases stay with you.
  can_send := can_send - private.coin_test_coins(me);
  if can_send < coins then
    raise exception 'test_coins_stay' using errcode = 'P0001';
  end if;
  -- So do freshly bought coins, while the owner has switched that rule on.
  can_send := can_send - private.coin_held_coins(me);
  if can_send < coins then
    raise exception 'coins_on_hold' using errcode = 'P0001';
  end if;

  -- The two rows, together. If anything goes wrong with either one, neither is kept.
  insert into public.coin_ledger (user_id, amount, kind, reason, other_user, ref)
  values (me, -coins, 'gift_sent', 'gift', receiver, gift_id::text)
  on conflict (ref) where kind = 'gift_sent' do nothing
  returning id into added;
  if added is null then
    -- Someone else used this id at the very same moment.
    raise exception 'gift_id_used' using errcode = 'P0001';
  end if;
  insert into public.coin_ledger (user_id, amount, kind, reason, other_user, ref)
  values (receiver, coins, 'gift_received', 'gift', me, gift_id::text);

  -- Tell the receiver. A notification that can't be sent must never undo the gift.
  begin
    perform private.send_push(
      receiver, 'coins',
      '🪙 ' || coalesce(private.push_name(me), 'A friend') || ' sent you '
        || coins::text || case when coins = 1 then ' coin' else ' coins' end,
      'Tap to see your coins',
      jsonb_build_object('type', 'coins'));
  exception when others then
    raise warning 'Coin gift notification could not be sent';
  end;

  return jsonb_build_object('balance', private.coin_balance(me), 'sent', true);
end $$;
revoke all on function public.send_coins(uuid, integer, uuid, uuid) from public, anon, authenticated;
grant execute on function public.send_coins(uuid, integer, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Your own coin history, newest first, a page at a time.
-- ---------------------------------------------------------------------
-- before_id: empty for the first page; for the next page, the id of the last row you already have.
-- page: how many rows (30 unless told otherwise, never more than 100).
-- Answers with a list of rows: id, amount, kind, reason, created_at and, for a gift, other_user (the other
-- person's id – empty if that account was deleted). The app looks up names and photos itself.
create or replace function public.coin_history(before_id bigint default null, page integer default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'amount', r.amount, 'kind', r.kind, 'reason', r.reason,
           'created_at', r.created_at, 'other_user', r.other_user
         ) order by r.id desc), '[]'::jsonb)
    from (
      select l.id, l.amount, l.kind, l.reason, l.created_at, l.other_user
        from public.coin_ledger l
       where l.user_id = (select auth.uid())
         and (before_id is null or l.id < before_id)
       order by l.id desc
       limit least(greatest(coalesce(page, 30), 1), 100)
    ) r;
$$;
revoke all on function public.coin_history(bigint, integer) from public, anon, authenticated;
grant execute on function public.coin_history(bigint, integer) to authenticated;
