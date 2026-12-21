-- =====================================================================
-- Gold coins 🪙 – limited badges ("Gold Eye #7 of 100").
--
-- * A "badge drop" is a badge that only a fixed number of people can ever own (e.g. 100). Each one has its
--   own number, and the number is shown on the owner's profile.
-- * No luck is involved: the buyer always gets the NEXT number in order (the first buyer #1, the last #100),
--   and the store shows that number before they pay.
-- * A number that was sold is gone forever. If its owner deletes their account the number stays taken and is
--   never sold again – so "of 100" always stays true.
-- * One badge of a drop per person. Paid with coins, through the coin history like everything else.
-- * The app can read the list of badges for sale (public.badge_drops) and nothing else. Who owns which number
--   (public.badges_owned) is only given out by the functions at the end of this file, because they leave out
--   people you blocked or who blocked you. Buying goes through public.buy_badge.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The badges for sale.
-- ---------------------------------------------------------------------
create table if not exists public.badge_drops (
  -- A short fixed name used by the code, e.g. 'gold_eye'.
  id text primary key,
  -- The name people see, e.g. 'Gold Eye'.
  name text not null check (btrim(name) <> ''),
  -- How many exist in all. Can't be changed once the first one is sold (see the rule below).
  total integer not null check (total > 0),
  -- The price in coins. The owner may change it; people who already bought are not touched.
  price_coins integer not null check (price_coins > 0),
  -- false = not for sale right now (badges already sold stay on their owners' profiles).
  active boolean not null default true,
  -- Not for sale before this moment.
  starts_at timestamptz not null default now()
);
alter table public.badge_drops enable row level security;

drop policy if exists "Anyone logged in can see the badge drops" on public.badge_drops;
create policy "Anyone logged in can see the badge drops"
  on public.badge_drops for select to authenticated
  using (true);

insert into public.badge_drops (id, name, total, price_coins) values
  ('gold_eye', 'Gold Eye', 100, 500)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Who owns which number.
-- ---------------------------------------------------------------------
create table if not exists public.badges_owned (
  drop_id text not null references public.badge_drops (id) on delete restrict,
  -- 1 … total. Two people can never have the same number of the same badge.
  number integer not null check (number >= 1),
  -- The owner. Empty when that account was deleted – the row stays, so the number is never sold again.
  user_id uuid references public.profiles (id) on delete set null,
  bought_at timestamptz not null default now(),
  primary key (drop_id, number)
);
alter table public.badges_owned enable row level security;

-- One badge of a drop per person.
create unique index if not exists badges_owned_one_each
  on public.badges_owned (drop_id, user_id) where user_id is not null;
create index if not exists badges_owned_by_person on public.badges_owned (user_id) where user_id is not null;

-- The app can't read this table itself. Badges on profiles come from public.badges_of (further down), which
-- leaves out people you blocked or who blocked you – reading the table directly would get round that.
-- (An earlier draft of this file let anyone logged in read it; that rule is taken away again here.)
drop policy if exists "Anyone logged in can see who owns which badge" on public.badges_owned;
-- (No policies at all: only the server's own functions read and add rows.)

-- The app's login can only read the list of badges for sale. Visitors who aren't logged in can do nothing.
revoke all on table public.badge_drops, public.badges_owned from public, anon, authenticated;
grant select on table public.badge_drops to authenticated;

-- ---------------------------------------------------------------------
-- 3. Rules the database itself keeps, whoever is asking.
-- ---------------------------------------------------------------------

-- "Of 100" is a promise: once the first badge is sold, the total can't be changed and the drop can't be
-- renamed to another id.
create or replace function private.badge_drop_total_is_fixed()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.total is distinct from old.total or new.id is distinct from old.id)
     and exists (select 1 from public.badges_owned b where b.drop_id = old.id) then
    raise exception 'The total of a badge drop can''t be changed after the first badge is sold'
      using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.badge_drop_total_is_fixed() from public, anon, authenticated;

drop trigger if exists badge_drop_total_is_fixed on public.badge_drops;
create trigger badge_drop_total_is_fixed
  before update on public.badge_drops
  for each row execute function private.badge_drop_total_is_fixed();

-- A sold badge is never changed or removed, by anyone. The one thing allowed is the database itself emptying
-- the owner when that account is deleted. A new row's number can never be above the drop's total.
create or replace function private.badges_owned_never_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.number > (select d.total from public.badge_drops d where d.id = new.drop_id) then
      raise exception 'sold_out' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.user_id is null
     and (new.drop_id, new.number, new.bought_at) is not distinct from (old.drop_id, old.number, old.bought_at) then
    return new;
  end if;
  raise exception 'Sold badges are never changed or removed' using errcode = 'P0001';
end $$;
revoke all on function private.badges_owned_never_change() from public, anon, authenticated;

drop trigger if exists badges_owned_never_change on public.badges_owned;
create trigger badges_owned_never_change
  before insert or update or delete on public.badges_owned
  for each row execute function private.badges_owned_never_change();

-- ---------------------------------------------------------------------
-- 4. Buying a badge.
-- ---------------------------------------------------------------------

-- Buys the next number of a badge drop with coins. expected_user_id: the account the screen belongs to, so a
-- phone that just switched accounts can't buy with the new account's coins by mistake.
-- Stops with one of these short messages (nothing is sold and no coins are taken):
--   'no_such_drop'      a made-up badge
--   'not_for_sale'      switched off, or not started yet
--   'already_owned'     you already have this badge (so a double tap never pays twice)
--   'sold_out'          every number is gone
--   'not_enough_coins'  the balance is too small
--   'not_allowed'       no profile, or a banned account
-- Answers with { drop_id, name, number, total, balance } – balance is the coins left afterwards.
--
-- Only one person at a time can buy from the same drop: the drop's row is locked first, and everyone else
-- waits until that sale has finished. That is what makes number 101, or the same number twice, impossible.
-- The locks are always taken in the same order (the drop's row first, then the buyer's coins), so two sales
-- can never wait on each other forever.
create or replace function public.buy_badge(drop_id text, expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  wanted public.badge_drops%rowtype;
  sold integer;
  next_number integer;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  -- No profile, or a banned account. The short word 'not_allowed' is turned into plain words by the app.
  if not private.invite_user_ok(me) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  -- Lock 1: the drop. Held until this sale has finished.
  select * into wanted from public.badge_drops d where d.id = buy_badge.drop_id for update;
  if not found then
    raise exception 'no_such_drop' using errcode = 'P0001';
  end if;
  if not wanted.active or wanted.starts_at > now() then
    raise exception 'not_for_sale' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.badges_owned b where b.drop_id = wanted.id and b.user_id = me) then
    raise exception 'already_owned' using errcode = 'P0001';
  end if;

  -- Every row counts, also the ones whose owner deleted their account. The highest number is looked at too,
  -- so a number can never be given out twice.
  select count(*)::integer, coalesce(max(b.number), 0) into sold, next_number
    from public.badges_owned b where b.drop_id = wanted.id;
  next_number := greatest(sold, next_number) + 1;
  if sold >= wanted.total or next_number > wanted.total then
    raise exception 'sold_out' using errcode = 'P0001';
  end if;

  -- Lock 2 (inside coin_spend): the buyer's coins. Stops with 'not_enough_coins' when there are too few.
  perform private.coin_spend(me, wanted.price_coins, 'badge', wanted.id);

  insert into public.badges_owned (drop_id, number, user_id) values (wanted.id, next_number, me);

  return jsonb_build_object(
    'drop_id', wanted.id,
    'name', wanted.name,
    'number', next_number,
    'total', wanted.total,
    'balance', private.coin_balance(me)
  );
end $$;
revoke all on function public.buy_badge(text, uuid) from public, anon, authenticated;
grant execute on function public.buy_badge(text, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Reading.
-- ---------------------------------------------------------------------

-- For the store screen: { id, name, total, sold, left, price_coins, active, mine }.
-- "sold" counts every number ever sold (deleted accounts too). "active" is false when the drop is switched
-- off or hasn't started. "mine" is your own number, or empty. The next buyer gets number sold + 1.
-- Answers with nothing for a made-up badge.
create or replace function public.badge_drop_status(drop_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', d.id,
    'name', d.name,
    'total', d.total,
    'sold', s.sold,
    'left', greatest(d.total - s.sold, 0),
    'price_coins', d.price_coins,
    'active', d.active and d.starts_at <= now(),
    'mine', (select b.number from public.badges_owned b
              where b.drop_id = d.id and b.user_id = (select auth.uid()))
  )
  from public.badge_drops d
  cross join lateral (
    select count(*)::integer as sold from public.badges_owned b where b.drop_id = d.id
  ) s
  where d.id = badge_drop_status.drop_id
    and (select auth.uid()) is not null;
$$;
revoke all on function public.badge_drop_status(text) from public, anon, authenticated;
grant execute on function public.badge_drop_status(text) to authenticated;

-- The badges of a list of people (for profiles and lists), as a list of
-- { user_id, drop_id, name, number, total }. At most the first 200 people are looked at. People you have
-- blocked, or who blocked you, are left out.
create or replace function public.badges_of(people uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', b.user_id,
           'drop_id', d.id,
           'name', d.name,
           'number', b.number,
           'total', d.total
         ) order by b.user_id, d.id), '[]'::jsonb)
  from (
    select distinct p.person
    from (select u.person from unnest(people) with ordinality as u(person, place)
           where u.person is not null order by u.place limit 200) p
  ) asked
  join public.badges_owned b on b.user_id = asked.person
  join public.badge_drops d on d.id = b.drop_id
  where (select auth.uid()) is not null
    and not private.is_blocked((select auth.uid()), asked.person);
$$;
revoke all on function public.badges_of(uuid[]) from public, anon, authenticated;
grant execute on function public.badges_of(uuid[]) to authenticated;
