import Ionicons from '@expo/vector-icons/Ionicons';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { linkHost, openProfileLink, safeLink, shortLink } from '@/lib/profileLink';
import { openSocial, socialPills, type Socials } from '@/lib/socials';
import { colors, font, radius, space } from '@/theme';

// How much the words may grow with the phone's big-text setting (the same as the rest of the profile).
const BIG_TEXT_LIMIT = 1.4;

// The little buttons under a bio for the other apps someone is on: the app's icon and their username there
// ("@ray.snap"). A tap opens that app on their profile, or its website if the app isn't on the phone. Only the apps
// they filled in show; with none there is nothing here at all.
// 🔗 After them: their one link (lib/profileLink.ts), as "example.com/shop". A tap first asks "Open this link?",
// saying which website it goes to, because it leaves Peekaboo.
// The server only sends these to people who may see them (lib/socials.ts), so there is nothing to hide here.
export function SocialPills({ socials }: { socials: (Socials & { link?: string | null }) | null | undefined }) {
  const pills = socialPills(socials);
  const link = safeLink(socials?.link);
  if (pills.length === 0 && !link) return null;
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
          <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            @{pill.username}
          </Text>
        </Pressable>
      ))}
      {link ? (
        <Pressable
          key="link"
          onPress={() => confirmOpen(link)}
          accessibilityRole="link"
          accessibilityLabel={`Link: ${shortLink(link, null)}`}
          accessibilityHint="Asks before opening it in your browser"
          style={({ pressed }) => [styles.pill, pressed && styles.pressed]}>
          <Ionicons name="link" size={16} color={colors.text} />
          <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {shortLink(link)}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// A link goes outside Peekaboo, so first say where to.
function confirmOpen(link: string) {
  Alert.alert('Open this link?', `You're leaving Peekaboo to open ${linkHost(link)}`, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Open',
      onPress: () => {
        openProfileLink(link).catch(() => Alert.alert('Could not open the link', 'Please try again.'));
      },
    },
  ]);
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
