import { requireOptionalNativeModule } from 'expo';
import { Share, TurboModuleRegistry } from 'react-native';

// ---------------------------------------------------------------------------
// Copying a message's words (the owner, 1 Dec 2026: "users can copy messages and paste them in other places").
// Only in 1-on-1 chats and group chats: hold a message → Copy. It goes straight onto the phone's clipboard in one
// tap ("Copied"), ready to paste in another chat or another app (the owner, 2 Dec: "it shouldn't be opening up the
// sidebar" – the share sheet).
//
// Two ways to reach the clipboard, both behind a guard:
// 1. expo-clipboard – only in app builds made after it was added.
// 2. The phone's own clipboard part that comes with React Native ("Clipboard") – inside EVERY app build, so this
//    works in the App Store app today without a new build.
// Only if neither is there (it shouldn't happen) does the phone's share sheet open, which has "Copy" in it.
// ---------------------------------------------------------------------------

type ExpoClipboard = { setStringAsync: (text: string) => Promise<boolean> };
const Clipboard: ExpoClipboard | null = requireOptionalNativeModule('ExpoClipboard')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('expo-clipboard')
  : null;

type BuiltInClipboard = { setString: (text: string) => void };
function builtInClipboard(): BuiltInClipboard | null {
  try {
    const found = TurboModuleRegistry.get('Clipboard') as unknown as BuiltInClipboard | null;
    return found && typeof found.setString === 'function' ? found : null;
  } catch {
    return null;
  }
}
const BuiltIn = builtInClipboard();

// This app build can copy in one tap (otherwise the share sheet opens).
export const CAN_COPY_IN_ONE_TAP = Clipboard !== null || BuiltIn !== null;

// The words of a message that can be copied: what someone typed (a text, or an old dare's words). Nothing for a peek,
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
      // Falls through to the phone's own clipboard.
    }
  }
  if (BuiltIn) {
    try {
      BuiltIn.setString(text);
      return 'copied';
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
