import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { paper } from '@/components/journal/paper';
import { countJournal } from '@/lib/journal';
import { colors, font, radius, space } from '@/theme';

// 📓 The little book on a profile: tap it to open the journal. On someone else's profile it only shows when they
// shared something with you. Nothing at all while the server has no journals yet.
export function JournalCard({ person, name, isMe, active }: { person: string; name: string; isMe: boolean; active: boolean }) {
  const [found, setFound] = useState<{ person: string; count: number | null } | null>(null);
  useEffect(() => {
    if (!active) return;
    let onScreen = true;
    countJournal(person)
      .then((count) => onScreen && setFound({ person, count }))
      .catch((error) => console.warn('Could not look for the journal', error));
    return () => {
      onScreen = false;
    };
  }, [active, person]);
  const count = found?.person === person ? found.count : null;
  if (count === null || (!isMe && count === 0)) return null;
  const title = isMe ? 'My journal' : `${name}’s journal`;
  const line = count === 0 ? 'Post, write or add photos' : count === 1 ? '1 thing inside' : `${count} things inside`;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/journal/[id]', params: { id: person } })}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${line}`}>
      <LinearGradient colors={paper.cover} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.book}>
        <View style={styles.band} />
      </LinearGradient>
      <View style={styles.words}>
        <Text style={styles.title} numberOfLines={1} maxFontSizeMultiplier={1.4}>
          {title}
        </Text>
        <Text style={styles.line} numberOfLines={1} maxFontSizeMultiplier={1.4}>
          {line}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: colors.card },
  pressed: { backgroundColor: colors.cardPressed },
  book: { width: 34, height: 46, borderRadius: 6, borderTopLeftRadius: 2, borderBottomLeftRadius: 2, overflow: 'hidden' },
  band: { position: 'absolute', right: 6, top: 0, bottom: 0, width: 4, backgroundColor: paper.band },
  words: { flex: 1, minWidth: 0 },
  title: { ...font.body, fontWeight: '800' },
  line: { ...font.small },
});
