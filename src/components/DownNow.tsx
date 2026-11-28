import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { useOverlays } from '@/components/Overlays';
import { useMe } from '@/lib/auth';
import { downTimeLeft, refreshDownNow, setDownNow, useDownNow } from '@/lib/downNow';
import { friendlyError } from '@/lib/errors';
import { useStartupDone } from '@/lib/startup';
import { colors, font, radius, space } from '@/theme';

// Down now 🟢: one tap tells your friends you're free to hang out right now. It turns off by itself after 1 hour.
// Two ways to tap it: the 🙋 button at the top of Home (DownNowButton), and a row with a switch on the friends list
// and the friend map (DownNowRow). Both stay hidden until the server has Down now.
//
// Both say how many minutes are left, which changes with the clock and not with anything React can see. So each
// one has 'use no memo': otherwise the React Compiler (app.json) keeps its first drawing, and "59m left" would stay
// on screen for the whole hour (tests/unit/compiler-hooks.test.mjs checks this).

// While Home is on screen and the server hasn't answered yet (no signal when the app opened), ask again this often.
const RETRY_MS = 30_000;

// Turning it on or off, the same way in both places.
function useDownNowToggle(load = true) {
  const { userId } = useMe();
  const { showToast } = useOverlays();
  const down = useDownNow(userId, load);
  const [busy, setBusy] = useState(false);
  // So a quick double tap can't start two changes before the screen redraws.
  const working = useRef(false);
  const on = down.mine !== null;

  async function toggle() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    Haptics.selectionAsync();
    const turnOn = !on;
    try {
      await setDownNow(userId, turnOn);
      showToast(turnOn ? "🟢 You're down now! Your friends can see it for 1 hour." : '👋 Down now is off');
    } catch (error) {
      Alert.alert('Could not change it', friendlyError(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return { userId, available: down.available, checked: down.checked, mine: down.mine, on, busy, toggle };
}

// A row with a switch, for the friends list and the friend map. `hiddenOnMap`: your location sharing is off (ghost
// mode), so friends only see it in their friends list.
export function DownNowRow({ hiddenOnMap = false }: { hiddenOnMap?: boolean }) {
  'use no memo';
  const { available, mine, on, busy, toggle } = useDownNowToggle();
  if (!available) return null;

  const left = mine ? downTimeLeft(mine) : '';
  const subtitle = !on
    ? "Tell your friends you're free for the next hour."
    : hiddenOnMap
      ? `You're hidden on the map, so friends see it in their friends list · ${left}`
      : `Your friends can see it · ${left}`;

  return (
    <Pressable
      style={styles.row}
      onPress={toggle}
      disabled={busy}
      accessibilityLabel={on ? `You're down now, ${left}. Tap to turn it off.` : "Down now. Tap to tell your friends you're free."}>
      <Text style={styles.emoji}>{on ? '🟢' : '🙋'}</Text>
      <View style={styles.text}>
        <Text style={styles.title}>{on ? "You're down now" : 'Free right now?'}</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
      </View>
      <Switch
        value={on}
        disabled={busy}
        onValueChange={toggle}
        trackColor={{ true: colors.green, false: colors.border }}
        thumbColor={colors.white}
        accessibilityLabel="Down now"
      />
    </Pressable>
  );
}

// The 🙋 button at the top right of Home. It only shows your own status (no live updates). It loads it once the app
// has finished opening (so it never slows the start), then again each time Home comes back on screen and each time
// you come back to the app (at most every 30 seconds) – so a first check that got no answer, or a tap whose answer
// got lost, never leaves Home wrong for long. `visible`: Home is the page on screen.
export function DownNowButton({ visible = true }: { visible?: boolean }) {
  'use no memo';
  const ready = useStartupDone();
  const { userId, available, checked, mine, on, busy, toggle } = useDownNowToggle(false);
  const looking = ready && visible && !!userId;

  useEffect(() => {
    if (!looking) return;
    void refreshDownNow(userId);
    const app = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refreshDownNow(userId);
    });
    return () => app.remove();
  }, [looking, userId]);

  // No answer at all yet: try again every 30 seconds while Home is on screen (the button appears once it answers).
  useEffect(() => {
    if (!looking || checked) return;
    const timer = setInterval(() => void refreshDownNow(userId), RETRY_MS);
    return () => clearInterval(timer);
  }, [looking, checked, userId]);

  if (!available) return null;

  return (
    <Pressable
      onPress={toggle}
      disabled={busy}
      style={[styles.button, on && styles.buttonOn]}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityState={{ checked: on }}
      accessibilityLabel={
        on && mine ? `You're down now, ${downTimeLeft(mine)}. Tap to turn it off.` : "Down now. Tap to tell your friends you're free."
      }>
      <Text style={styles.buttonEmoji}>🙋</Text>
      {on ? <View style={styles.dot} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The same card as a person in a list (PersonRow).
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
  },
  emoji: {
    fontSize: 28,
  },
  text: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...font.body,
    fontWeight: '800',
  },
  subtitle: {
    ...font.small,
  },
  // Like the 🔔 Inbox bell on the Chat page.
  button: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  // On: a green ring, and a green dot like the bell's number.
  buttonOn: {
    borderWidth: 2,
    borderColor: colors.green,
  },
  buttonEmoji: {
    fontSize: 20,
  },
  dot: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.green,
    borderWidth: 2,
    borderColor: colors.bg,
  },
});
