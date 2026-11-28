import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { IconButton } from '@/components/IconButton';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import { downLabel, useDownNow } from '@/lib/downNow';
import { friendlyError } from '@/lib/errors';
import { fetchFriends } from '@/lib/friends';
import { inviteFriends } from '@/lib/invite';
import {
  clockTime,
  defaultPick,
  maybeSent,
  newPullUpId,
  PULL_UP_MAX_FRIENDS,
  PULL_UP_NOTE_MAX,
  PULL_UP_PLACE_MAX,
  sendPullUp,
  startsAtFor,
  stepPick,
  timeChoices,
  timePassed,
  usePullUps,
  whenLabel,
  type TimeChoice,
  type TimePick,
} from '@/lib/pullUp';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// Quick picks for "What's the plan?" – tapping one fills in the note.
const PLANS = ['🎉 Party', '🛋️ Chill at mine', '📍 Meet up', '🍕 Food'];

// The friends ticked when the screen opens (from the friend map, a profile or the Chat menu): "id1,id2".
function idsFrom(value: string | string[] | undefined): string[] {
  const text = Array.isArray(value) ? value.join(',') : value ?? '';
  const ids = text
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return [...new Set(ids)].slice(0, PULL_UP_MAX_FRIENDS);
}

// "Starts today at 9:00 PM"
function startsLine(startsAt: Date | null): string {
  if (!startsAt) return 'Starts now';
  const when = whenLabel(startsAt);
  return `Starts ${when.charAt(0).toLowerCase()}${when.slice(1)}`;
}

