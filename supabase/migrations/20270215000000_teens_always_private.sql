-- =====================================================================
-- Under-18 accounts always count as private (the owner said yes, 19 Dec 2026). Safe to run more than once.
--
-- Why: a logged-in stranger could read the posts of a PUBLIC account, and almost every under-18 account was public
-- (the switch is off when an account is made). So strangers could see teens' posts, photos, likes and comments.
--
-- The rule now: an account counts as PRIVATE when
--   * its owner turned "Private account" on (as before), OR
--   * its owner is under 18, OR
--   * its owner has no birthday saved
-- (the same people who already always get a follow REQUEST – 20270202000000_follows.sql, rule 4).
-- Everywhere the server asks "is this account public?" it now asks ONE helper: private.acts_private(person).
--
-- What changes for a stranger looking at an under-18 (or no-birthday) account that was public:
--   * posts, and so their photos and videos, likes, comments, "who peeked", drops, and post sounds
--     (private.can_see_posts – every post rule and the media/sound stores ask it): hidden
--   * bio and profile song for the new app (public.profile_about): hidden
--   * the profile link (public.socials_of): hidden
--   * the profile sound file (private.can_read_sound): hidden
--   * followers / following lists (private.can_see_follow_lists): these were already friends only; now they follow
--     the same private rule as well
--   * a follow is always a request (private.follow_needs_request – it already worked this way; it now just asks
--     the same helper)
-- What does NOT change:
--   * Nothing saved is changed: profiles.is_private stays as each person set it. On their 18th birthday a teen's
--     account simply follows their own switch again (public if they left it off).
--   * Friends and accepted followers see exactly what they saw before.
--   * Your own posts, stories and profile: always yours.
--   * Adults (18+): exactly as before – their own switch decides.
--   * Stories were never shown to strangers (friends and accepted followers only), so they are unchanged.
--   * Picture, name, @username and the two follower numbers still show, so people can ask to follow.
--
-- Already safe, left as they are (they only ever treat an ADULT's public account as public):
--   * public.send_friend_request (the App Store app's Add): friends at once only for an adult's public account.
--   * public.accept_invite (invite links): friends at once only for an adult's public account.
--   * Quick Add (public.friend_suggestions) never looks at the private switch; it shows names and pictures only.
-- Not fixed here (it would break the App Store app): the bio and profile song are still also columns of
-- public.profiles, which the App Store app reads whole. See the header of 20270202000000_follows.sql.
--
-- Needs 20270202000000_follows.sql first (followers). The profile sound part needs 20270211000000_own_sounds.sql;
-- without it that part is skipped.
--
-- To undo (SQL Editor): run 20270202000000_follows.sql and 20270211000000_own_sounds.sql again (they put the old
-- versions of these functions back), then: drop function private.acts_private(uuid);
-- =====================================================================
begin;
set local lock_timeout = '15s';

do $check$
begin
  if to_regclass('public.follows') is null then
    raise exception 'Run 20270202000000_follows.sql first: this file changes what it made.';
  end if;
end;
$check$;

-- ---------------------------------------------------------------------
-- 1. The one helper
-- ---------------------------------------------------------------------
-- Does `person`'s account count as private? Yes when they turned "Private account" on, when they are under 18,
-- when they have no birthday saved, and when there is no such account.
create or replace function private.acts_private(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_private from public.profiles p where p.id = person), true)
      or private.age_group(person) is distinct from 'adult';
$$;
revoke all on function private.acts_private(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Every place that asked "is this account public?"
-- ---------------------------------------------------------------------
-- Must following `person` be a request they accept? The same rule, from the helper (unchanged in what it does).
create or replace function private.follow_needs_request(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.acts_private(person);
$$;
revoke all on function private.follow_needs_request(uuid) from public, anon, authenticated;

-- Posts: yourself; or (nobody blocked anybody AND (friends OR you follow them, accepted OR their account counts as
-- public)). Same as 20270202000000_follows.sql, except "public" now comes from private.acts_private. Every post rule
-- also asks private.in_audience, which gives non-friends only "Everyone" posts.
create or replace function private.can_see_posts(owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select
    owner = auth.uid()
    or (
      not private.is_blocked(owner, auth.uid())
      and (
        private.are_friends(owner, auth.uid())
        or private.follows(auth.uid(), owner)
        or not private.acts_private(owner)
      )
    );
$$;

-- Same as 20270202000000_follows.sql, except "private" now comes from private.acts_private.
create or replace function private.can_see_follow_lists(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and person is not null
     and exists (select 1 from public.profiles p where p.id = person)
     and (person = auth.uid()
          or (not private.is_blocked(auth.uid(), person)
              and private.are_friends(auth.uid(), person)
              and (not private.acts_private(person)
                   or private.follows(auth.uid(), person))));
$$;
revoke all on function private.can_see_follow_lists(uuid) from public, anon, authenticated;

-- Same as 20270202000000_follows.sql, except "private" now comes from private.acts_private: an account that counts
-- as private shows its bio and song only to itself, its friends and accepted followers.
create or replace function public.profile_about(person uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  p public.profiles%rowtype;
begin
  if me is null or person is null then
    return null;
  end if;
  select * into p from public.profiles x where x.id = person;
  if not found then
    return null;
  end if;
  if person <> me then
    if private.is_banned(me) or private.is_banned(person) or private.is_blocked(me, person) then
      return null;
    end if;
    if private.acts_private(person) and not private.are_friends(person, me) and not private.follows(me, person) then
      return jsonb_build_object('bio', null, 'song', null, 'hidden', true);
    end if;
  end if;
  return jsonb_build_object(
    'bio', p.bio,
    'song', case when p.song_title is null then null else jsonb_build_object(
              'title', p.song_title, 'artist', p.song_artist, 'artwork_url', p.song_artwork_url,
              'preview_url', p.song_preview_url, 'link_url', p.song_link_url) end,
    'hidden', false);
end;
$$;
revoke execute on function public.profile_about(uuid) from public, anon;
grant execute on function public.profile_about(uuid) to authenticated;

-- Same as 20270202000000_follows.sql, except "private" now comes from private.acts_private: the profile link of an
-- account that counts as private only goes to itself, its friends and accepted followers.
create or replace function public.socials_of(person uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  found public.profile_socials%rowtype;
begin
  if me is null or person is null then
    return null;
  end if;
  select * into found from public.profile_socials s where s.user_id = person;
  if person = me then
    return jsonb_build_object('snapchat', found.snapchat, 'instagram', found.instagram, 'tiktok', found.tiktok,
                              'link', found.link, 'shown', coalesce(found.show_to_friends, true));
  end if;
  if found.user_id is null or private.is_banned(me) or private.is_banned(person)
     or private.is_blocked(me, person) then
    return null;
  end if;
  -- The usernames: friends only, while the switch is on (as before).
  if found.show_to_friends
     and (found.snapchat is not null or found.instagram is not null or found.tiktok is not null)
     and private.live_friends(person, me) then
    return jsonb_build_object('snapchat', found.snapchat, 'instagram', found.instagram, 'tiktok', found.tiktok,
                              'link', found.link, 'shown', true);
  end if;
  -- The link: for everyone logged in, except on an account that counts as private (then friends and accepted
  -- followers only).
  if found.link is not null
     and (not private.acts_private(person)
          or private.are_friends(person, me) or private.follows(me, person)) then
    return jsonb_build_object('snapchat', null, 'instagram', null, 'tiktok', null, 'link', found.link, 'shown', true);
  end if;
  return null;
end;
$$;
revoke execute on function public.socials_of(uuid) from public, anon;
grant execute on function public.socials_of(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. The profile sound (only when 20270211000000_own_sounds.sql has been run)
-- ---------------------------------------------------------------------
do $sounds$
begin
  if to_regprocedure('private.can_read_sound(text)') is null then
    raise notice 'Own sounds are not on this database – the sound part is skipped.';
    return;
  end if;

  -- Same as 20270211000000_own_sounds.sql, except "private" now comes from private.acts_private.
  create or replace function private.can_read_sound(object_name text)
  returns boolean language plpgsql stable security definer set search_path = '' as $fn$
  declare
    me uuid := auth.uid();
    owner_text text := split_part(object_name, '/', 1);
    owner uuid;
  begin
    if me is null then return false; end if;
    if owner_text = me::text then return true; end if;
    if owner_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
    owner := owner_text::uuid;
    if private.is_banned(me) or private.is_banned(owner) or private.is_blocked(owner, me) then return false; end if;
    -- Their profile sound (an account that counts as private: only for friends and followers – the bio's rule).
    if exists (
      select 1 from public.profiles p
       where p.id = owner and p.sound_path = object_name
         and (not private.acts_private(owner) or private.are_friends(owner, me) or private.follows(me, owner))
    ) then
      return true;
    end if;
    -- The sound of a post you may see.
    return private.can_see_posts(owner) and exists (
      select 1 from public.posts p
       where p.user_id = owner and p.sound_path = object_name and private.in_audience(p.user_id, p.audience)
    );
  end;
  $fn$;
  revoke all on function private.can_read_sound(text) from public, anon, authenticated;
  grant execute on function private.can_read_sound(text) to authenticated;
end;
$sounds$;

commit;
