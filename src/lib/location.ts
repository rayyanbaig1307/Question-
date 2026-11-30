import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { updateMyProfile } from './profiles';
import { supabase } from './supabase';
import type { Profile } from './types';

export type FriendLocation = {
  user_id: string;
  latitude: number;
  longitude: number;
  updated_at: string;
  // This spot is the middle of their rough area (about 2 km wide), not where they really are: the map draws a soft
  // blob there instead of a dot. (Missing on a server that doesn't have rough areas yet.)
  rough?: boolean;
  profile: Profile | null;
};

// Everyone on your map: friends who are sharing, plus you while you share.
// (The privacy rules in the database only ever return those.)
export async function fetchMapLocations(): Promise<FriendLocation[]> {
  const { data, error } = await supabase
    .from('locations')
    .select('*, profile:profiles!locations_user_id_fkey(*)')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as FriendLocation[];
}

// Saves where you are right now (only works while location sharing is on).
export async function shareMyLocationNow(me: string, stillSharing: () => boolean = () => true): Promise<{ latitude: number; longitude: number } | null> {
  if (!stillSharing()) return null;
  const permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted || !stillSharing()) return null;
  const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  if (!stillSharing()) return null;
  const spot = { latitude: position.coords.latitude, longitude: position.coords.longitude };
  const { error } = await supabase
    .from('locations')
    .upsert({ user_id: me, ...spot, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw error;
  return spot;
}

// Turns location sharing on (asks for permission first) or off (= hidden).
// Returns the new profile, or null if the phone's location permission was refused.
// A superseded request also returns null: its screen should ignore that old response.
const locationChanges = new Map<string, { version: number; pending: number; writes: Promise<void> }>();

export async function setLocationSharing(me: string, share: boolean): Promise<Profile | null> {
  let changes = locationChanges.get(me);
  if (!changes) {
    changes = { version: 0, pending: 0, writes: Promise.resolve() };
    locationChanges.set(me, changes);
  }
  const current = changes;
  current.pending++;
  const version = ++current.version;
  const latest = () => current.version === version;
  try {
    if (share) {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted || !latest()) return null;
    }
    // Profile saves stay in order. Hiding never waits for a slow GPS lookup.
    const saved = current.writes.then(async () => {
      if (!latest()) return null;
      return updateMyProfile(me, { location_sharing: share });
    });
    current.writes = saved.then(() => {}, () => {});
    const profile = await saved;
    if (!profile || !latest()) return null;
    if (share) {
      // The preference is already saved. A failed GPS lookup must not leave the screen saying "hidden".
      await shareMyLocationNow(me, latest).catch((error) => console.warn('Could not refresh your location', error));
    }
    return latest() ? profile : null;
  } finally {
    current.pending--;
    if (current.pending === 0 && locationChanges.get(me) === current) locationChanges.delete(me);
  }
}

const REFRESH_EVERY_MS = 5 * 60 * 1000;

// While sharing is on: update your spot when the app opens, and every few minutes while it's open.
export function useShareLocationWhileOpen(me: string | null, sharing: boolean) {
  useEffect(() => {
    if (!me || !sharing) return;
    let active = true;
    let lastSent = 0;
    const send = () => {
      if (Date.now() - lastSent < REFRESH_EVERY_MS) return;
      lastSent = Date.now();
      shareMyLocationNow(me, () => active).catch((error) => console.warn('Could not share location', error));
    };
    send();
    const timer = setInterval(send, REFRESH_EVERY_MS);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') send();
    });
    return () => {
      active = false;
      clearInterval(timer);
      appState.remove();
    };
  }, [me, sharing]);
}

// ---------------------------------------------------------------------------
// Rough area 🌫️ (supabase/migrations/20270112000000_world_map.sql): "Show my exact spot" or "Only my rough area".
// The SERVER makes a spot rough before it is saved – the app only says which one you want. Under-18s are always on
// rough area and can't change it.
// ---------------------------------------------------------------------------
export type LocationSettings = { roughArea: boolean; canChoose: boolean };

// The answers that mean "this server has no rough areas": the function isn't there yet (PGRST202 or 42883), or the
// owner switched it off by taking away access (42501 – the emergency off switch at the top of the migration).
const NO_ROUGH_AREAS = new Set(['PGRST202', '42883', '42501']);

// Your choice. Null = the server doesn't have it (the app then hides the choice).
export async function fetchLocationSettings(): Promise<LocationSettings | null> {
  const { data, error } = await supabase.rpc('my_location_settings');
  if (error) {
    if (NO_ROUGH_AREAS.has((error as { code?: string }).code ?? '')) return null;
    throw error;
  }
  const answer = (data ?? {}) as { rough_area?: boolean; can_choose?: boolean };
  return { roughArea: answer.rough_area === true, canChoose: answer.can_choose === true };
}

// Picks rough area (true) or the exact spot (false). Gives back what is on now.
// Going back to exact: the server deleted the rough spot, so your real one is saved straight away (if you share).
export async function setRoughArea(me: string, rough: boolean, sharing: boolean): Promise<boolean> {
  const { data, error } = await supabase.rpc('set_rough_area', { rough, expected_user_id: me });
  if (error) throw error;
  if (data === false && sharing) {
    await shareMyLocationNow(me).catch((problem) => console.warn('Could not refresh your location', problem));
  }
  return data === true;
}

// Your choice, for a screen. `settings`: undefined while it loads, null when the server doesn't have it.
export function useLocationSettings(me: string | null): {
  settings: LocationSettings | null | undefined;
  setSettings: (next: LocationSettings) => void;
  reload: () => void;
} {
  const [settings, setSettings] = useState<LocationSettings | null | undefined>(undefined);
  const reload = useCallback(() => {
    if (!me) return;
    fetchLocationSettings()
      .then(setSettings)
      // No signal: keep what's on screen (nothing yet = the choice stays hidden).
      .catch(() => setSettings((current) => current));
  }, [me]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { settings, setSettings, reload };
}

// Where the phone is right now – only to move the map to you ("back to me"). Nothing is saved or sent.
// Null when Peekaboo may not use the location (it never asks here) or the phone can't tell.
export async function whereAmI(): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted) return null;
    const position = (await Location.getLastKnownPositionAsync()) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    return { latitude: position.coords.latitude, longitude: position.coords.longitude };
  } catch {
    return null;
  }
}

// Has the phone never asked about location for Peekaboo yet? (Then the map's intro comes before its pop-up.)
export async function locationNeverAsked(): Promise<boolean> {
  try {
    return (await Location.getForegroundPermissionsAsync()).status === 'undetermined';
  } catch {
    return false;
  }
}
