import Ionicons from '@expo/vector-icons/Ionicons';
import { randomUUID } from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Alert, Image, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import { captureRef } from 'react-native-view-shot';
import { scheduleOnRN } from 'react-native-worklets';
import { StatusBar } from 'expo-status-bar';

import { FilmLayers } from '@/components/camera/FilmLayers';
import { CropTool } from '@/components/editor/CropTool';
import { DraggableItem, type TrashZone } from '@/components/editor/DraggableItem';
import { FilterLayers, FILTERS } from '@/components/editor/filters';
import { StickerPicker } from '@/components/editor/StickerPicker';
import { randomOffset, TEXT_COLORS, type OverlayItem } from '@/components/editor/stickers';
import { TextComposer, type TextDraft } from '@/components/editor/TextComposer';
import { IconButton } from '@/components/IconButton';
import { useOverlays } from '@/components/Overlays';
import { SafeEdge } from '@/components/SafeEdge';
import { VideoClip } from '@/components/VideoClipSafe';
import { useNoRestartWhileOpen } from '@/lib/appUpdates';
import { useMe } from '@/lib/auth';
import { cleanBox, filmLayers, filmLook, filmPlacement, NATURAL, parseFilm } from '@/lib/filmCameras';
import { GROUP_GUESS_PHOTOS_ONLY } from '@/lib/groupGuess';
import { friendlyError } from '@/lib/errors';
import { takeHandBack } from '@/lib/handBack';
import { addTrackToPng, CAN_TRACK_EYES, trackEyes, type EyeTrack } from '@/lib/eyeTrack';
import { addKeep } from '@/lib/keeps';
import { giveEditedPostItem } from '@/lib/newPost';
import { PHOTO_WIDTH, resizePhoto, videoTooBig, type Capture } from '@/lib/media';
import { sendLater } from '@/lib/outbox';
import { TOO_BIG_VIDEO } from '@/lib/videoLimits';
import { colourRecipe, useColouredPhoto } from '@/lib/photoColour';
import { usePlusAnswer } from '@/lib/plus';
import { saveOut } from '@/lib/shareOut';
import { SONGS_ON, type Song } from '@/lib/songs';
import type { EyePair } from '@/lib/faceLens';
import { colors, radius, space } from '@/theme';

const WORD_COLORS = [colors.pink, colors.purple, colors.blue, colors.yellow, colors.green, colors.orange];

// In a web browser the editor can't turn the photo and its text and stickers into one picture yet
// (react-native-view-shot needs an extra package there that the app doesn't have). So on the web,
// Send and Save say so in a message people can see, instead of failing quietly (pop-up alerts don't show on the web).
const CAN_MAKE_PICTURE = Platform.OS !== 'web';
const PICTURE_NOT_ON_WEB = "Sending and saving from the web isn't ready yet. Please use the Peekaboo phone app.";

// The finished picture is taken at full quality: it is saved once more before it's uploaded (lib/media.ts
// resizePhoto), and saving a picture twice at reduced quality is what made photos look soft.
const FULL_QUALITY = { format: 'jpg', quality: 1, result: 'tmpfile' } as const;

