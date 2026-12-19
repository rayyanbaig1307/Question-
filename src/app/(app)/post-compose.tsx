import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddPlace } from '@/components/AddPlace';
import { AudiencePicker } from '@/components/AudiencePicker';
import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
import { PostPreview } from '@/components/PostPreview';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { ALL_FRIENDS, audiencePeopleAvailable, noteMyAudience, planAudience, type AudienceChoice } from '@/lib/audience';
import { countsAsPublic } from '@/lib/accountPrivacy';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import { friendlyError } from '@/lib/errors';
import { cachedFriends, fetchFriends } from '@/lib/friends';
import { useMediaUrl } from '@/lib/media';
import { useMyBirthday } from '@/lib/myBirthday';
import { fetchPost, postFromStory, updatePostCaption } from '@/lib/posts';
import { fetchStory } from '@/lib/stories';
import type { Post, Profile, Story } from '@/lib/types';
import { colors, font, space } from '@/theme';

// Edit before it goes on your grid, or after it's already there:
// - /post-compose?story=<id>  one of your stories → a post on your profile (write a caption first)
// - /post-compose?post=<id>   edit a post you've already posted: its caption and its 📍 place
export default function PostCompose() {
  const { story: storyId, post: postId } = useLocalSearchParams<{ story?: string; post?: string }>();
  const { userId, profile } = useMe();
  // 🔒 Under 18 or no birthday: your account always counts as private (lib/accountPrivacy.ts).
  const myBirthday = useMyBirthday(userId);
  const { showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  const [item, setItem] = useState<Story | Post | null | undefined>(undefined);
  const [caption, setCaption] = useState('');
  // 📍 The place under your name (only when editing a post).
  const [place, setPlace] = useState<string | null>(null);
  // 👀 "Who sees this?" for a story that becomes a post (the same choices as on "Send to…").
  const [choice, setChoice] = useState<AudienceChoice>(ALL_FRIENDS);
  const [peopleAvailable, setPeopleAvailable] = useState(false);
  const [friends, setFriends] = useState<Profile[] | null>(() => cachedFriends(userId));
  const [busy, setBusy] = useState(false);
  const editing = !!postId;

  useEffect(() => {
    const load = postId ? fetchPost(postId) : storyId ? fetchStory(storyId) : Promise.resolve(null);
    load
      .then((found) => {
        // Only your own things can be edited or reposted.
        const mine = found && found.user_id === userId ? found : null;
        setItem(mine);
        if (mine && 'caption' in mine) {
          setCaption(mine.caption ?? '');
          setPlace(mine.place ?? null);
        }
        // A close-friends story starts as a close-friends post.
        if (mine?.audience === 'close_friends') setChoice({ kind: 'close_friends' });
      })
      .catch(() => setItem(null));
  }, [postId, storyId, userId]);

  // For the "Who sees this?" picker: your friends, and whether this server can share with specific people.
  useEffect(() => {
    if (editing) return;
    let cancelled = false;
    fetchFriends(userId)
      .then((list) => !cancelled && setFriends(list))
      .catch(() => !cancelled && setFriends((current) => current ?? []));
    audiencePeopleAvailable().then((available) => !cancelled && setPeopleAvailable(available));
    return () => {
      cancelled = true;
    };
  }, [editing, userId]);

  // The preview shows the photo itself, or a video's still frame.
  const previewPath = item ? (item.media_type === 'video' ? item.poster_path : item.media_path) : null;
  const previewUrl = useMediaUrl(previewPath);
  const name = profile?.display_name || profile?.username || 'You';

  async function save() {
    if (!item) return;
    const notAllowed = checkClean(caption, 'content');
    if (notAllowed) {
      Alert.alert('Caption not saved', notAllowed);
      return;
    }
    setBusy(true);
    try {
      if (editing) {
        const before = 'place' in item ? (item.place ?? null) : null;
        // The place is only sent when it changed (so a server without places still saves the caption).
        await updatePostCaption(item.id, caption, place === before ? undefined : place);
        showToast('Post updated ✏️');
      } else {
        const who = planAudience(choice);
        await postFromStory(userId, item as Story, caption, who.audience, who.people);
        noteMyAudience(who.audience, who.people);
        showToast('Added to your profile 🖼️');
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (error) {
      Alert.alert(editing ? 'Could not save' : 'Could not post', friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title={editing ? 'Edit post' : 'Add to my profile'} />
      {item === undefined ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : item === null ? (
        <Text style={styles.gone}>This isn&apos;t available any more.</Text>
      ) : (
        <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={styles.hint}>This is how it&apos;ll look on your profile</Text>
            <PostPreview
              uri={previewUrl}
              isVideo={item.media_type === 'video'}
              caption={caption}
              name={name}
              avatarPath={profile?.avatar_path}
            />
            <TextField
              label="Caption"
              value={caption}
              onChangeText={setCaption}
              placeholder="Write a caption… (optional)"
              maxLength={300}
              multiline
            />
            {editing ? <AddPlace value={place} onChange={setPlace} /> : null}
            {editing ? null : (
              <AudiencePicker
                me={userId}
                value={choice}
                onChange={setChoice}
                friends={friends}
                peopleAvailable={peopleAvailable}
                publicAccount={countsAsPublic(profile?.is_private, myBirthday)}
              />
            )}
          </ScrollView>
          <View style={[styles.footer, { paddingBottom: insets.bottom + space.lg }]}>
            <Button title={editing ? 'Save' : 'Post to my profile'} icon={editing ? 'checkmark' : 'add'} onPress={save} loading={busy} />
          </View>
        </KeyboardAvoidingView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    marginTop: space.xxl,
  },
  gone: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: space.xxl,
  },
  content: {
    padding: space.lg,
    gap: space.lg,
  },
  hint: {
    ...font.small,
    color: colors.textMuted,
    textAlign: 'center',
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
});
