import { useEffect, useRef, useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
import { SafeEdge } from '@/components/SafeEdge';
import { isLiveNow } from '@/lib/liveAccess';
import { onMoment, type Moment } from '@/lib/moments';
import { allowNotifications, askWords, noteAsked, whatToAsk, type AskKind } from '@/lib/notificationAsk';
import { onOutboxDone } from '@/lib/outbox';
import { colors, font, radius, space } from '@/theme';

// Sends that count as "you'll want to know when they answer": anything you send a friend or a group.
const SENDS = new Set([
  'peek', 'chatPhoto', 'text', 'sticker', 'dare', 'voice',
  'groupText', 'groupSticker', 'groupDare', 'groupMedia', 'groupVoice',
]);
// The card comes up a moment after the send, once the "sent" toast and the screen have settled.
const SHOW_AFTER_MS = 1200;

// "Want to know when they reply? 👀" – our own friendly question, shown right after you sent a friend request, a
// message, a peek or a dare, INSTEAD of the phone's popup on the first launch (lib/notificationAsk.ts).
// "Yes, tell me" → the phone's popup. "Not now" → nothing else is shown, and we ask again another day.
// Mounted once for the whole app (src/app/(app)/_layout.tsx).
export function NotificationAsk({ me }: { me: string }) {
  const { showToast } = useOverlays();
  const [card, setCard] = useState<{ me: string; moment: Moment; kind: AskKind } | null>(null);
  const [saving, setSaving] = useState(false);
  // One thing at a time: a card that is up, or one that is being decided.
  const busy = useRef(false);

  useEffect(() => {
    if (!me) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const consider = (moment: Moment) => {
      if (busy.current) return;
      busy.current = true;
      timer = setTimeout(() => {
        timer = null;
        whatToAsk(me)
          .then(async (kind) => {
            // Not while you're live: nothing pops up over a live.
            if (!live || !kind || isLiveNow()) {
              busy.current = false;
              return;
            }
            await noteAsked(me);
            if (live) setCard({ me, moment, kind });
            else busy.current = false;
          })
          .catch(() => {
            busy.current = false;
          });
      }, SHOW_AFTER_MS);
    };
    const stopMoments = onMoment(consider);
    const stopOutbox = onOutboxDone((job) => {
      if (job.owner !== me || job.state !== 'sent' || !SENDS.has(job.what.kind)) return;
      consider(job.what.kind === 'dare' || job.what.kind === 'groupDare' ? 'dare' : 'message');
    });
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
      stopMoments();
      stopOutbox();
      busy.current = false;
    };
  }, [me]);

  if (!card || card.me !== me) return null;
  const words = askWords(card.moment, card.kind);

  const close = () => {
    setCard(null);
    setSaving(false);
    busy.current = false;
  };
  async function yes() {
    if (saving || !card) return;
    if (card.kind === 'settings') {
      close();
      Linking.openSettings().catch(() => {});
      return;
    }
    setSaving(true);
    const allowed = await allowNotifications(card.me).catch(() => false);
    close();
    if (allowed) showToast("Notifications are on 🔔 We'll let you know");
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={saving ? undefined : close} accessibilityLabel="Not now" accessibilityRole="button">
        <SafeEdge edge="bottom" style={styles.sheet}>
          <Pressable accessible={false}>
            <View style={styles.inside}>
              <Text style={styles.emoji}>🔔</Text>
              <Text style={styles.title} accessibilityRole="header">
                {words.title}
              </Text>
              <Text style={styles.body}>{words.body}</Text>
              <Button title={words.yes} onPress={yes} loading={saving} />
              <Button title={words.no} variant="plain" onPress={close} disabled={saving} />
            </View>
          </Pressable>
        </SafeEdge>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlayStrong,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: space.lg,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  inside: {
    gap: space.sm,
  },
  emoji: {
    fontSize: 40,
    textAlign: 'center',
  },
  title: {
    ...font.heading,
    textAlign: 'center',
  },
  body: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: space.sm,
  },
});
