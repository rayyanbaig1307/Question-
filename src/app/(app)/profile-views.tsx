import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { HiddenPersonRow } from '@/components/HiddenPersonRow';
import { PersonRow } from '@/components/PersonRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { fetchMyProfileViews, fetchProfileScreenshots, viewHintText, type ProfileViews, type ViewHint } from '@/lib/insights';
import { refreshServerPlus, useServerPlus, useStorePlus } from '@/lib/plus';
import { timeAgo } from '@/lib/time';
import { colors, font, radius, space } from '@/theme';

// 👀 Who viewed your profile in the last 30 days. Everyone sees how many; Glimpse+ shows who.
// Without Glimpse+ each viewer gives one small clue ("L•••• viewed you") – never who it is.
// The server decides who sees the names. Right after buying, the App Store knows a few seconds before the
// server does: then this screen says "Unlocking your Glimpse+…" instead of asking you to buy it again.
export default function ProfileViewsScreen() {
  // undefined = loading, null = couldn't load.
  const [views, setViews] = useState<ProfileViews | null | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  // 📸 How many screenshots of your profile (tap to see who, with Glimpse+). Not shown when there are none.
  const [shots, setShots] = useState(0);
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
      fetchProfileScreenshots().then((found) => {
        if (current && found) setShots(found.screenshots);
      });
      return () => {
        current = false;
      };
    }, [storePlus, serverPlus]),
  );

  // Pull down to refresh.
  async function refresh() {
    setRefreshing(true);
    const [loaded, found] = await Promise.all([fetchMyProfileViews(), fetchProfileScreenshots(), refreshServerPlus()]);
    setViews(loaded);
    if (found) setShots(found.screenshots);
    setRefreshing(false);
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
    // Free: the count, with the faces hidden. (The server doesn't send names without Glimpse+.)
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
                <Text style={styles.upsellText}>⏳ Unlocking your Glimpse+…</Text>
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
      {shots > 0 ? (
        <Pressable
          style={styles.shots}
          onPress={() => router.push({ pathname: '/screenshots/[id]', params: { id: 'profile' } })}
          accessibilityRole="button"
          accessibilityLabel="See who took screenshots of your profile">
          <Text style={styles.shotsText}>
            📸 {shots} profile {shots === 1 ? 'screenshot' : 'screenshots'}
          </Text>
          <Text style={styles.shotsText}>›</Text>
        </Pressable>
      ) : null}
      {body}
    </View>
  );
}

// One viewer without Glimpse+: the face stays hidden, with one small clue and how long ago.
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
    justifyContent: 'space-between',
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
