import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { asUser, friend } from '../database/local-db.mjs';
import { startLocalRest } from './runtime.mjs';
import { createClient } from '@supabase/supabase-js';
import { loadLibrary } from '../unit/libHarness.mjs';

const original = process.env.QA_ORIGINAL === '1';
const stress = process.env.QA_STRESS === '1';
const writeRequests = stress ? 2400 : 240;
const writeConcurrency = stress ? 64 : 24;
const readRequests = stress ? 10000 : 1000;
const readConcurrency = stress ? 128 : 32;
const runtime = await startLocalRest({ includeFixes: !original, syntheticUsers: stress ? 100 : 40 });
const { users, db, request, token } = runtime;
const checks = [];
const metrics = [];
const knownIssues = [];
let post, message, group, groupMessage;
const own = (index, sql, params = []) => asUser(db, users[index], tx => tx.query(sql, params));
const check = async (name, fn) => {
  try { await fn(); checks.push({ name, passed: true }); console.log(`PASS ${name}`); }
  catch (error) { checks.push({ name, passed: false, error: error.message }); console.log(`FAIL ${name}: ${error.message}`); }
};
try {
  post = (await own(0, 'insert into posts(user_id,media_path,caption) values($1,$2,$3) returning id', [users[0], `${users[0]}/posts/rest.jpg`, 'REST fixture'])).rows[0].id;
  message = (await own(0, "insert into messages(sender_id,recipient_id,kind,body) values($1,$2,'text','private hello') returning id", [users[0], users[1]])).rows[0].id;
  await friend(db, users[4], users[5]);
  group = (await own(4, "select create_peek_group('REST test group',$1::uuid[],current_date) as id", [[users[5]]])).rows[0].id;
  groupMessage = (await own(4, "insert into group_messages(group_id,sender_id,body) values($1,$2,'group secret') returning id", [group, users[4]])).rows[0].id;

  await check('valid signed JWT reads its authorized public data', async () => {
    const result = await request(`posts?id=eq.${post}`);
    assert.equal(result.status, 200); assert.equal(result.data[0].id, post);
  });
  await check('anonymous request cannot read profile rows', async () => {
    // Not logged in: no access to the table at all (QA pass, 6 Dec 2026), so PostgREST says 401, not an empty list.
    const result = await request('profiles?select=id', { user: null });
    assert.ok([401, 403].includes(result.status), `status ${result.status}`);
  });
  for (const [name, jwt] of [
    ['expired token', token(0, { exp: Math.floor(Date.now()/1000)-300 })],
    ['future token', token(0, { nbf: Math.floor(Date.now()/1000)+300 })],
    ['wrong signature', token(0, {}, 'different-local-test-key-which-is-long-enough')],
    ['malformed token', 'not-a-jwt'],
    ['forged service role without signature', token(0).replace(/\.[^.]+$/, '.forged')],
  ]) {
    await check(`real HTTP gateway rejects ${name}`, async () => {
      const result = await request('profiles?select=id', { jwt });
      assert.equal(result.status, 401); assert.equal(Array.isArray(result.data), false);
    });
  }
  await check('authenticator cannot assume ungranted service role', async () => {
    const result = await request('profiles?select=id', { jwt: token(0, { role: 'service_role' }) });
    assert.equal(result.status, 403);
  });
  await check('other account cannot update profile through HTTP', async () => {
    const result = await request(`profiles?id=eq.${users[0]}`, { user: 2, method: 'PATCH', body: { bio: 'stolen' }, headers: { Prefer: 'return=representation' } });
    assert.equal(result.status, 200); assert.deepEqual(result.data, []);
    assert.equal((await db.query('select bio from profiles where id=$1', [users[0]])).rows[0].bio, '');
  });
  await check('owner can update and read their profile through HTTP', async () => {
    const result = await request(`profiles?id=eq.${users[0]}`, { method: 'PATCH', body: { bio: 'QA 👀 bio' }, headers: { Prefer: 'return=representation' } });
    assert.equal(result.status, 200); assert.equal(result.data[0].bio, 'QA 👀 bio');
  });
  // OPEN-05: in a search pattern "_" means "any one letter". The app now sends "\_" so that a search for
  // "qsrch_ab_c" finds only that exact start, not look-alikes such as "qsrch_abxc".
  await check('username search with an escaped underscore is an exact "starts with" through REST', async () => {
    const names = ['qsrch_ab_c', 'qsrch_ab_c.two', 'qsrch_abxc', 'qsrchxab_c'];
    for (const [n, username] of names.entries()) {
      await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [
        `00000000-0000-4000-8005-${String(n + 1).padStart(12, '0')}`, `search${n}@example.invalid`, { username, display_name: `Search ${n}` },
      ]);
    }
    const search = async pattern => {
      const result = await request(`profiles?select=username&username=ilike.${encodeURIComponent(pattern)}&order=username`, { user: 1 });
      assert.equal(result.status, 200); return result.data.map(row => row.username);
    };
    // What the app sends now (likePrefix in src/lib/friends.ts).
    assert.deepEqual(await search('qsrch\\_ab\\_c%'), ['qsrch_ab_c', 'qsrch_ab_c.two']);
    // What the app used to send: the look-alikes slipped in.
    assert.deepEqual(await search('qsrch_ab_c%'), ['qsrch_ab_c', 'qsrch_ab_c.two', 'qsrch_abxc', 'qsrchxab_c']);
  });
  // OPEN-05, end to end: the check above sends a hand-written pattern. This one runs the app's own
  // searchUsers (src/lib/friends.ts) through the real supabase-js client, so it fails if the app stops
  // escaping "_" (QA_ORIGINAL=1 loads the old friends.ts and this check fails there, as it should).
  await check("the app's own searchUsers through supabase-js finds only real \"starts with\" matches", async () => {
    const names = ['qapp_ab_c', 'qapp_ab_c.two', 'qapp_abxc', 'qappxab_c'];
    for (const [n, username] of names.entries()) {
      await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [
        `00000000-0000-4000-8006-${String(n + 1).padStart(12, '0')}`, `appsearch${n}@example.invalid`, { username, display_name: `App search ${n}` },
      ]);
    }
    // supabase-js builds <url>/rest/v1/...; the local PostgREST serves the same API at its root.
    const sent = [];
    const supabase = createClient('http://local.invalid', 'local-test-key', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        headers: { Authorization: `Bearer ${token(1)}` },
        fetch: (url, init) => {
          const local = String(url).replace('http://local.invalid/rest/v1', runtime.base);
          sent.push(decodeURIComponent(new URL(local).search));
          return fetch(local, init);
        },
      },
    });
    const { searchUsers } = loadLibrary('friends', { supabase });
    const find = async typed => (await searchUsers(typed, users[1])).map(row => row.username);

    assert.deepEqual(await find('qapp_ab_c'), ['qapp_ab_c', 'qapp_ab_c.two']);
    assert.ok(sent.at(-1).includes('username=ilike.qapp\\_ab\\_c%'), sent.at(-1));
    // Capital letters and a leading "@" are cleaned the same way.
    assert.deepEqual(await find('@QAPP_AB'), ['qapp_ab_c', 'qapp_ab_c.two', 'qapp_abxc']);
    // A search wildcard the person types does not widen the search.
    assert.deepEqual(await find('qapp%c'), []);
    assert.deepEqual(await find('qapp*c'), []);
    // A lone "_" finds only names that really start with "_", never every account.
    assert.ok((await find('_')).every(name => name.startsWith('_')));
  });
  await own(0, 'update profiles set is_private=true where id=$1', [users[0]]);
  await check('private profile posts stay hidden from a stranger through REST', async () => {
    const result = await request(`posts?id=eq.${post}`, { user: 2 });
    assert.equal(result.status, 200); assert.deepEqual(result.data, []);
  });
  await check('friend can read private profile posts through REST', async () => {
    const result = await request(`posts?id=eq.${post}`, { user: 1 });
    assert.equal(result.status, 200); assert.equal(result.data[0].id, post);
  });
  await check('explicit author foreign-key embedding works in actual PostgREST', async () => {
    const result = await request(`posts?id=eq.${post}&select=*,author:profiles!posts_user_id_fkey(*)`, { user: 1 });
    assert.equal(result.status, 200); assert.equal(result.data[0].author.id, users[0]);
  });
  await check('new computed post fields and author embedding work together', async () => {
    const result = await request(`posts?id=eq.${post}&select=*,group_hold,peek_stats,dare_hype,author:profiles!posts_user_id_fkey(*)`);
    assert.equal(result.status, 200); assert.equal(result.data[0].id, post);
  });
  await check('non-participant cannot read direct messages over HTTP', async () => {
    const result = await request(`messages?id=eq.${message}`, { user: 2 });
    assert.equal(result.status, 200); assert.deepEqual(result.data, []);
  });
  await check('the actual conversation story join is not ambiguous', async () => {
    const result = await request(`messages?id=eq.${message}&select=*,story:stories(media_path,media_type,poster_path)`, { user: 1 });
    assert.equal(result.status, 200); assert.equal(result.data[0].id, message);
  });
  await check('forged direct-message sender is rejected at HTTP boundary', async () => {
    const result = await request('messages', { user: 2, method: 'POST', body: { sender_id: users[0], recipient_id: users[1], kind: 'text', body: 'forged' } });
    assert.equal(result.status, 403);
  });
  await check('SQL and HTML shaped text stays literal through HTTP', async () => {
    const body = "👀 <script>globalThis.__qa_xss=1</script> '; DROP TABLE profiles; --";
    const result = await request('messages', { method: 'POST', body: { sender_id: users[0], recipient_id: users[1], kind: 'text', body }, headers: { Prefer: 'return=representation' } });
    assert.equal(result.status, 201); assert.equal(result.data[0].body, body);
    assert.ok((await db.query('select count(*)::int as n from profiles')).rows[0].n >= users.length);
  });
  for (const [label, route, body] of [
    ['empty text', 'messages', { sender_id: users[0], recipient_id: users[1], kind: 'text', body: '' }],
    ['huge text', 'messages', { sender_id: users[0], recipient_id: users[1], kind: 'text', body: 'x'.repeat(2001) }],
    ['wrong UUID type', 'messages', { sender_id: 42, recipient_id: users[1], kind: 'text', body: 'hello' }],
    ['negative voice duration', 'messages', { sender_id: users[0], recipient_id: users[1], kind: 'voice', media_path: `${users[0]}/voice/bad.m4a`, audio_ms: -1 }],
  ]) {
    await check(`HTTP rejects ${label}`, async () => {
      const result = await request(route, { method: 'POST', body }); assert.equal(result.status, 400);
    });
  }
  await check('batch insert is atomic when a later row is invalid', async () => {
    const before = (await db.query('select count(*)::int as n from posts')).rows[0].n;
    const result = await request('posts', { method: 'POST', body: [
      { user_id: users[0], media_path: `${users[0]}/posts/batch-a.jpg`, caption: 'valid first' },
      { user_id: users[0], media_path: `${users[0]}/posts/batch-b.jpg`, caption: 'x'.repeat(301) },
    ] });
    assert.equal(result.status, 400);
    assert.equal((await db.query('select count(*)::int as n from posts')).rows[0].n, before);
  });
  await check('duplicate like cannot create two records through REST', async () => {
    const body = { post_id: post, user_id: users[1] };
    assert.equal((await request('likes', { user: 1, method: 'POST', body })).status, 201);
    assert.equal((await request('likes', { user: 1, method: 'POST', body })).status, 409);
  });
  await check('group member can read messages with nested reply foreign key present', async () => {
    const result = await request(`group_messages?group_id=eq.${group}&select=*`, { user: 5 });
    assert.equal(result.status, 200); assert.equal(result.data[0].id, groupMessage);
  });
  await check('nonmember cannot read group text through REST', async () => {
    const result = await request(`group_messages?group_id=eq.${group}`, { user: 3 });
    assert.equal(result.status, 200); assert.deepEqual(result.data, []);
  });
  await check('nonmember cannot inject a group message over HTTP', async () => {
    const result = await request('group_messages', { user: 3, method: 'POST', body: { group_id: group, sender_id: users[3], body: 'intruder' } });
    assert.equal(result.status, 403);
  });
  await check('group summary RPC has correct sender and body', async () => {
    const result = await request('rpc/my_group_chats', { user: 5, method: 'POST', body: {} });
    assert.equal(result.status, 200); assert.equal(result.data.find(row => row.group_id === group).last_sender, users[4]);
  });
  await check('owner can pin a same-group message through RPC', async () => {
    const result = await request('rpc/pin_group_message', { user: 4, method: 'POST', body: { grp: group, message: groupMessage } });
    assert.equal(result.status, 204);
  });
  await check('nonmember cannot pin a group message', async () => {
    const result = await request('rpc/pin_group_message', { user: 3, method: 'POST', body: { grp: group, message: groupMessage } });
    assert.ok(result.status >= 400 && result.status < 500);
  });
  await check('member reaction can be created and read through REST', async () => {
    const result = await request('group_message_reactions', { user: 5, method: 'POST', body: { message_id: groupMessage, user_id: users[5], emoji: '❤️' }, headers: { Prefer: 'return=representation' } });
    assert.equal(result.status, 201); assert.equal(result.data[0].emoji, '❤️');
  });
  await check('nonmember cannot read group reactions', async () => {
    const result = await request(`group_message_reactions?message_id=eq.${groupMessage}`, { user: 3 });
    assert.equal(result.status, 200); assert.deepEqual(result.data, []);
  });
  await check('blocking a group sender hides their text through actual REST', async () => {
    assert.equal((await request('rpc/block_user', { user: 5, method: 'POST', body: { target: users[4] } })).status, 204);
    const result = await request(`group_messages?id=eq.${groupMessage}`, { user: 5 });
    assert.equal(result.status, 200); assert.deepEqual(result.data, []);
  });
  await check('group summaries do not reveal a blocked sender through RPC', async () => {
    const result = await request('rpc/my_group_chats', { user: 5, method: 'POST', body: {} });
    assert.equal(result.status, 200);
    assert.equal(result.data.find(row => row.group_id === group)?.last_sender ?? null, null);
  });
  await check('reactions cannot reveal a blocked group message through REST', async () => {
    const result = await request(`group_message_reactions?message_id=eq.${groupMessage}`, { user: 5 });
    assert.equal(result.status, 200); assert.deepEqual(result.data, []);
  });
  await check('removing a member immediately revokes REST access', async () => {
    assert.equal((await request(`peek_group_members?group_id=eq.${group}&user_id=eq.${users[5]}`, { user: 4, method: 'DELETE' })).status, 204);
    const result = await request(`group_messages?group_id=eq.${group}`, { user: 5 });
    assert.equal(result.status, 200); assert.deepEqual(result.data, []);
  });
  await check('activity cannot reveal a reply after post access is revoked', async () => {
    const p = (await own(6, 'insert into posts(user_id,media_path) values($1,$2) returning id', [users[6], `${users[6]}/posts/activity.jpg`])).rows[0].id;
    const parent = (await own(7, "insert into comments(post_id,user_id,body) values($1,$2,'my old comment') returning id", [p, users[7]])).rows[0].id;
    await own(8, "insert into comments(post_id,user_id,body,parent_id) values($1,$2,'private reply secret',$3)", [p, users[8], parent]);
    await own(6, 'update profiles set is_private=true where id=$1', [users[6]]);
    const result = await request('rpc/my_activity', { user: 7, method: 'POST', body: {} });
    assert.equal(result.status, 200); assert.equal(result.data.filter(row => row.post_id === p).length, 0);
  });
  await check('hidden direct message is absent in direct REST reads', async () => {
    assert.equal((await request('rpc/hide_message', { user: 1, method: 'POST', body: { message } })).status, 204);
    const result = await request(`messages?id=eq.${message}`, { user: 1 });
    assert.equal(result.status, 200); assert.deepEqual(result.data, []);
    assert.equal((await request(`messages?id=eq.${message}`)).data.length, 1);
  });
  for (const [name, body] of [
    ['media_cleanup_candidates', { max_files: 1000 }],
    ['media_cleanup_key_ok', { given: 'wrong' }],
    ['account_mystery_files', { account: users[0] }],
    ['reserve_username_auth_attempt', { attempt_kind: 'fail', attempt_key: 'user', max_attempts: 8, window_minutes: 15 }],
    ['claim_media_cleanup', { max_files: 1000 }],
    ['begin_account_media_deletion', { account: users[0] }],
  ]) {
    await check(`ordinary JWT cannot call privileged ${name}`, async () => {
      const result = await request(`rpc/${name}`, { user: 2, method: 'POST', body }); assert.ok([403,404].includes(result.status));
    });
  }
  // Username login limits: app users (signed in or not) cannot reserve tries or give them back.
  if (!original) {
    const reservation = '7c1f6a1e-2b4d-4c8a-9e0f-123456789abc';
    for (const [name, body] of [
      ['reserve_username_auth_attempt', { attempt_kind: 'fail', attempt_key: 'pair:rest@198.51.100.1', max_attempts: 8, window_minutes: 15, attempt_id: reservation }],
      ['refund_username_auth_attempt', { attempt_id: reservation }],
    ]) {
      for (const [who, user] of [['anonymous request', null], ['ordinary JWT', 2]]) {
        await check(`${who} cannot call username limit function ${name}`, async () => {
          await asUser(db, null, tx => tx.query("select public.reserve_username_auth_attempt('fail','pair:rest@198.51.100.1',8,15,$1)", [reservation]), 'service_role');
          const before = (await db.query('select count(*)::int as n from public.username_auth_log where reservation=$1', [reservation])).rows[0].n;
          const result = await request(`rpc/${name}`, { user, method: 'POST', body });
          assert.ok([401, 403, 404].includes(result.status), `status ${result.status}`);
          const after = (await db.query('select count(*)::int as n from public.username_auth_log where reservation=$1', [reservation])).rows[0].n;
          assert.equal(after, before);
        });
      }
    }
  }
  await check('HEAD count and pagination preserve authorization', async () => {
    const result = await request(`posts?id=eq.${post}&select=id&limit=1`, { user: 2, method: 'HEAD', headers: { Prefer: 'count=exact' } });
    assert.equal(result.status, 200); assert.match(result.headers.get('content-range'), /\/0$/);
  });
  await check('malformed filter and negative range return controlled errors', async () => {
    assert.equal((await request('posts?id=eq.not-a-uuid')).status, 400);
    const result = await request('posts?limit=-1'); assert.ok([400,416].includes(result.status));
  });
  await check('HTTP Storage metadata enforces the real owned-folder policy', async () => {
    const result = await request('objects', { user: 2, method: 'POST', body: { bucket_id: 'media', name: `${users[0]}/posts/stolen-upload.jpg` }, headers: { 'Content-Profile': 'storage' } });
    assert.equal(result.status, 403);
  });
  await check('reported file survives author content deletion through real HTTP', async () => {
    // Review DB-1: an app delete never fails and never shows whether the file was reported.
    // Two posts are made the same way; one is reported. The author deletes both posts and files.
    const storageHeaders = { 'Content-Profile': 'storage' };
    const views = {};
    const paths = {};
    for (const kind of ['reported', 'quiet']) {
      const path = `${users[0]}/posts/rest-${kind}-evidence.jpg`;
      paths[kind] = path;
      assert.equal((await request('objects', { method: 'POST', body: { bucket_id: 'media', name: path }, headers: storageHeaders })).status, 201);
      const inserted = await request('posts', { method: 'POST', body: { user_id: users[0], media_path: path, caption: `${kind} fixture` }, headers: { Prefer: 'return=representation' } });
      assert.equal(inserted.status, 201);
      const id = inserted.data[0].id;
      if (kind === 'reported') {
        assert.equal((await request('reports', { user: 1, method: 'POST', body: { reporter_id: users[1], reported_user_id: users[0], content_type: 'post', content_id: id, reason: 'spam' } })).status, 201);
      }
      assert.equal((await request(`posts?id=eq.${id}`, { method: 'DELETE' })).status, 204);
      const answer = async (result) => [result.status, result.data];
      const file = `objects?name=eq.${encodeURIComponent(path)}`;
      views[kind] = {
        // With return=representation the author sees how many file rows were really removed.
        remove: await answer(await request(file, { method: 'DELETE', headers: { ...storageHeaders, Prefer: 'return=representation' } })),
        listed: await answer(await request(`objects?select=name&name=eq.${encodeURIComponent(path)}`, { headers: { 'Accept-Profile': 'storage' } })),
        removeAgain: await answer(await request(file, { method: 'DELETE', headers: storageHeaders })),
      };
    }
    assert.deepEqual(views.reported, views.quiet, 'the author must get the same answers with and without a report');
    // The file is gone for the author at once; Storage gets no row back, so it deletes no bytes yet.
    assert.deepEqual(views.quiet.remove, [200, []]);
    assert.deepEqual(views.quiet.listed, [200, []]);
    const stored = async (path) => (await db.query('select count(*)::int as n from storage.objects where name=$1', [path])).rows[0].n;
    assert.deepEqual([await stored(paths.reported), await stored(paths.quiet)], [1, 1]);
    // The daily cleanup (service role, like supabase/functions/cleanup-media) really deletes the
    // unreported file and keeps the reported one as evidence.
    const service = (sql, args) => asUser(db, null, (tx) => tx.query(sql, args), 'service_role');
    const swept = (await service('select name from claim_media_cleanup(1000)')).rows.map((r) => r.name);
    assert.ok(swept.includes(paths.quiet) && !swept.includes(paths.reported), JSON.stringify(swept));
    await service("delete from storage.objects where bucket_id='media' and name = any($1)", [swept]);
    assert.deepEqual([await stored(paths.reported), await stored(paths.quiet)], [1, 0]);
    // After the cleanup the author still sees nothing either way.
    for (const path of Object.values(paths)) {
      const listed = await request(`objects?select=name&name=eq.${encodeURIComponent(path)}`, { headers: { 'Accept-Profile': 'storage' } });
      assert.deepEqual([listed.status, listed.data], [200, []], path);
    }
  });
  await check('the Community dares list loads with the app code (no ambiguous author link, no idea without its writer)', async () => {
    // dare_ideas links to profiles directly (user_id) and also through dare_votes, so a plain
    // "author:profiles(*)" is ambiguous and PostgREST answers 300 / PGRST201. The app must name the link.
    const idea = await request('dare_ideas', { user: 35, method: 'POST', body: { user_id: users[35], text: 'Sing the chorus of a song you love' }, headers: { Prefer: 'return=representation' } });
    assert.equal(idea.status, 201, JSON.stringify(idea.data));
    const supabase = createClient('http://local.invalid', 'local-test-key', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        headers: { Authorization: `Bearer ${token(36)}` },
        fetch: (url, init) => fetch(String(url).replace('http://local.invalid/rest/v1', runtime.base), init),
      },
    });
    const memory = new Map();
    const AsyncStorage = { getItem: async key => memory.get(key) ?? null, setItem: async (key, value) => { memory.set(key, value); }, removeItem: async key => { memory.delete(key); } };
    const { fetchIdeas } = loadLibrary('communityDares', { supabase, mocks: { '@react-native-async-storage/async-storage': { __esModule: true, default: AsyncStorage } } });
    for (const sort of ['top', 'new']) {
      const ideas = await fetchIdeas(users[36], sort);
      const mine = ideas.find(row => row.id === idea.data[0].id);
      assert.ok(mine, `the new idea is listed (${sort})`);
      assert.equal(mine.author.id, users[35]);
      assert.equal(mine.mine, false);
    }
    // If the writer blocks you, their profile is hidden from you. Their idea must drop out of your list,
    // not arrive with no author (the screen would crash reading the author's name).
    const blocked = await request('rpc/block_user', { user: 35, method: 'POST', body: { target: users[36], expected_user_id: users[35] } });
    assert.ok(blocked.status < 300, JSON.stringify(blocked.data));
    const afterBlock = await fetchIdeas(users[36], 'new');
    assert.ok(afterBlock.every(row => row.author), 'no idea without its writer');
    assert.ok(!afterBlock.some(row => row.id === idea.data[0].id), "the blocker's idea is left out");
  });
  await check('a hidden dare idea cannot be reported directly through HTTP to learn who wrote it', async () => {
    // Final DB fix: with "return=representation" a direct report used to send back reported_user_id,
    // the writer of an idea that three reports had hidden.
    const made = await request('dare_ideas', { user: 30, method: 'POST', body: { user_id: users[30], text: 'Hop on one foot for a minute' }, headers: { Prefer: 'return=representation' } });
    assert.equal(made.status, 201);
    const idea = made.data[0].id;
    for (const n of [31, 32, 33]) assert.equal((await request('rpc/report_dare_idea', { user: n, method: 'POST', body: { idea, reason: 'spam' } })).status, 204);
    assert.equal((await db.query('select hidden from dare_ideas where id=$1', [idea])).rows[0].hidden, true);
    const direct = async (content_id) => {
      const result = await request('reports', { user: 34, method: 'POST', body: { reporter_id: users[34], reported_user_id: users[34], content_type: 'dare_idea', content_id, reason: 'spam' }, headers: { Prefer: 'return=representation' } });
      return [result.status, result.data?.message ?? result.data];
    };
    const hidden = await direct(idea);
    assert.equal(hidden[0], 400, JSON.stringify(hidden));
    assert.match(hidden[1], /gone or you can't see it/);
    assert.doesNotMatch(JSON.stringify(hidden), new RegExp(users[30]));
    // Same answer as for an idea that never existed.
    assert.deepEqual(hidden, await direct('00000000-0000-4000-8000-0000000000ff'));
  });
  await check('a still-valid deleted-account JWT cannot upload orphan media', async () => {
    const jwt = token(39);
    await db.query('delete from auth.users where id=$1', [users[39]]);
    const result = await request('objects', { jwt, method: 'POST', body: { bucket_id: 'media', name: `${users[39]}/posts/deleted-account.jpg` }, headers: { 'Content-Profile': 'storage' } });
    assert.equal(result.status, 403);
  });
  // Group dares: the group votes Legit 🔥 or Cap 🧢 on each proof (20261216000000_group_dare_votes.sql).
  // users[9] dares the group, users[14] posts proof, users[15] votes; users[3] is not in the group.
  if (!original) {
    await check('group dare proof votes through real REST: members vote, the poster and outsiders are refused, totals are live on the proof, leaving takes your vote away', async () => {
      await friend(db, users[9], users[14]);
      await friend(db, users[9], users[15]);
      const crew = (await own(9, "select create_peek_group('REST vote crew',$1::uuid[],current_date) as id", [[users[14], users[15]]])).rows[0].id;
      const dareId = (await own(9, "insert into group_messages(group_id,sender_id,kind,body) values($1,$2,'dare','Do ten jumps') returning id", [crew, users[9]])).rows[0].id;
      // The app can't post a proof that already has votes, or one marked as "from before voting".
      const posted = await request('group_messages', { user: 14, method: 'POST', headers: { Prefer: 'return=representation' }, body: {
        group_id: crew, sender_id: users[14], kind: 'proof', dare_id: dareId, media_path: `${users[14]}/group/rest-proof.jpg`, media_type: 'photo',
        proof_legit: 7, proof_cap: 0, proof_legacy: true } });
      assert.equal(posted.status, 201, JSON.stringify(posted.data));
      const proofId = posted.data[0].id;
      assert.deepEqual([posted.data[0].proof_legit, posted.data[0].proof_cap, posted.data[0].proof_legacy], [0, 0, false]);
      const voteAs = (user, legit, expected = users[user]) => request('rpc/vote_group_proof', { user, method: 'POST', body: { proof: proofId, legit, expected_user_id: expected } });
      // A member votes, and so does the person who sent the dare.
      let result = await voteAs(15, true);
      assert.equal(result.status, 200, JSON.stringify(result.data)); assert.deepEqual(result.data, { legit: 1, cap: 0, mine: true, legacy: false });
      result = await voteAs(9, false);
      assert.equal(result.status, 200, JSON.stringify(result.data)); assert.deepEqual(result.data, { legit: 1, cap: 1, mine: false, legacy: false });
      // Refused: the poster, someone outside the group, a different account than the one on screen, a visitor.
      for (const [user, expected, message] of [[14, users[14], "You can't vote on your own proof"], [3, users[3], 'Only people in this group can vote'], [15, users[9], 'Your login has changed - please try again']]) {
        const refused = await voteAs(user, true, expected);
        assert.equal(refused.status, 400, `${user}: ${refused.status} ${JSON.stringify(refused.data)}`); assert.equal(refused.data.message, message);
      }
      // Someone added to the group after the proof was posted can't vote on it (only people who were there).
      await friend(db, users[9], users[37]);
      await own(9, 'select add_to_peek_group($1,$2::uuid[],current_date)', [crew, [users[37]]]);
      const late = await voteAs(37, true);
      assert.equal(late.status, 400, JSON.stringify(late.data)); assert.equal(late.data.message, 'Only people who were in the group when this proof was posted can vote');
      // ...and can't move their join time back, or add a member row of their own, to get around that.
      const joinedBefore = (await db.query('select joined_at from peek_group_members where group_id=$1 and user_id=$2', [crew, users[37]])).rows[0].joined_at;
      const moved = await request(`peek_group_members?group_id=eq.${crew}&user_id=eq.${users[37]}`, { user: 37, method: 'PATCH', body: { joined_at: '2020-01-01T00:00:00Z' } });
      assert.ok([401, 403].includes(moved.status), `PATCH joined_at ${moved.status} ${JSON.stringify(moved.data)}`);
      const added = await request('peek_group_members', { user: 3, method: 'POST', body: { group_id: crew, user_id: users[3], added_by: users[9], joined_day: '2020-01-01', joined_at: '2020-01-01T00:00:00Z' } });
      assert.ok([401, 403].includes(added.status), `POST member ${added.status} ${JSON.stringify(added.data)}`);
      assert.deepEqual((await db.query('select joined_at from peek_group_members where group_id=$1 and user_id=$2', [crew, users[37]])).rows[0].joined_at, joinedBefore);
      assert.equal((await db.query('select count(*)::int as n from peek_group_members where group_id=$1 and user_id=$2', [crew, users[3]])).rows[0].n, 0);
      assert.equal((await voteAs(37, true)).data.message, 'Only people who were in the group when this proof was posted can vote');
      const visitor = await request('rpc/vote_group_proof', { user: null, method: 'POST', body: { proof: proofId, legit: true, expected_user_id: users[15] } });
      assert.ok([401, 403, 404].includes(visitor.status), `visitor ${visitor.status}`);
      // The totals, as every member reads them over REST; nobody outside the group sees the proof.
      for (const user of [9, 14, 15]) {
        const row = await request(`group_messages?id=eq.${proofId}&select=proof_legit,proof_cap,proof_legacy`, { user });
        assert.equal(row.status, 200); assert.deepEqual(row.data, [{ proof_legit: 1, proof_cap: 1, proof_legacy: false }]);
      }
      assert.deepEqual((await request(`group_messages?id=eq.${proofId}`, { user: 3 })).data, []);
      // Votes are anonymous: you read only your own; the poster reads none.
      assert.deepEqual((await request(`group_proof_votes?proof_id=eq.${proofId}&select=user_id,legit`, { user: 15 })).data, [{ user_id: users[15], legit: true }]);
      assert.deepEqual((await request(`group_proof_votes?proof_id=eq.${proofId}`, { user: 14 })).data, []);
      // Nobody can change the totals or write a vote around the vote function.
      const patched = await request(`group_messages?id=eq.${proofId}`, { user: 14, method: 'PATCH', body: { proof_legit: 50, proof_legacy: true }, headers: { Prefer: 'return=representation' } });
      assert.ok([200, 404].includes(patched.status), `PATCH ${patched.status}`); assert.deepEqual(patched.status === 200 ? patched.data : [], []);
      const forged = await request('group_proof_votes', { user: 14, method: 'POST', body: { proof_id: proofId, user_id: users[14], legit: true } });
      assert.ok([401, 403].includes(forged.status), `forged vote ${forged.status}`);
      assert.deepEqual((await db.query('select proof_legit, proof_cap, proof_legacy from group_messages where id=$1', [proofId])).rows[0], { proof_legit: 1, proof_cap: 1, proof_legacy: false });
      // The app's own voteGroupProof and fetchMyProofVotes (src/lib/groupChat.ts) through supabase-js.
      const supabase = createClient('http://local.invalid', 'local-test-key', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { headers: { Authorization: `Bearer ${token(15)}` }, fetch: (url, init) => fetch(String(url).replace('http://local.invalid/rest/v1', runtime.base), init) },
      });
      const { voteGroupProof, fetchMyProofVotes, fetchMyGroupJoin } = loadLibrary('groupChat', { supabase, mocks: { './media': {} } });
      // (The library runs in its own sandbox, so its answers are copied into plain values before comparing.)
      const plain = (value) => JSON.parse(JSON.stringify(value));
      assert.deepEqual(plain([...(await fetchMyProofVotes(users[15], [proofId]))]), [[proofId, true]]);
      // Your join time, as the app reads it (for hiding the buttons on proofs from before you joined).
      const myJoin = await fetchMyGroupJoin(crew, users[15]);
      const realJoin = (await db.query('select joined_at from peek_group_members where group_id=$1 and user_id=$2', [crew, users[15]])).rows[0].joined_at;
      assert.equal(Date.parse(myJoin), realJoin.getTime());
      assert.equal(await fetchMyGroupJoin(crew, users[3]), null, 'not in the group: no join time');
      assert.deepEqual(plain(await voteGroupProof(users[15], proofId, null)), { legit: 0, cap: 1, mine: null, legacy: false });
      assert.equal((await fetchMyProofVotes(users[15], [proofId])).size, 0);
      assert.deepEqual(plain(await voteGroupProof(users[15], proofId, true)), { legit: 1, cap: 1, mine: true, legacy: false });
      // The phone is logged in as users[15] now, but the screen still belongs to users[9]: refused.
      await assert.rejects(() => voteGroupProof(users[9], proofId, false), (error) => /login has changed/.test(error.message));
      assert.equal((await db.query('select count(*)::int as n from group_proof_votes where proof_id=$1', [proofId])).rows[0].n, 2);
      // A vote only counts while you're in the group: users[15] leaves over REST, and their vote goes with them.
      const left = await request(`peek_group_members?group_id=eq.${crew}&user_id=eq.${users[15]}`, { user: 15, method: 'DELETE' });
      assert.ok([200, 204].includes(left.status), `leave ${left.status} ${JSON.stringify(left.data)}`);
      const after = await request(`group_messages?id=eq.${proofId}&select=proof_legit,proof_cap`, { user: 9 });
      assert.deepEqual(after.data, [{ proof_legit: 0, proof_cap: 1 }]);
      const gone = await voteAs(15, true);
      assert.equal(gone.status, 400); assert.equal(gone.data.message, 'Only people in this group can vote');
      assert.equal((await db.query('select count(*)::int as n from group_proof_votes where proof_id=$1', [proofId])).rows[0].n, 1);
    });
  }
  // Guess Who in a group chat (20261222000000_group_guess_who.sql).
  // users[6] makes the group with users[7] and users[8]; users[7] posts; users[2] is not in the group.
  if (!original) {
    await check('group Guess Who through real REST: no name anywhere members can read, guessing shows who it was, outsiders see nothing', async () => {
      const sorted = (list) => [...list].sort();
      await friend(db, users[6], users[7]);
      await friend(db, users[6], users[8]);
      const crew = (await own(6, "select create_peek_group('REST guess crew',$1::uuid[],current_date) as id", [[users[7], users[8]]])).rows[0].id;
      // The poster uploads to the shared "mystery" folder (no name in the path) and posts, like the app does.
      // The app can't choose the people to guess from: the server writes down who is in the group.
      const path = 'mystery/rest-group-guess-who.jpg';
      const uploaded = await request('objects', { user: 7, method: 'POST', body: { bucket_id: 'media', name: path }, headers: { 'Content-Profile': 'storage' } });
      assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
      const posted = await request('mystery_posts', { user: 7, method: 'POST', headers: { Prefer: 'return=representation' },
        body: { user_id: users[7], group_id: crew, media_path: path, group_candidates: [users[2]] } });
      assert.equal(posted.status, 201, JSON.stringify(posted.data));
      const id = posted.data[0].id;
      assert.deepEqual(sorted(posted.data[0].group_candidates), sorted([users[6], users[7], users[8]]));
      // Nobody else can read the row (or who posted it) over REST.
      for (const user of [6, 8, 2]) {
        const row = await request(`mystery_posts?id=eq.${id}`, { user });
        assert.equal(row.status, 200); assert.deepEqual(row.data, [], `user ${user}`);
      }
      // The group chat's list: no poster and no counts before you guess.
      const feedAs = (user) => request('rpc/group_mystery_feed', { user, method: 'POST', body: { grp: crew } });
      let feed = await feedAs(8);
      assert.equal(feed.status, 200, JSON.stringify(feed.data)); assert.equal(feed.data.length, 1);
      assert.deepEqual({ poster: feed.data[0].poster, guess_count: feed.data[0].guess_count, others_count: feed.data[0].others_count },
        { poster: null, guess_count: null, others_count: 2 });
      assert.deepEqual(sorted(feed.data[0].options), sorted([users[6], users[7]]));
      // Outside the group: nothing. Logged out: refused.
      assert.deepEqual((await feedAs(2)).data, []);
      const visitor = await request('rpc/group_mystery_feed', { user: null, method: 'POST', body: { grp: crew } });
      assert.ok([401, 403, 404].includes(visitor.status), `visitor ${visitor.status}`);
      // Guessing someone who isn't in the group is refused with a clear message; a real guess shows who it was.
      let result = await request('rpc/guess_mystery', { user: 8, method: 'POST', body: { post: id, guess: users[2] } });
      assert.equal(result.status, 400, JSON.stringify(result.data)); assert.equal(result.data.message, 'Pick someone from the group');
      result = await request('rpc/guess_mystery', { user: 8, method: 'POST', body: { post: id, guess: users[7] } });
      assert.equal(result.status, 200, JSON.stringify(result.data)); assert.equal(result.data, users[7]);
      feed = await feedAs(8);
      assert.deepEqual({ poster: feed.data[0].poster, guess_count: feed.data[0].guess_count, right_count: feed.data[0].right_count },
        { poster: users[7], guess_count: 1, right_count: 1 });
      assert.equal((await feedAs(6)).data[0].poster, null, 'someone who has not guessed still sees no name');
      // Blocking whoever posted it: only after guessing.
      result = await request('rpc/block_mystery_poster', { user: 6, method: 'POST', body: { post: id } });
      assert.equal(result.status, 400); assert.equal(result.data.message, 'Make your guess first, then you can block them');
      // The Guess Who page (older apps too) never shows it.
      for (const user of [6, 7, 8]) {
        const page = await request('rpc/mystery_feed', { user, method: 'POST', body: {} });
        assert.equal(page.status, 200); assert.deepEqual(page.data.filter((r) => r.id === id), [], `user ${user}`);
      }
      // The Chat list line has no sender, and the Guess Who counts as unread until you guess.
      const chats = await request('rpc/my_group_chats', { user: 6, method: 'POST', body: {} });
      const line = chats.data.find((r) => r.group_id === crew);
      assert.deepEqual({ last_body: line.last_body, last_sender: line.last_sender, unread: line.unread },
        { last_body: '🕵️ Guess Who – who sent it?', last_sender: null, unread: 1 });
      // Live updates: members read the group's ping (only a time), outsiders don't, nobody can write it.
      const ping = await request(`group_guess_pings?group_id=eq.${crew}`, { user: 6 });
      assert.equal(ping.status, 200); assert.deepEqual(Object.keys(ping.data[0]).sort(), ['changed_at', 'group_id']);
      assert.deepEqual((await request(`group_guess_pings?group_id=eq.${crew}`, { user: 2 })).data, []);
      const forged = await request('group_guess_pings', { user: 6, method: 'POST', body: { group_id: crew } });
      assert.ok([401, 403].includes(forged.status), `forged ping ${forged.status}`);
      // The photo: members can read its record, outsiders can't.
      assert.equal((await request(`objects?name=eq.${path}&select=name`, { user: 8, headers: { 'Accept-Profile': 'storage' } })).data.length, 1);
      assert.deepEqual((await request(`objects?name=eq.${path}&select=name`, { user: 2, headers: { 'Accept-Profile': 'storage' } })).data, []);
      // The poster can't change the people or the group later.
      const patched = await request(`mystery_posts?id=eq.${id}`, { user: 7, method: 'PATCH', body: { group_candidates: [users[7]], group_id: null }, headers: { Prefer: 'return=representation' } });
      assert.ok([200, 404].includes(patched.status), `PATCH ${patched.status}`); assert.deepEqual(patched.status === 200 ? patched.data : [], []);
      const stored = (await db.query('select group_id, group_candidates from mystery_posts where id=$1', [id])).rows[0];
      assert.equal(stored.group_id, crew); assert.equal(stored.group_candidates.length, 3);
      // Reporting stays anonymous: the reporter can't read the report (or who it is about).
      result = await request('rpc/report_mystery', { user: 6, method: 'POST', body: { post: id, reason: 'spam' } });
      assert.ok([200, 204].includes(result.status), `report ${result.status} ${JSON.stringify(result.data)}`);
      assert.deepEqual((await request(`reports?content_id=eq.${id}`, { user: 6 })).data, []);
      assert.equal((await db.query('select reported_user_id from reports where content_id=$1', [id])).rows[0].reported_user_id, users[7]);
      // users[7] posts 2 more (3 today, the limit). Posting in someone else's name gets exactly the same answer
      // (status, code and words) for the poster, someone who posted nothing and someone outside the group.
      for (const n of [2, 3]) {
        const more = `mystery/rest-group-guess-who-${n}.jpg`;
        assert.equal((await request('objects', { user: 7, method: 'POST', body: { bucket_id: 'media', name: more }, headers: { 'Content-Profile': 'storage' } })).status, 201);
        assert.equal((await request('mystery_posts', { user: 7, method: 'POST', body: { user_id: users[7], group_id: crew, media_path: more } })).status, 201);
      }
      const answers = [];
      for (const victim of [users[7], users[6], users[2]]) {
        const probe = await request('mystery_posts', { user: 8, method: 'POST', body: { user_id: victim, group_id: crew, media_path: 'mystery/rest-someone-else.jpg' } });
        answers.push(`${probe.status} ${probe.data.code} ${probe.data.message}`);
      }
      assert.deepEqual(answers, Array(3).fill('400 P0001 Only people in this group can post a Guess Who here'));
      // Visitors (not logged in) can't post at all, in anyone's name.
      for (const victim of [users[7], users[6]]) {
        const visitor = await request('mystery_posts', { user: null, method: 'POST', body: { user_id: victim, group_id: crew, media_path: 'mystery/rest-visitor.jpg' } });
        assert.equal(visitor.status, 401, JSON.stringify(visitor.data)); assert.equal(visitor.data.code, '42501');
      }
      // The poster themselves: their 4th today is refused; deleting one doesn't give it back.
      assert.equal((await request(`mystery_posts?id=eq.${id}`, { user: 7, method: 'DELETE' })).status, 204);
      const again = 'mystery/rest-group-guess-who-4.jpg';
      assert.equal((await request('objects', { user: 7, method: 'POST', body: { bucket_id: 'media', name: again }, headers: { 'Content-Profile': 'storage' } })).status, 201);
      const fourth = await request('mystery_posts', { user: 7, method: 'POST', body: { user_id: users[7], group_id: crew, media_path: again } });
      assert.equal(fourth.status, 400); assert.equal(fourth.data.message, 'You can post 3 Guess Whos in this group a day');
      assert.equal((await db.query('select count(*)::int as n from mystery_posts where group_id=$1', [crew])).rows[0].n, 2);
    });
  }
  // Personal invite links (20261223000000_invite_links.sql). Three new, invented people: an adult with a public
  // account who shares a link (owner), a friend who uses it (guest), and someone who tries the old link (late).
  if (!original) {
    await check('invite links through real REST: visitors can run nothing new, using a link needs a login, the owner is the one notified, a new link kills the old one', async () => {
      const [owner, guest, late] = [1, 2, 3].map((n) => `00000000-0000-4000-8007-${String(n).padStart(12, '0')}`);
      for (const [n, id] of [owner, guest, late].entries()) {
        await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `invite${n}@example.invalid`, { username: `qa_invite_${n}`, display_name: `Invite ${n}` }]);
        await asUser(db, id, (tx) => tx.query("select set_birthday((current_date - interval '30 years')::date)"));
      }
      for (const [name, id] of [['owner', owner], ['guest', guest]]) {
        await db.query("insert into push_tokens(token,user_id,platform) values($1,$2,'ios')", [`ExponentPushToken[qa-rest-invite-${name}]`, id]);
      }
      const as = (id) => ({ jwt: token(0, { sub: id }) });
      const call = (fn, body, who) => request(`rpc/${fn}`, { method: 'POST', body, ...(who === null ? { user: null } : as(who)) });
      const NOT_WORKING = "This invite link doesn't work any more";
      // Visitors who aren't logged in can't run any of the new functions (or any new function at all).
      for (const [fn, body] of [['my_invite_code', {}], ['reset_invite_code', {}], ['invite_preview', { invite_code: 'BCDFGHJKLM' }],
        ['accept_invite', { invite_code: 'BCDFGHJKLM', expected_user_id: guest }]]) {
        const result = await call(fn, body, null);
        assert.ok([401, 403, 404].includes(result.status), `visitor ${fn}: ${result.status} ${JSON.stringify(result.data)}`);
      }
      const visitorCan = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute') and has_schema_privilege('anon', n.oid, 'usage')`)).rows.map((r) => r.proname);
      assert.deepEqual(visitorCan, []);
      // The owner's code.
      const mine = await call('my_invite_code', {}, owner);
      assert.equal(mine.status, 200, JSON.stringify(mine.data)); assert.match(mine.data, /^[23456789BCDFGHJKLMNPQRSTVWXZ]{10}$/);
      const typed = `${mine.data.slice(0, 5).toLowerCase()}-${mine.data.slice(5)}`;
      // The guest sees who sent it.
      const seen = await call('invite_preview', { invite_code: typed }, guest);
      assert.equal(seen.status, 200, JSON.stringify(seen.data));
      assert.deepEqual(seen.data, [{ id: owner, username: 'qa_invite_0', display_name: 'Invite 0', avatar_path: null }]);
      // Using it needs a real login of the account on screen.
      const noLogin = await request('rpc/accept_invite', { method: 'POST', body: { invite_code: typed, expected_user_id: guest }, jwt: token(0, { sub: undefined }) });
      assert.equal(noLogin.status, 400, JSON.stringify(noLogin.data)); assert.equal(noLogin.data.message, 'Please log in again');
      const switched = await call('accept_invite', { invite_code: typed, expected_user_id: owner }, guest);
      assert.equal(switched.status, 400); assert.equal(switched.data.message, 'Your login has changed - please try again');
      assert.equal((await db.query('select count(*)::int as n from friendships where requester_id=$1', [guest])).rows[0].n, 0);
      // Now for real: friends at once, and only the owner gets a notification.
      await db.query('truncate net.sent restart identity');
      const added = await call('accept_invite', { invite_code: typed, expected_user_id: guest }, guest);
      assert.equal(added.status, 200, JSON.stringify(added.data)); assert.equal(added.data, 'friends');
      assert.deepEqual((await db.query('select requester_id, addressee_id, status from friendships where requester_id=$1', [guest])).rows,
        [{ requester_id: guest, addressee_id: owner, status: 'accepted' }]);
      const sent = (await db.query("select body->0->>'to' as to, body->0->>'title' as title from net.sent order by id")).rows;
      assert.deepEqual(sent, [{ to: 'ExponentPushToken[qa-rest-invite-owner]', title: 'You have a new friend 🎉' }]);
      assert.equal((await call('accept_invite', { invite_code: typed, expected_user_id: guest }, guest)).data, 'already');
      // Nobody can read someone else's code or write codes around the functions.
      assert.deepEqual((await request('invite_codes?select=user_id', as(guest))).data, []);
      assert.deepEqual((await request('invite_codes?select=user_id', as(owner))).data, [{ user_id: owner }]);
      const forged = await request('invite_codes', { method: 'POST', body: { user_id: guest, code: 'BCDFGHJKLM' }, ...as(guest) });
      assert.ok([401, 403].includes(forged.status), `forged code ${forged.status}`);
      // A new link: the old one stops working for everyone.
      const fresh = await call('reset_invite_code', {}, owner);
      assert.equal(fresh.status, 200, JSON.stringify(fresh.data)); assert.notEqual(fresh.data, mine.data);
      assert.deepEqual((await call('invite_preview', { invite_code: mine.data }, late)).data, []);
      const dead = await call('accept_invite', { invite_code: mine.data, expected_user_id: late }, late);
      assert.equal(dead.status, 400); assert.equal(dead.data.message, NOT_WORKING);
      assert.equal((await call('accept_invite', { invite_code: fresh.data, expected_user_id: late }, late)).data, 'friends');
      // A login of a deleted account can't use links.
      await db.query('delete from auth.users where id=$1', [late]);
      const gone = await call('accept_invite', { invite_code: fresh.data, expected_user_id: late }, late);
      assert.equal(gone.status, 400); assert.equal(gone.data.message, 'Please log in again');
    });
  }
  await check(`${writeRequests} concurrent group writes keep exact counts, authors and unread state`, async () => {
    const groups = [];
    for (let n = 0; n < 6; n++) {
      const owner = 10 + n*4;
      const members = [owner, owner+1, owner+2, owner+3];
      for (const member of members.slice(1)) await friend(db, users[owner], users[member]);
      const result = await request('rpc/create_peek_group', { user: owner, method: 'POST', body: { group_name: `HTTP load ${n}`, members: members.slice(1).map(index => users[index]), today: new Date().toISOString().slice(0,10) } });
      assert.equal(result.status, 200);
      groups.push({ id: result.data, owner, members });
    }
    let next = 0;
    const ids = new Set();
    const start = performance.now();
    await Promise.all(Array.from({ length: writeConcurrency }, async () => {
      while (next < writeRequests) {
        const n = next++;
        const item = groups[n % groups.length];
        const user = item.members[Math.floor(n/groups.length) % item.members.length];
        const result = await request('group_messages', { user, method: 'POST', body: { group_id: item.id, sender_id: users[user], kind: 'text', body: `Concurrent HTTP message ${n} 👀` }, headers: { Prefer: 'return=representation' } });
        assert.equal(result.status, 201); assert.equal(result.data[0].sender_id, users[user]); ids.add(result.data[0].id);
      }
    }));
    assert.equal(ids.size, writeRequests);
    assert.equal((await db.query('select count(*)::int as n from group_messages where group_id=any($1)', [groups.map(item => item.id)])).rows[0].n, writeRequests);
    const item = groups[0];
    const before = await request('rpc/my_group_chats', { user: item.owner, method: 'POST', body: {} });
    assert.equal(before.data.find(row => row.group_id === item.id).unread, writeRequests / 8);
    assert.equal((await request('rpc/mark_group_chat_read', { user: item.owner, method: 'POST', body: { grp: item.id } })).status, 204);
    const after = await request('rpc/my_group_chats', { user: item.owner, method: 'POST', body: {} });
    assert.equal(after.data.find(row => row.group_id === item.id).unread, 0);
    metrics.push({ name: 'real REST write metrics', requests: writeRequests, syntheticUsers: 24, concurrency: writeConcurrency, durationMs: Math.round(performance.now()-start) });
  });
  await check(`${readRequests} overlapping requests cannot leak roles between reused connections`, async () => {
    let next = 0;
    const durations = [];
    const start = performance.now();
    await Promise.all(Array.from({ length: readConcurrency }, async () => {
      while (next < readRequests) {
        const n = next++;
        const at = performance.now();
        const user = n % users.length;
        const result = await request(`posts?id=eq.${post}&select=id`, { user });
        assert.equal(result.status, 200); assert.equal(result.data.length, user <= 1 ? 1 : 0);
        durations.push(performance.now()-at);
      }
    }));
    durations.sort((a,b) => a-b);
    metrics.push({ name: 'real REST load metrics', requests: readRequests, syntheticUsers: users.length, concurrency: readConcurrency, durationMs: Math.round(performance.now()-start), p95Ms: Math.round(durations[Math.ceil(readRequests*.95)-1]) });
  });
  // OPEN-01 (was "KNOWN MEDIUM: client-only public name moderation bypass"): the database now runs the same
  // word filter as the app, so skipping the app and calling the REST API directly no longer gets a bad name in.
  await check('HTTP PATCH of own username to f.u.c.k is rejected by the database word filter', async () => {
    const before = (await db.query('select username from profiles where id=$1', [users[38]])).rows[0].username;
    const result = await request(`profiles?id=eq.${users[38]}`, { user: 38, method: 'PATCH', body: { username: 'f.u.c.k' } });
    assert.equal(result.status, 400);
    assert.equal(result.data.code, '23514');
    assert.equal(result.data.message, "Let's keep it clean – that word can't be in a username or name.");
    assert.equal((await db.query('select username from profiles where id=$1', [users[38]])).rows[0].username, before);
  });
  // The owner's choice: a display name may swear (only @usernames can't), but a slur is still refused.
  await check('HTTP PATCH of a display name: swearing in fancy letters (ｆｕｃｋ) saves, a slur in fancy letters (ｒｅｔａｒｄ) is rejected', async () => {
    const swearing = await request(`profiles?id=eq.${users[38]}`, { user: 38, method: 'PATCH', body: { display_name: 'ｆｕｃｋ' }, headers: { Prefer: 'return=representation' } });
    assert.equal(swearing.status, 200, JSON.stringify(swearing.data)); assert.equal(swearing.data[0].display_name, 'ｆｕｃｋ');
    const result = await request(`profiles?id=eq.${users[38]}`, { user: 38, method: 'PATCH', body: { display_name: 'ｒｅｔａｒｄ' } });
    assert.equal(result.status, 400); assert.equal(result.data.code, '23514');
    assert.equal(result.data.message, "That word isn't allowed on Peekaboo.");
    assert.equal((await db.query('select display_name from profiles where id=$1', [users[38]])).rows[0].display_name, 'ｆｕｃｋ');
  });
  await check('HTTP rename to a legitimate username and real-name display name still works', async () => {
    const result = await request(`profiles?id=eq.${users[38]}`, { user: 38, method: 'PATCH', body: { username: 'rest_clean_name', display_name: 'Moby Dick' }, headers: { Prefer: 'return=representation' } });
    assert.equal(result.status, 200); assert.equal(result.data.length, 1);
    assert.deepEqual((await db.query('select username, display_name from profiles where id=$1', [users[38]])).rows[0], { username: 'rest_clean_name', display_name: 'Moby Dick' });
  });
  // OPEN-01 review: characters you can't see (zero-width space, soft hyphen…) and Cyrillic/Greek look-alike
  // letters must not split or hide a word on this older PostgreSQL either.
  // Swearing is checked on the username (the word filter says no before the username format rule does); slurs on
  // the display name and bio.
  await check('HTTP PATCH with an invisible character or a Cyrillic look-alike letter inside a word is rejected', async () => {
    const NAME = "Let's keep it clean – that word can't be in a username or name.";
    const WORD = "That word isn't allowed on Peekaboo.";
    for (const [body, message] of [
      [{ username: 'cu\u200bnt' }, NAME], [{ username: '\u0441unt' }, NAME],
      [{ display_name: 'ki\u200bke' }, WORD], [{ display_name: '\u0441hink' }, WORD],
      [{ bio: 'n\u0456gger' }, WORD], [{ bio: 'sh\u00adit n\u2060igger' }, WORD],
    ]) {
      const result = await request(`profiles?id=eq.${users[38]}`, { user: 38, method: 'PATCH', body });
      assert.equal(result.status, 400, JSON.stringify(body)); assert.equal(result.data.code, '23514', JSON.stringify(body));
      assert.equal(result.data.message, message, JSON.stringify(body));
    }
    const cases = [
      ['cu​nt', 'name', 'cunt'], ['sh­it', 'name', 'shit'], ['c⁠unt', 'name', 'cunt'], ['fu﻿ck', 'name', 'fuck'],
      ['fu\u{E0020}ck', 'name', 'fuck'], ['сunt', 'name', 'cunt'], ['СUNT', 'name', 'cunt'], ['nіgger', 'content', 'nigger'],
      ['fυck', 'name', 'fuck'], ['Moby Dіck', 'name', null], ['Алексей', 'name', null],
      ['Love ❤️', 'name', null], ['ki\u200bke', 'content', 'kike'], ['\u0441hink', 'content', 'chink'], ['cu\u200bnt', 'content', null],
    ];
    for (const [text, place, word] of cases) {
      assert.equal((await db.query('select private.blocked_word($1,$2) as w', [text, place])).rows[0].w, word, JSON.stringify(text));
    }
  });
  // OPEN-01 review: accents ("fück") must not split a word on this PostgreSQL either, and real names with
  // accents ("José", "Moby Dïck") must still save.
  await check('HTTP PATCH with an accented letter inside a word is rejected; accented real names still save', async () => {
    const NAME = "Let's keep it clean – that word can't be in a username or name.";
    const WORD = "That word isn't allowed on Peekaboo.";
    for (const [body, message] of [
      [{ username: 'fück' }, NAME], [{ username: 'cünt' }, NAME], [{ username: 'shït' }, NAME], [{ username: 'fu\u0308ck' }, NAME],
      [{ display_name: 'nïgger' }, WORD], [{ display_name: 'Fággót' }, WORD], [{ display_name: 're\u0301ta\u0301rd' }, WORD],
      [{ bio: 'nïgger' }, WORD],
    ]) {
      const result = await request(`profiles?id=eq.${users[38]}`, { user: 38, method: 'PATCH', body });
      assert.equal(result.status, 400, JSON.stringify(body)); assert.equal(result.data.code, '23514', JSON.stringify(body));
      assert.equal(result.data.message, message, JSON.stringify(body));
    }
    // Swearing with accents is fine in a display name, like real names with accents.
    for (const name of ['José', 'Zoë', 'Björk', 'Renée', 'Łukasz', 'Ñandú', 'Ågot', 'Алёна', 'Νίκος', 'Moby Dïck', 'Fück Öff']) {
      const result = await request(`profiles?id=eq.${users[38]}`, { user: 38, method: 'PATCH', body: { display_name: name }, headers: { Prefer: 'return=representation' } });
      assert.equal(result.status, 200, `${name}: ${JSON.stringify(result.data)}`); assert.equal(result.data[0].display_name, name);
    }
    const cases = [
      ['fück', 'name', 'fuck'], ['cünt', 'name', 'cunt'], ['nïgger', 'content', 'nigger'], ['shït', 'name', 'shit'],
      ['fu\u1ab0ck', 'name', 'fuck'], ['fu\u1dc0ck', 'name', 'fuck'], ['fu\u20ddck', 'name', 'fuck'], ['fu\ufe20ck', 'name', 'fuck'],
      ['n\u0457gger', 'content', 'nigger'], ['Dïck', 'name', null], ['José', 'name', null], ['Ζωή', 'name', null],
    ];
    for (const [text, place, word] of cases) {
      assert.equal((await db.query('select private.blocked_word($1,$2) as w', [text, place])).rows[0].w, word, JSON.stringify(text));
    }
  });
  // OPEN-01 review: a huge text is refused by the access rules or the length limit without the word filter
  // reading through it first.
  await check('HTTP POST of a multi-megabyte comment on someone else\'s behalf is refused quickly', async () => {
    const huge = `${'nigger '.repeat(300_000)}x`;
    const started = performance.now();
    const result = await request('comments', { user: 38, method: 'POST', body: { user_id: users[0], post_id: post, body: huge } });
    assert.ok([401, 403].includes(result.status), `${result.status} ${JSON.stringify(result.data).slice(0, 200)}`);
    assert.equal(result.data.code, '42501');
    const ownBio = await request(`profiles?id=eq.${users[38]}`, { user: 38, method: 'PATCH', body: { bio: huge } });
    assert.equal(ownBio.status, 400); assert.equal(ownBio.data.code, '23514');
    assert.match(ownBio.data.message, /profiles_bio_length/);
    metrics.push({ name: 'huge word-filter text refused', durationMs: Math.round(performance.now() - started) });
  });
  await check('HTTP dare card in a 1:1 chat is private chat and is not word-filtered', async () => {
    const result = await request('messages', { method: 'POST', body: { sender_id: users[0], recipient_id: users[1], kind: 'dare', body: 'Be an errand runner for the day' }, headers: { Prefer: 'return=representation' } });
    assert.equal(result.status, 201, JSON.stringify(result.data)); assert.equal(result.data[0].body, 'Be an errand runner for the day');
  });
  // 📤 The outbox (src/lib/outbox.ts) gives each row its id on the phone before the first try. Over real HTTP/JWT/RLS:
  // an insert with your own id works, the same id again is 409 / 23505 (the outbox's "it was saved after all"), and
  // the sender can look the row up by id. (tests/database/client-ids.test.mjs checks the same in the database.)
  if (!original) {
    const sameIdTwice = async (table, row, user = 0) => {
      const first = await request(`${table}?select=id`, { user, method: 'POST', body: row, headers: { Prefer: 'return=representation' } });
      assert.equal(first.status, 201, `${table} first: ${JSON.stringify(first.data)}`);
      assert.equal(first.data[0].id, row.id);
      const again = await request(`${table}?select=id`, { user, method: 'POST', body: row, headers: { Prefer: 'return=representation' } });
      assert.equal(again.status, 409, `${table} again: ${again.status} ${JSON.stringify(again.data)}`);
      assert.equal(again.data.code, '23505');
      const found = await request(`${table}?select=id&id=eq.${row.id}`, { user });
      assert.equal(found.status, 200);
      assert.deepEqual(found.data.map((r) => r.id), [row.id]);
    };
    const fileOf = async (index, path) => { await own(index, "insert into storage.objects(bucket_id,name) values('media',$1)", [path]); return path; };
    await check('HTTP insert with a client-chosen id works once for messages, peeks to two friends and group messages', async () => {
      await friend(db, users[0], users[1]);
      await friend(db, users[0], users[2]);
      await sameIdTwice('messages', { id: crypto.randomUUID(), sender_id: users[0], recipient_id: users[1], kind: 'text', body: 'outbox hi' });
      const snap = await fileOf(0, `${users[0]}/snaps/${crypto.randomUUID()}.jpg`);
      const ids = [crypto.randomUUID(), crypto.randomUUID()];
      const both = await request('messages?select=id', { method: 'POST', body: ids.map((id, n) => ({ id, sender_id: users[0], recipient_id: users[n + 1], kind: 'snap', media_path: snap, media_type: 'photo' })), headers: { Prefer: 'return=representation' } });
      assert.equal(both.status, 201, JSON.stringify(both.data));
      const found = await request(`messages?select=id&id=in.(${ids.join(',')})`);
      assert.equal(found.data.length, 2);
      await sameIdTwice('group_messages', { id: crypto.randomUUID(), group_id: group, body: 'outbox group hi' }, 4);
    });
    await check('HTTP insert with a client-chosen id works once for posts, stories, Guess Who and comments', async () => {
      const photo = await fileOf(0, `${users[0]}/posts/${crypto.randomUUID()}.jpg`);
      await sameIdTwice('posts', { id: crypto.randomUUID(), user_id: users[0], media_path: photo, media_type: 'photo', caption: '' });
      const story = await fileOf(0, `${users[0]}/stories/${crypto.randomUUID()}.jpg`);
      await sameIdTwice('stories', { id: crypto.randomUUID(), user_id: users[0], media_path: story, media_type: 'photo' });
      const mystery = await fileOf(0, `mystery/${crypto.randomUUID()}.jpg`);
      await sameIdTwice('mystery_posts', { id: crypto.randomUUID(), user_id: users[0], media_path: mystery, media_type: 'photo', caption: '' }, 0);
      await sameIdTwice('comments', { id: crypto.randomUUID(), post_id: post, user_id: users[0], body: 'outbox comment' });
    });
  }
  // 🟢 Down now (supabase/migrations/20270104000000_down_now.sql) over real HTTP/JWT/RLS: users[20] turns it on,
  // users[21] (a friend) sees it, users[22] (not a friend) doesn't, nobody can write the table directly, and the
  // friend map's own query (src/lib/location.ts) still works next to it.
  if (!original) {
    await check('Down now over HTTP: on and off through the function, only a friend sees it, no direct writes', async () => {
      await friend(db, users[20], users[21]);
      const turn = (user, on, expected) => request('rpc/set_down_now', { user, method: 'POST', body: { turn_on: on, expected_user_id: expected } });
      const read = (user) => request('down_now?select=id,user_id,until', { user });
      const on = await turn(20, true, users[20]);
      assert.equal(on.status, 200, JSON.stringify(on.data));
      assert.equal(typeof on.data, 'string');
      assert.ok(Date.parse(on.data) > Date.now() + 59 * 60 * 1000 && Date.parse(on.data) <= Date.now() + 61 * 60 * 1000, on.data);
      const friendView = await read(21);
      assert.equal(friendView.status, 200);
      assert.deepEqual(friendView.data.map((row) => row.user_id), [users[20]]);
      assert.deepEqual(Object.keys(friendView.data[0]).sort(), ['id', 'until', 'user_id']);
      assert.equal(Date.parse(friendView.data[0].until), Date.parse(on.data));
      const stranger = await read(22);
      assert.equal(stranger.status, 200); assert.deepEqual(stranger.data, []);
      // Visitors get nothing at all.
      assert.equal((await read(null)).status, 401);
      assert.equal((await turn(null, true, users[20])).status, 401);
      // Writing the table directly is refused (only the function writes it).
      const forged = await request('down_now', { user: 22, method: 'POST', body: { user_id: users[22], until: new Date(Date.now() + 3_600_000).toISOString() } });
      assert.ok([401, 403].includes(forged.status), `${forged.status} ${JSON.stringify(forged.data)}`);
      const stretched = await request(`down_now?user_id=eq.${users[20]}`, { user: 20, method: 'PATCH', body: { until: new Date(Date.now() + 86_400_000).toISOString() } });
      assert.ok([401, 403].includes(stretched.status), `${stretched.status} ${JSON.stringify(stretched.data)}`);
      // Another account's screen can't change it.
      const wrong = await turn(21, false, users[20]);
      assert.equal(wrong.status, 400); assert.equal(wrong.data.message, 'Your login has changed - please try again');
      assert.equal((await read(21)).data.length, 1);
      // Off: gone for the friend at once.
      const off = await turn(20, false, users[20]);
      assert.equal(off.status, 200); assert.equal(off.data, null);
      assert.deepEqual((await read(21)).data, []);
      // The friend map's query is unchanged and still works.
      const map = await request('locations?select=*,profile:profiles!locations_user_id_fkey(*)', { user: 21 });
      assert.equal(map.status, 200, JSON.stringify(map.data));
    });
  }
  // 🟢 See who's online (supabase/migrations/20270108000000_online.sql) over real HTTP/JWT: users[12] has the app open,
  // users[13] (a friend) sees it, users[32] (not a friend) doesn't, the private tables can't be reached, and the
  // "Show when I'm online" switch hides it both ways. Then the same through the app's own src/lib/online.ts.
  if (!original && existsSync(new URL('../../src/lib/online.ts', import.meta.url))) {
    await check("See who's online over HTTP: friends only, private tables unreachable, the switch hides it both ways, how long ago for 2 days", async () => {
      await friend(db, users[12], users[13]);
      const rpc = (name, user, body = {}) => request(`rpc/${name}`, { user, method: 'POST', body });
      const here = await rpc('i_am_here', 12);
      assert.equal(here.status, 200, JSON.stringify(here.data));
      assert.equal(here.data, true);
      const friendView = await rpc('friends_online', 13);
      assert.equal(friendView.status, 200, JSON.stringify(friendView.data));
      assert.deepEqual(friendView.data.map((row) => row.friend_id), [users[12]]);
      assert.deepEqual(Object.keys(friendView.data[0]).sort(), ['friend_id', 'seconds_ago', 'seen_at']);
      assert.ok(friendView.data[0].seconds_ago >= 0 && friendView.data[0].seconds_ago < 60, String(friendView.data[0].seconds_ago));
      assert.ok(Math.abs(Date.parse(friendView.data[0].seen_at) - Date.now()) < 60_000, friendView.data[0].seen_at);
      const stranger = await rpc('friends_online', 32);
      assert.equal(stranger.status, 200); assert.deepEqual(stranger.data, []);
      // Visitors can run none of it.
      for (const name of ['i_am_here', 'friends_online', 'my_show_online']) assert.equal((await rpc(name, null)).status, 401, name);
      assert.equal((await rpc('set_show_online', null, { show: false, expected_user_id: users[12] })).status, 401);
      // The two tables live in the private part of the database: the API doesn't have them at all.
      for (const table of ['last_seen', 'online_settings']) {
        const direct = await request(`${table}?select=*`, { user: 12 });
        assert.notEqual(direct.status, 200, `${table}: ${direct.status} ${JSON.stringify(direct.data)}`);
      }
      // The switch: on by default; another account's screen can't change it; off hides it both ways.
      assert.equal((await rpc('my_show_online', 12)).data, true);
      const wrong = await rpc('set_show_online', 13, { show: false, expected_user_id: users[12] });
      assert.equal(wrong.status, 400); assert.equal(wrong.data.message, 'Your login has changed - please try again');
      const off = await rpc('set_show_online', 12, { show: false, expected_user_id: users[12] });
      assert.equal(off.status, 200, JSON.stringify(off.data)); assert.equal(off.data, false);
      assert.equal((await rpc('my_show_online', 12)).data, false);
      assert.deepEqual((await rpc('friends_online', 13)).data, [], 'friends no longer see you');
      assert.equal((await rpc('i_am_here', 13)).data, true);
      assert.deepEqual((await rpc('friends_online', 12)).data, [], 'and you no longer see them');
      assert.equal((await rpc('i_am_here', 12)).data, false, 'nothing is saved while it is off');
      assert.equal((await db.query('select count(*)::int as n from private.last_seen where user_id = $1', [users[12]])).rows[0].n, 0);
      // The app's own library, through supabase-js.
      const appAs = (user) => {
        const supabase = createClient('http://local.invalid', 'local-test-key', {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          global: { headers: { Authorization: `Bearer ${token(user)}` }, fetch: (url, init) => fetch(String(url).replace('http://local.invalid/rest/v1', runtime.base), init) },
        });
        const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
        return loadLibrary('online', { supabase, mocks: { 'react-native': { AppState } } });
      };
      const mine = appAs(12);
      assert.equal(await mine.fetchShowOnline(), false);
      assert.equal(await mine.setShowOnline(users[12], true), true);
      assert.equal(await mine.fetchShowOnline(), true);
      await mine.sayIAmHere();
      const seenByFriend = await appAs(13).fetchFriendsOnline();
      assert.deepEqual([...seenByFriend.keys()], [users[12]]);
      assert.equal(appAs(13).presenceFor(seenByFriend.get(users[12])).label, 'Online now');
      assert.deepEqual([...(await appAs(32).fetchFriendsOnline()).keys()], []);
      await assert.rejects(() => appAs(13).setShowOnline(users[12], false), (error) => /login has changed/.test(error.message));
      // How long ago, for up to 2 days (20270110000000_online_two_days.sql): 3 hours and 46 hours ago come over HTTP
      // with the right seconds_ago, and the app says "Active 3h ago" / "Active 1d ago" (screen readers: "Active 3 hours
      // ago" / "Active 1 day ago"). 47 hours ago doesn't come.
      for (const [hours, words, spoken] of [[3, 'Active 3h ago', 'Active 3 hours ago'], [46, 'Active 1d ago', 'Active 1 day ago']]) {
        await db.query('update private.last_seen set seen_at = now() - make_interval(hours => $2) where user_id = $1', [users[12], hours]);
        const view = await rpc('friends_online', 13);
        assert.equal(view.status, 200, JSON.stringify(view.data));
        assert.deepEqual(view.data.map((row) => row.friend_id), [users[12]]);
        assert.ok(Math.abs(view.data[0].seconds_ago - hours * 3600) <= 5, String(view.data[0].seconds_ago));
        const app = appAs(13);
        const shown = app.presenceFor((await app.fetchFriendsOnline()).get(users[12]));
        assert.equal(shown.label, words);
        assert.equal(shown.spoken, spoken);
      }
      await db.query("update private.last_seen set seen_at = now() - interval '47 hours 1 second' where user_id = $1", [users[12]]);
      assert.deepEqual((await rpc('friends_online', 13)).data, []);
    });
  }
  // 🎂 Friends' birthdays (supabase/migrations/20270109000000_birthdays.sql) over real HTTP/JWT: users[33] saved a
  // birthday on today's date and turned "Let friends know when it's my birthday" on; users[34] (a friend) sees only
  // their id, users[32] (not a friend) sees nothing, a date more than a day away is refused, the private table can't be
  // reached, and the friend still can't read the birthday itself. Then the same through the app's own
  // src/lib/birthdays.ts.
  if (!original && existsSync(new URL('../../src/lib/birthdays.ts', import.meta.url))) {
    await check("Friends' birthdays over HTTP: only if they said yes, friends only, only today, never the year", async () => {
      await friend(db, users[33], users[34]);
      await db.query(`insert into public.age_checks(user_id, birthday) values ($1, make_date(2001,
        extract(month from (now() at time zone 'utc'))::int, extract(day from (now() at time zone 'utc'))::int))`, [users[33]]);
      const today = (await db.query("select (now() at time zone 'utc')::date::text as d")).rows[0].d;
      const farAway = (await db.query("select ((now() at time zone 'utc')::date + 5)::text as d")).rows[0].d;
      const rpc = (name, user, body = {}) => request(`rpc/${name}`, { user, method: 'POST', body });
      // Off unless they turn it on.
      const before = await rpc('friends_birthdays_today', 34, { local_day: today });
      assert.equal(before.status, 200, JSON.stringify(before.data)); assert.deepEqual(before.data, []);
      const status = await rpc('birthday_sharing_status', 33);
      assert.equal(status.status, 200, JSON.stringify(status.data));
      assert.deepEqual(status.data, { sharing: false, asked: false, has_birthday: true });
      // Another account's screen can't turn it on.
      const wrong = await rpc('set_birthday_sharing', 34, { turn_on: true, expected_user_id: users[33] });
      assert.equal(wrong.status, 400); assert.equal(wrong.data.message, 'Your login has changed - please try again');
      const on = await rpc('set_birthday_sharing', 33, { turn_on: true, expected_user_id: users[33] });
      assert.equal(on.status, 200, JSON.stringify(on.data)); assert.equal(on.data, true);
      const seen = await rpc('friends_birthdays_today', 34, { local_day: today });
      assert.equal(seen.status, 200, JSON.stringify(seen.data));
      assert.deepEqual(seen.data, [{ friend_id: users[33] }], 'only the id – no date, no year');
      assert.deepEqual((await rpc('friends_birthdays_today', 32, { local_day: today })).data, []);
      const scan = await rpc('friends_birthdays_today', 34, { local_day: farAway });
      assert.equal(scan.status, 400); assert.equal(scan.data.code, '22023');
      // Visitors can run none of it.
      assert.equal((await rpc('friends_birthdays_today', null, { local_day: today })).status, 401);
      assert.equal((await rpc('birthday_sharing_status', null)).status, 401);
      assert.equal((await rpc('set_birthday_sharing', null, { turn_on: true, expected_user_id: users[33] })).status, 401);
      // The switch lives in the private part of the database; the friend can't read the birthday itself either.
      assert.notEqual((await request('birthday_sharing?select=*', { user: 33 })).status, 200);
      const ages = await request('age_checks?select=*', { user: 34 });
      assert.equal(ages.status, 200); assert.deepEqual(ages.data, []);
      // The app's own library, through supabase-js.
      const appAs = (user) => {
        const supabase = createClient('http://local.invalid', 'local-test-key', {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          global: { headers: { Authorization: `Bearer ${token(user)}` }, fetch: (url, init) => fetch(String(url).replace('http://local.invalid/rest/v1', runtime.base), init) },
        });
        const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
        return loadLibrary('birthdays', { supabase, mocks: { 'react-native': { AppState } } });
      };
      assert.deepEqual([...(await appAs(34).fetchFriendsBirthdaysToday(today))], [users[33]]);
      assert.deepEqual([...(await appAs(32).fetchFriendsBirthdaysToday(today))], []);
      assert.deepEqual([...(await appAs(34).fetchFriendsBirthdaysToday(farAway))], [], 'a far-off date shows nothing, quietly');
      const mine = appAs(33);
      assert.deepEqual({ ...(await mine.fetchBirthdaySharing()) }, { sharing: true, asked: true, hasBirthday: true });
      assert.equal(await mine.setBirthdaySharing(users[33], false), false);
      assert.deepEqual([...(await appAs(34).fetchFriendsBirthdaysToday(today))], []);
      await assert.rejects(() => appAs(34).setBirthdaySharing(users[33], true), (error) => /login has changed/.test(error.message));
    });
  }
  // 📍 Pull up (supabase/migrations/20270105000000_pull_up.sql) over real HTTP/JWT/RLS: users[23] invites users[24]
  // and users[25] (friends of 23, but not of each other); users[26] is a stranger and is left out quietly. The app's
  // own select with its three foreign-key hints works, each person gets only what the rules allow, and nobody can
  // write the tables directly.
  if (!original) {
    await check('Pull up over HTTP: send, read with the app\'s select, answer and call off; only the right people see it', async () => {
      await friend(db, users[23], users[24]);
      await friend(db, users[23], users[25]);
      const id = crypto.randomUUID();
      const rpc = (name, user, body) => request(`rpc/${name}`, { user, method: 'POST', body });
      const sendBody = { invite_id: id, friend_ids: [users[24], users[25], users[26]], note_text: '  Movie   night 🍿 ', place_text: 'My place',
        starts: new Date(Date.now() + 3_600_000).toISOString(), expected_user_id: users[23] };
      const sent = await rpc('send_pull_up', 23, sendBody);
      assert.equal(sent.status, 200, JSON.stringify(sent.data));
      assert.equal(sent.data, 2);
      // The same id again (a lost answer): the same number, nothing new.
      assert.equal((await rpc('send_pull_up', 23, sendBody)).data, 2);
      // The app's select (src/lib/pullUp.ts), with explicit foreign-key hints.
      const select = 'id,sender_id,note,place,starts_at,ends_at,created_at,invited_count,going_count,cant_count,'
        + 'sender:profiles!pull_ups_sender_id_fkey(*),'
        + 'invitees:pull_up_invitees!pull_up_invitees_pull_up_id_fkey(id,user_id,answer,answered_at,person:profiles!pull_up_invitees_user_id_fkey(*))';
      const read = (user) => request(`pull_ups?select=${encodeURIComponent(select)}&order=starts_at.asc`, { user });
      const guest = await read(24);
      assert.equal(guest.status, 200, JSON.stringify(guest.data));
      assert.equal(guest.data.length, 1);
      const [row] = guest.data;
      assert.deepEqual(Object.keys(row).sort(), ['cant_count', 'created_at', 'ends_at', 'going_count', 'id', 'invited_count', 'invitees', 'note',
        'place', 'sender', 'sender_id', 'starts_at'].sort());
      assert.equal(row.id, id);
      assert.equal(row.note, 'Movie night 🍿');
      assert.equal(row.sender.id, users[23]);
      assert.equal(Date.parse(row.ends_at) - Date.parse(row.starts_at), 6 * 3_600_000);
      assert.equal(row.invited_count, 2);
      // Person 24 isn't friends with 25: only their own row, never 25's id.
      assert.deepEqual(row.invitees.map((i) => i.user_id), [users[24]]);
      assert.equal(row.invitees[0].person.id, users[24]);
      assert.equal(row.invitees[0].answer, 'waiting');
      assert.doesNotMatch(JSON.stringify(guest.data), new RegExp(users[25]));
      // The sender sees everyone.
      const mine = await read(23);
      assert.equal(mine.status, 200);
      assert.deepEqual(mine.data[0].invitees.map((i) => i.user_id).sort(), [users[24], users[25]].sort());
      assert.ok(mine.data[0].invitees.every((i) => i.person?.id === i.user_id));
      // A stranger reads nothing; a visitor gets nothing at all.
      const stranger = await read(26);
      assert.equal(stranger.status, 200); assert.deepEqual(stranger.data, []);
      assert.deepEqual((await request('pull_up_invitees?select=id', { user: 26 })).data, []);
      assert.equal((await read(null)).status, 401);
      assert.equal((await rpc('send_pull_up', null, { ...sendBody, invite_id: crypto.randomUUID() })).status, 401);
      // Writing the tables directly is refused (only the functions write them).
      const writes = [
        request('pull_ups', { user: 23, method: 'POST', body: { sender_id: users[23], note: 'Hi', place: 'Here', starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 6 * 3_600_000).toISOString() } }),
        request(`pull_ups?id=eq.${id}`, { user: 23, method: 'PATCH', body: { going_count: 99 } }),
        request(`pull_ups?id=eq.${id}`, { user: 23, method: 'DELETE' }),
        request('pull_up_invitees', { user: 23, method: 'POST', body: { pull_up_id: id, user_id: users[26] } }),
        request(`pull_up_invitees?pull_up_id=eq.${id}`, { user: 24, method: 'PATCH', body: { answer: 'going' } }),
        request(`pull_up_invitees?pull_up_id=eq.${id}`, { user: 23, method: 'DELETE' }),
      ];
      for (const result of await Promise.all(writes)) assert.ok([401, 403].includes(result.status), `${result.status} ${JSON.stringify(result.data)}`);
      assert.equal((await db.query('select going_count from pull_ups where id = $1', [id])).rows[0].going_count, 0);
      // Answering through the function.
      const coming = await rpc('answer_pull_up', 24, { invite_id: id, coming: true, expected_user_id: users[24] });
      assert.equal(coming.status, 200, JSON.stringify(coming.data)); assert.equal(coming.data, 'going');
      const wrong = await rpc('answer_pull_up', 25, { invite_id: id, coming: true, expected_user_id: users[24] });
      assert.equal(wrong.status, 400); assert.equal(wrong.data.message, 'Your login has changed - please try again');
      const after = (await read(25)).data[0];
      assert.equal(after.going_count, 1);
      assert.deepEqual(after.invitees.map((i) => i.user_id), [users[25]]);
      // The notification switch saves like the other switches (the app's upsert).
      const prefs = await request('notification_prefs?on_conflict=user_id', { user: 24, method: 'POST', body: { user_id: users[24], pull_ups: false, messages: true },
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' } });
      assert.ok([200, 201].includes(prefs.status), `${prefs.status} ${JSON.stringify(prefs.data)}`);
      assert.equal(prefs.data[0].pull_ups, false);
      // Reporting it (the app's own names for the arguments): saved with the server's copy of what was sent; the
      // stranger is refused.
      const reported = await rpc('report_pull_up', 24, { invite_id: id, reason: 'spam', expected_user_id: users[24] });
      assert.ok([200, 204].includes(reported.status), `${reported.status} ${JSON.stringify(reported.data)}`);
      const notInvited = await rpc('report_pull_up', 26, { invite_id: id, reason: 'spam', expected_user_id: users[26] });
      assert.equal(notInvited.status, 400); assert.equal(notInvited.data.message, 'This pull up has ended or was called off.');
      // Calling it off: gone for everyone (the report keeps its copy).
      const off = await rpc('cancel_pull_up', 23, { invite_id: id, expected_user_id: users[23] });
      assert.ok([200, 204].includes(off.status), `${off.status} ${JSON.stringify(off.data)}`);
      assert.deepEqual((await read(24)).data, []);
      assert.deepEqual((await read(23)).data, []);
      const kept = (await db.query("select content_type, content_id, details from reports where reporter_id = $1", [users[24]])).rows;
      assert.equal(kept.length, 1);
      assert.deepEqual([kept[0].content_type, kept[0].content_id], ['user', users[23]]);
      assert.match(kept[0].details, new RegExp(`^Pull up ${id}: `));
    });
  }
  // 📋 Plans (supabase/migrations/20270106000000_plans.sql) over real HTTP/JWT/RLS: users[27] posts a plan; users[28]
  // and users[29] are friends of 27 but not of each other; users[31] is a stranger. The app's own select with its
  // foreign-key hints works, each person gets only what the rules allow, and nobody can write the tables directly.
  if (!original) {
    await check('Plans over HTTP: post, read with the app\'s select, join, report and delete; only friends see it', async () => {
      await friend(db, users[27], users[28]);
      await friend(db, users[27], users[29]);
      const id = crypto.randomUUID();
      const rpc = (name, user, body) => request(`rpc/${name}`, { user, method: 'POST', body });
      const postBody = { plan: id, note_text: '  Gym   at 6 🏋️ ', starts: new Date(Date.now() + 3_600_000).toISOString(), expected_user_id: users[27] };
      const posted = await rpc('post_plan', 27, postBody);
      assert.equal(posted.status, 200, JSON.stringify(posted.data));
      // The same id again (a lost answer): the same time, nothing new.
      const again = await rpc('post_plan', 27, postBody);
      assert.equal(again.status, 200);
      assert.equal(Date.parse(again.data), Date.parse(posted.data));
      assert.equal((await db.query('select count(*)::int as n from private.plan_post_log where user_id = $1', [users[27]])).rows[0].n, 1);
      // The app's select (src/lib/plans.ts), with explicit foreign-key hints.
      const select = 'id,user_id,note,starts_at,expires_at,created_at,joined_count,poster:profiles!plans_user_id_fkey(*),'
        + 'joins:plan_joins!plan_joins_plan_id_fkey(id,user_id,created_at,person:profiles!plan_joins_user_id_fkey(*))';
      const read = (user) => request(`plans?select=${encodeURIComponent(select)}&order=expires_at.asc&limit=200`, { user });
      // Joining through the function (the app's own names for the arguments).
      for (const user of [28, 29]) {
        const joined = await rpc('join_plan', user, { plan: id, joining: true, expected_user_id: users[user] });
        assert.equal(joined.status, 200, JSON.stringify(joined.data)); assert.equal(joined.data, true);
      }
      const wrong = await rpc('join_plan', 29, { plan: id, joining: true, expected_user_id: users[28] });
      assert.equal(wrong.status, 400); assert.equal(wrong.data.message, 'Your login has changed - please try again');
      const friendView = await read(28);
      assert.equal(friendView.status, 200, JSON.stringify(friendView.data));
      assert.equal(friendView.data.length, 1);
      const [row] = friendView.data;
      assert.deepEqual(Object.keys(row).sort(), ['created_at', 'expires_at', 'id', 'joined_count', 'joins', 'note', 'poster', 'starts_at', 'user_id'].sort());
      assert.equal(row.id, id);
      assert.equal(row.note, 'Gym at 6 🏋️');
      assert.equal(row.poster.id, users[27]);
      assert.equal(Date.parse(row.expires_at), Date.parse(row.starts_at), 'a timed plan disappears at its time');
      assert.equal(Date.parse(row.expires_at), Date.parse(posted.data));
      assert.equal(row.joined_count, 2);
      // Person 28 isn't friends with 29: only their own row, never 29's id.
      assert.deepEqual(row.joins.map((j) => j.user_id), [users[28]]);
      assert.deepEqual(Object.keys(row.joins[0]).sort(), ['created_at', 'id', 'person', 'user_id']);
      assert.equal(row.joins[0].person.id, users[28]);
      assert.doesNotMatch(JSON.stringify(friendView.data), new RegExp(users[29]));
      // The poster sees everyone who is in.
      const mine = await read(27);
      assert.equal(mine.status, 200);
      assert.deepEqual(mine.data[0].joins.map((j) => j.user_id).sort(), [users[28], users[29]].sort());
      assert.ok(mine.data[0].joins.every((j) => j.person?.id === j.user_id));
      // A stranger reads nothing; a visitor gets nothing at all.
      const stranger = await read(31);
      assert.equal(stranger.status, 200); assert.deepEqual(stranger.data, []);
      assert.deepEqual((await request('plan_joins?select=id', { user: 31 })).data, []);
      assert.equal((await read(null)).status, 401);
      assert.equal((await rpc('post_plan', null, { ...postBody, plan: crypto.randomUUID() })).status, 401);
      // Writing the tables directly is refused (only the functions write them).
      const writes = [
        request('plans', { user: 27, method: 'POST', body: { user_id: users[27], note: 'Hi', expires_at: new Date(Date.now() + 86_400_000).toISOString() } }),
        request(`plans?id=eq.${id}`, { user: 27, method: 'PATCH', body: { joined_count: 99 } }),
        request(`plans?id=eq.${id}`, { user: 27, method: 'DELETE' }),
        request('plan_joins', { user: 31, method: 'POST', body: { plan_id: id, user_id: users[31] } }),
        request(`plan_joins?plan_id=eq.${id}`, { user: 28, method: 'PATCH', body: { created_at: new Date(0).toISOString() } }),
        request(`plan_joins?plan_id=eq.${id}`, { user: 27, method: 'DELETE' }),
      ];
      for (const result of await Promise.all(writes)) assert.ok([401, 403].includes(result.status), `${result.status} ${JSON.stringify(result.data)}`);
      assert.equal((await db.query('select joined_count from plans where id = $1', [id])).rows[0].joined_count, 2);
      // Taking it back.
      const out = await rpc('join_plan', 29, { plan: id, joining: false, expected_user_id: users[29] });
      assert.equal(out.status, 200); assert.equal(out.data, false);
      assert.equal((await read(28)).data[0].joined_count, 1);
      // The notification switch saves like the other switches (the app's upsert).
      const prefs = await request('notification_prefs?on_conflict=user_id', { user: 28, method: 'POST', body: { user_id: users[28], plans: false, messages: true },
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' } });
      assert.ok([200, 201].includes(prefs.status), `${prefs.status} ${JSON.stringify(prefs.data)}`);
      assert.equal(prefs.data[0].plans, false);
      // The phone's switch (only your own phone).
      await db.query("insert into push_tokens(token, user_id, platform) values('qa-rest-plans', $1, 'ios')", [users[28]]);
      const pushOk = await rpc('set_plans_push_ok', 28, { push_token: 'qa-rest-plans', plans_ok: true });
      assert.equal(pushOk.status, 204, `${pushOk.status} ${JSON.stringify(pushOk.data)}`);
      assert.equal((await db.query("select can_plans from push_tokens where token = 'qa-rest-plans'")).rows[0].can_plans, true);
      // The app's own loading (src/lib/plans.ts) through supabase-js: friends' plans (`neq` you, the newest first), your
      // own (`eq` you) and a plan asked for by its id (`in`, for a plan's own screen) – all three asks work over HTTP.
      {
        const appAs = (user) => loadLibrary('plans', {
          supabase: createClient('http://local.invalid', 'local-test-key', {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
            global: { headers: { Authorization: `Bearer ${token(user)}` }, fetch: (url, init) => fetch(String(url).replace('http://local.invalid/rest/v1', runtime.base), init) },
          }),
          mocks: { './notifications': { onNotificationArrived: () => () => {} } },
        });
        // (A copy, because the app's lists come from the library's own sandbox.)
        const ids = async (rows) => JSON.parse(JSON.stringify((await rows).map((p) => [p.id, p.user_id])));
        const friendApp = appAs(28);
        assert.deepEqual(await ids(friendApp.fetchPlans(users[28])), [[id, users[27]]]);
        assert.deepEqual(await ids(friendApp.fetchPlans(users[28], [id])), [[id, users[27]]], 'asked for by id too: still once');
        assert.equal(await friendApp.findPlan(users[28], id), true);
        assert.deepEqual(await ids(appAs(27).fetchPlans(users[27])), [[id, users[27]]], 'your own plan comes back from its own ask');
        assert.deepEqual(await ids(appAs(31).fetchPlans(users[31], [id])), [], 'a stranger gets nothing, also by id');
      }
      // Reporting it: saved with the server's copy of what it said; the stranger is refused with the usual words.
      const reported = await rpc('report_plan', 28, { plan: id, reason: 'spam', expected_user_id: users[28] });
      assert.ok([200, 204].includes(reported.status), `${reported.status} ${JSON.stringify(reported.data)}`);
      const notFriend = await rpc('report_plan', 31, { plan: id, reason: 'spam', expected_user_id: users[31] });
      assert.equal(notFriend.status, 400); assert.equal(notFriend.data.message, 'This plan is over or was deleted.');
      // Deleting it: gone for everyone (the report keeps its copy).
      const gone = await rpc('delete_plan', 27, { plan: id, expected_user_id: users[27] });
      assert.ok([200, 204].includes(gone.status), `${gone.status} ${JSON.stringify(gone.data)}`);
      assert.deepEqual((await read(28)).data, []);
      assert.deepEqual((await read(27)).data, []);
      const kept = (await db.query('select content_type, content_id, details from reports where reporter_id = $1', [users[28]])).rows;
      assert.equal(kept.length, 1);
      assert.deepEqual([kept[0].content_type, kept[0].content_id], ['user', users[27]]);
      assert.match(kept[0].details, new RegExp(`^Plan ${id}: Gym at 6 🏋️ · at `));
    });
  }
  // 📊 Quick polls in group chats (supabase/migrations/20270107000000_group_polls.sql) over real HTTP/JWT/RLS:
  // users[16] makes a group with users[17] and users[18]; users[19] is not in it. A poll is a text message whose poll
  // parts only the server writes; members vote through the function and read the live totals on the message; each
  // person reads only their own vote.
  if (!original) {
    await check('Group chat polls over HTTP: make, read, vote, close; members only, own votes only, no forged totals', async () => {
      for (const user of [17, 18]) await friend(db, users[16], users[user]);
      const squad = (await own(16, "select create_peek_group('REST poll squad',$1::uuid[],current_date) as id", [[users[17], users[18]]])).rows[0].id;
      const id = crypto.randomUUID();
      const rpc = (name, user, body) => request(`rpc/${name}`, { user, method: 'POST', body });
      const pollBody = { poll: id, grp: squad, question: '  Where   should we eat? ', options: ['Pizza', ' Tacos '], expected_user_id: users[16] };
      const made = await rpc('post_group_poll', 16, pollBody);
      assert.equal(made.status, 200, JSON.stringify(made.data));
      assert.equal(Array.isArray(made.data), false, 'one message, not a list');
      assert.equal(made.data.id, id);
      assert.equal(made.data.kind, 'text');
      assert.equal(made.data.body, '📊 Poll: Where should we eat?\n• Pizza\n• Tacos\nReopen or update Peekaboo to vote');
      assert.deepEqual([made.data.poll_question, made.data.poll_options, made.data.poll_counts, made.data.poll_closed_at],
        ['Where should we eat?', ['Pizza', 'Tacos'], [0, 0], null]);
      // The same id again (a lost answer): the same message, nothing new.
      const again = await rpc('post_group_poll', 16, pollBody);
      assert.equal(again.status, 200); assert.deepEqual(again.data, made.data);
      assert.equal((await db.query('select count(*)::int as n from private.group_poll_log where user_id = $1', [users[16]])).rows[0].n, 1);
      // Members read the poll parts; someone outside the group reads nothing; a visitor gets nothing.
      const read = (user) => request(`group_messages?id=eq.${id}&select=poll_question,poll_options,poll_counts,poll_closed_at`, { user });
      for (const user of [16, 17, 18]) {
        const row = await read(user);
        assert.equal(row.status, 200, JSON.stringify(row.data));
        assert.deepEqual(row.data, [{ poll_question: 'Where should we eat?', poll_options: ['Pizza', 'Tacos'], poll_counts: [0, 0], poll_closed_at: null }]);
      }
      assert.deepEqual((await read(19)).data, []);
      assert.ok([200, 401].includes((await read(null)).status));
      if ((await read(null)).status === 200) assert.deepEqual((await read(null)).data, []);
      // Refusals come back as 400 with the app's words.
      for (const [user, body, words] of [
        [19, { ...pollBody, poll: crypto.randomUUID(), expected_user_id: users[19] }, 'Only people in this group can make a poll'],
        [17, { ...pollBody, poll: crypto.randomUUID(), expected_user_id: users[16] }, 'Your login has changed - please try again'],
        [17, { ...pollBody, poll: crypto.randomUUID(), options: ['Pizza'], expected_user_id: users[17] }, 'A poll needs 2 to 4 options.'],
        [17, { ...pollBody, poll: crypto.randomUUID(), options: ['Pizza', 'pizza'], expected_user_id: users[17] }, 'Two options are the same – change one.'],
        [17, { ...pollBody, poll: id, expected_user_id: users[17] }, 'Something went wrong – please try again.'],
      ]) {
        const refused = await rpc('post_group_poll', user, body);
        assert.equal(refused.status, 400, `${words}: ${refused.status} ${JSON.stringify(refused.data)}`); assert.equal(refused.data.message, words);
      }
      assert.equal((await rpc('post_group_poll', null, { ...pollBody, poll: crypto.randomUUID() })).status, 401);
      // Nobody can write the poll parts or the votes around the functions.
      const forged = await request('group_messages', { user: 17, method: 'POST', body: { group_id: squad, sender_id: users[17], body: 'fake', poll_question: 'Q?', poll_options: ['A', 'B'], poll_counts: [9, 0] } });
      assert.equal(forged.status, 403, `${forged.status} ${JSON.stringify(forged.data)}`);
      const plain = await request('group_messages', { user: 17, method: 'POST', body: { group_id: squad, sender_id: users[17], body: 'a normal text still works' } });
      assert.equal(plain.status, 201, `${plain.status} ${JSON.stringify(plain.data)}`);
      const patched = await request(`group_messages?id=eq.${id}`, { user: 16, method: 'PATCH', body: { poll_counts: [50, 0], poll_closed_at: new Date().toISOString() }, headers: { Prefer: 'return=representation' } });
      assert.ok([200, 404].includes(patched.status), `PATCH ${patched.status}`); assert.deepEqual(patched.status === 200 ? patched.data : [], []);
      for (const write of [
        request('group_poll_votes', { user: 17, method: 'POST', body: { message_id: id, user_id: users[17], choice: 0 } }),
        request(`group_poll_votes?message_id=eq.${id}`, { user: 17, method: 'PATCH', body: { choice: 1 } }),
        request(`group_poll_votes?message_id=eq.${id}`, { user: 17, method: 'DELETE' }),
      ]) {
        const result = await write;
        assert.ok([401, 403].includes(result.status), `${result.status} ${JSON.stringify(result.data)}`);
      }
      // Voting through the function.
      const voteAs = (user, pick, expected = users[user]) => rpc('vote_group_poll', user, { poll: id, pick, expected_user_id: expected });
      let voted = await voteAs(17, 0);
      assert.equal(voted.status, 200, JSON.stringify(voted.data)); assert.deepEqual(voted.data, { counts: [1, 0], mine: 0, closed_at: null });
      voted = await voteAs(18, 1);
      assert.deepEqual(voted.data, { counts: [1, 1], mine: 1, closed_at: null });
      for (const [user, pick, expected, words] of [
        // Someone outside the group gets the same answer as for a poll that isn't there.
        [19, 0, users[19], 'This poll is gone'],
        [17, 5, users[17], 'Pick one of the options'],
        [17, 1, users[18], 'Your login has changed - please try again'],
      ]) {
        const refused = await voteAs(user, pick, expected);
        assert.equal(refused.status, 400, `${words}: ${refused.status} ${JSON.stringify(refused.data)}`); assert.equal(refused.data.message, words);
      }
      const visitor = await rpc('vote_group_poll', null, { poll: id, pick: 0, expected_user_id: users[17] });
      assert.ok([401, 403, 404].includes(visitor.status), `visitor ${visitor.status}`);
      // Everyone in the chat reads the same totals; each person reads only their own vote.
      assert.deepEqual((await read(16)).data[0].poll_counts, [1, 1]);
      assert.deepEqual((await request(`group_poll_votes?message_id=eq.${id}&select=user_id,choice`, { user: 17 })).data, [{ user_id: users[17], choice: 0 }]);
      assert.deepEqual((await request(`group_poll_votes?message_id=eq.${id}`, { user: 16 })).data, []);
      assert.deepEqual((await request(`group_poll_votes?message_id=eq.${id}`, { user: 19 })).data, []);
      // Only the person who made it can close it; then nobody can vote.
      const notMine = await rpc('close_group_poll', 17, { poll: id, expected_user_id: users[17] });
      assert.equal(notMine.status, 400); assert.equal(notMine.data.message, 'Only the person who made this poll can close it');
      const closed = await rpc('close_group_poll', 16, { poll: id, expected_user_id: users[16] });
      assert.equal(closed.status, 200, JSON.stringify(closed.data)); assert.ok(Date.parse(closed.data) > 0);
      const late = await voteAs(17, 1);
      assert.equal(late.status, 400); assert.equal(late.data.message, 'This poll is closed');
      assert.equal(Date.parse((await read(18)).data[0].poll_closed_at), Date.parse(closed.data));
      // The app's own functions (src/lib/groupPolls.ts) through supabase-js, once the app's part is there.
      if (existsSync(new URL('../../src/lib/groupPolls.ts', import.meta.url))) {
        const supabase = createClient('http://local.invalid', 'local-test-key', {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          global: { headers: { Authorization: `Bearer ${token(17)}` }, fetch: (url, init) => fetch(String(url).replace('http://local.invalid/rest/v1', runtime.base), init) },
        });
        const { postGroupPoll, voteGroupPoll, fetchMyPollVotes, closeGroupPoll } = loadLibrary('groupPolls', { supabase });
        const copy = (value) => JSON.parse(JSON.stringify(value));
        const second = crypto.randomUUID();
        const posted = copy(await postGroupPoll(users[17], { id: second, groupId: squad, question: 'Movie tonight?', options: ['Yes', 'No', 'Maybe'] }));
        assert.deepEqual([posted.id, posted.kind, posted.poll_counts], [second, 'text', [0, 0, 0]]);
        assert.deepEqual(copy(await voteGroupPoll(users[17], second, 2)), { counts: [0, 0, 1], mine: 2, closedAt: null });
        assert.deepEqual(copy([...(await fetchMyPollVotes(users[17], [id, second]))].sort()), [[id, 0], [second, 2]].sort());
        assert.ok(Date.parse(await closeGroupPoll(users[17], second)) > 0);
        await assert.rejects(() => voteGroupPoll(users[17], second, 0), (error) => /closed/.test(error.message));
      }
      // Leaving keeps your vote in the totals (so nobody can tell what you voted from which total went down).
      const left = await request(`peek_group_members?group_id=eq.${squad}&user_id=eq.${users[18]}`, { user: 18, method: 'DELETE' });
      assert.ok([200, 204].includes(left.status), `leave ${left.status} ${JSON.stringify(left.data)}`);
      assert.deepEqual((await read(16)).data[0].poll_counts, [1, 1]);
    });
  }
  // ⚡ Home's feed (src/lib/feed.ts): your friends' ids from a light request, then the posts with YOUR like inside
  // (`my_like:likes(user_id)` filtered with `my_like.user_id=eq.<you>`), so no separate likes request is needed.
  // Through the app's own fetchDiscover and supabase-js, over real HTTP/JWT/RLS.
  if (!original) {
    await check("the app's own Home feed: friend ids, posts and likes in two round trips, with only YOUR like marked", async () => {
      await friend(db, users[10], users[11]);
      const theirs = (await own(11, 'insert into posts(user_id,media_path,caption) values($1,$2,$3) returning id', [users[11], `${users[11]}/posts/feed.jpg`, 'friend post'])).rows[0].id;
      const liked = (await own(11, 'insert into posts(user_id,media_path,caption) values($1,$2,$3) returning id', [users[11], `${users[11]}/posts/feed2.jpg`, 'liked post'])).rows[0].id;
      // Someone else liked the first post; you liked the second.
      await own(11, 'insert into likes(post_id,user_id) values($1,$2)', [theirs, users[11]]);
      await own(10, 'insert into likes(post_id,user_id) values($1,$2)', [liked, users[10]]);
      const sent = [];
      const supabase = createClient('http://local.invalid', 'local-test-key', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: {
          headers: { Authorization: `Bearer ${token(10)}` },
          fetch: (url, init) => {
            const local = String(url).replace('http://local.invalid/rest/v1', runtime.base);
            sent.push(decodeURIComponent(new URL(local).pathname + new URL(local).search));
            return fetch(local, init);
          },
        },
      });
      const { fetchDiscover } = loadLibrary('feed', { supabase });
      const result = await fetchDiscover(users[10]);
      const byId = new Map(result.posts.map((row) => [row.id, row]));
      assert.ok(byId.has(theirs) && byId.has(liked), JSON.stringify(result.posts.map((row) => row.id)));
      assert.equal(byId.get(theirs).likedByMe, false, 'someone else\'s like is not yours');
      assert.equal(byId.get(theirs).likeCount, 1);
      assert.equal(byId.get(liked).likedByMe, true);
      assert.equal(byId.get(liked).fromEveryone, false);
      assert.ok(!('my_like' in byId.get(liked)));
      assert.ok(sent.every((path) => !path.startsWith('/likes')), `no separate likes request: ${sent.join(' | ')}`);
      assert.ok(sent.some((path) => path.includes('my_like.user_id=eq.')), sent.join(' | '));
      const friendships = sent.filter((path) => path.startsWith('/friendships'));
      assert.equal(friendships.length, 1);
      assert.doesNotMatch(friendships[0], /profiles/);
    });
  }
} finally {
  await mkdir(new URL('../../.qa/', import.meta.url), { recursive: true });
  const result = { engine: 'PostgreSQL 16 + PostgREST 16.5, real HTTP/JWT/roles/RLS; Auth signup and Storage service not running', revision: 'a9e5ddf88e785bd8378b2b7d9dcd7e341df439b1', original, stress, checks, metrics, knownIssues };
  await writeFile(new URL(`../../.qa/rest-${original ? 'before' : 'after'}.json`, import.meta.url), JSON.stringify(result, null, 2));
  await runtime.stop();
}
console.log(`${checks.filter(row => row.passed).length} passed; ${checks.filter(row => !row.passed).length} failed`);
if (checks.some(row => !row.passed)) process.exitCode = 1;
