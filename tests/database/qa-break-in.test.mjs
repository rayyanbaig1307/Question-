// The break-in test (QA pass, 6 Dec 2026).
// Made-up people – an adult stranger, a blocked person, a 15-year-old stranger, a friend of a friend and someone
// who isn't logged in – try to read, change and fake everything that belongs to two made-up victims (an adult and
// a 16-year-old with private accounts). Every private thing carries a tag that says who may see it
// (tests/database/qa-world.mjs), so a leak shows up by itself.
// It also checks the locks added by supabase/migrations/20270125000000_qa_hardening.sql.
// Everything runs in a local, in-memory PostgreSQL (PGlite) with all migrations. Nothing here talks to a live project.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWorld, leaks, id, LETTERS } from './qa-world.mjs';

let db; let who; let ids; let numbers; let N;
before(async () => {
  const world = await buildWorld();
  assert.deepEqual(world.problems, [], 'the made-up world loads');
  ({ db, who, ids, numbers, named: N } = world);
});
after(async () => { await db?.close(); });

const ROLLBACK = Symbol('rollback');
// Runs one statement as a person ('-' = not logged in) and undoes it. Gives the rows, or the error text.
async function as(letter, sql, args = [], { keep = false } = {}) {
  let out;
  try {
    await db.transaction(async (tx) => {
      const role = letter === '-' ? 'anon' : 'authenticated';
      await tx.exec(`set local role ${role}`);
      await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true)", [letter === '-' ? '' : who[letter], role]);
      try { out = (await tx.query(sql, args)).rows; } catch (error) { out = `ERR ${error.code ?? ''} ${error.message}`; throw ROLLBACK; }
      if (!keep) throw ROLLBACK;
    });
  } catch (error) { if (error !== ROLLBACK) throw error; }
  return out;
}
const refused = (result) => typeof result === 'string' || result.length === 0;
const tables = async (schema = 'public') => (await db.query(
  `select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind = 'r' order by 1`, [schema])).rows.map((r) => r.t);

test('the right people DO see things (so "nobody else can" means something)', async () => {
  for (const [letter, table, needle] of [
    ['f', 'posts', 'canary_vf_pv2'], ['f', 'posts', 'canary_vf_pv3'], ['t', 'posts', 'canary_vt_pv5'], ['p', 'posts', 'canary_vftp_pv1'],
    ['f', 'stories', 'canary_vf_sv2'], ['f', 'messages', 'canary_vf_dm1'], ['f', 'locations', '12.345678'], ['f', 'locations', '23.456789'],
    ['t', 'group_messages', 'canary_vtf_gmsg'], ['f', 'plans', 'canary_vftp_plan'], ['f', 'pull_ups', 'canary_vf_pullup'],
    ['f', 'comments', 'canary_vf_comment'], ['v', 'keeps', 'canary_v_keep'], ['v', 'age_checks', '1990-05-06'], ['v', 'profile_socials', 'canary_vftp_snapname'],
  ]) {
    const rows = await as(letter, `select to_jsonb(x) as j from public.${table} x`);
    assert.ok(JSON.stringify(rows).includes(needle), `${letter} can see ${needle} in ${table}`);
  }
  assert.match(JSON.stringify(await as('f', 'select socials_of($1) as j', [N.V])), /canary_vftp_snapname/);
  assert.match(JSON.stringify(await as('f', 'select check_ins_feed() as j')), /canary_vftp_area/);
});

test('nobody can read a private thing that was not shared with them, from any table', async () => {
  const found = [];
  for (const letter of ['a', 'b', 'k', 'x', 'f', 't', 'h', '-']) {
    for (const t of await tables()) {
      const rows = await as(letter, `select to_jsonb(x) as j from public.${t} x`);
      if (typeof rows === 'string') continue;
      if (letter === '-' && rows.length) found.push(`not logged in can read ${rows.length} rows of ${t}`);
      for (const leak of leaks(JSON.stringify(rows), letter, numbers)) found.push(`${letter} reads ${leak} in ${t}`);
    }
  }
  assert.deepEqual(found, []);
});

