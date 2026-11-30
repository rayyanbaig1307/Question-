# Local QA suite

Branch: `claude/mobile-social-app-expo-h090jm`. The QA round 2 audit checked the app as it was at
`a9e5ddf88e785bd8378b2b7d9dcd7e341df439b1`. The audit started at `b0dc637`; the only change in between
was the Android download link, which was included and checked. The supplied fixes are commit `ac246c3`.
The later review fixes and their tests are the commits after it on this branch. All of it is local only:
nothing is pushed, deployed, migrated on the hosted project or published. The release order is in
`docs/HANDOFF.md`.

## Run the tests

Install Node (the suite was written with Node 24 on Windows and also runs with Node 22 on Linux) and run
`npm ci`. No `.env`, Supabase project, account, real JWT or service key is needed. Do not configure the
suite to use a real backend.

```sh
npm test
npm run typecheck
npm run lint
npx expo install --check
```

`npm test` first runs the rendered frontend checks (`tests/frontend`) and the database checks
(`tests/database/*.test.mjs`) with `node --test`, then the API/library checks (`tests/api`, `tests/unit`)
with Vitest. The two parts are joined with `&&`: if the first part fails, Vitest does not run. Use
`npm run test:api` to run the Vitest part on its own. The newest counts are under "Latest results" at the
end of this file.

PGlite executes the actual migrations, constraints, functions and RLS. Auth, Storage metadata, Vault,
cron, push queues and native/provider services have local stand-ins. Queued notifications never leave the
machine. The four Edge Function handlers (including revenuecat-webhook) are executed with fake HTTP, Auth, Apple and Storage responses.
These are not hosted Edge gateway tests.

## What the newer test files cover

Database (PGlite, part of `npm test`):

- `security.test.mjs`, `round2.test.mjs`: the first and second QA rounds' database rules. `round2` was
  changed where it expected the old behaviour: you can only report what you can see, and an author's
  delete of reported content now works quietly while the file is kept hidden for the report.
- `review-media.test.mjs`: keeps can only use your own files; reports only for content you can see, with
  the reported person taken from the content; a dismissed report lets go of its files, a reviewed one
  keeps them; every app delete waits for the daily cleanup, so nobody can tell whether they were reported;
  only allow-listed functions can be run by app users; `can_cleanup_snap` adds no lock rows for files that
  do not exist; cleanup and report lookups use indexes.
- `review-robustness.test.mjs`: an account with very many peeks can still be deleted; big deletes use only
  a few lock-table entries; each file name has its own lock row; old malformed messages keep working while
  new bad ones are refused (the message rules are now triggers, not NOT VALID checks).
- `username-auth-limits.test.mjs`: the SQL side of the username login limits. Only the server can reserve or
  give back a try, the old call still works during the update, a refund gives back exactly one request's
  tries, and old rows are cleaned up a few at a time.
- `word-filter.test.mjs`: the database word filter on public text (usernames, display names, bios,
  captions, Guess Who captions, comments, hit ups, dare ideas, group names). Only usernames block swearing
  (the owner's choice, 5 Nov); display names may swear but not hold a slur, and the test checks which place
  each column uses. It covers disguises (dots, fancy letters, invisible characters, look-alike letters,
  accents) on swearing in usernames and slurs in display names, real names that must still save (and the
  username check's own real-name rule: "Moby Dick" passes, "big dick" and "DICK" don't), private
  chat staying unfiltered, safe names for Apple/Google sign-up (a shared name that swears is kept, one with a
  slur is swapped), and the 2,000-character guard.
- `fresh-database.test.mjs`: a brand-new empty database takes every migration with no accounts made first;
  the report-alert migration adds the owner only when that account exists; `includeFixes:false` leaves out
  the hardening migration and every later one.
- `final-db.test.mjs`: a hidden dare idea cannot be reported to learn who wrote it; the daily cleanup lists
  the same files as before but only checks files that still exist; the local database gives new public
  functions to app roles the way a hosted project does; the preflight file only reads, labels every query
  and finds what it should on an untouched database; its "names must still be free" list matches the names
  in the migration files.
- `plus-extras.test.mjs`: Peekaboo+ extras. Peek-a-Save brings back a daily or chat dare streak only for Plus,
  only within 24 hours, once a month, only with a friend, and pushes the friend; a drop rewind only works for
  Plus, once a week, and can't be changed later; a Guess Who hint is Plus only, one per post, never names who
  posted it, and isn't given after you've guessed. Nobody can write those tables directly.
- `local-db.test.mjs`: the `applyMigrationFile` helper works on PGlite and keeps nothing of a file that fails.
- `plus-insights.test.mjs`: Peekaboo+ insights (`20261217000000_plus_insights.sql`). A profile visit is saved at
  most once an hour, never for yourself or across a block; "Show me in Profile views" off hides you and your own
  viewers; story re-opens are counted; screenshots send the owner a push without a name; free users get counts
  only and Plus users get who; the tables can't be read directly; deleting an account removes its rows.
- `group-dare-votes.test.mjs`: group dares get a group vote, Legit 🔥 or Cap 🧢
  (`20261216000000_group_dare_votes.sql`). A new proof starts at 0/0 and doesn't count, even if the app sends
  totals or the "old proof" flag; the poster, people outside the group, a blocked pair, a different logged-in
  account and visitors can't vote, the dare's sender can; one vote each, changeable and taken back, with the
  totals always equal to the votes table (also after 120 votes in separate transactions; PGlite runs them one
  at a time, so votes at the very same moment are only checked by `npm run test:concurrency`); a vote only
  counts while the voter is in the group, and only people who were in it when the proof was posted can vote
  (someone added later is refused with a clear message on older proofs but can vote on newer ones; the very
  same moment counts, one microsecond later doesn't; the app can't add a member row or move its join time back,
  while adding people, read marks, mute and leaving still work; spare accounts can't join to vote, and the
  ones added before the proof that vote Legit and leave change nothing; someone removed and added back can't
  vote again on older proofs; being removed takes your votes away; your votes in other groups and the votes on your own proofs stay; a
  group with votes can still be deleted); votes are anonymous
  and the votes table is not sent live; more Legit than Cap counts, a tie or more Cap doesn't; the dare streak
  counts a counting proof for both the doer and the dare's sender, mixes with one-to-one chat dares, keeps the
  3-day rule, stops when the votes flip and never counts your own dare; proofs from before the update (built on
  a database without this migration) keep counting until someone votes – after that the normal rule applies
  for good, also when the vote is taken back or its voter's account is deleted – their doers get a "cap" push
  but no "legit" push, and running the migration again changes nothing; app users can't change the totals or
  write votes; the proof push and the Chat list say
  "📸 Posted proof – legit or cap?"; the doer gets at most one "cap" and one "legit" push per proof, none when
  the group is muted, notifications are off or they left; a deleted account's votes are removed and the totals
  counted again; files, reports, the clean-up and the message rules still work for proofs.
- `drop-unlock.test.mjs` (`20261228000000_drop_unlock.sql`, the owner, 21 Nov): with no drop of your own every
  drop is only a blurry preview; posting your drop opens every drop you may see (friends' and public accounts',
  old ones too) until the next day's drop goes off (older days: an hour more, so the clocks going back can't lock
  them early; the new day's drops lock on time), then only drops from days you posted stay open; private
  accounts, close friends and blocks still win; Group Peek still holds today's drops but an old day's hold ends
  once nobody can post that day's drop; Who Peeked and report evidence follow the same rule; the three patched
  functions keep their public chat lines, the new helpers are private, a second run changes nothing, and a
  changed function stops the migration instead of being skipped.
- `group-snaps.test.mjs` and `group-delete.test.mjs` (`20261229000000_group_snaps.sql`, the owner, 21 Nov): a group
  snap's file can only be downloaded for 5 minutes after opening (or the one replay), only by the login (phone or
  tablet) that opened it, never by old apps; saving makes it a normal photo for the group; a screenshot tells the
  sender once; old snaps go to the daily cleanup. The maker (or the last one left) can delete a group, the last one
  out deletes it, the maker's job passes to whoever has been in it longest (same order in the app's members list);
  a deleted group's chat files and picture go to the daily cleanup (reported ones stay); groups that everyone left
  with the old app are deleted when the migration runs. `tests/api/cleanup-media.test.mjs` covers the group
  pictures in the daily cleanup.
- `main-character.test.mjs` (`20261231000000_main_character.sql`, Main Character Mode 🌆, 22 Nov): the
  `main-character` folder is public with the 1.5 MB limit and only webp, png, jpeg and json files; logged-in users
  can list and see it, visitors can't; nobody can upload, change or delete there from the app; the other folders
  work as before; running the migration twice is fine and puts the limits back.
- `public-chat.test.mjs` (`20261225000000_public_chat.sql`, photos) and `public-chat-text.test.mjs`
  (`20270102000000_public_chat_text.sql`, messages and stickers, 22 Nov): only people 18 and over (by the saved
  birthday) see, send, open or report anything; the server fills in who and when; a message is 1–300 characters
  after tidying (direction characters out, spaces at the ends off, every kind of space and line break made one
  space) with something you can see in it and no pile of accent marks, slurs are blocked (swearing isn't), and every
  case in `tests/support/public-text-cases.json` (link / phone / fine, and whole messages with how they are saved)
  gives the same answer as the app; a sticker is only a name (never words) and Peekaboo+ ones need Peekaboo+ right
  now; slow mode is one message or sticker every 5 seconds and 300 a day, separate from the photos' 30 seconds and
  40 a day, and deleting what you posted doesn't reset either (`private.public_chat_sends`); no link or phone number
  in your name or username while you post; blocks work both ways; a report keeps the message's words (even after
  it is deleted), 3 different reporters hide it from everyone but its sender, a repeat report does nothing (no
  second push), and the owner gets the 🚩 push; deleting an account deletes the messages and their reports, but a
  private copy of each public chat report stays 90 days; the nightly tidy-up job clears old sends and copies. Older
  apps see the room exactly as before (photos only, same query, same slow mode and reports),
  `prepare_report` keeps its public photo and live lines, the new helpers can't be run by app users, and running
  the migration twice changes nothing.
- `down-now.test.mjs` (`20270104000000_down_now.sql`, Down now 🟢, 27 Nov): turning it on gives exactly 1 hour, set by
  the server (even a direct insert of more than an hour is refused); app users can't write the table and visitors
  can't read it; you and your friends see it, strangers, pending requests and blocks (either way) don't, and it's
  gone at once after a block or unfriending; an adult's request to a teen stays pending (nothing seen) until the teen
  accepts, and an older one-tap add a teen never said yes to (`private.live_unconfirmed_friends`) never sees the
  teen's (the lives rule), also in ghost mode; an ended one is never returned; "on" while on keeps the same row and hour, "off" deletes it; logged out,
  another account's screen, a banned account (it can still turn it off) or no profile are refused; at most 10
  turn-ons an hour (the message avoids the words the app swaps for its own); ghost mode hides the map spot but not
  the status; deleting the account deletes both rows; the hourly tidy-up; live updates and the cron job are set up
  once; the emergency off switch; safe on its own without 20261231/20270102, and running it twice changes nothing.
  `review-media.test.mjs` allows `set_down_now` and `private.can_see_down_now` for app users.
- `pull-up.test.mjs` (`20270105000000_pull_up.sql`, Pull up 📍, 27 Nov): sending returns how many friends got it, and it
  ends exactly 6 hours after its time, set by the server (even a direct insert that breaks the 6 hours, the start
  window or the text lengths is refused); empty means now, 2 minutes ago counts as now, 10 minutes ago or more than
  3 days ahead is refused; the note and place are squeezed and trimmed, empty or too long is refused, and over 2,000
  characters is refused before it is looked at; the word filter refuses slurs in the note or place (nothing saved,
  counted or sent) and lets swearing through; yourself and repeats are dropped, and strangers, requests either way,
  blocks either way, the teen one-tap rule (both ways round) and banned friends are left out quietly; 12 friends at
  most; logged out, another account's screen, a banned account, no profile and visitors are refused; the same id
  again returns the same number with no second notification or count, and someone else's id is refused; at most 10
  pull ups and 60 people in any 24 hours, counted from the real send times (1 sent 23h58m ago and 9 a minute ago
  still block the next one; only sends older than 24 hours are given back; calling off gives nothing back, the
  messages avoid the words the app swaps); only
  the sender and invited friends see it; invited friends see each other's names only if they are friends too (a
  block or the teen rule between them hides the name), always the totals; a block or the teen rule added after
  sending hides it both ways; an ended one is never returned or answerable; a banned sender's is hidden (they can
  still call it off, with no notification); the app can't write either table; answers keep the totals right and can
  be changed; answering is refused when not invited, for the sender, ended, called off, unfriended, banned or from
  another account; one invite notification per friend with the exact words and the time in the friend's own clock
  ("today at 9:00 PM", a day's name, "in about 2 hours" without a time zone, "right now"), none when the switch is
  off, the friend muted the sender or has no phone; a failed notification never stops it; "is coming" once per
  friend and at most once every 10 minutes per pull up (never for "Can't make it" or changing back and forth, the
  sender's switch and mutes respected, a skipped one doesn't start the 10 minutes); calling it off tells only the
  friends who said "I'm coming", and never one who was banned, blocked (friendship row kept) or put under the teen
  rule since; an invited friend's report keeps the server's copy of the note, place and time after a call-off or the
  tidy-up and is saved once, and the sender, other friends, strangers, a blocked guest, an ended one and another
  account's screen are refused; words sent straight into any report (about a person, or about a chat message whose
  sender the server fills in) are marked "Written by the reporter:" and never stop the real copy being saved (also
  with only this file – it has the same mark as Plans);
  unfriending, blocking and deleting accounts take people off and count the totals
  again; the hourly tidy-up; the helpers can't be run by app users; the emergency off switches; safe on its own
  without 20261231/20270102/20270104, and running it again changes nothing. `review-media.test.mjs` allows
  `send_pull_up`, `answer_pull_up`, `cancel_pull_up`, `report_pull_up`, `private.can_see_pull_up` and `private.can_see_pull_up_invitee`
  for app users, and `word-filter.test.mjs` lists the note and place.
