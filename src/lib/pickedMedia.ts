import type { Capture } from './media';
import { checkPickedVideo, maxVideoSeconds } from './videoLimits';

// ---------------------------------------------------------------------------
// Picking several photos (and videos) at once from the phone's Photos, in a chat or a group chat.
//
// One picked: it opens in the editor, as before. Two or more: they all go straight to the chat as normal photos
// (they stay in the chat – they're not view-once peeks), in the order you picked them.
// ---------------------------------------------------------------------------

// The most you can pick in one go.
export const PICK_AT_ONCE = 10;

// What the phone's picker gives back for each one.
export type Picked = { uri: string; type?: string | null; duration?: number | null; fileSize?: number | null };

// Sorts what was picked into what can be sent and how many videos can't (too long or too big).
// `tooBig`: a second look at a video's real size on the phone (the picker doesn't always know it).
export function sortPicked(
  assets: Picked[],
  plus: boolean,
  tooBig: (uri: string) => boolean = () => false,
): { ready: Capture[]; leftOut: number } {
  const ready: Capture[] = [];
  let leftOut = 0;
  for (const asset of assets.slice(0, PICK_AT_ONCE)) {
    if (asset.type !== 'video') {
      ready.push({ kind: 'photo', uri: asset.uri });
    } else if (checkPickedVideo(asset.duration, asset.fileSize, plus) === 'ok' && !tooBig(asset.uri)) {
      ready.push({ kind: 'video', uri: asset.uri, overlayUri: null });
    } else {
      leftOut += 1;
    }
  }
  return { ready, leftOut };
}

// "3 photos", "1 video", "2 photos and 1 video".
export function pickedWords(captures: Capture[]): string {
  const photos = captures.filter((capture) => capture.kind === 'photo').length;
  const videos = captures.length - photos;
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (videos === 0) return count(photos, 'photo');
  if (photos === 0) return count(videos, 'video');
  return `${count(photos, 'photo')} and ${count(videos, 'video')}`;
}

// Why some videos aren't going.
export function leftOutWords(leftOut: number, plus: boolean): string {
  if (leftOut <= 0) return '';
  const which = leftOut === 1 ? '1 video is left out' : `${leftOut} videos are left out`;
  return `${which}: videos can be up to ${maxVideoSeconds(plus)} seconds and 30 MB.`;
}