test('the behind-the-scenes tables cannot be read by the app at all', async () => {
  for (const letter of ['a', '-']) {
    for (const t of await tables('private')) {
      const rows = await as(letter, `select count(*) from private.${t}`);
      assert.equal(typeof rows, 'string', `${letter} is refused private.${t}`);
    }
  }
});

test('ghost mode: a friend cannot see where you are, in the table or in the map answers', async () => {
  // Hal is the stranger's FRIEND, has a saved spot and has location sharing off.
  assert.deepEqual(await as('a', 'select user_id from locations'), []);
  const spots = await as('f', 'select user_id from locations order by 1');
  assert.deepEqual(spots.map((r) => r.user_id).sort(), [N.V, N.T].sort(), 'a friend of people who share sees them');
  assert.ok(refused(await as('a', 'update locations set latitude = 1 where user_id = $1 returning 1', [N.H])));
});

test('photo and video files open only for the people the post, story or chat was shared with', async () => {
  const paths = (await db.query(`select media_path as p from posts union select blur_path from posts where blur_path is not null
    union select media_path from stories union select media_path from messages where media_path is not null
    union select media_path from group_messages where media_path is not null union select media_path from keeps`)).rows.map((r) => r.p);
  assert.ok(paths.length >= 14);
  for (const path of paths) {
    const allowed = path.match(/canary_([a-z]+)_/)[1];
    for (const letter of LETTERS) {
      const rows = await as(letter, 'select private.can_read_media($1) as ok', [path]);
      if (!allowed.includes(letter)) assert.equal(rows[0].ok, false, `${letter} must not open ${path}`);
    }
    assert.equal((await as('v', 'select private.can_read_media($1) as ok', [path]))[0].ok || path.includes(N.T), true, `the owner opens ${path}`);
  }
  for (const letter of ['a', 'b', 'k', 'x', 'h']) {
    assert.equal((await as(letter, 'select private.can_read_check_in_photo($1) as ok', [`${N.V}/canary_vftp_ci.jpg`]))[0].ok, false);
  }
});

test('nobody can change or delete a row that is not theirs', async () => {
  const touched = [];
  for (const letter of ['a', 'b', 'k', '-']) {
    const mine = letter === '-' ? 'nobody' : who[letter];
    for (const t of await tables()) {
      const cols = (await db.query(`select column_name as c from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`, [t])).rows.map((r) => r.c);
      for (const c of cols) {
        const rows = await as(letter, `update public.${t} x set ${c} = ${c} where to_jsonb(x)::text not like $1 returning 1`, [`%${mine}%`]);
        if (typeof rows !== 'string' && rows.length) touched.push(`${letter} updated ${t}.${c}`);
      }
      const gone = await as(letter, `delete from public.${t} x where to_jsonb(x)::text not like $1 returning 1`, [`%${mine}%`]);
      if (typeof gone !== 'string' && gone.length) touched.push(`${letter} deleted from ${t}`);
    }
  }
  assert.deepEqual(touched, []);
});

