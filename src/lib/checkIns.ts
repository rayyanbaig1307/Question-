import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';

import { PHOTO_WIDTH, resizePhoto } from './media';
import { spotChoices, type PlaceParts, type Spot } from './placeNames';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Check-ins 📍 (supabase/migrations/20270113000000_check_ins.sql): a photo with a spot ("What are you up to?").
// Friends see it for 24 hours – in the Check-ins list, and on the map if you're on the map.
//
// The server decides everything that matters: who sees it, how exact its spot on the map is (rough area for
// under-18s, for "Just the area" and for anyone on rough area), whether a place name may show, the 10 a day, and
// when it's over. The app only sends where the phone is and what you picked.
//
// The phone's location is only read at the moment you check in (while the app is open). Nothing is ever tracked in
// the background, and "My map" only knows the cities of your own check-ins.
// ---------------------------------------------------------------------------

export const CHECK_IN_REACTIONS = ['❤️', '😂', '🔥', '😮', '😢', '👍'] as const;
export const CHECK_INS_A_DAY = 10;

export type CheckInAudience = 'friends' | 'close_friends';

export type CheckIn = {
  id: string;
  user_id: string;
  photo_path: string;
  place_name: string | null;
  area_name: string;
  // No spot: its owner is hidden from the map (or was when they posted it) – it's in the list only.
  latitude: number | null;
  longitude: number | null;
  rough: boolean;
  // Only told for your own.
  audience: CheckInAudience | null;
  created_at: string;
  expires_at: string;
  mine: boolean;
  username: string | null;
  display_name: string | null;
  avatar_path: string | null;
  my_reaction: string | null;
  // Who reacted – only told to the person who posted it.
  reactions: { user_id: string; emoji: string; name: string | null }[] | null;
};

export type RankingRow = {
  user_id: string;
  check_ins: number;
  place: number;
  me: boolean;
  username: string | null;
  display_name: string | null;
  avatar_path: string | null;
};

export type MapStats = { week: number; places: number; cities: string[]; rank: number | null; ranked: number; leftToday: number };

// The answers that mean "this server has no check-ins": the function isn't there yet (PGRST202 or 42883), or the
// owner switched it off by taking away access (42501 – the emergency off switch at the top of the migration).
const NO_CHECK_INS = new Set(['PGRST202', '42883', '42501']);
const notThere = (error: unknown) => NO_CHECK_INS.has((error as { code?: string } | null)?.code ?? '');

// Every check-in you may see right now, newest first. Null = the server doesn't have check-ins.
export async function fetchCheckIns(): Promise<CheckIn[] | null> {
  const { data, error } = await supabase.rpc('check_ins_feed');
  if (error) {
    if (notThere(error)) return null;
    throw error;
  }
  return (data ?? []) as CheckIn[];
}

export async function fetchRanking(): Promise<RankingRow[]> {
  const { data, error } = await supabase.rpc('check_in_ranking');
  if (error) throw error;
  return (data ?? []) as RankingRow[];
}

// Null = the server doesn't have My map.
export async function fetchMapStats(): Promise<MapStats | null> {
  const { data, error } = await supabase.rpc('my_map_stats');
  if (error) {
    if (notThere(error)) return null;
    throw error;
  }
  const s = (data ?? {}) as Partial<Omit<MapStats, 'leftToday'>> & { left_today?: number };
  return {
    week: s.week ?? 0,
    places: s.places ?? 0,
    cities: s.cities ?? [],
    rank: s.rank ?? null,
    ranked: s.ranked ?? 0,
    leftToday: s.left_today ?? CHECK_INS_A_DAY,
  };
}

export async function clearMyPlaces(me: string): Promise<void> {
  const { error } = await supabase.rpc('clear_my_places', { expected_user_id: me });
  if (error) throw error;
}

export async function deleteCheckIn(me: string, id: string): Promise<void> {
  const { error } = await supabase.rpc('delete_check_in', { check_in: id, expected_user_id: me });
  if (error) throw error;
}

// `emoji` null takes your reaction back.
export async function reactToCheckIn(me: string, id: string, emoji: string | null): Promise<void> {
  const { error } = await supabase.rpc('react_to_check_in', { check_in: id, reaction: emoji, expected_user_id: me });
  if (error) throw error;
}

export async function reportCheckIn(me: string, id: string, reason: string, details: string | null): Promise<void> {
  const { error } = await supabase.rpc('report_check_in', { check_in: id, reason, details, expected_user_id: me });
  if (error) throw error;
}

// Links to check-in photos (their own private store). Only you and the people who may see a check-in get one.
export async function checkInPhotoUrls(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data, error } = await supabase.storage.from('check-ins').createSignedUrls(paths, 60 * 60);
  if (error) throw error;
  const urls: Record<string, string> = {};
  for (const item of data ?? []) if (item.path && item.signedUrl) urls[item.path] = item.signedUrl;
  return urls;
}

// ---- Where you are, and the spots to pick from --------------------------------------------------------------------

export type Here = { latitude: number; longitude: number; choices: Spot[] };

