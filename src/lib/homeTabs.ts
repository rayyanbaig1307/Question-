// ---------------------------------------------------------------------------
// The five pages of the home screen, in the order of the bar at the bottom:
//   Home · Plans · (the round camera button) · Chat · Me
// The page numbers live here and nowhere else. This file has no imports, so anything can use it.
// ---------------------------------------------------------------------------

export const HOME = 0;
// The second page is Plans since 18 Dec 2026 (the owner): "I'm down", today's plans, the small map, and everything
// the Friends page had, at the bottom.
export const PLANS = 1;
// The old name for the same page. Kept so older code and old links keep working.
export const FRIENDS = PLANS;
export const CAMERA = 2;
export const CHAT = 3;
export const ME = 4;

// The page the app opens on: Home (stories and posts), not the camera (the owner, 7 Nov). The camera only
// switches on once you go to it.
export const START_PAGE = HOME;

// The names other screens use to send you back to a page:
// router.dismissTo({ pathname: '/', params: { page: 'chat' } }).
// 'friends' is the old name of the Plans page and still opens it.
export type HomeTabName = 'home' | 'plans' | 'friends' | 'camera' | 'chat' | 'me';

// The page number for a name ('chat' → 3, 'plans' and the old 'friends' → 1). Anything else gives null.
export function tabFromName(name: unknown): number | null {
  if (typeof name !== 'string') return null;
  switch (name.trim().toLowerCase()) {
    case 'home':
      return HOME;
    case 'plans':
    case 'friends':
      return PLANS;
    case 'camera':
      return CAMERA;
    case 'chat':
      return CHAT;
    case 'me':
      return ME;
    default:
      return null;
  }
}
