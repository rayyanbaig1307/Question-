import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { IconButton } from '@/components/IconButton';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import { friendlyError } from '@/lib/errors';
import {
  clockTime,
  defaultPick,
  maybePosted,
  newPlanId,
  PLAN_NOTE_MAX,
  PLAN_TIME_WORDS,
  PLANS_FULL,
  PLANS_OPEN_MAX,
  planStartsAt,
  planTimeChoices,
  planTimeProblem,
  postPlan,
  stepPick,
  usePlans,
  whenLabel,
  type PlanTimeChoice,
  type TimePick,
} from '@/lib/plans';
import { colors, font, radius, space } from '@/theme';

// Quick ideas – tapping one fills in the plan.
const PLAN_IDEAS = ['🏋️ Gym', '🍕 Food', '☕ Coffee', '🎮 Games', '🎬 Movie', '🛍️ Shopping'];
// How often the screen draws again by itself, so "Today at 6:42 PM" and "too soon" follow the clock.
const TICK_MS = 30_000;

// Post a plan 📋: what the plan is, and (if you want) when. All your friends see it on their Plans board, and the
// server tells them with a notification. It disappears for everyone at its time, or after 24 hours.
export default function NewPlan() {
  // "Today at 6:00 PM – it disappears then" and "too soon" are worked out from the clock each time the screen draws
  // (at least every 30 seconds, below), so the React Compiler must not keep an old one.
  'use no memo';
  const { userId } = useMe();
  const { showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  const plans = usePlans(userId);

  // The same id for every try on this screen, so trying again after a lost answer can't post it twice.
  const [id] = useState(() => newPlanId());
  const [note, setNote] = useState('');
  const [choice, setChoice] = useState<PlanTimeChoice>('none');
  const [pick, setPick] = useState<TimePick>(() => defaultPick());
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

  function pickIdea(idea: string) {
    // Fills in the plan when it's empty or still one of the ideas (never over words you typed).
    if (unsure || (note.trim() && !PLAN_IDEAS.includes(note))) return;
    Haptics.selectionAsync();
    setNote(idea);
  }

  const now = new Date();
  const choices = planTimeChoices(now);
  const startsAt = planStartsAt(choice, pick, now);
  const problem = planTimeProblem(startsAt, now.getTime());
  // This plan itself doesn't count (a try whose answer got lost may already be up).
  const full = plans.mine.filter((plan) => plan.id !== id).length >= PLANS_OPEN_MAX;
  const empty = note.trim() === '';

  async function post() {
    if (working.current || full) return;
    if (empty) {
      Alert.alert('Plan not posted', 'Write what the plan is.');
      return;
    }
    const notAllowed = checkClean(note, 'content');
    if (notAllowed) {
      Alert.alert('Plan not posted', notAllowed);
      return;
    }
    // Worked out again now (the screen may have been open a while). After a lost answer the time can't be changed,
    // so the server checks it: if the first try was saved, it says so; if not, it says why, and it can be changed.
    const clock = new Date();
    const at = planStartsAt(choice, pick, clock);
    const late = unsure ? null : planTimeProblem(at, clock.getTime());
    if (late) {
      Alert.alert('Plan not posted', PLAN_TIME_WORDS[late]);
      return;
    }
    working.current = true;
    setPosting(true);
    try {
      await postPlan(userId, { id, note, startsAt: at });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast('📋 Plan posted! Your friends can see it.');
      // Straight to the plan (Back goes to the board, never back to this form).
      router.replace(`/plans/${id}`);
    } catch (error) {
      // A clear "no" means it wasn't posted, so it can be changed again. A lost answer keeps it as it is.
      setUnsure(maybePosted(error));
      Alert.alert('Plan not posted', friendlyError(error));
    } finally {
      working.current = false;
      setPosting(false);
    }
  }

  if (plans.checked && !plans.available) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="New plan 📋" />
        <EmptyState emoji="📋" title="Plans aren't here yet" message="Check back soon!" />
      </View>
    );
  }

  const helper = problem ? PLAN_TIME_WORDS[problem] : startsAt ? `${whenLabel(startsAt, now)} – it disappears then.` : 'No set time – it disappears in 24 hours.';

  return (
    <View style={styles.fill}>
      <ScreenHeader title="New plan 📋" />
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <View style={styles.group}>
            <TextField
              label="What's the plan?"
              value={note}
              onChangeText={setNote}
              editable={!unsure}
              placeholder="Gym at 6? Anyone down for food?"
              maxLength={PLAN_NOTE_MAX}
              returnKeyType="done"
            />
            <View style={styles.chips}>
              {PLAN_IDEAS.map((idea) => (
                <Pressable
                  key={idea}
                  onPress={() => pickIdea(idea)}
                  disabled={unsure}
                  accessibilityRole="button"
                  style={[styles.chip, note === idea && styles.chipOn]}>
                  <Text style={[styles.chipText, note === idea && styles.chipTextOn]}>{idea}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.helper}>Only your friends see it.</Text>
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
                    disabled={unsure}
                    onPress={() => !unsure && setPick(stepPick(pick, -1))}
                  />
                  <Text style={styles.clock}>{startsAt ? clockTime(startsAt) : ''}</Text>
                  <IconButton
                    icon="add"
                    label="15 minutes later"
                    size={40}
                    background={colors.card}
                    disabled={unsure}
                    onPress={() => !unsure && setPick(stepPick(pick, 1))}
                  />
                </View>
              </View>
            ) : null}
            <Text style={[styles.helper, problem && styles.problem]}>{helper}</Text>
          </View>
          {full ? <Text style={[styles.helper, styles.problem]}>{PLANS_FULL}</Text> : null}
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.md }]}>
          {unsure ? <Text style={styles.unsure}>We couldn&apos;t tell if it went through – tap Post to check.</Text> : null}
          <Button
            title="Post plan"
            icon="add-circle"
            loading={posting}
            disabled={empty || full || (!unsure && problem !== null)}
            onPress={post}
          />
        </View>
      </KeyboardAvoidingView>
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
