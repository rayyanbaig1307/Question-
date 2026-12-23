import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { IconButton } from '@/components/IconButton';
import { KeyboardSafeView } from '@/components/KeyboardSafeView';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import { friendlyError } from '@/lib/errors';
import {
  clockTime,
  defaultPick,
  makePlan,
  maybePosted,
  newPlanId,
  pickDaysAhead,
  PLAN_NOTE_MAX,
  PLAN_PLACE_MAX,
  PLAN_QUICK_PICKS,
  PLAN_STAYS_HOURS,
  PLAN_WHEN_WORDS,
  PLANS_FULL,
  PLANS_OPEN_MAX,
  planWhenChoices,
  planWhenProblem,
  planWhenStartsAt,
  planWhenWords,
  quickPickNote,
  startOfLocalDay,
  stepPick,
  usePlans,
  type PlanWhenChoice,
  type TimePick,
} from '@/lib/plans';
import { colors, font, radius, space } from '@/theme';

// Quick ideas – tapping one fills in the plan. The same six as on the Plans tab ("🍔 Food", "🏋️ Gym", …).
const PLAN_IDEAS = PLAN_QUICK_PICKS.map(quickPickNote);
// How often the screen draws again by itself, so "Today at 6:42 PM" and "too soon" follow the clock.
const TICK_MS = 30_000;
// From this many letters on, the plan box says how many are used ("85/100"), so the limit never comes as a surprise.
const NOTE_COUNT_FROM = 80;

