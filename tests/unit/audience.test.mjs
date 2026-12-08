// Choose who sees a post 👀 (src/lib/audience.ts + src/lib/audienceList.ts, the owner 6 Dec 2026):
// All friends / Close friends / Specific people. Here: what goes on the post, the words, remembering the last
// choice, asking the server, and that a post for specific people saves its list BEFORE the post itself.
import { describe, expect, it, vi } from 'vitest';
import { loadLibrary } from './libHarness.mjs';
import { backend } from './outboxHarness.mjs';

const LIST = '0a1b2c3d-1111-4222-8333-444455556666';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup({ rpc = async () => ({ data: [], error: null }) } = {}) {
  const memory = new Map();
  const calls = [];
  let ids = 0;
  const lib = loadLibrary('audience', {
    supabase: { rpc: async (name, args) => { calls.push([name, args]); return rpc(name, args); } },
    mocks: {
      '@react-native-async-storage/async-storage': {
        __esModule: true,
        default: { getItem: async (key) => memory.get(key) ?? null, setItem: async (key, value) => { memory.set(key, value); } },
      },
      'expo-crypto': { randomUUID: () => `00000000-0000-4000-8000-00000000000${++ids}` },
      react: { useEffect: (run) => { run(); }, useSyncExternalStore: (_watch, snapshot) => snapshot() },
    },
  });
  return { lib, calls, memory };
}
const names = (id) => ({ sam: 'Sam', alex: 'Alex', kim: 'Kim' })[id] ?? null;

describe('what goes on the post', () => {
  const { lib } = setup();
  it('All friends and Close friends are the two old values; Specific people gets a new list id and the ticked friends', () => {
    expect(lib.planAudience({ kind: 'everyone' })).toEqual({ audience: 'everyone' });
    expect(lib.planAudience({ kind: 'close_friends' })).toEqual({ audience: 'close_friends' });
    const one = lib.planAudience({ kind: 'people', people: ['sam', 'alex'] });
    expect(one.audience).toMatch(/^list:[0-9a-f-]{36}$/);
    expect(one.people).toEqual(['sam', 'alex']);
    // Every send gets its own list.
    expect(lib.planAudience({ kind: 'people', people: ['sam'] }).audience).not.toBe(one.audience);
  });
  it('Specific people with nobody ticked is just All friends; more than 50 are cut to 50', () => {
    expect(lib.planAudience({ kind: 'people', people: [] })).toEqual({ audience: 'everyone' });
    const many = Array.from({ length: 60 }, (_, n) => `f${n}`);
    expect(lib.planAudience({ kind: 'people', people: many }).people).toHaveLength(50);
    expect(lib.AUDIENCE_PEOPLE_MAX).toBe(50);
  });
  it('reads the list id back out of a post – and only out of a real one', () => {
    expect(lib.audienceList(`list:${LIST}`)).toBe(LIST);
    for (const not of ['everyone', 'close_friends', 'list:', 'list:nope', `list:${LIST}x`, `x list:${LIST}`, null, undefined]) {
      expect(lib.audienceList(not)).toBe(null);
    }
  });
});

describe('the words', () => {
  const { lib } = setup();
  it('the picker row says what is chosen', () => {
    expect(lib.choiceLabel({ kind: 'everyone' }, names)).toBe('Friends and followers');
    expect(lib.choiceLabel({ kind: 'everyone' }, names, true)).toBe('Everyone');
    expect(lib.choiceLabel({ kind: 'close_friends' }, names)).toBe('⭐ Close friends');
    expect(lib.choiceLabel({ kind: 'people', people: ['sam'] }, names)).toBe('🔒 Sam');
    expect(lib.choiceLabel({ kind: 'people', people: ['sam', 'alex'] }, names)).toBe('🔒 Sam and Alex');
    expect(lib.choiceLabel({ kind: 'people', people: ['sam', 'alex', 'kim'] }, names)).toBe('🔒 3 people');
    expect(lib.choiceLabel({ kind: 'people', people: ['gone'] }, names)).toBe('🔒 1 person');
  });
  it('the label on a post: nothing for all friends, "Close friends", "Just you", or that it is limited', () => {
    expect(lib.audienceTag('everyone', false, null)).toBe(null);
    expect(lib.audienceTag(undefined, true, null)).toBe(null);
    expect(lib.audienceTag('close_friends', false, null)).toBe('⭐ Close friends');
    expect(lib.audienceTag('close_friends', true, null)).toBe('⭐ Close friends');
    // Someone looking: "Just you" only when the server says they are the only one. Never a name, never a number.
    expect(lib.audienceTag(`list:${LIST}`, false, { size: 1, mine: false })).toBe('🔒 Just you');
    expect(lib.audienceTag(`list:${LIST}`, false, { size: 3, mine: false })).toBe('🔒 Only some friends');
    expect(lib.audienceTag(`list:${LIST}`, false, null)).toBe('🔒 Only some friends');
    // The poster sees who.
    expect(lib.audienceTag(`list:${LIST}`, true, { size: 1, mine: true, people: ['sam'] }, names)).toBe('🔒 Only Sam');
    expect(lib.audienceTag(`list:${LIST}`, true, { size: 2, mine: true, people: ['sam', 'alex'] }, names)).toBe('🔒 Only Sam and Alex');
    expect(lib.audienceTag(`list:${LIST}`, true, { size: 3, mine: true, people: ['sam', 'alex', 'kim'] }, names)).toBe('🔒 Only 3 people');
    expect(lib.audienceTag(`list:${LIST}`, true, null, names)).toBe('🔒 Only some friends');
  });
});

