-- =====================================================================
-- Social links on your profile: Snapchat, Instagram, TikTok (the owner, 6 Dec 2026). Safe to run more than once.
--
-- You can add your usernames for other apps to your profile. Your FRIENDS see them as little buttons under your
-- bio. Nobody else does – and that is decided here, on the server, so a username is never sent to a phone that
-- shouldn't have it.
--
-- Who gets to see someone's social links:
-- * the person themselves, always;
-- * their accepted friends – and only while "Show my socials to friends" is on (Settings; on unless switched off);
-- * NOT strangers, not people with a friend request still waiting, not anyone blocked (either way), not a banned
--   account;
-- * if the owner is under 18: also not a "friend" who added them in one tap before friend requests needed the
--   teen's OK and whom the teen never said yes to (private.live_friends – the same rule as lives, Down now and
--   birthdays). So an adult can only ever see a teen's links if the teen accepted them as a friend.
--
-- Why a table of its own: every logged-in person can read every row of public.profiles (that is how names and
-- pictures show everywhere), so the usernames can't be columns there. In this table a person can only read their
-- OWN row. Friends ask public.socials_of(person), which checks the rules above before it answers.
--
-- * Saving goes through public.save_my_socials (it tidies and checks the usernames) and public.set_socials_shown
--   (the switch). The app can't write the table directly.
-- * A username is 1–30 letters, numbers, dots, underscores or dashes – no "@", no link – and may not hold a slur
--   or swear word (the same filter as @usernames on Peekaboo).
-- * Deleting your account deletes your row.
-- * The App Store app from before the update keeps working: it simply doesn't ask.
-- * It only uses things that are live (private.live_friends, is_banned, blocked_word, word_filter_message).
--
-- Emergency off switch (SQL Editor): nobody sees anyone else's social links any more (their own stay).
--   revoke execute on function public.socials_of(uuid) from authenticated;
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

create table if not exists public.profile_socials (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  snapchat text,
  instagram text,
  tiktok text,
  -- "Show my socials to friends" (Settings). Off hides them from everyone but you.
  show_to_friends boolean not null default true,
  updated_at timestamptz not null default now(),
  constraint profile_socials_snapchat_format check (snapchat is null or snapchat ~ '^[A-Za-z0-9._-]{1,30}$'),
  constraint profile_socials_instagram_format check (instagram is null or instagram ~ '^[A-Za-z0-9._-]{1,30}$'),
  constraint profile_socials_tiktok_format check (tiktok is null or tiktok ~ '^[A-Za-z0-9._-]{1,30}$')
);
alter table public.profile_socials enable row level security;
revoke all on table public.profile_socials from public, anon, authenticated;
-- You can read your own row. Nobody can read anyone else's (friends ask public.socials_of instead), and nobody can
-- write the table directly.
grant select on table public.profile_socials to authenticated;
drop policy if exists "You can see your own social links" on public.profile_socials;
create policy "You can see your own social links" on public.profile_socials for select to authenticated
  using (user_id = (select auth.uid()));

-- Tidies one username the way the app does: spaces and a leading "@" go; nothing left = none.
create or replace function private.tidy_social(value text)
returns text language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(btrim(coalesce(value, '')), '^@+', ''), '');
$$;
revoke all on function private.tidy_social(text) from public, anon, authenticated;

-- Saves your social usernames (an empty one takes that app off your profile). Gives back what was saved.
-- expected_user_id: the account the screen belongs to (a phone that just switched accounts changes nothing).
create or replace function public.save_my_socials(snapchat text, instagram text, tiktok text, expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  snap text := private.tidy_social(snapchat);
  insta text := private.tidy_social(instagram);
  tik text := private.tidy_social(tiktok);
  one text;
  saved public.profile_socials%rowtype;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  foreach one in array array[snap, insta, tik] loop
    continue when one is null;
    if one !~ '^[A-Za-z0-9._-]{1,30}$' then
      raise exception 'A username can only have letters, numbers, dots, underscores and dashes (up to 30)';
    end if;
    if private.blocked_word(one, 'name') is not null then
      raise exception '%', private.word_filter_message('name');
    end if;
  end loop;
  insert into public.profile_socials as s (user_id, snapchat, instagram, tiktok)
  values (me, snap, insta, tik)
  on conflict (user_id) do update
    set snapchat = excluded.snapchat, instagram = excluded.instagram, tiktok = excluded.tiktok, updated_at = now()
  returning * into saved;
  return jsonb_build_object('snapchat', saved.snapchat, 'instagram', saved.instagram, 'tiktok', saved.tiktok,
                            'shown', saved.show_to_friends);
end;
$$;
revoke execute on function public.save_my_socials(text, text, text, uuid) from public, anon;
grant execute on function public.save_my_socials(text, text, text, uuid) to authenticated;

-- The switch "Show my socials to friends". Gives back how it is set now.
create or replace function public.set_socials_shown(shown boolean, expected_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if shown is null then
    raise exception 'Say on or off';
  end if;
  insert into public.profile_socials as s (user_id, show_to_friends)
  values (me, shown)
  on conflict (user_id) do update set show_to_friends = excluded.show_to_friends, updated_at = now();
  return shown;
end;
$$;
revoke execute on function public.set_socials_shown(boolean, uuid) from public, anon;
grant execute on function public.set_socials_shown(boolean, uuid) to authenticated;

-- Someone's social links, if you may see them: { "snapchat": …, "instagram": …, "tiktok": …, "shown": true|false }.
-- Your own: always (with "shown" saying how your switch is set). Someone else's: only as their friend, and only
-- while their switch is on. Anyone else gets nothing at all (null) – not even whether there are any.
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
                              'shown', coalesce(found.show_to_friends, true));
  end if;
  if found.user_id is null or not found.show_to_friends
     or (found.snapchat is null and found.instagram is null and found.tiktok is null) then
    return null;
  end if;
  if private.is_banned(me) or private.is_banned(person) or not private.live_friends(person, me) then
    return null;
  end if;
  return jsonb_build_object('snapchat', found.snapchat, 'instagram', found.instagram, 'tiktok', found.tiktok,
                            'shown', true);
end;
$$;
revoke execute on function public.socials_of(uuid) from public, anon;
grant execute on function public.socials_of(uuid) to authenticated;

commit;