// Where the phone is right now, and the spots a check-in can pick from there. Asks for the phone's location
// permission if it wasn't answered yet. Null: no permission.
// `adult` false (under 18, or no birthday saved): only areas are offered, never a place name.
// `ask` false: never shows the phone's pop-up – 'ask-first' comes back if the phone hasn't been asked yet (the
// screen then says what the location is for, and asks on a tap).
export async function findHere(adult: boolean, ask = true): Promise<Here | 'ask-first' | null> {
  let permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted && permission.canAskAgain !== false) {
    if (!ask && permission.status === 'undetermined') return 'ask-first';
    permission = await Location.requestForegroundPermissionsAsync();
  }
  if (!permission.granted) return null;
  const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  const { latitude, longitude } = position.coords;
  let place: PlaceParts | null = null;
  try {
    [place] = (await Location.reverseGeocodeAsync({ latitude, longitude })) as PlaceParts[];
  } catch {
    // No place lookup right now: nothing to pick from (the screen says so).
  }
  return { latitude, longitude, choices: spotChoices(place ?? null, adult) };
}

// The check-in being made: where the phone was, and the spot you picked. Kept here while you go from the camera
// through the editor to "Post" (three screens). Never saved on the phone.
export type CheckInDraft = { here: Here; spot: Spot };
let draft: CheckInDraft | null = null;
const draftListeners = new Set<() => void>();
export function getCheckInDraft(): CheckInDraft | null {
  return draft;
}
export function setCheckInDraft(next: CheckInDraft | null): void {
  draft = next;
  draftListeners.forEach((listener) => listener());
}
export function useCheckInDraft(): CheckInDraft | null {
  const [, redraw] = useState(0);
  useEffect(() => {
    const listener = () => redraw((n) => n + 1);
    draftListeners.add(listener);
    return () => {
      draftListeners.delete(listener);
    };
  }, []);
  return draft;
}

// ---- Posting -------------------------------------------------------------------------------------------------------

// What a post needs once the photo is made. `id` and `photoPath` are chosen once, so "Try again" after a lost
// answer can never post twice (the server gives the same check-in back for the same id).
export type CheckInSend = { id: string; photoPath: string; uri: string; uploaded: boolean };
export function newCheckInSend(me: string, uri: string): CheckInSend {
  return { id: randomUUID(), photoPath: `${me}/${randomUUID()}.jpg`, uri, uploaded: false };
}

// Shrinks and uploads the photo (once), then posts the check-in. Gives back what the server saved.
// `onMap` false (you're hidden from the map): where the phone is isn't sent at all – only the names you picked.
export async function postCheckIn(me: string, send: CheckInSend, picked: CheckInDraft, audience: CheckInAudience, onMap: boolean): Promise<CheckIn> {
  if (!send.uploaded) {
    const small = await resizePhoto(send.uri, PHOTO_WIDTH);
    const bytes = await new File(small).arrayBuffer();
    const { error } = await supabase.storage.from('check-ins').upload(send.photoPath, bytes, { contentType: 'image/jpeg' });
    // "Already there": an earlier try uploaded it and only the answer got lost.
    if (error && !/exists|duplicate/i.test(String((error as { message?: unknown }).message ?? ''))) throw error;
    send.uploaded = true;
  }
  const { data, error } = await supabase.rpc('post_check_in', {
    check_in: send.id,
    photo: send.photoPath,
    spot_place: picked.spot.place,
    spot_area: picked.spot.area,
    spot_city: picked.spot.city,
    lat: onMap ? picked.here.latitude : null,
    lng: onMap ? picked.here.longitude : null,
    shared_with: audience,
    expected_user_id: me,
  });
  if (error) throw error;
  noteCheckInsChanged();
  return data as CheckIn;
}

// ---- For the screens -----------------------------------------------------------------------------------------------

// Screens that show check-ins load them again when one was posted, deleted or reacted to on this phone.
const changeListeners = new Set<() => void>();
export function noteCheckInsChanged(): void {
  changeListeners.forEach((listener) => listener());
}

// The check-ins you may see. `list`: undefined while it loads, null when the server doesn't have check-ins (the
// app then hides everything about them).
export function useCheckIns(me: string | null): { list: CheckIn[] | null | undefined; available: boolean; reload: () => void } {
  const [list, setList] = useState<CheckIn[] | null | undefined>(undefined);
  const reload = useCallback(() => {
    if (!me) return;
    fetchCheckIns()
      .then(setList)
      // No signal: keep what's on screen.
      .catch(() => setList((current) => current));
  }, [me]);
  useEffect(() => {
    reload();
    changeListeners.add(reload);
    return () => {
      changeListeners.delete(reload);
    };
  }, [reload]);
  return { list, available: Array.isArray(list), reload };
}

// "23h left", "45m left", "ending".
export function timeLeft(expiresAt: string, now = Date.now()): string {
  const minutes = Math.floor((new Date(expiresAt).getTime() - now) / 60000);
  if (minutes < 1) return 'ending';
  if (minutes < 60) return `${minutes}m left`;
  return `${Math.floor(minutes / 60)}h left`;
}
