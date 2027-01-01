import { JOURNAL_COLOURS } from '@/lib/journalLooks';

// The journal's own colours 📓 (the desk, the paper, the cards, the post windows) – the same in light and dark mode,
// because it is a drawing of a real notebook. The list itself is in lib/journalLooks.ts.
export const J = JOURNAL_COLOURS;

// The see-through colours used for shading.
export const shade = (alpha: number) => `rgba(0,0,0,${alpha})`;
export const shine = (alpha: number) => `rgba(255,255,255,${alpha})`;
// The warm brown shadow near the middle of the book.
export const fold = (alpha: number) => `rgba(58,42,20,${alpha})`;
