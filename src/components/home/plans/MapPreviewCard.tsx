import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Circle, Marker } from 'react-native-maps';

import { PillButton } from '@/components/ui/PillButton';
import type { FriendLocation } from '@/lib/location';
import { whereAmI } from '@/lib/worldMap';
import { colors, font, gradients, radius, space } from '@/theme';
import { friendSpots, onMapWords, previewCentre, previewRegion } from './mapPreview';

// How much the words may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;
// A rough area is about 2 km wide (the server's squares) – the same soft blob as on the friend map.
const ROUGH_AREA_RADIUS_M = 1100;
const MAP_HEIGHT = 160;
const PIN_SIZE = 28;

// A pin is the friend's first letter on a plain dot – never a photo. Android draws a pin once, as a still picture,
// when it can't follow changes (tracksViewChanges off): a photo still loading then would leave the pin blank. A
// letter is there from the first moment. (Array.from keeps an emoji whole.)
export function pinLetter(name: string): string {
  return (Array.from(name.trim())[0] ?? '?').toUpperCase();
}

// 🗺️ The small map on the Plans tab: your city with the friends who share their spot. It can't be moved or zoomed –
// a tap anywhere opens the Friend Map. Centred on your own saved spot, else where the phone is (only if Peekaboo may
// already use the location – it never asks here), else the biggest group of friends; always city-sized, never the
// whole Earth (mapPreview.ts). A friend who shares only a rough area (everyone under 18) is a soft circle, not a pin. A pin is a letter, never a
// photo (pinLetter: a photo could come out blank on Android).
// Nobody sharing: still your own city when Peekaboo knows where you are, with "No friends on the map yet." and Invite
// friends; when it doesn't know, the words with Invite friends and Open the map.
// `visible`: the Plans tab is on screen. The map is only there while it is (a hidden page draws no map).
// `spots`: everyone on your map (lib/location.ts fetchMapLocations, loaded by the page); null while loading.
// `failed`: the spots couldn't be loaded (no signal) – never "nobody" then.
// The web version is MapPreviewCard.web.tsx (a browser has no phone map).
export function MapPreviewCard({ me, visible, spots, failed }: {
  me: string;
  visible: boolean;
  spots: readonly FriendLocation[] | null;
  failed: boolean;
}) {
  const friends = friendSpots(spots, me);
  const mineSaved = (spots ?? []).some((spot) => spot.user_id === me);
  // Where the phone is, only when there is no saved spot of yours. Asked each time the tab comes on screen.
  const [phone, setPhone] = useState<{ latitude: number; longitude: number } | null>(null);
  // (Also with no friends on the map: then the card still shows your own city, so it never looks empty.)
  const wantsPhone = visible && spots !== null && !mineSaved;
  useEffect(() => {
    if (!wantsPhone) return;
    let current = true;
    void whereAmI().then((here) => {
      if (current) setPhone(here);
    });
    return () => {
      current = false;
    };
  }, [wantsPhone]);

  const openMap = () => {
    Haptics.selectionAsync();
    router.push('/map');
  };

  if (spots === null && !failed) {
    // Loading: the same space, so the page doesn't jump.
    return <View style={[styles.card, styles.placeholder]} accessibilityElementsHidden importantForAccessibility="no" />;
  }

  if (failed && spots === null) {
    return (
      <Pressable style={({ pressed }) => [styles.card, styles.textCard, pressed && styles.pressed]} onPress={openMap} accessibilityRole="button" accessibilityLabel="Open the Friend Map">
        <Text style={styles.title} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          🗺️ Friend Map
        </Text>
        <Text style={styles.note} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          Couldn&apos;t load the map. Tap to open it.
        </Text>
      </Pressable>
    );
  }

  const centre = previewCentre(spots, me, phone);
  const invite = () => router.push('/invite-friends');

  if (friends.length === 0 && !centre) {
    // Nobody on the map, and Peekaboo doesn't know where you are (no saved spot, location not allowed): words only.
    // The Friend Map is still one tap away – that's where you can share your own spot.
    return (
      <View style={[styles.card, styles.textCard]}>
        <Text style={styles.title} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          🗺️ No friends on the map yet.
        </Text>
        <View style={styles.buttons}>
          <PillButton title="Invite friends" tone="soft" small icon="paper-plane" onPress={invite} />
          <PillButton title="Open the map" tone="soft" small icon="map" onPress={openMap} />
        </View>
      </View>
    );
  }

  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={openMap}
      accessibilityRole="button"
      accessibilityLabel={`Friend Map, ${onMapWords(friends.length)}`}
      accessibilityHint="Opens the Friend Map">
      {/* Touches go to the card, never the map: it can't be dragged, and it can't steal the page's scrolling. */}
      <View style={styles.map} pointerEvents="none">
        {visible && centre ? (
          <MapView
            style={StyleSheet.absoluteFill}
            region={previewRegion(centre)}
            scrollEnabled={false}
            zoomEnabled={false}
            rotateEnabled={false}
            pitchEnabled={false}
            toolbarEnabled={false}
            showsMyLocationButton={false}
            showsUserLocation={false}
            showsCompass={false}
            showsPointsOfInterests={false}
            mapType="standard"
            userInterfaceStyle="dark"
            // A still picture of the map on Android (lighter, and no gestures at all); kept between visits on iPhone.
            liteMode={Platform.OS === 'android'}
            cacheEnabled={Platform.OS === 'ios'}>
            {friends.map((spot) => {
              const name = spot.profile?.display_name || spot.profile?.username || 'Friend';
              return spot.rough ? (
                <Circle
                  key={spot.user_id}
                  center={{ latitude: spot.latitude, longitude: spot.longitude }}
                  radius={ROUGH_AREA_RADIUS_M}
                  fillColor="rgba(120, 86, 255, 0.22)"
                  strokeColor="rgba(120, 86, 255, 0.7)"
                  strokeWidth={1.5}
                />
              ) : (
                <Marker
                  key={spot.user_id}
                  coordinate={{ latitude: spot.latitude, longitude: spot.longitude }}
                  anchor={{ x: 0.5, y: 0.5 }}
                  tracksViewChanges={false}>
                  <View style={styles.pin}>
                    <Text style={styles.pinLetter} allowFontScaling={false}>
                      {pinLetter(name)}
                    </Text>
                  </View>
                </Marker>
              );
            })}
          </MapView>
        ) : null}
      </View>
      {friends.length === 0 ? (
        // Your own city with nobody on it yet.
        <View style={styles.footer}>
          <Text style={styles.footerText} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            🗺️ No friends on the map yet.
          </Text>
          <PillButton title="Invite friends" tone="soft" small icon="paper-plane" onPress={invite} />
        </View>
      ) : (
        <View style={styles.footer}>
          <Text style={styles.footerText} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            🗺️ {onMapWords(friends.length)}
          </Text>
          <Text style={styles.open} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            Open ›
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  placeholder: {
    height: MAP_HEIGHT + 44,
  },
  textCard: {
    padding: space.lg,
    gap: space.md,
    alignItems: 'flex-start',
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  pressed: {
    opacity: 0.8,
  },
  map: {
    height: MAP_HEIGHT,
    backgroundColor: colors.border,
  },
  pin: {
    width: PIN_SIZE,
    height: PIN_SIZE,
    borderRadius: PIN_SIZE / 2,
    borderWidth: 2,
    borderColor: colors.white,
    // The same colour as a person with no photo (the letter in white on gradients.ocean).
    backgroundColor: gradients.ocean[0],
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinLetter: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    minHeight: 44,
  },
  footerText: {
    ...font.label,
    color: colors.text,
    flexShrink: 1,
  },
  open: {
    ...font.label,
  },
  title: {
    ...font.body,
    fontWeight: '700',
  },
  note: {
    ...font.small,
  },
});
