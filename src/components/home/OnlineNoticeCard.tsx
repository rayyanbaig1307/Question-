import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
import { friendlyError } from '@/lib/errors';
import { setShowOnline } from '@/lib/online';
import { markOnlineNoticeSeen, needsOnlineNotice, type OnlineNotice } from '@/lib/onlineNotice';
import { colors, font, radius, space } from '@/theme';

// See who's online 🟢 starts ON for everyone, so this card says so once, at the top of the Chat page (lib/onlineNotice.ts):
// "Got it" keeps it on, "Turn it off" turns it off straight away. Either way it never shows again on this phone.
// Someone who saw the first card (only the green dot) sees it once more, about "how long ago" (30 Nov).
// `watch`: the Chat page is on screen. `onShowing`: tells the Chat page whether the card is up (it then keeps the
// birthday card for another time, so there's only ever one of these cards at once).
export function OnlineNoticeCard({ me, watch, onShowing }: {
  me: string;
  watch: boolean;
  onShowing?: (showing: boolean) => void;
}) {
  const { showToast } = useOverlays();
  // The account the card is up for, and which card (null: not shown).
  const [shownFor, setShownFor] = useState<{ me: string; kind: OnlineNotice } | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  // Each time the Chat page comes into view: should it be up? (Cheap: the server is asked at most every 10 minutes.)
  useEffect(() => {
    if (!watch || !me) return;
    let current = true;
    needsOnlineNotice(me).then((kind) => {
      if (current && active.current) setShownFor(kind ? { me, kind } : null);
    });
    return () => {
      current = false;
    };
  }, [me, watch]);

  const showing = !!me && shownFor?.me === me;
  useEffect(() => {
    onShowing?.(showing);
  }, [showing, onShowing]);

  if (!showing) return null;

  async function turnOff() {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      await setShowOnline(me, false);
      markOnlineNoticeSeen(me);
      if (!active.current) return;
      setShownFor(null);
      showToast("🙈 You're hidden – and you won't see who's online");
    } catch (error) {
      // Not saved: the card stays, so you can try again (or use Settings).
      if (active.current) Alert.alert('Could not save', friendlyError(error));
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
  }

  function gotIt() {
    markOnlineNoticeSeen(me);
    setShownFor(null);
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>
        {shownFor?.kind === 'again'
          ? '🟢 New: friends can see how long ago you were on'
          : "🟢 New: friends can see when you're on Peekaboo"}
      </Text>
      <Text style={styles.text}>
        Your friends see a green dot on your picture while you have Peekaboo open, and how long ago you were on (like
        &quot;Active 3h ago&quot;) for up to 2 days. You can turn it off any time in Settings → Privacy &amp; safety –
        then you won&apos;t see theirs either.
      </Text>
      <View style={styles.buttons}>
        <Button title="Got it" small onPress={gotIt} disabled={saving} style={styles.button} />
        <Button
          title="Turn it off"
          small
          variant="secondary"
          onPress={turnOff}
          loading={saving}
          style={[styles.button, styles.outlined]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: space.lg,
    marginBottom: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    gap: space.sm,
  },
  title: {
    ...font.body,
    fontWeight: '800',
  },
  text: {
    ...font.small,
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  button: {
    flexGrow: 1,
  },
  // Its own outline, so it looks like a button on the card (not just words).
  outlined: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
});
