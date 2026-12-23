import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { QrCode } from '@/components/QrCode';
import { profileCodeText } from '@/lib/profileCode';
import { colors, radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// Your invite card: a white card, a little tilted, with your name, your @username and your Peekaboo code.
// A friend points Peekaboo's scanner (Scan a code) at the code and lands on your profile. Any other
// camera opens Peekaboo's App Store page.
//
// The card is white with dark words in EVERY theme, on purpose: the code on it must be dark on white for
// cameras to read it, and the card is made to be shown to a friend's phone.
// ---------------------------------------------------------------------------

// The code is this wide at most. On a narrow phone it gets smaller so the tilted card still fits.
const CODE_MAX = 200;
const CODE_MIN = 120;
// What the card needs beside the code: the screen's side margins, the card's own padding, and room for the tilt.
const AROUND_CODE = 150;

export function InviteCard({ name, username }: { name?: string | null; username?: string | null }) {
  const { width } = useWindowDimensions();
  const codeSize = Math.round(Math.max(CODE_MIN, Math.min(CODE_MAX, width - AROUND_CODE)));
  const text = profileCodeText(username);
  const shownName = name?.trim() || null;
  const handle = username?.trim().replace(/^@+/, '') || null;
  // Nothing to put on the card yet (your profile is still loading): no empty white card.
  if (!shownName && !handle) return null;

  return (
    <View style={styles.tilt}>
      <View style={[styles.card, { width: codeSize + space.xl * 2 }]}>
        {shownName ? (
          <Text style={styles.name} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.3}>
            {shownName}
          </Text>
        ) : null}
        {handle ? (
          <Text style={styles.username} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.3}>
            @{handle}
          </Text>
        ) : null}
        {text ? (
          <View style={styles.code}>
            <QrCode text={text} size={codeSize} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The tilt makes the card's corners reach a little past its box: this leaves room above and below.
  tilt: {
    alignItems: 'center',
    paddingVertical: space.lg,
  },
  card: {
    alignItems: 'center',
    paddingHorizontal: space.xl,
    paddingTop: space.xl,
    paddingBottom: space.xl,
    borderRadius: radius.lg + space.xs,
    backgroundColor: colors.white,
    transform: [{ rotate: '-4deg' }],
    // A soft shadow lifts the card off the page.
    shadowColor: colors.black,
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  name: {
    alignSelf: 'stretch',
    textAlign: 'center',
    color: colors.black,
    fontSize: 22,
    fontWeight: '900',
  },
  // The same dark as the name, a little see-through, so it reads as grey on the white card.
  username: {
    alignSelf: 'stretch',
    textAlign: 'center',
    color: colors.black,
    opacity: 0.6,
    fontSize: 15,
    fontWeight: '600',
    marginTop: 2,
  },
  code: {
    marginTop: space.md,
  },
});
