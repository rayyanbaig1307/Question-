import type { MemeMove } from '@/lib/memeStickers';
import { wave } from './useLoop';

// ---------------------------------------------------------------------------
// How the meme stickers (and the map icons in the shop) move. One clock runs from 0 to 1 over a sticker's round
// (useLoop); everything on the sticker is worked out from that one number, so its parts stay in step.
// ---------------------------------------------------------------------------

// How long one round takes for each kind of move, and how many times the move happens in it.
const ROUNDS: Record<MemeMove, { ms: number; times: number }> = {
  shake: { ms: 1800, times: 4 },
  bounce: { ms: 2100, times: 3 },
  zoom: { ms: 2600, times: 1 },
  spin: { ms: 1800, times: 1 },
  wobble: { ms: 2200, times: 2 },
  pulse: { ms: 1800, times: 2 },
  drop: { ms: 1900, times: 1 },
  step: { ms: 1800, times: 1 },
  slide: { ms: 2000, times: 1 },
  float: { ms: 2800, times: 1 },
  glow: { ms: 2400, times: 2 },
  tip: { ms: 2600, times: 1 },
  roll: { ms: 2800, times: 2 },
  flash: { ms: 2100, times: 3 },
};

export const roundMs = (move: MemeMove): number => ROUNDS[move].ms;
export const timesIn = (move: MemeMove): number => ROUNDS[move].times;

// Where a thing is at this moment of its move (`u` runs 0 → 1 once per move): sideways and up/down as a share of
// the sticker's size, turned in degrees, how big and how see-through.
export function moveAt(move: MemeMove, u: number): { x: number; y: number; turn: number; scale: number; opacity: number } {
  'worklet';
  const still = { x: 0, y: 0, turn: 0, scale: 1, opacity: 1 };
  switch (move) {
    case 'shake':
      return { ...still, x: 0.06 * Math.sin(u * Math.PI * 2), turn: 5 * Math.sin(u * Math.PI * 2) };
    case 'bounce':
      return { ...still, y: -0.14 * wave(u), turn: -4 + 8 * wave(u) };
    case 'zoom': {
      // The slow dramatic zoom: in, hold, and out again.
      const big = u < 0.15 ? 0 : u < 0.45 ? (u - 0.15) / 0.3 : u < 0.85 ? 1 : (1 - u) / 0.15;
      return { ...still, scale: 0.8 + 0.7 * big };
    }
    case 'spin':
      return { ...still, turn: 360 * u };
    case 'wobble':
      return { ...still, turn: -13 + 26 * wave(u) };
    case 'pulse':
    case 'glow':
      return { ...still, scale: 0.9 + 0.22 * wave(u) };
    case 'drop': {
      // Falls in from above, one small bounce, then stays.
      if (u < 0.22) return { ...still, y: -0.9 * (1 - u / 0.22), opacity: u / 0.22 };
      if (u < 0.38) return { ...still, y: -0.12 * Math.sin(((u - 0.22) / 0.16) * Math.PI) };
      return still;
    }
    case 'step':
      // Side to side in little steps, like a game character.
      return { ...still, x: 0.2 * (-1 + 2 * wave(Math.floor(u * 12) / 12)) };
    case 'slide':
      return { ...still, x: 0.2 * (-1 + 2 * wave(u)) };
    case 'float':
      return { ...still, y: 0.04 - 0.12 * wave(u) };
    case 'tip': {
      // A bin: a little lean back, over it goes, lies there, and stands up again.
      const turn = u < 0.18 ? 0 : u < 0.24 ? -10 * ((u - 0.18) / 0.06) : u < 0.36 ? -10 + 88 * ((u - 0.24) / 0.12) : u < 0.82 ? 78 : 78 * ((1 - u) / 0.18);
      return { ...still, turn };
    }
    case 'roll':
      return { ...still, x: 0.24 * (-1 + 2 * wave(u)), turn: 18 * (-1 + 2 * wave(u)) };
    case 'flash':
      return { ...still, opacity: u < 0.5 ? 1 : 0.25 };
    default:
      return still;
  }
}
