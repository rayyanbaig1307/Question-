import { LinearGradient } from 'expo-linear-gradient';
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import type { JournalEntry, JournalMark } from '@/lib/journal';
import { coverOf, handOf, type JournalLook } from '@/lib/journalLooks';
import type { AddSpot } from '@/lib/journalAddSpot';
import type { JournalPage } from '@/lib/journalPages';
import { CoverFront, RibbonTail, Skin } from './Cover';
import type { JournalPerson } from './EntryArt';
import { PageView } from './Page';
import { J, shade, shine } from './paper';
import { usePan } from './usePan';

export type BookStage = 'shut' | 'moving' | 'open';
// flipTo: flip quickly through the pages of the open book until this page (0, 1, 2 …) shows.
export type BookHandle = { open: () => void; close: () => void; flipTo: (page: number) => void };

type Props = {
  // The size of the desk (the whole screen).
  width: number;
  height: number;
  look: JournalLook;
  pages: JournalPage<JournalEntry>[];
  person: JournalPerson;
  photos: Record<string, string>;
  marks?: Record<string, JournalMark> | null;
  onLike?: (entry: JournalEntry) => void;
  addSpot?: AddSpot | null;
  onAddMoved?: (spot: AddSpot) => void;
  maxText: number;
  mine: boolean;
  // The welcome card lies on the desk too: the book sits higher up and smaller until it is opened.
  withCard: boolean;
  startOpen?: boolean;
  // Go to this page (its number, from 0). Changing it turns the book there.
  showPage?: number | null;
  onOpenEntry: (entry: JournalEntry) => void;
  onAdd: () => void;
  // "Aa": change how the book looks (your own journal only).
  onLook?: () => void;
  onStage?: (stage: BookStage) => void;
};

// The same soft start and stop as the design (slow – fast – slow).
const SOFT = Easing.inOut(Easing.cubic);
const NATIVE = Platform.OS !== 'web';

// Does the phone have "reduce motion" on? Then nothing moves: the book is simply shut or open.
function useStill(): boolean {
  const [still, setStill] = useState(false);
  useEffect(() => {
    let here = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((on) => here && setStill(on))
      .catch(() => {});
    const listening = AccessibilityInfo.addEventListener('reduceMotionChanged', setStill);
    return () => {
      here = false;
      listening.remove();
    };
  }, []);
  return still;
}

