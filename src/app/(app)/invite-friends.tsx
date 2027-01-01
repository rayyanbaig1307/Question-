import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { InviteCard } from '@/components/InviteCard';
import { InviteRewardCard } from '@/components/InviteRewardCard';
import { useOverlays } from '@/components/Overlays';
import { CircleButton } from '@/components/ui/CircleButton';
import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { copyInviteLink, inviteByInstagram, inviteByMessages, inviteBySnapchat, inviteByWhatsApp } from '@/lib/inviteApps';
import { colors, font, space } from '@/theme';

type AppKey = 'copy' | 'instagram' | 'whatsapp' | 'snapchat' | 'messages';

// The five round buttons, left to right. The four app buttons use those apps' own colours (fixed, the same in
// every theme) so they are easy to recognise; "Copy link" uses the theme's card colour.
const APPS: {
  key: AppKey;
  label: string;
  // What a screen reader says.
  say: string;
  icon: keyof typeof Ionicons.glyphMap;
  background: string;
  color: string;
}[] = [
  { key: 'copy', label: 'Copy link', say: 'Copy my invite link', icon: 'link', background: colors.card, color: colors.text },
  { key: 'instagram', label: 'Instagram', say: 'Share on Instagram', icon: 'logo-instagram', background: '#C2185B', color: '#FFFFFF' },
  { key: 'whatsapp', label: 'WhatsApp', say: 'Share on WhatsApp', icon: 'logo-whatsapp', background: '#128C7E', color: '#FFFFFF' },
  { key: 'snapchat', label: 'Snapchat', say: 'Share on Snapchat', icon: 'logo-snapchat', background: '#FFFC00', color: '#111118' },
  { key: 'messages', label: 'Messages', say: 'Share in Messages', icon: 'chatbubble', background: '#2563EB', color: '#FFFFFF' },
];

const BUTTON_MAX = 56;
const BUTTON_GAP = space.xs;

// Invite your friends to peek 💌 – your invite card with your Peekaboo code, a button to scan a friend's
// code, and five ways to send your invite (your username + the App Store link).
// It is the second step for a new account (?first=1: "Skip" and "Done" go Home), and "Share profile" on
// your own profile opens it too (then it has a normal back button).
export default function InviteFriends() {
  const { profile } = useMe();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { showToast } = useOverlays();
  const { first } = useLocalSearchParams<{ first?: string }>();
  const firstTime = first === '1';
  const username = profile?.username;

  // Back, Skip and Done: back to where you came from – Home, when this is the sign-up step.
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // One share at a time: a second tap while the first one is still opening an app does nothing.
  const sharing = useRef(false);
  async function share(key: AppKey) {
    if (sharing.current) return;
    sharing.current = true;
    Haptics.selectionAsync();
    try {
      if (key === 'copy') {
        if ((await copyInviteLink(username)) === 'copied') showToast('Copied');
      } else if (key === 'instagram') {
        await inviteByInstagram(username, () => showToast('Copied. Paste it in Instagram.'));
      } else if (key === 'snapchat') {
        await inviteBySnapchat(username, () => showToast('Copied. Paste it in Snapchat.'));
      } else if (key === 'whatsapp') {
        await inviteByWhatsApp(username);
      } else {
        await inviteByMessages(username);
      }
    } finally {
      sharing.current = false;
    }
  }

  // Five buttons always fit side by side: they get smaller on a narrow phone (never under 44, the size a
  // finger needs).
  const room = width - space.lg * 2 - BUTTON_GAP * (APPS.length - 1);
  const buttonSize = Math.max(44, Math.min(BUTTON_MAX, Math.floor(room / APPS.length)));

  return (
    <View style={styles.fill}>
      <View style={[styles.top, { paddingTop: insets.top + space.sm }]}>
        {firstTime ? (
          <>
            <View />
            <PillButton title="Skip" tone="soft" small onPress={leave} accessibilityHint="Goes to Home" />
          </>
        ) : (
          <CircleButton icon="chevron-back" label="Go back" onPress={leave} />
        )}
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.lg }]}>
        <View style={styles.heading}>
          <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
            Invite your friends to peek
          </Text>
          <Text style={styles.subtitle} maxFontSizeMultiplier={1.5}>
            Peekaboo is better with your close friends
          </Text>
        </View>

        <InviteCard name={profile?.display_name || profile?.username} username={username} />

        <PillButton title="Scan a code" icon="scan" tone="soft" onPress={() => router.push('/scan')} style={styles.scan} />

        <InviteRewardCard />

        {/* At the bottom of the screen when there is room; right after the card on a small phone. */}
        <View style={styles.bottom}>
          <View style={styles.apps}>
            {APPS.map((app) => (
              <Pressable
                key={app.key}
                onPress={() => share(app.key)}
                accessibilityRole="button"
                accessibilityLabel={app.say}
                style={({ pressed }) => [styles.app, pressed && styles.pressed]}>
                <View
                  style={[
                    styles.round,
                    { width: buttonSize, height: buttonSize, borderRadius: buttonSize / 2, backgroundColor: app.background },
                  ]}>
                  <Ionicons name={app.icon} size={Math.round(buttonSize * 0.46)} color={app.color} />
                </View>
                <Text style={styles.appLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.2}>
                  {app.label}
                </Text>
              </Pressable>
            ))}
          </View>
          {firstTime ? <PillButton title="Done" onPress={leave} /> : null}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  // Back on the left, or "Skip" on the right. It stays put while the rest scrolls.
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  // flexGrow: on a tall phone the content fills the screen, so the share buttons sit at the bottom.
  content: {
    flexGrow: 1,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.md,
  },
  heading: {
    gap: space.sm,
  },
  title: {
    ...font.title,
    textAlign: 'center',
  },
  subtitle: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
  scan: {
    alignSelf: 'center',
  },
  // marginTop 'auto' pushes it down to the bottom when there is room left over.
  bottom: {
    marginTop: 'auto',
    paddingTop: space.lg,
    gap: space.lg,
  },
  apps: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: BUTTON_GAP,
  },
  // Each button with its name under it: one touch area, as wide as a fifth of the row.
  app: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: space.sm,
  },
  pressed: {
    opacity: 0.6,
  },
  round: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  appLabel: {
    alignSelf: 'stretch',
    textAlign: 'center',
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
});
