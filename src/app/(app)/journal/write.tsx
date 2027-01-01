import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Desk } from '@/components/journal/Book';
import { WHO_CHOICES } from '@/components/journal/CloseUp';
import { useJournalFonts } from '@/components/journal/fonts';
import { J } from '@/components/journal/paper';
import { Choices, Hand, PaperButton, PaperCard, PaperInput, PaperRow, PaperTitle } from '@/components/journal/PaperBits';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { addToJournal, journalProblem, JOURNAL_MAX, type JournalAudience, type JournalKind } from '@/lib/journal';
import { setJustAdded } from '@/lib/journalJustAdded';
import { handOf } from '@/lib/journalLooks';

const KINDS: { key: JournalKind; label: string }[] = [
  { key: 'tweet', label: 'post it' },
  { key: 'note', label: 'write on the page' },
  { key: 'photo', label: 'tape in a photo' },
];
const HINTS: Record<JournalKind, string> = { tweet: 'what are you up to?', note: 'write anything', photo: 'a few words under it' };

// "what's new?" 📓 – the paper card for adding to your journal: post it (a little window taped on the page), write
// on the page, or tape in a photo. Pick who sees it – friends is already picked – then tape it in.
// `kind`: which of the three is picked at the start. `hand`: your journal's handwriting.
export default function WriteInJournal() {
  const params = useLocalSearchParams<{ kind?: string; hand?: string }>();
  const { userId, profile } = useMe();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const fontsReady = useJournalFonts();
  const hand = handOf(params.hand).id;
  const [kind, setKind] = useState<JournalKind>(params.kind === 'note' || params.kind === 'photo' ? params.kind : 'tweet');
  const [text, setText] = useState('');
  const [audience, setAudience] = useState<JournalAudience>('friends');
  const [photo, setPhoto] = useState<string | null>(null);
  // The picked photo's shape: how wide it is for its height (4:3 until it has loaded).
  const [shape, setShape] = useState(4 / 3);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const left = JOURNAL_MAX[kind] - text.length;
  const hasPhoto = kind !== 'note' && !!photo;

  async function choosePhoto() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (!result.canceled && result.assets[0]) {
      setPhoto(result.assets[0].uri);
      setProblem(null);
    }
  }
  async function takePhoto() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Camera is off', 'Allow camera access for Peekaboo in your phone settings to take a photo.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (!result.canceled && result.assets[0]) {
      setPhoto(result.assets[0].uri);
      setProblem(null);
    }
  }

  async function save() {
    if (sending) return;
    if (kind === 'photo' && !hasPhoto) return setProblem('Pick a photo first.');
    if (!text.trim() && !hasPhoto) return setProblem('Write something first.');
    if (left < 0) return setProblem('That is too long – make it a bit shorter.');
    const wrong = journalProblem(text, audience);
    if (wrong) return setProblem(wrong);
    setSending(true);
    try {
      // The photo is made smaller and saved again as a fresh picture first, which leaves out where it was taken.
      const id = await addToJournal(userId, { kind, body: text, audience, localPhoto: hasPhoto ? photo : null });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // Back to the journal you came from (its own screen, or Home's Journal tab); it opens at the new thing.
      setJustAdded(id);
      router.back();
    } catch (error) {
      setProblem(friendlyError(error));
      setSending(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Desk />
      {fontsReady ? (
        <ScrollView
          contentContainerStyle={[styles.body, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
          <PaperCard style={{ width: Math.min(430, width - 28) }}>
            <PaperTitle hand={hand} small>
              what’s new?
            </PaperTitle>
            <Choices
              hand={hand}
              label="What to add"
              options={KINDS}
              value={kind}
              onPick={(next) => {
                setKind(next);
                setProblem(null);
              }}
            />
            <PaperInput
              hand={hand}
              value={text}
              onChangeText={(value) => {
                setText(value);
                setProblem(null);
              }}
              placeholder={HINTS[kind]}
              multiline
              autoFocus={kind !== 'photo'}
              scrollEnabled={false}
              style={styles.input}
              accessibilityLabel="Your words"
            />
            {left < 40 ? (
              <Hand hand={hand} size={15} colour={left < 0 ? J.warn : J.cardInk} style={styles.left}>
                {left}
              </Hand>
            ) : null}
            {kind === 'note' ? null : photo ? (
              <View style={styles.photoRow}>
                <View style={styles.print}>
                  {/* The whole photo in its own shape (tall or wide), never cut. */}
                  <Image
                    source={photo}
                    style={shape >= 1 ? { width: 150, height: 150 / shape } : { width: 170 * shape, height: 170 }}
                    contentFit="contain"
                    onLoad={(e) => (e.source?.width && e.source?.height ? setShape(Math.min(2.5, Math.max(0.4, e.source.width / e.source.height))) : null)}
                    accessibilityLabel="Your photo"
                  />
                </View>
                <PaperButton hand={hand} title="take it off" onPress={() => setPhoto(null)} label="Remove the photo" />
              </View>
            ) : (
              <View style={styles.buttons}>
                <PaperButton hand={hand} title="pick a photo" onPress={choosePhoto} label="Add a photo from Photos" />
                <PaperButton hand={hand} title="use the camera" onPress={takePhoto} label="Take a photo" />
              </View>
            )}
            <PaperRow hand={hand} name="who sees">
              <Choices
                hand={hand}
                label="Who sees it"
                options={WHO_CHOICES}
                value={audience}
                onPick={(next) => {
                  setAudience(next);
                  setProblem(null);
                }}
              />
            </PaperRow>
            {audience === 'everyone' && profile?.is_private ? (
              <Hand hand={hand} size={16} style={styles.small}>
                Your account is private, so “everyone” means your followers.
              </Hand>
            ) : null}
            {problem ? (
              <Hand hand={hand} colour={J.warn}>
                {problem}
              </Hand>
            ) : null}
            <View style={styles.buttons}>
              <PaperButton hand={hand} big title={kind === 'note' ? 'write it in' : 'tape it in'} onPress={save} disabled={sending} />
              <PaperButton hand={hand} title="not now" onPress={() => router.back()} disabled={sending} />
            </View>
          </PaperCard>
        </ScrollView>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#182828' },
  body: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  input: { minHeight: 92, textAlignVertical: 'top' },
  left: { alignSelf: 'flex-end', opacity: 0.8 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 6 },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 12 },
  print: { padding: 5, backgroundColor: '#ffffff', boxShadow: '0 3px 10px rgba(45,32,18,0.33)', transform: [{ rotate: '-1.2deg' }] },
  small: { opacity: 0.8 },
});
