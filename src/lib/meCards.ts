import AsyncStorage from '@react-native-async-storage/async-storage';

// ---------------------------------------------------------------------------
// Small tip cards on the Me tab that you can close with ✕ (the new look, 7 Dec 2026).
//
// Today there is one: "Add your Snap and Insta so friends can find you". Closing it hides it on THIS phone
// only. Nothing is sent to the server. It is kept per account (peekaboo-me-card-hidden:<card>:<you>), so a
// second account on the same phone still sees its own card.
// Any problem with the phone's memory is ignored: the worst that happens is that the card shows up again.
// ---------------------------------------------------------------------------

// The cards that can be closed. A new card gets its own name here.
export type MeCard = 'socials';

const key = (me: string, card: MeCard) => `peekaboo-me-card-hidden:${card}:${me}`;

// Did you close this card on this phone? (No when the phone's memory can't be read.)
export async function meCardHidden(me: string, card: MeCard): Promise<boolean> {
  if (!me) return false;
  try {
    return (await AsyncStorage.getItem(key(me, card))) === '1';
  } catch {
    return false;
  }
}

// You closed this card: it stays closed on this phone, for this account.
export async function hideMeCard(me: string, card: MeCard): Promise<void> {
  if (!me) return;
  try {
    await AsyncStorage.setItem(key(me, card), '1');
  } catch {
    // Not saved: the card simply shows up again next time.
  }
}
