import * as Haptics from 'expo-haptics';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DOWN_HOURS, downNotAvailable, downTimeLeftLong, setDown, useDown } from '@/lib/downNow';
import { friendlyError } from '@/lib/errors';
import { colors, font, radius, space } from '@/theme';

// How much the words may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// 🙋 "I'm down" – the big switch at the top of the Plans tab (the owner, 18 Dec 2026). One tap tells your friends
// you're free to hang out. It turns off by itself after 3 hours, and shows how long is left. It has nothing to do
// with where you are: no location is asked for, read or sent.
// Hidden when the server can't do it (lib/downNow.ts `canTurnOn`) – unless yours is on, so you can still turn it off.
// `visible`: the Plans tab is on screen (nothing is loaded while it isn't).
// The time left counts down with the clock, so the React Compiler must not keep an old drawing ('use no memo').
export function DownToggle({ me, visible }: { me: string; visible: boolean }) {
  'use no memo';
  const down = useDown(me, visible);
  // What went wrong with the last tap, in words, right under the switch.
  const [problem, setProblem] = useState<string | null>(null);
  // A fast double tap changes it once.
  const working = useRef(false);

  const on = down.mine !== null;
  if (!down.available || (!down.canTurnOn && !on)) return null;

  async function flip() {
    if (working.current) return;
    working.current = true;
    setProblem(null);
    Haptics.selectionAsync();
    try {
      await setDown(me, !on);
    } catch (error) {
      // "Not on this server": the switch hides itself (canTurnOn), nothing more to say.
      if (!downNotAvailable(error)) setProblem(friendlyError(error));
    } finally {
      working.current = false;
    }
  }

  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={flip}
        style={({ pressed }) => [styles.card, on && styles.cardOn, pressed && styles.pressed]}
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        accessibilityLabel="I'm down"
        accessibilityHint={`Tells your friends you're free to hang out. Turns off by itself after ${DOWN_HOURS} hours.`}>
        <Text style={styles.emoji} accessibilityElementsHidden importantForAccessibility="no">
          {on ? '🟢' : '🙋'}
        </Text>
        <View style={styles.words}>
          <Text style={[styles.title, on && styles.onText]} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {on ? "You're down" : "I'm down"}
          </Text>
          <Text style={[styles.note, on && styles.onText]} numberOfLines={2} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {on && down.mine
              ? `${downTimeLeftLong(down.mine)} · tap to turn off`
              : `Tell friends you're free. Turns off by itself after ${DOWN_HOURS} hours.`}
          </Text>
        </View>
        {/* The little switch, drawn (the whole card is the button). */}
        <View style={[styles.track, on && styles.trackOn]} accessibilityElementsHidden importantForAccessibility="no">
          <View style={[styles.knob, on && styles.knobOn]} />
        </View>
      </Pressable>
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert" maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: space.xs,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 84,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  // On: the main colour, with the words in the colour made for it.
  cardOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  pressed: {
    opacity: 0.8,
  },
  emoji: {
    fontSize: 30,
  },
  words: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...font.heading,
  },
  note: {
    ...font.small,
  },
  onText: {
    color: colors.onAccent,
  },
  track: {
    width: 46,
    height: 28,
    borderRadius: 14,
    padding: 3,
    backgroundColor: colors.border,
    justifyContent: 'center',
  },
  trackOn: {
    backgroundColor: colors.green,
  },
  knob: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.white,
  },
  knobOn: {
    alignSelf: 'flex-end',
  },
  problem: {
    ...font.small,
    color: colors.red,
    fontWeight: '700',
  },
});
