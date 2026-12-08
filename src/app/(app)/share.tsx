import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddSong } from '@/components/AddSong';
import { AudiencePicker } from '@/components/AudiencePicker';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { DareRulesSheet } from '@/components/DareRulesSheet';
import { DropRewindOption } from '@/components/DropRewindOption';
import { PostPreview } from '@/components/PostPreview';
import { ScreenHeader } from '@/components/ScreenHeader';
import { StoryPreview } from '@/components/StoryPreview';
import { VideoClip } from '@/components/VideoClipSafe';
import { TextField } from '@/components/TextField';
import { useNoRestartWhileOpen } from '@/lib/appUpdates';
import {
  ALL_FRIENDS,
  audiencePeopleAvailable,
  choiceLabel,
  loadLastAudience,
  noteMyAudience,
  planAudience,
  rememberAudience,
  usableChoice,
  type AudienceChoice,
} from '@/lib/audience';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import { cachedFriends, fetchFriends, filterPeople } from '@/lib/friends';
import type { Capture } from '@/lib/media';
import { todayDareDay, useDare } from '@/lib/dares';
import { dropStatus } from '@/lib/drop';
import { useDareRulesAccepted } from '@/lib/legal';
import { startNewPost } from '@/lib/newPost';
import { dropSendingKey, queueShare, useDropSending, type SharePlan } from '@/lib/outbox';
import { leftOutWords } from '@/lib/pickedMedia';
import { pickMoreForPost } from '@/lib/pickForPost';
import { usePlus } from '@/lib/plus';
import { MAX_POST_ITEMS } from '@/lib/postItems';
import { setPostSong, usePostSong } from '@/lib/postSong';
import { fetchPlusAllowances, type PlusAllowances } from '@/lib/plusExtras';
import { discardUpload, markUsed, prepareUpload, type Prepared, type UploadFolder } from '@/lib/preupload';
import type { Profile } from '@/lib/types';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

