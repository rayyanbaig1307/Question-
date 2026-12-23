import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { HiddenPersonRow } from '@/components/HiddenPersonRow';
import { useOverlays } from '@/components/Overlays';
import { PersonRow } from '@/components/PersonRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { fetchMyProfileViews, viewHintText, type ProfileViews, type ViewHint } from '@/lib/insights';
import { allowNotifications } from '@/lib/notificationAsk';
import { notificationAccess } from '@/lib/notifications';
import { refreshServerPlus, useServerPlus, useStorePlus } from '@/lib/plus';
import { markProfileScreenshotsSeen, refreshProfileScreenshots, useNewProfileScreenshots } from '@/lib/profileShots';
import { timeAgo } from '@/lib/time';
import { colors, font, radius, space } from '@/theme';

// 👀 Who viewed your profile in the last 30 days. Everyone sees how many; Peekaboo+ shows who.
// Without Peekaboo+ each viewer gives one small clue ("L•••• viewed you") – never who it is.
// The server decides who sees the names. Right after buying, the App Store knows a few seconds before the
// server does: then this screen says "Unlocking your Peekaboo+…" instead of asking you to buy it again.
//
// On top (the owner, 16 Dec 2026): "📸 N profile screenshots ›" (tap to see who took them, with Peekaboo+) with
// "N new" for the ones since you last looked, and – only while this phone isn't signed up for notifications – a
// row to turn them on, so you hear about the next screenshot.
export default function ProfileViewsScreen() {
  const { userId } = useMe();
  const { showToast } = useOverlays();
  // undefined = loading, null = couldn't load.
  const [views, setViews] = useState<ProfileViews | null | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [focused, setFocused] = useState(false);
  // 📸 Screenshots of your profile: how many, and how many are new (lib/profileShots.ts).
  const shots = useNewProfileScreenshots(userId, focused);
  // 🔔 'ask' = the phone can still be asked, 'settings' = only the phone's Settings can turn them on,
  // null = notifications are on (or this app build has none): no row.
  const [bell, setBell] = useState<'ask' | 'settings' | null>(null);
  const [turningOn, setTurningOn] = useState(false);
  const storePlus = useStorePlus();
  const serverPlus = useServerPlus();

  // Loads the views when the screen opens, and again when your Plus changes (so the names show up as soon as
  // the server knows). While Plus is still unlocking, it also asks the server again.
  useFocusEffect(
    useCallback(() => {
      let current = true;
      if (storePlus && !serverPlus) refreshServerPlus();
      fetchMyProfileViews().then((loaded) => {
        if (current) setViews(loaded);
      });
      return () => {
        current = false;
      };
    }, [storePlus, serverPlus]),
  );

  // While the screen is open: the screenshots row is kept fresh and the bell row follows the phone (also when you
  // come back from the phone's Settings). Leaving counts the screenshots as seen.
  useFocusEffect(
    useCallback(() => {
      let current = true;
      setFocused(true);
      const check = () => {
        notificationAccess()
          .then((access) => {
            if (current) setBell(access === 'ask' ? 'ask' : access === 'blocked' ? 'settings' : null);
          })
          .catch(() => {});
      };
      check();
      const state = AppState.addEventListener('change', (next) => {
        if (next === 'active') check();
      });
      return () => {
        current = false;
        state.remove();
        setFocused(false);
        markProfileScreenshotsSeen(userId);
      };
    }, [userId]),
  );

  // Pull down to refresh.
  async function refresh() {
    setRefreshing(true);
    const [loaded] = await Promise.all([fetchMyProfileViews(), refreshServerPlus(), refreshProfileScreenshots(userId)]);
    setViews(loaded);
    setRefreshing(false);
  }

  // 🔔 "Turn on": the phone's own popup (or its Settings when it was already answered with no).
  async function turnOnNotifications() {
    if (turningOn) return;
    if (bell === 'settings') {
      Linking.openSettings().catch(() => {});
      return;
    }
    setTurningOn(true);
    const allowed = await allowNotifications(userId).catch(() => false);
    setTurningOn(false);
    if (allowed) {
      setBell(null);
      showToast("Notifications are on 🔔 We'll let you know");
    } else {
      const access = await notificationAccess().catch(() => 'none' as const);
      setBell(access === 'ask' ? 'ask' : access === 'blocked' ? 'settings' : null);
    }
  }

  let body;
  if (views === undefined) {
    body = <ActivityIndicator style={styles.loading} color={colors.accent} />;
  } else if (views === null) {
    body = <EmptyState emoji="🤔" title="Couldn't load your profile views" message="Please try again in a little while." />;
  } else if (!views.sharing) {
    body = (
      <EmptyState
        emoji="🙈"
        title="Profile views are off"
        message={'You turned off "Show me in Profile views", so your visits aren\'t shown to others – and you can\'t see who viewed you either. Turn it back on in Settings → Privacy.'}>
        <Button title="Open Settings" icon="settings-sharp" variant="secondary" onPress={() => router.push('/settings')} />
      </EmptyState>
    );
  } else if (views.people === 0) {
    body = <EmptyState emoji="👀" title="No profile views yet" message="When someone opens your profile, it shows up here." />;
  } else if (views.plus) {
    body = (
      <FlatList
        data={views.viewers}
        keyExtractor={(viewer) => viewer.profile.id}
        contentContainerStyle={styles.list}
        refreshing={refreshing}
        onRefresh={refresh}
        ListHeaderComponent={<Summary views={views} />}
        renderItem={({ item }) => (
          <PersonRow
            person={item.profile}
            right={
              <View style={styles.meta}>
                <Text style={styles.when}>{timeAgo(item.lastViewedAt)}</Text>
                {item.visits > 1 ? <Text style={styles.repeat}>👀 ×{item.visits}</Text> : null}
              </View>
            }
          />
        )}
      />
    );
  } else {
    // Free: the count, with the faces hidden. (The server doesn't send names without Peekaboo+.)
    // Each viewer gives one small clue. An older server sends no clues: then the rows are blank, as before.
    // Just bought it: the faces stay hidden until the server knows, with "Unlocking…" instead of the buy button.
    const rows: (ViewHint | null)[] =
      views.hints.length > 0 ? views.hints : Array.from({ length: Math.min(views.people, 8) }, () => null);
    const more = views.hints.length > 0 ? views.people - views.hints.length : 0;
    body = (
      <FlatList
        data={rows}
        keyExtractor={(_, index) => String(index)}
        contentContainerStyle={styles.list}
        refreshing={refreshing}
        onRefresh={refresh}
        ListHeaderComponent={<Summary views={views} />}
        renderItem={({ item }) => (item ? <HintRow hint={item} /> : <HiddenPersonRow />)}
        ListFooterComponent={
          <View>
            {more > 0 ? <Text style={styles.more}>…and {more} more</Text> : null}
            {storePlus ? (
              <View style={styles.upsell}>
                <Text style={styles.upsellText}>⏳ Unlocking your Peekaboo+…</Text>
                <Text style={styles.unlockingText}>This takes a few seconds. Pull down to refresh.</Text>
              </View>
            ) : (
              <View style={styles.upsell}>
                <Text style={styles.upsellText}>{"Find out who's been checking you out 👀"}</Text>
                <Button title="Unlock with Plus to see who ⭐" onPress={() => router.push('/plus')} />
              </View>
            )}
          </View>
        }
      />
    );
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title="👀 Profile views" />
      {shots.total > 0 ? (
        <Pressable
          style={styles.shots}
          onPress={() => router.push({ pathname: '/screenshots/[id]', params: { id: 'profile' } })}
          accessibilityRole="button"
          accessibilityLabel="See who took screenshots of your profile">
          <Text style={[styles.shotsText, styles.grow]}>
            📸 {shots.total} profile {shots.total === 1 ? 'screenshot' : 'screenshots'}
          </Text>
          {shots.fresh > 0 ? <Text style={styles.shotsNew}>{shots.fresh} new</Text> : null}
          <Text style={styles.shotsText}>›</Text>
        </Pressable>
      ) : null}
      {bell ? (
        <Pressable
          style={styles.shots}
          onPress={turnOnNotifications}
          disabled={turningOn}
          accessibilityRole="button"
          accessibilityLabel={bell === 'ask' ? 'Turn on notifications' : 'Open Settings to turn on notifications'}>
          <Text style={styles.bellText}>
            {bell === 'ask'
              ? '🔔 Get told when someone screenshots your profile'
              : '🔔 Notifications are off for Peekaboo on this phone'}
          </Text>
          <Text style={styles.bellAction}>{bell === 'ask' ? 'Turn on' : 'Open Settings'}</Text>
        </Pressable>
      ) : null}
      {body}
    </View>
  );
}

