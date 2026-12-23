import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { EARTH, lookupWait, mapLevel, titleFor, type PlaceParts } from './placeNames';

// The big title on the map 🌍: "Earth" when zoomed all the way out, then the country, then the city – for the
// middle of what you're looking at. It uses the phone's own place lookup (free, no service of ours).
// The lookup is only asked once the map has stopped, and at most once every 1.5 seconds. If it fails (no signal,
// the phone says "too many"), the last name stays.
// On Android the phone only answers once location is allowed for Peekaboo; until then the title stays as it is.
export function useMapTitle(): { title: string; mapStopped: (region: { latitude: number; longitude: number; latitudeDelta: number }) => void } {
  const [title, setTitle] = useState(EARTH);
  const last = useRef(EARTH);
  const askedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Only the newest question may change the title (an older answer that comes late is dropped).
  const question = useRef(0);

  const show = useCallback((next: string) => {
    last.current = next;
    setTitle(next);
  }, []);

  useEffect(
    () => () => {
      question.current += 1;
      clearTimeout(timer.current);
    },
    [],
  );

  const mapStopped = useCallback(
    (region: { latitude: number; longitude: number; latitudeDelta: number }) => {
      clearTimeout(timer.current);
      const mine = ++question.current;
      const level = mapLevel(region.latitudeDelta);
      if (level === 'earth') {
        show(EARTH);
        return;
      }
      if (Platform.OS === 'web') return;
      const ask = async () => {
        if (mine !== question.current) return;
        askedAt.current = Date.now();
        try {
          if (Platform.OS === 'android' && !(await Location.getForegroundPermissionsAsync()).granted) return;
          const [place] = await Location.reverseGeocodeAsync({ latitude: region.latitude, longitude: region.longitude });
          if (mine !== question.current) return;
          show(titleFor(level, (place ?? null) as PlaceParts | null, last.current));
        } catch {
          // The last name stays.
        }
      };
      const wait = lookupWait(askedAt.current, Date.now());
      if (wait === 0) void ask();
      else timer.current = setTimeout(() => void ask(), wait);
    },
    [show],
  );

  return { title, mapStopped };
}
