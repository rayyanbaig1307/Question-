import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { Alert, Platform } from 'react-native';

import { IconButton } from '@/components/IconButton';
import { videoTooBig } from '@/lib/media';
import { sendLater } from '@/lib/outbox';
import { leftOutWords, pickedWords, PICK_AT_ONCE, sortPicked } from '@/lib/pickedMedia';
import { checkPickedVideo, FREE_VIDEO_SECONDS, maxVideoSeconds, PLUS_VIDEO_SECONDS, TOO_BIG_VIDEO } from '@/lib/videoLimits';
import { colors } from '@/theme';

// 🖼️ The camera roll button next to the message box in a 1-on-1 chat (the owner, 30 Nov: "put it right beside the
// chat bar"). It opens the phone's Photos; what you pick goes to this chat as normal photos (they stay in the chat –
// they're not view-once peeks).
// - One picked: it opens in the editor first (add words or stickers), and Send puts it in the chat.
// - Two or more (up to 10): you're asked once, then they all go, in the order you picked them.
export function RollButton({ me, friendId, plus }: { me: string; friendId: string; plus: boolean }) {
  async function pick() {
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.9,
        // The picker allows the Peekaboo+ length; a longer-than-free video is checked just below.
        videoMaxDuration: PLUS_VIDEO_SECONDS,
        // A video from Photos is made smaller before it's sent (an iPhone does this itself).
        videoExportPreset: ImagePicker.VideoExportPreset?.H264_960x540,
        allowsEditing: false,
        // The numbers on the pictures show the order they'll be sent in.
        allowsMultipleSelection: true,
        selectionLimit: PICK_AT_ONCE,
        orderedSelection: true,
      });
    } catch {
      Alert.alert("Couldn't get that ready", 'Please try again, or pick another one.');
      return;
    }
    if (result.canceled) return;

    if (result.assets.length > 1) {
      const { ready, leftOut } = sortPicked(result.assets, plus, videoTooBig);
      const left = leftOutWords(leftOut, plus);
      if (ready.length === 0) {
        Alert.alert('Could not send', left);
        return;
      }
      const send = () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        // Each one waits for the one before it, so they arrive in the order you picked them.
        let after: string | undefined;
        for (const capture of ready) after = sendLater(me, `friend:${friendId}`, { kind: 'chatPhoto', friendId }, { capture, after });
      };
      // On the web a question box can't be shown, so they go straight away.
      if (Platform.OS === 'web') {
        send();
        return;
      }
      Alert.alert(`Send ${pickedWords(ready)}?`, `They go to this chat and stay there.${left ? `\n\n${left}` : ''}`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Send', onPress: send },
      ]);
      return;
    }

    const asset = result.assets[0];
    if (!asset) return;
    if (asset.type === 'video') {
      // Peekaboo videos are short and small, so uploads stay quick.
      const check = checkPickedVideo(asset.duration, asset.fileSize, plus);
      if (check === 'too-long') {
        Alert.alert('Too long', `Pick a video of ${maxVideoSeconds(plus)} seconds or less.`);
        return;
      }
      if (check === 'needs-plus') {
        Alert.alert(
          'Videos up to 60 s come with Peekaboo+ ⭐',
          `Without Peekaboo+, videos can be up to ${FREE_VIDEO_SECONDS} seconds. Pick a shorter one, or get Peekaboo+.`,
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'See Peekaboo+ ⭐', onPress: () => router.push('/plus') },
          ],
        );
        return;
      }
      if (check === 'too-big') {
        Alert.alert('Too big', TOO_BIG_VIDEO);
        return;
      }
    }
    // The editor knows it came from the camera roll (roll=1): Send puts it in this chat as a normal photo.
    router.push({
      pathname: '/editor',
      params: { uri: asset.uri, fit: asset.type === 'video' ? 'cover' : 'contain', ...(asset.type === 'video' ? { video: '1' } : {}), roll: '1', to: friendId },
    });
  }

  return <IconButton icon="images-outline" label="Send photos from your camera roll" background={colors.card} onPress={() => void pick()} />;
}
