-- =====================================================================
-- Safety fixes (the owner, 10 Dec 2026: "Fix High 1, 2, 3, 4, 6, 8" from the 9 Dec QA report).
-- Safe to run more than once.
--
-- 1. A block now really stops comment contact. Someone you blocked (or who blocked you) can't reply to your
--    comments or like them any more (also on a third person's post), and no comment, reply or comment-like
--    push goes between you. A blocked person can't nudge you in a group, can't give you a forfeit, and paying
--    a forfeit doesn't push the person who blocked you.
-- 2. Strangers can't put words on a teen's lock screen through comments. A comment, reply or comment-like push
--    only goes when the two people are friends, one follows the other (accepted), or both are in the same age
--    group (both 18+ or both under 18). The comment itself still shows on the post as before – only the push
--    is not sent. No birthday saved = only friends and follows push.
-- 3. "New friend request" pushes: at most one a day for the same two people, and the speed limit (100 an
--    hour, 250 a day) now counts every request, also ones that were taken back. Before, Add → Cancel → Add
--    could ring someone's phone again and again.
-- 4. Quick Add: an under-18 no longer gets the "new" list (strangers their age, newest first). They still get
--    invite people and friends of friends. Before, a brand-new account that typed a teen birthday was handed
--    every under-18 account. Adults keep the "new" list (it only ever shows adults).
-- 8. Comments get a speed limit: 10 a minute and 300 a day per person (one request with 500 comments is
--    refused). The comment's time is always the server's own time.
--
-- Emergency undo: run 20261104000000_comment_replies_likes.sql (push_comment, push_comment_like,
-- check_comment_reply), 20261203000000_add_public_friends.sql (push_friendship), 20270202000000_follows.sql (friend_suggestions),
-- 20270125000000_qa_hardening.sql (friendships_speed_limit), 20261105000000_group_peek.sql
-- (nudge_group_member) and 20261118000000_forfeits.sql (give_forfeit, pay_forfeit) again, then drop the
-- triggers comments_speed_limit and comment_likes_check_block.
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------
-- Helper: may `sender`'s comment activity push `recipient`?
-- ---------------------------------------------------------------------
create or replace function private.may_push_comment(sender uuid, recipient uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select sender is not null and recipient is not null and sender <> recipient
     and not private.is_blocked(sender, recipient)
     and (
       private.are_friends(sender, recipient)
       or private.follows(sender, recipient)
       or private.follows(recipient, sender)
       or (private.age_group(sender) is not null and private.age_group(sender) = private.age_group(recipient))
     );
$$;
revoke all on function private.may_push_comment(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1 + 2. Comment pushes.
-- ---------------------------------------------------------------------
create or replace function private.push_comment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
  replied_to uuid;
begin
  select user_id into owner from public.posts where id = new.post_id;
  if new.parent_id is not null then
    select user_id into replied_to from public.comments where id = new.parent_id;
    if private.may_push_comment(new.user_id, replied_to) then
      perform private.send_push(replied_to, 'comments', private.push_name(new.user_id),
        'Replied: ' || left(new.body, 120), jsonb_build_object('type', 'comments', 'post', new.post_id));
    end if;
  end if;
  if owner is distinct from replied_to and private.may_push_comment(new.user_id, owner) then
    perform private.send_push(owner, 'comments', private.push_name(new.user_id),
      'Commented: ' || left(new.body, 120), jsonb_build_object('type', 'comments', 'post', new.post_id));
  end if;
  return new;
end;
$$;
revoke all on function private.push_comment() from public, anon, authenticated;

create or replace function private.push_comment_like()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  author uuid;
  post uuid;
begin
  select user_id, post_id into author, post from public.comments where id = new.comment_id;
  if private.may_push_comment(new.user_id, author) then
    perform private.send_push(author, 'likes', private.push_name(new.user_id), 'Liked your comment ❤️',
      jsonb_build_object('type', 'comments', 'post', post));
  end if;
  return new;
end;
$$;
revoke all on function private.push_comment_like() from public, anon, authenticated;

-- 1. No replies to someone you blocked or who blocked you.
create or replace function private.check_comment_reply()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  parent_post uuid;
  grandparent uuid;
  parent_author uuid;
begin
  if new.parent_id is null then
    return new;
  end if;
  select post_id, parent_id, user_id into parent_post, grandparent, parent_author
    from public.comments where id = new.parent_id;
  if parent_post is distinct from new.post_id then
    raise exception 'You can only reply to a comment on the same post';
  end if;
  if private.is_blocked(new.user_id, parent_author) then
    raise exception 'You can''t reply to this comment' using errcode = '42501';
  end if;
  if grandparent is not null then
    if private.is_blocked(new.user_id, (select c.user_id from public.comments c where c.id = grandparent)) then
      raise exception 'You can''t reply to this comment' using errcode = '42501';
    end if;
    new.parent_id := grandparent;                 -- keep it one level deep
  end if;
  return new;
end;
$$;
revoke all on function private.check_comment_reply() from public, anon, authenticated;

-- 1. No likes on comments of someone you blocked or who blocked you.
create or replace function private.comment_like_check_block()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.is_blocked(new.user_id, (select c.user_id from public.comments c where c.id = new.comment_id)) then
    raise exception 'You can''t like this comment' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.comment_like_check_block() from public, anon, authenticated;
drop trigger if exists comment_likes_check_block on public.comment_likes;
create trigger comment_likes_check_block before insert on public.comment_likes
  for each row execute function private.comment_like_check_block();

-- 1. Nudges: not between blocked people (same function as 20261105000000_group_peek.sql plus the block check).
create or replace function public.nudge_group_member(grp uuid, target uuid, day date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  group_name text;
begin
  perform private.check_today(day);
  if me = target then
    raise exception 'You can''t nudge yourself 😄';
  end if;
  if not private.is_group_member(grp, me) or not private.is_group_member(grp, target) then
    raise exception 'They''re not in this group';
  end if;
  if private.is_blocked(me, target) then
    raise exception 'You can''t nudge them';
  end if;
  if exists (select 1 from public.posts where user_id = target and drop_day = day) then
    raise exception 'They already posted 🎉';
  end if;
  if exists (
    select 1 from public.nudges
     where group_id = grp and from_id = me and to_id = target and created_at > now() - interval '15 minutes'
  ) then
    raise exception 'You just nudged them – give them a minute 😅';
  end if;
  insert into public.nudges (group_id, from_id, to_id) values (grp, me, target);
  select name into group_name from public.peek_groups where id = grp;
  perform private.send_push(
    target,
    'drops',
    private.push_name(me) || ' nudged you 👀',
    group_name || ' is waiting on your Peekaboo drop!',
    jsonb_build_object('type', 'group', 'group', grp)
  );
end;
$$;
revoke execute on function public.nudge_group_member(uuid, uuid, date) from public, anon;
grant execute on function public.nudge_group_member(uuid, uuid, date) to authenticated;

-- 1. Forfeits: can't give one to someone blocked; paying one doesn't push a blocked person.
create or replace function public.give_forfeit(nomination uuid, choice text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  n public.dare_nominations%rowtype;
  words text;
  my_name text;
  new_id uuid;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  select * into n from public.dare_nominations where id = nomination;
  if n.id is null or n.from_user <> me then
    raise exception 'That''s not your dare to call';
  end if;
  if private.is_blocked(me, n.to_user) then
    raise exception 'You can''t give them a forfeit';
  end if;
  if n.done_at is not null then
    raise exception 'They did the dare – no forfeit!';
  end if;
  if n.expires_at > now() then
    raise exception 'They still have time';
  end if;
  if exists (select 1 from public.forfeits f where f.nomination_id = n.id) then
    raise exception 'You already picked a forfeit';
  end if;
  select text into words from public.forfeit_options where key = choice;
  if words is null then
    raise exception 'Pick a forfeit from the list';
  end if;
  insert into public.forfeits (nomination_id, from_user, to_user, forfeit_key, forfeit_text)
  values (n.id, me, n.to_user, choice, words)
  returning id into new_id;
  select coalesce(display_name, username) into my_name from public.profiles where id = me;
  perform private.send_push(
    n.to_user, 'drops',
    '💀 You owe a forfeit',
    my_name || ' picked yours: ' || words,
    jsonb_build_object('type', 'dare')
  );
  return new_id;
end;
$$;
revoke execute on function public.give_forfeit(uuid, text) from public, anon;
grant execute on function public.give_forfeit(uuid, text) to authenticated;

create or replace function private.pay_forfeit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  f public.forfeits%rowtype;
  payer text;
begin
  if new.forfeit_id is null then
    return new;
  end if;
  update public.forfeits set done_at = now(), done_post_id = new.id where id = new.forfeit_id returning * into f;
  if private.is_blocked(f.from_user, new.user_id) then
    return new;
  end if;
  select coalesce(display_name, username) into payer from public.profiles where id = new.user_id;
  perform private.send_push(
    f.from_user, 'drops',
    '💀 Forfeit paid',
    payer || ' paid their forfeit. Go and look 👀',
    jsonb_build_object('type', 'post', 'post', new.id)
  );
  return new;
end;
$$;
revoke all on function private.pay_forfeit() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Friend requests: one push a day per pair, and the speed limit counts every try.
-- ---------------------------------------------------------------------
-- One line per request someone sent (kept when it is taken back). Only a primary key, cleared after a day.
create table if not exists private.friend_request_tries (
  requester_id uuid not null references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  tried_at timestamptz not null default now(),
  primary key (requester_id, tried_at, addressee_id)
);
alter table private.friend_request_tries enable row level security;
revoke all on table private.friend_request_tries from public, anon, authenticated;

-- When the last "New friend request" push for a pair went out.
create table if not exists private.friend_request_pushes (
  requester_id uuid not null references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  pushed_at timestamptz not null,
  primary key (requester_id, addressee_id)
);
alter table private.friend_request_pushes enable row level security;
revoke all on table private.friend_request_pushes from public, anon, authenticated;

create or replace function private.friendships_speed_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  last_hour integer;
  last_day integer;
begin
  if me is null or new.requester_id is distinct from me then
    return new;
  end if;
  -- Your own lines older than a day are no longer needed.
  delete from private.friend_request_tries t where t.requester_id = me and t.tried_at < now() - interval '1 day';
  select count(*) filter (where t.tried_at > now() - interval '1 hour'), count(*)
    into last_hour, last_day
    from private.friend_request_tries t
   where t.requester_id = me;
  if last_hour >= 100 or last_day >= 250 then
    raise exception 'Slow down! You''ve added lots of people – try again in a little while. 🙏'
      using errcode = '23514', hint = 'friend_speed_limit';
  end if;
  insert into private.friend_request_tries (requester_id, addressee_id, tried_at)
  values (me, new.addressee_id, clock_timestamp())
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function private.friendships_speed_limit() from public, anon, authenticated;

create or replace function private.push_friendship()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  last_push timestamptz;
begin
  if current_setting('peekaboo.quiet_push', true) = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' and new.status = 'pending' then
    select p.pushed_at into last_push from private.friend_request_pushes p
     where p.requester_id = new.requester_id and p.addressee_id = new.addressee_id;
    if last_push is not null and last_push > now() - interval '1 day' then
      return new;                                 -- they already got one today for this person
    end if;
    insert into private.friend_request_pushes as p (requester_id, addressee_id, pushed_at)
    values (new.requester_id, new.addressee_id, now())
    on conflict (requester_id, addressee_id) do update set pushed_at = excluded.pushed_at;
    perform private.send_push(new.addressee_id, 'friend_requests', 'New friend request 👋',
      private.push_name(new.requester_id) || ' wants to be friends', jsonb_build_object('type', 'friends'));
  elsif tg_op = 'INSERT' and new.status = 'accepted' then
    perform private.send_push(new.addressee_id, 'friend_requests', 'You have a new friend 🎉',
      private.push_name(new.requester_id) || ' added you as a friend', jsonb_build_object('type', 'friends'));
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'accepted' then
    perform private.send_push(new.requester_id, 'friend_requests', 'You have a new friend 🎉',
      private.push_name(new.addressee_id) || ' accepted your friend request', jsonb_build_object('type', 'friends'));
  end if;
  return new;
end;
$$;
revoke all on function private.push_friendship() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Quick Add: no "new" strangers list for under-18s.
-- (The same function as 20270202000000_follows.sql; only the "my_group = 'adult'" line in part 3 is new.)
-- ---------------------------------------------------------------------
create or replace function public.friend_suggestions(expected_user_id uuid, how_many integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_group text;
  wanted integer;
  -- Your birthday was changed across 18 at some point (either way): no strangers for you.
  me_crossed boolean;
  result jsonb;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if private.is_banned(me) then
    return '[]'::jsonb;
  end if;
  my_group := private.age_group(me);
  if my_group is null then
    return '[]'::jsonb;
  end if;
  me_crossed := exists (select 1 from private.birthday_changes b where b.user_id = me and b.was_adult <> b.is_adult);
  -- At least 1, at most 100.
  wanted := least(greatest(coalesce(how_many, 20), 1), 100);

  with my_friends as (
    select case when f.requester_id = me then f.addressee_id else f.requester_id end as friend
      from public.friendships f
     where f.status = 'accepted' and me in (f.requester_id, f.addressee_id)
  ), friends_of_friends as (
    select case when f.requester_id = m.friend then f.addressee_id else f.requester_id end as person,
           count(distinct m.friend)::integer as mutual
      from my_friends m
      join public.friendships f
        on f.status = 'accepted' and m.friend in (f.requester_id, f.addressee_id)
     where not private.is_blocked(me, m.friend)
     group by 1
  ), by_invite as (
    select case when u.inviter = me then u.invitee else u.inviter end as person
      from private.invite_uses u
     where me in (u.inviter, u.invitee)
  ), known as (
    -- 1 and 2: the invite people and friends of friends, exactly as before.
    select c.person, max(c.mutual) as mutual, bool_or(c.invited) as invited
      from (
        select person, mutual, false as invited from friends_of_friends
        union all
        select person, 0, true from by_invite
      ) c
     group by c.person
  ), candidates as (
    -- 0 = invite, 1 = friends in common, 2 = new (everyone else in your own age group).
    select k.person, k.mutual, case when k.invited then 0 else 1 end as tier
      from known k
    union all
    select a.user_id, 0, 2
      from public.age_checks a
     where not me_crossed
       -- New (10 Dec): under-18s get no list of strangers (a new account can type any birthday).
       and my_group = 'adult'
       and not exists (select 1 from known k where k.person = a.user_id)
       -- Nobody whose birthday was changed across 18 is shown to strangers (see 20270129000000_quick_add.sql).
       and not exists (
         select 1 from private.birthday_changes b where b.user_id = a.user_id and b.was_adult <> b.is_adult)
  ), picked as (
    select c.person, c.mutual, c.tier, p.created_at
      from candidates c
      join public.profiles p on p.id = c.person
     where c.person <> me
       and not exists (
         select 1 from public.friendships x
          where (x.requester_id = me and x.addressee_id = c.person)
             or (x.requester_id = c.person and x.addressee_id = me))
       -- New: nobody you follow or asked to follow.
       and not exists (
         select 1 from public.follows fo where fo.follower_id = me and fo.followee_id = c.person)
       and not private.is_blocked(me, c.person)
       and not private.is_banned(c.person)
       and private.age_group(c.person) = my_group
     order by c.tier, c.mutual desc, p.created_at desc, c.person
     limit wanted
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', k.person, 'mutual', k.mutual,
           'reason', case k.tier when 0 then 'invite' when 1 then 'mutual' else 'new' end)
           order by k.tier, k.mutual desc, k.created_at desc, k.person), '[]'::jsonb)
    into result
    from picked k;
  return result;
end;
$$;
revoke execute on function public.friend_suggestions(uuid, integer) from public, anon;
grant execute on function public.friend_suggestions(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 8. Comment speed limit: 10 a minute, 300 a day per person. The time is always the server's.
-- ---------------------------------------------------------------------
create table if not exists private.comment_speed (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  minute_start timestamptz not null,
  minute_count integer not null,
  day_start timestamptz not null,
  day_count integer not null
);
alter table private.comment_speed enable row level security;
revoke all on table private.comment_speed from public, anon, authenticated;

create or replace function private.comments_speed_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  row private.comment_speed%rowtype;
  t timestamptz := now();
begin
  new.created_at := t;
  if me is null then
    return new;                                   -- the server and the dashboard aren't limited
  end if;
  insert into private.comment_speed as s (user_id, minute_start, minute_count, day_start, day_count)
  values (me, t, 1, t, 1)
  on conflict (user_id) do update set
    minute_count = case when s.minute_start > t - interval '1 minute' then s.minute_count + 1 else 1 end,
    minute_start = case when s.minute_start > t - interval '1 minute' then s.minute_start else t end,
    day_count = case when s.day_start > t - interval '1 day' then s.day_count + 1 else 1 end,
    day_start = case when s.day_start > t - interval '1 day' then s.day_start else t end
  returning * into row;
  if row.minute_count > 10 or row.day_count > 300 then
    raise exception 'Slow down! You''re commenting very fast – try again in a little while. 🙏'
      using errcode = '23514', hint = 'comment_speed_limit';
  end if;
  return new;
end;
$$;
revoke all on function private.comments_speed_limit() from public, anon, authenticated;
drop trigger if exists comments_speed_limit on public.comments;
create trigger comments_speed_limit before insert on public.comments
  for each row execute function private.comments_speed_limit();

commit;
