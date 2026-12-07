import * as ImagePicker from 'expo-image-picker';
import { Alert } from 'react-native';

import { videoTooBig, type Capture } from './media';
import { sortPicked } from './pickedMedia';
import { PLUS_VIDEO_SECONDS } from './videoLimits';

// Opens the phone's Photos to pick more photos and videos for a post with several (up to `room` of them).
// Gives what can be used, and how many videos can't (too long or too big). null = nothing picked.
export async function pickMoreForPost(room: number, plus: boolean): Promise<{ ready: Capture[]; leftOut: number } | null> {
  if (room <= 0) return null;
  let result: ImagePicker.ImagePickerResult;
  try {
    result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      quality: 0.9,
      // The picker allows the Peekaboo+ length; a longer-than-free video is left out (and said so).
      videoMaxDuration: PLUS_VIDEO_SECONDS,
      // A video from Photos is made smaller before it's sent (an iPhone does this itself).
      videoExportPreset: ImagePicker.VideoExportPreset?.H264_960x540,
      allowsEditing: false,
      // The numbers on the pictures show the order they'll be in the post.
      allowsMultipleSelection: true,
      selectionLimit: room,
      orderedSelection: true,
    });
  } catch {
    Alert.alert("Couldn't get that ready", 'Please try again, or pick another one.');
    return null;
  }
  if (result.canceled) return null;
  return sortPicked(result.assets.slice(0, room), plus, videoTooBig);
}
