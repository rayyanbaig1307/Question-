import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Bouncy } from '@/components/Bouncy';
import { gold } from '@/lib/coins';
import { space } from '@/theme';

// The bar at the top of a coin screen: a round back button and (if given) a title, in the gold look – dark with
// white words in every theme (also the phone's clock and battery). It leaves room for the phone's status bar by itself.
export function GoldHeader({ title }: { title?: string }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>
      {/* The page is dark in every theme, so the clock and battery at the very top are white. */}
      <StatusBar style="light" />
      <Bouncy
        accessibilityRole="button"
        accessibilityLabel="Go back"
        pressScale={0.85}
        hitSlop={10}
        onPress={() => {
          Haptics.selectionAsync();
          router.back();
        }}
        style={styles.back}>
        <Ionicons name="chevron-back" size={24} color={gold.text} />
      </Bouncy>
      {title ? (
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
          {title}
        </Text>
      ) : (
        // No title: nothing for a screen reader to stop on, just the room.
        <View style={styles.room} />
      )}
      {/* Keeps the title in the middle. */}
      <View style={styles.side} />
    </View>
  );
}

const SIZE = 40;

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    backgroundColor: gold.bg,
  },
  back: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  title: {
    flex: 1,
    minWidth: 0,
    textAlign: 'center',
    color: gold.text,
    fontSize: 18,
    fontWeight: '700',
  },
  room: {
    flex: 1,
  },
  side: {
    width: SIZE,
  },
});
