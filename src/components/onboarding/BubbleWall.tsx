import { StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import type { Profile } from '@/lib/types';
import { avatarTint } from '@/theme';

// ---------------------------------------------------------------------------
// The wall of round bubbles at the top of "Find your friends".
//
// Real people come first: the pictures (or first letters) of people you may know, when the server has
// some for you. The other bubbles are soft Peekaboo ones with an emoji – never a made-up letter that
// could look like a real person.
//
// It is only decoration: a screen reader skips it, and it can't be tapped. The same people are in the
// list right under it, with their names and an Add button.
// ---------------------------------------------------------------------------

export type WallPerson = Pick<Profile, 'id' | 'username' | 'display_name' | 'avatar_path'>;

const ACROSS = 5;
const BIGGEST = 64;
const EMOJI = ['👀', '💗', '✨', '📸', '🎯'];

// Where the people go, so they are spread over the wall instead of filling the first row:
// place 3, then 10, then 2, … (every place is used once).
export function wallOrder(places: number): number[] {
  return Array.from({ length: places }, (_, index) => (index * 7 + 2) % places);
}

export function BubbleWall({ people, width, rows = 3 }: {
  // People you may know (may be empty).
  people: WallPerson[];
  // The room the wall has from side to side.
  width: number;
  // 3 rows, or 2 on a short phone.
  rows?: 2 | 3;
}) {
  const places = ACROSS * rows;
  const gap = width < 300 ? 10 : 14;
  const size = Math.max(32, Math.min(BIGGEST, Math.floor((width - gap * (ACROSS - 1)) / ACROSS)));

  // Each place holds a person, or nothing (then it gets an emoji bubble).
  const inPlace: (WallPerson | null)[] = Array.from({ length: places }, () => null);
  wallOrder(places).forEach((place, index) => {
    if (index < people.length) inPlace[place] = people[index];
  });

  return (
    <View style={[styles.wall, { gap }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      {Array.from({ length: rows }, (_, row) => (
        <View key={row} style={[styles.row, { gap }]}>
          {inPlace.slice(row * ACROSS, (row + 1) * ACROSS).map((person, column) => {
            const place = row * ACROSS + column;
            if (person) {
              return <Avatar key={place} path={person.avatar_path} name={person.display_name || person.username} size={size} />;
            }
            const emoji = EMOJI[place % EMOJI.length];
            return (
              <View
                key={place}
                style={[styles.bubble, { width: size, height: size, borderRadius: size / 2, backgroundColor: avatarTint(`${emoji}${place}`) }]}>
                {/* The emoji keeps its size with big text, so it stays inside its bubble. */}
                <Text style={{ fontSize: size * 0.42 }} allowFontScaling={false}>
                  {emoji}
                </Text>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wall: {
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
  },
  // A little see-through, so the real people stand out next to them.
  bubble: {
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.6,
  },
});
