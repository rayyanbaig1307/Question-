import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// 📊 Quick polls in group chats in the app (src/lib/groupPolls.ts), with a pretend Supabase that records every request.
// The server's own rules (who sees and votes, the limits, the totals, the notification) are in
// tests/database/group-polls.test.mjs, and over real HTTP in tests/integration/postgrest.mjs.

const MIGRATION = readFileSync('supabase/migrations/20270107000000_group_polls.sql', 'utf8');
const WORD_NOT_ALLOWED = "That word isn't allowed on Peekaboo.";
const plain = (value) => JSON.parse(JSON.stringify(value));

// answers: what each request gets back ({ data, error, status }), in order. requests: what was asked.
function setup(answers = []) {
  const requests = [];
  const next = () => answers.shift() ?? { data: null, error: null, status: 200 };
  const supabase = {
    rpc: async (name, args) => { requests.push({ rpc: name, args: plain(args) }); return next(); },
    from(table) {
      const asked = { from: table, filters: [] };
      requests.push(asked);
      const chain = {
        select(columns) { asked.select = columns; return chain; },
        eq(column, value) { asked.filters.push(['eq', column, value]); return chain; },
        in(column, values) { asked.filters.push(['in', column, [...values]]); return chain; },
        limit(count) { asked.limit = count; return chain; },
        then(resolve, reject) { return Promise.resolve(next()).then(resolve, reject); },
      };
      return chain;
    },
  };
  return { polls: loadLibrary('groupPolls', { wordFilter: true, supabase }), requests };
}

const pollRow = (changes = {}) => ({
  id: 'p1', kind: 'text', body: '📊 Poll: Where should we eat?\n• Pizza\n• Tacos\nReopen or update Peekaboo to vote',
  poll_question: 'Where should we eat?', poll_options: ['Pizza', 'Tacos'], poll_counts: [2, 1], poll_closed_at: null, ...changes,
});

it('pollOf reads a poll message, and says null for anything that is not one', () => {
  const { polls } = setup();
  expect(plain(polls.pollOf(pollRow()))).toEqual({ question: 'Where should we eat?', options: ['Pizza', 'Tacos'], counts: [2, 1], closedAt: null });
  expect(polls.pollOf(pollRow({ poll_closed_at: '2026-11-27T20:00:00Z' })).closedAt).toBe('2026-11-27T20:00:00Z');
  // Not a poll: a normal text, a server without polls (no parts at all), another kind, broken parts.
  for (const row of [
    pollRow({ poll_question: null, poll_options: null, poll_counts: null }),
    { id: 'old', kind: 'text', body: 'hi' },
    pollRow({ kind: 'dare' }),
    pollRow({ poll_question: '' }),
    pollRow({ poll_options: ['Only one'] }),
    pollRow({ poll_options: ['A', 'B', 'C', 'D', 'E'] }),
    pollRow({ poll_options: 'Pizza,Tacos' }),
    pollRow({ poll_options: ['Pizza', 3] }),
    null,
    undefined,
  ]) {
    expect(polls.pollOf(row)).toBeNull();
    expect(polls.isGroupPoll(row)).toBe(false);
  }
  expect(polls.isGroupPoll(pollRow())).toBe(true);
  // Totals that don't fit the options (or are missing) show as no votes yet, never as wrong numbers.
  expect(plain(polls.pollOf(pollRow({ poll_counts: [1] })).counts)).toEqual([0, 0]);
  expect(plain(polls.pollOf(pollRow({ poll_counts: null })).counts)).toEqual([0, 0]);
  // A list written as text ("{2,1}") is read too.
  expect(plain(polls.pollOf(pollRow({ poll_counts: '{4,0}' })).counts)).toEqual([4, 0]);
  expect(polls.pollCountsOf('nonsense')).toBeNull();
  expect(polls.pollCountsOf(undefined)).toBeNull();
});

it('cleanPollText tidies spaces the same way as the server (spaces, tabs and new lines squeezed, ends trimmed)', () => {
  const { polls } = setup();
  for (const [typed, tidy] of [
    ['  Where   should we eat? ', 'Where should we eat?'],
    ['Pizza\n\ttonight', 'Pizza tonight'],
    ['   ', ''],
    ['Tacos', 'Tacos'],
  ]) expect(polls.cleanPollText(typed)).toBe(tidy);
  // The server does the very same thing.
  expect(MIGRATION).toContain("btrim(regexp_replace(coalesce(question, ''), '\\s+', ' ', 'g'))");
  expect(MIGRATION).toContain("btrim(regexp_replace(x.o, '\\s+', ' ', 'g'))");
});

