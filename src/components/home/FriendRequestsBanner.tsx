import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { useIncomingRequestCount } from '@/lib/friends';
import { useStartupDone } from '@/lib/startup';
import { colors, font, radius, space } from '@/theme';

// "3 follow requests waiting"
export function waitingWords(count: number): string {
  return `${count} follow ${count === 1 ? 'request' : 'requests'} waiting`;
}

// 👀 A banner at the top of Home while follow requests are waiting for your answer (the owner, 2 Dec 2026: 42
// requests had been waiting for more than a day). Tap it → Friends, where you accept or decline. It goes away by
// itself once they're answered. The number is live (it changes the moment someone asks to follow you). `watch`:
// Home is on screen.
export function FriendRequestsBanner({ me, watch }: { me: string; watch: boolean }) {
  // Not urgent: it starts after Home's own posts and stories have had their turn (lib/startup.ts).
  const later = useStartupDone();
  const count = useIncomingRequestCount(me, watch && later && !!me);
  if (count <= 0) return null;
  return (
    <Pressable
      onPress={() => router.push('/friends')}
      accessibilityRole="button"
      accessibilityLabel={`${waitingWords(count)}. Open Friends to answer`}
      style={({ pressed }) => [styles.banner, pressed && styles.pressed]}>
      <Text style={styles.eyes}>👀</Text>
      <Text style={styles.words} numberOfLines={2}>
        {waitingWords(count)}
      </Text>
      <Text style={styles.see}>See</Text>
      <Ionicons name="chevron-forward" size={18} color={colors.onAccent} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
  },
  pressed: {
    opacity: 0.85,
  },
  eyes: {
    fontSize: 20,
  },
  words: {
    ...font.body,
    fontWeight: '800',
    color: colors.onAccent,
    flex: 1,
  },
  see: {
    ...font.label,
    color: colors.onAccent,
  },
});