// Make a plan 📋 for all your friends: what, when (Now, In 1 hour, Tonight or a time you pick) and, if you want,
// where. Your friends see it on their Plans tab, and the server tells them with a notification. It stays up until
// 3 hours after it starts. (The Plans tab has its own "Make a plan" sheet; this screen is what an old link opens,
// and it saves the plan the same way.)
export default function NewPlan() {
  // "Today at 6:00 PM – it stays up for 3 hours" and "that time has passed" are worked out from the clock each time the screen draws
  // (at least every 30 seconds, below), so the React Compiler must not keep an old one.
  'use no memo';
  const { userId } = useMe();
  const { showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  const plans = usePlans(userId);

  // The same id for every try on this screen, so trying again after a lost answer can't post it twice.
  const [id] = useState(() => newPlanId());
  const [note, setNote] = useState('');
  const [place, setPlace] = useState('');
  const [choice, setChoice] = useState<PlanWhenChoice>('now');
  const [pick, setPick] = useState<TimePick>(() => defaultPick());
  // The day "Tonight" and "Pick a time" were picked on (midnight then). A screen left open past midnight still posts
  // the time that was picked: yesterday's "Tomorrow 1:00 AM" is 1:00 AM today, never tomorrow night.
  const [pickDay, setPickDay] = useState(() => startOfLocalDay());
  const [posting, setPosting] = useState(false);
  // The last try's answer got lost (no signal), so it may have been posted. Until a try gets a clear answer, nothing
  // can be changed: trying again posts the same plan (same id and words), and the server only keeps one.
  const [unsure, setUnsure] = useState(false);
  // So a quick double tap can't post twice before the screen redraws.
  const working = useRef(false);
  // Only there to draw again every 30 seconds, even with nothing else on screen changing (the time is read fresh).
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // The ideas fill in the plan when it's empty or still one of them (never over words you typed). Once you've typed
  // your own words they fade, so they never look tappable when they would do nothing.
  const ideasOff = unsure || (note.trim() !== '' && !PLAN_IDEAS.includes(note));
  function pickIdea(idea: string) {
    if (ideasOff) return;
    Haptics.selectionAsync();
    setNote(idea);
  }

  const now = new Date();
  const choices = planWhenChoices(now);
  const startsAt = planWhenStartsAt(choice, pick, now, pickDay);
  const problem = planWhenProblem(startsAt, now.getTime());
  // The picked day counted from today: 0 today, 1 tomorrow, less than 0 a day that has gone (after midnight,
  // yesterday's "Tomorrow" is today).
  const ahead = pickDaysAhead(pick, pickDay, now);
  const shownPick: TimePick = { tomorrow: ahead >= 1, minutes: pick.minutes };

  // A new time: counted from today from now on (the same moment as on screen, until it's changed).
  function changeTime(nextChoice: PlanWhenChoice, nextPick: TimePick) {
    setChoice(nextChoice);
    setPick(nextPick);
    setPickDay(startOfLocalDay(now));
  }
  // This plan itself doesn't count (a try whose answer got lost may already be up).
  const full = plans.mine.filter((plan) => plan.id !== id).length >= PLANS_OPEN_MAX;
  const empty = note.trim() === '';

  async function post() {
    if (working.current || full) return;
    if (empty) {
      Alert.alert('Plan not posted', 'Write what the plan is.');
      return;
    }
    const notAllowed = checkClean(note, 'content') || checkClean(place, 'content');
    if (notAllowed) {
      Alert.alert('Plan not posted', notAllowed);
      return;
    }
    // Worked out again now (the screen may have been open a while). After a lost answer the time can't be changed,
    // so the server checks it: if the first try was saved, it says so; if not, it says why, and it can be changed.
    const clock = new Date();
    const at = planWhenStartsAt(choice, pick, clock, pickDay);
    const late = unsure ? null : planWhenProblem(at, clock.getTime());
    if (late) {
      Alert.alert('Plan not posted', PLAN_WHEN_WORDS[late]);
      return;
    }
    working.current = true;
    setPosting(true);
    try {
      await makePlan(userId, { id, note, place, startsAt: at });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast('📋 Plan posted! Your friends can see it.');
      // Straight to the plan (Back goes to where you came from, never back to this form).
      router.replace(`/plans/${id}`);
    } catch (error) {
      // A clear "no" means it wasn't posted, so it can be changed again. A lost answer keeps it as it is (it may have
      // gone through, so it doesn't say "not posted").
      if (maybePosted(error)) {
        setUnsure(true);
        Alert.alert('Not sure it went through 📶', "Your signal dropped. Tap Post plan again to check – it won't be posted twice.");
      } else {
        setUnsure(false);
        Alert.alert('Plan not posted', friendlyError(error));
      }
    } finally {
      working.current = false;
      setPosting(false);
    }
  }

  // A server without Plans, or one that can't save this kind of plan yet (known as soon as the list has answered).
  if (plans.checked && (!plans.available || !plans.canMake)) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="New plan 📋" />
        <EmptyState emoji="📋" title="Plans aren't here yet" message="Check back soon!" />
      </View>
    );
  }

  const helper = problem
    ? PLAN_WHEN_WORDS[problem]
    : `${planWhenWords(startsAt, now)} – it stays up for ${PLAN_STAYS_HOURS} hours after it starts.`;

  return (
    <View style={styles.fill}>
      <ScreenHeader title="New plan 📋" />
      {/* Keeps Post above the keyboard (on an iPhone by the keyboard's own height, without the home-bar space the
          footer already keeps). */}
      <KeyboardSafeView style={styles.fill} bottomInset={insets.bottom} androidBehavior="padding">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {/* Faded (and nothing in it reacts) while it can't be changed (after a lost answer). */}
          <View style={[styles.group, unsure && styles.locked]} pointerEvents={unsure ? 'none' : 'auto'}>
            {/* The plan is the whole post, so the box grows to about 3 lines as you type (Return still closes the
                keyboard – the server turns new lines into spaces anyway). */}
            <TextField
              label="What's the plan?"
              value={note}
              onChangeText={setNote}
              editable={!unsure}
              placeholder="Gym at 6? Anyone down for food?"
              maxLength={PLAN_NOTE_MAX}
              multiline
              style={styles.noteInput}
              submitBehavior="blurAndSubmit"
              hint={note.length >= NOTE_COUNT_FROM ? `${note.length}/${PLAN_NOTE_MAX}` : null}
              returnKeyType="done"
            />
            <View style={styles.chips}>
              {PLAN_IDEAS.map((idea) => (
                <Pressable
                  key={idea}
                  onPress={() => pickIdea(idea)}
                  disabled={ideasOff}
                  accessibilityRole="button"
                  accessibilityState={{ selected: note === idea, disabled: ideasOff }}
                  style={[styles.chip, note === idea && styles.chipOn, ideasOff && styles.off]}>
                  <Text style={[styles.chipText, note === idea && styles.chipTextOn]}>{idea}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.helper}>Only your friends see it.</Text>
          </View>

          <View style={[styles.group, unsure && styles.locked]} pointerEvents={unsure ? 'none' : 'auto'}>
            {/* Where is up to you: a plan can have no place. */}
            <TextField
              label="Where? (if you want)"
              value={place}
              onChangeText={setPlace}
              editable={!unsure}
              placeholder="The park, the mall, my place…"
              maxLength={PLAN_PLACE_MAX}
              returnKeyType="done"
            />
            <Text style={styles.helper}>Name a spot, not an address.</Text>
          </View>

          <View style={[styles.group, unsure && styles.locked]} pointerEvents={unsure ? 'none' : 'auto'}>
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
                {/* Hold − or + to move faster. For screen readers it's one "Time" control: swipe up or down to change
                    it, and they hear the new time each step. */}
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
            <Text style={[styles.helper, problem && styles.problem]}>{helper}</Text>
          </View>
          {full ? <Text style={[styles.helper, styles.problem]}>{PLANS_FULL}</Text> : null}
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.md }]}>
          {unsure ? (
            <Text style={styles.unsure}>📶 Not sure it went through – tap Post plan to check. It won&apos;t post twice.</Text>
          ) : null}
          <Button
            title="Post plan"
            icon="add-circle"
            loading={posting}
            disabled={empty || full || (!unsure && problem !== null)}
            onPress={post}
          />
        </View>
      </KeyboardSafeView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: space.lg,
    gap: space.lg,
    flexGrow: 1,
  },
  group: {
    gap: space.sm,
  },
  // Can't be changed right now (after a lost answer).
  locked: {
    opacity: 0.5,
  },
  // An idea that would do nothing right now (you typed your own words).
  off: {
    opacity: 0.4,
  },
  // Starts as one line and grows to about 3 (TextField's own box for many lines is taller).
  noteInput: {
    minHeight: 52,
    maxHeight: 100,
    paddingTop: 14,
  },
  label: {
    ...font.label,
    marginLeft: space.xs,
  },
  helper: {
    ...font.small,
    marginLeft: space.xs,
  },
  problem: {
    color: colors.red,
    fontWeight: '700',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  // The same chips as the Pull up invite and "Who can see it?" when posting to your profile.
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