// Decorate your photo or video: swipe left/right for a color filter (photos), add text and stickers, move them
// around, then send it.
export default function Editor() {
  const { uri, fit, video, roll, to, group, groupGuess, drop, guess, checkIn, postItem, eyes, lens, filter: startFilter, film: filmParam, filmBox } = useLocalSearchParams<{
    // '1' from "Add stickers & text" on one photo of a new post with several: Done hands the photo back to it.
    postItem?: string;
    // From a group chat's camera: send it to that group.
    group?: string;
    // '1' from a group chat's camera in Guess Who mode: it goes to that group with no name on it.
    groupGuess?: string;
    uri: string;
    fit?: 'cover' | 'contain';
    // '1' when it's a video
    video?: string;
    // '1' when it was picked from the phone's Photos (camera roll), not taken with the camera just now. In a group
    // chat, a picture from the camera goes as a snap (view once); one from Photos goes as a normal photo.
    roll?: string;
    to?: string;
    drop?: string;
    guess?: string;
    // '1' from the friend map's "Check in" camera: after decorating, it goes to the check-in's "Post" step.
    checkIn?: string;
    // From the googly lens: where the eyes were on each face (JSON). (Older copies of the app.)
    eyes?: string;
    // From a face lens: the drawing on each face and where it was (JSON list of LensItem).
    lens?: string;
    // Start with this filter on (its name, e.g. 'Glow ✨' from the Glow lens).
    filter?: string;
    // 🎞️ A film camera look from the camera (JSON of lib/filmCameras.ts FilmSettings): laid on the photo here.
    film?: string;
    // 🎞️ With a film shape: where its frame guide was on the camera screen (JSON of a box) – the photo is cut to it.
    filmBox?: string;
  }>();
  const { width, height } = useWindowDimensions();
  const canvasRef = useRef<ComponentRef<typeof View>>(null);

  // A photo from the googly lens starts with its eyes on the faces – real stickers you can move or delete.
  const [items, setItems] = useState<OverlayItem[]>(() => lensItems(lens ?? eyes, width, height));
  // The googly eyes the lens put on a video (they start where your face was when you started recording).
  const [lensEyeIds] = useState(() => new Set(items.filter((item) => item.content === 'googly-eyes').map((item) => item.id)));
  // A video from the googly lens: the eyes follow your face while it plays (see lib/eyeTrack.ts).
  // `trackProgress` is how far along the face-finding is (null when it's not running).
  const [track, setTrack] = useState<EyeTrack | null>(null);
  const [trackProgress, setTrackProgress] = useState<number | null>(null);
  const trackStarted = useRef(false);
  const leaving = useRef(false);
  useEffect(
    () => () => {
      leaving.current = true;
    },
    [],
  );

  async function startTracking(seconds: number) {
    if (!isVideo || trackStarted.current || lensEyeIds.size === 0 || !CAN_TRACK_EYES) return;
    trackStarted.current = true;
    setTrackProgress(0);
    try {
      const found = await trackEyes(uri, seconds, { width, height }, 'googly-eyes', setTrackProgress, () => leaving.current);
      if (found && !leaving.current) {
        // The moving eyes take over from the still ones the lens put on.
        setItems((current) => current.filter((item) => !lensEyeIds.has(item.id)));
        setTrack(found);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (error) {
      console.warn('Could not track the eyes', error);
    } finally {
      if (!leaving.current) setTrackProgress(null);
    }
  }

  const [dragging, setDragging] = useState(false);
  const [composer, setComposer] = useState<{ editingId: string | null; draft: TextDraft } | null>(null);
  const [stickersOpen, setStickersOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  // Sent straight away (to a chat, a group or Guess Who): a second tap does nothing.
  const finishedDirect = useRef(false);
  // No restart for a new app version while you're decorating your picture.
  useNoRestartWhileOpen();
  const isVideo = video === '1';
  // Photos can be cropped: the cropped photo replaces the original here (and is shown whole, not cut to the screen).
  const [photoUri, setPhotoUri] = useState(uri);
  const [photoFit, setPhotoFit] = useState(fit);
  const [cropOpen, setCropOpen] = useState(false);
  const { userId } = useMe();
  const { showToast } = useOverlays();
  // Opened from a chat's camera: the peek goes straight to that one friend – no "Send to…" list.
  const straightToChat = !!to && !drop && !guess;
  // 📷 Picked from Photos in a one-on-one chat: it goes as a normal photo (it never disappears). A picture taken with
  // the camera goes as a peek.
  const straightToChatPhoto = straightToChat && roll === '1';
  // Opened from the Guess Who camera: it posts straight to Guess Who (the 🕵️ circle on Home) with no name on it.
  // Never to your story or your profile grid, so there's no "Send to…" choice. Never from a group chat's camera
  // either (that would show it to all your friends instead of the group).
  const straightToGuess = !!guess && !group && !to && !drop;
  // Opened from a group chat's camera in Guess Who mode: it goes to that group chat with no name on it.
  // It must never be sent as a normal group photo (that would show your name).
  const straightToGroupGuess = !!group && groupGuess === '1' && !to && !drop;
  // Opened from a group chat's camera: it goes straight back to that group chat.
  const straightToGroup = !!group && groupGuess !== '1' && !to && !drop && !guess;
  // 👀 Taken with a group chat's camera: it goes as a snap – each person can open it once (and replay it once),
  // then it's gone, unless someone saves it in the chat. Picked from Photos, it goes as a normal photo instead.
  const straightToGroupSnap = straightToGroup && roll !== '1';
  const straightAway = straightToChat || straightToGuess || straightToGroupGuess || straightToGroup;
  // The picture that gets sent is everything inside this box. Normally it's the whole screen. A group Guess Who is
  // always posted as a 3:4 photo, so then the box is 3:4 (as wide as the screen, in the middle, black above and
  // below): the photo, text and stickers you see in it are exactly what's posted – nothing is cut off later.
  //
  // 🎞️ A photo from a film camera (lib/filmCameras.ts): its look (colour layers, grain, border, date…) is laid over
  // the photo, so the usual "screenshot" of this box bakes it into the picture that is sent – also when it goes
  // straight to a chat. With a shape (3:4, 1:1, …) the picture that is sent stays the shape of the screen, so the
  // full-screen viewers (stories, peeks) show all of it: the shaped photo sits in its middle, as wide as the screen,
  // black around it. Exactly what was in the camera's frame guide fills that shaped box (filmPlacement).
  // A Peekaboo+ look is checked again here (route params can say anything): when we're sure you don't have Peekaboo+,
  // the photo is plain; while we can't tell yet, sending and saving wait until we can (or you remove the look).
  const takenFilm = useMemo(() => parseFilm(isVideo ? null : filmParam), [filmParam, isVideo]);
  const filmShown = !isVideo && !!filmParam;
  const plusAnswer = usePlusAnswer();
  const [lookOff, setLookOff] = useState(false);
  const takenLook = filmLook(takenFilm.look);
  const lookRefused = takenLook.plus && plusAnswer === 'no';
  const film = lookOff || lookRefused ? { ...takenFilm, look: NATURAL } : takenFilm;
  const filmFrame = useMemo(() => {
    if (!filmShown || film.shape === 'full' || straightToGroupGuess) return null;
    let cut: unknown = null;
    try {
      cut = filmBox ? JSON.parse(filmBox) : null;
    } catch {
      cut = null;
    }
    return filmPlacement(width, height, film.shape, cleanBox(cut, width, height, film.shape));
  }, [filmShown, film.shape, straightToGroupGuess, filmBox, width, height]);
  useEffect(() => {
    if (!lookRefused) return;
    Alert.alert('Peekaboo+ camera ⭐', `${takenLook.name} comes with Peekaboo+, so this photo is without its look.`, [
      { text: 'OK', style: 'cancel' },
      { text: 'See Peekaboo+ ⭐', onPress: () => router.push('/plus') },
    ]);
  }, [lookRefused, takenLook.name]);
  // Before anything is sent or saved: a Peekaboo+ look needs Peekaboo+ confirmed.
  function filmLookAllowed(): boolean {
    const shown = filmLook(film.look);
    if (!filmShown || !shown.plus || plusAnswer === 'yes') return true;
    Alert.alert(
      'Peekaboo+ camera ⭐',
      `${shown.name} comes with Peekaboo+, and we couldn't check yours just now. Try again in a moment, or send it without this look.`,
      [
        { text: 'Wait', style: 'cancel' },
        { text: 'Remove the look', onPress: () => setLookOff(true) },
      ],
    );
    return false;
  }
  const frame = straightToGroupGuess ? guessFrame(width, height) : { left: 0, top: 0, width, height };
  // The box the photo itself fills (pinch-zoom and drag work inside it): the shaped box for a film shape.
  const photoBox = filmFrame ? filmFrame.box : frame;
  // The middle of that box, measured inside the picture (where pinch-zoom measures your fingers from).
  const zoomOrigin = filmFrame
    ? { x: filmFrame.box.left + filmFrame.box.width / 2, y: filmFrame.box.top + filmFrame.box.height / 2 }
    : { x: frame.width / 2, y: frame.height / 2 };
  // Which color filter is on (0 = none), and a counter that makes its name flash up each time it changes.
  const [filterIndex, setFilterIndex] = useState(() => Math.max(0, FILTERS.findIndex((f) => f.name === startFilter)));
  const [filterFlash, setFilterFlash] = useState(0);
  const filter = FILTERS[filterIndex];
  // 🎨 Black and white, faded or tinted: the photo's own colours are changed (lib/photoColour.ts).
  const coloured = useColouredPhoto(photoUri, colourRecipe([...filter.layers, ...(filmShown ? filmLayers(film) : [])]));

  // Takes the "screenshot" of the photo and everything on it. Moving text is stopped first (`still` is on while
  // busy), so the picture shows it at rest.
  async function snapshot(options: Parameters<typeof captureRef>[1]): Promise<string> {
    await coloured.settled();
    await new Promise((resolve) => setTimeout(resolve, 80));
    return captureRef(canvasRef, options);
  }

  // A video's text and stickers as a see-through picture (with the moving eyes' track tucked inside).
  async function videoLayer(): Promise<string | null> {
    if (items.length === 0 && !track) return null;
    const png = await snapshot({ format: 'png', result: 'tmpfile' });
    return track ? addTrackToPng(png, track) : png;
  }

  function changeFilter(step: number) {
    Haptics.selectionAsync();
    setFilterIndex((current) => (current + step + FILTERS.length) % FILTERS.length);
    setFilterFlash((count) => count + 1);
  }

  // Zoom and crop: pinch the photo to zoom in, drag it to frame it, double-tap to go back.
  // What's on screen is what gets sent, so zooming in is how you crop.
  const zoom = useSharedValue(1);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const clampPan = (value: number, size: number, z: number) => {
    'worklet';
    const max = (size * (z - 1)) / 2;
    return Math.min(max, Math.max(-max, value));
  };
  const pinch = usePinchGesture({
    onUpdate: (event) => {
      'worklet';
      const before = zoom.get();
      const after = Math.min(5, Math.max(1, before * event.scaleChange));
      const factor = after / before;
      // Zoom towards your fingers (measured from the middle of the picture's box).
      const fx = event.focalX - zoomOrigin.x;
      const fy = event.focalY - zoomOrigin.y;
      zoom.set(after);
      panX.set(clampPan(fx - (fx - panX.get()) * factor, photoBox.width, after));
      panY.set(clampPan(fy - (fy - panY.get()) * factor, photoBox.height, after));
    },
  });
  // One finger: while zoomed in it moves the photo; otherwise swipe left/right for filters, like Snapchat.
  const swipe = usePanGesture({
    minDistance: 12,
    onUpdate: (event) => {
      'worklet';
      if (zoom.get() <= 1.02) return;
      panX.set(clampPan(panX.get() + event.changeX, photoBox.width, zoom.get()));
      panY.set(clampPan(panY.get() + event.changeY, photoBox.height, zoom.get()));
    },
    onDeactivate: (event) => {
      'worklet';
      if (zoom.get() > 1.02) return;
      if (Math.abs(event.translationY) > Math.abs(event.translationX)) return;
      if (event.translationX < -40) scheduleOnRN(changeFilter, 1);
      else if (event.translationX > 40) scheduleOnRN(changeFilter, -1);
    },
  });
  const resetZoom = useTapGesture({
    numberOfTaps: 2,
    onActivate: () => {
      'worklet';
      zoom.set(withTiming(1));
      panX.set(withTiming(0));
      panY.set(withTiming(0));
    },
  });
  const photoGestures = useSimultaneousGestures(pinch, swipe, resetZoom);
  const zoomStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: panX.get() }, { translateY: panY.get() }, { scale: zoom.get() }],
  }));

  // The bin sits at the bottom of the picture (in group Guess Who mode that's the 3:4 box, so a sticker never
  // disappears off the box's edge on its way there). In every other mode the box is the whole screen.
  const trash: TrashZone = {
    top: frame.top + frame.height - 150,
    left: frame.left + frame.width / 2 - 70,
    right: frame.left + frame.width / 2 + 70,
  };

  function addItem(item: Omit<OverlayItem, 'id' | 'startX' | 'startY'>) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setItems((current) => [
      ...current,
      // New text and stickers start somewhere inside the picture's box.
      { ...item, id: randomUUID(), startX: randomOffset(frame.width * 0.4), startY: randomOffset(frame.height * 0.3) },
    ]);
  }

  // 📍🎵 Back from "Add location" or the song picker: the place or song goes on the photo as a sticker you can move.
  // (Only the words – the sticker is part of the picture, nothing else is saved.)
  const addItemNow = useRef(addItem);
  useEffect(() => {
    addItemNow.current = addItem;
  });
  useFocusEffect(
    useCallback(() => {
      const sticker = (content: string) =>
        addItemNow.current({ kind: 'text', content, color: colors.white, look: 'shadow', font: 'typed', background: 'clear', size: 22 });
      const place = takeHandBack<string>('place:sticker');
      if (place) sticker(`📍 ${place}`);
      const song = takeHandBack<Song>('song:sticker');
      if (song) sticker(`🎵 ${song.title} · ${song.artist}`);
    }, []),
  );

  function removeItem(id: string) {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setItems((current) => current.filter((item) => item.id !== id));
  }

  function editItem(id: string) {
    const item = items.find((entry) => entry.id === id);
    if (item?.kind === 'text') {
      const { content, color, look, font, effect, animation, align, background, size, googly } = item;
      setComposer({ editingId: id, draft: { content, color, look, font, effect, animation, align, background, size, googly } });
    }
  }

  function finishText(draft: TextDraft) {
    const editingId = composer?.editingId;
    setComposer(null);
    if (editingId) {
      setItems((current) =>
        draft.content
          ? current.map((item) => (item.id === editingId ? { ...item, ...draft } : item))
          : current.filter((item) => item.id !== editingId),
      );
    } else if (draft.content) {
      addItem({ kind: 'text', ...draft });
    }
  }

  function close() {
    if (items.length === 0 && filterIndex === 0 && !track) {
      router.back();
      return;
    }
    Alert.alert('Throw this photo away?', undefined, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Throw away', style: 'destructive', onPress: () => router.back() },
    ]);
  }

  // The finished picture (or the video plus its text/sticker layer), ready to send or keep.
  async function finish(): Promise<Capture> {
    if (isVideo) {
      return {
        kind: 'video',
        uri,
        overlayUri: await videoLayer(),
      };
    }
    return { kind: 'photo', uri: await resizePhoto(await snapshot(FULL_QUALITY), PHOTO_WIDTH) };
  }

  // On the web: when this needs the finished picture, which the web can't make yet, show why and stop.
  // (A video with no text or stickers needs no picture.)
  function pictureNotPossible() {
    if (CAN_MAKE_PICTURE || (isVideo && items.length === 0 && !track)) return false;
    showToast(PICTURE_NOT_ON_WEB);
    return true;
  }

  // Save it with everything on it: to the phone's Photos and to your Keeps in Peekaboo.
  // Your Keeps get the clean picture; the copy in Photos leaves the app, so it gets the small Peekaboo wordmark
  // (lib/shareOut.ts – videos go as they are).
  const [saved, setSaved] = useState(false);
  async function keep() {
    if (working.current || saved) return;
    if (pictureNotPossible()) return;
    if (!filmLookAllowed()) return;
    working.current = true;
    setBusy(true);
    try {
      const capture = await finish();
      await addKeep(userId, capture);
      const inPhotos = (await saveOut(capture.uri, capture.kind).catch(() => 'not-possible')) === 'saved';
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setSaved(true);
      showToast(inPhotos ? 'Saved to Photos and your Keeps 📦' : 'Saved to your Keeps 📦');
    } catch (error) {
      Alert.alert('Could not save', friendlyError(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function next() {
    if (working.current || finishedDirect.current) return;
    if (pictureNotPossible()) return;
    if (!filmLookAllowed()) return;
    working.current = true;
    setBusy(true);
    try {
      const extra = {
        ...(to ? { to } : {}),
        ...(drop ? { drop } : {}),
        ...(guess ? { guess } : {}),
      };
      if (straightAway) {
        // Only the picture is waited for here (it must be taken while it's on screen). Shrinking, uploading and
        // saving happen in the background (lib/outbox.ts): the chat shows "Sending…" until it's in.
        const photo: Capture = isVideo
          ? { kind: 'video', uri, overlayUri: await videoLayer() }
          : { kind: 'photo', uri: await snapshot(FULL_QUALITY) };
        // Said now, before leaving: a video that's too big, and a video where only photos go.
        if (photo.kind === 'video' && videoTooBig(photo.uri)) {
          Alert.alert('Could not send', TOO_BIG_VIDEO);
          return;
        }
        if (photo.kind === 'video' && straightToGroupGuess) {
          Alert.alert('Could not send', GROUP_GUESS_PHOTOS_ONLY);
          return;
        }
        finishedDirect.current = true;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        // 🕵️ Guess Who in the group: checked first, so it can never go out as a normal (named) group photo.
        if (straightToGroupGuess && group) {
          sendLater(userId, `group:${group}`, { kind: 'groupGuess', groupId: group }, { capture: photo });
          router.dismissTo(`/groups/chat/${group}`);
          return;
        }
        if (straightToGroupSnap && group) {
          sendLater(userId, `group:${group}`, { kind: 'groupMedia', groupId: group, snap: true }, { capture: photo });
          router.dismissTo(`/groups/chat/${group}`);
          return;
        }
        if (straightToGroup && group) {
          sendLater(userId, `group:${group}`, { kind: 'groupMedia', groupId: group, snap: false }, { capture: photo });
          router.dismissTo(`/groups/chat/${group}`);
          return;
        }
        if (straightToGuess) {
          sendLater(userId, 'me', { kind: 'guess', caption: '' }, { capture: photo });
          router.dismissTo('/guess');
          return;
        }
        const friend = to ?? '';
        if (straightToChatPhoto) sendLater(userId, `friend:${friend}`, { kind: 'chatPhoto', friendId: friend }, { capture: photo });
        else sendLater(userId, `friend:${friend}`, { kind: 'peek', friendIds: [friend] }, { capture: photo });
        router.dismissTo(`/chat/${friend}`);
        return;
      }
      // ✏️ One photo of a new post with several: the finished photo goes back to the "New post" screen.
      if (postItem === '1') {
        giveEditedPostItem(uri, await finish());
        router.back();
        return;
      }
      // 📍 A check-in: the finished photo goes to its "Post" step (the spot, who sees it, then Post).
      if (checkIn === '1') {
        if (isVideo) {
          Alert.alert('Photos only', 'A check-in is a photo – take one with the camera.');
          return;
        }
        const finished = await snapshot(FULL_QUALITY);
        router.push({ pathname: '/check-ins/post', params: { uri: finished } });
        return;
      }
      if (isVideo) {
        // Videos keep their text and stickers as a see-through picture that's shown on top while it plays.
        const overlay = (await videoLayer()) ?? undefined;
        router.push({ pathname: '/share', params: { uri, video: '1', ...(overlay ? { overlay } : {}), ...extra } });
        return;
      }
      // Take a "screenshot" of the photo with all the text and stickers on it.
      const finished = await snapshot(FULL_QUALITY);
      router.push({ pathname: '/share', params: { uri: finished, ...extra } });
    } catch (error) {
      // Only the picture itself can fail here (sending goes on in the background).
      Alert.alert(straightAway ? 'Could not send' : 'Could not save the photo', friendlyError(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  // The photo itself (it moves and grows with pinch-zoom).
  const picture = (
    <Animated.View style={[StyleSheet.absoluteFill, zoomStyle]}>
      {photoFit === 'contain' ? (
        <>
          {/* Photos from the camera roll keep their shape. Instead of black bars around them,
              a blurry, zoomed-in copy of the same photo fills the empty space. */}
          <Image source={{ uri: coloured.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" blurRadius={40} />
          <View style={styles.dim} />
          <Image source={{ uri: coloured.uri }} onLoad={coloured.onShown} style={StyleSheet.absoluteFill} resizeMode="contain" />
        </>
      ) : (
        <Image
          source={{ uri: coloured.uri }}
          onLoad={coloured.onShown}
          // A film shape: the photo made bigger so the part that was in the camera's frame guide fills the box.
          style={filmFrame ? { position: 'absolute', ...filmFrame.photo } : StyleSheet.absoluteFill}
          resizeMode="cover"
          // The low-resolution film cameras (Webcam 03, Arcade): a softer, low-detail photo.
          blurRadius={filmShown && filmLook(film.look).pixel ? 2 : undefined}
        />
      )}
    </Animated.View>
  );

  return (
    <View style={styles.fill}>
      <StatusBar style="light" />
      {isVideo ? (
        <VideoClip uri={uri} playing loop eyeTrack={track} onDuration={startTracking} style={StyleSheet.absoluteFill} />
      ) : null}
      <View
        ref={canvasRef}
        collapsable={false}
        style={[straightToGroupGuess ? [styles.frame, frame] : styles.canvas, isVideo && styles.seeThrough]}>
        {isVideo ? null : (
          <GestureDetector gesture={photoGestures}>
            <View style={styles.photo}>
              {filmFrame ? (
                // A film shape: the shaped box in the middle of the picture, black around it.
                <View style={[styles.filmBox, filmFrame.box]}>
                  {picture}
                  <FilterLayers filter={filter} />
                  <FilmLayers settings={film} width={photoBox.width} height={photoBox.height} />
                </View>
              ) : (
                <>
                  {picture}
                  <FilterLayers filter={filter} />
                  {filmShown ? <FilmLayers settings={film} width={photoBox.width} height={photoBox.height} /> : null}
                </>
              )}
            </View>
          </GestureDetector>
        )}
        {items.map((item) => (
          <DraggableItem
            key={item.id}
            item={item}
            trash={trash}
            onDragChange={setDragging}
            onDelete={removeItem}
            onTap={editItem}
            still={busy}
          />
        ))}
      </View>

      {!dragging && !composer ? (
        <>
          <SafeEdge edge="top" style={styles.top} pointerEvents="box-none">
            <IconButton icon="close" label="Close" onPress={close} />
            <View style={styles.tools}>
              <IconButton
                icon="text"
                label="Add text"
                onPress={() =>
                  setComposer({ editingId: null, draft: { content: '', color: TEXT_COLORS[0], look: 'shadow' } })
                }
              />
              <IconButton glyph="sticker" label="Add sticker" onPress={() => setStickersOpen(true)} />
              {/* 📍 A location sticker: the area (or, for adults, the place) where you are – lib/geotag.ts. */}
              <IconButton icon="location-outline" label="Add location sticker" onPress={() => router.push({ pathname: '/add-place', params: { for: 'sticker' } })} />
              {/* 🎵 Hidden while music is switched off (lib/songs.ts). */}
              {SONGS_ON ? (
                <IconButton icon="musical-notes-outline" label="Add music sticker" onPress={() => router.push({ pathname: '/song', params: { for: 'sticker' } })} />
              ) : null}
              {/* One tap: a pair of googly eyes to drag onto someone's eyes (pinch to resize) */}
              <IconButton
                icon="eye-outline"
                label="Add googly eyes"
                onPress={() => {
                  Haptics.selectionAsync();
                  addItem({ kind: 'special', content: 'googly-eyes', color: colors.white, look: 'shadow' });
                }}
              />
              {/* Photos: crop it – drag the sides and corners */}
              {isVideo ? null : <IconButton icon="crop" label="Crop" onPress={() => setCropOpen(true)} />}
              {items.length > 0 ? (
                <IconButton icon="arrow-undo" label="Undo" onPress={() => setItems((current) => current.slice(0, -1))} />
              ) : null}
            </View>
          </SafeEdge>

          <SafeEdge edge="bottom" style={styles.bottom} pointerEvents="box-none">
            {isVideo ? null : (
              <View style={styles.dots} pointerEvents="none">
                {FILTERS.map((entry, index) => (
                  <View key={entry.name} style={[styles.dot, index === filterIndex && styles.dotOn]} />
                ))}
              </View>
            )}
            {trackProgress !== null ? (
              <Text style={styles.hint}>👀 Sticking the eyes to your face… {Math.round(trackProgress * 100)}%</Text>
            ) : track && items.length === 0 ? (
              <Text style={styles.hint}>👀 The googly eyes follow your face!</Text>
            ) : items.length === 0 ? (
              <Text style={styles.hint}>
                {isVideo ? 'Add text or stickers, or just send it!' : 'Pinch to zoom & crop · swipe ← → for filters'}
              </Text>
            ) : (
              <Text style={styles.hint}>Drag to move · pinch to resize · drop on 🗑️ to remove</Text>
            )}
            <View style={styles.bottomRow}>
              {/* Bottom-left corner: save it (to Photos and your Keeps). */}
              <Pressable
                onPress={keep}
                disabled={busy || saved}
                style={({ pressed }) => [styles.save, saved && styles.saveDone, pressed && styles.sendPressed]}
                accessibilityRole="button"
                accessibilityLabel={saved ? 'Saved' : 'Save to Photos and Keeps'}>
                <Text style={styles.saveEmoji}>{saved ? '✅' : '📥'}</Text>
                <Text style={styles.saveText}>{saved ? 'Saved' : 'Save'}</Text>
              </Pressable>
              <Pressable
                onPress={next}
                disabled={busy}
                style={({ pressed }) => [styles.send, (pressed || busy) && styles.sendPressed]}
                accessibilityRole="button">
                <Text style={styles.sendText}>
                  {busy
                    ? straightAway
                      ? 'Sending…'
                      : 'Saving…'
                    : straightToChat
                      ? 'Send'
                      : straightToGuess
                        ? 'Post Guess Who'
                        : straightToGroupGuess
                          ? 'Send Guess Who'
                          : straightToGroupSnap
                              ? 'Send snap'
                            : straightToGroup
                              ? 'Send to group'
                            : postItem === '1'
                              ? 'Done'
                            : checkIn === '1'
                              ? 'Next'
                            : 'Send to'}
                </Text>
                <Ionicons name="send" size={18} color={colors.onAccent} />
              </Pressable>
            </View>
          </SafeEdge>
        </>
      ) : null}

      {filterFlash > 0 && !composer ? <FilterName key={filterFlash} name={filter.name} /> : null}

      {cropOpen ? (
        <CropTool
          uri={photoUri}
          onCancel={() => setCropOpen(false)}
          onDone={(cropped) => {
            setPhotoUri(cropped);
            setPhotoFit('contain');
            zoom.set(1);
            panX.set(0);
            panY.set(0);
            setCropOpen(false);
          }}
        />
      ) : null}

      {dragging ? (
        <View style={[styles.trash, { top: trash.top + 20, left: frame.left + frame.width / 2 - 36 }]} pointerEvents="none">
          <Ionicons name="trash" size={30} color={colors.white} />
        </View>
      ) : null}

      {composer ? <TextComposer initial={composer.draft} onDone={finishText} onCancel={() => setComposer(null)} /> : null}

      <StickerPicker
        visible={stickersOpen}
        onClose={() => setStickersOpen(false)}
        onPickEmoji={(emoji) => {
          setStickersOpen(false);
          addItem({ kind: 'sticker', content: emoji, color: colors.white, look: 'shadow' });
        }}
        onPickSpecial={(id) => {
          setStickersOpen(false);
          addItem({ kind: 'special', content: id, color: colors.white, look: 'shadow' });
        }}
        onPickWord={(word) => {
          setStickersOpen(false);
          const color = WORD_COLORS[Math.floor(Math.random() * WORD_COLORS.length)];
          addItem({ kind: 'text', content: word, color, look: 'pill' });
        }}
      />
    </View>
  );
}

// The 3:4 box of a group Guess Who: as wide as the screen, in the middle. (On a screen too wide for that, as tall as
// the screen instead.) Its picture is later saved at 1080 × 1440 – the same shape, so nothing is cut off.
function guessFrame(screenWidth: number, screenHeight: number) {
  const width = Math.min(screenWidth, (screenHeight * 3) / 4);
  const height = (width * 4) / 3;
  return { left: (screenWidth - width) / 2, top: (screenHeight - height) / 2, width, height };
}

// A face lens's drawings (screen points) → stickers placed from the middle of the photo.
// (Googly eyes from older copies of the app come without a `sticker`.)
function lensItems(json: string | undefined, width: number, height: number): OverlayItem[] {
  if (!json) return [];
  try {
    const pairs = JSON.parse(json) as (EyePair & { sticker?: string })[];
    return pairs.map((pair) => ({
      id: randomUUID(),
      kind: 'special' as const,
      content: pair.sticker ?? 'googly-eyes',
      color: colors.white,
      look: 'shadow' as const,
      startX: pair.x - width / 2,
      startY: pair.y - height / 2,
      startScale: pair.scale,
      startRotation: pair.rotation,
    }));
  } catch {
    return [];
  }
}

// The filter's name flashes up in the middle for a moment when you swipe to it.
function FilterName({ name }: { name: string }) {
  const opacity = useSharedValue(0);
  useEffect(() => {
    opacity.set(withSequence(withTiming(1, { duration: 120 }), withDelay(700, withTiming(0, { duration: 350 }))));
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View style={[styles.filterName, style]} pointerEvents="none">
      <Text style={styles.filterNameText}>{name}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  photo: {
    ...StyleSheet.absoluteFill,
    isolation: 'isolate',
    overflow: 'hidden',
  },
  filterName: {
    position: 'absolute',
    top: '42%',
    alignSelf: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  filterNameText: {
    color: colors.white,
    fontSize: 22,
    fontWeight: '900',
  },
  dots: {
    flexDirection: 'row',
    alignSelf: 'center',
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.45)',
  },
  dotOn: {
    backgroundColor: colors.pink,
    transform: [{ scale: 1.3 }],
  },
  fill: {
    flex: 1,
    backgroundColor: colors.black,
  },
  canvas: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.black,
    overflow: 'hidden',
  },
  // A film shape's box in the middle of the picture (its place and size come from filmPlacement).
  filmBox: {
    position: 'absolute',
    isolation: 'isolate',
    overflow: 'hidden',
  },
  // The 3:4 box of a group Guess Who (its place and size come from guessFrame).
  frame: {
    position: 'absolute',
    backgroundColor: colors.black,
    overflow: 'hidden',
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
  seeThrough: {
    backgroundColor: 'transparent',
  },
  dim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  tools: {
    gap: space.md,
  },
  bottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'flex-end',
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    gap: space.md,
  },
  hint: {
    alignSelf: 'center',
    color: 'rgba(255,255,255,0.85)',
    fontWeight: '700',
    fontSize: 13,
    textShadowColor: 'rgba(0,0,0,0.7)',
    textShadowRadius: 6,
  },
  bottomRow: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  save: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  saveDone: {
    borderColor: colors.green,
  },
  saveEmoji: {
    fontSize: 24,
    lineHeight: 28,
  },
  saveText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '800',
  },
  send: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.accent,
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
    borderRadius: radius.pill,
  },
  sendPressed: {
    opacity: 0.8,
    transform: [{ scale: 0.97 }],
  },
  sendText: {
    color: colors.onAccent,
    fontWeight: '900',
    fontSize: 17,
  },
  trash: {
    position: 'absolute',
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(255,77,94,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
