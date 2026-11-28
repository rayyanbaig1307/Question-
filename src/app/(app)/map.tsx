import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import MapView, { Marker, type LatLng } from 'react-native-maps';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { DownNowRow } from '@/components/DownNow';
import { IconButton } from '@/components/IconButton';
import { useOverlays } from '@/components/Overlays';
import { SafeEdge } from '@/components/SafeEdge';
import { useMe } from '@/lib/auth';
import { downLabel, listenForDownNow, useDownNow } from '@/lib/downNow';
import { friendlyError } from '@/lib/errors';
import { fetchMapLocations, setLocationSharing, type FriendLocation } from '@/lib/location';
import { supabase } from '@/lib/supabase';
import { timeAgo } from '@/lib/time';
import { colors, font, radius, space } from '@/theme';

// Each visit gets its own channel name – two listeners on the same name break the realtime library (docs/HANDOFF.md).
let mapListener = 0;

const WHOLE_WORLD = { latitude: 25, longitude: 0, latitudeDelta: 120, longitudeDelta: 120 };

// Zooming so everyone fits keeps them clear of the card at the bottom: the card's height (with the space around it),
// plus room for a bubble and its name tag, and never less than before Down now made the card taller.
const LEAST_ROOM_AT_BOTTOM = 260;
const BUBBLE_ROOM = 80;
const roomAtBottom = (cardArea: number) => Math.max(LEAST_ROOM_AT_BOTTOM, cardArea + BUBBLE_ROOM);
// The card got at least this much taller after the first zoom (Down now's row came in a moment later): zoom again.
const GREW_A_LOT = 40;

function fitEveryone(map: MapView | null, points: LatLng[], bottom: number) {
  map?.fitToCoordinates(points, { edgePadding: { top: 160, right: 80, bottom, left: 80 }, animated: true });
}