// Pull up 📍: invite friends to a hangout – what the plan is, where, and when. Friends picked on the map (or on a
// profile) are already ticked; anyone else can be ticked from the list, also friends who are hidden on the map.
// The server only sends it to friends who can get one from you, and tells them with a notification.
export default function NewPullUp() {
  // "Starts today at 8:15 PM" is worked out from the clock each time the screen draws, so the React Compiler must
  // not keep an old one.
  'use no memo';
  const { friends: friendParam } = useLocalSearchParams<{ friends?: string }>();
  const { userId, profile } = useMe();
  const { showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  const pull = usePullUps(userId);
  // 🟢 Friends who are down now say so in the list (loaded by the friend map and the friends list).
  const down = useDownNow(userId, false);

  // The same id for every try on this screen, so trying again after a lost answer can't send it twice.
  const [id] = useState(() => newPullUpId());
  const [friends, setFriends] = useState<Profile[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(idsFrom(friendParam)));
  const [note, setNote] = useState('');
  const [place, setPlace] = useState('');
  const [choice, setChoice] = useState<TimeChoice>('1h');
  const [pick, setPick] = useState<TimePick>(() => defaultPick());
  const [sending, setSending] = useState(false);
  // The last try's answer got lost (no signal), so it may have been sent. Until a try gets a clear answer, nothing can
  // be changed: trying again sends the same pull up (same id, friends and words), and the server only keeps one.
  const [unsure, setUnsure] = useState(false);
  // So a quick double tap can't send twice before the screen redraws.
  const working = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const wanted = new Set(idsFrom(friendParam));
    fetchFriends(userId)
      .then((loaded) => {
        if (cancelled) return;
        // The friends who were picked already go first.
        setFriends([...loaded.filter((friend) => wanted.has(friend.id)), ...loaded.filter((friend) => !wanted.has(friend.id))]);
        // Only real friends stay ticked.
        setPicked((current) => new Set([...current].filter((friendId) => loaded.some((friend) => friend.id === friendId))));
      })
      .catch(() => {
        if (!cancelled) setFriends([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, friendParam]);

  function toggle(friend: Profile) {
    if (unsure) return;
    const next = new Set(picked);
    if (next.has(friend.id)) {
      next.delete(friend.id);
    } else {
      if (next.size >= PULL_UP_MAX_FRIENDS) {
        Alert.alert("That's a lot of people", `You can invite up to ${PULL_UP_MAX_FRIENDS} friends at a time.`);
        return;
      }
      next.add(friend.id);
    }
    Haptics.selectionAsync();
    setPicked(next);
  }

  function pickPlan(plan: string) {
    // Fills in the note when it's empty or still one of the quick picks (never over words you typed).
    if (unsure || (note.trim() && !PLANS.includes(note))) return;
    Haptics.selectionAsync();
    setNote(plan);
  }

  const now = new Date();
  const choices = timeChoices(now);
  const startsAt = startsAtFor(choice, pick, now);
  const passed = timePassed(startsAt, now.getTime());
  const count = picked.size;

  async function send() {
    if (working.current || count === 0) return;
    if (!note.trim()) {
      Alert.alert('Pull up not sent', 'Add a short note about the plan.');
      return;
    }
    if (!place.trim()) {
      Alert.alert('Pull up not sent', 'Add where it is.');
      return;
    }
    const notAllowed = checkClean(note, 'content') || checkClean(place, 'content');
    if (notAllowed) {
      Alert.alert('Pull up not sent', notAllowed);
      return;
    }
    // Worked out again now (the screen may have been open a while).
    const at = startsAtFor(choice, pick, new Date());
    if (timePassed(at)) {
      Alert.alert('Pull up not sent', 'That time has passed – pick a later one.');
      return;
    }
    working.current = true;
    setSending(true);
    try {
      const sent = await sendPullUp(userId, { id, friends: [...picked], note, place, startsAt: at });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(sent >= count ? `📍 Sent to ${sent} ${sent === 1 ? 'friend' : 'friends'}!` : `📍 Sent to ${sent} of ${count} friends`);
      // Straight to the pull up (Back goes to where you started, never back to this form).
      router.replace(`/pull-up/${id}`);
    } catch (error) {
      // A clear "no" means it wasn't sent, so it can be changed again. A lost answer keeps it as it is.
      setUnsure(maybeSent(error));
      Alert.alert('Pull up not sent', friendlyError(error));
    } finally {
      working.current = false;
      setSending(false);
    }
  }

  if (pull.checked && !pull.available) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Pull up 📍" />
        <EmptyState emoji="📍" title="Pull up isn't here yet" message="Check back soon!" />
      </View>
    );
  }

  const header = (
    <View style={styles.header}>
      <View style={styles.group}>
        <Text style={styles.label}>What&apos;s the plan?</Text>
        <View style={styles.chips}>
          {PLANS.map((plan) => (
            <Pressable
              key={plan}
              onPress={() => pickPlan(plan)}
              disabled={unsure}
              accessibilityRole="button"
              style={[styles.chip, note === plan && styles.chipOn]}>
              <Text style={[styles.chipText, note === plan && styles.chipTextOn]}>{plan}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <TextField
        label="Note"
        value={note}
        onChangeText={setNote}
        editable={!unsure}
        placeholder="Movie night at mine 🍿"
        maxLength={PULL_UP_NOTE_MAX}
        returnKeyType="next"
      />
      <View style={styles.group}>
        <TextField
          label="Where"
          value={place}
          onChangeText={setPlace}
          editable={!unsure}
          placeholder="My place, the park, the mall…"
          maxLength={PULL_UP_PLACE_MAX}
          returnKeyType="done"
        />
        <Text style={styles.helper}>Only the friends you invite see this.</Text>
      </View>
      <View style={styles.group}>
        <Text style={styles.label}>When</Text>
        <View style={styles.chips}>
          {choices.map((option) => (
            <Pressable
              key={option.key}
              disabled={unsure}
              onPress={() => {
                Haptics.selectionAsync();
                setChoice(option.key);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected: choice === option.key }}
              style={[styles.chip, choice === option.key && styles.chipOn]}>
              <Text style={[styles.chipText, choice === option.key && styles.chipTextOn]}>{option.label}</Text>
            </Pressable>
          ))}
        </View>
        {choice === 'pick' ? (
          <View style={styles.picker}>
            <View style={styles.chips}>
              {[false, true].map((tomorrow) => (
                <Pressable
                  key={tomorrow ? 'tomorrow' : 'today'}
                  disabled={unsure}
                  onPress={() => setPick({ ...pick, tomorrow })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: pick.tomorrow === tomorrow }}
                  style={[styles.chip, pick.tomorrow === tomorrow && styles.chipOn]}>
                  <Text style={[styles.chipText, pick.tomorrow === tomorrow && styles.chipTextOn]}>{tomorrow ? 'Tomorrow' : 'Today'}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.stepper}>
              <IconButton
                icon="remove"
                label="15 minutes earlier"
                size={40}
                background={colors.card}
                onPress={() => !unsure && setPick(stepPick(pick, -1))}
              />
              <Text style={styles.clock}>{startsAt ? clockTime(startsAt) : ''}</Text>
              <IconButton
                icon="add"
                label="15 minutes later"
                size={40}
                background={colors.card}
                onPress={() => !unsure && setPick(stepPick(pick, 1))}
              />
            </View>
          </View>
        ) : null}
        <Text style={[styles.helper, passed && styles.passed]}>
          {passed ? 'That time has passed – pick a later one.' : startsLine(startsAt)}
        </Text>
      </View>
      <Text style={styles.sectionTitle}>
        Who&apos;s invited
        {count > 0 ? ` · ${count} picked` : ''}
      </Text>
    </View>
  );

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Pull up 📍" />
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        {friends === null ? (
          <ActivityIndicator style={styles.loading} color={colors.accent} />
        ) : (
          <FlatList
            data={friends}
            keyExtractor={(friend) => friend.id}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListHeaderComponent={friends.length > 0 ? header : undefined}
            ListEmptyComponent={
              <EmptyState emoji="🫂" title="No friends yet" message="Add some friends first, then invite them to pull up!">
                <Button title="Invite friends" icon="paper-plane" onPress={() => inviteFriends(profile?.username)} />
              </EmptyState>
            }
            renderItem={({ item }) => {
              const on = picked.has(item.id);
              const until = down.friends.get(item.id);
              return (
                <Pressable
                  style={[styles.row, on && styles.rowOn]}
                  onPress={() => toggle(item)}
                  disabled={unsure}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, disabled: unsure }}>
                  <Avatar path={item.avatar_path} name={item.display_name || item.username} size={44} />
                  <View style={styles.names}>
                    <Text style={styles.name} numberOfLines={1}>
                      {item.display_name || item.username}
                    </Text>
                    <Text style={styles.username} numberOfLines={1}>
                      @{item.username}
                    </Text>
                    {until ? (
                      <Text style={styles.down} numberOfLines={1}>
                        {downLabel(until)}
                      </Text>
                    ) : null}
                  </View>
                  <View style={[styles.check, on && styles.checkOn]}>
                    {on ? <Ionicons name="checkmark" size={18} color={colors.white} /> : null}
                  </View>
                </Pressable>
              );
            }}
          />
        )}
        {friends && friends.length > 0 ? (
          <View style={[styles.footer, { paddingBottom: insets.bottom + space.md }]}>
            {unsure ? (
              <Text style={styles.unsure}>We couldn&apos;t tell if it went through – tap Send to check.</Text>
            ) : null}
            <Button
              title={count > 0 ? `Send to ${count} ${count === 1 ? 'friend' : 'friends'}` : 'Pick some friends'}
              icon="paper-plane"
              loading={sending}
              disabled={count === 0 || passed}
              onPress={send}
            />
          </View>
        ) : null}
      </KeyboardAvoidingView>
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
  content: {
    padding: space.lg,
    gap: space.sm,
    flexGrow: 1,
  },
  header: {
    gap: space.lg,
    marginBottom: space.xs,
  },
  group: {
    gap: space.sm,
  },
  label: {
    ...font.label,
    marginLeft: space.xs,
  },
  helper: {
    ...font.small,
    marginLeft: space.xs,
  },
  passed: {
    color: colors.red,
    fontWeight: '700',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  // The same chips as "Who can see it?" when posting to your profile.
  chip: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  chipOn: {
    backgroundColor: colors.accent,
  },
  chipText: {
    ...font.small,
    color: colors.text,
    fontWeight: '700',
  },
  // The theme's own colour for words on the accent (dark on the gold and blue Peekaboo+ themes).
  chipTextOn: {
    color: colors.onAccent,
  },
  picker: {
    gap: space.sm,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
  },
  clock: {
    ...font.heading,
    minWidth: 96,
    textAlign: 'center',
  },
  sectionTitle: {
    ...font.label,
    textTransform: 'uppercase',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  rowOn: {
    borderColor: colors.pink,
  },
  names: {
    flex: 1,
  },
  name: {
    ...font.body,
    fontWeight: '800',
  },
  username: {
    ...font.small,
  },
  down: {
    ...font.small,
    color: colors.green,
    fontWeight: '800',
  },
  check: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: {
    backgroundColor: colors.pink,
    borderColor: colors.pink,
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    backgroundColor: colors.bg,
    gap: space.sm,
  },
  unsure: {
    ...font.small,
    textAlign: 'center',
  },
});
