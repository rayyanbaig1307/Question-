import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { FIRST_LOOK, TITLE_MAX, type JournalLook } from '@/lib/journalLooks';
import { J } from './paper';
import { Choices, CoverDots, Hand, HAND_CHOICES, PaperButton, PaperCard, PaperInput, PaperRow, PaperTitle } from './PaperBits';

type Props = {
  // 'hello' = the welcome card the very first time; 'look' = "make it yours" (the Aa button).
  kind: 'hello' | 'look';
  look: JournalLook;
  onChange: (look: JournalLook) => void;
  // "open the journal" / "done": save what was picked.
  onDone: () => void;
  onCloseBook?: () => void;
  busy: boolean;
  problem: string | null;
  style?: StyleProp<ViewStyle>;
};

// The paper card where you name your journal and pick its cover and handwriting 📓. What you pick shows on the
// book right away; it is saved when you tap the big button.
export function LookCard({ kind, look, onChange, onDone, onCloseBook, busy, problem, style }: Props) {
  const hand = look.hand;
  return (
    <PaperCard style={[styles.card, style]}>
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.inside}>
        <PaperTitle hand={hand} small={kind === 'look'}>
          {kind === 'hello' ? 'hey you.' : 'make it yours'}
        </PaperTitle>
        {kind === 'hello' ? (
          <Hand hand={hand} style={styles.words}>
            This is your journal on Peekaboo. Post what you are up to, write on the page, or tape in a photo. Your friends can flip through it.
          </Hand>
        ) : null}
        <PaperRow hand={hand} name="call it">
          <PaperInput
            hand={hand}
            value={look.title}
            onChangeText={(title) => onChange({ ...look, title })}
            onBlur={() => (look.title.trim() ? null : onChange({ ...look, title: FIRST_LOOK.title }))}
            maxLength={TITLE_MAX}
            placeholder={FIRST_LOOK.title}
            returnKeyType="done"
            accessibilityLabel="Name on the cover"
          />
        </PaperRow>
        <PaperRow hand={hand} name="cover">
          <CoverDots value={look.cover} onPick={(cover) => onChange({ ...look, cover })} />
        </PaperRow>
        <PaperRow hand={hand} name="writing">
          <Choices hand={hand} label="Handwriting" options={HAND_CHOICES} value={look.hand} onPick={(next) => onChange({ ...look, hand: next })} fonts />
        </PaperRow>
        {problem ? (
          <Hand hand={hand} colour={J.warn}>
            {problem}
          </Hand>
        ) : null}
        <View style={styles.buttons}>
          <PaperButton hand={hand} big title={kind === 'hello' ? 'open the journal' : 'done'} onPress={onDone} disabled={busy} />
          {kind === 'look' && onCloseBook ? <PaperButton hand={hand} title="close the book" onPress={onCloseBook} disabled={busy} /> : null}
        </View>
      </ScrollView>
    </PaperCard>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: 0, paddingHorizontal: 0 },
  inside: { paddingVertical: 18, paddingHorizontal: 22 },
  words: { marginBottom: 8 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 8 },
});
