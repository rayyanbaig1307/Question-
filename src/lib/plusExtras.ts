import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Peekaboo+ ⭐ extras: ⏰ drop rewind and the 🕵️ Guess Who hint. (🙈 Peek-a-Save brought back broken dare streaks;
// it went with dares in Dec 2026. The server still counts `saves_left`.)
// The server checks everything (Plus, the 24 hours, the monthly / weekly allowance): see
// supabase/migrations/20261218000000_plus_extras.sql. Until that migration is in, every call here fails, and
// the screens simply hide these buttons.
// ---------------------------------------------------------------------------

// How many drop rewinds you have left (and Peek-a-Saves, which nothing uses now), and when they come back.
export type PlusAllowances = {
  // What the server says about your Plus (it checks this itself).
  plus: boolean;
  savesLeft: number;
  saveResetsAt: string;
  rewindsLeft: number;
  rewindResetsAt: string;
};

export async function fetchPlusAllowances(): Promise<PlusAllowances> {
  const { data, error } = await supabase.rpc('plus_allowances');
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as
    | { plus: boolean; saves_left: number; save_resets_at: string; rewinds_left: number; rewind_resets_at: string }
    | undefined;
  if (!row) throw new Error('Please log in again');
  return {
    plus: row.plus,
    savesLeft: row.saves_left,
    saveResetsAt: row.save_resets_at,
    rewindsLeft: row.rewinds_left,
    rewindResetsAt: row.rewind_resets_at,
  };
}

// "1 Dec" – when your next rewind arrives.
export function shortDate(iso: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const date = new Date(iso);
  // The reset moments are midnight UTC, so read the UTC day – local time would show the day before west of London.
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]}`;
}


// ---------------------------------------------------------------------------
// 🕵️ Guess Who hints
// ---------------------------------------------------------------------------

// The hints you already got (post id → hint), or null when the server doesn't have hints yet.
export async function fetchMysteryHints(): Promise<Map<string, string> | null> {
  try {
    const { data, error } = await supabase.from('mystery_hints').select('post_id, hint');
    if (error) return null;
    return new Map(((data ?? []) as { post_id: string; hint: string }[]).map((row) => [row.post_id, row.hint]));
  } catch {
    return null;
  }
}

// Get your one hint for a Guess Who post (asking again gives the same one).
export async function getMysteryHint(postId: string): Promise<string> {
  const { data, error } = await supabase.rpc('mystery_hint', { post: postId });
  if (error) throw error;
  return data as string;
}
