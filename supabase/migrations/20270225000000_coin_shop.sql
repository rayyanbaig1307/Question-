-- Coin shop 🛍️ (24 Dec 2026, the owner: "I can't even buy anything with the coins"): things to buy with gold coins.
--   map icons        – a small icon on your bubble on the friend map (you own several, you wear one)
--   sticker packs    – moving stickers for chats (only owners can send them)
--   profile effects  – a moving effect round your profile picture (you own several, you wear one)
-- You keep what you buy. Prices live in public.shop_items and can be changed there without an app update.
-- Every write goes through the functions below; the app can't write the tables itself.
--
-- To undo: drop the four functions, put private.check_plus_sticker back from 20261221000000_chat_stickers.sql,
-- then drop public.shop_worn, public.shop_owned and public.shop_items. Coins already spent stay spent.
--
-- Re-running 20261221000000_chat_stickers.sql puts the old sticker rule back – run this file again right after.

begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------
-- 1. What is for sale.
-- ---------------------------------------------------------------------
create table if not exists public.shop_items (
  -- A short fixed name used by the code, e.g. 'map-crown'. The app knows how to draw each one by this name.
  id text primary key check (id ~ '^[a-z0-9-]{3,40}$'),
  kind text not null check (kind in ('map_icon', 'sticker_pack', 'profile_effect')),
  -- The name people see.
  name text not null check (btrim(name) <> ''),
  price_coins integer not null check (price_coins > 0),
  -- The order in the shop.
  sort integer not null default 0,
  -- false = not for sale right now (people who own it keep it).
  active boolean not null default true
);
alter table public.shop_items enable row level security;

drop policy if exists "Anyone logged in can see the shop" on public.shop_items;
create policy "Anyone logged in can see the shop"
  on public.shop_items for select to authenticated
  using (true);

insert into public.shop_items (id, kind, name, price_coins, sort) values
  ('map-crown', 'map_icon', 'Crown', 50, 1),
  ('map-flame', 'map_icon', 'Flame', 50, 2),
  ('map-ghost', 'map_icon', 'Ghost', 50, 3),
  ('map-rocket', 'map_icon', 'Rocket', 50, 4),
  ('map-star', 'map_icon', 'Star', 50, 5),
  ('map-diamond', 'map_icon', 'Diamond', 50, 6),
  ('map-rainbow', 'map_icon', 'Rainbow', 50, 7),
  ('map-bolt', 'map_icon', 'Lightning', 50, 8),
  ('map-butterfly', 'map_icon', 'Butterfly', 50, 9),
  ('map-clover', 'map_icon', 'Lucky clover', 50, 10),
  ('map-music', 'map_icon', 'Headphones', 50, 11),
  ('map-skull', 'map_icon', 'Skull', 50, 12),
  ('stickers-googly', 'sticker_pack', 'Googly moods', 150, 1),
  ('effect-sparkles', 'profile_effect', 'Gold sparkles', 200, 1),
  ('effect-hearts', 'profile_effect', 'Floating hearts', 200, 2),
  ('effect-flames', 'profile_effect', 'On fire', 200, 3),
  ('effect-rainbow', 'profile_effect', 'Rainbow ring', 200, 4)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Who owns what, and what they are wearing.
