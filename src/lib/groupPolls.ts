import { checkClean } from './cleanWords';
import { serverFailure } from './errors';
import type { GroupMessage } from './groupChat';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Quick polls in group chats 📊 (supabase/migrations/20270107000000_group_polls.sql).
// Anyone in a group chat can make a poll: a short question and 2 to 4 short options. Everyone in the group taps an
// option to vote (tap another to move your vote, tap yours again to take it back) and sees the totals change live.
// Votes are anonymous: everyone sees the totals, only you see your own vote. The person who made it can close it.
//
// A poll is a normal group chat message (kind 'text'). Its text (body) is a readable version the server made for
// older app versions ("📊 Poll: …", the options, "Reopen or update Peekaboo to vote"), so those show it as a normal
// message. ("Reopen" first: App Store builds get polls over the air the next time they open, with nothing new to
// download from the App Store.)
// The poll itself is in the poll_… parts of the same row, and only the server writes them. The totals sit on the
// message, so they arrive through the group chat's own live updates – nothing extra to listen to.
// On a server without polls (or with them switched off) the 📊 button stays hidden and nothing shows as a poll.
// ---------------------------------------------------------------------------

// The server's rules (post_group_poll), so the sheet can say what's wrong before sending.
export const POLL_QUESTION_MAX = 120;
export const POLL_OPTION_MAX = 40;
export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 4;
// The server's limits (shown nowhere – the server says "Slow down" itself; kept here for the tests).
export const POLLS_PER_10_MIN = 5;
export const POLL_VOTE_CHANGES_PER_10_MIN = 30;

// The server has no polls (or the owner switched them off).
export const POLLS_OFF = "Polls aren't available right now – try again later.";

// A poll as the screen uses it. counts: the votes for each option, in the same order. closedAt: null while it's open.
export type GroupPoll = { question: string; options: string[]; counts: number[]; closedAt: string | null };

type PollParts = Partial<Pick<GroupMessage, 'kind' | 'poll_question' | 'poll_options' | 'poll_counts' | 'poll_closed_at'>>;

// The votes for each option, as numbers. The live updates send a list; an old-style text like "{2,1}" is read too.
// Anything else gives null.
export function pollCountsOf(value: unknown): number[] | null {
  if (Array.isArray(value)) return value.map((n) => Math.max(0, Number(n) || 0));
  if (typeof value === 'string' && /^\{[\d,\s]*\}$/.test(value)) {
    const inside = value.slice(1, -1).trim();
    return inside ? inside.split(',').map((n) => Math.max(0, Number(n) || 0)) : [];
  }
  return null;
}

// The poll in a group chat message, or null if it isn't one (or the server has no polls, so the parts are missing).
export function pollOf(m: PollParts | null | undefined): GroupPoll | null {
  if (!m || m.kind !== 'text') return null;
  const question = m.poll_question;
  const options = m.poll_options;
  if (typeof question !== 'string' || !question) return null;
  if (!Array.isArray(options) || options.length < POLL_MIN_OPTIONS || options.length > POLL_MAX_OPTIONS) return null;
  if (!options.every((option) => typeof option === 'string')) return null;
  const given = pollCountsOf(m.poll_counts);
  const counts = given && given.length === options.length ? given : options.map(() => 0);
  return { question, options, counts, closedAt: m.poll_closed_at ?? null };
}

export const isGroupPoll = (m: PollParts | null | undefined): boolean => pollOf(m) !== null;

// Spaces, tabs and new lines squeezed to one space, and trimmed off both ends – the same as the server does.
export function cleanPollText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// Why this poll can't be sent yet (in plain words), or null when it's fine. Empty options are left out.
// The server checks all of this again.
export function pollProblem(question: string, options: string[]): string | null {
  const ask = cleanPollText(question);
  if (!ask) return 'Write a question first.';
  if (ask.length > POLL_QUESTION_MAX) return 'Write a short question (up to 120 characters).';
  const filled = options.map(cleanPollText).filter((option) => option !== '');
  if (filled.length < POLL_MIN_OPTIONS) return 'Add at least 2 options.';
  if (filled.length > POLL_MAX_OPTIONS) return 'A poll needs 2 to 4 options.';
  if (filled.some((option) => option.length > POLL_OPTION_MAX)) return 'Fill in every option (up to 40 characters each).';
  if (new Set(filled.map((option) => option.toLowerCase())).size < filled.length) return 'Two options are the same – change one.';
  // Slurs aren't allowed (swearing is, the same as display names).
  const word = checkClean(ask, 'content') ?? filled.map((option) => checkClean(option, 'content')).find((problem) => problem !== null);
  return word ?? null;
}

// How many votes in all.
export function pollTotal(counts: number[]): number {
  return counts.reduce((sum, n) => sum + (Number(n) || 0), 0);
}

// This option's share of the votes (0 to 1), or 0 when nobody has voted.
export function pollShare(counts: number[], index: number): number {
  const total = pollTotal(counts);
  return total > 0 ? (Number(counts[index]) || 0) / total : 0;
}

// "1 vote", "3 votes".
export function votesWord(n: number): string {
  return n === 1 ? '1 vote' : `${n} votes`;
}

