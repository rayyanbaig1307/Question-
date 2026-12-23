import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
import { useMe } from '@/lib/auth';
import { clearMyPlaces, fetchMapStats, fetchRanking, type MapStats, type RankingRow } from '@/lib/checkIns';
import { friendlyError } from '@/lib/errors';
import { colors, font, radius, space } from '@/theme';

// Peekaboo's own pink → purple, see-through, laid over the map so it's "your colourful map".
const TINT = ['rgba(255, 79, 154, 0.55)', 'rgba(155, 92, 255, 0.6)'] as const;

// 🏆 My map: everything on top of the map – the tint, the title, the close button and the three counters:
//   📍 check-ins this week · 🏙️ places (the cities of your own check-ins) · 🏆 your place among your friends.
// Tap "places" for the list of cities (with "Clear my places"), tap the trophy for the friends ranking.
// The ranking is you and your friends only, by check-ins since Monday; people hidden from the map aren't in it.
// `children`: the map itself (the phone app) – the web has none.
export function MyMapPanel({ title, children }: { title: string; children?: ReactNode }) {
  const { userId } = useMe();
  const { showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  // undefined: loading. null: the server doesn't have My map.
  const [stats, setStats] = useState<MapStats | null | undefined>(undefined);
  const [ranking, setRanking] = useState<RankingRow[] | null>(null);
  const [sheet, setSheet] = useState<'ranking' | 'places' | null>(null);

  const load = useCallback(() => {
    fetchMapStats()
      .then(setStats)
      .catch(() => setStats((current) => current));
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  function openRanking() {
    Haptics.selectionAsync();
    setSheet('ranking');
    setRanking(null);
    fetchRanking()
      .then(setRanking)
      .catch((error) => {
        setSheet(null);
        showToast(`Couldn't load the ranking – ${friendlyError(error)}`);
      });
  }

  function clearPlaces() {
    Alert.alert('Clear my places?', 'The list of cities you checked in from is forgotten. This week\'s check-ins still count.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          try {
            await clearMyPlaces(userId);
            setSheet(null);
            load();
            showToast('Your places are cleared');
          } catch (error) {
            Alert.alert('Could not clear them', friendlyError(error));
          }
        },
      },
    ]);
  }

  const rank = stats?.rank ?? null;
  return (
    <View style={styles.fill}>
      {children}
      <LinearGradient colors={TINT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />

      <View style={[styles.top, { paddingTop: insets.top + space.sm }]} pointerEvents="box-none">
        <View style={styles.titles} pointerEvents="none">
          <Text style={styles.kicker}>MY MAP</Text>
          <Text style={styles.title} numberOfLines={2} accessibilityRole="header">
            {title}
          </Text>
        </View>
        <Pressable onPress={() => router.back()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close my map" style={styles.close}>
          <Ionicons name="close" size={24} color={colors.white} />
        </Pressable>
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + space.lg }]} pointerEvents="box-none">
        {stats === undefined ? (
          <ActivityIndicator color={colors.white} />
        ) : stats === null ? (
          <Text style={styles.note}>My map isn&apos;t available right now.</Text>
        ) : (
          <>
            <View style={styles.counters}>
              <Counter emoji="📍" value={String(stats.week)} label="this week" hint={`${stats.week} check-ins this week`} />
              <Counter
                emoji="🏙️"
                value={String(stats.places)}
                label={stats.places === 1 ? 'place' : 'places'}
                hint={`${stats.places} places. Shows the list`}
                onPress={() => {
                  Haptics.selectionAsync();
                  setSheet('places');
                }}
              />
              <Counter
                emoji="🏆"
                value={rank === null ? '–' : `#${rank}`}
                label="ranking"
                hint={rank === null ? 'Friends ranking. You are not in it while you are hidden on the map' : `You are number ${rank} of ${stats.ranked} among your friends. Shows the ranking`}
                onPress={openRanking}
              />
            </View>
            <Text style={styles.note}>
              {rank === null ? "You're hidden on the map, so you're not in the ranking." : 'Check-ins count from Monday. Only you and your friends are ranked.'}
            </Text>
          </>
        )}
      </View>

      <Modal visible={sheet !== null} transparent animationType="slide" onRequestClose={() => setSheet(null)}>
        <Pressable style={styles.backdrop} onPress={() => setSheet(null)} accessibilityLabel="Close" accessibilityRole="button" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + space.lg }]} accessibilityViewIsModal>
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              {sheet === 'places' ? '🏙️ Your places' : '🏆 Friends ranking'}
            </Text>
            <Pressable onPress={() => setSheet(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>
          {sheet === 'places' ? (
            <ScrollView contentContainerStyle={styles.sheetList}>
              <Text style={styles.sheetNote}>Only the cities of your own check-ins. Peekaboo never tracks where you go.</Text>
              {(stats?.cities ?? []).length === 0 ? (
                <Text style={styles.rowName}>No places yet – check in somewhere!</Text>
              ) : (
                (stats?.cities ?? []).map((city) => (
                  <Text key={city} style={styles.rowName}>
                    📍 {city}
                  </Text>
                ))
              )}
              {(stats?.cities ?? []).length > 0 ? <Button title="Clear my places" variant="secondary" small onPress={clearPlaces} /> : null}
            </ScrollView>
          ) : ranking === null ? (
            <ActivityIndicator color={colors.accent} style={styles.sheetLoading} />
          ) : (
            <ScrollView contentContainerStyle={styles.sheetList}>
              <Text style={styles.sheetNote}>You and your friends on the map, by check-ins this week. It starts fresh every Monday.</Text>
              {ranking.length === 0 ? <Text style={styles.rowName}>Nobody is on the map yet.</Text> : null}
              {ranking.map((row) => {
                const name = row.me ? 'You' : row.display_name || row.username || 'Friend';
                return (
                  <View
                    key={row.user_id}
                    style={[styles.row, row.me && styles.rowMe]}
                    accessible
                    accessibilityLabel={`Number ${row.place}: ${name}, ${row.check_ins} ${row.check_ins === 1 ? 'check-in' : 'check-ins'}`}>
                    <Text style={styles.rowPlace}>{row.place === 1 ? '🥇' : row.place === 2 ? '🥈' : row.place === 3 ? '🥉' : `#${row.place}`}</Text>
                    <Avatar path={row.avatar_path} name={name} size={36} />
                    <Text style={[styles.rowName, styles.grow]} numberOfLines={1}>
                      {name}
                    </Text>
                    <Text style={styles.rowCount}>{row.check_ins}</Text>
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </Modal>
    </View>
  );
}

function Counter({ emoji, value, label, hint, onPress }: { emoji: string; value: string; label: string; hint: string; onPress?: () => void }) {
  const inside = (
    <>
      <Text style={styles.counterEmoji} allowFontScaling={false}>
        {emoji}
      </Text>
      <Text style={styles.counterValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.counterLabel} numberOfLines={1} adjustsFontSizeToFit>
        {label}
      </Text>
    </>
  );
  if (!onPress) {
    return (
      <View style={styles.counter} accessible accessibilityLabel={hint}>
        {inside}
      </View>
    );
  }
  return (
    <Pressable style={({ pressed }) => [styles.counter, pressed && styles.pressed]} onPress={onPress} accessibilityRole="button" accessibilityLabel={hint}>
      {inside}
    </Pressable>
  );
}

// The words on the tinted map are always white (the tint is the same in every theme). The sheets use the theme.
const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.purple,
  },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.md,
    paddingHorizontal: space.lg,
  },
  titles: {
    flex: 1,
  },
  kicker: {
    ...font.label,
    color: colors.white,
    letterSpacing: 1,
    opacity: 0.9,
  },
  title: {
    ...font.hero,
    fontSize: 38,
    color: colors.white,
    textShadowColor: 'rgba(0,0,0,0.35)',
    textShadowRadius: 6,
    textShadowOffset: { width: 0, height: 1 },
  },
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.md,
    gap: space.sm,
  },
  counters: {
    flexDirection: 'row',
    gap: space.sm,
  },
  counter: {
    flex: 1,
    minHeight: 96,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space.sm,
    paddingHorizontal: 4,
    borderRadius: radius.lg,
    backgroundColor: 'rgba(0,0,0,0.38)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  counterEmoji: {
    fontSize: 24,
  },
  counterValue: {
    ...font.title,
    color: colors.white,
  },
  counterLabel: {
    ...font.small,
    color: colors.white,
    fontWeight: '800',
  },
  note: {
    ...font.small,
    color: colors.white,
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 4,
  },
  pressed: {
    opacity: 0.8,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  sheet: {
    maxHeight: '70%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: space.lg,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
  },
  sheetTitle: {
    ...font.heading,
    flex: 1,
  },
  sheetList: {
    padding: space.lg,
    gap: space.md,
  },
  sheetLoading: {
    margin: space.xxl,
  },
  sheetNote: {
    ...font.small,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.sm,
    borderRadius: radius.md,
  },
  rowMe: {
    backgroundColor: colors.card,
  },
  rowPlace: {
    ...font.body,
    fontWeight: '700',
    width: 36,
    textAlign: 'center',
  },
  rowName: {
    ...font.body,
    fontWeight: '700',
  },
  grow: {
    flex: 1,
  },
  rowCount: {
    ...font.heading,
    color: colors.accent,
  },
});
