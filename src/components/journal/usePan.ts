import { useEffect, useRef, useState } from 'react';
import { PanResponder, type GestureResponderEvent, type PanResponderGestureState } from 'react-native';

type G = PanResponderGestureState;
export type Pan = {
  start?: (g: G) => boolean;
  move?: (g: G) => boolean;
  // May something above take the touch away? (default: yes)
  letGo?: () => boolean;
  onMove?: (g: G) => void;
  onEnd?: (g: G) => void;
  onLost?: () => void;
};

// One finger-tracker for the whole life of a view. (Making a new one each time the view is drawn loses the
// finger in the middle of a drag: the new one doesn't know where the drag began.) It always calls the newest
// functions.
export function usePan(pan: Pan) {
  const now = useRef(pan);
  useEffect(() => {
    now.current = pan;
  });
  // (The functions below only run later, on a touch – never while the view is being drawn.)
  /* eslint-disable react-hooks/refs */
  const [made] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: (_e: GestureResponderEvent, g) => now.current.start?.(g) ?? false,
      onMoveShouldSetPanResponder: (_e, g) => now.current.move?.(g) ?? false,
      onPanResponderTerminationRequest: () => now.current.letGo?.() ?? true,
      onPanResponderMove: (_e, g) => now.current.onMove?.(g),
      onPanResponderRelease: (_e, g) => now.current.onEnd?.(g),
      onPanResponderTerminate: () => now.current.onLost?.(),
    }),
  );
  /* eslint-enable react-hooks/refs */
  return made.panHandlers;
}
