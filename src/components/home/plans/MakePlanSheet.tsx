import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { KeyboardSafeView } from '@/components/KeyboardSafeView';
import { PillButton } from '@/components/ui/PillButton';
import { SearchPill } from '@/components/ui/SearchPill';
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
  PLAN_WHEN_WORDS,
  planWhenChoices,
  planWhenProblem,
  planWhenStartsAt,
  planWhenWords,
  quickPickNote,
  startOfLocalDay,
  stepPick,
  type PlanWhenChoice,
  type TimePick,
} from '@/lib/plans';
import { inviteList, inviteToPlan, maybeSent, newPullUpId, pickedNames, planError, PULL_UP_MAX_FRIENDS } from '@/lib/pullUp';
import type { Profile } from '@/lib/types';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

// Who the plan is for: all your friends (saved as a plan) or friends you pick (saved as an invite).
export type PlanWho = 'all' | 'pick';

// What the sheet says when a send's answer got lost: it may have been sent, so nothing can be changed and Send
// sends exactly the same plan again (the server keeps only one).
export const MAYBE_SENT_WORDS = "We couldn't tell if it was sent. Tap Send again – it won't be sent twice.";

const nameOf = (person: Profile) => person.display_name || person.username;

// 📋 "Make a plan" – the sheet on the Plans tab (the owner, 18 Dec 2026). From the top:
//   What?  a short note (up to 100 letters) or a quick pick (🍔 Food, 🏋️ Gym, 🎮 Chill, 📚 Study, 🎉 Party, 🚗 Drive)
//   When?  Now · In 1 hour · Tonight · Pick a time (the plan stays up until 3 hours after it starts)
//   Where? optional (up to 60 letters – a spot, not an address)
//   Who?   All friends, or Pick friends (up to 12, with a search box)
// All friends → makePlan (lib/plans.ts); picked friends → inviteToPlan (lib/pullUp.ts). The choice is fixed when
// Send is tapped: a send for picked friends that fails is NEVER sent to all friends instead. Problems are shown
// inside the sheet (a toast would be hidden behind it). `onSent` gets the words for a toast, shown once it's closed.
// `friend`: someone to pick from the start ("Invite to a plan" in Who's down). `friends`: your friends list.
// `downIds`: friends who are down (suggested first). `onMap`: friends on the map, most recent first.
// `canAll` / `canPick`: what this server can do (useTodaysPlans). The time words change with the clock ('use no memo').
export function MakePlanSheet({ me, visible, friend, friends, downIds, onMap, canAll, canPick, onClose, onSent }: {
  me: string;
  visible: boolean;
  friend: Profile | null;
  friends: readonly Profile[] | null;
  downIds: ReadonlySet<string>;
  onMap: readonly string[];
  canAll: boolean;
  canPick: boolean;
  onClose: () => void;
  onSent: (words: string) => void;
}) {
  'use no memo';
  const [note, setNote] = useState('');
  const [place, setPlace] = useState('');
  const [choice, setChoice] = useState<PlanWhenChoice>('now');
  const [pick, setPick] = useState<TimePick>(() => defaultPick());
  // The day "Tonight" and "Pick a time" were picked on (see planWhenStartsAt).
  const [pickDay, setPickDay] = useState(() => startOfLocalDay());
  const [who, setWho] = useState<PlanWho>(friend ? 'pick' : 'all');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(friend ? [friend.id] : []));
  const [first, setFirst] = useState<string[]>(() => (friend ? [friend.id] : []));
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState('');
  // The same ids for every try while the sheet is open, so trying again after a lost answer can't send twice.
  const [planId, setPlanId] = useState(() => newPlanId());
  const [inviteId, setInviteId] = useState(() => newPullUpId());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The last send's answer got lost: everything stays as it was until a send gets a clear answer.
  const [unsure, setUnsure] = useState(false);
  const sending = useRef(false);

  // Opened again with a friend picked (from Who's down): start with them picked – unless a send is in doubt.
  // Closing the sheet keeps what you typed for next time.
  const openedFor = useRef<string | null>(friend?.id ?? null);
  useEffect(() => {
    if (!visible) {
      openedFor.current = null;
      return;
    }
    if (!friend || unsure || openedFor.current === friend.id) return;
    openedFor.current = friend.id;
    setWho('pick');
    setPicked(new Set([friend.id]));
    setFirst([friend.id]);
    setProblem(null);
  }, [visible, friend, unsure]);

  const now = new Date();
  const startsAt = planWhenStartsAt(choice, pick, now, pickDay);
  const ahead = pickDaysAhead(pick, pickDay, now);
  const shownPick: TimePick = { tomorrow: ahead >= 1, minutes: pick.minutes };
  const whenProblem = planWhenProblem(startsAt, now.getTime());
  // A "who" this server can't do is never offered (and never chosen behind your back).
  const whoChoices: { key: PlanWho; label: string }[] = [
    ...(canAll ? [{ key: 'all' as const, label: 'All friends' }] : []),
    ...(canPick ? [{ key: 'pick' as const, label: 'Pick friends' }] : []),
  ];
  // "All friends" isn't on this server but "Pick friends" is: Pick friends is chosen, so a missing button is never
  // left ticked. Only ever this way round – a plan meant for picked friends never turns into one for all friends.
  if (!unsure && who === 'all' && !canAll && canPick) setWho('pick');
  const whoOk = who === 'all' ? canAll : canPick;
  const list = inviteList([...(friends ?? [])], { first, picked, down: downIds, onMap, all: showAll, search });
  const listed = [...list.first, ...list.others];
  const pickedFriends = (friends ?? []).filter((person) => picked.has(person.id));
  const ready = note.trim() !== '' && whoOk && (who === 'all' || picked.size > 0) && !whenProblem;

  function changed() {
    setProblem(null);
  }

  function choose(next: PlanWhenChoice) {
    Haptics.selectionAsync();
    setChoice(next);
    setPickDay(startOfLocalDay());
    changed();
  }

  function toggle(person: Profile) {
    Haptics.selectionAsync();
    if (picked.has(person.id)) {
      setPicked((current) => {
        const next = new Set(current);
        next.delete(person.id);
        return next;
      });
      changed();
      return;
    }
    if (picked.size >= PULL_UP_MAX_FRIENDS) {
      setProblem(`You can invite up to ${PULL_UP_MAX_FRIENDS} friends at a time.`);
      return;
    }
    setPicked((current) => new Set(current).add(person.id));
    changed();
  }

  function startOver() {
    setNote('');
    setPlace('');
    setChoice('now');
    setPick(defaultPick());
    setPickDay(startOfLocalDay());
    setWho(canAll ? 'all' : 'pick');
    setPicked(new Set());
    setFirst([]);
    setShowAll(false);
    setSearch('');
    setPlanId(newPlanId());
    setInviteId(newPullUpId());
    setUnsure(false);
    setProblem(null);
    openedFor.current = null;
  }

  async function send() {
    if (sending.current) return;
    const cleanNote = note.trim();
    if (!cleanNote) {
      setProblem('Write what the plan is.');
      return;
    }
    if (whenProblem) {
      setProblem(PLAN_WHEN_WORDS[whenProblem]);
      return;
    }
    if (!whoOk) {
      setProblem(who === 'all' ? "Plans for all friends aren't available right now." : "Picking friends isn't available right now.");
      return;
    }
    if (who === 'pick' && picked.size === 0) {
      setProblem('Pick at least one friend.');
      return;
    }
    Keyboard.dismiss();
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      let words: string;
      if (who === 'all') {
        await makePlan(me, { id: planId, note: cleanNote, place: place.trim(), startsAt });
        words = '📋 Plan made – your friends can see it';
      } else {
        // Only ever the friends you picked. If this fails, the error is shown here – never sent to all friends.
        const count = await inviteToPlan(me, { id: inviteId, friends: [...picked], note: cleanNote, place: place.trim(), startsAt });
        words = count === 1 ? '📋 Invite sent to 1 friend' : `📋 Invite sent to ${count} friends`;
      }
      startOver();
      onClose();
      onSent(words);
    } catch (error) {
      if (maybePosted(error) || maybeSent(error)) {
        setUnsure(true);
        setProblem(MAYBE_SENT_WORDS);
      } else {
        setProblem(friendlyError(planError(error)));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSafeView style={styles.fill}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.sheet}>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={styles.title} accessibilityRole="header">
              📋 Make a plan
            </Text>

            <Text style={styles.label}>What?</Text>
            <TextInput
              value={note}
              onChangeText={(value) => {
                setNote(value);
                changed();
              }}
              editable={!unsure}
              placeholder="Food, gym, a movie…"
              placeholderTextColor={colors.textFaint}
              keyboardAppearance={keyboardAppearance}
              selectionColor={colors.accent}
              maxLength={PLAN_NOTE_MAX}
              accessibilityLabel="What's the plan?"
              style={styles.input}
            />
            <View style={styles.chips}>
              {PLAN_QUICK_PICKS.map((quick) => {
                const words = quickPickNote(quick);
                const on = note.trim() === words;
                return (
                  <Chip
                    key={quick.key}
                    label={words}
                    on={on}
                    disabled={unsure}
                    onPress={() => {
                      setNote(words);
                      changed();
                    }}
                  />
                );
              })}
            </View>

            <Text style={styles.label}>When?</Text>
            <View style={styles.chips}>
              {planWhenChoices(now).map((item) => (
                <Chip key={item.key} label={item.label} on={choice === item.key} disabled={unsure} onPress={() => choose(item.key)} />
              ))}
            </View>
            {choice === 'pick' ? (
              <View style={styles.picker}>
                <View style={styles.chips}>
                  {[false, true].map((tomorrow) => (
                    <Chip
                      key={tomorrow ? 'tomorrow' : 'today'}
                      label={tomorrow ? 'Tomorrow' : 'Today'}
                      on={ahead === (tomorrow ? 1 : 0)}
                      disabled={unsure}
                      onPress={() => {
                        setPick({ ...shownPick, tomorrow });
                        setPickDay(startOfLocalDay());
                        changed();
                      }}
                    />
                  ))}
                </View>
                <View style={styles.clockRow}>
                  <PillButton
                    title="−"
                    tone="soft"
                    small
                    disabled={unsure}
                    accessibilityLabel="15 minutes earlier"
                    onPress={() => {
                      setPick(stepPick(shownPick, -1));
                      setPickDay(startOfLocalDay());
                      changed();
                    }}
                  />
                  <Text style={styles.clock}>{startsAt ? clockTime(startsAt) : ''}</Text>
                  <PillButton
                    title="+"
                    tone="soft"
                    small
                    disabled={unsure}
                    accessibilityLabel="15 minutes later"
                    onPress={() => {
                      setPick(stepPick(shownPick, 1));
                      setPickDay(startOfLocalDay());
                      changed();
                    }}
                  />
                </View>
              </View>
            ) : null}
            <Text style={[styles.hint, whenProblem && styles.bad]}>
              {whenProblem ? PLAN_WHEN_WORDS[whenProblem] : `${planWhenWords(startsAt, now)} · stays up for 3 hours`}
            </Text>

            <Text style={styles.label}>Where? (optional)</Text>
            <TextInput
              value={place}
              onChangeText={(value) => {
                setPlace(value);
                changed();
              }}
              editable={!unsure}
              placeholder="A spot, like the park – not an address"
              placeholderTextColor={colors.textFaint}
              keyboardAppearance={keyboardAppearance}
              selectionColor={colors.accent}
              maxLength={PLAN_PLACE_MAX}
              accessibilityLabel="Where? (optional)"
              style={styles.input}
            />

            <Text style={styles.label}>Who?</Text>
            {whoChoices.length > 0 ? (
              <View style={styles.chips}>
                {whoChoices.map((item) => (
                  <Chip
                    key={item.key}
                    label={item.label}
                    on={who === item.key}
                    disabled={unsure}
                    onPress={() => {
                      setWho(item.key);
                      changed();
                    }}
                  />
                ))}
              </View>
            ) : null}
            {!whoOk ? (
              <Text style={[styles.hint, styles.bad]}>
                {who === 'all' ? "Plans for all friends aren't available right now." : "Picking friends isn't available right now."}
              </Text>
            ) : who === 'all' ? (
              <Text style={styles.hint}>All your friends can see it and tap &quot;I&apos;m in&quot;.</Text>
            ) : (
              <View style={styles.people}>
                <Text style={styles.hint}>
                  {pickedFriends.length > 0
                    ? `Inviting ${pickedNames(pickedFriends.map(nameOf))} · ${picked.size}/${PULL_UP_MAX_FRIENDS}`
                    : `Pick up to ${PULL_UP_MAX_FRIENDS} friends. Only they see it.`}
                </Text>
                {!list.short && showAll ? (
                  <SearchPill value={search} onChangeText={setSearch} placeholder="Search your friends" label="Search your friends" />
                ) : null}
                {friends === null ? (
                  <Text style={styles.hint}>Loading your friends…</Text>
                ) : friends.length === 0 ? (
                  <Text style={styles.hint}>Add some friends first – then you can invite them.</Text>
                ) : (
                  listed.map((person) => {
                    const on = picked.has(person.id);
                    return (
                      <Pressable
                        key={person.id}
                        onPress={() => toggle(person)}
                        disabled={unsure}
                        style={({ pressed }) => [styles.person, pressed && styles.pressed]}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on, disabled: unsure }}
                        accessibilityLabel={`Invite ${nameOf(person)}${downIds.has(person.id) ? ', down now' : ''}`}>
                        <Avatar path={person.avatar_path} name={nameOf(person)} size={36} />
                        <Text style={styles.personName} numberOfLines={1}>
                          {nameOf(person)}
                        </Text>
                        {downIds.has(person.id) ? <Text style={styles.down}>down</Text> : null}
                        <View style={[styles.tick, on && styles.tickOn]}>
                          {on ? <Text style={styles.tickText}>✓</Text> : null}
                        </View>
                      </Pressable>
                    );
                  })
                )}
                {list.noMatch ? <Text style={styles.hint}>No friends match.</Text> : null}
                {!list.short ? (
                  <PillButton
                    title={showAll ? 'Show fewer' : `See all friends (${friends?.length ?? 0})`}
                    tone="soft"
                    small
                    onPress={() => {
                      if (showAll) {
                        // The picked ones go first, so nobody you ticked disappears.
                        setFirst([...picked]);
                        setSearch('');
                      }
                      setShowAll(!showAll);
                    }}
                  />
                ) : null}
              </View>
            )}
          </ScrollView>
          {problem ? (
            <Text style={styles.problem} accessibilityRole="alert">
              {problem}
            </Text>
          ) : null}
          <PillButton
            title={who === 'all' ? 'Share with all friends' : 'Send invite'}
            icon="paper-plane"
            loading={busy}
            disabled={!ready}
            onPress={send}
          />
        </View>
      </KeyboardSafeView>
    </Modal>
  );
}

