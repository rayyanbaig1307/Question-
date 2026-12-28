-- Coin shop: profile backgrounds 🛍️ (28 Dec 2026, the owner: "graffiti style, cool, realistic … people can buy them
-- … 500 each"). A graffiti wall behind your whole profile; everyone who opens your profile sees it.
--   * a new kind of thing, 'background', and six of them at 500 coins
--   * shop_worn.background, and wear_shop_item / my_shop / shop_worn_of know about it
-- Safe to run again. Run it again after re-running 20270225000000_coin_shop.sql or 20270226000000_shop_memes.sql
-- (those put the older functions back).

begin;
set local lock_timeout = '5s';

alter table public.shop_items drop constraint if exists shop_items_kind_check;
alter table public.shop_items add constraint shop_items_kind_check
  check (kind in ('map_icon', 'sticker_pack', 'profile_effect', 'sticker', 'avatar', 'background'));

insert into public.shop_items (id, kind, name, price_coins, sort) values
  ('bg-red-wall', 'background', 'Red wall', 500, 1),
  ('bg-neon', 'background', 'Neon wildstyle', 500, 2),
  ('bg-subway', 'background', 'Subway chrome', 500, 3),
  ('bg-posters', 'background', 'Torn posters', 500, 4),
  ('bg-gold', 'background', 'Black and gold', 500, 5),
  ('bg-shutter', 'background', 'Blue shutter', 500, 6)
on conflict (id) do nothing;

alter table public.shop_worn add column if not exists background text references public.shop_items (id) on delete set null;

-- `kind` is 'map_icon', 'profile_effect', 'avatar' or 'background'; an empty `item_id` takes it off. You can only
-- wear what you own.
create or replace function public.wear_shop_item(kind text, item_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if kind is null or kind not in ('map_icon', 'profile_effect', 'avatar', 'background') then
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
  elsif kind = 'background' then
    update public.shop_worn w set background = wear_shop_item.item_id, updated_at = now() where w.user_id = me;
  else
    update public.shop_worn w set profile_effect = wear_shop_item.item_id, updated_at = now() where w.user_id = me;
  end if;
end $$;
revoke all on function public.wear_shop_item(text, text) from public, anon, authenticated;
grant execute on function public.wear_shop_item(text, text) to authenticated;

-- Your own shop: { owned: [item ids], map_icon, profile_effect, avatar, background }.
create or replace function public.my_shop()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'owned', coalesce((select jsonb_agg(o.item_id order by o.bought_at, o.item_id)
                         from public.shop_owned o where o.user_id = (select auth.uid())), '[]'::jsonb),
    'map_icon', (select w.map_icon from public.shop_worn w where w.user_id = (select auth.uid())),
    'profile_effect', (select w.profile_effect from public.shop_worn w where w.user_id = (select auth.uid())),
    'avatar', (select w.avatar from public.shop_worn w where w.user_id = (select auth.uid())),
    'background', (select w.background from public.shop_worn w where w.user_id = (select auth.uid()))
  )
  where (select auth.uid()) is not null;
$$;
revoke all on function public.my_shop() from public, anon, authenticated;
grant execute on function public.my_shop() to authenticated;

-- What these people are wearing: [{ user_id, map_icon, profile_effect, avatar, background }] – only people wearing
-- something, at most 200 asked at once, and never someone you blocked or who blocked you.
create or replace function public.shop_worn_of(people uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', w.user_id,
           'map_icon', w.map_icon,
           'profile_effect', w.profile_effect,
           'avatar', w.avatar,
           'background', w.background
         ) order by w.user_id), '[]'::jsonb)
  from (
    select distinct p.person
    from (select u.person from unnest(people) with ordinality as u(person, place)
           where u.person is not null order by u.place limit 200) p
  ) asked
  join public.shop_worn w on w.user_id = asked.person
  where (select auth.uid()) is not null
    and (w.map_icon is not null or w.profile_effect is not null or w.avatar is not null or w.background is not null)
    and not private.is_blocked((select auth.uid()), asked.person);
$$;
revoke all on function public.shop_worn_of(uuid[]) from public, anon, authenticated;
grant execute on function public.shop_worn_of(uuid[]) to authenticated;

notify pgrst, 'reload schema';
commit;
