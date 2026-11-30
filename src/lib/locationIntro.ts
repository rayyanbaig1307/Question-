import AsyncStorage from '@react-native-async-storage/async-storage';

// The friend map's intro pages are shown once per account on each phone (and again only if you tap the map's
// "Show me to my friends" button before the phone ever asked about location). Only "seen it" is kept, nothing else.
const key = (userId: string) => `peekaboo.mapIntroSeen.${userId}`;

export async function mapIntroSeen(userId: string): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(key(userId))) === '1';
  } catch {
    // Can't read it: don't show the intro (never nag).
    return true;
  }
}

export async function markMapIntroSeen(userId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId), '1');
  } catch {
    // Not saved: it may show once more on the next visit.
  }
}
