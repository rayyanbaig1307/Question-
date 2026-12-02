// Two changes the owner asked for on 1 Dec 2026:
// 1. "Remove scratch and hold to reveal": drop photos show normally once you may see them. No Settings switch.
// 2. "Users can copy messages and paste them in other places" – only in 1-on-1 chats and group chats
//    (src/lib/copyText.ts): hold a message → Copy.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(ts|tsx)$/.test(name)) files.push(path.split('\\').join('/'));
  }
};
walk('src');
const text = (path) => readFileSync(path, 'utf8');

describe('scratch and hold to reveal is gone', () => {
  it('its files are deleted and nothing in the app uses it any more', () => {
    for (const gone of ['src/components/ScratchReveal.tsx', 'src/components/ScratchRevealSafe.ts', 'src/components/ScratchRevealSafe.web.ts', 'src/lib/preferences.ts']) {
      expect(existsSync(gone), gone).toBe(false);
    }
    const users = files.filter((file) => /ScratchReveal|useScratchToReveal|scratchToReveal|Scratch to reveal|@\/lib\/preferences/.test(text(file)));
    expect(users).toEqual([]);
  });
  it('Settings has no switch for it, and the feed card shows a drop you may see straight away', () => {
    expect(text('src/app/(app)/settings.tsx')).not.toMatch(/scratch/i);
    const card = text('src/components/FeedCard.tsx');
    expect(card).not.toMatch(/scratch/i);
    // Still there: a drop you can't see yet stays blurred behind "Give a peek to get a peek".
    expect(card).toContain('Give a peek to get a peek');
    // Who Peeked: a drop on your screen that isn't locked counts as seen (no waiting for a scratch).
    expect(text('src/components/home/HomePage.tsx')).toContain('noteDropSeen(post.id, !locked);');
  });
});

