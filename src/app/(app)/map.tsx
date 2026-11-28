import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Dimensions, Linking, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import MapView, { Marker, type LatLng } from 'react-native-maps';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { DownNowRow } from '@/components/DownNow';
import { IconButton } from '@/components/IconButton';
import { useOverlays } from '@/components/Overlays';
import { PullUpMapRow } from '@/components/PullUp';
import { SafeEdge } from '@/components/SafeEdge';
import { useMe } from '@/lib/auth';
import { downLabel, listenForDownNow, useDownNow } from '@/lib/downNow';
import { friendlyError } from '@/lib/errors';
import { fetchMapLocations, setLocationSharing, type FriendLocation } from '@/lib/location';
import { usePlans } from '@/lib/plans';
import { PULL_UP_MAX_FRIENDS, usePullUps } from '@/lib/pullUp';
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
// Room for the close button and the title at the top.
const ROOM_AT_TOP = 160;
// On a small phone the card (with Pull up and Down now in it) is a big part of the screen. However tall it is, at
// least this much map is left to zoom everyone into, so they don't pile up in a thin strip.
const LEAST_MAP_TO_FIT = 160;
function roomAtBottom(cardArea: number) {
  const wanted = Math.max(LEAST_ROOM_AT_BOTTOM, cardArea + BUBBLE_ROOM);
  const most = Dimensions.get('window').height - ROOM_AT_TOP - LEAST_MAP_TO_FIT;
  return Math.max(0, Math.min(wanted, most));
}
// The card got at least this much taller after the first zoom (Down now's row came in a moment later): zoom again.
const GREW_A_LOT = 40;

function fitEveryone(map: MapView | null, points: LatLng[], bottom: number) {
  map?.fitToCoordinates(points, { edgePadding: { top: ROOM_AT_TOP, right: 80, bottom, left: 80 }, animated: true });
}

// The friend map: see friends who share their location. You stay hidden unless you turn sharing on.
// Friends who are down now 🟢 get a green ring. (Ghost mode means no spot on the map at all, so a friend who is down
// but hidden never shows here – only in the friends list.)
// Pull up 📍: while the server has it, tapping a friend's bubble picks them (an orange ring with a ✓), and the card at
// the bottom invites the friends you picked. Without Pull up, tapping a bubble opens their profile, as before.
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
  const pull = usePullUps(userId);
  // Plans 📋: a button at the top right opens the Plans board (only once the server has it).
  const plans = usePlans(userId);
  // The friends picked for a pull up (by tapping their bubbles).
  const [picked, setPicked] = useState<Set<string>>(() => new Set());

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
  // Only friends who still have a bubble stay picked (someone who went hidden drops off).
  const pickedSpots = pull.available ? friendSpots.filter((spot) => picked.has(spot.user_id)) : [];
  const pickedIds = new Set(pickedSpots.map((spot) => spot.user_id));

  // Tapping a friend's bubble: picks them for a pull up (or takes them off again). Without Pull up: their profile.
  function tapFriend(friendId: string) {
    if (!pull.available) {
      router.push(`/profile/${friendId}`);
      return;
    }
    const next = new Set(pickedIds);
    if (next.has(friendId)) {
      next.delete(friendId);
    } else {
      if (next.size >= PULL_UP_MAX_FRIENDS) {
        showToast(`You can invite up to ${PULL_UP_MAX_FRIENDS} friends at a time`);
        return;
      }
      next.add(friendId);
    }
    Haptics.selectionAsync();
    setPicked(next);
  }

  // "Pull up (2)": the invite, with the picked friends ticked.
  function startPullUp() {
    router.push({ pathname: '/pull-up/new', params: { friends: pickedSpots.map((spot) => spot.user_id).join(',') } });
    setPicked(new Set());
  }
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
        // Android moves the map to a bubble you tap. Tapping picks friends for a pull up now (you stay on the map),
        // so the map stays still – otherwise every pick slides the other friends away.
        moveOnMarkerPress={false}
        showsMyLocationButton={false}>
        {(spots ?? []).map((spot) => {
          const isMe = spot.user_id === userId;
          const name = isMe ? 'You' : spot.profile?.display_name || spot.profile?.username || 'Friend';
          const until = isMe ? down.mine : down.friends.get(spot.user_id);
          const isPicked = !isMe && pickedIds.has(spot.user_id);
          return (
            <Marker
              key={spot.user_id}
              coordinate={{ latitude: spot.latitude, longitude: spot.longitude }}
              anchor={{ x: 0.5, y: 0.5 }}
              onPress={() => !isMe && tapFriend(spot.user_id)}>
              <View style={styles.marker}>
                <View
                  style={[
                    styles.markerRing,
                    isMe && styles.markerRingMe,
                    until ? styles.markerRingDown : null,
                    isPicked ? styles.markerRingPicked : null,
                  ]}>
                  <Avatar path={spot.profile?.avatar_path} name={name} size={44} />
                  {isPicked ? (
                    <View style={styles.pickedBadge}>
                      <Ionicons name="checkmark" size={12} color={colors.white} />
                    </View>
                  ) : null}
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
          {/* Two pieces, so on a narrow phone the line breaks at the "·" ("5 friends sharing" / "· 3 down now"). */}
          <View style={styles.subtitleRow}>
            <Text style={styles.subtitle}>{spots === null ? 'Loading…' : sharingText}</Text>
            {spots !== null && downOnMap > 0 ? <Text style={styles.subtitle}>{` · ${downOnMap} down now`}</Text> : null}
          </View>
        </View>
        {/* Plans 📋 (in the empty space on the right, so the card at the bottom and the zoom stay the same). The same 📋
            as on Home, so it's clear what it opens. */}
        {plans.available ? (
          <Pressable
            onPress={() => {
              Haptics.selectionAsync();
              router.push('/plans');
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Plans board"
            style={styles.plansButton}>
            <Text style={styles.plansEmoji} allowFontScaling={false}>
              📋
            </Text>
          </Pressable>
        ) : (
          <View style={styles.topSpacer} />
        )}
      </SafeEdge>

      <SafeEdge edge="bottom" style={styles.bottom} pointerEvents="box-none" onLayout={cardLaidOut}>
        <View style={styles.card}>
          {/* Pull up 📍 and Down now 🟢 (each hidden until the server has it). */}
          <PullUpMapRow
            picked={pickedSpots}
            onGo={startPullUp}
            onProfile={() => pickedSpots[0] && router.push(`/profile/${pickedSpots[0].user_id}`)}
          />
          <DownNowRow hiddenOnMap={!sharing} plain />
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
  // Picked for a pull up 📍 (an orange ring and a ✓).
  markerRingPicked: {
    backgroundColor: colors.orange,
  },
  pickedBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.orange,
    borderWidth: 2,
    borderColor: colors.bg,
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
  // The name tags are always dark, so their words are always white (also in Light).
  labelTime: {
    color: colors.white,
    opacity: 0.7,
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
  // The pill is always dark (on a dark map), so its words are always white (also in Light).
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
  // Like the close button on the left.
  plansButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlayStrong,
  },
  plansEmoji: {
    fontSize: 20,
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
