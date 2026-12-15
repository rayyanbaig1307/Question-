import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { useOverlays } from '@/components/Overlays';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { UNFOLLOW_FRIEND_WORDS, unfollowPerson } from '@/lib/follows';
import { usePullUps } from '@/lib/pullUp';
import { colors, font, radius, space } from '@/theme';
import { thinIcon } from '@/lib/thinIcon';

// The row of small buttons on a FRIEND's profile (the owner, 6 Dec 2026: "add the send a message button here as well
// as pin as a bestie button… small and not super big… super simple and symmetrical"):
//
//     💬 Message   💗 Bestie   📍 Pull up   ✓ Friends
//
// Every button is the same size, with a picture on top and one word under it. A button whose feature the server
// doesn't have yet (besties, Pull up) is left out, and the others share the row evenly.
//
// `bestie`: undefined = the server has no besties yet (no button); true / false = pinned or not.
// `onBestie`: pin or unpin (the profile screen does it, and says what happened).
// `onChanged`: after unfollowing, so the profile loads again.
// `linkId`: the old friend row, only on a server without followers yet (lib/follows.ts).
export function FriendActions({ person, linkId, bestie, onBestie, onChanged }: {
  person: { id: string; username: string; display_name?: string | null };
  linkId?: string;
  bestie: boolean | undefined;
  onBestie: () => void;
  onChanged: () => void;
}) {
  const { userId } = useMe();
  const pullUps = usePullUps(userId);
  const { showOptions, showToast } = useOverlays();
  const [busy, setBusy] = useState(false);
  const name = person.display_name?.trim() || `@${person.username}`;

  // Friends ✓ (you follow each other): the only thing behind it is Unfollow, which ends the friendship. It says so
  // first.
  const friendMenu = () =>
    showOptions({
      title: `@${person.username}`,
      message: UNFOLLOW_FRIEND_WORDS,
      options: [
        {
          label: 'Unfollow',
          destructive: true,
          onPress: async () => {
            setBusy(true);
            try {
              await unfollowPerson(userId, person.id, { kind: 'friends', linkId });
              showToast(`Unfollowed @${person.username}. You're not friends any more.`);
              onChanged();
            } catch (error) {
              Alert.alert('Oops', friendlyError(error));
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    });

  return (
    <View style={styles.row}>
      <Tile icon="chatbubble-ellipses" word="Message" label={`Send ${name} a message`} onPress={() => router.push(`/chat/${person.id}`)} />
      {bestie === undefined ? null : (
        <Tile
          icon={bestie ? 'heart' : 'heart-outline'}
          word="Bestie"
          on={bestie}
          label={bestie ? `${name} is pinned as a bestie. Unpin` : `Pin ${name} as a bestie`}
          onPress={onBestie}
        />
      )}
      {pullUps.available ? (
        <Tile
          icon="location"
          word="Pull up"
          label={`Invite ${name} to pull up`}
          onPress={() => router.push({ pathname: '/pull-up/new', params: { friends: person.id } })}
        />
      ) : null}
      <Tile icon="checkmark-circle" word="Friends" label={`You and ${name} are friends. Options`} disabled={busy} onPress={friendMenu} />
    </View>
  );
}

// One small button: a picture on top, one word under it. `on`: lit up (a pinned bestie).
function Tile({ icon, word, label, on = false, disabled = false, onPress }: {
  icon: ComponentProps<typeof Ionicons>['name'];
  word: string;
  label: string;
  on?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.tile, on && styles.tileOn, (pressed || disabled) && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on, disabled }}>
      <Ionicons name={thinIcon(icon)} size={20} color={colors.accent} />
      {/* One word, on one line: it gets a little smaller before it is ever cut, and grows only a little with very
          big text, so four buttons always fit side by side (also on a 320-wide phone). */}
      <Text style={styles.word} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} maxFontSizeMultiplier={1.3}>
        {word}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: space.sm,
  },
  tile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    paddingVertical: space.sm + 2,
    paddingHorizontal: space.xs,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  tileOn: {
    borderColor: colors.accent,
  },
  pressed: {
    opacity: 0.6,
  },
  word: {
    ...font.small,
    color: colors.text,
    fontWeight: '800',
  },
});