-- ---------------------------------------------------------------------
create table if not exists public.shop_owned (
  user_id uuid not null references public.profiles (id) on delete cascade,
  item_id text not null references public.shop_items (id) on delete restrict,
  bought_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
alter table public.shop_owned enable row level security;

drop policy if exists "You can see what you own" on public.shop_owned;
create policy "You can see what you own"
  on public.shop_owned for select to authenticated
  using (user_id = (select auth.uid()));

-- One row per person: the map icon and the profile effect they have on right now (empty = none).
create table if not exists public.shop_worn (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  map_icon text references public.shop_items (id) on delete set null,
  profile_effect text references public.shop_items (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.shop_worn enable row level security;
-- No policy: read only through public.shop_worn_of (which leaves out people who blocked you).

revoke all on table public.shop_items, public.shop_owned, public.shop_worn from public, anon, authenticated;
grant select on table public.shop_items, public.shop_owned to authenticated;

-- ---------------------------------------------------------------------
-- 3. Buying. Takes the coins and gives the item, both or neither.
--    `expected_price` is the price the app showed: if the owner changed the price meanwhile, nothing is taken
--    and the app shows the new price first.
--    Short words the app turns into plain words: no_such_item, not_for_sale, already_owned, price_changed,
--    not_enough_coins, not_allowed.
-- ---------------------------------------------------------------------
create or replace function public.buy_shop_item(item_id text, expected_user_id uuid, expected_price integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  wanted public.shop_items%rowtype;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if not private.invite_user_ok(me) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  select * into wanted from public.shop_items i where i.id = buy_shop_item.item_id;
  if not found then
    raise exception 'no_such_item' using errcode = 'P0001';
  end if;
  if not wanted.active then
    raise exception 'not_for_sale' using errcode = 'P0001';
  end if;
  if expected_price is null or expected_price <> wanted.price_coins then
    raise exception 'price_changed' using errcode = 'P0001';
  end if;

  -- The buyer's coins are locked first, so two taps at the same moment can't both get through.
  perform private.coin_lock(me);
  if exists (select 1 from public.shop_owned o where o.user_id = me and o.item_id = wanted.id) then
    raise exception 'already_owned' using errcode = 'P0001';
  end if;
  perform private.coin_spend(me, wanted.price_coins, 'shop', wanted.id);
  insert into public.shop_owned (user_id, item_id) values (me, wanted.id);

  return jsonb_build_object('item_id', wanted.id, 'balance', private.coin_balance(me));
end $$;
revoke all on function public.buy_shop_item(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.buy_shop_item(text, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Wearing. `kind` is 'map_icon' or 'profile_effect'; an empty `item_id` takes it off.
--    You can only wear what you own.
-- ---------------------------------------------------------------------
create or replace function public.wear_shop_item(kind text, item_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if kind is null or kind not in ('map_icon', 'profile_effect') then
    raise exception 'no_such_item' using errcode = 'P0001';
  end if;
  if item_id is not null and not exists (
    select 1 from public.shop_owned o
      join public.shop_items i on i.id = o.item_id
     where o.user_id = me and o.item_id = wear_shop_item.item_id and i.kind = wear_shop_item.kind
  ) then
    raise exception 'not_owned' using errcode = 'P0001';
  end if;

  insert into public.shop_worn (user_id) values (me) on conflict (user_id) do nothing;
  if kind = 'map_icon' then
    update public.shop_worn w set map_icon = wear_shop_item.item_id, updated_at = now() where w.user_id = me;
  else
    update public.shop_worn w set profile_effect = wear_shop_item.item_id, updated_at = now() where w.user_id = me;
  end if;
end $$;
revoke all on function public.wear_shop_item(text, text) from public, anon, authenticated;
grant execute on function public.wear_shop_item(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Reading.
-- ---------------------------------------------------------------------

-- Your own shop: { owned: [item ids], map_icon, profile_effect }.
create or replace function public.my_shop()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'owned', coalesce((select jsonb_agg(o.item_id order by o.bought_at, o.item_id)
                         from public.shop_owned o where o.user_id = (select auth.uid())), '[]'::jsonb),
    'map_icon', (select w.map_icon from public.shop_worn w where w.user_id = (select auth.uid())),
    'profile_effect', (select w.profile_effect from public.shop_worn w where w.user_id = (select auth.uid()))
  )
  where (select auth.uid()) is not null;
$$;
revoke all on function public.my_shop() from public, anon, authenticated;
grant execute on function public.my_shop() to authenticated;

-- What these people are wearing: [{ user_id, map_icon, profile_effect }] – only people wearing something, at
-- most 200 asked at once, and never someone you blocked or who blocked you.
create or replace function public.shop_worn_of(people uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', w.user_id,
           'map_icon', w.map_icon,
           'profile_effect', w.profile_effect
         ) order by w.user_id), '[]'::jsonb)
  from (
    select distinct p.person
    from (select u.person from unnest(people) with ordinality as u(person, place)
           where u.person is not null order by u.place limit 200) p
  ) asked
  join public.shop_worn w on w.user_id = asked.person
  where (select auth.uid()) is not null
    and (w.map_icon is not null or w.profile_effect is not null)
    and not private.is_blocked((select auth.uid()), asked.person);
$$;
revoke all on function public.shop_worn_of(uuid[]) from public, anon, authenticated;
grant execute on function public.shop_worn_of(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Coin stickers in chats. A sticker named 'coin-<pack>-<name>' (e.g. 'coin-googly-laugh') belongs to the
--    shop item 'stickers-<pack>': only its owners can send it. The Peekaboo+ rule is unchanged.
-- ---------------------------------------------------------------------
create or replace function private.check_plus_sticker()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'sticker' and new.sticker like 'plus-%' and not private.is_plus(new.sender_id) then
    raise exception 'That sticker is part of Peekaboo+ ⭐'
      using errcode = 'P0001', hint = 'plus_required';
  end if;
  if new.kind = 'sticker' and new.sticker like 'coin-%' and not exists (
    select 1 from public.shop_owned o
     where o.user_id = new.sender_id and o.item_id = 'stickers-' || split_part(new.sticker, '-', 2)
  ) then
    raise exception 'That sticker is from the coin shop 🪙'
      using errcode = 'P0001', hint = 'shop_required';
  end if;
  return new;
end;
$$;
revoke all on function private.check_plus_sticker() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
