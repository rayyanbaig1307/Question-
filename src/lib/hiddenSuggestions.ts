import AsyncStorage from '@react-native-async-storage/async-storage';

// ---------------------------------------------------------------------------
// The ✕ next to a person under "Quick Add" (was "People you may know"; the Friends tab, 7 Dec 2026).
//
// Tapping it hides that person from your suggestions on THIS phone only. Nothing is sent to the server and the
// person is never told. They can still be found by searching their username, and they can still add you.
// The list is kept per account (peekaboo-hidden-suggestions:<you>), so a second account on the same phone has
// its own. It is a plain list of ids, the newest last, and only the newest 200 are kept.
// Any problem with the phone's memory is ignored: the worst that happens is that the person shows up again.
// ---------------------------------------------------------------------------

export const HIDDEN_SUGGESTIONS_MAX = 200;

const key = (me: string) => `peekaboo-hidden-suggestions:${me}`;

// The saved list, oldest first. Anything that isn't a list of ids counts as empty.
async function readList(me: string): Promise<string[]> {
  try {
    const saved = await AsyncStorage.getItem(key(me));
    const list = saved ? (JSON.parse(saved) as unknown) : null;
    if (!Array.isArray(list)) return [];
    return list.filter((id): id is string => typeof id === 'string' && id !== '');
  } catch {
    return [];
  }
}

// The people you hid on this phone.
export async function hiddenSuggestionIds(me: string): Promise<Set<string>> {
  if (!me) return new Set();
  return new Set(await readList(me));
}

// Saves happen one after the other, so two quick taps on ✕ can't overwrite each other.
let saving: Promise<void> = Promise.resolve();

// Hides one person from your suggestions on this phone.
export function hideSuggestion(me: string, id: string): Promise<void> {
  if (!me || !id) return Promise.resolve();
  saving = saving.then(async () => {
    try {
      const list = (await readList(me)).filter((saved) => saved !== id);
      list.push(id);
      await AsyncStorage.setItem(key(me), JSON.stringify(list.slice(-HIDDEN_SUGGESTIONS_MAX)));
    } catch {
      // Not saved: they simply show up again next time.
    }
  });
  return saving;
}

// A list of suggested people (Quick Add) without the ones you hid on this phone. Every screen that shows suggestions
// uses it (the Friends tab, My friends, Add friends, the card on Home, Find your friends), so a person you hid
// stays hidden everywhere. `null` (this server has no suggestions) stays `null`.
export async function withoutHidden<T extends { person: { id: string } }>(me: string, list: T[] | null): Promise<T[] | null> {
  if (!list || list.length === 0) return list;
  const hidden = await hiddenSuggestionIds(me);
  return hidden.size === 0 ? list : list.filter((suggestion) => !hidden.has(suggestion.person.id));
}
