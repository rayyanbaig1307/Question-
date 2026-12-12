import { Pressable, StyleSheet, Text, View } from 'react-native';

import { topicLabel, type Community, type CommunityRole } from '@/lib/communities';
import { colors, font, radius, space } from '@/theme';

// One community in a list: a square with its first letter, the name, "@handle · Topic · 12 members", and the
// start of its description. `role`: shown as a small word when you own it or are a mod.
export function CommunityRow({ community, role, onPress }: { community: Community; role?: CommunityRole | null; onPress: () => void }) {
  const letter = (Array.from(community.name.trim())[0] ?? '?').toUpperCase();
  const members = `${community.member_count} ${community.member_count === 1 ? 'member' : 'members'}`;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${community.name}, ${topicLabel(community.topic)}, ${members}`}>
      <View style={styles.square}>
        <Text style={styles.letter} allowFontScaling={false}>
          {letter}
        </Text>
      </View>
      <View style={styles.words}>
        <View style={styles.nameRow}>
          <Text style={styles.name} numberOfLines={1}>
            {community.name}
          </Text>
          {role === 'owner' || role === 'mod' ? <Text style={styles.role}>{role === 'owner' ? 'Owner' : 'Mod'}</Text> : null}
        </View>
        <Text style={styles.meta} numberOfLines={1}>
          @{community.handle} · {topicLabel(community.topic)} · {members}
        </Text>
        {community.description ? (
          <Text style={styles.about} numberOfLines={2}>
            {community.description}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
  },
  pressed: {
    backgroundColor: colors.cardPressed,
  },
  square: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  letter: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  words: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  name: {
    ...font.body,
    fontWeight: '700',
    flexShrink: 1,
  },
  role: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  meta: {
    ...font.small,
  },
  about: {
    ...font.small,
    color: colors.text,
    marginTop: 2,
  },
});
