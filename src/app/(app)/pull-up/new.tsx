import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { IconButton } from '@/components/IconButton';
import { KeyboardSafeView } from '@/components/KeyboardSafeView';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import { downLabel, useDownNow } from '@/lib/downNow';
import { friendlyError } from '@/lib/errors';
import { cachedFriends, fetchFriends } from '@/lib/friends';
import { inviteFriends } from '@/lib/invite';
import {
  clockTime,
  defaultPick,
  maybeSent,
  newPullUpId,
  pickDaysAhead,
  PULL_UP_MAX_FRIENDS,
  PULL_UP_NOTE_MAX,
  PULL_UP_PLACE_MAX,
  sendPullUp,
  startOfLocalDay,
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
// From this many letters on, the Note says how many are used ("85/100"), so the limit never comes as a surprise.
const NOTE_COUNT_FROM = 80;

// The friends ticked when the screen opens (from the friend map, a profile or the Chat menu): "id1,id2".
function idsFrom(value: string | string[] | undefined): string[] {
  const text = Array.isArray(value) ? value.join(',') : value ?? '';
  const ids = text
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return [...new Set(ids)].slice(0, PULL_UP_MAX_FRIENDS);
}

// The friends who were picked already go first.
function pickedFirst(list: Profile[], wanted: Set<string>): Profile[] {
  return [...list.filter((friend) => wanted.has(friend.id)), ...list.filter((friend) => !wanted.has(friend.id))];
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
  // Your friends: the list from earlier straight away (if this phone has one), then a fresh one.
  const [friends, setFriends] = useState<Profile[] | null>(() => {
    const known = cachedFriends(userId);
    return known ? pickedFirst(known, new Set(idsFrom(friendParam))) : null;
  });
  // Loading your friends didn't work (no signal). With no list from earlier, the screen says so and offers Try again.
  const [loadFailed, setLoadFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(idsFrom(friendParam)));
  const [note, setNote] = useState('');
  const [place, setPlace] = useState('');
  const [choice, setChoice] = useState<TimeChoice>('1h');
  const [pick, setPick] = useState<TimePick>(() => defaultPick());
  // The day "Tonight" and "Pick a time" were picked on (midnight then). A screen left open past midnight still sends
  // the time that was picked: yesterday's "Tomorrow 1:00 AM" is 1:00 AM today, never tomorrow night.
  const [pickDay, setPickDay] = useState(() => startOfLocalDay());
  const [sending, setSending] = useState(false);
  // Send was tapped: an empty Note or Where now says so in red, right under the box.
  const [tried, setTried] = useState(false);
  const listRef = useRef<FlatList<Profile>>(null);
  const whereRef = useRef<TextInputInstance>(null);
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
        setFriends(pickedFirst(loaded, wanted));
        setLoadFailed(false);
        // Only real friends stay ticked.
        setPicked((current) => new Set([...current].filter((friendId) => loaded.some((friend) => friend.id === friendId))));
      })
      .catch(() => {
        // The list from earlier (if any) stays. Never "No friends yet" just because there was no signal.
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, friendParam, tries]);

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

  // The quick picks fill in the note when it's empty or still one of them (never over words you typed). Once you've
  // typed your own words they fade, so they never look tappable when they would do nothing.
  const picksOff = unsure || (note.trim() !== '' && !PLANS.includes(note));
  function pickPlan(plan: string) {
    if (picksOff) return;
    Haptics.selectionAsync();
    setNote(plan);
  }

  const now = new Date();
  const choices = timeChoices(now);
  const startsAt = startsAtFor(choice, pick, now, pickDay);
  const passed = timePassed(startsAt, now.getTime());
  const count = picked.size;
  // The picked day counted from today: 0 today, 1 tomorrow, less than 0 a day that has gone (after midnight,
  // yesterday's "Tomorrow" is today).
  const ahead = pickDaysAhead(pick, pickDay, now);
  const shownPick: TimePick = { tomorrow: ahead >= 1, minutes: pick.minutes };

  // A new time: counted from today from now on (the same moment as on screen, until it's changed).
  function changeTime(nextChoice: TimeChoice, nextPick: TimePick) {
    setChoice(nextChoice);
    setPick(nextPick);
    setPickDay(startOfLocalDay(now));
  }

  async function send() {
    if (working.current || count === 0) return;
    // An empty Note or Where: both say so in red at once, and the list goes back up to them (you're often down at
    // the friends by now).
    setTried(true);
    if (!note.trim() || !place.trim()) {
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
      return;
    }
    const notAllowed = checkClean(note, 'content') || checkClean(place, 'content');
    if (notAllowed) {
      Alert.alert('Pull up not sent', notAllowed);
      return;
    }
    // Worked out again now (the screen may have been open a while). After a lost answer the time can't be changed,
    // so the server checks it: if the first try was saved, it says so; if not, it says why, and it can be changed.
    const at = startsAtFor(choice, pick, new Date(), pickDay);
    if (!unsure && timePassed(at)) {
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
      // A clear "no" means it wasn't sent, so it can be changed again. A lost answer keeps it as it is (it may have
      // gone through, so it doesn't say "not sent").
      if (maybeSent(error)) {
        setUnsure(true);
        Alert.alert('Not sure it went through 📶', "Your signal dropped. Tap Send again to check – it won't be sent twice.");
      } else {
        setUnsure(false);
        Alert.alert('Pull up not sent', friendlyError(error));
      }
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
      {/* Faded (and nothing in it reacts) while it can't be changed (after a lost answer). */}
      <View style={[styles.form, unsure && styles.locked]} pointerEvents={unsure ? 'none' : 'auto'}>
        <View style={styles.group}>
          <Text style={styles.label}>What&apos;s the plan?</Text>
          <View style={styles.chips}>
            {PLANS.map((plan) => (
              <Pressable
                key={plan}
                onPress={() => pickPlan(plan)}
                disabled={picksOff}
                accessibilityRole="button"
                accessibilityState={{ selected: note === plan, disabled: picksOff }}
                style={[styles.chip, note === plan && styles.chipOn, picksOff && styles.off]}>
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
          error={tried && !note.trim() ? 'Add a short note about the plan' : null}
          hint={note.length >= NOTE_COUNT_FROM ? `${note.length}/${PULL_UP_NOTE_MAX}` : null}
          // "Next" goes on to Where (the keyboard stays up).
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => whereRef.current?.focus()}
        />
        <View style={styles.group}>
          <TextField
            ref={whereRef}
            label="Where"
            value={place}
            onChangeText={setPlace}
            editable={!unsure}
            placeholder="My place, the park, the mall…"
            maxLength={PULL_UP_PLACE_MAX}
            error={tried && !place.trim() ? 'Add where it is' : null}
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
                  changeTime(option.key, shownPick);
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
                {[false, true].map((tomorrow) => {
                  // Ticked for the real day (a day that has gone ticks neither).
                  const on = ahead === (tomorrow ? 1 : 0);
                  return (
                    <Pressable
                      key={tomorrow ? 'tomorrow' : 'today'}
                      disabled={unsure}
                      onPress={() => {
                        Haptics.selectionAsync();
                        changeTime('pick', { ...shownPick, tomorrow });
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      style={[styles.chip, on && styles.chipOn]}>
                      <Text style={[styles.chipText, on && styles.chipTextOn]}>{tomorrow ? 'Tomorrow' : 'Today'}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {/* Hold − or + to move faster. For screen readers it's one "Time" control: swipe up or down to change it,
                  and they hear the new time each step. */}
              <View
                style={styles.stepper}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel="Time"
                accessibilityValue={{ text: startsAt ? clockTime(startsAt) : '' }}
                accessibilityState={{ disabled: unsure }}
                accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                onAccessibilityAction={(event) => {
                  if (unsure) return;
                  changeTime('pick', stepPick(shownPick, event.nativeEvent.actionName === 'increment' ? 1 : -1));
                }}>
                <IconButton
                  icon="remove"
                  label="15 minutes earlier"
                  size={40}
                  background={colors.card}
                  disabled={unsure}
                  repeat
                  onPress={() => changeTime('pick', stepPick(shownPick, -1))}
                />
                <Text style={styles.clock}>{startsAt ? clockTime(startsAt) : ''}</Text>
                <IconButton
                  icon="add"
                  label="15 minutes later"
                  size={40}
                  background={colors.card}
                  disabled={unsure}
                  repeat
                  onPress={() => changeTime('pick', stepPick(shownPick, 1))}
                />
              </View>
            </View>
          ) : null}
          <Text style={[styles.helper, passed && !unsure && styles.passed]}>
            {passed && !unsure ? 'That time has passed – pick a later one.' : startsLine(startsAt)}
          </Text>
        </View>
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
      {/* Keeps Send above the keyboard (on an iPhone by the keyboard's own height, without the home-bar space the
          footer already keeps). */}
      <KeyboardSafeView style={styles.fill} bottomInset={insets.bottom} androidBehavior="padding">
        {friends === null && loadFailed ? (
          <EmptyState emoji="📶" title="Couldn't load your friends" message="Check your connection and try again.">
            <Button
              title="Try again"
              icon="refresh"
              onPress={() => {
                setLoadFailed(false);
                setTries((count) => count + 1);
              }}
            />
          </EmptyState>
        ) : friends === null ? (
          <ActivityIndicator style={styles.loading} color={colors.accent} />
        ) : (
          <FlatList
            ref={listRef}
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
                  style={[styles.row, on && styles.rowOn, unsure && styles.locked]}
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
              <Text style={styles.unsure}>📶 Not sure it went through – tap Send to check. It won&apos;t send twice.</Text>
            ) : null}
            {/* After a lost answer Send always works: only the server can say whether the first try was saved. */}
            <Button
              title={count > 0 ? `Send to ${count} ${count === 1 ? 'friend' : 'friends'}` : 'Pick some friends'}
              icon="paper-plane"
              loading={sending}
              disabled={count === 0 || (!unsure && passed)}
              onPress={send}
            />
          </View>
        ) : null}
      </KeyboardSafeView>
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
  form: {
    gap: space.lg,
  },
  // Can't be changed right now (after a lost answer).
  locked: {
    opacity: 0.5,
  },
  // A quick pick that would do nothing right now (you typed your own words).
  off: {
    opacity: 0.4,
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
    marginLeft: space.xs,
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
    color: colors.greenText,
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
