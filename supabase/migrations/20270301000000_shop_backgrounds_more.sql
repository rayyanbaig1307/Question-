-- Coin shop: four more profile backgrounds (29 Dec 2026, the owner: "2 direwolf style background photos and 2 space
-- interstellar type"). Only new rows; safe to run again.
insert into public.shop_items (id, kind, name, price_coins, sort) values
  ('bg-wolf-forest', 'background', 'Direwolf', 500, 7),
  ('bg-wolf-moon', 'background', 'Moon howl', 500, 8),
  ('bg-black-hole', 'background', 'Black hole', 500, 9),
  ('bg-wormhole', 'background', 'Wormhole', 500, 10)
on conflict (id) do nothing;
