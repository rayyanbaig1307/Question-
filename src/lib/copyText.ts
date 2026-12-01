import { requireOptionalNativeModule } from 'expo';
import { Share } from 'react-native';

// ---------------------------------------------------------------------------
// Copying a message's words (the owner, 1 Dec 2026: "users can copy messages and paste them in other places").
// Only in 1-on-1 chats and group chats: hold a message → Copy.
//
// Copying straight to the phone's clipboard is a native part of the app (expo-clipboard). App builds made before
// it was added don't have it – there, Copy opens the phone's own share sheet, which has "Copy" in it (one tap more).
// With the next app build it copies in one tap.
// ---------------------------------------------------------------------------

type ClipboardModule = { setStringAsync: (text: string) => Promise<boolean> };
const Clipboard: ClipboardModule | null = requireOptionalNativeModule('ExpoClipboard')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('expo-clipboard')
  : null;

// This app build can copy in one tap (otherwise the share sheet opens).
export const CAN_COPY_IN_ONE_TAP = Clipboard !== null;

// The words of a message that can be copied: what someone typed (a text, or a dare's words). Nothing for a peek,
// a photo, a sticker, a voice note or a reaction.
export function copyableText(message: { kind: string; body?: string | null }): string | null {
  if (message.kind !== 'text' && message.kind !== 'dare') return null;
  const words = message.body?.trim() ?? '';
  return words === '' ? null : (message.body as string);
}

// Copies the words. 'copied': they're on the clipboard. 'shared': the phone's share sheet was shown (it has "Copy").
// 'nothing': it couldn't be done, or the sheet was closed.
export async function copyText(text: string): Promise<'copied' | 'shared' | 'nothing'> {
  if (Clipboard) {
    try {
      if (await Clipboard.setStringAsync(text)) return 'copied';
    } catch {
      // Falls through to the share sheet.
    }
  }
  try {
    const result = await Share.share({ message: text });
    return result.action === Share.dismissedAction ? 'nothing' : 'shared';
  } catch {
    return 'nothing';
  }
}
