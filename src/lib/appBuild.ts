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

// The first download called Glimpse, with the eye icon (14 Dec 2026). Build 15 and older (App Store 1.2.0 and
// before) are still called Peekaboo on the home screen, have the pink icon, and have no extra icon "Peekaboo".
export const FIRST_GLIMPSE_BUILD = 16;

// True for a download from before the rename. A phone that can't say its number counts as new (false).
export function isBuildBeforeGlimpse(build: string | null | undefined): boolean {
  const number = Number(build);
  return Number.isFinite(number) && number > 0 && number < FIRST_GLIMPSE_BUILD;
}
