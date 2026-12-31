import { checkCommunityText } from './communities';
import { serverFailure } from './errors';
import { FIRST_LOOK, lookFrom, TITLE_MAX, type JournalLook } from './journalLooks';
import { PHOTO_WIDTH, resizePhoto, uploadJournalPhoto } from './media';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Journals 📓 (the owner, 28 Dec 2026): a little book on your profile. You can post in it (a short post in a little
// window), write straight on the page, or tape a photo in – and pick who sees each one.
// The server keeps the rules (supabase/migrations/20270303000000_journals.sql).
// ---------------------------------------------------------------------------

export type JournalKind = 'tweet' | 'note' | 'photo';
export type JournalAudience = 'me' | 'friends' | 'everyone';

export type JournalEntry = {
  id: string;
  user_id: string;
  kind: JournalKind;
  body: string;
  // A few handwritten words under a post (posts only).
  caption: string;
  photo_path: string | null;
  audience: JournalAudience;
  hidden: boolean;
  created_at: string;
};

// The most letters each kind can have (the server has the same numbers).
export const JOURNAL_MAX: Record<JournalKind, number> = { tweet: 280, note: 600, photo: 140 };
// The few words under a post.
export const CAPTION_MAX = 140;

export const JOURNAL_AUDIENCES: { key: JournalAudience; label: string; icon: 'lock-closed-outline' | 'people-outline' | 'earth-outline' }[] = [
  { key: 'friends', label: 'Friends', icon: 'people-outline' },
  { key: 'everyone', label: 'Everyone', icon: 'earth-outline' },
  { key: 'me', label: 'Only me', icon: 'lock-closed-outline' },
];

const FIELDS = 'id, user_id, kind, body, caption, photo_path, audience, hidden, created_at';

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

// Change a thing's words and who sees it. `caption` = the few words under a post (left alone for a note or photo).
export async function editJournalEntry(
  me: string,
  entry: string,
  change: { body: string; caption?: string; audience: JournalAudience },
): Promise<void> {
  const { error, status } = await supabase.rpc('edit_journal_entry', {
    entry,
    body: change.body.trim(),
    caption: (change.caption ?? '').trim(),
    audience: change.audience,
    expected_user_id: me,
  });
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

// ---- Comments on a page 💬 ----

export type JournalComment = {
  id: string;
  user_id: string;
  username: string;
  display_name: string | null;
  avatar_path: string | null;
  body: string;
  created_at: string;
};

export const COMMENT_MAX = 300;

// The comments on one page, oldest first. null = this server has no journal comments yet (the part is hidden).
export async function fetchJournalComments(entry: string): Promise<JournalComment[] | null> {
  const { data, error, status } = await supabase.rpc('journal_comments_of', { entry });
  if (error) {
    if (NOT_HERE.has(error.code ?? '')) return null;
    throw serverFailure(error, status);
  }
  return (data ?? []) as JournalComment[];
}

export async function addJournalComment(me: string, entry: string, body: string): Promise<string> {
  const { data, error, status } = await supabase.rpc('add_journal_comment', { entry, body: body.trim(), expected_user_id: me });
  if (error) throw serverFailure(error, status);
  return data as string;
}

// Your own comment, or any comment on your own page.
export async function deleteJournalComment(me: string, comment: string): Promise<void> {
  const { error, status } = await supabase.rpc('delete_journal_comment', { comment, expected_user_id: me });
  if (error) throw serverFailure(error, status);
}

export async function reportJournalComment(me: string, comment: string, reason: string): Promise<void> {
  const { error, status } = await supabase.rpc('report_journal_comment', { comment, reason, expected_user_id: me });
  if (error) throw serverFailure(error, status);
}

// ---- Hearts ♡ and how many comments ----

export type JournalMark = { likes: number; liked: boolean; comments: number };

// For each page of someone's journal you can see. null = this server has no hearts yet (they stay hidden).
export async function fetchJournalMarks(person: string): Promise<Record<string, JournalMark> | null> {
  const { data, error, status } = await supabase.rpc('journal_marks', { person });
  if (error) {
    if (NOT_HERE.has(error.code ?? '')) return null;
    throw serverFailure(error, status);
  }
  const marks: Record<string, JournalMark> = {};
  for (const row of (data ?? []) as { entry_id: string; likes: number; liked: boolean; comments: number }[]) {
    marks[row.entry_id] = { likes: row.likes, liked: row.liked, comments: row.comments };
  }
  return marks;
}

export async function setJournalLike(me: string, entry: string, liked: boolean): Promise<void> {
  const { error, status } = await supabase.rpc('set_journal_like', { entry, liked, expected_user_id: me });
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

// ---- How the book looks: the cover, the handwriting and the name on the cover ----

// Someone's look. `picked: false` = they haven't chosen yet (a new journal: plum leather) – on your own journal
// that is when the welcome card shows. Someone who blocked you reads as not picked.
export async function fetchJournalLook(person: string): Promise<{ look: JournalLook; picked: boolean }> {
  const { data, error, status } = await supabase.from('journal_looks').select('cover, hand, title').eq('user_id', person).maybeSingle();
  if (error) {
    if (NOT_HERE.has(error.code ?? '')) return { look: FIRST_LOOK, picked: false };
    throw serverFailure(error, status);
  }
  return { look: lookFrom(data), picked: !!data };
}

// What's wrong with this name for the cover, or null. Everyone who opens the book sees it.
export function journalTitleProblem(title: string): string | null {
  if (title.trim().length > TITLE_MAX) return 'That name is too long – make it a bit shorter.';
  return checkCommunityText(title);
}

// Save your own look. Only ever changes yours (the server checks who you are).
export async function saveJournalLook(me: string, look: JournalLook): Promise<void> {
  const { error, status } = await supabase.rpc('set_journal_look', {
    cover: look.cover,
    hand: look.hand,
    title: look.title.trim(),
    expected_user_id: me,
  });
  if (error) throw serverFailure(error, status);
}
