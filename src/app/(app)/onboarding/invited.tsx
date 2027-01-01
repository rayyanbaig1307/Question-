import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { fetchInviteReward, sayWhoInvitedMe } from '@/lib/inviteReward';
import { colors, font, radius, space } from '@/theme';

// How long we wait for the server before moving on, so a slow connection never holds a new person here.
const WAIT_MS = 4000;

// Who invited you? 🎁 – the very first step for a new account, right after the birthday question (the home screen
// opens it once). The new person types the username of the friend who told them about Peekaboo, and that friend
// gets one of the 5 points for free Peekaboo+ (lib/inviteReward.ts – the server counts, checks and gives the
// months; it takes one answer per new account, ever).
// It can always be skipped, and it steps aside by itself (straight on to "Find your friends") when there is
// nothing to ask: an account that already answered, an account older than 14 days, or a server without rewards.
export default function WhoInvitedYou() {
  const { userId } = useMe();
  const insets = useSafeAreaInsets();
  // null = still asking the server whether this account may answer.
  const [ask, setAsk] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The username that got the point (shown on the thank-you).
  const [thanked, setThanked] = useState<string | null>(null);

  // On to "Find your friends". It takes this screen's place, so "back" from there never comes here again.
  const next = () => router.replace('/onboarding/friends');

  useEffect(() => {
    let here = true;
    const moveOn = () => {
      if (!here) return;
      here = false;
      router.replace('/onboarding/friends');
    };
    const timer = setTimeout(moveOn, WAIT_MS);
    fetchInviteReward()
      .then((reward) => {
        if (!here) return;
        clearTimeout(timer);
        if (reward?.canSay) setAsk(true);
        else moveOn();
      })
      .catch(() => {
        clearTimeout(timer);
        moveOn();
      });
    return () => {
      here = false;
      clearTimeout(timer);
    };
  }, []);

  const typed = name.trim().replace(/^@+/, '');

  async function send() {
    if (busy || !userId || !typed) return;
    setBusy(true);
    setProblem(null);
    try {
      await sayWhoInvitedMe(userId, typed);
      setThanked(typed.toLowerCase());
    } catch (error) {
      setProblem(friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  if (!ask) {
    return (
      <View style={[styles.fill, styles.centre]}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <View style={[styles.top, { paddingTop: insets.top + space.sm }]}>
        {thanked ? null : (
          <PillButton title="Skip" tone="soft" small onPress={next} accessibilityHint="Goes on without saying who invited you" />
        )}
      </View>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.lg }]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets>
        <Text style={styles.emoji} accessible={false}>
          {thanked ? '🎉' : '🎁'}
        </Text>
        {thanked ? (
          <>
            <Text style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.3}>
              Thanks!
            </Text>
            <Text style={styles.subtitle} maxFontSizeMultiplier={1.5}>
              @{thanked} got the point for bringing you here 💛
            </Text>
          </>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
              Who invited you?
            </Text>
            <Text style={styles.subtitle} maxFontSizeMultiplier={1.5}>
              Type your friend&apos;s username. They get a point towards free Peekaboo+.
            </Text>
            <TextInput
              value={name}
              onChangeText={(text) => {
                setName(text);
                setProblem(null);
              }}
              placeholder="their username"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              maxLength={21}
              returnKeyType="done"
              onSubmitEditing={send}
              style={styles.input}
              accessibilityLabel="The username of the friend who invited you"
              maxFontSizeMultiplier={1.3}
            />
            {problem ? (
              <Text style={styles.problem} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.4}>
                {problem}
              </Text>
            ) : null}
          </>
        )}

        <View style={styles.footer}>
          {thanked ? (
            <PillButton title="Next" onPress={next} />
          ) : (
            <>
              <PillButton title={busy ? 'Sending…' : 'Send'} onPress={send} disabled={busy || !typed} accessibilityLabel="Send who invited you" />
              <Text style={styles.small} maxFontSizeMultiplier={1.5}>
                Nobody invited you? Tap Skip.
              </Text>
            </>
          )}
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
  centre: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  top: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    minHeight: 44,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    gap: space.md,
  },
  emoji: {
    fontSize: 64,
    textAlign: 'center',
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
  input: {
    minHeight: 52,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    backgroundColor: colors.card,
    color: colors.text,
    fontSize: 18,
    marginTop: space.sm,
  },
  problem: {
    ...font.small,
    color: colors.red,
    textAlign: 'center',
  },
  footer: {
    marginTop: 'auto',
    paddingTop: space.md,
    gap: space.md,
  },
  small: {
    ...font.small,
    color: colors.textMuted,
    textAlign: 'center',
  },
});
