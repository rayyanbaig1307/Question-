-- =====================================================================
-- Change your date of birth (the owner, 1 Dec 2026). Safe to run more than once.
--
-- Until now a birthday was saved once and could never be changed (public.set_birthday refuses a second time). People
-- who typed the wrong date when they signed up were stuck with it. The owner: "allow them to change their date of
-- birth", and – asked how – "change any time" (no limit on how often).
--
-- * public.change_birthday(day, expected_user_id) changes it. The same rules as the first time: a real date, not in
--   the future, not more than 100 years ago, and 13 or older. public.set_birthday is not touched (it still saves the
--   first one).
-- * Everything that goes by your age follows straight away, because it is worked out from the saved date each time:
--   the 18+ rules (hit ups, the public chat, who can add you in one tap) and the under-18 rules (friends only ever
--   see your rough area on the map). Someone who becomes under 18 has their saved map spot made rough at once.
-- * EVERY change is written down (the old date, the new date, when), so the Peekaboo team can see an account that
--   keeps switching between under 18 and over 18. The app can't read or change that record.
-- * The App Store app from before this update keeps working: it simply has no "change" button yet.
-- * It only uses things that are live (public.age_checks, private.age_group, private.rough_area_on and the
--   locations_prepare trigger from 20270112000000_world_map.sql).
--
-- Emergency off switch (SQL Editor): the app then says changing isn't possible right now.
--   revoke execute on function public.change_birthday(date, uuid) from authenticated;
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- Every change of a date of birth: who, from what to what, and when.
create table if not exists private.birthday_changes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  old_birthday date not null,
  new_birthday date not null,
  -- Was the account under 18 before, and is it after? (So "under 18 → 18+" changes are easy to find.)
  was_adult boolean not null,
  is_adult boolean not null,
  changed_at timestamptz not null default now()
);
create index if not exists birthday_changes_user_idx on private.birthday_changes (user_id, changed_at desc);
alter table private.birthday_changes enable row level security;
revoke all on table private.birthday_changes from public, anon, authenticated;

-- Change your saved date of birth. Gives back the new date and whether you now count as 18 or over.
-- expected_user_id: the account the screen belongs to (a phone that just switched accounts changes nothing).
create or replace function public.change_birthday(day date, expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  saved public.age_checks%rowtype;
  adult_before boolean;
  adult_after boolean;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  select * into saved from public.age_checks a where a.user_id = me for update;
  if saved.user_id is null then
    raise exception 'Add your birthday first';
  end if;
  if day is null or day > current_date then
    raise exception 'That birthday is in the future – check the year';
  end if;
  if day < (current_date - interval '100 years')::date then
    raise exception 'That birthday is more than 100 years ago – check the year';
  end if;
  if day > (current_date - interval '13 years')::date then
    raise exception 'You need to be 13 or older to use Peekaboo';
  end if;

  adult_before := saved.birthday <= (current_date - interval '18 years')::date;
  adult_after := day <= (current_date - interval '18 years')::date;
  if day is distinct from saved.birthday then
    insert into private.birthday_changes (user_id, old_birthday, new_birthday, was_adult, is_adult)
    values (me, saved.birthday, day, adult_before, adult_after);
    update public.age_checks a set birthday = day, blocked = not adult_after where a.user_id = me;
    -- Now under 18: the map spot that is saved right now is made rough straight away (under-18s are always on
    -- rough area – the trigger on public.locations does it), keeping its time.
    if not adult_after then
      perform set_config('peekaboo.keep_location_time', '1', true);
      update public.locations l set latitude = l.latitude where l.user_id = me;
      perform set_config('peekaboo.keep_location_time', '', true);
    end if;
  end if;
  return jsonb_build_object('birthday', day, 'adult', adult_after);
end;
$$;
revoke execute on function public.change_birthday(date, uuid) from public, anon;
grant execute on function public.change_birthday(date, uuid) to authenticated;

commit;
