import { useState } from 'react';
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { friendlyError } from '@/lib/errors';
import { CAPTION_MAX, deleteJournalEntry, editJournalEntry, JOURNAL_AUDIENCES, JOURNAL_MAX, journalProblem, type JournalAudience, type JournalEntry } from '@/lib/journal';
import { coverOf, type JournalLook } from '@/lib/journalLooks';
import { EntryArt, type JournalPerson } from './EntryArt';
import { J } from './paper';
import { Choices, Hand, PaperButton, PaperCard, PaperInput, PaperRow } from './PaperBits';
import { PAPER_DOTS } from './textures';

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
};

export const WHO_CHOICES = JOURNAL_AUDIENCES.map((choice) => ({ key: choice.key, label: choice.label.toLowerCase() }));

// 🔍 One thing from a journal, seen big (tap anything on a page). All of its words show here, however long, and
// the letters follow the phone's "larger text" setting fully.
// Your own: change its words and who sees it, or tear it out (tap twice). Someone else's: close or report.
export function CloseUp({ entry, person, photo, look, mine, me, width, onClose, onChanged, onTornOut, onReport }: Props) {
  const insets = useSafeAreaInsets();
  const hand = look.hand;
  const [body, setBody] = useState(entry.body);
  const [caption, setCaption] = useState(entry.caption ?? '');
  const [audience, setAudience] = useState<JournalAudience>(entry.audience);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const post = entry.kind === 'tweet';
  const em = Math.max(15, Math.min(23, width * 0.042));
  const wide = Math.min(560, width - 28);

  async function done() {
    if (!mine || busy) return onClose();
    const next = { body: body.trim(), caption: post ? caption.trim() : '', audience };
    if (next.body === entry.body && next.caption === (entry.caption ?? '') && next.audience === entry.audience) return onClose();
    if (!next.body && !entry.photo_path) return setProblem('Write something first.');
    const wrong = journalProblem(`${next.body}\n${next.caption}`, audience);
    if (wrong) return setProblem(wrong);
    setBusy(true);
    try {
      await editJournalEntry(me, entry.id, next);
      onChanged({ ...entry, ...next });
    } catch (error) {
      setProblem(friendlyError(error));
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
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={done} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.veil} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={done} accessibilityRole="button" accessibilityLabel="Close" />
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.inside, { paddingTop: insets.top + 26, paddingBottom: insets.bottom + 26 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {/* A piece of the page with the thing on it. */}
          <View style={[styles.paper, { width: wide, paddingVertical: 2.2 * em, paddingHorizontal: 1.8 * em }]}>
            <Image source={PAPER_DOTS} resizeMode="repeat" style={styles.fill} />
            <EntryArt entry={{ ...entry, body: mine ? body : entry.body, caption: mine ? caption : entry.caption }} person={person} photo={photo} cover={coverOf(look.cover)} hand={hand} em={em} maxText={2.5} whole />
          </View>
          <PaperCard flat style={{ width: wide, marginTop: 14 }}>
            {mine ? (
              <>
                <PaperInput
                  hand={hand}
                  value={body}
                  onChangeText={typed(setBody)}
                  maxLength={JOURNAL_MAX[entry.kind]}
                  multiline
                  placeholder={post ? 'what are you up to?' : entry.kind === 'note' ? 'write anything' : 'add a few words'}
                  accessibilityLabel={post ? 'The post' : 'Words'}
                />
                {post ? (
                  <PaperInput hand={hand} value={caption} onChangeText={typed(setCaption)} maxLength={CAPTION_MAX} multiline placeholder="add a few words under it" accessibilityLabel="Words under it" />
                ) : null}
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
              <PaperButton hand={hand} big title={mine ? 'done' : 'close'} onPress={done} disabled={busy} />
              {mine ? (
                <PaperButton hand={hand} title={sure ? 'sure? tap again' : 'tear it out'} onPress={tearOut} disabled={busy} warn={sure} />
              ) : (
                <PaperButton hand={hand} title="report" onPress={() => onReport(entry)} />
              )}
            </View>
          </PaperCard>
        </ScrollView>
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
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 8 },
});