// The dark desk the book lies on.
export function Desk() {
  return <LinearGradient colors={[J.desk[0], J.desk[1], J.desk[2]]} locations={[0, 0.55, 1]} start={{ x: 0.25, y: 0.05 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill} />;
}

// 📓 The notebook itself (docs/journal/journal-design.html, drawn again in the app's own code).
//
// Shut: it lies tilted on the dark desk, seen a bit from above – stretchy band, page edges, the ribbon hanging out.
// Tap it: it lifts off the desk and gets bigger while it turns to face you, then the cover swings open on its left
// side (about 1.25 seconds, one move; closing plays it backwards; with "reduce motion" on it just changes).
// Open: two pages. On a phone you see one page at a time: swipe (or tap a folded corner) to slide across to the
// other page, and again to really turn the page over.
//
// How the move is made: `a` goes 0 → 1 while the book lifts and turns to face you, `b` goes 0 → 1 while the cover
// swings (b starts just before a ends). Everything on screen is worked out from those two numbers.
export const Book = forwardRef<BookHandle, Props>(function Book(
  { width: W, height: H, look, pages, person, photos, marks, onLike, addSpot, onAddMoved, maxText, mine, withCard, startOpen = false, showPage = null, onOpenEntry, onAdd, onLook, onStage },
  ref,
) {
  const cover = coverOf(look.cover);
  const still = useStill();
  const [stage, setStage] = useState<BookStage>(startOpen ? 'open' : 'shut');
  const [high, setHigh] = useState(withCard && !startOpen);

  // ---- Sizes ----
  const size = useMemo(() => {
    // Two pages side by side on a wide screen (a tablet on its side); one page at a time on a phone.
    const two = W >= 680 && W / H > 1.02;
    const w = Math.max(150, two ? Math.min((W - 50) / 2.06, (H - 104) / 1.5, 600) : Math.min(W - 36, (H - 120) / 1.5, 460));
    const h = w * 1.5;
    const em = w / 24;
    const rest = !high
      ? { x: W * 0.52, y: H * 0.47, s: Math.min(H * 0.55, W * 0.92) / h }
      : W >= 760
        ? { x: W * 0.27, y: H * 0.48, s: Math.min(H * 0.6, W * 0.44) / h }
        : { x: W * 0.5, y: Math.max(H * 0.15, 78), s: Math.max(H * 0.23, 112) / h };
    return { two, w, h, em, m: 0.6 * em, rest, cy: H / 2 - (two ? 14 : 18) };
  }, [W, H, high]);
  const { two, w, h, em, m, rest, cy } = size;
  // Where the middle of the right page is when the book is open. On a phone: 0 = looking at the left page,
  // 1 = looking at the right page.
  const openX = (side: number) => (two ? W / 2 + w / 2 : side ? W / 2 + 2 : W / 2 + w - 2);

  // ---- Which pages are showing ----
  const last = Math.max(0, pages.length / 2 - 1);
  const firstPlace = () => (showPage !== null && showPage >= 0 ? { spread: showPage >> 1, side: showPage % 2, shown: showPage } : { spread: last, side: 0, shown: showPage });
  const [place, setPlace] = useState(firstPlace);
  const [turning, setTurning] = useState<{ low: number; to: number; way: 1 | -1 } | null>(null);
  const [sliding, setSliding] = useState(false);
  // A phone, while one page is being flipped over by a finger (or a tap on a corner): the page it started on,
  // the page it goes to, and which way. Meanwhile the book underneath already shows the page that will be on top
  // when the flipping page is out of the way.
  const [fold, setFold] = useState<{ from: number; to: number; way: 1 | -1 } | null>(null);
  const under = fold ? (fold.way > 0 ? fold.to : fold.from) : null;
  const spread = under !== null ? under >> 1 : Math.min(place.spread, last);
  const side = two ? 0 : under !== null ? under % 2 : place.side;

  const [v] = useState(() => ({
    a: new Animated.Value(startOpen ? 1 : 0),
    b: new Animated.Value(startOpen ? 1 : 0),
    // How far the open book sits from the middle of the screen (changes when a phone slides to the other page).
    shift: new Animated.Value(openX(place.side) - W / 2),
    // The page being turned: 0 = lying on the right, 1 = turned over onto the left.
    leaf: new Animated.Value(0),
    // A phone's flipping page: 0 = lying flat on top, 1 = turned over and gone to the left.
    over: new Animated.Value(0),
  }));

  // Asked to show another page (something was just added): go there.
  if (showPage !== place.shown) {
    const next = showPage !== null && showPage >= 0 ? { spread: showPage >> 1, side: showPage % 2, shown: showPage } : { ...place, shown: showPage };
    setPlace(next);
  }
  const restX = openX(side) - W / 2;
  // Keep the open book where its page is (before the screen is painted, so nothing jumps).
  useLayoutEffect(() => {
    if (!turning && !sliding) v.shift.setValue(restX);
  }, [v, restX, turning, sliding]);

  useEffect(() => {
    onStage?.(stage);
    // Only when the stage changes (onStage is a new function every time the screen draws).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  // ---- Opening and closing ----
  const ms = still ? 0 : 1;
  const timing = (value: Animated.Value, toValue: number, duration: number, delay = 0) =>
    Animated.timing(value, { toValue, duration: duration * ms, delay: delay * ms, easing: SOFT, useNativeDriver: NATIVE });

  function open() {
    if (stage !== 'shut') return;
    setStage('moving');
    // 1.25 seconds: lift and turn to face you (the first half), then the cover swings (it starts just before).
    Animated.parallel([timing(v.a, 1, 625), timing(v.b, 1, 675, 575)]).start(({ finished }) => {
      if (!finished) return;
      setStage('open');
      setHigh(false);
    });
  }
  function close() {
    if (stage !== 'open' || turning || sliding) return;
    setStage('moving');
    // The same move backwards, a little quicker (1 second).
    Animated.parallel([timing(v.b, 0, 540), timing(v.a, 0, 500, 500)]).start(({ finished }) => {
      if (finished) setStage('shut');
    });
  }
  // ---- Turning pages ----
  function turn(way: 1 | -1) {
    if (stage !== 'open' || turning || sliding || fold) return;
    if (!two) {
      // A phone: the page you see flips over, every time.
      const from = spread * 2 + side;
      const to = from + way;
      if (to < 0) return close();
      if (to >= pages.length) return;
      v.over.setValue(way > 0 ? 0 : 1);
      setFold({ from, to, way });
      finishFlip({ from, to, way }, true, 520);
      return;
    }
    if (!two && (way > 0 ? side === 0 : side === 1)) {
      // A phone: first slide across to the other page of the two.
      const to = way > 0 ? 1 : 0;
      setSliding(true);
      timing(v.shift, openX(to) - W / 2, 320).start(() => {
        setPlace((now) => ({ ...now, spread, side: to }));
        setSliding(false);
      });
      return;
    }
    const to = spread + way;
    if (to < 0) return close();
    if (to > last) return;
    v.leaf.setValue(way > 0 ? 0 : 1);
    setTurning({ low: Math.min(spread, to), to, way });
  }
  // The flipping page goes the rest of the way (or falls back if the finger let go too early).
  function finishFlip(one: { from: number; to: number; way: 1 | -1 }, through: boolean, long: number) {
    const end = through ? (one.way > 0 ? 1 : 0) : one.way > 0 ? 0 : 1;
    Animated.timing(v.over, { toValue: end, duration: long * ms, easing: SOFT, useNativeDriver: NATIVE }).start(() => {
      if (through) setPlace((now) => ({ ...now, spread: one.to >> 1, side: one.to % 2 }));
      dragging.current = null;
      setFold(null);
    });
  }
  // The finger on the page: 'no' = this swipe can't turn anything (the first or last page).
  const dragging = useRef<{ from: number; to: number; way: 1 | -1 } | 'no' | null>(null);
  const share = (g: { dx: number }, way: 1 | -1) => Math.min(1, Math.max(0, (-way * g.dx) / (w * 0.85)));

  // Flipping through 📖: the pages turn over quickly, one after the other, until this page shows (a tap on a
  // month's tab). Never more than MOST_FLIPS pages – from further away the book first skips ahead.
  const rush = useRef<{ spread: number; side: number } | null>(null);
  function flipTo(index: number) {
    if (stage !== 'open' || turning || sliding || fold || index < 0 || index >= pages.length) return;
    const to = index >> 1;
    const toSide = two ? 0 : index % 2;
    if (to === spread) {
      if (!two && side !== toSide) turn(toSide ? 1 : -1);
      return;
    }
    const way = to > spread ? 1 : -1;
    const start = Math.abs(to - spread) > MOST_FLIPS ? to - way * MOST_FLIPS : spread;
    rush.current = { spread: to, side: toSide };
    if (start !== spread) setPlace((now) => ({ ...now, spread: start }));
    v.leaf.setValue(way > 0 ? 0 : 1);
    setTurning({ low: Math.min(start, start + way), to: start + way, way });
  }
  useImperativeHandle(ref, () => ({ open, close, flipTo }));
  useEffect(() => {
    if (!turning) return;
    // The page really turns over; on a phone the book slides at the same time so you end up on the next page.
    // While flipping through, each page goes over much quicker and the next one starts right after.
    const fast = rush.current;
    const there = !fast || turning.to === fast.spread;
    const long = fast ? 210 : 720;
    const moves = [timing(v.leaf, turning.way > 0 ? 1 : 0, long)];
    const sideAfter = fast && there ? fast.side : turning.way > 0 ? 0 : 1;
    if (!two) moves.push(timing(v.shift, openX(sideAfter) - W / 2, long));
    Animated.parallel(moves).start(() => {
      setPlace((now) => ({ ...now, spread: turning.to, side: sideAfter }));
      if (there) {
        rush.current = null;
        setTurning(null);
        return;
      }
      v.leaf.setValue(turning.way > 0 ? 0 : 1);
      setTurning({ low: Math.min(turning.to, turning.to + turning.way), to: turning.to + turning.way, way: turning.way });
    });
    // Started once for each turn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turning]);

  // Swipes: left = next, right = back. (Made afresh each time the book is drawn, so a swipe always uses the
  // newest pages; making it costs nothing.)
  const sideways = (g: { dx: number; dy: number }, far: number) => Math.abs(g.dx) > far && Math.abs(g.dx) > Math.abs(g.dy) * 1.4;
  const swipes = usePan({
    move: (g) => stage === 'open' && !turning && !sliding && !fold && sideways(g, 14),
    onMove: (g) => {
      if (two) return;
      // A phone: the page follows your finger.
      if (!dragging.current) {
        const way = g.dx < 0 ? 1 : -1;
        const from = spread * 2 + side;
        const to = from + way;
        if (to < 0 || to >= pages.length) {
          dragging.current = 'no';
          return;
        }
        dragging.current = { from, to, way };
        v.over.setValue(way > 0 ? 0 : 1);
        setFold({ from, to, way });
      }
      const one = dragging.current;
      if (one !== 'no') v.over.setValue(one.way > 0 ? share(g, 1) : 1 - share(g, -1));
    },
    onEnd: (g) => {
      const one = dragging.current;
      if (two || !one || one === 'no') {
        dragging.current = null;
        if (two && sideways(g, 45)) turn(g.dx < 0 ? 1 : -1);
        // A phone on the first page: swiping back shuts the book.
        else if (!two && one === 'no' && g.dx > 45) close();
        return;
      }
      // Far enough, or a quick flick: it goes over. Otherwise it falls back.
      const through = share(g, one.way) > 0.3 || -one.way * g.vx > 0.35;
      finishFlip(one, through, through ? 320 : 220);
    },
    onLost: () => {
      const one = dragging.current;
      if (one && one !== 'no') finishFlip(one, false, 200);
      else dragging.current = null;
    },
  });

  // ---- Drawing ----
  // The book's box holds BOTH pages (left page first), so every tap inside it lands – also on Android.
  const X0 = w + m;
  const Y0 = m;
  const from = (value: Animated.Value, shut: number, opened: number) => value.interpolate({ inputRange: [0, 1], outputRange: [shut, opened] });
  const turned = (value: Animated.Value, shut: string, opened: string) => value.interpolate({ inputRange: [0, 1], outputRange: [shut, opened] });
  const flip = (value: Animated.Value, firstHalf: number, secondHalf: number) =>
    value.interpolate({ inputRange: [0, 0.5, 0.5001, 1], outputRange: [firstHalf, firstHalf, secondHalf, secondHalf] });
  const shadowOf = (value: Animated.Value, most: number) => value.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, most, 0] });
  // Shut, the book has some height: the cover sits a little up and to the left of the back, with the page edges
  // in between. (Phones draw a turned picture flat, so the height is drawn by hand.) It goes away while it lifts.
  const raised = (share: number) => ({ transform: [{ translateX: from(v.a, -0.029 * w * share, 0) }, { translateY: from(v.a, -0.072 * w * share, 0) }] });

  const bookStyle = {
    width: 2 * (w + m),
    height: h + 2 * m,
    transformOrigin: `${X0 + w / 2}px ${Y0 + h / 2}px`,
    transform: [
      { translateX: Animated.add(Animated.add(from(v.a, rest.x, W / 2), Animated.multiply(v.b, v.shift)), -(X0 + w / 2)) },
      { translateY: from(v.a, rest.y - Y0 - h / 2, cy - Y0 - h / 2) },
      // (rest.s is made a little smaller by LIFTED, because a book lifted towards you looks bigger.)
      { scale: from(v.a, rest.s * LIFTED, 1) },
      { perspective: w * FAR },
      // The tilted book is lifted towards you by a bit more than its far edge leans away. Without this the half
      // that leans "into" the screen is hidden on an iPhone (it ends up behind the desk). There is no plain
      // "move towards me", so it is made of three moves: turn a quarter, slide, turn back.
      { rotateX: '90deg' },
      { translateY: from(v.a, w * LIFT, 0) },
      { rotateX: '-90deg' },
      { rotateX: turned(v.a, '38deg', '0deg') },
      { rotateZ: turned(v.a, '22deg', '0deg') },
    ],
  };

  const isOpen = stage === 'open';
  // The months in the book (oldest first), each with the page it starts on; and the month you are looking at.
  const months = useMemo(() => {
    const all = pages.flatMap((one, index) => (one.month ? [{ index, month: one.month, year: one.year }] : []));
    const years = new Set(all.map((one) => one.year)).size > 1;
    return all.map((one) => ({
      index: one.index,
      name: one.year ? `${one.month} ${one.year}` : one.month,
      short: one.month.slice(0, 3) + (years && one.year ? ` ’${String(one.year).slice(2)}` : ''),
    }));
  }, [pages]);
  const lookingAt = (turning ? turning.to : spread) * 2 + (two ? 1 : side);
  const monthNow = months.reduce((found, one) => (one.index <= lookingAt ? one.index : found), -1);
  const tabTall = Math.max(30, 2.1 * em);
  const tabs = useRef<ScrollViewInstance>(null);
  const busy = !!turning || sliding || !!fold;
  const leftPage = turning ? turning.low * 2 : spread * 2;
  const rightPage = turning ? turning.low * 2 + 3 : spread * 2 + 1;
  const page = (index: number, live: boolean) => (
    <PageView
      page={pages[index]}
      left={index % 2 === 0}
      width={w}
      height={h}
      cover={cover}
      hand={look.hand}
      person={person}
      photos={photos}
      marks={marks}
      onLike={live ? onLike : undefined}
      addSpot={addSpot}
      onAddMoved={onAddMoved}
      maxText={maxText}
      onOpen={live ? onOpenEntry : undefined}
      onAdd={live && mine ? onAdd : undefined}
    />
  );
  const half = { position: 'absolute' as const, top: 0, width: w + m, height: h + 2 * m };
  const corner = Math.max(3 * em, 46);
  const cornerArt = (mirror: boolean) => (
    <View style={[{ position: 'absolute', bottom: 0.4 * em, width: 1.9 * em, height: 1.9 * em, borderTopLeftRadius: 0.7 * em, overflow: 'hidden' }, mirror ? { left: 0.4 * em, transform: [{ scaleX: -1 }] } : { right: 0.4 * em }]}>
      <LinearGradient colors={['#fffdf4', '#fffdf4', '#d8c9a4', 'rgba(92,74,44,0.4)', 'rgba(92,74,44,0)']} locations={[0, 0.2, 0.48, 0.5, 0.62]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
    </View>
  );
  const showNext = isOpen && !busy && !(two || side === 1 ? spread >= last : false);
  const showBack = isOpen && !busy && !(two || side === 0 ? spread <= 0 : false);

  return (
    <View style={StyleSheet.absoluteFill} {...swipes}>
      <Desk />
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: J.deskDim, opacity: from(v.a, 0, 0.62) }]} pointerEvents="none" />
      {isOpen ? <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel="Close the journal" /> : null}

      {/* While the book is shut a screen reader finds only "Open the journal", not the pages under the cover. */}
      <Animated.View
        style={[styles.book, bookStyle]}
        pointerEvents={isOpen && !busy ? 'box-none' : 'none'}
        accessibilityElementsHidden={!isOpen}
        importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}>
        {/* Its shadow on the desk, the back cover, and the edges of the pages. */}
        <View style={{ position: 'absolute', left: X0, top: Y0, width: w, height: h, borderRadius: 2 * em, boxShadow: `${0.05 * w}px ${0.09 * w + 6}px 34px rgba(0,0,0,0.55)` }} />
        <Animated.View style={[{ position: 'absolute', left: X0 + 0.26 * w - 3.4 * em, top: Y0 + h - 0.4 * em, opacity: from(v.b, 1, 0) }, raised(0.4)]}>
          <RibbonTail colour={cover.ribbon} em={em} flip />
        </Animated.View>
        <Skin cover={cover} style={[half, { left: X0, borderTopLeftRadius: 0.3 * em, borderBottomLeftRadius: 0.3 * em, borderTopRightRadius: 1.7 * em, borderBottomRightRadius: 1.7 * em }]} />
        {[0.2, 0.4, 0.6, 0.8].map((share) => (
          <Animated.View
            key={share}
            style={[{ position: 'absolute', left: X0, top: Y0, width: w - 0.1 * em, height: h, backgroundColor: J.pageEdges, borderWidth: 1, borderColor: J.pageEdgeLine, borderTopLeftRadius: 0.2 * em, borderBottomLeftRadius: 0.2 * em, borderTopRightRadius: 1.3 * em, borderBottomRightRadius: 1.3 * em }, raised(share)]}
          />
        ))}

        <Animated.View style={[StyleSheet.absoluteFill, raised(1)]} pointerEvents="box-none">
          {/* The left half: only there once the cover has landed on it. */}
          <Skin cover={cover} style={[half, { left: 0, opacity: isOpen ? 1 : 0, borderTopLeftRadius: 1.7 * em, borderBottomLeftRadius: 1.7 * em, borderTopRightRadius: 0.3 * em, borderBottomRightRadius: 0.3 * em }]}>
            <View style={{ position: 'absolute', left: m, top: m }}>{page(leftPage, isOpen)}</View>
          </Skin>
          <View style={{ position: 'absolute', left: X0, top: Y0 }}>{page(rightPage, isOpen)}</View>

          {/* The page that is turning over. */}
          {turning ? (
            <Animated.View
              style={{ position: 'absolute', left: X0, top: Y0, width: w, height: h, transformOrigin: 'left center', transform: [{ perspective: w * 5 }, { rotateY: turned(v.leaf, '0deg', '-180deg') }] }}
              renderToHardwareTextureAndroid
              pointerEvents="none">
              <Animated.View style={[StyleSheet.absoluteFill, { opacity: flip(v.leaf, 1, 0) }]}>{page(turning.low * 2 + 1, false)}</Animated.View>
              <Animated.View style={[StyleSheet.absoluteFill, { opacity: flip(v.leaf, 0, 1), transform: [{ scaleX: -1 }] }]}>{page(turning.low * 2 + 2, false)}</Animated.View>
              <Animated.View style={[StyleSheet.absoluteFill, styles.dark, { opacity: shadowOf(v.leaf, 0.3) }]} />
            </Animated.View>
          ) : null}

          {/* A phone: the page that flips over under your finger. It turns on its left edge, like a notepad, and
              shows its plain back once it is past upright. */}
          {fold ? (
            <Animated.View
              style={{
                position: 'absolute',
                left: (fold.way > 0 ? fold.to : fold.from) % 2 === 0 ? m : X0,
                top: Y0,
                width: w,
                height: h,
                transformOrigin: 'left center',
                opacity: v.over.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }),
                transform: [{ perspective: w * 5 }, { rotateY: turned(v.over, '0deg', '-150deg') }],
              }}
              renderToHardwareTextureAndroid
              pointerEvents="none">
              <Animated.View style={[StyleSheet.absoluteFill, { opacity: v.over.interpolate({ inputRange: [0, 0.6, 0.6001, 1], outputRange: [1, 1, 0, 0] }) }]}>
                {page(fold.way > 0 ? fold.from : fold.to, false)}
              </Animated.View>
              <Animated.View style={[StyleSheet.absoluteFill, styles.back, { borderRadius: 1.3 * em, opacity: v.over.interpolate({ inputRange: [0, 0.6, 0.6001, 1], outputRange: [0, 0, 1, 1] }) }]} />
              <Animated.View style={[StyleSheet.absoluteFill, styles.dark, { opacity: shadowOf(v.over, 0.28) }]} />
            </Animated.View>
          ) : null}

          {/* The ribbon down the middle, hanging out of the bottom. */}
          <Animated.View style={{ position: 'absolute', left: X0 - 0.45 * em, top: Y0, width: 0.9 * em, height: h, opacity: v.b.interpolate({ inputRange: [0, 0.5, 0.75, 1], outputRange: [0, 0, 1, 1] }) }} pointerEvents="none">
            <View style={{ flex: 1, backgroundColor: cover.ribbon }}>
              <LinearGradient colors={[shade(0.27), shine(0.2), shade(0.27)]} locations={[0, 0.45, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
            </View>
            <View style={{ position: 'absolute', left: 0, top: h - 1 }}>
              <RibbonTail colour={cover.ribbon} em={em} />
            </View>
          </Animated.View>

          {/* The cover: swings open on its left side. Its inside shows the left page. */}
          <Animated.View
            style={[half, { left: X0, opacity: isOpen ? 0 : 1, transformOrigin: 'left center', transform: [{ perspective: w * 5 }, { rotateY: turned(v.b, '0deg', '-180deg') }] }]}
            renderToHardwareTextureAndroid
            pointerEvents="none">
            <Animated.View style={[StyleSheet.absoluteFill, { opacity: flip(v.b, 1, 0) }]}>
              <CoverFront look={look} width={w + m} height={h + 2 * m} em={em} />
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, { opacity: flip(v.b, 0, 1), transform: [{ scaleX: -1 }] }]}>
              <Skin cover={cover} style={{ flex: 1, borderTopLeftRadius: 1.7 * em, borderBottomLeftRadius: 1.7 * em, borderTopRightRadius: 0.3 * em, borderBottomRightRadius: 0.3 * em }}>
                <View style={{ position: 'absolute', left: m, top: m }}>{stage === 'moving' ? page(spread * 2, false) : null}</View>
              </Skin>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, styles.dark, { opacity: shadowOf(v.b, 0.42), borderRadius: 1.7 * em }]} />
          </Animated.View>

          {/* "Aa" and the folded corners. */}
          {isOpen && !busy && mine && onLook ? (
            <Pressable
              onPress={onLook}
              hitSlop={6}
              style={[styles.tool, { left: two || side === 1 ? X0 + w - 0.55 * em - 44 : X0 - 0.03 * w - 44, top: Y0 + 0.35 * em }]}
              accessibilityRole="button"
              accessibilityLabel="Change how it looks">
              <Text style={{ fontFamily: handOf(look.hand).family, fontSize: 1.5 * em, color: J.ink, opacity: 0.75 }} allowFontScaling={false}>
                Aa
              </Text>
            </Pressable>
          ) : null}
          {showNext ? (
            <Pressable
              onPress={() => turn(1)}
              style={{ position: 'absolute', left: (two || side === 1 ? X0 + w : X0) - corner, top: Y0 + h - corner, width: corner, height: corner }}
              accessibilityRole="button"
              accessibilityLabel="Next page">
              {cornerArt(false)}
            </Pressable>
          ) : null}
          {showBack ? (
            <Pressable
              onPress={() => turn(-1)}
              style={{ position: 'absolute', left: two || side === 0 ? X0 - w : X0, top: Y0 + h - corner, width: corner, height: corner }}
              accessibilityRole="button"
              accessibilityLabel="Page before">
              {cornerArt(true)}
            </Pressable>
          ) : null}
        </Animated.View>
      </Animated.View>

      {/* The months, as paper tabs sticking out of the top of the book. A tap flips through the pages to it. */}
      {isOpen && months.length > 0 ? (
        <View style={{ position: 'absolute', left: 56, right: 8, top: Math.max(4, cy - h / 2 - m - tabTall + 3), height: tabTall }}>
          <ScrollView
            ref={tabs}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabs}
            onContentSizeChange={() => tabs.current?.scrollToEnd({ animated: false })}
            accessibilityLabel="Months">
            {months.map((one) => {
              const here = one.index === monthNow;
              return (
                <Pressable
                  key={one.index}
                  onPress={() => flipTo(one.index)}
                  style={[styles.tab, { height: here ? tabTall : tabTall - 5, backgroundColor: here ? cover.ribbon : J.paper }]}
                  accessibilityRole="button"
                  accessibilityLabel={`Flip to ${one.name}`}
                  accessibilityState={{ selected: here }}>
                  <Text style={{ fontFamily: handOf(look.hand).family, fontSize: 16, color: here ? '#fffdf4' : J.ink }} maxFontSizeMultiplier={1.2}>
                    {one.short}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {stage === 'shut' ? (
        <Pressable
          onPress={open}
          style={{ position: 'absolute', left: rest.x - (w * rest.s) / 2, top: rest.y - (h * rest.s * 0.9) / 2, width: w * rest.s, height: h * rest.s * 0.9 }}
          accessibilityRole="button"
          accessibilityLabel={`Open the journal: ${look.title}`}
        />
      ) : null}
    </View>
  );
});

// How far away the eye is (in page widths), how far the shut book is lifted towards it, and how much bigger that
// lift makes it look (undone in its size).
const FAR = 4.6;
const LIFT = 0.62;
const LIFTED = (FAR - LIFT) / FAR;
// The most pages that turn over, one after the other, when you flip through to a month.
const MOST_FLIPS = 7;

const styles = StyleSheet.create({
  book: { position: 'absolute', left: 0, top: 0 },
  back: { backgroundColor: J.paper },
  dark: { backgroundColor: '#1a1206' },
  tabs: { flexGrow: 1, justifyContent: 'flex-end', alignItems: 'flex-end' },
  tab: { minWidth: 46, paddingHorizontal: 10, marginLeft: 4, alignItems: 'center', justifyContent: 'center', borderTopLeftRadius: 8, borderTopRightRadius: 8 },
  tool: { position: 'absolute', width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