test('nobody can add a row in someone else\'s name, or act on things they cannot see', async () => {
  const fresh = () => id(900000 + Math.floor(Math.random() * 99999));
  const tries = {
    'a message in someone else\'s name': ["insert into messages (sender_id, recipient_id, kind, body) values ($1, $2, 'text', 'hi') returning 1", [N.F, N.V]],
    'a message to someone who is not a friend': ["insert into messages (sender_id, recipient_id, kind, body) values ($1, $2, 'text', 'hi') returning 1", [N.A, N.V]],
    'a message to an under-18 who is not a friend': ["insert into messages (sender_id, recipient_id, kind, body) values ($1, $2, 'text', 'hi') returning 1", [N.A, N.T]],
    'a group message in a group you are not in': ["insert into group_messages (group_id, sender_id, kind, body) values ($1, $2, 'text', 'hi') returning 1", [N.G1, N.A]],
    'a post in someone else\'s name': ['insert into posts (user_id, media_path) values ($1, $2) returning 1', [N.V, `${N.V}/posts/x.jpg`]],
    'a post that points at someone else\'s file': ['insert into posts (user_id, media_path) values ($1, $2) returning 1', [N.A, `${N.V}/posts/canary_vf_pv2.jpg`]],
    'a story in someone else\'s name': ['insert into stories (user_id, media_path) values ($1, $2) returning 1', [N.V, `${N.V}/stories/x.jpg`]],
    'a like on a post you cannot see': ['insert into likes (post_id, user_id) values ($1, $2) returning 1', [N.pv2, N.A]],
    'a like in someone else\'s name': ['insert into likes (post_id, user_id) values ($1, $2) returning 1', [N.pv2, N.V]],
    'a comment on a post you cannot see': ["insert into comments (post_id, user_id, body) values ($1, $2, 'hi') returning 1", [N.pv2, N.A]],
    'a reaction in someone else\'s chat': ["insert into message_reactions (message_id, user_id, emoji) values ($1, $2, '❤️') returning 1", [N.m1, N.A]],
    'a story view on a story you cannot see': ['insert into story_views (story_id, viewer_id) values ($1, $2) returning 1', [N.sv1, N.A]],
    'a "peeked" mark written straight into the table': ['insert into drop_views (post_id, viewer_id, revealed) values ($1, $2, true) returning 1', [N.pv4, N.A]],
    'a friendship made in someone else\'s name': ["insert into friendships (requester_id, addressee_id, status, accepted_at) values ($1, $2, 'accepted', now()) returning 1", [N.V, N.A]],
    'yourself on someone\'s close friends list': ['insert into close_friends (owner, friend) values ($1, $2) returning 1', [N.V, N.A]],
    'yourself on someone\'s "specific people" list': ['insert into audience_people (list_id, owner, member) values ($1, $2, $3) returning 1', [N.L1, N.V, N.A]],
    'yourself into a group': ["insert into peek_group_members (group_id, user_id, joined_day) values ($1, $2, current_date) returning 1", [N.G1, N.A]],
    'a block in someone else\'s name': ['insert into blocks (blocker_id, blocked_id) values ($1, $2) returning 1', [N.V, N.F]],
    'a spot on the map for someone else': ['insert into locations (user_id, latitude, longitude) values ($1, 1, 1) returning 1', [N.H]],
    'free Peekaboo+': ["insert into plus_members (user_id, expires_at) values ($1, now() + interval '10 years') returning 1", [N.A]],
    'a new birthday written straight into the table': ["insert into age_checks (user_id, birthday) values ($1, '1990-01-01') returning 1", [N.A]],
    'tomorrow\'s dare': ['insert into daily_dares (day, idea_id) values (current_date + 1, $1) returning 1', [N.idea]],
    'a report in someone else\'s name': ["insert into reports (reporter_id, content_type, content_id, reason) values ($1, 'user', $2, 'spam') returning 1", [N.V, N.F]],
    'a push token for someone else': ["insert into push_tokens (token, user_id, platform) values ('ExponentPushToken[x]', $1, 'ios') returning 1", [N.V]],
    'a keep in someone else\'s folder': ["insert into keeps (user_id, media_path, media_type) values ($1, $2, 'photo') returning 1", [N.A, `${N.V}/keeps/canary_v_keep.jpg`]],
    'a public chat message (the room is closed)': ["insert into public_messages (kind, body) values ('text', 'hi') returning 1", []],
  };
  for (const [what, [sql, args]] of Object.entries(tries)) {
    const result = await as('a', sql, args);
    assert.equal(typeof result, 'string', `refused: ${what} (got ${JSON.stringify(result)})`);
  }
  void fresh;
});

