import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { inviteNoteSeen, markInviteNoteSeen } from '@/lib/inviteNote';
import { fetchInviteReward } from '@/lib/inviteReward';
import { colors, font, radius, space } from '@/theme';

// How much the words may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// 🎁 The small note at the top of the Friends tab (the owner, 2 Jan 2027): "Invite 5 friends, get 3 months of
// Peekaboo+ free". It shows the first time you open the Friends tab and never again (lib/inviteNote.ts).
// It stays until you tap it (opens your invite card), tap ✕, or close the app.
// Nothing is shown on a server without the invite reward, or when the server can't be reached – then it is
// not used up either and comes the next time.
// `visible`: the Friends tab is the page you're on.
export function InviteRewardNote({ me, visible, onPress }: { me: string | null; visible: boolean; onPress: () => void }) {
  // The numbers to show (5 friends, 3 months – the server decides). null = no note.
  const [note, setNote] = useState<{ me: string; need: number; months: number } | null>(null);
  // One try per account while the app is open.
  const triedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!visible || !me || triedFor.current === me) return;
    triedFor.current = me;
    let stopped = false;
    (async () => {
      try {
        if (await inviteNoteSeen(me)) return;
        const reward = await fetchInviteReward();
        if (!reward || stopped) return;
        // Remember it first: a note that couldn't be remembered isn't shown, so it can't come twice.
        if (!(await markInviteNoteSeen(me)) || stopped) return;
        setNote({ me, need: reward.need, months: reward.months });
      } catch {
        // No signal: no note now. It wasn't marked as seen, so it comes the next time the app is opened.
      }
    })();
    return () => {
      stopped = true;
    };
  }, [visible, me]);

  // Another account logged in on this phone: the old account's note isn't shown to it.
  if (!note || note.me !== me) return null;
  const months = note.months === 1 ? '1 month' : `${note.months} months`;
  return (
    <View style={styles.card}>
      <Pressable
        onPress={() => {
          Haptics.selectionAsync();
          setNote(null);
          onPress();
        }}
        style={({ pressed }) => [styles.main, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`Invite ${note.need} friends and get ${months} of Peekaboo+ free`}
        accessibilityHint="Opens your invite card">
        <Text style={styles.gift} accessibilityElementsHidden importantForAccessibility="no">🎁</Text>
        <View style={styles.words}>
          <Text style={styles.title} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            Invite {note.need} friends, get Peekaboo+ free
          </Text>
          <Text style={styles.body} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {months} free for every {note.need} friends who join. Tap to invite.
          </Text>
        </View>
      </Pressable>
      <Pressable
        onPress={() => setNote(null)}
        hitSlop={10}
        style={styles.close}
        accessibilityRole="button"
        accessibilityLabel="Close this note">
        <Ionicons name="close" size={18} color={colors.onAccent} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
  },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 60,
    paddingVertical: space.md,
    paddingLeft: space.lg,
  },
  pressed: {
    opacity: 0.8,
  },
  gift: {
    fontSize: 26,
  },
  words: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...font.body,
    color: colors.onAccent,
    fontWeight: '700',
  },
  body: {
    ...font.small,
    color: colors.onAccent,
  },
  close: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
