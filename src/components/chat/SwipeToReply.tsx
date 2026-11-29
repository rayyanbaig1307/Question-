import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { colors } from '@/theme';

// How far (in points) a message has to be pulled before letting go starts a reply, and the furthest it moves.
export const SWIPE_REPLY_AT = 56;
const SWIPE_MAX = 84;
// The swipe only starts once your finger has clearly moved sideways (to the right) – moving up or down first
// leaves it to the chat's own scrolling.
const SWIPE_STARTS_AT = 16;
const SWIPE_GIVES_UP_AT = 12;
// A swipe that starts at the very left edge of the screen is the iPhone's own "go back" swipe: left alone.
const SCREEN_EDGE = 28;

// ↩ Swipe a chat message to the right to reply to it (like WhatsApp and Instagram), instead of holding it.
// The message follows your finger, a little reply arrow shows behind it, the phone gives a small buzz when you've
// pulled far enough, and letting go there starts the reply. Letting go earlier does nothing.
export function SwipeToReply({ children, onReply, enabled = true }: {
  children: ReactNode;
  onReply: () => void;
  enabled?: boolean;
}) {
  // How far the message is pulled right now.
  const pulled = useSharedValue(0);
  // Pulled far enough (the buzz is given once, when this turns on).
  const ready = useSharedValue(false);
  // This swipe started at the screen's left edge (the "go back" swipe): it doesn't move the message.
  const fromEdge = useSharedValue(false);
  // Always the newest one, whenever the swipe ends.
  const replyAction = useRef(onReply);
  useEffect(() => {
    replyAction.current = onReply;
  }, [onReply]);
  const reply = () => replyAction.current();
  const buzz = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const swipe = usePanGesture({
    enabled,
    activeOffsetX: SWIPE_STARTS_AT,
    failOffsetY: [-SWIPE_GIVES_UP_AT, SWIPE_GIVES_UP_AT],
    onBegin: (event) => {
      'worklet';
      fromEdge.set(event.absoluteX < SCREEN_EDGE);
    },
    onUpdate: (event) => {
      'worklet';
      if (fromEdge.get()) return;
      const next = Math.min(SWIPE_MAX, Math.max(0, event.translationX - SWIPE_STARTS_AT));
      pulled.set(next);
      const far = next >= SWIPE_REPLY_AT;
      if (far && !ready.get()) scheduleOnRN(buzz);
      ready.set(far);
    },
    onDeactivate: (event) => {
      'worklet';
      if (ready.get() && !event.canceled) scheduleOnRN(reply);
    },
    onFinalize: () => {
      'worklet';
      ready.set(false);
      pulled.set(withTiming(0, { duration: 160 }));
    },
  });

  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: pulled.get() }] }));
  const arrow = useAnimatedStyle(() => {
    const shown = Math.min(1, pulled.get() / SWIPE_REPLY_AT);
    return { opacity: shown, transform: [{ scale: 0.6 + 0.4 * shown }] };
  });

  return (
    <GestureDetector gesture={swipe}>
      <View>
        <Animated.View style={[styles.arrow, arrow]} pointerEvents="none">
          <Ionicons name="arrow-undo" size={18} color={colors.textMuted} />
        </Animated.View>
        <Animated.View style={slide}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  arrow: {
    position: 'absolute',
    left: 12,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
});
