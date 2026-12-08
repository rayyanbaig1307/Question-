import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { GroupPhotoButton } from '@/components/groups/GroupPhotoButton';
import { useMe } from '@/lib/auth';
import { checkClean } from '@/lib/cleanWords';
import { friendlyError } from '@/lib/errors';
import { fetchFriends } from '@/lib/friends';
import { GROUP_PHOTO_WORDS, pickGroupPhoto, saveGroupPhoto } from '@/lib/groupPhoto';
import { addToGroup, createGroup, fetchGroup, renameGroup } from '@/lib/groups';
import { inviteFriends } from '@/lib/invite';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

const MAX_PEOPLE = 12;

// Make a new group (name + pick friends), then open its chat – or, with `group`, rename a group and add more
// friends to it (then go back to where you were).
// 📷 At the top: an optional round "Add a group photo" button. The photo is saved right after the group is made (or,
// when editing, with the other changes). Any member may change it (lib/groupPhoto.ts). If the photo doesn't save,
// the group is still made and a message says so.
export default function NewGroup() {
  const { group: groupId } = useLocalSearchParams<{ group?: string }>();
  const editing = !!groupId;
  const { userId, profile } = useMe();
  const { showOptions, showToast } = useOverlays();
  const insets = useSafeAreaInsets();

  const [friends, setFriends] = useState<Profile[] | null>(null);
  const [inGroup, setInGroup] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [oldName, setOldName] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  // The group's saved picture (when editing), and the change you made here: a new picture on this phone (its
  // address), 'remove', or nothing yet.
  const [savedPhoto, setSavedPhoto] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | 'remove' | null>(null);

  useEffect(() => {
    Promise.all([fetchFriends(userId), groupId ? fetchGroup(groupId) : Promise.resolve(null)])
      .then(([loaded, group]) => {
        if (group) {
          setName(group.name);
          setOldName(group.name);
          setInGroup(new Set(group.members.map((member) => member.userId)));
          setSavedPhoto(group.photo_path ?? null);
        }
        setFriends(loaded);
      })
      .catch(() => setFriends([]));
  }, [userId, groupId]);

  // Friends already in the group aren't shown again.
  const choices = (friends ?? []).filter((friend) => !inGroup.has(friend.id));
  const room = MAX_PEOPLE - Math.max(1, inGroup.size) - picked.size;

  function toggle(friend: Profile) {
    const next = new Set(picked);
    if (next.has(friend.id)) {
      next.delete(friend.id);
    } else {
      if (room <= 0) {
        Alert.alert('Group is full', `A group can have up to ${MAX_PEOPLE} people.`);
        return;
      }
      next.add(friend.id);
    }
    Haptics.selectionAsync();
    setPicked(next);
  }

  const nameOk = name.trim().length > 0;
  const photoChanged = photo !== null;
  const canSave = nameOk && (editing ? picked.size > 0 || name.trim() !== oldName || photoChanged : picked.size > 0);
  // The picture shown at the top: the one you just chose, else the saved one (unless you removed it).
  const shownPhoto = photo === 'remove' ? null : photo;
  const hasPhoto = !!shownPhoto || (photo !== 'remove' && !!savedPhoto);

  async function choosePhoto() {
    try {
      const uri = await pickGroupPhoto();
      if (uri) setPhoto(uri);
    } catch (error) {
      Alert.alert(GROUP_PHOTO_WORDS.failed, friendlyError(error));
    }
  }

  // Tap the round picture: choose one – or, when there is one, choose another or take it away.
  function photoMenu() {
    if (saving) return;
    if (!hasPhoto) {
      void choosePhoto();
      return;
    }
    showOptions({
      options: [
        { label: GROUP_PHOTO_WORDS.change, onPress: () => void choosePhoto() },
        // Remove always means no picture: a saved one is taken off when you tap Save (a picture only chosen here is
        // just dropped).
        { label: GROUP_PHOTO_WORDS.remove, onPress: () => setPhoto(savedPhoto ? 'remove' : null) },
      ],
    });
  }

  async function save() {
    if (!canSave || saving) return;
    const notAllowed = checkClean(name, 'content');
    if (notAllowed) {
      Alert.alert('Pick another name', notAllowed);
      return;
    }
    setSaving(true);
    try {
      if (groupId) {
        const renamed = name.trim() !== oldName;
        if (renamed) await renameGroup(groupId, name);
        await addToGroup(groupId, [...picked]);
        if (photoChanged) {
          try {
            await saveGroupPhoto(userId, groupId, photo === 'remove' ? null : photo);
          } catch (error) {
            // The name and the new people are saved: only the picture is left to try again, on this form.
            setOldName(name.trim());
            setInGroup((current) => new Set([...current, ...picked]));
            setPicked(new Set());
            Alert.alert(GROUP_PHOTO_WORDS.failed, friendlyError(error));
            setSaving(false);
            return;
          }
        }
        showToast(
          picked.size > 0
            ? 'Added to the group 👯'
            : renamed
              ? 'Group renamed ✏️'
              : photo === 'remove'
                ? GROUP_PHOTO_WORDS.removed
                : GROUP_PHOTO_WORDS.changed,
        );
        router.back();
      } else {
        const id = await createGroup(name, [...picked]);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        // 📷 The picture, now that the group exists. If it doesn't save, the group is still made: a message says so.
        if (photo && photo !== 'remove') {
          try {
            await saveGroupPhoto(userId, id, photo);
          } catch (error) {
            console.warn('Could not save the group photo', error);
            showToast(GROUP_PHOTO_WORDS.notSaved);
          }
        }
        // Straight into the new group's chat. `replace` takes this form away, so Back goes to where you started
        // (the Chat list, or Settings → Group Peek), never back to the form. Drops and members are one tap away
        // (tap the group's name at the top of the chat).
        router.replace(`/groups/chat/${id}`);
      }
    } catch (error) {
      Alert.alert(editing ? 'Could not save' : 'Could not make the group', friendlyError(error));
      setSaving(false);
    }
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title={editing ? 'Edit group' : 'New group'} />
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        {friends === null ? (
          <ActivityIndicator style={styles.loading} color={colors.accent} />
        ) : (
          <FlatList
            data={choices}
            keyExtractor={(friend) => friend.id}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListHeaderComponent={
              <View style={styles.header}>
                <GroupPhotoButton
                  name={name}
                  photoPath={photo === 'remove' ? null : savedPhoto}
                  localUri={shownPhoto}
                  caption={hasPhoto ? 'Change photo' : 'Add a group photo'}
                  label={hasPhoto ? 'Change the group photo' : 'Add a group photo'}
                  onPress={photoMenu}
                  disabled={saving}
                />
                <TextField
                  label="Group name"
                  value={name}
                  onChangeText={setName}
                  placeholder="Besties 💕"
                  maxLength={40}
                  returnKeyType="done"
                />
                <Text style={styles.sectionTitle}>
                  {editing ? 'Add friends' : 'Pick friends'}
                  {picked.size > 0 ? ` · ${picked.size} picked` : ''}
                </Text>
              </View>
            }
            ListEmptyComponent={
              friends.length === 0 ? (
                <EmptyState emoji="🫂" title="No friends yet" message="Add some friends first, then make a group together!">
                  <Button title="Invite friends" icon="paper-plane" onPress={() => inviteFriends(profile?.username)} />
                </EmptyState>
              ) : (
                <Text style={styles.allIn}>All your friends are already in this group 🎉</Text>
              )
            }
            renderItem={({ item }) => {
              const on = picked.has(item.id);
              return (
                <Pressable
                  style={[styles.row, on && styles.rowOn]}
                  onPress={() => toggle(item)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}>
                  <Avatar path={item.avatar_path} name={item.display_name || item.username} size={44} />
                  <View style={styles.names}>
                    <Text style={styles.name} numberOfLines={1}>
                      {item.display_name || item.username}
                    </Text>
                    <Text style={styles.username} numberOfLines={1}>
                      @{item.username}
                    </Text>
                  </View>
                  <View style={[styles.check, on && styles.checkOn]}>
                    {on ? <Ionicons name="checkmark" size={18} color={colors.white} /> : null}
                  </View>
                </Pressable>
              );
            }}
          />
        )}
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.md }]}>
          <Button
            title={
              editing
                ? picked.size > 0
                  ? `Add ${picked.size} to the group`
                  : 'Save'
                : picked.size > 0
                  ? `Make group with ${picked.size} ${picked.size === 1 ? 'friend' : 'friends'}`
                  : 'Pick some friends'
            }
            icon="people"
            loading={saving}
            disabled={!canSave}
            onPress={save}
          />
        </View>
      </KeyboardAvoidingView>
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
  content: {
    padding: space.lg,
    gap: space.sm,
    flexGrow: 1,
  },
  header: {
    gap: space.lg,
    marginBottom: space.xs,
  },
  sectionTitle: {
    ...font.label,
    textTransform: 'uppercase',
  },
  allIn: {
    ...font.small,
    textAlign: 'center',
    marginTop: space.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  rowOn: {
    borderColor: colors.pink,
  },
  names: {
    flex: 1,
  },
  name: {
    ...font.body,
    fontWeight: '800',
  },
  username: {
    ...font.small,
  },
  check: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: {
    backgroundColor: colors.pink,
    borderColor: colors.pink,
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    backgroundColor: colors.bg,
  },
});
