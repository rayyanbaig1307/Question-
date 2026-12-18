import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { useOverlays } from '@/components/Overlays';
import { PillButton } from '@/components/ui/PillButton';
import { friendlyError } from '@/lib/errors';
import { deletePlan, placeLine, planWhenLine, reportPlan } from '@/lib/plans';
import { cancelPullUp, planError, reportPullUp } from '@/lib/pullUp';
import { answerPlanItem, goingWords, noteParts, type PlanAnswer, type PlanItem } from '@/lib/todaysPlans';
import type { Profile } from '@/lib/types';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, radius, space } from '@/theme';

// How much the words on a card may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// One card in "Today's plans" – the same look for both kinds of plan (for all friends, or for friends you picked):
//   the note (emoji + title), when, where (if there is a place), who made it, how many are going
//   someone else's plan: "I'm in" and "Can't". After "Can't" the card folds to "You said can't · Change".
//     On a plan for picked friends your answer is saved on the server and the maker sees it; on a plan for all
//     friends "Can't" stays on this phone and nobody is told (lib/todaysPlans.ts).
//   your own plan: who is in, and Delete (all friends) or Call off (picked friends).
//   ⋯ on every card: Report and Block on someone else's; Delete or Call off on yours.
// Tapping the card opens the plan's own screen. Problems are shown on the card itself.
// `whoIsIn`: the names of the people who are in, for your own plan (null: nothing to say).
// The time line changes with the clock, so the React Compiler must not keep an old drawing ('use no memo').
export function PlanCard({ item, me, myProfile, whoIsIn, onBlocked }: {
  item: PlanItem;
  me: string;
  myProfile: Profile | null;
  whoIsIn: string | null;
  onBlocked: () => void;
}) {
  'use no memo';
  const { showOptions, showToast } = useOverlays();
  const { report, confirmBlock } = useSafetyActions();
  // What went wrong with the last tap, in words.
  const [problem, setProblem] = useState<string | null>(null);
  // The answer being saved right now (its button shows a spinner).
  const [saving, setSaving] = useState<PlanAnswer | null>(null);
  // "Change" was tapped where the server can't take an answer back (a plan for picked friends): both buttons show
  // again until one is tapped. Remembered for the answer it was tapped on, so a new answer folds the card again.
  const [changing, setChanging] = useState<PlanAnswer | null>(null);
  const working = useRef(false);

  const { emoji, title } = noteParts(item.note);
  const maker = item.maker;
  const makerName = item.isMine ? 'You' : maker?.display_name || maker?.username || 'A friend';
  const where = placeLine(item.place);
  const reopened = changing !== null && changing === item.myAnswer;
  const answer: PlanAnswer | null = item.isMine ? null : reopened ? 'waiting' : item.myAnswer;
  const folded = answer === 'cant';
  // Deleting a plan for all friends; calling off a plan for picked friends.
  const endWord = item.kind === 'plan' ? 'Delete' : 'Call off';

  const open = () => router.push(item.kind === 'plan' ? `/plans/${item.id}` : `/pull-up/${item.id}`);

  async function say(next: PlanAnswer) {
    if (working.current) return;
    working.current = true;
    setProblem(null);
    setSaving(next);
    Haptics.selectionAsync();
    try {
      const saved = await answerPlanItem(me, item, next, myProfile);
      // Nothing was saved ("Change" on a plan for picked friends): show both buttons again here.
      if (!saved && next === 'waiting') setChanging(item.myAnswer);
      else setChanging(null);
    } catch (error) {
      setProblem(friendlyError(error));
    } finally {
      working.current = false;
      setSaving(null);
    }
  }

  function end() {
    Alert.alert(
      item.kind === 'plan' ? 'Delete this plan?' : 'Call off this plan?',
      item.kind === 'plan' ? 'It disappears for everyone straight away.' : 'It disappears for everyone you invited, and they are told.',
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: endWord,
          style: 'destructive',
          onPress: async () => {
            setProblem(null);
            try {
              if (item.kind === 'plan') await deletePlan(me, item.id);
              else await cancelPullUp(me, item.id);
              showToast(item.kind === 'plan' ? '🗑️ Plan deleted' : '🗑️ Plan called off');
            } catch (error) {
              setProblem(friendlyError(planError(error)));
            }
          },
        },
      ],
    );
  }

  function openMenu() {
    Haptics.selectionAsync();
    if (item.isMine) {
      showOptions({
        title: 'Your plan',
        options: [
          { label: 'Open plan', onPress: open },
          { label: `🗑️ ${endWord}`, destructive: true, onPress: end },
        ],
      });
      return;
    }
    // Someone whose profile the phone doesn't have can still be reported and blocked.
    const person = { id: item.makerId, username: maker?.username ?? 'this person' };
    showOptions({
      title: maker ? `@${maker.username}` : 'This plan',
      options: [
        { label: 'View profile', onPress: () => router.push(`/profile/${item.makerId}`) },
        {
          label: 'Report',
          // The report keeps a copy of the plan (lib/plans.ts, lib/pullUp.ts).
          onPress: () =>
            report({
              user: person,
              contentType: 'user',
              contentId: item.makerId,
              onBlocked,
              send: async (reason) => {
                try {
                  if (item.kind === 'plan') await reportPlan(me, { id: item.id, user_id: item.makerId }, reason);
                  else await reportPullUp(me, { id: item.id, sender_id: item.makerId }, reason);
                } catch (error) {
                  throw planError(error);
                }
              },
            }),
        },
        { label: 'Block', destructive: true, onPress: () => confirmBlock(person, onBlocked) },
      ],
    });
  }

  return (
    <View style={[styles.card, item.isMine && styles.cardMine]}>
      <View style={styles.top}>
        <Pressable
          style={({ pressed }) => [styles.main, pressed && styles.pressed]}
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel={`${item.isMine ? 'Your plan' : `${makerName}'s plan`}: ${item.note}`}
          accessibilityHint="Opens the plan">
          <Text style={styles.emoji} accessibilityElementsHidden importantForAccessibility="no">
            {emoji}
          </Text>
          <View style={styles.words}>
            <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {title}
            </Text>
            {folded ? null : (
              <>
                <Text style={styles.line} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                  {planWhenLine(item.startsAt)}
                </Text>
                {where ? (
                  <Text style={styles.line} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                    {where}
                  </Text>
                ) : null}
              </>
            )}
          </View>
        </Pressable>
        <Pressable
          onPress={openMenu}
          hitSlop={8}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`More about ${item.isMine ? 'your plan' : `${makerName}'s plan`}`}>
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.textMuted} />
        </Pressable>
      </View>

      {folded ? (
        <View style={styles.foldedRow}>
          <Text style={styles.line} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            You said can&apos;t
          </Text>
          <Text style={styles.line} accessibilityElementsHidden importantForAccessibility="no">
            ·
          </Text>
          <Pressable
            onPress={() => say('waiting')}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`Change your answer on ${makerName}'s plan`}>
            <Text style={styles.link} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              Change
            </Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.maker}>
            <Avatar path={item.isMine ? myProfile?.avatar_path : maker?.avatar_path} name={makerName} size={24} />
            <Text style={styles.makerName} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {item.isMine ? (item.kind === 'plan' ? 'Your plan · all friends' : 'Your plan · picked friends') : makerName}
            </Text>
            <Text style={styles.going} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {goingWords(item)}
            </Text>
          </View>
          {item.isMine ? (
            <>
              {whoIsIn ? (
                <Text style={styles.line} numberOfLines={2} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                  {whoIsIn}
                </Text>
              ) : null}
              <View style={styles.buttons}>
                <PillButton title={endWord} tone="soft" small icon="trash-outline" onPress={end} accessibilityLabel={`${endWord} your plan`} />
              </View>
            </>
          ) : answer === 'in' ? (
            <View style={styles.foldedRow}>
              <Text style={styles.inText} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                ✅ You&apos;re in
              </Text>
              <Text style={styles.line} accessibilityElementsHidden importantForAccessibility="no">
                ·
              </Text>
              <Pressable
                onPress={() => say('waiting')}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`Change your answer on ${makerName}'s plan`}>
                <Text style={styles.link} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                  Change
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.buttons}>
              <PillButton
                title="I'm in"
                small
                loading={saving === 'in'}
                disabled={saving !== null}
                onPress={() => say('in')}
                accessibilityLabel={`I'm in for ${makerName}'s plan`}
              />
              <PillButton
                title="Can't"
                tone="soft"
                small
                loading={saving === 'cant'}
                disabled={saving !== null}
                onPress={() => say('cant')}
                accessibilityLabel={`I can't make ${makerName}'s plan`}
              />
            </View>
          )}
        </>
      )}
      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert" maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  // Your own plan stands out a little.
  cardMine: {
    borderColor: colors.accent,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  pressed: {
    opacity: 0.7,
  },
  emoji: {
    fontSize: 30,
  },
  words: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...font.heading,
  },
  line: {
    ...font.small,
  },
  more: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  maker: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  makerName: {
    ...font.label,
    color: colors.text,
    flexShrink: 1,
  },
  going: {
    ...font.small,
    marginLeft: 'auto',
  },
  buttons: {
    flexDirection: 'row',
    gap: space.sm,
  },
  foldedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 32,
  },
  inText: {
    ...font.label,
    color: colors.greenText,
  },
  link: {
    ...font.label,
    color: colors.text,
    textDecorationLine: 'underline',
  },
  problem: {
    ...font.small,
    color: colors.red,
    fontWeight: '700',
  },
});
