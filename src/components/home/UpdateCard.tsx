import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { APP_STORE_LINK } from '@/lib/invite';
import { NEEDS_STORE_UPDATE, openStore, restUpdateCard, updateCardHidden } from '@/lib/updateNudge';
import { colors, font, radius, space } from '@/theme';

// 👀 "Peekaboo is back – update the app" at the top of Home, only on an iPhone that still has a Glimpse App
// Store download (the eye icon and the name Glimpse on the home screen – lib/updateNudge.ts says why an
// update over the air can't change those, and why the card is switched off until the Peekaboo download is in the
// App Store). "Update" opens Peekaboo in the App Store; "Not now" puts the card away for a few days. On every
// other download this draws nothing at all. `watch`: Home is on screen.
export function UpdateCard({ watch }: { watch: boolean }) {
  // null: the phone hasn't said yet whether the card is put away – nothing is drawn until it has, so the card
  // never flashes up and away again.
  const [hidden, setHidden] = useState<boolean | null>(null);
  // "Not now" was tapped while the app was open.
  const saidNotNow = useRef(false);

  // Asked as soon as Home is on screen (and again each time it comes back). It only reads this phone's own
  // memory – nothing goes to the server – so it doesn't wait for Home's start-up like the cards below it, and
  // the card is there with the first posts instead of pushing them down a moment later.
  useEffect(() => {
    if (!NEEDS_STORE_UPDATE || !watch) return;
    let current = true;
    updateCardHidden().then((value) => {
      // "Not now" always wins: an answer that was already on its way when it was tapped can't bring the card back.
      if (current && !saidNotNow.current) setHidden(value);
    });
    return () => {
      current = false;
    };
  }, [watch]);

  if (!NEEDS_STORE_UPDATE || hidden !== false) return null;

  function update() {
    openStore(APP_STORE_LINK).catch(() => {
      Alert.alert('Could not open the App Store', 'Open the App Store yourself, search for Peekaboo and tap Update.');
    });
  }

  function notNow() {
    saidNotNow.current = true;
    setHidden(true);
    restUpdateCard();
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>👀 Peekaboo is back</Text>
      <Text style={styles.text}>
        Update the app to get the pink icon and the name Peekaboo on your home screen.
      </Text>
      <View style={styles.buttons}>
        <Button title="Update" small onPress={update} style={styles.button} accessibilityLabel="Update Peekaboo in the App Store" />
        <Button
          title="Not now"
          small
          variant="secondary"
          onPress={notNow}
          style={[styles.button, styles.outlined]}
          accessibilityLabel="Not now. Hide this for 3 days"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space.lg,
    gap: space.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  title: {
    ...font.body,
    fontWeight: '800',
  },
  text: {
    ...font.small,
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    marginTop: space.xs,
  },
  button: {
    flexGrow: 1,
  },
  // Its own outline, so it looks like a button on the card (not just words).
  outlined: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
});
