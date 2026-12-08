import { Alert } from 'react-native';

import { useOverlays, type SheetOption } from '@/components/Overlays';
import { useMe } from './auth';
import { friendlyError } from './errors';
import { keepPost, unkeepPost } from './keeps';

// 📦 The "Save to Keeps" / "Remove from Keeps" line in a post's ⋯ menu (Home and the full-screen post).
// `kept`: already in your Keeps (only the full-screen post knows; Home always offers to save – saving twice is fine).
// `onChange` hears the new answer once the server has it.
export function useKeepPost() {
  const { userId } = useMe();
  const { showToast } = useOverlays();

  return function keepOption(postId: string, kept = false, onChange?: (kept: boolean) => void): SheetOption {
    if (kept) {
      return {
        label: '📦 Remove from Keeps',
        onPress: async () => {
          try {
            await unkeepPost(userId, postId);
            onChange?.(false);
            showToast('Removed from your Keeps');
          } catch (error) {
            Alert.alert('Could not remove it', friendlyError(error));
          }
        },
      };
    }
    return {
      label: '📦 Save to Keeps',
      onPress: async () => {
        try {
          await keepPost(userId, postId);
          onChange?.(true);
          showToast('Saved to your Keeps 📦');
        } catch (error) {
          Alert.alert('Could not save it', friendlyError(error));
        }
      },
    };
  };
}
