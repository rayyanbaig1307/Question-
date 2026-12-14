import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { canTypePlace, findPlacesHere, PLACE_MOST, placeProblem, tidyPlace, typedPlaceProblem } from '@/lib/geotag';
import { handBack } from '@/lib/handBack';
import { searchPlaces, type Near, type PlaceHit } from '@/lib/placeSearch';
import { colors, font, radius, space } from '@/theme';

// A short wait after each letter before searching, so fast typing doesn't send a search for every letter.
const TYPE_WAIT_MS = 250;

// 📍 "Add location": type and pick from the places that come up (closest first), or tap one near you. The answer
// goes back to the screen that opened it:
// - `?for=post` (the default): the place under your name on a post (components/AddPlace.tsx);
// - `?for=sticker`: a 📍 sticker on the photo in the editor.
// Typing is for 18 and over; under-18s pick from their area only (the server checks a post's place again).
export default function AddPlaceScreen() {
  const params = useLocalSearchParams<{ for?: string; now?: string }>();
  const forSticker = params.for === 'sticker';
  const [typed, setTyped] = useState(params.now ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const [canType, setCanType] = useState<boolean | null>(null);
  const [nearby, setNearby] = useState<string[] | null>(null);
  const [nearProblem, setNearProblem] = useState<string | null>(null);
  // Where you are (only used to put close places first; rounded to about 10 km before it leaves the phone).
  const [here, setHere] = useState<Near | null>(null);
  const [hits, setHits] = useState<{ for: string; places: PlaceHit[] }>({ for: '', places: [] });
  const lastSearch = useRef(0);

  useEffect(() => {
    let cancelled = false;
    canTypePlace().then((yes) => !cancelled && setCanType(yes));
    findPlacesHere().then((found) => {
      if (cancelled) return;
      if (found.kind === 'ready') {
        setNearby(found.places);
        setHere(found.near);
        return;
      }
      setNearby([]);
      if (found.kind === 'not-found' && found.near) setHere(found.near);
      setNearProblem(placeProblem(found));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Search as you type – from the first letter.
  const words = tidyPlace(typed);
  // `hits` remembers which words they are for, so old results never show for new letters.
  useEffect(() => {
    if (!canType || !words) return;
    const mine = ++lastSearch.current;
    const timer = setTimeout(() => {
      searchPlaces(words, here).then((found) => {
        if (mine === lastSearch.current) setHits({ for: words, places: found });
      });
    }, TYPE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [words, here, canType]);
  const searching = !!words && hits.for !== words;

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
    use(words);
  }

  // Places near you that start with what you typed come first, then the search results.
  const lower = words.toLowerCase();
  const nearMatches = (nearby ?? []).filter((place) => place.toLowerCase().startsWith(lower));
  const shownHits = (hits.for === words ? hits.places : []).filter((hit) => !nearMatches.some((place) => place.toLowerCase() === hit.place.toLowerCase()));

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title={forSticker ? 'Location sticker' : 'Add location'} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {canType ? (
          <TextField
            label="Search for a place"
            placeholder="e.g. Toronto, or Kelso Beach"
            value={typed}
            onChangeText={(text) => {
              setTyped(text);
              setProblem(null);
            }}
            maxLength={PLACE_MOST}
            autoFocus
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={useTyped}
            error={problem ?? undefined}
          />
        ) : canType === false ? (
          <Text style={styles.note}>Under 18s can show their area only – pick it below.</Text>
        ) : null}

        {words && canType ? (
          <>
            {nearMatches.map((place) => (
              <PlaceRow key={`near:${place}`} place={place} detail="Near you" onPress={() => use(place)} />
            ))}
            {shownHits.map((hit) => (
              <PlaceRow key={`hit:${hit.place}`} place={hit.place} detail={hit.detail} onPress={() => use(hit.place)} />
            ))}
            {searching ? (
              <View style={styles.finding}>
                <ActivityIndicator color={colors.text} />
                <Text style={styles.note}>Searching…</Text>
              </View>
            ) : null}
            {/* What you typed, as it is (for a place the search doesn't know). */}
            <PlaceRow place={`Use “${words}”`} detail="Exactly as you typed it" icon="create-outline" onPress={useTyped} />
          </>
        ) : (
          <>
            <Text style={styles.section}>NEAR YOU</Text>
            {nearby === null ? (
              <View style={styles.finding}>
                <ActivityIndicator color={colors.text} />
                <Text style={styles.note}>Finding where you are…</Text>
              </View>
            ) : nearby.length === 0 ? (
              <Text style={styles.note}>{nearProblem}</Text>
            ) : (
              nearby.map((place) => <PlaceRow key={place} place={place} onPress={() => use(place)} />)
            )}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function PlaceRow({
  place,
  detail,
  icon = 'location-outline',
  onPress,
}: {
  place: string;
  detail?: string;
  icon?: 'location-outline' | 'create-outline';
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <Ionicons name={icon} size={20} color={colors.text} />
      <View style={styles.rowWords}>
        <Text style={styles.rowText} numberOfLines={1}>
          {place}
        </Text>
        {detail ? (
          <Text style={styles.note} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
    </Pressable>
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
    paddingVertical: space.sm,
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
  rowWords: {
    flex: 1,
    gap: 1,
  },
  rowText: {
    ...font.body,
  },
});
