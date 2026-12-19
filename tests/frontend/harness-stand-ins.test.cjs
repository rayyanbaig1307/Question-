const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadScreen, readSource } = require('./harness.cjs');

// 🧰 Every screen test loads its screen with loadScreen (harness.cjs), which only knows the modules it has a
// stand-in for. A screen that starts importing a new file breaks every test of that screen with "Missing isolated
// test mock for …" (it happened with @/lib/accountPrivacy on pull-up.test.cjs and settings.test.cjs). These new
// shared files have a stand-in for EVERY screen, and this test keeps it that way.
const SHARED = ['@/lib/accountPrivacy', '@/lib/myBirthday', '@/components/home/plans/mapPreview'];

const root = path.resolve(__dirname, '../..');
function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [path.relative(root, full)] : [];
  });
}

test('every screen that imports one of the new shared files gets a stand-in from the harness by itself', () => {
  const users = sourceFiles(path.join(root, 'src')).filter((file) => SHARED.some((name) => readSource(file).includes(`from '${name}'`)));
  assert.ok(users.length >= 6, `found ${users.length}`);
  for (const name of SHARED) {
    // A tiny screen that only imports it: loadScreen must not say "Missing isolated test mock".
    const probe = path.join('tests', 'frontend', `.probe-${process.pid}.tsx`);
    fs.writeFileSync(path.join(root, probe), `import * as shared from '${name}';\nexport const loaded = Object.keys(shared).length;\n`);
    try {
      const screen = loadScreen(probe);
      assert.ok(screen.exports.loaded > 0, `${name} has a stand-in`);
    } finally {
      fs.rmSync(path.join(root, probe), { force: true });
    }
  }
});
