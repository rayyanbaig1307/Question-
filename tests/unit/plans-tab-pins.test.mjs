// The Plans tab's numbers and call shapes, pinned in both places (18 Dec 2026). The app (src/lib/downNow.ts,
// plans.ts, pullUp.ts) and the server (supabase/migrations/20270214000000_plans_tab.sql) each write down the same
// rules on their own: 3 hours, a place of at most 60 characters, at most 24 hours ahead, 5 minutes either side of
// "now", 12 friends, and the exact names of what set_down / make_plan / invite_to_plan take. If one side changes and
// the other doesn't, a tap fails on the phone with a sentence nobody understands – so this file fails first.
// It only reads the SQL file as text and loads the app's libraries with a pretend server. Nothing talks to a database.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const SQL = readFileSync('supabase/migrations/20270214000000_plans_tab.sql', 'utf8');

// One server function, as written in the SQL file: its arguments (name → type), what it returns, and its body.
function serverFunction(name) {
  const start = SQL.indexOf(`create or replace function public.${name}(`);
  expect(start, `public.${name} is in the SQL file`).toBeGreaterThan(-1);
  expect(SQL.indexOf(`create or replace function public.${name}(`, start + 1), `public.${name} is written once`).toBe(-1);
  const end = SQL.indexOf('$fn$;', start);
  const text = SQL.slice(start, end);
  const head = /\(([^)]*)\)\s*returns\s+(\w+)/.exec(text);
  expect(head, `public.${name} has arguments and an answer`).toBeTruthy();
  const args = head[1].split(',').map((part) => part.trim().split(/\s+/));
  return { args: Object.fromEntries(args.map(([arg, type]) => [arg, type])), names: args.map(([arg]) => arg), returns: head[2], body: text };
}
// Every "interval 'N unit'" in a piece of SQL.
const intervals = (sql) => [...sql.matchAll(/interval '(\d+) (minutes?|hours?|days?)'/g)].map((m) => `${m[1]} ${m[2]}`);

