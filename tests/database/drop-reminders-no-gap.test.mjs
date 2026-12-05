// The daily drop alert from the server (supabase/migrations/20270121000000_drop_reminders_no_gap.sql). A phone sets
// its own drop alerts for the day it was last opened and the 6 days after; then the server sends them as a push.
// The server used to count "7 days" in hours, the phone in calendar days – so the first day after the phone's own
// alerts ran out could have no alert at all. Now the server takes over exactly where the phone stops.
// Runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users. No push leaves this machine.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalDatabase, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity; truncate private.drop_reminders_sent;');
  users = await seedUsers(db, 3);
});

// Everything in ONE transaction, so the database's clock stands still: finds a time zone where it is this
// person's drop minute right now, saves their phone as "last checked in `ago` ago", runs the job, and says how many
// alerts went out.
async function runFor(i, ago, { drops = null, withZone = true, runs = 1 } = {}) {
  return db.transaction(async (tx) => {
    const { rows: [zone] } = await tx.query(`
      with clock as (select (now() at time zone 'utc') as utc_now),
      tries as (
        select d as shift,
               (d * 1440 + private.drop_minute((select utc_now from clock)::date + d)
                 - floor(extract(epoch from ((select utc_now from clock) - (select utc_now from clock)::date)) / 60)::int) as offset_minutes
          from generate_series(-1, 1) d
      )
      select offset_minutes from tries where offset_minutes between -720 and 840 order by abs(shift) limit 1`);
    assert.ok(zone, 'there is always a time zone where it is drop time right now');
    await tx.query(`insert into public.push_tokens(token, user_id, platform, utc_offset_minutes, updated_at)
                    values ($1, $2, 'ios', $3, now() - $4::interval)`,
      [`ExponentPushToken[qa${i}]`, users[i], withZone ? zone.offset_minutes : null, ago]);
    if (drops !== null) await tx.query('insert into public.notification_prefs(user_id, drops) values ($1, $2)', [users[i], drops]);
    let sent = 0;
    for (let n = 0; n < runs; n++) sent += (await tx.query('select private.send_drop_reminders() as n')).rows[0].n;
    const pushes = (await tx.query('select body from net.sent order by id')).rows.flatMap((r) => r.body);
    return { sent, pushes };
  });
}

test('The hole is closed: last opened 7 calendar days ago but less than 7 × 24 hours – the server sends the alert', async () => {
  // Opened two hours later in the day than today's drop, a week ago: the phone's own alerts ended yesterday.
  const { sent, pushes } = await runFor(0, '7 days -2 hours');
  assert.equal(sent, 1);
  assert.equal(pushes[0].to, 'ExponentPushToken[qa0]');
  assert.equal(pushes[0].title, '⏰ Peekaboo drop!');
  assert.deepEqual(pushes[0].data, { type: 'drop' });
});

test('No double alert: 6 calendar days ago (even if more than 6 × 24 hours) the phone still has its own alert', async () => {
  assert.equal((await runFor(0, '6 days 5 hours')).sent, 0);
  assert.equal((await runFor(1, '1 hour')).sent, 0);
  assert.equal((await runFor(2, '3 days')).sent, 0);
});

test('Away longer: still one alert a day, up to 45 days – then it stops', async () => {
  assert.equal((await runFor(0, '8 days')).sent, 1);
  assert.equal((await runFor(1, '44 days')).sent, 1);
  assert.equal((await runFor(2, '46 days')).sent, 0);
});

test('Never two on the same day, and the "Drops" switch in Settings is respected', async () => {
  assert.equal((await runFor(0, '9 days', { runs: 3 })).sent, 1);
  const off = await runFor(1, '9 days', { drops: false });
  assert.equal(off.pushes.filter((push) => push.to === 'ExponentPushToken[qa1]').length, 0);
});

test('A phone that never saved its time zone gets none (the server can\'t know its drop time)', async () => {
  assert.equal((await runFor(0, '9 days', { withZone: false })).sent, 0);
});

test('The app can\'t run the job, and it is still on the every-minute timer', async () => {
  const privileges = (await db.query("select has_function_privilege('authenticated', 'private.send_drop_reminders()', 'execute') as authed, has_function_privilege('anon', 'private.send_drop_reminders()', 'execute') as anon")).rows[0];
  assert.deepEqual(privileges, { authed: false, anon: false });
  assert.deepEqual((await db.query("select schedule, command from cron.job where jobname = 'peekaboo-drop-reminders'")).rows,
    [{ schedule: '* * * * *', command: 'select private.send_drop_reminders()' }]);
});
