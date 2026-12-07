import { CameraView, useCameraPermissions, type BarcodeScanningResult, type BarcodeSettings } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { router, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useOverlays } from '@/components/Overlays';
import { CircleButton } from '@/components/ui/CircleButton';
import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { searchUsers } from '@/lib/friends';
import { inviteCodeFromUrl } from '@/lib/inviteCode';
import { usernameFromCode } from '@/lib/profileCode';
import { colors, font, radius, space } from '@/theme';

// After a read, the scanner waits this long before it reads again. (The camera sends the same code many
// times a second while it is in view.)
const READ_AGAIN_MS = 2000;

// Only QR codes are looked for.
const QR_ONLY: BarcodeSettings = { barcodeTypes: ['qr'] };

// Scan a code 📷 – point the camera at a friend's Peekaboo code (the one on their invite card) and their
// profile opens.
//
// What the camera reads can be anything, so the app is careful with it:
// - a Peekaboo code → the username inside is looked up, and that person's profile opens;
// - your own code → "That's your own code 🙂";
// - an invite link from before (the kind people sent until 22 Nov) → that invite opens;
// - anything else → "That's not a Peekaboo code", and it keeps scanning.
// A link that was scanned is NEVER opened.
export default function ScanCode() {
  const { userId, profile } = useMe();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const focused = useIsFocused();
  const { showToast } = useOverlays();
  const [permission, requestPermission] = useCameraPermissions();
  // The username being looked up right now ("Looking for @sam…"), or null.
  const [lookingFor, setLookingFor] = useState<string | null>(null);
  // The camera could not start on this phone.
  const [cameraFailed, setCameraFailed] = useState(false);

  // A username is being looked up: other reads are ignored meanwhile.
  const busy = useRef(false);
  // A profile or an invite is opening: nothing is read any more, so it never opens two screens.
  const leaving = useRef(false);
  // No read before this time.
  const readAgainAt = useRef(0);
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // Not a code that opens something: say why, then wait a moment before reading again.
  function sayAndWait(words: string) {
    readAgainAt.current = Date.now() + READ_AGAIN_MS;
    showToast(words);
  }

  async function onRead(result: BarcodeScanningResult) {
    if (leaving.current || busy.current || Date.now() < readAgainAt.current) return;
    const text = typeof result?.data === 'string' ? result.data : '';

    const username = usernameFromCode(text);
    if (username) {
      if (username === profile?.username?.toLowerCase()) {
        sayAndWait("That's your own code 🙂");
        return;
      }
      busy.current = true;
      setLookingFor(username);
      try {
        // The search finds usernames that START with these letters: only the exact one counts.
        const people = await searchUsers(username, userId);
        if (!onScreen.current) return;
        const person = people.find((found) => found.username.toLowerCase() === username);
        if (person) {
          leaving.current = true;
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          router.replace(`/profile/${person.id}`);
          return;
        }
        sayAndWait(`Couldn't find @${username}`);
      } catch (error) {
        console.warn('Could not look up a scanned code', error);
        if (onScreen.current) sayAndWait("Couldn't check that code. Check your internet and try again.");
      } finally {
        busy.current = false;
        if (onScreen.current) setLookingFor(null);
      }
      return;
    }

    // An invite link from before: the invite screen shows who it is from and lets you add them.
    const invite = inviteCodeFromUrl(text);
    if (invite) {
      leaving.current = true;
      router.replace(`/invite/${invite}`);
      return;
    }

    sayAndWait("That's not a Peekaboo code");
  }

  const closeButton = (
    <View style={[styles.top, { paddingTop: insets.top + space.sm }]}>
      <CircleButton icon="close" label="Close" onPress={close} />
    </View>
  );

  // In a web browser there is no scanner: a friendly line instead.
  if (Platform.OS === 'web') {
    return (
      <Notice emoji="📱" title="Scan on your phone" words="Scanning a code works in the Peekaboo app on a phone.">
        {closeButton}
      </Notice>
    );
  }
  if (cameraFailed) {
    return (
      <Notice emoji="🙈" title="The camera didn't start" words="Close this and try again.">
        {closeButton}
      </Notice>
    );
  }
  // Still finding out whether the camera is allowed: nothing yet (it takes a blink).
  if (!permission) return <View style={styles.dark}>{closeButton}</View>;
  if (!permission.granted) {
    return (
      <Notice emoji="📸" title="Scan a friend's code" words="Peekaboo needs your camera to read a code.">
        {permission.canAskAgain ? (
          <PillButton title="Allow camera" icon="camera" onPress={() => void requestPermission()} />
        ) : (
          <PillButton title="Open Settings" icon="settings-outline" onPress={() => void Linking.openSettings()} />
        )}
        {closeButton}
      </Notice>
    );
  }

  // The square to aim with: as big as fits, with room at the sides on a narrow phone.
  const side = Math.round(Math.max(160, Math.min(260, width - space.xxl * 2)));

  return (
    <View style={styles.dark}>
      <StatusBar style="light" />
      {/* The camera only runs while this screen is the one showing. */}
      {focused ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={QR_ONLY}
          onBarcodeScanned={onRead}
          onMountError={() => setCameraFailed(true)}
        />
      ) : null}
      <View style={styles.aim} pointerEvents="none">
        {/* Four white corners: only for the eyes. */}
        <View style={{ width: side, height: side }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[styles.corner, styles.topLeft]} />
          <View style={[styles.corner, styles.topRight]} />
          <View style={[styles.corner, styles.bottomLeft]} />
          <View style={[styles.corner, styles.bottomRight]} />
        </View>
        <View style={styles.hint}>
          <Text style={styles.hintText} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.5}>
            {lookingFor ? `Looking for @${lookingFor}…` : "Point at a friend's Peekaboo code"}
          </Text>
        </View>
      </View>
      {closeButton}
    </View>
  );
}

