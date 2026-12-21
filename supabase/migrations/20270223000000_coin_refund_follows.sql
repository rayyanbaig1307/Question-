-- =====================================================================
-- Gold coins 🪙 – a refund follows the coins that were given away.
--
-- The trick this stops: someone buys coins, sends them to a friend, then gets their money back from Apple.
-- Before this file, the refund only took coins from the buyer: the buyer went below zero and the friend kept
-- good coins. And if the buyer deleted their account before the refund arrived, nothing was taken back at all.
--
-- What a refund does now (public.coin_refund):
-- 1. The coins come off the buyer, as before (one 'refund' row).
-- 2. If the buyer no longer has enough coins to cover it, the MISSING part is taken back from the people the
--    buyer sent coins to AFTER that purchase: the newest gift first, and never more than that gift was.
--    Gifts made before the purchase are never touched.
-- 3. If such a person no longer has those coins because they sent them on to someone else after getting
--    them, the coins are followed one more step in the same way – up to 5 steps in all.
-- 4. If someone along the way already SPENT the coins, they go below zero. (The old rule: below zero means
--    you can't send or spend until you are back above zero.)
-- 5. Each gift that is (partly) undone is two rows in the coin history, kind 'gift_undone', like a gift
--    going backwards: minus for the person who got the gift, plus for the person who sent it. So coins only
--    move – the 'refund' row stays the only row that really takes coins away. The history screen says
--    "A gift was undone because the purchase was refunded".
-- 6. Coins from test purchases (TestFlight, Apple's reviewers) can never be sent, so a gift never carries
--    them. Refunding a test purchase therefore takes coins from the buyer only, as before.
-- 7. A gift that was undone stops counting on the rich list, for everyone it passed through.
--
-- Deleted accounts: a person's coin history is deleted with their account. So that a refund can still follow
-- the coins, the server keeps a small private record for 180 days (private.coin_purchase_records,
-- private.coin_gift_records, private.coin_gift_undos): which purchases and gifts happened, between which
-- account ids, how many coins, and when. Nobody using the app can read it. It is not linked to the profiles
-- table, so deleting an account stays as quick as before. Rows older than 180 days are deleted every night.
-- When someone who was ever sent coins deletes their account, the coins they could still send at that moment
-- are kept in the record too (private.coin_deleted_balances). A refund that follows coins to that deleted
-- account first counts those coins as "still there" (they were never passed on), and only follows the gifts the
-- account sent on for what is still missing. So deleting an account in the middle can't move a refund onto a
-- friend who only got that person's own coins.
--
-- The switch 'gift_hold_hours' (20270218000000_coin_gifts.sql) stays as it is: off, no limits on sending.
--
-- Needs the coin files 20270217000000 to 20270222000000. Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. A new kind of row in the coin history: 'gift_undone'.
-- ---------------------------------------------------------------------
alter table public.coin_ledger drop constraint if exists coin_ledger_kind_check;
alter table public.coin_ledger add constraint coin_ledger_kind_check check (
  kind in ('purchase', 'refund', 'gift_sent', 'gift_received', 'spend', 'reward', 'adjust', 'gift_undone')
);
-- 'gift_undone' is plus for the person who had sent the gift and minus for the person who had got it.
alter table public.coin_ledger drop constraint if exists coin_ledger_sign;
alter table public.coin_ledger add constraint coin_ledger_sign check (
  (kind in ('purchase', 'gift_received', 'reward') and amount > 0)
  or (kind in ('refund', 'gift_sent', 'spend') and amount < 0)
  or kind in ('adjust', 'gift_undone')
);
-- An undone gift names the other person, like a gift does.
alter table public.coin_ledger drop constraint if exists coin_ledger_gift_person;
alter table public.coin_ledger add constraint coin_ledger_gift_person check (
  kind in ('gift_sent', 'gift_received', 'gift_undone') or other_user is null
);
-- The ref of an undone gift is "<Apple's transaction id of the refund>/<number>". The same pair of rows can
-- only ever be written once – even if the refund message arrives twice.
create unique index if not exists coin_ledger_one_gift_undone
  on public.coin_ledger (ref, (amount > 0)) where kind = 'gift_undone';

-- ---------------------------------------------------------------------
-- 2. The private record (server-only, kept for 180 days).
-- ---------------------------------------------------------------------
-- Every coin purchase. (No link to profiles on purpose: it stays when the account is deleted.)
create table if not exists private.coin_purchase_records (
  -- Apple's transaction id.
  transaction_id text primary key,
  -- The account that bought (may be deleted by now).
  buyer uuid not null,
  product text not null,
  coins integer not null check (coins > 0),
  -- true = a test purchase with no real money.
  sandbox boolean not null default false,
  -- The id of the purchase row in the coin history (which gifts came AFTER it).
  ledger_id bigint not null,
  bought_at timestamptz not null default now(),
  -- When the money was given back. Set once, so the same refund can never be done twice.
  refunded_at timestamptz
);
create index if not exists coin_purchase_records_time on private.coin_purchase_records (bought_at);

-- Every gift.
create table if not exists private.coin_gift_records (
  -- The ids of the "sent" and "received" rows in the coin history. They tell what came before and after, and
  -- they are never used again for anything else (a gift id from the app could be, once its rows are gone).
  sent_id bigint primary key,
  received_id bigint not null unique,
  -- The gift's id from the app (the ref of its two rows in the coin history).
  gift_ref text not null,
  sender uuid not null,
  receiver uuid not null,
  coins integer not null check (coins > 0),
  sent_at timestamptz not null default now()
);
create index if not exists coin_gift_records_sender on private.coin_gift_records (sender, sent_id desc);
create index if not exists coin_gift_records_time on private.coin_gift_records (sent_at);

-- Every gift that a refund undid (all of it or part of it).
create table if not exists private.coin_gift_undos (
  -- The refund (Apple's transaction id) and the number of this undo within that refund: 1, 2, 3 ...
  transaction_id text not null,
  undo_no integer not null check (undo_no > 0),
  -- Which gift: the ids of its "sent" and "received" rows in the coin history.
  sent_id bigint not null,
  received_id bigint not null,
  -- Who gave coins back (the one who had got the gift) and who got them back (the one who had sent it).
  taken_from uuid not null,
  given_to uuid not null,
  coins integer not null check (coins > 0),
  undone_at timestamptz not null default now(),
  primary key (transaction_id, undo_no)
);
create index if not exists coin_gift_undos_sent on private.coin_gift_undos (sent_id);
create index if not exists coin_gift_undos_received on private.coin_gift_undos (received_id);
create index if not exists coin_gift_undos_time on private.coin_gift_undos (undone_at);

alter table private.coin_purchase_records enable row level security;
alter table private.coin_gift_records enable row level security;
alter table private.coin_gift_undos enable row level security;
-- (No policies at all: only the server's own functions touch these.)
revoke all on table private.coin_purchase_records, private.coin_gift_records, private.coin_gift_undos
  from public, anon, authenticated;

-- Writes the record whenever a purchase or a gift lands in the coin history – whichever function wrote it.
create or replace function private.coin_keep_record()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  sent public.coin_ledger%rowtype;
begin
  if new.ref is null then
    return null;
  end if;
  if new.kind = 'purchase' then
    insert into private.coin_purchase_records (transaction_id, buyer, product, coins, sandbox, ledger_id, bought_at)
    values (new.ref, new.user_id, coalesce(new.reason, ''), new.amount, new.sandbox, new.id, new.created_at)
    -- A record left from an older purchase row with the same id (only possible once that row is gone, because
    -- the coin history allows one purchase per id): the new row is the truth now.
    on conflict (transaction_id) do update
      set buyer = excluded.buyer, product = excluded.product, coins = excluded.coins, sandbox = excluded.sandbox,
          ledger_id = excluded.ledger_id, bought_at = excluded.bought_at, refunded_at = null;
  elsif new.kind = 'gift_received' then
    -- The "sent" row is always written just before the "received" row (send_coins).
    select * into sent from public.coin_ledger l where l.kind = 'gift_sent' and l.ref = new.ref;
    if found then
      insert into private.coin_gift_records (sent_id, received_id, gift_ref, sender, receiver, coins, sent_at)
      values (sent.id, new.id, new.ref, sent.user_id, new.user_id, new.amount, sent.created_at)
      on conflict do nothing;
    end if;
  end if;
  return null;
end $$;
revoke all on function private.coin_keep_record() from public, anon, authenticated;

drop trigger if exists coin_ledger_keep_record on public.coin_ledger;
create trigger coin_ledger_keep_record
  after insert on public.coin_ledger
  for each row when (new.kind in ('purchase', 'gift_received'))
  execute function private.coin_keep_record();

-- The coins a deleted account could still send when it was deleted (only for accounts that were ever sent
-- coins). A refund that follows coins to that account uses these first (see coin_take_back), and lowers the
-- number by what it used, so the same coins can't shield twice.
create table if not exists private.coin_deleted_balances (
  user_id uuid primary key,
  coins bigint not null check (coins >= 0),
  deleted_at timestamptz not null default now()
);
create index if not exists coin_deleted_balances_time on private.coin_deleted_balances (deleted_at);
alter table private.coin_deleted_balances enable row level security;
revoke all on table private.coin_deleted_balances from public, anon, authenticated;

-- Runs just before a profile is deleted (its coin history is deleted right after, with it).
create or replace function private.coin_keep_deleted_balance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  left_over bigint;
begin
  -- Nearly everyone was never sent coins: then there is nothing to keep.
  if not exists (select 1 from private.coin_gift_records g where g.receiver = old.id) then
    return old;
  end if;
  -- Only coins they could have sent on (coins from test purchases never can).
  left_over := greatest(private.coin_balance(old.id) - private.coin_test_coins(old.id), 0);
  if left_over > 0 then
    insert into private.coin_deleted_balances (user_id, coins, deleted_at) values (old.id, left_over, now())
    on conflict (user_id) do update set coins = excluded.coins, deleted_at = excluded.deleted_at;
  end if;
  return old;
end $$;
revoke all on function private.coin_keep_deleted_balance() from public, anon, authenticated;

drop trigger if exists profiles_keep_coin_balance on public.profiles;
create trigger profiles_keep_coin_balance
  before delete on public.profiles
  for each row execute function private.coin_keep_deleted_balance();

-- If coins were already bought or sent before this file ran, write their record now (last 180 days only).
insert into private.coin_purchase_records (transaction_id, buyer, product, coins, sandbox, ledger_id, bought_at)
select l.ref, l.user_id, coalesce(l.reason, ''), l.amount, l.sandbox, l.id, l.created_at
  from public.coin_ledger l
 where l.kind = 'purchase' and l.ref is not null and l.created_at > now() - interval '180 days'
on conflict (transaction_id) do nothing;
update private.coin_purchase_records p
   set refunded_at = r.created_at
  from public.coin_ledger r
 where r.kind = 'refund' and r.ref = p.transaction_id and p.refunded_at is null;
insert into private.coin_gift_records (sent_id, received_id, gift_ref, sender, receiver, coins, sent_at)
select s.id, r.id, s.ref, s.user_id, r.user_id, r.amount, s.created_at
  from public.coin_ledger s
  join public.coin_ledger r on r.kind = 'gift_received' and r.ref = s.ref
 where s.kind = 'gift_sent' and s.ref is not null and s.created_at > now() - interval '180 days'
on conflict do nothing;

-- Deletes record rows older than 180 days. Runs every night inside private.public_chat_tidy (below).
create or replace function private.coin_records_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from private.coin_purchase_records p where p.bought_at < now() - interval '180 days';
  delete from private.coin_gift_records g where g.sent_at < now() - interval '180 days';
  delete from private.coin_gift_undos u where u.undone_at < now() - interval '180 days';
  delete from private.coin_deleted_balances d where d.deleted_at < now() - interval '180 days';
$$;
revoke all on function private.coin_records_tidy() from public, anon, authenticated;

-- The nightly tidy-up (05:23 UTC, scheduled in 20270102000000_public_chat_text.sql) now also tidies the coin
-- record. The first two lines are unchanged from that file. (If this function is ever changed again, keep the
-- coin line.)
create or replace function private.public_chat_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from private.public_chat_sends s where s.sent_at <= now() - interval '24 hours';
  delete from private.public_chat_report_copies c where c.keep_until < now();
  select private.coin_records_tidy();
$$;
revoke all on function private.public_chat_tidy() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Taking coins back along the gifts (server-only, used by coin_refund).
-- ---------------------------------------------------------------------
-- `giver` is short of `need` coins. Takes them back from the gifts `giver` sent AFTER the coin history row
-- `after_id`, newest gift first, never more than what is left of each gift (an earlier refund may already have
-- undone part of it). Gives back how many coins came back to `giver`.
-- * The person who got a gift always gives back the full amount asked of that gift. If they don't have that
--   many coins any more, the coins they sent on after getting the gift are followed first (the next step).
--   Coins from test purchases don't count as "having" them (they can never be sent, so they can't be the
--   refunded coins).
--   Whatever is still missing after that was spent: they go below zero.
-- * A deleted account has no coins and gets no rows. If the gift went to a deleted account, the coins it could
--   still send when it was deleted count as "still there" first (they were destroyed with the account, so
--   nothing comes back for them); only for what is still missing are the gifts it sent on followed, and only
--   what comes back from those counts. When that is nothing, the next older gift is tried instead.
--   The owner decided (21 Dec 2026): coins lost with a deleted account are NOT written off. The buyer stays
--   below zero by that amount, because nobody should keep coins for money they got back.
-- * `depth` 1 = the buyer's own gifts. At depth 5 the coins are not followed any further.
-- Everyone involved must already be locked (coin_refund does that).
create or replace function private.coin_take_back(
  giver uuid, giver_here boolean, need bigint, after_id bigint, depth integer, refund_ref text
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  gift record;
  take bigint;
  got bigint;
  has bigint;
  receiver_here boolean;
  kept bigint;
  undo_number integer;
  back bigint := 0;
begin
  if need is null or need <= 0 then
    return 0;
  end if;
  for gift in
    select g.sent_id, g.received_id, g.receiver, g.coins
      from private.coin_gift_records g
     where g.sender = giver and g.sent_id > after_id
     order by g.sent_id desc
  loop
    exit when need <= 0;
    -- What is left of this gift (worked out now, as a step further down may have undone part of it).
    take := least(need, gift.coins - coalesce((
      select sum(u.coins) from private.coin_gift_undos u where u.sent_id = gift.sent_id), 0));
    continue when take <= 0;
    receiver_here := exists (select 1 from public.profiles p where p.id = gift.receiver);
    if receiver_here then
      -- Only coins they could send count as "still has them": coins from test purchases (free, and never
      -- sendable) must not pay for a real refund while the real coins move on.
      has := greatest(private.coin_balance(gift.receiver) - private.coin_test_coins(gift.receiver), 0);
      if has < take and depth < 5 then
        perform private.coin_take_back(gift.receiver, true, take - has, gift.received_id, depth + 1, refund_ref);
      end if;
      got := take;
    elsif depth < 5 then
      -- What the deleted account still had when it was deleted (and an earlier refund hasn't used yet).
      select least(d.coins, take) into kept from private.coin_deleted_balances d where d.user_id = gift.receiver;
      kept := coalesce(kept, 0);
      if kept > 0 then
        update private.coin_deleted_balances d set coins = d.coins - kept where d.user_id = gift.receiver;
      end if;
      got := private.coin_take_back(gift.receiver, false, take - kept, gift.received_id, depth + 1, refund_ref);
    else
      got := 0;
    end if;
    continue when got <= 0;

    undo_number := 1 + coalesce((select max(u.undo_no) from private.coin_gift_undos u where u.transaction_id = refund_ref), 0);
    insert into private.coin_gift_undos (transaction_id, undo_no, sent_id, received_id, taken_from, given_to, coins)
    values (refund_ref, undo_number, gift.sent_id, gift.received_id, gift.receiver, giver, got);
    if receiver_here then
      insert into public.coin_ledger (user_id, amount, kind, reason, other_user, ref)
      values (gift.receiver, -got, 'gift_undone', 'refunded', case when giver_here then giver end,
              refund_ref || '/' || undo_number::text);
    end if;
    if giver_here then
      insert into public.coin_ledger (user_id, amount, kind, reason, other_user, ref)
      values (giver, got, 'gift_undone', 'refunded', case when receiver_here then gift.receiver end,
              refund_ref || '/' || undo_number::text);
    end if;
    need := need - got;
    back := back + got;
  end loop;
  return back;
end $$;
revoke all on function private.coin_take_back(uuid, boolean, bigint, bigint, integer, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. The refund itself – called only by the server (the RevenueCat webhook).
-- ---------------------------------------------------------------------
-- The App Store gave someone their money back for a coin pack. Answers with what happened:
--   'refunded'         the coins are taken back (also when the buyer's account is deleted: then the coins are
--                      taken back from the people they were sent to, as far as the private record goes)
--   'already'          this transaction was refunded before
--   'unknown_product'  the refund is for something that isn't a coin pack (nothing to do here)
--   'unknown'          a coin pack, but we have no purchase for this transaction. Either it was more than 180
--                      days ago and the account is gone, or the refund message overtook the purchase message
--                      (the webhook then asks RevenueCat to send it again later).
--
-- Waiting in line, so that two refunds at the very same moment can't take anything twice or get stuck:
-- * Only one refund runs at a time, across all of Glimpse (refunds are rare). A second message about the
--   same refund waits, then sees it was done and answers 'already'.
-- * Then the coins of everyone the refund might take from are held (the same lock that sending and spending
--   use), ALWAYS in the same order (by account id). Sending coins also takes its two locks in that order, so
--   nobody waits for each other in a circle.
-- * Who might be involved is looked up before the locks; then it is looked up again. In the tiny moment
--   between, one of them could have sent a new gift to someone else – that person is then held too. (In that
--   rare case the order can differ; if it ever made two things wait for each other, the database notices,
--   stops one of them, and the webhook simply tries again.)
create or replace function public.coin_refund(product text, transaction_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  bought public.coin_ledger%rowtype;
  kept private.coin_purchase_records%rowtype;
  buyer uuid;
  buyer_here boolean;
  pack_coins integer;
  pack_name text;
  is_test boolean;
  bought_id bigint;
  missing bigint;
  locked uuid[] := '{}';
  more uuid[];
  person uuid;
  added bigint;
  week timestamptz;
begin
  if not exists (select 1 from public.coin_packs p where p.product_id = product) then
    return 'unknown_product';
  end if;
  if transaction_id is null or btrim(transaction_id) = '' then
    return 'unknown';
  end if;
  -- One refund at a time.
  perform pg_advisory_xact_lock(hashtextextended('coins:refunds', 0));

  select * into bought from public.coin_ledger l where l.kind = 'purchase' and l.ref = coin_refund.transaction_id;
  select * into kept from private.coin_purchase_records p where p.transaction_id = coin_refund.transaction_id;
  if bought.id is not null then
    buyer := bought.user_id;
    buyer_here := true;
    pack_coins := bought.amount;
    pack_name := bought.reason;
    is_test := bought.sandbox;
    bought_id := bought.id;
  elsif kept.transaction_id is not null
        and not exists (select 1 from public.profiles pr where pr.id = kept.buyer) then
    -- Only in the private record: the buyer's account is gone. (While the account is here, its own coin
    -- history is the truth, and a purchase that isn't in it is 'unknown'.)
    buyer := kept.buyer;
    buyer_here := false;
    pack_coins := kept.coins;
    pack_name := kept.product;
    is_test := kept.sandbox;
    bought_id := kept.ledger_id;
  else
    return 'unknown';
  end if;
  if kept.refunded_at is not null
     or exists (select 1 from public.coin_ledger l where l.kind = 'refund' and l.ref = coin_refund.transaction_id) then
    return 'already';
  end if;

  -- Hold the coins of everyone who might be involved, in a fixed order (see above).
  loop
    with recursive walk (who, after_id, depth) as (
      select buyer, bought_id, 0
      union
      select g.receiver, g.received_id, w.depth + 1
        from walk w
        join private.coin_gift_records g on g.sender = w.who and g.sent_id > w.after_id
       where w.depth < 5 and not is_test
    )
    select coalesce(array_agg(distinct w.who order by w.who), '{}') into more
      from walk w
     where w.who <> all (locked)
       and (w.depth > 0 or buyer_here);
    exit when cardinality(more) = 0;
    foreach person in array more loop
      perform private.coin_lock(person);
    end loop;
    locked := locked || more;
  end loop;

  -- What the buyer can't cover themselves (they may still have some of the coins, or other coins). Coins from
  -- test purchases don't count for a real purchase: they are free and can never be sent, so letting them cover
  -- the refund would leave the real coins that were sent away with the friend.
  if buyer_here then
    missing := pack_coins - greatest(private.coin_balance(buyer)
                                     - case when is_test then 0 else private.coin_test_coins(buyer) end, 0);
    insert into public.coin_ledger (user_id, amount, kind, reason, ref, sandbox)
    values (buyer, -pack_coins, 'refund', pack_name, coin_refund.transaction_id, is_test)
    on conflict (ref) where kind = 'refund' do nothing
    returning id into added;
    if added is null then
      return 'already';
    end if;
  else
    missing := pack_coins;
  end if;
  update private.coin_purchase_records p set refunded_at = now()
   where p.transaction_id = coin_refund.transaction_id;

  -- Test coins are never sent, so a test purchase is never followed.
  if not is_test and missing > 0 then
    perform private.coin_take_back(buyer, buyer_here, least(missing, pack_coins), bought_id, 1, coin_refund.transaction_id);
  end if;

  -- An undone gift no longer counts on the rich list. A week that is already over has its final scores saved
  -- (20270221000000_rich_list.sql); if gifts were undone, work those saved scores out again so the change
  -- shows there too.
  if exists (select 1 from private.coin_gift_undos u where u.transaction_id = coin_refund.transaction_id) then
    for week in select w.week_start from private.rich_list_weeks w loop
      delete from private.rich_list_scores s where s.week_start = week;
      insert into private.rich_list_scores (week_start, user_id, given, last_at, last_id)
      select week, s.user_id, s.given, s.last_at, s.last_id
        from private.rich_scores_live(week, week + interval '7 days') s
      on conflict do nothing;
    end loop;
  end if;
  return 'refunded';
end $$;
revoke all on function public.coin_refund(text, text) from public, anon, authenticated;
grant execute on function public.coin_refund(text, text) to service_role;

-- ---------------------------------------------------------------------
-- 5. The rich list: an undone gift stops counting.
-- ---------------------------------------------------------------------
-- The same as in 20270221000000_rich_list.sql, with one change: every gift counts only with what is LEFT of it
-- after refunds took part of it back (private.coin_gift_undos). For the sender that lowers what they sent; for
-- the receiver it lowers what they were sent. A gift that was undone completely doesn't count at all (also
-- not as someone's "last gift" of the week).
create or replace function private.rich_scores_live(from_time timestamptz, to_time timestamptz)
returns table (user_id uuid, given bigint, last_at timestamptz, last_id bigint)
language sql stable security definer set search_path = '' as $$
  with sent as (
    select l.user_id,
           sum(-l.amount::bigint - u.coins) as coins,
           max(l.created_at) as last_at,
           max(l.id) as last_id
      from public.coin_ledger l
      cross join lateral (
        select coalesce(sum(x.coins), 0)::bigint as coins from private.coin_gift_undos x where x.sent_id = l.id) u
     where l.kind = 'gift_sent'
       and l.created_at >= from_time and l.created_at < to_time
       and -l.amount::bigint > u.coins
     group by l.user_id
  ), scored as (
    select s.user_id, s.last_at, s.last_id,
           s.coins - coalesce((
             select sum(l.amount::bigint - u.coins)
               from public.coin_ledger l
               cross join lateral (
                 select coalesce(sum(x.coins), 0)::bigint as coins from private.coin_gift_undos x where x.received_id = l.id) u
              where l.user_id = s.user_id
                and l.kind = 'gift_received'
                and l.created_at >= from_time - interval '7 days' and l.created_at < to_time
                -- Only what came in before this person's last gift of the week.
                and l.id < s.last_id), 0) as given
      from sent s
  )
  select c.user_id, c.given::bigint, c.last_at, c.last_id
    from scored c
   where c.given > 0;
$$;
revoke all on function private.rich_scores_live(timestamptz, timestamptz) from public, anon, authenticated;