it('pollProblem says what to fix first, in plain words – or null when it can be sent', () => {
  const { polls } = setup();
  expect(polls.pollProblem('  ', ['Pizza', 'Tacos'])).toBe('Write a question first.');
  expect(polls.pollProblem('Where?', ['Pizza', '  '])).toBe('Add at least 2 options.');
  expect(polls.pollProblem('Where?', ['Pizza', ' pizza '])).toBe('Two options are the same – change one.');
  expect(polls.pollProblem('Where?', ['PIZZA', 'Tacos', 'pizza'])).toBe('Two options are the same – change one.');
  expect(polls.pollProblem('x'.repeat(121), ['A', 'B'])).toBe('Write a short question (up to 120 characters).');
  expect(polls.pollProblem('Where?', ['A', 'x'.repeat(41)])).toBe('Fill in every option (up to 40 characters each).');
  expect(polls.pollProblem('Where?', ['A', 'B', 'C', 'D', 'E'])).toBe('A poll needs 2 to 4 options.');
  // Slurs aren't allowed in the question or any option (the real word filter); swearing is.
  expect(polls.pollProblem('Who is the biggest kike?', ['Pizza', 'Tacos'])).toBe(WORD_NOT_ALLOWED);
  expect(polls.pollProblem('Where?', ['Pizza', 'k.i.k.e'])).toBe(WORD_NOT_ALLOWED);
  expect(polls.pollProblem('What the fuck do we eat?', ['Shit pizza', 'Damn tacos'])).toBeNull();
  // Empty extra options are just left out.
  expect(polls.pollProblem('Where?', ['Pizza', '', 'Tacos', ' '])).toBeNull();
});

it('votes: the words and the bars', () => {
  const { polls } = setup();
  expect(polls.votesWord(0)).toBe('0 votes');
  expect(polls.votesWord(1)).toBe('1 vote');
  expect(polls.votesWord(5)).toBe('5 votes');
  expect(polls.pollTotal([2, 1, 0])).toBe(3);
  expect(polls.pollShare([0, 0], 0)).toBe(0);
  expect(polls.pollShare([3, 1], 0)).toBe(0.75);
  expect(polls.pollShare([3, 1], 1)).toBe(0.25);
  expect(polls.pollPreview(pollRow())).toBe('📊 Where should we eat?');
  expect(polls.pollPreview({ kind: 'text', body: 'hi' })).toBe('hi');
});

it("the app's limits are the server's limits", () => {
  const { polls } = setup();
  expect([polls.POLL_QUESTION_MAX, polls.POLL_OPTION_MAX, polls.POLL_MIN_OPTIONS, polls.POLL_MAX_OPTIONS]).toEqual([120, 40, 2, 4]);
  expect(MIGRATION).toContain('char_length(poll_question) between 1 and 120');
  expect(MIGRATION).toContain("char_length(clean_question) > 120");
  expect(MIGRATION).toContain("char_length(o) > 40");
  expect(MIGRATION).toContain('cardinality(options) not between 2 and 4');
  expect(polls.POLLS_PER_10_MIN).toBe(5);
  expect(MIGRATION).toContain('if recent >= 5 then');
  expect(polls.POLL_VOTE_CHANGES_PER_10_MIN).toBe(30);
  expect(MIGRATION).toContain('if recent >= 30 then');
  expect(MIGRATION).toContain("interval '10 minutes'");
});

it('postGroupPoll asks the server to make it, with the id from the phone and the account on screen', async () => {
  const made = pollRow({ id: 'phone-id', poll_counts: [0, 0] });
  const { polls, requests } = setup([{ data: made, error: null, status: 200 }]);
  expect(plain(await polls.postGroupPoll('alice', { id: 'phone-id', groupId: 'squad', question: 'Where should we eat?', options: ['Pizza', 'Tacos'] }))).toEqual(made);
  expect(requests).toEqual([{ rpc: 'post_group_poll', args: { poll: 'phone-id', grp: 'squad', question: 'Where should we eat?', options: ['Pizza', 'Tacos'], expected_user_id: 'alice' } }]);
});

