import AsyncStorage from '@react-native-async-storage/async-storage';

// ---------------------------------------------------------------------------
// 🎁 The small note on the Friends tab (the owner, 2 Jan 2027): the first time you open the Friends tab
// (where Quick Add is) it says "Invite 5 friends, get Peekaboo+ free". It is shown ONCE per account on this
// phone and never again – not the next time you open the app either.
// Only a mark is kept on the phone (peekaboo-invite-note:<you>); nothing is sent to the server.
// ---------------------------------------------------------------------------

const key = (me: string) => `peekaboo-invite-note:${me}`;

// Did this account already see the note on this phone? A phone memory that can't be read counts as "yes":
// better never than again and again.
export async function inviteNoteSeen(me: string): Promise<boolean> {
  if (!me) return true;
  try {
    return (await AsyncStorage.getItem(key(me))) !== null;
  } catch {
    return true;
  }
}

// Remembers that the note was shown. Says whether it could be saved – the note is only shown when it could,
// so it can never come back a second time.
export async function markInviteNoteSeen(me: string): Promise<boolean> {
  if (!me) return false;
  try {
    await AsyncStorage.setItem(key(me), '1');
    return true;
  } catch {
    return false;
  }
}
