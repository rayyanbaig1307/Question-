import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { pinKeyForGroup, sortByPins } from '@/lib/chatPins';
import type { GroupChatSummary } from '@/lib/groupChat';
import type { PeekGroup } from '@/lib/groups';
import { avatarUrl } from '@/lib/media';
import { colors, gradients, radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// Your groups on the Chat page: one row of square tiles that you slide sideways.
// A tile is the group's photo, or its first letters on a color picked from its name, with the name under it.
// A pink dot on the corner means there is something new in that group's chat. Pinned groups (Peekaboo+) come
// first, with a small 📌. The last tile, "+", makes a new group (with no groups yet it is the only tile).
// Tap a tile to open the group chat. Hold it for its menu.
// ---------------------------------------------------------------------------

// The side of a tile's square.
const TILE = 56;
// The room a tile takes sideways: wider than the square, so a name like "Weekend crew" fits under it.
const TILE_ROOM = 80;
// How much the names and the letters may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.2;

// The letters on a tile without a photo: the first letter of the first two words ("Weekend crew" → "WC",
// "Gang" → "G"). Array.from keeps an emoji whole.
export function groupLetters(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map((word) => Array.from(word)[0] ?? '').join('');
  return (letters || '?').toUpperCase();
}

// What a screen reader says for a tile: "Weekend crew, 2 unread" (and ", pinned" for a pinned group).
export function groupTileLabel(name: string, unread: number, pinned: boolean): string {
  return [name, unread > 0 ? `${unread} unread` : null, pinned ? 'pinned' : null].filter(Boolean).join(', ');
}

export function GroupTiles({ groups, chats, pins, onMenu }: {
  groups: PeekGroup[];
  // Each group's chat: how many messages you haven't read.
  chats: Map<string, GroupChatSummary>;
  // Your pinned chats (lib/chatPins.ts).
  pins: string[];
  // Hold a tile: the Chat page opens that group's menu.
  onMenu: (group: PeekGroup) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.row}>
      {sortByPins(groups, (group) => pinKeyForGroup(group.id), pins).map((group) => (
        <GroupTile
          key={group.id}
          group={group}
          unread={chats.get(group.id)?.unread ?? 0}
          pinned={pins.includes(pinKeyForGroup(group.id))}
          onMenu={() => onMenu(group)}
        />
      ))}
      <Pressable
        onPress={() => router.push('/groups/new')}
        style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="New group">
        <View style={[styles.square, styles.newSquare]}>
          <Ionicons name="add" size={28} color={colors.text} />
        </View>
        <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          New group
        </Text>
      </Pressable>
    </ScrollView>
  );
}

function GroupTile({ group, unread, pinned, onMenu }: {
  group: PeekGroup;
  unread: number;
  pinned: boolean;
  onMenu: () => void;
}) {
  const photo = avatarUrl(group.photo_path);
  return (
    <Pressable
      // Opens the group chat (its drops and members are one tap away from there).
      onPress={() => router.push(`/groups/chat/${group.id}`)}
      onLongPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onMenu();
      }}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
      accessibilityRole="button"
      // The dot, the 📌 and the letters are only for the eyes: the tile says it all in one go.
      accessibilityLabel={groupTileLabel(group.name, unread, pinned)}
      accessibilityHint="Hold for options">
      <View style={styles.squareBox}>
        {photo ? (
          <Image source={{ uri: photo }} style={styles.square} contentFit="cover" transition={150} />
        ) : (
          <LinearGradient colors={gradients.ocean} style={styles.square}>
            <Text style={styles.letters} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {groupLetters(group.name)}
            </Text>
          </LinearGradient>
        )}
        {pinned ? (
          <Text style={styles.pin} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            📌
          </Text>
        ) : null}
        {unread > 0 ? <View style={styles.dot} /> : null}
      </View>
      <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        {group.name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The names start where the labels above them start (a name is as wide as its tile, the square sits in the
  // middle). The space at the top keeps the dot and the 📌 (they stick out of the square a little) from being
  // cut off.
  row: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.sm,
    gap: space.sm,
  },
  // No fixed height: with big text the name under the square gets taller and the tile grows with it.
  tile: {
    width: TILE_ROOM,
    alignItems: 'center',
    gap: 6,
  },
  pressed: {
    opacity: 0.6,
  },
  squareBox: {
    width: TILE,
    height: TILE,
  },
  square: {
    width: TILE,
    height: TILE,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  newSquare: {
    backgroundColor: colors.card,
  },
  // White letters on the blue → purple blend, the same as people without a photo (components/Avatar.tsx).
  letters: {
    color: colors.white,
    fontSize: 20,
    fontWeight: '900',
    paddingHorizontal: 4,
  },
  // Something new in this group: a pink dot on the top right corner, with a thin edge in the page color.
  dot: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.pink,
    borderWidth: 2,
    borderColor: colors.bg,
  },
  pin: {
    position: 'absolute',
    top: -4,
    left: -4,
    fontSize: 12,
  },
  name: {
    alignSelf: 'stretch',
    textAlign: 'center',
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
});
