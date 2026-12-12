import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Bouncy } from '@/components/Bouncy';
import { CAMERA, CHAT, FRIENDS, HOME, ME } from '@/lib/homeTabs';
import { colors, gradients, themeScene } from '@/theme';

// Height of the tab bar, not counting the phone's home-bar area below it.
export const TAB_BAR_HEIGHT = 64;

// How much room to leave at the bottom of a page so nothing hides behind the tab bar.
export function useTabBarSpace(): number {
  return useSafeAreaInsets().bottom + TAB_BAR_HEIGHT;
}

type IconName = keyof typeof Ionicons.glyphMap;
type Tab = { page: number; label: string; on: IconName; off: IconName };

// The four tabs with a word under them. The round camera button sits between Friends and Chat.
const HOME_TAB: Tab = { page: HOME, label: 'Home', on: 'home', off: 'home-outline' };
const FRIENDS_TAB: Tab = { page: FRIENDS, label: 'Friends', on: 'people', off: 'people-outline' };
const CHAT_TAB: Tab = { page: CHAT, label: 'Chat', on: 'chatbubble', off: 'chatbubble-outline' };
const ME_TAB: Tab = { page: ME, label: 'Me', on: 'person', off: 'person-outline' };

// The size of the round camera button: it fits inside the bar, it does not stick up.
const CAMERA_BUTTON = 52;
// How much the words in the bar may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.2;

// The soft dark fade behind the bar on the Camera page. Without it the white icons and words cannot be seen on
// something bright: a sky, a white wall, or the white "Allow camera" screen in Light mode – and the bar is the
// only way off that page on an iPhone.
// It covers the bar only, never the camera above it. It is see-through at the bar's top edge (so there is no hard
// line across the picture) and at its full strength where the icons begin, 12 below that edge. From there down,
// white on pure white is easy to read.
const FADE_FULL_AT = 12;
const FADE_COLORS = ['rgba(0,0,0,0)', 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0.55)'] as const;

// ---------------------------------------------------------------------------
// The bar at the bottom of the home screen: Home · Friends · (camera) · Chat · Me.
// Five slots of the same width, so nothing moves when you change page (it fits a 320-wide phone: 64 each).
// On the Camera page the bar is see-through with white icons on a soft dark fade, and the round camera button
// is not drawn: the shutter sits right above that gap. Everywhere else the bar is solid with a thin line on top.
// Pink marks: Chat shows how many unread, Friends how many friend requests are waiting, and Home a small
// dot when something else is new in your Inbox.
// ---------------------------------------------------------------------------
export function HomeTabBar({ page, onSelect, unread, requests, homeDot }: {
  // The page that is showing (the numbers in lib/homeTabs.ts).
  page: number;
  onSelect: (page: number) => void;
  // Unread chats and unopened peeks.
  unread: number;
  // Friend requests waiting for your answer.
  requests: number;
  // Something other than friend requests is new in your Inbox.
  homeDot: boolean;
}) {
  const insets = useSafeAreaInsets();
  const overCamera = page === CAMERA;
  // Where the fade reaches its full strength, as a part of the bar's whole height, the phone's home-bar area
  // included (0 = the bar's top edge, 1 = the bottom of the screen).
  const fadeFullAt = FADE_FULL_AT / (TAB_BAR_HEIGHT + insets.bottom);

  const tab = (item: Tab, count = 0, dot = false, spoken = item.label) => (
    <TabButton
      key={item.label}
      tab={item}
      active={page === item.page}
      overCamera={overCamera}
      count={count}
      dot={dot}
      spoken={spoken}
      onPress={() => onSelect(item.page)}
    />
  );

  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom }]} accessibilityRole="tablist">
      {overCamera ? (
        <LinearGradient style={styles.cameraFade} colors={FADE_COLORS} locations={[0, fadeFullAt, 1]} pointerEvents="none" />
      ) : (
        <View style={styles.background} pointerEvents="none" />
      )}
      {tab(HOME_TAB, 0, homeDot, homeDot ? 'Home, new in your Inbox' : 'Home')}
      {tab(FRIENDS_TAB, requests, false, requests > 0 ? `Friends, ${requests} friend ${requests === 1 ? 'request' : 'requests'}` : 'Friends')}
      {overCamera ? (
        // An empty slot keeps the other four where they are.
        <View style={styles.slot} pointerEvents="none" />
      ) : (
        <Bouncy
          style={styles.slot}
          pressScale={0.9}
          onPress={() => onSelect(CAMERA)}
          accessibilityRole="tab"
          accessibilityState={{ selected: false }}
          aria-selected={false}
          accessibilityLabel="Camera">
          {/* A plain round button in the main color (white, black in Light) with a thin camera on it. */}
          <LinearGradient style={styles.cameraButton} colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
            <Ionicons name="camera-outline" size={26} color={colors.onAccent} />
          </LinearGradient>
        </Bouncy>
      )}
      {tab(CHAT_TAB, unread, false, unread > 0 ? `Chat, ${unread} unread` : 'Chat')}
      {tab(ME_TAB)}
    </View>
  );
}

