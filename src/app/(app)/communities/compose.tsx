import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { canPostCommunityPhotos, checkCommunityText, POST_MAX, postInCommunity } from '@/lib/communities';
import { friendlyError } from '@/lib/errors';
import { colors, font, keyboardAppearance, space } from '@/theme';

// Write a post in a community (`community`), or a reply to a post or to another reply (`reply`; `to` = the
// @username you're answering). Up to 280 characters: the number left shows near the end and turns red past it.
// 📷 18 and over can add a photo from Photos or take one with the camera (words are then optional).
// Post goes back to where you were.
export default function ComposeCommunityPost() {
  const { community, reply, to } = useLocalSearchParams<{ community: string; reply?: string; to?: string }>();
  const { userId, profile } = useMe();
  const { showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [photosOk, setPhotosOk] = useState(false);
  const left = POST_MAX - text.length;
  const empty = text.trim().length === 0 && !photo;

  useEffect(() => {
    let cancelled = false;
    canPostCommunityPhotos().then((ok) => !cancelled && setPhotosOk(ok));
    return () => {
      cancelled = true;
    };
  }, []);

  async function choosePhoto() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (!result.canceled && result.assets[0]) setPhoto(result.assets[0].uri);
  }

  async function takePhoto() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Camera is off', 'Allow camera access for Peekaboo in your phone settings to take a photo.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (!result.canceled && result.assets[0]) setPhoto(result.assets[0].uri);
  }

  async function send() {
    if (empty || left < 0 || sending) return;
    const wrong = text.trim() ? checkCommunityText(text) : null;
    if (wrong) {
      setProblem(wrong);
      return;
    }
    setSending(true);
    try {
      await postInCommunity(userId, community, text, reply ?? null, photo);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(reply ? 'Reply posted' : 'Posted');
      router.back();
    } catch (error) {
      setProblem(friendlyError(error));
      setSending(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader
        title={reply ? 'Reply' : 'New post'}
        right={<PillButton title={reply ? 'Reply' : 'Post'} small onPress={send} loading={sending} disabled={empty || left < 0} />}
      />
      <View style={[styles.body, { paddingBottom: insets.bottom + space.md }]}>
        {reply && to ? <Text style={styles.replyingTo}>Replying to @{to}</Text> : null}
        <View style={[styles.row, photo ? styles.rowWithPhoto : null]}>
          <Avatar path={profile?.avatar_path ?? null} name={profile?.display_name || profile?.username} size={40} />
          <TextInput
            value={text}
            onChangeText={(value) => {
              setText(value);
              setProblem(null);
            }}
            placeholder={reply ? 'Write a reply…' : 'What’s new with you?'}
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.accent}
            keyboardAppearance={keyboardAppearance}
            multiline
            autoFocus
            style={styles.input}
            accessibilityLabel={reply ? 'Your reply' : 'Your post'}
          />
        </View>
        {photo ? (
          <View style={styles.photoWrap}>
            <Image source={{ uri: photo }} style={styles.photo} contentFit="cover" accessibilityLabel="Your photo" />
            <Pressable
              onPress={() => setPhoto(null)}
              hitSlop={8}
              style={styles.photoRemove}
              accessibilityRole="button"
              accessibilityLabel="Remove the photo">
              <Ionicons name="close" size={18} color={colors.white} />
            </Pressable>
          </View>
        ) : null}
        {problem ? <Text style={styles.problem}>{problem}</Text> : null}
        <View style={styles.toolbar}>
          {photosOk ? (
            <>
              <Pressable onPress={choosePhoto} hitSlop={8} accessibilityRole="button" accessibilityLabel="Add a photo from Photos">
                <Ionicons name="image-outline" size={24} color={colors.text} />
              </Pressable>
              <Pressable onPress={takePhoto} hitSlop={8} accessibilityRole="button" accessibilityLabel="Take a photo">
                <Ionicons name="camera-outline" size={24} color={colors.text} />
              </Pressable>
            </>
          ) : null}
          <Text style={[styles.left, left < 20 && styles.leftLow, left < 0 && styles.leftOver]}>{left < 40 ? left : ''}</Text>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  body: {
    flex: 1,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  row: {
    flex: 1,
    flexDirection: 'row',
    gap: space.md,
  },
  rowWithPhoto: {
    flex: 0,
    minHeight: 90,
  },
  input: {
    ...font.body,
    fontSize: 18,
    flex: 1,
    textAlignVertical: 'top',
    paddingTop: space.sm,
  },
  replyingTo: {
    ...font.small,
    marginBottom: space.sm,
    marginLeft: 40 + space.md,
  },
  photoWrap: {
    marginLeft: 40 + space.md,
    marginBottom: space.md,
  },
  photo: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  photoRemove: {
    position: 'absolute',
    top: space.sm,
    right: space.sm,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xl,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  problem: {
    ...font.small,
    color: colors.red,
    marginBottom: space.sm,
  },
  left: {
    ...font.small,
    marginLeft: 'auto',
    textAlign: 'right',
  },
  leftLow: {
    color: colors.orange,
  },
  leftOver: {
    color: colors.red,
  },
});
