import { useState } from 'react';
import { Animated, PanResponder, StyleSheet, Text, View } from 'react-native';

import type { AddSpot } from '@/lib/journalAddSpot';
import { PAGE } from '@/lib/journalPages';
import { J } from './paper';

type Props = {
  // The page it is on, and the size of everything (page width / 24).
  pageWide: number;
  pageTall: number;
  em: number;
  family: string;
  size: number;
  maxText: number;
  // Where it was put (shares of the page), or null = where it falls after the last thing.
  spot?: AddSpot | null;
  // It was dragged somewhere new. Left out = it can't be moved.
  onMoved?: (spot: AddSpot) => void;
  // A tap. Left out = the page is only a picture.
  onAdd?: () => void;
};

// The dashed "+ add something" box. A tap adds something; hold it and drag to put it anywhere on the page 📌.
// In the row of things it leaves an empty place of its own size (so the page is laid out the same), and the box
// itself is drawn on top of the page at its own spot.
export function AddBox({ pageWide, pageTall, em, family, size, maxText, spot, onMoved, onAdd }: Props) {
  const wide = 0.74 * (pageWide - 2 * PAGE.padSide * em);
  const tall = PAGE.addTall * em;
  // Where it falls by itself (measured once the page is laid out).
  const [home, setHome] = useState<{ x: number; y: number } | null>(null);
  const [drag] = useState(() => ({ x: new Animated.Value(0), y: new Animated.Value(0) }));
  const rest = () => {
    drag.x.setValue(0);
    drag.y.setValue(0);
  };
  const [lifted, setLifted] = useState(false);

  const most = { x: Math.max(0, pageWide - wide), y: Math.max(0, pageTall - tall) };
  const at = spot ? { x: spot.x * most.x, y: spot.y * most.y } : home;
  // One hand for both: a touch that hardly moves is a tap (add something); one that moves drags the box. The
  // box keeps the touch, so the book under it doesn't turn its page meanwhile.
  const far = (g: { dx: number; dy: number }) => Math.abs(g.dx) + Math.abs(g.dy) > 8;
  const moves = PanResponder.create({
    onStartShouldSetPanResponder: () => !!onAdd,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_event, g) => {
      if (!at || !onMoved || !far(g)) return;
      if (!lifted) setLifted(true);
      drag.x.setValue(Math.min(most.x, Math.max(0, at.x + g.dx)) - at.x);
      drag.y.setValue(Math.min(most.y, Math.max(0, at.y + g.dy)) - at.y);
    },
    onPanResponderRelease: (_event, g) => {
      setLifted(false);
      rest();
      if (!far(g)) return onAdd?.();
      if (!at || !onMoved) return;
      const x = Math.min(most.x, Math.max(0, at.x + g.dx));
      const y = Math.min(most.y, Math.max(0, at.y + g.dy));
      onMoved({ x: most.x ? x / most.x : 0, y: most.y ? y / most.y : 0 });
    },
    onPanResponderTerminate: () => {
      setLifted(false);
      rest();
    },
  });

  const box = (
    <Animated.View
      {...moves.panHandlers}
      style={[styles.add, { width: wide, height: tall, borderRadius: 0.5 * em, borderWidth: Math.max(1.5, 0.15 * em) }, lifted ? styles.pressed : null]}
      accessible
      accessibilityRole="button"
      accessibilityLabel="Add something"
      accessibilityHint={onMoved ? 'Hold and drag to move this box anywhere on the page' : undefined}
      accessibilityState={{ disabled: !onAdd }}
      // A screen reader's double tap (it sends no touch to drag with).
      onAccessibilityTap={onAdd}>
      <Text style={{ fontFamily: family, color: J.ink, fontSize: 1.3 * em * size }} maxFontSizeMultiplier={maxText}>
        <Text style={{ color: J.accent, fontSize: 2.08 * em * size }}>+ </Text>
        add something
      </Text>
      {onMoved ? (
        <Text style={{ fontFamily: family, color: J.ink, fontSize: 0.8 * em * size, opacity: 0.5 }} allowFontScaling={false}>
          drag me anywhere
        </Text>
      ) : null}
    </Animated.View>
  );
  return (
    <>
      {/* Its own place in the row of things. Until the page is measured the box sits right here. */}
      <View style={{ width: wide, height: tall }} onLayout={(event) => setHome({ x: event.nativeEvent.layout.x, y: event.nativeEvent.layout.y })}>
        {at ? null : box}
      </View>
      {at ? <Animated.View style={[styles.spot, { left: at.x, top: at.y, transform: [{ translateX: drag.x }, { translateY: drag.y }, { scale: lifted ? 1.04 : 1 }] }]}>{box}</Animated.View> : null}
    </>
  );
}

const styles = StyleSheet.create({
  spot: { position: 'absolute' },
  add: { alignItems: 'center', justifyContent: 'center', borderStyle: 'dashed', borderColor: 'rgba(38,48,79,0.4)', backgroundColor: 'rgba(253,249,238,0.55)' },
  pressed: { opacity: 0.6 },
});