// "Send to…": choose where your photo goes – your story, your profile, and/or friends as a peek.
// Kept simple: "Post it" (story / profile) and "Send to friends". Dare, drop, forfeit and Guess Who only show up
// when you took the photo for one of those (from the camera's mode bubbles or the Dare page).
//
// Instant: the photo starts uploading the moment this screen opens (lib/preupload.ts), and Send hands everything to
// the outbox (lib/outbox.ts) and closes the screen at once. A "Sending…" banner and a toast say how it went.
export default function Share() {
  // `to` is set when you came from a chat: that friend is already ticked.
  // `dare` is set when you're doing the Daily Dare: "Today's dare" is already ticked.
  // `drop` is set when you're posting your Peekaboo drop: "Today's drop" is already ticked.
  // `guess` is set when you came from Guess Who: "Guess Who" is already ticked.
  // `video` is '1' for a video; `overlay` is its text/sticker layer (if any).
  // `pick` is 'friends' when you came to pick friends (Main Character Mode's Send): My Story isn't ticked then.
  const { uri, video, overlay, to, dare, drop, guess, forfeit, pick } = useLocalSearchParams<{
    uri: string;
    video?: string;
    overlay?: string;
    to?: string;
    dare?: string;
    drop?: string;
    guess?: string;
    forfeit?: string;
    pick?: string;
  }>();
  const isVideo = video === '1';
  const fromDare = dare === '1';
  const fromDrop = drop === '1';
  const fromGuess = guess === '1';
  // `forfeit` is the forfeit you're paying with this photo.
  const fromForfeit = !!forfeit;
  const { userId, profile } = useMe();
  const plus = usePlus();
  // No restart for a new app version while you're choosing where it goes.
  useNoRestartWhileOpen();
  // "Post to my profile" first shows how the post will look, with the caption still editable.
  const [previewOpen, setPreviewOpen] = useState(false);
  // "My Story" first shows the story full screen, with Edit (back to the editor) or Share to story.
  const [storyPreviewOpen, setStoryPreviewOpen] = useState(false);
  const [storyChecked, setStoryChecked] = useState(false);
  const insets = useSafeAreaInsets();
  const todaysDare = useDare(todayDareDay());
  // Dares, drops and forfeits need the one-time "Before your first dare" agreement.
  const dareRules = useDareRulesAccepted(userId);
  const [rulesOpen, setRulesOpen] = useState(false);

  const [toStory, setToStory] = useState(!to && !fromDare && !fromDrop && !fromGuess && !fromForfeit && pick !== 'friends');
  const [toForfeit, setToForfeit] = useState(fromForfeit);
  // Guess Who goes nowhere else (otherwise the same photo on your story would give you away).
  const [toGuess, setToGuess] = useState(fromGuess);
  // 👀 "Who sees this?" – your story and post: all friends, close friends, or only the friends you tick.
  // It starts on what you picked last time (lib/audience.ts).
  const [choice, setChoice] = useState<AudienceChoice>(ALL_FRIENDS);
  // This server can share with specific people (false until it says so; then that answer isn't offered).
  const [peopleAvailable, setPeopleAvailable] = useState(false);
  // You changed it on this screen: what was remembered doesn't overwrite it any more.
  const audienceTouched = useRef(false);
  const [toProfile, setToProfile] = useState(false);
  const [toDare, setToDare] = useState(fromDare);
  // Your drop from a moment ago is still on its way: this photo doesn't start as a second drop (there's only one
  // drop a day, and a second one could even be saved before the first).
  const dropSending = useDropSending(userId);
  // Before today's drop has gone off (midnight until the notification) a drop can't be posted: yesterday's is over
  // and today's hasn't happened. Then "Today's drop" doesn't start ticked and isn't offered.
  const [toDrop, setToDrop] = useState(fromDrop && !dropSending && dropStatus().kind !== 'waiting');
  // ⏰ Peekaboo+ drop rewind: post a late drop without the "late" label (once a week). `rewindInfo` stays null
  // when the server doesn't have it yet, and then the choice isn't shown.
  const [rewind, setRewind] = useState(false);
  const [rewindInfo, setRewindInfo] = useState<PlusAllowances | null>(null);
  const [caption, setCaption] = useState('');
  // 🎵 The song for this post, if one is picked (optional). A new "Send to…" starts without one.
  const song = usePostSong();
  useEffect(() => {
    setPostSong(null);
  }, []);
  // Your friends: the list from earlier straight away (if there is one), then a fresh one.
  const [friends, setFriends] = useState<Profile[] | null>(() => cachedFriends(userId));
  const [picked, setPicked] = useState<string[]>(to ? [to] : []);
  // 🔎 What you typed in the search box above your friends (the owner, 2 Dec: "add a search option right here").
  const [friendSearch, setFriendSearch] = useState('');
  // Only while the "did you agree to the dare rules?" check is still waiting for the server (at most 20 seconds).
  const [checkingRules, setCheckingRules] = useState(false);
  // Sent: Send does nothing more (a second tap can arrive before the screen closes).
  const sent = useRef(false);
  // The dare rules were just agreed to (or the server said so) for this send.
  const rulesOk = useRef(false);

  useEffect(() => {
    fetchFriends(userId)
      .then(setFriends)
      .catch(() => setFriends((current) => current ?? []));
  }, [userId]);

  // Your last "Who sees this?" choice, made safe for now (see usableChoice).
  useEffect(() => {
    let cancelled = false;
    Promise.all([loadLastAudience(userId), audiencePeopleAvailable()]).then(([last, available]) => {
      if (cancelled) return;
      setPeopleAvailable(available);
      if (!audienceTouched.current) setChoice(usableChoice(last, cachedFriends(userId)?.map((friend) => friend.id) ?? null, available));
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);
  // What is really used: ticked people who aren't your friends any more come off once your friends are known.
  const audienceChoice = useMemo(
    () => (choice.kind === 'people' && friends ? usableChoice(choice, friends.map((friend) => friend.id), true) : choice),
    [choice, friends],
  );

  // 📤 The early upload: starts now, while you pick where it goes. Into the folder it most likely needs (a drop,
  // dare or forfeit → posts, with the drop's blurry preview; Guess Who → its own folder; a peek → snaps; else your
  // story). Leaving without sending throws it away; sending hands it to the outbox.
  const capture = useMemo<Capture>(
    () => (isVideo ? { kind: 'video', uri, overlayUri: overlay ?? null } : { kind: 'photo', uri }),
    [isVideo, uri, overlay],
  );
  const folder: UploadFolder =
    fromDrop || fromDare || fromForfeit ? 'posts' : fromGuess ? 'mystery' : to || pick === 'friends' ? 'snaps' : 'stories';
  const early = useRef<Prepared | null>(null);
  useEffect(() => {
    const upload = prepareUpload(userId, capture, folder, { blur: fromDrop });
    early.current = upload;
    return () => {
      if (!sent.current) discardUpload(upload);
      if (early.current === upload) early.current = null;
    };
  }, [userId, capture, folder, fromDrop]);

  useEffect(() => {
    if (!fromDrop) return;
    let cancelled = false;
    fetchPlusAllowances()
      .then((info) => !cancelled && setRewindInfo(info))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [fromDrop]);

  // Your friends that match the search box (all of them while it's empty).
  const shownFriends = filterPeople(friends ?? [], friendSearch);

  const toggleFriend = (id: string) => {
    setToGuess(false);
    setPicked((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));
  };

  // (From the Guess Who camera nothing else can be picked, so picking anything just clears Guess Who.)
  const toggle = (set: (on: boolean) => void, on: boolean) => {
    setToGuess(false);
    set(on);
  };

  const nothingPicked = !toStory && !toProfile && !toDare && !toDrop && !toGuess && !toForfeit && picked.length === 0;
  // A dare, drop or forfeit photo is a post on your profile too, so "Post to my profile" isn't needed then.
  const postToProfile = toProfile && !toDare && !toDrop && !toForfeit;

  // Your drop is still on its way: a second drop isn't sent (only one drop a day). Says so, and gives true.
  function dropStillSending(): boolean {
    if (!toDrop || !dropSendingKey(userId)) return false;
    Alert.alert(
      'Your drop is still on its way',
      "Wait until it's posted – there's only one drop a day. Or untick \"Today's drop\" to send this photo somewhere else.",
    );
    return true;
  }

  // It turned midnight while this screen was open: today's drop hasn't happened yet, so it can't be posted.
  // Says so, unticks it, and gives true.
  function dropNotYet(): boolean {
    if (!toDrop || dropStatus().kind !== 'waiting') return false;
    setToDrop(false);
    Alert.alert(
      "Today's drop hasn't happened yet",
      "Wait for the 👀 notification to post today's drop. You can still send this photo somewhere else.",
    );
    return true;
  }

  // 📸📸 "Add more photos or videos": pick up to 9 more from Photos. This photo/video becomes the cover, and the
  // "New post" screen takes over (caption, who sees it, Post).
  async function addMoreForPost() {
    if (sent.current) return;
    const more = await pickMoreForPost(MAX_POST_ITEMS - 1, plus);
    if (!more) return;
    const left = leftOutWords(more.leftOut, plus);
    if (more.ready.length === 0) {
      Alert.alert('Could not use those', left);
      return;
    }
    if (left) Alert.alert('Some were left out', left);
    startNewPost([capture, ...more.ready]);
    router.push('/post-new');
  }

  async function send(storyOk = storyChecked) {
    if (sent.current || dropStillSending() || dropNotYet()) return;
    const notAllowed = checkClean(caption, 'content');
    if (notAllowed) {
      Alert.alert('Caption not allowed', notAllowed);
      return;
    }
    // Dares, drops and forfeits need the one-time "Before your first dare" agreement. Someone this phone knows has
    // agreed goes straight on; otherwise the check is waited for (never the sheet just because it's still asking).
    if ((toDare || toDrop || toForfeit) && dareRules.accepted !== true && !rulesOk.current) {
      setCheckingRules(true);
      let agreed = false;
      try {
        agreed = await dareRules.ensure();
      } catch {
        agreed = false;
      } finally {
        setCheckingRules(false);
      }
      if (!agreed) {
        setRulesOpen(true);
        return;
      }
      rulesOk.current = true;
    }
    if (toStory && !storyOk) {
      setStoryPreviewOpen(true);
      return;
    }
    if (postToProfile) {
      setPreviewOpen(true);
      return;
    }
    sendNow();
  }

  // From the story preview: carry on (the profile-post preview comes next if that's picked too).
  function shareStory() {
    setStoryChecked(true);
    setStoryPreviewOpen(false);
    // Let the story preview slide away before anything else opens.
    setTimeout(() => send(true), Platform.OS === 'ios' ? 500 : 250);
  }

  // From the story preview: back to the editor, with your text and stickers as you left them.
  function editStory() {
    setStoryPreviewOpen(false);
    setTimeout(() => router.back(), Platform.OS === 'ios' ? 500 : 250);
  }

  // Hands everything to the outbox and leaves at once. The drop, dare or forfeit post is saved first (the server
  // stamps On time / Late when it's saved); the toasts and the "Sending…" banner say how it went.
  function sendNow() {
    // A second tap can arrive before the screen closes.
    if (sent.current || nothingPicked || dropStillSending()) return;
    // The caption can change in the preview, so check the final text too.
    const notAllowed = checkClean(caption, 'content');
    if (notAllowed) {
      Alert.alert('Caption not allowed', notAllowed);
      return;
    }
    const upload = early.current;
    if (!upload) return;
    sent.current = true;
    const names = Object.fromEntries(picked.map((id) => [id, friendName(id)]));
    // Who sees the story / post. Only when one is being made (a peek to friends has no audience).
    const audienceUsed = (toStory && !toGuess) || postToProfile || toDare || toDrop || toForfeit;
    const who = planAudience(audienceUsed ? audienceChoice : ALL_FRIENDS);
    if (audienceUsed) {
      rememberAudience(userId, audienceChoice);
      noteMyAudience(who.audience, who.people);
    }
    const plan: SharePlan = {
      friendIds: toGuess ? [] : picked,
      names,
      story: toStory && !toGuess,
      profile: postToProfile,
      guess: toGuess,
      caption,
      audience: who.audience,
      ...(who.people ? { audiencePeople: who.people } : {}),
      ...(song && (postToProfile || toDare || toDrop || toForfeit) ? { song } : {}),
      post:
        toDare || toDrop || toForfeit
          ? { dare: toDare, drop: toDrop, rewind: toDrop && rewind, ...(toForfeit && forfeit ? { forfeit } : {}) }
          : null,
    };
    const { postId, postJob } = queueShare(userId, plan, upload);
    setPostSong(null);
    markUsed(upload);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const leave = () => {
      // After your drop: to Home, where it shows up as soon as it's saved.
      // Otherwise back to the Dare screen, the chat you came from, or the camera.
      if (toGuess) router.dismissTo('/guess');
      else if (fromForfeit) router.dismissTo('/dare');
      else if (fromDrop) router.dismissTo({ pathname: '/', params: { page: 'home' } });
      else router.dismissTo(fromDare ? '/dare' : to ? `/chat/${to}` : '/');
      // You did the dare: now dare your friends (they get 24 hours). It waits for your post to be saved.
      if (toDare && postId) router.push({ pathname: '/dare-chain', params: { post: postId, ...(postJob ? { job: postJob } : {}) } });
    };
    if (previewOpen || storyPreviewOpen) {
      // Let the preview slide away first.
      setPreviewOpen(false);
      setStoryPreviewOpen(false);
      setTimeout(leave, 350);
    } else {
      leave();
    }
  }

  // What the Send button will do, in plain words ("Send to My Story + Sam").
  const friendName = (id: string) => {
    const friend = friends?.find((f) => f.id === id);
    return friend ? friend.display_name || friend.username : '1 friend';
  };
  const places = [
    toForfeit ? 'my forfeit' : null,
    toDrop ? 'my drop' : null,
    toDare ? "today's dare" : null,
    toGuess ? 'Guess Who' : null,
    toStory ? 'My Story' : null,
    postToProfile ? 'my profile' : null,
    picked.length === 1 ? friendName(picked[0]) : picked.length > 1 ? `${picked.length} friends` : null,
  ].filter((place): place is string => place !== null);
  const sendTitle = fromGuess
    ? 'Post my Guess Who 🕵️'
    : places.length === 0
      ? 'Pick where it goes'
      : `Send to ${places.length <= 2 ? places.join(' + ') : `${places[0]} + ${places.length - 1} more`}`;

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Send to…" />

      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {/* Your photo, a one-line "what to do", and Edit (back to the editor – text and stickers stay). */}
          <View style={styles.intro}>
            {isVideo ? (
              <VideoClip uri={uri} overlayUri={overlay} playing muted loop style={styles.preview} />
            ) : (
              <Image source={{ uri }} style={styles.preview} resizeMode="cover" />
            )}
            <View style={styles.introText}>
              <Text style={styles.introTitle}>Where should it go?</Text>
              <Text style={styles.introHint}>Tap the places you want, then tap the button at the bottom.</Text>
              <Button title="Edit" icon="pencil" variant="secondary" small onPress={() => router.back()} style={styles.editButton} />
            </View>
          </View>

          <Text style={styles.sectionTitle}>📣 Post it</Text>
          {fromDrop && (toDrop || dropStatus().kind !== 'waiting') ? (
            <Option
              emoji="👀"
              title="Today's drop"
              subtitle={dropSending ? 'Your drop is still on its way…' : 'Your Peekaboo drop for today'}
              selected={toDrop}
              onPress={() => toggle(setToDrop, !toDrop)}
            />
          ) : null}
          {fromDrop && toDrop && rewindInfo ? (
            <DropRewindOption allowances={rewindInfo} selected={rewind} onChange={setRewind} />
          ) : null}
          {fromForfeit ? (
            <Option
              emoji="💀"
              title="Pay my forfeit"
              subtitle="Goes on your profile – your friend gets told"
              selected={toForfeit}
              onPress={() => toggle(setToForfeit, !toForfeit)}
            />
          ) : null}
          {fromDare ? (
            <Option
              emoji="🎯"
              title="Today's dare"
              subtitle={`"${todaysDare.text}"`}
              selected={toDare}
              onPress={() => toggle(setToDare, !toDare)}
            />
          ) : null}
          {fromGuess ? (
            // From the Guess Who camera there's no choice: it only goes to the Guess Who page, with no name on it.
            <Option
              emoji="🕵️"
              title="Guess Who"
              subtitle="Posted with no name – friends have to guess it's you. Not on your story or profile."
              selected
              onPress={() => {}}
            />
          ) : (
            <Option
              emoji="✨"
              title="My Story"
              subtitle="Your friends and followers see it for 24 hours"
              selected={toStory}
              onPress={() => toggle(setToStory, !toStory)}
            />
          )}
          {toDare || toDrop || toForfeit || fromGuess ? null : (
            <Option
              emoji="🖼️"
              title="My Profile"
              subtitle="Stays on your profile"
              selected={toProfile}
              onPress={() => toggle(setToProfile, !toProfile)}
            />
          )}
          {/* 📸📸 A post with several photos and videos: this one becomes the cover (post-new.tsx). */}
          {postToProfile && !fromGuess && !to ? (
            <Pressable
              onPress={addMoreForPost}
              accessibilityRole="button"
              accessibilityHint="This one becomes the first of a post with several"
              style={({ pressed }) => [styles.addMore, pressed && styles.optionPressed]}>
              <Text style={styles.addMoreText}>📸 Add more photos or videos to this post</Text>
            </Pressable>
          ) : null}
          {toStory || postToProfile || toDare || toDrop || toForfeit ? (
            <AudiencePicker
              me={userId}
              value={audienceChoice}
              onChange={(next) => {
                audienceTouched.current = true;
                setChoice(next);
              }}
              friends={friends}
              peopleAvailable={peopleAvailable}
              publicAccount={profile?.is_private === false}
            />
          ) : null}
          {postToProfile || toDare || toDrop || toGuess || toForfeit ? (
            <TextField
              label="Caption"
              value={caption}
              onChangeText={setCaption}
              placeholder={toGuess ? 'A hint… (optional – careful, don\'t give yourself away! 🤫)' : 'Write a caption… (optional)'}
              maxLength={toGuess ? 200 : 300}
              multiline
            />
          ) : null}
          {/* 🎵 A song on the post (profile, dare, drop and forfeit posts – not a story, a peek or Guess Who). */}
          {postToProfile || toDare || toDrop || toForfeit ? <AddSong /> : null}

          {toGuess ? null : (
            <>
              <Text style={styles.sectionTitle}>💌 Send to friends</Text>
              <Text style={styles.sectionHint}>Only they see it, and it disappears after they open it.</Text>
              {friends === null ? null : friends.length === 0 ? (
                <View style={styles.noFriends}>
                  <Text style={styles.noFriendsText}>No friends yet – add some to send them photos.</Text>
                </View>
              ) : (
                <>
                  {/* 🔎 Search your friends by name or username. Friends you ticked stay ticked while you search. */}
                  <View style={styles.search}>
                    <Ionicons name="search" size={18} color={colors.textFaint} />
                    <TextInput
                      value={friendSearch}
                      onChangeText={setFriendSearch}
                      placeholder="Search friends"
                      placeholderTextColor={colors.textFaint}
                      selectionColor={colors.accent}
                      keyboardAppearance={keyboardAppearance}
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="search"
                      accessibilityLabel="Search friends"
                      style={styles.searchInput}
                    />
                    {friendSearch ? (
                      <Pressable
                        onPress={() => setFriendSearch('')}
                        hitSlop={12}
                        accessibilityRole="button"
                        accessibilityLabel="Clear search">
                        <Ionicons name="close-circle" size={20} color={colors.textFaint} />
                      </Pressable>
                    ) : null}
                  </View>
                  {shownFriends.length === 0 ? (
                    <View style={styles.noFriends}>
                      <Text style={styles.noFriendsText}>No friend called “{friendSearch.trim()}”.</Text>
                    </View>
                  ) : null}
                  {shownFriends.map((friend) => {
                    const selected = picked.includes(friend.id);
                    return (
                      <Pressable
                        key={friend.id}
                        onPress={() => toggleFriend(friend.id)}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: selected }}
                        style={({ pressed }) => [styles.friend, selected && styles.optionSelected, pressed && styles.optionPressed]}>
                        <Avatar path={friend.avatar_path} name={friend.display_name || friend.username} size={40} />
                        <Text style={[styles.optionTitle, styles.friendName]} numberOfLines={1}>
                          {friend.display_name || friend.username}
                        </Text>
                        <Ionicons
                          name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                          size={28}
                          color={selected ? colors.accent : colors.textFaint}
                        />
                      </Pressable>
                    );
                  })}
                </>
              )}
            </>
          )}
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: insets.bottom + space.lg }]}>
          <Button title={sendTitle} icon="send" onPress={() => send()} loading={checkingRules} disabled={nothingPicked} />
        </View>
      </KeyboardAvoidingView>
      <Modal visible={previewOpen} transparent animationType="slide" onRequestClose={() => setPreviewOpen(false)}>
        <KeyboardAvoidingView style={styles.previewBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={[styles.previewSheet, { paddingBottom: insets.bottom + space.lg }]}>
            <Text style={styles.previewTitle}>This is how it&apos;ll look on your profile</Text>
            <PostPreview
              uri={isVideo ? null : uri}
              isVideo={isVideo}
              caption={caption}
              name={profile?.display_name || profile?.username || 'You'}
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
            <Button title="Post" icon="send" onPress={sendNow} />
            <Pressable onPress={() => setPreviewOpen(false)} style={styles.keepEditing} accessibilityRole="button">
              <Text style={styles.keepEditingText}>Keep editing</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <StoryPreview
        visible={storyPreviewOpen}
        uri={uri}
        isVideo={isVideo}
        overlayUri={overlay}
        audience={audienceChoice.kind === 'close_friends' ? 'close_friends' : 'everyone'}
        peopleTag={audienceChoice.kind === 'people' ? choiceLabel(audienceChoice, (id) => friendName(id) || null) : null}
        avatarPath={profile?.avatar_path}
        name={profile?.display_name || profile?.username || 'You'}
        busy={false}
        onEdit={editStory}
        onShare={shareStory}
        onClose={() => setStoryPreviewOpen(false)}
      />
      <DareRulesSheet
        visible={rulesOpen}
        onClose={() => setRulesOpen(false)}
        onAccept={async () => {
          await dareRules.accept();
          rulesOk.current = true;
          setRulesOpen(false);
          // Agreed: the send carries on by itself (no second tap) – once the rules sheet has slid away, because
          // iPhones won't open the story preview (or close this screen) while another sheet is still closing.
          setTimeout(() => void send(), Platform.OS === 'ios' ? 500 : 250);
        }}
      />
    </View>
  );
}