test('you cannot cheat with your own rows either', async () => {
  // a post can't be moved into today's drop or dare, back-dated, or given away
  const moved = await as('v', "update posts set drop_day = current_date, drop_late_seconds = 0, dare_day = current_date, created_at = now() - interval '300 days' where id = $1 returning drop_day, dare_day, created_at", [N.pv1]);
  assert.equal(moved[0].drop_day, null);
  assert.equal(moved[0].dare_day, null);
  assert.ok(Date.now() - new Date(moved[0].created_at).getTime() < 3600e3);
  assert.equal(typeof await as('v', 'update posts set user_id = $2 where id = $1 returning 1', [N.pv1, N.T]), 'string');
  // a dare idea can't arrive already voted up and approved
  const idea = await as('a', "insert into dare_ideas (user_id, text, votes, approved_at, hidden) values ($1, 'do ten star jumps', 9999, now(), false) returning votes, approved_at", [N.A]);
  assert.deepEqual(idea, [{ votes: 0, approved_at: null }]);
  // a message can't be back-dated or arrive already "done"
  const message = await as('v', "insert into messages (sender_id, recipient_id, kind, body, created_at, dare_state, saved_at) values ($1, $2, 'dare', 'do a dance', now() - interval '30 days', 'done', now()) returning created_at, dare_state, saved_at", [N.V, N.F]);
  assert.ok(Date.now() - new Date(message[0].created_at).getTime() < 3600e3);
  assert.equal(message[0].dare_state, null);
  assert.equal(message[0].saved_at, null);
  // nobody edits a sent message, and a story can't outlive a day
  assert.deepEqual(await as('f', "update messages set body = 'edited' where id = $1 returning 1", [N.m1]), []);
  const story = await as('v', "insert into stories (user_id, media_path, expires_at) values ($1, $2, now() + interval '10 years') returning expires_at", [N.V, `${N.V}/stories/x.jpg`]);
  assert.ok(new Date(story[0].expires_at).getTime() - Date.now() < 25 * 3600e3);
  // Plus can't be stretched by its owner
  assert.equal(typeof await as('p', "update plus_members set expires_at = now() + interval '10 years' where user_id = $1 returning 1", [N.P]), 'string');
  assert.deepEqual(await as('a', 'select is_plus($1) as plus', [N.A]), [{ plus: false }]);
});

