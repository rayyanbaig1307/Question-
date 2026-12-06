import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { FormScreen } from '@/components/FormScreen';
import { useOverlays } from '@/components/Overlays';
import { TextField } from '@/components/TextField';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import { friendlyError } from '@/lib/errors';
import { deleteAvatar } from '@/lib/media';
import { avatarReady, discardAvatar, markAvatarUsed, prepareAvatar, type PreparedAvatar } from '@/lib/preupload';
import {
  checkUsernameFormat,
  cleanUsername,
  isUsernameAvailable,
  updateMyProfile,
  USERNAME_RULES,
} from '@/lib/profiles';
import {
  checkSocial,
  cleanSocial,
  NO_SOCIALS,
  saveMySocials,
  SOCIAL_APPS,
  SOCIAL_MAX,
  socialsAvailable,
  type SocialKey,
  type Socials,
} from '@/lib/socials';
import { colors, font, radius, space } from '@/theme';

const BIO_LIMIT = 160;

export default function EditProfile() {
  const { userId, profile, setProfile } = useMe();
  const { showToast, showOptions } = useOverlays();

  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [username, setUsername] = useState(profile?.username ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [isPrivate, setIsPrivate] = useState(profile?.is_private ?? false);
  // 'keep' = leave the picture as it is; otherwise a new photo from the phone, or no photo at all.
  const [photo, setPhoto] = useState<{ kind: 'keep' } | { kind: 'new'; uri: string } | { kind: 'remove' }>({ kind: 'keep' });
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 🔗 Your other apps (Snapchat, Instagram, TikTok) – all optional. `saved`: what the server has (null until it has
  // answered, or when this server has no social links yet – then the boxes aren't shown).
  const [socials, setSocials] = useState<Socials>(NO_SOCIALS);
  const [savedSocials, setSavedSocials] = useState<Socials | null>(null);
  const [socialErrors, setSocialErrors] = useState<Partial<Record<SocialKey, string>>>({});
  useEffect(() => {
    let live = true;
    socialsAvailable(userId)
      .then((mine) => {
        if (!live || !mine) return;
        const { snapchat, instagram, tiktok } = mine;
        setSavedSocials({ snapchat, instagram, tiktok });
        setSocials({ snapchat, instagram, tiktok });
      })
      .catch((error) => console.warn('Could not load your social links', error));
    return () => {
      live = false;
    };
  }, [userId]);
  // 📤 A new picture starts uploading as soon as you pick it (lib/preupload.ts), so Save only has to save your
  // profile. One you don't save (you pick another, or leave) is deleted again.
  const avatar = useRef<PreparedAvatar | null>(null);
  useEffect(() => () => discardAvatar(avatar.current), []);

  function takePicked(uri: string) {
    discardAvatar(avatar.current);
    avatar.current = prepareAvatar(userId, uri);
    setPhoto({ kind: 'new', uri });
  }

  const hasPhoto = photo.kind === 'new' || (photo.kind === 'keep' && !!profile?.avatar_path);

  function changePhoto() {
    showOptions({
      title: 'Profile picture',
      options: [
        { label: '📸 Take a photo', onPress: takePhoto },
        { label: '🖼️ Choose from camera roll', onPress: choosePhoto },
        ...(hasPhoto
          ? [
              {
                label: 'Remove photo',
                destructive: true,
                onPress: () => {
                  discardAvatar(avatar.current);
                  avatar.current = null;
                  setPhoto({ kind: 'remove' });
                },
              },
            ]
          : []),
      ],
    });
  }

  // Both open a square crop box, so the picture fits the circle nicely.
  async function takePhoto() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Camera is off', 'Allow camera access for Peekaboo in your phone settings to take a photo.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
      cameraType: ImagePicker.CameraType.front,
    });
    if (!result.canceled && result.assets[0]) takePicked(result.assets[0].uri);
  }

  async function choosePhoto() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (!result.canceled && result.assets[0]) takePicked(result.assets[0].uri);
  }

  async function save() {
    if (!profile) return;
    const formatError = checkUsernameFormat(username);
    if (formatError) {
      setUsernameError(formatError);
      return;
    }
    // No swearing in your @username. Your name and bio can say anything but slurs.
    // A slur split across the username and the name ("the_nig" + "Ger") is refused too. Only the app checks
    // this, not the database.
    const notAllowed =
      checkClean(username, 'name') ??
      checkClean(displayName, 'content') ??
      checkClean(`${username} ${displayName}`, 'content') ??
      checkClean(bio, 'content');
    if (notAllowed) {
      Alert.alert('Pick something else', notAllowed);
      return;
    }
    // 🔗 Your other apps: each one is just a username (or empty).
    const wrong: Partial<Record<SocialKey, string>> = {};
    for (const app of SOCIAL_APPS) {
      const problem = checkSocial(socials[app.key] ?? '');
      if (problem) wrong[app.key] = problem;
    }
    setSocialErrors(wrong);
    if (Object.keys(wrong).length > 0) return;
    setBusy(true);
    setUsernameError(null);
    try {
      if (username !== profile.username && !(await isUsernameAvailable(username))) {
        setUsernameError('Taken! Try another one.');
        return;
      }
      let avatarPath = profile.avatar_path;
      let picked: PreparedAvatar | null = null;
      if (photo.kind === 'new') {
        // Usually uploaded already (it started when you picked it). If that upload failed (you picked it in a
        // dead spot), it's tried again now.
        if (!avatar.current || avatar.current.uri !== photo.uri) {
          discardAvatar(avatar.current);
          avatar.current = prepareAvatar(userId, photo.uri);
        }
        picked = avatar.current;
        avatarPath = await avatarReady(picked);
      }
      if (photo.kind === 'remove') avatarPath = null;
      const updated = await updateMyProfile(userId, {
        display_name: displayName.trim(),
        username,
        bio: bio.trim(),
        is_private: isPrivate,
        avatar_path: avatarPath,
      });
      if (picked) markAvatarUsed(picked);
      // 🔗 Your other apps are saved on their own (only your friends may see them), and only when they changed.
      if (savedSocials && SOCIAL_APPS.some((app) => (socials[app.key] ?? '') !== (savedSocials[app.key] ?? ''))) {
        await saveMySocials(userId, socials);
      }
      // Clean up the old picture once the new one is saved.
      if (photo.kind !== 'keep' && profile.avatar_path) deleteAvatar(profile.avatar_path).catch(() => {});
      // Updating the saved profile makes the new picture show up everywhere in the app right away.
      setProfile(updated);
      showToast('Profile saved ✨');
      router.back();
    } catch (error) {
      Alert.alert('Could not save', friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormScreen title="Edit profile">
      <Pressable style={styles.photo} onPress={changePhoto} accessibilityLabel="Change profile picture">
        <Avatar
          path={photo.kind === 'keep' ? profile?.avatar_path : null}
          localUri={photo.kind === 'new' ? photo.uri : null}
          name={displayName || username}
          size={112}
          ring
        />
        <Text style={styles.photoText}>Change photo</Text>
      </Pressable>

      <TextField label="Name" value={displayName} onChangeText={setDisplayName} maxLength={40} placeholder="Your name" />
      <TextField
        label="Username"
        prefix="@"
        value={username}
        onChangeText={(text) => {
          setUsername(cleanUsername(text));
          setUsernameError(null);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        error={usernameError}
        hint={USERNAME_RULES}
      />
      <TextField
        label="Bio"
        value={bio}
        onChangeText={setBio}
        maxLength={BIO_LIMIT}
        multiline
        placeholder="Say something fun about yourself ✌️"
        hint={`${bio.length}/${BIO_LIMIT}`}
      />

      {/* 🔗 Your other apps. Only shown once the server has social links. */}
      {savedSocials ? (
        <View style={styles.socials}>
          <Text style={styles.socialsTitle}>My other apps</Text>
          <Text style={styles.switchHint}>
            Optional. Only your friends see these on your profile. You can hide them in Settings → Privacy &amp; safety.
          </Text>
          {SOCIAL_APPS.map((app) => (
            <TextField
              key={app.key}
              label={app.label}
              prefix="@"
              value={socials[app.key] ?? ''}
              onChangeText={(text) => {
                setSocials((now) => ({ ...now, [app.key]: cleanSocial(text) || null }));
                setSocialErrors((now) => ({ ...now, [app.key]: undefined }));
              }}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={200}
              placeholder={`Your ${app.label} username`}
              error={socialErrors[app.key] ?? null}
              hint={(socials[app.key] ?? '').length > SOCIAL_MAX - 5 ? `${(socials[app.key] ?? '').length}/${SOCIAL_MAX}` : null}
            />
          ))}
        </View>
      ) : null}

      <View style={styles.switchRow}>
        <View style={styles.switchText}>
          <Text style={styles.switchTitle}>🔒 Private account</Text>
          <Text style={styles.switchHint}>Only your friends can see your posts – strangers don&apos;t see them on Home.</Text>
        </View>
        <Switch
          value={isPrivate}
          onValueChange={setIsPrivate}
          trackColor={{ true: colors.pink, false: colors.border }}
          thumbColor={colors.white}
        />
      </View>

      <Button title="Save" icon="checkmark" onPress={save} loading={busy} style={styles.save} />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  photo: {
    alignItems: 'center',
    gap: space.sm,
  },
  photoText: {
    color: colors.accent,
    fontWeight: '800',
    fontSize: 15,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.lg,
    borderRadius: radius.md,
  },
  switchText: {
    flex: 1,
    gap: 2,
  },
  switchTitle: {
    ...font.body,
    fontWeight: '800',
  },
  switchHint: {
    ...font.small,
  },
  socials: {
    gap: space.sm,
  },
  socialsTitle: {
    ...font.body,
    fontWeight: '800',
  },
  save: {
    marginTop: space.sm,
  },
});
