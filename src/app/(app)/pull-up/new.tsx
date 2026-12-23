import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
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
import { fetchMapLocations } from '@/lib/location';
import { PLAN_WHEN_WORDS, planWhenProblem } from '@/lib/plans';
import {
  clockTime,
  defaultPick,
  inviteList,
  inviteToPlan,
  maybeSent,
  newPullUpId,
  pickDaysAhead,
  pickedNames,
  PULL_UP_MAX_FRIENDS,
  PULL_UP_NOTE_MAX,
  PULL_UP_PLACE_MAX,
  startOfLocalDay,
  startsAtFor,
  stepPick,
  timeChoices,
  usePullUps,
  whenLabel,
  type TimeChoice,
  type TimePick,
} from '@/lib/pullUp';
import type { Profile } from '@/lib/types';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

// Quick picks under "What's the plan?" – tapping one fills in the box.
const PLANS = ['🎉 Party', '🛋️ Chill at mine', '📍 Meet up', '🍕 Food'];
// From this many letters on, the plan box says how many are used ("85/100"), so the limit never comes as a surprise.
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

// The rows under "Who's invited": a friend, the search box, "No friends match…", and the See all / Show fewer button.
type Row = { key: string; friend: Profile } | { key: 'search' | 'none' | 'toggle'; friend?: undefined };

// "Starts today at 9:00 PM"
function startsLine(startsAt: Date | null): string {
  if (!startsAt) return 'Starts now';
  const when = whenLabel(startsAt);
  return `Starts ${when.charAt(0).toLowerCase()}${when.slice(1)}`;
}