it('postGroupPoll: a server without polls (or with them switched off) is a clear "no" in plain words, and keeps its code', async () => {
  for (const [error, status] of [
    [{ code: 'PGRST202', message: 'Could not find the function public.post_group_poll' }, 404],
    [{ code: '42883', message: 'function public.post_group_poll does not exist' }, 400],
    [{ code: '42501', message: 'permission denied for function post_group_poll' }, 403],
    [{ code: '', message: 'Not found' }, 404],
  ]) {
    const { polls } = setup([{ data: null, error, status }]);
    const thrown = await polls.postGroupPoll('alice', { id: 'x', groupId: 'squad', question: 'Q?', options: ['A', 'B'] }).catch((e) => e);
    expect(thrown.message).toBe("Polls aren't available right now – try again later.");
    expect(thrown.status).toBe(status);
    if (error.code) expect(thrown.code).toBe(error.code);
  }
  // Any other "no" keeps the server's own words (the outbox shows them on the bubble).
  const { polls } = setup([{ data: null, error: { code: '23514', message: "Slow down! You've made lots of polls – try again in a few minutes. 🙏", hint: 'poll_spam' }, status: 400 }]);
  const thrown = await polls.postGroupPoll('alice', { id: 'x', groupId: 'squad', question: 'Q?', options: ['A', 'B'] }).catch((e) => e);
  expect([thrown.message, thrown.code, thrown.status, thrown.hint]).toEqual(["Slow down! You've made lots of polls – try again in a few minutes. 🙏", '23514', 400, 'poll_spam']);
});

it('voteGroupPoll sends the option (or null to take it back) and tidies the answer', async () => {
  const { polls, requests } = setup([
    { data: { counts: [1, 0], mine: 0, closed_at: null }, error: null, status: 200 },
    { data: { counts: [0, 0], mine: null, closed_at: null }, error: null, status: 200 },
    { data: {}, error: null, status: 200 },
  ]);
  expect(plain(await polls.voteGroupPoll('alice', 'p1', 0))).toEqual({ counts: [1, 0], mine: 0, closedAt: null });
  expect(plain(await polls.voteGroupPoll('alice', 'p1', null))).toEqual({ counts: [0, 0], mine: null, closedAt: null });
  expect(plain(await polls.voteGroupPoll('alice', 'p1', 1))).toEqual({ counts: [], mine: null, closedAt: null });
  expect(requests.map((r) => r.args)).toEqual([
    { poll: 'p1', pick: 0, expected_user_id: 'alice' },
    { poll: 'p1', pick: null, expected_user_id: 'alice' },
    { poll: 'p1', pick: 1, expected_user_id: 'alice' },
  ]);
  expect(requests.every((r) => r.rpc === 'vote_group_poll')).toBe(true);
});

it('voteGroupPoll and closeGroupPoll: switched off says so in plain words; any other "no" keeps the server\'s words', async () => {
  const off = setup([
    { data: null, error: { code: '42501', message: 'permission denied for function vote_group_poll' }, status: 403 },
    { data: null, error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 },
  ]);
  expect((await off.polls.voteGroupPoll('alice', 'p1', 0).catch((e) => e)).message).toBe("Polls aren't available right now – try again later.");
  expect((await off.polls.closeGroupPoll('alice', 'p1').catch((e) => e)).message).toBe("Polls aren't available right now – try again later.");
  const no = setup([
    { data: null, error: { code: 'P0001', message: 'This poll is closed' }, status: 400 },
    { data: null, error: { code: 'P0001', message: 'Only the person who made this poll can close it' }, status: 400 },
  ]);
  expect((await no.polls.voteGroupPoll('alice', 'p1', 0).catch((e) => e)).message).toBe('This poll is closed');
  expect((await no.polls.closeGroupPoll('alice', 'p1').catch((e) => e)).message).toBe('Only the person who made this poll can close it');
});

it('closeGroupPoll sends the poll and the account on screen, and gives back when it was closed', async () => {
  const { polls, requests } = setup([{ data: '2026-11-27T20:00:00+00:00', error: null, status: 200 }]);
  expect(await polls.closeGroupPoll('alice', 'p1')).toBe('2026-11-27T20:00:00+00:00');
  expect(requests).toEqual([{ rpc: 'close_group_poll', args: { poll: 'p1', expected_user_id: 'alice' } }]);
});

