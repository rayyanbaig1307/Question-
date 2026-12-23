import Ionicons from '@expo/vector-icons/Ionicons';
import { reloadAppAsync, requireOptionalNativeModule } from 'expo';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { DeleteAccountCheck } from '@/components/DeleteAccountCheck';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { alwaysPrivate, alwaysPrivateWhy, asksBeforePublic, TEEN_GO_PUBLIC } from '@/lib/accountPrivacy';
import { fetchMyBirthday } from '@/lib/birthday';
import { fetchBirthdaySharing, setBirthdaySharing } from '@/lib/birthdays';
import { friendlyError } from '@/lib/errors';
import { fetchShowInProfileViews, setShowInProfileViews } from '@/lib/insights';
import { inviteFriends } from '@/lib/invite';
import { contactEmail, type LegalPage } from '@/lib/legal';
import { LEGAL_DOCS } from '@/lib/legalDocs';
import { liveMaybeAvailable } from '@/lib/liveAccess';
import { setLocationSharing } from '@/lib/location';
import { setRoughArea, useLocationSettings } from '@/lib/worldMap';
import { ALL_ON, fetchNotificationPrefs, PLAN_PREF_WORDS, saveNotificationPrefs, type NotificationPrefs } from '@/lib/notificationPrefs';
import { BESTIE_MAX, useBesties } from '@/lib/besties';
import { wantNotifications } from '@/lib/notificationAsk';
import { setSocialsShown, socialsAvailable } from '@/lib/socials';
import { scheduleDropNotifications } from '@/lib/notifications';
import { fetchShowOnline, setShowOnline } from '@/lib/online';
import { markOnlineNoticeSeen } from '@/lib/onlineNotice';
import { usePlans } from '@/lib/plans';
import { openManageSubscription, usePlus, useStorePlus } from '@/lib/plus';
import { usePullUps } from '@/lib/pullUp';
import { deleteMyAccount, updateMyProfile } from '@/lib/profiles';
import type { HitUpsFrom, Profile } from '@/lib/types';
import { colors, font, radius, saveThemeChoice, space, switchTrack, themeChoice, type ThemeChoice } from '@/theme';

// The version of the app download itself, with its build number, e.g. "1.0.0 (10)". An app update sent over
// the air carries the newest version number in its settings, so that one would make an older download say
// "1.1.0" too; the download's own numbers can't be changed by an update. Expo Go reports its own version
// (not Peekaboo's), so there, and if the numbers can't be read, the update's version is shown as before.
function appVersion(): string {
  try {
    if (Constants.executionEnvironment !== ExecutionEnvironment.StoreClient) {
      const app = requireOptionalNativeModule<{ nativeApplicationVersion?: string | null; nativeBuildVersion?: string | null }>('ExpoApplication');
      if (app?.nativeApplicationVersion) {
        return app.nativeBuildVersion ? `${app.nativeApplicationVersion} (${app.nativeBuildVersion})` : app.nativeApplicationVersion;
      }
    }
  } catch {
    // Show the update's version below.
  }
  return Constants.expoConfig?.version ?? '';
}

