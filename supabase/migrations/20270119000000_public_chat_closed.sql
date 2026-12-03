-- =====================================================================
-- The public chat (18+) is closed (the owner, 3 Dec 2026: "remove and delete the public chat 18+").
-- Safe to run more than once.
--
-- The app update takes the public chat out of the app. This file closes it on the SERVER too, so a phone that
-- hasn't got the update yet can't use it either:
-- * Nobody is "in the room" any more. Every rule of the public chat asks private.in_public_chat (see
--   20261225000000_public_chat.sql and 20270102000000_public_chat_text.sql), so with that answering "no":
--   nobody can see its photos or messages, post in it, open one of its photo files, or report something in it.
-- * public.public_chat_status() answers 'closed' for everyone. Older app versions only show the "Public chat · 18+"
--   row for 'ok' or 'no_birthday', so the row disappears there by itself.
--
-- What this file does NOT do:
-- * It deletes nothing. The photos, messages and their files that were posted before are still stored, shown to
--   nobody. Deleting them for good is a separate step the owner has to say yes to.
-- * Copies kept for reports are untouched (they are evidence, and are tidied away on their own date by the daily
--   job peekaboo-public-chat-tidy, which keeps running).
-- * Nothing else that goes by age changes: hit ups, lives and the friend map still use private.age_group.
--
-- To open the room again (SQL Editor): run 20261225000000_public_chat.sql and 20270102000000_public_chat_text.sql
-- again (both are safe to run again) – and bring the screens back in the app.
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- Is this person allowed in the room? Nobody is: the room is closed.
create or replace function private.in_public_chat(person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select false;
$$;
revoke all on function private.in_public_chat(uuid) from public, anon;
grant execute on function private.in_public_chat(uuid) to authenticated;

-- What the app asks before it shows the room. 'closed' for everyone (an app from before this update treats any
-- answer it doesn't know as "no public chat here" and hides the row).
create or replace function public.public_chat_status()
returns text language sql stable security definer set search_path = '' as $$
  select 'closed'::text;
$$;
revoke all on function public.public_chat_status() from public, anon;
grant execute on function public.public_chat_status() to authenticated;

commit;