it('fetchMyPollVotes reads only your own votes; null when the server has no polls (or they are off)', async () => {
  const { polls, requests } = setup([
    { data: [{ message_id: 'p1', choice: 1 }, { message_id: 'p2', choice: 0 }], error: null, status: 200 },
    { data: [], error: null, status: 200 },
  ]);
  const votes = await polls.fetchMyPollVotes('alice', ['p1', 'p2', 'p3']);
  expect([...votes.entries()]).toEqual([['p1', 1], ['p2', 0]]);
  // No polls in the chat: it still asks once (one row at most), to know whether polls are there.
  const none = await polls.fetchMyPollVotes('alice', []);
  expect(none).toBeInstanceOf(Map);
  expect(none.size).toBe(0);
  expect(plain(requests)).toEqual([
    { from: 'group_poll_votes', select: 'message_id, choice', filters: [['eq', 'user_id', 'alice'], ['in', 'message_id', ['p1', 'p2', 'p3']]] },
    { from: 'group_poll_votes', select: 'message_id', filters: [['eq', 'user_id', 'alice']], limit: 1 },
  ]);
  for (const [code, status] of [['PGRST205', 404], ['42P01', 400], ['42501', 403], ['', 404]]) {
    const off = setup([{ data: null, error: { code, message: 'no polls here' }, status }]);
    expect(await off.polls.fetchMyPollVotes('alice', ['p1'])).toBeNull();
    expect(await setup([{ data: null, error: { code, message: 'no polls here' }, status }]).polls.fetchMyPollVotes('alice', [])).toBeNull();
  }
  // Anything else (a time-out, a server hiccup) is a real error: the screen keeps what it shows.
  const broken = setup([{ data: null, error: { code: '', message: 'upstream timed out' }, status: 504 }]);
  await expect(broken.polls.fetchMyPollVotes('alice', ['p1'])).rejects.toThrow('upstream timed out');
});

it('the votes are never live: the server keeps the votes table out of the live updates, so who voted never goes out', () => {
  expect(MIGRATION).toContain('not added to supabase_realtime');
  expect(MIGRATION).not.toMatch(/alter publication supabase_realtime add table public\.group_poll_votes/);
});

it('pollsLastKnown remembers the last answer about polls on this phone, so the 📊 button needs no wait next time', async () => {
  // A fresh start: not known yet.
  const fresh = setup([{ data: [], error: null, status: 200 }]);
  expect(fresh.polls.pollsLastKnown()).toBeNull();
  await fresh.polls.fetchMyPollVotes('alice', []);
  expect(fresh.polls.pollsLastKnown()).toBe(true);
  // A server without polls (or switched off), then a failure that says nothing about polls (the last answer stays).
  const off = setup([
    { data: null, error: { code: 'PGRST205', message: 'no polls here' }, status: 404 },
    { data: null, error: { code: '', message: 'upstream timed out' }, status: 504 },
    { data: [], error: null, status: 200 },
  ]);
  expect(await off.polls.fetchMyPollVotes('alice', [])).toBeNull();
  expect(off.polls.pollsLastKnown()).toBe(false);
  await expect(off.polls.fetchMyPollVotes('alice', [])).rejects.toThrow('upstream timed out');
  expect(off.polls.pollsLastKnown()).toBe(false);
  await off.polls.fetchMyPollVotes('alice', ['p1']);
  expect(off.polls.pollsLastKnown()).toBe(true);
});

it('pollIsOver: closed, gone or not in the group any more means the chat should load again; other "no"s don\'t', () => {
  const { polls } = setup();
  for (const words of ['This poll is closed', 'This poll is gone', 'Only people in this group can vote']) {
    expect(polls.pollIsOver(Object.assign(new Error(words), { code: 'P0001' }))).toBe(true);
    expect(polls.pollIsOver({ message: words })).toBe(true);
    // The server's exact words for each.
    expect(MIGRATION).toContain(`'${words}'`);
  }
  for (const other of [new Error('Slow down – try again in a few minutes.'), new Error(polls.POLLS_OFF), new Error('Network request failed'), null, undefined, 42]) {
    expect(polls.pollIsOver(other)).toBe(false);
  }
});
