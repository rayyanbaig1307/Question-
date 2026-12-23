import { requireOptionalNativeModule } from 'expo';

// ---------------------------------------------------------------------------
// Which download of the app is on this phone.
//
// An update over the air changes what's inside the app, but not the download itself: its icon, its name on the
// home screen and the native parts it holds. So a few things need to know which download they are running in
// (lib/appIcons.ts: which icons it has; lib/updateNudge.ts: does it still have the old icon and name).
// ---------------------------------------------------------------------------

// The download's number as the phone tells it ("15", "18" …). null when it can't say (Expo Go, the web).
export function nativeBuild(): string | null {
  try {
    const build = requireOptionalNativeModule<{ nativeBuildVersion?: string | null }>('ExpoApplication')?.nativeBuildVersion;
    return build == null || build === '' ? null : String(build);
  } catch {
    return null;
  }
}

// For a short while (14–23 Dec 2026) the app was called Glimpse, with a white eye on black as its icon. Builds
// 16, 17 and 18 (App Store 1.2.1) are those downloads: they say Glimpse on the home screen, their normal icon is
// the eye, and the pink Peekaboo icon is an extra icon called "Peekaboo" inside them.
// Build 15 and older, and every build after 18, are Peekaboo downloads: the name Peekaboo and the pink icon.
export const FIRST_GLIMPSE_BUILD = 16;
export const LAST_GLIMPSE_BUILD = 18;

// True for a download from before the Glimpse ones. A phone that can't say its number counts as new (false).
export function isBuildBeforeGlimpse(build: string | null | undefined): boolean {
  const number = Number(build);
  return Number.isFinite(number) && number > 0 && number < FIRST_GLIMPSE_BUILD;
}

// True for one of the Glimpse downloads (16–18). A phone that can't say its number is not one.
export function isGlimpseBuild(build: string | null | undefined): boolean {
  const number = Number(build);
  return Number.isFinite(number) && number >= FIRST_GLIMPSE_BUILD && number <= LAST_GLIMPSE_BUILD;
}
