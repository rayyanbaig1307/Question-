import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

// ---------------------------------------------------------------------------
// App icons 📱 (Glimpse+): pick a different picture for Glimpse on your home screen.
//
// The icons themselves are built into the app (scripts/make-plus-icons.py makes them, app.json lists them
// for plugins/with-ios-app-icons.js). Changing them needs a new app build, not just an update.
//
// iPhone only for now. Expo Go, older downloads and Android don't have the native part, so the App icon
// screen just says it isn't available there.
// ---------------------------------------------------------------------------

// Asking first, because the library crashes if it's loaded without its native part.
const AltIcons: typeof import('expo-alternate-app-icons') | null =
  Platform.OS === 'ios' && requireOptionalNativeModule('ExpoAlternateAppIcons')
    ? // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('expo-alternate-app-icons')
    : null;

// True when this phone can change Glimpse's icon.
export const CAN_CHANGE_APP_ICON = (() => {
  try {
    return !!AltIcons?.supportsAlternateIcons;
  } catch {
    return false;
  }
})();

export type AppIconKey =
  | 'classic' | 'peekaboo' | 'dark-gold' | 'midnight' | 'mint' | 'sunny' | 'clean-white' | 'all-black' | 'cherry'
  | 'fx-sunset' | 'fx-aurora' | 'fx-holo' | 'fx-neon' | 'fx-ocean' | 'fx-glitter-gold' | 'fx-candy' | 'fx-galaxy';

export type AppIcon = {
  key: AppIconKey;
  // The name the iPhone knows it by (the same names as in app.json). Classic is the normal icon: null.
  name: string | null;
  label: string;
  // Free for everyone (only Classic) or Glimpse+.
  plus: boolean;
  // A small picture for the App icon screen.
  preview: number;
};

// App builds before the rename to Glimpse (build 15 and older, version 1.2.0) still have the pink icon as their
// normal one, and have no extra icon called "Peekaboo" – asking the iPhone for it fails with "Resource temporarily
// unavailable". An update can't change which icons a build holds, so on those builds the list is as it was:
// Classic shows the pink picture and there is no separate Peekaboo choice.
const FIRST_GLIMPSE_BUILD = 16;
export function isBuildBeforeGlimpse(build: string | null | undefined): boolean {
  const number = Number(build);
  return Number.isFinite(number) && number > 0 && number < FIRST_GLIMPSE_BUILD;
}
const BEFORE_GLIMPSE = (() => {
  try {
    return isBuildBeforeGlimpse(requireOptionalNativeModule<{ nativeBuildVersion?: string | null }>('ExpoApplication')?.nativeBuildVersion);
  } catch {
    return false;
  }
})();

// The icons this build really has.
export function iconsFor(all: AppIcon[], beforeGlimpse: boolean): AppIcon[] {
  if (!beforeGlimpse) return all;
  const pink = all.find((icon) => icon.key === 'peekaboo');
  return all
    .filter((icon) => icon.key !== 'peekaboo')
    .map((icon) => (icon.key === 'classic' && pink ? { ...icon, preview: pink.preview } : icon));
}

