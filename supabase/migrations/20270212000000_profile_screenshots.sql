-- ---------------------------------------------------------------------
-- Screenshots of a profile 📸 (the owner, 15 Dec 2026: "when someone screenshots my profile i dont get a
-- notification please make this feature work"). Safe to run more than once.
--
-- Until now only screenshots of stories, posts, chats and peeks were noticed. Now a screenshot taken while
-- someone else's profile is open is noticed too:
-- * the profile's owner gets a push "📸 Someone screenshotted your profile" (at most one per person every
--   30 minutes; it never says who);
-- * the owner sees how many; with Glimpse+ they also see who (the same as for posts).
-- Nothing is noticed for your own profile, or between people who blocked each other, or a banned person.
--
-- To undo:
--   drop function public.record_profile_screenshot(uuid);  drop function public.profile_screenshots();
--   drop table private.profile_screenshots;
-- ---------------------------------------------------------------------
begin;
set local lock_timeout = '5s';

create table if not exists private.profile_screenshots (
  owner_id uuid not null references public.profiles (id) on delete cascade,
  taker_id uuid not null references public.profiles (id) on delete cascade,
  times integer not null default 1 check (times >= 1),
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  -- When the owner last got a push about this person.
  pushed_at timestamptz,
  primary key (owner_id, taker_id),
  constraint profile_screenshots_not_yourself check (owner_id <> taker_id)
);
create index if not exists profile_screenshots_taker_idx on private.profile_screenshots (taker_id);
alter table private.profile_screenshots enable row level security;
revoke all on table private.profile_screenshots from public, anon, authenticated;
grant all on table private.profile_screenshots to service_role;

-- Called by the app when you take a screenshot while someone else's profile is open.
create or replace function public.record_profile_screenshot(person uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  last_push timestamptz;
begin
  if me is null or person is null or person = me then
    return;
  end if;
  if not exists (select 1 from public.profiles p where p.id = person)
     or not exists (select 1 from public.profiles p where p.id = me) then
    return;
  end if;
  if private.is_banned(me) or private.is_banned(person) or private.is_blocked(me, person) then
    return;
  end if;

  -- The time of the push before this screenshot (nothing for a first one).
  select s.pushed_at into last_push from private.profile_screenshots s
   where s.owner_id = person and s.taker_id = me for update;
  insert into private.profile_screenshots as s (owner_id, taker_id) values (person, me)
  on conflict (owner_id, taker_id) do update set times = s.times + 1, last_at = now();

  if last_push is null or last_push < now() - interval '30 minutes' then
    update private.profile_screenshots s set pushed_at = now() where s.owner_id = person and s.taker_id = me;
    perform private.send_push(
      person, 'screenshots',
      '📸 Someone screenshotted your profile',
      case when private.is_plus(person) then 'Tap to see who 👀' else 'See who with Glimpse+ ⭐' end,
      jsonb_build_object('type', 'profile_screenshots')
    );
  end if;
end;
$$;
revoke all on function public.record_profile_screenshot(uuid) from public, anon;
grant execute on function public.record_profile_screenshot(uuid) to authenticated;

-- Screenshots of YOUR profile: how many people and how many screenshots; with Glimpse+ also who (newest first).
create or replace function public.profile_screenshots()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  has_plus boolean;
  people_count integer;
  shot_count integer;
  people jsonb := '[]'::jsonb;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  has_plus := private.is_plus(me);

  select count(*)::int, coalesce(sum(s.times), 0)::int into people_count, shot_count
  from private.profile_screenshots s
  where s.owner_id = me and not private.is_blocked(me, s.taker_id);

  if has_plus then
    select coalesce(jsonb_agg(jsonb_build_object('taker_id', s.taker_id, 'times', s.times, 'last_at', s.last_at)
                              order by s.last_at desc), '[]'::jsonb)
      into people
    from private.profile_screenshots s
    where s.owner_id = me and not private.is_blocked(me, s.taker_id);
  end if;

  return jsonb_build_object('plus', has_plus, 'people', people_count, 'screenshots', shot_count, 'takers', people);
end;
$$;
revoke all on function public.profile_screenshots() from public, anon;
grant execute on function public.profile_screenshots() to authenticated;

notify pgrst, 'reload schema';

commit;