describe('remembering your last choice', () => {
  it('comes back the next time, for this account only', async () => {
    const { lib } = setup();
    expect(await lib.loadLastAudience('me')).toEqual({ kind: 'everyone' });
    lib.rememberAudience('me', { kind: 'people', people: ['sam', 'alex'] });
    await settle();
    expect(await lib.loadLastAudience('me')).toEqual({ kind: 'people', people: ['sam', 'alex'] });
    expect(await lib.loadLastAudience('someone-else')).toEqual({ kind: 'everyone' });
    lib.rememberAudience('me', { kind: 'close_friends' });
    await settle();
    expect(await lib.loadLastAudience('me')).toEqual({ kind: 'close_friends' });
  });
  it('something unreadable on the phone is All friends', async () => {
    const { lib, memory } = setup();
    for (const junk of ['not json', '{"kind":"people"}', '{"kind":"people","people":[]}', '{"kind":"nobody"}', '[1,2]', 'null']) {
      memory.set('peekaboo-audience:me', junk);
      expect(await lib.loadLastAudience('me')).toEqual({ kind: 'everyone' });
    }
  });
  it('is made safe before it is used: ex-friends come off, and nobody left (or a server without lists) means All friends', () => {
    const { lib } = setup();
    const last = { kind: 'people', people: ['sam', 'gone', 'alex'] };
    expect(lib.usableChoice(last, ['sam', 'alex', 'kim'], true)).toEqual({ kind: 'people', people: ['sam', 'alex'] });
    expect(lib.usableChoice(last, ['kim'], true)).toEqual({ kind: 'everyone' });
    expect(lib.usableChoice(last, ['sam'], false)).toEqual({ kind: 'everyone' });
    // Friends not loaded yet: kept as it is for now.
    expect(lib.usableChoice(last, null, true)).toEqual(last);
    expect(lib.usableChoice({ kind: 'close_friends' }, [], false)).toEqual({ kind: 'close_friends' });
  });
});

describe('the server', () => {
  it('"Specific people" is only offered when the server has it', async () => {
    expect(await setup().lib.audiencePeopleAvailable()).toBe(true);
    for (const code of ['PGRST202', '42883', '42501']) {
      const { lib, calls } = setup({ rpc: async () => ({ data: null, error: { code, message: 'no' } }) });
      expect(await lib.audiencePeopleAvailable()).toBe(false);
      // A clear "not here" is remembered: it isn't asked again on every screen.
      await lib.audiencePeopleAvailable();
      expect(calls).toHaveLength(1);
    }
  });
  it('a lost connection is "not now" – and it is asked again next time', async () => {
    let fail = true;
    const { lib, calls } = setup({ rpc: async () => { if (fail) throw new Error('Network request failed'); return { data: [], error: null }; } });
    expect(await lib.audiencePeopleAvailable()).toBe(false);
    fail = false;
    expect(await lib.audiencePeopleAvailable()).toBe(true);
    expect(calls).toHaveLength(2);
  });
  it('reads what the server says about lists, and drops anything odd', () => {
    const { lib } = setup();
    const info = lib.readAudienceInfo([
      { list: 'a', size: 2, mine: true, people: ['sam', 'alex'] },
      { list: 'b', size: 1, mine: false },
      { list: 'c', size: 0, mine: false },
      { size: 3 },
      null,
    ]);
    expect([...info.keys()]).toEqual(['a', 'b']);
    expect(info.get('a')).toEqual({ size: 2, mine: true, people: ['sam', 'alex'] });
    expect(info.get('b')).toEqual({ size: 1, mine: false });
    expect(lib.readAudienceInfo('nope').size).toBe(0);
  });
  it('every list on screen is asked about in ONE question, and never twice', async () => {
    const other = '9f9f9f9f-1111-4222-8333-444455556666';
    const { lib, calls } = setup({ rpc: async () => ({ data: [{ list: LIST, size: 1, mine: false }], error: null }) });
    expect(lib.useAudienceInfo(`list:${LIST}`)).toBe(null);
    lib.useAudienceInfo(`list:${other}`);
    lib.useAudienceInfo('close_friends');
    lib.useAudienceInfo('everyone');
    await settle();
    await settle();
    expect(calls).toEqual([['audience_info', { lists: [LIST, other] }]]);
    expect(lib.useAudienceInfo(`list:${LIST}`)).toEqual({ size: 1, mine: false });
    await settle();
    expect(calls).toHaveLength(1);
  });
  it('a post you just made is known straight away, without asking', async () => {
    const { lib, calls } = setup();
    lib.noteMyAudience(`list:${LIST}`, ['sam']);
    expect(lib.useAudienceInfo(`list:${LIST}`)).toEqual({ size: 1, mine: true, people: ['sam'] });
    await settle();
    expect(calls).toEqual([]);
  });
  it('saving a list: only for a post for specific people, with the account the screen belongs to', async () => {
    const { lib, calls } = setup({ rpc: async () => ({ data: 2, error: null }) });
    await lib.prepareAudience('me', 'everyone', ['sam']);
    await lib.prepareAudience('me', 'close_friends', ['sam']);
    await lib.prepareAudience('me', `list:${LIST}`, undefined);
    expect(calls).toEqual([]);
    await lib.prepareAudience('me', `list:${LIST}`, ['sam', 'alex']);
    expect(calls).toEqual([['save_audience_list', { list: LIST, people: ['sam', 'alex'], expected_user_id: 'me' }]]);
  });
  it('the server saying no (nobody left to share with) is passed on in its own words', async () => {
    const { lib } = setup({ rpc: async () => ({ data: null, error: { code: 'P0001', message: 'Pick at least one friend' }, status: 400 }) });
    await expect(lib.prepareAudience('me', `list:${LIST}`, ['gone'])).rejects.toThrow('Pick at least one friend');
  });
});

