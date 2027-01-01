import { useCallback, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { fetchInviteReward, friendsToGo, sayWhoInvitedMe, type InviteReward } from '@/lib/inviteReward';
import { colors, font, radius, space } from '@/theme';

// 🎁 "Bring 5 friends, get 3 months of Peekaboo+ free" – how far you are, and (for a new account) the one
// question "Who invited you?". Shown on the invite screen. It draws nothing until the server has answered, and
// nothing at all on a server without this part.
export function InviteRewardCard() {
  const { userId, profile } = useMe();
  const [reward, setReward] = useState<InviteReward | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [thanks, setThanks] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let here = true;
      fetchInviteReward()
        .then((found) => here && setReward(found))
        .catch(() => {});
      return () => {
        here = false;
      };
    }, []),
  );

  if (!reward || !userId) return null;

  const done = reward.friends % reward.need;
  const toGo = friendsToGo(reward);
  const until = reward.giftUntil ? new Date(reward.giftUntil).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : null;

  async function send() {
    if (busy || !userId) return;
    setBusy(true);
    setProblem(null);
    try {
      await sayWhoInvitedMe(userId, name);
      setThanks(true);
      setReward((now) => (now ? { ...now, canSay: false } : now));
    } catch (error) {
      setProblem(friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title} maxFontSizeMultiplier={1.3}>
        🎁 Bring {reward.need} friends, get {reward.months} months of Peekaboo+ free
      </Text>
      <Text style={styles.body} maxFontSizeMultiplier={1.4}>
        When a friend makes an account, the app asks “Who invited you?” – they type your username{profile?.username ? ` @${profile.username}` : ''}.
      </Text>

      {/* Five dots: one filled for each friend who joined this round. */}
      <View style={styles.dots} accessible accessibilityLabel={`${done} of ${reward.need} friends joined`}>
        {Array.from({ length: reward.need }, (_unused, index) => (
          <View key={index} style={[styles.dot, index < done && styles.dotOn]} />
        ))}
        <Text style={styles.count} maxFontSizeMultiplier={1.3}>
          {done} of {reward.need}
        </Text>
      </View>
      <Text style={styles.small} maxFontSizeMultiplier={1.4}>
        {until ? `You have free Peekaboo+ until ${until}. ` : ''}
        {toGo === 1 ? '1 more friend' : `${toGo} more friends`} for {until ? 'another ' : ''}
        {reward.months} months.
      </Text>

      {reward.canSay ? (
        <View style={styles.ask}>
          <Text style={styles.askTitle} maxFontSizeMultiplier={1.3}>
            Who invited you?
          </Text>
          <View style={styles.row}>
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
              maxLength={21}
              returnKeyType="done"
              onSubmitEditing={send}
              style={styles.input}
              accessibilityLabel="The username of the friend who invited you"
              maxFontSizeMultiplier={1.3}
            />
            <PillButton title={busy ? 'Sending…' : 'Send'} small onPress={send} disabled={busy || !name.trim()} accessibilityLabel="Send who invited you" />
          </View>
          {problem ? (
            <Text style={styles.problem} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.4}>
              {problem}
            </Text>
          ) : null}
        </View>
      ) : thanks ? (
        <Text style={styles.thanks} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.4}>
          Thanks! Your friend got the point 💛
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: space.md,
    gap: space.sm,
  },
  title: {
    ...font.body,
    fontWeight: '800',
    color: colors.text,
  },
  body: {
    ...font.small,
    color: colors.textMuted,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  dot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  dotOn: {
    backgroundColor: colors.accent,
  },
  count: {
    ...font.small,
    fontWeight: '700',
    color: colors.text,
    marginLeft: space.xs,
  },
  small: {
    ...font.small,
    color: colors.textMuted,
  },
  ask: {
    gap: space.xs,
    marginTop: space.xs,
  },
  askTitle: {
    ...font.small,
    fontWeight: '800',
    color: colors.text,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  input: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    backgroundColor: colors.bg,
    color: colors.text,
    fontSize: 16,
  },
  problem: {
    ...font.small,
    color: colors.red,
  },
  thanks: {
    ...font.small,
    fontWeight: '700',
    color: colors.text,
  },
});
