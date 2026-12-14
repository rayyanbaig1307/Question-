import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Button } from '@/components/Button';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { canTypePlace, findPlacesHere, PLACE_MOST, placeProblem, tidyPlace, typedPlaceProblem } from '@/lib/geotag';
import { handBack } from '@/lib/handBack';
import { colors, font, radius, space } from '@/theme';

// 📍 "Add location": type a place yourself, or tap one near you. The answer goes back to the screen that opened it:
// - `?for=post` (the default): the place under your name on a post (components/AddPlace.tsx);
// - `?for=sticker`: a 📍 sticker on the photo in the editor.
// Typing is for 18 and over; under-18s pick from their area only (the server checks a post's place again).
export default function AddPlaceScreen() {
  const params = useLocalSearchParams<{ for?: string; now?: string }>();
  const forSticker = params.for === 'sticker';
  const [typed, setTyped] = useState(params.now ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const [canType, setCanType] = useState<boolean | null>(null);
  const [near, setNear] = useState<string[] | null>(null);
  const [nearProblem, setNearProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    canTypePlace().then((yes) => !cancelled && setCanType(yes));
    findPlacesHere().then((found) => {
      if (cancelled) return;
      if (found.kind === 'ready') setNear(found.places);
      else {
        setNear([]);
        setNearProblem(placeProblem(found));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function use(place: string) {
    handBack(forSticker ? 'place:sticker' : 'place:post', place);
    router.back();
  }

  function useTyped() {
    const wrong = typedPlaceProblem(typed);
    if (wrong) {
      setProblem(wrong);
      return;
    }
    use(tidyPlace(typed));
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title={forSticker ? 'Location sticker' : 'Add location'} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {canType ? (
          <View style={styles.typeBox}>
            <TextField
              label="Type a place"
              placeholder="e.g. Toronto, or Kelso Beach"
              value={typed}
              onChangeText={(text) => {
                setTyped(text);
                setProblem(null);
              }}
              maxLength={PLACE_MOST}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={useTyped}
              error={problem ?? undefined}
            />
            <Button title="Use this place" onPress={useTyped} disabled={tidyPlace(typed) === ''} />
          </View>
        ) : canType === false ? (
          <Text style={styles.note}>Under 18s can show their area only – pick it below.</Text>
        ) : null}

        <Text style={styles.section}>NEAR YOU</Text>
        {near === null ? (
          <View style={styles.finding}>
            <ActivityIndicator color={colors.text} />
            <Text style={styles.note}>Finding where you are…</Text>
          </View>
        ) : near.length === 0 ? (
          <Text style={styles.note}>{nearProblem}</Text>
        ) : (
          near.map((place) => (
            <Pressable
              key={place}
              onPress={() => use(place)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
              <Ionicons name="location-outline" size={20} color={colors.text} />
              <Text style={styles.rowText} numberOfLines={1}>
                {place}
              </Text>
            </Pressable>
          ))
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  body: {
    padding: space.lg,
    gap: space.sm,
  },
  typeBox: {
    gap: space.sm,
    marginBottom: space.md,
  },
  section: {
    ...font.small,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginTop: space.sm,
  },
  finding: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  note: {
    ...font.small,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  pressed: {
    opacity: 0.7,
  },
  rowText: {
    ...font.body,
    flex: 1,
  },
});