// A full screen with a big emoji, a title and a line – shown when there is no camera picture to show.
function Notice({ emoji, title, words, children }: { emoji: string; title: string; words: string; children?: ReactNode }) {
  return (
    <View style={styles.notice}>
      <Text style={styles.noticeEmoji} accessibilityElementsHidden importantForAccessibility="no">
        {emoji}
      </Text>
      <Text style={styles.noticeTitle} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
        {title}
      </Text>
      <Text style={styles.noticeWords} maxFontSizeMultiplier={1.5}>
        {words}
      </Text>
      {children}
    </View>
  );
}

const CORNER = 36;
const LINE = 4;

const styles = StyleSheet.create({
  dark: {
    flex: 1,
    backgroundColor: colors.black,
  },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    paddingHorizontal: space.lg,
  },
  aim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xl,
    padding: space.lg,
  },
  corner: {
    position: 'absolute',
    width: CORNER,
    height: CORNER,
    borderColor: colors.white,
  },
  topLeft: {
    top: 0,
    left: 0,
    borderTopWidth: LINE,
    borderLeftWidth: LINE,
    borderTopLeftRadius: radius.md,
  },
  topRight: {
    top: 0,
    right: 0,
    borderTopWidth: LINE,
    borderRightWidth: LINE,
    borderTopRightRadius: radius.md,
  },
  bottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomWidth: LINE,
    borderLeftWidth: LINE,
    borderBottomLeftRadius: radius.md,
  },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: LINE,
    borderRightWidth: LINE,
    borderBottomRightRadius: radius.md,
  },
  // A dark pill behind the words, so they can be read over any camera picture.
  hint: {
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.overlayStrong,
  },
  hintText: {
    color: colors.white,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  notice: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.xxl,
    backgroundColor: colors.bg,
  },
  noticeEmoji: {
    fontSize: 64,
  },
  noticeTitle: {
    ...font.title,
    textAlign: 'center',
  },
  noticeWords: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: space.md,
  },
});
