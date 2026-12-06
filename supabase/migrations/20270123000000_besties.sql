-- =====================================================================
-- Pin a bestie 💗 (the owner, 6 Dec 2026). Safe to run more than once.
--
-- You can pin up to 3 friends as besties. Their newest post shows first in your feed with a small "💗 Bestie"
-- label. It is PRIVATE: only you can see who your besties are, and the bestie is never told (no notification, and
-- nothing on their side changes).
--
-- * public.besties: who pinned whom, and when. A person can only ever read their OWN pins; nobody can read anyone
--   else's, and nobody can write the table directly.
-- * public.pin_bestie(friend, expected_user_id) / public.unpin_bestie(friend, expected_user_id): you can only pin
--   an accepted friend who isn't blocked, and at most 3.
-- * A pin goes away by itself when the friendship ends (unfriended or blocked), and with either account.
-- * For a home screen widget later ("my besties' newest posts"): the list is this one small table, read with the
--   person's own login, in the order they were pinned – nothing else is needed on the server.
-- * The App Store app from before the update keeps working: it simply doesn't ask.
-- * It only uses things that are live (private.are_friends, is_blocked).
--
-- Emergency off switch (SQL Editor): nobody can pin any more (pins already made stay, unpinning still works).
--   revoke execute on function public.pin_bestie(uuid, uuid) from authenticated;
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

create table if not exists public.besties (
  owner uuid not null references public.profiles (id) on delete cascade,
  friend uuid not null references public.profiles (id) on delete cascade,
  pinned_at timestamptz not null default now(),
  primary key (owner, friend),
  constraint besties_not_yourself check (owner <> friend)
);
create index if not exists besties_friend_idx on public.besties (friend);
alter table public.besties enable row level security;
revoke all on table public.besties from public, anon, authenticated;
-- Only your own pins, and only to read. (Pinning and unpinning go through the two functions below.)
grant select on table public.besties to authenticated;
drop policy if exists "You can see your own besties" on public.besties;
create policy "You can see your own besties" on public.besties for select to authenticated
  using (owner = (select auth.uid()));

-- Pins a friend as a bestie. Gives back how many besties you have now. Pinning someone who is already pinned
-- changes nothing.
-- expected_user_id: the account the screen belongs to (a phone that just switched accounts changes nothing).
create or replace function public.pin_bestie(friend uuid, expected_user_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  have integer;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if friend is null or friend = me then
    raise exception 'Pick a friend to pin';
  end if;
  if not coalesce(private.are_friends(me, friend), false) or private.is_blocked(me, friend) then
    raise exception 'You can only pin a friend as a bestie';
  end if;
  -- One at a time for a person, so two quick taps can't make 4.
  perform pg_advisory_xact_lock(hashtextextended('besties:' || me::text, 0));
  if exists (select 1 from public.besties b where b.owner = me and b.friend = pin_bestie.friend) then
    return (select count(*)::integer from public.besties b where b.owner = me);
  end if;
  select count(*)::integer into have from public.besties b where b.owner = me;
  if have >= 3 then
    raise exception 'You can pin up to 3 besties – unpin one first';
  end if;
  insert into public.besties (owner, friend) values (me, pin_bestie.friend);
  return have + 1;
end;
$$;
revoke execute on function public.pin_bestie(uuid, uuid) from public, anon;
grant execute on function public.pin_bestie(uuid, uuid) to authenticated;

-- Takes a bestie pin away. Gives back how many besties you have now.
create or replace function public.unpin_bestie(friend uuid, expected_user_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  delete from public.besties b where b.owner = me and b.friend = unpin_bestie.friend;
  return (select count(*)::integer from public.besties b where b.owner = me);
end;
$$;
revoke execute on function public.unpin_bestie(uuid, uuid) from public, anon;
grant execute on function public.unpin_bestie(uuid, uuid) to authenticated;

-- A friendship that ends (unfriended, or blocked – a block removes the friendship) takes the pins between those
-- two away, both ways.
create or replace function private.unpin_when_unfriended()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.besties b
   where (b.owner = old.requester_id and b.friend = old.addressee_id)
      or (b.owner = old.addressee_id and b.friend = old.requester_id);
  return old;
end;
$$;
revoke all on function private.unpin_when_unfriended() from public, anon, authenticated;
drop trigger if exists friendships_unpin_besties on public.friendships;
create trigger friendships_unpin_besties after delete on public.friendships
  for each row execute function private.unpin_when_unfriended();

commit;
