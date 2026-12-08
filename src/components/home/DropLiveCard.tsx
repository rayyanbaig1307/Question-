import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PillButton } from '@/components/ui/PillButton';
import { formatClock, useDropDone, useDropStatus } from '@/lib/drop';
import { useDropSending } from '@/lib/outbox';
import { colors, radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// The drop card on Home: "Today's drop is live" with a Post button.
// It only shows once today's drop has gone off AND you have not posted yours yet:
//   - during the 2 minutes: "1:42 left to be on time" (counting down);
//   - after that: "You haven't posted yours yet" (you can still post, it just counts as late).
// Before the drop goes off, and once you have posted, there is nothing here at all. The same while a drop you
// just sent is still on its way (the camera stops offering the drop then, too).
// Tapping the card or its button opens the drop camera.
//
// `watch`: Home is the page on screen. Only then does it ask whether you posted, and only then does the
// clock tick – and only this small card is drawn again each second, never the feed.
// ---------------------------------------------------------------------------
export function DropLiveCard({ me, watch }: { me: string; watch: boolean }) {
  // Your drop is on its way right now (you just sent it): there is nothing left to post.
  const sending = useDropSending(me);
  if (!watch || !me || sending) return null;
  return <LiveCard me={me} />;
}

const openDropCamera = () => router.push({ pathname: '/camera', params: { drop: '1' } });

// The card itself, with the clock that ticks every second.
function LiveCard({ me }: { me: string }) {
  const status = useDropStatus();
  // Have you posted today's drop? Asked each time Home comes on screen. It sits here, beside the clock, on
  // purpose: the clock draws this part again every second, so when a new day starts (the app left open
  // overnight) yesterday's answer is dropped and the question is asked again for today.
  // null = not known yet: the card waits for a real answer instead of flashing up and going away again.
  const done = useDropDone(me, true);
  if (done !== false || status.kind === 'waiting') return null;
  const left = status.kind === 'live' ? status.endsAt.getTime() - status.now : 0;
  const live = left > 0;
  // What a screen reader says, all in one go on the Post button. The seconds are left out on purpose: these
  // words change at most once (when the last minute starts), so the countdown is not read out again and again.
  const spoken = live
    ? `Post today's drop. It is live: ${left > 60_000 ? 'less than 2 minutes' : 'less than a minute'} left to be on time.`
    : "Post today's drop. It is live, and you haven't posted yours yet.";

  return (
    <View style={styles.card}>
      {/* The words can be tapped too (a bigger target). A screen reader skips them: the button says it all. */}
      <Pressable
        style={({ pressed }) => [styles.words, pressed && styles.pressed]}
        onPress={openDropCamera}
        accessible={false}
        focusable={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        <Text style={styles.title} maxFontSizeMultiplier={1.4}>
          Today&apos;s drop is live
        </Text>
        <Text style={styles.line} maxFontSizeMultiplier={1.4}>
          {live ? `${formatClock(left)} left to be on time` : "You haven't posted yours yet"}
        </Text>
      </Pressable>
      <PillButton
        title="Post"
        small
        onPress={openDropCamera}
        accessibilityLabel={spoken}
        accessibilityHint="Opens the camera to post your drop"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingLeft: space.lg,
    paddingRight: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  // The words take the room that is left and wrap onto more lines with big text; the button keeps its size.
  words: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  pressed: {
    opacity: 0.6,
  },
  title: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
  },
  // The digits all have the same width, so the line doesn't wobble while it counts down.
  line: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
});
