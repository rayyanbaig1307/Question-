-- =====================================================================
-- Gold coins 🪙 – Boosts: pay coins so more PEOPLE see your post.
--
-- * You pick one of your own posts and how many people should see it (100, 200, 300 …). The price is
--   10 coins for every 100 people (the number is a row in public.coin_settings – change it there).
-- * "500 people" means 500 DIFFERENT people: each person counts once per boost, however often they look.
-- * The app asks public.next_sponsored() for every 5th place in the Home feed. It answers with one boosted
--   post this person has not been shown yet, counts them, and stops the boost when the number paid for is
--   reached. It can never count more people than were paid for, even when many people open the app at the
--   very same moment.
-- * Only a post that strangers may see can be boosted: it is for "Everyone" AND the account is public. If the
--   poster later goes private, changes who the post is for, or blocks someone, the boost simply stops being
--   shown to the people who may not see the post (it keeps waiting; nothing is lost and nothing is counted).
-- * A boost is only shown to people in the poster's own age group (under 18 to under 18, adults to adults) –
--   the same safety rule Quick Add uses for strangers. (See step 5 for the one line to remove if the owner
--   wants everyone to see every boost.)
-- * NO REFUNDS for unused people (for the owner to know): when a boosted post is deleted – or the account
--   is deleted – the boost goes with it, and the people that were paid for but not reached yet are NOT given
--   back as coins. The same when a post stops being public and the boost never finishes.
-- * Boosting a PLAN comes later: the boosts table already has the plan column, but there is no function for
--   it yet, so today every boost is for a post.
--
-- Needs 20270217000000_coins.sql (the coins), 20270202000000_follows.sql and 20270215/20270216 (who is
-- public) first. Safe to run more than once.
-- =====================================================================

do $check$
begin
  if to_regprocedure('private.coin_spend(uuid,integer,text,text)') is null then
    raise exception 'Run 20270217000000_coins.sql first: boosts are paid with coins.';
  end if;
  if to_regprocedure('private.acts_private(uuid)') is null or to_regprocedure('private.follows(uuid,uuid)') is null then
    raise exception 'Run 20270202000000_follows.sql, 20270215 and 20270216 first: boosts ask their "who may see this" rules.';
  end if;
end;
$check$;

-- ---------------------------------------------------------------------
-- 1. The numbers (change a row and the app follows).
-- ---------------------------------------------------------------------
insert into public.coin_settings (key, value, note) values
  ('boost_price_per_100', 10, 'Boost: how many coins it costs for every 100 people who see the post.'),
  ('boost_min_people', 100, 'Boost: the smallest number of people someone can pay for.'),
  ('boost_max_people', 100000, 'Boost: the biggest number of people someone can pay for in one boost.'),
  ('sponsored_per_hour', 30, 'Sponsored posts: the most one person is shown (and counted for) in one hour.')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 2. The boosts.
-- ---------------------------------------------------------------------
create table if not exists public.boosts (
  -- Made by the app before it asks, so a double tap is the SAME boost and is paid for once.
  id uuid primary key,
  -- Who paid.
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- The boosted post. When the post is deleted the boost goes with it (no coins back – see the top).
  post_id uuid references public.posts (id) on delete cascade,
  -- For later: a boosted plan. Not used yet. (Tied to the plans table just below.)
  plan_id uuid,
  -- How many different people were paid for, and how many have been shown it so far.
  people_paid integer not null check (people_paid > 0),
  people_shown integer not null default 0 check (people_shown >= 0),
  -- The coins that were paid. 0 when boosts were free at the time (boost_price_per_100 set to 0).
  coins integer not null check (coins >= 0),
  created_at timestamptz not null default now(),
  -- Empty while the boost is running; the moment it reached the number paid for.
  ended_at timestamptz,
  -- A boost is for a post or for a plan, never both and never neither.
  constraint boosts_one_thing check (num_nonnulls(post_id, plan_id) = 1),
  -- The database itself refuses to count more people than were paid for.
  constraint boosts_never_over check (people_shown <= people_paid)
);
alter table public.boosts enable row level security;

-- A boosted plan goes away with its plan. Skipped (with a notice) on a database that has no plans yet; run
-- this file again after 20270106000000_plans.sql and it is added.
do $plans$
begin
  if to_regclass('public.plans') is null then
    raise notice 'No plans table here yet – boosts.plan_id is not tied to it.';
  else
    -- Taken off first, so running this file again never stops on "already there".
    alter table public.boosts drop constraint if exists boosts_plan_id_fkey;
    alter table public.boosts
      add constraint boosts_plan_id_fkey foreign key (plan_id) references public.plans (id) on delete cascade;
  end if;
end;
$plans$;

