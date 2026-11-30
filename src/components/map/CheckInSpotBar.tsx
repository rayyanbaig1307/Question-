import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { useOverlays } from '@/components/Overlays';
import { findHere, getCheckInDraft, setCheckInDraft, useCheckInDraft } from '@/lib/checkIns';
import { fetchLocationSettings } from '@/lib/worldMap';
import { spotWords } from '@/lib/placeNames';
import { colors, font, radius, space } from '@/theme';

// 📍 The spot of the check-in you're making: picked from where you are, with "Change spot".
// It sits under the camera's shutter, and again on the "Post" step.
//
// The choices come from the phone's own place lookup: "Just the area" always, and the one place name the phone
// knows for where you stand – never a street address, a school, a daycare, a playground or a hospital, and never
// for under-18s (lib/placeNames.ts; the server checks again).
// `dark`: on top of the camera (white words on a dark pill). Otherwise a card in the app's colours.
type SpotState = 'finding' | 'ask-first' | 'no-permission' | 'not-found' | 'ready';

// Finds where you are and picks the first spot (it's kept as the check-in being made). Says how it went.
// `ask` false: if the phone was never asked about location for Peekaboo, it isn't asked now – the bar first says
// what the location is for, and asks when you tap it.
async function findSpot(ask: boolean): Promise<SpotState> {
  try {
    // Under 18 (or a server that can't say): only areas.
    const adult = (await fetchLocationSettings().catch(() => null))?.canChoose === true;
    const here = await findHere(adult, ask);
    if (here === 'ask-first') return 'ask-first';
    if (!here) return 'no-permission';
    if (here.choices.length === 0) return 'not-found';
    setCheckInDraft({ here, spot: here.choices[0] });
    return 'ready';
  } catch {
    return 'not-found';
  }
}

export function CheckInSpotBar({ dark = false }: { dark?: boolean }) {
  const { showOptions } = useOverlays();
  const draft = useCheckInDraft();
  // 'finding' → then a draft is set, or one of the two problems.
  const [state, setState] = useState<SpotState>(draft ? 'ready' : 'finding');

  // Look once when the bar first shows (it starts on "Finding where you are…").
  useEffect(() => {
    let current = true;
    if (!getCheckInDraft()) {
      void findSpot(false).then((found) => {
        if (current) setState(found);
      });
    }
    return () => {
      current = false;
    };
  }, []);
  function tryAgain() {
    setState('finding');
    void findSpot(true).then(setState);
  }

  function change() {
    if (!draft) return;
    showOptions({
      title: 'Where are you?',
      message: 'Friends see this with your check-in for 24 hours.',
      options: draft.here.choices.map((spot) => ({
        label: spot.place ? `📍 ${spotWords(spot)}` : `🌫️ Just the area: ${spot.area}`,
        onPress: () => setCheckInDraft({ here: draft.here, spot }),
      })),
    });
  }

  const words = dark ? styles.wordsDark : styles.words;
  const box = [styles.bar, dark ? styles.barDark : styles.barLight];
  if (state === 'finding' && !draft) {
    // (After "Try again" too.)
    return (
      <View style={box} accessibilityRole="text" accessibilityLabel="Finding where you are">
        <ActivityIndicator size="small" color={dark ? colors.white : colors.accent} />
        <Text style={words}>Finding where you are…</Text>
      </View>
    );
  }
  if (!draft && state === 'ask-first') {
    return (
      <Pressable style={box} onPress={tryAgain} accessibilityRole="button" accessibilityLabel="Add your spot. Uses your location once, for this check-in">
        <Ionicons name="location" size={16} color={dark ? colors.white : colors.accent} />
        <Text style={words}>Add your spot · uses your location once, for this check-in</Text>
      </Pressable>
    );
  }
  if (!draft) {
    const denied = state === 'no-permission';
    return (
      <Pressable
        style={box}
        onPress={() => (denied ? void Linking.openSettings() : tryAgain())}
        accessibilityRole="button"
        accessibilityLabel={denied ? 'Allow location for Peekaboo to check in. Opens Settings' : "Couldn't find where you are. Try again"}>
        <Ionicons name={denied ? 'location-outline' : 'refresh'} size={16} color={dark ? colors.white : colors.accent} />
        <Text style={words}>{denied ? 'Allow location to check in · Open Settings' : "Couldn't find where you are · Try again"}</Text>
      </Pressable>
    );
  }
  return (
    <View style={box}>
      <Text style={[words, styles.grow]} numberOfLines={2} accessibilityLabel={`Your spot: ${spotWords(draft.spot)}`}>
        📍 {spotWords(draft.spot)}
      </Text>
      {draft.here.choices.length > 1 ? (
        <Pressable onPress={change} hitSlop={10} accessibilityRole="button" accessibilityLabel="Change spot">
          <Text style={[styles.change, dark && styles.changeDark]}>Change spot</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
  },
  barDark: {
    alignSelf: 'center',
    maxWidth: '100%',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  barLight: {
    backgroundColor: colors.card,
  },
  grow: {
    flexShrink: 1,
  },
  words: {
    ...font.label,
    color: colors.text,
    flexShrink: 1,
  },
  wordsDark: {
    ...font.label,
    color: colors.white,
    flexShrink: 1,
  },
  change: {
    ...font.label,
    fontWeight: '900',
    color: colors.accent,
  },
  changeDark: {
    color: colors.yellow,
  },
});
