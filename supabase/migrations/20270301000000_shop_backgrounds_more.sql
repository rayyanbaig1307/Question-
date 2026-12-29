-- Coin shop: two more profile backgrounds (29 Dec 2026, the owner: "a new firewood style and space style").
-- Only new rows; safe to run again.
insert into public.shop_items (id, kind, name, price_coins, sort) values
  ('bg-firewood', 'background', 'Firewood', 500, 7),
  ('bg-space', 'background', 'Deep space', 500, 8)
on conflict (id) do nothing;
