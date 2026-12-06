import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { useOverlays } from '@/components/Overlays';
import { PlusPill } from '@/components/PlusBadge';
import { useMe } from '@/lib/auth';
import { usePersonPlus, usePlus } from '@/lib/plus';

// The gold "⭐ Plus" pill next to the name of someone who has Peekaboo+ – everywhere a name shows: the feed,
// comments, chats, "Who peeked", friends lists, search results and the friend map. It is the same pill as on the
// profile (the owner, 6 Dec 2026: "It should show it everywhere the plus pill"; before that it was a small star,
// which is where this file's name comes from).
// Shows nothing at all for everyone else, and goes away by itself when their Plus runs out.
//
// Tapping the pill on SOMEONE ELSE's name opens a small sheet about Peekaboo+ with a button to get it. On your own
// name it does nothing (you know).
//
// It asks nothing of the server by itself for a whole list: the screen hands its people over once (primePlus in
// lib/plus.ts) and every pill reads from that one answer.
//
// `name`: who it is, for the sheet's words ("Sam has Peekaboo+").
// `tiny`: a smaller pill, next to small names (a map pin, a sender's name in a group chat).
// `inline`: the pill sits INSIDE a line of text (a comment: "Sam ⭐ Plus nice one!"), with a space after it.
// `plain`: just the pill, no tap (on a map pin, where a tap belongs to the pin).
export function PlusStar({ userId, name, tiny = false, inline = false, plain = false }: {
  userId: string | null | undefined;
  name?: string | null;
  tiny?: boolean;
  inline?: boolean;
  plain?: boolean;
}) {
  const plus = usePersonPlus(userId);
  const iHavePlus = usePlus();
  const { userId: me } = useMe();
  const { showOptions } = useOverlays();
  if (!plus || !userId) return null;

  const mine = userId === me;
  const who = name?.trim() || 'They';
  const spoken = mine ? 'You have Peekaboo+' : `${who} has Peekaboo+`;
  const pill = <PlusPill size={tiny ? 'tiny' : 'small'} />;
  const box = inline ? styles.inline : styles.box;

  const open = () =>
    showOptions({
      title: iHavePlus ? `⭐ ${who} has Peekaboo+ too` : `⭐ ${who} has Peekaboo+`,
      message: iHavePlus
        ? 'You both have the gold Plus badge next to your name.'
        : 'Get the gold Plus badge next to your name too – plus who viewed your profile, app themes, 48 stickers and more.',
      options: [{ label: iHavePlus ? 'See my Peekaboo+' : 'Get Peekaboo+ ⭐', onPress: () => router.push('/plus') }],
    });

  // Your own pill, or one that isn't for tapping: just the pill.
  const mark =
    mine || plain ? (
      <View style={box} accessible accessibilityLabel={spoken}>
        {pill}
      </View>
    ) : (
      <Pressable
        onPress={open}
        hitSlop={10}
        style={box}
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityHint={iHavePlus ? undefined : 'Opens how to get Peekaboo+'}>
        {pill}
      </Pressable>
    );

  // Inside a line of text: a space after it, so the pill never touches the words that follow.
  return inline ? <>{mark} </> : mark;
}

const styles = StyleSheet.create({
  box: {
    alignSelf: 'center',
    flexShrink: 0,
  },
  // Inside a line of text a box sits ON the line; a little lower puts the pill level with the words.
  inline: {
    transform: [{ translateY: 3 }],
  },
});
