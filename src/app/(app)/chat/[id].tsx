import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatBackground, ChatInkProvider, chatInk, useChatInk } from '@/components/chat/ChatBackground';
import { ChatBackgroundPicker } from '@/components/chat/ChatBackgroundPicker';
import { ChatSticker } from '@/components/chat/ChatSticker';
import { PendingBubble } from '@/components/chat/PendingBubble';
import { StickerPicker } from '@/components/editor/StickerPicker';
import { RollButton } from '@/components/chat/RollButton';
import { DareComposer } from '@/components/DareComposer';
import { MessageActions, ReactionChips, ReplyQuote, type MessageAction } from '@/components/MessageActions';
import { EmptyState } from '@/components/EmptyState';
import { IconButton } from '@/components/IconButton';
import { PeekASaveCard } from '@/components/PeekASaveCard';
import { useOverlays } from '@/components/Overlays';
import { PlusStar } from '@/components/PlusStar';
import { MicButton, VoiceBubble, type Recording } from '@/components/VoiceNote';
import { RoundIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { KeyboardSafeView } from '@/components/KeyboardSafeView';
import { StoryAvatar } from '@/components/StoryAvatar';
import { SwipeToReply, replyActionProps } from '@/components/SwipeToReply';
import { useMe } from '@/lib/auth';
import { friendChatKey, useChatBackground } from '@/lib/chatBackgrounds';
import {
  cachedConversation,
  canReplay,
  canSave,
  claimChatDare,
  cleanUpOpenedSnaps,
  confirmChatDare,
  deleteMessage,
  fetchConversation,
  fetchDareStreak,
  hideMessage,
  isChatPhoto,
  markChatRead,
  openSnap,
  type Message,
  rememberConversation,
  searchConversation,
  setSnapSaved,
  shownInChatPath,
  subscribeToChat,
} from '@/lib/chat';
import { canSendSticker, isKnownSticker, stickerText, wordStickerId } from '@/lib/chatStickers';
import { copyableText, copyText } from '@/lib/copyText';
import { friendlyError } from '@/lib/errors';
import { useMediaUrl, useMediaUrls } from '@/lib/media';
import { milestoneWords, onPeekMilestone, refreshPeekStreaks, streakLabel, streakSpoken, usePeekStreaks } from '@/lib/peekStreaks';
import { ackSent, discard, getVisibleScope, inScope, onOutboxDone, retry, sendLater, setVisibleScope, useOutbox, type Job } from '@/lib/outbox';
import { fetchRelation } from '@/lib/friends';
import { useFriendsOnline } from '@/lib/online';
import { HAPPY_BIRTHDAY_TEXT, SAY_HAPPY_BIRTHDAY, useFriendsBirthdays } from '@/lib/birthdays';
import { fetchPeekASaves, type BrokenStreak, type PlusAllowances } from '@/lib/plusExtras';
import { usePlus } from '@/lib/plus';
import { fetchProfile } from '@/lib/profiles';
import { useScreenshotNotice } from '@/lib/screenshots';
import { fetchReactions, subscribeToReactions, toggleReaction, type Reaction } from '@/lib/reactions';
import { timeAgo } from '@/lib/time';
import { useTyping } from '@/lib/typing';
import { Audio } from '@/lib/voice';
import type { Profile } from '@/lib/types';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { useOpenChat } from '@/lib/notifications';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

// Two taps on a message this close together are a double tap (it gets a ❤️).
const DOUBLE_TAP_MS = 250;
const HEART = '❤️';

// A 1-on-1 chat with a friend. New messages pop in live.
export default function ChatScreen() {
  // `say: 'birthday'` (from "🎉 Say hi" in "Birthdays today" on the Chat page) types "Happy birthday! 🎂" in the box
  // for you.
  const { id: friendId, say } = useLocalSearchParams<{ id: string; say?: string }>();
  // While this chat is open, its own new messages don't also pop up as a notification banner.
  useOpenChat(`friend:${friendId}`);
  const { userId } = useMe();
  const { showToast, showOptions } = useOverlays();
  const { report } = useSafetyActions();
  // Your moving background for this chat (Peekaboo+ ⭐). Only you see it.
  const background = useChatBackground(friendChatKey(friendId));
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const ink = chatInk(background.shown);

  const [friend, setFriend] = useState<Profile | null>(null);
  const [areFriends, setAreFriends] = useState(true);
  // ⚡ Opening a chat again shows its last messages at once (remembered while the app is open), then checks for new ones.
  const [messages, setMessages] = useState<Message[] | null>(() => cachedConversation(userId, friendId));
  // What's on screen, remembered for next time (with a message you just sent, deleted or hid).
  const shownIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    shownIds.current = new Set((messages ?? []).map((m) => m.id));
    if (messages) rememberConversation(userId, friendId, messages);
  }, [messages, userId, friendId]);
  // Your dare streak with this friend 🔥 (dares you two completed in a row).
  const [streak, setStreak] = useState(0);
  // 🙈 Your dare streak with this friend just broke (less than 24 hours ago): Peek-a-Save can bring it back.
  const [brokenStreak, setBrokenStreak] = useState<{ streak: BrokenStreak; allowances: PlusAllowances } | null>(null);
  const [savesChecked, setSavesChecked] = useState(0);
  // Reactions on the messages, the message you're holding (its menu), and the message you're replying to.
  const [reactions, setReactions] = useState<Map<string, Reaction[]>>(new Map());
  const [menuFor, setMenuFor] = useState<{ message: Message; actions: MessageAction[] } | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  // 🔎 Search: the box is open while `search` isn't null.
  const [search, setSearch] = useState<string | null>(null);
  const [results, setResults] = useState<{ query: string; list: Message[] } | null>(null);
  const searchRequest = useRef(0);
  // The last tap on a message (a second one soon after, on the same message, is a double tap: ❤️).
  const lastTap = useRef<{ id: string; at: number } | null>(null);
  const listRef = useRef<FlatList<Message>>(null);
  // The message box (swiping a message to reply puts the keyboard up in it).
  const inputRef = useRef<TextInputInstance>(null);
  const [text, setText] = useState('');
  const draft = useRef('');
  const cleanedUp = useRef(false);
  // 📤 What you sent to this friend that isn't in yet (lib/outbox.ts): shown at once as "Sending…" bubbles.
  const scope = `friend:${friendId}` as const;
  const outbox = useOutbox(userId, scope);
  const insets = useSafeAreaInsets();
  const { friendTyping, onTextChange, clearFriendTyping } = useTyping(userId, friendId, areFriends);
  // Screenshot this chat → your friend sees a notice. (Only while you're looking at it, not a peek on top of it.)
  const focused = useIsFocused();
  useScreenshotNotice(userId, friendId, 'chat', focused && areFriends);
  // See who's online 🟢: "Online now", or how long ago they were on ("Active 5m ago", "Active 3h ago", "Active 1d
  // ago", up to 2 days) under their name (friends only; asked while this chat is on screen, and every minute then).
  // Nothing at all until the server has it. Only this friend's words draw the chat again as they count up.
  const presence = useFriendsOnline(userId, focused && areFriends, { only: friendId, draw: focused }).get(friendId) ?? null;
  // Friends' birthdays 🎂: a 🎂 next to their name on their birthday (only if they said friends may know).
  const birthday = useFriendsBirthdays(userId, focused && areFriends).has(friendId) && areFriends;
  // "🎉 Say hi": typed in the box once when the chat opens (only if the box is empty). Not sent – you
  // still tap send.
  const typedBirthday = useRef(false);
  useEffect(() => {
    if (say !== SAY_HAPPY_BIRTHDAY || typedBirthday.current || draft.current.trim()) return;
    typedBirthday.current = true;
    draft.current = HAPPY_BIRTHDAY_TEXT;
    setText(HAPPY_BIRTHDAY_TEXT);
  }, [say]);

  const loadMessages = useCallback(async () => {
    try {
      const list = await fetchConversation(userId, friendId);
      setMessages(list);
      fetchReactions(
        list.map((m) => m.id),
        false,
      )
        .then(setReactions)
        .catch(() => {});
      fetchDareStreak(friendId)
        .then(setStreak)
        .catch(() => {});
      // Their message just arrived, so they're not typing any more.
      if (list[0]?.sender_id === friendId) clearFriendTyping();
      // Opening the chat means you've read their messages.
      if (list.some((m) => m.sender_id === friendId && m.kind !== 'snap' && !m.opened_at)) {
        markChatRead(friendId).catch(() => {});
      }
      if (!cleanedUp.current) {
        cleanedUp.current = true;
        cleanUpOpenedSnaps(userId, list);
      }
    } catch (error) {
      console.warn('Could not load chat', error);
      setMessages((current) => current ?? []);
    }
  }, [friendId, userId, clearFriendTyping]);

  useFocusEffect(
    useCallback(() => {
      loadMessages();
      fetchProfile(friendId).then(setFriend).catch(() => {});
      fetchRelation(userId, friendId)
        .then((relation) => setAreFriends(relation.kind === 'friends'))
        .catch(() => {});
      // Only this chat's messages reload it (not a message in one of your other chats).
      const stopMessages = subscribeToChat(userId, friendId, (id) => shownIds.current.has(id), loadMessages);
      const stopReactions = subscribeToReactions(false, loadMessages);
      // While this chat is on screen, its sends show here as bubbles (not in the banner at the top). Sends that
      // finished while it wasn't on screen are in the messages that just loaded.
      setVisibleScope(`friend:${friendId}`);
      return () => {
        stopMessages();
        stopReactions();
        // Only if another screen hasn't taken over already.
        if (getVisibleScope() === `friend:${friendId}`) setVisibleScope(null);
      };
    }, [friendId, userId, loadMessages]),
  );

  // A send that's in: its real message takes the bubble's place (no reload needed).
  useEffect(
    () =>
      onOutboxDone((job) => {
        if (job.state !== 'sent' || job.owner !== userId || !inScope(job, `friend:${friendId}`)) return;
        const rows = ((job.rows ?? []) as Message[]).filter(
          (row) => row && typeof row.id === 'string' && row.recipient_id === friendId,
        );
        if (rows.length > 0) {
          setMessages((current) => {
            if (current === null) return current;
            const fresh = new Set(rows.map((row) => row.id));
            return [...rows, ...current.filter((m) => !fresh.has(m.id))].sort((a, b) => b.created_at.localeCompare(a.created_at));
          });
        }
        ackSent(job.key);
      }),
    [friendId, userId],
  );

  // Sends what's in the box. The box empties at once and the message shows as "Sending…" (lib/outbox.ts sends it in
  // the background, in the order you tapped). A double tap finds the box empty, so it's sent once.
  function send() {
    const body = draft.current.trim();
    // Private chats between friends aren't filtered: people can say whatever they want here (the owner's
    // choice). Report and Block still work on every message.
    if (!body) return;
    sendLater(userId, scope, { kind: 'text', friendId, body, replyTo: replyTo?.id ?? null });
    draft.current = '';
    setText('');
    onTextChange('');
    setReplyTo(null);
  }

  // Their dare: open the camera – the peek you send is the proof, and the dare counts as done for you.
  function doDare(dare: Message) {
    router.push({ pathname: '/camera', params: { to: friendId, chatDare: dare.id } });
  }
  // Their dare, done some other way (e.g. "say hi" in the chat): tell them you did it.
  async function claimDare(dare: Message) {
    try {
      await claimChatDare(dare.id);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(`Sent! Now ${name || 'they'} confirms it 🎯`);
      loadMessages();
    } catch (error) {
      Alert.alert('Oops', friendlyError(error));
    }
  }
  // Your dare: they say they did it – does it count?
  async function confirmDare(dare: Message, ok: boolean) {
    try {
      const newStreak = await confirmChatDare(dare.id, ok);
      Haptics.notificationAsync(ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
      if (ok) {
        setStreak(newStreak);
        showToast(newStreak > 1 ? `Dare completed ✅ 🔥 ${newStreak} dare streak!` : 'Dare completed ✅');
      } else {
        showToast("Told them it doesn't count ❌");
      }
      loadMessages();
    } catch (error) {
      Alert.alert('Oops', friendlyError(error));
    }
  }

  // Your own dare for this friend, sent as a dare card (private, so not word-filtered like the chat).
  const [dareOpen, setDareOpen] = useState(false);
  async function sendMyDare(dare: string): Promise<boolean> {
    sendLater(userId, scope, { kind: 'dare', friendId, body: dare.trim() });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    return true;
  }

  // 🏷️ Stickers. Peekaboo+ ones are locked in the picker without Peekaboo+ (and the server says no too).
  const plus = usePlus();
  // Peek streak ⚡: "⚡ 12" next to their name when you two have swapped peeks every day ("😴 12" on the last-chance
  // day). Nothing until the server has it. A peek that was just sent or just arrived asks the server again, so the
  // number is right straight away.
  const peekStreak = usePeekStreaks(userId, focused && areFriends).get(friendId) ?? null;
  const newestPeek = useMemo(() => (messages ?? []).find((m) => m.kind === 'snap')?.id ?? null, [messages]);
  useEffect(() => {
    if (newestPeek && areFriends) void refreshPeekStreaks(userId, true);
  }, [newestPeek, areFriends, userId]);
  // It just reached 7, 30, 100… days: a little "well done".
  useEffect(() => {
    if (!focused) return;
    return onPeekMilestone((who, days) => {
      if (who === friendId) showToast(milestoneWords(days, friend?.display_name || friend?.username || 'your friend'));
    });
  }, [focused, friendId, friend, showToast]);
  // 🖼️ Pictures that stay in the chat (photos from the camera roll, and peeks saved in the chat) are shown right in
  // the chat – not as a "tap to view" pill. Their links are fetched here, all in one go.
  const shownPaths = useMemo(() => (messages ?? []).map(shownInChatPath).filter((path): path is string => !!path), [messages]);
  const photoUrls = useMediaUrls(shownPaths);
  const [stickersOpen, setStickersOpen] = useState(false);
  function sendStickerMessage(sticker: string) {
    setStickersOpen(false);
    if (!canSendSticker(sticker, plus)) {
      router.push('/plus');
      return;
    }
    sendLater(userId, scope, { kind: 'sticker', friendId, sticker, body: stickerText(sticker), replyTo: replyTo?.id ?? null });
    Haptics.selectionAsync();
    setReplyTo(null);
  }
  // An emoji from the sticker picker goes as a normal chat message.
  function sendEmoji(emoji: string) {
    setStickersOpen(false);
    sendLater(userId, scope, { kind: 'text', friendId, body: emoji, replyTo: replyTo?.id ?? null });
    setReplyTo(null);
  }

  function sendVoiceNote(recording: Recording) {
    sendLater(userId, scope, {
      kind: 'voice',
      friendId,
      uri: recording.uri,
      durationMs: recording.durationMs,
      waveform: recording.waveform,
    });
  }

  // A bubble that couldn't be sent: try again, or delete it. (Texts can also go back in the box to change them.)
  function pendingMenu(job: Job) {
    const words = job.what.kind === 'text' || job.what.kind === 'dare' ? job.what.body : null;
    const canTry = !(job.restored && job.final);
    showOptions({
      title: job.error ?? "Couldn't send",
      options: [
        ...(canTry ? [{ label: 'Try again', onPress: () => retry(job.key) }] : []),
        ...(words && job.what.kind === 'text'
          ? [
              {
                label: 'Change it',
                onPress: () => {
                  draft.current = words;
                  setText(words);
                  void discard(job.key);
                },
              },
            ]
          : []),
        { label: 'Delete', destructive: true, onPress: () => void discard(job.key) },
      ],
    });
  }

  // Save a peek in the chat (or unsave it). Either of you can.
  async function toggleSaved(message: Message, save: boolean) {
    try {
      if (!(await setSnapSaved(message.id, save))) {
        Alert.alert("Can't save this one", 'Peeks can only be saved up to a day after they were opened.');
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(save ? 'Saved in chat 📌' : 'Unsaved – it will disappear');
      const savedAt = save ? new Date().toISOString() : null;
      setMessages(
        (current) =>
          current?.map((m) => (m.id === message.id ? { ...m, saved_at: savedAt, saved_by: save ? userId : null } : m)) ??
          null,
      );
    } catch (error) {
      Alert.alert('Something went wrong', friendlyError(error));
    }
  }

  // Which messages can be replied to: the ones that have a hold menu (it has "↩ Reply"). Not screenshot notices, and
  // theirs only once we know who they are. Swiping a message to the right uses the same rule.
  function canReply(message: Message) {
    return message.kind !== 'screenshot' && (message.sender_id === userId || friend !== null);
  }

  // Swipe a message to the right (or "Reply" for screen readers): the same as "↩ Reply" in the hold menu, and the
  // keyboard comes up so you can type your answer straight away.
  function replyBySwipe(message: Message) {
    if (!canReply(message)) return;
    setReplyTo(message);
    inputRef.current?.focus();
  }

  // Press and hold a message: save/unsave a peek, unsend your own, or report theirs.
  function openMenu(message: Message) {
    // Screenshot notices can't be unsent or reported (and have no menu).
    if (!canReply(message)) return;
    // A photo picked from Photos is kept for good: no Unsave (that would make it disappear).
    const saveOptions =
      message.kind !== 'snap' || isChatPhoto(message)
        ? []
        : message.saved_at
          ? [{ label: 'Unsave', onPress: () => toggleSaved(message, false) }]
          : canSave(message)
            ? [{ label: 'Save in chat 📌', onPress: () => toggleSaved(message, true) }]
            : [];
    const deleteForMe = {
      label: 'Delete for me',
      onPress: async () => {
        try {
          await hideMessage(message.id);
          setMessages((current) => current?.filter((m) => m.id !== message.id) ?? null);
          showToast(`Deleted for you – ${name || 'they'} still ${message.sender_id === userId ? 'has' : 'have'} it`);
        } catch (error) {
          Alert.alert('Could not delete', friendlyError(error));
        }
      },
    };
    const reply = { label: '↩ Reply', onPress: () => setReplyTo(message) };
    // 📋 Copy the words of a message (texts and dares), to paste somewhere else.
    const words = copyableText(message);
    const copy = words
      ? [{ label: '📋 Copy', onPress: async () => ((await copyText(words)) === 'copied' ? showToast('Copied') : undefined) }]
      : [];
    if (message.sender_id === userId) {
      setMenuFor({
        message,
        actions: [
          reply,
          ...copy,
          ...saveOptions,
          deleteForMe,
          {
            label: 'Delete for everyone',
            destructive: true,
            onPress: async () => {
              try {
                await deleteMessage(message);
                setMessages((current) => current?.filter((m) => m.id !== message.id) ?? null);
                showToast('Deleted for everyone');
              } catch (error) {
                Alert.alert('Could not delete', friendlyError(error));
              }
            },
          },
        ],
      });
    } else if (friend) {
      setMenuFor({
        message,
        actions: [
          reply,
          ...copy,
          ...saveOptions,
          deleteForMe,
          {
            label: 'Report message',
            onPress: () => report({ user: friend, contentType: 'message', contentId: message.id }),
          },
        ],
      });
    }
  }

  // Reactions show at once. If the server says no, it's taken back with a toast.
  // ❤️ Double-tap a message to heart it (like Instagram). Once it has your heart, ONE tap takes it back.
  function tapMessage(message: Message) {
    const mine = reactions.get(message.id)?.find((r) => r.user_id === userId)?.emoji ?? null;
    if (mine === HEART) {
      lastTap.current = null;
      void react(message, HEART);
      return;
    }
    const last = lastTap.current;
    const at = Date.now();
    if (last && last.id === message.id && at - last.at <= DOUBLE_TAP_MS) {
      lastTap.current = null;
      void react(message, HEART);
      return;
    }
    lastTap.current = { id: message.id, at };
  }

  async function react(message: Message, emoji: string) {
    const before = reactions.get(message.id) ?? [];
    const mine = before.find((r) => r.user_id === userId)?.emoji ?? null;
    const others = before.filter((r) => r.user_id !== userId);
    const after = mine === emoji ? others : [...others, { message_id: message.id, user_id: userId, emoji }];
    const put = (list: Reaction[]) =>
      setReactions((current) => {
        const next = new Map(current);
        next.set(message.id, list);
        return next;
      });
    put(after);
    Haptics.selectionAsync();
    try {
      await toggleReaction(userId, message.id, emoji, mine, false);
    } catch (error) {
      put(before);
      showToast(`Couldn't react – ${friendlyError(error)}`);
    }
  }

  // A short description of any message, for reply quotes.
  const previewOf = (m: Message) =>
    m.kind === 'text' || m.kind === 'dare'
      ? (m.body ?? '')
      : m.kind === 'snap'
        ? isChatPhoto(m)
          ? m.media_type === 'video'
            ? '🎬 Video'
            : '📷 Photo'
          : '👀 Peek'
        : m.kind === 'voice'
          ? '🎤 Voice note'
          : m.kind === 'reaction'
            ? `${m.body} story reaction`
            : m.kind === 'sticker'
              ? '🏷️ Sticker'
              : 'Message';

  async function runSearch(query: string) {
    const request = ++searchRequest.current;
    setSearch(query);
    if (!query.trim()) {
      setResults(null);
      return;
    }
    try {
      const list = await searchConversation(userId, friendId, query);
      if (request === searchRequest.current) setResults({ query, list });
    } catch (error) {
      if (request === searchRequest.current) Alert.alert('Search failed', friendlyError(error));
    }
  }

  // Checked when the chat opens and after a Peek-a-Save. (If the server doesn't have Peek-a-Save yet, nothing shows.)
  useEffect(() => {
    let cancelled = false;
    fetchPeekASaves().then((found) => {
      if (cancelled) return;
      const mine = found?.streaks.find((s) => s.kind === 'chat_dare' && s.friend_id === friendId);
      setBrokenStreak(found && mine ? { streak: mine, allowances: found.allowances } : null);
    });
    return () => {
      cancelled = true;
    };
  }, [friendId, savesChecked]);

  // Tap a search result: jump to it in the chat (if it's one of the loaded messages).
  function jumpTo(message: Message) {
    const index = messages?.findIndex((m) => m.id === message.id) ?? -1;
    setSearch(null);
    setResults(null);
    if (index < 0) {
      showToast(`From ${timeAgo(message.created_at)} ago – too far back to jump to`);
      return;
    }
    setTimeout(() => listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 }), 250);
  }

  const name = friend ? friend.display_name || friend.username : '';
  // Show "Delivered / Seen" under your most recent message (peeks always show theirs).
  const myLatestId = messages?.find((m) => m.sender_id === userId && m.kind !== 'screenshot')?.id;
  // Bubbles for sends that aren't in yet (one that already came back in a reload isn't shown twice).
  const loadedIds = new Set((messages ?? []).map((m) => m.id));
  const pending = outbox.filter(
    (job) => job.state !== 'sent' && !(job.rowIds.length > 0 && job.rowIds.every((id) => loadedIds.has(id))),
  );
  const pendingBubbles = pending.map((job) => (
    <PendingBubble
      key={job.key}
      job={job}
      onPress={() => pendingMenu(job)}
      sticker={job.what.kind === 'sticker' && job.what.sticker ? <ChatSticker id={job.what.sticker} /> : undefined}
    />
  ));

  return (
    <View style={styles.fill}>
      <ScreenHeader
        titleContent={
          friend ? (
            <Pressable style={styles.headerTitle} onPress={() => router.push(`/profile/${friend.id}`)}>
              <StoryAvatar person={friend} size={32} />
              {/* Can get narrower than its words: a long name ends in "…" (the 🎂 stays next to it), and so does
                  "Active 3h ago" with very big text on a small phone – never under the ••• button. */}
              <View style={styles.headerText}>
                <View style={styles.headerNameRow}>
                  <Text style={[styles.headerName, styles.headerNameText]} numberOfLines={1}>
                    {name}
                  </Text>
                  {/* The gold "⭐ Plus" badge, as on their profile (nothing for everyone else). */}
                  <PlusStar userId={friend.id} name={name} badge />
                  {birthday ? (
                    <Text style={styles.headerCake} accessibilityLabel="Birthday today">
                      🎂
                    </Text>
                  ) : null}
                  {/* Peek streak: "⚡ 12", or "😴 12" when today is the last chance. */}
                  {peekStreak && areFriends ? (
                    <Text style={styles.headerPeekStreak} numberOfLines={1} maxFontSizeMultiplier={1.4} accessibilityLabel={streakSpoken(peekStreak)}>
                      {streakLabel(peekStreak)}
                    </Text>
                  ) : null}
                </View>
                {friendTyping ? (
                  <Text style={styles.headerTyping}>typing…</Text>
                ) : presence && areFriends ? (
                  // "Online now" (green) or "Active 3h ago" (grey), then the dare streak as just "· 🔥 12" (the words
                  // "dare streak" don't fit next to it on a small phone, and a cut "🔥 3 d…" reads like "3 days").
                  // With big text, "· 🔥 12" moves to the next line instead of being cut (a cut "🔥 1…" would read as
                  // a streak of 1); only "Active 3h ago" on its own can end in "…". Screen readers hear "12 dare
                  // streak".
                  <View style={styles.headerStatus}>
                    <Text
                      style={[styles.headerStreak, presence.online ? styles.headerOnline : styles.headerActive, styles.headerGivesWay]}
                      numberOfLines={1}
                      accessibilityLabel={presence.spoken}>
                      {presence.label}
                    </Text>
                    {streak > 0 ? (
                      <Text
                        style={[styles.headerStreak, styles.headerKeep]}
                        numberOfLines={1}
                        accessibilityLabel={`${streak} dare streak`}>
                        · 🔥 {streak}
                      </Text>
                    ) : null}
                  </View>
                ) : streak > 0 ? (
                  <Text style={styles.headerStreak} numberOfLines={1}>
                    🔥 {streak} dare streak
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ) : null
        }
        right={
          <RoundIconButton
            icon="ellipsis-horizontal"
            label="Chat options"
            onPress={() =>
              showOptions({
                title: name || undefined,
                options: [
                  { label: '🔎 Search this chat', onPress: () => setSearch(search === null ? '' : null) },
                  { label: '🎨 Chat background', onPress: () => setBackgroundOpen(true) },
                ],
              })
            }
          />
        }
      />

      <ChatInkProvider ink={ink}>
        {/* Under the top bar: keeps everything above the keyboard (KeyboardSafeView: on iPhone it lifts by the
            keyboard's own height; on Android it is the same KeyboardAvoidingView as before, which must sit directly
            under the top bar – not inside another box – or it works out the keyboard's overlap wrong).
            bottomInset: no gap for the home-bar space under the message box. */}
        <KeyboardSafeView style={styles.body} bottomInset={insets.bottom} androidBehavior="padding">
          <ChatBackground id={background.shown} />
          {search !== null ? (
            <View style={styles.searchBar}>
              <Ionicons name="search" size={18} color={colors.textMuted} />
              <TextInput
                value={search}
                onChangeText={runSearch}
                placeholder="Search this chat"
                placeholderTextColor={colors.textMuted}
                autoFocus
                autoCapitalize="none"
                keyboardAppearance={keyboardAppearance}
                selectionColor={colors.accent}
                style={styles.searchInput}
              />
              <Pressable
                onPress={() => {
                  setSearch(null);
                  setResults(null);
                }}
                hitSlop={10}
                accessibilityLabel="Close search">
                <Text style={styles.searchCancel}>Cancel</Text>
              </Pressable>
            </View>
          ) : null}

          {brokenStreak && search === null ? (
            <View style={styles.peekASave}>
              <PeekASaveCard
                streak={brokenStreak.streak}
                friend={friend}
                allowances={brokenStreak.allowances}
                onSaved={(restored) => {
                  setStreak(restored);
                  setSavesChecked((n) => n + 1);
                }}
              />
            </View>
          ) : null}

          <View style={[styles.fill, background.shown ? styles.clear : null]}>
            {search !== null && search.trim() ? (
              <FlatList
                data={results?.query === search ? results.list : []}
                keyExtractor={(m) => m.id}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.searchList}
                ListEmptyComponent={
                  results?.query === search ? <Text style={styles.searchEmpty}>Nothing found for “{search.trim()}”</Text> : undefined
                }
                renderItem={({ item }) => (
                  <Pressable style={styles.result} onPress={() => jumpTo(item)} accessibilityRole="button">
                    <Text style={styles.resultName}>
                      {item.sender_id === userId ? 'You' : name} · {timeAgo(item.created_at)}
                    </Text>
                    <Text style={styles.resultText} numberOfLines={2}>
                      {item.kind === 'dare' ? `🎯 ${item.body}` : item.body}
                    </Text>
                  </Pressable>
                )}
              />
            ) : messages === null ? (
              <ActivityIndicator color={colors.accent} style={styles.loading} />
            ) : messages.length === 0 && pending.length === 0 ? (
              <View style={styles.empty}>
                {/* On a chat background the words sit on a soft card, so they're easy to read. */}
                <View style={background.shown ? styles.emptyCard : null}>
                  <EmptyState emoji="👋" title={`Say hi to ${name || 'your friend'}!`} message="Send a message or a peek." />
                </View>
              </View>
            ) : (
              <FlatList
                ref={listRef}
                data={messages}
                inverted
                onScrollToIndexFailed={() => showToast('Scroll up a bit and try again')}
                keyExtractor={(m) => m.id}
                contentContainerStyle={styles.list}
                // Swipe the chat and the keyboard goes away, with the message box moving down with it. (Before, the
                // keyboard followed your finger but the message box stayed up until you let go.)
                keyboardDismissMode="on-drag"
                // The list is upside down, so this "header" sits at the very bottom, under the newest message:
                // your sends that aren't in yet, then their typing dots.
                ListHeaderComponent={
                  pendingBubbles.length > 0 || friendTyping ? (
                    <>
                      {pendingBubbles}
                      {friendTyping ? <TypingBubble /> : null}
                    </>
                  ) : undefined
                }
                renderItem={({ item }) => {
                  const mine = item.sender_id === userId;
                  const replied = item.reply_to ? messages.find((m) => m.id === item.reply_to) : null;
                  // ↩ Swipe it to the right to reply (only with a message box to reply in).
                  const replyable = areFriends && canReply(item);
                  return (
                    <SwipeToReply enabled={replyable} onReply={() => replyBySwipe(item)}>
                      <View style={styles.messageBlock}>
                        {replied ? (
                          <View style={mine ? styles.right : styles.left}>
                            <ReplyQuote
                              name={replied.sender_id === userId ? 'You' : name}
                              text={previewOf(replied)}
                              mine={mine}
                            />
                          </View>
                        ) : null}
                        <MessageView
                          message={item}
                          me={userId}
                          friendName={name}
                          showStatus={item.id === myLatestId}
                          photoUrl={photoUrls[shownInChatPath(item) ?? '']}
                          dareActions={{ doDare, claimDare, confirmDare, dareBack: () => setDareOpen(true) }}
                          onLongPress={() => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                            openMenu(item);
                          }}
                          onTap={() => tapMessage(item)}
                          onReply={replyable ? () => replyBySwipe(item) : undefined}
                        />
                        <View style={mine ? styles.right : styles.left}>
                          <ReactionChips reactions={reactions.get(item.id)} me={userId} onToggle={(emoji) => react(item, emoji)} />
                        </View>
                      </View>
                    </SwipeToReply>
                  );
                }}
              />
            )}

            {areFriends && replyTo ? (
              <View style={styles.replyBar}>
                <View style={styles.replyBarText}>
                  <Text style={styles.replyBarName} numberOfLines={1}>
                    ↩ Replying to {replyTo.sender_id === userId ? 'yourself' : name}
                  </Text>
                  <Text style={styles.replyBarBody} numberOfLines={1}>
                    {previewOf(replyTo)}
                  </Text>
                </View>
                <Pressable onPress={() => setReplyTo(null)} hitSlop={10} accessibilityLabel="Cancel reply">
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </Pressable>
              </View>
            ) : null}
            {areFriends ? (
              <View style={[styles.inputBar, { paddingBottom: insets.bottom + space.sm }]}>
                <IconButton
                  icon="camera"
                  label="Send a peek"
                  background={colors.accent}
                  color={colors.onAccent}
                  onPress={() => router.push({ pathname: '/camera', params: { to: friendId } })}
                />
                <View style={styles.field}>
                  <TextInput
                    ref={inputRef}
                    value={text}
                    onChangeText={(value) => {
                      draft.current = value;
                      setText(value);
                      onTextChange(value);
                    }}
                    placeholder="Send a chat"
                    placeholderTextColor={colors.textFaint}
                    keyboardAppearance={keyboardAppearance}
                    selectionColor={colors.accent}
                    multiline
                    maxLength={2000}
                    style={styles.input}
                  />
                  {/* While you type they step aside, so the words have the whole box. */}
                  {text.trim() ? null : (
                    <>
                      <IconButton icon="flag" label="Write a dare" size={34} background="transparent" color={colors.pink} onPress={() => setDareOpen(true)} style={styles.fieldButton} />
                      <IconButton icon="happy" label="Send a sticker" size={34} background="transparent" color={colors.yellow} onPress={() => setStickersOpen(true)} style={styles.fieldButton} />
                    </>
                  )}
                </View>
                {/* 🖼️ Photos from your camera roll, right next to the message box. (It steps aside while you type.) */}
                {text.trim() ? null : <RollButton me={userId} friendId={friendId} plus={plus} />}
                {/* Nothing typed: hold the mic for a voice note. Typing: the send button. */}
                {text.trim() || !Audio ? (
                  <IconButton
                    icon="arrow-up"
                    label="Send"
                    background={text.trim() ? colors.blue : colors.card}
                    onPress={send}
                  />
                ) : (
                  <MicButton onRecorded={sendVoiceNote} onHint={showToast} />
                )}
              </View>
            ) : (
              <Text style={[styles.notFriends, ink, { paddingBottom: insets.bottom + space.lg }]}>You need to be friends to chat.</Text>
            )}
          </View>
        </KeyboardSafeView>
      </ChatInkProvider>
      <ChatBackgroundPicker
        visible={backgroundOpen}
        current={background.picked}
        plus={background.plus}
        onPick={background.choose}
        onClose={() => setBackgroundOpen(false)}
      />
      <StickerPicker
        visible={stickersOpen}
        onClose={() => setStickersOpen(false)}
        onPickEmoji={sendEmoji}
        onPickWord={(word) => sendStickerMessage(wordStickerId(word))}
        onPickSpecial={sendStickerMessage}
      />
      <DareComposer visible={dareOpen} friendName={name} onClose={() => setDareOpen(false)} onSend={sendMyDare} />
      <MessageActions
        visible={menuFor !== null}
        myReaction={menuFor ? (reactions.get(menuFor.message.id)?.find((r) => r.user_id === userId)?.emoji ?? null) : null}
        onReact={(emoji) => menuFor && react(menuFor.message, emoji)}
        actions={menuFor?.actions ?? []}
        onClose={() => setMenuFor(null)}
      />
    </View>
  );
}