test('under-18s: no hit ups either way, no public chat, and an adult stranger\'s request must be accepted', async () => {
  assert.match(await as('a', "select hit_up($1, 'hey') as j", [N.T]), /aren't available/);
  assert.match(await as('k', "select hit_up($1, 'hey') as j", [N.V]), /18 and over/);
  assert.match(await as('b', "select hit_up($1, 'hey') as j", [N.V]), /aren't available/);
  assert.deepEqual(await as('a', 'select hit_up_status($1) as j', [N.T]), [{ j: 'unavailable' }]);
  assert.deepEqual(await as('a', 'select send_friend_request($1) as j', [N.T]), [{ j: 'pending' }]);
  assert.match(await as('b', 'select send_friend_request($1) as j', [N.V]), /cannot add/);
  assert.deepEqual(await as('k', 'select public_chat_status() as j'), [{ j: 'closed' }]);
  assert.equal(typeof await as('k', "insert into public_messages (kind, body) values ('text', 'hi') returning 1"), 'string');
  // a stranger learns nothing about a private account's friends or links, and a blocked person can't find it
  assert.deepEqual(await as('a', 'select id from friends_of($1)', [N.T]), []);
  assert.deepEqual(await as('a', 'select socials_of($1) as j', [N.V]), [{ j: null }]);
  assert.deepEqual(await as('b', 'select id from profiles where id = $1', [N.V]), []);
});

test('calling every server function with the victims\' ids leaks nothing and writes nothing of theirs', async () => {
  const fns = (await db.query(`select p.proname as name, p.proargnames as names, p.pronargs as n,
      (select array_agg(format_type(t, null) order by ord) from unnest(p.proargtypes::oid[]) with ordinality as a(t, ord)) as types
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.prokind = 'f' and has_function_privilege('authenticated', p.oid, 'execute') order by 1, 2`)).rows;
  assert.ok(fns.length > 100);
  const everyId = [...new Set(Object.values(ids).flat())];
  const postRows = (await db.query('select to_jsonb(p) as j from posts p')).rows.map((r) => JSON.stringify(r.j));
  const pick = (list, turn) => list[turn % list.length];
  const found = [];
  for (const letter of ['a', 'b', 'k']) {
    for (const fn of fns) {
      const names = (fn.names ?? []).slice(0, fn.n);
      // 12 rounds, each with a different mix of the victims' ids
      for (let turn = 0; turn < 12; turn += 1) {
        const args = names.map((name, i) => {
          const type = fn.types[i];
          if (type === 'uuid') return name === 'expected_user_id' ? who[letter] : pick(everyId, turn * 7 + i * 13 + name.length);
          if (type === 'uuid[]') return pick([[N.V], [N.T], [N.V, N.T, N.F]], turn);
          if (type === 'text') return pick({ invite_code: ['BCDFGHJKLM'], push_token: ['ExponentPushToken[canary_v_push]'], object_name: [`${N.V}/snaps/canary_vf_snap.jpg`], kind: ['post', 'story', 'chat'], name: ['qa_user_0'] }[name] ?? ['hello'], turn);
          if (type === 'text[]') return ['one', 'two'];
          if (type === 'boolean') return turn % 2 === 0;
          if (type === 'integer') return 1;
          if (type === 'date') return new Date().toISOString().slice(0, 10);
          if (type === 'timestamp with time zone') return new Date(Date.now() + 3600e3).toISOString();
          if (type === 'double precision') return 1.5;
          if (type === 'posts') return pick(postRows, turn);
          return null;
        });
        const params = names.map((name, i) => `${name} := ${fn.types[i] === 'posts' ? `jsonb_populate_record(null::public.posts, $${i + 1}::jsonb)` : `$${i + 1}::${fn.types[i]}`}`).join(', ');
        const rows = await as(letter, `select to_jsonb(x) as j from public.${fn.name}(${params}) x`, args);
        if (typeof rows === 'string') continue;
        for (const leak of leaks(JSON.stringify(rows), letter, numbers)) found.push(`${letter}: ${fn.name} gave ${leak}`);
        if (names.length === 0) break;
      }
    }
  }
  assert.deepEqual([...new Set(found)], []);
});

test('someone who is not logged in can call no function and touch no table', async () => {
  const callable = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`)).rows.map((r) => r.proname);
  assert.deepEqual(callable, []);
  // the helper functions live in the private area, which someone not logged in cannot even enter
  assert.deepEqual((await db.query("select has_schema_privilege('anon', 'private', 'usage') as can_enter")).rows, [{ can_enter: false }]);
  const open = (await db.query(`select table_schema || '.' || table_name || ':' || privilege_type as k from information_schema.role_table_grants
    where grantee in ('anon', 'PUBLIC') and table_schema in ('public', 'private') order by 1`)).rows.map((r) => r.k);
  assert.deepEqual(open, []);
  assert.match(await as('-', "select username_available('someone')"), /permission denied/);
  // …and the app still can, once logged in
  assert.deepEqual(await as('a', "select username_available('qa_user_0') as free"), [{ free: false }]);
});

test('every table has row level security on, and the app login can never empty one', async () => {
  const off = (await db.query(`select n.nspname || '.' || c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and c.relkind = 'r' and not c.relrowsecurity order by 1`)).rows.map((r) => r.t);
  assert.deepEqual(off, []);
  const risky = (await db.query(`select table_schema || '.' || table_name || ':' || privilege_type as k from information_schema.role_table_grants
    where grantee = 'authenticated' and table_schema in ('public', 'private') and privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER') order by 1`)).rows.map((r) => r.k);
  assert.deepEqual(risky, []);
  const writes = (await db.query(`select table_name || ':' || privilege_type as k from information_schema.role_table_grants
    where grantee = 'authenticated' and table_schema = 'public' and table_name in ('plus_members', 'age_checks') and privilege_type <> 'SELECT' order by 1`)).rows.map((r) => r.k);
  assert.deepEqual(writes, []);
  assert.equal((await db.query('select count(*)::int as n from private.plus_events')).rows[0].n, 0, 'the server still reads its own tables');
});

test('the day an account was made cannot be changed by its owner (the dashboard still can)', async () => {
  const before = (await db.query('select created_at from profiles where id = $1', [N.V])).rows[0].created_at;
  const tried = await as('v', "update profiles set created_at = now() - interval '10 years', bio = 'new bio' where id = $1 returning created_at, bio", [N.V], { keep: true });
  assert.equal(new Date(tried[0].created_at).getTime(), new Date(before).getTime());
  assert.equal(tried[0].bio, 'new bio', 'the rest of the edit is saved');
  await db.query("update profiles set created_at = created_at - interval '1 day' where id = $1", [N.V]);
  const after = (await db.query('select created_at from profiles where id = $1', [N.V])).rows[0].created_at;
  assert.equal(new Date(before).getTime() - new Date(after).getTime(), 24 * 3600e3);
});

test('adding people has a speed limit (100 an hour, 250 a day) – the server is not limited', async () => {
  // The stranger already added 1 person (Hal). 98 more in the last hour, written by the server (which is not
  // limited, even though they are many) makes 99.
  await db.exec('set session_replication_role = replica');
  for (let i = 0; i < 98; i += 1) {
    const other = id(500000 + i);
    await db.query("insert into auth.users (id, email) values ($1, $2)", [other, `bulk${i}@example.invalid`]);
    await db.query("insert into profiles (id, username, display_name) values ($1, $2, 'Bulk') on conflict do nothing", [other, `bulk_${i}`]);
    await db.query('insert into friendships (requester_id, addressee_id) values ($1, $2)', [N.A, other]);
    // Since 20270203000000_safety_fixes.sql the limit counts every request sent (also ones taken back) in its own list.
    await db.query('insert into private.friend_request_tries (requester_id, addressee_id, tried_at) values ($1, $2, clock_timestamp())', [N.A, other]);
  }
  await db.query('insert into private.friend_request_tries (requester_id, addressee_id, tried_at) values ($1, $2, clock_timestamp())', [N.A, N.H]);
  await db.exec('set session_replication_role = origin');
  // the 100th goes through, the 101st is told to slow down
  assert.deepEqual(await as('a', 'select send_friend_request($1) as j', [N.V], { keep: true }), [{ j: 'pending' }]);
  assert.match(await as('a', 'select send_friend_request($1) as j', [N.P]), /Slow down/);
  // someone else is not affected, and saying yes to a request is never limited
  // (an adult's public account: a follow plus a friend request since 20270202000000_follows.sql)
  assert.deepEqual(await as('k', 'select send_friend_request($1) as j', [N.P]), [{ j: 'pending' }]);
  assert.notEqual(typeof await as('v', 'select respond_to_friend_request((select id from friendships where requester_id = $1 and addressee_id = $2), true)', [N.A, N.V]), 'string');
  // a day later the count starts again
  await db.query("update private.friend_request_tries set tried_at = tried_at - interval '2 hours' where requester_id = $1", [N.A]);
  assert.deepEqual(await as('a', 'select send_friend_request($1) as j', [N.P]), [{ j: 'pending' }]);
});
