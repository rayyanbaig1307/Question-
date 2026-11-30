import type { GlobeProps } from './GlobeView';

export type { GlobePerson, GlobeProps, GlobeSpot } from './GlobeView';

// The 3D globe is for the phone app. (The web page has no friend map.)
export const GLOBE_AVAILABLE = false;

export function Globe(_props: GlobeProps) {
  return null;
}
