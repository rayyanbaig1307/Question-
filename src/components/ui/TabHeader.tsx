import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Wordmark } from '@/components/Wordmark';
import { font, pageBackground, space } from '@/theme';

// ---------------------------------------------------------------------------
// The top of a tab page (Home, Friends, Chat, Me).
// On the left: the Peekaboo logo (`logo`, on Home) or a big title ("Chat"). On the right: the page's round
// buttons (`right`), side by side. It leaves room for the phone's status bar by itself.
// On a small phone the logo or the title gets smaller before it would push the buttons off the screen
// (three buttons fit beside the logo on a 320-wide phone).
// ---------------------------------------------------------------------------

// The round buttons on the right are this tall: a page without buttons gets the same height.
const ROW_HEIGHT = 40;

export function TabHeader({ title, logo = false, right }: {
  title?: string;
  logo?: boolean;
  // The buttons on the right, e.g. <CircleButton … />. More than one: wrap them in <>…</>.
  right?: ReactNode;
}) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>
      <View style={styles.row}>
        {logo ? (
          // A screen reader says "Peekaboo, heading" once (the picture inside is not read a second time).
          <View style={styles.left} accessible accessibilityRole="header" accessibilityLabel="Peekaboo">
            <Wordmark height={26} style={styles.logo} />
          </View>
        ) : (
          <Text
            style={styles.title}
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            maxFontSizeMultiplier={1.2}>
            {title}
          </Text>
        )}
        {right ? <View style={styles.right}>{right}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
    backgroundColor: pageBackground,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: ROW_HEIGHT,
  },
  // The left side takes the room that is left over, and never more.
  left: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
  },
  // The logo keeps its shape and gets smaller when there is little room.
  logo: {
    maxWidth: '100%',
  },
  title: {
    ...font.title,
    flex: 1,
    minWidth: 0,
  },
  right: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
});
