import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';

import { isGlimpseBuild, nativeBuild } from './appBuild';
import { updateChannel } from './lensDiagnostics';

// ---------------------------------------------------------------------------
// "Update the app" 👀 for people still on a Glimpse download (the owner, 23 Dec 2026: "we're switching everything
// back to Peekaboo").
//
// The icon and the name under it are part of the App Store download. An update over the air can't change them.
// So everyone on a Glimpse download (builds 16–18, App Store 1.2.1) keeps the eye icon and the name Glimpse on
// their home screen until their iPhone installs the next version – which can take days by itself, and never
// happens with automatic updates switched off. Inside the app everything already says Peekaboo again.
// The card at the top of Home (components/home/UpdateCard.tsx) tells them, with a button that opens Peekaboo in
// the App Store.
//
// It stays OFF until the Peekaboo download is really in the App Store: before that the button would open a page
// with nothing to update. Set PEEKABOO_DOWNLOAD_IN_STORE to true (and publish) the day Apple approves it.
//
// iPhone only: there is no newer Android download to send anyone to.
//
// Good to know (Apple's own forum answers, read 17 Dec 2026):
// - After updating, the iPhone can keep drawing the OLD icon on notifications (and sometimes on the home screen)
//   until it is turned off and on again. Apple calls this "known behavior"; an app can't refresh it.
// - Right after a new version comes out, the App Store page can say "Open" instead of "Update" for a while. Pulling
//   down on the App Store's own list of updates fixes that. No link avoids it.
// ---------------------------------------------------------------------------

// True when this phone's download still has the Glimpse icon and name, and the App Store is where its next one comes
// from. `channel`: the update channel the download listens on (App Store downloads: 'production'). A test download
// from TestFlight ('testing', 'preview') gets its updates in TestFlight, so it is never sent to the App Store.
// A download that can't say its channel counts as an App Store one.
export function needsStoreUpdate(os: string, build: string | null | undefined, channel?: string | null): boolean {
  if (os !== 'ios' || !isGlimpseBuild(build)) return false;
  return channel == null || channel === 'production';
}

// Is the Peekaboo download (the build after 18) live in the App Store yet? Not yet.
export const PEEKABOO_DOWNLOAD_IN_STORE = false;

export const NEEDS_STORE_UPDATE = (() => {
  try {
    return PEEKABOO_DOWNLOAD_IN_STORE && needsStoreUpdate(Platform.OS, nativeBuild(), updateChannel());
  } catch {
    return false;
  }
})();

// Two ways to open the app's page: first the App Store app's own link (it opens straight on the page with the
// Update button), then the normal web link in case the first one can't be opened.
export function storeLinks(appStoreLink: string): string[] {
  const direct = appStoreLink.replace(/^https:\/\//, 'itms-apps://');
  return direct === appStoreLink ? [appStoreLink] : [direct, appStoreLink];
}

// Opens Peekaboo in the App Store. Throws when no link could be opened.
export async function openStore(
  appStoreLink: string,
  open: (url: string) => Promise<unknown> = (url) => Linking.openURL(url),
): Promise<void> {
  let problem: unknown = null;
  for (const link of storeLinks(appStoreLink)) {
    try {
      await open(link);
      return;
    } catch (error) {
      problem = error;
    }
  }
  throw problem ?? new Error('Could not open the App Store.');
}

// "Not now" puts the card away on this phone for a few days, then it comes back (the icon is still the Glimpse one).
export const UPDATE_CARD_REST_MS = 3 * 24 * 60 * 60 * 1000;
const REST_KEY = 'peekaboo-update-card-rest-until';

// `saved`: what the phone remembers (the time the rest ends, as a number in text).
export function updateCardResting(saved: string | null | undefined, now: number): boolean {
  const until = Number(saved);
  // A time further ahead than one rest means the phone's clock was wrong when it was saved: don't hide the card
  // for years because of it.
  return !!saved && Number.isFinite(until) && until > now && until <= now + UPDATE_CARD_REST_MS;
}

// Is the card put away right now? (If the phone can't say, it isn't.)
export async function updateCardHidden(now: number = Date.now()): Promise<boolean> {
  try {
    return updateCardResting(await AsyncStorage.getItem(REST_KEY), now);
  } catch {
    return false;
  }
}

export async function restUpdateCard(now: number = Date.now()): Promise<void> {
  try {
    await AsyncStorage.setItem(REST_KEY, String(now + UPDATE_CARD_REST_MS));
  } catch {
    // Not saved: the card just comes back the next time Home opens.
  }
}
