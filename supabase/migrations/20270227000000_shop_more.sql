-- Coin shop: one more ragebait sticker (28 Dec 2026, the owner: "one more GIF … there's an empty spot" – the
-- stickers now fill their rows of three). Only a new row; safe to run again.
insert into public.shop_items (id, kind, name, price_coins, sort) values
  ('rage-nobody-cares', 'sticker', 'Nobody cares', 25, 24)
on conflict (id) do nothing;
