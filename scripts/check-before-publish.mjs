#!/usr/bin/env node
// Run this BEFORE every `eas update` (the owner, 19 Dec 2026: "this is the second time I noticed this glitch").
//
//   node scripts/check-before-publish.mjs testing        (or: production)
//
// Why: two sessions on two branches both sent updates to the same channel, and the second one took the first one's
// new features off the phones. This asks Expo which commit the newest update on that channel was built from, and
// stops (exit code 1) unless that commit is already part of what you are about to publish (your HEAD).
// When it stops: merge the branch it names into yours, test, and run it again.
// Needs EXPO_TOKEN (in a cloud session: EXPO_TOKEN=proxy-injected). Reads only; it publishes nothing.

import { execFileSync } from 'node:child_process';

const channel = process.argv[2];
if (!channel) {
  console.error('Say which channel: node scripts/check-before-publish.mjs testing');
  process.exit(2);
}

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const eas = (...args) => JSON.parse(run('npx', ['-y', 'eas-cli@27.1.0', ...args, '--json']));

const newest = eas('update:list', '--branch', channel, '--limit', '1', '--non-interactive').currentPage?.[0];
if (!newest) {
  console.log(`Nothing on "${channel}" yet – safe to publish.`);
  process.exit(0);
}
const groups = eas('update:view', newest.group);
const commit = (Array.isArray(groups) ? groups : [groups]).map((update) => update.gitCommitHash).find(Boolean);
if (!commit) {
  console.error(`The newest update on "${channel}" (${newest.group}) has no commit recorded. Check by hand before publishing.`);
  process.exit(1);
}

try { run('git', ['fetch', '--quiet', 'origin']); } catch { /* offline: use what is here */ }

let inside = false;
try {
  run('git', ['merge-base', '--is-ancestor', commit, 'HEAD']);
  inside = true;
} catch { /* not an ancestor, or unknown here */ }

if (inside) {
  console.log(`OK: the newest update on "${channel}" (commit ${commit.slice(0, 7)}) is already in what you are publishing.`);
  process.exit(0);
}

let where = '';
try { where = run('git', ['branch', '-r', '--contains', commit]).trim(); } catch { /* unknown commit */ }
console.error(
  [
    `STOP: the newest update on "${channel}" was built from commit ${commit.slice(0, 7)}, which is NOT in your HEAD.`,
    `Publishing now would take that work off the phones (${newest.message}).`,
    where ? `It is on: ${where.split('\n').map((line) => line.trim()).join(', ')} – merge that into your branch first.` : 'That commit is not on any branch here – find it before publishing.',
  ].join('\n'),
);
process.exit(1);
