import * as ImagePicker from 'expo-image-picker';
import { Alert } from 'react-native';

import { friendlyError } from './errors';
import { setGroupPhoto } from './groupChat';

// ---------------------------------------------------------------------------
// A group's own picture 📷 (the owner, 8 Dec 2026: "give the ability for group chats to have their own profile
// pictures"). It already existed, but only inside the group chat's ••• menu, so nobody found it. Now it is also:
// * on the Chat tab: hold a group's tile → "📷 Change group photo" (and "Remove group photo" when it has one),
// * when you make a group: a round "Add a group photo" button at the top (groups/new.tsx), also when you edit one,
// * on the group's info screen: tap the group's picture.
// The words and the square picker are the same as in the group chat.
//
// Who may change it: the server (public.set_group_photo in supabase/migrations/20261212000000_chat_extras.sql) lets
// ANY member of the group change or remove the picture – not only the person who made the group. You only ever see
// groups you are in, so everyone who sees these options is allowed to use them.
// ---------------------------------------------------------------------------

export const GROUP_PHOTO_WORDS = {
  change: '📷 Change group photo',
  remove: 'Remove group photo',
  changed: 'New group photo 📷',
  removed: 'Group photo removed',
  removeAsk: 'Remove group photo?',
  removeAskWhy: 'Everyone in the group will stop seeing it.',
  failed: 'Could not change the photo',
  // Making a group worked, but its picture didn't save.
  notSaved: "Your group is made, but its photo didn't save. Hold the group on Chat to try again.",
} as const;

// Choose a picture from Photos, cropped to a square (like the group chat). null: you changed your mind.
export async function pickGroupPhoto(): Promise<string | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.9,
  });
  if (result.canceled || !result.assets?.[0]) return null;
  return result.assets[0].uri;
}

// Save a picture chosen on this phone as the group's picture (null takes it away). Throws when it didn't save.
export function saveGroupPhoto(me: string, groupId: string, localUri: string | null): Promise<void> {
  return setGroupPhoto(me, groupId, localUri);
}

type Handlers = {
  showToast: (message: string) => void;
  // Called once the picture really changed (to load the group again).
  onChanged?: () => void;
  // false once the screen is gone (or you logged out): then nothing more happens and nothing is said.
  stillHere?: () => boolean;
};

// Choose a new picture for the group (or, with `remove`, take it away), then say so. A problem shows a popup with
// the reason. true = the picture changed.
export async function changeGroupPhoto(me: string, groupId: string, handlers: Handlers & { remove?: boolean }): Promise<boolean> {
  const stillHere = handlers.stillHere ?? (() => true);
  try {
    if (handlers.remove) {
      await setGroupPhoto(me, groupId, null);
    } else {
      const uri = await pickGroupPhoto();
      if (!uri || !stillHere()) return false;
      await setGroupPhoto(me, groupId, uri);
    }
  } catch (error) {
    if (stillHere()) Alert.alert(GROUP_PHOTO_WORDS.failed, friendlyError(error));
    return false;
  }
  if (!stillHere()) return true;
  handlers.showToast(handlers.remove ? GROUP_PHOTO_WORDS.removed : GROUP_PHOTO_WORDS.changed);
  handlers.onChanged?.();
  return true;
}

// The menu lines for a group's picture: "📷 Change group photo", and "Remove group photo" when it has one.
export function groupPhotoOptions(
  me: string,
  group: { id: string; photo_path?: string | null },
  handlers: Handlers,
): { label: string; onPress: () => void; destructive?: boolean }[] {
  return [
    { label: GROUP_PHOTO_WORDS.change, onPress: () => void changeGroupPhoto(me, group.id, handlers) },
    ...(group.photo_path
      ? [{
          label: GROUP_PHOTO_WORDS.remove,
          destructive: true,
          // It goes for everyone in the group, so ask first.
          onPress: () =>
            Alert.alert(GROUP_PHOTO_WORDS.removeAsk, GROUP_PHOTO_WORDS.removeAskWhy, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Remove', style: 'destructive', onPress: () => void changeGroupPhoto(me, group.id, { ...handlers, remove: true }) },
            ]),
        }]
      : []),
  ];
}
