import Ionicons from '@expo/vector-icons/Ionicons';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { openSocial, socialPills, type Socials } from '@/lib/socials';
import { colors, font, radius, space } from '@/theme';

// The little buttons under a bio for the other apps someone is on: the app's icon and their username there
// ("@ray.snap"). A tap opens that app on their profile, or its website if the app isn't on the phone. Only the apps
// they filled in show; with none there is nothing here at all.
// The server only sends these to people who may see them (lib/socials.ts), so there is nothing to hide here.
export function SocialPills({ socials }: { socials: Socials | null | undefined }) {
  const pills = socialPills(socials);
  if (pills.length === 0) return null;
  return (
    <View style={styles.row}>
      {pills.map((pill) => (
        <Pressable
          key={pill.key}
          onPress={() => openSocial(pill.url).catch(() => Alert.alert(`Could not open ${pill.label}`, 'Please try again.'))}
          accessibilityRole="link"
          accessibilityLabel={`${pill.label}: ${pill.username}`}
          accessibilityHint={`Opens ${pill.label}`}
          style={({ pressed }) => [styles.pill, pressed && styles.pressed]}>
          <Ionicons name={pill.icon} size={16} color={colors.text} />
          <Text style={styles.name} numberOfLines={1}>
            @{pill.username}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    marginTop: space.xs,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    maxWidth: '100%',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  pressed: {
    opacity: 0.7,
  },
  name: {
    ...font.small,
    color: colors.text,
    fontWeight: '700',
    flexShrink: 1,
  },
});
