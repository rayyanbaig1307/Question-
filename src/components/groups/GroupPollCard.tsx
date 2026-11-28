import Ionicons from '@expo/vector-icons/Ionicons';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { pollShare, pollTotal, votesWord, type GroupPoll } from '@/lib/groupPolls';
import { colors, font, radius, space } from '@/theme';

// 📊 A poll in a group chat: the question, and one row per option with a bar for its share of the votes and how
// many votes it has. Tap an option to vote, another to move your vote, or yours again to take it back. Votes are
// anonymous: the card only ever shows totals, and a ✓ on your own vote. A closed poll can't be tapped any more.
// Press and hold the card for the message menu (Reply, Pin, Close poll, Delete, Report…): the chat screen puts it on
// the bubble around this card, and `onHold` puts it on the options too – so holding an option opens the menu
// instead of voting when you let go.
export function GroupPollCard({ poll, myChoice, busy, onVote, onHold }: {
  poll: GroupPoll;
  // Your vote (0 = the first option), or null.
  myChoice: number | null;
  // The option whose vote is being sent right now (null = none): the rows wait for it.
  busy: number | null;
  onVote: (index: number) => void;
  onHold?: () => void;
}) {
  const closed = poll.closedAt !== null;
  const total = pollTotal(poll.counts);
  const most = Math.max(0, ...poll.counts);
  const footer = closed
    ? `Closed · ${votesWord(total)}`
    : total === 0
      ? 'No votes yet – tap to vote'
      : myChoice !== null
        ? `${votesWord(total)} · Tap your vote again to take it back`
        : `${votesWord(total)} · Tap to vote`;

  return (
    <View style={styles.card}>
      <Text style={styles.label}>{closed ? '📊 POLL · CLOSED' : '📊 POLL'}</Text>
      <Text style={styles.question}>{poll.question}</Text>
      {poll.options.map((option, index) => {
        const count = poll.counts[index] ?? 0;
        const mine = myChoice === index;
        // When it's closed, the winner (or winners, on a tie) stands out too.
        const winner = closed && total > 0 && count === most;
        const disabled = closed || busy !== null;
        const share = pollShare(poll.counts, index);
        return (
          <Pressable
            key={`${index}:${option}`}
            onPress={() => onVote(index)}
            {...(onHold ? { onLongPress: onHold } : {})}
            disabled={disabled}
            style={({ pressed }) => [styles.option, mine && styles.optionMine, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityState={{ selected: mine, disabled }}
            accessibilityLabel={`${option}: ${votesWord(count)}${closed ? '' : mine ? ' – your vote. Tap to take it back' : '. Tap to vote'}`}>
            <View style={[styles.fillBar, { width: `${Math.round(share * 100)}%` }]} />
            <Text style={[styles.optionText, (mine || winner) && styles.optionTextStrong]} numberOfLines={2}>
              {option}
            </Text>
            {mine ? <Ionicons name="checkmark-circle" size={18} color={colors.purple} /> : null}
            {busy === index ? <ActivityIndicator size="small" color={colors.purple} /> : <Text style={styles.count}>{count}</Text>}
          </Pressable>
        );
      })}
      <Text style={styles.footer}>{footer}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.purple,
    backgroundColor: colors.card,
    padding: space.md,
    gap: space.sm,
  },
  label: {
    ...font.label,
    color: colors.purple,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  question: {
    ...font.body,
    fontSize: 17,
    fontWeight: '800',
  },
  option: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    overflow: 'hidden',
  },
  optionMine: {
    borderWidth: 2,
    borderColor: colors.purple,
  },
  pressed: {
    opacity: 0.8,
  },
  // The share of the votes, behind the words.
  fillBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: colors.purple,
    opacity: 0.25,
  },
  optionText: {
    ...font.body,
    flex: 1,
    fontSize: 15,
  },
  optionTextStrong: {
    fontWeight: '800',
  },
  count: {
    ...font.label,
    color: colors.text,
  },
  footer: {
    ...font.small,
  },
});
