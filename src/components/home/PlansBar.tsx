import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { useStartupDone } from '@/lib/startup';
import { refreshPlansBar, usePlansBar } from '@/lib/todaysPlans';
import { colors, font, radius, space } from '@/theme';

// While Home stays on screen, ask again this often: a friend who taps "I'm down" sends no notification, so this is
// how the bar finds out.
const REFRESH_MS = 60_000;

// ---------------------------------------------------------------------------
// The thin bar on Home, between the stories and the posts (the owner, 18 Dec 2026):
//   "3 friends are down · 2 plans today ›"
// A tap opens the Plans tab. With nobody down and no plans today there is nothing here at all – no gap either.
//
// `watch`: Home is the page on screen. Only then does it ask the server (after the app has finished opening, so it
// never slows the start), and again every minute while Home stays on screen.
// The words change with the clock and with copies shared with the Plans tab, not with anything React can see, so
// it has 'use no memo' (otherwise the React Compiler keeps its first drawing – tests/unit/compiler-hooks.test.mjs).
// Only this small bar is drawn again when they change, never the feed: Home's page itself must not read them.
// ---------------------------------------------------------------------------
export function PlansBar({ me, watch, onOpen }: { me: string; watch: boolean; onOpen: () => void }) {
  'use no memo';
  const ready = useStartupDone();
  const looking = ready && watch && !!me;
  const bar = usePlansBar(me, looking);

  useEffect(() => {
    if (!looking) return;
    const timer = setInterval(() => void refreshPlansBar(me), REFRESH_MS);
    return () => clearInterval(timer);
  }, [looking, me]);

  if (!me || !bar.text) return null;
  return (
    <Pressable
      style={({ pressed }) => [styles.bar, pressed && styles.pressed]}
      onPress={() => {
        Haptics.selectionAsync();
        onOpen();
      }}
      accessibilityRole="button"
      accessibilityLabel={bar.text}
      accessibilityHint="Opens Plans">
      {/* One line; on a narrow phone with big text it may take two rather than be cut off. */}
      <Text style={styles.text} numberOfLines={2} maxFontSizeMultiplier={1.4}>
        {bar.text}
      </Text>
      <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  pressed: {
    opacity: 0.7,
  },
  text: {
    ...font.small,
    flex: 1,
    color: colors.text,
    fontWeight: '700',
  },
});
