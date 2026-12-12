import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, font, radius, space } from '@/theme';

// Peekaboo's own pink → purple, the same in every theme (the words on it are always white).
const INTRO_BLEND = ['#FF4F9A', '#9B5CFF'] as const;

// The friend map's intro: three pages you can swipe, shown before the phone's own "allow location?" pop-up.
//
// - "Not now" is on every page, always works, and the intro is never shown again by itself.
// - "Share my spot" (the last page) is your choice to go on the map. Only then comes one last card that says the
//   phone will ask next. That card has ONE button, and it says "Continue" – Apple's rule for a screen right before
//   its pop-up (never "Allow", and no way around the pop-up from there).
// `roughOnly`: under 18 (or no birthday saved) – friends only ever see a rough area, so page 2 says that.
export function LocationIntro({ visible, roughOnly, onNotNow, onContinue }: {
  visible: boolean;
  roughOnly: boolean;
  // Closed without sharing.
  onNotNow: () => void;
  // "Continue" on the last card: turn sharing on (the phone's pop-up comes next).
  onContinue: () => void;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const pager = useRef<ScrollViewInstance>(null);
  const [page, setPage] = useState(0);
  // The last card ("Your phone will ask next").
  const [asking, setAsking] = useState(false);

  const pages = [
    {
      emoji: '🗺️',
      title: 'Your friends, on a map',
      text: 'See where your friends are, and let them see you. Only friends you added – never strangers.',
    },
    roughOnly
      ? {
          emoji: '🌫️',
          title: 'Only your rough area',
          text: 'Friends see a soft area about 2 km wide, never your exact spot.',
        }
      : {
          emoji: '🌫️',
          title: 'Exact spot or rough area',
          text: 'Share your exact spot, or only a soft area about 2 km wide. You pick in Settings, any time.',
        },
    {
      emoji: '🙈',
      title: 'Hide any time',
      text: "You're hidden until you say so. One tap hides you again, and your spot is deleted.",
    },
  ];
  const last = page === pages.length - 1;

  function close() {
    setAsking(false);
    setPage(0);
    onNotNow();
  }
  function scrolled(event: NativeSyntheticEvent<NativeScrollEvent>) {
    setPage(Math.max(0, Math.min(pages.length - 1, Math.round(event.nativeEvent.contentOffset.x / Math.max(1, width)))));
  }
  function next() {
    if (last) {
      setAsking(true);
      return;
    }
    pager.current?.scrollTo({ x: (page + 1) * width, animated: true });
    setPage(page + 1);
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => (asking ? setAsking(false) : close())} statusBarTranslucent>
      <LinearGradient colors={INTRO_BLEND} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fill}>
        {asking ? (
          <View style={[styles.fill, { paddingTop: insets.top + space.xl, paddingBottom: insets.bottom + space.lg }]} accessibilityViewIsModal>
            <ScrollView contentContainerStyle={styles.pageContent}>
              <View style={styles.bubble}>
                <Text style={styles.bubbleEmoji} allowFontScaling={false}>
                  📍
                </Text>
              </View>
              <Text style={styles.title} accessibilityRole="header">
                Your phone will ask next
              </Text>
              <Text style={styles.text}>
                Peekaboo uses your location only while the app is open, to put you on your friends&apos; map. Never in the
                background.
              </Text>
            </ScrollView>
            <View style={styles.buttons}>
              <Pressable style={({ pressed }) => [styles.main, pressed && styles.pressed]} onPress={onContinue} accessibilityRole="button">
                <Text style={styles.mainText}>Continue</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={[styles.fill, { paddingTop: insets.top + space.xl, paddingBottom: insets.bottom + space.lg }]} accessibilityViewIsModal>
            <ScrollView
              ref={pager}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={scrolled}
              style={styles.fill}>
              {pages.map((item, index) => (
                <ScrollView
                  key={item.title}
                  style={{ width }}
                  contentContainerStyle={styles.pageContent}
                  accessibilityLabel={`Page ${index + 1} of ${pages.length}`}>
                  <View style={styles.bubble}>
                    <Text style={styles.bubbleEmoji} allowFontScaling={false}>
                      {item.emoji}
                    </Text>
                  </View>
                  <Text style={styles.title} accessibilityRole="header">
                    {item.title}
                  </Text>
                  <Text style={styles.text}>{item.text}</Text>
                </ScrollView>
              ))}
            </ScrollView>
            <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {pages.map((item, index) => (
                <View key={item.title} style={[styles.dot, index === page && styles.dotOn]} />
              ))}
            </View>
            <View style={styles.buttons}>
              <Pressable style={({ pressed }) => [styles.main, pressed && styles.pressed]} onPress={next} accessibilityRole="button">
                <Text style={styles.mainText}>{last ? 'Share my spot' : 'Next'}</Text>
                <Ionicons name={last ? 'location' : 'arrow-forward'} size={18} color={colors.pink} />
              </Pressable>
              <Pressable style={styles.later} onPress={close} hitSlop={8} accessibilityRole="button">
                <Text style={styles.laterText}>Not now</Text>
              </Pressable>
            </View>
          </View>
        )}
      </LinearGradient>
    </Modal>
  );
}

// The pages sit on the pink → purple gradient in every theme, so their words are always white.
const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  pageContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    gap: space.lg,
  },
  bubble: {
    width: 132,
    height: 132,
    borderRadius: 66,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.6)',
  },
  bubbleEmoji: {
    fontSize: 64,
  },
  title: {
    ...font.title,
    color: colors.white,
    textAlign: 'center',
  },
  text: {
    ...font.body,
    color: colors.white,
    textAlign: 'center',
    lineHeight: 23,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.lg,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.4)',
  },
  dotOn: {
    width: 22,
    backgroundColor: colors.white,
  },
  buttons: {
    paddingHorizontal: space.xl,
    gap: space.sm,
  },
  main: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
  },
  mainText: {
    ...font.body,
    fontWeight: '700',
    color: colors.pink,
    textAlign: 'center',
  },
  later: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  laterText: {
    ...font.body,
    fontWeight: '800',
    color: colors.white,
  },
  pressed: {
    opacity: 0.85,
  },
});
