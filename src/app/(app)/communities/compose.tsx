import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { checkCommunityText, POST_MAX, postInCommunity } from '@/lib/communities';
import { friendlyError } from '@/lib/errors';
import { colors, font, keyboardAppearance, space } from '@/theme';

// Write a post in a community (`community`), or a reply to a post (`reply`). Up to 280 characters, like X: the
// number left shows near the end and turns red past it. Post goes back to where you were.
export default function ComposeCommunityPost() {
  const { community, reply } = useLocalSearchParams<{ community: string; reply?: string }>();
  const { userId, profile } = useMe();
  const { showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const left = POST_MAX - text.length;
  const empty = text.trim().length === 0;

  async function send() {
    if (empty || left < 0 || sending) return;
    const wrong = checkCommunityText(text);
    if (wrong) {
      setProblem(wrong);
      return;
    }
    setSending(true);
    try {
      await postInCommunity(userId, community, text, reply ?? null);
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
        <View style={styles.row}>
          <Avatar path={profile?.avatar_path ?? null} name={profile?.display_name || profile?.username} size={40} />
          <TextInput
            value={text}
            onChangeText={(value) => {
              setText(value);
              setProblem(null);
            }}
            placeholder={reply ? 'Post your reply' : 'What’s happening?'}
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.accent}
            keyboardAppearance={keyboardAppearance}
            multiline
            autoFocus
            style={styles.input}
            accessibilityLabel={reply ? 'Your reply' : 'Your post'}
          />
        </View>
        {problem ? <Text style={styles.problem}>{problem}</Text> : null}
        <Text style={[styles.left, left < 20 && styles.leftLow, left < 0 && styles.leftOver]}>{left < 40 ? left : ''}</Text>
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
  input: {
    ...font.body,
    fontSize: 18,
    flex: 1,
    textAlignVertical: 'top',
    paddingTop: space.sm,
  },
  problem: {
    ...font.small,
    color: colors.red,
    marginBottom: space.sm,
  },
  left: {
    ...font.small,
    textAlign: 'right',
  },
  leftLow: {
    color: colors.orange,
  },
  leftOver: {
    color: colors.red,
  },
});