// The friend map: see friends who share their location. You stay hidden unless you turn sharing on.
// Friends who are down now 🟢 get a green ring. (Ghost mode means no spot on the map at all, so a friend who is down
// but hidden never shows here – only in the friends list.)
export default function FriendMap() {
  const { userId, profile, setProfile } = useMe();
  const { showToast } = useOverlays();
  const mapRef = useRef<MapView>(null);
  const zoomedIn = useRef(false);
  // How tall the card at the bottom is (with the space around it), and the last zoom: who it fitted, how much room it
  // left at the bottom, and whether it was already done again once because the card grew.
  const cardArea = useRef(0);
  const lastFit = useRef<{ points: LatLng[]; bottom: number; again: boolean } | null>(null);
  const [spots, setSpots] = useState<FriendLocation[] | null>(null);
  const [busy, setBusy] = useState(false);
  const sharing = profile?.location_sharing ?? false;
  const down = useDownNow(userId);

  const load = useCallback(() => {
    fetchMapLocations()
      .then((found) => {
        setSpots(found);
        // The first time, zoom so everyone fits on screen.
        if (!zoomedIn.current && found.length > 0) {
          zoomedIn.current = true;
          const points = found.map((spot) => ({ latitude: spot.latitude, longitude: spot.longitude }));
          const bottom = roomAtBottom(cardArea.current);
          lastFit.current = { points, bottom, again: false };
          fitEveryone(mapRef.current, points, bottom);
        }
      })
      .catch(() => setSpots((current) => current ?? []));
  }, []);

  // Load now, and move friends around live when they update their spot. Down now listens on a channel of its own.
  useFocusEffect(
    useCallback(() => {
      load();
      const stopDown = listenForDownNow(userId);
      const channel = supabase
        .channel(`map-${userId}-${++mapListener}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, load)
        .subscribe();
      return () => {
        stopDown();
        supabase.removeChannel(channel);
      };
    }, [load, userId]),
  );

  // The card was drawn (or changed size). If it grew a lot after the first zoom, zoom once more so nobody is hidden
  // under it.
  function cardLaidOut(event: LayoutChangeEvent) {
    cardArea.current = event.nativeEvent.layout.height;
    const last = lastFit.current;
    const bottom = roomAtBottom(cardArea.current);
    if (last && !last.again && bottom >= last.bottom + GREW_A_LOT) {
      lastFit.current = { points: last.points, bottom, again: true };
      fitEveryone(mapRef.current, last.points, bottom);
    }
  }

  async function toggleSharing() {
    setBusy(true);
    try {
      const updated = await setLocationSharing(userId, !sharing);
      if (!updated) {
        Alert.alert(
          'Location is turned off for Peekaboo',
          'To share your spot with friends, allow location in your phone settings.',
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() },
          ],
        );
        return;
      }
      setProfile(updated);
      zoomedIn.current = false;
      load();
      showToast(updated.location_sharing ? '👀 Your friends can see you now' : "🙈 You're hidden on the map");
    } catch (error) {
      Alert.alert('Could not change it', friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  const friendSpots = (spots ?? []).filter((spot) => spot.user_id !== userId);
  const friendsOnMap = friendSpots.length;
  // Friends on the map who are down now.
  const downOnMap = friendSpots.filter((spot) => down.friends.has(spot.user_id)).length;
  const sharingText = friendsOnMap === 1 ? '1 friend sharing' : `${friendsOnMap} friends sharing`;

  return (
    <View style={styles.fill}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={WHOLE_WORLD}
        userInterfaceStyle="dark"
        toolbarEnabled={false}
        showsMyLocationButton={false}>
        {(spots ?? []).map((spot) => {
          const isMe = spot.user_id === userId;
          const name = isMe ? 'You' : spot.profile?.display_name || spot.profile?.username || 'Friend';
          const until = isMe ? down.mine : down.friends.get(spot.user_id);
          return (
            <Marker
              key={spot.user_id}
              coordinate={{ latitude: spot.latitude, longitude: spot.longitude }}
              anchor={{ x: 0.5, y: 0.5 }}
              onPress={() => !isMe && router.push(`/profile/${spot.user_id}`)}>
              <View style={styles.marker}>
                <View style={[styles.markerRing, isMe && styles.markerRingMe, until ? styles.markerRingDown : null]}>
                  <Avatar path={spot.profile?.avatar_path} name={name} size={44} />
                </View>
                <View style={styles.label}>
                  <Text style={styles.labelName} numberOfLines={1}>
                    {name}
                  </Text>
                  <Text style={styles.labelTime}>{timeAgo(spot.updated_at)}</Text>
                  {until ? (
                    <Text style={styles.labelDown} numberOfLines={1}>
                      {downLabel(until, true)}
                    </Text>
                  ) : null}
                </View>
              </View>
            </Marker>
          );
        })}
      </MapView>

      <SafeEdge edge="top" style={styles.top} pointerEvents="box-none">
        <IconButton icon="close" label="Close map" background={colors.overlayStrong} onPress={() => router.back()} />
        <View style={styles.titlePill}>
          <Text style={styles.title}>Friend Map</Text>
          <Text style={styles.subtitle}>
            {spots === null ? 'Loading…' : downOnMap > 0 ? `${sharingText} · ${downOnMap} down now` : sharingText}
          </Text>
        </View>
        <View style={styles.topSpacer} />
      </SafeEdge>

      <SafeEdge edge="bottom" style={styles.bottom} pointerEvents="box-none" onLayout={cardLaidOut}>
        <View style={styles.card}>
          {/* Down now 🟢 (hidden until the server has it). */}
          <DownNowRow hiddenOnMap={!sharing} />
          <Pressable style={styles.cardRow} onPress={toggleSharing} disabled={busy}>
            <Text style={styles.cardEmoji}>{sharing ? '👀' : '🙈'}</Text>
            <View style={styles.cardText}>
              <Text style={styles.cardTitle}>{sharing ? 'Friends can see you' : "You're hidden"}</Text>
              <Text style={styles.cardSubtitle}>
                {sharing
                  ? 'Only your friends can see your spot. It updates when you open the app.'
                  : 'Nobody can see where you are.'}
              </Text>
            </View>
          </Pressable>
          <Button
            title={sharing ? 'Hide me' : 'Show me to my friends'}
            icon={sharing ? 'eye-off' : 'location'}
            variant={sharing ? 'secondary' : 'primary'}
            loading={busy}
            onPress={toggleSharing}
          />
        </View>
      </SafeEdge>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  marker: {
    alignItems: 'center',
  },
  markerRing: {
    padding: 3,
    borderRadius: 30,
    backgroundColor: colors.purple,
  },
  markerRingMe: {
    backgroundColor: colors.pink,
  },
  // Down now 🟢
  markerRingDown: {
    backgroundColor: colors.green,
  },
  label: {
    marginTop: 4,
    backgroundColor: colors.overlayStrong,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    alignItems: 'center',
    maxWidth: 120,
  },
  labelName: {
    color: colors.white,
    fontWeight: '800',
    fontSize: 12,
  },
  labelTime: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '600',
  },
  labelDown: {
    color: colors.green,
    fontSize: 10,
    fontWeight: '800',
  },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  titlePill: {
    alignItems: 'center',
    backgroundColor: colors.overlayStrong,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
  },
  title: {
    ...font.body,
    fontWeight: '900',
  },
  subtitle: {
    ...font.small,
    fontSize: 12,
  },
  topSpacer: {
    width: 44,
  },
  bottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: space.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.md,
    boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  cardEmoji: {
    fontSize: 32,
  },
  cardText: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    ...font.heading,
    fontSize: 18,
  },
  cardSubtitle: {
    ...font.small,
  },
});
