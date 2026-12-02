import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
import { sendDareTo } from '@/lib/chat';
import { checkClean } from '@/lib/cleanWords';
import { checkDare } from '@/lib/dareSafety';
import { friendlyError } from '@/lib/errors';
import { firstDareFriend, firstDareIdea, hideFirstDare, markFirstDareDone, startIndexFor } from '@/lib/firstDare';
import { useStartupDone } from '@/lib/startup';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// Coming back to Home checks again only if the last check is older than this.
const FRESH_FOR_MS = 60_000;

// "Dare Sam 😈" at the top of Home (the owner, 2 Dec 2026: "dare on day one"): once you have a friend and have never
// sent a dare, a fun dare is already filled in – ONE tap sends it to your newest friend, in your chat with them.
// "Another idea" swaps the dare, "Write my own" opens Dare a friend with it filled in, "Not now" hides the card for a
// week. After your first dare it never shows again. `watch`: Home is on screen.
export function FirstDareCard({ me, watch }: { me: string; watch: boolean }) {
  const { showToast } = useOverlays();
  // Not urgent: it waits until Home's own posts and stories have had their turn (lib/startup.ts).
  const later = useStartupDone();
  const [shown, setShown] = useState<{ me: string; friend: Profile } | null>(null);
  const [idea, setIdea] = useState(() => startIndexFor(me));
  const [sending, setSending] = useState(false);
  const checkedAt = useRef(0);
  const asked = useRef(0);

  useEffect(() => {
    if (!watch || !later || !me) return;
    if (Date.now() - checkedAt.current < FRESH_FOR_MS) return;
    const ticket = ++asked.current;
    firstDareFriend(me).then((friend) => {
      if (ticket !== asked.current) return;
      checkedAt.current = Date.now();
      setShown(friend ? { me, friend } : null);
    });
  }, [me, watch, later]);

  if (!shown || shown.me !== me) return null;
  const { friend } = shown;
  const name = friend.display_name || friend.username;
  const dare = firstDareIdea(idea);

  const close = () => {
    asked.current++;
    setShown(null);
  };
  async function send() {
    if (sending) return;
    // The ideas are safe ones, and they still go through the same checks as a dare you type.
    const notAllowed = checkClean(dare, 'content') ?? checkDare(dare);
    if (notAllowed) {
      Alert.alert('Dare not sent', notAllowed);
      return;
    }
    setSending(true);
    try {
      await sendDareTo(me, [friend.id], dare);
      markFirstDareDone(me);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(`Dare sent to ${name} 😈`);
      close();
    } catch (error) {
      Alert.alert('Dare not sent', friendlyError(error));
    } finally {
      setSending(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title} numberOfLines={2}>
        😈 Dare {name}!
      </Text>
      <Text style={styles.message}>Send your first dare – they get it in your chat and send the proof back.</Text>
      <View style={styles.dare}>
        <Text style={styles.dareText}>“{dare}”</Text>
      </View>
      <Button title="Send dare 😈" onPress={send} loading={sending} accessibilityLabel={`Send this dare to ${name}`} />
      <View style={styles.buttons}>
        <Button title="Another idea" icon="shuffle" variant="secondary" small onPress={() => setIdea((now) => now + 1)} disabled={sending} />
        <Button
          title="Write my own"
          variant="plain"
          small
          disabled={sending}
          onPress={() => router.push({ pathname: '/dare-friend', params: { to: friend.id, text: dare } })}
        />
        <Button
          title="Not now"
          variant="plain"
          small
          disabled={sending}
          accessibilityLabel="Not now. Hide this for a week"
          onPress={() => {
            hideFirstDare(me);
            close();
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space.lg,
    gap: space.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  title: {
    ...font.body,
    fontWeight: '800',
  },
  message: {
    ...font.body,
    color: colors.textMuted,
  },
  dare: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bg,
  },
  dareText: {
    ...font.body,
    fontWeight: '700',
  },
  buttons: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.xs,
  },
});