-- One running boost per post (and per plan) – a second safety net under the check in boost_post.
create unique index if not exists boosts_one_running_per_post on public.boosts (post_id) where ended_at is null and post_id is not null;
create unique index if not exists boosts_one_running_per_plan on public.boosts (plan_id) where ended_at is null and plan_id is not null;
create index if not exists boosts_user_newest on public.boosts (user_id, created_at desc);
-- Finds every boost of a post (or plan), also the finished ones. Without these, deleting a post, a plan or an
-- account would read the whole boosts table to find the boosts that go with it.
create index if not exists boosts_post on public.boosts (post_id) where post_id is not null;
create index if not exists boosts_plan on public.boosts (plan_id) where plan_id is not null;
create index if not exists boosts_running on public.boosts (created_at) where ended_at is null;

drop policy if exists "You can see your own boosts" on public.boosts;
create policy "You can see your own boosts"
  on public.boosts for select to authenticated
  using (user_id = (select auth.uid()));
-- (No insert/update/delete policies: only the server functions below write here.)

revoke all on table public.boosts from public, anon, authenticated;
grant select on table public.boosts to authenticated;

-- ---------------------------------------------------------------------
-- 3. Who has already been shown each boost (server only – the app can't read or write it).
-- ---------------------------------------------------------------------
create table if not exists private.boost_views (
  boost_id uuid not null references public.boosts (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- Each person counts once per boost.
  primary key (boost_id, viewer_id)
);
alter table private.boost_views enable row level security;
revoke all on table private.boost_views from public, anon, authenticated;
-- For the "how many in the last hour" speed limit.
create index if not exists boost_views_viewer_newest on private.boost_views (viewer_id, created_at desc);

-- ---------------------------------------------------------------------
-- 4. Boost one of your own posts.
-- ---------------------------------------------------------------------
-- What the app gets back for one boost (the same fields everywhere).
create or replace function private.boost_json(b public.boosts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', b.id, 'post_id', b.post_id, 'plan_id', b.plan_id,
    'people_paid', b.people_paid, 'people_shown', b.people_shown, 'coins', b.coins,
    'created_at', b.created_at, 'ended_at', b.ended_at);
$$;
revoke all on function private.boost_json(public.boosts) from public, anon, authenticated;

-- Pays for a boost and starts it. Answers with the boost plus "balance" (your coins afterwards).
-- The same boost_id a second time (a double tap, or the app trying again after a bad connection) charges
-- nothing and answers with the boost that is already there.
-- Refusals (short words the app turns into friendly text):
--   boost_id_needed    no id was sent
--   boost_id_taken     that id belongs to somebody else's boost
--   bad_people         the number is not a whole multiple of 100
--   too_few_people     below the smallest number (setting boost_min_people)
--   too_many_people    above the biggest number (setting boost_max_people)
--   not_your_post      the post isn't yours (or doesn't exist)
--   post_not_public    the post is not for "Everyone", or your account is private
--   already_boosted    this post already has a boost that is still running
--   not_enough_coins   your balance is too small (nothing is saved)
--   price_changed      the price is not the one the app showed you (the owner changed it in the meantime):
--                      nothing is taken, and the app shows the new price and asks again
-- expected_coins: the price the "Are you sure?" step showed. Left out (null) = no check.
-- A price of 0 (boost_price_per_100 set to 0, for example a free boost promotion) is allowed: then nothing is
-- taken, and the boost is saved with 0 coins.
-- (Before 21 Dec this function had no expected_coins. That older version is removed first, so there is only one.)
drop function if exists public.boost_post(uuid, integer, uuid, uuid);
create or replace function public.boost_post(post uuid, people integer, boost_id uuid, expected_user_id uuid, expected_coins integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  b public.boosts;
  p public.posts;
  price integer;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if boost_id is null then
    raise exception 'boost_id_needed' using errcode = 'P0001';
  end if;

  -- One thing at a time per person: a double tap waits here until the first tap has finished.
  perform private.coin_lock(me);

  select * into b from public.boosts x where x.id = boost_id;
  if found then
    if b.user_id <> me then
      raise exception 'boost_id_taken' using errcode = 'P0001';
    end if;
    return private.boost_json(b) || jsonb_build_object('balance', private.coin_balance(me));
  end if;

  if people is null or people <= 0 or people % 100 <> 0 then
    raise exception 'bad_people' using errcode = 'P0001';
  end if;
  if people < private.coin_setting('boost_min_people') then
    raise exception 'too_few_people' using errcode = 'P0001';
  end if;
  if people > private.coin_setting('boost_max_people') then
    raise exception 'too_many_people' using errcode = 'P0001';
  end if;

  -- The post is held still until we are done, so it can't be deleted or changed half-way through.
  select * into p from public.posts x where x.id = post for share;
  if not found or p.user_id <> me then
    raise exception 'not_your_post' using errcode = 'P0001';
  end if;
  -- Strangers must be allowed to see it: for "Everyone", from an account that counts as public.
  if p.audience <> 'everyone' or private.acts_private(me) then
    raise exception 'post_not_public' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.boosts x where x.post_id = post and x.ended_at is null) then
    raise exception 'already_boosted' using errcode = 'P0001';
  end if;

  price := (people / 100) * private.coin_setting('boost_price_per_100');
  -- The app showed a different price: say so, take nothing.
  if expected_coins is not null and expected_coins <> price then
    raise exception 'price_changed' using errcode = 'P0001';
  end if;
  -- Stops with "not_enough_coins" – then nothing at all is saved. A price of 0 means free: nothing to take.
  if price > 0 then
    perform private.coin_spend(me, price, 'boost', boost_id::text);
  end if;

  insert into public.boosts (id, user_id, post_id, people_paid, coins)
  values (boost_id, me, post, people, price)
  returning * into b;
  return private.boost_json(b) || jsonb_build_object('balance', private.coin_balance(me));
end $$;
revoke all on function public.boost_post(uuid, integer, uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.boost_post(uuid, integer, uuid, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 5. The next sponsored post for the person asking.
-- ---------------------------------------------------------------------
-- Answers { "boost_id": …, "post_id": … } or nothing (null). `skip` = post ids already on the screen.
-- A boost can be picked when it is still running and its post
--   * is not your own, not by someone you follow or are friends with (you see those anyway),
--   * is not by someone you blocked or who blocked you, and not by a banned account,
--   * is one you may see by the normal rules (the very same rules the feed uses),
--   * is by someone in your own age group,
--   * has not been shown to you before, and is not in `skip`.
-- Which one: the boost that has had the SMALLEST SHARE of its people so far (a boost at 10% goes before one at
-- 60%), the older one first when equal. So a new small boost is not stuck behind a huge one, and every boost
-- moves forward at about the same pace.
-- Then you are counted: +1, never above the number paid for, and the boost ends when it gets there.
-- Speed limit: at most "sponsored_per_hour" per person per hour; after that the answer is nothing.
create or replace function public.next_sponsored(skip uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_age text;
  candidate record;
  counted public.boosts;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if private.is_banned(me) then
    return null;
  end if;

  -- One call at a time per person, so two calls at the same moment can't both be counted for the same boost
  -- or slip past the speed limit.
  perform pg_advisory_xact_lock(hashtextextended('sponsored:' || me::text, 0));

  if (select count(*) from private.boost_views v
       where v.viewer_id = me and v.created_at > now() - interval '1 hour')
     >= private.coin_setting('sponsored_per_hour') then
    return null;
  end if;

  my_age := private.age_group(me);

  for candidate in
    select b.id, b.post_id
      from public.boosts b
      join public.posts p on p.id = b.post_id
     where b.ended_at is null
       and b.people_shown < b.people_paid
       and p.user_id <> me
       and p.id <> all (coalesce(skip, '{}'::uuid[]))
       and not exists (select 1 from private.boost_views v where v.boost_id = b.id and v.viewer_id = me)
       and not private.follows(me, p.user_id)
       and not private.are_friends(me, p.user_id)
       and not private.is_blocked(me, p.user_id)
       and not private.is_banned(p.user_id)
       -- The feed's own rules (they ask "may the person who is logged in see this?").
       and private.can_see_posts(p.user_id)
       and private.in_audience(p.user_id, p.audience)
       -- Own age group only. Remove this one line to show boosts across age groups.
       and private.age_group(p.user_id) is not distinct from my_age
     order by b.people_shown::numeric / b.people_paid, b.created_at, b.id
     limit 5
  loop
    -- Count this person. The "where" makes it impossible to go above the number paid for: when many people
    -- arrive at once they are let through one by one, and whoever comes after the last paid place changes nothing.
    update public.boosts b
       set people_shown = b.people_shown + 1,
           ended_at = case when b.people_shown + 1 >= b.people_paid then now() else null end
     where b.id = candidate.id and b.ended_at is null and b.people_shown < b.people_paid
    returning * into counted;
    if found then
      insert into private.boost_views (boost_id, viewer_id) values (candidate.id, me);
      return jsonb_build_object('boost_id', candidate.id, 'post_id', candidate.post_id);
    end if;
    -- It filled up a moment ago: try the next one.
  end loop;
  return null;
end $$;
revoke all on function public.next_sponsored(uuid[]) from public, anon, authenticated;
grant execute on function public.next_sponsored(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Your own boosts, newest first (for the progress screen).
-- ---------------------------------------------------------------------
create or replace function public.my_boosts()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.boost_json(b) order by b.created_at desc, b.id), '[]'::jsonb)
    from public.boosts b
   where b.user_id = (select auth.uid());
$$;
revoke all on function public.my_boosts() from public, anon, authenticated;
grant execute on function public.my_boosts() to authenticated;