describe('copying a message', () => {
  // The phone's parts, pretended: expo-clipboard (only in newer app builds), the phone's own clipboard part that
  // comes with React Native (in every build), and the share sheet.
  function phone({ clipboard = true, clipboardFails = false, builtIn = true, builtInFails = false, sheet = 'sharedAction' } = {}) {
    const calls = { copied: [], builtIn: [], shared: [] };
    const mocks = {
      expo: { requireOptionalNativeModule: (name) => (name === 'ExpoClipboard' && clipboard ? {} : null) },
      'expo-clipboard': { setStringAsync: async (value) => { if (clipboardFails) throw new Error('no'); calls.copied.push(value); return true; } },
      'react-native': {
        TurboModuleRegistry: {
          get: (name) => (name === 'Clipboard' && builtIn
            ? { setString: (value) => { if (builtInFails) throw new Error('no'); calls.builtIn.push(value); } }
            : null),
        },
        Share: {
          dismissedAction: 'dismissedAction',
          share: async (what) => { if (sheet === 'throws') throw new Error('no sheet'); calls.shared.push(what); return { action: sheet }; },
        },
      },
    };
    return { calls, lib: loadLibrary('copyText', { mocks }) };
  }

  it('only words can be copied: a text or a dare – not a peek, photo, sticker, voice note or reaction', () => {
    const { lib } = phone();
    expect(lib.copyableText({ kind: 'text', body: 'see you at 8' })).toBe('see you at 8');
    expect(lib.copyableText({ kind: 'dare', body: 'Sing in the hallway' })).toBe('Sing in the hallway');
    for (const kind of ['snap', 'photo', 'video', 'sticker', 'voice', 'reaction', 'screenshot', 'proof']) {
      expect(lib.copyableText({ kind, body: 'Sticker: word-slay' })).toBe(null);
    }
    expect(lib.copyableText({ kind: 'text', body: '   ' })).toBe(null);
    expect(lib.copyableText({ kind: 'text', body: null })).toBe(null);
  });

  it('an app build with expo-clipboard copies in one tap', async () => {
    const { lib, calls } = phone();
    expect(lib.CAN_COPY_IN_ONE_TAP).toBe(true);
    expect(await lib.copyText('hello')).toBe('copied');
    expect(calls).toEqual({ copied: ['hello'], builtIn: [], shared: [] });
  });

  it('an app build from before expo-clipboard STILL copies in one tap, with the phone\'s own clipboard – no share sheet', async () => {
    const { lib, calls } = phone({ clipboard: false });
    expect(lib.CAN_COPY_IN_ONE_TAP).toBe(true);
    expect(await lib.copyText('hello')).toBe('copied');
    expect(calls).toEqual({ copied: [], builtIn: ['hello'], shared: [] });
    // expo-clipboard is there but fails: the phone's own clipboard does it.
    const failing = phone({ clipboardFails: true });
    expect(await failing.lib.copyText('hello')).toBe('copied');
    expect(failing.calls).toEqual({ copied: [], builtIn: ['hello'], shared: [] });
  });

  it('only when there is no clipboard at all does the share sheet open (it has Copy)', async () => {
    const { lib, calls } = phone({ clipboard: false, builtIn: false });
    expect(lib.CAN_COPY_IN_ONE_TAP).toBe(false);
    expect(await lib.copyText('hello')).toBe('shared');
    expect(calls).toEqual({ copied: [], builtIn: [], shared: [{ message: 'hello' }] });
    // The sheet was closed without picking anything, or couldn't be shown: nothing happened, and no error.
    expect(await phone({ clipboard: false, builtIn: false, sheet: 'dismissedAction' }).lib.copyText('hello')).toBe('nothing');
    expect(await phone({ clipboard: false, builtIn: false, sheet: 'throws' }).lib.copyText('hello')).toBe('nothing');
    // Both clipboards fail: the sheet.
    expect(await phone({ clipboardFails: true, builtInFails: true }).lib.copyText('hello')).toBe('shared');
    // Asking the phone for its clipboard part blows up: no crash, the sheet.
    const broken = loadLibrary('copyText', { mocks: {
      expo: { requireOptionalNativeModule: () => null },
      'react-native': {
        TurboModuleRegistry: { get: () => { throw new Error('not here'); } },
        Share: { dismissedAction: 'dismissedAction', share: async () => ({ action: 'sharedAction' }) },
      },
    } });
    expect(broken.CAN_COPY_IN_ONE_TAP).toBe(false);
    expect(await broken.copyText('hello')).toBe('shared');
  });

  it('the clipboard part is only loaded behind its guard, and Copy is only in 1-on-1 chats and group chats', () => {
    const lib = text('src/lib/copyText.ts');
    expect(lib).toMatch(/requireOptionalNativeModule\('ExpoClipboard'\)\s*\?[^:]*require\('expo-clipboard'\)\s*:\s*null/);
    expect(files.filter((file) => /from 'expo-clipboard'/.test(text(file)))).toEqual([]);
    // The phone's own clipboard is asked for by name (never `import { Clipboard } from 'react-native'`, which
    // warns and throws where it is missing).
    expect(lib).toContain("TurboModuleRegistry.get('Clipboard')");
    expect(files.filter((file) => /import \{[^}]*\bClipboard\b[^}]*\} from 'react-native'/.test(text(file)))).toEqual([]);
    const users = files.filter((file) => /@\/lib\/copyText/.test(text(file))).sort();
    expect(users).toEqual(['src/app/(app)/chat/[id].tsx', 'src/app/(app)/groups/chat/[id].tsx']);
    // Not the public chat and not comments (the owner: "only for messages in group chats and DMs").
    expect(text('src/app/(app)/public-chat.tsx')).not.toMatch(/copy/i);
    expect(text('src/app/(app)/comments/[postId].tsx')).not.toMatch(/copyText|📋/);
    // The package is at the version this Expo SDK expects.
    expect(JSON.parse(text('package.json')).dependencies['expo-clipboard']).toBe('~58.0.4');
  });
});
