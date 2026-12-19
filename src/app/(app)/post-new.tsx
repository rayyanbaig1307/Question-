import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddPlace } from '@/components/AddPlace';
import { AddSong } from '@/components/AddSong';
import { AddSound } from '@/components/AddSound';
import { AudiencePicker } from '@/components/AudiencePicker';
import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import {
  ALL_FRIENDS,
  audiencePeopleAvailable,
  loadLastAudience,
  noteMyAudience,
  planAudience,
  rememberAudience,
  usableChoice,
  type AudienceChoice,
} from '@/lib/audience';
import { countsAsPublic } from '@/lib/accountPrivacy';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import { friendlyError } from '@/lib/errors';
import { cachedFriends, fetchFriends } from '@/lib/friends';
import { makePoster, type Capture } from '@/lib/media';
import { useMyBirthday } from '@/lib/myBirthday';
import { addToPost, movePostItem, swapPostItem, takeEditedPostItem, takeNewPost } from '@/lib/newPost';
import { leftOutWords, pickedWords } from '@/lib/pickedMedia';
import { pickMoreForPost } from '@/lib/pickForPost';
import { usePlus } from '@/lib/plus';
import { MAX_POST_ITEMS } from '@/lib/postItems';
import { setPostSong, usePostSong } from '@/lib/postSong';
import { sentPostSound, usePostSound } from '@/lib/postSound';
import { createMultiPost, discardMultiPost, planMultiPost, type MultiPostPlan } from '@/lib/posts';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

const TILE_WIDTH = 96;
const TILE_HEIGHT = 128;