// A poll in a reply quote, the pinned banner and search results: "📊 Where should we eat?".
export function pollPreview(m: PollParts & Pick<GroupMessage, 'body'>): string {
  const poll = pollOf(m);
  return poll ? `📊 ${poll.question}` : (m.body ?? '');
}

// The answers that mean "this server has no polls": the table or the functions aren't there yet (PGRST205 or 42P01
// for a table, PGRST202 or 42883 for a function, HTTP 404), or the owner switched them off by taking away access
// (42501 – the emergency off switches at the top of the migration). Anything else (no signal, a time-out, a "no"
// about this poll) is a real answer.
const NO_POLLS = new Set(['PGRST205', '42P01', '42501', 'PGRST202', '42883']);
export function serverHasNoPolls(error: { code?: string | null } | null | undefined, status?: number): boolean {
  return status === 404 || NO_POLLS.has(error?.code ?? '');
}

// The last answer on this phone about whether the server has polls (null = not asked yet since the app started). A
// group chat starts from it, so the 📊 button is there from the first moment instead of jumping in a second later.
let lastKnownPolls: boolean | null = null;
export function pollsLastKnown(): boolean | null {
  return lastKnownPolls;
}

// Your own votes on these polls (poll id → the option, 0 = the first one). Nobody else's: the server only ever shows
// you your own. null = the server has no polls (or they're switched off) – then the 📊 button stays hidden. It always
// asks once, even with no polls in the chat, so the screen knows whether polls are there. Other failures throw (the
// screen keeps what it shows).
export async function fetchMyPollVotes(me: string, pollIds: string[]): Promise<Map<string, number> | null> {
  const { data, error, status } =
    pollIds.length > 0
      ? await supabase.from('group_poll_votes').select('message_id, choice').eq('user_id', me).in('message_id', pollIds)
      : await supabase.from('group_poll_votes').select('message_id').eq('user_id', me).limit(1);
  if (error) {
    if (serverHasNoPolls(error, status)) {
      lastKnownPolls = false;
      return null;
    }
    throw serverFailure(error, status);
  }
  lastKnownPolls = true;
  const votes = new Map<string, number>();
  if (pollIds.length === 0) return votes;
  for (const row of (data ?? []) as { message_id?: unknown; choice?: unknown }[]) {
    if (typeof row.message_id === 'string' && typeof row.choice === 'number') votes.set(row.message_id, row.choice);
  }
  return votes;
}

// Make a poll in a group chat (the outbox sends it: lib/outbox.ts). `id` is made on the phone before the first try:
// sending the same one again (after a lost answer) gives back the same message, with no second notification. `me` is
// the account on screen: the server refuses it if a different account is logged in by now. The question and options
// are tidied by the server too. Gives back the new message (the same row everyone in the chat gets).
export async function postGroupPoll(
  me: string,
  row: { id: string; groupId: string; question: string; options: string[] },
): Promise<GroupMessage> {
  const { data, error, status } = await supabase.rpc('post_group_poll', {
    poll: row.id,
    grp: row.groupId,
    question: row.question,
    options: row.options,
    expected_user_id: me,
  });
  if (error) {
    // Not on this server (or switched off): a clear "no" with plain words (the code stays, so the outbox stops).
    if (serverHasNoPolls(error, status)) throw serverFailure({ ...error, message: POLLS_OFF }, status);
    throw serverFailure(error, status);
  }
  return data as GroupMessage;
}

// Vote on a poll: `pick` is the option (0 = the first one), or null to take your vote back. Gives back the new
// totals, your vote as the server has it (null = none) and when it was closed (null = open).
export async function voteGroupPoll(
  me: string,
  pollId: string,
  pick: number | null,
): Promise<{ counts: number[]; mine: number | null; closedAt: string | null }> {
  const { data, error, status } = await supabase.rpc('vote_group_poll', { poll: pollId, pick, expected_user_id: me });
  if (error) {
    if (serverHasNoPolls(error, status)) throw serverFailure({ ...error, message: POLLS_OFF }, status);
    throw serverFailure(error, status);
  }
  const result = (data ?? {}) as { counts?: unknown; mine?: unknown; closed_at?: unknown };
  return {
    counts: pollCountsOf(result.counts) ?? [],
    mine: typeof result.mine === 'number' ? result.mine : null,
    closedAt: typeof result.closed_at === 'string' ? result.closed_at : null,
  };
}

// A "no" that means this poll is over for you: it was closed or deleted, or you can't see it any more (you left the
// group, or there is a block). Then the chat loads again, so the card shows it closed or goes away.
export function pollIsOver(error: unknown): boolean {
  const said = typeof error === 'string' ? error : (error as { message?: unknown } | null | undefined)?.message;
  const words = typeof said === 'string' ? said : '';
  return /This poll is (closed|gone)|Only people in this group can vote/.test(words);
}

// Close your own poll, for good: nobody can vote after this, and the results stay as they are. Gives back when it was closed
// (closing it again gives the same time).
export async function closeGroupPoll(me: string, pollId: string): Promise<string> {
  const { data, error, status } = await supabase.rpc('close_group_poll', { poll: pollId, expected_user_id: me });
  if (error) {
    if (serverHasNoPolls(error, status)) throw serverFailure({ ...error, message: POLLS_OFF }, status);
    throw serverFailure(error, status);
  }
  return typeof data === 'string' ? data : String(data ?? '');
}
