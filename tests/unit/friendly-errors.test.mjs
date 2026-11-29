import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// src/lib/errors.ts turns technical errors into friendly words. Its "asked too often" rule used to fire on any
// message with "too many" in it, so the public chat's own sentence "Too many accent marks on one letter." (the app
// says it, and so does the server) showed as "Whoa, too many tries! Wait a minute and try again." – which made no
// sense: waiting doesn't help, the message has to change. (Found by the release check on 29 Nov.)

const TOO_MANY_TRIES = 'Whoa, too many tries! Wait a minute and try again.';
const { friendlyError } = loadLibrary('errors');

// The sentences the public chat shows (src/lib/publicChat.ts), loaded from the real file.
function publicChatWords() {
  const lib = loadLibrary('publicChat', {
    mocks: {
      './lensDiagnostics': { updateChannel: () => 'production' },
      './media': { uploadCapture: async () => ({}), deleteMedia: async () => {} },
    },
  });
  return Object.values(lib.PUBLIC_TEXT_WORDS);
}

// The sentences the server sends when it says no to a public chat message, photo or sticker
// (supabase/migrations/20270102000000_public_chat_text.sql: every `raise exception '…'` with a public_chat_ hint).
function serverWords() {
  const sql = readFileSync('supabase/migrations/20270102000000_public_chat_text.sql', 'utf8');
  return [...sql.matchAll(/raise exception '((?:[^']|'')*)'\s+using errcode = '\w+', hint = 'public_chat_/g)]
    .map((match) => match[1].replaceAll("''", "'"));
}

it('the public chat\'s own sentences show exactly as they are – from the app and from the server', () => {
  const app = publicChatWords();
  expect(app).toContain('Too many accent marks on one letter.');
  const server = serverWords();
  expect(server).toContain('Too many accent marks on one letter.');
  expect(server.length).toBeGreaterThanOrEqual(8);
  for (const sentence of [...app, ...server]) {
    // As the app throws it (new Error), and as the server's answer (message + code + hint).
    expect(friendlyError(new Error(sentence))).toBe(sentence);
    expect(friendlyError({ message: sentence, code: '23514', hint: 'public_chat_marks' })).toBe(sentence);
  }
});

it('real "asked too often" errors still say "too many tries"', () => {
  for (const message of [
    // The login service (Supabase Auth)
    'Email rate limit exceeded',
    'Request rate limit reached',
    'SMS rate limit exceeded',
    'Too many requests',
    // The server's gateway and the file store
    'API rate limit exceeded',
    'Too Many Requests',
    '429 Too Many Requests',
    // Wordings other services use
    'Too many tries',
    'Too many attempts. Please try again later.',
    'too many login attempts',
    'Too many failed login attempts',
    'Too many sign-in attempts',
    'Too many calls',
    // The database is full up for a moment
    'sorry, too many clients already',
    'FATAL: too many connections for role "authenticator"',
  ]) {
    expect(friendlyError({ message }), message).toBe(TOO_MANY_TRIES);
  }
});

it('other friendly words are unchanged', () => {
  expect(friendlyError({ message: 'Invalid login credentials' })).toBe("That email or password doesn't look right. Try again!");
  expect(friendlyError({ message: 'Network request failed' })).toBe("Can't reach the internet. Check your connection and try again.");
  expect(friendlyError({ message: "That word isn't allowed on Peekaboo." })).toBe("That word isn't allowed on Peekaboo.");
  // The username login helper's own words about too many tries pass straight through, as before.
  expect(friendlyError(new Error('Lots of login tries from here – wait 15 minutes and try again')))
    .toBe('Lots of login tries from here – wait 15 minutes and try again');
});
