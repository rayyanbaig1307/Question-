import { CameraView, useCameraPermissions, useMicrophonePermissions, type CameraType } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { GestureDetector, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

import { Avatar } from '@/components/Avatar';
import { Countdown } from '@/components/camera/Countdown';
import { FilmBar, type FlashSetting } from '@/components/camera/FilmBar';
import { FilmPreview } from '@/components/camera/FilmPreview';
import { Bouncy } from '@/components/Bouncy';
import { Button } from '@/components/Button';
import { DropPill, DropTimer } from '@/components/DropPill';
import { IconButton } from '@/components/IconButton';
import { CheckInSpotBar } from '@/components/map/CheckInSpotBar';
import { SafeEdge } from '@/components/SafeEdge';
import { GoLiveSheet } from '@/components/live/GoLiveSheet';
import { useMe } from '@/lib/auth';
import { useDropDone, useDropStatus } from '@/lib/drop';
import {
  controlsMoved,
  DEFAULT_FILM,
  filmIsPlain,
  filmLook,
  lensesHere as filmLenses,
  lensLabel,
  lensSetting,
  NATURAL,
  pickLook,
  shapeBoxIn,
  ULTRA_WIDE_LENS,
  type FilmSettings,
  type LensId,
  type TimerSeconds,
} from '@/lib/filmCameras';
import { loadCameraSettings, saveCameraSettings } from '@/lib/filmSettings';
import { FACE_LENS_AVAILABLE, type FaceLook, type LensItem } from '@/lib/faceLens';
import { useIncomingRequestCount } from '@/lib/friends';
import { friendlyError } from '@/lib/errors';
import { markCameraReleased, useCameraHeldByLive } from '@/lib/liveAccess';
import { useLiveBubble } from '@/lib/lives';
import { videoTooBig } from '@/lib/media';
import { sendLater, useDropSending } from '@/lib/outbox';
import { startNewPost } from '@/lib/newPost';
import { setPostSong } from '@/lib/postSong';
import { dropPostSound } from '@/lib/postSound';
import { leftOutWords, pickedWords, PICK_AT_ONCE, sortPicked, type Picked } from '@/lib/pickedMedia';
import { colors, font, radius, space } from '@/theme';
import { TAB_BAR_HEIGHT } from './HomeTabBar';
import type { FaceLensHandle } from './FaceLensCamera';
import type { SoftGlowHandle } from '@/components/lens/SoftGlowCamera';
import { FACE_MESH_AVAILABLE } from '@/lib/faceMesh';
import { subscribeFramesBroken, useWarpLooksOn } from '@/lib/frameAccess';
import { isLensLook, isPlusMode, isWarpLook, type LensLook } from '@/lib/lensLooks';
import { MAIN_CHARACTER_PLUS } from '@/lib/mainCharacter/config';
import { brightenScreen, SCREEN_FLASH_COLOR, SCREEN_FLASH_WARMUP_MS } from '@/lib/screenFlash';
import { usePlus, usePlusAnswer } from '@/lib/plus';
import { checkPickedVideo, FREE_VIDEO_SECONDS, maxVideoSeconds, PLUS_VIDEO_SECONDS, TOO_BIG_VIDEO } from '@/lib/videoLimits';
import { GroupGuessCaption, MainCharacterCaption, ModeDial, type CameraMode } from './ModeDial';

// The live googly-eyes lens, only on phones that have face tracking (the app download, not Expo Go).
const FaceLens: typeof import('./FaceLensCamera').FaceLensCamera | null = FACE_LENS_AVAILABLE
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('./FaceLensCamera').FaceLensCamera
  : null;

// The face-tracking camera for the face filters (Soft Glow, Golden Hour, Heart Eyes, …; MediaPipe face tracking),
// only on downloads that have it. Peekaboo+.
const SoftGlow: typeof import('@/components/lens/SoftGlowCamera').SoftGlowCamera | null = FACE_MESH_AVAILABLE
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@/components/lens/SoftGlowCamera').SoftGlowCamera
  : null;

// The shutter ring takes the colour of the mode you're in, so you always know what you're about to post.
// (Red is kept for recording, so two filters use their own colour.)
const MODE_RING: Record<CameraMode, string> = {
  photo: colors.white,
  googly: colors.blue,
  glow: colors.yellow,
  golden: colors.orange,
  peekabooEyes: colors.purple,
  brainBuffering: colors.green,
  crybaby: colors.blue,
  auraOverload: '#E11DFF',
  heartEyes: '#FF3FA4',
  // The 4 stretchy filters (only on the newest downloads).
  tinyFace: '#9DB4FF',
  gigachin: '#FFE36B',
  bigMouth: '#FF7A59',
  pixelPanic: '#00E5FF',
  drop: colors.accent,
  guess: colors.yellow,
  // 🔴 Go live: the live pink (not red – red is for recording).
  live: colors.live,
  // 🌆 Main Character: sunset orange.
  mainCharacter: '#FF6B3D',
};

// How long a Plus filter may stay on while we still can't tell whether you have Peekaboo+ (just after the app
// starts, or no internet). After that it switches off and the Peekaboo+ screen opens.
const PLUS_CHECK_MS = 8000;

// The Camera page of the home screen: a full-screen camera. You get to it with the round camera button in the
// bar at the bottom (the pages are tabs on that bar: there is no sideways swipe between them).
// Also used on its own (with `sendTo`) when you tap the camera inside a chat.
// After a pinch, double taps are ignored for this long, so lifting your fingers never flips the camera.
const PINCH_QUIET_MS = 700;
// The time now in milliseconds, readable from the gesture code that runs off the main thread.
function nowMs(): number {
  'worklet';
  return Date.now();
}

export function CameraPage({ active, warm = false, sendTo, sendToGroup, groupGuess = false, groupGuessOk = false, drop = false, guess = false, checkIn = false }: {
  // The camera only runs while you're looking at it (saves battery).
  active: boolean;
  // Start the camera early, before its page is showing. Nothing uses this any more: it was for the old sideways
  // swipe towards the camera, and now a tap on the bar opens the Camera page straight away.
  warm?: boolean;
  // A friend's id: the photo goes straight to them as a peek.
  sendTo?: string;
  // Opened from a group chat: what you take goes to that group.
  sendToGroup?: string;
  // Opened from a group chat straight in Guess Who mode (the photo goes to the group with no name on it).
  groupGuess?: boolean;
  // The group chat says Guess Who can work there: the group has at least 3 people and the server has group
  // Guess Who. Without it, there's no Guess Who bubble at all.
  groupGuessOk?: boolean;
  // Taking your Peekaboo drop photo (2-minute countdown at the top).
  drop?: boolean;
  // Taking a photo for Guess Who (posted anonymously).
  guess?: boolean;
  // 📍 Checking in from the friend map ("What are you up to?"): a photo with your spot, for friends, for 24 hours.
  checkIn?: boolean;
}) {
  const { userId, profile } = useMe();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [facing, setFacing] = useState<CameraType>('back');
  // Pinch the camera to zoom in (0 = not zoomed, 1 = as far as it goes).
  const [camZoom, setCamZoom] = useState(0);
  const camZoomShared = useSharedValue(0);
  const zoomStart = useSharedValue(0);
  // Flash: off, on, or (back camera only) auto. The selfie camera's flash is the screen: on or off.
  const [flash, setFlash] = useState<FlashSetting>('off');
  // The face cameras only know on and off.
  const lensFlash = flash === 'on' ? 'on' : 'off';
  const [busy, setBusy] = useState(false);
  const isHome = !sendTo && !sendToGroup && !drop && !guess && !checkIn;
  // The googly lens works on the home camera and on the camera inside a chat.
  const lensesHere = isHome || ((!!sendTo || !!sendToGroup) && !drop && !guess);
  const requestCount = useIncomingRequestCount(userId, active && isHome);
  // "Have you posted today's drop?" – asked by the home camera, and by the drop camera too: there it's the first
  // request after the app was idle, so it gets the connection (and your login) ready before you take the photo.
  const dropDone = useDropDone(userId, active && (isHome || drop));
  // A group chat's camera, in a group where Guess Who can work: its dial has a Guess Who bubble too.
  const groupGuessHere = groupGuessOk && !!sendToGroup && !sendTo && !drop && !guess;
  // On the home camera you pick what you're posting with the mode dial above the shutter.
  const [homeMode, setHomeMode] = useState<CameraMode>(groupGuess && groupGuessHere ? 'guess' : 'photo');
  const dropStatus = useDropStatus();
  // While today's drop is live (2 minutes) and you haven't posted it, the normal camera IS the drop camera:
  // no bubble to pick, just snap. (The drop notification also opens the camera straight in drop mode.)
  // It doesn't wait for the server to say "not posted yet" (every second of the 2 minutes counts): only a known
  // "already posted" turns it off. Posting a second drop is refused by the server anyway.
  // While your drop is still on its way (Send to… closes at once), the camera is a normal camera: the server only
  // knows about your drop once it's saved, and your next photo (for a friend) must not become a second drop.
  const dropSending = useDropSending(userId);
  const autoDrop = isHome && homeMode === 'photo' && dropStatus.kind === 'live' && dropDone !== true && !dropSending;
  // The drop camera opened before today's drop has gone off (an old notification, or a button tapped after
  // midnight): the timer says it hasn't happened yet, and the photo is a normal one – a drop can't be posted then.
  const dropOn = (drop && dropStatus.kind !== 'waiting') || autoDrop;
  // Missed it: a small "post today's drop · you're late" button on the camera until you do.
  const lateDrop = isHome && homeMode === 'photo' && dropStatus.kind === 'late' && dropDone === false && !dropSending;
  const guessOn = guess || (isHome && homeMode === 'guess');
  // 🔴 Go live (home camera only): the bubble shows when this download can do lives and the server says you may
  // (asked each time the camera comes into view). In live mode the shutter opens the Go live sheet.
  const liveBubble = useLiveBubble(active && isHome);
  const liveOn = isHome && homeMode === 'live' && liveBubble;
  const [goLiveOpen, setGoLiveOpen] = useState(false);
  // The 🔴 bubble went away (lives switched off, or not for you right now): back to the plain camera.
  const [bubbleBefore, setBubbleBefore] = useState(liveBubble);
  if (bubbleBefore !== liveBubble) {
    setBubbleBefore(liveBubble);
    if (!liveBubble && homeMode === 'live') setHomeMode('photo');
  }
  // 🌆 Main Character (home camera only): the row is parked on it. The camera stays plain; the shutter (tap or
  // hold), the card above the row and a tap on the bubble open the Main Character screen.
  const mainCharacterOn = isHome && homeMode === 'mainCharacter';
  // While a live is using the camera, this camera shows nothing at all (two cameras at once fails).
  const cameraHeld = useCameraHeldByLive();
  // 🕵️ Guess Who in this group chat: photos only (no videos), and it goes to the group with no name on it.
  const groupGuessOn = groupGuessHere && homeMode === 'guess';
  // A quick white flash on screen when a photo is taken.
  const flashOverlay = useSharedValue(0);
  const flashStyle = useAnimatedStyle(() => ({ opacity: flashOverlay.get() }));
  // True while the selfie flash is on: the flash then covers the buttons too, so the whole screen lights you up.
  const [flashing, setFlashing] = useState(false);

  // Videos: hold the shutter to record (up to 30 seconds, or 60 with Peekaboo+). The camera switches to video
  // while you hold.
  const [mic, requestMic] = useMicrophonePermissions();
  const [mode, setMode] = useState<'picture' | 'video'>('picture');
  const [recording, setRecording] = useState(false);
  // A selfie video with the flash on: full screen brightness for the ring light while recording.
  const selfieLight = recording && flash === 'on' && facing === 'front';
  useEffect(() => {
    if (!selfieLight) return;
    let restore: (() => Promise<void>) | null = null;
    let stopped = false;
    brightenScreen().then((undo) => {
      if (stopped) undo();
      else restore = undo;
    });
    return () => {
      stopped = true;
      restore?.();
    };
  }, [selfieLight]);
  const stopAsked = useRef(false);
  const cameraReady = useRef<(() => void)[]>([]);
  const recordProgress = useSharedValue(0);
  const ringStyle = useAnimatedStyle(() => ({ width: `${recordProgress.get() * 100}%` }));

  // A face lens is on: the live camera with a drawing on every face (instead of the normal camera).
  const faceLook: FaceLook | null = lensesHere && homeMode === 'googly' ? 'googly' : null;
  const lensOn = faceLook !== null && FaceLens !== null;
  const lensRef = useRef<FaceLensHandle>(null);
  // Peekaboo+: `plus` only decides how long videos can be (30 or 60 seconds).
  const plus = usePlus();
  // 'yes', 'no', or 'checking' (not sure yet) – decides whether a Plus filter may be switched on.
  const plusAnswer = usePlusAnswer();
  // The 4 stretchy filters need the camera's own pixels: only the newest downloads have them, and they switch
  // themselves off if they ever break on this phone (lib/frameAccess.ts). A mode this phone can't show isn't one
  // you can be in.
  const warpsOn = useWarpLooksOn();
  const modeHere = (m: CameraMode) => warpsOn || !isWarpLook(m);
  // The face filters (Peekaboo+): the face-tracking camera with the chosen look drawn on top.
  const meshLook: LensLook | null =
    lensesHere && SoftGlow !== null && isLensLook(homeMode) && modeHere(homeMode) ? homeMode : null;
  const glowOn = meshLook !== null;
  const glowRef = useRef<SoftGlowHandle>(null);
  // Recording a video with a lens on: the normal camera is shown while you hold the shutter.
  const [lensRecording, setLensRecording] = useState(false);
  const lensVideoItems = useRef<LensItem[]>([]);

  // While we're still checking, the Plus filters get PLUS_CHECK_MS in all, counted from the first one you switch
  // on. Swapping to another filter, or switching off and on again, doesn't start the wait again (otherwise you
  // could keep a Plus filter for ever without Plus). A sure answer (yes or no) ends the wait.
  const plusWaitStart = useRef<number | null>(null);
  const plusWaitOver = useRef(false);
  const plusLookOn = isPlusMode(homeMode);

  // Lenses are for faces – picking one turns to the selfie camera.
  // Returns false when the mode isn't allowed (the mode row then glides back).
  function changeMode(next: CameraMode): boolean {
    // A stretchy filter this phone can't show (it just switched itself off): the row glides back.
    if (!modeHere(next)) return false;
    // The face filters are Peekaboo+: when we're sure you don't have Plus, show what Peekaboo+ is instead.
    // The same once the wait for an answer is used up. (While we're still checking, the filter goes on – see
    // just below.)
    const waitUsedUp =
      plusWaitOver.current || (plusWaitStart.current !== null && nowMs() - plusWaitStart.current >= PLUS_CHECK_MS);
    if (isPlusMode(next) && (plusAnswer === 'no' || (plusAnswer === 'checking' && waitUsedUp))) {
      router.push('/plus');
      return false;
    }
    // 🌆 Main Character, if it is ever made Peekaboo+ only: the same, when we're sure you don't have Plus.
    // (While we're still checking, the Main Character screen itself asks again.)
    if (next === 'mainCharacter' && MAIN_CHARACTER_PLUS && plusAnswer === 'no') {
      router.push('/plus');
      return false;
    }
    setHomeMode(next);
    // One thing at a time on the row: the plain camera (or another mode) takes the film look off.
    if (film.look !== NATURAL) changeFilm(pickLook(film, NATURAL));
    // Lenses are for faces, and you go live facing yourself first (you can flip during the live).
    if ((next === 'googly' || next === 'live' || isLensLook(next)) && facing === 'back') {
      setFacing('front');
      freshCamera();
    }
    return true;
  }

  // A stretchy filter is on and it just switched itself off (it broke on this phone): back to the plain camera.
  useEffect(() => subscribeFramesBroken(() => setHomeMode((now) => (isWarpLook(now) ? 'photo' : now))), []);


  // A live took the camera: once this screen's camera views have gone (this runs after they're removed), say so,
  // so the live can open the camera (lib/liveAccess.ts waits a moment more for the camera to really stop).
  useEffect(() => {
    if (cameraHeld) markCameraReleased();
  }, [cameraHeld]);

  // A Plus filter is on, but Plus isn't (or is no longer) confirmed: back to the plain camera. Right away when
  // we're sure you don't have Plus (e.g. it ran out), or once the PLUS_CHECK_MS wait is used up when we still
  // can't tell. The Peekaboo+ screen only opens if this camera is on screen.
  useEffect(() => {
    if (plusAnswer !== 'checking') {
      plusWaitStart.current = null;
      plusWaitOver.current = false;
    }
    if (!plusLookOn || plusAnswer === 'yes') return;
    let wait = 0;
    if (plusAnswer === 'checking') {
      if (plusWaitStart.current === null) plusWaitStart.current = Date.now();
      wait = Math.max(0, PLUS_CHECK_MS - (Date.now() - plusWaitStart.current));
    }
    const timer = setTimeout(() => {
      if (plusAnswer === 'checking') plusWaitOver.current = true;
      setHomeMode('photo');
      if (active) router.push('/plus');
    }, wait);
    return () => clearTimeout(timer);
  }, [plusLookOn, plusAnswer, active]);

  // 🎞️ Film cameras (lib/filmCameras.ts): the looks are round bubbles on the mode row, and the controls (Shape,
  // Exposure, Lens, Colour, Flash, Timer, ⋯) open with the small button right of the shutter – closed, the screen
  // stays clear. Only on the plain photo camera – the home camera and a chat's camera; never for a drop, a Guess Who or a check-in, and hidden while recording (videos are
  // plain). The look goes to the editor with the photo (route param `film`), and the editor puts it on for real.
  const [film, setFilm] = useState<FilmSettings>(DEFAULT_FILM);
  const [timer, setTimer] = useState<TimerSeconds>(0);
  // Your last camera and controls, remembered on this phone (lib/filmSettings.ts). Only until you change something.
  const filmTouched = useRef(false);
  useEffect(() => {
    let on = true;
    loadCameraSettings().then((saved) => {
      if (!on || filmTouched.current) return;
      setFilm(saved.film);
      setTimer(saved.timer);
    });
    return () => {
      on = false;
    };
  }, []);
  function changeFilm(next: FilmSettings) {
    filmTouched.current = true;
    setFilm(next);
    saveCameraSettings({ film: next, timer });
  }
  function changeTimer(next: TimerSeconds) {
    filmTouched.current = true;
    setTimer(next);
    saveCameraSettings({ film, timer: next });
  }
  const filmHere =
    lensesHere && homeMode === 'photo' && !dropOn && !guessOn && !groupGuessOn && !checkIn && !cameraHeld && !!permission?.granted;
  const filmOn = filmHere && !recording;
  // The film looks are on the mode row in every mode, so you can go straight from Googly to one. Not while today's
  // drop is live and not posted yet (that photo is always plain), so the row doesn't jump while you pick.
  const dropLiveNow = isHome && dropStatus.kind === 'live' && dropDone !== true && !dropSending;
  const filmRowHere = lensesHere && !checkIn && !dropLiveNow;
  // The controls are open (they take the mode row's place). They close when you leave the camera.
  const [controlsOpen, setControlsOpen] = useState(false);
  if (controlsOpen && !active) setControlsOpen(false);
  const controlsShown = controlsOpen && filmOn;

  // A Peekaboo+ camera look: the same rules as the Peekaboo+ face filters above. Sure you don't have Plus (or the wait
  // is used up): the Peekaboo+ screen opens and the look isn't picked. Not sure yet: it goes on, and goes back to
  // Natural after PLUS_CHECK_MS if Plus still isn't confirmed. (The editor checks again before anything is sent.)
  // `plusLookPicked`: you picked one just now – only then does the Peekaboo+ screen open by itself. A Peekaboo+ look
  // remembered from before just quietly goes back to Natural.
  const plusLookPicked = useRef(false);
  // Returns false when the look isn't allowed (the row then glides back).
  function pickFilmLook(id: string): boolean {
    const next = filmLook(id);
    if (next.plus) {
      const waitUsedUp =
        plusWaitOver.current || (plusWaitStart.current !== null && nowMs() - plusWaitStart.current >= PLUS_CHECK_MS);
      if (plusAnswer === 'no' || (plusAnswer === 'checking' && waitUsedUp)) {
        router.push('/plus');
        return false;
      }
      plusLookPicked.current = true;
    }
    setHomeMode('photo');
    changeFilm(pickLook(film, id));
    return true;
  }
  const filmPlusOn = filmHere && filmLook(film.look).plus;
  useEffect(() => {
    if (!filmPlusOn || plusAnswer === 'yes') return;
    let wait = 0;
    if (plusAnswer === 'checking') {
      if (plusWaitStart.current === null) plusWaitStart.current = Date.now();
      wait = Math.max(0, PLUS_CHECK_MS - (Date.now() - plusWaitStart.current));
    }
    const backToNatural = setTimeout(() => {
      if (plusAnswer === 'checking') plusWaitOver.current = true;
      setFilm((now) => (filmLook(now.look).plus ? pickLook(now, NATURAL) : now));
      if (active && plusLookPicked.current) router.push('/plus');
      plusLookPicked.current = false;
    }, wait);
    return () => clearTimeout(backToNatural);
  }, [filmPlusOn, plusAnswer, active]);

  // 🔭 Lens buttons (13 / 24 / 28 / 35 / 50mm): each sets the camera's zoom (and 13mm picks the ultra-wide lens, on
  // iPhones that have one). The zoom numbers are approximate – see lib/filmCameras.ts. A pinch moves you off the
  // button (the label then says about how many mm it is).
  const [lensId, setLensId] = useState<LensId | null>('24');
  const [selectedLens, setSelectedLens] = useState<string | undefined>(undefined);
  // Does this iPhone have an ultra-wide back lens? (The camera tells us; Android: never offered.)
  const [ultraWide, setUltraWide] = useState(false);
  // Which camera is on matters: on the selfie camera the zoom can't be worked out (lib/filmCameras.ts).
  const phone = { os: Platform.OS, ultraWide, facing: facing === 'front' ? ('front' as const) : ('back' as const) };
  const lensText = lensLabel(lensId, camZoom, phone, selectedLens === ULTRA_WIDE_LENS);
  // The small "35mm" at the top: only when it isn't the normal lens, or while the controls are open.
  const lensNote = controlsShown || lensId !== '24' ? lensText : null;
  function pickLens(id: LensId) {
    const setting = lensSetting(id, phone);
    setLensId(id);
    setSelectedLens(setting.selectedLens);
    camZoomShared.set(setting.zoom);
    setCamZoom(setting.zoom);
  }

  // 🖼️ Where the shape's frame guide goes: in the free space between the buttons at the top and the controls at the
  // bottom (both measured once they're drawn), so nothing you frame is behind the controls. The editor gets the
  // same box with the photo (route param `filmBox`), so what was in the guide is exactly what is posted.
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const [topBarBottom, setTopBarBottom] = useState<number | null>(null);
  const [controlsTop, setControlsTop] = useState<number | null>(null);
  const guideArea =
    topBarBottom !== null && controlsTop !== null
      ? // Room above the guide for the small "35mm" label, and a little gap above the controls.
        { top: topBarBottom + 30, bottom: controlsTop - 8 }
      : null;
  const guideBox = shapeBoxIn(screenWidth, screenHeight, film.shape, guideArea);

  // ⏱️ The self-timer: the shutter starts a countdown (big numbers on screen); a tap stops it. At 0 the photo is taken.
  const [countdown, setCountdown] = useState<number | null>(null);
  // The camera went away, or the film controls did (another mode): no photo any more.
  if (countdown !== null && (!active || !filmOn)) setCountdown(null);
  const shootNow = useRef<() => void>(() => {});
  useEffect(() => {
    if (countdown === null) return;
    Haptics.selectionAsync();
    const tick = setTimeout(() => {
      if (countdown > 1) {
        setCountdown(countdown - 1);
        return;
      }
      setCountdown(null);
      shootNow.current();
    }, 1000);
    return () => clearTimeout(tick);
  }, [countdown]);
  function stopCountdown() {
    Haptics.selectionAsync();
    setCountdown(null);
  }

  function resetFilm() {
    filmTouched.current = true;
    setFilm(DEFAULT_FILM);
    setTimer(0);
    saveCameraSettings({ film: DEFAULT_FILM, timer: 0 });
    pickLens('24');
    setFlash('off');
  }

  // `fromRoll`: picked from the phone's Photos (camera roll), not taken with the camera just now. In a chat, a
  // picture taken with the camera goes as a peek (view once); one picked from Photos goes as a normal photo.
  // `look`: the film camera's look and extras (only for a photo taken just now on the plain camera).
  const openEditor = (
    uri: string,
    fit: 'cover' | 'contain',
    video = false,
    lens: LensItem[] = [],
    fromRoll = false,
    look: FilmSettings | null = null,
    box: { left: number; top: number; width: number; height: number } | null = null,
  ) =>
    router.push({
      pathname: '/editor',
      params: {
        uri,
        fit,
        ...(video ? { video: '1' } : {}),
        ...(fromRoll ? { roll: '1' } : {}),
        // Face lens: where the drawings were, so they're on the photo as stickers you can still move.
        ...(lens.length > 0 ? { lens: JSON.stringify(lens) } : {}),
        // 🎞️ The film camera look: the editor lays it on the photo (and checks Peekaboo+ again). With a shape, also
        // where its frame guide was on the screen (the editor cuts the photo to exactly that).
        ...(look && !filmIsPlain(look) ? { film: JSON.stringify(look) } : {}),
        ...(look && look.shape !== 'full' && box ? { filmBox: JSON.stringify(box) } : {}),
        ...(sendTo ? { to: sendTo } : {}),
        ...(sendToGroup ? { group: sendToGroup } : {}),
        ...(groupGuessOn ? { groupGuess: '1' } : {}),
        ...(dropOn ? { drop: '1' } : {}),
        ...(guessOn ? { guess: '1' } : {}),
        ...(checkIn ? { checkIn: '1' } : {}),
      },
    });

  async function takePhoto() {
    // 🔴 Live mode: the shutter opens the Go live sheet (no photo).
    if (liveOn) {
      Haptics.selectionAsync();
      setGoLiveOpen(true);
      return;
    }
    // 🌆 Main Character mode: the shutter opens the Main Character screen (no photo here).
    if (mainCharacterOn) {
      Haptics.selectionAsync();
      router.push('/main-character');
      return;
    }
    // ⏱️ A tap during the countdown stops it. With the timer on, the shutter starts the countdown instead.
    if (countdown !== null) {
      stopCountdown();
      return;
    }
    if (filmOn && timer > 0 && !busy) {
      Haptics.selectionAsync();
      setCountdown(timer);
      return;
    }
    await shoot();
  }

  // Takes the photo now (the shutter, or the end of the timer's countdown).
  async function shoot() {
    if (busy || (glowOn ? !glowRef.current : lensOn ? !lensRef.current : !cameraRef.current)) return;
    setBusy(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    // Selfie cameras have no flash, so the screen becomes the flash (like the iPhone's own): warm white at full
    // brightness, held a moment so the camera can adjust to the light, then the photo (lib/screenFlash.ts).
    const screenFlash = flash === 'on' && facing === 'front';
    // The film look goes with a photo from the plain camera (worked out now, before anything changes).
    const look = filmOn ? film : null;
    const box = filmOn ? guideBox : null;
    let restoreBrightness: (() => Promise<void>) | null = null;
    if (screenFlash) {
      setFlashing(true);
      flashOverlay.set(withTiming(1, { duration: 60 }));
      restoreBrightness = await brightenScreen();
      await new Promise((resolve) => setTimeout(resolve, SCREEN_FLASH_WARMUP_MS));
    } else {
      flashOverlay.set(withSequence(withTiming(0.85, { duration: 60 }), withTiming(0, { duration: 300 })));
    }
    try {
      if (glowOn && glowRef.current) {
        const shot = await glowRef.current.capture();
        openEditor(shot.uri, 'cover');
        return;
      }
      if (lensOn && lensRef.current) {
        const shot = await lensRef.current.capture();
        openEditor(shot.uri, 'cover', false, shot.items);
        return;
      }
      if (!cameraRef.current) return;
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.95 });
      openEditor(photo.uri, 'cover', false, [], false, look, box);
    } catch (error) {
      Alert.alert('Could not take photo', friendlyError(error));
    } finally {
      if (screenFlash) {
        flashOverlay.set(withTiming(0, { duration: 250 }));
        setFlashing(false);
        restoreBrightness?.();
      }
      setBusy(false);
    }
  }

  // The countdown's last second calls the newest shoot (with what's on screen then).
  useEffect(() => {
    shootNow.current = () => {
      shoot();
    };
  });

  // Wait until the camera has switched to video (or give up waiting after a moment).
  const waitForCamera = () =>
    new Promise<void>((resolve) => {
      cameraReady.current.push(resolve);
      setTimeout(resolve, 700);
    });

  async function startRecording() {
    // 🔴 and 🌆: holding the shutter does what a tap does (no video starts).
    if (liveOn || mainCharacterOn) {
      takePhoto();
      return;
    }
    // Holding the shutter during the timer's countdown just stops it.
    if (countdown !== null) {
      stopCountdown();
      return;
    }
    if (busy || recording) return;
    if (!lensOn && !glowOn && !cameraRef.current) return;
    // First time: ask for the microphone (so videos have sound), then you hold again.
    if (!mic?.granted && mic?.canAskAgain !== false) {
      await requestMic();
      return;
    }
    const withSound = mic?.granted ?? false;
    // How long this video can be: 30 seconds, or 60 with Peekaboo+.
    const videoSeconds = maxVideoSeconds(plus);
    stopAsked.current = false;
    setBusy(true);
    setRecording(true);
    setMode('video');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    // With a lens: the normal camera takes over while you record (the lens camera can't record video reliably
    // yet). The googly eyes go on the video as stickers where they were when you started.
    if (glowOn) {
      // A face filter: the normal camera records a plain video (the filters aren't in videos yet).
      setLensRecording(true);
      await new Promise((resolve) => setTimeout(resolve, 900));
    } else if (lensOn && lensRef.current) {
      lensVideoItems.current = lensRef.current.currentItems();
      setLensRecording(true);
      // The normal camera needs a moment to start up.
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    await waitForCamera();
    try {
      recordProgress.set(0);
      recordProgress.set(withTiming(1, { duration: videoSeconds * 1000, easing: Easing.linear }));
      // You let go before it even started: still keep a short clip.
      if (stopAsked.current) setTimeout(() => cameraRef.current?.stopRecording(), 300);
      const video = await cameraRef.current?.recordAsync({
        maxDuration: videoSeconds,
        ...(Platform.OS === 'ios' ? { codec: 'avc1' as const } : {}),
      });
      if (video?.uri) openEditor(video.uri, 'cover', true, lensVideoItems.current);
      else if (!withSound) Alert.alert('No video', 'Something went wrong while recording. Try again!');
    } catch (error) {
      Alert.alert('Could not record', friendlyError(error));
    } finally {
      cancelAnimation(recordProgress);
      recordProgress.set(0);
      setRecording(false);
      setMode('picture');
      setBusy(false);
      setLensRecording(false);
      lensVideoItems.current = [];
    }
  }

  function stopRecording() {
    stopAsked.current = true;
    if (recording) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      cameraRef.current?.stopRecording();
    }
  }

  function flipCamera() {
    setFacing((current) => (current === 'back' ? 'front' : 'back'));
    freshCamera();
  }

  // The other camera is on now (a flip, or a face mode turning to the selfie camera): it starts un-zoomed, on its
  // normal lens, and without auto flash (auto is for the back camera only – the selfie flash is the screen: on or
  // off).
  function freshCamera() {
    camZoomShared.set(0);
    setCamZoom(0);
    setLensId('24');
    setSelectedLens(undefined);
    setFlash((now) => (now === 'auto' ? 'off' : now));
  }

  // Pinch anywhere on the camera to zoom; double-tap to flip between the front and back camera.
  // A pinch must never flip the camera: the two fingers going down and up can look like a double tap, so a
  // double tap during a pinch, or just after one, is ignored (the owner zoomed the back camera and it jumped
  // to the selfie camera).
  const pinchedAt = useSharedValue(0);
  const pinchZoom = usePinchGesture({
    onBegin: () => {
      'worklet';
      pinchedAt.set(nowMs());
    },
    onActivate: () => {
      'worklet';
      pinchedAt.set(nowMs());
      zoomStart.set(camZoomShared.get());
    },
    onUpdate: (event) => {
      'worklet';
      pinchedAt.set(nowMs());
      const next = Math.min(1, Math.max(0, zoomStart.get() + (event.scale - 1) * 0.45));
      camZoomShared.set(next);
      scheduleOnRN(pinchedTo, next);
    },
    onFinalize: () => {
      'worklet';
      pinchedAt.set(nowMs());
    },
  });
  const doubleTapFlip = useTapGesture({
    numberOfTaps: 2,
    // Two quick taps in about the same spot – not two fingers far apart.
    maxDistance: 24,
    onActivate: () => {
      'worklet';
      if (nowMs() - pinchedAt.get() < PINCH_QUIET_MS) return;
      scheduleOnRN(tapFlip);
    },
  });
  const cameraGestures = useSimultaneousGestures(pinchZoom, doubleTapFlip);
  // A pinch zooms the camera and moves you off the lens button you picked.
  function pinchedTo(next: number) {
    setCamZoom(next);
    setLensId(null);
  }
  function tapFlip() {
    Haptics.selectionAsync();
    flipCamera();
  }



  // 📷📷 In a chat or a group chat you can pick several photos (and videos) at once. Not for a Guess Who: that is
  // always one picture.
  const pickSeveral = !drop && !guess && !groupGuessOn && ((!!sendTo && !sendToGroup) || (!!sendToGroup && !sendTo));

  // 📸📸 On the home camera you can pick several too: they become ONE post you swipe through (post-new.tsx).
  // Not while the camera is taking a drop or a Guess Who – those are always one picture.
  const pickForPost = isHome && !dropOn && !guessOn;

  // Several picked on the home camera: on to the "New post" screen (caption, who sees it, Post).
  function postSeveral(assets: Picked[]) {
    const { ready, leftOut } = sortPicked(assets, plus, videoTooBig);
    const left = leftOutWords(leftOut, plus);
    if (ready.length === 0) {
      Alert.alert('Could not use those', left);
      return;
    }
    const go = () => {
      // A fresh post: no song left over from one you didn't send.
      dropPostSound();
      setPostSong(null);
      startNewPost(ready);
      router.push('/post-new');
    };
    if (left && Platform.OS !== 'web') {
      Alert.alert('Some were left out', left, [{ text: 'OK', onPress: go }]);
      return;
    }
    go();
  }

  // In a 1-on-1 chat the camera roll button is next to the message box (components/chat/RollButton.tsx), so this
  // camera has none (the owner, 30 Nov).
  const rollIsInChat = !!sendTo && !sendToGroup;

  // Several picked: they all go straight to the chat as normal photos (they stay there – they're not peeks), in the
  // order you picked them. You're asked once first, because there's no editor in between.
  function sendSeveral(assets: Picked[]) {
    const { ready, leftOut } = sortPicked(assets, plus, videoTooBig);
    const left = leftOutWords(leftOut, plus);
    if (ready.length === 0) {
      Alert.alert('Could not send', left);
      return;
    }
    const send = () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      // Each one waits for the one before it, so they arrive in the order you picked them.
      let after: string | undefined;
      for (const capture of ready) {
        after = sendTo
          ? sendLater(userId, `friend:${sendTo}`, { kind: 'chatPhoto', friendId: sendTo }, { capture, after })
          : sendLater(userId, `group:${sendToGroup}`, { kind: 'groupMedia', groupId: sendToGroup as string, snap: false }, { capture, after });
      }
      router.dismissTo(sendTo ? `/chat/${sendTo}` : `/groups/chat/${sendToGroup}`);
    };
    // On the web a question box can't be shown, so they go straight away.
    if (Platform.OS === 'web') {
      send();
      return;
    }
    Alert.alert(`Send ${pickedWords(ready)}?`, `They go to this chat and stay there.${left ? `\n\n${left}` : ''}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Send', onPress: send },
    ]);
  }

  async function pickFromGallery() {
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        // Guess Who in a group and a check-in are photos only.
        mediaTypes: groupGuessOn || checkIn ? ['images'] : ['images', 'videos'],
        quality: 0.9,
        // The picker allows the Peekaboo+ length; a longer-than-free video is checked just below.
        videoMaxDuration: PLUS_VIDEO_SECONDS,
        // A video from Photos is made smaller before it's sent (an iPhone does this itself), like the ones recorded
        // here. A full-size one is many times heavier, and everyone who watches it has to download all of it.
        videoExportPreset: ImagePicker.VideoExportPreset?.H264_960x540,
        allowsEditing: false,
        // The numbers on the pictures show the order they'll be sent in.
        // (On the home camera: the order they'll be in the post.)
        ...(pickSeveral || pickForPost ? { allowsMultipleSelection: true, selectionLimit: PICK_AT_ONCE, orderedSelection: true } : {}),
      });
    } catch {
      Alert.alert("Couldn't get that ready", 'Please try again, or pick another one.');
      return;
    }
    if (result.canceled) return;
    if (pickSeveral && result.assets.length > 1) {
      sendSeveral(result.assets);
      return;
    }
    if (pickForPost && result.assets.length > 1) {
      postSeveral(result.assets);
      return;
    }
    const asset = result.assets[0];
    if (!asset) return;
    if (asset.type === 'video') {
      // Peekaboo videos are short and small, so uploads stay quick.
      const check = checkPickedVideo(asset.duration, asset.fileSize, plus);
      if (check === 'too-long') {
        Alert.alert('Too long', `Pick a video of ${maxVideoSeconds(plus)} seconds or less.`);
        return;
      }
      if (check === 'needs-plus') {
        // 30–60 seconds: that's a Peekaboo+ length.
        Alert.alert(
          'Videos up to 60 s come with Peekaboo+ ⭐',
          `Without Peekaboo+, videos can be up to ${FREE_VIDEO_SECONDS} seconds. Pick a shorter one, or get Peekaboo+.`,
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'See Peekaboo+ ⭐', onPress: () => router.push('/plus') },
          ],
        );
        return;
      }
      if (check === 'too-big') {
        Alert.alert('Too big', TOO_BIG_VIDEO);
        return;
      }
      openEditor(asset.uri, 'cover', true, [], true);
      return;
    }
    openEditor(asset.uri, 'contain', false, [], true);
  }

  return (
    <View style={styles.fill}>
      {!permission ? null : permission.granted ? (
        // A live is using the camera: no camera here at all. Otherwise: switching between face filters keeps
        // this same camera (only `look` changes), so it never restarts.
        cameraHeld ? null : meshLook !== null && !lensRecording && SoftGlow ? (
          <SoftGlow ref={glowRef} look={meshLook} active={active} facing={facing} flash={lensFlash} zoom={camZoom} />
        ) : lensOn && !lensRecording && FaceLens ? (
          <FaceLens ref={lensRef} active={active} facing={facing} flash={lensFlash} zoom={camZoom} />
        ) : active || warm ? (
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing={facing}
            zoom={camZoom}
            // Flash during a video: the back camera's light stays on the whole time.
            enableTorch={recording && flash === 'on' && facing === 'back'}
            // The selfie camera uses the screen as its flash instead (see takePhoto).
            flash={facing === 'back' ? flash : 'off'}
            mirror={facing === 'front'}
            // 13mm: the ultra-wide lens (iPhone only). Otherwise the normal lens.
            selectedLens={Platform.OS === 'ios' ? selectedLens : undefined}
            onAvailableLensesChanged={
              Platform.OS === 'ios'
                ? (event) => {
                    if (facing === 'back') setUltraWide(event.lenses.some((info) => info.deviceType === ULTRA_WIDE_LENS));
                  }
                : undefined
            }
            mode={mode}
            mute={!(mic?.granted ?? false)}
            // Small, quick-to-upload videos: 720p at a modest quality (about 9–10 MB for 30 seconds, about
            // 19 MB for 60 – under the 30 MB the store takes).
            videoQuality="720p"
            videoBitrate={2_500_000}
            onCameraReady={() => cameraReady.current.splice(0).forEach((resolve) => resolve())}
          />
        ) : null
      ) : (
        <View style={styles.permission}>
          <Text style={styles.permissionEmoji}>📸</Text>
          <Text style={styles.permissionTitle}>Let&apos;s take some photos!</Text>
          <Text style={styles.permissionText}>Peekaboo needs your camera to take photos.</Text>
          {!permission.canAskAgain ? (
            <Button title="Open Settings" icon="settings-outline" onPress={() => Linking.openSettings()} />
          ) : (
            <Button title="Allow camera" icon="camera" onPress={requestPermission} />
          )}
        </View>
      )}

      {/* 🎞️ The film look over the live picture, the shape's frame and the lens label (a hint – the photo is exact). */}
      {filmOn && meshLook === null && !lensOn ? <FilmPreview settings={film} lens={lensNote} box={guideBox} /> : null}
      {permission?.granted ? (
        <GestureDetector gesture={cameraGestures}>
          <View style={StyleSheet.absoluteFill} accessible={false} />
        </GestureDetector>
      ) : null}
      <Animated.View style={[styles.flash, flashing && styles.screenFlash, flashStyle]} pointerEvents="none" />
      {/* Flash during a selfie video: a bright ring light around the screen edges lights up your face. */}
      {recording && flash === 'on' && facing === 'front' ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <View style={styles.selfieLightFill} />
          <View style={styles.selfieLightEdge} />
        </View>
      ) : null}

      {/* Top: your picture on the left (with a count of new friend requests), flip and flash on the right */}
      <SafeEdge
        edge="top"
        style={styles.top}
        pointerEvents="box-none"
        onLayout={(event) => setTopBarBottom(Math.round(event.nativeEvent.layout.y + event.nativeEvent.layout.height))}>
        <View style={styles.topLeftColumn} pointerEvents="box-none">
          {isHome ? (
            <Pressable onPress={() => router.push(`/profile/${userId}`)} accessibilityLabel="My profile">
              <Avatar path={profile?.avatar_path} name={profile?.display_name || profile?.username} size={44} ring />
              <CountBadge count={requestCount} />
            </Pressable>
          ) : (
            <IconButton icon="close" label="Close camera" onPress={() => router.back()} />
          )}
          {/* 📍 Checking in: what the photo is for */}
          {checkIn ? (
            <View style={styles.noteBox}>
              <Text style={[styles.noteLabel, styles.checkInLabel]}>📍 CHECK IN</Text>
              <Text style={styles.noteText}>What are you up to?</Text>
            </View>
          ) : null}
          {/* Taking your drop photo: the countdown */}
          {drop || autoDrop ? <DropTimer /> : null}
          {lateDrop ? <DropPill /> : null}
        </View>
        <View style={styles.tools}>
          <IconButton icon="camera-reverse" label="Flip camera" size={40} onPress={flipCamera} />
          <IconButton
            icon={flash === 'on' ? 'flash' : flash === 'auto' ? 'flash-outline' : 'flash-off'}
            label="Flash"
            size={40}
            color={flash === 'on' ? colors.yellow : colors.white}
            onPress={() => setFlash(flash === 'on' ? 'off' : 'on')}
          />
        </View>
      </SafeEdge>

      {/* Bottom: gallery · the big shutter button · friend map (on the home screen, just above the tab bar) */}
      <SafeEdge
        edge="bottom"
        style={[styles.bottom, isHome && styles.bottomAboveTabs]}
        pointerEvents="box-none"
        onLayout={(event) => setControlsTop(Math.round(event.nativeEvent.layout.y))}>
        {/* Home camera: what you're posting (Googly · Guess Who · filters). Swipe the bubbles or tap one – no words on screen. */}
        {/* …except 🌆 Main Character: a card says what it is, and a tap on it opens the screen. */}
        {mainCharacterOn ? <MainCharacterCaption /> : null}
        {/* 🎞️ The camera controls, in the place of the mode row while they're open. */}
        {controlsShown ? (
          <FilmBar
            settings={film}
            onSettings={changeFilm}
            lenses={filmLenses(phone, facing === 'front' ? 'front' : 'back')}
            lens={lensId}
            lensText={lensText}
            onLens={pickLens}
            flash={flash}
            flashModes={facing === 'back' ? ['off', 'on', 'auto'] : ['off', 'on']}
            onFlash={setFlash}
            timer={timer}
            onTimer={changeTimer}
            onReset={resetFilm}
          />
        ) : isHome ? (
          <ModeDial
            mode={homeMode}
            onChange={changeMode}
            locked={plusAnswer === 'no'}
            live={liveBubble}
            film={filmRowHere ? film.look : undefined}
            onFilm={pickFilmLook}
          />
        ) : lensesHere ? (
          // In a chat: just the lenses. In a group chat, Guess Who too.
          <>
            {groupGuessOn ? <GroupGuessCaption /> : null}
            <ModeDial
              mode={homeMode}
              onChange={changeMode}
              lensesOnly
              withGuess={groupGuessHere}
              locked={plusAnswer === 'no'}
              film={filmRowHere ? film.look : undefined}
              onFilm={pickFilmLook}
            />
          </>
        ) : null}
        {recording ? (
          <View style={styles.recordTrack} pointerEvents="none">
            <Animated.View style={[styles.recordBar, ringStyle]} />
          </View>
        ) : null}
        <View style={styles.shutterRow}>
          {liveOn || mainCharacterOn || rollIsInChat ? (
            <View style={styles.shutterSpacer} />
          ) : (
            // 🖼️ Your phone's Photos (the camera roll).
            <IconButton icon="images-outline" label="Pick from gallery" onPress={pickFromGallery} />
          )}
          {/* The big shutter button: tap for a photo, hold for a video. It squishes when you press it. */}
          <Bouncy
            onPress={takePhoto}
            // Guess Who in a group and a check-in are photos only: holding the shutter just takes a photo.
            onLongPress={groupGuessOn || checkIn ? takePhoto : startRecording}
            delayLongPress={250}
            onPressOut={stopRecording}
            disabled={!permission?.granted || (busy && !recording)}
            accessibilityRole="button"
            accessibilityLabel={
              liveOn
                ? 'Go live'
                : mainCharacterOn
                  ? 'Open Main Character Mode'
                  : autoDrop
                    ? 'Take your Peekaboo drop photo'
                    : groupGuessOn
                      ? 'Take your Guess Who photo'
                      : checkIn
                        ? 'Take your check-in photo'
                        : 'Take photo, or hold to record a video'
            }
            pressScale={0.82}
            style={[
              styles.shutter,
              lensesHere && { borderColor: autoDrop ? MODE_RING.drop : MODE_RING[homeMode] },
              recording && styles.shutterRecording,
            ]}>
            <View style={[styles.shutterInner, recording && styles.shutterInnerRecording]} />
          </Bouncy>
          {/* The camera controls: shape, brightness, lens, colour, flash, timer, … hidden until you tap this. */}
          {filmOn ? (
            <View>
              <IconButton
                icon={controlsShown ? 'close' : 'options-outline'}
                label={controlsShown ? 'Close camera controls' : 'Camera controls'}
                onPress={() => setControlsOpen(!controlsOpen)}
              />
              {/* Something in there is changed: a small dot, so a hidden setting never surprises you. */}
              {!controlsShown && controlsMoved(film, timer) ? <View style={styles.controlsDot} pointerEvents="none" testID="controls-moved" /> : null}
            </View>
          ) : (
            <View style={styles.shutterSpacer} />
          )}
        </View>
        {/* 📍 Under the shutter: your spot, picked from where you are, with "Change spot". */}
        {checkIn ? <CheckInSpotBar dark /> : null}
      </SafeEdge>
      {/* ⏱️ The timer's countdown (a tap stops it). */}
      {countdown !== null && countdown > 0 ? <Countdown left={countdown} onCancel={stopCountdown} /> : null}
      {isHome && liveBubble ? (
        <GoLiveSheet visible={goLiveOpen && liveOn} facing={facing === 'back' ? 'back' : 'front'} onClose={() => setGoLiveOpen(false)} />
      ) : null}
    </View>
  );
}

// Little red bubble with a number, e.g. new friend requests or unread chats.
function CountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View style={styles.badge} pointerEvents="none">
      <Text style={styles.badgeText}>{count > 9 ? '9+' : count}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.black,
  },
  permission: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.xxl,
    backgroundColor: colors.surface,
  },
  permissionEmoji: {
    fontSize: 64,
  },
  permissionTitle: {
    ...font.title,
    textAlign: 'center',
  },
  permissionText: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: space.md,
  },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  topLeftColumn: {
    flex: 1,
    alignItems: 'flex-start',
    gap: space.md,
    marginRight: space.lg,
  },
  noteBox: {
    alignSelf: 'stretch',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: radius.md,
    padding: space.md,
    gap: 2,
  },
  noteLabel: {
    color: colors.purple,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  checkInLabel: {
    color: colors.pink,
  },
  noteText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: colors.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '900',
  },
  tools: {
    flexDirection: 'row',
    gap: space.sm,
  },
  bottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    gap: space.lg,
  },
  bottomAboveTabs: {
    paddingBottom: TAB_BAR_HEIGHT + space.md,
  },
  shutterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.xl,
  },
  shutter: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 6,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flash: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.white,
  },
  // The selfie flash: warm white, on top of everything (buttons too).
  screenFlash: {
    backgroundColor: SCREEN_FLASH_COLOR,
    zIndex: 1000,
    elevation: 1000,
  },
  // A see-through wash of light over the preview plus a bright thin edge – lights your face in the dark
  // without hiding any of the picture.
  selfieLightFill: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(255, 248, 240, 0.28)',
  },
  selfieLightEdge: {
    ...StyleSheet.absoluteFill,
    borderWidth: 12,
    borderColor: 'rgba(255, 248, 240, 0.95)',
    borderRadius: 28,
  },
  shutterInner: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  shutterRecording: {
    borderColor: colors.red,
  },
  shutterInnerRecording: {
    backgroundColor: colors.red,
    width: 40,
    height: 40,
    borderRadius: 10,
  },
  recordTrack: {
    height: 6,
    marginHorizontal: space.xl,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  recordBar: {
    height: 6,
    backgroundColor: colors.red,
  },
  shutterSpacer: {
    width: 44,
  },
  controlsDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.white,
  },
});
