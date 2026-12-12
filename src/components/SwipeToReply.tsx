import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import type { ReactNode } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { colors } from '@/theme';

// ↩ Swipe a chat message to the right to reply to it (like WhatsApp). The one-on-one chat and group chats both
// use this, around each message.
//
// - The message follows your finger, then gets harder to pull (like a rubber band) and never goes past MAX_PULL.
// - A ↩ fades in on the left. Once your finger is REPLY_SWIPE_DISTANCE to the right the phone gives a light tick and
//   the ↩ turns pink: let go now and you're replying to that message (the same as "↩ Reply" in the hold menu).
// - Let go before that, or swipe left, and nothing happens. The message always springs back.
// - It only starts on a clearly sideways drag to the right. Scrolling up and down, holding a message for its menu,
//   and tapping photos, peeks, voice notes, stickers and polls all work as before.
//
// Screen readers can't swipe like this: they use "↩ Reply" in the hold menu, or the "Reply" action that
// replyActionProps (below) puts on the message bubble.

// How far your finger has to go to the right (in points) for letting go to reply.
export const REPLY_SWIPE_DISTANCE = 60;
// The swipe only starts once your finger has gone this far to the right…
const START_AFTER = 15;
// …and never starts if it went this far up, down or left first (then the list scrolls as usual).
const SCROLL_SLACK = 12;
// The furthest the message moves, however far you pull.
const MAX_PULL = 80;
// How far the message has moved when your finger reaches the reply point (it keeps up with your finger until then).
const AT_REPLY = REPLY_SWIPE_DISTANCE - START_AFTER;
const SPRING_BACK = { damping: 20, stiffness: 260 };

// How far the message moves when your finger has gone `dx` points to the right: nothing at first (the swipe hasn't
// started), then as far as your finger, then less and less – it never reaches MAX_PULL. Left: it doesn't move.
export function pullFor(dx: number) {
  'worklet';
  const moved = dx - START_AFTER;
  if (!(moved > 0)) return 0;
  if (moved <= AT_REPLY) return moved;
  const room = MAX_PULL - AT_REPLY;
  const extra = moved - AT_REPLY;
  return AT_REPLY + (room * extra) / (extra + room);
}

// The message (children) you can swipe to the right. `enabled: false` for one that can't be replied to: then it
// doesn't move at all.
export function SwipeToReply({ onReply, enabled = true, children }: {
  onReply: () => void;
  enabled?: boolean;
  children: ReactNode;
}) {
  // How far the message is pulled right now, and whether your finger is past the reply point.
  const offset = useSharedValue(0);
  const armed = useSharedValue(false);

  // The light tick when your finger passes the reply point.
  const tick = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const swipe = usePanGesture({
    enabled,
    // Starts only on a drag to the right (a positive number: right only)…
    activeOffsetX: START_AFTER,
    // …and gives up if the finger went left, or up or down (that's the list scrolling), first.
    failOffsetX: -SCROLL_SLACK,
    failOffsetY: [-SCROLL_SLACK, SCROLL_SLACK],
    onUpdate: (event) => {
      'worklet';
      offset.set(pullFor(event.translationX));
      const past = event.translationX >= REPLY_SWIPE_DISTANCE;
      if (past !== armed.get()) {
        armed.set(past);
        if (past) scheduleOnRN(tick);
      }
    },
    onDeactivate: (event) => {
      'worklet';
      // Let go past the reply point: reply. (Not when the phone stopped the swipe, e.g. a call came in.)
      if (!event.canceled && event.translationX >= REPLY_SWIPE_DISTANCE) scheduleOnRN(onReply);
    },
    onFinalize: () => {
      'worklet';
      // However it ended, the message springs back.
      armed.set(false);
      offset.set(withSpring(0, SPRING_BACK));
    },
  });

  const moveStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  // The ↩ fades in and grows as you pull, and is all there at the reply point…
  const iconStyle = useAnimatedStyle(() => {
    const shown = Math.min(1, offset.get() / AT_REPLY);
    return { opacity: shown, transform: [{ scale: 0.6 + 0.4 * shown }] };
  });
  // …where it turns pink (easy to see on a dark chat too): let go now to reply.
  const readyStyle = useAnimatedStyle(() => ({ opacity: offset.get() >= AT_REPLY - 0.5 ? 1 : 0 }));

  return (
    <GestureDetector gesture={swipe}>
      <Animated.View>
        <Animated.View
          style={[styles.iconSpot, iconStyle]}
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden>
          <View style={styles.icon}>
            <Ionicons name="arrow-undo" size={16} color={colors.text} />
            <Animated.View style={[styles.ready, readyStyle]}>
              <Ionicons name="arrow-undo" size={16} color={colors.onAccent} />
            </Animated.View>
          </View>
        </Animated.View>
        <Animated.View style={moveStyle}>{children}</Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

// For screen readers (VoiceOver, TalkBack): a "Reply" action on the message bubble itself. Spread it on the bubble
// (`<Pressable {...replyActionProps(reply)}>`). Nothing for a message that can't be replied to (no `onReply`).
export function replyActionProps(onReply: (() => void) | undefined) {
  if (!onReply) return {};
  return {
    accessibilityActions: [{ name: 'reply', label: 'Reply' }],
    onAccessibilityAction: (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === 'reply') onReply();
    },
  };
}

const styles = StyleSheet.create({
  iconSpot: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  icon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  ready: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
});
