import AsyncStorage from '@react-native-async-storage/async-storage';

import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Your birthday (date of birth): only you see the date (friends only see a 🎂 on the day, and only if you turn on
// "Let friends know when it's my birthday" – lib/birthdays.ts). Hit ups, the public chat and the friend map go by
// it: some things are only for people 18 and over, and under-18s get extra protection.
// If you typed it wrong when you signed up, you can change it in Settings → Birthday (the owner, 1 Dec 2026). The
// server keeps a note of every change (the old and the new date).
// ---------------------------------------------------------------------------

// Your saved birthday ('YYYY-MM-DD'), or null if you haven't added it.
export async function fetchMyBirthday(me: string): Promise<string | null> {
  const { data, error } = await supabase.from('age_checks').select('birthday').eq('user_id', me).maybeSingle();
  if (error) throw error;
  return data?.birthday ?? null;
}

// We ask for your birthday once when you open Peekaboo (you can also add it in Settings).
const birthdayAskedKey = (me: string) => `peekaboo-birthday-asked:${me}`;

export async function wasAskedForBirthday(me: string): Promise<boolean> {
  return (await AsyncStorage.getItem(birthdayAskedKey(me)).catch(() => null)) === 'yes';
}

export function markAskedForBirthday(me: string) {
  AsyncStorage.setItem(birthdayAskedKey(me), 'yes').catch(() => {});
}

// Saves your birthday for the first time.
export async function setBirthday(day: string): Promise<void> {
  const { error } = await supabase.rpc('set_birthday', { day });
  if (error) throw error;
}

// The server has no "change" yet (the function isn't there: PGRST202 or 42883, HTTP 404), or the owner switched it
// off by taking away access (42501 – the emergency off switch at the top of the migration).
const NOT_THERE = new Set(['PGRST202', '42883', '42501']);

// Changes your saved date of birth ('YYYY-MM-DD'). Gives back whether you now count as 18 or over.
// `me`: the account the screen belongs to (a phone that just switched accounts changes nothing).
export async function changeBirthday(me: string, day: string): Promise<{ adult: boolean }> {
  const { data, error, status } = await supabase.rpc('change_birthday', { day, expected_user_id: me });
  if (error) {
    if (status === 404 || NOT_THERE.has(error.code ?? '')) {
      throw new Error("Changing your date of birth isn't possible right now. Please try again later.");
    }
    throw error;
  }
  return { adult: (data as { adult?: unknown } | null)?.adult === true };
}