// The pink pill buttons on a dare card.
function DareButton({ icon, title, onPress, grow = false, quiet = false }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  onPress: () => void;
  grow?: boolean;
  quiet?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.dareButton, grow && styles.dareButtonGrow, quiet && styles.dareButtonQuiet, pressed && styles.snapPressed]}
      accessibilityRole="button"
      accessibilityLabel={title}>
      <Ionicons name={icon} size={16} color={quiet ? colors.text : colors.onAccent} />
      <Text
        style={[styles.dareButtonText, quiet && styles.dareButtonTextQuiet]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}>
        {title}
      </Text>
    </Pressable>
  );
}

type DareActions = {
  doDare: (dare: Message) => void;
  claimDare: (dare: Message) => void;
  confirmDare: (dare: Message, ok: boolean) => void;
  dareBack: () => void;
};

// `onTap`: every tap on the message (two quick ones ❤️ it). A peek or photo pill doesn't use it: one tap opens it.
// `photoUrl`: the link of the picture shown right in the chat (only for pictures that stay in the chat).
function MessageView({ message, me, friendName, showStatus, photoUrl, onLongPress, onTap, onReply, dareActions }: {
  photoUrl?: string;
  dareActions: DareActions;
  message: Message;
  me: string;
  friendName: string;
  showStatus: boolean;
  onLongPress: () => void;
  onTap: () => void;
  // Screen readers get a "Reply" action on the bubble (others swipe it to the right). Left out: can't reply.
  onReply?: () => void;
}) {
  const mine = message.sender_id === me;
  const reply = replyActionProps(onReply);
  const ink = useChatInk();
  const time = timeAgo(message.created_at);
  const statusLine = (show: boolean) =>
    mine && show ? <MessageStatus message={message} /> : null;

  if (message.kind === 'screenshot') {
    const who = mine ? 'You' : friendName || 'They';
    const what = message.body === 'peek' ? (mine ? 'their peek' : 'your peek') : 'the chat';
    return (
      <View style={styles.notice}>
        <Text style={styles.noticeText}>
          📸 {who} took a screenshot of {what}!
        </Text>
        <Text style={[styles.time, ink]}>{time}</Text>
      </View>
    );
  }

  if (message.kind === 'reaction') {
    return (
      <View style={[styles.bubbleWrap, mine ? styles.right : styles.left]}>
        <Pressable {...reply} onPress={onTap} onLongPress={onLongPress} style={[styles.reaction, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
          {message.story ? <StoryThumb story={message.story} /> : null}
          <Text style={styles.reactionEmoji}>{message.body}</Text>
          <Text style={[styles.reactionText, mine && styles.bubbleTextMine]}>
            {mine ? `You reacted to ${friendName || 'their'}'s story` : 'Reacted to your story'}
          </Text>
        </Pressable>
        <Text style={[styles.time, ink]}>{time}</Text>
      </View>
    );
  }

  // A dare a friend wrote, and how it ends:
  // they do it (proof peek, or "I did it") → you confirm ✅ (or ❌ "doesn't count") → "Dare completed" + dare them back.
  if (message.kind === 'dare') {
    const state = message.dare_state ?? null;
    const who = friendName || 'they';
    return (
      <View style={[styles.bubbleWrap, styles.dareWrap, mine ? styles.right : styles.left]}>
        <Pressable {...reply} onPress={onTap} onLongPress={onLongPress} style={[styles.dareCard, state === 'done' && styles.dareCardDone]}>
          <Text style={[styles.dareLabel, state === 'done' && styles.dareLabelDone]}>
            {state === 'done' ? '✅ DARE COMPLETED' : `🎯 ${mine ? `YOU DARED ${(friendName || 'them').toUpperCase()}` : 'YOU GOT DARED'}`}
          </Text>
          <Text style={styles.dareText}>{message.body}</Text>

          {/* The one who got the dare */}
          {!mine && (state === null || state === 'nope') ? (
            <>
              {state === 'nope' ? <Text style={styles.dareNote}>❌ {who} says that didn&apos;t count – try again!</Text> : null}
              <DareButton icon="camera" title="Do it · send proof" onPress={() => dareActions.doDare(message)} />
              <Pressable onPress={() => dareActions.claimDare(message)} hitSlop={8} accessibilityRole="button">
                <Text style={styles.dareLink}>Already did it? Tap ✅</Text>
              </Pressable>
            </>
          ) : null}
          {!mine && state === 'claimed' ? <Text style={styles.dareNote}>⏳ Waiting for {who} to confirm…</Text> : null}
          {!mine && state === 'done' ? (
            <DareButton icon="flag" title={`Dare ${friendName || 'them'} back 🎯`} onPress={dareActions.dareBack} />
          ) : null}

          {/* The one who sent the dare */}
          {mine && state === null ? <Text style={styles.dareNote}>⏳ Waiting for {who} to do it…</Text> : null}
          {mine && state === 'claimed' ? (
            <>
              <Text style={styles.dareNote}>🎯 {friendName || 'They'} says they did it! Check the proof, then:</Text>
              <View style={styles.dareChoice}>
                <DareButton icon="checkmark" title="Confirm" onPress={() => dareActions.confirmDare(message, true)} grow />
                <DareButton icon="close" title="Nope" onPress={() => dareActions.confirmDare(message, false)} grow quiet />
              </View>
            </>
          ) : null}
          {mine && state === 'nope' ? <Text style={styles.dareNote}>You said it didn&apos;t count. They can try again.</Text> : null}
          {mine && state === 'done' ? <Text style={styles.dareNote}>Nice! Now it&apos;s {friendName || 'their'}&apos;s turn to dare you 😈</Text> : null}
        </Pressable>
        <View style={styles.metaRow}>
          <Text style={[styles.time, ink]}>{time}</Text>
          {statusLine(showStatus)}
        </View>
      </View>
    );
  }

  // A sticker: big, with no bubble. One this app version doesn't know falls through to a normal bubble
  // showing its text version ("Sticker: SLAY").
  if (message.kind === 'sticker' && message.sticker && isKnownSticker(message.sticker)) {
    return (
      <View style={[styles.bubbleWrap, mine ? styles.right : styles.left]}>
        <Pressable {...reply} onPress={onTap} onLongPress={onLongPress}>
          <ChatSticker id={message.sticker} />
        </Pressable>
        <View style={styles.metaRow}>
          <Text style={[styles.time, ink]}>{time}</Text>
          {statusLine(showStatus)}
        </View>
      </View>
    );
  }

  if (message.kind === 'voice') {
    return (
      <Pressable {...reply} onPress={onTap} onLongPress={onLongPress} style={[styles.bubbleWrap, mine ? styles.right : styles.left]}>
        <VoiceBubble path={message.media_path} durationMs={message.audio_ms ?? 0} waveform={message.waveform} mine={mine} />
        <View style={styles.metaRow}>
          <Text style={[styles.time, ink]}>{time}</Text>
          {statusLine(showStatus)}
        </View>
      </Pressable>
    );
  }

  if (message.kind === 'snap') {
    // What this peek looks like and does, from your side.
    const isNew = !mine && message.opened_at === null;
    const saved = message.saved_at !== null;
    const replay = canReplay(message, me);
    // 📷 A photo picked from Photos (a peek saved from the start): it never disappears.
    const photo = isChatPhoto(message);
    const what = message.media_type === 'video' ? 'video' : 'photo';
    const look: { icon: keyof typeof Ionicons.glyphMap; text: string } = photo
      ? isNew
        ? { icon: 'image', text: `New ${what} · tap to view` }
        : { icon: 'image-outline', text: mine ? `You sent a ${what} · tap to view` : `${what === 'video' ? 'Video' : 'Photo'} · tap to view` }
      : isNew
      ? { icon: 'square', text: 'New peek · tap to view' }
      : saved
        ? { icon: 'bookmark', text: 'Saved peek · tap to view' }
        : mine
          ? { icon: 'paper-plane', text: 'You sent a peek' }
          : replay
            ? { icon: 'refresh', text: 'Tap to replay' }
            : { icon: 'square-outline', text: 'Peek opened' };
    const tappable = isNew || saved || replay;
    const tint = saved && !isNew ? colors.purple : colors.accent;

    // 🖼️ A picture that stays in the chat (from the camera roll, or a saved peek): the picture itself, right here.
    // A tap opens it full screen, as before. (A video shows its still picture with a ▶.)
    const picturePath = shownInChatPath(message);
    if (picturePath && photoUrl) {
      return (
        <View style={[styles.bubbleWrap, mine ? styles.right : styles.left]}>
          <Pressable
            {...reply}
            onPress={() => router.push(peekRoute(message))}
            onLongPress={onLongPress}
            accessibilityRole="button"
            accessibilityLabel={look.text}
            style={({ pressed }) => [styles.picture, pressed && styles.snapPressed]}>
            <Image source={{ uri: photoUrl, cacheKey: picturePath }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
            {message.media_type === 'video' ? (
              <View style={styles.pictureBadge}>
                <Ionicons name="play" size={14} color={colors.white} />
              </View>
            ) : !photo ? (
              // A peek that was saved in the chat 📌 (a photo from the camera roll has no badge).
              <View style={styles.pictureBadge}>
                <Ionicons name="bookmark" size={13} color={colors.white} />
              </View>
            ) : null}
          </Pressable>
          {/* You can see a photo now without opening it, so it counts as opened (a video still waits for a tap). */}
          {isNew && message.media_type !== 'video' ? <MarkSeen id={message.id} /> : null}
          <View style={styles.metaRow}>
            <Text style={[styles.time, ink]}>{time}</Text>
            {statusLine(true)}
          </View>
        </View>
      );
    }

    return (
      <View style={[styles.bubbleWrap, mine ? styles.right : styles.left]}>
        <Pressable
          {...reply}
          onPress={tappable ? () => router.push(peekRoute(message)) : undefined}
          onLongPress={onLongPress}
          accessibilityRole={tappable ? 'button' : undefined}
          accessibilityLabel={look.text}
          style={({ pressed }) => [
            styles.snap,
            isNew && styles.snapNew,
            pressed && tappable && styles.snapPressed,
          ]}>
          <Ionicons name={look.icon} size={16} color={isNew ? colors.white : tint} />
          <Text style={[styles.snapText, { color: tint }, isNew && styles.snapTextNew]} numberOfLines={1}>
            {look.text}
          </Text>
        </Pressable>
        <View style={styles.metaRow}>
          <Text style={[styles.time, ink]}>{time}</Text>
          {/* Every peek you send shows whether it was opened. */}
          {statusLine(true)}
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.bubbleWrap, mine ? styles.right : styles.left]}>
      <Pressable {...reply} onPress={onTap} onLongPress={onLongPress} style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
        <Text style={[styles.bubbleText, mine && styles.bubbleTextMine]}>{message.body}</Text>
      </Pressable>
      <View style={styles.metaRow}>
        <Text style={[styles.time, ink]}>{time}</Text>
        {statusLine(showStatus)}
      </View>
    </View>
  );
}

// Under your own messages: ✓ Delivered (sent, not looked at yet) or 👁 Seen (Opened / Replayed for peeks).
function MessageStatus({ message }: { message: Message }) {
  const opened = message.opened_at !== null;
  const label = message.replayed_at
    ? 'Replayed'
    : !opened
      ? 'Delivered'
      : message.kind === 'snap'
        ? 'Opened'
        : 'Seen';
  const ink = useChatInk();
  const color = opened ? colors.accent : (ink?.color ?? colors.textFaint);
  return (
    <View style={styles.status} accessibilityLabel={label}>
      <Text style={[styles.time, ink]}>·</Text>
      <Ionicons
        name={message.replayed_at ? 'refresh' : opened ? 'eye' : 'checkmark'}
        size={12}
        color={color}
      />
      <Text style={[styles.time, ink, styles.statusText, { color }]}>{label}</Text>
    </View>
  );
}

// A tiny picture of the story a reaction was for (while the story is still up).
function StoryThumb({ story }: { story: NonNullable<Message['story']> }) {
  const path = story.media_type === 'video' ? story.poster_path : story.media_path;
  const url = useMediaUrl(path);
  return (
    <View style={styles.storyThumb}>
      {url ? <Image source={{ uri: url, cacheKey: path ?? undefined }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
    </View>
  );
}

// Three little dots that bounce while your friend is typing.
// A photo shown right in the chat was seen without being opened: tell the server once, so the sender sees "Opened".
function MarkSeen({ id }: { id: string }) {
  useEffect(() => {
    openSnap(id).catch(() => {
      // Not worth a message: it is marked the next time, or when the photo is opened.
    });
  }, [id]);
  return null;
}

function TypingBubble() {
  return (
    <Animated.View
      entering={FadeIn.duration(150)}
      exiting={FadeOut.duration(150)}
      style={[styles.bubble, styles.bubbleTheirs, styles.typing]}
      accessibilityLabel="Typing">
      {[0, 1, 2].map((i) => (
        <TypingDot key={i} delay={i * 150} />
      ))}
    </Animated.View>
  );
}

function TypingDot({ delay }: { delay: number }) {
  const up = useSharedValue(0);
  useEffect(() => {
    up.set(
      withDelay(
        delay,
        withRepeat(withSequence(withTiming(1, { duration: 300 }), withTiming(0, { duration: 300 })), -1),
      ),
    );
  }, [up, delay]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.4 + up.get() * 0.6,
    transform: [{ translateY: -up.get() * 4 }],
  }));
  return <Animated.View style={[styles.dot, style]} />;
}

// Opening a peek: its file names and who sent it go along, so the viewer can get its links and start downloading
// while it loads the peek itself (src/app/(app)/snap/[id].tsx only uses them if they match).
function peekRoute(message: Message) {
  return {
    pathname: '/snap/[id]' as const,
    params: {
      id: message.id,
      ...(message.media_path ? { path: message.media_path } : {}),
      ...(message.poster_path ? { poster: message.poster_path } : {}),
      ...(message.overlay_path ? { overlay: message.overlay_path } : {}),
      type: message.media_type === 'video' ? 'video' : 'photo',
      from: message.sender_id,
    },
  };
}

const styles = StyleSheet.create({
  messageBlock: {
    gap: 2,
  },
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
  },
  replyBarText: {
    flex: 1,
  },
  replyBarName: {
    ...font.small,
    fontWeight: '800',
    color: colors.accent,
  },
  replyBarBody: {
    ...font.small,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  searchInput: {
    flex: 1,
    paddingVertical: space.sm,
    color: colors.text,
    fontSize: 16,
  },
  searchCancel: {
    ...font.small,
    color: colors.accent,
    fontWeight: '800',
  },
  searchList: {
    padding: space.md,
    gap: space.sm,
  },
  searchEmpty: {
    ...font.small,
    textAlign: 'center',
    marginTop: space.lg,
  },
  result: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    gap: 2,
  },
  resultName: {
    ...font.small,
    fontWeight: '800',
  },
  resultText: {
    ...font.body,
  },
  // A dare card is always the same width (never shrunk to a short dare like "say hi"), so its buttons fit
  // even with a big text size.
  dareWrap: {
    width: '80%',
  },
  dareCard: {
    alignSelf: 'stretch',
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.pink,
    backgroundColor: colors.card,
    padding: space.md,
    gap: space.sm,
  },
  dareLabel: {
    color: colors.pink,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  dareText: {
    ...font.body,
    fontWeight: '700',
  },
  dareButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    alignSelf: 'stretch',
    paddingVertical: 11,
    paddingHorizontal: space.md,
    marginTop: space.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.pink,
  },
  dareButtonText: {
    flexShrink: 1,
    color: colors.onAccent,
    fontSize: 14,
    fontWeight: '800',
  },
  dareButtonGrow: {
    flex: 1,
    paddingHorizontal: space.md,
  },
  dareButtonQuiet: {
    backgroundColor: colors.bg,
  },
  dareButtonTextQuiet: {
    color: colors.text,
  },
  dareChoice: {
    flexDirection: 'row',
    gap: space.sm,
  },
  dareCardDone: {
    borderColor: colors.green,
  },
  dareLabelDone: {
    color: colors.green,
  },
  dareNote: {
    ...font.small,
    lineHeight: 18,
  },
  dareLink: {
    ...font.small,
    color: colors.pink,
    fontWeight: '800',
    textAlign: 'center',
  },
  peekASave: {
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  headerStreak: {
    color: colors.orange,
    fontSize: 12,
    fontWeight: '800',
  },
  headerOnline: {
    color: colors.greenText,
  },
  headerActive: {
    color: colors.textMuted,
    fontWeight: '700',
  },
  // "Active 3h ago · 🔥 12": when it doesn't fit, "· 🔥 12" goes to the next line (it's never cut).
  headerStatus: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 4,
    minWidth: 0,
  },
  headerGivesWay: {
    flexShrink: 1,
    minWidth: 0,
  },
  headerKeep: {
    flexShrink: 0,
  },
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  // Everything under the top bar. A chat background fills this space, behind the messages.
  body: {
    flex: 1,
  },
  // See-through, so the chat background shows.
  clear: {
    backgroundColor: 'transparent',
  },
  emptyCard: {
    marginHorizontal: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.bg + 'E6',
  },
  loading: {
    flex: 1,
  },
  headerTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    // Never wider than the middle of the top bar (on a small phone that's less than 200 points), so the picture
    // never covers the back button and the words never run under the ••• button.
    maxWidth: '100%',
    flexShrink: 1,
  },
  headerText: {
    flexShrink: 1,
    minWidth: 0,
  },
  headerName: {
    ...font.body,
    fontWeight: '800',
  },
  headerNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  headerNameText: {
    flexShrink: 1,
    minWidth: 0,
  },
  headerCake: {
    fontSize: 15,
  },
  // Peek streak ⚡ 12 (it never gets narrower: the name ends in "…" instead).
  headerPeekStreak: {
    flexShrink: 0,
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  notice: {
    alignSelf: 'center',
    alignItems: 'center',
    gap: 2,
    paddingVertical: space.xs,
  },
  noticeText: {
    ...font.small,
    color: colors.purple,
    fontWeight: '800',
    textAlign: 'center',
  },
  headerTyping: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  typing: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 16,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.textMuted,
  },
  list: {
    padding: space.lg,
    gap: space.md,
    flexGrow: 1,
  },
  empty: {
    flex: 1,
    justifyContent: 'center',
  },
  left: {
    alignSelf: 'flex-start',
    alignItems: 'flex-start',
  },
  right: {
    alignSelf: 'flex-end',
    alignItems: 'flex-end',
  },
  bubbleWrap: {
    maxWidth: '80%',
    gap: 3,
  },
  bubble: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.lg,
  },
  bubbleMine: {
    backgroundColor: colors.purple,
    borderBottomRightRadius: 6,
  },
  bubbleTheirs: {
    backgroundColor: colors.card,
    borderBottomLeftRadius: 6,
  },
  bubbleText: {
    ...font.body,
    lineHeight: 22,
  },
  bubbleTextMine: {
    color: colors.white,
  },
  reaction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
  },
  reactionEmoji: {
    fontSize: 34,
  },
  reactionText: {
    ...font.small,
    color: colors.text,
    fontWeight: '700',
    flexShrink: 1,
  },
  storyThumb: {
    width: 36,
    height: 56,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  time: {
    ...font.small,
    fontSize: 11,
    color: colors.textFaint,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  statusText: {
    fontWeight: '700',
  },
  // A peek is a small, quiet pill: an icon and a few words. A new one you haven't opened is filled pink.
  snap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  snapNew: {
    backgroundColor: colors.accent,
  },
  // 🖼️ A picture shown right in the chat.
  picture: {
    width: 190,
    height: 250,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: colors.card,
  },
  pictureBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlayStrong,
  },
  snapPressed: {
    opacity: 0.7,
  },
  snapText: {
    ...font.small,
    fontWeight: '700',
    color: colors.accent,
  },
  snapTextNew: {
    color: colors.white,
  },
  inputBar: {
    backgroundColor: colors.bg,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  // The text box is one rounded pill. The dare and sticker buttons sit inside it on the right (like Instagram),
  // so the box stays wide enough for the words to fit on one line.
  field: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: colors.card,
    borderRadius: 22,
    paddingLeft: space.lg,
    paddingRight: 4,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    paddingHorizontal: 0,
    paddingTop: 12,
    paddingBottom: 12,
    color: colors.text,
    fontSize: 16,
  },
  fieldButton: {
    marginBottom: 5,
  },
  notFriends: {
    ...font.small,
    textAlign: 'center',
    padding: space.lg,
  },
});