function Option({ emoji, title, subtitle, selected, onPress }: {
  emoji: string;
  title: string;
  subtitle: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      style={({ pressed }) => [styles.option, selected && styles.optionSelected, pressed && styles.optionPressed]}>
      <Text style={styles.optionEmoji}>{emoji}</Text>
      <View style={styles.optionText}>
        <Text style={styles.optionTitle}>{title}</Text>
        <Text style={styles.optionSubtitle} numberOfLines={2}>
          {subtitle}
        </Text>
      </View>
      <Ionicons
        name={selected ? 'checkmark-circle' : 'ellipse-outline'}
        size={28}
        color={selected ? colors.accent : colors.textFaint}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  previewBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  previewSheet: {
    gap: space.md,
    padding: space.lg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  previewTitle: {
    ...font.heading,
    textAlign: 'center',
  },
  keepEditing: {
    alignItems: 'center',
    paddingVertical: space.sm,
  },
  keepEditingText: {
    ...font.body,
    color: colors.textMuted,
    fontWeight: '700',
  },
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: space.lg,
    gap: space.md,
  },
  intro: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
  },
  introText: {
    flex: 1,
    gap: space.xs,
  },
  introTitle: {
    ...font.heading,
    fontSize: 22,
  },
  introHint: {
    ...font.small,
    lineHeight: 19,
  },
  editButton: {
    alignSelf: 'flex-start',
    marginTop: space.sm,
  },
  preview: {
    width: 90,
    height: 160,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  friend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  optionSelected: {
    borderColor: colors.accent,
  },
  optionPressed: {
    backgroundColor: colors.cardPressed,
  },
  optionEmoji: {
    fontSize: 28,
  },
  optionText: {
    flex: 1,
    gap: 2,
  },
  optionTitle: {
    ...font.body,
    fontWeight: '800',
  },
  optionSubtitle: {
    ...font.small,
  },
  sectionTitle: {
    ...font.body,
    fontWeight: '900',
    fontSize: 17,
    marginTop: space.md,
    marginLeft: space.xs,
  },
  sectionHint: {
    ...font.small,
    marginTop: -space.sm,
    marginLeft: space.xs,
  },
  friendName: {
    flex: 1,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
  },
  searchInput: {
    ...font.body,
    flex: 1,
    minHeight: 48,
    paddingVertical: space.sm,
  },
  noFriends: {
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
  },
  noFriendsText: {
    ...font.small,
  },
  addMore: {
    alignSelf: 'flex-start',
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    marginTop: -space.xs,
  },
  addMoreText: {
    ...font.small,
    color: colors.accent,
    fontWeight: '700',
  },
  footer: {
    padding: space.lg,
  },
});
