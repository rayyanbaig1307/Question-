import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';

import { shareMyLocationNow } from './location';
import { supabase } from './supabase';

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
    const position = (await Location.getLastKnownPositionAsync()) ?? (await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        // Never Android's "turn on better location accuracy?" pop-up: this only moves a map.
        mayShowUserSettingsDialog: false,
      }));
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
