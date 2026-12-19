-- =====================================================================
-- One link on your profile (the owner, 8 Dec 2026: "so maybe somebody wants to promote something in their bio").
-- Safe to run more than once.
-- If you run this file again, run 20270215000000_teens_always_private.sql and then 20270216000000_teens_private_by_default.sql
-- right after it (they put back the private-account rule: under 18 starts private, no birthday = private).
--
-- Next to your Snapchat / Instagram / TikTok you can now add ONE web link (your shop, your music, your
-- YouTube…). It is kept next to the social links (public.profile_socials, one more column), and the server decides
-- who gets it, so a link is never sent to a phone that shouldn't have it.
--
-- Who gets to see someone's link: it is PUBLIC, like the bio (the owner: "the link is not friends only, it's a
-- public link if it's put in the bio"):
-- * anyone logged in who can open the profile – friends or not;
-- * NOT anyone blocked (either way), not a banned account (theirs or yours), not anyone logged out.
-- * "Show my socials to friends" (Settings) is only about the Snapchat / Instagram / TikTok names: it doesn't hide
--   the link. To take the link off, empty the Link box in Edit profile.
-- The Snapchat / Instagram / TikTok names keep their own rules exactly as before (friends only, the switch, the
-- under-18 rule).
--
-- What counts as a good link (the app checks the very same rules in src/lib/profileLink.ts – change both together):
-- * it starts with https:// – "mysite.com" or "http://mysite.com" is saved as "https://mysite.com";
-- * 200 characters at the most, plain keyboard characters only (no spaces, no hidden characters);
-- * a real web address with a dot in it: no number addresses (like 1.2.3.4), no "localhost", no
--   "name:password@", no port numbers;
-- * no slurs or swear words (the same filter as the social usernames).
-- Anything else gets a plain "That link doesn't look right".
--
-- * Saving goes through public.save_my_link (it tidies and checks the link; an empty one takes it off). The app
--   can't write the table directly. Banned accounts can't save one.
-- * public.socials_of now also sends "link" – to anyone allowed (above). The usernames still only go to friends:
--   to anyone else the answer has the link and empty usernames.
-- * public.save_my_socials is NOT changed: saving your usernames never touches your link.
-- * The App Store app from before the update keeps working: it ignores the new "link" and never asks for it.
-- * Running 20270122000000_profile_socials.sql again puts back the old socials_of without "link" (nothing breaks,
--   links just stop showing). Then run this file again.
--
-- Emergency off switch (SQL Editor): links stop showing to anyone and can't be saved; social links keep working.
--   revoke execute on function public.save_my_link(text, uuid) from authenticated;
--   then run 20270122000000_profile_socials.sql again.
-- (Running this file again brings links back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

alter table public.profile_socials add column if not exists link text;
alter table public.profile_socials drop constraint if exists profile_socials_link_format;
alter table public.profile_socials add constraint profile_socials_link_format
  check (link is null or (char_length(link) <= 200 and left(link, 8) = 'https://'));

-- A-Z become a-z, and nothing else changes (so the app and the server tidy the same way on every phone).
create or replace function private.link_ascii_lower(value text)
returns text language sql immutable set search_path = '' as $$
  select translate(value, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');
$$;
revoke all on function private.link_ascii_lower(text) from public, anon, authenticated;

-- Tidies a link the way the app does: spaces around it go; "http://" or nothing in front becomes "https://"; the
-- web address part (before the first / ? or #) is made lowercase. Nothing left = no link (null).
-- Something with another kind of start (like "ftp:" or "javascript:") is left as it is, so the check says no.
create or replace function private.tidy_link(value text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  -- Spaces, tabs, new lines, the no-break space, the zero-width space and the byte order mark.
  around text := ' ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(160) || chr(8203) || chr(65279);
  v text := btrim(coalesce(value, ''), around);
  rest text;
  host text;
begin
  if v = '' then
    return null;
  end if;
  if private.link_ascii_lower(left(v, 8)) = 'https://' then
    v := 'https://' || substr(v, 9);
  elsif private.link_ascii_lower(left(v, 7)) = 'http://' then
    v := 'https://' || substr(v, 8);
  elsif v !~ '^[A-Za-z][A-Za-z0-9+.-]*:' then
    v := 'https://' || v;
  else
    return v;
  end if;
  rest := substr(v, 9);
  host := coalesce(substring(rest from '^[^/?#]*'), '');
  return 'https://' || private.link_ascii_lower(host) || substr(rest, char_length(host) + 1);
end;
$$;
revoke all on function private.tidy_link(text) from public, anon, authenticated;

-- Why a (tidied) link can't be saved, or null when it is fine.
create or replace function private.link_problem(value text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  rest text;
  host text;
begin
  if value is null then
    return null;
  end if;
  -- Plain keyboard characters only (! to ~): no spaces, no hidden characters, no backslash (chr 92).
  if value !~ '^[!-~]+$' or position(chr(92) in value) > 0 or char_length(value) <> octet_length(value) then
    return 'That link doesn''t look right. Try something like yoursite.com';
  end if;
  if char_length(value) > 200 then
    return 'That link is too long – 200 characters at the most.';
  end if;
  if left(value, 8) <> 'https://' then
    return 'That link doesn''t look right. Try something like yoursite.com';
  end if;
  rest := substr(value, 9);
  host := coalesce(substring(rest from '^[^/?#]*'), '');
  -- A real web address: parts of letters, numbers and dashes with dots between them, ending in letters (so not
  -- 1.2.3.4). No "name:password@", no port number, not "localhost".
  if host !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]([a-z0-9-]{0,61}[a-z0-9])$'
     or host ~ '(^|[.])(localhost|local)$' then
    return 'That link doesn''t look right. Try something like yoursite.com';
  end if;
  if private.blocked_word(value, 'name') is not null then
    return private.word_filter_message('name');
  end if;
  return null;
end;
$$;
revoke all on function private.link_problem(text) from public, anon, authenticated;

-- Saves the link on your profile (an empty one takes it off). Gives back what was saved: { "link": …, "shown": … }.
-- expected_user_id: the account the screen belongs to (a phone that just switched accounts changes nothing).
create or replace function public.save_my_link(link text, expected_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  tidy text := private.tidy_link(save_my_link.link);
  problem text;
  saved public.profile_socials%rowtype;
begin
  if me is null then
    raise exception 'Please log in again';
  end if;
  if expected_user_id is null or me is distinct from expected_user_id then
    raise exception 'Your login has changed - please try again';
  end if;
  if private.is_banned(me) then
    raise exception 'Please log in again';
  end if;
  problem := private.link_problem(tidy);
  if problem is not null then
    raise exception '%', problem;
  end if;
  insert into public.profile_socials as s (user_id, link)
  values (me, tidy)
  on conflict (user_id) do update set link = excluded.link, updated_at = now()
  returning * into saved;
  return jsonb_build_object('link', saved.link, 'shown', saved.show_to_friends);
end;
$$;
revoke execute on function public.save_my_link(text, uuid) from public, anon;
grant execute on function public.save_my_link(text, uuid) to authenticated;

-- Someone's social links and link, if you may see them:
--   { "snapchat": …, "instagram": …, "tiktok": …, "link": …, "shown": true|false }.
-- Your own: always (with "shown" saying how your switch is set).
-- Someone else's usernames: the same as in 20270122000000_profile_socials.sql (only as their friend, only while
-- their switch is on). Their link: to anyone logged in, except blocked (either way) or banned.
-- Nothing at all for you to see = null.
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
  -- The link: public.
  if found.link is not null then
    return jsonb_build_object('snapchat', null, 'instagram', null, 'tiktok', null, 'link', found.link, 'shown', true);
  end if;
  return null;
end;
$$;
revoke execute on function public.socials_of(uuid) from public, anon;
grant execute on function public.socials_of(uuid) to authenticated;

commit;
