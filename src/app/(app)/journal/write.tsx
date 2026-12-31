import { Caveat_700Bold } from '@expo-google-fonts/caveat/700Bold';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFonts } from 'expo-font';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { HAND, paper } from '@/components/journal/paper';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { addToJournal, editJournalEntry, fetchJournalEntry, journalProblem, JOURNAL_AUDIENCES, JOURNAL_MAX, type JournalAudience, type JournalKind } from '@/lib/journal';
import { colors, font, radius, space } from '@/theme';

const TITLES: Record<JournalKind, string> = { tweet: 'Post', note: 'Write', photo: 'Photo' };
const HINTS: Record<JournalKind, string> = { tweet: 'What’s happening?', note: 'Dear journal…', photo: 'Say something about it (you don’t have to)' };

// Add something to your journal 📓: `kind` = a post, writing on the page, or a photo. Pick who sees it, then Add.
// `entry`: change something that is already there (its words and who sees it; the photo stays).
export default function WriteInJournal() {
  const params = useLocalSearchParams<{ kind?: string; entry?: string }>();
  const kind: JournalKind = params.kind === 'note' || params.kind === 'photo' ? params.kind : 'tweet';
  const editing = params.entry;
  const { userId, profile } = useMe();
  const { showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  useFonts({ Caveat_700Bold });
  const [text, setText] = useState('');
  const [audience, setAudience] = useState<JournalAudience>('friends');
  const [photo, setPhoto] = useState<string | null>(null);
  // Changing something: does it have a photo already? (null = still loading it)
  const [hadPhoto, setHadPhoto] = useState<boolean | null>(editing ? null : false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) return;
    let onScreen = true;
    fetchJournalEntry(editing)
      .then((entry) => {
        if (!onScreen) return;
        if (!entry) {
          setProblem('That page is gone.');
          return;
        }
        setText(entry.body);
        setAudience(entry.audience);
        setHadPhoto(!!entry.photo_path);
      })
      .catch((error) => onScreen && setProblem(friendlyError(error)));
    return () => {
      onScreen = false;
    };
  }, [editing]);

  const left = JOURNAL_MAX[kind] - text.length;
  const hasPhoto = !!photo || hadPhoto === true;
  const empty = kind === 'photo' ? !hasPhoto : text.trim().length === 0 && !hasPhoto;
  const ready = !empty && left >= 0 && hadPhoto !== null;

  async function choosePhoto() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (!result.canceled && result.assets[0]) setPhoto(result.assets[0].uri);
  }
  async function takePhoto() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Camera is off', 'Allow camera access for Peekaboo in your phone settings to take a photo.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (!result.canceled && result.assets[0]) setPhoto(result.assets[0].uri);
  }

  async function save() {
    if (!ready || sending) return;
    const wrong = journalProblem(text, audience);
    if (wrong) {
      setProblem(wrong);
      return;
    }
    setSending(true);
    try {
      if (editing) await editJournalEntry(userId, editing, text, audience);
      else await addToJournal(userId, { kind, body: text, audience, localPhoto: photo });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(editing ? 'Saved' : 'Added to your journal 📓');
      if (editing) router.back();
      else router.dismissTo({ pathname: '/journal/[id]', params: { id: userId, newest: '1' } });
    } catch (error) {
      setProblem(friendlyError(error));
      setSending(false);
    }
  }

  const name = profile?.display_name || profile?.username || 'You';
  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader
        title={editing ? 'Change it' : TITLES[kind]}
        right={<PillButton title={editing ? 'Save' : 'Add'} small onPress={save} loading={sending} disabled={!ready} />}
      />
      <ScrollView
        style={styles.fill}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
        <View style={styles.sheet}>
          {kind === 'tweet' ? (
            <View style={styles.author}>
              <Avatar path={profile?.avatar_path ?? null} name={name} size={40} />
              <View style={styles.names}>
                <Text style={styles.name} numberOfLines={1}>{name}</Text>
                <Text style={styles.handle} numberOfLines={1}>@{profile?.username}</Text>
              </View>
            </View>
          ) : null}
          {photo ? (
            <View>
              <Image source={photo} style={styles.photo} contentFit="cover" accessibilityLabel="Your photo" />
              <Pressable onPress={() => setPhoto(null)} hitSlop={8} style={styles.remove} accessibilityRole="button" accessibilityLabel="Remove the photo">
                <Ionicons name="close" size={18} color="#FFFFFF" />
              </Pressable>
            </View>
          ) : null}
          {kind !== 'note' && !editing && !photo ? (
            <View style={styles.pickers}>
              <Picker icon="image-outline" label="Photos" onPress={choosePhoto} />
              <Picker icon="camera-outline" label="Camera" onPress={takePhoto} />
            </View>
          ) : null}
          <TextInput
            value={text}
            onChangeText={(value) => {
              setText(value);
              setProblem(null);
            }}
            placeholder={HINTS[kind]}
            placeholderTextColor={paper.faint}
            selectionColor={paper.red}
            keyboardAppearance="light"
            multiline
            autoFocus={kind !== 'photo'}
            scrollEnabled={false}
            style={[styles.input, kind === 'tweet' ? styles.postInput : styles.handInput]}
            accessibilityLabel="Your words"
          />
          <Text style={[styles.left, left < 0 ? styles.leftOver : null]}>{left < 40 ? left : ''}</Text>
        </View>
        {problem ? <Text style={styles.problem}>{problem}</Text> : null}
        <Text style={styles.who}>Who can see it?</Text>
        <View style={styles.chips}>
          {JOURNAL_AUDIENCES.map((choice) => {
            const on = audience === choice.key;
            return (
              <Pressable
                key={choice.key}
                onPress={() => {
                  setAudience(choice.key);
                  setProblem(null);
                }}
                style={[styles.chip, on ? styles.chipOn : null]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={choice.label}>
                <Ionicons name={choice.icon} size={16} color={on ? colors.onAccent : colors.text} />
                <Text style={[styles.chipWord, on ? styles.chipWordOn : null]}>{choice.label}</Text>
              </Pressable>
            );
          })}
        </View>
        {audience === 'everyone' && profile?.is_private ? (
          <Text style={styles.small}>Your account is private, so “Everyone” means your followers.</Text>
        ) : null}
        <View style={{ height: insets.bottom + space.lg }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Picker({ icon, label, onPress }: { icon: 'image-outline' | 'camera-outline'; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.picker} accessibilityRole="button" accessibilityLabel={label === 'Photos' ? 'Add a photo from Photos' : 'Take a photo'}>
      <Ionicons name={icon} size={20} color={paper.ink} />
      <Text style={styles.pickerWord}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  body: { padding: space.lg, gap: space.md },
  sheet: { backgroundColor: paper.page, borderRadius: radius.md, padding: space.lg, gap: space.md },
  author: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  names: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, fontWeight: '800', color: paper.windowText },
  handle: { fontSize: 14, color: paper.windowMuted },
  input: { minHeight: 130, textAlignVertical: 'top', padding: 0 },
  postInput: { fontSize: 18, lineHeight: 25, fontWeight: '500', color: paper.windowText },
  handInput: { fontFamily: HAND, fontSize: 28, lineHeight: 33, color: paper.ink },
  pickers: { flexDirection: 'row', gap: space.sm },
  picker: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: radius.sm, borderWidth: 1, borderColor: 'rgba(29,36,64,0.25)' },
  pickerWord: { fontSize: 15, fontWeight: '700', color: paper.ink },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: radius.sm },
  remove: { position: 'absolute', top: 8, right: 8, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.6)' },
  left: { alignSelf: 'flex-end', fontSize: 13, color: paper.faint },
  leftOver: { color: paper.red, fontWeight: '700' },
  problem: { ...font.small, color: colors.red },
  who: { ...font.label },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: colors.card },
  chipOn: { backgroundColor: colors.accent },
  chipWord: { fontSize: 15, fontWeight: '700', color: colors.text },
  chipWordOn: { color: colors.onAccent },
  small: { ...font.small },
});
