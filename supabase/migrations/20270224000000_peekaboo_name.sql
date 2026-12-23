-- The app is called Peekaboo again (23 Dec 2026, the owner: "Everything's just Peekaboo from now on").
-- Every server message people can see that says "Glimpse" (age check, drop alerts, Peekaboo+ messages,
-- "See who with …+ ⭐" on a profile screenshot, …) gets the old name back. This is
-- 20270210000000_glimpse_name.sql the other way round: it reads each function as it is now, changes only the
-- word "Glimpse" (with a capital G, so ids like "glimpse_coins_100" stay – Apple knows the coin packs by them)
-- and saves it again – nothing else in the functions changes, and their permissions stay.
begin;
set local lock_timeout = '5s';

do $$
declare
  f record;
  body text;
begin
  for f in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and p.prokind = 'f'
      and pg_get_functiondef(p.oid) like '%Glimpse%'
  loop
    body := replace(pg_get_functiondef(f.oid), 'Glimpse', 'Peekaboo');
    execute body;
  end loop;
end
$$;

notify pgrst, 'reload schema';
commit;
