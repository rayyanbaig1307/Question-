import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { countJournal, fetchJournalLook } from '@/lib/journal';
import { FIRST_LOOK, type JournalLook } from '@/lib/journalLooks';
import { colors, font, radius, space } from '@/theme';
import { CoverFront } from './Cover';

// 📓 The little book on a profile: tap it to open the journal. It has the cover that person picked. On someone
// else's profile it only shows when they shared something with you. Nothing at all while the server has no
// journals yet.
export function JournalCard({ person, name, isMe, active }: { person: string; name: string; isMe: boolean; active: boolean }) {
  const [found, setFound] = useState<{ person: string; count: number | null; look: JournalLook } | null>(null);
  useEffect(() => {
    if (!active) return;
    let onScreen = true;
    Promise.all([countJournal(person), fetchJournalLook(person).catch(() => ({ look: FIRST_LOOK }))])
      .then(([count, { look }]) => onScreen && setFound({ person, count, look }))
      .catch((error) => console.warn('Could not look for the journal', error));
    return () => {
      onScreen = false;
    };
  }, [active, person]);
  const count = found?.person === person ? found.count : null;
  if (!found || count === null || (!isMe && count === 0)) return null;
  const title = isMe ? 'My journal' : `${name}’s journal`;
  const line = count === 0 ? 'Post, write or add photos' : count === 1 ? '1 thing inside' : `${count} things inside`;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/journal/[id]', params: { id: person } })}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${line}`}>
      <View style={styles.book}>
        <CoverFront look={found.look} width={BOOK_WIDE} height={BOOK_WIDE * 1.4} em={BOOK_WIDE / 24} bare />
      </View>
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

const BOOK_WIDE = 34;

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: colors.card },
  pressed: { backgroundColor: colors.cardPressed },
  book: { transform: [{ rotate: '-4deg' }] },
  words: { flex: 1, minWidth: 0 },
  title: { ...font.body, fontWeight: '800' },
  line: { ...font.small },
});
