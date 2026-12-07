import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// How much the words on the card may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// The card at the top of the Friends tab: your picture, "Invite friends to Peekaboo" and your @username.
// Tapping anywhere on it opens the phone's share sheet straight away, with your username and the App Store
// link (lib/invite.ts). The share arrow on the right is only there for the eyes.
export function InviteFriendsCard({ profile, onPress }: {
  profile: Pick<Profile, 'username' | 'display_name' | 'avatar_path'> | null;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel="Invite friends"
      accessibilityHint="Sends your username and the App Store link">
      <Avatar path={profile?.avatar_path} name={profile?.display_name || profile?.username} size={44} />
      <View style={styles.words}>
        <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          Invite friends to Peekaboo
        </Text>
        {profile?.username ? (
          <Text style={styles.username} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            @{profile.username}
          </Text>
        ) : null}
      </View>
      <Ionicons name="share-outline" size={22} color={colors.text} accessibilityElementsHidden importantForAccessibility="no" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 68,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  pressed: {
    backgroundColor: colors.cardPressed,
  },
  words: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    ...font.body,
    fontWeight: '800',
  },
  username: {
    ...font.small,
  },
});
