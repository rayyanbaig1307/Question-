import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { CheckInSpotBar } from '@/components/map/CheckInSpotBar';
import { useOverlays } from '@/components/Overlays';
import { SafeEdge } from '@/components/SafeEdge';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { newCheckInSend, postCheckIn, setCheckInDraft, useCheckInDraft, type CheckInAudience, type CheckInSend } from '@/lib/checkIns';
import { friendlyError } from '@/lib/errors';
import { colors, font, radius, space } from '@/theme';

// 📍 The last step of a check-in: your photo, your spot, who sees it – then Post.
// Friends see it for 24 hours, in the Check-ins list and (if you're on the map) on the map.
export default function PostCheckIn() {
  const { uri } = useLocalSearchParams<{ uri: string }>();
  const { userId, profile } = useMe();
  const { showToast } = useOverlays();
  const draft = useCheckInDraft();
  const [audience, setAudience] = useState<CheckInAudience>('friends');
  const [busy, setBusy] = useState(false);
  // The id and the file name are chosen once: "Post" again after a lost answer never posts twice.
  const send = useRef<CheckInSend | null>(null);

  async function post() {
    if (busy || !draft || !uri) return;
    setBusy(true);
    try {
      send.current = send.current ?? newCheckInSend(userId, uri);
      await postCheckIn(userId, send.current, draft, audience, profile?.location_sharing === true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setCheckInDraft(null);
      showToast('📍 Checked in! Friends can see it for 24 hours');
      router.dismissTo('/map');
    } catch (error) {
      Alert.alert('Could not check in', friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  const choices: { key: CheckInAudience; emoji: string; title: string; text: string }[] = [
    { key: 'friends', emoji: '👯', title: 'Friends', text: 'All your friends' },
    { key: 'close_friends', emoji: '💚', title: 'Close friends', text: 'Only your Close friends list' },
  ];

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Check in" />
      <ScrollView contentContainerStyle={styles.content}>
        {uri ? <Image source={{ uri }} style={styles.photo} contentFit="cover" accessibilityLabel="Your check-in photo" /> : null}

        <Text style={styles.heading}>Where</Text>
        <CheckInSpotBar />

        <Text style={styles.heading}>Who can see it</Text>
        <View accessibilityRole="radiogroup" style={styles.choices}>
          {choices.map((choice) => {
            const on = audience === choice.key;
            return (
              <Pressable
                key={choice.key}
                style={[styles.choice, on && styles.choiceOn]}
                onPress={() => {
                  Haptics.selectionAsync();
                  setAudience(choice.key);
                }}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${choice.title}. ${choice.text}`}>
                <Text style={styles.choiceEmoji}>{choice.emoji}</Text>
                <View style={styles.choiceWords}>
                  <Text style={styles.choiceTitle}>{choice.title}</Text>
                  <Text style={styles.choiceText}>{choice.text}</Text>
                </View>
                <View style={[styles.dot, on && styles.dotOn]} />
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.note}>It&apos;s gone after 24 hours. You can delete it any time. If you&apos;re hidden on the map, friends see it in the Check-ins list only.</Text>
      </ScrollView>
      <SafeEdge edge="bottom" style={styles.bottom}>
        <Button title="Post check-in" icon="location" loading={busy} disabled={!draft || !uri} onPress={() => void post()} />
      </SafeEdge>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: space.lg,
    gap: space.md,
  },
  photo: {
    alignSelf: 'center',
    width: 180,
    height: 240,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  heading: {
    ...font.label,
    marginTop: space.sm,
  },
  choices: {
    gap: space.sm,
  },
  choice: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  choiceOn: {
    borderColor: colors.accent,
  },
  choiceEmoji: {
    fontSize: 22,
  },
  choiceWords: {
    flex: 1,
  },
  choiceTitle: {
    ...font.body,
    fontWeight: '800',
  },
  choiceText: {
    ...font.small,
  },
  dot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.border,
  },
  dotOn: {
    borderColor: colors.accent,
    backgroundColor: colors.accent,
  },
  note: {
    ...font.small,
    lineHeight: 19,
  },
  bottom: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.sm,
  },
});
