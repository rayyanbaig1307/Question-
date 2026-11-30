import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Circle, Marker } from 'react-native-maps';

import { Avatar } from '@/components/Avatar';
import { MyMapPanel } from '@/components/map/MyMapPanel';
import { useMe } from '@/lib/auth';
import { fetchMapLocations } from '@/lib/location';
import { whereAmI } from '@/lib/worldMap';
import { useMapTitle } from '@/lib/mapTitle';
import { colors } from '@/theme';

const WHOLE_WORLD = { latitude: 25, longitude: 0, latitudeDelta: 120, longitudeDelta: 120 };
const NEAR_ME = { latitudeDelta: 0.25, longitudeDelta: 0.25 };

// 🏆 My map: your own colourful map with your bubble on it, and your three counters (components/map/MyMapPanel.tsx).
// Your bubble is where friends see you: your spot (or the middle of your rough area) while you share. Hidden: the
// map just opens where the phone is – that is only used to move the map, and nothing is saved.
export default function MyMap() {
  const { userId, profile } = useMe();
  const mapRef = useRef<MapView>(null);
  const place = useMapTitle();
  const [mine, setMine] = useState<{ latitude: number; longitude: number; rough: boolean } | null>(null);

  useEffect(() => {
    let current = true;
    void (async () => {
      const spots = await fetchMapLocations().catch(() => []);
      const own = spots.find((spot) => spot.user_id === userId);
      const here = own ? { latitude: own.latitude, longitude: own.longitude } : await whereAmI();
      if (!current || !here) return;
      if (own) setMine({ ...here, rough: own.rough === true });
      mapRef.current?.animateToRegion({ ...here, ...NEAR_ME }, 600);
    })();
    return () => {
      current = false;
    };
  }, [userId]);

  return (
    <View style={styles.fill}>
      <StatusBar style="light" />
      <MyMapPanel title={place.title}>
        <MapView
          ref={mapRef}
          style={StyleSheet.absoluteFill}
          initialRegion={WHOLE_WORLD}
          userInterfaceStyle="light"
          toolbarEnabled={false}
          showsMyLocationButton={false}
          onRegionChangeComplete={place.mapStopped}>
          {mine?.rough ? (
            <Circle center={mine} radius={1100} fillColor="rgba(255, 255, 255, 0.35)" strokeColor="rgba(255, 255, 255, 0.9)" strokeWidth={2} />
          ) : null}
          {mine ? (
            <Marker coordinate={mine} anchor={{ x: 0.5, y: 0.5 }} accessibilityLabel={mine.rough ? 'You, in your rough area' : 'You'}>
              <View style={styles.bubble}>
                <Avatar path={profile?.avatar_path} name={profile?.display_name || profile?.username} size={52} />
              </View>
            </Marker>
          ) : null}
        </MapView>
      </MyMapPanel>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  bubble: {
    padding: 4,
    borderRadius: 34,
    backgroundColor: colors.white,
  },
});
