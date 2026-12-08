// ---------------------------------------------------------------------------
// The five pages of the home screen, in the order of the bar at the bottom:
//   Home · Friends · (the round camera button) · Chat · Me
// The page numbers live here and nowhere else. This file has no imports, so anything can use it.
// ---------------------------------------------------------------------------

export const HOME = 0;
export const FRIENDS = 1;
export const CAMERA = 2;
export const CHAT = 3;
export const ME = 4;

// The page the app opens on: Home (stories and posts), not the camera (the owner, 7 Nov). The camera only
// switches on once you go to it.
export const START_PAGE = HOME;

// The names other screens use to send you back to a page:
// router.dismissTo({ pathname: '/', params: { page: 'chat' } }).
export type HomeTabName = 'home' | 'friends' | 'camera' | 'chat' | 'me';

// The page number for a name ('chat' → 3). Anything that isn't one of the five names gives null.
export function tabFromName(name: unknown): number | null {
  if (typeof name !== 'string') return null;
  switch (name.trim().toLowerCase()) {
    case 'home':
      return HOME;
    case 'friends':
      return FRIENDS;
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
