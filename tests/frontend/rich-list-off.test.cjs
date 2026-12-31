const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPure, readSource } = require('./harness.cjs');

// 👑 The rich list is switched off in the app (the owner, 29 Dec 2026: "remove the rich list leaderboards").
// The other tests load the screens with the switch ON; this one checks the app itself has it OFF and that
// every way in looks at the switch.
test('the rich list is switched off, and every way in asks the switch', () => {
  assert.equal(loadPure('src/lib/richList.ts').RICH_LIST_SHOWN, false);
  assert.match(readSource('src/app/(app)/coins/index.tsx'), /\.\.\.\(RICH_LIST_SHOWN \? \[\{ title: '👑 Rich list'/);
  assert.match(readSource('src/app/(app)/communities/[id].tsx'), /coinsHere && RICH_LIST_SHOWN \?/);
  assert.match(readSource('src/app/(app)/rich-list.tsx'), /if \(!coinsHere \|\| !RICH_LIST_SHOWN\)/);
  assert.match(readSource('src/components/coins/ProfileRichBadge.tsx'), /useCoinsHere\(\) && RICH_LIST_SHOWN/);
});