const ALL_ICONS: AppIcon[] = [
  { key: 'classic', name: null, label: 'Classic', plus: false, preview: require('../../assets/icons/preview/classic.png') },
  // The old pink Peekaboo icon, free for everyone who liked it (from the rename to Glimpse, Dec 2026).
  { key: 'peekaboo', name: 'Peekaboo', label: 'Peekaboo', plus: false, preview: require('../../assets/icons/preview/peekaboo.png') },
  { key: 'dark-gold', name: 'DarkGold', label: 'Dark Gold', plus: true, preview: require('../../assets/icons/preview/dark-gold.png') },
  { key: 'midnight', name: 'Midnight', label: 'Midnight', plus: true, preview: require('../../assets/icons/preview/midnight.png') },
  { key: 'mint', name: 'Mint', label: 'Mint', plus: true, preview: require('../../assets/icons/preview/mint.png') },
  { key: 'sunny', name: 'Sunny', label: 'Sunny', plus: true, preview: require('../../assets/icons/preview/sunny.png') },
  { key: 'clean-white', name: 'CleanWhite', label: 'Clean White', plus: true, preview: require('../../assets/icons/preview/clean-white.png') },
  { key: 'all-black', name: 'AllBlack', label: 'All Black', plus: true, preview: require('../../assets/icons/preview/all-black.png') },
  { key: 'cherry', name: 'Cherry', label: 'Cherry', plus: true, preview: require('../../assets/icons/preview/cherry.png') },
  { key: 'fx-sunset', name: 'FxSunset', label: 'Sunset Fade', plus: true, preview: require('../../assets/icons/preview/fx-sunset.png') },
  { key: 'fx-aurora', name: 'FxAurora', label: 'Aurora', plus: true, preview: require('../../assets/icons/preview/fx-aurora.png') },
  { key: 'fx-holo', name: 'FxHolo', label: 'Holographic', plus: true, preview: require('../../assets/icons/preview/fx-holo.png') },
  { key: 'fx-neon', name: 'FxNeon', label: 'Neon', plus: true, preview: require('../../assets/icons/preview/fx-neon.png') },
  { key: 'fx-ocean', name: 'FxOcean', label: 'Ocean Fade', plus: true, preview: require('../../assets/icons/preview/fx-ocean.png') },
  { key: 'fx-glitter-gold', name: 'FxGlitterGold', label: 'Glitter Gold', plus: true, preview: require('../../assets/icons/preview/fx-glitter-gold.png') },
  { key: 'fx-candy', name: 'FxCandy', label: 'Candy Stripe', plus: true, preview: require('../../assets/icons/preview/fx-candy.png') },
  { key: 'fx-galaxy', name: 'FxGalaxy', label: 'Galaxy', plus: true, preview: require('../../assets/icons/preview/fx-galaxy.png') },
];

export const APP_ICONS: AppIcon[] = iconsFor(ALL_ICONS, BEFORE_GLIMPSE);

// The icon on the home screen right now (Classic when it can't be changed, or when the phone says an icon
// we don't know).
export function currentAppIcon(): AppIconKey {
  if (!AltIcons || !CAN_CHANGE_APP_ICON) return 'classic';
  try {
    const name = AltIcons.getAppIconName();
    return APP_ICONS.find((icon) => icon.name === name)?.key ?? 'classic';
  } catch {
    return 'classic';
  }
}

// The iPhone sometimes answers "Resource temporarily unavailable" when it is still busy with the icon (its own
// "You have changed the icon" message is still going away, or the app was only just opened). Asking again a moment
// later can work, so that one answer is tried again a few times before giving up.
//
// If it keeps saying it, the iPhone's own icon changer is stuck for Glimpse (17 Dec 2026, the owner: "None of the
// app icons work"). Since iOS 26.1, one refused change – like asking an older build for an icon it didn't have – can
// make the iPhone refuse EVERY icon until it is restarted (Apple's developer forums, threads 809474 and 812125).
// The icons are in the app: Apple lists all 16 inside builds 16 and 18. Nothing in the app can un-stick it, so the
// message tells people the one thing that does: turn the iPhone off and on.
export const ICON_BUSY_TRIES = 3;
export const ICON_BUSY_WAIT_MS = 1200;
export function iconIsBusy(error: unknown): boolean {
  return /temporarily unavailable/i.test(String((error as { message?: unknown } | null)?.message ?? error ?? ''));
}
export const ICON_STILL_BUSY =
  "Your iPhone isn't letting Glimpse change its icon right now. Turn your iPhone off and on again, then pick the icon once more.";

// Changes the home-screen icon. The iPhone shows its own little "You have changed the icon" message.
// Throws if it can't be done here, or if the phone said no.
export async function setAppIcon(
  key: AppIconKey,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  const icon = APP_ICONS.find((item) => item.key === key);
  if (!icon) throw new Error("That icon doesn't exist.");
  if (!AltIcons || !CAN_CHANGE_APP_ICON) throw new Error('Changing the app icon needs the newest Glimpse on an iPhone.');
  for (let attempt = 1; ; attempt++) {
    try {
      await AltIcons.setAlternateAppIcon(icon.name);
      return;
    } catch (error) {
      if (!iconIsBusy(error)) throw error;
      if (attempt >= ICON_BUSY_TRIES) throw new Error(ICON_STILL_BUSY);
      await wait(ICON_BUSY_WAIT_MS);
    }
  }
}
