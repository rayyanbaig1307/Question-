import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';

import { BirthdayForm } from '@/components/BirthdayForm';
import { Button } from '@/components/Button';
import { FormScreen } from '@/components/FormScreen';
import { useOverlays } from '@/components/Overlays';
import { useMe } from '@/lib/auth';
import { fetchMyBirthday } from '@/lib/birthday';
import { colors, font } from '@/theme';

// Add your birthday (asked once when you open Peekaboo, or from Settings) – or, with `change=1` (Settings →
// Birthday, when you already have one), correct the date of birth you saved. Only you ever see the date (friends
// only see a 🎂 on the day, and only if you turn on "Let friends know when it's my birthday").
export default function Birthday() {
  const { showToast } = useOverlays();
  const { userId } = useMe();
  const { change } = useLocalSearchParams<{ change?: string }>();
  const changing = change === '1';
  // Changing: the date that is saved now (undefined while it loads, null if there is none after all).
  const [current, setCurrent] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!changing) return;
    let live = true;
    fetchMyBirthday(userId)
      .then((saved) => {
        if (live) setCurrent(saved);
      })
      .catch(() => {
        if (live) setCurrent(null);
      });
    return () => {
      live = false;
    };
  }, [changing, userId]);

  if (changing && current !== null) {
    return (
      <FormScreen
        title="Change your date of birth 🎂"
        subtitle="Typed it wrong when you signed up? Fix it here. Only you see the date. Please give your real one: some things on Peekaboo are only for people 18 and over.">
        {current === undefined ? (
          <ActivityIndicator color={colors.accent} />
        ) : (
          <BirthdayForm
            change={{ me: userId, current }}
            onSaved={() => {
              showToast('Date of birth changed 🎂');
              router.back();
            }}
          />
        )}
        <Button title="Cancel" variant="plain" onPress={() => router.back()} />
      </FormScreen>
    );
  }

  return (
    <FormScreen title="When's your birthday? 🎂" subtitle="Only you see the date (friends only see 🎂 on the day, if you turn that on). It helps keep Peekaboo safe and right for your age.">
      <BirthdayForm
        onSaved={() => {
          showToast('Birthday saved 🎂');
          router.back();
        }}
      />
      <Button title="Not now" variant="plain" onPress={() => router.back()} />
      <Text style={styles.note}>You can add it later in Settings → Birthday.</Text>
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  note: {
    ...font.small,
    textAlign: 'center',
  },
});
