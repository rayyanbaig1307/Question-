import { File, Paths } from 'expo-file-system';
import { DarkTheme, DefaultTheme, type Theme } from 'expo-router';
import { Appearance } from 'react-native';

// ---------------------------------------------------------------------------
// Dark, Light or Match phone – plus the Peekaboo+ themes (Black & Gold, Midnight, Sunset). The choice is kept
// in a tiny file on the phone and read the moment the app starts, so every screen is drawn in the right colors
// straight away. Changing it restarts the app.
// ---------------------------------------------------------------------------

export type ThemeChoice = 'dark' | 'light' | 'system' | PlusTheme;
// The themes only Peekaboo+ members can pick (Settings checks usePlus()).
export type PlusTheme = 'gold' | 'midnight' | 'sunset';
export const PLUS_THEMES: readonly PlusTheme[] = ['gold', 'midnight', 'sunset'];
const ALL_CHOICES: readonly string[] = ['dark', 'light', 'system', ...PLUS_THEMES];
const THEME_FILE = 'peekaboo-theme.txt';

function readThemeChoice(): ThemeChoice {
  try {
    const file = new File(Paths.document, THEME_FILE);
    if (file.exists) {
      const saved = file.textSync().trim();
      // A saved Plus theme is still used here even if the person doesn't have Plus any more, so the app
      // always starts fine. Settings won't let anyone without Plus pick one.
      if (ALL_CHOICES.includes(saved)) return saved as ThemeChoice;
    }
  } catch {
    // no saved choice yet
  }
  return 'dark';
}

export async function saveThemeChoice(choice: ThemeChoice): Promise<void> {
  const file = new File(Paths.document, THEME_FILE);
  if (!file.exists) file.create();
  await file.write(choice);
}

export const themeChoice: ThemeChoice = readThemeChoice();
// What "Match phone" means right now.
export const phoneScheme = Appearance.getColorScheme() === 'light' ? 'light' : 'dark';
// The theme in use right now ("Match phone" turned into dark or light).
const activeTheme: Exclude<ThemeChoice, 'system'> = themeChoice === 'system' ? phoneScheme : themeChoice;
// Every theme but Light is a dark one (Sunset is a dusk sky, so it's dark too).
export const isDark = activeTheme !== 'light';

// Make the phone's own pop-ups and keyboards match too.
try {
  Appearance.setColorScheme(themeChoice === 'system' ? 'unspecified' : isDark ? 'dark' : 'light');
} catch {
  // older phones: fine either way
}

// One place for all the app's colors and sizes.
// The look (Dec 2026, the owner: "like X"): true black, white words, grey for the quiet things and thin grey lines.
// The main color is plain white (black in Light) – buttons are white pills with black words. The fun colors
// (pink, green, red…) are kept only for small signals: a like, "Online now", a mistake.
const dark = {
  bg: '#000000',
  surface: '#000000',
  card: '#16181C',
  cardPressed: '#1D1F23',
  border: '#2F3336',
  text: '#E7E9EA',
  textMuted: '#71767B',
  textFaint: '#536471',
  // Main color (buttons, highlights) – white, with black words on top.
  accent: '#FFFFFF',
  onAccent: '#000000',
  yellow: '#FFD400',
  pink: '#F91880',
  purple: '#7856FF',
  blue: '#1D9BF0',
  green: '#00BA7C',
  // Green for words (like "Online now"): darker in Light, so it's easy to read on white.
  greenText: '#00BA7C',
  orange: '#FF7A00',
  red: '#F4212E',
  // Lives 🔴: the live pink (rings, the LIVE pill, the Go live bubble). Red stays for recording.
  live: '#F91880',
  black: '#000000',
  white: '#FFFFFF',
  overlay: 'rgba(0,0,0,0.4)',
  overlayStrong: 'rgba(0,0,0,0.75)',
};

// The same look the other way round: white, black words, light grey lines.
const light: typeof dark = {
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  card: '#F7F9F9',
  cardPressed: '#EFF3F4',
  border: '#E1E8ED',
  text: '#0F1419',
  textMuted: '#536471',
  textFaint: '#8B98A5',
  accent: '#0F1419',
  onAccent: '#FFFFFF',
  yellow: '#E6B800',
  pink: '#F91880',
  purple: '#7856FF',
  blue: '#1D9BF0',
  green: '#00BA7C',
  greenText: '#00875A',
  orange: '#F06400',
  red: '#F4212E',
  live: '#F91880',
  black: '#000000',
  white: '#FFFFFF',
  overlay: 'rgba(0,0,0,0.3)',
  overlayStrong: 'rgba(0,0,0,0.6)',
};

// ⭐ Peekaboo+ themes. The fun colors (pink, green, yellow…) stay the same so nothing gets confusing;
// the background, cards, text, buttons and story rings change.

// Black & Gold: true black with polished-gold text, gold-edged cards and sparkling gold dust behind the
// Home and Chat pages.
const gold: typeof dark = {
  ...dark,
  bg: '#050403',
  surface: '#14100A',
  card: '#1E170D',
  cardPressed: '#2B2112',
  border: '#5A4420',
  text: '#F7E2A8',
  textMuted: '#CFAE6A',
  textFaint: '#8C7445',
  accent: '#E9B44C',
  onAccent: '#1A1006',
};

// Midnight: deep night sky with shooting stars behind the Home and Chat pages, and ice-blue buttons.
const midnight: typeof dark = {
  ...dark,
  bg: '#0A0820',
  surface: '#141038',
  card: '#1D1848',
  cardPressed: '#28215C',
  border: '#342C6E',
  text: '#EAF4FF',
  textMuted: '#A9BEDD',
  textFaint: '#6F84A8',
  accent: '#38B6FF',
  onAccent: '#06142E',
};

