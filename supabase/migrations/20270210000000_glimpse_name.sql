-- The app is called Glimpse now (14 Dec 2026). Every server message people can see that still says
-- "Peekaboo" (age check, drop alerts, Glimpse+ messages, the word filter's message, …) gets the new name.
-- It reads each function as it is now, changes only the word "Peekaboo" (with a capital P, so ids like
-- "peekaboo" stay) and saves it again – nothing else in the functions changes, and their permissions stay.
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
      and pg_get_functiondef(p.oid) like '%Peekaboo%'
  loop
    body := replace(pg_get_functiondef(f.oid), 'Peekaboo', 'Glimpse');
    execute body;
  end loop;
end
$$;

notify pgrst, 'reload schema';
commit;
