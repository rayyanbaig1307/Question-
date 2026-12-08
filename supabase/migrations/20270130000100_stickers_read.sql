-- =====================================================================
-- Stickers 🌟 count as read when you open the chat (8 Dec 2026). Safe to run more than once.
--
-- Why: opening a chat marks texts, voice notes, dares and story reactions as read (public.mark_chat_read), but not
-- stickers: a sticker stayed "new" for good. The Chat tab kept its number at 1, and with the new Chat list (only
-- people you messaged, plus a NEW part for unread things from anyone else) a friend you never wrote to who sent
-- one sticker would have stayed under NEW forever.
--
-- * The same function as 20261130000000_custom_dares.sql, with 'sticker' added. Peeks are still only opened by
--   tapping them, one by one.
-- * Only your own messages: the ones sent TO you by that friend.
-- * The App Store app already calls this function when you open a chat, so it is fixed too.
-- To undo: run the mark_chat_read part of 20261130000000_custom_dares.sql again.
-- =====================================================================
begin;
set local lock_timeout = '15s';

create or replace function public.mark_chat_read(friend uuid)
returns void language sql security definer set search_path = '' as $$
  update public.messages
     set opened_at = now()
   where sender_id = friend and recipient_id = auth.uid()
     and kind in ('text', 'screenshot', 'voice', 'reaction', 'dare', 'sticker') and opened_at is null;
$$;
revoke execute on function public.mark_chat_read(uuid) from public, anon;
grant execute on function public.mark_chat_read(uuid) to authenticated;

commit;
