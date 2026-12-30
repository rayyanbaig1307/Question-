-- Coins that come with Peekaboo+ 🪙⭐ (30 Dec 2026, the owner: "add coins to it … it's an incentive").
-- Every time a Peekaboo+ plan is paid (the first time and each renewal) the subscriber gets coins:
-- weekly 100, monthly 500, yearly 6,000. Only the payment webhook can give them, once per App Store payment.
-- A refund of the subscription does not take them back (first version). Safe to run again.

-- How many coins each plan gives. Change a number here to change the gift.
create table if not exists public.plus_coin_plans (
  product_id text primary key,
  coins integer not null check (coins > 0)
);
alter table public.plus_coin_plans enable row level security;
drop policy if exists "Anyone logged in can see the coins a plan gives" on public.plus_coin_plans;
create policy "Anyone logged in can see the coins a plan gives"
  on public.plus_coin_plans for select to authenticated using (true);
revoke all on table public.plus_coin_plans from public, anon, authenticated;
grant select on table public.plus_coin_plans to authenticated;

insert into public.plus_coin_plans (product_id, coins) values
  ('peekaboo_plus_weekly', 100),
  ('peekaboo_plus_monthly', 500),
  ('peekaboo_plus_yearly', 6000)
on conflict (product_id) do nothing;

-- The same App Store payment can only ever give its coins once, even if the message about it arrives twice.
create unique index if not exists coin_ledger_one_plus_gift
  on public.coin_ledger (ref) where kind = 'reward' and reason = 'peekaboo_plus';

-- Gives the coins of one paid Peekaboo+ period. `pretend` = a test payment with no real money.
-- Answers with what happened:
--   'added'           the coins are in
--   'already'         this payment gave its coins before
--   'unknown_product' not a plan that gives coins
--   'unknown_person'  no such account
create or replace function public.plus_coins(person uuid, product text, transaction_id text, pretend boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  plan_coins integer;
  added bigint;
begin
  if transaction_id is null or btrim(transaction_id) = '' then
    raise exception 'A payment needs its transaction id' using errcode = 'P0001';
  end if;
  select p.coins into plan_coins from public.plus_coin_plans p where p.product_id = product;
  if plan_coins is null then
    return 'unknown_product';
  end if;
  if person is null or not exists (select 1 from public.profiles pr where pr.id = person) then
    return 'unknown_person';
  end if;
  perform private.coin_lock(person);
  insert into public.coin_ledger (user_id, amount, kind, reason, ref, sandbox)
  values (person, plan_coins, 'reward', 'peekaboo_plus', transaction_id, coalesce(pretend, false))
  on conflict (ref) where kind = 'reward' and reason = 'peekaboo_plus' do nothing
  returning id into added;
  return case when added is null then 'already' else 'added' end;
end $$;
revoke all on function public.plus_coins(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.plus_coins(uuid, text, text, boolean) to service_role;

-- The payment webhook keeps a copy of every App Store message in private.plus_events (the same message is
-- kept once). The coins are given from there, so the webhook itself needs no change: a first payment
-- (INITIAL_PURCHASE) or a renewal (RENEWAL) of a plan in the list above, not a free trial, with Apple's
-- payment id. A problem here is only noted in the database log – it never stops the message being kept,
-- so it never gets in the way of Peekaboo+ itself.
create or replace function private.plus_event_gives_coins()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  event jsonb := new.body -> 'event';
  person uuid;
  candidate text;
begin
  if new.event_type not in ('INITIAL_PURCHASE', 'RENEWAL') or event is null then
    return new;
  end if;
  if event ->> 'period_type' = 'TRIAL' or coalesce(btrim(event ->> 'transaction_id'), '') = '' then
    return new;
  end if;
  begin
    -- The buyer: the first of the ids in the message that is a real account here.
    for candidate in
      select x from (
        select event ->> 'app_user_id' as x, 0 as n
        union all select event ->> 'original_app_user_id', 1
        union all select a, 2 from jsonb_array_elements_text(
          case when jsonb_typeof(event -> 'aliases') = 'array' then event -> 'aliases' else '[]'::jsonb end) a
      ) ids
      where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      order by n
    loop
      if exists (select 1 from public.profiles p where p.id = candidate::uuid) then
        person := candidate::uuid;
        exit;
      end if;
    end loop;
    if person is not null then
      perform public.plus_coins(person, event ->> 'product_id', btrim(event ->> 'transaction_id'),
        coalesce(event ->> 'environment', '') <> 'PRODUCTION');
    end if;
  exception when others then
    raise warning 'Could not give the Peekaboo+ coins for event %: %', new.event_id, sqlerrm;
  end;
  return new;
end $$;
revoke all on function private.plus_event_gives_coins() from public, anon, authenticated;

drop trigger if exists plus_events_give_coins on private.plus_events;
create trigger plus_events_give_coins
  after insert on private.plus_events
  for each row execute function private.plus_event_gives_coins();
