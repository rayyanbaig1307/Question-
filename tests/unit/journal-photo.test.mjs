// 📓 A journal photo is always made again as a fresh picture on the phone before it is sent (which leaves out
// where it was taken), and a photo nobody ends up using is taken away again. The real src/lib/journal.ts with a
// made-up server.
import { createRequire } from 'node:module';
import { expect, test } from 'vitest';

const require = createRequire(import.meta.url);
const { loadPure } = require('../frontend/harness.cjs');

function load({ refuse = false } = {}) {
  const did = [];
  const lib = loadPure('src/lib/journal.ts', {
    './communities': { checkCommunityText: () => null },
    './errors': { serverFailure: (error) => new Error(error.message) },
    './journalLooks': loadPure('src/lib/journalLooks.ts'),
    './media': {
      PHOTO_WIDTH: 1080,
      resizePhoto: async (uri, width) => { did.push(['fresh copy', uri, width]); return `${uri}#fresh`; },
      uploadJournalPhoto: async (me, uri) => { did.push(['upload', me, uri]); return `${me}/p.jpg`; },
    },
    './supabase': {
      supabase: {
        rpc: async (name, args) => { did.push(['rpc', name, args]); return refuse ? { data: null, error: { message: 'no' }, status: 400 } : { data: 'e1', error: null, status: 200 }; },
        storage: { from: (store) => ({ remove: async (paths) => { did.push(['remove', store, paths]); return { error: null }; } }) },
      },
    },
  });
  return { lib, did: () => JSON.parse(JSON.stringify(did)) };
}

test('the photo that is uploaded is the fresh copy, never the file from the camera roll', async () => {
  const { lib, did } = load();
  expect(await lib.addToJournal('maya', { kind: 'photo', body: ' sunset ', audience: 'friends', localPhoto: 'file:///roll/IMG_1.jpg' })).toBe('e1');
  expect(did()).toEqual([
    ['fresh copy', 'file:///roll/IMG_1.jpg', 1080],
    ['upload', 'maya', 'file:///roll/IMG_1.jpg#fresh'],
    ['rpc', 'add_journal_entry', { kind: 'photo', body: 'sunset', photo: 'maya/p.jpg', audience: 'friends', expected_user_id: 'maya' }],
  ]);
});

test('no photo: nothing is uploaded', async () => {
  const { lib, did } = load();
  await lib.addToJournal('maya', { kind: 'note', body: 'hello', audience: 'me' });
  expect(did().map((step) => step[0])).toEqual(['rpc']);
});

test('if the server says no, the photo that was sent is taken away again', async () => {
  const { lib, did } = load({ refuse: true });
  await expect(lib.addToJournal('maya', { kind: 'photo', body: '', audience: 'friends', localPhoto: 'file:///a.jpg' })).rejects.toThrow();
  expect(did().at(-1)).toEqual(['remove', 'journal', ['maya/p.jpg']]);
});

test('the cover choice goes to the server with your own id; a bad name is stopped first', async () => {
  const { lib, did } = load();
  await lib.saveJournalLook('maya', { cover: 'teal', hand: 'caveat', title: ' my year ' });
  expect(did()).toEqual([['rpc', 'set_journal_look', { cover: 'teal', hand: 'caveat', title: 'my year', expected_user_id: 'maya' }]]);
  expect(lib.journalTitleProblem('x'.repeat(29))).toBeTruthy();
  expect(lib.journalTitleProblem('my journal')).toBe(null);
});
