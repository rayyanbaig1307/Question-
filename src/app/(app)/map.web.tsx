import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type ViewProps } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { IconButton } from '@/components/IconButton';
import { PlansRow } from '@/components/Plans';
import { PullUpButton } from '@/components/PullUp';
import { SafeEdge } from '@/components/SafeEdge';
import { useMe } from '@/lib/auth';
import { downLabel, refreshDownNow, useDownNow } from '@/lib/downNow';
import { fetchMapLocations, type FriendLocation } from '@/lib/location';
import { timeAgo } from '@/lib/time';
import { colors, font, radius, space } from '@/theme';

// The friend map, for the web version of the app.
// The real map (map.tsx) uses the phone's own map, which a web browser doesn't have – loading it in a
// browser crashes the app. Here we show the same friends as a simple list instead.
// Turning your own sharing on or off is done in the phone app. Friends who are down now 🟢 say so (read only).
// Pull up 📍: a row to invite friends to a plan (picked from a list on the next screen). Plans 📋: a row that opens the
// Plans tab. A list has nothing to zoom, so "open on my area" is only on the phone map (map.tsx).
// `embedded`: the Pull up tab on Home (no ✕, under Home's top bar; `bottomSpace` keeps the list clear of the tab bar).
// It only loads while `active`.
export function FriendMapView({ embedded = false, active = true, bottomSpace = 0 }: {
  embedded?: boolean;
  active?: boolean;
  bottomSpace?: number;
}) {
  const { userId } = useMe();
  const [spots, setSpots] = useState<FriendLocation[] | null>(null);
  // (Loaded below each time the page opens.)
  const down = useDownNow(userId, false);

  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      let cancelled = false;
      fetchMapLocations()
        .then((found) => !cancelled && setSpots(found))
        .catch(() => !cancelled && setSpots((current) => current ?? []));
      void refreshDownNow(userId, true);
      return () => {
        cancelled = true;
      };
    }, [active, userId]),
  );

  // Friends who are down now go first, like on My friends (each keeps its place otherwise).
  const friends = (spots ?? [])
    .filter((spot) => spot.user_id !== userId)
    .sort((a, b) => Number(down.friends.has(b.user_id)) - Number(down.friends.has(a.user_id)));
  const downCount = friends.filter((spot) => down.friends.has(spot.user_id)).length;
  const sharingText = friends.length === 1 ? '1 friend sharing' : `${friends.length} friends sharing`;

  return (
    <View style={styles.fill}>
      <TopEdge embedded={embedded} style={styles.top}>
        {embedded ? (
          <View style={styles.topSpacer} />
        ) : (
          <IconButton icon="close" label="Close map" background={colors.overlayStrong} onPress={() => router.back()} />
        )}
        <View style={styles.titlePill}>
          <Text style={styles.title}>Friend Map</Text>
          {/* Two pieces, so on a narrow phone the line breaks at the "·" ("5 friends sharing" / "· 3 down now"). */}
          <View style={styles.subtitleRow}>
            <Text style={styles.subtitle}>{spots === null ? 'Loading…' : sharingText}</Text>
            {spots !== null && downCount > 0 ? <Text style={styles.subtitle}>{` · ${downCount} down now`}</Text> : null}
          </View>
        </View>
        <View style={styles.topSpacer} />
      </TopEdge>

      <ScrollView contentContainerStyle={[styles.list, bottomSpace > 0 && { paddingBottom: bottomSpace + space.lg }]}>
        <Text style={styles.note}>
          🗺️ The map itself works in the Peekaboo phone app. That&apos;s also where you choose to show or hide your spot.
        </Text>
        <PullUpButton />
        <PlansRow fromHome={embedded} />
        {friends.map((spot) => {
          const name = spot.profile?.display_name || spot.profile?.username || 'Friend';
          const until = down.friends.get(spot.user_id);
          return (
            <Pressable
              key={spot.user_id}
              style={styles.row}
              accessibilityRole="button"
              accessibilityLabel={`${name}, seen ${timeAgo(spot.updated_at)}${until ? `, ${downLabel(until).replace(/^🟢\s*/, '')}` : ''}`}
              onPress={() => router.push(`/profile/${spot.user_id}`)}>
              <Avatar path={spot.profile?.avatar_path} name={name} size={44} />
              <View style={styles.rowText}>
                <Text style={styles.rowName} numberOfLines={1}>
                  {name}
                </Text>
                <Text style={styles.rowTime}>{timeAgo(spot.updated_at)}</Text>
                {until ? <Text style={styles.rowDown}>{downLabel(until)}</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  // It can get narrower on a small phone (its line then takes two rows), so it never runs into the buttons beside it.
  titlePill: {
    flexShrink: 1,
    marginHorizontal: space.sm,
    alignItems: 'center',
    backgroundColor: colors.overlayStrong,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
  },
  // The pill is always dark, so its words are always white (also in Light).
  title: {
    ...font.body,
    fontWeight: '900',
    color: colors.white,
  },
  subtitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  subtitle: {
    ...font.small,
    fontSize: 12,
    color: colors.white,
    opacity: 0.75,
    textAlign: 'center',
  },
  topSpacer: {
    width: 44,
  },
  list: {
    padding: space.lg,
    gap: space.md,
  },
  note: {
    ...font.small,
    textAlign: 'center',
    marginBottom: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: space.md,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowName: {
    ...font.body,
    fontWeight: '800',
  },
  rowTime: {
    ...font.small,
    fontSize: 12,
  },
  rowDown: {
    ...font.small,
    fontSize: 12,
    color: colors.greenText,
    fontWeight: '800',
  },
});

function TopEdge({ embedded, ...rest }: ViewProps & { embedded: boolean }) {
  return embedded ? <View {...rest} /> : <SafeEdge edge="top" {...rest} />;
}

// The screen itself (with a ✕). Home's Pull up tab shows FriendMapView embedded.
export default function FriendMapWeb() {
  return <FriendMapView />;
}