// One viewer without Peekaboo+: the face stays hidden, with one small clue and how long ago.
function HintRow({ hint }: { hint: ViewHint }) {
  const words = viewHintText(hint);
  const ago = timeAgo(hint.lastViewedAt);
  const when = ago === 'now' ? 'just now' : `${ago} ago`;
  return (
    <View style={styles.hintRow} accessible accessibilityLabel={`${words}, ${when}`}>
      <View style={styles.hintFace}>
        <Text style={styles.hintEmoji}>🙈</Text>
      </View>
      <View style={styles.hintWords}>
        <Text style={styles.hintText} numberOfLines={2}>
          {words}
        </Text>
        <Text style={styles.when}>{when}</Text>
      </View>
    </View>
  );
}

function Summary({ views }: { views: ProfileViews }) {
  return (
    <View style={styles.summary}>
      <Text style={styles.summaryNumber}>{views.people}</Text>
      <Text style={styles.summaryText}>
        {views.people === 1 ? 'person' : 'people'} viewed your profile in the last 30 days
        {views.visits > views.people ? ` (${views.visits} visits)` : ''}
      </Text>
      <Text style={styles.private}>🔒 Only you can see this</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    marginTop: space.xxl,
  },
  // The "📸 N profile screenshots ›" row above the views.
  shots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.lg,
    marginTop: space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  shotsText: {
    ...font.body,
    fontWeight: '800',
  },
  grow: {
    flex: 1,
  },
  // "2 new", next to the arrow.
  shotsNew: {
    ...font.small,
    color: colors.accent,
    fontWeight: '800',
  },
  bellText: {
    ...font.small,
    color: colors.text,
    flex: 1,
  },
  bellAction: {
    ...font.small,
    color: colors.accent,
    fontWeight: '800',
  },
  list: {
    padding: space.lg,
    gap: space.sm,
    flexGrow: 1,
  },
  summary: {
    alignItems: 'center',
    gap: space.xs,
    marginBottom: space.md,
  },
  summaryNumber: {
    ...font.heading,
    fontSize: 40,
  },
  summaryText: {
    ...font.body,
    textAlign: 'center',
  },
  private: {
    ...font.small,
    textAlign: 'center',
  },
  meta: {
    alignItems: 'flex-end',
    gap: 2,
  },
  when: {
    ...font.small,
  },
  repeat: {
    ...font.small,
    color: colors.text,
    fontWeight: '800',
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
  },
  hintFace: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintEmoji: {
    fontSize: 22,
  },
  hintWords: {
    flex: 1,
    gap: 2,
  },
  hintText: {
    ...font.body,
    fontWeight: '800',
  },
  more: {
    ...font.small,
    textAlign: 'center',
    marginTop: space.sm,
  },
  upsell: {
    gap: space.md,
    marginTop: space.lg,
    alignItems: 'stretch',
  },
  upsellText: {
    ...font.body,
    fontWeight: '800',
    textAlign: 'center',
  },
  unlockingText: {
    ...font.small,
    textAlign: 'center',
  },
});
