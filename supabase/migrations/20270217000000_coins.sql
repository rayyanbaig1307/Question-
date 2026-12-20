-- =====================================================================
-- Gold coins 🪙 – piece 1: the piggy bank.
--
-- * People buy coins with real money through the App Store. Coins are only for spending inside Glimpse:
--   they have no cash value and can never be turned back into money.
-- * public.coin_ledger is the coin history. Every buy, spend, gift, reward and refund is ONE row that is
--   added and never changed. A person's balance is simply all of their rows added up – there is no
--   "balance" number anywhere that someone could change.
-- * Only the server adds rows (the functions in this file and later coin files). The app can read your own
--   rows and nothing else.
-- * public.coin_packs: what is for sale (which App Store product gives how many coins).
--   public.coin_settings: every other coin number (prices of things inside the app). Change a row there and
--   the app follows – no new code needed.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. What is for sale.
-- ---------------------------------------------------------------------
create table if not exists public.coin_packs (
  -- The product's id in App Store Connect and RevenueCat.
  product_id text primary key,
  -- How many coins the buyer gets in all (the bonus is already inside this number).
  coins integer not null check (coins > 0),
  -- How many of those are "bonus" coins – only for showing "includes 50 bonus".
  bonus_coins integer not null default 0 check (bonus_coins >= 0 and bonus_coins < coins),
  -- The price in US dollars, only as a stand-in for showing. The real price always comes from the App Store.
  price_usd numeric(7, 2) not null check (price_usd > 0),
  -- The order in the store, smallest first.
  sort_order integer not null default 0,
  -- false = not shown in the store any more. (A pack someone already paid for still gives its coins.)
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.coin_packs enable row level security;

drop policy if exists "Anyone logged in can see the coin packs" on public.coin_packs;
create policy "Anyone logged in can see the coin packs"
  on public.coin_packs for select to authenticated
  using (true);

insert into public.coin_packs (product_id, coins, bonus_coins, price_usd, sort_order) values
  ('glimpse_coins_100', 100, 0, 0.99, 1),
  ('glimpse_coins_550', 550, 50, 4.99, 2),
  ('glimpse_coins_1200', 1200, 200, 9.99, 3),
  ('glimpse_coins_3000', 3000, 500, 24.99, 4)
on conflict (product_id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Every other coin number, one row each.
-- ---------------------------------------------------------------------
create table if not exists public.coin_settings (
  key text primary key,
  value integer not null check (value >= 0),
  -- What the number means, in plain words (for the owner).
  note text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.coin_settings enable row level security;

drop policy if exists "Anyone logged in can see the coin settings" on public.coin_settings;
create policy "Anyone logged in can see the coin settings"
  on public.coin_settings for select to authenticated
  using (true);

-- A setting's number. Stops with a clear message when the row is missing, so a typo can never make
-- something free by accident.
create or replace function private.coin_setting(setting text)
returns integer language plpgsql stable security definer set search_path = '' as $$
declare
  found integer;
begin
  select s.value into found from public.coin_settings s where s.key = setting;
  if found is null then
    raise exception 'Coin setting "%" is missing', setting using errcode = 'P0001';
  end if;
  return found;
end $$;
revoke all on function private.coin_setting(text) from public, anon, authenticated;

-- Pretend purchases. TestFlight testers and Apple's reviewers "buy" without paying real money (Apple calls
-- this the sandbox). They must still get coins so buying can be tried – but only a few for each account.
-- Test coins can be SPENT inside the app but never SENT to someone else (see send_coins in
-- 20270218000000_coin_gifts.sql). Without that rule, many test accounts could each send their few test
-- coins to one account and pile up as many free coins there as they like.
insert into public.coin_settings (key, value, note) values
  ('sandbox_purchases', 1, '1 = pretend purchases (TestFlight, Apple review) give coins. 0 = they give nothing.'),
  ('sandbox_coins_cap', 3000, 'The most coins one account can ever get from pretend purchases. (These coins can be spent but never sent to someone else.)')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 3. The coin history.
-- ---------------------------------------------------------------------
create table if not exists public.coin_ledger (
  id bigint generated always as identity primary key,
  -- Whose coins these are.
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Plus = coins in, minus = coins out. Never zero.
  amount integer not null check (amount <> 0),
  -- What kind of row this is.
  kind text not null check (kind in ('purchase', 'refund', 'gift_sent', 'gift_received', 'spend', 'reward', 'adjust')),
  -- What the coins were for, e.g. 'who_viewed', 'boost', or the pack's product id for a purchase.
  reason text,
  -- For a gift: the other person. (Empty again if that account is deleted.)
  other_user uuid references public.profiles (id) on delete set null,
  -- A purchase or refund: Apple's transaction id. Other rows: the id of the thing bought, if any.
  ref text,
  -- true = a pretend purchase made while testing (TestFlight or Apple's reviewers), paid with no real money.
  sandbox boolean not null default false,
  created_at timestamptz not null default now(),
  -- Coins in are plus, coins out are minus – a row can't say one thing and do the other.
  constraint coin_ledger_sign check (
    (kind in ('purchase', 'gift_received', 'reward') and amount > 0)
    or (kind in ('refund', 'gift_sent', 'spend') and amount < 0)
    or kind = 'adjust'
  ),
  constraint coin_ledger_gift_person check (
    kind in ('gift_sent', 'gift_received') or other_user is null
  )
);
alter table public.coin_ledger enable row level security;

create index if not exists coin_ledger_user_newest on public.coin_ledger (user_id, id desc);
-- Finds the gift rows that name a person as "the other person". Without it, deleting an account would read
-- the whole coin history to empty that column.
create index if not exists coin_ledger_other_user on public.coin_ledger (other_user) where other_user is not null;
-- The same App Store purchase can only ever give coins once, and can only ever be refunded once – even if
-- the message about it arrives twice.
create unique index if not exists coin_ledger_one_purchase on public.coin_ledger (ref) where kind = 'purchase';
create unique index if not exists coin_ledger_one_refund on public.coin_ledger (ref) where kind = 'refund';

drop policy if exists "You can see your own coin history" on public.coin_ledger;
create policy "You can see your own coin history"
  on public.coin_ledger for select to authenticated
  using (user_id = (select auth.uid()));
-- (No insert/update/delete policies: only the server adds rows.)

-- The app's login can only read these three tables, and visitors who aren't logged in can do nothing.
revoke all on table public.coin_packs, public.coin_settings, public.coin_ledger from public, anon, authenticated;
grant select on table public.coin_packs, public.coin_settings, public.coin_ledger to authenticated;

-- A row in the history is never changed afterwards, by anyone. The one thing allowed is the database itself
-- emptying "the other person" when that account is deleted.
create or replace function private.coin_ledger_never_changes()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.other_user is null
     and (new.id, new.user_id, new.amount, new.kind, new.reason, new.ref, new.sandbox, new.created_at)
         is not distinct from (old.id, old.user_id, old.amount, old.kind, old.reason, old.ref, old.sandbox, old.created_at) then
    return new;
  end if;
  raise exception 'Coin history rows are never changed' using errcode = 'P0001';
end $$;
revoke all on function private.coin_ledger_never_changes() from public, anon, authenticated;

drop trigger if exists coin_ledger_never_changes on public.coin_ledger;
create trigger coin_ledger_never_changes
  before update on public.coin_ledger
  for each row execute function private.coin_ledger_never_changes();

-- ---------------------------------------------------------------------
-- 4. Balance = all of a person's rows added up.
-- ---------------------------------------------------------------------
create or replace function private.coin_balance(person uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.amount), 0)::bigint from public.coin_ledger l where l.user_id = person;
$$;
revoke all on function private.coin_balance(uuid) from public, anon, authenticated;

-- Your own balance. (Nobody can ask for someone else's.)
create or replace function public.my_coins()
returns bigint language sql stable security definer set search_path = '' as $$
  select private.coin_balance((select auth.uid()));
$$;
revoke all on function public.my_coins() from public, anon;
grant execute on function public.my_coins() to authenticated;

-- One person's coins can only be worked on by one thing at a time (until that thing has finished). Without
-- this, two taps at the very same moment could both see "enough coins" and spend the same coins twice.
create or replace function private.coin_lock(person uuid)
returns void language sql security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('coins:' || person::text, 0));
$$;
revoke all on function private.coin_lock(uuid) from public, anon, authenticated;

-- Takes coins out of someone's balance for something inside the app. Stops with "not_enough_coins" when the
-- balance is too small (a balance below zero after a refund can't spend either). Gives back the new row's id.
create or replace function private.coin_spend(person uuid, coins integer, why text, about text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  row_id bigint;
begin
  if person is null then
    raise exception 'Not logged in' using errcode = '28000';
  end if;
  if coins is null or coins <= 0 then
    raise exception 'A price must be more than zero' using errcode = 'P0001';
  end if;
  perform private.coin_lock(person);
  if private.coin_balance(person) < coins then
    raise exception 'not_enough_coins' using errcode = 'P0001';
  end if;
  insert into public.coin_ledger (user_id, amount, kind, reason, ref)
  values (person, -coins, 'spend', why, about)
  returning id into row_id;
  return row_id;
end $$;
revoke all on function private.coin_spend(uuid, integer, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Bought and refunded – called only by the server (the RevenueCat webhook), after the App Store has
--    confirmed it. The app can't call these.
-- ---------------------------------------------------------------------

-- Someone paid for a coin pack. Gives the coins once per App Store transaction: the same message arriving a
-- second time adds nothing. `pretend` = a test purchase with no real money (see the settings above).
-- Answers with what happened:
--   'added'           the coins are in
--   'already'         this transaction gave its coins before
--   'unknown_product' not one of our coin packs
--   'unknown_person'  no such Glimpse account (deleted, or a made-up id)
--   'sandbox_off'     a pretend purchase while those are switched off
--   'sandbox_cap'     a pretend purchase by an account that already got all its test coins
create or replace function public.coin_purchase(buyer uuid, product text, transaction_id text, pretend boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  pack_coins integer;
  added bigint;
  test_coins bigint;
begin
  if transaction_id is null or btrim(transaction_id) = '' then
    raise exception 'A purchase needs its transaction id' using errcode = 'P0001';
  end if;
  select p.coins into pack_coins from public.coin_packs p where p.product_id = product;
  if pack_coins is null then
    return 'unknown_product';
  end if;
  if buyer is null or not exists (select 1 from public.profiles pr where pr.id = buyer) then
    return 'unknown_person';
  end if;
  perform private.coin_lock(buyer);
  if exists (select 1 from public.coin_ledger l where l.kind = 'purchase' and l.ref = transaction_id) then
    return 'already';
  end if;
  if coalesce(pretend, false) then
    if private.coin_setting('sandbox_purchases') <> 1 then
      return 'sandbox_off';
    end if;
    select coalesce(sum(l.amount), 0) into test_coins
      from public.coin_ledger l
     where l.user_id = buyer and l.kind = 'purchase' and l.sandbox;
    if test_coins + pack_coins > private.coin_setting('sandbox_coins_cap') then
      return 'sandbox_cap';
    end if;
  end if;
  insert into public.coin_ledger (user_id, amount, kind, reason, ref, sandbox)
  values (buyer, pack_coins, 'purchase', product, transaction_id, coalesce(pretend, false))
  on conflict (ref) where kind = 'purchase' do nothing
  returning id into added;
  return case when added is null then 'already' else 'added' end;
end $$;
revoke all on function public.coin_purchase(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.coin_purchase(uuid, text, text, boolean) to service_role;

-- The App Store gave someone their money back for a coin pack. Takes exactly that pack's coins out again,
-- once. If they already spent them the balance goes below zero, and they can't spend until it is back above.
--   'refunded'         the coins are taken back
--   'already'          this transaction was refunded before
--   'unknown_product'  the refund is for something that isn't a coin pack (nothing to do here)
--   'unknown'          a coin pack, but we never gave coins for this transaction. Either the account is gone,
--                      or the refund message overtook the purchase message (the webhook then asks RevenueCat
--                      to send it again later).
--
-- Two things for the owner to know:
-- * Someone could buy coins, send them all to a friend and then ask Apple for the money back. The buyer's
--   balance goes below zero, but the friend keeps the coins. The setting 'gift_hold_hours'
--   (20270218000000_coin_gifts.sql) is the switch against that: while it is above 0, freshly bought coins
--   can't be sent on for that many hours. It starts at 0 (off).
-- * If the buyer DELETES THEIR ACCOUNT before the refund arrives, their coin history is deleted with the
--   account. There is then nothing left to take back, and the answer is 'unknown'. Coins they sent to someone
--   else before deleting stay with that person.
create or replace function public.coin_refund(product text, transaction_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  bought public.coin_ledger%rowtype;
  added bigint;
begin
  if not exists (select 1 from public.coin_packs p where p.product_id = product) then
    return 'unknown_product';
  end if;
  select * into bought from public.coin_ledger l where l.kind = 'purchase' and l.ref = transaction_id;
  if not found then
    return 'unknown';
  end if;
  perform private.coin_lock(bought.user_id);
  insert into public.coin_ledger (user_id, amount, kind, reason, ref, sandbox)
  values (bought.user_id, -bought.amount, 'refund', bought.reason, transaction_id, bought.sandbox)
  on conflict (ref) where kind = 'refund' do nothing
  returning id into added;
  return case when added is null then 'already' else 'refunded' end;
end $$;
revoke all on function public.coin_refund(text, text) from public, anon, authenticated;
grant execute on function public.coin_refund(text, text) to service_role;
