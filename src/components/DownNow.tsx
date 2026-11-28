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
      // Says how to undo it too: one tap on 🙋 (or the row) tells every friend straight away.
      showToast(turnOn ? "🟢 You're down for the next hour! Tap again to turn it off." : '👋 Down now is off');
    } catch (error) {
      Alert.alert(turnOn ? 'Could not turn on Down now' : 'Could not turn off Down now', friendlyError(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return { userId, available: down.available, checked: down.checked, mine: down.mine, on, busy, toggle };
}

// A row with a switch, for the friends list and the friend map. `hiddenOnMap`: your location sharing is off (ghost
// mode), so friends only see it in their friends list. `friendsDown` (the friends list only): how many friends in the
// list are down now, so the row says so even when they're further down the screen. `plain` (the friend map's card):
// no box of its own, like the "Friends can see you" row under it, so the card stays small and the map shows.
export function DownNowRow({ hiddenOnMap = false, friendsDown = 0, plain = false }: {
  hiddenOnMap?: boolean;
  friendsDown?: number;
  plain?: boolean;
}) {
  'use no memo';
  const { available, mine, on, busy, toggle } = useDownNowToggle();
  if (!available) return null;

  const left = mine ? downTimeLeft(mine) : '';
  // On screen "51m left" stays together (a no-break space), so "left" never ends up alone on the next line.
  const leftTogether = left.replace(/ /g, '\u00a0');
  const title = on ? "You're down now" : 'Free right now?';
  const subtitle = !on
    ? friendsDown > 0
      ? `${friendsDown === 1 ? '1 friend is' : `${friendsDown} friends are`} down right now – you too?`
      : "Tell your friends you're free for the next hour."
    : hiddenOnMap
      ? `Friends see it in their list, not on the map · ${leftTogether}`
      : `Friends can see you're free · ${leftTogether}`;

  // The whole row is one switch for screen readers (VoiceOver, TalkBack): it starts with the words on screen, so Voice
  // Control's "Tap Free right now" works too. The little switch inside is hidden from them, so it isn't read twice.
  return (
    <Pressable
      style={[styles.row, plain && styles.rowPlain]}
      onPress={toggle}
      disabled={busy}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled: busy }}
      accessibilityLabel={on ? `You're down now, ${left}` : `Free right now? ${subtitle}`}>
      <Text style={styles.emoji}>{on ? '🟢' : '🙋'}</Text>
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={plain ? 1 : undefined}>
          {title}
        </Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
      </View>
      <Switch
        value={on}
        disabled={busy}
        onValueChange={toggle}
        trackColor={{ true: colors.green, false: colors.border }}
        thumbColor={colors.white}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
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

  // On: a green ring, and a small green pill with the time left ("51m"), so it's clear you're showing as down and
  // for how long. (A plain dot would look like 📋's "something new" dot.) The emoji and the pill don't grow with the
  // phone's text size, so they always fit in the round button.
  return (
    <Pressable
      onPress={toggle}
      disabled={busy}
      style={[styles.button, on && styles.buttonOn]}
      hitSlop={6}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={on && mine ? `Down now, ${downTimeLeft(mine)}` : 'Down now'}
      accessibilityHint={on ? 'Turns it off' : "Tells your friends you're free for the next hour"}>
      <Text style={styles.buttonEmoji} allowFontScaling={false}>
        🙋
      </Text>
      {on && mine ? (
        <View style={styles.timeBadge}>
          <Text style={styles.timeBadgeText} allowFontScaling={false}>
            {downTimeLeft(mine).replace(' left', '')}
          </Text>
        </View>
      ) : null}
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
  // On the friend map's card: no box, like the row under it.
  rowPlain: {
    backgroundColor: 'transparent',
    padding: 0,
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
  // On: a green ring, and a green pill with the time left (shaped like the bell's number).
  buttonOn: {
    borderWidth: 2,
    borderColor: colors.green,
  },
  buttonEmoji: {
    fontSize: 20,
  },
  timeBadge: {
    position: 'absolute',
    top: -4,
    right: -6,
    minWidth: 20,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.green,
    borderWidth: 2,
    borderColor: colors.bg,
  },
  // Black words: white ones are too faint on this green.
  timeBadgeText: {
    color: colors.black,
    fontSize: 10,
    fontWeight: '900',
  },
});