export default function Settings() {
  const { userId, profile, setProfile, signOut, currentUserId, refreshProfile } = useMe();
  const { showToast, showOptions } = useOverlays();
  const location = useLocationSettings(userId);
  const plus = usePlus();
  // The App Store says you pay for Peekaboo+ (Delete account warns that deleting doesn't stop it).
  const storePlus = useStorePlus();
  const [notify, setNotify] = useState<NotificationPrefs | null>(null);
  // Plans for picked friends (saved as pull ups): the "Plan invites" switch only shows once the server has them.
  const pullUps = usePullUps(userId);
  // Plans for all friends 📋: the same, for the "Friends' plans" switch.
  const plans = usePlans(userId);
  // Your birthday: undefined while loading, null if you haven't added it yet.
  const [birthday, setBirthday] = useState<string | null | undefined>(undefined);
  // No birthday saved yet: your account is always private (lib/accountPrivacy.ts).
  const privateLocked = alwaysPrivate(birthday) === true;
  // "Show me in Profile views" (null while loading, or if it can't be loaded yet).
  const [showInViews, setShowInViews] = useState<boolean | null>(null);
  // "Show when I'm online" (null while loading, or before the server has it – then the switch isn't shown).
  const [showOnline, setShowOnlineSwitch] = useState<boolean | null>(null);
  // 💗 Your pinned besties (for the Besties row).
  const besties = useBesties(userId);
  // 🔗 "Show my socials to friends" (null while loading, or before the server has social links – then no switch).
  const [showSocials, setShowSocialsSwitch] = useState<boolean | null>(null);
  const socialsRequest = useRef(0);
  const onlineRequest = useRef(0);
  // "Let friends know when it's my birthday" (null while loading, or before the server has it – then the switch isn't
  // shown). Off unless you turn it on.
  const [shareBirthday, setShareBirthdaySwitch] = useState<boolean | null>(null);
  const birthdayRequest = useRef(0);
  const profileWrites = useRef(Promise.resolve());
  const latestProfile = useRef(profile);
  const locationRequest = useRef(0);
  const active = useRef(true);
  const deleting = useRef(false);
  // The last step before deleting: type your username and DELETE (components/DeleteAccountCheck.tsx).
  const [typeToDelete, setTypeToDelete] = useState(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    latestProfile.current = profile;
  }, [profile]);

  // Keep privacy saves in the order you chose them, even if the connection is slow.
  // A save waiting in line is still sent if you leave Settings (it's your choice, for your account),
  // but never if someone else has logged in on this phone in the meantime.
  function savePrivacyInOrder(save: () => Promise<Profile>, show: (updated: Profile) => void): Promise<void> {
    const saved = profileWrites.current.then(async () => {
      if (currentUserId() !== userId) return;
      const updated = await save();
      if (active.current) show(updated);
      // Settings is closed: just bring the app's copy of your profile up to date. This waits in the same
      // line as the saves, so an older refresh can never come back after a newer one and undo your choice.
      else await refreshProfile();
    });
    profileWrites.current = saved.catch(() => {});
    return saved;
  }

  function showProfileChange(updated: Profile, changes: Partial<Profile>) {
    if (!active.current) return;
    const next = { ...(latestProfile.current ?? updated), ...changes };
    latestProfile.current = next;
    setProfile(next);
  }

  useEffect(() => {
    fetchNotificationPrefs(userId)
      .then(setNotify)
      .catch(() => setNotify(ALL_ON));
  }, [userId]);

  useEffect(() => {
    fetchShowInProfileViews(userId).then((on) => active.current && setShowInViews(on));
  }, [userId]);

  useEffect(() => {
    fetchShowOnline().then((on) => active.current && setShowOnlineSwitch(on));
    socialsAvailable(userId)
      .then((mine) => active.current && setShowSocialsSwitch(mine ? mine.shown : null))
      .catch(() => {});
  }, [userId]);

  useEffect(() => {
    fetchBirthdaySharing().then((status) => active.current && setShareBirthdaySwitch(status ? status.sharing : null));
  }, [userId]);

  // Saved straight away. If you flick it twice quickly, only the last answer is shown. With no birthday saved yet
  // there's nothing friends could ever see, so turning it on asks you to add your birthday first instead.
  async function changeShareBirthday(on: boolean) {
    if (on && birthday === null) {
      Alert.alert('Add your birthday first 🎂', 'Then, on your birthday, your friends see 🎂 next to your name.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Add birthday', onPress: () => router.push('/birthday') },
      ]);
      return;
    }
    const before = shareBirthday;
    const request = ++birthdayRequest.current;
    setShareBirthdaySwitch(on);
    try {
      await setBirthdaySharing(userId, on);
      if (!active.current || request !== birthdayRequest.current) return;
      showToast(on ? '🎂 On your birthday, your friends see 🎂 next to your name' : '🙈 Your birthday stays hidden');
    } catch (error) {
      if (!active.current || request !== birthdayRequest.current) return;
      setShareBirthdaySwitch(before);
      Alert.alert('Could not save', friendlyError(error));
    }
  }

  // Saved straight away. If you flick it twice quickly, only the last answer is shown.
  async function changeShowOnline(on: boolean) {
    const before = showOnline;
    const request = ++onlineRequest.current;
    setShowOnlineSwitch(on);
    try {
      await setShowOnline(userId, on);
      // You've seen the switch: the Chat page's one-time "friends can now see…" card isn't needed any more.
      markOnlineNoticeSeen(userId);
      if (!active.current || request !== onlineRequest.current) return;
      showToast(on ? "🟢 Friends can see when you're online" : "🙈 You're hidden – and you won't see who's online");
    } catch (error) {
      if (!active.current || request !== onlineRequest.current) return;
      setShowOnlineSwitch(before);
      Alert.alert('Could not save', friendlyError(error));
    }
  }

  // 🔗 Saved straight away. If you flick it twice quickly, only the last answer is shown.
  async function changeShowSocials(on: boolean) {
    const before = showSocials;
    const request = ++socialsRequest.current;
    setShowSocialsSwitch(on);
    try {
      await setSocialsShown(userId, on);
      if (!active.current || request !== socialsRequest.current) return;
      showToast(on ? '🔗 Your friends can see your other apps on your profile' : '🙈 Your other apps are hidden from everyone');
    } catch (error) {
      if (!active.current || request !== socialsRequest.current) return;
      setShowSocialsSwitch(before);
      Alert.alert('Could not save', friendlyError(error));
    }
  }

  async function changeShowInViews(on: boolean) {
    const before = showInViews;
    setShowInViews(on);
    try {
      await setShowInProfileViews(on);
      if (active.current) showToast(on ? '👀 You show up in Profile views' : "🙈 You're hidden from Profile views");
    } catch (error) {
      if (active.current) setShowInViews(before);
      Alert.alert('Could not save', friendlyError(error));
    }
  }

  // Fresh each time you come back here (e.g. right after adding your birthday).
  useFocusEffect(
    useCallback(() => {
      fetchMyBirthday(userId)
        .then(setBirthday)
        .catch(() => {});
    }, [userId]),
  );

  // Turn one type of notification on or off (saved straight away).
  async function setNotifyType(key: keyof NotificationPrefs, on: boolean) {
    if (!notify) return;
    const before = notify;
    const next = { ...notify, [key]: on };
    setNotify(next);
    try {
      await saveNotificationPrefs(userId, next, pullUps.available, plans.available);
      if (!active.current) return;
      // 🔔 Switched one on yourself: if the phone was never asked about notifications, it asks now. If they were
      // turned off for Peekaboo in the phone's Settings, say so (nothing can arrive until that changes).
      if (on && (await wantNotifications(userId)) === 'blocked' && active.current) {
        Alert.alert(
          'Notifications are off on this phone',
          "Peekaboo can't send you anything until you turn notifications on in your phone's Settings.",
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: () => void Linking.openSettings().catch(() => {}) },
          ],
        );
      }
      if (key === 'drops') await scheduleDropNotifications(on);
    } catch (error) {
      setNotify(before);
      Alert.alert('Could not save', friendlyError(error));
    }
  }

  const notifySwitch = (key: keyof NotificationPrefs) => (
    <Switch
      value={notify?.[key] ?? true}
      disabled={!notify}
      onValueChange={(on) => setNotifyType(key, on)}
      trackColor={{ true: colors.pink, false: colors.border }}
      thumbColor={colors.white}
    />
  );

  function setPrivate(value: boolean) {
    // Locked on (no birthday saved yet): nothing to change.
    if (privateLocked) return;
    // 🔓 Under 18 (or the birthday not known yet) turning it off: asked first. Only "Make public" saves it; otherwise
    // the switch stays on.
    if (!value && asksBeforePublic(birthday)) {
      Alert.alert(TEEN_GO_PUBLIC.title, TEEN_GO_PUBLIC.message, [
        { text: TEEN_GO_PUBLIC.keep, style: 'cancel' },
        { text: TEEN_GO_PUBLIC.confirm, onPress: () => void savePrivate(value) },
      ]);
      return;
    }
    void savePrivate(value);
  }

  async function savePrivate(value: boolean) {
    try {
      await savePrivacyInOrder(
        () => updateMyProfile(userId, { is_private: value }),
        (updated) => {
          showProfileChange(updated, { is_private: updated.is_private });
          showToast(value ? 'Your account is private 🔒' : 'Your account is public 🌍');
        },
      );
    } catch (error) {
      Alert.alert('Could not save', friendlyError(error));
    }
  }

  function chooseHitUps() {
    showOptions({
      title: 'Who can hit you up? 👋',
      message: 'Hit ups are only for people 18 and over.',
      options: HIT_UPS_FROM.map((option) => ({
        label: `${option.label}${profile?.hit_ups_from === option.key ? ' ✓' : ''}`,
        onPress: async () => {
          try {
            await savePrivacyInOrder(
              () => updateMyProfile(userId, { hit_ups_from: option.key }),
              (updated) => {
                showProfileChange(updated, { hit_ups_from: updated.hit_ups_from });
                showToast(`Hit ups: ${option.label.toLowerCase()}`);
              },
            );
          } catch (error) {
            Alert.alert('Could not save', friendlyError(error));
          }
        },
      })),
    });
  }

  // 🌫️ Rough area: friends see a soft area about 2 km wide instead of your exact spot. The server makes it rough.
  // Shown at once; if the server says no, it's put back.
  async function setRough(rough: boolean) {
    const before = location.settings;
    if (!before) return;
    location.setSettings({ ...before, roughArea: rough });
    try {
      const now = await setRoughArea(userId, rough, profile?.location_sharing ?? false);
      location.setSettings({ ...before, roughArea: now });
      showToast(now ? '🌫️ Friends only see your rough area now' : '📍 Friends see your exact spot now');
    } catch (error) {
      location.setSettings(before);
      Alert.alert('Could not save', friendlyError(error));
    }
  }

  async function setHidden(hidden: boolean) {
    const request = ++locationRequest.current;
    try {
      const updated = await setLocationSharing(userId, !hidden);
      if (request !== locationRequest.current) return;
      if (!updated) {
        Alert.alert('Location is turned off', 'Allow location for Peekaboo in your phone settings to share your spot.');
        return;
      }
      showProfileChange(updated, { location_sharing: updated.location_sharing });
      showToast(hidden ? "🙈 You're hidden on the map" : '👀 Your friends can see you now');
    } catch (error) {
      if (request !== locationRequest.current) return;
      Alert.alert('Could not save', friendlyError(error));
    }
  }

  // Two steps before anything is deleted – there's no undo: a warning, then you type your username and
  // DELETE in capital letters (components/DeleteAccountCheck.tsx).
  // If you have Peekaboo+ (the App Store or the server says so), the first one also says Apple keeps billing until
  // you cancel (deleting your account can't stop an App Store subscription), with a button to Apple's
  // subscriptions sheet.
  function confirmDelete() {
    if (!active.current) return;
    const billing = plus || storePlus;
    Alert.alert(
      'Delete your account?',
      'Your profile, posts, stories, chats and friends will be gone forever. This cannot be undone.' +
        (billing ? '\n\nIf you pay for Peekaboo+, Apple keeps billing you until you cancel it. Please cancel it first.' : ''),
      [
        ...(billing ? [{ text: 'Manage subscription', onPress: () => { openManageSubscription(); } }] : []),
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            if (!active.current) return;
            setTypeToDelete(true);
          },
        },
      ],
    );
  }

  // Both boxes were typed right and "Delete forever" was tapped.
  async function deleteForever() {
    if (!active.current || deleting.current) return;
    setTypeToDelete(false);
    deleting.current = true;
    try {
      await deleteMyAccount(userId);
      if (active.current) showToast('Your account was deleted. Bye 👋');
      // The login no longer exists, so this just clears it from the phone – even if you left
      // Settings while it was deleting. signOut(userId) does nothing if someone else is logged in now.
      await signOut(userId).catch(() => {});
    } catch (error) {
      if (active.current) Alert.alert('Could not delete your account', friendlyError(error));
    } finally {
      deleting.current = false;
    }
  }

  function confirmSignOut() {
    if (!active.current) return;
    Alert.alert('Log out?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: async () => {
        if (!active.current) return;
        try {
          await signOut(userId);
        } catch (error) {
          if (active.current) Alert.alert('Could not log out', friendlyError(error));
        }
      } },
    ]);
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Settings" />
      <ScrollView style={styles.fill} contentContainerStyle={styles.content}>
        <Section title="Peekaboo+">
          <Row
            icon="star"
            color={colors.yellow}
            title="⭐ Peekaboo+"
            subtitle={plus ? 'You have Peekaboo+ – thank you!' : 'See who viewed your profile, themes, stickers and more'}
            onPress={() => router.push('/plus')}
          />
          <Row icon="apps" color={colors.purple} title="App icon" onPress={() => router.push('/app-icon')} />
        </Section>
        <Section title="Privacy & safety">
          {/* 🔒 No birthday saved yet: always private (the server says so too), so the switch is on, locked, and says
              why. Under 18 starts with the switch on, and can turn it off (the owner, 19 Dec 2026). */}
          <Row
            icon="lock-closed"
            color={colors.pink}
            title="Private account"
            subtitle={
              privateLocked
                ? alwaysPrivateWhy(birthday)
                : 'New followers need your OK. Only your friends and followers see your posts and stories. People who already follow you stay – you can remove them under Followers on your profile.'
            }
            right={
              <Switch
                value={privateLocked || (profile?.is_private ?? false)}
                onValueChange={setPrivate}
                disabled={privateLocked}
                accessibilityLabel="Private account"
                trackColor={switchTrack}
                thumbColor={colors.white}
              />
            }
          />
          <Row
            icon="eye-off"
            color={colors.purple}
            title="Hide me on the map"
            subtitle="When on, nobody sees where you are"
            right={
              <Switch
                value={!(profile?.location_sharing ?? false)}
                onValueChange={setHidden}
                trackColor={{ true: colors.purple, false: colors.border }}
                thumbColor={colors.white}
              />
            }
          />
          {/* 🌫️ Next to the hide switch (hidden until the server has it). Under 18: always on, and it says why. */}
          {location.settings ? (
            <Row
              icon="navigate-circle"
              color={colors.purple}
              title="Only my rough area"
              subtitle={
                !location.settings.canChoose
                  ? "Friends only ever see a soft area about 2 km wide. That's how it is for everyone under 18."
                  : location.settings.roughArea
                    ? 'On: friends see a soft area about 2 km wide, not your exact spot'
                    : 'Off: friends see your exact spot'
              }
              right={
                <Switch
                  value={location.settings.roughArea}
                  onValueChange={setRough}
                  disabled={!location.settings.canChoose}
                  accessibilityLabel="Only my rough area"
                  trackColor={{ true: colors.purple, false: colors.border }}
                  thumbColor={colors.white}
                />
              }
            />
          ) : null}
          <Row
            icon="hand-right"
            color={colors.accent}
            title="Who can hit me up"
            subtitle={HIT_UPS_FROM.find((option) => option.key === (profile?.hit_ups_from ?? 'everyone'))?.label}
            onPress={chooseHitUps}
          />
          {showInViews !== null ? (
            <Row
              icon="eye"
              color={colors.blue}
              title="Show me in Profile views"
              subtitle="When off, people don't see you visited – and you can't see your own visitors"
              right={
                <Switch
                  value={showInViews}
                  onValueChange={changeShowInViews}
                  trackColor={{ true: colors.blue, false: colors.border }}
                  thumbColor={colors.white}
                />
              }
            />
          ) : null}
          {showOnline !== null ? (
            <Row
              icon="radio-button-on"
              color={colors.green}
              title="Show when I'm online"
              subtitle="Friends see a green dot on your picture when you're on Peekaboo, and how long ago you were on (up to 2 days). Turn it off and you won't see theirs either."
              right={
                <Switch
                  value={showOnline}
                  onValueChange={changeShowOnline}
                  trackColor={{ true: colors.green, false: colors.border }}
                  thumbColor={colors.white}
                />
              }
            />
          ) : null}
          {showSocials !== null ? (
            <Row
              icon="link"
              color={colors.purple}
              title="Show my socials to friends"
              subtitle="Your Snapchat, Instagram and TikTok names (Edit profile) show on your profile for your friends only. Off hides them from everyone. (Your link is public, like your bio.)"
              right={
                <Switch
                  value={showSocials}
                  onValueChange={changeShowSocials}
                  trackColor={{ true: colors.pink, false: colors.border }}
                  thumbColor={colors.white}
                />
              }
            />
          ) : null}
          {shareBirthday !== null ? (
            <Row
              icon="gift"
              color={colors.pink}
              title="Let friends know when it's my birthday"
              subtitle={
                "On your birthday, your friends see 🎂 next to your name. They never see the year or your age." +
                (birthday === null ? ' Add your birthday first (Account → Birthday).' : '')
              }
              right={
                <Switch
                  value={shareBirthday}
                  onValueChange={changeShareBirthday}
                  trackColor={{ true: colors.pink, false: colors.border }}
                  thumbColor={colors.white}
                />
              }
            />
          ) : null}
          <Row icon="map" color={colors.green} title="Friend map" onPress={() => router.push('/map')} />
          <Row
            icon="hand-left"
            color={colors.orange}
            title="Blocked accounts"
            onPress={() => router.push('/blocked')}
          />
        </Section>

        <Section title="Notifications">
          <Row icon="chatbubble" color={colors.blue} title="Messages & peeks" right={notifySwitch('messages')} />
          <Row icon="person-add" color={colors.green} title="Follow requests and new followers" right={notifySwitch('friend_requests')} />
          <Row icon="heart" color={colors.pink} title="Likes" right={notifySwitch('likes')} />
          <Row icon="chatbubble-ellipses" color={colors.purple} title="Comments" right={notifySwitch('comments')} />
          <Row
            icon="eye"
            color={colors.accent}
            title="Peekaboo drops & nudges"
            subtitle="The 'you have 2 minutes' alert, and group nudges"
            right={notifySwitch('drops')}
          />
          {/* Lives 🔴: only on downloads that can open a live. */}
          {liveMaybeAvailable() ? (
            <Row icon="radio" color={colors.live} title="Friends going live 🔴" right={notifySwitch('lives')} />
          ) : null}
          {/* The two Plans switches, each only once the server has its kind of plan. The words are in
              PLAN_PREF_WORDS (lib/notificationPrefs.ts); what each switch saves is the same as before. */}
          {pullUps.available ? (
            <Row
              icon="calendar"
              color={colors.orange}
              title={PLAN_PREF_WORDS.pull_ups.title}
              subtitle={PLAN_PREF_WORDS.pull_ups.subtitle}
              right={notifySwitch('pull_ups')}
            />
          ) : null}
          {plans.available ? (
            <Row
              icon="clipboard"
              color={colors.purple}
              title={PLAN_PREF_WORDS.plans.title}
              subtitle={PLAN_PREF_WORDS.plans.subtitle}
              right={notifySwitch('plans')}
            />
          ) : null}
        </Section>

        <Section title="Peekaboo drops">
          <Row
            icon="people-circle"
            color={colors.purple}
            title="Group Peek"
            subtitle="Drops stay hidden until the whole group posts"
            onPress={() => router.push('/groups')}
          />
        </Section>

        <Section title="Friends">
          <Row
            icon="paper-plane"
            color={colors.accent}
            title="Invite friends"
            subtitle="Send your username and the App Store link"
            onPress={() => void inviteFriends(profile?.username)}
          />
          <Row icon="people" color={colors.blue} title="My friends" onPress={() => router.push('/friends')} />
          <Row
            icon="star"
            color={colors.green}
            title="Close friends"
            subtitle="Share stories and posts with just them"
            onPress={() => router.push('/close-friends')}
          />
          {/* 💗 Pin up to 3 besties (nothing until the server has besties). */}
          {besties.available ? (
            <Row
              icon="heart"
              color={colors.pink}
              title="Besties"
              subtitle={`${besties.ids.length} of ${BESTIE_MAX} pinned · their newest post shows first on Home · only you see this`}
              onPress={() => router.push('/besties')}
            />
          ) : null}
        </Section>

        <Section title="Appearance">
          <View style={styles.themes}>
            {THEMES.map((option) => {
              const on = themeChoice === option.key;
              // Plus themes are locked for people without Peekaboo+.
              const locked = !!option.plus && !plus;
              return (
                <Pressable
                  key={option.key}
                  onPress={() => (locked ? router.push('/plus') : chooseTheme(option.key))}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on, disabled: locked }}
                  accessibilityLabel={locked ? `${option.label}, Peekaboo+ only` : option.label}
                  style={[styles.theme, on && styles.themeOn, locked && styles.themeLocked]}>
                  {option.swatch ? (
                    <View style={[styles.swatch, { backgroundColor: option.swatch[0], borderColor: option.swatch[1] }]}>
                      <View style={[styles.swatchDot, { backgroundColor: option.swatch[1] }]} />
                    </View>
                  ) : (
                    <Text style={styles.themeEmoji}>{option.emoji}</Text>
                  )}
                  <Text style={[styles.themeLabel, on && styles.themeLabelOn]} numberOfLines={1}>
                    {option.label}
                  </Text>
                  {option.plus ? (
                    <Text style={styles.plusTag}>{locked ? '🔒 ' : ''}⭐ Peekaboo+</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </Section>

        <Section title="Legal & safety">
          <Row icon="document-text" color={colors.blue} title="Terms of Service" onPress={() => openLegal('terms')} />
          <Row icon="shield-checkmark" color={colors.green} title="Privacy Policy" onPress={() => openLegal('privacy')} />
          <Row icon="people-circle" color={colors.purple} title="Community Guidelines" onPress={() => openLegal('guidelines')} />
          {CONTACT ? (
            // Opens your mail app with our address already filled in (the address itself isn't shown here).
            <Row
              icon="mail"
              color={colors.orange}
              title="Contact us"
              subtitle="Send us an email"
              onPress={() =>
                Linking.openURL(`mailto:${CONTACT}?subject=${encodeURIComponent('Peekaboo')}`).catch(() =>
                  Alert.alert('No mail app found', 'Set up the Mail app on your phone to send us an email.'),
                )
              }
            />
          ) : null}
        </Section>

        <Section title="Account">
          <Row icon="person" color={colors.blue} title="Edit profile" onPress={() => router.push('/edit-profile')} />
          <Row
            icon="gift"
            color={colors.pink}
            // Just the word (the owner, 16 Dec 2026: "Make birthday button just have birthday on it"). The date and who
            // sees it are on the screen it opens.
            title="Birthday"
            // No birthday yet: add it. One saved: typed it wrong? Change it (the owner, 1 Dec).
            onPress={
              birthday === undefined
                ? undefined
                : birthday === null
                  ? () => router.push('/birthday')
                  : () => router.push({ pathname: '/birthday', params: { change: '1' } })
            }
          />
          <Row icon="log-out" color={colors.orange} title="Log out" onPress={confirmSignOut} />
          <Row icon="trash" color={colors.red} title="Delete account" subtitle="Gone forever – no undo" onPress={confirmDelete} />
        </Section>

        <Text style={styles.footer}>
          Peekaboo {appVersion()} · made with 💛
        </Text>
      </ScrollView>

      <DeleteAccountCheck
        visible={typeToDelete}
        username={profile?.username ?? ''}
        onCancel={() => setTypeToDelete(false)}
        onConfirm={() => {
          deleteForever();
        }}
      />
    </View>
  );
}

const HIT_UPS_FROM: { key: HitUpsFrom; label: string }[] = [
  { key: 'everyone', label: 'Everyone' },
  { key: 'friends_of_friends', label: 'Friends of friends' },
  { key: 'nobody', label: 'Nobody' },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function Row({ icon, color, title, subtitle, right, onPress }: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
}) {
  const inside = (
    <>
      <View style={[styles.icon, { backgroundColor: color }]}>
        <Ionicons name={icon} size={18} color={colors.white} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        {subtitle ? <Text style={styles.rowSubtitle}>{subtitle}</Text> : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={20} color={colors.textFaint} /> : null)}
    </>
  );
  // A row you can't tap (for example one with a switch) is a plain row that looks the same. It is not a
  // "disabled" button: screen readers would then call the switch inside it disabled.
  if (!onPress) return <View style={styles.row}>{inside}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
      {inside}
    </Pressable>
  );
}

