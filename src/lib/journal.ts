import { checkCommunityText } from './communities';
import { serverFailure } from './errors';
import { PHOTO_WIDTH, resizePhoto, uploadJournalPhoto } from './media';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Journals 📓 (the owner, 28 Dec 2026): a little book on your profile. You can post in it (a short post in a little
// window), write straight on the page, or tape a photo in – and pick who sees each one.
// The server keeps the rules (supabase/migrations/20270227000000_journals.sql).
// ---------------------------------------------------------------------------

export type JournalKind = 'tweet' | 'note' | 'photo';
export type JournalAudience = 'me' | 'friends' | 'everyone';

export type JournalEntry = {
  id: string;
  user_id: string;
  kind: JournalKind;
  body: string;
  photo_path: string | null;
  audience: JournalAudience;
  hidden: boolean;
  created_at: string;
};

// The most letters each kind can have (the server has the same numbers).
export const JOURNAL_MAX: Record<JournalKind, number> = { tweet: 280, note: 600, photo: 140 };

export const JOURNAL_AUDIENCES: { key: JournalAudience; label: string; icon: 'lock-closed-outline' | 'people-outline' | 'earth-outline' }[] = [
  { key: 'friends', label: 'Friends', icon: 'people-outline' },
  { key: 'everyone', label: 'Everyone', icon: 'earth-outline' },
  { key: 'me', label: 'Only me', icon: 'lock-closed-outline' },
];

const FIELDS = 'id, user_id, kind, body, photo_path, audience, hidden, created_at';

// A server that doesn't have journals yet (the database change isn't there).
const NOT_HERE = new Set(['PGRST202', 'PGRST205', '42883', '42P01']);

// Someone's journal, oldest first – only what they shared with you. null = this server has no journals yet.
export async function fetchJournal(person: string): Promise<JournalEntry[] | null> {
  const { data, error, status } = await supabase
    .from('journal_entries')
    .select(FIELDS)
    .eq('user_id', person)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) {
    if (NOT_HERE.has(error.code ?? '')) return null;
    throw serverFailure(error, status);
  }
  return ((data ?? []) as JournalEntry[]).reverse();
}

// How many things in it you can see (for the little book on a profile). null = no journals on this server.
export async function countJournal(person: string): Promise<number | null> {
  const { count, error, status } = await supabase
    .from('journal_entries')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', person);
  if (error || count === null) {
    // Asking only for the number sends no error words back, so "not found" is also told by its 404.
    if (!error || NOT_HERE.has(error.code ?? '') || status === 404) return null;
    throw serverFailure(error, status);
  }
  return count;
}

export async function fetchJournalEntry(id: string): Promise<JournalEntry | null> {
  const { data, error, status } = await supabase.from('journal_entries').select(FIELDS).eq('id', id).maybeSingle();
  if (error) throw serverFailure(error, status);
  return (data as JournalEntry | null) ?? null;
}

// Links to show photos, good for an hour. Photos you may not see are simply left out.
export async function journalPhotoLinks(paths: string[]): Promise<Record<string, string>> {
  const links: Record<string, string> = {};
  for (let i = 0; i < paths.length; i += 100) {
    const { data } = await supabase.storage.from('journal').createSignedUrls(paths.slice(i, i + 100), 60 * 60);
    for (const item of data ?? []) if (item.path && item.signedUrl) links[item.path] = item.signedUrl;
  }
  return links;
}

// What's wrong with these words, or null. Pages for everyone can't have links or phone numbers.
export function journalProblem(text: string, audience: JournalAudience): string | null {
  return audience === 'everyone' ? checkCommunityText(text) : null;
}

export async function addToJournal(
  me: string,
  entry: { kind: JournalKind; body: string; audience: JournalAudience; localPhoto?: string | null },
): Promise<string> {
  const photo = entry.localPhoto ? await uploadJournalPhoto(me, await resizePhoto(entry.localPhoto, PHOTO_WIDTH)) : null;
  const { data, error, status } = await supabase.rpc('add_journal_entry', {
    kind: entry.kind,
    body: entry.body.trim(),
    photo,
    audience: entry.audience,
    expected_user_id: me,
  });
  if (error) {
    // The words weren't taken, so nothing uses the photo.
    if (photo) await removePhoto(photo);
    throw serverFailure(error, status);
  }
  return data as string;
}

export async function editJournalEntry(me: string, entry: string, body: string, audience: JournalAudience): Promise<void> {
  const { error, status } = await supabase.rpc('edit_journal_entry', { entry, body: body.trim(), audience, expected_user_id: me });
  if (error) throw serverFailure(error, status);
}

export async function deleteJournalEntry(me: string, entry: JournalEntry): Promise<void> {
  const { error, status } = await supabase.rpc('delete_journal_entry', { entry: entry.id, expected_user_id: me });
  if (error) throw serverFailure(error, status);
  if (entry.photo_path) await removePhoto(entry.photo_path);
}

export async function reportJournalEntry(me: string, entry: string, reason: string): Promise<void> {
  const { error, status } = await supabase.rpc('report_journal_entry', { entry, reason, expected_user_id: me });
  if (error) throw serverFailure(error, status);
}

// Best effort: a file that stays behind is only for you, and goes when you delete your account.
async function removePhoto(path: string): Promise<void> {
  try {
    await supabase.storage.from('journal').remove([path]);
  } catch {
    // fine
  }
}

// Which things go on which page. Two on a page; a long note, or a post with a photo, gets a page of its own.
export function journalPages(entries: JournalEntry[]): JournalEntry[][] {
  const pages: JournalEntry[][] = [];
  let open: JournalEntry[] | null = null;
  for (const entry of entries) {
    if (needsWholePage(entry)) {
      pages.push([entry]);
      open = null;
    } else if (open) {
      open.push(entry);
      open = null;
    } else {
      open = [entry];
      pages.push(open);
    }
  }
  return pages;
}

export function needsWholePage(entry: JournalEntry): boolean {
  if (entry.kind === 'tweet') return !!entry.photo_path || entry.body.length > 180;
  return entry.kind === 'note' && (entry.body.length > 130 || entry.body.split('\n').length > 5);
}
