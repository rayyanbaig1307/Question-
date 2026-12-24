import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Dimensions,
  Linking,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type PanResponderGestureState,
  type ViewProps,
} from 'react-native';
import MapView, { Circle, Marker, type Details, type LatLng, type Region } from 'react-native-maps';
import Animated, { LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { DownNowRow } from '@/components/DownNow';
import { GLOBE_AVAILABLE, Globe, type GlobePerson, type GlobeSpot } from '@/components/globe/GlobeViewSafe';
import { areaAround, NEUTRAL_REGION, previewCentre } from '@/components/home/plans/mapPreview';
import { IconButton } from '@/components/IconButton';
import { LocationIntro } from '@/components/map/LocationIntro';
import { useOverlays } from '@/components/Overlays';
import { openPlansTab } from '@/components/Plans';
import { PlusStar } from '@/components/PlusStar';
import { MapIcon } from '@/components/shop/MapIcon';
import { PullUpMapRow } from '@/components/PullUp';
import { SafeEdge } from '@/components/SafeEdge';
import { useMe } from '@/lib/auth';
import { downLabel, listenForDownNow, useDownNow } from '@/lib/downNow';
import { friendlyError } from '@/lib/errors';
import { useCheckIns } from '@/lib/checkIns';
import { fetchMapLocations, setLocationSharing, type FriendLocation } from '@/lib/location';
import { mapIntroSeen, markMapIntroSeen } from '@/lib/locationIntro';
import { useMapTitle } from '@/lib/mapTitle';
import { locationNeverAsked, useLocationSettings, whereAmI } from '@/lib/worldMap';
import { EARTH, spotWords } from '@/lib/placeNames';
import { usePlans } from '@/lib/plans';
import { usePlusFor } from '@/lib/plus';
import { PULL_UP_MAX_FRIENDS, usePullUps } from '@/lib/pullUp';
import { fetchWornOf, useMyShop } from '@/lib/shop';
import { supabase } from '@/lib/supabase';
import { timeAgo } from '@/lib/time';
import { colors, font, radius, space } from '@/theme';

// Each visit gets its own channel name – two listeners on the same name break the realtime library (docs/HANDOFF.md).
let mapListener = 0;

// Only for the 🌍 button (you asked for the whole world). The map never OPENS on it: it starts on a city
// (NEUTRAL_REGION) until the first zoom picks your area.
const WHOLE_WORLD = { latitude: 25, longitude: 0, latitudeDelta: 120, longitudeDelta: 120 };

// Zooming so everyone fits keeps them clear of the card at the bottom: the card's real height (with the space around
// it – small when it's folded down), plus room for a bubble and its name tag.
const BUBBLE_ROOM = 80;
// Before the card has been measured: as much room as before the card could fold.
const NOT_MEASURED_YET = 260;
// Room for the close button and the title at the top.
const ROOM_AT_TOP = 160;
// On a small phone the open card (with Pull up and Down now in it) is a big part of the screen. However tall it is,
// at least this much map is left to zoom everyone into, so they don't pile up in a thin strip.
const LEAST_MAP_TO_FIT = 160;
function roomAtBottom(cardArea: number) {
  const wanted = cardArea > 0 ? cardArea + BUBBLE_ROOM : NOT_MEASURED_YET;
  const most = Dimensions.get('window').height - ROOM_AT_TOP - LEAST_MAP_TO_FIT;
  return Math.max(0, Math.min(wanted, most));
}
// The card got at least this much taller or smaller since the last zoom (folded, opened, or Down now's row came in a
// moment later): zoom again, so the bubbles use the room there is – unless you moved the map yourself.
const CHANGED_A_LOT = 40;
// You moved the map yourself: a finger on the map that moved more than this (a tap on a bubble wobbles less), or two
// fingers (a pinch). Android's map also says so itself. The iPhone's map doesn't, so there a move that ends this long
// after our own zoom counts as you too (in case the phone doesn't pass the finger on).
const FINGER_MOVES = 10;
const ZOOM_SETTLES_MS = 2500;

// 🌍 One 3D map (the owner, 30 Nov: "a full 3D map that zooms in and out, full Earth… remove the flat map"; picked
// "Apple's own globe"). On an iPhone the map is ALWAYS Apple's 3D satellite map: a round Earth when you're far out,
// and one smooth zoom from there down to the streets (tilt it with two fingers). Free, and already in the app.
// Android's map (Google) has no round Earth, so it stays the flat drawn map there.
const APPLE_GLOBE = Platform.OS === 'ios';
// The middle of the Check-ins button's row is this far under the top of the bottom area (the space above the
// button, then half the button).
const CHIP_ROW_MIDDLE = 36;
// With no Check-ins row: Apple's marks sit this far above the bottom area's top.
const APPLE_MARKS_ABOVE_CARD = 4;
// Apple's logo and "Legal" link: this far in from the side, and the logo is about this wide (on a phone with no
// home line the Legal link sits to the left of it).
const APPLE_LOGO_SIDE = 16;
const APPLE_LOGO_ROOM = 56;
// The strip under the card (the phone's home-line area) fits them from this height.
const HOME_STRIP = 28;
// Their real sizes, measured on an iPhone (30 Nov): the logo's letters are 12.5 points tall and sit 13.5 points
// ABOVE the bottom of its own box (the box has empty room under them); the word "Legal" is 8.5 points tall and
// sits right on the bottom of its box. The map places each BOX, so to put both on one line each needs its own number.
const APPLE_LOGO_TALL = 12.5;
const APPLE_LOGO_LIFT = 13.5;
const LEGAL_TALL = 8.5;
// Where each box's bottom goes (points up from the bottom of the screen) so that the logo and the Legal link are
// both centred on a line `middle` points up. (Never exactly 0: the map takes 0 as "not set".)
function appleMarks(middle: number): { logo: number; legal: number } {
  const notZero = (value: number) => (Math.round(value) === 0 ? 1 : Math.round(value));
  return { logo: notZero(middle - APPLE_LOGO_TALL / 2 - APPLE_LOGO_LIFT), legal: notZero(middle - LEGAL_TALL / 2) };
}
// Taps on Apple's 3D map. That map doesn't pass a tap on to a friend's bubble the way the flat map did (the owner,
// 30 Nov: "I cannot click on people"), so the app also works out itself what is under your finger.
// A tap: the finger comes up within this long, without moving more than FINGER_MOVES.
const TAP_MS = 450;
// A bubble counts as tapped this close to its face (which sits a little above its spot: the name tag hangs under it).
const BUBBLE_TAP = 42;
const BUBBLE_ABOVE = 18;
// A check-in pin stands on its spot: about this wide and tall.
const PIN_HALF_WIDE = 80;
const PIN_TALL = 40;
// One tap can reach the app more than one way (the bubble itself, the map picking it, the map's own tap, the finger):
// the same thing "tapped" again within this long, by ANOTHER way, is the same tap. (The same way twice is two taps.)
const SAME_TAP_MS = 600;
type TapWay = 'bubble' | 'picked' | 'map' | 'finger';
// The time now (in a function of its own: it's only ever asked when a tap comes in).
const nowMs = () => Date.now();
// 🌍 flies this high: the whole Earth on screen.
const GLOBE_HEIGHT_M = 22_000_000;
// Our own drawn globe (components/globe) is switched off (GlobeViewSafe.tsx) since the owner picked Apple's. The code
// for it below only runs if it is switched on again; the next three are for it.
// Pinch the normal map out until this many degrees of latitude are on screen, and the globe takes over.
const GLOBE_FROM = 80;
// Leaving the globe: how much shows on the normal map after tapping a place (about a country), or a friend's bubble
// (about a city and its surroundings).
const FROM_GLOBE_PLACE = { latitudeDelta: 14, longitudeDelta: 14 };
const FROM_GLOBE_BUBBLE = { latitudeDelta: 0.6, longitudeDelta: 0.6 };
// The room the close button and the big title take at the top, under the phone's own top edge.
const GLOBE_TOP = 124;
// "Back to me": about a small town on screen.
const NEAR_ME = { latitudeDelta: 0.06, longitudeDelta: 0.06 };
// A rough area is about 2 km wide (the server's squares): the blob drawn for it.
const ROUGH_AREA_RADIUS_M = 1100;

// 🏙️ The map opens on YOUR area, about a city (the owner, 18 Dec 2026: "zoomed on my area, not the whole Earth";
// 19 Dec: never the whole Earth, not even for a moment). The rules are shared with the Plans tab's small map:
// areaAround, previewCentre and NEUTRAL_REGION in components/home/plans/mapPreview.ts.

// ---------------------------------------------------------------------------
// The card at the bottom folds down: tap its handle (or swipe it down) and it shrinks to a slim bar, so the map
// shows; tap the bar (or swipe it up) and it opens again. Folded with friends picked, it shows just the Pull up row.
// ---------------------------------------------------------------------------

// How it slides (the phone's "Reduce motion" setting turns the slide off by itself).
const CARD_MS = 250;
const CARD_SLIDES = LinearTransition.duration(CARD_MS);
// A swipe starts after this many points up or down (more up/down than sideways), so taps still reach the rows.
const SWIPE_STARTS = 8;
// Let go after dragging the card down this far (or after a quick flick) and it folds; up this far and it opens. Both
// counted from where your finger first touched the card.
const FOLD_AFTER = 60;
const OPEN_AFTER = 24;
const FLICK = 0.5;
// The folded bar only lifts a little with your finger.
const MOST_LIFT = 16;
// The handle on the open card is 16 points tall. The space above the card (16) and the gap under the handle (12) count
// too, so it's 44 points to tap – without covering the first row.
const HANDLE_SLOP = { top: 16, bottom: 12 };

// Folded or open, for the rest of the time the app is open (the next visit to the map is the way you left it).
// Nothing is saved on the phone: a fresh start always opens it.
let foldedThisSession = false;
function rememberFolded(folded: boolean) {
  foldedThisSession = folded;
}

function isSwipe(folded: boolean, gesture: PanResponderGestureState) {
  const upOrDown = Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.5;
  return upOrDown && (folded ? gesture.dy < -SWIPE_STARTS : gesture.dy > SWIPE_STARTS);
}

// Where the card is while your finger moves it: the open card follows it down, the folded bar lifts a little.
function dragFor(folded: boolean, dy: number) {
  return folded ? Math.max(-MOST_LIFT, Math.min(0, dy / 3)) : Math.max(0, dy);
}

// Let go: fold (true), open (false), or stay as it is (null).
function swipeEnds(folded: boolean, dy: number, vy: number): boolean | null {
  if (!folded && (dy > FOLD_AFTER || (dy > 0 && vy > FLICK))) return true;
  if (folded && (dy < -OPEN_AFTER || (dy < 0 && vy < -FLICK))) return false;
  return null;
}

// The friend map: see friends who share their location. You stay hidden unless you turn sharing on.
// Friends who are down now 🟢 get a green ring. (Ghost mode means no spot on the map at all, so a friend who is down
// but hidden never shows here – only in the friends list.)
// Pull up 📍: while the server has it, tapping a friend's bubble picks them (an orange ring with a ✓), and the card at
// the bottom invites the friends you picked (folded, it shows just the Pull up row then). Without Pull up, tapping a
// bubble opens their profile, as before. Since 18 Dec 2026 the invite is a plan for the friends you picked
// (/pull-up/new saves it with inviteToPlan), so it shows in "Today's plans" on their Plans tab and yours.
// 🏙️ It opens on your area, about a city (firstZoom below), not the whole Earth – or fits everyone when it can't
// tell where you are. It never asks the phone for your location by itself.
//
// Two ways to show it (19 Dec 2026, the owner: "a Pull up tab… the first thing they see"):
// - its own screen (app/(app)/map.tsx, with a ✕ to close), and
// - `embedded`: the Pull up tab on Home (no ✕; it sits under Home's top bar and above the tab bar, `bottomSpace`).
//   It only loads and listens while `active` (the tab is on screen).
export function FriendMapView({ embedded = false, active = true, bottomSpace = 0 }: {
  embedded?: boolean;
  active?: boolean;
  bottomSpace?: number;
}) {
  const { userId, profile, setProfile } = useMe();
  const { showToast } = useOverlays();
  const safeArea = useSafeAreaInsets();
  // Embedded: Home's top bar is above it already, and the tab bar is under it.
  const insets = embedded ? { ...safeArea, top: 0, bottom: bottomSpace } : safeArea;
  const mapRef = useRef<MapView>(null);
  const zoomedIn = useRef(false);
  // The neutral city was shown once already (nobody to show): later loads don't move the map back to it.
  const neutralShown = useRef(false);
  // Where everyone is (the latest list), how tall the card at the bottom is (with the space around it), and the last
  // zoom: how much room it left at the bottom, and when it was done. Kept here, not only on screen: the card can be
  // measured a moment before or after a new list is drawn.
  // What the last zoom fitted: your area (when the map knows where you are) or everyone. A new card height fits
  // the same again.
  const fitted = useRef<LatLng[]>([]);
  const cardArea = useRef(0);
  const lastFit = useRef<{ bottom: number; at: number } | null>(null);
  // You moved the map yourself since that zoom: from then on it stays where you put it.
  const movedByHand = useRef(false);
  // Where a finger went down on the map (to notice it moving the map).
  const fingerAt = useRef<{ x: number; y: number } | null>(null);
  // A tap that may be in the making: where and when one finger went down (nothing once it moved or a second came).
  const tapping = useRef<{ x: number; y: number; at: number } | null>(null);
  // The last thing a tap did, and when (see SAME_TAP_MS).
  const lastTapped = useRef<{ what: string; way: TapWay; at: number } | null>(null);
  const [spots, setSpots] = useState<FriendLocation[] | null>(null);
  // 🛍️ Coin shop map icons: who is wearing which (yours comes straight from your own shop, so a change shows at once).
  const myShop = useMyShop();
  const [mapIcons, setMapIcons] = useState<ReadonlyMap<string, string>>(new Map());
  const spotPeople = useMemo(() => (spots ?? []).map((spot) => spot.user_id).sort().join(','), [spots]);
  useEffect(() => {
    if (!spotPeople) return;
    let onScreen = true;
    void fetchWornOf(spotPeople.split(',')).then((worn) => {
      if (!onScreen) return;
      const next = new Map<string, string>();
      for (const [person, wearing] of worn) if (wearing.mapIcon) next.set(person, wearing.mapIcon);
      setMapIcons(next);
    });
    return () => {
      onScreen = false;
    };
  }, [spotPeople]);
  const [busy, setBusy] = useState(false);
  const sharing = profile?.location_sharing ?? false;
  // 🌍 The big title ("Earth" → country → city), the whole-world view, and check-ins 📍 (hidden until the server has
  // them).
  const place = useMapTitle();
  const [world, setWorld] = useState(false);
  // The drawn globe: only where it can be drawn, and not after it failed once.
  const [globeBroken, setGlobeBroken] = useState(false);
  const drawnGlobe = GLOBE_AVAILABLE && !globeBroken;
  const onGlobe = world && drawnGlobe;
  // Two fingers were on the normal map (a pinch), and where the map was last looking.
  const pinched = useRef(false);
  const lookingAt = useRef<GlobeSpot | null>(null);
  // 🔁 On Home's Pull up tab the map is hidden while you're on another tab, and Apple's map can lose the friend
  // bubbles when it is hidden and shown again (the owner, 19 Dec: "my friend's no longer viewable on the map"). So
  // each time the tab comes back the map is drawn fresh (`mapKey`), at the place you left it (`lastRegion`).
  const lastRegion = useRef<Region | null>(null);
  const [fresh, setFresh] = useState<{ key: number; start: Region }>({ key: 0, start: NEUTRAL_REGION });
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) {
      const start = lastRegion.current;
      setFresh((now) => ({ key: now.key + 1, start: start ?? now.start }));
      if (!start) {
        // You left before the first zoom had settled: zoom to your area again once the friends are loaded.
        zoomedIn.current = false;
        movedByHand.current = false;
      } else if (lastFit.current) {
        // The new map reports where it starts: that's us, not your finger (so the card can still refit).
        lastFit.current = { ...lastFit.current, at: Date.now() };
      }
    }
    wasActive.current = active;
  }, [active]);
  // The place that faces you when the globe opens.
  const [globeStart, setGlobeStart] = useState<GlobeSpot>({ latitude: WHOLE_WORLD.latitude, longitude: WHOLE_WORLD.longitude });
  // How tall the card at the bottom is (the globe sits in the middle of the room above it).
  const [cardHeight, setCardHeight] = useState(0);
  const checkIns = useCheckIns(userId);
  const location = useLocationSettings(userId);
  // The intro pages: on your first visit while hidden ('first'), or because you tapped "Show me" before the phone
  // ever asked about location ('share').
  const [intro, setIntro] = useState<'first' | 'share' | null>(null);
  const down = useDownNow(userId);
  const pull = usePullUps(userId);
  // Plans 📋: a button at the top right opens the Plans tab (only once the server has it).
  const plans = usePlans(userId);
  // The friends picked for a pull up (by tapping their bubbles).
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  // The card at the bottom is folded down to a slim bar.
  const [folded, setFolded] = useState(foldedThisSession);
  // How far your finger has moved the card (0 when you let go).
  const dragged = useSharedValue(0);
  const draggedStyle = useAnimatedStyle(() => ({ transform: [{ translateY: dragged.get() }] }));

  // Zoom so these points fit above the card (as tall as it is right now).
  const fitEveryone = useCallback((points: LatLng[]) => {
    const bottom = roomAtBottom(cardArea.current);
    lastFit.current = { bottom, at: Date.now() };
    fitted.current = points;
    mapRef.current?.fitToCoordinates(points, { edgePadding: { top: ROOM_AT_TOP, right: 80, bottom, left: 80 }, animated: true });
  }, []);

  // The first zoom, always about a city (never "fit everyone" – friends in two countries would make that a continent):
  //   1. your own spot on the map,
  //   2. else where the phone is – only if Peekaboo may already use the location (whereAmI never asks; nothing saved),
  //   3. else the middle of the biggest group of friends (the same rule as the Plans tab's small map),
  //   4. with nobody at all, a city to look at (NEUTRAL_REGION) – once; the next load tries again.
  // Not when you moved the map yourself while the phone was looking.
  const firstZoom = useCallback(
    async (found: FriendLocation[]) => {
      const mine = found.some((spot) => spot.user_id === userId);
      const phone = mine ? null : await whereAmI();
      if (movedByHand.current) return;
      const centre = previewCentre(found, userId, phone);
      if (centre) {
        fitEveryone(areaAround(centre));
        return;
      }
      // Nobody to show yet: the next load tries again.
      zoomedIn.current = false;
      if (!neutralShown.current) {
        neutralShown.current = true;
        fitEveryone(areaAround(NEUTRAL_REGION));
      }
    },
    [fitEveryone, userId],
  );

  const load = useCallback(() => {
    fetchMapLocations()
      .then((found) => {
        setSpots(found);
        // The first time: zoom to your area (or, when the map can't tell where you are, so everyone fits).
        if (!zoomedIn.current) {
          zoomedIn.current = true;
          movedByHand.current = false;
          void firstZoom(found);
        }
      })
      .catch(() => setSpots((current) => current ?? []));
  }, [firstZoom]);

  // Load now, and move friends around live when they update their spot. Down now listens on a channel of its own.
  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      load();
      const stopDown = listenForDownNow(userId);
      const channel = supabase
        .channel(`map-${userId}-${++mapListener}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, load)
        .subscribe();
      return () => {
        stopDown();
        supabase.removeChannel(channel);
      };
    }, [active, load, userId]),
  );

  // The card was drawn (or changed size: folded, opened, a row came in). If that changes the room at the bottom a lot
  // since the last zoom, zoom again: nobody hidden under an open card, and a folded one gives the bubbles more room.
  // Not after you moved the map yourself – then it stays where you put it.
  function cardLaidOut(event: LayoutChangeEvent) {
    cardArea.current = event.nativeEvent.layout.height;
    setCardHeight(Math.round(cardArea.current));
    const last = lastFit.current;
    if (!last || movedByHand.current || fitted.current.length === 0) return;
    if (Math.abs(roomAtBottom(cardArea.current) - last.bottom) >= CHANGED_A_LOT) fitEveryone(fitted.current);
  }

  // A finger on the map: if it moves the map (or a second finger pinches), that's you.
  function fingerDown(event: GestureResponderEvent) {
    const { pageX, pageY, touches } = event.nativeEvent;
    fingerAt.current = { x: pageX, y: pageY };
    // A new touch starts with one finger; a second one makes it a pinch.
    pinched.current = (touches?.length ?? 0) > 1;
    if (pinched.current) movedByHand.current = true;
    tapping.current = pinched.current ? null : { x: pageX, y: pageY, at: event.nativeEvent.timestamp };
  }
  function fingerMoved(event: GestureResponderEvent) {
    const { pageX, pageY, touches } = event.nativeEvent;
    const start = fingerAt.current;
    const far = start !== null && Math.hypot(pageX - start.x, pageY - start.y) > FINGER_MOVES;
    if ((touches?.length ?? 0) > 1) pinched.current = true;
    if (far || pinched.current) {
      movedByHand.current = true;
      tapping.current = null;
    }
  }

  // The globe opens. The card at the bottom folds down for it, so the ball has room (not remembered: back on the
  // normal map the card is the way you left it).
  function openGlobe() {
    pinched.current = false;
    movedByHand.current = true;
    // It opens facing you, or (if you're hidden) where the map was looking.
    const mine = (spots ?? []).find((spot) => spot.user_id === userId);
    setGlobeStart(mine ? { latitude: mine.latitude, longitude: mine.longitude } : lookingAt.current ?? { latitude: WHOLE_WORLD.latitude, longitude: WHOLE_WORLD.longitude });
    setFolded(true);
    setWorld(true);
  }

  // The globe closes; the card goes back to how you left it.
  function closeGlobe() {
    setWorld(false);
    setFolded(foldedThisSession);
  }

  // The map stopped moving. Android's map says whether it was a finger. The iPhone's doesn't: there a move that ends
  // long after our own zoom was you (a finger was noticed above already).
  function mapMoved(region: Region, details?: Details) {
    // (A hidden map can report a size-0 place: not kept.)
    if (active && region.latitudeDelta > 0 && region.longitudeDelta > 0) lastRegion.current = region;
    place.mapStopped(region);
    lookingAt.current = { latitude: region.latitude, longitude: region.longitude };
    if (drawnGlobe) {
      // (Only with our own drawn globe.) Pinched the map all the way out: the globe takes over, facing where you
      // were looking.
      const byHand = Platform.OS === 'android' ? details?.isGesture === true : pinched.current;
      if (!world && byHand && region.latitudeDelta >= GLOBE_FROM) openGlobe();
    }
    const last = lastFit.current;
    if (!last) return;
    if (Platform.OS === 'android') {
      if (details?.isGesture === true) movedByHand.current = true;
      return;
    }
    if (Date.now() - last.at > ZOOM_SETTLES_MS) movedByHand.current = true;
  }

  // Fold the card down or open it again (the handle, the bar, or a swipe). Remembered while the app is open.
  const foldCard = useCallback(
    (fold: boolean) => {
      rememberFolded(fold);
      setFolded(fold);
      Haptics.selectionAsync();
    },
    [],
  );

  // Swipe the card down to fold it, or the folded bar up to open it. A tap still reaches the rows and the handle.
  // The swipe is measured from where your finger first touched the card: once a swipe starts, React Native counts the
  // move again from 0, so how far the finger had already gone is kept here and added back.
  const swipeStart = useSharedValue(0);
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) => {
          const yes = isSwipe(folded, gesture);
          if (yes) swipeStart.set(gesture.dy);
          return yes;
        },
        onPanResponderMove: (_event, gesture) => dragged.set(dragFor(folded, swipeStart.get() + gesture.dy)),
        onPanResponderRelease: (_event, gesture) => {
          dragged.set(withTiming(0, { duration: CARD_MS }));
          const next = swipeEnds(folded, swipeStart.get() + gesture.dy, gesture.vy);
          if (next !== null) foldCard(next);
        },
        onPanResponderTerminate: () => dragged.set(withTiming(0, { duration: CARD_MS })),
      }),
    [folded, dragged, swipeStart, foldCard],
  );

  // The intro pages, once per account on this phone: the first time you open the map while you're hidden.
  useEffect(() => {
    if (!active || !profile || profile.location_sharing) return;
    let current = true;
    void mapIntroSeen(userId).then((seen) => {
      if (current && !seen) setIntro('first');
    });
    return () => {
      current = false;
    };
    // Only when the map opens (not each time the profile changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, userId, profile === null]);

  function closeIntro() {
    setIntro(null);
    void markMapIntroSeen(userId);
  }

  // You tapped a place or a bubble on the globe (or pinched all the way in): the normal map opens there.
  function fromGlobe(spot: GlobeSpot, close: boolean) {
    Haptics.selectionAsync();
    closeGlobe();
    movedByHand.current = true;
    mapRef.current?.animateToRegion({ ...spot, ...(close ? FROM_GLOBE_BUBBLE : FROM_GLOBE_PLACE) }, 600);
  }

  // 🌍 The whole world: the map flies all the way out – on an iPhone to the round Earth, over where you are.
  // Where you moved the map stays yours afterwards.
  function showWorld() {
    Haptics.selectionAsync();
    movedByHand.current = true;
    if (drawnGlobe) {
      if (world) closeGlobe();
      else openGlobe();
      return;
    }
    const mine = (spots ?? []).find((spot) => spot.user_id === userId);
    const centre = mine ? { latitude: mine.latitude, longitude: mine.longitude } : { latitude: WHOLE_WORLD.latitude, longitude: WHOLE_WORLD.longitude };
    if (APPLE_GLOBE) {
      mapRef.current?.animateCamera({ center: centre, altitude: GLOBE_HEIGHT_M, pitch: 0, heading: 0 }, { duration: 900 });
    } else {
      mapRef.current?.animateToRegion(WHOLE_WORLD, 900);
    }
  }

  // ◎ Fly back to where you are: your spot on the map, or (if you're hidden) where the phone is – that is only
  // used to move the map, nothing is saved.
  async function backToMe() {
    Haptics.selectionAsync();
    movedByHand.current = true;
    closeGlobe();
    const mine = (spots ?? []).find((spot) => spot.user_id === userId);
    const here = mine ? { latitude: mine.latitude, longitude: mine.longitude } : await whereAmI();
    if (!here) {
      showToast('Show yourself on the map first, then this takes you back to you');
      return;
    }
    mapRef.current?.animateToRegion({ ...here, ...NEAR_ME }, 700);
  }

  async function toggleSharing(fromIntro = false) {
    // Turning it on before the phone ever asked about location: the intro pages come first (their last card leads
    // to the phone's pop-up).
    if (!sharing && !fromIntro && (await locationNeverAsked())) {
      setIntro('share');
      return;
    }
    setBusy(true);
    try {
      const updated = await setLocationSharing(userId, !sharing);
      if (!updated) {
        Alert.alert(
          'Location is turned off for Peekaboo',
          'To share your spot with friends, allow location in your phone settings.',
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() },
          ],
        );
        return;
      }
      setProfile(updated);
      // Zoom again (your area, or everyone) – also after you moved the map yourself.
      zoomedIn.current = false;
      load();
      showToast(updated.location_sharing ? '👀 Your friends can see you now' : "🙈 You're hidden on the map");
    } catch (error) {
      Alert.alert('Could not change it', friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  const friendSpots = (spots ?? []).filter((spot) => spot.user_id !== userId);
  // ⭐ Who has Peekaboo+ among the people on the map: one question for all of them (lib/plus.ts).
  usePlusFor((spots ?? []).map((spot) => spot.user_id));
  // 🌍 Everyone for the globe: you first (so your bubble leads when friends are right next to you).
  const mySpot = (spots ?? []).find((spot) => spot.user_id === userId);
  const globePeople: GlobePerson[] = onGlobe
    ? [...(mySpot ? [mySpot] : []), ...friendSpots].map((spot) => {
        const isMe = spot.user_id === userId;
        return {
          id: spot.user_id,
          latitude: spot.latitude,
          longitude: spot.longitude,
          name: isMe ? 'You' : spot.profile?.display_name || spot.profile?.username || 'Friend',
          avatarPath: spot.profile?.avatar_path,
          me: isMe,
          down: isMe ? !!down.mine : down.friends.has(spot.user_id),
        };
      })
    : [];
  const friendsOnMap = friendSpots.length;
  // Only friends who still have a bubble stay picked (someone who went hidden drops off).
  const pickedSpots = pull.available ? friendSpots.filter((spot) => picked.has(spot.user_id)) : [];
  const pickedIds = new Set(pickedSpots.map((spot) => spot.user_id));

  // Tapping a friend's bubble: picks them for a pull up (or takes them off again). Without Pull up: their profile.
  // A folded card shows the Pull up row by itself (just that row, so the map stays in view and you can pick more).
  function tapFriend(friendId: string) {
    if (!pull.available) {
      router.push(`/profile/${friendId}`);
      return;
    }
    const next = new Set(pickedIds);
    if (next.has(friendId)) {
      next.delete(friendId);
    } else {
      if (next.size >= PULL_UP_MAX_FRIENDS) {
        showToast(`You can invite up to ${PULL_UP_MAX_FRIENDS} friends at a time`);
        return;
      }
      next.add(friendId);
    }
    Haptics.selectionAsync();
    setPicked(next);
  }

  // One tap can reach us several ways (see SAME_TAP_MS): the same thing, a moment later, by another way = the same tap.
  function once(what: string, way: TapWay, run: () => void) {
    const now = nowMs();
    const last = lastTapped.current;
    if (last && last.what === what && last.way !== way && now - last.at < SAME_TAP_MS) return;
    lastTapped.current = { what, way, at: now };
    run();
  }
  function pressFriend(friendId: string, way: TapWay) {
    if (friendId !== userId) once(`friend:${friendId}`, way, () => tapFriend(friendId));
  }
  function pressCheckIn(id: string, way: TapWay) {
    once(`check-in:${id}`, way, () => router.push({ pathname: '/check-ins', params: { open: id } }));
  }

  // A tap at this spot on the screen: the friend's bubble under it, or else the check-in pin under it.
  // (Apple's 3D map only: there the bubbles don't get the tap themselves.)
  async function tapOnMap(x: number, y: number, way: TapWay) {
    const map = mapRef.current;
    if (!map) return;
    const onScreen = async (latitude: number, longitude: number) => {
      try {
        const point = await map.pointForCoordinate({ latitude, longitude });
        return point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
      } catch {
        return null;
      }
    };
    const friends = (spots ?? []).filter((spot) => spot.user_id !== userId);
    const faces = await Promise.all(friends.map((spot) => onScreen(spot.latitude, spot.longitude)));
    let nearest: string | null = null;
    let nearestFar = BUBBLE_TAP;
    faces.forEach((point, index) => {
      if (!point) return;
      const far = Math.hypot(point.x - x, point.y - BUBBLE_ABOVE - y);
      if (far <= nearestFar) {
        nearest = friends[index].user_id;
        nearestFar = far;
      }
    });
    if (nearest !== null) {
      pressFriend(nearest, way);
      return;
    }
    const pins = (checkIns.list ?? []).filter((item) => item.latitude !== null && item.longitude !== null);
    const feet = await Promise.all(pins.map((item) => onScreen(item.latitude as number, item.longitude as number)));
    const pin = pins.find((_item, index) => {
      const point = feet[index];
      return !!point && Math.abs(point.x - x) <= PIN_HALF_WIDE && y >= point.y - PIN_TALL && y <= point.y + 8;
    });
    if (pin) pressCheckIn(pin.id, way);
  }

  // The finger came up again quickly without moving: a tap.
  function fingerUp(event: GestureResponderEvent) {
    const start = tapping.current;
    tapping.current = null;
    if (!APPLE_GLOBE || !start) return;
    const { pageX, pageY, timestamp } = event.nativeEvent;
    if (timestamp - start.at > TAP_MS || Math.hypot(pageX - start.x, pageY - start.y) > FINGER_MOVES) return;
    void tapOnMap(pageX, pageY, 'finger');
  }

  // "Pull up (2)": the invite, with the picked friends ticked.
  function startPullUp() {
    router.push({ pathname: '/pull-up/new', params: { friends: pickedSpots.map((spot) => spot.user_id).join(',') } });
    setPicked(new Set());
  }
  // Friends on the map who are down now.
  const downOnMap = friendSpots.filter((spot) => down.friends.has(spot.user_id)).length;
  const sharingText = friendsOnMap === 1 ? '1 friend sharing' : `${friendsOnMap} friends sharing`;
  // Folded with nobody picked, the card is a slim bar: how to pull up, whether friends can see you, and whether you're
  // down. (Each part stays in one piece when the line breaks.) With friends picked it shows the Pull up row instead.
  const slim = folded && pickedSpots.length === 0;
  const foldedHint = pull.available && friendsOnMap > 0 ? '📍 Tap friends to pull up' : null;
  const foldedParts = [sharing ? '👀 Friends can see you' : '🙈 Hidden on the map', down.mine ? "🟢 You're down" : null].filter(
    (part): part is string => part !== null,
  );
  const foldedStatus = foldedParts.map((part) => part.replace(/ /g, '\u00a0')).join(' · ');

  // Apple's own map must show Apple's logo and its "Legal" link (Apple's rule – they can't be taken off). By
  // themselves they sit in the bottom corners, half hidden behind the card. The owner: "put it somewhere out of the
  // way… make it symmetrical and professional". So they go in the thin strip under the card, beside the phone's home
  // line: the Legal link in the left corner, the logo in the right corner, the same distance from each side and
  // centred on the same line (appleMarks). A phone with no home line has no such strip: there they sit side by side
  // just above the card on the right, and move with it when it folds or opens.
  // (Embedded, the tab bar covers that strip: the marks sit just above the card instead.)
  const stripUnderCard = !embedded && insets.bottom >= HOME_STRIP;
  const marks = appleMarks(stripUnderCard ? insets.bottom / 2 : cardHeight - (checkIns.available ? CHIP_ROW_MIDDLE : -APPLE_MARKS_ABOVE_CARD));

  return (
    <View style={styles.fill}>
      <MapView
        key={fresh.key}
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={fresh.start}
        mapType={APPLE_GLOBE ? 'hybridFlyover' : 'standard'}
        appleLogoInsets={{ top: 0, left: 0, right: APPLE_LOGO_SIDE, bottom: marks.logo }}
        legalLabelInsets={
          stripUnderCard
            ? { top: 0, right: 0, left: APPLE_LOGO_SIDE, bottom: marks.legal }
            : { top: 0, left: 0, right: APPLE_LOGO_SIDE + APPLE_LOGO_ROOM, bottom: marks.legal }
        }
        userInterfaceStyle="dark"
        toolbarEnabled={false}
        onRegionChangeComplete={mapMoved}
        onTouchStart={fingerDown}
        onTouchMove={fingerMoved}
        onTouchEnd={fingerUp}
        // (Apple's 3D map) The map's own "tapped here" is used too, in case the finger isn't passed on.
        onPress={(event) => {
          const at = event.nativeEvent.position;
          if (APPLE_GLOBE && at) void tapOnMap(at.x, at.y, 'map');
        }}
        // Android moves the map to a bubble you tap. Tapping picks friends for a pull up now (you stay on the map),
        // so the map stays still – otherwise every pick slides the other friends away.
        moveOnMarkerPress={false}
        showsMyLocationButton={false}>
        {/* 🌫️ A rough area: a soft blob about 2 km wide, with the bubble in its middle (not where they really are). */}
        {(spots ?? [])
          .filter((spot) => spot.rough)
          .map((spot) => (
            <Circle
              key={`area-${spot.user_id}`}
              center={{ latitude: spot.latitude, longitude: spot.longitude }}
              radius={ROUGH_AREA_RADIUS_M}
              fillColor="rgba(155, 92, 255, 0.22)"
              strokeColor="rgba(255, 79, 154, 0.75)"
              strokeWidth={1.5}
            />
          ))}
        {/* 📍 Check-ins that have a spot (their owner is on the map). A tap opens it in the Check-ins list. */}
        {(checkIns.list ?? [])
          .filter((item) => item.latitude !== null && item.longitude !== null)
          .map((item) => {
            const who = item.mine ? 'You' : item.display_name || item.username || 'Friend';
            const words = spotWords({ place: item.place_name, area: item.area_name });
            return (
              <Marker
                key={`check-in-${item.id}`}
                coordinate={{ latitude: item.latitude as number, longitude: item.longitude as number }}
                anchor={{ x: 0.5, y: 1 }}
                accessibilityLabel={`${who} checked in at ${words}`}
                onPress={() => pressCheckIn(item.id, 'bubble')}
                onSelect={() => pressCheckIn(item.id, 'picked')}>
                <View style={styles.checkInPin}>
                  <Text style={styles.checkInPinText} numberOfLines={1}>
                    📍 {item.rough ? '≈ ' : ''}
                    {words}
                  </Text>
                </View>
              </Marker>
            );
          })}
        {(spots ?? []).map((spot) => {
          const isMe = spot.user_id === userId;
          const name = isMe ? 'You' : spot.profile?.display_name || spot.profile?.username || 'Friend';
          const until = isMe ? down.mine : down.friends.get(spot.user_id);
          const isPicked = !isMe && pickedIds.has(spot.user_id);
          return (
            <Marker
              key={spot.user_id}
              coordinate={{ latitude: spot.latitude, longitude: spot.longitude }}
              anchor={{ x: 0.5, y: 0.5 }}
              onPress={() => pressFriend(spot.user_id, 'bubble')}
              // (Apple's 3D map) Being picked by the map itself counts as a tap too.
              onSelect={() => pressFriend(spot.user_id, 'picked')}>
              <View style={styles.marker}>
                {/* 🌫️ A rough area also gets a soft halo round the bubble itself (the 2 km blob isn't always drawn on
                    Apple's 3D map). */}
                <View
                  style={[
                    styles.markerRing,
                    isMe && styles.markerRingMe,
                    until ? styles.markerRingDown : null,
                    isPicked ? styles.markerRingPicked : null,
                    spot.rough ? styles.markerRingRough : null,
                  ]}>
                  <Avatar path={spot.profile?.avatar_path} name={name} size={44} />
                  {/* 🛍️ Their coin shop map icon, on the corner of the bubble. */}
                  {(isMe ? myShop.mapIcon : mapIcons.get(spot.user_id)) ? (
                    <View style={styles.shopIcon} pointerEvents="none">
                      <MapIcon id={isMe ? myShop.mapIcon : mapIcons.get(spot.user_id)} size={22} />
                    </View>
                  ) : null}
                  {isPicked ? (
                    <View style={styles.pickedBadge}>
                      <Ionicons name="checkmark" size={12} color={colors.white} />
                    </View>
                  ) : null}
                </View>
                <View style={styles.label}>
                  <View style={styles.labelNameLine}>
                    <Text style={[styles.labelName, styles.labelNameText]} numberOfLines={1}>
                      {name}
                    </Text>
                    {/* The gold "⭐ Plus" badge, as on their profile (nothing for everyone else). */}
                    <PlusStar userId={spot.user_id} name={name} tiny plain />
                  </View>
                  <Text style={styles.labelTime}>{spot.rough ? `rough area · ${timeAgo(spot.updated_at)}` : timeAgo(spot.updated_at)}</Text>
                  {until ? (
                    <Text style={styles.labelDown} numberOfLines={1}>
                      {downLabel(until, true)}
                    </Text>
                  ) : null}
                </View>
              </View>
            </Marker>
          );
        })}
      </MapView>

      {/* 🌍 The drawn globe, over the map (the top bar, the title and the card stay on top of it). */}
      {onGlobe ? (
        <Globe
          people={globePeople}
          start={globeStart}
          clearTop={insets.top + GLOBE_TOP}
          clearBottom={cardHeight}
          onGo={fromGlobe}
          onBroken={() => {
            // It couldn't be drawn: back to the normal map. 🌍 then shows the world the old way.
            setGlobeBroken(true);
            closeGlobe();
          }}
        />
      ) : null}

      <TopEdge embedded={embedded} style={styles.top} pointerEvents="box-none">
        {embedded ? (
          <View style={styles.topSpacer} />
        ) : (
          <IconButton icon="close" label="Close map" background={colors.overlayStrong} onPress={() => router.back()} />
        )}
        <View style={styles.titlePill}>
          <Text style={styles.title}>Friend Map</Text>
          {/* Two pieces, so on a narrow phone the line breaks at the "·" ("5 friends sharing" / "· 3 down now"). */}
          <View style={styles.subtitleRow}>
            <Text style={styles.subtitle}>{spots === null ? 'Loading…' : sharingText}</Text>
            {spots !== null && downOnMap > 0 ? <Text style={styles.subtitle}>{` · ${downOnMap} down now`}</Text> : null}
          </View>
        </View>
        {/* Plans 📋 (in the empty space on the right, so the card at the bottom and the zoom stay the same). The same 📋
            as on Home: it opens the Plans tab (the Plans screen while that tab is off). */}
        {plans.available ? (
          <Pressable
            onPress={() => {
              Haptics.selectionAsync();
              // On Home's Pull up tab the map is part of the home screen itself.
              openPlansTab({ fromHome: embedded });
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Plans"
            style={styles.plansButton}>
            <Text style={styles.plansEmoji} allowFontScaling={false}>
              📋
            </Text>
          </Pressable>
        ) : (
          <View style={styles.topSpacer} />
        )}
      </TopEdge>

      {/* 🌍 Under the top bar: where you're looking, big, on the left ("Earth" → "Canada" → "Milton"); the whole-world
          and back-to-me buttons on the right. Only the buttons take taps – the map under the title still moves. */}
      <View style={[styles.under, { top: insets.top + 64 }]} pointerEvents="box-none">
        <View style={styles.placeWords} pointerEvents="none">
          <Text style={styles.place} numberOfLines={2} accessibilityRole="header" accessibilityLabel={`Looking at ${onGlobe ? EARTH : place.title}`}>
            {onGlobe ? EARTH : place.title}
          </Text>
          {onGlobe ? <Text style={styles.placeHint}>Spin it · Tap a place to go there</Text> : null}
        </View>
        <View style={styles.mapButtons}>
          <Pressable
            onPress={showWorld}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={onGlobe ? 'Back to the map' : 'See the whole world'}
            style={[styles.mapButton, onGlobe && styles.mapButtonOn]}>
            <Text style={styles.plansEmoji} allowFontScaling={false}>
              🌍
            </Text>
          </Pressable>
          <Pressable onPress={() => void backToMe()} hitSlop={6} accessibilityRole="button" accessibilityLabel="Back to me" style={styles.mapButton}>
            <Ionicons name="locate" size={22} color={colors.white} />
          </Pressable>
        </View>
      </View>

      {/* The card at the bottom. It slides when it folds or opens (the whole box moves, so it never jumps). Under it,
          only the home bar's space, as before it could fold. */}
      <Animated.View
        layout={CARD_SLIDES}
        style={[styles.bottom, { paddingBottom: insets.bottom }]}
        pointerEvents="box-none"
        onLayout={cardLaidOut}>
        {/* 📍 Check-ins (hidden until the server has them): ONE button (the owner, 30 Nov: "two check in buttons that
            do the same thing"). It opens the list, which has "New check-in" at the top. The 🏆 My map button is gone too
            (the owner: "remove the my map button with the leaderboard and ranking"). */}
        {checkIns.available ? (
          <Pressable
            style={styles.chip}
            onPress={() => router.push('/check-ins')}
            accessibilityRole="button"
            accessibilityLabel={`Check-ins, ${checkIns.list?.length ?? 0}`}>
            <Text style={styles.chipText}>
              📍 Check-ins{(checkIns.list?.length ?? 0) > 0 ? ` · ${checkIns.list?.length}` : ''}
            </Text>
          </Pressable>
        ) : null}
        <Animated.View style={[styles.card, slim && styles.cardSlim, draggedStyle]} {...swipe.panHandlers}>
          {/* The handle: tap it to fold the card down (or to open it again). Folded with nobody picked, the whole slim
              bar is the handle. It's the same button every way, so a screen reader stays on it. */}
          <Pressable
            style={slim ? styles.foldedBar : styles.handleArea}
            onPress={() => foldCard(!folded)}
            hitSlop={slim ? undefined : HANDLE_SLOP}
            accessibilityRole="button"
            accessibilityLabel={folded ? 'Show options' : 'Hide options'}
            accessibilityState={{ expanded: !folded }}
            accessibilityValue={slim ? { text: [foldedHint, ...foldedParts].filter(Boolean).join('. ') } : undefined}>
            <View style={styles.handle} />
            {slim ? (
              <View style={styles.foldedRow}>
                <View style={styles.foldedWords}>
                  {foldedHint ? (
                    <Text style={styles.foldedText} numberOfLines={1}>
                      {foldedHint}
                    </Text>
                  ) : null}
                  <Text style={foldedHint ? styles.foldedStatus : styles.foldedText} numberOfLines={2}>
                    {foldedStatus}
                  </Text>
                </View>
                <Ionicons name="chevron-up" size={18} color={colors.textMuted} />
              </View>
            ) : null}
          </Pressable>
          {/* Pull up 📍 (hidden until the server has it): in the open card, and in the folded one once friends are
              picked. */}
          {slim ? null : (
            <PullUpMapRow
              picked={pickedSpots}
              nobodyOnMap={spots !== null && friendsOnMap === 0}
              onGo={startPullUp}
              onProfile={() => pickedSpots[0] && router.push(`/profile/${pickedSpots[0].user_id}`)}
            />
          )}
          {folded ? null : (
            <>
              {/* Down now 🟢 (hidden until the server has it). */}
              <DownNowRow hiddenOnMap={!sharing} plain />
              <Pressable style={styles.cardRow} onPress={() => void toggleSharing()} disabled={busy}>
                <Text style={styles.cardEmoji}>{sharing ? '👀' : '🙈'}</Text>
                <View style={styles.cardText}>
                  <Text style={styles.cardTitle}>{sharing ? 'Friends can see you' : "You're hidden"}</Text>
                  <Text style={styles.cardSubtitle}>
                    {sharing
                      ? location.settings?.roughArea
                        ? 'Only your friends can see you, and only your rough area (about 2 km wide).'
                        : 'Only your friends can see your spot. It updates when you open the app.'
                      : 'Nobody can see where you are.'}
                  </Text>
                </View>
              </Pressable>
              <Button
                title={sharing ? 'Hide me' : 'Show me to my friends'}
                icon={sharing ? 'eye-off' : 'location'}
                variant={sharing ? 'secondary' : 'primary'}
                loading={busy}
                onPress={() => void toggleSharing()}
              />
            </>
          )}
        </Animated.View>
      </Animated.View>

      <LocationIntro
        visible={intro !== null}
        roughOnly={location.settings ? !location.settings.canChoose : false}
        onNotNow={closeIntro}
        onContinue={() => {
          closeIntro();
          void toggleSharing(true);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  marker: {
    alignItems: 'center',
  },
  markerRing: {
    padding: 3,
    borderRadius: 30,
    backgroundColor: colors.purple,
  },
  markerRingMe: {
    backgroundColor: colors.pink,
  },
  // 🌫️ A rough area: a soft see-through halo round the ring (it doesn't change the bubble's size).
  markerRingRough: {
    boxShadow: '0 0 0 9px rgba(155, 92, 255, 0.4)',
  },
  // Down now 🟢
  markerRingDown: {
    backgroundColor: colors.green,
  },
  // Picked for a pull up 📍 (an orange ring and a ✓).
  markerRingPicked: {
    backgroundColor: colors.orange,
  },
  shopIcon: {
    position: 'absolute',
    left: -6,
    bottom: -6,
  },
  pickedBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.orange,
    borderWidth: 2,
    borderColor: colors.bg,
  },
  label: {
    marginTop: 4,
    backgroundColor: colors.overlayStrong,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    alignItems: 'center',
    maxWidth: 120,
  },
  labelNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  labelNameText: {
    flexShrink: 1,
  },
  labelName: {
    color: colors.white,
    fontWeight: '800',
    fontSize: 12,
  },
  // The name tags are always dark, so their words are always white (also in Light).
  labelTime: {
    color: colors.white,
    opacity: 0.7,
    fontSize: 10,
    fontWeight: '600',
  },
  labelDown: {
    color: colors.green,
    fontSize: 10,
    fontWeight: '800',
  },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  // It can get narrower on a small phone (its line then takes two rows), so it never runs into the buttons beside it.
  titlePill: {
    flexShrink: 1,
    marginHorizontal: space.sm,
    alignItems: 'center',
    backgroundColor: colors.overlayStrong,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
  },
  // The pill is always dark (on a dark map), so its words are always white (also in Light).
  title: {
    ...font.body,
    fontWeight: '900',
    color: colors.white,
  },
  subtitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  subtitle: {
    ...font.small,
    fontSize: 12,
    color: colors.white,
    opacity: 0.75,
    textAlign: 'center',
  },
  topSpacer: {
    width: 44,
  },
  // Like the close button on the left.
  plansButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlayStrong,
  },
  plansEmoji: {
    fontSize: 20,
  },
  // (The space under it is the home bar's, added where it's drawn.)
  under: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.md,
    paddingHorizontal: space.lg,
  },
  // Always white with a dark edge: the map under it is dark (or a satellite picture) in every theme.
  placeWords: {
    flex: 1,
  },
  place: {
    ...font.title,
    color: colors.white,
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 1 },
  },
  // On the globe 🌍: what you can do with it.
  placeHint: {
    marginTop: 2,
    color: colors.white,
    opacity: 0.85,
    fontSize: 13,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowRadius: 6,
    textShadowOffset: { width: 0, height: 1 },
  },
  mapButtons: {
    gap: space.sm,
  },
  // 🌍 while the globe is open (tap it again to go back to the map).
  mapButtonOn: {
    backgroundColor: colors.pink,
  },
  mapButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlayStrong,
  },
  checkInPin: {
    maxWidth: 180,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.pink,
    borderWidth: 2,
    borderColor: colors.white,
  },
  checkInPinText: {
    ...font.small,
    fontWeight: '800',
    color: colors.white,
  },
  chip: {
    alignSelf: 'flex-start',
    marginBottom: space.sm,
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.overlayStrong,
  },
  chipText: {
    ...font.label,
    color: colors.white,
  },
  bottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    gap: space.md,
    boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
  },
  // Folded with nobody picked: just the slim bar, which has its own padding (so all of it is one big tap target).
  cardSlim: {
    paddingHorizontal: 0,
    paddingBottom: 0,
  },
  // The handle at the top of the card: 16 points tall, its tap area the full width (and taller, see HANDLE_SLOP).
  handleArea: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 1,
  },
  handle: {
    width: 36,
    height: 5,
    borderRadius: 3,
    alignSelf: 'center',
    backgroundColor: colors.textFaint,
  },
  foldedBar: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.md,
  },
  foldedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  foldedWords: {
    flex: 1,
    gap: 2,
  },
  foldedText: {
    ...font.small,
    color: colors.text,
    fontWeight: '700',
  },
  foldedStatus: {
    ...font.small,
    fontWeight: '600',
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  cardEmoji: {
    fontSize: 32,
  },
  cardText: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    ...font.heading,
    fontSize: 18,
  },
  cardSubtitle: {
    ...font.small,
  },
});

// The top bar keeps clear of the clock/notch on its own screen; embedded, Home's top bar is above it already.
function TopEdge({ embedded, ...rest }: ViewProps & { embedded: boolean }) {
  return embedded ? <View {...rest} /> : <SafeEdge edge="top" {...rest} />;
}

// The screen itself (with a ✕). Home's Pull up tab shows FriendMapView embedded.
export default function FriendMap() {
  return <FriendMapView />;
}
