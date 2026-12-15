import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useOverlays } from '@/components/Overlays';
import { SoundButton } from '@/components/SoundButton';
import { setPostSound, usePostSound } from '@/lib/postSound';
import { pickSound, SOUND_PICKER_AVAILABLE, soundLabel, soundProblem, uploadSound } from '@/lib/sounds';
import { colors, font, radius, space } from '@/theme';

// 🔊 On the screens where you make a post: "Add a sound" (optional). It opens the phone's file picker; the sound
// you pick is uploaded at once and kept in lib/postSound.ts until the post is sent. Once picked you can play it,
// tap the row to pick another, or ✕ to take it off.
// Hidden on an app build without the file picker.
export function AddSound({ userId }: { userId: string }) {
  const sound = usePostSound();
  const { showToast } = useOverlays();
  const [busy, setBusy] = useState(false);

  if (!SOUND_PICKER_AVAILABLE) return null;

  async function pick() {
    if (busy) return;
    try {
      const file = await pickSound();
      if (!file) return;
      const problem = soundProblem(file);
      if (problem) {
        showToast(problem);
        return;
      }
      setBusy(true);
      const path = await uploadSound(userId, file);
      setPostSound({ path, name: soundLabel(file.name) });
    } catch (error) {
      showToast(error instanceof Error && error.message ? error.message : "That sound couldn't be added. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.row}>
      <Pressable
        onPress={pick}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={sound ? `Sound: ${sound.name}` : 'Add a sound'}
        accessibilityHint={sound ? 'Opens your files to pick another sound' : 'Optional. Pick a sound file from your phone. People hear it when they tap play'}
        style={({ pressed }) => [styles.picked, pressed && styles.pressed]}>
        <View style={styles.icon}>
          {busy ? <ActivityIndicator size="small" color={colors.text} /> : <Ionicons name="volume-medium-outline" size={20} color={colors.text} />}
        </View>
        <View style={styles.words}>
          <Text style={styles.title} numberOfLines={1}>
            {busy ? 'Adding your sound…' : sound ? sound.name : 'Add a sound'}
          </Text>
          <Text style={styles.small} numberOfLines={1}>
            {sound ? 'Tap to pick another' : 'Optional · only sound that is yours'}
          </Text>
        </View>
      </Pressable>
      {sound && !busy ? (
        <>
          <SoundButton path={sound.path} label="Play" />
          <Pressable onPress={() => setPostSound(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove the sound" style={styles.remove}>
            <Ionicons name="close" size={18} color={colors.textFaint} />
          </Pressable>
        </>
      ) : sound || busy ? null : (
        <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    minHeight: 56,
  },
  picked: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  pressed: {
    opacity: 0.7,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: {
    flex: 1,
    gap: 1,
  },
  title: {
    ...font.body,
    fontWeight: '800',
  },
  small: {
    ...font.small,
  },
  remove: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
