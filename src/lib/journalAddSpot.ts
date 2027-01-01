import AsyncStorage from '@react-native-async-storage/async-storage';

// Where you put the "+ add something" box on the page 📌. You can drag it anywhere; the place is remembered on
// this phone only (nothing goes to the server). x and y are shares of the page (0 = left / top, 1 = right / bottom).
export type AddSpot = { x: number; y: number };

const key = (me: string) => `journal-add-spot:${me}`;

const share = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null);

export async function loadAddSpot(me: string): Promise<AddSpot | null> {
  try {
    const saved = await AsyncStorage.getItem(key(me));
    if (!saved) return null;
    const found = JSON.parse(saved) as { x?: unknown; y?: unknown };
    const x = share(found?.x);
    const y = share(found?.y);
    return x === null || y === null ? null : { x, y };
  } catch {
    return null;
  }
}

export async function saveAddSpot(me: string, spot: AddSpot): Promise<void> {
  try {
    await AsyncStorage.setItem(key(me), JSON.stringify(spot));
  } catch {
    // It just won't be remembered.
  }
}
