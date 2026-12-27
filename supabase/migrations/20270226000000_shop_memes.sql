-- Coin shop, the meme update 😂 (27 Dec 2026, the owner: "remove the googly eyes stickers", "more ragebait gifs …
-- individual buys 25 coins per gif", "more cooler looking icons … meme like", "cool avatars that people can get
-- with coins and add it to the profile").
--   Googly moods      – off sale (people who bought it keep the row; the app no longer shows the pack).
--   12 meme map icons – 50 coins each, like the first twelve.
--   23 ragebait stickers – moving stickers for chats, 25 coins EACH. A new kind, 'sticker': the shop item has the
--                       same id as the sticker ('rage-…'), and only its owner can send it.
--   12 avatars        – 250 coins each. A new kind, 'avatar': worn as your profile picture in place of your photo
--                       (you own several, you wear one).
-- The 60 free meme stickers ('meme-…') need nothing here: any sticker name without a rule is free to send.
-- Prices live in public.shop_items and can be changed there without an app update.
--
-- To undo: run 20270225000000_coin_shop.sql again (it puts wear_shop_item, my_shop, shop_worn_of and the sticker
-- rule back), then: update public.shop_items set active = false where kind in ('sticker', 'avatar') or sort > 12
-- and kind = 'map_icon'; update public.shop_items set active = true where id = 'stickers-googly';
-- Coins already spent stay spent.
--
-- Re-running 20261221000000_chat_stickers.sql or 20270225000000_coin_shop.sql puts older rules back – run this
-- file again right after.

begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------
-- 1. Two new kinds of thing, and the new things.
-- ---------------------------------------------------------------------
alter table public.shop_items drop constraint if exists shop_items_kind_check;
alter table public.shop_items add constraint shop_items_kind_check
  check (kind in ('map_icon', 'sticker_pack', 'profile_effect', 'sticker', 'avatar'));

update public.shop_items set active = false where id = 'stickers-googly';

insert into public.shop_items (id, kind, name, price_coins, sort) values
  ('map-stone-face', 'map_icon', 'Stone face', 50, 13),
  ('map-clown', 'map_icon', 'Clown', 50, 14),
  ('map-sheesh', 'map_icon', 'Sheesh', 50, 15),
  ('map-sus', 'map_icon', 'Sus', 50, 16),
  ('map-crying', 'map_icon', 'Crying', 50, 17),
  ('map-cap', 'map_icon', 'Cap', 50, 18),
  ('map-goat', 'map_icon', 'GOAT', 50, 19),
  ('map-melting', 'map_icon', 'Melting', 50, 20),
  ('map-salute', 'map_icon', 'Salute', 50, 21),
  ('map-nerd', 'map_icon', 'Nerd', 50, 22),
  ('map-alien', 'map_icon', 'Alien', 50, 23),
  ('map-ninja', 'map_icon', 'Ninja', 50, 24),
  ('rage-ur-trash', 'sticker', 'Ur trash', 25, 1),
  ('rage-trash-take', 'sticker', 'Trash take', 25, 2),
  ('rage-take-yourself-out', 'sticker', 'Take yourself out', 25, 3),
  ('rage-didnt-ask', 'sticker', 'Didn''t ask', 25, 4),
  ('rage-who-asked', 'sticker', 'Who asked?', 25, 5),
  ('rage-skill-issue', 'sticker', 'Skill issue', 25, 6),
  ('rage-cope', 'sticker', 'Cope', 25, 7),
  ('rage-cry-about-it', 'sticker', 'Cry about it', 25, 8),
  ('rage-stay-mad', 'sticker', 'Stay mad', 25, 9),
  ('rage-mid', 'sticker', 'Mid', 25, 10),
  ('rage-k', 'sticker', 'K.', 25, 11),
  ('rage-erm-actually', 'sticker', 'Erm, actually', 25, 12),
  ('rage-typing', 'sticker', 'Typing forever', 25, 13),
  ('rage-ok-and', 'sticker', 'Ok and?', 25, 14),
  ('rage-l-take', 'sticker', 'L take', 25, 15),
  ('rage-ratio', 'sticker', 'Ratio', 25, 16),
  ('rage-fell-off', 'sticker', 'Fell off', 25, 17),
  ('rage-didnt-read', 'sticker', 'Didn''t read', 25, 18),
  ('rage-boring', 'sticker', 'Boring', 25, 19),
  ('rage-wrong', 'sticker', 'Wrong', 25, 20),
  ('rage-sure-buddy', 'sticker', 'Sure, buddy', 25, 21),
  ('rage-seen', 'sticker', 'Seen', 25, 22),
  ('rage-loud-wrong', 'sticker', 'Loud and wrong', 25, 23),
  ('avatar-king-frog', 'avatar', 'King frog', 250, 1),
  ('avatar-cool-cat', 'avatar', 'Cool cat', 250, 2),
  ('avatar-alien', 'avatar', 'Alien', 250, 3),
  ('avatar-robot', 'avatar', 'Robot', 250, 4),
  ('avatar-ghost', 'avatar', 'Ghost', 250, 5),
  ('avatar-ninja', 'avatar', 'Ninja', 250, 6),
  ('avatar-astronaut', 'avatar', 'Astronaut', 250, 7),
  ('avatar-little-devil', 'avatar', 'Little devil', 250, 8),
  ('avatar-skull-king', 'avatar', 'Skull king', 250, 9),
  ('avatar-dj-monkey', 'avatar', 'DJ monkey', 250, 10),
  ('avatar-party-bear', 'avatar', 'Party bear', 250, 11),
  ('avatar-unicorn', 'avatar', 'Unicorn', 250, 12)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Wearing an avatar: one more thing in the "what they are wearing" row.
-- ---------------------------------------------------------------------
alter table public.shop_worn add column if not exists avatar text references public.shop_items (id) on delete set null;

-- `kind` is 'map_icon', 'profile_effect' or 'avatar'; an empty `item_id` takes it off. You can only wear what you own.
create or replace function public.wear_shop_item(kind text, item_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if kind is null or kind not in ('map_icon', 'profile_effect', 'avatar') then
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
  elsif kind = 'avatar' then
    update public.shop_worn w set avatar = wear_shop_item.item_id, updated_at = now() where w.user_id = me;
  else
    update public.shop_worn w set profile_effect = wear_shop_item.item_id, updated_at = now() where w.user_id = me;
  end if;
end $$;
revoke all on function public.wear_shop_item(text, text) from public, anon, authenticated;
grant execute on function public.wear_shop_item(text, text) to authenticated;

-- Your own shop: { owned: [item ids], map_icon, profile_effect, avatar }.
create or replace function public.my_shop()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'owned', coalesce((select jsonb_agg(o.item_id order by o.bought_at, o.item_id)
                         from public.shop_owned o where o.user_id = (select auth.uid())), '[]'::jsonb),
    'map_icon', (select w.map_icon from public.shop_worn w where w.user_id = (select auth.uid())),
    'profile_effect', (select w.profile_effect from public.shop_worn w where w.user_id = (select auth.uid())),
    'avatar', (select w.avatar from public.shop_worn w where w.user_id = (select auth.uid()))
  )
  where (select auth.uid()) is not null;
$$;
revoke all on function public.my_shop() from public, anon, authenticated;
grant execute on function public.my_shop() to authenticated;

-- What these people are wearing: [{ user_id, map_icon, profile_effect, avatar }] – only people wearing something,
-- at most 200 asked at once, and never someone you blocked or who blocked you.
create or replace function public.shop_worn_of(people uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', w.user_id,
           'map_icon', w.map_icon,
           'profile_effect', w.profile_effect,
           'avatar', w.avatar
         ) order by w.user_id), '[]'::jsonb)
  from (
    select distinct p.person
    from (select u.person from unnest(people) with ordinality as u(person, place)
           where u.person is not null order by u.place limit 200) p
  ) asked
  join public.shop_worn w on w.user_id = asked.person
  where (select auth.uid()) is not null
    and (w.map_icon is not null or w.profile_effect is not null or w.avatar is not null)
    and not private.is_blocked((select auth.uid()), asked.person);
$$;
revoke all on function public.shop_worn_of(uuid[]) from public, anon, authenticated;
grant execute on function public.shop_worn_of(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Stickers in chats. As before: 'plus-…' needs Peekaboo+, 'coin-<pack>-<name>' needs the pack 'stickers-<pack>'.
--    New: a 'rage-…' sticker is its own shop item with the same name – only its owner can send it.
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
  if new.kind = 'sticker' and new.sticker like 'rage-%' and not exists (
    select 1 from public.shop_owned o
     where o.user_id = new.sender_id and o.item_id = new.sticker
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