// One round choice ("🍔 Food", "Now", "All friends").
function Chip({ label, on, disabled, onPress }: { label: string; on: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      disabled={disabled}
      style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}
      accessibilityRole="radio"
      accessibilityState={{ selected: on, disabled: !!disabled }}
      accessibilityLabel={label}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.overlay,
  },
  sheet: {
    maxHeight: '92%',
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: space.lg,
    paddingBottom: space.xl,
    gap: space.sm,
  },
  scroll: {
    flexGrow: 0,
  },
  content: {
    gap: space.sm,
  },
  title: {
    ...font.heading,
  },
  label: {
    ...font.label,
    marginTop: space.sm,
  },
  input: {
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  chip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipText: {
    ...font.label,
    color: colors.text,
  },
  chipTextOn: {
    color: colors.onAccent,
  },
  pressed: {
    opacity: 0.7,
  },
  picker: {
    gap: space.sm,
  },
  clockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  clock: {
    ...font.heading,
    minWidth: 96,
    textAlign: 'center',
  },
  hint: {
    ...font.small,
  },
  bad: {
    color: colors.red,
    fontWeight: '700',
  },
  people: {
    gap: space.sm,
  },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 48,
  },
  personName: {
    ...font.body,
    flex: 1,
    fontWeight: '600',
  },
  down: {
    ...font.small,
    color: colors.greenText,
    fontWeight: '700',
  },
  tick: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  tickText: {
    color: colors.onAccent,
    fontSize: 14,
    fontWeight: '800',
  },
  problem: {
    ...font.small,
    color: colors.red,
    fontWeight: '700',
  },
});
