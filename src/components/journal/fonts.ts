import { Caveat_700Bold } from '@expo-google-fonts/caveat/700Bold';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { Kalam_400Regular } from '@expo-google-fonts/kalam/400Regular';
import { PatrickHand_400Regular } from '@expo-google-fonts/patrick-hand/400Regular';
import { ShadowsIntoLight_400Regular } from '@expo-google-fonts/shadows-into-light/400Regular';
import { useFonts } from 'expo-font';

// The journal's letters 📓: four handwritings (Kalam is the usual one) and Inter for the little post windows.
// They come with the app's update, not from the internet. true = ready to draw (also if a font couldn't load –
// then the phone's own letters are used).
export function useJournalFonts(): boolean {
  const [ready, failed] = useFonts({
    Kalam_400Regular,
    PatrickHand_400Regular,
    Caveat_700Bold,
    ShadowsIntoLight_400Regular,
    Inter_400Regular,
    Inter_700Bold,
  });
  return ready || !!failed;
}

export const WINDOW_FONT = 'Inter_400Regular';
export const WINDOW_BOLD = 'Inter_700Bold';