// Sunset: a dusk sky – purple at the top fading to pink and orange, with twinkling stars and glitter behind
// the Home and Chat pages. Warm cream text and a glowing orange-to-pink for buttons and story rings.
const sunset: typeof dark = {
  ...dark,
  bg: '#2B1A55',
  surface: '#38215F',
  card: '#47286B',
  cardPressed: '#56317C',
  border: '#6B3F8A',
  text: '#FFF1E6',
  textMuted: '#FFC9B0',
  textFaint: '#C99AB8',
  accent: '#FF8A3D',
  onAccent: '#FFFFFF',
};

const palettes = { dark, light, gold, midnight, sunset };
export const colors = palettes[activeTheme];

// The main button of the new look: a pill in the text color with words in the background color. It flips by
// itself – white with near-black words in Dark, near-black with cream words in Light – and it fits the
// Peekaboo+ themes too (gold on black, and so on).
export const pill = { bg: colors.text, text: colors.bg } as const;

// Every on/off switch: one colour for the whole app. Blue like X in Dark and Light; the theme's own button colour in
// the Peekaboo+ themes. Use it as <Switch trackColor={switchTrack} thumbColor={colors.white} />.
export const switchTrack = {
  true: activeTheme === 'dark' || activeTheme === 'light' ? colors.blue : colors.accent,
  false: colors.border,
} as const;

// The letter pictures of people (and groups) without a photo: one of six friendly colors, picked from the
// name, so the same name always gets the same color. The colors are the same in every theme: white letters
// are easy to read on all six, and each one shows up on a dark and on a light background.
const AVATAR_TINTS = ['#7C3AED', '#1E40AF', '#BE123C', '#0F766E', '#2563EB', '#C2410C'] as const;
export function avatarTint(name?: string | null): string {
  // "Mia", "mia" and " Mia " are the same name.
  const key = (name ?? '').trim().toLowerCase();
  // No name: always the first color (purple).
  if (!key) return AVATAR_TINTS[0];
  let sum = 0;
  for (const letter of key) sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 1000003;
  return AVATAR_TINTS[sum % AVATAR_TINTS.length];
}

// Text boxes get a keyboard in the matching color.
export const keyboardAppearance: 'dark' | 'light' = isDark ? 'dark' : 'light';

// The main two-color blend (story rings, big buttons) and the soft glow behind some
// screens, for each theme.
type Blend = readonly [string, string, ...string[]];
const brandBlend: Record<typeof activeTheme, Blend> = {
  // Plain white (black in Light): big buttons and story rings are one clean color now.
  dark: [colors.accent, colors.accent],
  light: [colors.accent, colors.accent],
  // Polished gold: light catching the edge, then deeper gold.
  gold: ['#FFF0B8', '#E9B44C', '#A8741A'],
  midnight: ['#9BE7FF', '#38B6FF', '#7B5CFF'],
  sunset: ['#FFC15E', '#FF7A45', '#FF4F8B'],
};
// The letter pictures for people without a photo.
const avatarBlend: Record<typeof activeTheme, Blend> = {
  // A quiet grey, with the white letter on top.
  dark: ['#333639', '#333639'],
  light: ['#8B98A5', '#8B98A5'],
  gold: ['#3A2B12', '#1A1309'],
  midnight: ['#2B3FA8', '#6C4DFF'],
  sunset: ['#FF8A3D', '#B05CFF'],
};
const glowTop: Record<typeof activeTheme, string> = {
  dark: '#000000',
  light: '#FFFFFF',
  gold: '#2A1D0E',
  midnight: '#1E3A8A',
  sunset: '#8A4DFF',
};

// ⭐ The moving picture behind the Home and Chat pages for each Peekaboo+ theme (one of the chat
// backgrounds in components/chat/ChatBackground.tsx), or null for none.
const scenes: Record<typeof activeTheme, 'dust' | 'night' | 'golden' | null> = {
  dark: null,
  light: null,
  gold: 'dust',
  midnight: 'night',
  sunset: 'golden',
};
export const themeScene = scenes[activeTheme];
// On a theme with a scene, the Home and Chat pages are see-through so it shows.
export const pageBackground = themeScene ? 'transparent' : colors.bg;

export const gradients = {
  brand: brandBlend[activeTheme],
  // The logo's own pink → purple, for the logo only (the middle of the QR code). Never for buttons.
  logo: ['#FF4F9A', '#9B5CFF'] as const,
  sunny: [colors.yellow, colors.orange] as const,
  ocean: avatarBlend[activeTheme],
  night: [glowTop[activeTheme], colors.bg] as const,
};

export const radius = {
  sm: 10,
  md: 16,
  lg: 24,
  pill: 999,
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const font = {
  // Bold where it matters (titles), plain everywhere else – calm, grown-up words.
  hero: { fontSize: 40, fontWeight: '800', color: colors.text, letterSpacing: -0.8 },
  title: { fontSize: 26, fontWeight: '800', color: colors.text, letterSpacing: -0.3 },
  heading: { fontSize: 19, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, fontWeight: '400', color: colors.text },
  label: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
  small: { fontSize: 13, fontWeight: '400', color: colors.textMuted },
} as const;

// Colors for the top bars and screen backgrounds that the navigator draws.
export const navigationTheme: Theme = {
  ...(isDark ? DarkTheme : DefaultTheme),
  colors: {
    ...(isDark ? DarkTheme : DefaultTheme).colors,
    primary: colors.accent,
    background: colors.bg,
    card: colors.bg,
    text: colors.text,
    border: colors.border,
    notification: colors.blue,
  },
};
