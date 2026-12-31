import Ionicons from '@expo/vector-icons/Ionicons';
import { Image as Picture } from 'expo-image';
import { useCallback, useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { friendlyError } from '@/lib/errors';
import {
  addJournalComment,
  COMMENT_MAX,
  deleteJournalComment,
  deleteJournalEntry,
  editJournalEntry,
  fetchJournalComments,
  JOURNAL_AUDIENCES,
  JOURNAL_MAX,
  journalProblem,
  type JournalAudience,
  type JournalComment,
  type JournalEntry,
  type JournalMark,
} from '@/lib/journal';
import { coverOf, type JournalLook } from '@/lib/journalLooks';
import { EntryArt, type JournalPerson } from './EntryArt';
import { J } from './paper';
import { Choices, Hand, PaperButton, PaperCard, PaperInput, PaperRow } from './PaperBits';
import { PencilHeart } from './PencilHeart';
import { PAPER_DOTS } from './textures';
import { handOf } from '@/lib/journalLooks';

type Props = {
  entry: JournalEntry;
  person: JournalPerson;
  photo?: string;
  look: JournalLook;
  mine: boolean;
  me: string;
  // The width of the screen.
  width: number;
  onClose: () => void;
  onChanged: (entry: JournalEntry) => void;
  onTornOut: (entry: JournalEntry) => void;
  onReport: (entry: JournalEntry) => void;
  // Report someone's comment (the desk shows the list of reasons).
  onReportComment: (comment: JournalComment) => void;
  // Its hearts (null = this server has none yet), a tap on the heart, and "there are now this many comments".
  mark: JournalMark | null;
  onLike: () => void;
  onComments: (count: number) => void;
};

export const WHO_CHOICES = JOURNAL_AUDIENCES.map((choice) => ({ key: choice.key, label: choice.label.toLowerCase() }));

// 🔍 One thing from a journal, seen big (tap anything on a page). All of its words show here, however long, and
// the letters follow the phone's "larger text" setting fully.
// * Leave with the arrow at the top or by tapping the dark part around it. Your changes are saved as you leave.
// * Tap the photo to see all of it on the whole screen.
// * Under it: the comments 💬 – anyone who can see the page can read them and write one.
// Your own: change its words and who sees it, or tear it out (tap twice). Someone else's: report.
export function CloseUp({ entry, person, photo, look, mine, me, width, onClose, onChanged, onTornOut, onReport, onReportComment, mark, onLike, onComments }: Props) {
  const insets = useSafeAreaInsets();
  const hand = look.hand;
  const [body, setBody] = useState(entry.body);
  const [audience, setAudience] = useState<JournalAudience>(entry.audience);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  const post = entry.kind === 'tweet';
  const em = Math.max(15, Math.min(23, width * 0.042));
  const wide = Math.min(560, width - 28);

  // ---- Comments ----
  // undefined = still loading, null = this server has none yet (the part stays hidden).
  const [comments, setComments] = useState<JournalComment[] | null | undefined>(undefined);
  const [words, setWords] = useState('');
  const [sending, setSending] = useState(false);
  const [commentProblem, setCommentProblem] = useState<string | null>(null);
  const loadComments = useCallback(async () => {
    try {
      const list = await fetchJournalComments(entry.id);
      setComments(list);
      if (list) onComments(list.length);
    } catch {
      setComments((now) => now ?? []);
    }
  }, [entry.id, onComments]);
  useEffect(() => {
    let live = true;
    fetchJournalComments(entry.id)
      .then((list) => (live ? setComments(list) : null))
      .catch(() => (live ? setComments([]) : null));
    return () => {
      live = false;
    };
  }, [entry.id]);
  async function send() {
    const text = words.trim();
    if (!text || sending) return;
    const wrong = journalProblem(text, 'everyone');
    if (wrong) return setCommentProblem(wrong);
    setSending(true);
    try {
      await addJournalComment(me, entry.id, text);
      setWords('');
      setCommentProblem(null);
      await loadComments();
    } catch (error) {
      setCommentProblem(friendlyError(error));
    } finally {
      setSending(false);
    }
  }
  async function removeComment(comment: JournalComment) {
    setComments((now) => now?.filter((one) => one.id !== comment.id) ?? now);
    onComments(Math.max(0, (comments?.length ?? 1) - 1));
    try {
      await deleteJournalComment(me, comment.id);
    } catch (error) {
      setCommentProblem(friendlyError(error));
      void loadComments();
    }
  }

  // Leaving: save what you changed, then close. If saving didn't work, the next tap leaves without saving.
  async function leave() {
    if (!mine || busy || failed) return onClose();
    const next = { body: body.trim(), caption: '', audience };
    if (next.body === entry.body && next.audience === entry.audience) return onClose();
    if (!next.body && !entry.photo_path) return setProblem('Write something first.');
    const wrong = journalProblem(next.body, audience);
    if (wrong) return setProblem(wrong);
    setBusy(true);
    try {
      await editJournalEntry(me, entry.id, next);
      onChanged({ ...entry, ...next });
    } catch (error) {
      setProblem(`${friendlyError(error)} Tap back again to leave without saving.`);
      setFailed(true);
      setBusy(false);
    }
  }
  async function tearOut() {
    if (busy) return;
    if (!sure) return setSure(true);
    setBusy(true);
    try {
      await deleteJournalEntry(me, entry);
      onTornOut(entry);
    } catch (error) {
      setProblem(friendlyError(error));
      setBusy(false);
      setSure(false);
    }
  }
  const typed = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setProblem(null);
    setFailed(false);
  };

  // Your own words are changed right where they are: in the little window, on the page, or under the photo.
  const edit = mine
    ? { onChange: typed(setBody), most: JOURNAL_MAX[entry.kind], hint: post ? 'what are you up to?' : entry.kind === 'note' ? 'write anything' : 'add a few words', label: post ? 'The post' : 'Words' }
    : undefined;
  const art = <EntryArt entry={{ ...entry, body: mine ? body : entry.body }} person={person} photo={photo} cover={coverOf(look.cover)} hand={hand} em={em} maxText={2.5} whole edit={edit} />;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={full ? () => setFull(false) : leave} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.veil} behavior={Platform.OS === 'android' ? 'height' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={leave} accessibilityRole="button" accessibilityLabel="Close" />
        {/* On an iPhone the list makes room for the keyboard by itself and rolls the box you type in into sight;
            dragging down puts the keyboard away. */}
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.inside, { paddingTop: insets.top + 56, paddingBottom: insets.bottom + 26 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}>
          {/* A piece of the page with the thing on it. With a photo: tap to see all of it. */}
          {photo ? (
            <Pressable onPress={() => setFull(true)} style={[styles.paper, { width: wide, paddingVertical: 2.2 * em, paddingHorizontal: 1.8 * em }]} accessibilityRole="imagebutton" accessibilityLabel="See the whole photo">
              <Image source={PAPER_DOTS} resizeMode="repeat" style={styles.fill} />
              {art}
            </Pressable>
          ) : (
            <View style={[styles.paper, { width: wide, paddingVertical: 2.2 * em, paddingHorizontal: 1.8 * em }]}>
              <Image source={PAPER_DOTS} resizeMode="repeat" style={styles.fill} />
              {art}
            </View>
          )}
          <PaperCard flat style={{ width: wide, marginTop: 14 }}>
            {mine ? (
              <>
                <Hand hand={hand} size={15} style={styles.tip}>
                  tap the words above to change them
                </Hand>
                <PaperRow hand={hand} name="who sees">
                  <Choices hand={hand} label="Who sees it" options={WHO_CHOICES} value={audience} onPick={typed(setAudience)} />
                </PaperRow>
              </>
            ) : null}
            {problem ? (
              <Hand hand={hand} colour={J.warn}>
                {problem}
              </Hand>
            ) : null}
            <View style={styles.buttons}>
              {mark ? (
                <View style={styles.heart}>
                  <PencilHeart on={mark.liked} count={mark.likes} size={26} family={handOf(hand).family} onPress={onLike} what={entry.body || 'this photo'} />
                </View>
              ) : null}
              {mine ? (
                <PaperButton hand={hand} title={sure ? 'sure? tap again' : 'tear it out'} onPress={tearOut} disabled={busy} warn={sure} />
              ) : (
                <PaperButton hand={hand} title="report" onPress={() => onReport(entry)} />
              )}
            </View>

            {comments === null ? null : (
              <View style={styles.comments}>
                <Hand hand={hand} colour={J.cardHot}>
                  {comments === undefined ? 'comments' : comments.length === 1 ? '1 comment' : `${comments.length} comments`}
                </Hand>
                {(comments ?? []).map((comment) => {
                  const name = comment.display_name || comment.username;
                  const own = comment.user_id === me;
                  return (
                    <View key={comment.id} style={styles.comment}>
                      <Avatar path={comment.avatar_path} name={name} size={30} />
                      <View style={styles.commentWords}>
                        <Hand hand={hand} size={15} colour={J.cardHot}>
                          {name}
                        </Hand>
                        <Hand hand={hand} size={18}>
                          {comment.body}
                        </Hand>
                      </View>
                      {own || mine ? (
                        <Pressable onPress={() => removeComment(comment)} hitSlop={10} style={styles.commentDo} accessibilityRole="button" accessibilityLabel={`Delete the comment by ${name}`}>
                          <Ionicons name="close" size={18} color={J.cardInk} />
                        </Pressable>
                      ) : null}
                      {own ? null : (
                        <Pressable onPress={() => onReportComment(comment)} hitSlop={10} style={styles.commentDo} accessibilityRole="button" accessibilityLabel={`Report the comment by ${name}`}>
                          <Ionicons name="flag-outline" size={16} color={J.cardInk} />
                        </Pressable>
                      )}
                    </View>
                  );
                })}
                <PaperInput
                  hand={hand}
                  value={words}
                  onChangeText={(value) => {
                    setWords(value);
                    setCommentProblem(null);
                  }}
                  maxLength={COMMENT_MAX}
                  multiline
                  scrollEnabled={false}
                  placeholder="write a comment"
                  accessibilityLabel="Write a comment"
                />
                {commentProblem ? (
                  <Hand hand={hand} colour={J.warn}>
                    {commentProblem}
                  </Hand>
                ) : null}
                {words.trim() ? <PaperButton hand={hand} big title="send" onPress={send} disabled={sending} label="Send the comment" /> : null}
              </View>
            )}
          </PaperCard>
        </ScrollView>

        {/* The way out, always in sight. */}
        <Pressable onPress={leave} hitSlop={12} style={[styles.back, { top: insets.top + 8 }]} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={26} color="rgba(247,239,220,0.95)" />
        </Pressable>

        {/* The whole photo on the whole screen. Tap anywhere to put it away. */}
        {full && photo ? (
          <Pressable style={[StyleSheet.absoluteFill, styles.full]} onPress={() => setFull(false)} accessibilityRole="button" accessibilityLabel="Close the photo">
            <Picture source={photo} style={StyleSheet.absoluteFill} contentFit="contain" accessibilityLabel={entry.body || 'Photo'} />
            <View style={[styles.back, { top: insets.top + 8 }]} pointerEvents="none">
              <Ionicons name="close" size={26} color="#ffffff" />
            </View>
          </Pressable>
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  veil: { flex: 1, backgroundColor: 'rgba(5,10,10,0.77)' },
  scroll: { flex: 1 },
  inside: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  paper: { backgroundColor: J.paper, borderRadius: 4, overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 4 },
  back: { position: 'absolute', left: 12, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
  full: { backgroundColor: '#000000' },
  tip: { opacity: 0.6 },
  heart: { minHeight: 44, justifyContent: 'center', marginRight: 22 },
  comments: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: 'rgba(38,48,79,0.2)' },
  comment: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 6 },
  commentWords: { flex: 1, minWidth: 0 },
  commentDo: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', opacity: 0.6 },
});
