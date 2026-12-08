-- =====================================================================
-- Who you have messaged 💬 (the owner, 8 Dec 2026). Safe to run more than once.
--
-- Why: the Chat tab used to list EVERY friend (the owner has 140, most of them saying "Tap to chat"). The owner:
-- "I should only have people in my DMs who I have messaged". So the Chat tab now lists only friends YOU have sent
-- something to. The app can only load your newest 500 messages, so someone you last messaged long ago would drop
-- off the list. public.my_chat_partners(expected_user_id) gives the full answer: the ids of everyone you have ever
-- sent a message to.
--
-- How it works:
-- * It runs as YOU (security invoker), so the normal rules on public.messages decide what it can read: only
--   messages you sent or got, and never one you deleted "for me". It then keeps only the ones YOU sent.
-- * Peeks, photos, voice notes, stickers, dares and story reactions are all rows in public.messages, so they all
--   count as "you sent them something". Screenshot notices don't count: the app sends those by itself.
-- * A message you unsent (deleted for everyone) is gone, so it no longer counts. A message you deleted "for me", and
--   a chat you cleared ("Clear chat"), are hidden from you, so they don't count either: after you clear a chat with
--   someone you never write to again, they leave your Chat tab (the same as the app works out from your newest
--   messages). Their messages are not touched – they still have the chat.
-- * expected_user_id: the account the screen belongs to. Any other id (a phone that just switched accounts, or
--   someone asking about another person) gets an empty answer, never anyone else's list.
--
-- * Nothing is saved: no new table. It only reads.
-- * The App Store app from before this update keeps working: it doesn't ask for this, and still lists every friend.
-- * An app update that arrives before this file is run falls back to your newest 500 messages.
--
-- Emergency off switch (SQL Editor): the app then works out the list from your newest 500 messages only.
--   revoke execute on function public.my_chat_partners(uuid) from authenticated;
-- (Running this file again brings it back.)
-- =====================================================================
begin;
set local lock_timeout = '15s';

-- The people you have sent a message to, each once: [{ "partner_id": "…" }, …].
create or replace function public.my_chat_partners(expected_user_id uuid)
returns table (partner_id uuid)
language sql stable security invoker set search_path = '' as $$
  select distinct m.recipient_id
    from public.messages m
   where expected_user_id is not null
     and expected_user_id = (select auth.uid())
     and m.sender_id = expected_user_id
     and m.kind <> 'screenshot';
$$;

revoke execute on function public.my_chat_partners(uuid) from public, anon;
grant execute on function public.my_chat_partners(uuid) to authenticated;

commit;