// One tab: an icon with its word under it, and maybe a pink number or dot on the icon's corner.
function TabButton({ tab, active, overCamera, count, dot, spoken, onPress }: {
  tab: Tab;
  active: boolean;
  overCamera: boolean;
  count: number;
  dot: boolean;
  // What a screen reader says: the name and what is waiting, in words ("Chat, 2 unread").
  spoken: string;
  onPress: () => void;
}) {
  // Over the camera everything is white. Elsewhere the page you're on is in Peekaboo pink (the owner, 8 Dec), the
  // rest is grey.
  const color = overCamera ? colors.white : active ? colors.accent : colors.textMuted;

  return (
    <Bouncy
      style={styles.slot}
      pressScale={0.85}
      onPress={onPress}
      accessibilityRole="tab"
      // "This is the page you're on", said twice: phones read the first, the web app only the second.
      accessibilityState={{ selected: active }}
      aria-selected={active}
      accessibilityLabel={spoken}>
      <View>
        <Ionicons name={active ? tab.on : tab.off} size={24} color={color} style={overCamera ? styles.shadowOverCamera : undefined} />
        {count > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {count > 9 ? '9+' : count}
            </Text>
          </View>
        ) : dot ? (
          <View style={styles.dot} />
        ) : null}
      </View>
      {/* With big text the word grows a little (never past the bar), and stays on one line. */}
      <Text style={[styles.label, overCamera && styles.shadowOverCamera, { color }]} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        {tab.label}
      </Text>
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
  },
  // Solid, with a thin line on top. Over a Peekaboo+ theme's moving picture it is a little see-through, so
  // the picture runs underneath.
  background: {
    ...StyleSheet.absoluteFill,
    backgroundColor: themeScene ? colors.bg + 'CC' : colors.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  slot: {
    flex: 1,
    height: TAB_BAR_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  cameraButton: {
    width: CAMERA_BUTTON,
    height: CAMERA_BUTTON,
    borderRadius: CAMERA_BUTTON / 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
  },
  // On the Camera page: the soft dark fade behind the icons and words (see FADE_COLORS at the top). Exactly as big
  // as the bar: it does not reach up over the camera.
  cameraFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  // A soft shadow around the white icons and words, so their edges stay sharp on a bright camera picture.
  shadowOverCamera: {
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 4,
  },
  badge: {
    position: 'absolute',
    top: -6,
    right: -12,
    minWidth: 18,
    minHeight: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.blue,
    // A thin ring in the bar's color keeps the pink number apart from a pink (chosen) icon.
    borderWidth: 2,
    borderColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
  dot: {
    position: 'absolute',
    top: -2,
    right: -5,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.blue,
    borderWidth: 2,
    borderColor: colors.bg,
  },
});