// 📸📸 New post with several photos and videos (up to 10). You get here by picking more than one from Photos on
// the camera. The first one is the cover; tap one to move or remove it. Nothing is uploaded until you tap Post.
export default function NewPost() {
  const { userId, profile } = useMe();
  // 🔒 Under 18 or no birthday: your account always counts as private (lib/accountPrivacy.ts).
  const myBirthday = useMyBirthday(userId);
  const { showToast, showOptions } = useOverlays();
  const insets = useSafeAreaInsets();
  const plus = usePlus();
  const [items, setItems] = useState<Capture[]>(() => takeNewPost());
  // A still picture for each video (made on the phone), to show in its tile.
  const [stills, setStills] = useState<Record<string, string>>({});
  const [caption, setCaption] = useState('');
  // 🎵 The song for this post, if one is picked.
  const song = usePostSong();
  // 🔊 Your own sound for this post, if one is picked.
  const sound = usePostSound();
  // 📍 The place shown under your name on the post (optional).
  const [place, setPlace] = useState<string | null>(null);
  const [choice, setChoice] = useState<AudienceChoice>(ALL_FRIENDS);
  const audienceTouched = useRef(false);
  const [peopleAvailable, setPeopleAvailable] = useState(false);
  const [friends, setFriends] = useState<Profile[] | null>(() => cachedFriends(userId));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // The plan of the last try (post id + file names). Kept while the photos stay the same, so trying again after a
  // lost connection doesn't upload or save anything twice.
  const plan = useRef<{ made: MultiPostPlan; forItems: Capture[] } | null>(null);
  const posted = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Left without posting after a try that didn't finish: tidy away what was uploaded for it.
      if (plan.current && !posted.current) void discardMultiPost(plan.current.made);
    };
  }, []);

  // ✏️ Back from "Add stickers & text": swap in the finished photo.
  useFocusEffect(
    useCallback(() => {
      const change = takeEditedPostItem();
      if (change) setItems((current) => swapPostItem(current, change));
    }, []),
  );

  // Nothing picked (the screen was opened some other way): go back.
  useEffect(() => {
    if (items.length === 0 && !busy && !posted.current) {
      if (router.canGoBack()) router.back();
      else router.replace('/');
    }
  }, [items.length, busy]);

  // Your friends and your last "Who sees this?" choice (the same as on "Send to…").
  useEffect(() => {
    let cancelled = false;
    fetchFriends(userId)
      .then((list) => !cancelled && setFriends(list))
      .catch(() => !cancelled && setFriends((current) => current ?? []));
    Promise.all([loadLastAudience(userId), audiencePeopleAvailable()]).then(([last, available]) => {
      if (cancelled) return;
      setPeopleAvailable(available);
      if (!audienceTouched.current) setChoice(usableChoice(last, cachedFriends(userId)?.map((friend) => friend.id) ?? null, available));
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Video tiles show a still picture from the video.
  useEffect(() => {
    let cancelled = false;
    for (const item of items) {
      if (item.kind !== 'video' || stills[item.uri]) continue;
      makePoster(item.uri).then((still) => {
        if (still && !cancelled) setStills((current) => (current[item.uri] ? current : { ...current, [item.uri]: still }));
      });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  async function addMore() {
    const room = MAX_POST_ITEMS - items.length;
    if (room <= 0 || busy) return;
    const pickedNow = await pickMoreForPost(room, plus);
    if (!pickedNow) return;
    const { ready, leftOut } = pickedNow;
    const added = addToPost(items, ready);
    setItems(added.items);
    const notes = [leftOutWords(leftOut, plus), added.leftOut > 0 ? `A post can have up to ${MAX_POST_ITEMS}.` : ''].filter(Boolean);
    if (notes.length > 0) Alert.alert('Some were left out', notes.join('\n\n'));
  }

  function openItemMenu(index: number) {
    if (busy) return;
    const what = items[index].kind === 'video' ? 'video' : 'photo';
    showOptions({
      title: `${what === 'video' ? 'Video' : 'Photo'} ${index + 1} of ${items.length}`,
      options: [
        ...(what === 'photo'
          ? [{ label: 'Add stickers & text', onPress: () => router.push({ pathname: '/editor', params: { uri: items[index].uri, fit: 'contain', roll: '1', postItem: '1' } }) }]
          : []),
        ...(index > 0
          ? [
              { label: 'Make it the cover (first)', onPress: () => setItems((current) => [current[index], ...current.filter((_, place) => place !== index)]) },
              { label: 'Move earlier', onPress: () => setItems((current) => movePostItem(current, index, -1)) },
            ]
          : []),
        ...(index < items.length - 1 ? [{ label: 'Move later', onPress: () => setItems((current) => movePostItem(current, index, 1)) }] : []),
        { label: `Remove this ${what}`, destructive: true, onPress: () => setItems((current) => current.filter((_, place) => place !== index)) },
      ],
    });
  }

  async function post() {
    if (busy || items.length === 0) return;
    const notAllowed = checkClean(caption, 'content');
    if (notAllowed) {
      Alert.alert('Not posted', notAllowed);
      return;
    }
    const who = planAudience(choice);
    // The same photos as the last try: the same plan. Changed since: a fresh one (and the old uploads are tidied away).
    if (!plan.current || plan.current.forItems !== items) {
      if (plan.current) void discardMultiPost(plan.current.made);
      plan.current = { made: planMultiPost(userId, items), forItems: items };
    }
    setBusy(true);
    setProgress({ done: 0, total: items.length });
    try {
      const saved = await createMultiPost(userId, items, caption, plan.current.made, {
        audience: who.audience,
        people: who.people,
        song,
        sound: sound?.path ?? null,
        place,
        onProgress: (done, total) => mounted.current && setProgress({ done, total }),
      });
      posted.current = true;
      setPostSong(null);
      sentPostSound();
      rememberAudience(userId, choice);
      noteMyAudience(who.audience, who.people);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast('Posted 🎉');
      // Back to the start, then straight to the new post, so you can swipe through it.
      if (mounted.current) {
        router.dismissTo('/');
        router.push(`/post/${saved.id}`);
      }
    } catch (error) {
      if (mounted.current) Alert.alert('Could not post', `${friendlyError(error)}\n\nNothing is lost – tap Post to try again.`);
    } finally {
      if (mounted.current) {
        setBusy(false);
        setProgress(null);
      }
    }
  }

  const total = items.length;
  const uploading = progress && progress.done < progress.total ? `Uploading ${progress.done + 1} of ${progress.total}…` : progress ? 'Almost there…' : null;

  return (
    <View style={styles.fill}>
      <ScreenHeader title="New post" onBack={busy ? () => {} : undefined} />
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.hint} accessibilityRole="header">
            {total > 0 ? `${pickedWords(items)} in one post` : 'New post'}
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip} style={styles.stripWrap}>
            {items.map((item, index) => {
              const picture = item.kind === 'photo' ? item.uri : stills[item.uri];
              const what = item.kind === 'video' ? 'Video' : 'Photo';
              return (
                <Pressable
                  key={item.uri}
                  onPress={() => openItemMenu(index)}
                  accessibilityRole="button"
                  accessibilityLabel={`${what} ${index + 1} of ${total}${index === 0 ? ', the cover' : ''}`}
                  accessibilityHint="Move or remove it"
                  style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
                  {picture ? <Image source={{ uri: picture }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
                  {item.kind === 'video' ? (
                    <View style={styles.play} pointerEvents="none">
                      <Ionicons name="play" size={16} color={colors.white} />
                    </View>
                  ) : null}
                  <View style={styles.number} pointerEvents="none">
                    <Text style={styles.numberText} maxFontSizeMultiplier={1.3}>
                      {index === 0 ? 'Cover' : index + 1}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
            {total < MAX_POST_ITEMS ? (
              <Pressable
                onPress={addMore}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Add more photos or videos"
                style={({ pressed }) => [styles.tile, styles.addTile, pressed && styles.pressed]}>
                <Ionicons name="add" size={28} color={colors.accent} />
                <Text style={styles.addText} maxFontSizeMultiplier={1.3}>
                  Add
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
          <Text style={styles.small}>
            {total > 1
              ? `Friends swipe through them in this order. Tap one to move or remove it. Up to ${MAX_POST_ITEMS}.`
              : `Tap Add to put more photos or videos in this post. Up to ${MAX_POST_ITEMS}.`}
          </Text>
          <TextField
            label="Caption"
            value={caption}
            onChangeText={setCaption}
            placeholder="Write a caption… (optional)"
            maxLength={300}
            multiline
            editable={!busy}
          />
          {/* 🎵📍 A song and a place on the post (optional). Not changed while it's uploading. */}
          <View pointerEvents={busy ? 'none' : 'auto'} style={styles.extras}>
            <AddSong />
            <AddSound userId={userId} />
            <AddPlace value={place} onChange={setPlace} />
          </View>
          <AudiencePicker
            me={userId}
            value={choice}
            onChange={(next) => {
              audienceTouched.current = true;
              setChoice(next);
            }}
            friends={friends}
            peopleAvailable={peopleAvailable}
            publicAccount={countsAsPublic(profile?.is_private, myBirthday)}
          />
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.lg }]}>
          {uploading ? (
            <Text style={styles.progress} accessibilityLiveRegion="polite">
              {uploading}
            </Text>
          ) : null}
          <Button title={total > 1 ? `Post ${total} to my profile` : 'Post to my profile'} icon="arrow-up" onPress={post} loading={busy} disabled={total === 0} />
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  extras: {
    gap: space.sm,
  },
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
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
  stripWrap: {
    marginHorizontal: -space.lg,
    flexGrow: 0,
  },
  strip: {
    paddingHorizontal: space.lg,
    gap: space.sm,
  },
  tile: {
    width: TILE_WIDTH,
    height: TILE_HEIGHT,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.card,
  },
  addTile: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    gap: 2,
  },
  addText: {
    ...font.small,
    color: colors.accent,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.8,
  },
  number: {
    position: 'absolute',
    top: 6,
    left: 6,
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
  },
  numberText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  play: {
    position: 'absolute',
    bottom: 6,
    left: 6,
  },
  small: {
    ...font.small,
    color: colors.textMuted,
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    gap: space.sm,
  },
  progress: {
    ...font.small,
    color: colors.textMuted,
    textAlign: 'center',
  },
});
