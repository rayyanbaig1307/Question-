import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { ChatBackground, ChatInkProvider, chatInk } from '@/components/chat/ChatBackground';
import { ChatBackgroundPicker } from '@/components/chat/ChatBackgroundPicker';
import { ChatSticker } from '@/components/chat/ChatSticker';
import { PendingBubble } from '@/components/chat/PendingBubble';
import { StickerPicker } from '@/components/editor/StickerPicker';
import { DareComposer } from '@/components/DareComposer';
import { MessageActions, ReactionChips, ReplyQuote, type MessageAction } from '@/components/MessageActions';
import { EmptyState } from '@/components/EmptyState';
import { GroupFaces } from '@/components/GroupFaces';
import { GroupGuessCard } from '@/components/groups/GroupGuessCard';
import { GroupPollCard } from '@/components/groups/GroupPollCard';
import { leaveOrDeleteOptions } from '@/components/groups/leaveOrDelete';
import { IconButton } from '@/components/IconButton';
import { useOverlays, type SheetOption } from '@/components/Overlays';
import { PlusStar } from '@/components/PlusStar';
import { RoundIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { SafeEdge } from '@/components/SafeEdge';
import { ZoomableImage } from '@/components/ZoomableImage';
import { VideoClip } from '@/components/VideoClipSafe';
import { MicButton, VoiceBubble, type Recording } from '@/components/VoiceNote';
import { PollComposer } from '@/components/PollComposer';
import { KeyboardSafeView } from '@/components/KeyboardSafeView';
import { StoryAvatar } from '@/components/StoryAvatar';
import { SwipeToReply, replyActionProps } from '@/components/SwipeToReply';
import { useMe } from '@/lib/auth';
import { groupChatKey, useChatBackground } from '@/lib/chatBackgrounds';
import { canSendSticker, isKnownSticker, stickerText, wordStickerId } from '@/lib/chatStickers';
import { copyableText, copyText } from '@/lib/copyText';
import { friendlyError } from '@/lib/errors';
import {
  canSaveGroupSnap,
  canUnsaveGroupSnap,
  canVoteOnProof,
  deleteGroupMessage,
  fetchGroupChats,
  fetchGroupMessages,
  fetchGroupReads,
  fetchGroupSnapOpens,
  fetchMyGroupJoin,
  fetchMyProofVotes,
  groupSnapLook,
  groupSnapUnshown,
  GROUP_SNAP_LIFETIME_MS,
  markGroupChatRead,
  pinGroupMessage,
  proofCounts,
  proofOutcome,
  searchGroupMessages,
  setGroupChatMuted,
  setGroupPhoto,
  setGroupSnapSaved,
  subscribeToGroup,
  subscribeToGroupChat,
  voteGroupProof,
  type GroupChatChange,
  type GroupMessage,
  type GroupSnapLook,
  type GroupSnapOpen,
} from '@/lib/groupChat';
import { fetchGroup, type PeekGroup } from '@/lib/groups';
import { fetchGroupGuesses, subscribeToGroupGuesses, type GroupGuess, type GroupGuessFeed } from '@/lib/groupGuess';
import { closeGroupPoll, fetchMyPollVotes, pollCountsOf, pollIsOver, pollOf, pollPreview, pollsLastKnown, voteGroupPoll } from '@/lib/groupPolls';
import { blockMysteryPoster, deleteMystery, guessMystery, reportMystery } from '@/lib/guess';
import { usePlus, usePlusFor } from '@/lib/plus';
import { useMediaUrls } from '@/lib/media';
import { ackSent, discard, getVisibleScope, inScope, onOutboxDone, retry, sendLater, setVisibleScope, useOutbox, type Job } from '@/lib/outbox';
import { fetchReactions, subscribeToReactions, toggleReaction, type Reaction } from '@/lib/reactions';
import { REPORT_REASONS } from '@/lib/safety';
import { timeAgo } from '@/lib/time';
import type { Profile } from '@/lib/types';
import { useGroupTyping } from '@/lib/typing';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { Audio } from '@/lib/voice';
import { useOpenChat } from '@/lib/notifications';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

// How often to check who has read the chat (for "Seen by …") while it's open. The group Guess Whos are checked
// again at the same time (for the guess counts, and to hide ones that have ended).
const READS_EVERY_MS = 15_000;
// 📊 How long to wait after a live update for a poll before checking your own vote on it.
const MY_POLL_VOTE_WAIT_MS = 1000;
// Two taps on a message this close together are a double tap (it gets a ❤️).
const DOUBLE_TAP_MS = 250;
const HEART = '❤️';

// One row of the chat: a message, or a group Guess Who 🕵️. A Guess Who is not a message: it has no sender on
// it, so it never joins a run of someone's messages and has no reply, pin, reactions or "See profile".
type ChatItem = { message: GroupMessage; guess?: undefined } | { guess: GroupGuess; message?: undefined };
// Guess Who ids are a different kind of id, so they get their own prefix (they can never clash with a message).
const itemKey = (item: ChatItem) => (item.guess ? `guess:${item.guess.id}` : item.message.id);
const itemTime = (item: ChatItem) => Date.parse(item.guess ? item.guess.created_at : item.message.created_at);
// 👀 How a snap (not saved) looks in the chat, from your side.
const SNAP_WORDS: Record<GroupSnapLook, string> = {
  new: 'New snap · tap to view',
  // Opened a moment ago on this phone but it didn't load: a tap still shows it as your first look.
  retry: 'Tap to view',
  replay: 'Tap to replay',
  opened: 'Snap opened',
  expired: 'Snap expired',
  'before-joined': 'Sent before you joined',
  sent: 'You sent a snap',
  saved: 'Saved snap',
};
const SNAP_ICONS: Record<GroupSnapLook, keyof typeof Ionicons.glyphMap> = {
  new: 'square',
  retry: 'square',
  replay: 'refresh',
  opened: 'square-outline',
  expired: 'square-outline',
  'before-joined': 'square-outline',
  sent: 'paper-plane',
  saved: 'bookmark',
};

// What the full-screen viewer needs: just the picture's files.
type ViewerMedia = {
  media_path: string | null;
  media_type: 'photo' | 'video' | null;
  poster_path: string | null;
  overlay_path: string | null;
};

// A group's chat 💬: texts, photos and videos (📷), voice notes (hold 🎤), and group dares (🚩) where everyone
// posts their proof and the rest of the group votes on it: Legit 🔥 or Cap 🧢. "Typing…" and "Seen by" like a
// one-on-one chat. 🔎 searches the chat. 🕵️ Group Guess Whos (a photo with no name on it – the group guesses who
// sent it) sit in the middle of the chat between the messages. 📊 Polls: anyone in the group makes one (📊 in the
// message box), everyone taps to vote and sees the totals live; only you see your own vote.
// Tap the top to see the group (drops, members). Hold a message: yours → delete for everyone; theirs → report.
export default function GroupChat() {
  const { id: groupId } = useLocalSearchParams<{ id: string }>();
  // While this chat is open, its own new messages don't also pop up as a notification banner.
  useOpenChat(`group:${groupId}`);
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  const { report } = useSafetyActions();
  // Your moving background for this group chat (Peekaboo+ ⭐). Only you see it.
  const background = useChatBackground(groupChatKey(groupId));
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const ink = chatInk(background.shown);
  const insets = useSafeAreaInsets();
  const [group, setGroup] = useState<PeekGroup | null | undefined>(undefined);
  const [messages, setMessages] = useState<GroupMessage[] | null>(null);
  const [reads, setReads] = useState<Map<string, string>>(new Map());
  const [muted, setMuted] = useState(false);
  const [text, setText] = useState('');
  const draft = useRef('');
  const [dareOpen, setDareOpen] = useState(false);
  // 📤 What you sent to this group that isn't in yet (lib/outbox.ts): shown at once as "Sending…" bubbles.
  const scope = `group:${groupId}` as const;
  const outbox = useOutbox(userId, scope);
  // Search: the box is open while `search` isn't null.
  const [search, setSearch] = useState<string | null>(null);
  const [results, setResults] = useState<{ query: string; list: GroupMessage[] } | null>(null);
  const searchRequest = useRef(0);
  // The last tap on a message (a second one soon after, on the same message, is a double tap: ❤️).
  const lastTap = useRef<{ id: string; at: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(() => () => clearTimeout(lastTap.current?.timer), []);
  const listRef = useRef<FlatList<ChatItem>>(null);
  // The message box (swiping a message to reply puts the keyboard up in it).
  const inputRef = useRef<TextInputInstance>(null);
  // Reactions, the message you're holding (its menu), and the message you're replying to.
  const [reactions, setReactions] = useState<Map<string, Reaction[]>>(new Map());
  const [menuFor, setMenuFor] = useState<{ message: GroupMessage; actions: MessageAction[] } | null>(null);
  const [replyTo, setReplyTo] = useState<GroupMessage | null>(null);
  // The photo or video open full screen (`key` is its row in the chat, so it closes if that row goes away).
  const [viewing, setViewing] = useState<{ key: string; media: ViewerMedia } | null>(null);
  // Your own votes on the proofs in this chat (proof id → true for legit, false for cap), and the proofs whose
  // vote is being sent right now (a second tap waits for the first).
  const [myVotes, setMyVotes] = useState<Map<string, boolean>>(new Map());
  const votesRequest = useRef(0);
  const voting = useRef(new Set<string>());
  const [busyVotes, setBusyVotes] = useState<Set<string>>(new Set());
  // 📊 Polls: your own votes (poll id → the option, 0 = the first one – nobody else's), and the polls whose vote is
  // being sent right now (poll id → the option being sent; a second tap waits for the first). An answer about your
  // votes that set off before your latest vote is dropped.
  const [myPollVotes, setMyPollVotes] = useState<Map<string, number>>(new Map());
  const pollVotesRequest = useRef(0);
  const pollVoting = useRef(new Set<string>());
  const [busyPolls, setBusyPolls] = useState<Map<string, number>>(new Map());
  // The server has polls (your votes could be read): only then does the 📊 button show. It starts from the last answer
  // on this phone (so after the first chat it's there from the start and doesn't jump in later); before any answer it
  // stays hidden, so a server without polls (or with them switched off) never shows it.
  const [pollsReady, setPollsReady] = useState(() => pollsLastKnown() === true);
  // A narrow screen (an iPhone SE or mini with bigger text, small Androids): the 📊 🚩 😊 buttons in the message box are
  // a little smaller, so "Message…" still fits on one line.
  const compact = useWindowDimensions().width < 360;
  const [pollOpen, setPollOpen] = useState(false);
  // When you joined this group: only people who were in it when a proof was posted can vote on that proof.
  // null until it's loaded (or if it can't be): then the buttons show and the server decides. It is read again
  // with every reload of the chat and after a refused vote (you may have been removed and added back, which
  // makes it later); an answer that comes back after a newer one is dropped.
  const [joined, setJoined] = useState<{ user: string; group: string; at: string | null } | null>(null);
  const joinedAt = joined?.user === userId && joined.group === groupId ? joined.at : null;
  const joinRequest = useRef(0);
  const refreshJoin = useCallback(() => {
    const request = ++joinRequest.current;
    fetchMyGroupJoin(groupId, userId)
      .then((at) => {
        if (request === joinRequest.current) setJoined({ user: userId, group: groupId, at });
      })
      .catch(() => {});
  }, [groupId, userId]);
  // How many times each proof's or poll's vote totals changed on screen (a live update, or the answer to your vote).
  // An answer that set off before the latest change can be older than what's shown, so it doesn't replace it.
  const totalsChanges = useRef(new Map<string, number>());
  const { typing, onTextChange, clearTyping } = useGroupTyping(userId, groupId, group !== null);

  // 👀 Snaps in this chat: who opened which (snap id → opens). You get your own opens, and everyone's on the snaps
  // you sent ("Opened by …"). Loaded with the chat, again every 15 seconds and when you come back to the chat.
  // An answer that set off before a newer one is dropped; if loading fails, what's shown stays.
  const [snapOpens, setSnapOpens] = useState<Map<string, GroupSnapOpen[]>>(new Map());
  const opensRequest = useRef(0);
  const snapKey = (messages ?? [])
    .filter((m) => m.kind === 'snap')
    .map((m) => m.id)
    .join('|');
  const loadOpens = useCallback(() => {
    if (!snapKey) return;
    const request = ++opensRequest.current;
    fetchGroupSnapOpens(snapKey.split('|'))
      .then((found) => {
        if (request === opensRequest.current) setSnapOpens(found);
      })
      .catch(() => {});
  }, [snapKey]);
  // A new snap arrived (or one went): load who opened them.
  useEffect(() => {
    loadOpens();
  }, [loadOpens]);
  // The 15-second check and coming back to the chat use the newest list of snaps.
  const loadOpensNow = useRef(loadOpens);
  useEffect(() => {
    loadOpensNow.current = loadOpens;
  }, [loadOpens]);

  // 🕵️ The group Guess Whos in this chat. null = none yet, or a server that doesn't have them yet (then the chat
  // works just like before). If loading fails for another reason, the ones on screen stay.
  const [guesses, setGuesses] = useState<GroupGuessFeed | null>(null);
  // True only when the server said it doesn't have group Guess Who yet (not while the list is still loading).
  const [guessesMissing, setGuessesMissing] = useState(false);
  const guessesRequest = useRef(0);
  const guessingNow = useRef(false);
  const [guessing, setGuessing] = useState<string | null>(null);
  // Guess Whos you just guessed, to play the reveal once.
  const [justRevealed, setJustRevealed] = useState<Set<string>>(new Set());
  // The time now, to hide Guess Whos that have ended (moved on every 15 seconds, when you come back to the chat,
  // and after a refused guess).
  const [now, setNow] = useState(() => Date.now());
  const moveClock = useCallback(() => setNow(Date.now()), []);
  // Only loads the Guess Whos: it never marks the chat as read (a new Guess Who mustn't move anyone's "Seen").
  // An answer that set off before a newer one is dropped.
  const loadGuesses = useCallback(() => {
    const request = ++guessesRequest.current;
    fetchGroupGuesses(groupId)
      .then((found) => {
        if (request !== guessesRequest.current) return;
        setGuesses(found);
        setGuessesMissing(found === null);
      })
      .catch((error) => console.warn('Could not load the group Guess Whos', error));
  }, [groupId]);

  const load = useCallback(() => {
    const changesBefore = new Map(totalsChanges.current);
    refreshJoin();
    loadGuesses();
    fetchGroupMessages(groupId)
      .then((list) => {
        // Vote totals that changed on screen while this was loading are newer than the ones it brought back.
        setMessages((current) =>
          list.map((m) => {
            if ((totalsChanges.current.get(m.id) ?? 0) === (changesBefore.get(m.id) ?? 0)) return m;
            const shown = current?.find((c) => c.id === m.id);
            return shown
              ? {
                  ...m,
                  proof_legit: shown.proof_legit,
                  proof_cap: shown.proof_cap,
                  proof_legacy: shown.proof_legacy,
                  // 📊 A poll's totals, and its closing (a poll never opens again).
                  poll_counts: shown.poll_counts ?? m.poll_counts,
                  poll_closed_at: shown.poll_closed_at ?? m.poll_closed_at,
                }
              : m;
          }),
        );
        fetchReactions(
          list.map((m) => m.id),
          true,
        )
          .then(setReactions)
          .catch(() => {});
        // Their message arrived: they've stopped typing.
        if (list[0]) clearTyping(list[0].sender_id);
        markGroupChatRead(groupId).catch(() => {});
        // An answer that comes back after you voted again is old news, so it's dropped.
        const request = ++votesRequest.current;
        fetchMyProofVotes(
          userId,
          list.filter((m) => m.kind === 'proof').map((m) => m.id),
        )
          .then((votes) => {
            if (request === votesRequest.current) setMyVotes(votes);
          })
          .catch(() => {});
        // 📊 Your votes on the polls here. It always asks (even with no polls yet): no answer (null) means the server
        // has no polls, so the 📊 button stays hidden. If it fails, what's shown stays.
        const pollRequest = ++pollVotesRequest.current;
        fetchMyPollVotes(
          userId,
          list.filter((m) => pollOf(m)).map((m) => m.id),
        )
          .then((votes) => {
            if (pollRequest !== pollVotesRequest.current) return;
            setPollsReady(votes !== null);
            setMyPollVotes(votes ?? new Map());
          })
          .catch(() => {});
      })
      .catch((error) => {
        console.warn('Could not load the group chat', error);
        setMessages((current) => current ?? []);
      });
    fetchGroupReads(groupId)
      .then(setReads)
      .catch(() => {});
  }, [groupId, userId, clearTyping, refreshJoin, loadGuesses]);

  // 📊 Your own vote on one poll, asked again: only ever your own vote, never anyone else's. Used when a live update
  // for that poll comes in (you may have voted on your other phone or tablet – otherwise the ✓ here would be old, and
  // tapping it would take back the vote you really have) and when a vote is refused. An answer that set off before
  // your latest vote (or before a reload of the chat) is dropped.
  const askMyPollVote = useCallback(
    (pollId: string) => {
      const asked = pollVotesRequest.current;
      fetchMyPollVotes(userId, [pollId])
        .then((votes) => {
          if (!votes || asked !== pollVotesRequest.current) return;
          setMyPollVotes((current) => {
            const next = new Map(current);
            const choice = votes.get(pollId);
            if (choice === undefined) next.delete(pollId);
            else next.set(pollId, choice);
            return next;
          });
        })
        .catch(() => {});
    },
    [userId],
  );
  // After a live update it waits about a second, so a poll lots of people are voting on makes one ask, not one for
  // every vote.
  const pollChecks = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const checkMyPollVoteSoon = useCallback(
    (pollId: string) => {
      if (pollChecks.current.has(pollId)) return;
      pollChecks.current.set(
        pollId,
        setTimeout(() => {
          pollChecks.current.delete(pollId);
          askMyPollVote(pollId);
        }, MY_POLL_VOTE_WAIT_MS),
      );
    },
    [askMyPollVote],
  );

  // Live changes: a vote changed a proof's or a poll's totals (or a poll was closed) → just those change; anything
  // else → load again.
  const onChatChange = useCallback(
    (change: GroupChatChange) => {
      const row = change.message;
      if (change.event === 'UPDATE' && row.id) {
        // 📊 A poll's totals changed: check your own vote on it too (in a moment). (Every message's live update has a
        // poll_counts field; only a poll's has totals in it.)
        if (pollCountsOf(row.poll_counts) !== null) checkMyPollVoteSoon(row.id);
        totalsChanges.current.set(row.id, (totalsChanges.current.get(row.id) ?? 0) + 1);
        setMessages(
          (current) =>
            current?.map((m) =>
              m.id === row.id
                ? {
                    ...m,
                    proof_legit: row.proof_legit ?? m.proof_legit,
                    proof_cap: row.proof_cap ?? m.proof_cap,
                    proof_legacy: row.proof_legacy ?? m.proof_legacy,
                    // A snap was saved or unsaved in the chat.
                    ...('saved_at' in row ? { saved_at: row.saved_at ?? null, saved_by: row.saved_by ?? null } : {}),
                    // 📊 A poll's totals changed, or it was closed (a poll never opens again).
                    ...('poll_counts' in row
                      ? { poll_counts: pollCountsOf(row.poll_counts) ?? m.poll_counts, poll_closed_at: row.poll_closed_at ?? m.poll_closed_at ?? null }
                      : {}),
                  }
                : m,
            ) ?? current,
        );
        return;
      }
      load();
    },
    [load, checkMyPollVoteSoon],
  );

  useFocusEffect(
    useCallback(() => {
      // Back in the chat: Guess Whos that ended while you were away are hidden straight away (even before the
      // reload below comes back, or if it can't).
      moveClock();
      fetchGroup(groupId)
        .then(setGroup)
        .catch(() => setGroup(null));
      fetchGroupChats()
        .then((chats) => setMuted(chats.get(groupId)?.muted ?? false))
        .catch(() => {});
      load();
      // Back from a snap: it shows as opened now.
      loadOpensNow.current();
      const stop = subscribeToGroupChat(groupId, onChatChange);
      const stopReactions = subscribeToReactions(true, load);
      const stopGroup = subscribeToGroup(groupId, () => {
        fetchGroup(groupId)
          .then(setGroup)
          .catch(() => {});
      });
      // A group Guess Who was posted or deleted: load just the Guess Whos again (never the whole chat, which
      // would mark it as read).
      const stopGuesses = subscribeToGroupGuesses(groupId, loadGuesses);
      // While this chat is on screen, its sends show here as bubbles (not in the banner at the top).
      setVisibleScope(`group:${groupId}`);
      const readsTimer = setInterval(() => {
        fetchGroupReads(groupId)
          .then(setReads)
          .catch(() => {});
        loadGuesses();
        loadOpensNow.current();
        setNow(Date.now());
      }, READS_EVERY_MS);
      return () => {
        stop();
        stopReactions();
        stopGroup();
        stopGuesses();
        clearInterval(readsTimer);
        pollChecks.current.forEach((timer) => clearTimeout(timer));
        pollChecks.current.clear();
        // Only if another screen hasn't taken over already.
        if (getVisibleScope() === `group:${groupId}`) setVisibleScope(null);
      };
    }, [groupId, load, onChatChange, loadGuesses, moveClock]),
  );

  // Back in the app with this chat still open (after the phone was locked, or another app): load it again. Live
  // updates that came while the phone was asleep are lost, so without this the messages, the poll totals and a poll
  // that was closed meanwhile would stay old until something else changed.
  useFocusEffect(
    useCallback(() => {
      const subscription = AppState.addEventListener('change', (next) => {
        if (next !== 'active') return;
        moveClock();
        load();
      });
      return () => subscription.remove();
    }, [load, moveClock]),
  );

  // A send that's in: its real message takes the bubble's place (no reload needed).
  useEffect(
    () =>
      onOutboxDone((job) => {
        if (job.state !== 'sent' || job.owner !== userId || !inScope(job, `group:${groupId}`)) return;
        const rows = ((job.rows ?? []) as GroupMessage[]).filter(
          (row) => row && typeof row.id === 'string' && row.group_id === groupId,
        );
        if (rows.length > 0) {
          setMessages((current) => {
            if (current === null) return current;
            const fresh = new Set(rows.map((row) => row.id));
            return [...rows, ...current.filter((m) => !fresh.has(m.id))].sort((a, b) => b.created_at.localeCompare(a.created_at));
          });
        }
        // A Guess Who is not a chat message: the Guess Whos load again.
        if (job.what.kind === 'groupGuess') loadGuesses();
        ackSent(job.key);
      }),
    [groupId, userId, loadGuesses],
  );

  const people = new Map<string, Profile>();
  for (const member of group?.members ?? []) if (member.profile) people.set(member.userId, member.profile);
  // ⭐ Who has Peekaboo+ in this group: one question for everyone in it (lib/plus.ts).
  usePlusFor((group?.members ?? []).map((member) => member.userId));
  const nameOf = (id: string) => {
    const person = people.get(id);
    return person ? person.display_name || person.username : 'Someone';
  };

  // The group Guess Whos still running, and everything in the chat newest first: the messages and the Guess Whos,
  // by when they were sent.
  const shownGuesses = (guesses?.posts ?? []).filter((post) => Date.parse(post.expires_at) > now);
  const items: ChatItem[] =
    messages === null
      ? []
      : [...messages.map((message) => ({ message })), ...shownGuesses.map((guess) => ({ guess }))].sort(
          (a, b) => itemTime(b) - itemTime(a),
        );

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
      sticker={job.what.kind === 'groupSticker' && job.what.sticker ? <ChatSticker id={job.what.sticker} /> : undefined}
    />
  ));

  // Photos, videos, proofs and Guess Whos need their links. A snap's never do (unless it's saved in the chat): the
  // snap viewer opens it first and then gets a one-minute link of its own. (The server wouldn't give one anyway.)
  const paths = [
    ...(messages ?? []).filter((m) => m.kind !== 'snap' || !!m.saved_at).flatMap((m) => [m.media_path, m.poster_path, m.overlay_path]),
    ...shownGuesses.flatMap((post) => [post.media_path, post.poster_path, post.overlay_path]),
  ].filter((p): p is string => !!p && !p.includes('/voice/'));
  const urls = useMediaUrls(paths);

  // Group dares: who has a proof that counts for each one (the group voted legit), and your own newest proof.
  const proofsByDare = new Map<string, Set<string>>();
  const myProofByDare = new Map<string, GroupMessage>();
  for (const m of messages ?? []) {
    if (m.kind === 'proof' && m.dare_id) {
      if (proofCounts(m)) {
        const set = proofsByDare.get(m.dare_id) ?? new Set<string>();
        set.add(m.sender_id);
        proofsByDare.set(m.dare_id, set);
      }
      // The list is newest first.
      if (m.sender_id === userId && !myProofByDare.has(m.dare_id)) myProofByDare.set(m.dare_id, m);
    }
  }

  // Sends what's in the box: it empties at once and the message shows as "Sending…" (lib/outbox.ts sends it in
  // the background, in the order you tapped). A double tap finds the box empty, so it's sent once.
  function send() {
    const body = draft.current.trim();
    if (!body) return;
    sendLater(userId, scope, { kind: 'groupText', groupId, body, replyTo: replyTo?.id ?? null });
    draft.current = '';
    setText('');
    onTextChange('');
    setReplyTo(null);
  }

  function sendVoiceNote(recording: Recording) {
    sendLater(userId, scope, {
      kind: 'groupVoice',
      groupId,
      uri: recording.uri,
      durationMs: recording.durationMs,
      waveform: recording.waveform,
    });
  }

  // 🏷️ Stickers. Peekaboo+ ones are locked in the picker without Peekaboo+ (and the server says no too).
  const plus = usePlus();
  const [stickersOpen, setStickersOpen] = useState(false);
  function sendStickerMessage(sticker: string) {
    setStickersOpen(false);
    if (!canSendSticker(sticker, plus)) {
      router.push('/plus');
      return;
    }
    sendLater(userId, scope, { kind: 'groupSticker', groupId, sticker, body: stickerText(sticker), replyTo: replyTo?.id ?? null });
    Haptics.selectionAsync();
    setReplyTo(null);
  }
  // An emoji from the sticker picker goes as a normal chat message.
  function sendEmoji(emoji: string) {
    setStickersOpen(false);
    sendLater(userId, scope, { kind: 'groupText', groupId, body: emoji, replyTo: replyTo?.id ?? null });
    setReplyTo(null);
  }

  async function sendDare(dare: string): Promise<boolean> {
    sendLater(userId, scope, { kind: 'groupDare', groupId, body: dare.trim() });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showToast('Dared the whole group 🎯');
    return true;
  }

  // 📊 A poll goes out like a text: it shows at once as "Sending…" and the outbox sends it (never twice).
  async function sendPoll(question: string, options: string[]): Promise<boolean> {
    sendLater(userId, scope, { kind: 'groupPoll', groupId, question, options });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showToast('Poll sent to the group 📊');
    return true;
  }

  // A bubble that couldn't be sent: try again, or delete it. (Texts can also go back in the box to change them.)
  function pendingMenu(job: Job) {
    const words = job.what.kind === 'groupText' ? job.what.body : null;
    const canTry = !(job.restored && job.final);
    showOptions({
      title: job.error ?? "Couldn't send",
      options: [
        ...(canTry ? [{ label: 'Try again', onPress: () => retry(job.key) }] : []),
        ...(words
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

  // 🔥 / 🧢 on someone's proof. Tapping the vote you already gave takes it back.
  async function voteOn(proof: GroupMessage, legit: boolean) {
    if (voting.current.has(proof.id)) return;
    voting.current.add(proof.id);
    setBusyVotes((current) => new Set(current).add(proof.id));
    const choice = myVotes.get(proof.id) === legit ? null : legit;
    const changesBefore = totalsChanges.current.get(proof.id) ?? 0;
    try {
      const result = await voteGroupProof(userId, proof.id, choice);
      // Your vote as the server has it now. Older "your votes" answers still on the way are dropped.
      votesRequest.current++;
      setMyVotes((current) => {
        const next = new Map(current);
        if (result.mine === null) next.delete(proof.id);
        else next.set(proof.id, result.mine);
        return next;
      });
      // The new totals – unless a live update came in while your vote was on its way (that one is newer).
      if ((totalsChanges.current.get(proof.id) ?? 0) === changesBefore) {
        totalsChanges.current.set(proof.id, changesBefore + 1);
        setMessages(
          (current) =>
            current?.map((m) =>
              m.id === proof.id ? { ...m, proof_legit: result.legit, proof_cap: result.cap, proof_legacy: result.legacy ?? m.proof_legacy } : m,
            ) ?? current,
        );
      }
      Haptics.selectionAsync();
      showToast(choice === null ? 'Vote taken back' : choice ? 'You said legit 🔥' : 'You called cap 🧢');
    } catch (error) {
      showToast(`Vote not saved – ${friendlyError(error)}`);
      // Maybe you were removed and added back since the chat opened: check your join time again.
      refreshJoin();
    } finally {
      voting.current.delete(proof.id);
      setBusyVotes((current) => {
        const next = new Set(current);
        next.delete(proof.id);
        return next;
      });
    }
  }

  // 📊 Tap an option on a poll: your vote (or it moves there). Tapping your own vote again takes it back. The card
  // waits for the server's answer (a spinner on that option).
  async function votePoll(message: GroupMessage, index: number) {
    if (pollVoting.current.has(message.id)) return;
    pollVoting.current.add(message.id);
    setBusyPolls((current) => new Map(current).set(message.id, index));
    const pick = myPollVotes.get(message.id) === index ? null : index;
    const changesBefore = totalsChanges.current.get(message.id) ?? 0;
    try {
      const result = await voteGroupPoll(userId, message.id, pick);
      // Your vote as the server has it now. Older "your votes" answers still on the way are dropped.
      pollVotesRequest.current++;
      setPollsReady(true);
      setMyPollVotes((current) => {
        const next = new Map(current);
        if (result.mine === null) next.delete(message.id);
        else next.set(message.id, result.mine);
        return next;
      });
      // The new totals – unless a live update came in while your vote was on its way (that one is newer).
      if ((totalsChanges.current.get(message.id) ?? 0) === changesBefore && result.counts.length > 0) {
        totalsChanges.current.set(message.id, changesBefore + 1);
        setMessages(
          (current) =>
            current?.map((m) =>
              m.id === message.id ? { ...m, poll_counts: result.counts, poll_closed_at: m.poll_closed_at ?? result.closedAt } : m,
            ) ?? current,
        );
      }
      Haptics.selectionAsync();
    } catch (error) {
      showToast(`Vote not saved – ${friendlyError(error)}`);
      // Closed, deleted or not yours to see any more (a live update was missed, e.g. while the phone was asleep):
      // load the chat again, so the card shows it's closed (or goes away) instead of asking again and again.
      // Otherwise check which vote you really have (the ✓ here may be from before a vote on your other phone).
      if (pollIsOver(error)) load();
      else askMyPollVote(message.id);
    } finally {
      pollVoting.current.delete(message.id);
      setBusyPolls((current) => {
        const next = new Map(current);
        next.delete(message.id);
        return next;
      });
    }
  }

  // 📊 Close your own poll, for good: nobody can vote after this, and the results stay in the chat.
  async function closePoll(message: GroupMessage) {
    try {
      const closedAt = await closeGroupPoll(userId, message.id);
      // A reload still on its way may have the poll as open: this is newer.
      totalsChanges.current.set(message.id, (totalsChanges.current.get(message.id) ?? 0) + 1);
      setMessages(
        (current) =>
          current?.map((m) =>
            m.id === message.id ? { ...m, poll_closed_at: m.poll_closed_at ?? (closedAt || new Date().toISOString()) } : m,
          ) ?? current,
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast('Poll closed 📊');
    } catch (error) {
      showToast(`Couldn't close the poll – ${friendlyError(error)}`);
      if (pollIsOver(error)) load();
    }
  }

  // The label on a proof: what the group decided so far.
  const proofLabel = (m: GroupMessage) => {
    switch (proofOutcome(m)) {
      case 'legacy':
        return '✅ Did the dare';
      case 'counts':
        return '✅ Legit – it counts';
      case 'tie':
        return '⚖️ Tie – not decided';
      case 'cap':
        return "🧢 Cap – doesn't count";
      default:
        return canVoteOnProof(m, userId, joinedAt) ? '⏳ Legit or cap? Vote!' : '⏳ Waiting for votes';
    }
  };
  // Under the dare, for you: why your proof doesn't count (yet).
  const myProofNote = (m: GroupMessage) => {
    switch (proofOutcome(m)) {
      case 'tie':
        return "⚖️ Your proof is a tie so far – it doesn't count yet";
      case 'cap':
        return '🧢 The group said cap – post new proof?';
      default:
        return '⏳ Your proof is waiting for votes';
    }
  };

  // 🕵️ The camera only offers a Guess Who when it can work here: the group has at least 3 people (with 2, the other
  // person would know it was you) and the server has group Guess Who (the list loaded, not null). Never in the
  // camera for a group dare proof.
  const guessWhoOk = (group?.members.length ?? 0) >= 3 && !guessesMissing;
  const openCamera = (dareId?: string) =>
    router.push({
      pathname: '/camera',
      params: { group: groupId, ...(dareId ? { groupDare: dareId } : guessWhoOk ? { groupGuessOk: '1' } : {}) },
    });

  const pinnedId = group?.pinned_message_id ?? null;

  async function pin(message: GroupMessage | null) {
    try {
      await pinGroupMessage(groupId, message?.id ?? null);
      setGroup((current) => (current ? { ...current, pinned_message_id: message?.id ?? null } : current));
      showToast(message ? 'Pinned to the top 📌' : 'Unpinned');
    } catch (error) {
      Alert.alert('Could not pin', friendlyError(error));
    }
  }

  // 🕵️ Your one guess on a group Guess Who. The answer (who really sent it) is only shown to you.
  // The answer on the card always comes from the server: the guess it has saved for you and who really sent it –
  // never just the name you tapped. (If you already guessed on another phone, that first guess is the one that
  // counts.) Until that answer is back the card stays busy, so a second tap can't send a second guess.
  async function guessWho(post: GroupGuess, choice: string) {
    if (guessingNow.current) return;
    guessingNow.current = true;
    setGuessing(post.id);
    try {
      try {
        await guessMystery(post.id, choice);
      } catch (error) {
        Alert.alert('Could not guess', friendlyError(error));
        // It may have ended or been deleted, or someone may have left: show the Guess Whos as they are now.
        moveClock();
        loadGuesses();
        return;
      }
      // A Guess Who list still on its way (from before your guess) is old news, so it's dropped.
      const request = ++guessesRequest.current;
      const found = await fetchGroupGuesses(groupId);
      if (request === guessesRequest.current) setGuesses(found);
      const saved = found?.posts.find((p) => p.id === post.id);
      if (saved && !saved.mine && saved.my_guess && saved.poster) {
        Haptics.notificationAsync(
          saved.my_guess === saved.poster ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
        );
        setJustRevealed((current) => new Set(current).add(post.id));
      }
    } catch (error) {
      // Your guess is saved, but the answer couldn't be loaded: it shows at the next check.
      console.warn('Could not load the group Guess Whos', error);
    } finally {
      guessingNow.current = false;
      setGuessing(null);
    }
  }

  const removeGuess = (id: string) =>
    setGuesses((current) => (current ? { ...current, posts: current.posts.filter((post) => post.id !== id) } : current));

  // ⋯ on a group Guess Who (or hold its photo). Yours: delete it. Someone else's: report it (nobody is told it was
  // you), and once you've guessed, block whoever sent it. No reply, pin, reactions or profile: it isn't a message.
  function openGuessMenu(post: GroupGuess) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (post.mine) {
      showOptions({
        options: [
          {
            label: 'Delete',
            destructive: true,
            onPress: () =>
              Alert.alert('Delete this Guess Who?', 'It will be gone for everyone.', [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: async () => {
                    try {
                      await deleteMystery(post);
                      removeGuess(post.id);
                      showToast('Deleted 🗑️');
                    } catch (error) {
                      Alert.alert('Could not delete', friendlyError(error));
                    }
                  },
                },
              ]),
          },
        ],
      });
      return;
    }
    const options: SheetOption[] = [
      {
        label: 'Report',
        onPress: () =>
          // Wait for this menu to close before opening the next one.
          setTimeout(
            () =>
              showOptions({
                title: 'Why are you reporting this?',
                message: "Your report is private – whoever posted it won't know it was you. We review every report within 24 hours.",
                options: REPORT_REASONS.map((reason) => ({
                  label: reason.label,
                  onPress: async () => {
                    try {
                      await reportMystery(post.id, reason.code);
                      Alert.alert('Thanks for telling us 💛', 'We will take a look.');
                    } catch (error) {
                      Alert.alert('Could not send report', friendlyError(error));
                    }
                  },
                })),
              }),
            400,
          ),
      },
    ];
    // Blocking is only offered after your guess: before it, it would tell you who it was.
    if (post.poster !== null) {
      options.push({
        label: 'Block whoever posted this',
        destructive: true,
        onPress: () =>
          Alert.alert(
            'Block whoever posted this?',
            "They won't be able to see your stuff or message you, and you'll stop seeing theirs. We won't tell them. (They'll show up in your Blocked accounts list.)",
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Block',
                style: 'destructive',
                onPress: async () => {
                  try {
                    await blockMysteryPoster(post.id);
                    removeGuess(post.id);
                    showToast('Blocked');
                    // Their messages leave the chat too.
                    load();
                  } catch (error) {
                    Alert.alert('Could not block', friendlyError(error));
                  }
                },
              },
            ],
          ),
      });
    }
    showOptions({ options });
  }

  // Your own open of a snap (undefined = you haven't opened it).
  const myOpenOf = (id: string) => snapOpens.get(id)?.find((open) => open.user_id === userId);
  // Under a snap you sent: ✓ Delivered → 👁 Opened by Ana, Ben (or everyone) → Expired after 24 hours. And, like a
  // one-on-one peek, who took a screenshot of it: "📸 Screenshot by Ana".
  const sentSnapStatus = (snap: GroupMessage) => {
    const opens = (snapOpens.get(snap.id) ?? []).filter((open) => open.user_id !== userId);
    const openedBy = opens.map((open) => nameOf(open.user_id));
    const shotBy = opens.filter((open) => open.screenshot_at).map((open) => nameOf(open.user_id));
    const shots = shotBy.length > 0 ? ` · 📸 Screenshot by ${shotBy.join(', ')}` : '';
    const over = !(now - Date.parse(snap.created_at) < GROUP_SNAP_LIFETIME_MS);
    if (openedBy.length === 0) return over ? 'Expired' : '✓ Delivered';
    const who = memberCount > 1 && openedBy.length >= memberCount - 1 ? 'everyone' : openedBy.join(', ');
    return `${over ? 'Expired · opened' : '👁 Opened'} by ${who}${shots}`;
  };

  // 📌 Save a snap in the chat: it becomes a normal photo everyone in the group can open again. Or unsave it.
  async function saveSnap(message: GroupMessage, save: boolean) {
    try {
      const done = await setGroupSnapSaved(message.id, save);
      if (!done) {
        Alert.alert(
          save ? "Can't save this one" : "Can't unsave this one",
          save
            ? 'Snaps can only be saved up to a day after they were sent, by whoever sent it or someone who opened it.'
            : 'Only whoever saved it, or whoever sent it, can unsave it.',
        );
        load();
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(save ? 'Saved in chat 📌 Everyone in the group can open it again' : 'Unsaved – it will disappear');
      const savedAt = save ? new Date().toISOString() : null;
      setMessages(
        (current) =>
          current?.map((m) => (m.id === message.id ? { ...m, saved_at: savedAt, saved_by: save ? userId : null } : m)) ?? current,
      );
    } catch (error) {
      Alert.alert('Something went wrong', friendlyError(error));
    }
  }

  // ↩ Swipe a message to the right (or "Reply" for screen readers): the same as "↩ Reply" in the hold menu below
  // (every message has it there – a Guess Who isn't a message, so it has neither), and the keyboard comes up so you
  // can type your answer straight away.
  function replyBySwipe(message: GroupMessage) {
    setReplyTo(message);
    inputRef.current?.focus();
  }

  function openMessageMenu(message: GroupMessage) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const sender = people.get(message.sender_id);
    // 📋 Copy the words of a message (texts and dares), to paste somewhere else.
    const words = copyableText(message);
    const actions: MessageAction[] = [
      { label: '↩ Reply', onPress: () => setReplyTo(message) },
      ...(words ? [{ label: '📋 Copy', onPress: async () => ((await copyText(words)) === 'copied' ? showToast('Copied') : undefined) }] : []),
      pinnedId === message.id
        ? { label: '📌 Unpin', onPress: () => pin(null) }
        : { label: '📌 Pin to the top', onPress: () => pin(message) },
    ];
    // 👀 A snap: save it in the chat (whoever sent it, or anyone who opened it, within its 24 hours), or unsave it
    // (whoever saved it, or whoever sent it).
    if (canSaveGroupSnap(message, userId, myOpenOf(message.id), now)) {
      actions.push({ label: 'Save in chat 📌', onPress: () => saveSnap(message, true) });
    } else if (canUnsaveGroupSnap(message, userId)) {
      actions.push({ label: 'Unsave', onPress: () => saveSnap(message, false) });
    }
    if (message.sender_id === userId) {
      // 📊 Your own poll that's still open: close it (only the person who made it can).
      const poll = pollOf(message);
      if (poll && !poll.closedAt) {
        actions.push({
          label: '📊 Close poll',
          onPress: () =>
            Alert.alert('Close this poll?', 'Nobody can vote after this. The results stay in the chat.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Close poll', style: 'destructive', onPress: () => void closePoll(message) },
            ]),
        });
      }
      actions.push({
        label: 'Delete for everyone',
        destructive: true,
        onPress: async () => {
          try {
            await deleteGroupMessage(message);
            setMessages((current) => current?.filter((m) => m.id !== message.id) ?? null);
            showToast('Deleted for everyone');
          } catch (error) {
            Alert.alert('Could not delete', friendlyError(error));
          }
        },
      });
    } else if (sender) {
      actions.push(
        { label: '👤 See profile', onPress: () => router.push(`/profile/${sender.id}`) },
        { label: 'Report', onPress: () => report({ user: sender, contentType: 'group_message', contentId: message.id }) },
      );
    }
    setMenuFor({ message, actions });
  }

  // ❤️ Double-tap a message to heart it (like Instagram). Once it has your heart, ONE tap takes it back.
  // `single`: what one tap does on a photo or video (it opens) – it waits a moment to see if a second tap is coming.
  // A photo or video you've hearted still opens on one tap: its heart under it takes the heart back.
  function tapMessage(message: GroupMessage, single?: () => void) {
    const mine = reactions.get(message.id)?.find((r) => r.user_id === userId)?.emoji ?? null;
    if (mine === HEART && !single) {
      lastTap.current = null;
      void react(message, HEART);
      return;
    }
    const last = lastTap.current;
    const at = Date.now();
    if (last && last.id === message.id && at - last.at <= DOUBLE_TAP_MS) {
      if (last.timer !== undefined) clearTimeout(last.timer);
      lastTap.current = null;
      if (mine === HEART) Haptics.selectionAsync();
      else void react(message, HEART);
      return;
    }
    lastTap.current = { id: message.id, at, timer: single ? setTimeout(single, DOUBLE_TAP_MS) : undefined };
  }

  // Reactions show at once. If the server says no, it's taken back with a toast.
  async function react(message: GroupMessage, emoji: string) {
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
      await toggleReaction(userId, message.id, emoji, mine, true);
    } catch (error) {
      put(before);
      showToast(`Couldn't react – ${friendlyError(error)}`);
    }
  }

  // The group's picture: choose one (square), or remove it.
  async function changePhoto(remove = false) {
    try {
      if (remove) {
        await setGroupPhoto(userId, groupId, null);
      } else {
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsEditing: true,
          aspect: [1, 1],
          quality: 0.9,
        });
        if (result.canceled || !result.assets[0]) return;
        await setGroupPhoto(userId, groupId, result.assets[0].uri);
      }
      setGroup(await fetchGroup(groupId));
      showToast(remove ? 'Group photo removed' : 'New group photo 📷');
    } catch (error) {
      Alert.alert('Could not change the photo', friendlyError(error));
    }
  }

  // A short description of any group message, for reply quotes and the pinned banner.
  const previewOf = (m: GroupMessage) =>
    pollOf(m)
      ? pollPreview(m)
      : m.kind === 'text'
        ? (m.body ?? '')
        : m.kind === 'photo'
          ? '📷 Photo'
          : m.kind === 'video'
            ? '🎬 Video'
            : m.kind === 'voice'
              ? '🎤 Voice note'
              : m.kind === 'dare'
                ? `🎯 ${m.body ?? ''}`
                : m.kind === 'sticker'
                  ? '🏷️ Sticker'
                  : m.kind === 'snap'
                    ? m.saved_at
                      ? '📌 Saved snap'
                      : '👀 Snap'
                    : '📸 Dare proof';

  function openGroupMenu() {
    showOptions({
      title: group?.name,
      options: [
        { label: '🔎 Search this chat', onPress: () => setSearch('') },
        { label: '📷 Change group photo', onPress: () => changePhoto() },
        ...(group?.photo_path ? [{ label: 'Remove group photo', onPress: () => changePhoto(true) }] : []),
        { label: '✏️ Change name & people', onPress: () => router.push({ pathname: '/groups/new', params: { group: groupId } }) },
        { label: '👯 Group info & drops', onPress: () => router.push(`/groups/${groupId}`) },
        { label: '🎨 Chat background', onPress: () => setBackgroundOpen(true) },
        {
          label: muted ? '🔔 Unmute group chat' : '🔕 Mute group chat',
          onPress: async () => {
            try {
              await setGroupChatMuted(groupId, !muted);
              setMuted(!muted);
              showToast(muted ? 'Group chat notifications are back on' : 'Group chat muted – no notifications');
            } catch (error) {
              Alert.alert('Could not save', friendlyError(error));
            }
          },
        },
        // 🚪 Leave / 🗑️ Delete (who may delete: the person who made it, or whoever is the only one left).
        ...(group ? leaveOrDeleteOptions(group, userId, showToast) : []),
      ],
    });
  }

  async function runSearch(query: string) {
    const request = ++searchRequest.current;
    setSearch(query);
    if (!query.trim()) {
      setResults(null);
      return;
    }
    try {
      const list = await searchGroupMessages(groupId, query);
      if (request === searchRequest.current) setResults({ query, list });
    } catch (error) {
      if (request === searchRequest.current) Alert.alert('Search failed', friendlyError(error));
    }
  }

  // Tap a search result: jump to it in the chat (if it's one of the loaded messages).
  function jumpTo(message: GroupMessage) {
    const index = items.findIndex((item) => item.message?.id === message.id);
    setSearch(null);
    setResults(null);
    if (index < 0) {
      showToast(`From ${timeAgo(message.created_at)} ago – too far back to jump to`);
      return;
    }
    setTimeout(() => listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 }), 250);
  }

  if (group === null) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Group chat" />
        <EmptyState emoji="💨" title="This group is gone" message="It was deleted, or you're not in it any more." />
      </View>
    );
  }

  // "Seen by": under your newest message, who has read the chat since.
  const myLatest = messages?.find((m) => m.sender_id === userId);
  const seenBy = myLatest
    ? [...reads.entries()].filter(([id, at]) => id !== userId && at >= myLatest.created_at).map(([id]) => nameOf(id))
    : [];
  const memberCount = group?.members.length ?? 0;
  const pinnedMessage = pinnedId ? (messages?.find((m) => m.id === pinnedId) ?? null) : null;
  const openedMedia = viewing && items.some((item) => itemKey(item) === viewing.key) ? viewing.media : null;

  return (
    <View style={styles.fill}>
      <ScreenHeader
        titleContent={
          group ? (
            <Pressable style={styles.headerTitle} onPress={() => router.push(`/groups/${groupId}`)}>
              {group.photo_path ? (
                <Avatar path={group.photo_path} name={group.name} size={32} />
              ) : (
                <GroupFaces members={group.members} size={22} />
              )}
              <View style={styles.headerText}>
                <Text style={styles.headerName} numberOfLines={1}>
                  {group.name}
                </Text>
                <Text style={[styles.headerSub, typing.length > 0 && styles.headerTyping]} numberOfLines={1}>
                  {typing.length > 0
                    ? `${typing.map(nameOf).join(', ')} ${typing.length === 1 ? 'is' : 'are'} typing…`
                    : `${muted ? '🔕 Muted · ' : ''}${memberCount} ${memberCount === 1 ? 'person' : 'people'}`}
                </Text>
              </View>
            </Pressable>
          ) : null
        }
        right={<RoundIconButton icon="ellipsis-horizontal" label="Group chat options" onPress={openGroupMenu} />}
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

          {pinnedMessage && search === null ? (
            <Pressable style={styles.pinned} onPress={() => jumpTo(pinnedMessage)} accessibilityRole="button" accessibilityLabel="Go to the pinned message">
              <Text style={styles.pinnedIcon}>📌</Text>
              <Text style={styles.pinnedText} numberOfLines={1}>
                <Text style={styles.pinnedName}>{pinnedMessage.sender_id === userId ? 'You' : nameOf(pinnedMessage.sender_id)}: </Text>
                {previewOf(pinnedMessage)}
              </Text>
              <Pressable onPress={() => pin(null)} hitSlop={10} accessibilityLabel="Unpin">
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </Pressable>
          ) : null}

          <View style={[styles.fill, background.shown ? styles.clear : null]}>
            {search !== null && search.trim() ? (
              <FlatList
                data={results?.query === search ? results.list : []}
                keyExtractor={(m) => m.id}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.list}
                ListEmptyComponent={
                  results?.query === search ? <Text style={styles.searchEmpty}>Nothing found for “{search.trim()}”</Text> : undefined
                }
                renderItem={({ item }) => (
                  <Pressable style={styles.result} onPress={() => jumpTo(item)} accessibilityRole="button">
                    <Text style={styles.resultName}>
                      {item.sender_id === userId ? 'You' : nameOf(item.sender_id)} · {timeAgo(item.created_at)}
                    </Text>
                    <Text style={styles.resultText} numberOfLines={2}>
                      {pollOf(item) ? pollPreview(item) : item.body}
                    </Text>
                  </Pressable>
                )}
              />
            ) : messages === null ? (
              <ActivityIndicator color={colors.accent} style={styles.loading} />
            ) : items.length === 0 && pending.length === 0 ? (
              <View style={[styles.fill, background.shown ? styles.clear : null]}>
                {/* On a chat background the words sit on a soft card, so they're easy to read. */}
                <View style={background.shown ? styles.emptyCard : null}>
                  <EmptyState
                  emoji="💬"
                  title="Say hi to the group!"
                  message={
                    pollsReady
                      ? 'Text, send a photo 📷 or a voice note 🎤, make a poll 📊, or dare everyone 🚩.'
                      : 'Text, send a photo 📷, a voice note 🎤, or dare everyone 🚩.'
                  }
                />
                </View>
              </View>
            ) : (
              <FlatList
                ref={listRef}
                data={items}
                inverted
                keyExtractor={itemKey}
                contentContainerStyle={styles.list}
                // Swipe the chat and the keyboard goes away, with the message box moving down with it. (Before, the
                // keyboard followed your finger but the message box stayed up until you let go.)
                keyboardDismissMode="on-drag"
                onScrollToIndexFailed={() => showToast('Scroll up a bit and try again')}
                // The list is upside down, so this "header" sits at the very bottom: your sends that aren't in yet.
                ListHeaderComponent={pendingBubbles.length > 0 ? <>{pendingBubbles}</> : undefined}
                renderItem={({ item: entry, index }) => {
                  if (entry.guess) {
                    // 🕵️ A group Guess Who: no name and no picture of who sent it, in the middle of the chat.
                    const post = entry.guess;
                    return (
                      <GroupGuessCard
                        post={post}
                        people={guesses?.people ?? new Map()}
                        now={now}
                        mediaUrl={urls[post.media_path]}
                        posterUrl={post.poster_path ? urls[post.poster_path] : undefined}
                        overlayUrl={post.overlay_path ? urls[post.overlay_path] : undefined}
                        busy={guessing === post.id}
                        animate={justRevealed.has(post.id)}
                        onGuess={(choice) => guessWho(post, choice)}
                        onOpen={() => setViewing({ key: itemKey(entry), media: post })}
                        onMenu={() => openGuessMenu(post)}
                      />
                    );
                  }
                  const item = entry.message;
                  const mine = item.sender_id === userId;
                  // 📊 A poll: drawn as a poll card (older app versions show its text instead).
                  const poll = pollOf(item);
                  const sender = people.get(item.sender_id);
                  const name = nameOf(item.sender_id);
                  // The list is upside down: the row "after" this one on screen is the one before it in time.
                  // A Guess Who in between ends a run of someone's messages (so the name shows again).
                  const older = items[index + 1];
                  const firstOfRun = !older || !older.message || older.message.sender_id !== item.sender_id;
                  const proofs = item.kind === 'dare' ? proofsByDare.get(item.id) ?? new Set<string>() : null;
                  const myProof = item.kind === 'dare' ? myProofByDare.get(item.id) : undefined;
                  const replied = item.reply_to ? messages.find((m) => m.id === item.reply_to) : null;
                  // 👀 A snap that isn't saved: a pill to tap (it opens in the snap viewer), never the picture itself.
                  // A saved snap shows like a normal photo (below).
                  const snapLook =
                    item.kind === 'snap' && !item.saved_at
                      ? groupSnapLook(item, userId, myOpenOf(item.id), joinedAt, now, groupSnapUnshown(userId, item.id, now) !== null)
                      : null;
                  const freshSnap = snapLook === 'new' || snapLook === 'retry';
                  const openSnap = freshSnap || snapLook === 'replay' ? () => router.push(`/snap/${item.id}?group=1`) : undefined;
                  const showMedia = !snapLook && !!item.media_path && item.kind !== 'voice';
                  return (
                    <SwipeToReply onReply={() => replyBySwipe(item)}>
                      <View style={[styles.row, mine ? styles.right : styles.left]}>
                        {!mine ? (
                          <View style={styles.avatarSlot}>
                            {/* Their picture: their story if they have one, otherwise their profile. */}
                            {firstOfRun ? (
                              <StoryAvatar
                                person={sender}
                                size={28}
                                onPress={sender ? () => router.push(`/profile/${sender.id}`) : undefined}
                                label={sender ? `${name}'s profile` : undefined}
                              />
                            ) : null}
                          </View>
                        ) : null}
                        <View style={[styles.bubbleWrap, (item.kind === 'dare' || poll !== null) && styles.dareWrap, mine ? styles.alignRight : styles.alignLeft]}>
                          {/* Their name: a tap opens their profile. (Someone who isn't in the group any more has no
                              profile to open from here.) */}
                          {!mine && firstOfRun ? (
                            sender ? (
                              <View style={styles.senderLine}>
                                <Pressable
                                  onPress={() => router.push(`/profile/${sender.id}`)}
                                  hitSlop={6}
                                  accessibilityRole="link"
                                  accessibilityLabel={`${name}'s profile`}>
                                  <Text style={[styles.sender, ink]}>{name}</Text>
                                </Pressable>
                                {/* The gold "⭐ Plus" badge, as on their profile (nothing for everyone else). */}
                                <PlusStar userId={sender.id} name={name} tiny />
                              </View>
                            ) : (
                              <Text style={[styles.sender, ink]}>{name}</Text>
                            )
                          ) : null}
                          {replied ? (
                            <ReplyQuote name={replied.sender_id === userId ? 'You' : nameOf(replied.sender_id)} text={previewOf(replied)} mine={mine} />
                          ) : null}
                          <Pressable
                            // A poll puts its "Reply" action on its question instead (this one isn't reachable then).
                            {...(poll ? {} : replyActionProps(() => replyBySwipe(item)))}
                            onLongPress={() => openMessageMenu(item)}
                            // A poll's options are buttons of their own: if this were one button for screen readers
                            // (VoiceOver groups everything inside it), they couldn't be reached to vote.
                            accessible={poll ? false : undefined}
                            // A snap's pill opens it on the first tap (or does nothing once it's used up). Everything
                            // else: two quick taps ❤️ it; one tap opens a photo or video.
                            onPress={
                              snapLook
                                ? openSnap
                                : () => tapMessage(item, showMedia ? () => setViewing({ key: item.id, media: item }) : undefined)
                            }
                            accessibilityRole={openSnap || showMedia ? 'button' : undefined}
                            accessibilityLabel={
                              snapLook ? SNAP_WORDS[snapLook] : showMedia ? `Open ${item.media_type === 'video' ? 'video' : 'photo'}` : undefined
                            }
                            // A dare card or a poll fills its space. Everything else is only as wide as it needs to
                            // be – so a short reply doesn't stretch to the width of the quote above it.
                            style={item.kind === 'dare' || poll !== null ? styles.stretch : undefined}>
                            {poll ? (
                              <GroupPollCard
                                poll={poll}
                                myChoice={myPollVotes.get(item.id) ?? null}
                                busy={busyPolls.get(item.id) ?? null}
                                onVote={(choice) => void votePoll(item, choice)}
                                onHold={() => openMessageMenu(item)}
                                onReply={() => replyBySwipe(item)}
                              />
                            ) : item.kind === 'sticker' && item.sticker && isKnownSticker(item.sticker) ? (
                              <ChatSticker id={item.sticker} />
                            ) : item.kind === 'text' || item.kind === 'sticker' ? (
                              <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
                                <Text style={[styles.bubbleText, mine && styles.bubbleTextMine]}>{item.body}</Text>
                              </View>
                            ) : item.kind === 'voice' ? (
                              <VoiceBubble path={item.media_path} durationMs={item.audio_ms ?? 0} waveform={item.waveform} mine={mine} />
                            ) : item.kind === 'dare' && proofs ? (
                              <View style={[styles.dareCard, proofs.size >= memberCount && memberCount > 0 && styles.dareCardDone]}>
                                <Text style={styles.dareLabel}>
                                  🎯 {mine ? 'YOU DARED THE GROUP' : `${name.toUpperCase()} DARED THE GROUP`}
                                </Text>
                                <Text style={styles.dareText}>{item.body}</Text>
                                <Text style={styles.dareNote}>
                                  {proofs.size >= memberCount && memberCount > 0
                                    ? '🔥 Everyone did it!'
                                    : proofs.size === 0
                                      ? 'Nobody has done it yet'
                                      : `${proofs.size} of ${memberCount} did it: ${[...proofs].map((id) => (id === userId ? 'you' : nameOf(id))).join(', ')}`}
                                </Text>
                                {myProof && !proofs.has(userId) ? <Text style={styles.dareNote}>{myProofNote(myProof)}</Text> : null}
                                {proofs.has(userId) ? (
                                  <Text style={styles.dareDone}>✅ You did it</Text>
                                ) : (
                                  <Pressable
                                    onPress={() => openCamera(item.id)}
                                    style={({ pressed }) => [styles.dareButton, pressed && styles.pressed]}
                                    accessibilityRole="button"
                                    accessibilityLabel="Do it and post proof">
                                    <Ionicons name="camera" size={16} color={colors.onAccent} />
                                    <Text style={styles.dareButtonText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                                      Do it · post proof
                                    </Text>
                                  </Pressable>
                                )}
                              </View>
                            ) : snapLook ? (
                              <View style={[styles.snap, freshSnap && styles.snapNew]}>
                                <Ionicons name={SNAP_ICONS[snapLook]} size={16} color={freshSnap ? colors.white : colors.accent} />
                                <Text style={[styles.snapText, freshSnap && styles.snapTextNew]} numberOfLines={1}>
                                  {SNAP_WORDS[snapLook]}
                                </Text>
                              </View>
                            ) : item.media_path ? (
                              <View>
                                {item.kind === 'snap' ? (
                                  <Text style={[styles.proofTag, styles.savedTag]}>
                                    📌 {item.saved_by === userId ? 'Saved by you' : item.saved_by && people.has(item.saved_by) ? `Saved by ${nameOf(item.saved_by)}` : 'Saved snap'}
                                  </Text>
                                ) : null}
                                {item.kind === 'proof' ? (
                                  <Text style={[styles.proofTag, !proofCounts(item) && (proofOutcome(item) === 'cap' ? styles.proofTagCap : styles.proofTagOpen)]}>
                                    {proofLabel(item)}
                                  </Text>
                                ) : null}
                                {item.media_type === 'video' ? (
                                  <VideoClip
                                    uri={urls[item.media_path] ?? ''}
                                    posterUri={item.poster_path ? urls[item.poster_path] : null}
                                    overlayUri={item.overlay_path ? urls[item.overlay_path] : null}
                                    playing={false}
                                    muted
                                    style={styles.media}
                                  />
                                ) : (
                                  <Image source={{ uri: urls[item.media_path] }} style={styles.media} contentFit="cover" transition={150} />
                                )}
                              </View>
                            ) : null}
                          </Pressable>
                      {/* Votes on a proof: the totals, and Legit / Cap for everyone who was in the group when it was
                          posted, except the poster. */}
                          {item.kind === 'proof' && item.proof_legit !== undefined && (!mine || item.proof_legit + (item.proof_cap ?? 0) > 0) ? (
                            <View style={styles.voteRow}>
                              {(item.proof_legit ?? 0) + (item.proof_cap ?? 0) > 0 ? (
                                <Text style={styles.voteTotals}>
                                  🔥 {item.proof_legit ?? 0} · 🧢 {item.proof_cap ?? 0}
                                </Text>
                              ) : null}
                          {mine ? null : !canVoteOnProof(item, userId, joinedAt) ? (
                            <Text style={styles.voteNote}>You joined after this was posted, so you can&apos;t vote on it</Text>
                          ) : (
                            ([true, false] as const).map((legit) => {
                                    const chosen = myVotes.get(item.id) === legit;
                                    const busy = busyVotes.has(item.id);
                                    return (
                                      <Pressable
                                        key={legit ? 'legit' : 'cap'}
                                        onPress={() => voteOn(item, legit)}
                                        disabled={busy}
                                        style={({ pressed }) => [styles.voteButton, chosen && styles.voteButtonChosen, (pressed || busy) && styles.pressed]}
                                        accessibilityRole="button"
                                        accessibilityState={{ selected: chosen, disabled: busy }}
                                        accessibilityLabel={
                                          chosen ? `You said ${legit ? 'legit' : 'cap'}. Tap to take your vote back` : legit ? 'Vote legit' : 'Vote cap'
                                        }>
                                        <Text style={[styles.voteText, chosen && styles.voteTextChosen]}>{legit ? 'Legit 🔥' : 'Cap 🧢'}</Text>
                                      </Pressable>
                                    );
                                  })
                          )}
                            </View>
                          ) : null}
                          <ReactionChips reactions={reactions.get(item.id)} me={userId} onToggle={(emoji) => react(item, emoji)} />
                          <Text style={[styles.time, ink]}>
                            {pinnedId === item.id ? '📌 ' : ''}
                            {timeAgo(item.created_at)}
                            {/* (A snap you sent says Delivered / Opened by instead, like a one-on-one peek.) */}
                            {mine && item.id === myLatest?.id && snapLook !== 'sent' && seenBy.length > 0
                              ? ` · 👁 Seen by ${seenBy.length === memberCount - 1 ? 'everyone' : seenBy.join(', ')}`
                              : ''}
                            {snapLook === 'sent' ? ` · ${sentSnapStatus(item)}` : ''}
                          </Text>
                        </View>
                      </View>
                    </SwipeToReply>
                  );
                }}
              />
            )}

            {replyTo ? (
              <View style={styles.replyBar}>
                <View style={styles.replyBarText}>
                  <Text style={styles.replyBarName} numberOfLines={1}>
                    ↩ Replying to {replyTo.sender_id === userId ? 'yourself' : nameOf(replyTo.sender_id)}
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
            <View style={[styles.inputBar, { paddingBottom: insets.bottom + space.sm }]}>
              <IconButton icon="camera" label="Send a photo or video" background={colors.accent} color={colors.onAccent} onPress={() => openCamera()} />
              <View style={[styles.field, compact && styles.fieldCompact]}>
                <TextInput
                  ref={inputRef}
                  value={text}
                  onChangeText={(value) => {
                    draft.current = value;
                    setText(value);
                    onTextChange(value);
                  }}
                  placeholder="Message…"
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
                    {/* 📊 Only once the server said it has polls. It comes first, so when it shows up it only
                        makes the text box a little narrower – 🚩 and 😊 never move under your finger. */}
                    {pollsReady ? (
                      <IconButton icon="stats-chart" label="Make a poll" size={compact ? 30 : 34} background="transparent" color={colors.purple} onPress={() => setPollOpen(true)} style={[styles.fieldButton, compact && styles.fieldButtonCompact]} />
                    ) : null}
                    <IconButton icon="flag" label="Dare the group" size={compact ? 30 : 34} background="transparent" color={colors.pink} onPress={() => setDareOpen(true)} style={[styles.fieldButton, compact && styles.fieldButtonCompact]} />
                    <IconButton icon="happy" label="Send a sticker" size={compact ? 30 : 34} background="transparent" color={colors.yellow} onPress={() => setStickersOpen(true)} style={[styles.fieldButton, compact && styles.fieldButtonCompact]} />
                  </>
                )}
              </View>
              {text.trim() || !Audio ? (
                <IconButton icon="arrow-up" label="Send" background={text.trim() ? colors.blue : colors.card} onPress={send} />
              ) : (
                <MicButton onRecorded={sendVoiceNote} onHint={showToast} />
              )}
            </View>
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
      <DareComposer visible={dareOpen} friendName="the group" onClose={() => setDareOpen(false)} onSend={sendDare} />
      <PollComposer visible={pollOpen} onClose={() => setPollOpen(false)} onSend={sendPoll} />
      <MessageActions
        visible={menuFor !== null}
        myReaction={menuFor ? (reactions.get(menuFor.message.id)?.find((r) => r.user_id === userId)?.emoji ?? null) : null}
        onReact={(emoji) => menuFor && react(menuFor.message, emoji)}
        actions={menuFor?.actions ?? []}
        onClose={() => setMenuFor(null)}
      />
      <Modal visible={openedMedia !== null} animationType="fade" onRequestClose={() => setViewing(null)}>
        <View style={styles.mediaViewer}>
          {openedMedia?.media_path && urls[openedMedia.media_path] ? (
            openedMedia.media_type === 'video' ? (
              <VideoClip
                uri={urls[openedMedia.media_path]}
                posterUri={openedMedia.poster_path ? urls[openedMedia.poster_path] : null}
                overlayUri={openedMedia.overlay_path ? urls[openedMedia.overlay_path] : null}
                playing
                muted={false}
                contentFit="contain"
                style={styles.fill}
              />
            ) : (
              <ZoomableImage uri={urls[openedMedia.media_path]} contentFit="contain" style={styles.fill} />
            )
          ) : <ActivityIndicator color={colors.white} />}
          <SafeEdge edge="top" style={styles.mediaClose}>
            <Button title="Close media" variant="secondary" small onPress={() => setViewing(null)} />
          </SafeEdge>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  mediaViewer: { flex: 1, backgroundColor: colors.black },
  mediaClose: { position: 'absolute', top: 0, right: 0, padding: space.lg },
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
    marginTop: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.bg + 'E6',
  },
  loading: {
    marginTop: space.xl,
  },
  headerTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    maxWidth: 240,
  },
  headerText: {
    flexShrink: 1,
  },
  headerName: {
    ...font.body,
    fontWeight: '900',
  },
  headerSub: {
    ...font.small,
  },
  headerTyping: {
    color: colors.accent,
    fontWeight: '700',
  },
  pinned: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  pinnedIcon: {
    fontSize: 16,
  },
  pinnedText: {
    ...font.small,
    flex: 1,
    color: colors.text,
  },
  pinnedName: {
    fontWeight: '800',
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
  list: {
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.sm,
  },
  right: {
    justifyContent: 'flex-end',
  },
  left: {
    justifyContent: 'flex-start',
  },
  avatarSlot: {
    width: 28,
  },
  bubbleWrap: {
    maxWidth: '78%',
    gap: 3,
  },
  dareWrap: {
    width: '78%',
  },
  stretch: {
    alignSelf: 'stretch',
  },
  alignRight: {
    alignItems: 'flex-end',
  },
  alignLeft: {
    alignItems: 'flex-start',
  },
  senderLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  sender: {
    ...font.small,
    fontWeight: '800',
    marginLeft: space.sm,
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
  media: {
    width: 220,
    height: 300,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  proofTag: {
    ...font.small,
    color: colors.green,
    fontWeight: '900',
    marginBottom: 4,
  },
  // 👀 A snap pill (like a peek in a one-on-one chat), and the tag on a saved snap.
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
  snapText: {
    ...font.small,
    fontWeight: '700',
    color: colors.accent,
  },
  snapTextNew: {
    color: colors.white,
  },
  savedTag: {
    color: colors.purple,
  },
  proofTagOpen: {
    color: colors.textMuted,
  },
  proofTagCap: {
    color: colors.pink,
  },
  voteRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
  },
  voteTotals: {
    ...font.small,
    fontWeight: '800',
  },
  voteButton: {
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  voteButtonChosen: {
    borderColor: colors.accent,
    backgroundColor: colors.accent,
  },
  voteText: {
    ...font.small,
    color: colors.text,
    fontWeight: '800',
  },
  voteTextChosen: {
    color: colors.onAccent,
  },
  voteNote: {
    ...font.small,
    color: colors.textMuted,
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
  dareCardDone: {
    borderColor: colors.green,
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
  dareNote: {
    ...font.small,
    lineHeight: 18,
  },
  dareDone: {
    ...font.small,
    color: colors.green,
    fontWeight: '900',
  },
  dareButton: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: 11,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.pink,
  },
  dareButtonText: {
    flexShrink: 1,
    color: colors.onAccent,
    fontSize: 14,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.8,
  },
  time: {
    ...font.small,
    fontSize: 11,
    marginHorizontal: space.sm,
  },
  inputBar: {
    backgroundColor: colors.bg,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  // The text box is one rounded pill. The poll, dare and sticker buttons sit inside it on the right (like
  // Instagram), so the box stays wide enough for the words to fit on one line.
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
  fieldCompact: {
    paddingLeft: space.md,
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
  // Still in the middle of the 44pt box.
  fieldButtonCompact: {
    marginBottom: 7,
  },
});
