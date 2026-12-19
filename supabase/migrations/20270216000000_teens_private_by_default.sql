-- =====================================================================
-- Under-18 accounts are PRIVATE BY DEFAULT, and a teen may switch to public (the owner, 19 Dec 2026: "under 18
-- accounts … are created private by default, and under 18 users, if they want to switch it to public accounts, they
-- can switch to public accounts"). Replaces the "always private" rule of 20270215000000_teens_always_private.sql.
-- Safe to run more than once.
--
-- The rule now: an account counts as PRIVATE when
--   * its owner's "Private account" switch is on (for every age), OR
--   * its owner has no birthday saved (we don't know their age yet – as before).
-- Under 18 is no longer private by itself. Instead the switch is turned ON for them:
--   * when someone saves a birthday that makes them under 18 (a new account answering the birthday question, or a
--     birthday changed from 18+ to under 18) – the trigger below;
--   * today, once, for every under-18 account whose switch is off. Those accounts were already treated as private,
--     so nobody sees anything new today. From now on the teen can turn the switch off to go public.
-- Everything else from 20270215 stays: every "is this account public?" rule still asks private.acts_private(person),
-- so posts, bio, profile link, sounds and follower lists all follow the switch.
--
-- Also new: a like from a stranger outside your age group no longer sends a notification (step 3) – like comments.
-- Not changed (on purpose, stays as safe as before):
--   * Following someone under 18 is still always a request they must accept, even with a public account
--     (private.follow_needs_request – the rule from 20270202000000_follows.sql). Their posts can be seen, but
--     nobody becomes their follower without their OK.
--   * The App Store app's Add and invite links make you friends at once only with an adult's public account.
--   * Quick Add: adults are never shown under-18s (20270205000000).
--
-- Needs 20270203000000_safety_fixes.sql (private.may_push_comment) and 20270215000000_teens_always_private.sql first (it made private.acts_private and the rules that ask it).
-- To undo (SQL Editor): run 20270215000000_teens_always_private.sql again (always private under 18), then
--   drop trigger if exists age_checks_teens_start_private on public.age_checks;
-- (The switches turned on today stay on; each teen can change their own.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

do $check$
begin
  if to_regprocedure('private.acts_private(uuid)') is null then
    raise exception 'Run 20270215000000_teens_always_private.sql first: this file changes what it made.';
  end if;
  if to_regprocedure('private.may_push_comment(uuid,uuid)') is null then
    raise exception 'Run 20270203000000_safety_fixes.sql first: likes use its rule.';
  end if;
end;
$check$;

-- ---------------------------------------------------------------------
-- 1. "Private" = your own switch, or no birthday saved yet
-- ---------------------------------------------------------------------
create or replace function private.acts_private(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_private from public.profiles p where p.id = person), true)
      or private.age_group(person) is null;
$$;
revoke all on function private.acts_private(uuid) from public, anon, authenticated;

-- Following someone is a request when their account counts as private, and ALWAYS for anyone under 18 (or with no
-- birthday) – exactly the rule of 20270202000000_follows.sql (20270215 had folded it into acts_private).
create or replace function private.follow_needs_request(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.acts_private(person)
      or private.age_group(person) is distinct from 'adult';
$$;
revoke all on function private.follow_needs_request(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Under 18 starts private: the switch is turned on when the birthday says under 18
-- ---------------------------------------------------------------------
-- Runs when a birthday is first saved (set_birthday) and when it changes (change_birthday, or the owner). Only when
-- it says under 18 AND it is new or used to say 18+: a teen who turned the switch off keeps their choice when
-- nothing about their age changed (e.g. a later edit of the same birthday, or the ID check fields on this row).
create or replace function private.teens_start_private()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  adult_limit date := (current_date - interval '18 years')::date;
begin
  if new.birthday > adult_limit
     and (tg_op = 'INSERT' or old.birthday is null or old.birthday <= adult_limit) then
    update public.profiles p set is_private = true where p.id = new.user_id and not p.is_private;
  end if;
  return new;
end;
$$;
revoke all on function private.teens_start_private() from public, anon, authenticated;
drop trigger if exists age_checks_teens_start_private on public.age_checks;
create trigger age_checks_teens_start_private after insert or update of birthday on public.age_checks
  for each row execute function private.teens_start_private();

-- ---------------------------------------------------------------------
-- 3. Likes: no notification from a stranger outside your age group
-- ---------------------------------------------------------------------
-- A teen's public posts can now be liked by adult strangers. A like no longer sends a push carrying the stranger's
-- name unless the two are linked (friends, or one follows the other) or in the same age group – the same rule
-- comment pushes already use (private.may_push_comment, 20270203000000_safety_fixes.sql). The like itself is
-- still saved and counted; only the notification is skipped. Otherwise the same as 20261102000000.
create or replace function private.push_like()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
begin
  select user_id into owner from public.posts where id = new.post_id;
  if owner is distinct from new.user_id and private.may_push_comment(new.user_id, owner) then
    perform private.send_push(owner, 'likes', private.push_name(new.user_id), 'Liked your post ❤️',
      jsonb_build_object('type', 'post', 'post', new.post_id));
  end if;
  return new;
end;
$$;
revoke all on function private.push_like() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Today, once: every under-18 account whose switch is off gets it turned on
-- ---------------------------------------------------------------------
-- They were already treated as private by 20270215, so this changes nothing anybody sees; it only makes the switch
-- say so, so a teen can now turn it off. It runs only the FIRST time this file runs (remembered in
-- private.done_once), so running the file again never undoes a teen's choice to go public. The notice says how many
-- accounts were changed.
create table if not exists private.done_once (
  step text primary key,
  done_at timestamptz not null default now()
);
revoke all on table private.done_once from public, anon, authenticated;
alter table private.done_once enable row level security;

do $once$
declare
  changed integer;
begin
  insert into private.done_once (step) values ('teens_switch_on_20270216') on conflict (step) do nothing;
  if not found then
    raise notice 'Under-18 switches were already turned on before – not again.';
    return;
  end if;
  update public.profiles p set is_private = true
   where not p.is_private and private.age_group(p.id) = 'teen';
  get diagnostics changed = row_count;
  raise notice 'Under-18 accounts switched to private: %', changed;
end;
$once$;

commit;
