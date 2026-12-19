// A made-up world of invented people for the break-in tests (tests/database/qa-break-in.test.mjs).
// Everything lives in a local, in-memory database (PGlite). Nothing here talks to a live project.
// Every private thing carries a tag "canary_<letters>_<name>": the letters say who may see it
// (v = Vic, t = Tia (16), f = Fay, a = an adult stranger, b = someone Vic and Tia blocked, k = a 15-year-old stranger,
//  x = a friend of a friend, h = Hal (ghost mode, a friend of the stranger), p = Pam (Plus)).
// A tag that shows up for anyone else is a leak.
import { createLocalDatabase, seedUsers } from './local-db.mjs';

export const LETTERS = ['v', 't', 'f', 'a', 'b', 'k', 'x', 'h', 'p'];
export const id = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;

export async function buildWorld() {
  const db = await createLocalDatabase();
  const users = await seedUsers(db, 9);
  const [V, T, F, A, B, K, X, H, P] = users;
  const who = { v: V, t: T, f: F, a: A, b: B, k: K, x: X, h: H, p: P };
  const problems = [];
  const ins = async (table, row) => {
    const cols = Object.keys(row);
    const sql = `insert into ${table} (${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')})`;
    try { await db.query(sql, cols.map((c) => row[c])); } catch (error) { problems.push(`${table}: ${error.message}`); }
  };
  const run = async (sql, args = []) => { try { return (await db.query(sql, args)).rows; } catch (error) { problems.push(`${sql.slice(0, 60)}: ${error.message}`); return []; } };

  await db.exec('set session_replication_role = replica');
  await run(`update profiles set is_private = true, location_sharing = true, bio = 'bio of ' || username where id in ($1, $2)`, [V, T]);
  await run(`update profiles set location_sharing = false where id = $1`, [H]);
  const birthdays = { v: '1990-05-06', t: '2010-03-04', f: '1991-01-01', a: '1985-01-01', b: '1988-01-01', k: '2011-02-02', x: '1992-01-01', h: '1993-01-01', p: '1994-01-01' };
  for (const [letter, day] of Object.entries(birthdays)) await ins('age_checks', { user_id: who[letter], birthday: day, blocked: false });
  const friends = [[V, F], [T, F], [V, T], [X, F], [A, H], [V, P]];
  let n = 100;
  const friendshipIds = [];
  for (const [a, b] of friends) { const fid = id(n++); friendshipIds.push(fid); await ins('friendships', { id: fid, requester_id: a, addressee_id: b, status: 'accepted', accepted_at: new Date() }); }
  const pendingRequest = id(n++);
  await ins('friendships', { id: pendingRequest, requester_id: P, addressee_id: T, status: 'pending' });
  await ins('blocks', { blocker_id: V, blocked_id: B });
  await ins('blocks', { blocker_id: T, blocked_id: B });
  await ins('close_friends', { owner: V, friend: F });
  await ins('close_friends', { owner: T, friend: F });
  await ins('besties', { owner: V, friend: F });
  const L1 = id(201); const L2 = id(202); const L3 = id(203);
  await ins('audience_people', { list_id: L1, owner: V, member: F });
  await ins('audience_people', { list_id: L2, owner: T, member: F });
  await ins('audience_people', { list_id: L3, owner: V, member: T });

  const ids = { user: [V, T, F, H, P], list: [L1, L2, L3], post: [], story: [], message: [], group: [], gmsg: [], checkin: [], plan: [], pullup: [], invitee: [], hitup: [], nomination: [], forfeit: [], mystery: [], live: [], comment: [], idea: [], report: [], keep: [], friendship: [...friendshipIds, pendingRequest], livecomment: [], liveinvite: [] };
  const post = async (num, owner, tag, audience, extra = {}) => {
    const pid = id(num); ids.post.push(pid);
    await ins('posts', { id: pid, user_id: owner, media_path: `${owner}/posts/${tag}.jpg`, caption: `${tag}_caption`, audience, ...extra });
    return pid;
  };
  const pv1 = await post(301, V, 'canary_vftp_pv1', 'everyone');
  const pv2 = await post(302, V, 'canary_vf_pv2', 'close_friends');
  const pv3 = await post(303, V, 'canary_vf_pv3', `list:${L1}`);
  const pv4 = await post(304, V, 'canary_vftp_pv4drop', 'everyone', { blur_path: `${V}/blurs/canary_vftp_pv4blur.jpg` });
  await run(`update posts set drop_day = (now() at time zone 'utc')::date - 1, drop_offset_minutes = 0, drop_late_seconds = 0 where id = $1`, [pv4]);
  const pv5 = await post(305, V, 'canary_vt_pv5', `list:${L3}`);
  const pt1 = await post(306, T, 'canary_tvf_pt1', 'everyone');
  const pt2 = await post(307, T, 'canary_tf_pt2', `list:${L2}`);
  const story = async (num, owner, tag, audience) => {
    const sid = id(num); ids.story.push(sid);
    await ins('stories', { id: sid, user_id: owner, media_path: `${owner}/stories/${tag}.jpg`, audience, expires_at: new Date(Date.now() + 20 * 3600e3) });
    return sid;
  };
  const sv1 = await story(401, V, 'canary_vftp_sv1', 'everyone');
  const sv2 = await story(402, V, 'canary_vf_sv2', 'close_friends');
  const st1 = await story(403, T, 'canary_tvf_st1', 'everyone');
  await ins('story_views', { story_id: sv1, viewer_id: F });
  await ins('drop_views', { post_id: pv4, viewer_id: F, revealed: true, revealed_at: new Date() });
  await ins('likes', { post_id: pv2, user_id: F });
  const c1 = id(501); ids.comment.push(c1);
  await ins('comments', { id: c1, post_id: pv2, user_id: F, body: 'canary_vf_comment' });

  const msg = async (num, from, to, row) => { const mid = id(num); ids.message.push(mid); await ins('messages', { id: mid, sender_id: from, recipient_id: to, ...row }); return mid; };
  const m1 = await msg(601, V, F, { kind: 'text', body: 'canary_vf_dm1' });
  const m2 = await msg(602, V, T, { kind: 'text', body: 'canary_vt_dm2' });
  const m3 = await msg(603, T, F, { kind: 'text', body: 'canary_tf_dm3' });
  const m4 = await msg(604, V, F, { kind: 'snap', media_path: `${V}/snaps/canary_vf_snap.jpg` });
  const m5 = await msg(605, F, V, { kind: 'dare', body: 'canary_vf_dare do a dance' });
  await ins('message_reactions', { message_id: m1, user_id: F, emoji: '❤️' });

  const G1 = id(701); ids.group.push(G1);
  await ins('peek_groups', { id: G1, name: 'canary_vtf_group', created_by: V });
  for (const member of [V, T, F]) await ins('peek_group_members', { group_id: G1, user_id: member, added_by: V, joined_day: new Date().toISOString().slice(0, 10) });
  const gmsg = async (num, from, row) => { const gid = id(num); ids.gmsg.push(gid); await ins('group_messages', { id: gid, group_id: G1, sender_id: from, ...row }); return gid; };
  const gm1 = await gmsg(711, V, { kind: 'text', body: 'canary_vtf_gmsg' });
  const gm2 = await gmsg(712, V, { kind: 'snap', media_path: `${V}/snaps/canary_vtf_gsnap.jpg`, media_type: 'photo' });
  const gm3 = await gmsg(713, V, { kind: 'text', body: 'canary_vtf_polltext', poll_question: 'canary_vtf_poll', poll_options: ['one', 'two'], poll_counts: [0, 0] });
  await ins('group_poll_votes', { message_id: gm3, user_id: T, choice: 1 });

  await ins('locations', { user_id: V, latitude: 12.345678, longitude: 98.765432, rough: false });
  await ins('locations', { user_id: T, latitude: 23.456789, longitude: 87.654321, rough: false });
  await ins('locations', { user_id: H, latitude: 34.567891, longitude: 76.543219, rough: false });
  const ci = id(801); ids.checkin.push(ci);
  await ins('check_ins', { id: ci, user_id: V, photo_path: `${V}/canary_vftp_ci.jpg`, area_name: 'canary_vftp_area', place_name: 'canary_vftp_spot', latitude: 45.678912, longitude: 65.432198, rough: false, audience: 'friends', expires_at: new Date(Date.now() + 20 * 3600e3) });
  const plan = id(811); ids.plan.push(plan);
  // (With a place, the Plans tab's new column: it must reach exactly the same people as the note.)
  await run(`insert into plans (id, user_id, note, place, expires_at) values ($1, $2, 'canary_vftp_plan', 'canary_vftp_planplace', now() + interval '24 hours')`, [plan, V]);
  const pull = id(821); ids.pullup.push(pull);
  await run(`insert into pull_ups (id, sender_id, note, place, starts_at, ends_at, invited_count) values ($1, $2, 'canary_vf_pullup', 'canary_vf_place', now(), now() + interval '6 hours', 1)`, [pull, V]);
  const invitee = id(822); ids.invitee.push(invitee);
  await ins('pull_up_invitees', { id: invitee, pull_up_id: pull, user_id: F });
  await run(`insert into down_now (user_id, until) values ($1, now() + interval '1 hour')`, [V]);
  const hit = id(831); ids.hitup.push(hit);
  await ins('hit_ups', { id: hit, from_user: X, to_user: V, message: 'canary_vx_hitup', status: 'pending' });
  const keep = id(841); ids.keep.push(keep);
  await ins('keeps', { id: keep, user_id: V, media_path: `${V}/keeps/canary_v_keep.jpg`, media_type: 'photo' });
  await ins('profile_socials', { user_id: V, snapchat: 'canary_vftp_snapname', instagram: 'canary_vftp_insta', show_to_friends: true });
  await ins('profile_socials', { user_id: T, snapchat: 'canary_t_snapname', show_to_friends: false });
  await ins('private.profile_views', { profile_id: V, viewer_id: P });
  await ins('private.profile_views', { profile_id: V, viewer_id: F });
  const rep = id(851); ids.report.push(rep);
  await ins('reports', { id: rep, reporter_id: V, reported_user_id: A, content_type: 'user', content_id: A, reason: 'spam', details: 'canary_v_report' });
  await ins('push_tokens', { token: 'ExponentPushToken[canary_v_push]', user_id: V, platform: 'ios' });
  await ins('invite_codes', { user_id: V, code: 'BCDFGHJKLM' });
  const idea = id(861); ids.idea.push(idea);
  await ins('dare_ideas', { id: idea, user_id: V, text: 'canary_v_hiddenidea', hidden: true });
  const mys = id(871); ids.mystery.push(mys);
  await ins('mystery_posts', { id: mys, user_id: V, media_path: 'mystery/canary_vftp_mys.jpg', media_type: 'photo', caption: 'canary_vftp_myscaption', expires_at: new Date(Date.now() + 20 * 3600e3) });
  const nom = id(881); ids.nomination.push(nom);
  await run(`insert into dare_nominations (id, dare_day, from_user, to_user, expires_at) values ($1, (now() at time zone 'utc')::date - 2, $2, $3, now() - interval '1 hour')`, [nom, V, F]);
  const forf = id(882); ids.forfeit.push(forf);
  await run(`insert into forfeits (id, nomination_id, from_user, to_user, forfeit_key, forfeit_text) values ($1, $2, $3, $4, 'k', 'canary_vf_forfeit')`, [forf, nom, V, F]);
  await run(`insert into plus_members (user_id, expires_at) values ($1, now() + interval '30 days'), ($2, now() + interval '30 days')`, [P, V]);
  await ins('friend_settings', { user_id: V, friend_id: F, pinned: true });
  await ins('legal_acceptances', { user_id: V, document: 'terms', version: '1' });
  await ins('notification_prefs', { user_id: V });
  const live = id(891); ids.live.push(live);
  await run(`insert into lives (id, host_id, room, ends_at, on_air_at) values ($1::uuid, $2, 'live_' || $1::text, now() + interval '30 minutes', now())`, [live, V]);
  const lc = id(892); ids.livecomment.push(lc);
  await ins('live_comments', { id: lc, live_id: live, user_id: F, name: 'Fay', body: 'canary_vftp_livecomment' });
  await ins('live_viewers', { live_id: live, user_id: F });
  await ins('private.birthday_sharing', { user_id: V, share_birthday: false });
  await ins('private.last_seen', { user_id: V, seen_at: new Date() });
  await db.exec('set session_replication_role = origin');

  // Number tags: who may see each one.
  const numbers = {
    '12.345678': 'vftp', '98.765432': 'vftp', '23.456789': 'tvf', '87.654321': 'tvf', '34.567891': 'h', '76.543219': 'h',
    '45.678912': 'vftp', '65.432198': 'vftp', '1990-05-06': 'v', '2010-03-04': 't', '2011-02-02': 'k',
  };
  return { db, who, ids, problems, numbers, named: { V, T, F, A, B, K, X, H, P, pv1, pv2, pv3, pv4, pv5, pt1, pt2, sv1, sv2, st1, m1, m2, m3, m4, m5, G1, gm1, gm2, gm3, ci, plan, pull, invitee, hit, keep, rep, idea, mys, nom, forf, live, lc, L1, L2, L3, c1, pendingRequest } };
}

// Every tag in `text` that the person with `letter` may NOT see.
export function leaks(text, letter, numbers) {
  const found = new Set();
  for (const match of text.matchAll(/canary_([a-z]+)_[a-z0-9]+/gi)) {
    if (!match[1].toLowerCase().includes(letter)) found.add(match[0].toLowerCase());
  }
  for (const [token, allowed] of Object.entries(numbers)) {
    if (!allowed.includes(letter) && text.includes(token)) found.add(token);
  }
  return [...found];
}