describe('sending (the outbox)', () => {
  const photo = { kind: 'photo', uri: 'file:///photo.jpg' };
  async function outboxSetup() {
    vi.useFakeTimers();
    const b = backend();
    b.signIn('A', 'INITIAL_SESSION');
    const outbox = b.load('outbox');
    await outbox.restoreOutbox('A');
    return { b, outbox };
  }
  it('a story and a post for specific people: the list is saved first, then both go out with the same audience', async () => {
    const { b, outbox } = await outboxSetup();
    try {
      const fields = { media_path: 'A/stories/early.jpg', media_type: 'photo', poster_path: null, overlay_path: null };
      b.files.set('A/stories/early.jpg', true);
      const prepared = {
        key: 'p1', owner: 'A', uri: 'file:///photo.jpg', folder: 'stories', capture: photo, ready: Promise.resolve(photo),
        paths: { media: 'A/stories/early.jpg', poster: null, overlay: null }, done: Promise.resolve(fields),
        blur: Promise.resolve(null), blurPath: null, state: 'used',
      };
      const plan = {
        friendIds: [], story: true, profile: true, guess: false, caption: 'for you two',
        audience: `list:${LIST}`, audiencePeople: ['B', 'C'], post: null,
      };
      outbox.queueShare('A', plan, prepared);
      await vi.advanceTimersByTimeAsync(2000);
      expect(b.db.stories).toHaveLength(1);
      expect(b.db.posts).toHaveLength(1);
      expect(b.db.stories[0].audience).toBe(`list:${LIST}`);
      expect(b.db.posts[0].audience).toBe(`list:${LIST}`);
      const order = b.log.map((entry) => `${entry[0]}:${entry[1]}`);
      const saved = b.log.filter((entry) => entry[0] === 'rpc' && entry[1] === 'save_audience_list');
      expect(saved.length).toBeGreaterThanOrEqual(1);
      for (const call of saved) expect(call[2]).toEqual({ list: LIST, people: ['B', 'C'], expected_user_id: 'A' });
      expect(order.indexOf('rpc:save_audience_list')).toBeLessThan(order.indexOf('insert:stories'));
      expect(order.lastIndexOf('rpc:save_audience_list')).toBeLessThan(order.indexOf('insert:posts'));
    } finally { vi.useRealTimers(); }
  });
  it('the list could not be saved (the server said no): the post is NOT saved for everyone instead', async () => {
    const { b, outbox } = await outboxSetup();
    try {
      b.rules.rpc.save_audience_list = () => ({ data: null, error: { code: 'P0001', message: 'Pick at least one friend' }, status: 400 });
      const key = outbox.sendLater('A', 'me', { kind: 'post', caption: '', audience: `list:${LIST}`, people: ['B'] }, { capture: photo });
      const job = await outbox.whenSent(key);
      expect(job.state).toBe('failed');
      expect(job.error).toMatch(/Pick at least one friend/);
      expect(b.db.posts).toHaveLength(0);
    } finally { vi.useRealTimers(); }
  });
  it('All friends and Close friends never ask for a list', async () => {
    const { b, outbox } = await outboxSetup();
    try {
      for (const audience of ['everyone', 'close_friends']) {
        const key = outbox.sendLater('A', 'me', { kind: 'post', caption: '', audience }, { capture: photo });
        expect((await outbox.whenSent(key)).state).toBe('sent');
      }
      expect(b.log.filter((entry) => entry[0] === 'rpc' && entry[1] === 'save_audience_list')).toEqual([]);
      expect(b.db.posts.map((post) => post.audience)).toEqual(['everyone', 'close_friends']);
    } finally { vi.useRealTimers(); }
  });
});
