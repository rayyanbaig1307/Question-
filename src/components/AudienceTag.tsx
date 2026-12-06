import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';

import { audienceList, audienceTag, useAudienceInfo } from '@/lib/audience';
import { useMe } from '@/lib/auth';
import { cachedFriends } from '@/lib/friends';
import { colors } from '@/theme';

// The small label on a post or story that isn't for all friends, so the poster and the people looking both know:
//   "⭐ Close friends"  ·  "🔒 Just you"  ·  "🔒 Only some friends"  ·  (your own) "🔒 Only Sam" / "🔒 Only 3 people"
// Nothing at all for an ordinary post.
//
// Who is on a list is private: someone looking only ever learns that it is limited (and "Just you" when they are
// the only one). Only the poster sees names.
//
// `style`: how the place draws its "Close friends" label (the green pill). A "specific people" label uses the same
// shape in white, so the two don't look alike.
export function AudienceTag({ audience, ownerId, style }: {
  audience: string | null | undefined;
  ownerId: string | null | undefined;
  style?: StyleProp<TextStyle>;
}) {
  const { userId } = useMe();
  const info = useAudienceInfo(audience);
  const mine = !!ownerId && ownerId === userId;
  const tag = audienceTag(audience, mine, info, (id) => {
    const friend = cachedFriends(userId)?.find((one) => one.id === id);
    return friend ? friend.display_name || friend.username : null;
  });
  if (!tag) return null;
  return (
    <Text style={[style, audienceList(audience) ? styles.people : null]} numberOfLines={1}>
      {tag}
    </Text>
  );
}

const styles = StyleSheet.create({
  // White with black words: readable in every theme and on top of a photo.
  people: {
    backgroundColor: colors.white,
    color: colors.black,
    flexShrink: 1,
  },
});