- `plans.test.mjs` (`20270106000000_plans.sql`, Plans board 📋, 27 Nov): posting returns when it disappears – 24 hours
  after posting with no time, or exactly at its time – set by the server (a direct insert or update that breaks
  `plans_gone_by`, `plans_time_window` or the note length is refused); no time is fine, 5 minutes to 24 hours ahead is
  fine, sooner, the past or later is refused with the app's words; the note is squeezed and trimmed, empty or over 100
  is refused, over 2,000 characters before it is looked at; the word filter refuses slurs (nothing saved, counted or
  sent) and lets swearing through; logged out, another account's screen, a banned account, no profile and visitors
  are refused for posting, joining, deleting, reporting and the phone's switch; the same id again returns the same
  time with no second count or notification, and someone else's id is refused; at most 3 up at once (a deleted or
  finished one makes room) and 10 in any 24 hours (counted from the real post times, deleting gives nothing back);
  only the poster and their friends see it – not strangers, requests either way, blocks either way (a block row with
  the friendship kept, or block_user), the teen one-tap rule (both ways round) or visitors; becoming friends shows it
  and unfriending hides it at once; a plan past its time or 24 hours is never returned, joinable or reportable, even
  before the tidy-up; a banned poster's plans are hidden from everyone (also themselves) and can't be joined, but can
  be deleted; the app can't write either table; "I'm in" and taking it back keep the count right (twice changes
  nothing); joining is refused for your own plan, strangers, over, deleted or unfriended plans, and for a banned
  joiner (who can still take it back); at most 10 "I'm in" changes in 10 minutes per person and plan (the 11th says
  to slow down and saves nothing, taps that change nothing don't count, other people and plans aren't held up, taking
  it back always works, and the count starts again after 10 minutes); the poster sees everyone who is in, a friend sees themselves and joiners who
  are their friends too (a block or the teen rule between them hides the name, a joiner the poster blocked is hidden),
  always the count, and the read check only answers for someone who is really in; one "posted a plan" notification per
  friend's phone that can open plans, with the time in the friend's own clock (or just the note), never to the poster,
  strangers, requests, blocks, the teen rule or banned friends; none when the switch is off, the friend muted the
  poster or the phone can't open plans (the plan is still there); only the first 3 plans in any 24 hours notify;
  100 messages per request; a failed notification never stops a post or a join; "is in" once per friend (also after
  taking it back or unfriending and joining again) and at most once every 10 minutes per plan (still none after 9
  minutes, one after 11, and the 10 minutes start again from the last one sent), to every phone of the
  poster, respecting the switch and mutes (a skipped one doesn't start the 10 minutes); the helper sends nothing to
  or about banned people, non-friends, a switched-off or muted person; deleting removes it for everyone with no
  notification, someone else's changes nothing; a friend's report keeps the server's copy of the note and time
  after a delete or the tidy-up and is saved once, and the poster, strangers, blocks, a finished plan and another
  account's screen are refused; words sent straight into any report (a made-up "Plan <id>: …" copy, with extra spaces
  or other letters too, about a person, a chat message or a post) are marked "Written by the reporter:" once (at most
  1000 characters), never
  count as "already reported", and the owner's own and the server's reports are not marked – and the marking
  function must not run as the server; unfriending, blocking and deleting accounts take people off and count again (and a
  deleted account's private "is in" lines go too); the hourly tidy-up; the helpers can't be run by app users;
  `set_plans_push_ok` changes only your own phone; the three emergency off switches; safe on its own without
  20261231/20270102/20270104/20270105 – posting, seeing, joining, the notification, reporting (and the mark), an
  unfriend and a block after joining, deleting a plan, deleting accounts (with and without plans) and the tidy-up all
  run there – and running it again changes nothing. `review-media.test.mjs` allows
  `post_plan`, `join_plan`, `delete_plan`, `report_plan`, `set_plans_push_ok`, `private.can_see_plan` and
  `private.can_see_plan_join` for app users, and `word-filter.test.mjs` lists the note. The Down now and Pull up
  "safe on its own" checks now also apply the Plans file before their own.
- `group-polls.test.mjs` (`20270107000000_group_polls.sql`, group chat polls 📊, 27 Nov): a poll is a `text` message
  whose text the server writes for old app versions ("📊 Poll: …", one "• option" line each, "Reopen or update
  Peekaboo to vote"), with the question and options tidied (spaces squeezed and trimmed), totals starting at 0 and the server's
  time, and it still passes the normal text message rules; only people in the group see it – also people added later
  – and not outsiders, blocks either way, people who left or visitors; the same id again gives back the same poll
  with no second notification or count, and someone else's id (or a message that isn't that poll) is refused; each
  refusal with its own words (logged out, another account's screen, no id, a banned account or no profile, not in
  the group, an empty, blank or too-long question, a question over 2,000 characters refused before it is tidied,
  1 or 5 options, a 2-D list, an empty, blank or 41-character option, two options the same in any capitals or
  spaces); the word filter refuses slurs in the question or any option (nothing saved, counted or sent) and lets
  swearing through, and normal group text is still not filtered; the guard trigger refuses poll parts written straight
  into the table (a plain text still works, the poster's update changes nothing, and even an added update rule is
  refused), the votes table can only be read, and the `group_messages_poll_shape` check refuses broken rows even
  from the server; at most 5 polls in 10 minutes (hint `poll_spam`; deleting gives nothing back, a refused poll isn't
  counted, others have their own limit) and 30 vote changes in 10 minutes (hint `poll_vote_spam`; picking the same
  option isn't counted, taking a vote back always works); each person's lines older than a day go when they make a
  poll or vote, and the hourly tidy-up (`private.group_poll_tidy`, job `peekaboo-group-polls-tidy`) deletes them for
  everyone, also people who never act again; one vote each – move it, take it back, the same pick changes nothing
  (no save, no live update), the poster can vote, the totals always equal a count of the votes; out-of-range picks
  are refused; someone not in the group, blocked with the poster either way, on a message that isn't a poll, on a
  deleted one or after leaving always gets the same "This poll is gone"; a banned account can't vote but can take its
  vote back; each person reads only their own votes; only the poster closes it (a blocked member gets "gone"), then
  nobody can vote or take a vote back, the results stay and closing again gives the same time; deleting a poll takes
  its votes; leaving, the old app's direct leave and being taken out by the maker keep the vote in the totals with no
  live update at all (they can't change it while out, and can again once added back), and deleting the group or the
  last one leaving works; deleting an account deletes its votes (open polls counted again, a closed poll's totals
  stay with no live update) and its polls; the new poll notification ("👯 Squad" / "QA 0: 📊 Poll: …", cut at 110
  characters) goes to members only – not the poster, a muted chat, blocks either way or the Messages switch off –
  voting and closing send nothing, and other messages read as before; `group_messages` is live and
  `group_poll_votes` is not; the Chat list's first line; reporting as a normal `group_message`; the three emergency
  off switches; the functions, rights, triggers (none on leaving a group) and the cron job; safe on its own without
  20261231/20270102/20270104/20270105/20270106 (posting, voting, leaving, reporting, closing, account deletions and
  the tidy-up all run there), and running it again changes nothing. `review-media.test.mjs` allows
  `close_group_poll`, `post_group_poll` and `vote_group_poll` for app users.
- `online.test.mjs` (`20270108000000_online.sql`, See who's online 🟢, 29 Nov): `i_am_here` saves the server's time
  and saves again only once the last save is 30 seconds old (a call 25 seconds after changes nothing), one row per
  person; friends see each other in `friends_online` with just `friend_id`, `seen_at` and `seconds_ago` (whole
  seconds by the server's clock: 95 after a time 95 seconds old), never themselves, and
  strangers, pending requests either way and friendships with a block either way see nothing; blocking or
  unfriending hides it at once both ways; an older one-tap add a teen never said yes to doesn't see the teen (the
  lives rule) while the teen still sees them; a banned account (or one without a profile) saves nothing, a
  friend banned with a time saved is no longer handed out, and a banned account sees nobody (review round); only the
  last 47 hours are handed out since `20270110000000_online_two_days.sql` (30 Nov: an hour yes, 46 hours yes with the
  right `seconds_ago`, a second under 47 hours yes, a second over no; it was 60 minutes before); the switch is on by default, only your own screen can change it, and off hides you from
  friends AND friends from you, deletes your time at once and saves nothing while off (back on works again); a
  friend whose switch is off is never handed out even with a time left over, and the hourly tidy-up deletes it;
  the tidy-up deletes times older than 47 hours (so, running every hour, none is kept longer than 2 days); deleting an account deletes both rows; logged out gets "Please log in
  again", visitors get nothing, the two private tables and private helpers can't be read or run by app users; a
  big friends list is answered with index lookups; the emergency off switch (42501) and running the file again
  (then the 2-day file again: running 20270108000000 alone brings back the 1-hour version; the 2-day file on its own
  also gives `friends_online` back); safe on its own without 20261231; running it twice changes nothing (one job,
  every hour at :37, a minute no other job uses). The 2-day file (30 Nov): the new `friends_online()` is the old one
  with only `'60 minutes'` → `'47 hours'` (same answer columns, `security definer`, search path, `stable`, grants –
  app users yes, visitors and "everyone" no – and one copy only); a 2-hour-old time is handed out only after it; running
  it twice changes nothing; on a database without 20270108000000 it stops with "Run 20270108000000_online.sql first"
  and changes nothing; every rule (strangers, requests, blocks, banned either way, the switch both ways, the teen
  rule) still holds for a time 30 hours old. `birthdays.test.mjs` leaves the 2-day file out of its "without See
  who's online" database (it needs 20270108000000). `review-media.test.mjs` allows `friends_online`, `i_am_here`, `my_show_online` and `set_show_online` for
  app users.
- `birthdays.test.mjs` (`20270109000000_birthdays.sql`, Friends' birthdays 🎂, 29 Nov): off unless the friend turned
  "Let friends know when it's my birthday" on ("No thanks", never answered and switched off all hide it; on without a
  saved birthday shows nothing); the status (`sharing`, `asked` once for either answer – the first answer's time is
  kept – and `has_birthday`); only your own screen can change it, an empty answer or a missing profile is refused;
  strangers, pending requests either way and friendships with a block either way never see it, never yourself, and
  blocking or unfriending hides it at once; a teen's birthday only to friends the teen said yes to (not an older
  one-tap add, a request or a stranger); a banned account's is hidden, and a banned account sees nobody's (review
  round); the phone's date is taken from 1 day behind to
  1 day ahead of the server's date and refused further away (code 22023, also a whole year away, and empty); 29 Feb
  shows on 28 Feb in 2027 and 2100 but on 29 Feb in 2028; only `friend_id` comes back (the return type is
  `TABLE(friend_id uuid)`) and the status is only booleans; the public chat and hit up answers are the same with the
  switch on or off and `age_checks` is untouched; deleting an account deletes the row; logged out gets "Please log in
  again", visitors get nothing, the table and private helpers can't be read or run by app users (also the helper
  without the date check); a big friends list is answered with index lookups; the emergency off switch (42501) and
  running the file again; safe on its own without 20261231 and 20270108; running it twice changes nothing.
  `review-media.test.mjs` allows `birthday_sharing_status`, `friends_birthdays_today` and `set_birthday_sharing` for
  app users.

API and library (Vitest, part of `npm test`):

- `tests/api/username-auth-limits.test.mjs`: the username-auth function running the real SQL. 8 wrong tries
  per name and address, 40 per name from all addresses, 30 per address; a correct login gives its try back;
  an outage fails closed and gives tries back. The address comes from `cf-connecting-ip`, otherwise from
  `X-Forwarded-For` read from the end (forged entries ignored); IPv6 counts per /64 block. Sign-up is switched
  off (26 Nov 2026): every sign-up request – any details, many at once, forged or IPv6 addresses, the database
  down – gets 410 and the Apple/Google message, makes no account, reserves no counter and runs no name check or
  lookup, and logins afterwards still have every try. `edge-security.test.mjs` checks the same with its own fakes.
- `tests/api/delete-account-review.test.mjs`: an iPhone signed in to a different Apple ID can still delete
  the account, and an Apple login that is not the caller's is never cancelled. An Apple code from an account
  with no Apple login is never sent to Apple, and the account is still deleted.
- `tests/api/delete-account-release-order.test.mjs`: deployed before the database update, delete-account
  changes nothing (not even the Apple link). Apple is only contacted once the deletion is opened and the
  Guess Who file list has loaded.
- `tests/unit/word-filter-parity.test.mjs`: the app's filter (`src/lib/cleanWords.ts`) and the database's
  give the same answer: same word lists, a fixed word list, every invisible and look-alike letter, accents,
  and thousands of seeded random strings. It also checks that the database's name check (`public_name_allowed`, which
  username sign-up used until it was switched off on 26 Nov 2026) treats the username as a name and the display
  name as content, like the app. Run it after changing either
  side.
- `tests/unit/drop-unlock-parity.test.mjs`: the app's "when does the next drop go off" (`nextDropAt`) and the
  database's (`private.next_drop_at`) agree to the millisecond for 1,200 days and time zones from -12:00 to
  +14:00 (PGlite), and on the whole open/locked rule (`dropDayOpen` vs `private.drop_open_for`) just before and
  after that moment and the extra hour for older drops. `tests/unit/library-security.test.mjs` checks the app's
  lock rule around those moments, including the clocks going back in New York.
- `tests/unit/username-search.test.mjs`: friend search sends `_` as a real underscore (not "any one letter"),
  drops `%`, `*` and `\` that the person typed, and `likePrefix` escapes `_`, `%` and `\`.
- `tests/unit/chat-delete.test.mjs`: a deleted peek or voice note counts as deleted even when its file
  clean-up fails; a delete the server refuses still shows the error.
- `tests/unit/media-urls-hook.test.mjs`: photos stay on screen when a new photo arrives, links for photos that
  left are dropped, and nothing carries over to a different login.
- `tests/unit/group-chat.test.mjs` (added to): a vote sends the account on screen, the proof and the choice,
  and passes on whether the proof still counts as an old one; a refused vote keeps the real reason; your own
  votes are read in one request for the proofs on screen, and a failed read gives the error back (so the screen
  keeps the votes it shows); the app's "does this proof count?" rule; live changes say what happened to which
  message.
- `tests/unit/group-proof-parity.test.mjs`: the app's "does this proof count?" rule (`proofCounts`) and the
  database's (`private.group_proof_counts`) give the same answer for every mix of 0–4 Legit, 0–4 Cap votes and
  the old-proof flag (PGlite).
- `tests/unit/public-text.test.mjs`: the app's "no links, no phone numbers" check (`src/lib/publicText.ts`) gives
  the same answer as the database for every case in `tests/support/public-text-cases.json` (web addresses also
  written with full-width letters, look-alike letters or dots, hidden characters, "dot com", a space after the dot,
  or any `name.xx/…`; emails; phone numbers with any separator or digits from other writing systems; times, dates
  and big numbers that aren't phone numbers), whole messages are tidied and judged the same way, and its four lists
  match `private.public_text_lists`.
- `tests/unit/public-chat.test.mjs` (added to): a message is tidied and sent as `{ kind, body }`; links, phone
  numbers, slurs and empty or too-long messages are stopped before anything is sent, with the server's own
  sentences; a direction character is taken out; a link or phone number in your name stops you and isn't shown in
  the room; a sticker is sent by its name only; the room puts photos and messages newest first and stops where
  a cut-short list ran out; only "no such table" (or "no permission") gives a photos-only room – a network or
  server error is thrown; live updates listen to messages only when the server has them.
- `tests/unit/down-now-client.test.mjs` (Down now 🟢, `src/lib/downNow.ts`): asks for exactly `id, user_id, until`;
  the function's argument names match the migration; every "the server doesn't have it" answer (no table, no
  function, the emergency off switch, 404) hides it quietly with no live channel, while a lost connection keeps what
  is shown; your own and friends' are kept apart and ended ones drop off; turning on shows at once, then the server's
  time, and a "no" puts it back and throws the server's words; an answer that got lost (no signal, too late, a 504)
  puts it back and then asks the server what's true; a phone clock 2 hours ahead or behind goes by the server's
  clock after turning on (right minutes, and the next tap turns it off), a right clock is left alone; the hook says
  whether the server has answered yet; a second tap while the first is going sends nothing;
  a load answering mid-tap never flips your own back, and an older answer never replaces a newer one; another
  account never sees the previous one's; a removed row nobody knew is ignored and a burst of updates makes one load;
  each listener has its own channel (on `down_now` only) and a load every minute, and stop ends both.
  `compiler-hooks.test.mjs`: the Down now row and Home button opt out of the React Compiler (it would otherwise keep
  "59m left" on screen for the whole hour), and would be memoised without it.
- `tests/unit/pull-up-client.test.mjs` (Pull up 📍, `src/lib/pullUp.ts`): reads exactly the app's columns with all three
  foreign-key hints, soonest first, and leaves out people it can't see; the four functions' argument names match the
  migration, and the app's limits (12 friends, 100/60 characters, 10 a day, 60 people a day, 6 hours) are the server's;
  "Now" sends no time; every "the server doesn't have it" answer (no table, no function, the emergency off switch,
  404) hides it quietly with no live channel, while a lost connection keeps what is shown; loads again after 30
  seconds unless forced, and two screens share one load; ended ones drop off by the clock and the "waiting" number
  counts only invites you haven't answered; a screen that loads does so when it opens, when you come back to the app
  and once for a burst of Pull up notifications; sending gives back how many got it, a clear "no" throws the
  server's words (also the word filter's), and a lost answer asks the server (there = sent, not there = the error,
  marked "may have been sent"; someone else's id never counts) and the "not on this server" answer says so; answering shows at once with the
  totals, a late older load can't undo it, a "no" or a lost answer puts it back and asks again, and a double tap
  sends once; calling off is gone at once (kept as "being called off" for its own screen), comes back on a "no" or a
  lost answer, and a late older load never brings it back; reporting keeps the server's copy, and falls back to the
  plain report about the sender when the server doesn't have it or the pull up just ended; a removed row nobody knew is ignored and a burst of updates makes one load; each listener has its own
  channel on the two Pull up tables and a load every minute, and stop ends both; another account never sees the
  previous one's; who's coming (you first) and how many more you can't see; the times ("Today at 9:00 PM",
  Tomorrow, the day's name, "in 25m", "started 10m ago", no "· in 26h" more than 12 hours ahead), "Tonight 9 PM"
  only until 8:30 PM, the picker's start and 15-minute steps (past midnight today goes on to tomorrow; only the two
  ends go round), and (28 Nov) "Pick a time" and "Tonight" counted from the day they were picked on (opened at 11:40
  PM, sent at 12:02 AM: still that 1:00 AM, about an hour away, "Today" by then; a "Today" pick from last night has
  passed); the "Pull up invites" setting counts as on and is only saved to a server that has it; tapping a
  Pull up notification opens `/pull-up/<id>`. `compiler-hooks.test.mjs`: the Inbox card, a pull up's screen, the
  invite screen and `usePullUps` opt out of the React Compiler; `legal-docs.test.mjs`: the Pull up policy lines
  match the server.
- `tests/unit/plans-client.test.mjs` (Plans board 📋, `src/lib/plans.ts`): reads exactly the app's columns with all three
  foreign-key hints, the soonest to disappear first, and leaves out people it can't see; (28 Nov) your own plans are
  loaded on their own and only friends' plans are capped (the newest 200), so a new plan is never left out, and a plan
  opened on its own screen is asked for by its id with every load until it's over; the four
  functions' argument names match the migration, and the app's limits and words (3 up, 10 a day, 3 notifications a
  day, 100 characters, 5 minutes, 24 hours, "over or was deleted", "3 plans up", too soon / too far) are the
  server's; no time sends no time; every "the server doesn't have it" answer hides it quietly with no live channel,
  while a lost connection keeps what is shown; loads again after 30 seconds unless forced, two screens share one
  load, another account never sees the previous one's and an older load never wins; a removed row nobody knew is
  ignored and a burst makes one load; each listener has its own channel on the two Plans tables (only once the
  server has Plans) and a load every minute, and stop ends both; posting gives back when it disappears, a clear "no"
  throws the server's words, a lost answer asks the server (there = posted, not there = "maybe posted"; someone
  else's id never counts) and "not on this server" says so; "I'm in" shows at once (you and the count), a late older
  load can't undo it, taking it back counts down, a "no" or a lost answer puts it back and asks again, a double tap
  sends once; deleting is gone at once (kept as "deleting" for its own screen), comes back on a "no" or a lost answer,
  and a late older load never brings it back; reporting keeps the server's copy and falls back to the plain report;
  plans that are over drop off by the clock, yours and friends' are each in order (with a time first, soonest first,
  then newest); the Home dot counts friends' plans you're not in until you look at the board; a screen that loads does
  so when it opens, when you come back to the app and once for a burst of Plans notifications; who's in (you first)
  and every wording of the "who's in" line; the time choices ("No time" first, "Tonight 9 PM" until 8:30 PM), too
  soon / too far, the time lines and "Disappears today at …" / "tomorrow at …"; the "I'm in" limit and "is in" 10
  minutes match the SQL, "Slow down" comes back as the server's words; the report mark is the same in the Pull up
  and Plans files and doesn't run as the server; the "New plans" setting counts as on and is only saved to a
  server that has it (Pull up's is unaffected); tapping a Plans notification opens `/plans/<id>`.
  `compiler-hooks.test.mjs`: the board, a plan's screen, the post screen, the card, the Home 📋, the friends row and
  `usePlans` opt out of the React Compiler; `live-app-hooks.test.mjs`: after registering for pushes the phone says it
  can open plans (`set_plans_push_ok`); `legal-docs.test.mjs`: the Plans policy lines match the server, and the
  changed Pull up sentences.
- `tests/unit/legal-docs.test.mjs`: the app's copy (`src/lib/legalDocs.ts`) and every website page match
  `legal/*.md` (the operator-only part of the Dare Safety Rules never shows), and TERMS_VERSION is bumped when
  the Terms change. The Terms have the Peekaboo+ wording Apple checks. The documents say what the app and the
  database really do: who can add you as a friend straight away (18+ with a public account; everyone else gets
  a request, from the newest `send_friend_request`), that community dares need our OK first (from the newest
  `pick_daily_dare`), ML Kit's random code for each install (Privacy Policy and the App Privacy answers), every
  report reason in the app's menu, and how to report (⋯ menu, or press and hold a comment or chat message,
  checked against the screens). Support answers cancel, restore and refund. The legal README has no old
  placeholders. Run `node scripts/sync-legal.mjs` and `node scripts/build-website.mjs` if it fails after a
  change in `legal/`.
- 🫥🗿😃👾 The 4 stretchy face filters (10 Nov; `src/components/lens/warp/`, `src/lib/frameAccess.ts`):
  - `warp-shaders.test.mjs`: the four GPU programs compiled and run with CanvasKit (Skia's web version, the
    devDependency `canvaskit-wasm` 0.41.0) on a test pattern. Outside each warp nothing changes, inside it really
    changes, and with two faces close together the second face's Pixel Panic or (tilted) Gigachin pass keeps the
    first face's warp: each pass is see-through wherever it changes nothing. Those two checks fail with the
    older programs that painted the plain picture there.
  - `frame-matrix.test.mjs`: where a camera picture and the saved photo go on the screen (turns, mirror, cover).
  - `warp-track.test.mjs`: each face's memory (the bouncy mouth stays calm, the chin meter fills in about 1.1 s).
  - `warp-looks.test.mjs`: the four drawn on a pretend canvas with 0, 1 and 2 faces; nothing without a camera
    picture; each GPU program gets exactly its numbers; the same moment gives the same picture; cheap enough.
    Everything made from the camera picture (shaders, paints, the blur) goes on the frame's trash list as soon as
    it is made, also when a frame fails halfway (that check fails if the drawing puts things on the list after
    drawing with them).
  - `frame-guard.test.mjs`: nothing loads `react-native-vision-camera-worklets` in any way (TypeScript's own
    import finder: import, side-effect import, export … from, require, import(), files inside the package); only
    `warp/FrameFeed.tsx` uses `useFrameOutput`, `useDepthOutput` or `useAsyncRunner`; the camera's `zoom` and
    `exposure` are only plain numbers on every `<Camera>` and `useCamera` call (TypeScript types, tried first on
    a made-up file that passes a SharedValue, a spread and an `any`); `FRAME_ACCESS_AVAILABLE` only on iOS 17+
    with the new native part; and `markFramesBroken` remembers a failure only when it says so ('remember'), not
    for a camera error ('thisRun'), and after strikes in two different app starts ('strike').
  - `lens-ui-thread.test.mjs` (added to): the four drawn the drawing-thread way, with their trash list.
- 🌆 Main Character Mode (22 Nov; `src/lib/mainCharacter/`, `src/components/mainCharacter/`):
  - `main-character-fit.test.mjs`: your eye middles land exactly on the character's for both cameras at many turns
    and sizes; mirrored eye order is swapped, never flipped; an open mouth or moving irises change nothing; the
    forehead stretch stays within ±15 %; "cover" on a 390 × 844 screen; `liteTransform` replayed with React
    Native's rule lands every point where the drawing puts it, and never gives a broken number (NaN, Infinity,
    zero or negative sizes, 300 random faces).
  - `main-character-shader.test.mjs` (CanvasKit): the comic look compiles with exactly 17 numbers in the right
    slots; warm colours, no ink on flat grey, a dark line on a hard edge, banding with no sudden jumps, alpha 1, the
    gentle tone pull only when asked; `comicEffect` gives null (one warning) when it can't be made.
  - `main-character-paint.test.mjs`: the one poster drawing on a recording canvas – draw order and counts for full,
    lite, no face and the photo; the skin draw clipped to an even-odd path; never more than 7 draws or 2 blurs;
    every Skia object on the trash list, also when a draw fails halfway; the snapshot and the photo bake (the photo
    shrunk to 1600 px first, a JPEG 92 in the cache, everything freed on failure, no face → exactly `NO_FACE`
    from `config.ts`, the words the screen looks for); a real CanvasKit poster with the face in the hole.
  - `main-character-hole.test.mjs`: the face-hole finder on made-up pictures (the biggest closed gap wins, open
    notches and solid pictures give nothing), the strict shape check (too small, too wide, square, tall, low, off to
    the side, star-shaped), anchors from the hole, the skin colour (a red collar, dark hair or shade don't move it;
    not sure with too few skin pixels), names from file names, one file per name.
  - `main-character-parity.test.mjs`: the app's own hole finder on the 6 bundled characters agrees with the art
    script (hole overlap over 90 %, eyes and forehead within 5 % of the hole width, skin colour within 30).
  - `main-character-assets.test.mjs`: the iPhone list names exactly the 12 bundled pictures and the Android/web
    list is empty; each is 1080 × 1920 and at most 1.5 MB; characters have see-through parts, scenes don't; only
    picture data in each WebP (no job id, profile, EXIF or XMP); sensible anchors; every character's scene exists.
  - `main-character-cache.test.mjs`: the art cache hands out only fully read pictures, never lets go of one on
    screen, in the poster before, held by a poster being made, or left fewer than 2 drawings ago; keeps at most 5;
    `normaliseArt` refuses pictures too small, too big or not tall enough before decoding anything, and hands back
    a picture that is already 1080 × 1920 as it is (nothing drawn, encoded, written or deleted);
    `analyseCharacter` uses a good `.json`, otherwise guesses only usual face holes.
  - `main-character-library.test.mjs`: the online library – listing filters (types per folder, 1.5 MB, bad and
    banned names, newest first), the `?v=<etag>` download address with size and md5 checks (a wrong copy is deleted
    and tried again later), the picture size read from the file's first bytes, at most 3 new pictures per visit,
    offline from what the phone has, removed pictures go, an online picture replaces a bundled one only once ready,
    the `.json` wins, never throws; a character and a scene with the same file name get different keys (scenes
    are `app-scene:` / `online-scene:`); closing and reopening the app lists the folder again on the first visit
    (within one app start only every 30 minutes); a download the picture step hands back as it is is kept under
    the library's own name and found again after an app start.
  - `watermark.test.mjs`, `share-out.test.mjs`, `exit-guard.test.mjs`: pictures leaving the app get the small
    wordmark top left (a real CanvasKit pixel check too), always as a new file, never the one given; on an iPhone
    it is drawn on a Display P3 surface (the plain one when that can't be made; never asked for on Android), and a
    real CanvasKit check shows a wide-colour photo keeps its colours and its colour profile; the share sheet
    gets only the file (no text), one at a time, Android says "not possible"; Save falls back to the clean file;
    videos go as they are; nothing ever throws. The exit guard (TypeScript scan of `src`) allows only
    `lib/shareOut.ts` to save to Photos, share a file, or use the Photos or sharing packages.
  - `banned-words.test.mjs`: none of the owner's banned words (only their fingerprints are in the repo) in any file,
    file or folder name, text inside a picture (PNG, WebP, JPEG text parts, never the picture data) or commit
    message; a failure names the file and line, never the word.
  - Added to: `compiler-hooks.test.mjs` (`useMainCharacterLibrary` and `useArtImages` are not memoised;
    `MainCharacterOverlay` and `CameraFollow` are made at the top of their files) and `lens-ui-thread.test.mjs`
    (the poster drawing, the snapshot and the fit give the same calls on the drawing thread).
- Changed: `edge-security.test.mjs` (word filter in username sign-up: a display name may swear, a slur in it
  or swearing in the username is refused before any account is made, with the same message as the app),
  `apple-deletion.test.mjs` (a password-only account that sends an Apple code is now deleted, still without
  contacting Apple), `auth-provider.test.mjs` (logout and profile reload never mix up two accounts),
  `account-deletion-client.test.mjs` (plain error messages from the delete server), `group-chat.test.mjs`
  and `upload-integrity.test.mjs` (group photo and upload clean-up keep the real error).

Frontend (rendered screens, part of `npm test`):

- `public-chat.test.cjs`: under 18 and no-birthday screens; photos with ⋯ → Report photo / Delete; a server without
  messages shows the old photos-only room (big camera button, no message box); messages and known stickers show,
  unknown stickers are left out; typing and Send adds the message and clears the box (max 300); a "no" from the
  app or server shows "Message not sent" with the reason and keeps the words; stickers send by name, Peekaboo+
  ones without Plus open the Peekaboo+ screen, emoji go as messages; holding a message gives Report message (with
  its id) or, on your own, Delete; your hidden message says why. No signal when the room opens shows "Couldn't
  load the room" with Try again (not the photos-only room); a later failed load keeps the room and coming back to
  the app loads again; words typed while a message sends are kept; a box of only invisible characters can't be
  sent; a link in your name stops Send, stickers and the camera; in the photos-only room the newest photo isn't
  under the big camera button.
- `down-now.test.cjs` (Down now 🟢): My friends puts friends who are down first with the green "🟢 Down now · 45m
  left" line (requests never get one) and listens while open; the real toggle row and Home 🙋 button (on/off
  toasts, "Could not turn on/off Down now", one call for a double tap, the ghost-mode wording, the green ring and the
  time pill, the
  button waits for the app to finish opening, checks again when Home comes back on screen or you come back to the
  app, and tries again every 30 seconds while the server hasn't answered); nothing at all without the server part;
  the friend map gives a friend who is down a green ring and "🟢 Down · …", never shows a ghost friend, says "· 1
  down now", keeps its own locations channel exactly as before, and zooms so everyone stays above its bottom card
  (once more if Down now makes the card taller); the web map lists who is down; PersonRow's `status` and PageHeader's `right`.
  Added with the 28 Nov look-and-feel round: the toast says how to turn it off; the row and the Home 🙋 are switches
  for screen readers (the inner switch hidden), with labels that start with the words on screen; My friends says how
  many friends are down and has no row without friends; the map's row is plain, and the map's title pill and name tags
  use white words; the web map puts down friends first, counts them and says so to screen readers; PersonRow's label
  says the status and its line uses `colors.greenText` (darker in Light).
- `pull-up.test.cjs` (Pull up 📍): on the friend map a tap picks a friend (orange ring and ✓) instead of opening their
  profile, again takes them off, "See profile" with one picked, "Pull up (2)" opens the invite with both ticked and
  clears the picks, a 13th is stopped, the map doesn't move to a tapped bubble (`moveOnMarkerPress={false}`), and on
  a small phone the zoom leaves at least 160 points of map above a tall card; without the server part a tap opens
  the profile as before; the real map row (short names, "See profile" as its own tap target, "Tap again to leave
  them out"), buttons and Inbox card (one tap area that opens it, with the answer buttons outside it for screen readers,
  "1 hasn't answered"); the invite screen ticks the friends picked before (first, also ones hidden on the map,
  strangers dropped), quick picks fill the note but never over your words (and fade once you type), an empty note or place says
  so in red under the box and scrolls back up (a slur still says "Pull up not sent"), the Note counts from 80 and its
  Next key goes to Where, the time picker is one adjustable "Time" for screen readers with −/+ that repeat when held, Send sends the friends, note, place and "In 1 hour" (or no time for "Now"), the 15-minute picker and a
  time that passed, "Sent to 1 of 2 friends", a "no" keeps the same id for the next try, after a lost answer the
  form is locked (and a clear "no" unlocks it) so a retry sends the same pull up, picked chips use the theme's
  `onAccent` colour (also on the posting screen), 12 at most, no friends and no server part; a pull up's screen: the
  answer buttons and their messages, your answer filled in, names only of your friends with "+ 2 more", the sender's
  three lists, ⋯ → Call it off (asks first, then a message and back, and the pull up stays on screen meanwhile – no
  "over" flash), See profile / Report (through the pull up's own report) / Block, the shared report sheet using a
  feature's own report when given one, a gone one says it is over (or Try again with no signal); the Inbox's "Pull ups 📍"
  (invites you still owe first), its empty text, the Chat tab's number (after the app has finished opening), the
  Settings switch (only with the server part, and saves say whether the server has it), and the profile, friends
  list, web map and Chat menu ways in. Added with the 28 Nov review fixes (each fails without its fix): an Inbox card
  you answer keeps its place until you leave and come back (the next invite never slides under your finger); after a
  lost answer the alert says "Not sure it went through 📶" (never "not sent"), the form and friend rows are faded, −
  and + are switched off, and once the picked time has gone by Send still asks the server with the same id (a clear
  "no" unlocks it); a "Pick a time" made at 11:40 PM and sent at 12:02 AM is still that 1:00 AM (the chips say "Today"
  by then); the friends this phone already has show at once, and a failed load says "📶 Couldn't load your friends"
  with Try again (never "No friends yet") or keeps the list; the card's time line may take two lines. (28 Nov look and
  feel) The answers are outlined pills with no icon until one is picked; the Inbox card's title can take two lines;
  "📍 Pull up" on a profile and a "Pull up" row elsewhere; "5m ago" / "just now"; "+ 2 more" is read as "2 more people";
  the names note only when names are hidden.
- `plans.test.cjs` (Plans board 📋): without the server part there's no Home 📋, friends row, web map button, map 📋
  (its empty space stays) or Settings switch; the Home 📋 waits for the app to finish opening and for Home to be on
  screen, tries again every 30 seconds while the server hasn't answered and then loads every minute while Home stays
  on screen (not while it's off screen or the server has no Plans), has a ring and dot only for new friends'
  plans and opens the board; the board shows your plans then friends' (in order), the "What's the plan?" card (with 3
  up it says so and a tap explains), the empty texts and the footnote, listens while open, marks plans seen when it
  opens and when you leave, pulls down to load again, and shows a spinner, "Couldn't load plans" with Try again, or
  "Plans aren't here yet"; the real card (one tap area, the "I'm in" button outside it, who's in with up to 3 little
  pictures, "Your plan" with an accent border and no button), "🙌 I'm in" / "✓ You're in" with their messages,
  "Could not join the plan" / "Could not leave the plan" (also "Slow down – try again in a few minutes."), and one call
  for a double tap; the friends (and web map) row; a plan's screen: the
  plan, its time and when it disappears, names only of your friends with "+ 2 more", "Nobody's in yet", you as "You",
  ⋯ → Delete plan (asks first, then a message and back, and the plan stays on screen meanwhile – no "over" flash),
  See profile / Report (through the plan's own report) / Block, a gone one says it is over (or Try again with no
  signal); the post screen: the text box, ideas that never write over your words, "No time" picked, Post waits for
  words, posting with no time or "In 1 hour" (and says when it disappears), the 15-minute picker with too soon / too far
  in red, a slur or a "no" with the same id each try, a lost answer locks it so a retry posts the same plan (with
  "Pick a time" the day chips and −/+ buttons are locked and say so too), a picked time that became too soon after a
  lost answer still lets Post ask the server (and a clear "no" unlocks it), the screen draws again every 30 seconds
  by itself so its time words follow the clock, 3 up already, no server part; (28 Nov) the lost-answer alert says "Not
  sure it went through 📶" and the form is faded, a "Pick a time" made before midnight still posts that time after
  midnight, the card's time line may take two lines, and a plan's own screen looks the plan up by its id; (28 Nov look
  and feel) "🙌 I'm in" is the gradient and "✓ You're in" the outlined pill (big on the plan's screen), "⌛ Disappears
  when it starts", Delete plan under your own plan, **See other plans** on a plan that is over, the new empty lines,
  "Plans board 📋" titles, ideas that fade once you type, the growing plan box with its count, the locked form that
  ignores taps, one adjustable "Time" for screen readers, Today/Tomorrow buzz, and `IconButton`'s `repeat` (every 120
  ms while held, stops on letting go, when disabled and when it goes away); the friend map's 📋 (the same emoji as
  Home's), the web map and My friends; the Settings switch (only with the
  server part, and saves say whether the server has it); PageHeader's `left`. `down-now.test.cjs`: Home's header now
  has the 📋 on the left.
- `zoomable-image.test.cjs`: pinch-zoom on photos (posts, public chat, group chat). Fingers lifting a moment
  apart at the end of a pinch (looks like a double tap) no longer zoom out; a drag or pinch ending while the photo
  glides never leaves it at normal size but pushed off screen (the owner's screenshot, 21 Nov); a real double tap
  still zooms in on the tapped spot and back out. A photo with black bars (3:4 and 4:3 in a phone-shaped frame)
  can only be dragged to its own edges, never pulling the black bar onto the screen, and stays centred while the
  zoomed photo is still smaller than the screen; peeks ('cover') and photos not loaded yet use the frame's edges.
  The animations are stand-ins that keep their old value until the test finishes them, so gestures ending
  mid-animation are tested too.
- `drop-unlock.test.cjs`: Home and profile grids with the app's real drop rules. After posting your drop a
  friend's older drop and a public account's drop open (full photo, "🔓 All drops unlocked!"); when the next drop
  goes off, the new day's drops lock again on screen by themselves and older ones an hour later; Group Peek drops
  still wait.
- `home-pager.test.cjs`: phones still use the real native pager with the same settings; the web pager starts
  on the page asked for, reports swipes like the native one, and a swipe past Chat does not make the browser
  go back.
- `web-capture.test.cjs`: in a browser, Send to and Save in the editor say they need the phone app; on phones
  they work as before.
- `group-chat.test.cjs` (added to): group dare votes. Each proof's label follows the votes (waiting, legit,
  tie, cap, old proof), with the totals; Legit / Cap buttons for everyone except the poster (the dare's sender
  has them too), but not on proofs posted before you joined (those say "You joined after this was posted, so
  you can't vote on it" and "⏳ Waiting for votes"; if your join time can't be loaded the buttons show and the
  server decides), your own vote highlighted; tapping it again takes it back; a second tap while a vote is sent
  does nothing; a refused vote shows a toast (not an alert); the dare card counts only counting proofs and "Do
  it · post proof" comes back while none of yours counts; an old proof counts until someone votes and can be
  voted on; a live vote changes only the totals, without loading the chat again; old answers never win: an
  answer to your vote that arrives after a newer live update, a chat reload that set off before a live update
  or before your vote was answered, and an older "your votes" answer all leave the newer totals and your vote
  on screen (a failed "your votes" read too); a reply quote and the pinned banner say "📸 Dare proof"; a
  server without votes yet keeps the old rule. 📊 Polls (28 Nov review fixes, each fails without its fix): coming
  back to the app with the chat open loads it again (totals and a poll closed meanwhile); a live update for a poll
  checks your own vote on that poll once for a burst (so a vote moved on your other phone moves the ✓), and a refused
  vote checks it too. `outbox-banner.test.cjs`: a bubble that couldn't be sent shows its words in the normal text
  colour (they were the accent's colour on the card). `keyboard-safe.test.cjs`: the Pull up invite and New plan
  screens use `KeyboardSafeView`. (28 Nov look and feel) The message box's 📊 🚩 😊 are 30 points under 360 points wide
  (the test phone is 320) so "Message…" fits, and an empty group chat mentions polls once the server has them;
  `group-poll-card.test.cjs`: options read as "Pizza, 1 vote, your vote" with the tap in a hint, the busy option is
  marked busy, "Poll" / "Poll, closed" for the label, options never cut off, "· Tap again to undo", and a closed poll's
  grey border and label with a 🏆 on the winner(s); `poll-composer.test.cjs`: the new hint, and the keyboard flow
  (question → Option 1, Next down the options, Done on the last, the cursor in a new option).
- `chat-list.test.cjs` (added to): a vote (a message `UPDATE`) doesn't reload the Chat list; a new message
  does.
- ↩ Swipe right to reply (29 Nov): `swipe-to-reply.test.cjs` plays the finger by calling the gesture's own
  callbacks (onUpdate, onDeactivate, onFinalize). Only a drag to the right starts it (`activeOffsetX: 15`; left or
  up/down first gives up), letting go at 60 points or more replies once, a shorter one, one to the left, one the phone
  stopped or one that came back first never does; one light tick each time the finger passes 60; the message moves
  at most 80 points, never left, and springs back; the ↩ is hidden from screen readers, which get a "Reply" action
  on the bubble (`replyActionProps`) instead. `chat.test.cjs` and `group-chat.test.cjs` (added to), with the real
  component (the harness loads it like `PendingBubble`, with `gestureStandIn()`): a swipe on their message or yours
  shows "↩ Replying to …", puts the keyboard up (`createNodeMock` counts `focus()`), and the sent text carries the
  message's id; a short or left swipe does nothing; a screenshot notice, a chat with someone who isn't your friend
  any more and a group Guess Who can't be swiped; the bubble's "Reply" action works and the hold menu still has
  "↩ Reply". Review round: the ↩ turns pink (`colors.accent`) at the reply point and back when the finger goes back;
  a group poll's bubble has no "Reply" action (it isn't reachable) and the poll card puts it on its question instead
  (`group-chat.test.cjs`, `group-poll-card.test.cjs`).
- 🟢 See who's online (29 Nov): `tests/unit/online-client.test.mjs` runs the real `src/lib/online.ts` with a stand-in
  clock, timers and AppState: "Online now" under 3 minutes, then "Active 5m ago", "Active 3h ago" and "Active 1d
  ago" up to 47 hours, then nothing – every edge (2m59s, 3m, 59m59s, 1h, 23h59m59s, 24h, 46h59m59s, 47h, 48h, 3 days;
  never "2d"; a time a little ahead of the phone is "now"; 30 Nov); screen readers get whole words ("Active 5 minutes
  ago", "Active 1 hour ago", "Active 1 day ago", never "5m"); each time knows exactly when its words change (over 300
  ages: the same words up to a millisecond before, new words right then); the screen gets one timer for the next
  change, never sooner than 30 seconds (review fix: with 1, 5, 20 or 40 friends at most 20 redraws in 10 minutes, and
  every change shown at most 30¼ seconds late), at most an hour, none when nobody is shown or the screen isn't shown
  (`draw: false`), and for a one-on-one chat only that friend's words (`only`); a copy with no new answer for 10
  minutes isn't shown (no signal: "Active 9m ago" up to then, nothing after, back with the next answer); the App Store app's code
  (`git show 81b714a:src/lib/online.ts`, skipped if that commit isn't in the copy) shows nothing older than an hour
  from a 47-hour answer, so the server change can go first; a phone a day behind or 2 hours ahead still shows "3h"
  and "1d" right; the app's numbers and the server's (47 hours in the 2-day file and the tidy-up, 30 seconds, the
  arguments of the four functions) agree, and "Online now" lasts longer than a minute's "I'm here" + the server's 30 seconds + a
  minute's asking + 20 seconds; "two phones": the real file runs on a friend's phone and yours against a pretend
  server that skips saves under 30 seconds, second by second for 6 minutes, over 800 timings of opening the Chat list
  and pulling down Control Center – the friend never blinks to "Active Xm ago"; with your clock 3 minutes fast or 10
  minutes slow the words are still right, and "Online now" goes within a few minutes of the friend closing the app
  (`seconds_ago` from the server, counted from when the answer arrived; `seen_at` only for an older server);
  turning the switch back on says "I'm here" at once; a "not there" answer the last account got doesn't hold up the
  next login; "I'm here" goes out at once and every minute only while the app is open,
  stops in the background and after logging out, and waits 10 minutes after a "no such function" answer without
  logging anything; screens share one copy and one 60-second timer, which stops when the last screen goes and in the
  background; a late answer from before the switch went off (or from another account) can't bring dots back.
  `tests/frontend/online.test.cjs`: the dot (bottom-right, hidden from taps and screen readers); `PersonRow`'s `online`
  prop and its label; My friends puts the dot only on accepted friends who are online now and asks while it's
  open; the Chat list's dot, its "Online now" label and that it only asks while it's the page on screen with Home in
  front (pulling down asks at once), and is drawn again only while it's on screen; the Chat list's small grey dot +
  "5m" / "3h" / "1d" next to the name (30 Nov: not for online friends or group rows, the row says "Active 3 hours ago"
  to screen readers, the theme's grey, a small `textFaint` dot before it, the dot + "3h" one piece that never shrinks
  and that screen readers skip, one line, the name gives way first, the "3h", 🎂 and 📌 grow only a little with big
  text, the order name 🎂 3h 📌 bell; My friends never shows it); the chat header's "Online now" (green), "Active 5m
  ago" / "Active 3h ago" / "Active 1d ago" (grey, read out in whole words), asked and drawn again only for that
  friend, the streak on the same line as just "· 🔥 12" (its own Text that never shrinks, read out as "12 dare
  streak", in a row that wraps so big text moves it to the next line instead of cutting it; "🔥 12 dare streak"
  alone as before), "typing…" first, nothing when not friends; group chats untouched; Settings' switch (hidden before the server
  has it, its words, saving for this account, a failed save put back, two quick flicks); the (app) layout starts the
  one timer and no screen calls the server for it itself. Review round: the chat's top bar can get narrower (a long
  name or "Active 5m ago · 🔥 3 dare streak" ends in "…", never under •••); a Chat list row's label also says
  "Pinned" / "Muted"; the one-time card "🟢 New: friends can see when you're on Peekaboo" (Got it keeps it on and is
  remembered, Turn it off saves off, says so and is remembered, a failed save keeps the card, nothing when there's
  nothing to tell or the Chat page isn't on screen) and the birthday card waits while it's up. 30 Nov review fix: the
  card and the Settings line also say "how long ago you were on (up to 2 days)", and someone who tapped "Got it" on
  the first card sees it once more titled "🟢 New: friends can see how long ago you were on"
  (`tests/unit/online-notice.test.mjs`: the first card, the card again after the first one's "Got it" (old key
  `peekaboo-online-notice:`, new key `peekaboo-online-notice-2:`), nothing once the new one is seen – without asking
  the server – nothing with the switch off (and remembered) or before the server has it, each account its own). `compiler-hooks.test.mjs`: `useFriendsOnline` isn't
  memoised. `legal-docs.test.mjs`: the Privacy Policy (29 Nov) says what the migration does.
- 🎂 Friends' birthdays (29 Nov): `tests/unit/birthdays-client.test.mjs` runs the real `src/lib/birthdays.ts` with a
  stand-in clock, timers and AppState: the phone's own date as YYYY-MM-DD; the next day planned one second after
  midnight; `useLocalDay` draws again at midnight and when the app comes back, and stops when the screen goes; the
  arguments match the server functions; "no such function" (or the off switch) means "not there"; screens share one
  copy that's asked again only after 15 minutes (pulling down always asks, an ask on its way is shared); a new day
  forgets yesterday's 🎂 and drops a late answer for yesterday; another account never sees the first one's; before the
  server has it nothing is shown or logged for 10 minutes; a date the server refuses shows nothing quietly and no
  signal keeps what's on screen; the card's status is asked at most once a minute and never again once answered; a
  failed save throws and changes nothing; a check read before your answer was saved can't bring the card back,
  whichever comes back first (review round). `tests/frontend/birthdays.test.cjs`: the card (only with a saved birthday
  and no answer; Yes, No thanks and ✕ save for this account and hide it; a failed Yes comes back with "Could not
  save"; a double tap saves once); "Birthdays today" (one line per friend: picture, name and 🎂 and a short
  "🎉 Say hi" that says "Say happy birthday to …" to screen readers and opens `/chat/[id]` with `say: 'birthday'`, the
  picture opens the profile); the Chat page puts them above the chats, only
  for friends in the list, a 🎂 and "Birthday today" on their row, asks only while it's the page on screen with Home
  in front, pulling down asks at once; `PersonRow`'s `birthday` prop; My friends only on accepted friends; the chat
  header's 🎂 (friends only); "Happy birthday! 🎂" typed in the box and not sent, only once, only for `say: 'birthday'`;
  Settings' switch (hidden before the server has it, off by default, its words, saving, a failed save put back, the
  "Add your birthday first" line – and with no birthday the switch asks for one instead of saving – the Birthday
  row's words); screens never call the server themselves, group chats
  untouched. `compiler-hooks.test.mjs`: `useLocalDay`, `useFriendsBirthdays` and `useBirthdaySharing` aren't
  memoised (and would be without the line). `legal-docs.test.mjs`: the Privacy Policy says what the migration does and
  the old "never shown" promises are gone; the Terms 6.2 and the app's words say only the date is yours alone
  (review round), with `TERMS_VERSION` unchanged.
- Changed: `terms.test.cjs` (one pop-up only: a plain cover while checking, the Terms page only when agreeing
  is needed, "Couldn't check" after 15 seconds), `social-setup.test.cjs` (the Apple/Google setup check with
  Try again), `settings.test.cjs` (queued privacy saves, deletion after leaving Settings, switch rows not
  marked disabled), `navigation.test.cjs` (no screen until the saved login has loaded, so a start-up link is
  kept), `editor.test.cjs` (chat-dare proof when the dare is gone).
- Word filter on the name screens, with the app's real filter: `forms.test.cjs` (Edit profile) and
  `social-setup.test.cjs` (the Apple/Google setup screen). A display name that swears saves; a slur in the
  display name or bio (in any disguise) or swearing in the username is refused and nothing is saved. On Edit
  profile, a slur split across the username and the name is refused too (the app checks this; the database
  doesn't). Sign up has no form since 26 Nov 2026: `forms.test.cjs` checks it only shows the Apple/Google
  message (the server's own words) and leads to Log in.
- 🎭 Peekaboo+ face filters (9 Nov), on the camera side:
  - `mode-dial.test.cjs` (added to): the row is Dare, Guess Who, Googly, then the 7 Plus filters in the order of
    `src/lib/lensLooks.ts` (chat cameras get all of them); without Plus only the filter bubbles get the ⭐ and say
    "needs Peekaboo+"; a refused swipe or tap glides the row back; every filter has a VoiceOver hint and no
    caption.
  - `camera-plus-filters.test.cjs` (new): CameraPage with face tracking. Without Plus a filter is refused and opens
    Peekaboo+; with Plus it shows on the selfie camera with its ring colour, and switching filters keeps the same
    camera; Plus running out switches the filter off (the Peekaboo+ screen only if the camera is on screen);
    "not sure yet" lets it on and switches it off after the wait unless Plus is confirmed, and swapping filters
    (or off and on again) never starts the wait again – once it's used up a Plus filter is refused; chat cameras; the
    shutter photo comes from the face camera; holding the shutter records a plain video.
  - `harness.cjs`: `@/lib/lensLooks` is the real file, loaded with a `require` that throws (that file must stay
    free of imports); `usePlusAnswer` defaults to 'no'; `calls.clearedTimers` lists the timers a screen stopped.
- 🫥🗿😃👾 The 4 stretchy face filters (Tiny Face, Gigachin, Big Mouth, Pixel Panic; 10 Nov), on the camera side.
  They need the camera's own pixels, so they show only on the new download (`src/lib/frameAccess.ts`):
  - `harness.cjs`: `@/lib/frameAccess` is mocked as **not available** by default (like App Store build 10,
    TestFlight 7–9, old APKs and Expo Go), so every existing screen test still checks today's exact lists.
    `frameAccessMock(available, { broken })` is the stand-in for the new download; its `markFramesBroken()` makes
    the screens re-render like the real one.
  - `mode-dial.test.cjs` (added to): on the new download the row has 15 spots (the plain camera, Dare, Guess Who,
    Googly, then the 11 filters in the order of `lensLooks.ts`); no filter bubbles without face tracking; the 4 are
    gone when they broke before, and go away at once when they break while the row is on screen (home and chat
    rows); chat and group chat cameras get them; without Plus all 4 get the ⭐; they have VoiceOver hints and no
    caption.
  - `camera-plus-filters.test.cjs` (added to): on the new download the 4 are Peekaboo+ (refused and Peekaboo+ opens
    without Plus; with Plus each shows on the selfie camera with its own ring colour and the same face camera, and
    the shutter photo comes from it); on an older download they never switch on and never open Peekaboo+ (Plus
    yes, no or not sure); when they break while one is on, the camera goes back to plain with no Peekaboo+ screen
    and they stay off; chat cameras; holding the shutter records a plain video.
  - `plus-screen.test.cjs` (added to): the face filters line says "5 live face filters (Heart Eyes, Crybaby, Aura &
    more)" on older downloads (unchanged) and "9 live face filters (Big Mouth, Heart Eyes & more)" on the new one,
    and goes back to 5 if the stretchy filters broke on that phone (Soft Glow and Golden Hour are free, so they
    aren't counted).
  - `lens-overlay.test.cjs` (added to): a stretchy filter draws the camera picture under it, mirrored when the
    picture says so; and right after each frame everything made from the picture is let go of (newest first, the
    picture's shader last), also when the filter fails halfway and when one thing can't be let go of.
  - `frame-feed.test.cjs`: `SoftGlowCamera` with a pretend FrameFeed: a camera error long after the stretchy
    pictures switched on only switches them off until the app closes ('thisRun'), one just after is a 'strike', a
    camera error with another filter on changes nothing; flipping the camera with a stretchy filter on throws the
    old FrameFeed away and starts a new one for the other camera (`key`), while flipping with another filter on
    keeps the same FrameFeed and camera output (one camera set-up). And `FrameFeed` itself with a pretend camera and
    drawing thread: each picture says whether it is drawn mirrored, the camera's buffers go straight back, and
    going away lets go of every picture it kept or still had waiting. The camera-error and flip checks fail with
    the code before the review fixes.
- `settings.test.cjs` (added to): the version at the bottom of Settings is the download's own ("1.0.0 (10)" on
  App Store build 10 even after an update that says 1.1.0), the update's version in Expo Go or without the native
  part.
- Lives 🔴 (`20261226000000_livestreams.sql`, the `live-token` / `live-admin` Edge Functions and the live screens):
  - `livestreams.test.mjs` (database): who may go live and watch, comments, the stage rule, the job list, the
    minute check, reports and the limits. Since the third review also: reports from people the reported person
    removed or blocked are kept but never count towards the automatic stop; a repeat report (or one about
    yourself) is skipped and more than 20 per live get a friendly "no"; a deleted comment's words never go into a
    report (only into its private copy); 10 starts an hour; testers are never added by a name someone else could
    take; a friend coming on has its own pass allowance for "Getting the stage ready…"; `live_stage_allowlist`
    (who may see the person on stage); an ended live whose room was never closed is closed by the minute check.
  - `concurrency.mjs` (real PostgreSQL, qa_fixed only): people pressing Go live at the same moment can't pass the
    lives-at-once limit; a pass asked for while the host's Remove is being saved is refused; Remove and the
    minute audit never deadlock.
  - `tests/api/live-token.test.mjs`, `tests/api/live-admin.test.mjs`: the two Edge Functions with a pretend
    LiveKit (a co-host who isn't in the room when taken off is removed softly, so their saved ticket stops).
  - `tests/unit/live-*.test.mjs`, `tests/unit/lives-client.test.mjs` and `tests/frontend/live-*.test.cjs`: the
    guard, the state machine, the stage, hearts and the screens. With real waits between steps the host starts
    once and goes on air, and a viewer connects once (these fail with the code before the third review); Home
    during the 3·2·1 sends nothing until you're back; another screen on top clears "live now"; the camera is
    given back only after LiveKit's camera stopped; a restart waits for "I've left" to reach the server.
- 🌆 Main Character Mode (22 Nov):
  - `main-character.test.cjs`: the page says "needs the newest Peekaboo app on an iPhone" on Android, the website,
    without face tracking, on `production` and with no channel; the screen file is never loaded without face
    tracking; the Peekaboo+ gate.
  - `main-character-studio.test.cjs`: swiping (round and round), each character's own scene vs a picked one, 🌴,
    flip; swipes, 🌴 and flip do nothing while the poster is made and on the result; the camera stays on from the
    press until the result; the no-face toast (also when the photo bake says `NO_FACE`); capture → banner →
    result, an error → toast and back to live; hold for "videos are coming soon"; Share and Save get the clean
    poster; My story / Send open *Send to…*; the logo on the live and finished poster; while a live holds the
    camera no camera is drawn, and afterwards the face counts as gone until the new camera sees one; the last
    character is remembered (a 🌴 pick from last time only until the first swipe); with nothing remembered the
    first character stays when online art arrives in front of it; a storage read that doesn't answer in time
    writes nothing; VoiceOver's adjustable "Character" element; the close button's room above the finished
    poster (with the real SafeEdge); the hint for 3 visits; the FULL/LITE pill on `testing` only; the banner's
    words only from config.
  - `main-character-camera.test.cjs`: the scene is copied at the press (swiping meanwhile doesn't change the
    poster), the screen snapshot is used when it answers and the photo when it says nothing or is late, the
    pictures are held until done, `NO_FACE` ('no-face') without a face in the last second; a character and a
    scene with the same file name are both read and the scene's own picture is drawn behind.
  - `main-character-overlay.test.cjs`: each drawing is let go of two drawings later and the last two on close; the
    first (JS thread) drawing never uses the camera picture; the size comes from `viewSize`; the drawing count goes
    up; a failing frame pauses the camera part; the lite camera move never gets a broken number.
  - `camera-main-character.test.cjs` (the real ModeDial in CameraPage): parking on 🌆 gives the orange ring and the
    card with no page opening; the shutter (tap and hold), the card and the bubble open `/main-character` and take
    no photo or video; chat cameras never have 🌆; the Peekaboo+ variant.
  - Added to: `mode-dial.test.cjs` (🌆 after Googly only on iPhone + face tracking + `testing`; never in chat rows;
    settling never opens a page, a tap does, also a second tap), `frame-feed.test.cjs` (with the Main Character
    look: FrameFeed from the start, the camera set up once, starting without camera pictures after the wait, a camera
    error or failing pictures never strike or remember anything against the stretchy filters), `editor.test.cjs`
    (Keep: Keeps gets the clean picture, Photos gets it through `saveOut`; the Keeps viewer's Save to Photos) and
    `share.test.cjs` (`pick=friends` starts with My Story not ticked). `harness.cjs` loads the real
    `lib/mainCharacter/config.ts` and `lib/lensDiagnostics.ts` (no channel, so no 🌆) and a `lib/shareOut` stand-in.

## Real PostgreSQL and HTTP tests (Windows and Linux)

These extra scripts use the pinned portable PostgreSQL 16.15 dependency. They pick the right PostgreSQL
and PostgREST build for Windows or Linux. They create throw-away clusters, bind only to `127.0.0.1`, use
invented accounts and shut servers down in finally handlers. Allow local sockets/processes in your test
runner. Cluster files stay under `.qa/` for inspection.

```sh
npm run test:concurrency
npm run test:rest:setup
npm run test:rest
npm run test:preflight
```

The setup downloads PostgREST 16.5 from its official GitHub release and checks the pinned SHA-256 (one for
Windows, one for Linux) before unpacking it into `.qa/tools/postgrest/`. Internet access is needed for this
one setup step and for installing dependencies. The HTTP tests use real signed test JWTs, expired/forged
tokens, role changes and RLS over HTTP. They include 1,000 reads from 40 synthetic users at 32 concurrent
requests and 240 group writes from 24 authors at 24 concurrent requests. Check authorization and exact
counts as well as speed. Results go to `.qa/rest-after.json` (`.qa/rest-before.json` with `QA_ORIGINAL=1`).
The old "known medium" public-name moderation bypass is fixed (OPEN-01) and is now covered by passing
word-filter checks over HTTP (swearing refused in a username, saved in a display name; slurs refused in a
display name or bio, including fancy, invisible, look-alike and accented letters).

Newer HTTP checks: group dare votes through `/rpc/vote_group_proof` (a member and the dare's sender can vote;
the poster, an outsider, a different logged-in account and a visitor are refused; members read the totals
over REST, an outsider can't; only your own vote is readable; PATCHing the totals or POSTing a vote directly
changes nothing; the app's own `voteGroupProof` and `fetchMyProofVotes` through supabase-js; leaving the group
over REST takes your vote away and you can't vote any more); username search escaping (a hand-written pattern, and the app's own `searchUsers`
through supabase-js); the Community dares list loaded with the app's own `fetchIdeas`; a hidden dare idea
cannot be reported to learn who wrote it; app users cannot call the username-limit functions; the word
filter over HTTP (f.u.c.k, fancy letters, invisible and look-alike letters, accents, real names still save,
a huge comment refused quickly, a 1:1 chat dare not filtered). Down now 🟢: `/rpc/set_down_now` turns it on for
about an hour; a friend reads exactly one row with only `id, user_id, until`, a stranger reads `[]`, a visitor gets
401; a direct POST or PATCH is refused; another account's screen gets the "login has changed" message; off gives
null and the friend then reads `[]`; the friend map's `locations` query with its profile embed still works.
Pull up 📍: `/rpc/send_pull_up` invites two friends (a stranger in the list is left out) and the same id again
returns the same number; the app's own select with its three foreign-key hints gives an invited friend the pull up
with only their own row (never the other guest's id, as they aren't friends), the sender gets both rows with
profiles, a stranger reads `[]` and a visitor gets 401; direct POST, PATCH and DELETE on both tables are refused;
`/rpc/answer_pull_up` answers, and another account's screen gets the "login has changed" message; the app's
notification settings upsert saves `pull_ups: false`; `/rpc/report_pull_up` saves a report with the server's copy
of what was sent (someone not invited is refused); `/rpc/cancel_pull_up` removes it for everyone, and the report
keeps its copy.
Plans 📋: `/rpc/post_plan` posts a plan with a time (the note squeezed) and the same id again returns the same end
time with no second count; two friends tap in with `/rpc/join_plan`, and another account's screen gets the "login has
changed" message; the app's own select with its three foreign-key hints and `order=expires_at.asc` gives exactly the
app's keys, a friend only their own "I'm in" row (never the other joiner's id, as they aren't friends), the poster
both rows with profiles, a stranger `[]` and a visitor 401; direct POST, PATCH and DELETE on both tables are refused
and the count can't be forged; taking it back counts down; the notification settings upsert saves `plans: false`;
`/rpc/set_plans_push_ok` answers 204 and marks the phone; the app's own loading (`fetchPlans` and `findPlan` in
`src/lib/plans.ts`, through supabase-js: friends' plans, your own, and a plan by its id) gives the friend and the poster
the plan once and a stranger nothing; `/rpc/report_plan` saves the server's copy (a stranger gets
"This plan is over or was deleted."); `/rpc/delete_plan` removes it for everyone, and the report keeps its copy.
See who's online 🟢 over HTTP: `/rpc/i_am_here` saves the time, a friend gets it from `/rpc/friends_online` (just
`friend_id`, `seen_at` and `seconds_ago`) and a stranger gets nothing; visitors get 401 on all four functions; `last_seen` and
`online_settings` can't be reached through the API at all; another account's screen can't change the switch; off
hides it both ways and deletes the time; then the same through the app's own `src/lib/online.ts` with supabase-js.
On 29 Nov: 77 passed, 0 failed. 30 Nov: times 3 hours and 46 hours old come with the right `seconds_ago` and the app
says "Active 3h ago" / "Active 1d ago"; 47 hours and a second old doesn't come (78 passed, 0 failed).
Friends' birthdays 🎂 over HTTP: off until the person turns it on; another account's screen can't turn it on; then a
friend gets just `[{friend_id}]` from `/rpc/friends_birthdays_today` and a stranger nothing; a date 5 days away gets
400 with code 22023; visitors get 401 on all three functions; `birthday_sharing` can't be reached through the API and
the friend still can't read `age_checks`; then the same through the app's own `src/lib/birthdays.ts` with supabase-js
(a far-off date shows nothing, quietly). On 29 Nov: 78 passed, 0 failed.

Newer concurrency scenarios: ten people voting on one proof at once while changing and taking back votes, and
the voter whose account is deleted at that moment voting too (the totals equal the votes table, no deadlock,
one "cap" and one "legit" push); six people leaving the group while they and others vote (no vote from
someone who left stays, the totals stay exact); a voter deleting their account while the poster deletes the
proof, the dare's sender deletes the dare, the poster or another voter deletes their account, the group's
maker removes the voter or deletes the group (each pair takes turns, never a deadlock, with a pause widening
the gap); report and delete races (evidence kept quietly, dismissal releases it, a
report that loses the race keeps nothing), parallel username logins (correct ones never use up the
wrong-password allowance; wrong ones stop at 8 per name and address and 40 per name), a 25,000-peek account
deletion and other heavy deletes racing posts, reports, file deletes and uploads, and a daily cleanup that
stays fast with 20,000 old peeks.
Pull up 📍 concurrency: 12 invited friends answering twice at the same moment keep the totals exact and the sender
hears "is coming" once; 15 parallel sends by one person stop at exactly 10; a send held open while an unfriend or block
runs (the unfriend waits, then takes the friend off) and an unfriend or block held open while a send runs (the send
waits, then leaves that friend out) never leave an invite between non-friends, and the total matches (both fail before
the 28 Nov fix); 4 reports of the same pull up at the same moment save one; 12 rounds of answers on two crossing
pull ups racing an unfriend, a block, a guest's account deletion and, in turn, the sender calling it off, the
sender deleting their account while answering another pull up, a guest deleting theirs while calling off their
own, or the hourly tidy-up – never a deadlock, and the totals always equal the answers. (A block at the very moment
the blocked account is deleted is refused by the blocks table's own link to the account; that is older than Pull up.)
Plans 📋 concurrency: 12 friends tapping "I'm in" (then half taking it back) at the same moment keep the count exact and
the poster hears "is in" once; 12 parallel posts by one person stop at exactly 3 up at once (3 counted); "I'm in" held
open while an unfriend or block runs (the unfriend waits, then takes it off) and an unfriend or block held open while
"I'm in" runs (it waits, then says the plan is over) never leave an "I'm in" between non-friends; 12 rounds of
joins on two crossing plans (with Pull up rows too) racing an unfriend, a block, a joiner deleting their account
while tapping from a second phone and, in turn, the poster deleting the plan, the poster deleting their account while
joining another plan, the other poster deleting theirs while deleting their own plan, or the hourly tidy-up – never a
deadlock, the count always equals the "I'm in" rows, and the deleted account's private "is in" lines are gone.

Group chat polls 📊 concurrency (3 cases): 11 people voting, moving and taking back votes at the same moment keep
the totals exact; one person making 8 polls at once stops at exactly 5 in 10 minutes; 12 rounds of votes, new polls
and closing on two crossing polls (with a group dare proof too) racing people leaving, being taken out, deleting
their account while voting from a second phone, and, in turn, the maker closing the poll and deleting the group, the
maker deleting their account, a poster deleting their poll and then their account, or the group being deleted while
someone makes a poll – never a deadlock, the totals of open polls always equal the votes, and no deleted account
still has a vote (people who left keep theirs). On 28 Nov: qa_fixed 53 passed, 0 failed; after the review fixes the
same day (two new Pull up checks) qa_fixed 55 passed, 0 failed. The lock-table check "A
keeper waits for a big delete of the same file…" used 399 of its 400 entries after polls (the poll tables add about
16 to deleting an account).

See who's online 🟢 concurrency (29 Nov): 8 rounds of "I'm here" twice and the switch going off at the same moment
(saving the time slowed down on purpose) never leave a time behind with the switch off – this fails without the
per-person lock – and 12 "I'm here"s at once keep one row. Its two tables (each with only its key) made the
lock-table check above use 403 entries, so its budget is now 420 (the reason is in the test: PostgreSQL's shared lock
table has room for 64 × max_connections entries). It sits before the poll checks on purpose: as the very last check
it once left a closing connection that the server's shutdown then cut, which crashed the script after every check
had passed. On 29 Nov (twice): qa_fixed 56 passed, 0 failed.

Friends' birthdays 🎂 (29 Nov) adds no concurrency check of its own (one upsert per person, nothing to race), but its
one table (only its key) makes the lock-table check above use 405 of its 420 entries. On 29 Nov: qa_fixed 56 passed,
0 failed.

### On Linux: run as a normal user

The portable PostgreSQL refuses to run as `root`. On Linux, run the real-PostgreSQL scripts
(`test:concurrency`, `test:rest`, `test:preflight`) as an ordinary user, and let that user write to the
project's `.qa/` folder first (once, as root: `mkdir -p .qa && chown -R <user> .qa`; `.qa/` is not in Git,
so a fresh copy does not have it yet). For example:

```sh
su <user> -s /bin/bash -c 'cd <project folder> && PATH=<node folder>/bin:$PATH npm run test:rest'
```

On the Claude cloud machine that is
`su claude -s /bin/bash -c 'cd /home/user/Question- && PATH=/opt/node22/bin:$PATH node tests/integration/postgrest.mjs'`.

With `QA_ORIGINAL=1` the loaders read the old code with `git show`. Git refuses a repository that belongs to
another user, so mark the project folder as safe for that one command:

```sh
su <user> -s /bin/bash -c 'cd <project folder> && PATH=<node folder>/bin:$PATH GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0=<project folder> QA_ORIGINAL=1 npm run test:rest'
```

On the Claude cloud machine that is
`su claude -s /bin/bash -c 'cd /home/user/Question- && PATH=/opt/node22/bin:$PATH GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0=/home/user/Question- QA_ORIGINAL=1 node tests/integration/postgrest.mjs'`.

### Larger stress pass

On Windows PowerShell:

```powershell
$env:QA_STRESS='1'
npm run test:rest
Remove-Item Env:QA_STRESS
```

On Linux: `QA_STRESS=1 npm run test:rest` (as a normal user, see above).

This mode uses 100 invented accounts, 10,000 reads at 128 concurrent requests and 2,400 group writes at 64
concurrent requests. Both modes run the same checks; the request count is load volume, not more test cases.

Storage metadata is exposed only in this local fixture to exercise ownership and deleted-user RLS through
HTTP. The real Storage HTTP/S3 service, GoTrue signup, hosted gateway and realtime server are not running.
This suite cannot certify their configuration, physical byte deletion, push delivery or distributed load.

## Release rehearsal (real PostgreSQL, not part of `npm test`)

`npm run test:preflight` runs `tests/database/preflight-rehearsal.mjs` (on Linux as a normal user, see above).
It rehearses the release on a throw-away local PostgreSQL 16 server:

1. It builds the database as the live app has it now (every migration before `20261213102659`) with invented
   people, and saves the kinds of old rows the live app allowed: a forfeit paid twice, broken chat messages,
   a keep pointing at someone else's photo, reports, bad words in public text (and the same words in private
   chat). A display name that only swears must NOT be listed (only usernames block swearing).
2. It runs `tests/database/deployment-preflight.sql` (read from disk each time, one query at a time, each
   read-only) and checks that every query lists exactly those rows.
3. It applies the new migrations one file at a time, each in its own transaction. The hardening migration
   must stop cleanly while a forfeit is paid twice; the rehearsal then fixes that by hand and applies the rest.
   After `20261216000000_group_dare_votes` it checks that the two old proofs (including a broken one) are
   marked as old proofs with no votes and as already having had their "legit" push, that nothing else was
   marked, and that the broken one can be voted on (and is no longer an old proof after that).
4. It checks the old rows still work, then runs the preflight again on the finished database (twice) and on a
   brand-new empty one.

The rehearsal fails if `deployment-preflight.sql` loses a query for any problem it seeds, or gains a
`[HARD BLOCKER]` query it does not know. An unknown `[INFO]` query only has to run, and is shown as a NOTE.
A migration newer than the ones the rehearsal knows is also shown as a NOTE: it is applied, but nothing extra
is checked for it.
When you add a new kind of query, teach the rehearsal what it should list (`kindOf`/`keysOf` and the expected
sets in the script).

Output: PASS / FAIL / NOTE lines and "N passed; M failed". The exit code is 1 on any FAIL. NOTE lines are
information, not failures. Options:

- `QA_NATIVE_ROOT=<folder>`: where the throw-away cluster goes (default `.qa/`).
- `QA_KEEP_CLUSTER=1`: keep the cluster folder afterwards (it is deleted by default).
- `QA_PREFLIGHT_SQL=<path>`: run against another copy of the preflight file (for example to check that a
  wrong query is caught).

Limits: the Supabase auth, storage, vault and cron schemas are local stand-ins, as in the other database
tests. Old rows are saved through the old app rules where the app had a way in (as the user); hit ups and
the dare nomination are inserted directly. It applies files by name, like the other tests, so it does not
prove what the Supabase CLI does (see the duplicate migration version note in `docs/HANDOFF.md`).

## Browser tests

```sh
npm run test:browser:build
npm run test:browser
```

Playwright needs Chrome or Chromium. It uses, in this order: the path in `QA_CHROME_PATH`, Chrome at the
normal Windows path, or the Chromium preinstalled at `/opt/pw-browsers/chromium` (on the Claude cloud
machine it is already there). Otherwise install Playwright's own with `npx playwright install chromium`.
The build ignores `.env` and substitutes `qa-backend.invalid` and a fake key. Playwright blocks all
off-machine requests except that fake host, which it intercepts. It uses temporary browser profiles, never
the user's logged-in browser. Results go to `.qa/browser-results.json`.

The suite has 72 checks: 24 on each of three screen sizes (320px and 412px phones, and desktop). All are
expected to pass and none is skipped. The website is checked in light and dark mode, including all legal
pages, links, image loading, overflow and a real 404. Logged-out app forms cover empty/hostile inputs,
taken/free names, bad login, timeout/retry, back, refresh and protected links. Signed-in checks (against the
fake backend) cover the Settings privacy switch after a failed save, the home page and its Chat / Camera /
Home tabs, the editor's "please use the phone app" message, and a link to `/settings` opening that page
instead of home.

The signed-in web app no longer crashes in the pager (OPEN-02 is fixed). Phones use the native pager
(`src/components/home/HomePager.tsx`); the browser uses a small web version (`HomePager.web.tsx`). On the web
a tap at the very end of a page slide can be dropped, so the signed-in checks wait until the pages have
stopped moving before they tap. This web-only quirk does not affect phones.

## Reproducing the original failures

Frontend, API and library loaders support `QA_ORIGINAL=1` in a clone that contains the audited commit; they
read the old source with `git show`, without changing the working tree (as another user on Linux, see the
`safe.directory` note above). Database fixtures accept `includeFixes:false`. It leaves out every migration
whose file name sorts at or after `20261213102659_qa_round2_security_hardening.sql` (`FIRST_FIX_MIGRATION` in
`tests/database/local-db.mjs`): the hardening migration and every later fix migration, including new ones.
The concurrency script always runs both the original and the fixed database; only a failure in the fixed one
fails the run. For HTTP, `QA_ORIGINAL=1` leaves out the same migrations and loads the old app code.
Original failures are intentional evidence, not a green baseline. A source ZIP without Git history can run
the fixed tests but not the original-source loaders.

## Limits and release checks

See `docs/QA_API_ROUND2.md`, `docs/QA_FRONTEND_FINDINGS.md`, `tests/database/findings.txt` and
`docs/QA_REPORT.txt` (its INTEGRATION UPDATE says what happened to each open item) for severity,
reproduction, fixes and evidence. 41/41 public tables have RLS (counted again on 5 Nov, with the Peekaboo+ and
group dare vote tables); this flag alone does not prove every possible
policy combination.

Before the release, run `deployment-preflight.sql` read-only on a copy, one query at a time; the full release
order is in `docs/HANDOFF.md`. The unique forfeit index deliberately refuses old duplicate forfeit payments:
that query is a `[HARD BLOCKER]` to sort out by hand. Old malformed chat messages are kept and keep working.
Since `20261213210000` the message rules are triggers that check new rows and changes to the checked fields,
so there is nothing to "validate later". The local database has no owner account: on a fresh database nobody
gets report alerts until the owner adds themselves by hand (see `README.md`).

Real Apple/Google login and token revocation, device camera/audio/codecs/maps, push, screenshots/gestures,
Storage bytes and hosted realtime/cron still require a disposable integrated test environment and physical
devices. No production data was read or changed, no real message was sent, and nothing was deployed.

## Latest results

Final local run on 2026-11-04, Linux, on the branch with every fix in place. Everything ran on this
machine with invented users: PGlite, a local PostgreSQL 16 and a local PostgREST 16.5. Nothing was
pointed at the hosted project.

| What | Command | Result |
| --- | --- | --- |
| Frontend + database (PGlite) | `npm test` (node part) | 335 passed, 0 failed, 0 skipped |
| API, units, Edge Functions (Vitest) | `npm test` (vitest part) | 25 files, 317 passed, 0 failed |
| Type check | `npm run typecheck` | no errors |
| Lint | `npm run lint` | no errors |
| Expo package versions | `npx expo install --check` | "Dependencies are up to date" |
| Real PostgreSQL concurrency | `npm run test:concurrency` (as a normal user) | qa_fixed 30 passed, 0 failed |
| Real HTTP + signed logins | `npm run test:rest` (as a normal user) | 66 passed, 0 failed |
| Real HTTP stress | `QA_STRESS=1 npm run test:rest` | 66 passed, 0 failed; 2,400 writes (64 at once) in 3.0 s, 10,000 reads (128 at once) in 6.2 s, 95% of reads answered within 125 ms |
| Release rehearsal | `npm run test:preflight` (as a normal user) | 154 passed, 0 failed, 1 NOTE (not a failure: the newest migration, 20261214100000, is applied, but the rehearsal has no extra checks of its own for it; tests/database/final-db.test.mjs covers it) |
| Browser (3 screen sizes) | `node tests/browser/build.mjs && npx playwright test`, run 4 times | 72 passed each run, 0 failed, 0 flaky, 0 skipped |
| Security advisories | `npm audit` / `npm audit --omit=dev` | 4 moderate, all in the lint tools (eslint-config-expo -> eslint-plugin-import / eslint-plugin-react -> minimatch); 0 in the app itself |

Re-run on 2026-11-05, after the owner allowed swearing in display names (only @usernames block it now) and
after two reviews of that change (the split-slur check on Sign up / Edit profile, the sign-up server's message
for a slur in a display name, and direct checks of the username's real-name rule):
`npm test` node part 346 passed, 0 failed, and the Vitest part 25 files, 329 passed. (The clock-dependent
"Scheduled drop reminder" test in `round2.test.mjs` used to fail at times of day when no time zone is at its
drop minute, for example 05:17 UTC. It now picks the drop time itself in that case and undoes it afterwards; it
passed at 12 different times spread over the day.)
Type check and lint: no errors. `npm run test:rest`: 66 passed, 0 failed. `QA_ORIGINAL=1` (run with the
`safe.directory` settings above, so the old app code really loads): 48 passed, 14 failed, and every one of
the 14 is the old code failing a check, none a git setup error. `npm run test:preflight`: 155 passed,
0 failed, 1 NOTE. Browser: 72 passed (one run). The concurrency and HTTP stress runs were not repeated.

Re-run on 2026-11-05, after group dare votes (Legit 🔥 / Cap 🧢, `20261216000000_group_dare_votes.sql`) and the
fixes from its two reviews (votes leave with the voter, account deletion takes the proofs in a fixed order,
old proofs follow the normal rule after the first vote and get no "legit" push, old totals never come back on
screen): `npm test` node part 385 passed, 0 failed, 0 skipped (20 database checks in
`group-dare-votes.test.mjs`, 18 new screen checks in `group-chat.test.cjs`, 1 in `chat-list.test.cjs`), and
the Vitest part 26 files, 337 passed (7 new in `tests/unit/group-chat.test.mjs`, 1 in
`group-proof-parity.test.mjs`). Type check and lint: no errors. `npm run test:rest`: 67 passed, 0 failed.
`npm run test:preflight`: 159 passed, 0 failed, 1 NOTE (20261214100000 and 20261215000000 have no extra checks
of their own there). `npm run test:concurrency`: qa_fixed 33 passed, 0 failed (qa_original 16 failed, as
expected). Browser: 72 passed (one run). Each new check was also run without the new code (the migration
moved away or one of its parts taken out, the old screen put back, or one line of the fix undone) and failed
there; on real PostgreSQL, taking out the account-deletion lock makes "the poster deletes the proof" deadlock,
and taking out the leave trigger or the vote's hold on your place in the group leaves votes behind. The HTTP
stress run and `QA_ORIGINAL=1` were not repeated.

Re-run on 2026-11-05, after the owner's rule "only people who were in the group when the proof was posted can
vote" (the vote checks the member's join time; app users lost the table rights to add or change member rows;
the chat hides the buttons on older proofs; and if the Peekaboo+ dare streak from `20261218000000_plus_extras`
is already in the database, this file keeps it), and the fixes from its review (the chat reads your join time
again on every reload and after a refused vote, so being removed and added back while the chat is open
takes the buttons away too): `npm test` node part 393 passed, 0 failed (22 checks in
`group-dare-votes.test.mjs`, 6 new screen checks in `group-chat.test.cjs`), the Vitest part 26 files, 339
passed (2 new in `tests/unit/group-chat.test.mjs`). Type check and lint: no errors. `npm run test:rest`: 67
passed, 0 failed (the vote check now also covers someone added late and a forged join time).
`npm run test:preflight`: 159 passed, 0 failed, 1 NOTE. `npm run test:concurrency`: qa_fixed 33 passed,
0 failed (qa_original 15 or 16 failed, as expected: the old daily-dare vote race doesn't show up every run).
One concurrency run made while three review helpers were running tests on the same machine timed out once
on "Deleting an account with 25,000 peeks" (15-second limit); on a quiet machine it takes about 4.7 seconds
and passed in both other runs. The two changed database checks, the Peekaboo+ streak
check and the three new "join time read again" screen checks were also run without the new code and failed
there. Once, by hand: the other
session's real `20261215`, `20261217` and `20261218` files applied before `20261216` keep their streak, and a
group proof the group says is legit still counts in it. Browser, the HTTP stress run and `QA_ORIGINAL=1` were not
repeated (they don't reach the group chat).

Re-run on 2026-11-09, after the five Peekaboo+ face filters (👀 Peekaboo Eyes, 🧠 Brain Buffering, 😭 Crybaby,
⚡ Aura Overload, 😘 Heart Eyes) and the review fix to their Plus check (while Plus is still "not sure", the wait
is counted once from the first filter, so swapping filters can't keep one on for ever): `npm test` node part 665
passed, 0 failed, 0 skipped (frontend 356, database 309), and the Vitest part 45 files, 665 passed. Type check and
lint: no errors. As the owner asked, nobody has looked at the new filters drawn in a picture or on a phone yet
(TESTING Step 67); the REST, rehearsal, concurrency and browser runs were not repeated (no database or server
change).

Re-run on 2026-11-10, after the 4 stretchy Peekaboo+ face filters (🫥 Tiny Face, 🗿 Gigachin, 😃 Big Mouth,
👾 Pixel Panic; new native package `react-native-vision-camera-worklets` 5.2.4, version 1.1.0) and the review fixes
(see-through warps for two faces, letting go of camera-picture objects after every frame, camera errors only hiding
the filters until the app closes unless they come just after switching on, a new FrameFeed per camera, the type
check on the camera's zoom and exposure, and the download's own version in Settings): `npm test` node part 694
passed, 0 failed, 0 skipped (frontend 385, database 309), and the Vitest part 50 files, 721 passed. Type check,
lint and `npx expo install --check`: no problems. The new checks for the review fixes were also run against the
code before the fixes and failed there (two-face shaders, trash list on a failing frame, camera errors, camera
flip). Nobody has seen the 4 on a phone yet (TESTING Step 68 needs the new build); the REST, rehearsal,
concurrency and browser runs were not repeated (no database or server change).

Re-run on 2026-11-22, with Main Character Mode 🌆 Phase 1 in the checkout (the new files are
listed above under 🌆): `npm test` node part 1043 passed, 0 failed, 0 skipped (frontend 637, database 406), and
the Vitest part 79 files, 1191 passed. Type check and lint: no errors. The web export (`node tests/browser/build.mjs`)
passes and the `main-character` page bundles with no character art in it. Browser (`npx playwright test`): 69
passed, 12 failed – the same 12 fail on a clean copy of the last commit, so they are older than this work: the
"bottom tabs" check still expects the app to open on the camera (it opens on Home since 7 Nov) and the website's
index and 404 checks predate the new landing page (13 Nov); they need updating. `npx expo install --check` lists
newer patch versions published since the versions were pinned; no package file changed in this work. The REST,
rehearsal and concurrency runs were not repeated (the only database change is the new bucket, covered by
`tests/database/main-character.test.mjs`).

Re-run on 2026-11-22, after the Main Character review fixes (online art already 1080 × 1920 used as it is; the
photo bake's "no face" now gives the "look at the camera" message; scenes have their own keys; the folder is
listed again after each app start; a 🌴 pick from last time only until the first swipe; the first character stays
when online art arrives; a slow phone storage is never written over; the face counts as gone after a live hands
the camera back; VoiceOver can change the character; room for ✕ on the finished poster; the wordmark drawn in
Display P3 on iPhones): `npm test` node part 1050 passed, 0 failed, 0 skipped, and the Vitest part 79 files, 1201
passed. Type check and lint: no errors. The web export (`node tests/browser/build.mjs`) passes. The new checks in
`main-character-library`, `main-character-paint` and `main-character-studio` were also run against the code before
the fixes and failed there. Browser, REST, rehearsal and concurrency runs were not repeated (no database or website
change).

Re-run on 2026-11-22, after invites became just your username + the App Store link (no TestFlight, APK or
website link; `tests/frontend/invite.test.cjs` checks every phone and channel, the link last and alone, no server
call, a second tap and a failing share sheet; `tests/frontend/invite-screens.test.cjs` checked the Invite friends
screen – since 28 Nov that page is gone, and the file checks that no screen opens it and every button shares straight
away):
`npm test` node part 1042 passed, 0 failed, 0 skipped, and the Vitest part 79 files, 1201 passed. Type check and
lint: no errors. `node scripts/build-website.mjs` leaves `website/` unchanged.

Re-run on 2026-11-26, after username sign-up was switched off (the `username-auth` function answers every sign-up
with 410 and the Apple/Google message and makes nothing; the Sign up screen is that message with a Log in button;
the password rules went with the old form): `npm test` node part 1134 passed, 0 failed, 0 skipped (was 1141: the
sign-up form checks in `forms.test.cjs` were replaced by 2 screen checks), and the Vitest part 93 files, 1454
passed (was 1480: the sign-up checks in `edge-security.test.mjs` and `username-auth-limits.test.mjs` were replaced
by "sign-up makes nothing" checks, and the password-rule checks in `library-security.test.mjs` went with the file).
Every sign-in check is unchanged and passes. The new checks were also run against the old function and screen and
failed there. Type check and lint: no errors. Browser, REST, rehearsal and concurrency runs were not repeated (no
database change; `tests/browser/auth.spec.ts`'s sign-up check was rewritten for the new screen but not run here).

The concurrency, stress and rehearsal runs, and 3 of the 4 browser runs, were made just before the last
small fix (the Community dares list leaves out ideas from people who blocked you). `npm test`, type check,
lint, the HTTP check and one browser run were repeated after it.

Old code for comparison: the concurrency script always also builds the old database (every migration
before 20261213102659), and all 16 of its qa_original scenarios fail. `QA_ORIGINAL=1 npm run test:rest`
(the live a9e5ddf app code with that old database) gives 48 passed and 14 failed. Those failures are the
problems this round fixes, so they are expected.

The 4 lint-tool advisories have no fix that works with the eslint-config-expo version this Expo SDK
expects; they never ship in the app.

Not tested here: real phones, real Apple/Google sign-in, the hosted Supabase project (its Storage,
its PostgREST version, its cf-connecting-ip header) and push delivery. See docs/TESTING.md Step 62.
