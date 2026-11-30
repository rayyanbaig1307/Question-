import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import {
  CHECK_IN_REACTIONS,
  checkInPhotoUrls,
  deleteCheckIn,
  noteCheckInsChanged,
  reactToCheckIn,
  reportCheckIn,
  timeLeft,
  useCheckIns,
  type CheckIn,
} from '@/lib/checkIns';
import { friendlyError } from '@/lib/errors';
import { spotWords } from '@/lib/placeNames';
import { REPORT_REASONS } from '@/lib/safety';
import { timeAgo } from '@/lib/time';
import { colors, font, radius, space } from '@/theme';

// 📍 Check-ins: what your friends (and you) are up to, newest first. Each one is a photo with a spot, and it's gone
// after 24 hours. React to a friend's, reply (that opens your chat with them) or report it; delete your own.
// `open`: a check-in tapped on the map – it's shown first.
export default function CheckIns() {
  const { open } = useLocalSearchParams<{ open?: string }>();
  const { userId } = useMe();
  const { showToast, showOptions } = useOverlays();
  const insets = useSafeAreaInsets();
  const { list, reload } = useCheckIns(userId);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [refreshing, setRefreshing] = useState(false);
  // Reactions show at once (and are put back if the server says no).
  const [mine, setMine] = useState<Record<string, string | null>>({});

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  // Links to the photos (their own private store).
  const paths = (list ?? []).map((item) => item.photo_path).join('|');
  useEffect(() => {
    const wanted = paths ? paths.split('|') : [];
    if (wanted.length === 0) return;
    let current = true;
    checkInPhotoUrls(wanted)
      .then((found) => {
        if (current) setUrls((before) => ({ ...before, ...found }));
      })
      .catch((error) => console.warn('Could not load check-in photos', error));
    return () => {
      current = false;
    };
  }, [paths]);

  const shown = [...(list ?? [])].sort((a, b) => (a.id === open ? -1 : b.id === open ? 1 : 0));

  async function react(item: CheckIn, emoji: string) {
    const before = item.id in mine ? mine[item.id] : item.my_reaction;
    const next = before === emoji ? null : emoji;
    setMine((all) => ({ ...all, [item.id]: next }));
    Haptics.selectionAsync();
    try {
      await reactToCheckIn(userId, item.id, next);
    } catch (error) {
      setMine((all) => ({ ...all, [item.id]: before }));
      showToast(`Couldn't react – ${friendlyError(error)}`);
    }
  }

  function menu(item: CheckIn) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (item.mine) {
      showOptions({
        title: spotWords({ place: item.place_name, area: item.area_name }),
        options: [
          {
            label: 'Delete check-in',
            destructive: true,
            onPress: () =>
              Alert.alert('Delete this check-in?', 'It disappears for everyone straight away.', [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: async () => {
                    try {
                      await deleteCheckIn(userId, item.id);
                      noteCheckInsChanged();
                      showToast('Check-in deleted');
                    } catch (error) {
                      Alert.alert('Could not delete', friendlyError(error));
                    }
                  },
                },
              ]),
          },
        ],
      });
      return;
    }
    showOptions({
      title: item.display_name || item.username || undefined,
      options: [
        { label: '👤 See profile', onPress: () => router.push(`/profile/${item.user_id}`) },
        {
          label: 'Report',
          destructive: true,
          onPress: () =>
            showOptions({
              title: 'Why are you reporting this check-in?',
              options: REPORT_REASONS.map((reason) => ({
                label: reason.label,
                onPress: async () => {
                  try {
                    await reportCheckIn(userId, item.id, reason.code, null);
                    showToast("Thanks – we'll take a look 🙏");
                  } catch (error) {
                    Alert.alert('Could not report', friendlyError(error));
                  }
                },
              })),
            }),
        },
      ],
    });
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Check-ins" />
      {list === undefined ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : list === null || shown.length === 0 ? (
        <View style={styles.empty}>
          <EmptyState emoji="📍" title="No check-ins yet" message="Check in and show your friends what you're up to">
            {list !== null ? (
              <Button title="New check-in" icon="location" onPress={() => router.push({ pathname: '/camera', params: { checkIn: '1' } })} />
            ) : null}
          </EmptyState>
        </View>
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.xl }]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={colors.accent}
              onRefresh={() => {
                setRefreshing(true);
                reload();
                setTimeout(() => setRefreshing(false), 600);
              }}
            />
          }
          ListHeaderComponent={
            <Button title="New check-in" icon="location" small onPress={() => router.push({ pathname: '/camera', params: { checkIn: '1' } })} />
          }
          renderItem={({ item }) => {
            const name = item.mine ? 'You' : item.display_name || item.username || 'Friend';
            const words = spotWords({ place: item.place_name, area: item.area_name });
            const myReaction = item.id in mine ? mine[item.id] : item.my_reaction;
            return (
              <View style={styles.card}>
                <View style={styles.head}>
                  <Pressable
                    style={styles.who}
                    onPress={() => router.push(`/profile/${item.user_id}`)}
                    accessibilityRole="link"
                    accessibilityLabel={`${name}'s profile`}>
                    <Avatar path={item.avatar_path} name={name} size={40} />
                    <View style={styles.whoWords}>
                      <Text style={styles.name} numberOfLines={1}>
                        {name}
                      </Text>
                      <Text style={styles.spot} numberOfLines={2}>
                        📍 {words}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable onPress={() => menu(item)} hitSlop={10} accessibilityRole="button" accessibilityLabel="More">
                    <Ionicons name="ellipsis-horizontal" size={22} color={colors.textMuted} />
                  </Pressable>
                </View>
                <Image
                  source={urls[item.photo_path] ? { uri: urls[item.photo_path], cacheKey: item.photo_path } : undefined}
                  style={styles.photo}
                  contentFit="cover"
                  transition={150}
                  accessibilityLabel={`${name}'s check-in photo at ${words}`}
                />
                <Text style={styles.when}>
                  {timeAgo(item.created_at)} · {timeLeft(item.expires_at)}
                  {item.mine && item.audience === 'close_friends' ? ' · 💚 Close friends only' : ''}
                  {item.latitude === null ? ' · not on the map' : item.rough ? ' · rough area on the map' : ''}
                </Text>
                {item.mine ? (
                  <Text style={styles.reacted}>
                    {(item.reactions ?? []).length === 0
                      ? 'No reactions yet'
                      : (item.reactions ?? []).map((r) => `${r.emoji} ${r.name ?? 'A friend'}`).join(' · ')}
                  </Text>
                ) : (
                  <View style={styles.actions}>
                    <View style={styles.reactions}>
                      {CHECK_IN_REACTIONS.map((emoji) => (
                        <Pressable
                          key={emoji}
                          onPress={() => void react(item, emoji)}
                          hitSlop={4}
                          style={[styles.reaction, myReaction === emoji && styles.reactionOn]}
                          accessibilityRole="button"
                          accessibilityState={{ selected: myReaction === emoji }}
                          accessibilityLabel={myReaction === emoji ? `${emoji} – take it back` : `React ${emoji}`}>
                          <Text style={styles.reactionEmoji}>{emoji}</Text>
                        </Pressable>
                      ))}
                    </View>
                    <Pressable
                      style={styles.reply}
                      onPress={() => router.push(`/chat/${item.user_id}`)}
                      accessibilityRole="button"
                      accessibilityLabel={`Reply to ${name} in your chat`}>
                      <Ionicons name="chatbubble-ellipses" size={16} color={colors.onAccent} />
                      <Text style={styles.replyText}>Reply</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            );
          }}
        />
      )}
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
  empty: {
    flex: 1,
    justifyContent: 'center',
    padding: space.lg,
  },
  list: {
    padding: space.lg,
    gap: space.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: space.md,
    gap: space.sm,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  who: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  whoWords: {
    flex: 1,
  },
  name: {
    ...font.body,
    fontWeight: '800',
  },
  spot: {
    ...font.small,
    color: colors.accent,
    fontWeight: '700',
  },
  photo: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  when: {
    ...font.small,
  },
  reacted: {
    ...font.small,
    color: colors.text,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  reactions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  reaction: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  reactionOn: {
    borderColor: colors.accent,
  },
  reactionEmoji: {
    fontSize: 18,
  },
  reply: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  replyText: {
    ...font.label,
    color: colors.onAccent,
    fontWeight: '900',
  },
});