// The app's libraries with a pretend server that only writes down what was asked.
function app() {
  const asked = [];
  const supabase = {
    rpc: async (name, args) => { asked.push({ name, args }); return { data: name === 'invite_to_plan' ? 1 : '2026-12-18T21:00:00.000Z', error: null, status: 200 }; },
    from: () => {
      const rows = Promise.resolve({ data: [], error: null, status: 200 });
      const chain = { select: () => chain, neq: () => chain, eq: () => chain, in: () => chain, order: () => chain, limit: () => rows, then: (...on) => rows.then(...on) };
      return chain;
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel() {},
  };
  const react = { useSyncExternalStore: (_s, read) => read(), useState: (v) => [v, () => {}], useEffect() {} };
  const mocks = {
    react,
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    'expo-crypto': { randomUUID: () => 'phone-made-id' },
    './notifications': { onNotificationArrived: () => () => {} },
  };
  const load = (name) => loadLibrary(name, { supabase, mocks });
  return { asked, downNow: load('downNow'), plans: load('plans'), pullUp: load('pullUp') };
}

describe('the Plans tab: the app and the SQL file say the same', () => {
  it('"I\'m down": set_down(turn_on, expected_user_id) → a time; 3 hours on both sides; 10 turn-ons an hour', async () => {
    const fn = serverFunction('set_down');
    expect(fn.args).toEqual({ turn_on: 'boolean', expected_user_id: 'uuid' });
    expect(fn.returns).toBe('timestamptz');
    const { asked, downNow } = app();
    await downNow.setDown('me', true);
    expect(asked.map((ask) => ask.name)).toEqual(['set_down']);
    expect(Object.keys(asked[0].args)).toEqual(fn.names);
    expect(asked[0].args).toEqual({ turn_on: true, expected_user_id: 'me' });
    // 3 hours: the app's number, the function's own insert, and the table's check.
    expect(downNow.DOWN_HOURS).toBe(3);
    expect(fn.body).toContain(`now() + interval '${downNow.DOWN_HOURS} hours'`);
    expect(SQL).toContain(`check (until > started_at and until <= started_at + interval '${downNow.DOWN_HOURS} hours')`);
    // The older button's 1 hour is not this function's business.
    expect(downNow.DOWN_NOW_HOURS).toBe(1);
    expect(intervals(fn.body).filter((length) => length.endsWith('hours'))).toEqual(['3 hours']);
    expect(downNow.DOWN_NOW_LIMIT).toBe(10);
    expect(fn.body).toContain(`used > ${downNow.DOWN_NOW_LIMIT}`);
  });

  it('a plan for all friends: make_plan(plan, note_text, place_text, starts, expected_user_id) → a time; stays 3 hours; place up to 60; note up to 100', async () => {
    const fn = serverFunction('make_plan');
    expect(fn.args).toEqual({ plan: 'uuid', note_text: 'text', place_text: 'text', starts: 'timestamptz', expected_user_id: 'uuid' });
    expect(fn.returns).toBe('timestamptz');
    const { asked, plans } = app();
    await plans.makePlan('me', { id: 'p1', note: ' 🍔 Food ', place: ' The mall ', startsAt: new Date('2026-12-18T19:00:00.000Z') });
    expect(asked.map((ask) => ask.name)).toEqual(['make_plan']);
    expect(Object.keys(asked[0].args)).toEqual(fn.names);
    expect(asked[0].args).toEqual({ plan: 'p1', note_text: '🍔 Food', place_text: 'The mall', starts: '2026-12-18T19:00:00.000Z', expected_user_id: 'me' });

    expect(plans.PLAN_STAYS_HOURS).toBe(3);
    expect(fn.body).toContain(`ends := start_at + interval '${plans.PLAN_STAYS_HOURS} hours'`);
    expect(SQL).toContain(`expires_at = starts_at + interval '${plans.PLAN_STAYS_HOURS} hours'`); // the table's check
    expect(plans.PLAN_PLACE_MAX).toBe(60);
    expect(SQL).toContain(`add constraint plans_place_length check (char_length(place) <= ${plans.PLAN_PLACE_MAX})`);
    expect(SQL).toContain(`when char_length(place) > ${plans.PLAN_PLACE_MAX} then 'Write a shorter place (up to ${plans.PLAN_PLACE_MAX} characters).'`);
    expect(plans.PLAN_NOTE_MAX).toBe(100);
    expect(fn.body).toContain(`char_length(clean_note) > ${plans.PLAN_NOTE_MAX}`);
    expect(fn.body).toContain(`'Write a short plan (up to ${plans.PLAN_NOTE_MAX} characters).'`);
  });

  it('a plan for picked friends: invite_to_plan(invite_id, friend_ids, note_text, place_text, starts, expected_user_id) → a number; ends after 3 hours; 12 friends; place up to 60', async () => {
    const fn = serverFunction('invite_to_plan');
    expect(fn.args).toEqual({ invite_id: 'uuid', friend_ids: 'uuid[]', note_text: 'text', place_text: 'text', starts: 'timestamptz', expected_user_id: 'uuid' });
    expect(fn.returns).toBe('integer');
    const { asked, pullUp } = app();
    await pullUp.inviteToPlan('me', { id: 'u1', friends: ['bob', 'cara'], note: ' Study ', place: '', startsAt: null });
    expect(asked.map((ask) => ask.name)).toEqual(['invite_to_plan']);
    expect(Object.keys(asked[0].args)).toEqual(fn.names);
    expect(asked[0].args).toEqual({ invite_id: 'u1', friend_ids: ['bob', 'cara'], note_text: 'Study', place_text: '', starts: null, expected_user_id: 'me' });

    expect(pullUp.INVITE_HOURS).toBe(3);
    expect(fn.body).toContain(`start_at + interval '${pullUp.INVITE_HOURS} hours'`);
    expect(SQL).toContain(`ends_at = starts_at + interval '${pullUp.INVITE_HOURS} hours'`); // the table's check (next to the old 6)
    expect(pullUp.PULL_UP_HOURS).toBe(6);
    expect(SQL).toContain(`ends_at = starts_at + interval '${pullUp.PULL_UP_HOURS} hours'`);
    expect(pullUp.PULL_UP_MAX_FRIENDS).toBe(12);
    expect(fn.body).toContain(`cardinality(wanted) > ${pullUp.PULL_UP_MAX_FRIENDS}`);
    expect(fn.body).toContain(`'You can invite up to ${pullUp.PULL_UP_MAX_FRIENDS} friends at a time.'`);
    expect(pullUp.PULL_UP_PLACE_MAX).toBe(60);
    expect(SQL).toContain(`add constraint pull_ups_place_length check (char_length(place) <= ${pullUp.PULL_UP_PLACE_MAX})`);
    expect(pullUp.PULL_UP_NOTE_MAX).toBe(100);
    expect(fn.body).toContain(`char_length(clean_note) > ${pullUp.PULL_UP_NOTE_MAX}`);
  });

  it('when: at most 24 hours ahead and 5 minutes either side of "now" – the same for BOTH kinds, in the SQL and in planWhenProblem', () => {
    const { plans } = app();
    expect(plans.PLAN_AHEAD_HOURS).toBe(24);
    expect(plans.PLAN_NOW_SLACK_MINUTES).toBe(5);
    for (const name of ['make_plan', 'invite_to_plan']) {
      const { body } = serverFunction(name);
      expect(body, name).toContain(`if start_at > now() + interval '${plans.PLAN_AHEAD_HOURS} hours' then`);
      expect(body, name).toContain("raise exception 'Pick a time in the next 24 hours.';");
      expect(body, name).toContain(`if start_at < now() - interval '${plans.PLAN_NOW_SLACK_MINUTES} minutes' then`);
      expect(body, name).toContain(`if start_at <= now() + interval '${plans.PLAN_NOW_SLACK_MINUTES} minutes' then`);
      // Nothing in either function allows days ahead (the older send_pull_up's 3 days must not creep in).
      expect(intervals(body).filter((length) => /day/.test(length)), name).toEqual([]);
    }
    // The app says the same sentence as the server, and stops both kinds at the same point.
    expect(plans.PLAN_WHEN_WORDS.far).toBe('Pick a time in the next 24 hours.');
    const now = Date.parse('2026-12-18T18:00:00.000Z');
    const hours = (n) => new Date(now + n * 3_600_000);
    for (const allFriends of [true, false]) {
      expect(plans.planWhenProblem(hours(plans.PLAN_AHEAD_HOURS - 1), now, allFriends)).toBe(null);
      expect(plans.planWhenProblem(hours(plans.PLAN_AHEAD_HOURS), now, allFriends)).toBe('far');
      expect(plans.planWhenProblem(hours(plans.PLAN_AHEAD_HOURS + 1), now, allFriends)).toBe('far');
    }
  });

  it('the three calls are only for logged-in people, and the SQL file has no other new call the app does not know', () => {
    for (const [name, types] of [['set_down', 'boolean, uuid'], ['make_plan', 'uuid, text, text, timestamptz, uuid'], ['invite_to_plan', 'uuid, uuid[], text, text, timestamptz, uuid']]) {
      expect(SQL, name).toContain(`revoke all on function public.${name}(${types}) from public, anon, authenticated;`);
      expect(SQL, name).toContain(`grant execute on function public.${name}(${types}) to authenticated;`);
    }
    const made = [...new Set([...SQL.matchAll(/create or replace function public\.(\w+)\(/g)].map((m) => m[1]))].sort();
    expect(made).toEqual(['answer_pull_up', 'invite_to_plan', 'join_plan', 'make_plan', 'report_plan', 'set_down']);
  });
});

describe('one note about the server, read by all three buttons', () => {
  it('the note lives in plans.ts (no new file for pullUp.ts or plans.ts to import); "I\'m down", "Make a plan" and "Pick friends" each read it and forget their own "not here" when the app comes back', () => {
    const plans = readFileSync('src/lib/plans.ts', 'utf8');
    const pullUp = readFileSync('src/lib/pullUp.ts', 'utf8');
    const downNow = readFileSync('src/lib/downNow.ts', 'utf8');
    const todays = readFileSync('src/lib/todaysPlans.ts', 'utf8');
    for (const name of ['plansTabHere', 'plansTabUnknown', 'recheckPlansTab', 'subscribePlansTab', 'plansTabVersion']) {
      expect(plans, name).toContain(`export function ${name}(`);
    }
    // "Make a plan": the note, and its own missing call.
    expect(plans).toContain('canMake: plansTabHere() && !noMakePlan');
    // "I'm down": the note, and its own missing call – both forgotten on coming back.
    expect(downNow).toMatch(/import \{[^}]*plansTabHere[^}]*recheckPlansTab[^}]*\} from '\.\/plans';/);
    expect(downNow).toContain('canTurnOn: plansTabHere() && !noSetDown');
    expect(downNow).toContain('recheckPlansTab();');
    expect(downNow).toMatch(/if \(noSetDown\) \{\s+noSetDown = false;/);
    // "Pick friends": the note (in useTodaysPlans), and pullUp.ts's own missing call – forgotten on coming back.
    expect(todays).toContain('canMakeForPicked: pullUps.available && pullUps.canInvite && plansTabHere()');
    expect(pullUp).toContain('canInvite: !noInviteToPlan');
    expect(pullUp).toMatch(/if \(noInviteToPlan\) \{\s+noInviteToPlan = false;/);
    // pullUp.ts and plans.ts are loaded by other tests with a fixed list of stand-ins: they must not import anything new.
    const imports = (source) => [...source.matchAll(/^import .* from '(\.\/[^']+)';$/gm)].map((m) => m[1]).sort();
    expect(imports(pullUp)).toEqual(['./drop', './errors', './notifications', './safety', './supabase', './types']);
    expect(imports(plans)).toEqual(['./errors', './notifications', './pullUp', './safety', './supabase', './types']);
  });
});
