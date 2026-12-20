import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { StyleSheet, Text } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { CoinIcon } from '@/components/coins/CoinArt';
import { gold, useCoins, useCoinsHere } from '@/lib/coins';
import type { Profile } from '@/lib/types';
import { radius, space } from '@/theme';

// The "Send coins" button on a friend's profile (people who follow each other). It only opens the Send coins
// screen – nothing is sent from here. Hidden when this server has no coins.

export function ProfileSendCoins({ person }: { person: Profile }) {
  // Asking for your balance is how the app learns whether this server has coins at all. Without this the
  // button would stay on a server with no coins until some other coin screen had asked.
  useCoins();
  const coinsHere = useCoinsHere();
  if (!coinsHere) return null;
  const name = person.display_name || person.username;
  return (
    <Bouncy
      accessibilityRole="button"
      accessibilityLabel={`Send coins to ${name}`}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        router.push(`/send-coins/${person.id}` as never);
      }}
      style={styles.button}>
      <CoinIcon size={20} />
      <Text style={styles.text} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        Send coins
      </Text>
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  // The gold look in every theme: a dark pill with a thin border, a coin and white words.
  button: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.xl,
    borderRadius: radius.pill,
    backgroundColor: gold.card,
    borderWidth: 1,
    borderColor: gold.border,
  },
  text: { fontSize: 16, fontWeight: '700', color: gold.text },
});
