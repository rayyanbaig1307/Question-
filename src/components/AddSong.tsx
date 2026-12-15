import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { setPostSong, usePostSong } from '@/lib/postSong';
import { SONGS_ON } from '@/lib/songs';
import { colors, font, radius, space } from '@/theme';

// 🎵 On the screens where you make a post: "Add a song" (optional). Once picked it shows the song, and you can
// tap it to change it or ✕ to take it off. The song itself is picked on song.tsx and kept in lib/postSong.ts.
export function AddSong() {
  const song = usePostSong();
  const open = () => router.push({ pathname: '/song', params: { for: 'post' } });

  // Music is switched off (lib/songs.ts): no "Add a song" row.
  if (!SONGS_ON) return null;

  if (!song) {
    return (
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel="Add a song"
        accessibilityHint="Optional. Friends hear a 30-second preview when they open your post"
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        <View style={styles.note}>
          <Ionicons name="musical-notes-outline" size={20} color={colors.text} />
        </View>
        <View style={styles.words}>
          <Text style={styles.title}>Add a song</Text>
          <Text style={styles.small}>Optional</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
      </Pressable>
    );
  }

  return (
    <View style={styles.row}>
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={`Song: ${song.title} by ${song.artist}`}
        accessibilityHint="Opens the song search to change it"
        style={({ pressed }) => [styles.picked, pressed && styles.pressed]}>
        <Image source={{ uri: song.artworkUrl }} style={styles.art} contentFit="cover" />
        <View style={styles.words}>
          <Text style={styles.title} numberOfLines={1}>
            🎵 {song.title}
          </Text>
          <Text style={styles.small} numberOfLines={1}>
            {song.artist}
          </Text>
        </View>
      </Pressable>
      <Pressable onPress={() => setPostSong(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove the song" style={styles.remove}>
        <Ionicons name="close" size={18} color={colors.textFaint} />
      </Pressable>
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
  note: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  art: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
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
