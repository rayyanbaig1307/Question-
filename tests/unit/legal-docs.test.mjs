// The legal documents: the copies in the app (src/lib/legalDocs.ts) and on the website (website/) must match
// legal/*.md, and the paid-app wording Apple checks (Peekaboo+ terms, RevenueCat in the Privacy Policy) must be
// there. The documents must also say what the app and the database really do (who can add you as a friend, how
// to report, who approves community dares). If this fails after editing legal/, run
// `node scripts/sync-legal.mjs` and `node scripts/build-website.mjs`.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const file = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const legal = (name) => file(`legal/${name}`).trim();

// The app's copy is plain JSON inside a TypeScript file.
const appCopy = () => {
  const text = file('src/lib/legalDocs.ts');
  const start = text.indexOf('= {') + 2;
  const end = text.lastIndexOf('} as const');
  return JSON.parse(text.slice(start, end + 1));
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// "6 November 2026" → "2026-11-06"
const effectiveDate = (markdown) => {
  const match = markdown.match(/\*\*Effective date:\*\* (\d{1,2}) (\w+) (\d{4})/);
  if (!match) throw new Error('No effective date');
  const month = MONTHS.indexOf(match[2]) + 1;
  return `${match[3]}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
};

// Everything from `heading` onwards is for the operator, not users (same as the two scripts).
const cutFrom = (text, heading) => {
  const at = text.indexOf(heading);
  return at === -1 ? text : text.slice(0, at).trim();
};

// The newest version of a SQL function (migrations run in filename order, so the last one that makes it wins):
// that's the rule the database uses now. Returns just that function, up to its closing "$$;".
const newestFunction = (name) => {
  const dir = 'supabase/migrations';
  const made = new RegExp(`create (or replace )?function ${name.replace('.', '\\.')}\\(`, 'gi');
  const names = readdirSync(join(root, dir)).filter((n) => n.endsWith('.sql')).sort();
  let found = null;
  for (const n of names) {
    const text = file(`${dir}/${n}`);
    for (const match of text.matchAll(made)) found = text.slice(match.index, text.indexOf('$$;', match.index));
  }
  if (!found) throw new Error(`No migration makes ${name}`);
  return found;
};

const terms = legal('TERMS_OF_SERVICE.md');
const privacy = legal('PRIVACY_POLICY.md');
const guidelines = legal('COMMUNITY_GUIDELINES.md');
const support = legal('SUPPORT.md');
const dareRulesFull = legal('DARE_SAFETY_RULES.md');
const dareRules = cutFrom(dareRulesFull, '## The "I understand" screen');
const checklist = legal('APPLE_APP_STORE_CHECKLIST.md');
const readme = legal('README.md');

describe('legal documents', () => {
  it('the app shows the same text as legal/*.md', () => {
    const docs = appCopy();
    expect(docs.terms).toBe(terms);
    expect(docs.privacy).toBe(privacy);
    expect(docs.guidelines).toBe(guidelines);
    expect(docs['dare-rules']).toBe(dareRules);
    // The operator-only part never reaches the app.
    expect(docs['dare-rules']).not.toContain('Dare content review');
  });

  it('every website page shows the text of its legal/*.md file', () => {
    // The same steps as scripts/build-website.mjs: Markdown → HTML, and links to the .md files go to the pages.
    const pages = [
      ['support.html', support],
      ['privacy.html', privacy],
      ['terms.html', terms],
      ['guidelines.html', guidelines],
      ['dare-safety.html', dareRules],
    ];
    const pageFor = Object.fromEntries([
      ['SUPPORT.md', 'support.html'],
      ['PRIVACY_POLICY.md', 'privacy.html'],
      ['TERMS_OF_SERVICE.md', 'terms.html'],
      ['COMMUNITY_GUIDELINES.md', 'guidelines.html'],
      ['DARE_SAFETY_RULES.md', 'dare-safety.html'],
    ]);
    for (const [page, markdown] of pages) {
      const body = marked
        .parse(markdown, { breaks: true })
        .replace(/href="([A-Z_]+\.md)(#[^"]*)?"/g, (all, md, hash = '') => (pageFor[md] ? `href="${pageFor[md]}${hash}"` : all));
      expect(file(`website/${page}`), `website/${page} is out of date – run node scripts/build-website.mjs`).toContain(`<main>${body}</main>`);
    }
    expect(file('website/dare-safety.html')).not.toContain('Dare content review');
  });

  it('the website was rebuilt after the last change', () => {
    for (const [page, markdown] of [['terms.html', terms], ['privacy.html', privacy]]) {
      const date = markdown.match(/\*\*Effective date:\*\* (\d{1,2} \w+ \d{4})/)[1];
      expect(file(`website/${page}`)).toContain(`<strong>Effective date:</strong> ${date}`);
    }
    expect(file('website/terms.html')).toContain('reportaproblem.apple.com');
    expect(file('website/privacy.html')).toContain('RevenueCat, Inc.');
  });

  it('people are asked to agree again when the Terms change', () => {
    const version = file('src/lib/legal.ts').match(/TERMS_VERSION = '(\d{4}-\d{2}-\d{2})'/)[1];
    // A newer effective date means new Terms: TERMS_VERSION must be bumped to at least that day.
    expect(version >= effectiveDate(terms)).toBe(true);
  });

  it('the Terms have the subscription wording Apple asks for', () => {
    expect(terms).not.toMatch(/Peekaboo is free\.|this is nil/);
    expect(terms).toContain('2865113 Ontario Inc.');
    expect(terms).toContain('## 9. Peekaboo+ (optional subscription)');
    expect(terms).toContain('Apple Account');
    expect(terms).toContain('renews **every month**');
    expect(terms).toContain('at least 24 hours before the end of the current month');
    expect(terms).toContain('Settings → your name → Subscriptions');
    expect(terms).toContain('reportaproblem.apple.com');
    expect(terms).toContain('does not cancel your subscription');
    expect(terms).toContain('Sign in with Apple');
  });

  it('the Privacy Policy names RevenueCat, the face filters and the Peekaboo+ insights', () => {
    expect(privacy).toContain('**RevenueCat, Inc.**');
    expect(privacy).toContain('ML Kit');
    expect(privacy).toContain('never store face points');
    expect(privacy).toContain('Show me in Profile views');
    expect(privacy).toContain('⭐ badge');
    expect(privacy).not.toMatch(/do \*\*not\*\* collect: contacts\/address book, health data, financial information/);
  });

  it('the Guidelines list the report reasons the app offers', () => {
    expect(guidelines).toMatch(/dangerous or harmful/);
    expect(guidelines).toMatch(/self-harm/);
    // Every reason in the app's report menu (src/lib/safety.ts), without its emoji.
    const reasons = file('src/lib/safety.ts').match(/REPORT_REASONS = \[([\s\S]*?)\] as const/)[1];
    const labels = [...reasons.matchAll(/label: '([^']+)'/g)].map((m) => m[1].replace(/[^A-Za-z -]/g, '').trim().toLowerCase());
    expect(labels.length).toBeGreaterThanOrEqual(6);
    for (const label of labels) expect(guidelines.toLowerCase()).toContain(label);
  });

  it('the Privacy Policy says who can add you as a friend the way the database does it', () => {
    // The database: friends at once only with an adult's public account that already follows you; otherwise a
    // request (supabase/migrations/20261220000000_launch_safety.sql, then 20270202000000_follows.sql).
    const addFriend = newestFunction('public.send_friend_request');
    expect(addFriend).toMatch(/if not they_are_private and private\.age_group\(target\) = 'adult' and private\.follows\(target, me\) then/);
    expect(addFriend).toMatch(/insert into public\.friendships \(requester_id, addressee_id\) values \(me, target\);\s+return 'pending';\s+end;\s*$/);
    // Following (supabase/migrations/20270202000000_follows.sql): the same rule – a request for a private account,
    // anyone under 18 and anyone with no birthday.
    expect(newestFunction('public.follow')).toMatch(/private|age_group/);
    expect(privacy).toContain(
      'If your account is public and you are 18 or over, anyone can follow you straight away. If you are under 18 (or haven\'t saved your birthday), or your account is private, people send a follow request that you can accept or decline – nobody follows you until you say yes.',
    );
    expect(privacy).not.toMatch(/if your account is public, anyone can (add|follow) you/i);
    expect(privacy).toContain('Nobody can follow or add someone under 18 straight away');
    // The Terms never promise the opposite.
    expect(terms).not.toMatch(/add (you|anyone|a public account) as a friend straight away/i);
  });

  it('the Privacy Policy and the App Privacy answers mention ML Kit\'s random code for each install', () => {
    expect(privacy).toContain('a random code for this install');
    const google = privacy.split('\n').find((line) => line.startsWith('| **Google LLC**'));
    expect(google).toContain('a random code for this install');
    const deviceId = checklist.split('\n').find((line) => line.startsWith('| Identifiers → **Device ID**'));
    expect(deviceId).toContain('ML Kit');
    expect(deviceId).toContain('**Analytics**');
    expect(deviceId).toContain('**Tracking: No**');
    const diagnostics = checklist.split('\n').find((line) => line.startsWith('| Diagnostics → **Performance Data**'));
    expect(diagnostics).toContain('ML Kit data-disclosure page');
  });

  it('the Guidelines and Support say how to report: ⋯ menu, or press and hold a comment or chat message', () => {
    const menu = 'For a post, story, peek, profile, Guess Who post, community post or hit up, tap its **⋯** menu.';
    const hold = 'For a comment or a chat message, **press and hold** it.';
    for (const doc of [guidelines, support]) {
      expect(doc).toContain(menu);
      expect(doc).toContain(hold);
    }
    // The old Support text sent people to a ⋯ on comments, which don't have one.
    expect(support).not.toMatch(/⋯\*\* on any post, story, peek, comment/);
    // The app really works that way: comments and chat messages open their menu with a long press.
    expect(file('src/app/(app)/comments/[postId].tsx')).toMatch(/onLongPress=\{\(\) => \{[\s\S]{0,160}openMenu\(item\)/);
    expect(file('src/app/(app)/chat/[id].tsx')).toMatch(/onLongPress=\{\(\) => \{[\s\S]{0,160}openMenu\(item\)/);
    expect(file('src/app/(app)/groups/chat/[id].tsx')).toContain('onLongPress={() => openMessageMenu(item)}');
  });

  it('Support answers cancel, restore and refund for Peekaboo+', () => {
    expect(support).toContain('**Settings → your name → Subscriptions → Peekaboo+**');
    expect(support).toContain('**Restore purchases**');
    expect(support).toContain('**reportaproblem.apple.com**');
    // The same words as the Peekaboo+ screen and the Terms.
    expect(file('src/app/(app)/plus.tsx')).toContain('Restore purchases');
    expect(terms).toContain('Settings → your name → Subscriptions → Peekaboo+');
  });

  it('the Dare Safety Rules say community dares need our OK, like the database', () => {
    // The database only picks an approved idea (supabase/migrations/20261220000000_launch_safety.sql).
    const pick = newestFunction('public.pick_daily_dare');
    expect(pick).toMatch(/d\.approved_at is not null/);
    expect(dareRules).toContain("A dare idea only becomes everyone's daily dare after the Peekaboo team has read it and approved it.");
    const row = checklist.split('\n').find((line) => line.includes('Physical harm, dares'));
    expect(row).toContain('approve');
    expect(row).toContain('1.4.5');
    expect(row).not.toContain('1.4.1');
  });

  // Lives 🔴 (app 1.2): the Terms don't change (old downloads must show nothing new – no re-accept screen), so
  // the live duties are in the Community Guidelines (part of the Terms) and the Live rules card, and LiveKit is
  // named in the Privacy Policy. If the Terms are changed on purpose later, update the first two lines with the
  // new TERMS_VERSION.
  it('lives: the Terms and TERMS_VERSION stay as they were; Privacy names LiveKit; the Guidelines have the live rules', () => {
    expect(file('src/lib/legal.ts')).toContain("TERMS_VERSION = '2026-11-06'");
    expect(effectiveDate(terms)).toBe('2026-11-06');
    expect(terms).not.toMatch(/LiveKit/);
    expect(file('src/lib/legal.ts')).toContain("LIVE_RULES_VERSION = '2026-11-20'");
    expect(file('src/lib/legal.ts')).toContain("DARE_RULES_VERSION = '2026-10-31'");

    // Privacy: the newest date (29 Nov: See who's online; 27 Nov: Down now; before that 22 Nov, the public chat), LiveKit as a provider and in
    // the short version, and how long live data is kept.
    expect(effectiveDate(privacy)).toBe('2026-12-19');
    const livekit = privacy.split('\n').find((line) => line.startsWith('| **LiveKit, Inc.**'));
    expect(livekit).toContain("doesn't keep the video or sound");
    expect(livekit).toContain('your Peekaboo user ID (a random code)');
    expect(privacy).toContain("We don't record or save it, and neither does LiveKit – but friends watching could screen-record it.");
    expect(privacy).toMatch(/Google ML Kit \(basic technical data and a random code for this install, as above\), LiveKit \(only while you're in a live\) and Photon by komoot/);
    expect(privacy).toMatch(/komoot GmbH \(Photon place search\)/);
    expect(privacy).toContain('| Live comments | Deleted 24 hours after the live ends. |');
    expect(privacy).toContain('for 90 days – **even if an account is deleted**');
    expect(privacy).toContain('or 90 days when an adult\'s live had viewers under 18');
    expect(privacy).toContain('only people who are friends with you **both** can watch');
    expect(privacy).toContain('Only the person who is live sees who is watching');
    // The website has the new Privacy Policy (with LiveKit) too.
    expect(file('website/privacy.html')).toContain('LiveKit, Inc.');

    // Guidelines: their own live section, and a separate sentence for reporting lives (the ⋯ sentence stays exact).
    expect(guidelines).toContain('## Going live 🔴');
    expect(guidelines).toContain('**Lives are for friends only.**');
    expect(guidelines).toContain('**Bringing a friend on needs their yes.**');
    // Dares are gone (14 Dec 2026): no dare rule on lives any more.
    expect(guidelines).not.toMatch(/dare/i);
    expect(guidelines).toContain("**Don't move people to other apps**");
    expect(guidelines).toContain('**Lives can be reported too:**');

    // Support answers the two live questions, and the checklist has the 1.2 rows.
    expect(support).toContain('**How do I remove someone from my live?**');
    expect(support).toContain('**How do I turn off live notifications?**');
    expect(support).toContain('**Friends going live 🔴**');
    expect(file('src/app/(app)/settings.tsx')).toContain('title="Friends going live 🔴"');
    expect(checklist).toContain('add **no background modes**');
    expect(checklist).toContain('**live comments** (1.2)');
    expect(checklist).toContain('**watching lives**');
    expect(checklist).toMatch(/re-check this questionnaire before submitting 1\.2/);
    expect(checklist).toContain('**Re-confirm the export-compliance answer for 1.2**');
    // The permission texts in the checklist are the ones in app.json.
    const app = JSON.parse(file('app.json'));
    const camera = app.expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-camera')[1];
    expect(checklist).toContain(camera.cameraPermission);
    expect(checklist).toContain(camera.microphonePermission);
  });

  // The public chat 📸 was closed on 3 Dec 2026 (the owner: "remove and delete the public chat 18+"). The app has no
  // public chat any more, the server refuses it for older app versions, and the documents say so.
  it('public chat: closed – gone from the app, refused by the server, and the documents say so', () => {
    const sql = file('supabase/migrations/20270119000000_public_chat_closed.sql');
    // Nobody is in the room, and the app's question is answered with 'closed' for everyone.
    expect(sql).toMatch(/create or replace function private\.in_public_chat\(person uuid\)[\s\S]*?as \$\$\n  select false;\n\$\$;/);
    expect(sql).toMatch(/create or replace function public\.public_chat_status\(\)[\s\S]*?as \$\$\n  select 'closed'::text;\n\$\$;/);
    // It deletes nothing (what was posted stays stored, shown to nobody) and touches no other age rule.
    expect(sql).not.toMatch(/drop table|delete from|truncate|drop function|drop policy|cron\.unschedule/i);
    expect(sql).not.toMatch(/function (private\.age_group|public\.set_birthday|private\.hit_up_problem|public\.hit_up_status)\(/);
    // No backslashes (so the Supabase tool can't change anything on the way).
    expect(sql).not.toContain('\\');

    // The app: no screen, no library, no way in.
    for (const gone of ['src/app/(app)/public-chat.tsx', 'src/lib/publicChat.ts', 'src/lib/publicText.ts']) {
      expect(existsSync(join(root, gone)), gone).toBe(false);
    }
    for (const path of ['src/components/home/ChatPage.tsx', 'src/components/home/CameraPage.tsx', 'src/app/(app)/editor.tsx', 'src/components/OutboxBanner.tsx', 'src/lib/types.ts']) {
      expect(file(path), path).not.toMatch(/public.?chat|publicPhoto|public_photo|public_message/i);
    }

    // The Terms: section 6.5 is gone, and nothing new has to be agreed to.
    expect(terms).not.toMatch(/^6\.5 /m);
    expect(terms).toContain('## 6. Hit ups and your birthday');
    expect(terms).toContain('Hit ups are not available to you (see section 6).');
    expect(terms).toContain('before that, 8 December 2026 – 3.8: you can add one link to your profile, and you are responsible for where it goes; before that, 7 December 2026 – 3.7: a song can be added to a post too, not only to a profile; before that, 3 December 2026 – the public chat has been closed, so section 6.5 about it is gone; before that, 1 December 2026 – 6.2: if you typed your date of birth wrong, you can correct it in Settings; and 29 November 2026 – 6.2: friends can see 🎂 on your birthday, only if you turn that on)');
    expect(terms.replace('the public chat has been closed', '')).not.toMatch(/public chat/i);
    expect(file('src/lib/legal.ts')).toContain("export const TERMS_VERSION = '2026-11-06';");
    // The Guidelines have no public chat rules any more.
    expect(guidelines).not.toMatch(/public chat/i);
    // The Privacy Policy says it is closed, what happens to what was posted, and still explains the report copies.
    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(privacy).toContain('- **Public chat (closed):** the public chat was closed on 3 December 2026 and is no longer in the app. Nobody can see it or post in it.');
    expect(privacy).toContain('are not shown to anyone any more. They stay stored until we clear the closed room out, or until you delete your account, whichever comes first.');
    expect(privacy).toContain('| Public chat photos, messages and stickers (the public chat was closed on 3 December 2026) | Not shown to anyone any more.');
    expect(privacy).toContain('| Reported public chat photos and messages |');
    expect(privacy).not.toContain('are seen by everyone on Peekaboo who is 18 or over');
    expect(privacy).not.toContain('To keep hit ups and the public chat for adults only');
    expect(checklist).toContain('And **3 December 2026**: the **public chat was closed** and taken out of the app');
    expect(readme).toContain('before that, 3 December 2026 – the public chat is closed, so section 6.5 about it is gone');
    expect(readme).toContain('before that, 3 December 2026 – the public chat is closed and out of the app');
    for (const page of ['terms.html', 'guidelines.html']) expect(file(`website/${page}`), page).not.toMatch(/one room for everyone on Peekaboo who is 18 or over/i);
  });

  // Down now 🟢 (27 Nov): the documents must say what supabase/migrations/20270104000000_down_now.sql really does –
  // friends only (the lives rule: also not older one-tap adds an under-18 never said yes to), 1 hour, 10 turn-ons an
  // hour, and nothing on the map in ghost mode (the map only shows people who share their location). Every list of
  // what a friend can see includes it. TERMS_VERSION stays.
  it('Down now: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270104000000_down_now.sql');
    expect(sql).toContain("until <= started_at + interval '1 hour'");
    expect(sql).toContain("now() + interval '1 hour'");
    expect(sql).toContain('if used > 10 then');
    expect(sql).toContain('using (until > now() and private.can_see_down_now(user_id));');
    expect(sql).toContain('select coalesce(owner = auth.uid() or private.live_friends(owner, auth.uid()), false);');
    expect(sql).toContain("delete from private.down_now_turn_ons t where t.since <= now() - interval '1 hour';");
    expect(sql).toContain("'peekaboo-down-now-tidy', '23 * * * *'");
    expect(sql).toContain('references public.profiles (id) on delete cascade');
    expect(sql).toContain('references auth.users (id) on delete cascade');
    expect(sql).not.toMatch(/send_push/);

    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(privacy).toContain('| **Down now** | Whether you turned on "Down now" (free to hang out right now) and when it turns off by itself, plus a count of how often you turned it on in the last hour. | To show your friends you\'re free, and to stop misuse. | Contract |');
    expect(privacy).toContain("- **Down now:** only your friends see it – in their friends list, and on the friend map next to your spot (only while your location sharing is on; with ghost mode on it doesn't show on the map). It turns off by itself after 1 hour, or when you turn it off. People you've blocked, or who blocked you, never see it. If you're under 18, friends who added you in one tap before friend requests needed your OK don't see it either.");
    // The lists of what friends (and people who added a public adult account in one tap) can see.
    expect(privacy).toContain("Friends can chat with you, see your stories, see when you're Down now and, while your sharing is on, your place on the friend map.");
    expect(guidelines).toContain("– then they can message you, see your stories, see when you're Down now and, while your location sharing is on, your place on the friend map.");
    expect(privacy).toContain('| Down now | Deleted when you turn it off. If it turns off by itself after 1 hour, deleted within about an hour after that. The count of how often you turned it on is deleted within about 2 hours. Both are deleted with your account. |');
    expect(guidelines).toContain("Don't use the friend map, Down now, profile views, story views or screenshot alerts to follow, pressure or scare someone.");
    expect(checklist).toContain('**Down now status** (free to hang out, 27 Nov)');
    expect(checklist).toContain('✅ Privacy Policy (3 Dec 2026)');
    expect(file('website/privacy.html')).toContain('<strong>Down now:</strong> only your friends see it');
    // The app says the same: 1 hour, and the server's limit.
    expect(file('src/components/DownNow.tsx')).toContain("Tell your friends you're free for the next hour.");
    expect(file('src/components/DownNow.tsx')).toContain("You're down for the next hour! Tap again to turn it off.");
    expect(file('src/lib/downNow.ts')).toContain('export const DOWN_NOW_LIMIT = 10;');
    // No new Terms to agree to.
    expect(file('src/lib/legal.ts')).toContain("TERMS_VERSION = '2026-11-06'");
  });

  // Pull up 📍 (27 Nov): the documents must say what supabase/migrations/20270105000000_pull_up.sql really does –
  // only the invited friends (both ways round the lives rule, so also not older one-tap adds of under-18s), other
  // guests' names only for their friends, a notification with its own switch, 6 hours after the start time, the
  // daily limits, and the hourly tidy-up. TERMS_VERSION stays.
  it('Pull ups: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270105000000_pull_up.sql');
    expect(sql).toContain("constraint pull_ups_six_hours check (ends_at = starts_at + interval '6 hours')");
    expect(sql).toContain("values (invite_id, me, clean_note, clean_place, start_at, start_at + interval '6 hours')");
    expect(sql).toContain('if cardinality(wanted) > 12 then');
    // 10 pull ups and 60 people in any 24 hours, counted from the real send times.
    expect(sql).toContain('if sent_invites + 1 > 10 then');
    expect(sql).toContain('if sent_people + cardinality(invited) > 60 then');
    expect(sql).toContain("where l.user_id = me and l.sent_at > now() - interval '24 hours';");
    expect(sql).toContain("delete from private.pull_up_send_log l where l.sent_at <= now() - interval '24 hours';");
    expect(sql).toContain('using (ends_at > now() and private.can_see_pull_up(id, sender_id));');
    expect(sql).toContain('using (private.can_see_pull_up_invitee(pull_up_id, user_id));');
    expect(sql).toContain('and (person = auth.uid() or private.pull_up_friends(auth.uid(), person))');
    expect(sql).toContain('select coalesce(private.live_friends(a, b) and private.live_friends(b, a), false);');
    expect(sql).toContain("'peekaboo-pull-up-tidy', '41 * * * *'");
    expect(sql).toContain("perform private.send_push(person, 'pull_ups', title, body,");
    expect(sql).toContain('alter table public.notification_prefs add column if not exists pull_ups boolean not null default true;');
    expect(sql).toContain("for each row execute function private.enforce_word_filter('note', 'content', 'place', 'content');");
    // A report keeps the server's own copy of the note, place and time, as a normal 'user' report: the list of report
    // kinds isn't touched (20270102000000_public_chat_text.sql changes it).
    expect(sql).toContain("values (me, p.sender_id, 'user', p.sender_id, left(coalesce(nullif(btrim(reason), ''), 'other'), 100), evidence);");
    expect(sql).toContain("evidence := left('Pull up ' || p.id || ': ' || p.note || ' · ' || p.place || ' · starts '");
    expect(sql).not.toMatch(/reports_content_type_check|alter table public\.reports/);

    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(privacy).toContain('| **Pull ups** | Pull up invites you send (the note, place and time you write, and who you invited) and your answers to invites ("I\'m coming" or "Can\'t make it") and when you gave them, plus a note of when you sent each pull up and to how many people, for the daily limit. If you report a pull up, a copy of its note, place and time is kept with your report. | To send your invite to the friends you picked, show who\'s coming, keep people safe, and stop misuse. | Contract; legitimate interest (safety) |');
    expect(privacy).toContain("- **Pull ups:** only the friends you invite see your pull up – its note, place and time – and only you see everyone's answers and when they answered. People you invite see the names and answers of others you invited only if they are friends with them too; otherwise they only see how many are invited, coming and can't make it. People you've blocked, or who blocked you, never see it, and if you unfriend or block someone they stop seeing your pull ups. If you're under 18, friends who added you in one tap before friend requests needed your OK can't send you pull ups or get yours. Friends you invite get a notification (you can turn these off in Settings → Notifications). The place is what you type – nothing is taken from your location. If someone you invited reports your pull up, a copy of its note, place and time is kept with the report so we can review it, even after it ends or you call it off.");
    expect(privacy).toContain('| Pull ups | Deleted within about an hour after they end (6 hours after the time you picked), or straight away when you call one off. Answers go with it. The note of when you sent each pull up is deleted about a day after you sent it. A copy kept with a report stays with that report (see "Reports and blocks"). All are deleted with your account. |');
    // Who can send you one: every friend – also strangers who added a public adult account in one tap.
    // (Plans 📋 added "and see the plans you post" to both sentences – see below.)
    expect(privacy).toContain("your place on the friend map. Friends can also invite you to a pull up (a note, a place and a time) and see the plans you post. You can block anyone at any time.");
    expect(guidelines).toContain('your place on the friend map. They can also send you pull up invites to meet somewhere and see the plans you post – only go if you know and trust them. Turn on **Private account**');
    expect(privacy).toContain('and Pull up and Plans notifications say the time in your own clock');
    expect(guidelines).toContain("- **Pull ups are for real plans.** Only invite friends to things you're really doing. Don't use pull ups to pressure someone, send them somewhere unsafe, or spam them. If someone can't make it, leave it there. Never invite someone under 18 to anything with alcohol, drugs or other adult-only stuff. If a pull up worries you, tap **⋯** → **Report** on it – we keep a copy of what it said.");
    expect(checklist).toContain('**Pull up invites** (note, place, time and answers, 27 Nov)');
    expect(checklist).toContain('and **27 November 2026** for Down now 🟢, Pull ups 📍, Plans 📋 and group chat polls 📊.');
    expect(readme).toContain('27 November 2026 for Down now 🟢, Pull ups 📍, Plans 📋 and group chat polls 📊,');
    expect(file('website/privacy.html')).toContain('<strong>Pull ups:</strong> only the friends you invite');
    expect(file('website/privacy.html')).toContain('Friends can also invite you to a pull up (a note, a place and a time) and see the plans you post.');
    expect(file('website/guidelines.html')).toContain('They can also send you pull up invites to meet somewhere and see the plans you post – only go if you know and trust them.');
    expect(file('src/lib/legalDocs.ts')).toContain('They can also send you pull up invites to meet somewhere and see the plans you post – only go if you know and trust them.');
    expect(file('website/guidelines.html')).toContain('<strong>Pull ups are for real plans.</strong>');
    // The app says the same: its limits are the server's, and the setting is in Settings → Notifications.
    const app = file('src/lib/pullUp.ts');
    for (const constant of ['PULL_UP_MAX_FRIENDS = 12', 'PULL_UP_NOTE_MAX = 100', 'PULL_UP_PLACE_MAX = 60', 'PULL_UPS_PER_DAY = 10', 'PULL_UP_PEOPLE_PER_DAY = 60', 'PULL_UP_HOURS = 6']) {
      expect(app).toContain(`export const ${constant};`);
    }
    // (Called "Plan invites" since the Plans tab, 18 Dec 2026 – the words live in src/lib/notificationPrefs.ts.)
    expect(file('src/app/(app)/settings.tsx')).toContain('title={PLAN_PREF_WORDS.pull_ups.title}');
    expect(file('src/lib/notificationPrefs.ts')).toContain("title: 'Plan invites'");
    expect(file('src/app/(app)/pull-up/new.tsx')).toContain('Only the friends you invite see this.');
    // No new Terms to agree to.
    expect(file('src/lib/legal.ts')).toContain("TERMS_VERSION = '2026-11-06'");
  });

  // Plans 📋 (27 Nov): the documents must say what supabase/migrations/20270106000000_plans.sql really does – every
  // friend sees a plan (both ways round the lives rule, so also not older one-tap adds of under-18s; also people who
  // added a public account in one tap), other people's names only for their friends, it's gone when its time has
  // passed or after 24 hours, notifications for the first 3 plans a day (only to phones that can open a plan) with
  // their own switch, a reported plan's words kept with the report, and the hourly tidy-up. TERMS_VERSION stays.
  it('Plans: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270106000000_plans.sql');
    expect(sql).toContain("constraint plans_gone_by check (expires_at = least(coalesce(starts_at, created_at + interval '24 hours'), created_at + interval '24 hours'))");
    expect(sql).toContain("ends := least(coalesce(starts, now() + interval '24 hours'), now() + interval '24 hours');");
    expect(sql).toContain('using (expires_at > now() and private.can_see_plan(user_id));');
    expect(sql).toContain('using (private.can_see_plan_join(plan_id, user_id));');
    expect(sql).toContain('and (person = auth.uid() or (private.plan_friends(auth.uid(), person) and private.plan_friends(p.user_id, person)))');
    expect(sql).toContain('select coalesce(private.live_friends(a, b) and private.live_friends(b, a), false);');
    // 3 up at once, 10 in any 24 hours, and only the first 3 notify.
    expect(sql).toContain('if open_now >= 3 then');
    expect(sql).toContain('if posted + 1 > 10 then');
    expect(sql).toContain('tell := pushed < 3;');
    expect(sql).toContain("where l.user_id = me and l.posted_at > now() - interval '24 hours';");
    expect(sql).toContain("delete from private.plan_post_log l where l.posted_at <= now() - interval '24 hours';");
    expect(sql).toContain("'peekaboo-plans-tidy', '53 * * * *'");
    expect(sql).toContain("perform private.send_push(person, 'plans', title, body,");
    expect(sql).toContain('and t.can_plans');
    expect(sql).toContain('alter table public.notification_prefs add column if not exists plans boolean not null default true;');
    expect(sql).toContain('alter table public.push_tokens add column if not exists can_plans boolean not null default false;');
    expect(sql).toContain("for each row execute function private.enforce_word_filter('note', 'content');");
    // A report keeps the server's own copy of the words and time, as a normal 'user' report: the list of report kinds
    // isn't touched (20270102000000_public_chat_text.sql changes it).
    expect(sql).toContain("values (me, p.user_id, 'user', p.user_id, left(coalesce(nullif(btrim(reason), ''), 'other'), 100), evidence);");
    expect(sql).toContain("evidence := left('Plan ' || p.id || ': ' || p.note");
    expect(sql).not.toMatch(/reports_content_type_check|alter table public\.reports/);
    // Words someone sends into a report about a person themselves are marked, so the copy can't be faked; and the
    // "I'm in" limit the Privacy Policy mentions.
    expect(sql).toContain("new.details := left('Written by the reporter: ' || new.details, 1000);");
    expect(sql).toContain("if known and since > now() - interval '10 minutes' and changes_now >= 10 then");

    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(privacy).toContain('| **Plans** | Plans you post on the Plans board (the words you write and the time, if you pick one), which friends\' plans you said "I\'m in" to and when, a note that the person who posted it was told you\'re in (so they\'re only told once), how many times you changed your answer on a plan in the last few minutes (to stop spam), and a note of when you posted each plan, for the daily limit. If you report a plan, a copy of its words and time is kept with your report. | To show your plans to your friends, show who\'s in, keep people safe, and stop misuse. | Contract; legitimate interest (safety) |');
    expect(privacy).toContain("- **Plans:** all your friends see the plans you post on the Plans board – the words, the time (if you picked one), when you posted it, and who's in and when each of them said so – until the time has passed, or for 24 hours if you didn't pick a time. You see the names of everyone who is in on your plan; your friends see the names of people who are in only if they are friends with them too, and otherwise just how many are in. People you've blocked, or who blocked you, never see your plans, and if you unfriend or block someone they stop seeing them. If you're under 18, friends who added you in one tap before friend requests needed your OK don't see your plans, and you don't see theirs. Friends get a notification for your first 3 plans in any 24 hours, and you get one when a friend is in (you can turn these off in Settings → Notifications). If a friend reports your plan, a copy of its words and time is kept with the report so we can review it, even after the plan is gone.");
    expect(privacy).toContain('| Plans | Deleted within about an hour after they\'re over (when their time has passed, or 24 hours after you posted them), or straight away when you delete one. Who\'s in, the note of who the poster was already told about, and how often each person changed their answer go with it. The note of when you posted each plan is deleted about a day after you posted it. A copy kept with a report stays with that report (see "Reports and blocks"). All are deleted with your account. |');
    // Who sees them: every friend – also strangers who added a public adult account in one tap.
    expect(privacy).toContain('Friends can also invite you to a pull up (a note, a place and a time) and see the plans you post.');
    expect(guidelines).toContain('They can also send you pull up invites to meet somewhere and see the plans you post – only go if you know and trust them.');
    expect(privacy).toContain('and Pull up and Plans notifications say the time in your own clock');
    expect(privacy).toContain('whether your app can open plans (so "posted a plan" notifications only go to phones that can show them)');
    expect(guidelines).toContain("- **Plans are for real plans too.** Only post plans you're really up for. Don't use the Plans board to spam your friends, pressure anyone or plan something unsafe. Your plans go to all your friends. If any of them are under 18, never post plans with alcohol, drugs or other adult-only stuff. If a plan worries you, tap **⋯** → **Report** on it – we keep a copy of what it said.");
    expect(checklist).toContain("**Plans** (words, time and who's in, 27 Nov)");
    expect(checklist).toContain("and Plans 📋 (every friend sees them – also people who added a public account in one tap; other people's names only if they're friends too; gone when the time has passed or after 24 hours; a reported plan's words are kept with the report)");
    expect(checklist).toContain('and **27 November 2026** for Down now 🟢, Pull ups 📍, Plans 📋 and group chat polls 📊.');
    expect(readme).toContain('27 November 2026 for Down now 🟢, Pull ups 📍, Plans 📋 and group chat polls 📊,');
    expect(file('website/privacy.html')).toContain('<strong>Plans:</strong> all your friends see');
    expect(file('website/guidelines.html')).toContain('<strong>Plans are for real plans too.</strong>');
    expect(file('src/lib/legalDocs.ts')).toContain('They can also send you pull up invites to meet somewhere and see the plans you post – only go if you know and trust them.');
    expect(file('src/lib/legalDocs.ts')).toContain('**Plans:** all your friends see the plans you post on the Plans board');
    // The app says the same: its limits are the server's, and the setting is in Settings → Notifications.
    const app = file('src/lib/plans.ts');
    for (const constant of ['PLAN_NOTE_MAX = 100', 'PLANS_OPEN_MAX = 3', 'PLANS_PER_DAY = 10', 'PLAN_PUSHES_PER_DAY = 3', 'PLAN_HOURS = 24', 'PLAN_MIN_LEAD_MINUTES = 5']) {
      expect(app).toContain(`export const ${constant};`);
    }
    // (Called "Friends' plans" since the Plans tab, 18 Dec 2026 – the words live in src/lib/notificationPrefs.ts.)
    expect(file('src/app/(app)/settings.tsx')).toContain('title={PLAN_PREF_WORDS.plans.title}');
    expect(file('src/lib/notificationPrefs.ts')).toContain(`title: "Friends' plans"`);
    expect(file('src/app/(app)/plans/new.tsx')).toContain('Only your friends see it.');
    // (/plans only opens the Plans tab since 18 Dec 2026; the tab says who sees plans.)
    // No new Terms to agree to.
    expect(file('src/lib/legal.ts')).toContain("TERMS_VERSION = '2026-11-06'");
  });

  // 📊 Group chat polls (27 Nov): the documents must say what supabase/migrations/20270107000000_group_polls.sql
  // really does – only the people in that group chat see a poll (and not people blocked with whoever made it), the
  // totals change live but nobody sees who voted for what (the votes table is not live, and you can only read your own
  // vote), one vote each that you can change or take back until it's closed (then the totals stay), leaving keeps your
  // vote (so nobody can tell it from a total going down) and deleting your account deletes it, the limits and their
  // notes (tidied every hour, so they're gone about a day later), the normal group chat notification (no new switch),
  // the word filter, and the text that older app versions show. The reports list isn't touched. TERMS_VERSION stays.
  it('Group chat polls: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270107000000_group_polls.sql');
    expect(sql).toContain('char_length(poll_question) between 1 and 120');
    expect(sql).toContain('cardinality(options) not between 2 and 4');
    expect(sql).toContain("char_length(o) > 40");
    expect(sql).toContain("interval '10 minutes'");
    expect(sql).toContain('if recent >= 5 then');
    expect(sql).toContain('if recent >= 30 then');
    expect(sql).toContain("delete from private.group_poll_log l where l.user_id = me and l.at < now() - interval '1 day';");
    expect(sql).toContain("using (user_id = (select auth.uid()));");
    expect(sql).toContain('not added to supabase_realtime');
    expect(sql).not.toMatch(/alter publication supabase_realtime add table public\.group_poll_votes/);
    expect(sql).toContain("perform private.send_push(member.user_id, 'messages',");
    expect(sql).toContain("and not private.is_blocked(m.user_id, new.sender_id)");
    expect(sql).toContain("private.blocked_word(clean_question, 'content')");
    expect(sql).toContain("|| E'\\nReopen or update Peekaboo to vote';");
    expect(sql).toContain("raise exception 'This poll is closed';");
    // Leaving keeps your vote: nothing about polls runs when someone leaves (only an old test version is removed).
    expect(sql).not.toContain('create trigger group_poll_votes_leaver');
    expect(sql).toContain('drop trigger if exists group_poll_votes_leaver on public.peek_group_members;');
    expect(sql).not.toMatch(/after delete on public\.peek_group_members/);
    // A closed poll's totals stay as they were (the recount stops for a closed poll).
    expect(sql).toMatch(/if closed is not null then\n {4}return;\n {2}end if;\n {2}select array_agg/);
    // The notes are tidied every hour: "deleted about a day later" even for someone who never acts again.
    expect(sql).toContain("perform cron.schedule('peekaboo-group-polls-tidy', '47 * * * *', 'select private.group_poll_tidy()');");
    expect(sql).toContain("where q.at < now() - interval '1 day' for update skip locked");
    // No new kind of notification or switch, and the list of report kinds isn't touched.
    expect(sql).not.toMatch(/reports_content_type_check|alter table public\.reports|notification_prefs|push_tokens/);

    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(privacy).toContain('| **Group chat polls** | Polls you make in a group chat (the question, the 2 to 4 options, when you made it and when you closed it), which option you voted for in each poll and when, and a note of when you made each poll and changed a vote (kept for about a day, to stop spam). | To show the poll and its live results to the group, and to stop misuse. | Contract; legitimate interest (safety) |');
    expect(privacy).toContain("- **Group chat polls:** everyone in the group chat sees a poll you make – the question, the options and how many votes each option has – and the totals change live as people vote. Nobody sees who voted for what: only you see your own vote (in a very small group, people may be able to work it out from the totals). Anyone in the group can vote once, and change or take back their vote, until the person who made the poll closes it; after that the totals stay as they are. If you leave the group (or are taken out of it), your vote stays in the totals – so nobody can tell what you voted from a total going down – but you can't change it unless you're added back. If you delete your account, your votes are deleted (the totals of polls that are still open go down). People you've blocked, or who blocked you, don't see your polls and can't vote on them. A new poll sends the same notification as a group chat message (you can turn these off in Settings → Notifications, or mute the group chat). Phones without the latest Peekaboo update see a poll as a normal message with its question and options.");
    expect(privacy).toContain("| Group chat polls | Kept like other group chat messages: until the person who made it deletes it, the group is deleted, or that person's account is deleted. Votes go with the poll or with the voter's account (leaving the group doesn't delete them, and a closed poll's totals stay as they were). The notes of when you made a poll or changed a vote are deleted about a day later. |");
    expect(guidelines).toContain('- **Polls are for fun.** Ask the group things like where to eat or what to do. Don\'t make polls that rate, rank or vote on people (like "who\'s the ugliest?"), and don\'t use polls to bully, pressure or spam anyone. Slurs aren\'t allowed in polls. If a poll is mean, press and hold it, then **Report**.');
    expect(checklist).toContain('**Group chat polls** (question, options and votes, 27 Nov)');
    expect(checklist).toContain('and group chat polls 📊 (only the people in that group chat see them; votes are anonymous totals – each person sees only their own vote; kept like other group chat messages)');
    expect(checklist).toContain('and **27 November 2026** for Down now 🟢, Pull ups 📍, Plans 📋 and group chat polls 📊.');
    expect(readme).toContain('27 November 2026 for Down now 🟢, Pull ups 📍, Plans 📋 and group chat polls 📊,');
    expect(file('website/privacy.html')).toContain('<strong>Group chat polls:</strong> everyone in the group chat sees a poll you make');
    expect(file('website/privacy.html')).toContain('your vote stays in the totals – so nobody can tell what you voted from a total going down');
    expect(file('src/lib/legalDocs.ts')).toContain('your vote stays in the totals – so nobody can tell what you voted from a total going down');
    for (const old of ['your votes are taken off', 'when the voter leaves the group']) {
      expect(privacy).not.toContain(old);
      expect(file('website/privacy.html')).not.toContain(old);
    }
    expect(file('website/guidelines.html')).toContain('<strong>Polls are for fun.</strong>');
    expect(file('src/lib/legalDocs.ts')).toContain('**Group chat polls:** everyone in the group chat sees a poll you make');
    expect(file('src/lib/legalDocs.ts')).toContain('**Polls are for fun.**');
    // The app says the same: its limits are the server's, and the sheet says votes are anonymous.
    const app = file('src/lib/groupPolls.ts');
    for (const constant of ['POLL_QUESTION_MAX = 120', 'POLL_OPTION_MAX = 40', 'POLL_MIN_OPTIONS = 2', 'POLL_MAX_OPTIONS = 4', 'POLLS_PER_10_MIN = 5', 'POLL_VOTE_CHANGES_PER_10_MIN = 30']) {
      expect(app).toContain(`export const ${constant};`);
    }
    expect(file('src/components/PollComposer.tsx')).toContain('One vote each (you can change it). Everyone sees the totals live – nobody sees who voted for what.');
    // No new Terms to agree to.
    expect(file('src/lib/legal.ts')).toContain("TERMS_VERSION = '2026-11-06'");
  });

  // See who's online 🟢 (29 Nov): the documents must say what supabase/migrations/20270108000000_online.sql really
  // does – friends only (the lives rule: also not older one-tap adds an under-18 never said yes to), only while BOTH
  // people's switch is on, only the last time you had the app open, handed out for up to 47 hours (since 30 Nov,
  // 20270110000000_online_two_days.sql – before that 60 minutes), deleted after 2 days or straight away when the
  // switch goes off, and gone with the account. TERMS_VERSION stays.
  it("See who's online: the documents match the server rules", () => {
    const sql = file('supabase/migrations/20270108000000_online.sql');
    const twoDays = file('supabase/migrations/20270110000000_online_two_days.sql');
    expect(sql).toContain('user_id uuid primary key references public.profiles (id) on delete cascade,\n  seen_at timestamptz not null default now()');
    expect(sql).toContain('show_online boolean not null default true,');
    // The newest friends_online() (the 2-day file) hands out 47 hours, with the same rules.
    for (const text of [sql, twoDays]) {
      expect(text).toContain('and private.shows_online(l.user_id)');
      expect(text).toContain('and private.live_friends(l.user_id, me)');
      // Your own switch off (or a banned account): you see nobody.
      expect(text).toContain('if not private.shows_online(me) or not private.invite_user_ok(me) then\n    return;');
    }
    expect(twoDays).toContain("and l.seen_at > now() - interval '47 hours'");
    expect(twoDays).not.toMatch(/send_push|supabase_realtime|create table|cron\.schedule/);
    expect(sql).toContain('delete from private.last_seen l where l.user_id = me;');
    // Every hour, deleting times older than 47 hours: none is ever kept longer than the 2 days the policy says.
    expect(sql).toContain("delete from private.last_seen l where l.seen_at <= now() - interval '47 hours';");
    expect(sql).toContain("'peekaboo-online-tidy', '37 * * * *'");
    expect(sql).not.toMatch(/send_push|supabase_realtime/);

    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(privacy).toContain('| **Online status** | When you last had Peekaboo open (one time, saved again about once a minute while the app is open), and your "Show when I\'m online" setting. | To show your friends a green dot when you\'re on Peekaboo ("Online now"), and how long ago you were on (like "Active 3h ago") for up to 2 days. | Contract |');
    expect(privacy).toContain('They see a green dot on your picture in their Chat list and friends list, and "Online now" in your chat with them. For up to 2 days after you last had Peekaboo open, they see how long ago you were on: like "Active 3h ago" in your chat with them, and a short "3h" next to your name in their Chat list. Group chats don\'t show it.');
    expect(privacy).not.toContain('for up to an hour');
    expect(privacy).toContain('- **Online status (the green dot):** only your friends see it, and only while you **both** have "Show when I\'m online" on (Settings → Privacy & safety; it\'s on unless you turn it off).');
    expect(privacy).toContain("When you turn the switch off, nobody sees when you're on Peekaboo, you don't see when your friends are on either, and the time we saved is deleted straight away.");
    expect(privacy).toContain("If you're under 18, friends who added you in one tap before friend requests needed your OK don't see it either. Ghost mode on the friend map is a different switch");
    expect(privacy).toContain('| Online status | We keep only the last time you had Peekaboo open. It is deleted straight away when you turn off "Show when I\'m online", and otherwise 2 days after you last had the app open.');
    expect(privacy).toContain('stop friends seeing when you\'re online, and delete the time we saved ("Show when I\'m online");');
    expect(checklist).toContain("Updated again **29 November 2026** for See who's online (the green dot).");
    expect(checklist).toContain('And **30 November 2026**: friends see how long ago you were on (like "Active 3h ago") for up to 2 days.');
    expect(checklist).toContain('✅ Privacy Policy (3 Dec 2026)');
    expect(checklist).toContain('also shown to friends as the **See who\'s online** green dot, 29 Nov, and as "Active 3h ago" for up to 2 days, 30 Nov)');
    expect(readme).toContain('before that, 30 November 2026 for how long ago you were on, like "Active 3h ago", for up to 2 days, and for the World map (rough area and check-ins), 29 November 2026 for See who\'s online, the green dot,');
    expect(file('website/privacy.html')).toContain('and how long ago you were on (like &quot;Active 3h ago&quot;) for up to 2 days.');
    expect(file('website/privacy.html')).toContain('<strong>Online status (the green dot):</strong> only your friends see it');
    expect(file('src/lib/legalDocs.ts')).toContain('**Online status (the green dot):** only your friends see it');
    // The app says the same: the switch's words, 3 minutes for "Online now" and 47 hours (under 2 days) for "Active
    // 5m ago" / "Active 3h ago" / "Active 1d ago".
    const settings = file('src/app/(app)/settings.tsx');
    expect(settings).toContain('title="Show when I\'m online"');
    // Since 30 Nov the switch's words say "how long ago" too (the policy promises to tell you in the app).
    expect(settings).toContain('subtitle="Friends see a green dot on your picture when you\'re on Peekaboo, and how long ago you were on (up to 2 days). Turn it off and you won\'t see theirs either."');
    // It starts on for everyone, so the app says so once (the policy promises to tell you in the app) – and once
    // more, about "how long ago", to people who saw the first card (only the green dot).
    expect(privacy).toContain('If we change how the app works, we update this policy and tell you in the app.');
    const card = file('src/components/home/OnlineNoticeCard.tsx');
    expect(card).toContain('"🟢 New: friends can see when you\'re on Peekaboo"');
    expect(card).toContain("'🟢 New: friends can see how long ago you were on'");
    expect(card.replace(/\s+/g, ' ')).toContain('Your friends see a green dot on your picture while you have Peekaboo open, and how long ago you were on (like &quot;Active 3h ago&quot;) for up to 2 days.');
    const notice = file('src/lib/onlineNotice.ts');
    expect(notice).toContain('const seenKey = (me: string) => `peekaboo-online-notice-2:${me}`;');
    expect(notice).toContain('const firstCardKey = (me: string) => `peekaboo-online-notice:${me}`;');
    const app = file('src/lib/online.ts');
    expect(app).toContain('export const ONLINE_FOR_MS = 3 * 60_000;');
    expect(app).toContain('export const ACTIVE_FOR_MS = 47 * 60 * 60_000;');
    expect(app).toContain('return { online: false, label: `Active ${ago} ago`, ago, spoken: `Active ${words} ago` };');
    // No new Terms to agree to.
    expect(file('src/lib/legal.ts')).toContain("TERMS_VERSION = '2026-11-06'");
  });

  // Friends' birthdays 🎂 (29 Nov): the documents must say what supabase/migrations/20270109000000_birthdays.sql really
  // does – off unless you turn it on, friends only (the lives rule for under-18s too, no blocks, not banned), only "it's
  // their birthday today" (an id, no date, no year, no age), the phone's date within 1 day of the server's, 29 February
  // on 28 February, and gone with the account. The old promise ("never shown to anyone") is gone, and the 18+ rules
  // don't change. TERMS_VERSION stays.
  it('Changing your date of birth: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270116000000_change_birthday.sql');
    // The same rules as the first time, and every change is written down where the app can't reach it.
    expect(sql).toContain("if day > (current_date - interval '13 years')::date then\n    raise exception 'You need to be 13 or older to use Peekaboo';");
    expect(sql).toContain('insert into private.birthday_changes (user_id, old_birthday, new_birthday, was_adult, is_adult)');
    expect(sql).toContain('revoke all on table private.birthday_changes from public, anon, authenticated;');
    expect(sql).toContain('user_id uuid not null references public.profiles (id) on delete cascade,');
    // The first-time function is not touched, and nothing is pushed out.
    expect(sql).not.toMatch(/function public\.set_birthday\(|function private\.age_group\(|send_push|supabase_realtime/);
    expect(sql).not.toContain('\\');
    expect(terms).toContain('If you typed it wrong, you can correct it in Settings → Birthday; we keep a record of each change.');
    expect(terms).toContain('Giving a false birthday to use hit ups, or to reach people of a different age, is a serious breach and leads to a permanent ban.');
    expect(privacy).toContain('if you change your date of birth (Settings → Birthday), the old date, the new date and when you changed it;');
    expect(privacy).toContain('and so is the record of each time you changed your date of birth (only the Peekaboo team can see it, to notice misuse).');
    expect(privacy).toContain('your date of birth from Settings → Birthday');
    expect(checklist).toContain('a date of birth typed wrong can now be corrected in Settings (each change is recorded)');
    // No re-accept: the Terms only got friendlier.
    expect(file('src/lib/legal.ts')).toContain("export const TERMS_VERSION = '2026-11-06';");
    // The app says the same.
    expect(file('src/components/BirthdayForm.tsx')).toContain('If you made a mistake, you can change it later in Settings → Birthday.');
    expect(file('src/components/BirthdayForm.tsx')).not.toContain("You can't change your birthday later.");
  });

  it('Peek streaks ⚡: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270114000000_peek_streaks.sql');
    // Only the day and who of the two sent – never the peek itself; both accounts' deletion takes the days along.
    expect(sql).toContain('low uuid not null references public.profiles (id) on delete cascade,\n  high uuid not null references public.profiles (id) on delete cascade,\n  day date not null,');
    // A pair with nothing in the last 3 days is tidied away.
    expect(sql).toContain('where d.day < private.peek_streak_day(now()) - 3');
    // Only the two of them: friends, not blocked, not banned. And no alerts about streaks at all.
    expect(sql).toContain('and coalesce(private.are_friends(me, c.friend), false)');
    expect(sql).toContain('and not private.is_blocked(me, c.friend)');
    expect(sql).not.toMatch(/send_push|supabase_realtime/);
    // No backslashes (so the Supabase tool can't change anything on the way).
    expect(sql).not.toContain('\\');
    expect(privacy).toContain('your peek streaks (for you and a friend: the days on which each of you sent the other a peek – only the day, not the peek)');
    expect(privacy).toContain('| Peek streaks | The days of a streak are kept while it is running. About 3 days after a streak has ended they are deleted, and they are deleted with either account. Only you and that friend can see your streak. |');
    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(checklist).toContain('And **1 December 2026**: peek streaks ⚡');
    expect(readme).toContain('before that, 1 December 2026 for peek streaks ⚡');
    expect(file('website/privacy.html')).toContain('Peek streaks');
    // The Terms don't change for it.
    expect(file('src/lib/legal.ts')).toContain("export const TERMS_VERSION = '2026-11-06';");
  });

  it('People you may know 👯: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270117000000_friend_suggestions.sql');
    // Only your own age group, only with a saved birthday, never blocked or banned, never someone you're linked with.
    expect(sql).toContain('and private.age_group(c.person) = my_group');
    expect(sql).toContain("if my_group is null then\n    return '[]'::jsonb;");
    expect(sql).toContain('and not private.is_blocked(me, c.person)');
    expect(sql).toContain('and not private.is_banned(c.person)');
    expect(sql).toContain('and not exists (\n         select 1 from public.friendships x');
    // It only reads: no new table, no alerts, and it adds nobody by itself.
    expect(sql).not.toMatch(/create table|insert into|update public|delete from|send_push|cron\.schedule/);
    // The rules that decide who becomes friends, and who counts as 18+, aren't touched.
    expect(sql).not.toMatch(/function (public\.send_friend_request|private\.friendship_needs_their_ok|private\.age_group|public\.set_birthday)\(/);
    // No backslashes (so the Supabase tool can't change anything on the way).
    expect(sql).not.toContain('\\');
    // Since 8 Dec 2026 it is Quick Add ➕ (next test).
    expect(privacy).toContain('- **Quick Add (people you may know):** to help people find each other');
    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(checklist).toContain('And **2 December 2026**: People you may know 👯');
    expect(readme).toContain('the day before, 2 December 2026, for People you may know 👯');
    expect(file('website/privacy.html')).toContain('people you may know');
    // The Terms don't change for it.
    expect(file('src/lib/legal.ts')).toContain("export const TERMS_VERSION = '2026-11-06';");
  });

  it('Friend request reminders 👀: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270118000000_friend_request_reminders.sql');
    // Waiting more than a day, one a day, three at most, in their afternoon, and the Settings switch is respected.
    expect(sql).toContain("where p.oldest < now() - interval '24 hours'");
    expect(sql).toContain("and (r.user_id is null or r.last_sent_at < now() - interval '20 hours')");
    expect(sql).toContain('and (r.user_id is null or r.times < 3 or p.newest > r.newest_request_at)');
    expect(sql).toContain('between 16 and 20');
    expect(sql).toContain('and n.friend_requests is distinct from false');
    expect(sql).toContain("w.addressee, 'friend_requests',");
    expect(sql).toContain("jsonb_build_object('type', 'friends')");
    // The record is closed to the app, and the job has its own minute.
    expect(sql).toContain('alter table private.friend_request_reminders enable row level security;');
    expect(sql).toContain('revoke all on table private.friend_request_reminders from public, anon, authenticated;');
    expect(sql).toContain("perform cron.schedule('peekaboo-friend-request-reminders', '19 * * * *', 'select private.send_friend_request_reminders()');");
    // It makes no friends and changes no request.
    expect(sql).not.toMatch(/update public\.friendships|delete from public\.friendships|insert into public\.friendships/);
    // No backslashes (so the Supabase tool can't change anything on the way).
    expect(sql).not.toContain('\\');
    expect(privacy).toContain('when a friend request has been waiting for more than a day, a note of when we last sent you a reminder about it and how many, so you get at most one a day and no more than three');
    expect(readme).toContain('and the note kept for friend request reminders');
    expect(checklist).toContain('one reminder push a day for friend requests that have waited more than a day');
    expect(effectiveDate(privacy)).toBe('2026-12-19');
  });

  it('Who sees a post 👀: the Privacy Policy says who can see the people you picked', () => {
    expect(privacy).toContain('the friends you picked to see a post or story when you share it with specific people (only you can see who; the people you picked are only told that it is limited)');
    expect(file('website/privacy.html')).toContain('share it with specific people');
  });

  it('Besties 💗: the Privacy Policy says the pins are private', () => {
    expect(privacy).toContain('the friends you pinned as besties (only you can see them, and they are never told)');
    expect(file('website/privacy.html')).toContain('pinned as besties');
  });

  it('Social links 🔗: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270122000000_profile_socials.sql');
    // A table of its own that only the owner can read; friends go through the function that checks the rules.
    expect(sql).toContain('create policy "You can see your own social links" on public.profile_socials for select to authenticated\n  using (user_id = (select auth.uid()));');
    expect(sql).toContain('revoke all on table public.profile_socials from public, anon, authenticated;');
    expect(sql).toContain('if private.is_banned(me) or private.is_banned(person) or not private.live_friends(person, me) then');
    expect(sql).toContain('if found.user_id is null or not found.show_to_friends');
    expect(sql).toContain("constraint profile_socials_snapchat_format check (snapchat is null or snapchat ~ '^[A-Za-z0-9._-]{1,30}$')");
    expect(sql).not.toMatch(/alter table public\.profiles|send_push|cron\.schedule/);
    expect(privacy).toContain('| **Social links** | Only if you add them: your Snapchat, Instagram and TikTok usernames, and your "Show my socials to friends" setting.');
    expect(privacy).toContain('- **Social links:** if you add your Snapchat, Instagram or TikTok username, only your accepted friends see it on your profile');
    expect(privacy).toContain('If you are under 18, an adult only sees them if you accepted them as a friend yourself.');
    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(checklist).toContain('| Contact Info → **Other User Contact Info** | Yes (from 6 Dec 2026) |');
    expect(checklist).toContain('And **6 December 2026**: **social links**');
    expect(readme).toContain('the day before, 6 December 2026, social links');
    expect(file('website/privacy.html')).toContain('Social links');
    expect(file('src/lib/legal.ts')).toContain("export const TERMS_VERSION = '2026-11-06';");
  });

  it('Quick Add ➕: the Privacy Policy matches the server rules (everyone your own age)', () => {
    const sql = file('supabase/migrations/20270129000000_quick_add.sql');
    expect(sql).toContain('and private.age_group(c.person) = my_group');
    expect(sql).toContain('where not me_crossed');
    expect(sql).toContain('and not private.is_blocked(me, c.person)');
    expect(sql).toContain('and not private.is_banned(c.person)');
    expect(sql).not.toMatch(/create table|insert into|update public|delete from|send_push|cron\.schedule/);
    expect(sql).not.toContain('\\');
    expect(privacy).toContain('and – from 8 December 2026 – other people in your own age group you are not linked with yet, newest accounts first');
    expect(privacy).toContain('if you are under 18, only to other under-18s; if you are 18 or over, only to other adults');
    expect(privacy).toContain('that account is not suggested to strangers and doesn\'t get strangers suggested');
    expect(privacy).not.toContain('It only goes by your friends list.');
    expect(checklist).toContain('**Quick Add** ➕ also suggests other people in your own age group');
    expect(readme).toContain('and Quick Add ➕, which now also suggests other people in your own age group');
    expect(file('website/privacy.html')).toContain('Quick Add (people you may know)');
    expect(file('src/lib/legal.ts')).toContain("export const TERMS_VERSION = '2026-11-06';");
  });

  it('One link on your profile 🔗: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270131000000_profile_link.sql');
    // Kept with the social links and sent by the same function; the usernames keep their friends-only rules.
    expect(sql).toContain('alter table public.profile_socials add column if not exists link text;');
    expect(sql).toContain('if found.user_id is null or private.is_banned(me) or private.is_banned(person)');
    expect(sql).toContain('and private.live_friends(person, me) then');
    expect(sql).not.toMatch(/create table|alter table public\.profiles|send_push|cron\.schedule/);
    expect(terms).toContain('3.8 **Your profile link.** You can add one web link to your profile');
    expect(terms).toContain('no harmful, adult or scam links');
    expect(guidelines).toContain('- **Keep your profile link clean.**');
    expect(privacy).toContain('Also one web link on your profile, if you add one (from 8 December 2026).');
    // Public, like the bio (the owner, 8 Dec 2026).
    expect(privacy).toContain('- **Your profile link:** if you add a web link to your profile (Edit profile → Link), it is **public, like your bio**');
    expect(terms).toContain('It is public, like your bio: anyone on Peekaboo who can see your profile can see it.');
    expect(sql).toContain("return jsonb_build_object('snapchat', null, 'instagram', null, 'tiktok', null, 'link', found.link, 'shown', true);");
    expect(sql).toContain('or private.is_blocked(me, person) then');
    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(checklist).toContain('And **8 December 2026**: **one link on your profile**');
    expect(readme).toContain('plus one link on your profile 🔗');
    expect(file('website/privacy.html')).toContain('Your profile link');
    expect(file('website/terms.html')).toContain('Your profile link');
    expect(file('website/guidelines.html')).toContain('Keep your profile link clean');
    // Nothing new to agree to.
    expect(file('src/lib/legal.ts')).toContain("export const TERMS_VERSION = '2026-11-06';");
  });

  it('A song on a post 🎵: the documents match the server rules', () => {
    const sql = file('supabase/migrations/20270128000000_post_songs.sql');
    // Only the song's details and Apple's own links are saved; all five or none.
    expect(sql).toContain('num_nonnulls(song_title, song_artist, song_artwork_url, song_preview_url, song_link_url) in (0, 5)');
    expect(sql).toContain("song_link_url ~ '^https://(music|itunes|geo\\.music)\\.apple\\.com/'");
    expect(sql).not.toMatch(/create table|storage\.|send_push|cron\.schedule/);
    expect(terms).toContain('Songs on profiles and on posts are 30-second previews provided by Apple\'s iTunes Search service');
    expect(terms).toContain('3.7 **Songs are switched off (since 15 December 2026).**');
    expect(privacy).toContain("a song you add to a post (its name/ID from Apple's catalogue");
    expect(privacy).toContain('iTunes Search for song previews on profiles and posts (your search words are sent to Apple)');
    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(checklist).toContain('And **7 December 2026**: **a song on a post**');
    expect(readme).toContain('the day before, 7 December 2026, a song on a post');
    expect(file('website/privacy.html')).toContain('a song you add to a post');
    expect(file('website/terms.html')).toContain('Songs on profiles and on posts');
    // Nothing new to agree to.
    expect(file('src/lib/legal.ts')).toContain("export const TERMS_VERSION = '2026-11-06';");
  });

  it("Friends' birthdays: the documents match the server rules", () => {
    const sql = file('supabase/migrations/20270109000000_birthdays.sql');
    expect(sql).toContain('user_id uuid primary key references public.profiles (id) on delete cascade,\n  share_birthday boolean not null default false,');
    expect(sql).toContain('returns table (friend_id uuid)');
    expect(sql).toContain('and s.share_birthday');
    expect(sql).toContain('and private.live_friends(a.user_id, me)');
    expect(sql).toContain('and not private.is_banned(a.user_id)');
    expect(sql).toContain('if local_day is null or local_day < server_day - 1 or local_day > server_day + 1 then');
    expect(sql).toContain('and extract(month from on_day) = 2 and extract(day from on_day) = 28');
    expect(sql).not.toMatch(/send_push|supabase_realtime|cron\.schedule|alter table public\.age_checks|20270108000000_online\.sql.*needs/);
    // The functions that make the 18+ rules aren't touched.
    expect(sql).not.toMatch(/function (public\.set_birthday|private\.age_group|public\.public_chat_status|private\.hit_up_problem)\(/);

    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(privacy).not.toContain('Your birthday (only you see it)');
    expect(privacy).not.toContain('Your birthday is never shown to anyone.');
    expect(privacy).toContain('| **Birthday and hit ups** | Your birthday (never shown to anyone unless you turn on "Let friends know when it\'s my birthday" – then your friends only see 🎂 next to your name on the day, never the year or your age)');
    expect(privacy).toContain('- **Hit ups:** the person you hit up sees your profile and your message. If they ignore it, you are not told. Hit ups never show your birthday or your age.');
    expect(privacy).toContain("- **Your birthday 🎂:** your birthday is never shown to anyone unless you turn on **\"Let friends know when it's my birthday\"** (Settings → Privacy & safety, or the card that asks you once at the top of the Chat page; it's off unless you turn it on).");
    // A friend's phone may be a day ahead or behind (time zones), and the server takes a date within 1 day of its own.
    expect(privacy).toContain('They never see the year or your age, and only see the 🎂 around your birthday: "your birthday" goes by the date on your friend\'s phone, so a friend in another time zone may see it a few hours earlier or later (never more than a day).');
    expect(privacy).not.toContain('the date on any other day');
    expect(privacy).toContain('If you were born on 29 February, it shows on 28 February in years without a 29 February.');
    expect(privacy).toContain("If you're under 18, friends who added you in one tap before friend requests needed your OK don't see it either. Turn the switch off and it's hidden straight away.");
    expect(privacy).toContain('Hit ups use your birthday the same way whether this switch is on or off.');
    expect(privacy).toContain('Your "Let friends know when it\'s my birthday" setting is kept while your account exists too, and so is the record of each time you changed your date of birth (only the Peekaboo team can see it, to notice misuse). All are deleted with your account.');
    expect(privacy).toContain('choose whether friends see 🎂 on your birthday ("Let friends know when it\'s my birthday");');
    expect(checklist).toContain("Updated again **29 November 2026** for See who's online (the green dot). The same day also for Friends' birthdays 🎂.");
    expect(checklist).toContain("and Friends' birthdays 🎂 (never shown unless you turn on \"Let friends know when it's my birthday\"");
    expect(readme).toContain("the green dot, and Friends' birthdays 🎂, only shown if you turn it on,");
    expect(file('website/privacy.html')).toContain('<strong>Your birthday 🎂:</strong> your birthday is never shown to anyone unless you turn on');
    expect(file('src/lib/legalDocs.ts')).toContain('**Your birthday 🎂:** your birthday is never shown to anyone unless you turn on');
    // The app says the same: the switch's words, off by default, and the card's question.
    const settings = file('src/app/(app)/settings.tsx');
    expect(settings).toContain('title="Let friends know when it\'s my birthday"');
    expect(settings).toContain('"On your birthday, your friends see 🎂 next to your name. They never see the year or your age."');
    const cards = file('src/components/home/BirthdayCards.tsx');
    expect(cards).toContain('🎂 Let your friends know when it&apos;s your birthday?');
    expect(cards).toContain('On your birthday, your friends see 🎂 next to your name. They never see the year or your age.');
    // The Terms and the app no longer say "only you can see" the birthday: only the date is yours alone.
    expect(terms).toContain('Only you can see the date. If you typed it wrong, you can correct it in Settings → Birthday; we keep a record of each change. If you turn on "Let friends know when it\'s my birthday", your friends see 🎂 next to your name on your birthday – never the year or your age.');
    // 1 Dec: a date of birth can be corrected, so nothing says "cannot be changed" any more.
    expect(terms).not.toContain('cannot be changed');
    expect(terms).not.toContain('It is saved once, only you can see it,');
    expect(terms).toContain('before that, 1 December 2026 – 6.2: if you typed your date of birth wrong, you can correct it in Settings; and 29 November 2026 – 6.2: friends can see 🎂 on your birthday, only if you turn that on)');
    expect(file('website/terms.html')).toContain('you can correct it in Settings → Birthday; we keep a record of each change.');
    expect(file('src/lib/legalDocs.ts')).toContain('you can correct it in Settings → Birthday; we keep a record of each change.');
    expect(readme).toContain('before that, 29 November 2026 – a wording fix in 6.2 for Friends\' birthdays 🎂; nothing new to agree to');
    expect(file('src/app/(app)/birthday.tsx')).toContain('Only you see the date (friends only see 🎂 on the day, if you turn that on).');
    expect(file('src/components/HitUpButton.tsx')).toContain('Only you see the date.');
    // The Settings row is just the word "Birthday" since 16 Dec 2026 (the owner); who sees the date is said on the
    // screen it opens (the line above), and nothing on the row itself can contradict the Terms.
    expect(settings).not.toContain('only you see the date');
    expect(settings).not.toContain('friends only see 🎂 on the day');
    for (const words of ['Only you see it. It helps', 'Only you see your birthday', 'Add your birthday – only you see it\'']) {
      for (const place of ['src/app/(app)/birthday.tsx', 'src/components/HitUpButton.tsx', 'src/app/(app)/settings.tsx']) expect(file(place)).not.toContain(words);
    }
    // A wording fix (nothing new to agree to): the Terms' effective date and TERMS_VERSION stay.
    expect(effectiveDate(terms)).toBe('2026-11-06');
    expect(file('src/lib/legal.ts')).toContain("TERMS_VERSION = '2026-11-06'");
  });

  it('under 18 starts private and may switch to public (19 Dec 2026): the documents match the server rule', () => {
    const sql = file('supabase/migrations/20270216000000_teens_private_by_default.sql');
    expect(sql).toContain('or private.age_group(person) is null;');
    expect(sql).toContain('create trigger age_checks_teens_start_private');
    expect(effectiveDate(privacy)).toBe('2026-12-19');
    expect(privacy).toContain('**If you are under 18, your account starts private**');
    expect(privacy).toContain('**Until you save your birthday, your account is always private.**');
    expect(privacy).not.toContain('your account is always private** (from 19 December 2026)');
    expect(privacy).not.toContain('If you are under 18, your link is public too');
    expect(privacy).toContain('Accounts of people under 18 start private (from 19 December 2026)');
    expect(privacy).toContain('people still always have to send them a follow request');
    expect(guidelines).toContain("people always have to send you a request first, and your account starts private");
    expect(guidelines).not.toContain('your account is always private');
    expect(file('src/lib/legalDocs.ts')).toContain('your account starts private**');
    expect(file('website/privacy.html')).toContain('your account starts private</strong>');
    // Nothing new to agree to (it only protects people more): the Terms and TERMS_VERSION stay.
    expect(effectiveDate(terms)).toBe('2026-11-06');
  });

  it('the README is up to date for a paid app on Cloudflare Pages', () => {
    expect(readme).not.toMatch(/free app with no payments|GitHub Pages|\[OPERATOR NAME\]|\[CONTACT EMAIL\]/);
    expect(readme).toContain('Cloudflare Pages');
    expect(readme).toContain('https://peekaboo-4gz.pages.dev');
    expect(readme).toMatch(/Mailing address:\*\* left out on purpose/);
  });
  it('dares are gone (14 Dec 2026): only the Terms 4.9 record and the old rules page still name them', () => {
    expect(guidelines).not.toMatch(/dare/i);
    expect(support).not.toMatch(/dare/i);
    const termsLines = terms.split('\n').filter((line) => /dare/i.test(line));
    for (const line of termsLines) {
      expect(line.startsWith('**Last updated:**') || line.startsWith('4.9 ') || line.startsWith('To the extent permitted by law') || line.startsWith('12.1 ')).toBe(true);
    }
    expect(terms).toContain('4.9 **Dares are gone.**');
    expect(terms).not.toContain('[Dare Safety Rules](DARE_SAFETY_RULES.md)');
    expect(file('legal/DARE_SAFETY_RULES.md')).toContain('**Dares are no longer part of Peekaboo.**');
  });
});
