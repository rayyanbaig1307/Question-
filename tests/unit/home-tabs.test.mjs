import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// 🧭 The five pages of the home screen (src/lib/homeTabs.ts): Home · Plans · Camera · Chat · Me.
// (The second page was Friends until the Plans tab, 18 Dec 2026.)
// The page numbers and the names other screens use (?page=chat) live in this one file.
const tabs = loadLibrary('homeTabs');

it('the pages are numbered in the order of the bar: Home, Plans, Camera, Chat, Me', () => {
  expect([tabs.HOME, tabs.PLANS, tabs.CAMERA, tabs.CHAT, tabs.ME]).toEqual([0, 1, 2, 3, 4]);
});

it('the old name FRIENDS is still there and means the Plans page, so older code keeps working', () => {
  expect(tabs.FRIENDS).toBe(tabs.PLANS);
  expect(tabs.FRIENDS).toBe(1);
});

it('the app opens on Home (the owner, 7 Nov), not on the camera', () => {
  expect(tabs.START_PAGE).toBe(tabs.HOME);
});

it('tabFromName turns each of the five names into its page (and the old name "friends" still opens Plans)', () => {
  expect(tabs.tabFromName('home')).toBe(tabs.HOME);
  expect(tabs.tabFromName('plans')).toBe(tabs.PLANS);
  expect(tabs.tabFromName('friends')).toBe(tabs.PLANS);
  expect(tabs.tabFromName(' Plans ')).toBe(tabs.PLANS);
  expect(tabs.tabFromName('camera')).toBe(tabs.CAMERA);
  expect(tabs.tabFromName('chat')).toBe(tabs.CHAT);
  expect(tabs.tabFromName('me')).toBe(tabs.ME);
  // A stray capital or space in a link still works.
  expect(tabs.tabFromName('Chat')).toBe(tabs.CHAT);
  expect(tabs.tabFromName(' me ')).toBe(tabs.ME);
});

it('tabFromName says null for anything that is not one of the five names', () => {
  for (const odd of [undefined, null, '', ' ', 'settings', 'chats', 'homepage', 'plan', 'friend', '0', 3, 0, true, {}, [], ['chat'], 'constructor', '__proto__', 'toString']) {
    expect(tabs.tabFromName(odd), String(odd)).toBeNull();
  }
});

it('the screens that send you back to a page still use names the home screen knows', () => {
  // keeps, a profile, "Send to…", leaving a group and a tapped notification all do
  // router.dismissTo({ pathname: '/', params: { page: '…' } }).
  const senders = [
    'src/app/(app)/keeps/index.tsx', 'src/components/profile/ProfilePage.tsx', 'src/app/(app)/share.tsx',
    'src/components/groups/leaveOrDelete.ts', 'src/lib/notifications.ts',
  ];
  let found = 0;
  for (const file of senders) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/pathname: '\/', params: \{ page: '([^']+)' \}/g)) {
      found += 1;
      expect(tabs.tabFromName(match[1]), `${file} sends ?page=${match[1]}`).not.toBeNull();
    }
  }
  expect(found).toBeGreaterThanOrEqual(5);
});

it('the file has no imports, so any screen (and the tests) can use it', () => {
  const source = readFileSync('src/lib/homeTabs.ts', 'utf8');
  expect(source).not.toMatch(/^\s*import\s/m);
  expect(source).not.toMatch(/require\(/);
});