const openLegal = (doc: LegalPage) => router.push({ pathname: '/legal/[doc]', params: { doc } });
// The contact email from the Terms (shown once it's been filled in).
const CONTACT = contactEmail(LEGAL_DOCS.terms);

// The theme buttons. Plus themes show a little colour sample (background + button colour) instead of an emoji.
const THEMES: { key: ThemeChoice; label: string; emoji?: string; swatch?: [string, string]; plus?: boolean }[] = [
  { key: 'dark', label: 'Dark', emoji: '🌙' },
  { key: 'light', label: 'Light', emoji: '☀️' },
  { key: 'system', label: 'Match phone', emoji: '📱' },
  { key: 'gold', label: 'Black & Gold', swatch: ['#050403', '#E9B44C'], plus: true },
  { key: 'midnight', label: 'Midnight', swatch: ['#0A0820', '#9BE7FF'], plus: true },
  { key: 'sunset', label: 'Sunset', swatch: ['#2B1A55', '#FF7A45'], plus: true },
];

// Switching colors restarts the app for a second, so every screen is redrawn in the new colors.
async function chooseTheme(choice: ThemeChoice) {
  if (choice === themeChoice) return;
  try {
    await saveThemeChoice(choice);
    await reloadAppAsync();
  } catch (error) {
    Alert.alert('Saved!', 'Close Peekaboo and open it again to see the new colors.');
    console.warn('Could not restart for the new theme', error);
  }
}

const styles = StyleSheet.create({
  themes: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    padding: space.sm,
  },
  theme: {
    // Three to a row.
    flexGrow: 1,
    flexBasis: '30%',
    alignItems: 'center',
    gap: 4,
    paddingVertical: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  themeOn: {
    borderColor: colors.accent,
  },
  themeLocked: {
    opacity: 0.55,
  },
  themeEmoji: {
    fontSize: 24,
    lineHeight: 30,
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  plusTag: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.textMuted,
  },
  themeLabel: {
    ...font.small,
    fontWeight: '800',
  },
  themeLabelOn: {
    color: colors.text,
  },
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: space.lg,
    gap: space.xl,
  },
  section: {
    gap: space.sm,
  },
  sectionTitle: {
    ...font.label,
    textTransform: 'uppercase',
    marginLeft: space.sm,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.lg,
  },
  rowPressed: {
    backgroundColor: colors.cardPressed,
  },
  icon: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    ...font.body,
    fontWeight: '700',
  },
  rowSubtitle: {
    ...font.small,
  },
  footer: {
    ...font.small,
    textAlign: 'center',
    color: colors.textFaint,
  },
});