// Pull up 📍: invite friends to a hangout – what the plan is, when, and (if you want) where. Since 18 Dec 2026 it
// is saved as a plan for the friends you picked (inviteToPlan in src/lib/pullUp.ts), so they see it in "Today's
// plans" on their Plans tab too. It stays up until 3 hours after it starts, and can start at most 24 hours from now.
// Friends picked on the map (or on a
// profile, or in the Chat menu) are already ticked and listed first. Under them come up to 5 suggestions (friends
// who are down now, then friends on the map), and "See all friends" opens the whole list with a search box – also
// friends who are hidden on the map. With 6 friends or fewer (or when "See all" would only add 1 or 2 more), they
// are simply all listed. A line over Send names who's invited.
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
  // 🟢 Friends who are down now say so in the list, and are suggested first (loaded again if it's older than 30
  // seconds – the same shared copy the friend map and Home use).
  const down = useDownNow(userId);

  // The same id for every try on this screen, so trying again after a lost answer can't send it twice.
  const [id] = useState(() => newPullUpId());
  // Your friends: the list from earlier straight away (if this phone has one), then a fresh one.
  const [friends, setFriends] = useState<Profile[] | null>(() => cachedFriends(userId));
  // Loading your friends didn't work (no signal). With no list from earlier, the screen says so and offers Try again.
  const [loadFailed, setLoadFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(idsFrom(friendParam)));
  // The friends listed first: the ones picked before this screen opened, and again the picked ones when "Show fewer"
  // is tapped. (Ticking someone never moves them, so the row you tap stays put.)
  const [first, setFirst] = useState<string[]>(() => idsFrom(friendParam));
  // Friends who share their spot on the map (most recent first) – the same list the friend map loads. Only used to
  // suggest them; nothing is shown if it can't load.
  const [onMap, setOnMap] = useState<string[]>([]);
  // "See all friends" is open, and what's typed in its search box.
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [place, setPlace] = useState('');
  const [choice, setChoice] = useState<TimeChoice>('1h');
  const [pick, setPick] = useState<TimePick>(() => defaultPick());
  // The day "Tonight" and "Pick a time" were picked on (midnight then). A screen left open past midnight still sends
  // the time that was picked: yesterday's "Tomorrow 1:00 AM" is 1:00 AM today, never tomorrow night.
  const [pickDay, setPickDay] = useState(() => startOfLocalDay());
  const [sending, setSending] = useState(false);
  // Send was tapped: an empty plan now says so in red, right under the box. (Where may stay empty.)
  const [tried, setTried] = useState(false);
  const listRef = useRef<FlatList<Row>>(null);
  const whereRef = useRef<TextInputInstance>(null);
  // The last try's answer got lost (no signal), so it may have been sent. Until a try gets a clear answer, nothing can
  // be changed: trying again sends the same pull up (same id, friends and words), and the server only keeps one.
  const [unsure, setUnsure] = useState(false);
  // So a quick double tap can't send twice before the screen redraws.
  const working = useRef(false);

  useEffect(() => {
    let cancelled = false;
    fetchFriends(userId)
      .then((loaded) => {
        if (cancelled) return;
        setFriends(loaded);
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

  // Who is on the map, for the suggestions (no signal: simply no "on the map" suggestions).
  useEffect(() => {
    let cancelled = false;
    fetchMapLocations()
      .then((spots) => {
        if (!cancelled) setOnMap(spots.map((spot) => spot.user_id));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId, tries]);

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
  // 'soon': that time has passed. 'far': more than 24 hours away (tomorrow evening, picked in the morning).
  const problem = planWhenProblem(startsAt, now.getTime());
  const count = picked.size;
  // The picked day counted from today: 0 today, 1 tomorrow, less than 0 a day that has gone (after midnight,
  // yesterday's "Tomorrow" is today).
  const ahead = pickDaysAhead(pick, pickDay, now);
  const shownPick: TimePick = { tomorrow: ahead >= 1, minutes: pick.minutes };

  // Who's listed under "Who's invited", and in which order (inviteList in src/lib/pullUp.ts): the friends picked
  // before first, then up to 5 suggestions, then "See all friends (42)". With 6 friends or fewer (or when "See all"
  // would only add 1 or 2 more), simply everyone.
  const list = inviteList(friends ?? [], { first, picked, down: down.friends, onMap, all: showAll, search });
  const onMapIds = new Set(onMap);
  // Who's picked, in the order they're listed – named over Send, so it's clear on every phone (on a small one the
  // friends are further down).
  const listedFirst = [...list.first, ...list.others];
  const pickedFriends = [...listedFirst, ...(friends ?? []).filter((friend) => !listedFirst.includes(friend))].filter((friend) =>
    picked.has(friend.id),
  );
  const invitingLine = pickedNames(pickedFriends.map((friend) => friend.display_name || friend.username));
  const rows: Row[] = [
    ...list.first.map((friend) => ({ key: friend.id, friend })),
    ...(showAll && !list.short ? [{ key: 'search' as const }] : []),
    ...list.others.map((friend) => ({ key: friend.id, friend })),
    ...(list.noMatch ? [{ key: 'none' as const }] : []),
    ...(list.short ? [] : [{ key: 'toggle' as const }]),
  ];

  // The search box sits under the friends at the top, so it's often low on the screen: once you tap it, it moves up
  // to the top, clear of the keyboard (the same way the chat moves to a message).
  function searchFocused() {
    const index = list.first.length;
    setTimeout(() => listRef.current?.scrollToIndex({ index, viewPosition: 0, animated: true }), 250);
  }

  // "See all friends (42)" opens the whole list with a search box. "Show fewer" folds it again: everyone picked by
  // then is listed first, and the search is cleared.
  function toggleAll() {
    if (showAll) {
      setFirst([...list.first, ...list.others].filter((friend) => picked.has(friend.id)).map((friend) => friend.id));
      setSearch('');
    }
    setShowAll(!showAll);
  }

  // A new time: counted from today from now on (the same moment as on screen, until it's changed).
  function changeTime(nextChoice: TimeChoice, nextPick: TimePick) {
    setChoice(nextChoice);
    setPick(nextPick);
    setPickDay(startOfLocalDay(now));
  }

  async function send() {
    if (working.current || count === 0) return;
    // An empty plan says so in red, and the list goes back up to it (you're often down at the friends by now).
    setTried(true);
    if (!note.trim()) {
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
      return;
    }
    const notAllowed = checkClean(note, 'content') || checkClean(place, 'content');
    if (notAllowed) {
      Alert.alert('Plan not sent', notAllowed);
      return;
    }
    // Worked out again now (the screen may have been open a while). After a lost answer the time can't be changed,
    // so the server checks it: if the first try was saved, it says so; if not, it says why, and it can be changed.
    const sentAt = new Date();
    const at = startsAtFor(choice, pick, sentAt, pickDay);
    const late = unsure ? null : planWhenProblem(at, sentAt.getTime());
    if (late) {
      Alert.alert('Plan not sent', PLAN_WHEN_WORDS[late]);
      return;
    }
    working.current = true;
    setSending(true);
    try {
      // A plan for the friends you picked. If it can't be sent, it is never sent to all friends instead.
      const sent = await inviteToPlan(userId, { id, friends: [...picked], note, place, startsAt: at });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(sent >= count ? `📍 Sent to ${sent} ${sent === 1 ? 'friend' : 'friends'}!` : `📍 Sent to ${sent} of ${count} friends`);
      // Straight to the plan (Back goes to where you started, never back to this form).
      router.replace(`/pull-up/${id}`);
    } catch (error) {
      // A clear "no" means it wasn't sent, so it can be changed again. A lost answer keeps it as it is (it may have
      // gone through, so it doesn't say "not sent").
      if (maybeSent(error)) {
        setUnsure(true);
        Alert.alert('Not sure it went through 📶', "Your signal dropped. Tap Send again to check – it won't be sent twice.");
      } else {
        setUnsure(false);
        Alert.alert('Plan not sent', friendlyError(error));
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
        {/* One "What's the plan?": the box first, and the quick picks as small chips right under it (a tap fills in
            the box). */}
        <View style={styles.group}>
          <TextField
            label="What's the plan?"
            accessibilityLabel="What's the plan?"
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
          <View style={styles.chips}>
            {PLANS.map((plan) => (
              <Pressable
                key={plan}
                onPress={() => pickPlan(plan)}
                disabled={picksOff}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityHint="Fills in the plan"
                accessibilityState={{ selected: note === plan, disabled: picksOff }}
                style={[styles.chip, styles.chipSmall, note === plan && styles.chipOn, picksOff && styles.off]}>
                <Text style={[styles.chipText, styles.chipSmallText, note === plan && styles.chipTextOn]}>{plan}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={styles.group}>
          <TextField
            ref={whereRef}
            label="Where (if you want)"
            accessibilityLabel="Where, if you want"
            value={place}
            onChangeText={setPlace}
            editable={!unsure}
            placeholder="My place, the park, the mall…"
            maxLength={PULL_UP_PLACE_MAX}
            returnKeyType="done"
          />
          <Text style={styles.helper}>Name a spot, not an address. Only the friends you invite see this. It shows in their plans for today.</Text>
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
          <Text style={[styles.helper, problem && !unsure && styles.passed]}>
            {problem && !unsure ? PLAN_WHEN_WORDS[problem] : startsLine(startsAt)}
          </Text>
        </View>
      </View>
      <Text style={styles.sectionTitle}>
        Who&apos;s invited
        {count > 0 ? ` · ${count} picked` : ''}
      </Text>
    </View>
  );

  // A friend: tap to tick or untick. 🟢 if they're down now, "On the map" if they share their spot.
  function friendRow(friend: Profile) {
    const on = picked.has(friend.id);
    const until = down.friends.get(friend.id);
    return (
      <Pressable
        style={[styles.row, on && styles.rowOn, unsure && styles.locked]}
        onPress={() => toggle(friend)}
        disabled={unsure}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on, disabled: unsure }}>
        <Avatar path={friend.avatar_path} name={friend.display_name || friend.username} size={44} />
        <View style={styles.names}>
          <Text style={styles.name} numberOfLines={1}>
            {friend.display_name || friend.username}
          </Text>
          <Text style={styles.username} numberOfLines={1}>
            @{friend.username}
          </Text>
          {until ? (
            <Text style={styles.down} numberOfLines={1}>
              {downLabel(until)}
            </Text>
          ) : onMapIds.has(friend.id) ? (
            <Text style={styles.username} numberOfLines={1}>
              🗺️ On the map
            </Text>
          ) : null}
        </View>
        <View style={[styles.check, on && styles.checkOn]}>
          {on ? <Ionicons name="checkmark" size={18} color={colors.white} /> : null}
        </View>
      </Pressable>
    );
  }

  // After "See all": search your friends by name or @username (on the phone – nothing is sent anywhere).
  const searchBox = (
    <View style={styles.search}>
      <Ionicons name="search" size={18} color={colors.textMuted} />
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search by name or @username"
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.accent}
        keyboardAppearance={keyboardAppearance}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        onFocus={searchFocused}
        style={styles.searchInput}
        accessibilityLabel="Search friends"
      />
      {search ? (
        <Pressable onPress={() => setSearch('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
          <Ionicons name="close-circle" size={18} color={colors.textMuted} />
        </Pressable>
      ) : null}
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
            data={rows}
            keyExtractor={(row) => row.key}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            // The search box is always drawn by then; if not, it simply stays where it is.
            onScrollToIndexFailed={() => {}}
            ListHeaderComponent={friends.length > 0 ? header : undefined}
            ListEmptyComponent={
              <EmptyState emoji="🫂" title="No friends yet" message="Add some friends first, then invite them to pull up!">
                <Button title="Invite friends" icon="paper-plane" onPress={() => inviteFriends(profile?.username)} />
              </EmptyState>
            }
            renderItem={({ item }) => {
              if (item.friend) return friendRow(item.friend);
              if (item.key === 'search') return searchBox;
              if (item.key === 'none') return <Text style={styles.noMatch}>{`No friends match "${search.trim()}"`}</Text>;
              // A small button, so Send stays the one big button.
              return (
                <Button
                  title={showAll ? 'Show fewer' : `See all friends (${friends.length})`}
                  icon={showAll ? 'chevron-up' : 'chevron-down'}
                  variant="secondary"
                  small
                  style={styles.toggle}
                  onPress={toggleAll}
                />
              );
            }}
          />
        )}
        {friends && friends.length > 0 ? (
          <View style={[styles.footer, { paddingBottom: insets.bottom + space.md }]}>
            {unsure ? (
              <Text style={styles.unsure}>📶 Not sure it went through – tap Send to check. It won&apos;t send twice.</Text>
            ) : null}
            {count > 0 ? (
              <Text style={styles.inviting} numberOfLines={2}>
                {`📍 ${invitingLine}`}
              </Text>
            ) : null}
            {/* After a lost answer Send always works: only the server can say whether the first try was saved. */}
            <Button
              title={count > 0 ? `Send to ${count} ${count === 1 ? 'friend' : 'friends'}` : 'Pick some friends'}
              icon="paper-plane"
              loading={sending}
              disabled={count === 0 || (!unsure && problem !== null)}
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
  // The quick picks under the plan box: a little smaller than the When chips, two by two (so none is left alone on
  // a line).
  chipSmall: {
    width: '48%',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipSmallText: {
    textAlign: 'center',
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
  // Like the search box on the Chat page.
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
    paddingVertical: space.sm,
  },
  noMatch: {
    ...font.small,
    textAlign: 'center',
    paddingVertical: space.md,
  },
  toggle: {
    alignSelf: 'center',
    marginTop: space.xs,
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
  inviting: {
    ...font.small,
    color: colors.text,
    fontWeight: '700',
    textAlign: 'center',
  },
});
