import { Linking, Platform } from 'react-native';

import { copyText } from './copyText';
import { inviteFriends, inviteMessage } from './invite';

// ---------------------------------------------------------------------------
// The round buttons under your invite card: Copy link, Instagram, WhatsApp, Snapchat, Messages.
//
// Every button sends the same words as "Invite friends" everywhere else: your username, then the App
// Store link as the last line (inviteMessage in lib/invite.ts). Nothing else is ever sent.
//
// * Copy link – puts the words on the phone's clipboard.
// * Messages and WhatsApp – open that app with the words already typed in.
// * Instagram and Snapchat – those apps can't be opened with words typed in. So the words are copied,
//   the screen says "Copied. Paste it in Instagram.", and then the app opens.
// If the app isn't on the phone, the phone's normal share sheet opens instead.
//
// Each function says what happened, and none of them ever throws.
// ---------------------------------------------------------------------------

export type InviteOutcome =
  // The words are on the clipboard.
  | 'copied'
  // The other app opened.
  | 'opened'
  // The phone's share sheet was shown instead.
  | 'shared'
  // Nothing happened (copying isn't possible on this phone and the share sheet was closed).
  | 'nothing';

// How long "Copied. Paste it in Instagram." stays on screen before the other app opens over it.
export const READ_TOAST_MS = 700;

const wordsFor = (username?: string | null) => inviteMessage(username);

// Opens a link in another app. false = that app isn't on this phone (or the phone said no).
async function open(link: string): Promise<boolean> {
  try {
    await Linking.openURL(link);
    return true;
  } catch {
    return false;
  }
}

// The app didn't open: the phone's share sheet, with the same words.
async function shareInstead(username?: string | null): Promise<InviteOutcome> {
  try {
    await inviteFriends(username);
  } catch {
    // inviteFriends doesn't throw; this is only here so a button can never crash the screen.
  }
  return 'shared';
}

// Copy link: your invite words go on the clipboard.
export async function copyInviteLink(username?: string | null): Promise<InviteOutcome> {
  try {
    return await copyText(wordsFor(username));
  } catch {
    return 'nothing';
  }
}

// The link that opens Messages with the words typed in. iPhones want "&body=", other phones "?body=".
export function messagesLink(words: string, os: string = Platform.OS): string {
  return `sms:${os === 'ios' ? '&' : '?'}body=${encodeURIComponent(words)}`;
}

// Messages: opens a new text message with the invite words in it (you pick who gets it).
export async function inviteByMessages(username?: string | null): Promise<InviteOutcome> {
  return (await open(messagesLink(wordsFor(username)))) ? 'opened' : shareInstead(username);
}

// The link that opens WhatsApp with the words typed in.
export function whatsAppLink(words: string): string {
  return `whatsapp://send?text=${encodeURIComponent(words)}`;
}

// WhatsApp: opens WhatsApp with the invite words in it (you pick who gets it).
export async function inviteByWhatsApp(username?: string | null): Promise<InviteOutcome> {
  return (await open(whatsAppLink(wordsFor(username)))) ? 'opened' : shareInstead(username);
}

// Copies the words first, tells the screen (`onCopied` – it shows "Copied. Paste it in …"), gives you a
// moment to read that, then opens the app.
async function copyThenOpen(appLink: string, username: string | null | undefined, onCopied?: () => void): Promise<InviteOutcome> {
  const copied = await copyInviteLink(username);
  // This phone can't copy in one tap: copyText already showed the share sheet (or it was closed).
  if (copied !== 'copied') return copied;
  try {
    onCopied?.();
  } catch {
    // A problem showing the note must not stop the app from opening.
  }
  await new Promise<void>((resolve) => setTimeout(resolve, READ_TOAST_MS));
  return (await open(appLink)) ? 'opened' : shareInstead(username);
}

// Instagram: copy the invite words, then open Instagram so you can paste them in a message or your story.
export function inviteByInstagram(username?: string | null, onCopied?: () => void): Promise<InviteOutcome> {
  return copyThenOpen('instagram://', username, onCopied);
}

// Snapchat: copy the invite words, then open Snapchat so you can paste them in a chat.
export function inviteBySnapchat(username?: string | null, onCopied?: () => void): Promise<InviteOutcome> {
  return copyThenOpen('snapchat://', username, onCopied);
}
