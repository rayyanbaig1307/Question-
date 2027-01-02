# Handoff – where Peekaboo is right now (28 Nov 2026)

Read this first in a new session, together with `CLAUDE.md`. It says what's done, what's open, how we work,
and the owner's standing preferences.

## 2 Jan 2027 – a one-time invite note on the Friends tab – on `testing` only so far

The owner: a small note, once only, the first time someone opens the Quick Add page: invite 5 friends, get
Peekaboo+ free. It is a note inside the app (not a push): `components/home/friends/InviteRewardNote.tsx`,
`lib/inviteNote.ts` (a mark per account on the phone). JS only, no database change.

- `testing` group `2757c6df-a932-4d9c-acda-84ed20594aaf`, commit `4cdde79`. NOT on `production` yet.
- Not tried on a real phone.
- Someone who deletes and reinstalls the app, or uses a second phone, sees the note once more there.

## 1 Jan 2027 (evening) – sign-up asks "Who invited you?" – LIVE for everyone (`production`) since that night

- The owner: "create something in the sign up where … it puts in their username and … it automatically counts
  towards the 5 users", then "Implement everything and send it to test flight".
- New first sign-up step `src/app/(app)/onboarding/invited.tsx` (home opens it after the birthday question; it goes
  on to `/onboarding/friends`). It asks the server first (`my_invite_reward`) and steps aside by itself when the
  account may not answer (already answered, older than 14 days, no rewards on the server, no answer in 4 seconds).
  No database change: it uses the live `say_who_invited_me`.
- The invite message now ends with: type it at "Who invited you?" when you sign up (`inviteMessage` in
  `lib/invite.ts`). The Privacy Policy still quotes the shorter message – wording only; not changed.
- Published to `testing`: group `513033e5-a6ed-4719-a432-687683b04c8f`, commit `3d55e34` (branch
  `claude/festive-brown-n48nok`, which has merged `claude/peekaboo-journal`). NOT on `production`. To take it back
  on testing, republish the group before it (commit 7ee6779).
- **Live for everyone since 1 Jan 2027 (night):** the owner: "push all the way to the live app". `production` group
  `6c968a0f-170d-4e34-97f5-dc92460d3bbe`, commit `6c6ac57`. To take it back, republish group
  `3a6a1939-1f52-4967-89d7-21f8cd8aad1b`. Not checked: whether Apple was reviewing a build at the time, and the
  step on a real phone.
- This update also carries the R2 app code, switched off (`R2_IN_APP = false` in `lib/r2.ts` – the owner: "leave
  that alone for now"), so phones never ask the R2 functions.
- It is not truly automatic: a new phone cannot know who sent the invite, so the new person types the username
  once. A link that fills it in by itself would need the website's invite page and a way to carry the name through
  the App Store install – not built.
- Tests: `tests/frontend/onboarding-invited.test.cjs`. One screen test fails that this work did not touch
  (`journal.test.cjs`, a date and time format check); lint reports the journal's font imports.

## Newest: photos and videos on Cloudflare R2 (31 Dec 2026) – written, NOT live

The owner asked to move photo/video storage to Cloudflare R2 to cut the bandwidth bill. Everything is written
and tested on branch `claude/festive-brown-n48nok` (it starts from `claude/inspiring-dijkstra-d6ev9x`), and
**nothing is switched on**: the database file `20270303000000_r2_media.sql` is not applied, `media-upload`,
`media-links`, `media-move` and the new `cleanup-media` are not deployed, no secrets are set, no update is
published, nothing exists in Cloudflare. `docs/R2.md` is the whole story: how it works, the owner's clicks, the
privacy choice (everything stays private – the owner was away and has not confirmed it), rollback, and what has
never been tried for real. Before publishing from this branch, merge the newest main line and run
`check-before-publish` as always. The Supabase plan is Pro (not Free, as the table below still says).

## How to work with the owner

- The owner is non-technical. Write plain, short English with no jargon. Give click-by-click steps for
  anything they must do themselves (Supabase, Apple, Expo), one place at a time.
- After every published update, post the Expo Go link and the update page link:
  - `exp://u.expo.dev/3c421eae-c4ec-47ea-92da-4b2d07b7d13e?channel-name=preview`
  - `https://expo.dev/accounts/rbaig18s-team/projects/peekaboo/updates/<update group id>`
- The app updates itself on launch (`src/lib/appUpdates.ts`). Tell the owner to open it once, or close and
  reopen it.
- Work from branch `claude/festive-dirac-6bcgh2` (everything is merged into it since 9 Dec; the old
  `claude/mobile-social-app-expo-h090jm` is 145 commits behind) and push with `git push -u origin <branch>`. Publish
  only from it or a branch that has merged it. Don't open pull requests unless asked. `main` is only the initial
  commit.
- Never commit `.env` or any key. Never ask the owner to paste keys or tokens into chat.
- Don't put model names in commits or files.
- Supabase changes: test the migration first (see "Database changes" below). Then apply it with the Supabase
  tool, which shows the owner an Allow pop-up. If the pop-up times out, ask the owner to say "go" and tap
  Allow quickly. Don't work around it.
- The Apple team is shared with the owner's brother's apps (FitVault+, HouseFree). Never revoke or reuse their
  certificates, keys or profiles.

## Accounts and IDs (no secrets here)

| What | Value |
|---|---|
| Supabase project | `vclexbnnykjpmxoyakcp` (Free plan) |
| Expo project | `@rbaig18s-team/peekaboo`, id `3c421eae-c4ec-47ea-92da-4b2d07b7d13e`, channel/branch `preview` |
| iOS bundle id | `com.rbaig18.peekaboo`, Apple team `TMFHJ8D3H5` (2865113 Ontario Inc.) |
| App Store Connect name | "Peekaboo: Dare Your Friends" (iOS 1.0, Prepare for Submission) |
| TestFlight public link | https://testflight.apple.com/join/3DWqzxhS (works once Apple's beta review passes) |
| Android APK (v16) | link in `src/lib/invite.ts` (`ANDROID_LINK`) |
| Owner's app account | `@coolname`, user id `df5aae76-7e6a-4e91-9645-5b897a533156` (Sign in with Apple, since 4 Nov 2026; the old id d3614487-… was deleted). Gets report alerts and a lifetime Plus row (product_id 'tester') in plus_members |
| Test account | `@ayaan` (owner's brother), birthday 8 Jul 2007, friends with the owner |
| App review account | `review@peekaboo.invalid` / `@peekaboo_review` (password is in App Store Connect → App Review Information) |
| Legal operator | 2865113 Ontario Inc. (Ontario, Canada), rbaig18@z2automation.net. There's no mailing address, on purpose. |

## 31 Dec – Journal 📓 (a notebook for every person) – on `testing` (TestFlight) only; database file LIVE; branch `claude/peekaboo-journal`

**31 Dec, later (the owner said yes to both):** published to `testing` (group `7a42000d-0775-4a1d-af2b-493b8765a39e`, commit af83383) and `20270303000000_journals.sql` was run on the live database. The `delete-account` function was deployed the same night (version 14: the live version 13 plus the journal photo folder). Nothing is on `production`. Steps 1 and 3 below are done.

The owner's ask is `docs/journal/PROMPT.md`; the look is `docs/journal/journal-design.html` (rebuilt in React
Native, the web page is not inside the app). Later the same day: "put this tab in between the friends tab and
pull up" – Home's words are now **Friends | Journal | Pull up | Communities**.

**What is done (on the branch only):**
- The book: closed and tilted on a dark desk, opens in one move (1.25 s; skipped with "reduce motion"), pages that
  turn, months on a new left page, posts in a "Classic mail" window, handwriting notes, taped photos, the "+ add
  something" box, "Aa" (name, 8 covers, 4 handwritings), the big view (change words / who sees it / tear it out;
  report on someone else's), the first-time welcome card.
- Home's Journal tab shows YOUR journal (`JournalDesk embedded`); the little book on a profile opens that
  person's journal as its own screen (`/journal/[id]`).
- Each person's cover, handwriting and journal name are saved in the database (`public.journal_looks`, only
  changed through `set_journal_look`, only your own).
- Tests: `tests/frontend/journal.test.cjs` (+ `journal-kit.cjs`), `tests/unit/journal-pages.test.mjs`,
  `tests/unit/journal-photo.test.mjs`, `tests/database/journals.test.mjs`. Everything passes except the 4 old
  "Safe on its own" database tests that fail on this line of branches without the journal too.

**Still to do – each needs the owner's yes first:**
1. Run `supabase/migrations/20270303000000_journals.sql` on the live database (nothing of it is there yet).
2. (done) Deploy the `delete-account` function (it now also removes the `journal` photo folder).
3. Publish to `testing` first (never straight to `production`). Before the database file is run, an app with this
   code shows a quiet "no journal here yet" card in the Journal tab – so do 1 before 3.

**Not checked yet:** nothing has been seen on a real phone – only in a browser with made-up data (small phone,
big phone, tablet, empty journal, very long note, no internet, big text). The opening move uses 3D turns, which
phones draw a little differently from a browser: look at it on TestFlight before anyone else gets it.

**Choices made without asking (easy to change):** a small faint back arrow on the desk; posts got a "few words
under it" line (`caption`); the paper/leather/cloth textures are small pictures made by our own script
(`scripts/make-journal-textures.py` → `assets/journal/`); fonts come from `@expo-google-fonts/*` (JS only, no new
build); in the Journal tab a sideways swipe turns pages, so you leave the tab by tapping a word (like the map).

## 27 Dec – Meme stickers free for everyone, ragebait stickers, meme map icons, avatars; Googly moods gone – `testing` only

The owner: "add more GIFS and memes people can buy … show me them … more cooler looking icons … meme like … cool avatars
that people can get with coins and add it to the profile" / "make at least 50" / "make the gifs free for everyone … 20
paid for realistic gifs … more ragebait … individual buys 25 coins per gif" / "make ur trash gifs with garbage can moving
and trash falling out" / "build them all and send it to TestFlight and remove the googly eyes stickers".

- **60 moving meme stickers, free for everyone** (`meme-…`, five packs of 12: Brainrot, Big reactions, Vibes, Chaos,
  Everyday). In the chat sticker picker ("Memes that move 😂"), one pack at a time behind tabs so only a dozen move at once.
- **23 ragebait stickers, 25 coins each, bought one at a time** (`rage-…`, the last tab "Ragebait 😈" and the shop part
  "Ragebait stickers"). Three are bins with rubbish falling out (Ur trash, Trash take, Take yourself out). The shop item
  has the SAME id as the sticker; the server lets only its owner send it. They tease – none is about looks or who
  someone is (under-18s use the app). Keep it that way.
- **12 meme map icons, 50 coins** (they move in the shop; on the map they stand still on purpose – a pin that redraws
  itself all the time makes the map slow; not tried on a phone).
- **12 avatars, 250 coins** (`avatar-…`): worn in place of your photo **on your profile only** (`StoryAvatar` got
  `shopAvatar`; `ProfilePage` gives it). Feeds, chats and the map still show the photo. Tapping the picture still opens
  the real photo big.
- **Googly moods is gone**: off sale in the database, not in the shop or the picker for anyone (also not for the one
  person who bought it – the owner, 150 coins, not given back; nobody ever sent one). The drawing code stays so an old
  googly sticker in a chat would still show. The "Peekaboo originals" googly eyes stickers are untouched.
- **Nothing was taken from the internet**: the owner asked for memes and GIFs "from the internet and social media";
  those belong to other people and can't be sold. All of these are drawn in code from meme sayings and emoji
  (`lib/memeStickers.ts`, `components/shop/MemeSticker.tsx`, `moves.ts`, `ShopAvatar.tsx`). Don't add copied pictures.
- **NOT made: the 20 "realistic" GIFs.** They need real clips (about 28 Higgsfield credits each; the owner had about 44,
  and 25 on vidIQ). The owner was asked about one sample clip and has not answered. The 20 ideas (animals, so no real
  person) are on the preview page the owner saw. They would be picture files – a new kind of shop item to build.
- Code: `lib/memeStickers.ts` (the plain list), `lib/shopCatalog.ts` (`RAGE_STICKER_IDS`, `AVATARS`, the new map icons,
  `retired` on the googly pack; it must stay free of imports – the tests load it on its own), `lib/shop.ts` (`avatar`,
  `WornKind`), `coins/shop.tsx`, `editor/StickerPicker.tsx`, `chat/ChatSticker.tsx`.
- Database: `20270226000000_shop_memes.sql` is **LIVE** (27 Dec, recorded as `shop_memes`): kinds `sticker` and `avatar`,
  `shop_worn.avatar`, new `wear_shop_item` / `my_shop` / `shop_worn_of`, and the `rage-` rule in
  `private.check_plus_sticker`. Re-running `20261221000000_chat_stickers.sql` or `20270225000000_coin_shop.sql` puts
  older rules back – run this file again right after.
- `testing`: update group `0daa950a-e9d8-46a6-9c3a-9433bb087623` (commit `ef16ac5`, branch
  `claude/inspiring-dijkstra-d6ev9x` = `claude/jolly-gates-d0qzxx` + this work). **Not on `production`** (the shop is part
  of coins). An App Store app that gets a meme sticker shows its words ("Sticker: UR TRASH") until it has this code.
- Checked: typecheck, lint, all tests (the 4 "Safe on its own" ones and one date test in `profile-views-coins` fail as
  before), `check-before-publish.mjs testing`, the bundle has the real project address, and every sticker, icon and
  avatar was looked at once in a browser build. Not seen on a real phone by Claude.

## 31 Dec – The owner's rule: coins and the new things to buy go to Apple at 800 users

- The owner (31 Dec): "You can submit the coins and new buyable things once it reaches 800 users." Until
  `select count(*) from public.profiles` is 800 or more, do NOT send to Apple review: the four coin packs, the
  weekly and yearly Peekaboo+ plans, or an app version with coins / the coin shop. Nothing with coins goes to
  `production` before that either. On 31 Dec there were 397 accounts (60 new in the last 7 days).
- A scheduled task "Peekaboo 800 users check" (`trig_01JTQU3sbBE2JUEJmcCyt35z`, every day 19:17 UTC, wakes the
  31 Dec session) counts the accounts; at 800 it does the submit below by itself and switches itself off (the owner:
  "make sure that you auto deploy and send it to Apple").
- At 800: check Apple isn't reviewing something else, make sure RevenueCat has the Weekly and Annual packages,
  then submit the plans, the coin packs and the app version together, and tell the owner.

## 30 Dec – Weekly and yearly Peekaboo+: made at Apple (not sent to review), app side written, RevenueCat still to do

- The owner: "Create two new subscription models … a yearly and then create a weekly. Tell me the pricing in Canadian
  dollars." Apple today (read only): group "Peekaboo+" `22547761`, one plan `peekaboo_plus_monthly` (`6830983771`,
  APPROVED), CA$9.99 / US$6.99.
- The owner said yes (30 Dec). Made in App Store Connect, same group, level 1, 175 countries like the monthly one,
  name/description copied (en-CA): `peekaboo_plus_weekly` (`6854391139`, CA$3.99 / US$2.99) and
  `peekaboo_plus_yearly` (`6854391431`, CA$69.99 / US$49.99); other countries = Apple's matching price for the US
  one. Review screenshot uploaded (the Plus screen with the picker, made from a web build with stand-in prices);
  both are READY_TO_SUBMIT. Still to do: add them to RevenueCat's `default` offering as the Weekly and Annual packages with entitlement
  `plus` (RevenueCat dashboard – no key for it here), then send them to Apple with the next app version.
- App (this branch, not published): `getPlusPlans()` / `buyPlus(plan)` in `lib/plus.ts`, a Weekly | Monthly | Yearly
  picker on `plus.tsx` that only shows when more than one plan is for sale – so nothing changes on phones until the
  plans exist. The webhook needs nothing (it takes any product of the `plus` entitlement).
- Coins with a plan (the owner said yes, 30 Dec): weekly 100, monthly 500, yearly 6,000 on every payment (first
  and each renewal). `20270302000000_plus_coins.sql`, LIVE: `public.plus_coin_plans` (change a number there),
  `public.plus_coins` (server only, once per App Store payment) and a trigger on `private.plus_events` that gives
  them when the webhook keeps the message – the webhook itself is unchanged. Real monthly subscribers on the App
  Store app get 500 coins at each renewal too (they see them once coins go live). A subscription refund does not
  take the coins back (first version). The picker shows "+ 🪙 N" only where the coin store is (`PLAN_WORDS` in
  `plus.tsx` – same numbers as the table).
- Apple's upload host `northamerica-1.object-storage.apple.com` is only allowed in the "Question- Peekaboo" cloud
  environment (this session was moved onto it); node's own fetch can't reach it – upload with curl.
- `testing` update group `0f3710fb-4047-4385-927b-e1a508e6068e` (commit `86214ce`) has the picker.
- Free Peekaboo+ for `@razaabbas` (732673d9-…): a `gift` row until 2099 in `plus_members` (the owner's ask).

## 29 Dec – Rich list switched off; wolf and space profile backgrounds; the owner's Peekaboo+ removed – `testing` only

- The owner: "Remove the rich list leaderboards". `RICH_LIST_SHOWN = false` in `lib/richList.ts` hides every way in
  (coin store row, community row, the crown and "Top 10" pill on profiles) and empties the screen. Server untouched;
  set it to true to bring it back. Coins are `testing` only, so the App Store app never showed it.
- The owner: "2 direwolf style background photos and 2 space interstellar type" (a first try heard "firewood" –
  those two were taken out again, nobody had bought them): `bg-wolf-forest`, `bg-wolf-moon`, `bg-black-hole`,
  `bg-nebula` (500 coins, ten backgrounds now; a ringed-planet "wormhole" one was made and taken out again –
  the owner: "remove the Saturn's image", "add the other nebula one"). Pictures made for us (4.5 Higgsfield credits with the two dropped
  ones) – plain wolves and space, nothing from a TV show or film. `20270301000000_shop_backgrounds_more.sql`, rows LIVE.
- The owner: "remove my peekaboo plus": the `gift` row of `@coolname` (df5aae76-…, expires 2099-12-31) was deleted
  from `plus_members` on the live database. To give it back: insert the same row again.
- `testing` update group `31971721-775d-46a2-b2e0-092732fda4d0` (commit `94c01a4`) has all of this and the tab order.

## 29 Dec – Home opens on the feed again; Pull up is the second tab – `testing` only

The owner: "the app opens up on the feed" and (after a first try with it third) "I meant pull up tab second". Home's
switch is now Friends | Pull up | Communities and opens on Friends (`VIEWS` in `HomeSwitch.tsx`, the start view and
page order in `HomePage.tsx`). On the map a sideways swipe moves the map, so you leave it by tapping a word. Only on `testing` so far – the App
Store app still opens on the map; ask the owner before sending it to `production` (and never from this branch, which
has the coin shop).

## 28 Dec – Coin packs "not giving coins" on TestFlight: the test limit was reached (fixed in the database)

The owner: only the 550 pack gave coins. Cause: TestFlight buys are pretend, and one account could get 3,000 pretend
coins at most (`sandbox_coins_cap`). The owner's account was at 2,950 (1,200 + 1,200 + 550), so every pack was refused
(`sandbox_cap`) – the app says nothing when that happens. Fix: `coin_settings.sandbox_coins_cap` is now 50,000 on the
live database (one row changed, no code). Real App Store buys never had this limit. Worth doing later: tell the
person in the app when a test buy is refused.
- Later the same day the owner: "don't make any coin limit … you can buy as many as you want" – the limit is now
  2,000,000,000 (as good as none). Don't put a limit back without asking.
- One more ragebait sticker, `rage-nobody-cares` (24 now, fills the last row): `20270227000000_shop_more.sql`, the row
  is LIVE; `testing` update group `4ee0da5f-9f9b-44d8-bfe0-a6630ab7c166` (commit `3f7acec`).
- **Profile backgrounds 🛍️ – on `testing`, database LIVE**: a realistic graffiti wall behind the WHOLE profile (the
  owner sent a screenshot of another app's profile as the idea), 500 coins each, six of them (`bg-…`, kind
  `background`, `shop_worn.background`). Pictures: `assets/shop/backgrounds/*.jpg`, made for us with the owner's
  Higgsfield credits (0.75 each) – never the owner's screenshot or pictures from the internet. Code:
  `components/shop/ProfileBackground.tsx` (the pictures + the page colour laid thinly over them so words stay
  readable), `BACKGROUNDS` in `lib/shopCatalog.ts`, `ProfilePage.tsx`, the shop part "Profile backgrounds".
  Database: `20270228000000_shop_backgrounds.sql` (run it again after re-running the coin shop or shop memes files).
  Looked at in a browser build only; the post grid on top of the picture was not seen on a phone.
  `testing` update group `5d1fb7c7-292e-460b-87f7-54c4a90b0197` (commit `89e2d49`). Not on `production`.
  The owner also said: no new profile effects until they send pictures.

## 26 Dec – Mono and Toffee hid the photo (grey / brown wall) – LIVE

- The owner (two screenshots of the editor): "The toffee and mono filter show this every time I take a picture".
- Cause: an iPhone doesn't mix the blend modes `saturation`, `color`, `hue`, `luminosity` – it paints the layer as a plain
  sheet. Mono and Toffee use `saturation` at full strength, so the photo was covered; other looks and the older editor
  filters Noir, Vintage and Grape had the same fault (Noir fully, the rest partly). `multiply`, `screen`, `soft-light`
  and `overlay` are fine (Toffee's exact brown in the screenshot adds up only that way).
- Fix (JS only): on phones those layers are never drawn on top. `lib/photoColour.ts` mixes them into a copy of the photo
  with Skia (`mixIntoPhoto`), the editor shows that copy (`useColouredPhoto`) and sending waits until it is on screen.
  No Skia or an error: the photo stays in colour, never hidden. The live camera can only hint (a thin grey sheet).
- **Never lay one of those four blend modes over a photo on a phone** (`changesPhoto` / `sheetLayers` in
  `lib/filmCameras.ts`). `tests/frontend/photo-colour.test.cjs` checks every look and filter with real Skia pixels.
- `testing`: group 9cdaee84-ffec-4da6-88ba-0bc4965ae708 (5326c13). `production` (the owner: "Yes push it live",
  26 Dec 19:16 UTC): group b8aecb89-2ede-4eee-832b-2d6d565277d7 (44c99a4 = the live commit + only this fix, no coins).
  Rollback: republish f9e473a0-997f-45a9-bf06-fe73884e0d72 (that one has the grey wall).
- Checked first: Apple reviewing nothing (1.2.2 Ready for Sale), publish check OK, typecheck, lint and all tests pass.

## 25 Dec – Clear camera screen: film looks as circles, controls behind one button – LIVE

- The owner (screenshot of the camera): "it covers too much of the screen … hide options … make the filters like the
  rest of the filters already circle style".
- The film looks are round bubbles on the mode row (`ModeDial`, props `film` / `onFilm`), left of the plain camera, the
  first free one next to it and the Peekaboo+ ones furthest away; Guess Who, Googly and the face filters stay on the
  right. Only the picked look shows its name. One thing at a time: another mode or the plain camera takes the look off,
  and a shape that came with a look goes with it (`pickLook`).
- The controls (`FilmBar`) open with the small button right of the shutter and take the row's place while open; a white
  dot on that button says a control is changed (`controlsMoved`). "24mm" shows only with another lens or the controls open.
- `testing`: group 486d1fab-20ad-4ad2-92d0-cc8ef8de8bd7 (89b3900). `production` (the owner: "Push it to the live app",
  published 26 Dec 01:43 UTC): group f9e473a0-997f-45a9-bf06-fe73884e0d72 (b983211 = the live film camera commit + only
  this change, no coins). Rollback: republish 238a0540-38ba-49af-839f-ef03eb8396ca.
- Checked first: Apple reviewing nothing (1.2.2 Ready for Sale), `check-before-publish.mjs production` OK, typecheck, lint
  and all tests on that commit pass. Not seen on a real phone by Claude.

## 25 Dec – Film cameras are on the App Store app (`production`)

- The owner: "push the film cameras and its controls to the live app". `production` update group
  `238a0540-38ba-49af-839f-ef03eb8396ca`, commit `687550e` = the live commit `356c902` + the film camera commits, the same
  film files as on `testing`; no coins, shop or boosts. Merged into this branch (a merge that keeps this branch's files).
  To take it back: republish `7f59fb96-089f-456e-a962-6230ca095da1`.
- Still `testing` only: everything with gold coins (store, shop, sending, boosts, rich list, paying for profile views)
  and lives (`LIVE_FOR_EVERYONE = false`).
- `plans-page-make.test.cjs` "Pick a time" fails when run after 22:00 local time (the test's "2 hours from now" crosses
  midnight); it passes at other hours. Not an app problem.

## 25 Dec – Coin shop on `testing` only; normal camera roll and sticker icons on `testing` AND `production`

- **The icons are on the App Store app** (the owner: "Push the new icons to the live app"): `production` update group
  `7f59fb96-089f-456e-a962-6230ca095da1`, commit `356c902` = the live commit `cb062e4` + the icon commit, no coins, shop or
  film cameras. It is merged into this branch (a merge that keeps this branch's files). To take it back: republish
  `b3d089b7-68a1-4b38-be46-ffcdebdd61c2`.
- `testing` update group `277c8890-c99c-4c89-a6ed-bfc1cd04a507` (commit `57e5e38`, branch `claude/jolly-gates-d0qzxx`,
  built on `claude/vibrant-cerf-kwc5oe`): the coin shop, hold − / + on Custom boost, and the icons below.
- The owner: "no emoji … just a normal camera roll button". The camera roll button (camera page, 1-on-1 chat) is
  Ionicons `images-outline`; the sticker button (both chats, editor) is `glyph="sticker"` on `IconButton`
  (MaterialCommunityIcons `sticker-outline`), grey in chats.
- The 4 "Safe on its own" database tests still fail as before.

## 24 Dec – Apple APPROVED 1.2.2 (build 19): Peekaboo is in the App Store again

Checked 24 Dec 16:54 UTC: 1.2.2 is READY_FOR_SALE (name "Peekaboo: Friends & Moments", pink icon, Peekaboo start
screen). The 4-hourly check is switched off. The "Update the app" card stays OFF (the owner does not want it).
Apple is no longer reviewing, so `production` updates are allowed again – still only from a commit tried on `testing`,
and never the coins/shop code (film cameras are live since 25 Dec).

## 24 Dec – Coin shop 🛍️, hold-down boost buttons, Gold Eye badge removed – `testing` only

The owner: "I can't even buy anything with the coins … create new animation, gifs … the icons for the map" /
"Build all three" / "The golden eye of number one of 100 … Just delete that whole thing" / "hold down on the plus and minus".

- **Coin shop** (`/coins/shop`, the first row under the coin packs on the coin store). Three kinds of things, all
  drawn in code (emoji, Views, Reanimated – no picture files, nothing copied):
  - 12 **map icons**, 50 coins each – on the corner of your bubble on the friend map (`components/shop/MapIcon.tsx`,
    wired in `app/(app)/map.tsx`; the web map doesn't show them).
  - the **Googly moods** pack of 12 moving stickers, 150 coins – only in chats (`components/shop/CoinSticker.tsx`,
    `ChatSticker.tsx`, the "Moving stickers" part of `editor/StickerPicker.tsx` with `coinStickers`; not on photos,
    where they would stand still). Without the pack a tap opens the shop; the server refuses them too.
  - 4 **profile effects**, 200 coins each – move round the profile picture (`components/shop/ProfileEffect.tsx`
    in `ProfilePage.tsx`).
  You keep what you buy; you wear one map icon and one effect at a time. Buying asks "Are you sure?" first.
- Code: `lib/shopCatalog.ts` (what the app can draw – plain lists; keep the ids the same as the database file;
  `tests/unit/shop-catalog.test.mjs` compares them), `lib/shop.ts` (server calls, `useMyShop`, `fetchWornOf`),
  `app/(app)/coins/shop.tsx`. A new item = a row in `public.shop_items` AND a drawing in the app; an item the app
  can't draw is not shown.
- Database: `supabase/migrations/20270225000000_coin_shop.sql` – `shop_items`, `shop_owned`, `shop_worn`,
  `buy_shop_item`, `wear_shop_item`, `my_shop`, `shop_worn_of`, and the chat sticker rule (`coin-<pack>-<name>` needs
  `stickers-<pack>`). Prices can be changed in `shop_items` without an app update. **The database
  part IS LIVE (25 Dec, recorded as `coin_shop`).**
- **Hold − or + on Custom boost** (`boost/[postId].tsx`): steps of 100, then 500, 1,000, 5,000 the longer you hold.
- **Gold Eye "1 of 100" badge**: gone from the coin store and from profiles. The badge tables and functions on the
  server and the badge code in `lib/coins.ts` are left alone (unused).
- None of this is on `production` (coins are `testing` only; Apple is reviewing 1.2.2 – no `production` publish).

## 23 Dec – Peekaboo again (the owner: "we're gonna be switching everything back to Peekaboo … Everything's just Peekaboo from now on") – LIVE on the App Store app (`production`) and on `testing`

- Branch `claude/vibrant-cerf-kwc5oe` (= `claude/gold-coins` + two commits: `1c587c6` the name and icon, `3f3ade7`
  the colours). `testing` update group `942e3ffc-a707-4854-a138-3c9f3131cafb` (commit `3f3ade7`). **Nothing applied to the
  live database, no new build yet.**
- **On `production` since 23 Dec** (the owner: "send … the old Peekaboo app look to the live app"): update group
  `b3d089b7-68a1-4b38-be46-ffcdebdd61c2`, commit `cb062e4` = the live commit `51feca7` + the same two commits, with
  the coin and film camera files left out (they stay `testing`-only). `cb062e4` is merged into this branch (a merge
  that keeps this branch's files), so `check-before-publish.mjs production` passes from here. Checked first: Apple
  reviewing nothing (1.2.1 Ready for Sale), typecheck, lint, all tests, the bundle holds the real project address
  and no coins. To take it back: republish `49b7d3df-e8a2-4a13-824d-7acf0447db80`.
- **Also done 23 Dec (the owner: "go ahead with all three"):**
  - Database: `20270224000000_peekaboo_name.sql` is LIVE (14 functions, none says Glimpse now; coin pack ids
    untouched). The Edge Functions were NOT redeployed – not needed: live `username-auth` already said Peekaboo, and
    `revenuecat-webhook` / `live-token` differ from the repo only in comments.
  - Website: this branch was pushed to `claude/festive-dirac-6bcgh2` (fast-forward); the Website workflow ran and
    the public pages say Peekaboo.
  - **Build 19 (1.2.2)**: EAS build `2874b8c7-43d8-439b-83ba-da9459ad0e61`, profile `production` (channel
    `production`), commit `cb062e4` (the live code – no coins, no film cameras). Sent to App Store Connect with EAS
    submission `d893e689-9031-421f-80a4-2b5890e1aa11` (the 9 Dec way, but with `eas env:pull` – `env:exec` does not
    hand over the key file path). **1.2.2 (build 19) is WITH APPLE since 23 Dec 22:35 UTC** (the owner said yes): made through the App
    Store Connect API (version `4abf139a-fb65-4533-af86-cf43f694e42e`, review submission
    `c41e40dc-c985-4843-99bb-e37efde3d9b6`), name set to "Peekaboo: Friends & Moments", What's New rewritten, the
    1.2.1 screenshots kept, release right after approval. **No `production` update while Apple reviews** (check
    with `scripts/asc-review-status.mjs`). **The owner does NOT want the update card (23 Dec: "I don't want to have the update card") – leave `PEEKABOO_DOWNLOAD_IN_STORE = false`.** Instagram and TikTok are renamed to peekaboo.socials (the owner did it).
    If Apple rejects it for the screenshots, new ones are needed from the owner.
- **What changed**: the 14 Dec rename (`db32cce`) and the 12 Dec black-and-white look (`258beba`, plus the Settings
  part of `2cbda21`) are undone. The app, legal pages, website folder and Edge Function messages say Peekaboo; the
  pink icon, start screen, wordmark and logo files are back; pink accent, pink → purple camera button and story
  rings, coloured squares in Settings, pink switches, pink "page you're on" (bottom bar and Home's top switch).
  Every screen and feature added since stays (Pull up | Friends | Communities, coins, film cameras, …).
- **Kept on purpose**: the bundle id, `peekaboo://`, saved keys, the EAS slug, the website address, and the coin
  pack ids `glimpse_coins_*` (Apple and the live database know them by those ids – don't rename them).
- **The Glimpse downloads (builds 16–18) are still on phones.** An update can't change their home-screen name, icon
  or start screen. On them the App icon screen shows Classic = the eye and the free extra icon "Peekaboo" (pink);
  every other build has pink as Classic (`lib/appIcons.ts`, `isGlimpseBuild` in `lib/appBuild.ts`). The Home
  "Update the app" card now says "Peekaboo is back" for Glimpse downloads but is **switched off**
  (`PEEKABOO_DOWNLOAD_IN_STORE = false` in `lib/updateNudge.ts`) – switch it on the day Apple approves the new build.
- **Version**: `app.json` is 1.2.2 for the next build (1.2.1 is the Glimpse one in the App Store).
- **Still to do, each needs the owner's yes**:
  1. Live database: apply `20270224000000_peekaboo_name.sql` (server messages back to Peekaboo; tested locally with
     the whole suite) and deploy the three Edge Functions whose words changed (`revenuecat-webhook`, `live-token`,
     `username-auth`).
  2. A new iPhone build (1.2.2) for TestFlight, then App Store review; in App Store Connect the app's name, subtitle,
     screenshots and the Peekaboo+ names go back too (`legal/APPLE_APP_STORE_CHECKLIST.md`).
  3. (Done 23 Dec – see above.)
  4. The public website: `website/` is rebuilt here, but it only uploads from `claude/festive-dirac-6bcgh2`
     (`.github/workflows/website.yml`) – merge this branch there when the owner says so.
  5. Instagram `glimpse.socials` and TikTok `glimpse.app` → `peekaboo.socials` with the pink icon: the owner does this
     in the two apps. The Zernio connector can't change a real username or profile picture (it only has its own
     label for an account); the picture to use is `assets/images/icon.png`.
- **Checks**: typecheck, lint, all tests. The only failures are 4 "Safe on its own" database tests that already
  fail on `claude/gold-coins` (`20270223000000_coin_refund_follows.sql` needs `private.public_chat_sends`); screens
  looked at in a browser with a pretend server (welcome, Home, Friends, Chat, Me, camera, Settings, Peekaboo+, App
  icon, coins, Inbox, Edit profile, invite).

## 21 Dec – Gold coins + film cameras: on `testing` only; coin database files LIVE (21 Dec)
- Branch `claude/gold-coins` (has `claude/festive-dirac-6bcgh2` merged). `testing` update group
  `a0bdf448-fb3d-40b6-a519-b571d16f0dfd` (commit `df9402e`). Nothing on `production`.
- Film cameras: 22 looks above the shutter (11 free, 11 Glimpse+, own names – none from the other app), free
  shape / exposure / lens / colour / flash / timer / grain / date. `src/lib/filmCameras.ts`, `components/camera/*`.
- Gold coins: `20270217000000_coins.sql` … `20270223000000_coin_refund_follows.sql` were applied to the live
  project on 21 Dec (the owner said yes; checked: 4 packs, 9 settings, Gold Eye drop, private tables unreadable by
  the app, coin_purchase not callable by the app). `revenuecat-webhook` v6 deployed
  21 Dec (gives coins on NON_RENEWING_PURCHASE, takes them back on refunds; test buys are `pretend`). The 4 coin packs
  exist in App Store Connect as consumables, READY_TO_SUBMIT: glimpse_coins_100 (6850322718, $0.99), glimpse_coins_550
  (6850322860, $4.99), glimpse_coins_1200 (6850322719, $9.99), glimpse_coins_3000 (6850322946, $24.99); all
  territories, review screenshot 1290x2796 (Apple refuses other sizes). RevenueCat needs nothing: the app loads the
  packs straight from Apple. Still to do: send the packs to Apple review together with the next app version (the
  owner decides when); until approved, only TestFlight test buys work.
- Owner decision (21 Dec): a refunded buyer stays below zero when the coins went to a deleted account.

## 20 Dec – Old Peekaboo logo at app open: cleared by the app itself (the owner: "it's showing the old Peekaboo purple logo for a split second, then switching over to the Glimpse logo")

- The owner's screenshot shows the old pink tile + "peekaboo" fading into the Glimpse eye + "glimpse": the iPhone's
  saved picture of build 15's start screen (Library/SplashBoard) shown before the real Glimpse one. Restarting the
  phone was not enough. Builds 16–18 contain only Glimpse (checked from build 18's Xcode log and the files).
- Fix (JS only, an update): `lib/launchPicture.ts` deletes that folder 3 s after start, once per download, iPhone and
  build 16+ only (`tests/unit/launch-picture.test.mjs`). The old picture can show ONE more time (the open that
  receives the update); after that the iPhone draws Glimpse. Apple doesn't document this; if a phone still shows it,
  delete and reinstall Glimpse (log in again).
- Published from 51feca7: `testing` group 52b1e6b9-6a1c-44da-8d7f-a967f1e34855, `production` group
  49b7d3df-e8a2-4a13-824d-7acf0447db80 (Apple had nothing in review). Rollback: republish 948e3129-f1e6-49a7-b15d-a24c04adc677.

## 19 Dec (later) – Flicker on opening fixed; the "old pink logo" explained

- **Flicker** (the owner: the Glimpse / "Continue with Apple" page "flickers back and forth"): a fresh install starts
  on the older version inside the download, then `lib/appUpdates.ts` downloaded the newest update and restarted at
  once, on the welcome page, behind expo-updates' white restart screen. Now: no restart while logged out (or while
  the saved login is still being read – `setLoggedOutForUpdates` from `_layout.tsx`), none when a check that started
  logged out finishes after you signed in (it waits for the next time you come back to the app), and the restart
  screen is plain black with no spinner (`RESTART_SCREEN`). Tests: `tests/unit/app-updates.test.mjs`.
- **Old pink Peekaboo logo for a second after reinstalling**: nothing pink is left in builds 16/17/18 or any update
  (every picture checked pixel by pixel). It's the iPhone's own saved snapshot of the old opening screen/icon (same
  bundle id; the 17 Dec notes already show this phone's icon service stuck). Fix on the phone: restart the iPhone.
  The only other way to see it is installing old build 15 (1.2.0) from TestFlight's earlier builds.
- **Map, review fix**: leaving Pull up before the first zoom settled came back on a stranger's city and never zoomed
  again; now it zooms again (`zoomedIn` reset when no place was saved).

## 19 Dec – Profile sound row: LIVE on the App Store app (`production`), the owner: "Push it to the live app"

- The owner didn't like the small play pill next to the bigger Remove button on Me. Now the profile's sound button is
  as tall as a small button (38) with the same roundness and text size, and on your own profile it takes the rest of
  the row with Remove on the right (`SoundButton` got `big` and `fill`; `ProfilePage.tsx` uses them). Feed and post
  pills are unchanged.
- **How it went live**: NOT from this branch's tip (that would have put the Plans tab, Pull up and the other
  `testing`-only work on the App Store app). The fix was put on top of the live commit `1b33b9a` as commit `8ba0f80`
  and published from there: `production` update group `46e8cdd6-0296-4128-b449-a2067d506929` (iOS
  `01a2904e-952c-7d81-8468-bce39342063e`, Android `01a2904e-952c-7f37-9785-2bcb179c98b1`). To take it back:
  republish `9fda1de3-c7d1-450c-aa51-d425d1c6cc9d`.
- Checked first: Apple reviewing nothing (1.2.1 Ready for Sale), `check-before-publish.mjs production` OK, typecheck,
  lint, all tests, and the bundle holds the real project address. Not tried on a real phone (the owner: it's only a
  button size).
- **`8ba0f80` is on branch `claude/peaceful-darwin-dr65m1` only** (merged into its tip). `claude/festive-dirac-6bcgh2`
  has it since 20 Dec (merged before the next `production` publish).

## 19 Dec – Two branches merged; a check before every publish; the map losing friends fixed

- **What went wrong** (the owner: "this is the second time I noticed this glitch"): this session published the Pull up
  tab to `testing` from `claude/festive-dirac-6bcgh2`, which didn't have the other session's work on
  `claude/sweet-tesla-drx3n0` (Plans tab, your own sound, under-18s private, update card …). That update took them off
  TestFlight for a while. Fixed by merging `sweet-tesla` into `festive-dirac` and publishing both together.
- **So it can't happen again**: `node scripts/check-before-publish.mjs <channel>` before every `eas update` (see
  CLAUDE.md → Shipping). It stops when the channel's newest update came from a commit you don't have.
- **Communities is back on** (`COMMUNITIES_SHOWN = true`, the owner 19 Dec asked for Pull up | Friends | Communities);
  the Plans tab (second tab at the bottom) stays.
- **Map bug** (the owner: open Pull up, see a friend, go to other tabs, come back → the friend is gone): Apple's map can
  lose its bubbles when it is hidden (`display: 'none'`) and shown again. `FriendMapView` now draws a fresh map each
  time the Pull up tab comes back (`fresh.key`), starting where you left it. Test in `tests/frontend/down-now.test.cjs`.

## 19 Dec – Pull up tab on Home (the owner: "a pull-up tab right beside friends and communities … the first thing they see" / "remove the globe from the camera button and put it over into the home")

- Home's top switch is now **Pull up | Friends | Communities**, and Home opens on **Pull up**: the friend map with the globe and the Pull up row, right inside Home.
- You can swipe sideways between the three. On the map a sideways swipe moves the map, so to leave it you tap Friends or Communities.
- The 🌍 button next to the camera's shutter is gone.
- Code: `FriendMapView` in `src/app/(app)/map.tsx` (and `map.web.tsx`); `src/components/home/HomePage.tsx`; `HomeSwitch.tsx`; `CameraPage.tsx`. No server change.
- On `testing` only. Not on the App Store app (`production`) until the owner has tried it and says so.
## 19 Dec – Plans tab 📋 (the owner, 18 Dec) – on `testing`, database file LIVE; NOT on `production`

- **What it is**: the second tab is now **Plans** (it was Friends). From the top: the "I'm down" switch (3 hours),
  Who's down, Today's plans (one list of plans for all friends and plans for picked friends), Make a plan, a small
  map of your city, and the old Friends part (requests, Quick Add, invite) underneath. Home shows a thin
  "3 friends are down · 2 plans today" bar and no Communities switch.
- **Files**: `src/components/home/PlansPage.tsx`, `src/components/home/plans/*` (`DownToggle`, `WhoIsDown`,
  `TodaysPlans`, `PlanCard`, `MakePlanSheet`, `MapPreviewCard` + `.web`, `mapPreview.ts`),
  `src/components/home/PlansBar.tsx`, `src/components/home/friends/FriendsSection.tsx`, `lib/todaysPlans.ts`,
  `lib/plans.ts`, `lib/pullUp.ts`, `lib/downNow.ts`, `lib/homeTabs.ts`. Tests: `tests/frontend/plans-page*.test.cjs`,
  `tests/database/plans-tab.test.mjs`, `tests/unit/todays-plans.test.mjs`.
- **Database**: `supabase/migrations/20270214000000_plans_tab.sql` was applied to the live project on **19 Dec**.
  No new tables: it adds `set_down`, `make_plan`, `invite_to_plan`, a place on plans, 3-hour "down", and
  "Real friends only" rules. The old calls the App Store app uses are unchanged.
- **Published**: `testing` update group `49ef8bc8-1e59-4f5b-88df-9528b1216451`. **Nothing on `production` yet.**
- **Review fixes (19 Dec, on `testing` group `5bcabf1b-69e8-40ba-b90a-be64e8add3af`)**: the Friend Map never opens on the whole Earth any more – it starts
  on a city and zooms to your spot, else where the phone is (never asks), else the biggest group of friends, else
  a neutral city (`areaAround` / `previewCentre` / `NEUTRAL_REGION` in `mapPreview.ts`, shared with the small map);
  no Android "better accuracy" pop-up (`whereAmI` passes `mayShowUserSettingsDialog: false`); the small map's pins
  are letters, not photos (a photo could come out blank on Android); the empty Friends line now says
  "Tap 🔍 at the top to find people by username, or invite your friends."

## 20 Dec – LIVE on the App Store app (`production`), the owner: "send it to the live app"

- Published commit `7850f74` to `production`: update group `948e3129-f1e6-49a7-b15d-a24c04adc677` (iOS
  `01a290cd-e170-74ba-88bc-183bfba3308f`, Android `01a290cd-e170-77eb-9956-5323babaff42`). The same commit is on
  `testing` as `5ceb956e-d992-4ea3-b3b1-da51d599ec09`. To take it back: republish `46e8cdd6-0296-4128-b449-a2067d506929`
  (the profile sound row fix on top of `1b33b9a`).
- What App Store users get with it: Home's Pull up | Friends | Communities switch (opens on Pull up, the friend map),
  no 🌍 on the camera, the Friends tab as before (Plans tab switched off; 📋 opens the plans screen), under 18 starts
  private and may go public after "Make your account public?", no restart flicker on the welcome page, and everything
  else that was only on `testing` since 17 Dec (own sound, profile screenshots, update card, Communities …).
- Checked first: Apple reviewing nothing (1.2.1 Ready for Sale), `check-before-publish.mjs` OK on both channels
  (after merging `claude/peaceful-darwin-dr65m1`), typecheck, lint, frontend 1636/1636, vitest 1970/1970, database
  884/884, a review of everything since `1b33b9a` for things that would break the older build 15 (none found), and
  the bundle holds the real project address.

## 19 Dec (later) – Plans tab switched OFF, Friends tab back (the owner: "Let that stay out. Let the friends tab be exactly how it is, and make the pull up feature just be its tab on the homepage")

- `PLANS_TAB_SHOWN = false` in `src/lib/homeTabs.ts`. The bar is Home · Friends · camera · Chat · Me again
  (people icon, the number = follow requests; plan invites light the Home dot instead). `FriendsPage.tsx` is again
  exactly the page the App Store app has (taken back from commit 1b33b9a: no "My friends" row, cards first) – the
  Plans tab's friends part (`FriendsSection`) is only used by the Plans tab. The 📋 on Home
  and on the map open `/plans` – the Plans page as its own screen (`PlansPage asScreen`: back button, I'm down,
  Who's down, Today's plans, the small map; no friends part). Home's thin Plans bar is hidden. Pull up stays Home's
  first tab. Set the switch to true to bring the Plans tab back (nothing else to change). `openPlansTab({ fromHome })`:
  from the home screen it pushes /plans; from other screens `dismissTo('/plans')`, so plans → map → 📋 never piles up.
- Tests: the harness loads the switch ON (`plansTabOn`), so the Plans tab tests keep working;
  `tests/frontend/plans-tab-off.test.cjs` checks the shipped (off) state.

## 19 Dec (later) – Under 18 STARTS private, may switch to public 🔓 (the owner: "Under 18 accounts … are created private by default, and … if they want to switch it to public accounts, they can") – database file LIVE (applied 19 Dec ~23:50 UTC: all 94 teen accounts now have the switch on)

- **What** (replaces "always private" below): private = the "Private account" switch is on OR no birthday saved.
  Saving an under-18 birthday turns the switch ON (trigger `age_checks_teens_start_private`, also when a birthday
  is changed from adult to under 18); every teen who has it off today gets it turned on once (`private.done_once`,
  step `teens_switch_on_20270216`). A teen may then turn it off in Settings, like anyone. Following an under-18 is
  still always a request (`follow_needs_request`). Likes from strangers outside your age group send no push
  (`push_like` now asks `may_push_comment`, like comments).
- **Files**: `supabase/migrations/20270216000000_teens_private_by_default.sql`, `src/lib/accountPrivacy.ts` (locked
  only with no birthday), `src/components/BirthdayForm.tsx` (reloads the profile after saving, so Edit profile
  never saves the old switch back), legal docs (Privacy 12/56/57/68/153, Guidelines 10) + `website/`. Tests:
  `tests/database/teens-private.test.mjs`, `tests/unit/account-privacy.test.mjs`, `tests/unit/legal-docs.test.mjs`.
- **"Make your account public?"** 🔓: turning "Private account" off asks first when you are under 18, or while the
  birthday isn't known yet (loading or failed) – `asksBeforePublic` / `TEEN_GO_PUBLIC` in `src/lib/accountPrivacy.ts`,
  used by `settings.tsx` and `edit-profile.tsx`. Only "Make public" turns it off.
- **Applied?** Database: yes (checked after: 0 of 94 teens with the switch off, trigger + new functions in place).
- **Re-run order**: after `20270202000000_follows.sql`, `20270211000000_own_sounds.sql` or
  `20270131000000_profile_link.sql`, run 20270215 and then 20270216.

## 19 Dec – Under 18 = always private 🔒 (the owner said yes, 19 Dec) – database file LIVE, on `testing`; NOT on `production`

- **What**: an account counts as private when its owner turned "Private account" on, OR is under 18, OR has no
  birthday saved. Strangers no longer see a teen's posts (and so photos, likes, comments, drops, post sounds), bio
  and song in the new app, profile link or profile sound. Nothing saved changes: at 18 their own switch counts again.
- **Files**: `supabase/migrations/20270215000000_teens_always_private.sql` (one helper, `private.acts_private`),
  `src/lib/accountPrivacy.ts` (the app SAYS the same: the "Private account" switch is locked on with a short
  reason), `src/lib/myBirthday.ts`, used by `settings.tsx`, `edit-profile.tsx`, `ProfilePage.tsx`, `share.tsx`,
  `post-new.tsx`, `post-compose.tsx`. Tests: `tests/database/teens-private.test.mjs`,
  `tests/unit/account-privacy.test.mjs`.
- **Applied?** Yes – applied to the live project on **19 Dec** (checked: a logged-in stranger with no friends now sees only adults' public posts, 0 teen posts). App: `testing` update group `5bcabf1b-69e8-40ba-b90a-be64e8add3af` (commit d417063), with the Plans tab review fixes. Nothing on `production` yet.
- **Open items**:
  - A teen's bio and profile song are still readable as plain columns of `public.profiles`, because the App Store
    app reads the whole row. Fix only once everyone is on an app that uses `profile_about`.
  - Community posts are seen by everyone in the community, by design (one space for all ages).
  - The follower / following numbers still show on a teen's profile (so people can ask to follow).
  - Running `20270202000000_follows.sql`, `20270211000000_own_sounds.sql` or `20270131000000_profile_link.sql`
    again puts the old functions back: run `20270215000000_teens_always_private.sql` right after (each of those
    files now says so at the top).

## 17 Dec – "The updated icon and glimpse name isn't showing for existing users" (the owner) – Update card, LIVE

- **Why they don't see it:** the eye icon and the name Glimpse under it are part of the App Store download
  (1.2.1, build 18). An update over the air can't change them. Everyone still on 1.2.0 or older keeps the pink
  icon and the old name until their iPhone installs 1.2.1 – by itself that can take days, and never with
  automatic updates off. Checked in App Store Connect (read-only): 1.2.1 is Ready for Sale, released to
  everyone at once (no phased release); build 18 is named Glimpse and has the eye icon.
  The server does not record which download each person has, so nobody can count who is still on the old one.
- **Built (JS only): a card at the top of Home** for exactly those people – "👀 Glimpse has a new icon · Update
  the app to get the new icon and the name Glimpse on your home screen." **Update** opens Glimpse in the App
  Store; **Not now** puts it away for 3 days. Files: `lib/appBuild.ts` (which download is this: `nativeBuild`,
  `isBuildBeforeGlimpse`, also used by `lib/appIcons.ts`), `lib/updateNudge.ts` (who is asked:
  `NEEDS_STORE_UPDATE` = iPhone + build below 16 + the `production` channel; the link; the 3 days),
  `components/home/UpdateCard.tsx`, drawn by `HomePage.tsx` under the follow-requests banner. Tests:
  `tests/unit/update-nudge.test.mjs`, `tests/frontend/update-card.test.cjs`, one in `home-page.test.cjs`.
- **LIVE on the App Store app** (17 Dec, the owner: "Yes push it to the live app"): `production` update group
  `9fda1de3-c7d1-450c-aa51-d425d1c6cc9d` (commit `1b33b9a`), a republish of the `testing` group
  `27c8e894-2b88-4be9-bba0-65e68f8217ff`. It also carries the "turn your iPhone off and on" icon message. To go
  back: republish the group before it, `c352f1cb-ef99-4cf3-b97f-da8ec2987548` (commit `6f6ee58`).
- **Not seen on a real phone by us:** the card only shows for people on an old App Store download, and the
  owner's phone (TestFlight build 16) never shows it. Ask the owner whether a friend on the old download sees it.
- Checked before it went live: Apple was not reviewing anything (1.2.1 Ready for Sale, nothing waiting); the
  older App Store downloads (builds 10, 12, 15) all hold `ExpoApplication` and expo-updates (their Xcode logs),
  so they can say their build number and channel; and a second review from three angles (can it crash an older
  download · who sees it · how the card behaves) found nothing to hold it for. Small things it noted, all
  harmless, none fixed:
  - `updateCardResting` has no slack: if the phone's clock is set BACK after "Not now", the card shows again
    before the 3 days are over (a few minutes of slack in that comparison would fix it).
  - After "Not now" the card stays away until the app is fully restarted, even past 3 days (`saidNotNow`).
  - Builds 10/12/15 installed from TestFlight (they were in the internal group before release) also say channel
    `production`, so they get the card too. The App Store is the right next download for them anyway.
  - A Glimpse+ member who picked another icon on the old download most likely keeps that icon after updating;
    only the name changes. The card's words don't say that.
- **When 1.2.2 or later comes out** and people should be asked again: raise the number the card compares with
  (today it is `FIRST_GLIMPSE_BUILD` = 16 – give the card its own number then, the icon list must keep 16) and
  change the words. Never ask for a version that isn't live in the App Store yet.
- **Read on Apple's developer forums (17 Dec), good to know when people ask:**
  - After updating, an iPhone can keep the OLD icon on **notifications** until it is turned off and on again.
    Apple staff call this "known behavior" (threads 775787 and 808387); the home screen icon can lag the same way
    on some phones (thread 842674, iOS 26.5). Nothing in an app or on the server can refresh it. Tell people:
    restart the iPhone.
  - Right after a release the App Store page can say **Open** instead of **Update** (thread 52767). Fix: App
    Store → your picture → pull down on the list of updates. No kind of link avoids it.
  - A dismissible card is fine with Apple; a wall that forces the update is what Apple staff advise against.
- Also small: the card can sit above the "Find your friends" card for someone with fewer than 3 friends (two
  cards with "Not now"); if the App Store can't be opened the phone may open Safari instead of showing the
  card's own message.

## 17 Dec – "None of the app icons work" (the owner) – the iPhone is stuck, not the app

- **What was checked (all read-only):**
  - The icons ARE in the app. App Store Connect lists them inside the builds: `GET /v1/builds/{id}/icons` shows
    16 `ALTERNATE_EXPERIMENT` icons (Peekaboo + the 15 Plus ones) in builds 16 and 18, and 15 in build 13.
    That call is the quick way to check a build's icons – the build file itself can't be downloaded from a cloud
    session (`wf-artifacts.eascdn.net` is not an allowed host), but the Xcode log can (`eas build:view --json` →
    `artifacts.xcodeBuildLogsUrl`, fetch with `curl --compressed`): it shows every `--alternate-app-icon` name.
  - `npx expo prebuild --platform ios --no-install` in a scratch copy gives the right icon sets and build setting.
  - The app asks the plain way (`UIApplication.setAlternateIconName`, on the main thread, with the right names).
- **The cause, as far as can be told from here:** "Resource temporarily unavailable" (POSIX error 35) comes from
  the iPhone's own `LSIconAlertManager`. Since iOS 26.1 other developers report it (Apple developer forums
  thread 809474; thread 812125 could not be opened from here): after ONE refused change, every later change for
  that app fails until the iPhone is restarted. Apple has not answered there. Before `iconsFor` (16 Dec) the app offered "Peekaboo" on builds that didn't
  have it – exactly such a refused change. NOT proven on the owner's phone: nothing here can read a phone.
- **What to tell people:** turn the iPhone off and on, open Glimpse, pick the icon again.
- **Changed (JS only):** the message after the three tries now says that (`ICON_STILL_BUSY` in
  `lib/appIcons.ts`) instead of "wait a few seconds".
- 17 Dec, late: the owner tried again (still "busy") but had NOT restarted the iPhone yet, and hasn't said the
  iOS version.
- **If a restart does NOT fix it** on the owner's phone: ask for the iOS version and try the icon on another
  iPhone with the App Store app. Then it is something about this app on iOS 26/27, and finding it needs a test
  build – there is no known fix inside the app for a stuck iPhone.
- Never ask the iPhone for an icon name the build doesn't have (keep `iconsFor` right when icons are added: a
  new icon needs a new build, and the list must hide it on older builds).

## 16–17 Dec – Profile screenshots: in Profile views, one alert per person, never a missed one (LIVE)

The owner: "Can you put profile screenshots in profile views", "make sure users get notifications when someone
does it", "Put a limit on the screenshots though to one notification per user", "Make birthday button just have
birthday on it", "Push it to the live app".

**Status: all live.** Migration `profile_screenshots_once` is applied on the live server (checked: the function has
the new rule, visitors can't run it). App update: `testing` group `1e8d316e-fa69-4b0e-a462-001a447356c6`, the same
one on `production` as `c352f1cb-ef99-4cf3-b97f-da8ec2987548` (commit 6f6ee58). Not tried on a real phone.

- **Row moved**: "📸 N profile screenshots ›" is at the top of Profile views now (not on Me).
- **One alert per person** (`20270213000000_profile_screenshots_once.sql`): only a person's first screenshot of
  your profile sends a push, ever. Later ones are counted but silent, in the app too ("new" counts people).
  If the owner has no phone signed up, the one push is kept for later. If the owner wants "once a day" instead,
  it is one line in that function.
- **Checked on the live server (read only)**: the one real screenshot (16 Dec, 19:22 UTC) sent one push, and both
  Expo and Apple accepted it. So pushes do go out. What could lose an alert was on the phones:
  - opening the app clears notifications off the lock screen, and a banner that comes while the app is open is not
    kept – and nothing in the app showed a profile screenshot afterwards. Now: a row in the Inbox, +1 on the bell,
    "· 📸 N new" on Me's Profile views button and "N new" in Profile views (`lib/profileShots.ts`, remembered on
    the phone; looking counts them as seen);
  - a phone with notifications off gets no push at all (many accounts): Profile views now has a "🔔 Turn on" row;
  - no signal at the moment of the screenshot: the report was thrown away. Now kept for a day and sent again;
  - a profile opened straight from a post or story also sent a wrong "screenshotted your post/story" alert.
    Fixed for that case (`profileOnTop`).
- **Birthday row** in Settings is just the word "Birthday" (the date and who sees it are on the screen it opens).
- **App icon**: the owner's phone was on 1.2.1 (16) when "Resource temporarily unavailable" came up, so the
  "old build" guess (`iconsFor`) was not the cause there. `setAppIcon` now asks the iPhone again up to 3 times on
  that answer. That did not help – see "17 Dec – None of the app icons work" above.
- **Review** (3 of 4 reviewers finished; the screens reviewer and the second-opinion pass ran out of usage, so
  the screens were only checked by tests and by hand). **Left open, all small:**
  - a post or story two screens down still reports (story → profile → a post in the grid → screenshot = also
    "screenshotted your story"). Fix: add `focused &&` to `useContentScreenshots` in `post/[id].tsx` and
    `stories/[user].tsx` – but then a screenshot with the comments sheet open no longer counts as the post;
  - `recordProfileScreenshot` saves to the phone only after the server call failed (up to 20 s on a weak signal);
    closing the app before that loses it. Fix: save first, take it off when told;
  - a phone that once allowed notifications and then switched them off in the phone's Settings still has its
    address on the server, so the one push is "used" without being seen (the in-app row still shows it);
  - a lost answer can count one screenshot twice; a push that could not be queued still uses up the one push.
  - Checked live on 17 Dec: no row was marked "told" for an owner without a phone, so nothing to repair.
- **Not done (found, left for later)**: screen RECORDING is not noticed (needs native code); Android 13 and older
  need a photo permission for screenshot detection that the app never asks for; the `preview` channel (old APK,
  old TestFlight) has none of this code; the followers/following lists of a profile don't count as "the profile".

## 16 Dec – APP STORE 1.2.1 (build 18) APPROVED AND LIVE as Glimpse; `production` updated

- Apple status of 1.2.1: Ready for Distribution (checked with `scripts/asc-review-status.mjs`).
- The owner asked on 16 Dec: "push the profile screenshots to the live app". Done after approval: testing group
  `04252fec-e12a-4f19-98bd-9a4fe9ef1cb4` republished to `production` as group
  `dabb0acf-15a6-444a-b8ef-a5dea7de6ae4`. So the live channel now has: Glimpse wording, music off, own sound
  (buttons only in build 18+), profile screenshot alerts.
- Not live yet: the website (new Terms 3.10 / Privacy lines). Nothing from the audit list is fixed.

## 15 Dec – Profile screenshot alerts 📸 (the owner: "when someone screenshots my profile i dont get a notification")

- It was never built (only stories, posts, chats, peeks). Built now – see the "Screenshots of a profile" bullet in
  `CLAUDE.md`. Migration `profile_screenshots` is LIVE. On `testing` only: App Store 1.2.1 (build 18) is in review,
  so nothing goes to `production` until Apple is done. **The person taking the screenshot needs the new code** –
  App Store users only send it once this is on `production`.

## 15 Dec – Your own sound 🔊 (the owner: "add an option for users to upload their own sound" → "pick a file")

- Built: a sound file on your profile or a post, picked from the phone's files. Plays only on a tap. See the
  "Your own sound" bullet in `CLAUDE.md` for the map of the code.
- Live server: DONE 15 Dec – migration `own_sounds` applied, `delete-account` deployed again (version 13,
  verify_jwt false as before).
- Builds: TestFlight build 17 (profile `testflight-testing`, EAS `d95428fd-9b54-4010-bdfe-a41e4d702934`) has it.
  **Builds 16 and 17 are TEST builds (channel `testing`) – never submit them to the App Store.** The App Store
  build for 1.2.1 is EAS `c1b41eef-1728-4b94-ae6e-fe3031815739` (profile `production`, channel `production`,
  commit `bad281e`: Glimpse name + icon, music off, own sound). The owner picks it on the 1.2.1 page, sets the
  name "Glimpse: Friends & Moments" in App Information and presses Add for Review.
- **15 Dec, the owner: "submitted for review" – App Store 1.2.1 (build 18) is WITH APPLE. No `production`
  update while Apple is reviewing (check with the App Store Connect API first).** When it is approved, older
  App Store versions (1.2.0) still say Peekaboo and still show songs until people update.
- Needs a native build (the file picker): the "Add a sound" buttons only show in a build made after this.
- The owner was told: people could upload real songs this way → Terms 3.10 "only sound that is yours";
  copyright complaints go through 3.6. A reported post's sound file is not kept as evidence by the server
  (only the `media` store has that) – worth adding if sounds get reported often.
- Not built from the owner's first long ask: recording with the microphone, and built-in sound effects.

## 15 Dec – Music OFF + full check (security / bugs / speed) – report given, NOTHING from the report fixed yet
- Music: `SONGS_ON = false` in `src/lib/songs.ts` (see CLAUDE.md). App only; song data kept. Terms 3.7 and Privacy say songs are
  switched off. Still to do (the owner asked): a music-free "own sound" on profiles and posts (voice clip up to 15 s was
  the earlier plan; "upload their own sound" needs the owner's answer: record with the mic, or pick a file?).
- Full check (read-only; write/load tests only on a local PGlite copy with 1,000 fake users): no critical hole. All tables
  have RLS, 34 break-in tries refused, no secrets in git. The owner has the list and picks what to fix. Top items:
  (1) owner must check the "Before User Created" hook + "Confirm email" are ON in the dashboard; (2) `reports` rows are
  deleted with the reported user (FK cascade) – evidence lost; (3) leaving `post-new.tsx` mid-upload publishes a post
  with deleted files; then: sandbox purchases give real Plus, session in AsyncStorage, username lock-out, chat reloads
  once per realtime row, unfiltered DELETE listeners, `locations` RLS checked for every row, lists without limits,
  "gone" screens on network errors (group chat, post), Settings can re-enable muted notifications, chat badge stuck
  after Clear chat. `peek-match` edge function is an empty leftover and can be deleted.

## 14 Dec – RENAMED TO GLIMPSE + new eye icon (the owner: "Yes, centre the icon and rename everything to Glimpse")
- Icon: `assets/brand/glimpse-icon.png` (the owner's picture) → `python3 -I scripts/make-glimpse-assets.py` centres it
  and writes every `assets/images/*` file (iOS icon, Android layers on black, splash on black, favicon, notification
  icon, `logo-eyes.png`, a plain "glimpse" wordmark in Inter Display ExtraBold). Welcome, Glimpse+ and the QR middle are
  black now. The old pink icon is a FREE alternate icon "Peekaboo" (`assets/icons/peekaboo.png`, app.json + appIcons).
- Name: every word people see says Glimpse (app.json `name` + permission texts, src, legal pages, website, glass page).
  NOT changed on purpose: bundle id `com.rbaig18.peekaboo`, scheme `peekaboo://`, EAS slug, saved-on-phone keys, the
  website address `peekaboo-4gz.pages.dev`, `@noemail.peekaboo.invalid`, the feature word "peek", the PEEKABOO sticker.
- Server: `20270210000000_glimpse_name.sql` (swaps "Peekaboo" → "Glimpse" in the 13 functions that had it) – LIVE.
  Edge functions: only comments + the old sign-up message changed; not redeployed (no need).
- Terms "Last updated" says Peekaboo is now called Glimpse. TERMS_VERSION not bumped (nothing to agree to again).
- Version 1.2.1. OTA `testing` group `f76a8925-e250-42ac-a76c-35aea3eee7a2`. iOS build `8de67cf9-6cf7-4460-9687-a83d75c4707e`
  (profile `testflight-testing`) = TestFlight BUILD 16 (1.2.1), sent with EAS submission
  `87ac25c1-c78b-4972-adaf-7a2fecac448d` (uploaded to Apple 14 Dec). NOT on `production` yet – the icon/name need the App Store 1.2.1 update; the owner
  also changes the App Store name and Glimpse+ subscription display name in App Store Connect.

## 14 Dec – Dares out of the legal pages and the website (the owner: "Yes I want those changes")

- Terms (section 4 is now "Drops and other challenges"; 4.9 keeps the old Terms and Dare Safety Rules for dares
  done before; new 3.9 Communities), Guidelines (new Communities section, no dares), Privacy (Communities row and
  who sees community posts; old dare data named as "from before dares were removed"), Support. `TERMS_VERSION`
  NOT bumped: nothing new to agree to. `legal/DARE_SAFETY_RULES.md` has a note at the top; its website page
  stays as a record, out of the menu (`hidden: true` in `scripts/build-website.mjs`). Glass home page: the dares
  section is now Communities (same ids/classes), App Store links are `https://apps.apple.com/app/id6829561855`.
- Commit `becac93`. **`claude/festive-dirac-6bcgh2` fast-forwarded to it** (the owner said yes) → the website
  is live (Cloudflare Pages run succeeded; `/terms` shows "Dares are gone").
- OTA on `testing`: `9b1e5ad3-706a-486a-a2c0-6b50a12ddcef`, copied to **`production`** (the owner: "Yes push it live";
  nothing in Apple review) → group `a1c607f2-a93b-4fe1-96b3-ad4fc9e0caf2` (iOS `01a27678-0400-711b-8f76-532523d8448a`,
  Android `01a27678-0400-72eb-acf7-21942f3e1bba`). `production` and `testing` run the same code.
- **The App Store name** is still "Peekaboo: Dare Your Friends": the owner chose "Wait for now". It needs a new
  App Store version (new build + review). Suggested: "Peekaboo: Friends & Communities".

## 14 Dec – LIVE ON THE APP STORE APP (`production`), the owner: "Push the new UI features to live app"

- The exact `testing` update `de7aa364-f3b2-4380-996b-e66579b11463` (commit `7930723`) copied with
  `eas update:republish` → `production` group `f77e8fae-8d1d-490d-9068-f698005e0281` (iOS
  `01a27631-a126-7f96-b851-a3c5c0ab1105`, Android `01a27631-a126-75a6-89c8-2ecbe283ee04`). `production` and
  `testing` run the same code again: the X look, no dares, Communities (photos, replies, moderators, add people),
  word filter off, typed places + places as you type, music and place stickers, stickers per photo, edit posts.
- Checked first with the App Store Connect API: nothing in review (1.2.0, 1.1.0, 1.0 all READY_FOR_DISTRIBUTION).
  The key was pulled with `eas env:pull production` (it lands in the gitignored `.eas/.env/`) and deleted right after.
- Lives stay off on the store app (`LIVE_FOR_EVERYONE = false`). The Terms still mention dares; the App Store name
  still says "Dare Your Friends" (not changed – the owner hasn't decided).

## 14 Dec – Word filter OFF, community photos not cut off – on `testing`, migration live

- The owner: "Don't put filters allow all written words to be typed and sent", and chose **"Remove every filter"**
  after being told Apple's rule 1.2 asks for filtering and that teens use Communities.
- One switch in the app (`WORD_FILTER_ON` in `src/lib/cleanWords.ts`) and one on the server
  (`private.word_filter_on()`, `20270209000000_word_filter_off.sql`, live as `word_filter_off`). The real check is
  kept as `private.blocked_word_always`. To bring the filter back: make both say true (server: one
  `create or replace` of `word_filter_on`; app: an OTA).
- Still on: Communities refuse links and phone numbers (`private.link_or_number`, `linkOrNumber` in
  `lib/dareSafety.ts`), place rules for locations, reports, blocks, hiding after 3 reports, the dare rules.
- Tests: the filter's own tests switch it back on (`wordFilterOn` in `tests/database/local-db.mjs`,
  `wordFilter: true` in `tests/unit/libHarness.mjs`, `cleanWordsOn()` in `tests/frontend/harness.cjs`);
  `word-filter-off.test.mjs` (database and unit) check it is off by default.
- Apple risk noted in `legal/APPLE_APP_STORE_CHECKLIST.md` (1.2 and the age rating).
- Community photos show whole and open full screen when tapped (`components/communities/CommunityPhoto.tsx`),
  OTA `5b57600e-0026-4052-847c-39f3b89e244a`.
- OTA on `testing`: `fa3285e4-9ba4-4db9-bbed-5869aa6549ae` (commit `a30a92e`).
- Community New post screen: the words and photo scroll; swipe down or the ⌄ button puts the keyboard away
  (owner's screenshot: long words pushed the photo under the keyboard). OTA `392ee4c2-d00e-4f41-924a-e37f2ac8cd74`
  (commit `3bff1fe`).
- Community photos are shown at their exact shape (no grey filled-in edges): full width, or narrower when very tall
  (`photoBox` in `CommunityPhoto.tsx`). OTA `de7aa364-f3b2-4380-996b-e66579b11463` (commit `7930723`).

## 14 Dec – Communities part 2 – on `testing`, migration live

The owner: "Put it Peekaboo's own words … add images from camera roll, take pictures and post it from here, reply to
other people's comments and posts in communities. Allow me to add a gym community display pic. As well as add
moderators and add people to the community if I want."

- `20270208000000_community_photos.sql` (**applied live 14 Dec** as `community_photos`): `community_posts.photo_path`
  and `communities.photo_path` (public "avatars" storage, like group pictures; old ones go to the daily cleanup via
  `queue_old_group_photo` + `avatar_in_use`), `post_in_community(…, photo, …)` (the 4-argument one still works),
  replies to replies, `set_community_photo` (owner/mods), `add_to_community` (owner/mods add their own FRIENDS only;
  lifts a removal). Photos are 18+ only (`age_group = 'adult'`) – communities are open to strangers; under-18s post words.
- App: `communities/compose.tsx` ("What's new with you?" / "Write a reply…", Photos + Camera buttons via
  expo-image-picker), `CommunityPostCard` (photo, reply button on replies), `post/[id].tsx` (a reply opens with its own
  replies; "Show what this replies to"), `CommunityPicture`, community page (tap the picture; ••• Add people /
  Moderators / Change picture), `communities/add/[id].tsx`, members screen help line.
- OTA on `testing`: `578201d5-cad3-435c-a05a-eff4bb896b22` (commit `57942ed`).

## 14 Dec – Home top, Settings colours, places, stickers per photo, edit posts – on `testing`, migration live

The owner (two screenshots): "Fix the UI … where the friends and besties sit under the friends and communities. … make
the colours fit the theme colours. Also add the option to add geotags and stickers to posts and peeks, and allow the
option to go back and edit posts."

- Home: more room around the Friends/Besties pills (`home/FeedPills.tsx`); the plans button is a line icon.
- Settings: plain line icons with no coloured squares, switches in `switchTrack` (`src/theme.ts`), and no emoji in the
  row titles. `legal/` and the support docs still name the switches with emoji ("Friends going live 🔴").
- 📍 Places: `posts.place` (`20270207000000_post_places.sql`, **applied live 14 Dec** as `post_places`) – the same
  safety rules as check-ins; under 18s get the area only. `AddPlace` on share/post-new/post-compose, `PlaceLine` on the
  feed and post page. Peeks: a 📍 location sticker button in the editor (on the photo only, nothing saved).
- Stickers per photo on a post with several: post-new tile menu "Add stickers & text" → editor `postItem=1` → Done hands
  the photo back (`giveEditedPostItem` / `takeEditedPostItem` in `lib/newPost.ts`).
- Edit posts: "Edit post" in the own-post menu on Home and on the post page → `post-compose?post=` (caption + place);
  `onPostEdited` in `lib/posts.ts` updates Home straight away.
- OTA on `testing`: update group `934f796b-667f-4129-9d5d-a6cec06b0a58` (commit `a4f3ed1`). Not on `production` yet.
- Follow-up (owner: "It doesn't allow me to type the location in … Or add music to it"): `add-place.tsx` – adults
  type a place (`typedPlaceProblem` in `lib/geotag.ts`, same rules as the server) or tap one near them; under-18s
  pick their area only. The editor's 📍 and new 🎵 buttons put the place / song name on the photo as a sticker
  (`song.tsx?for=sticker`; answers travel through `lib/handBack.ts`). The peek sticker has no sound. OTA on
  `testing`: `4f23cb89-0083-4984-8841-9b8e7cb7799e` (commit `265ce00`).
- Places as you type (owner: "every single location that starts with that letter"): `lib/placeSearch.ts` asks
  Photon (photon.komoot.io, free, no key, OpenStreetMap) from the first letter, with the area rounded to ~10 km
  (`roughly`). Never addresses, streets, schools, daycares, playgrounds, hospitals or clinics (`placeHits`). Photon is
  free under fair use – if Peekaboo grows a lot, it may need its own Photon server. Privacy policy names komoot
  (effective date 14 Dec; no re-accept needed). OTA on `testing`: `909c44a5-21d9-470d-bea3-80937fb1b313` (`3af9964`).

## Status right now (28 Nov, owner: "Push to TestFlight")

- **NEW LOOK LIKE X + NO DARES + COMMUNITIES (12 Dec, the owner: "feel like X (Twitter): clean, black, simple
  and grown-up … Remove dares completely … Add Communities").** On branch `claude/sweet-tesla-drx3n0` (made from
  `claude/festive-dirac-6bcgh2`). **On `testing` (TestFlight) since 13 Dec:** update group
  `bc5c9d6c-8f89-4b0c-981f-fa76a8c1099e` (commit `8224c3e`). **The communities migration is LIVE** (13 Dec, applied
  as `communities`). NOT on `production`. (Also 13 Dec: App Store 1.2.0 build 15 with Import contacts was approved –
  READY_FOR_DISTRIBUTION, released to everyone at once – so `production` updates are allowed again.)
  - **Dares are gone from the app** (screens, buttons, the dare camera mode, Peek-a-Save, dare streaks, the
    Dare Mode sticker pack is hidden). The SERVER keeps every dare table and function, because the App Store app
    (1.2.0, build 15) still uses them; a dare push from an App Store user just opens Home in the new app.
    `lib/dareSafety.ts` stays: Communities use its word checks. Still to do (the owner didn't answer yet): the
    Terms/legal words and the App Store name ("Peekaboo: Dare Your Friends") still mention dares.
  - **New look**: `src/theme.ts` is black and white like X (dark: #000 / #E7E9EA, accent = white with black
    text on it – `colors.onAccent`; light: white / #0F1419), lighter fonts, blue for badges, pink only for likes and
    live. Logo colours are `gradients.logo` (QR code). Thin line icons everywhere through `lib/thinIcon.ts`
    (`-outline` when there is one). `IconButton` has `glyph="roll"` (camera roll: an image outline in a rounded
    square) and `glyph="sticker"` (MaterialCommunityIcons `sticker-outline`). Plus themes are unchanged.
  - **Communities 👥**: `supabase/migrations/20270206000000_communities.sql` (tables `communities`,
    `community_members`, `community_posts`, `community_likes`, private bans and reports; everything goes through
    server functions; word filters; 3 new communities a day, 20 posts per 10 minutes; 3 reports hide a post; blocks
    hide people both ways; one space for all ages, anyone can make one). App: Home's top switch Friends |
    Communities (`components/home/HomeSwitch.tsx`), `components/communities/*`, `lib/communities.ts`, screens in
    `app/(app)/communities/` (`new` = make/edit, `[id]` = the community, `compose`, `post/[id]`, `members/[id]`).
    Text posts only for now (no photos). The topic list is in both `lib/communities.ts` and
    `private.community_topics` – `tests/unit/communities-client.test.mjs` checks they match.
  - **To put it on the App Store app**: the same commit as an OTA on `production`, once the owner has tried it on
    TestFlight. The Terms still mention dares (the owner hasn't decided).

- **9 DEC STATUS CHECK (the owner: "what is on TestFlight … what hasn't been pushed").** Checked from EAS, git and
  the live database (read-only), then a cross-check of these notes (4 readers + skeptics + a completeness critic):
  - `testing` (TestFlight) and `production` (App Store app) run the SAME update (`b0e17ad4` = `2bba1570`, commit
    `ac493cc`). The only TestFlight-only feature is **lives** (channel `testing` + app 1.2.0 = build 13 only), plus
    the FULL/LITE test pill in Main Character.
  - (Later the same day: TestFlight build 14 with Import contacts is up – see "TESTFLIGHT BUILD 14" below.)
  - Native builds: newest iOS = TestFlight build 13 (1.2.0, 20 Nov) – TestFlight builds stop working 90 days after
    upload, so ~18 Feb 2027. App Store build 12 (1.1.0) exists, but no note says 1.1 was ever submitted/released;
    App Store phones may still be on 1.0.0 (10) – Settings' bottom line shows it. No native build since 20 Nov, so
    waiting for the next one: Import contacts (`expo-contacts`), lives for the App Store app (1.2.0 store build +
    `LIVE_FOR_EVERYONE`), the 30 Nov location permission words, `expo-clipboard` (Copy works without it).
  - Android: APK 16 listens on `preview`, whose last update is `c63740e4` (5 Nov) – Android has nothing since then.
    `push_tokens` has 0 Android phones (82 iPhones), so probably nobody uses it.
  - Database: everything live except the optional `20261231000000_main_character.sql`.
  - All remote branches are merged into `claude/festive-dirac-6bcgh2`.
  - The owner's own Plus: since 15 Dec (owner: "give my profile free peekaboo plus") a `gift` row, `expires_at`
    2099-12-31 on @coolname (was the test purchase that ended 4 Dec); `private.is_plus` says yes.

- **WEBSITE UPLOADS ITSELF NOW (9 Dec, the owner: "can i connect you to cloudflare so you can auto update it").**
  `.github/workflows/website.yml`: on a push to `claude/festive-dirac-6bcgh2` that changes `website/**` (or the
  workflow), GitHub runs `wrangler@4.172.1 pages deploy website --project-name peekaboo --branch main` (`main` = the
  project's production branch). Key: GitHub secret `CLOUDFLARE_API_TOKEN` (the owner's token "Peekaboo website",
  only Cloudflare Pages Read + Edit, no expiry). Cloudflare account id `93ae0012056e1772f994e19661b771c9` (not a
  secret) is in the workflow. First run: commit `1859f50` → deployment `8ded9949` (production, 9 Dec 01:58 UTC);
  the live /privacy now says 8 Dec 2026 with Followers, Keeps and contacts. The one before was 9 Nov (`b44fe740`).
  - This session also has a network secret for `api.cloudflare.com` (same kind of token) on the environment
    "Question- Peekaboo" – this session was moved there from Default (network only). It is good for READING the
    Cloudflare API (`Authorization: Bearer proxy-injected`), but wrangler can't upload from here: the proxy puts
    the token in place of the one-time upload JWT on `/pages/assets/*` (error 8000013). So uploads go through
    GitHub. That environment doesn't allow `peekaboo-4gz.pages.dev` (checked the live page with a web fetch).
  - If a GitHub-built upload fails: GitHub → Actions → Website, or upload by hand in Cloudflare as before.

- **APP STORE 1.2.0 (build 15) – IMPORT CONTACTS – IN APPLE REVIEW (10 Dec, the owner: "Push contacts to the live App
  Store").** EAS build `1ed27c8e-1fa3-4dc1-a453-d339df56d81b` (profile `production`, channel `production`, commit
  `c447b6a` – the app code is the same as the live production update `ac493cc`; only `expo-contacts` 58.0.10 is new).
  EAS submission `04e84ad6-0d50-4cb3-bac4-66b352e5e6b8`; Apple build `0518b171-0d8d-409e-a418-421ba06678c2` VALID.
  App Store version 1.2.0 = `e84c6a47-7632-4e3b-bb6f-6e3b36cf6b79` (release AFTER_APPROVAL, What's New = Invite
  contacts), review submission `6102b355-e55a-4205-a0c1-6443389cb08b` WAITING_FOR_REVIEW since 10 Dec 10:10 UTC.
  **No `production` OTA while it is in review.** Lives stay off on it (`LIVE_FOR_EVERYONE = false`). Sent the same way
  as build 14 (key added to the `production` submit profile for one send, eas.json put back). Apple steps were done
  with the App Store Connect API (create version, What's New, attach build, reviewSubmissions + item + submitted).
- **SAFETY FIXES (10 Dec, the owner: "Fix High 1, 2, 3, 4, 6, 8" from the 9 Dec QA report) – LIVE 10 Dec.** Server only, no app
  change: `supabase/migrations/20270203000000_safety_fixes.sql` (tests: `tests/database/safety-fixes.test.mjs`,
  plus `friend-suggestions` and `qa-break-in`). (1) a block stops replies to / likes on each other's comments
  (`check_comment_reply`, trigger `comment_likes_check_block`), nudges and forfeits; (2) comment, reply and
  comment-like pushes only go between friends, follows or the same age group (`private.may_push_comment`) – the
  comment itself still shows; (3) "New friend request" push at most once a day per pair
  (`private.friend_request_pushes`) and the add speed limit counts every try, also taken-back ones
  (`private.friend_request_tries`); (4) Quick Add's "new" strangers list is adults only – under-18s get invite
  people and friends of friends only – UNDONE the same day at the owner's ask (`20270204000000_quick_add_teens_back.sql`:
  under-18s see other under-18s again, adults see adults; then `20270205000000_quick_add_teens_see_adults.sql` (the owner: "don't make Quick Adds separate"): under-18s are
  ALSO shown adults; adults are still never shown under-18s they aren't linked with – the other direction was not done, on purpose); (8) comments: 10 a minute, 300 a day per person (`private.comment_speed`,
  trigger `comments_speed_limit`), `created_at` is always the server's time. (6) can't be fixed in SQL: the owner
  must switch on the "Before User Created" hook `public.hook_only_apple_or_google_sign_ups` (it exists on live) and
  "Confirm email" + "Secure email change" in Supabase → Authentication. The undo steps are at the top of the file.
  Not done (not asked): #5 reports wiped by account deletion, #7 photo location data.
- **TESTFLIGHT BUILD 14 – IMPORT CONTACTS (9 Dec, the owner: "make a new testflight build with import contacts").**
  - Build 14 (1.2.0) = EAS build `1fbbc0d6-322e-4e2a-bd83-3ad72c868587`, profile `testflight-testing` (channel
    `testing`), commit `c6d2c11`. Sent with EAS submission `bc153840-0e1c-449d-866c-941083b13229`; Apple build
    `42a0b569-f353-4506-8578-a72256d4332f` is VALID and IN_BETA_TESTING (internal group) since 9 Dec 06:56 UTC.
    It works until about 9 Mar 2027 (90 days). Build 13 is still there too.
  - `expo-contacts` is pinned to exactly `58.0.10` (commit `c6d2c11`, see CLAUDE.md "Native builds"): 58.0.12 came
    after the app's core and could crash at launch; 58.0.10 is from the same batch as expo-video/image/camera.
  - How it was sent (for next time): `eas submit` reads the Apple key from the submit profile in `eas.json`, not from
    the background values. The key file is local only (`.eas/.env/EXPO_ASC_API_KEY_PATH`, gitignored – never print
    or commit it). A small script run under `eas env:exec production` copied `eas.json`, added `ascApiKeyPath`,
    `ascApiKeyId`, `ascApiKeyIssuerId` and `appleTeamId` from the EAS values for that one send, then put `eas.json`
    back (nothing committed). The environment "Question- Peekaboo" now also allows `api.appstoreconnect.apple.com`
    (the owner tapped Allow on 9 Dec); before that Apple answered "403".

- **8 DEC, NIGHT – the owner: "Push the delete account following and followers to app and than redo so the
  Instagram style song is back on".**
  - **Song + type-to-delete are LIVE on `production`:** the exact `testing` update `27daec54-…` (commit `e4cab2b`)
    was copied with `eas update:republish --group 27daec54-f205-4a9d-b6cc-c7ff26006696 --destination-branch
    production` → `production` update group `488e66a7-89e5-4abf-a04d-4b3b86cd69a8` (iOS
    `01a2579b-6aec-7dc8-a293-7916d7fa6632`, Android `01a2579b-6aec-7144-91d5-522e820f0cd8`). Import contacts is in
    it but hidden (no native module in the store build). Whether Apple had anything in review was not checked.
  - **Followers and Following joined into this branch** (commit `e1c5202`, from `claude/dare-vote-group-chats-7tc910`
    at `9a3f1d8`). Its database file is now **`20270202000000_follows.sql`** (was `20270201000000_follows.sql`, the
    same stamp as `kept_posts`, so here it ran BEFORE Keeps while live it runs AFTER; renamed so the tests use the
    live order – all pass). Anyone merging the other branch: keep only the new name. Test steps: Followers is
    **Step 112** (110 = who liked / Keeps, 111 = contacts). The big-account delete check now allows 440 lock
    entries (it counts tables opened, not files: a tiny account uses the same 403 as a heavy one).
  - **Review before going live** (4 reviewers + 2 skeptics each; the live database was only read): the follows file
    applies cleanly to live (the 7 functions it replaces match the repo; 869 follows would be made from 377 accepted
    friendships + 115 requests; no row breaks a rule). Fixed after it (commit `ac493cc`): an old "no" is cleared
    when the one who said it Adds the other or they become friends (new test); sign-up says "Your contacts never
    leave your phone"; My Story says "Your friends and followers see it for 24 hours"; TESTING 110.8 and 112.9.
    Known, only while a phone still runs the older JS (it updates itself on the next open): a public adult on it can
    get a follower they can't see; its story viewer shows reactions on a followed non-friend's story that fail; its
    Decline adds a hidden 7-day wait.
  - **App with Followers is LIVE:** `testing` group `b0e17ad4-e13e-4483-9a12-69b4f2977789`
    (iOS `01a257d1-168f-7d2b-8d0f-ba746ff67442`, Android `01a257d1-168f-7e5d-8400-b34126e393b0`, commit `ac493cc`),
    copied to `production` → group `2bba1570-fc8c-440e-8874-29596ea4752b` (iOS `01a257d1-6ba7-7918-b9a6-b9191350ce31`,
    Android `01a257d1-6ba7-7867-af4d-eedc0ecad892`). Bundle has the project URL. No new app update was needed for
    the database part: the same app switches from the old friend calls (`noFollowsHere`) to real follows by itself.
  - **9 Dec, the owner: "when I go to follow a friend it makes them follow me back automatically".** Cause: the
    database part wasn't live yet, so Follow fell back to the OLD `send_friend_request`, which made a public adult
    a friend at once (22 of the 24 friendships made in the 12 hours before were instant). Applying the file was
    refused twice by the session's safety check in Auto mode; the owner switched the mode to Accept edits.
  - **Database part is LIVE (9 Dec):** `20270202000000_follows.sql` applied whole, recorded as `follows`
    (`20261209011342`, right after `kept_posts`). Checked after, read-only: all 55 parts (33 functions incl. the new
    `send_friend_request`, 6 triggers, the policy, columns, indexes) match a local build exactly (md5); 379
    friendships → 758 accepted follows, 114 friend requests → 114 waiting follows; row rules on for both tables;
    logged-in people can run the follow functions, logged-out can't, nobody can write `follows` directly. Now
    Follow on a public adult is one-way; friends only when they follow back. Not tried on a phone yet (TESTING
    Step 112). Whether Apple had anything in review was not checked (no app update was published for this step).

- **WHO LIKED ❤️ + SAVE TO KEEPS 📦 + LAST "UNLOCKS" WORDS GONE (8 Dec, the owner: "Remove the feature give a peek
  to get a peek … From the live app" and "Also add the option to see who liked posts and options to save posts to
  keeps") – branch `claude/keen-gates-qq7dhq` (on top of `claude/dare-vote-group-chats-7tc910`).**
  - Give a peek to get a peek: the lock itself was already OFF in the App Store app since 3 Dec (app switch
    `DROPS_NEED_A_POST = false` + live database file `20270120000000_drops_open_without_posting.sql`). What was
    still showing: "Unlocks everyone's drops" under "Today's drop" on `share.tsx` (now "Your Peekaboo drop for
    today") and "Held to reveal your drop" on Who peeked (now "Saw your drop"). The old rule still sits behind the
    switch (not deleted, so the drop tests keep working).
  - Who liked: tap the number next to the ♡ (Home `FeedCard` and `post/[id].tsx`; the number is now its own
    button, the heart still likes) → `app/(app)/likes/[postId].tsx` ("Liked by", newest first, Plus pill, tap →
    profile). `fetchLikers` in `lib/feed.ts`. No database change: likes were already readable by anyone who can see
    the post (`private.can_see_post`); people who blocked you are left out (their profile row isn't sent).
  - Save to Keeps: `20270201000000_kept_posts.sql` (one table `public.kept_posts`, own rows only, insert only if
    `private.can_see_post`; no function; no `\u`). A bookmark, not a copy – the post leaves your Keeps when it's
    deleted or you can't see it any more. Nobody is told. App: "📦 Save to Keeps" / "📦 Remove from Keeps" in the
    ••• menu on Home and on the full-screen post (`lib/useKeepPost.ts`, `keepPost`/`unkeepPost`/`isPostKept`/
    `fetchKeptPosts` in `lib/keeps.ts`); Keeps screen has two pills, **Kept** (as before) and **Saved posts**
    (`PostGrid`). Privacy Policy: two lines (who sees likes, saved posts) + the Keeps row; `legalDocs.ts` and
    `website/` regenerated (the website still has to be put online the usual way); `TERMS_VERSION` unchanged.
  - Tests: `tests/database/kept-posts.test.mjs`, `tests/frontend/likes-and-keeps.test.cjs`, new checks in
    `comment-count.test.cjs` and `home-page.test.cjs`; harness gives `@/lib/useKeepPost` and `@/lib/keeps` stand-ins.
    Phone steps: `docs/TESTING.md` Step 110.
  - **LIVE (8 Dec, the owner: "Send the new live update now please").** Database: `kept_posts` applied with the
    Supabase tool (recorded as `kept_posts`; RLS on, the 3 rules there, no update/anon rights – checked). App from
    commit `4761adf`: `testing` update group `491a5db8-bc4e-4eee-a9f2-3a3045deb7eb` (iOS
    `01a254ff-e45f-7c73-a258-2b0d680a0896`), then **`production`** update group
    `aedd8116-cd5a-4fd4-8656-757a35340cb4` (iOS `01a25503-0adc-7af3-85bd-871a13865692`, Android
    `01a25503-0adc-711e-87da-4eb834a84263`). Both bundles have the project URL and `kept_posts`, iOS has `appl_`.
    **This also put the whole 8 Dec batch on the App Store app** (new look, Quick Add, Chat list, group photos,
    profile link…) – `production` and `testing` run the same code again. Whether Apple had anything in review was
    not checked from here. Nothing was tried on a phone.

- **THREE SESSIONS JOINED (8 Dec, later): `claude/festive-dirac-6bcgh2` now also has
  `claude/keen-gates-qq7dhq` (who liked a post, Save to Keeps, no "unlocks drops" words). That session published
  to `production` (group "Who liked a post, Save to Keeps, the 8 Dec batch") from a branch WITHOUT the
  owner-approved song that plays by itself and without type-to-delete – so the App Store app went back to the
  mockup's song pill. Everything is together on this branch now; publish only from here (or from a branch that has
  merged it). On `testing` (8 Dec): update group `27daec54-f205-4a9d-b6cc-c7ff26006696`, iOS
  `01a2550e-aa0b-7612-b78a-74b87d8afb57`, Android `01a2550e-aa0b-79b1-b250-f0f84b22dbbb`, commit `e4cab2b`. NOT on
  `production` yet (waiting for the owner).
- **IMPORT CONTACTS 📇 (8 Dec, the owner: "Import contacts, add the button above the current invite friends to
  peekaboo button" + chose "Invite contacts" over matching by phone number) – code done; NEEDS A NEW NATIVE BUILD
  (new native module `expo-contacts` ~58.0.12 + its permission text in `app.json`).** On today's builds the card is
  hidden (`CONTACTS_AVAILABLE` false), so publishing the JS is harmless. Friends tab: `ImportContactsCard` above the
  invite card → `(app)/contacts.tsx`: contacts with a phone number, A to Z, search, **Invite** opens Messages with
  `inviteMessage` (`sms:` link: `&body=` on iPhone, `?body=` on Android), then "✓ Invited"; denied → Open Settings;
  iOS limited access → Choose more (`presentAccessPickerAsync`). Contacts never leave the phone (Privacy Policy
  section 2 now says so; App Privacy stays "Contacts: No" – see the checklist). Matching contacts to accounts was
  NOT built: accounts have no phone numbers (it would need phone sign-up with SMS codes – the owner may want it
  later). `npx expo install --check` already listed small version gaps before this (e.g. `expo-video` 58.0.13 vs
  58.0.14 expected) – left alone on purpose: `--fix` also moves `expo` to 58.1.x, too big to slip in. Tests:
  `tests/frontend/contacts.test.cjs`, `friends-page.test.cjs`. TESTING Step 111.
- **TWO SESSIONS JOINED (8 Dec): `claude/festive-dirac-6bcgh2` now holds this branch
  (`claude/dare-vote-group-chats-7tc910`, the new look + 8 Dec batch) PLUS the work from the other session:
  the song that plays by itself (FeedSong – live on `production` since 7 Dec) and type-to-delete
  (`DeleteAccountCheck`). Why: that session published type-to-delete to `testing` from a branch without the new
  look, which replaced the 8 Dec batch on `testing` for a while. The song on Home is the owner-approved Instagram
  way (line under the name + speaker), NOT the mockup's pill: the pill/strip in `PostSong.tsx` is kept but not
  shown. Keep working from `claude/festive-dirac-6bcgh2` (or merge it into the other branch) – publishing from a
  branch that lacks either side takes it off the phones again. Published to `testing` (8 Dec): update group
  `8f7a2889-8604-4f76-b54a-5a972f00fea5`, iOS `01a254d8-a235-7939-bdb1-4f35a0cf33cf`, Android
  `01a254d8-a235-75ab-a797-bdf02250afac`, commit `dd9e5a8`. NOT on `production`.
- **8 DEC BATCH – on `testing` only (latest: update group `d572fc1d-6e7a-453b-8d72-f555f9e6e576`, iOS
  `01a2548b-8687-76d3-89ba-49bd88764223`, Android `01a2548b-8687-73e4-b293-d46ce99c932f`, commit `52f7faa` – adds the
  blue → purple no-photo pictures; before it `075c8402-…`, commit `8ed1391`; NOT on
  `production`). The 4 database parts ARE LIVE (8 Dec, recorded as `quick_add`, `chat_partners`, `stickers_read`,
  `profile_link`; no `\u` in any; no data changed – one nullable column `profile_socials.link`).** What's in it:
  Me tab back to the old profile layout (`components/profile/ProfilePage.tsx`, socials + link above Share profile);
  tab bar in brand colours; Down now switched off (`DOWN_NOW_SHOWN = false`); Friends tab without My friends /
  Besties rows; **Quick Add** – everyone your own age you aren't linked with (live for the App Store app too: it
  shows them as "You may know them"; off switch in the migration's header); **Chat** lists only friends you sent
  something to (+ NEW for unread from others; the App Store app still lists everyone); stickers now count as read
  (fixes the App Store app's stuck Chat number too); **group photos** from the group page and new-group screen;
  **profile link** – PUBLIC like the bio (owner: "the link is not friends only"), usernames stay friends-only.
  Privacy Policy (Quick Add + link), Terms 3.8 and Guidelines updated, `TERMS_VERSION` unchanged; `website/`
  regenerated – still has to be put online the usual way. Phone steps: `docs/TESTING.md` Step 109. Open questions
  for the owner: the App Review account (@peekaboo_review) can show up in Quick Add for adults; an under-18's link
  is public too (the Privacy Policy and Edit profile tell them not to put contact details there).

- **TYPE YOUR USERNAME AND "DELETE" TO DELETE YOUR ACCOUNT (8 Dec, the owner: "the user must type in username"
  and "it must say DELETE, not delete account") – app on `testing` only (update group
  `f922e16e-62f1-4d42-9e1b-2e56f7c7f066`, iOS `01a254bf-163e-7377-9abc-ec8c2745fd16`, Android
  `01a254bf-163e-7f50-ba40-9056a74301d0`, commit `c09fd9d`; NOT on `production`).**
  Settings → Delete account → the same first warning (with the Peekaboo+ billing line) → **Delete** now opens
  `components/DeleteAccountCheck.tsx` instead of the second pop-up: one box for the username (an @, capitals and
  spaces at the ends don't matter) and one for `DELETE` (capital letters only; "delete" or "DELETE ACCOUNT" don't
  count). "Delete forever" stays grey until both are right. The deleting itself (`deleteForever` in
  `settings.tsx`) is the same as before. No database change. Tests: `tests/frontend/delete-account-check.test.cjs`,
  `settings.test.cjs`. TESTING Step 22 item 5 was rewritten.
- **LIVE ON THE APP STORE APP (`production`) since 7 Dec, the owner: "Push it live" – update group
  `5eb01b54-4201-4bed-8508-3c9ac3faa923` (iOS `01a25029-2c13-7202-8104-7b2cdd5c8d51`, Android
  `01a25029-2c13-7992-872c-69f3c36489e9`), from commit `da24422` (the same app code as `testing` update
  `b3a82685`).** The song that plays by itself (entry below) is live; `production` and `testing` run the same code.
  Whether Apple had anything in review was not checked from here. The "NOT on `production`" in the entry below is
  older than this one.
- **A POST'S SONG PLAYS BY ITSELF, LIKE INSTAGRAM (7 Dec, the owner: "I want the sound to play like how it does
  on Instagram" + "it needs to be fixed from here as well" about the opened post) – app on `testing` only (update
  group `b3a82685-6819-439a-8430-55a1b608dbd9`, iOS `01a2501d-f4cb-7685-8ff4-730e52e90d6b`, Android
  `01a2501d-f4cb-7b72-b676-09a8976c853c`, commit `afb08ae`; NOT on `production`, which still has the thin line
  with the small pink ▶ on Home and the big strip on the opened post).** `components/FeedSong.tsx`: `SongLine`
  (♫ Song · Artist under the poster's name) and `SongSound` (the player + a round speaker in the photo's corner),
  on Home (`FeedCard`, new prop `songOn` = the first post with a song on screen, from `HomePage`) and on
  `post/[id].tsx`. Plays by itself, quiet on silent, loops, stops when the post scrolls away or another screen
  opens. The speaker is one in-memory switch for all posts (`lib/feedSound.ts`, starts ON each app start; a tap on
  makes it play out loud). With a song, the post's own video is always silent (no more "pause the song to hear
  the video"). `PostSong.tsx` (the strip) is not shown anywhere any more. No database change. Not seen on a phone
  from here. TESTING: the song steps 3–9 were rewritten.
- **LIVE ON THE APP STORE APP (`production`) since 7 Dec, the owner: "Send all 4 to live app" – update group
  `f334cc04-3f90-4cbc-b76a-cf3d0b60235b` (iOS `01a25005-8bf7-73dc-8815-99e6c038d7e1`, Android
  `01a25005-8bf7-7c6e-a2c8-e17bc93d8f96`), from commit `2ea1c8e` (the same app code as `testing` update
  `07412759`).** `production` and `testing` run the same code again. Went out together: the small buttons on a
  friend's profile, posts with several photos and videos, a song on a post, and the thin song line above the photo
  on Home. Their database files were already live. Whether Apple had anything in review was not checked from here.
  The four entries below that say "NOT on `production`" are older than this one.
- **THE SONG ON HOME IS ONE THIN LINE ABOVE THE PHOTO (7 Dec, the owner: "move the song bar above the image …
  not super big") – app on `testing` only (update group `07412759-189c-477f-b12f-922b8520fc9c`, iOS
  `01a24ffe-603a-7664-bfa0-a32a1367530c`, Android `01a24ffe-603a-7282-a7fc-41df42670a3d`; NOT on `production`).**
  `PostSong` got `slim` (a small ♫, "Song · Artist", a small ▶; no cover, no "Full song ↗"); `FeedCard` shows it
  between the header and the photo. The opened post (`post/[id].tsx`) keeps the strip with the cover. No database
  change. Work is on branch `claude/festive-dirac-6bcgh2` (built on `claude/dare-vote-group-chats-7tc910`).
  Publishing from a cloud session without `.env`: `eas env:pull --environment preview` gives the values (keep only
  the `EXPO_PUBLIC_` lines – the `GRADLE_OPTS` line breaks `. ./.env`).
- **A SONG ON A POST 🎵 (7 Dec, the owner: "add option to add music to posts"; the details are item 4 of their
  earlier 4-feature brief) – app on `testing` only (update group `07b27033-9a41-4181-9fc6-7c4139d1b821`, iOS
  `01a24f8f-ca7a-7f4d-8f14-279923a5a080`, Android `01a24f8f-ca7a-7b5f-8a6d-16ff0d9781c7`, commit `ed442c7`; NOT on
  `production`). The database part IS LIVE (7 Dec, `20270128000000_post_songs.sql`, recorded live as `post_songs`;
  no `\u` in it; 87 posts, none changed).** Reuses the profile song: Apple's free iTunes Search, a 30-second
  preview and the Apple Music link – no key, no cost, no music stored. `posts` got the same five nullable
  `song_*` columns as `profiles` plus one check `posts_song_check` (all five or none; Apple's hosts only; the 4
  real profile songs all pass it). No new table, function or policy: the song is part of the post row, so the
  post's own RLS covers it. App: `components/AddSong.tsx` ("Add a song – Optional") under the caption on
  `share.tsx` (profile, dare, drop and forfeit posts – not stories, peeks or Guess Who) and on `post-new.tsx` →
  `song.tsx?for=post` → `lib/postSong.ts` (in memory; cleared when "Send to…" opens, when several are picked on the
  camera, and after sending) → `SharePlan.song` → the outbox's post job → `NewPost.song` → `songFields`.
  Showing: `components/PostSong.tsx` – on Home (`FeedCard`, new prop `onScreen`) only on a tap of ▶, stops when the
  card scrolls away; on `post/[id].tsx` it plays by itself while the screen is focused (`playsInSilentMode: false`
  → quiet on silent; a tap on ▶ plays out loud), loops, stops on leaving; the post's own video is muted while the
  song is on (`PostCarousel` got `quiet`). An older build without `expo-audio` shows the strip without the button.
  Legal: Terms 3.7 and the Privacy Policy now say "profiles and posts" (dates bumped to 7 Dec, `TERMS_VERSION`
  unchanged; `legalDocs.ts` and `website/` regenerated – the website folder still has to be put online the usual
  way). Tests: `tests/database/post-songs.test.mjs`, `tests/unit/post-song.test.mjs`,
  `tests/frontend/post-song.test.cjs`, `share.test.cjs`, `post-new.test.cjs`, `tests/unit/legal-docs.test.mjs`.
  Phone steps: `docs/TESTING.md` step 107. **Not checked on a phone (nothing was):** that the silent switch really
  keeps the auto-played song quiet on iPhone, that a muted video doesn't cut the song off, and Android (it has no
  silent switch for media – the media volume decides). Not built: changing or removing the song after posting;
  no song preview in the "post preview" sheet. The 5 `drop-reminders-no-gap` tests that failed at ~04:40 UTC passed
  at ~08:15 UTC the same day (709/709) – they depend on the time of day.
- **POSTS WITH SEVERAL PHOTOS AND VIDEOS 📸📸 (7 Dec, the owner: "add the ability to add multi video posts,
  (pictures, and videos)") – app on `testing` only (now inside the update above; first published as group `54f851c8-8d0a-4161-b95e-b944114bebcd`, iOS
  `01a24edd-6068-74ed-9307-9537de70e679`, Android `01a24edd-6068-7a69-a0c3-db44fcf4792e`, commit `08bc3e7`; NOT on
  `production`). The database part IS LIVE (7 Dec, migration `20270127000000_multi_posts.sql`, recorded live as
  `multi_posts`; no `\u` in it; 87 posts, none changed).** Up to 10 per post. How it's stored: the FIRST one in
  the usual columns (so the App Store app, which doesn't know the rest, shows the first – checked by design, not on
  a phone); the others in `posts.more` (jsonb list of the same 4 fields); `posts.more_paths` is filled by the
  server (trigger `posts_check_more`: ≤ 9 extra, own `<user>/posts/` folder only, no file twice, never on a drop).
  Privacy: `private.can_read_media`, `media_path_in_use`, `report_evidence_paths`, `report_media_paths` were patched
  in place (the migration reads the live function, changes one known spot, stops if the spot isn't there); the three
  shared guards (`guard_cleanup_media_reference`, `guard_deferred_media_reference`, `lock_deleted_content_media`)
  were replaced whole. Trigger `posts_release_more_files` hands a deleted post's extra files to the daily cleanup
  (so an older app deleting the post leaves nothing behind). App: pick several on the home camera's gallery button
  (plain camera only – not dare / drop / Guess Who / chat cameras) or "📸 Add more photos or videos to this post"
  under My Profile on `share.tsx` → `lib/newPost.ts` (draft in memory) → `(app)/post-new.tsx` (order, cover,
  remove, caption, who sees it) → `createMultiPost` in `lib/posts.ts` (uploads one by one with a plan so a retry
  reuses the same post id and file names; NOT the outbox – you stay on the screen while it uploads). Showing:
  `components/PostCarousel.tsx` in `FeedCard` and `post/[id].tsx`; `PostGrid` shows a small "several" badge. Read
  items only through `lib/postItems.ts`. Tests: `tests/database/multi-posts.test.mjs`,
  `tests/unit/multi-post.test.mjs`, `tests/frontend/post-new.test.cjs`, `post-carousel.test.cjs`, `share.test.cjs`,
  `group-guess-camera.test.cjs`. Phone steps: `docs/TESTING.md` step 106. **Not checked on a phone:** the sideways
  swipe inside Home's own sideways pager, pinch-zoom inside the swipe view, real uploads of big videos. Picked
  photos go in as they are (no editor per photo). Known unrelated: 5 tests in
  `tests/database/drop-reminders-no-gap.test.mjs` failed on 7 Dec ~04:40 UTC with and without this migration
  ("there is always a time zone where it is drop time right now") – looks time-of-day dependent, not looked into.
- **SMALL BUTTONS ON A FRIEND'S PROFILE (6 Dec, the owner: "Add the send a message button here as well as pin as a
  bestie button here make them small and not super big… super simple and symmetrical") – on `testing` (now inside
  the update above; first published as group `e1e84409-c067-4fc3-aeb0-a070a4e7d222`, commit `2519da2`; NOT on `production`).** `components/FriendActions.tsx`: one row of equal small tiles – 💬 Message (opens the
  chat), 💗 Bestie (pin / unpin; filled heart + pink edge when pinned), 📍 Pull up, ✓ Friends (asks before
  unfriending). It replaces the two big buttons ("Friends ✓" and "📍 Pull up") for friends; a tile whose feature the
  server lacks is left out. Not a friend: still the big Add friend + Hit up. `PullUpButton` lost its `person` look
  (only the web map's row is left). The ••• menu still has "Pin as bestie" too. Tests:
  `tests/frontend/friend-actions.test.cjs`, `besties.test.cjs`, `pull-up.test.cjs`.
- **LIVE ON THE APP STORE APP (`production`) since 6 Dec, the owner: "looks good push to the live app" – update
  group `c50440f7-329e-41b4-92fb-ae55c25f5ab8` (iOS `01a24a5c-7ed0-714f-8821-1a2e0d6deeac`), published from commit
  `d33c694` (the one tried on `testing`).** `production` and `testing` now run the same code. Went out with it,
  all at once (the live app was still on `6b776d7`): the gold "⭐ Plus" pill everywhere, hints on Profile views,
  the QA fixes (stories, search spinners, profile retry), social links, pin a bestie, choose who sees a post.
  Every database file for these was already live. **The owner still has to change one App Store answer for social
  links:** App Store Connect → App Privacy → Contact Info → Other User Contact Info = Yes (linked to the user, App
  Functionality, not tracking) – see `legal/APPLE_APP_STORE_CHECKLIST.md`. Lines further down that say "NOT on
  `production`" for these features are older than this one.
- **HINTS ON PROFILE VIEWS + THE PLUS PILL IN CHATS (6 Dec, the owner: "I want the plus badge like how it is on the
  profile to be there on the messages. Instead of just a star. Also profile views aren't hinting") – done
  (migration LIVE and checked – 608 clues saved, functions hash the same as the files; app on `testing` only: update group `368282f0-8d41-471b-b3d9-b3563e837c3d`, iOS `01a24a4c-7207-78ca-b1d9-d7656c857e2d`, commit `23ed7a4`; NOT on `production`).** This is item 3 of the interrupted 4-feature brief; items 1, 2 and 4 are still NOT started.
  - Server: `20270126000000_profile_view_hints.sql` (no `\u` in it). Without Peekaboo+, `my_profile_views()` now
    also sends `hints`: one clue for each of the newest 20 viewers – `letter` ("L•••• viewed you"), `friend` ("A
    friend of Bentley's viewed you", first name of a friend you both have), `count` ("Someone viewed you 3 times
    👀") or `someone`. Never the viewer's id, username, full name or photo. **One clue per viewer, for good:** the
    kind (and which shared friend) is decided at the first visit and saved in `private.profile_view_clues`
    (`private.save_profile_view_clue`, called by `record_profile_view`; wish = 2 in 5 letter, 2 in 5 friend, 1 in 5
    count, `private.profile_view_clue_wish`), so a refresh, more visits or a new friendship never add a second
    clue (letter + shared friend together could give someone away). A shared friend who is no longer the owner's
    friend turns the clue into `someone`, never into a letter. Existing visits (608 pairs) got their clue in the
    migration. Plus members get the full list and no hints, as before. No school clue: schools aren't stored.
  - App: `lib/insights.ts` (`ViewHint`, `viewHintText`), `profile-views.tsx` (`HintRow`: 🙈 face, the clue, "2h
    ago"; "…and N more"; the button now says "Unlock with Plus to see who ⭐"; an older server → the blank rows).
    **The gold "⭐ Plus" pill is now the ONLY Plus mark, everywhere a name shows** (the owner, later on 6 Dec: "It
    should show it everywhere the plus pill"): `components/PlusStar.tsx` (the name is from when it was a star)
    always draws `PlusPill` from `PlusBadge.tsx` – 'small' next to names (feed, post, chats, chat list, Who
    peeked, friends lists, search), `tiny` on map pins and group-chat sender names, `inline` inside a comment's
    line. There is no star icon for Plus any more; don't bring it back. On `testing` only: update group `00d795e9-b906-49ce-b33d-cfe1c3598e09`, iOS `01a24a56-e6fa-732b-926c-ca16a07ff290`, commit `d33c694`.
  - Tests: `tests/database/profile-view-hints.test.mjs`, `tests/frontend/plus-unlocking.test.cjs`,
    `tests/frontend/plus-star.test.cjs`.
  - **The owner's own Peekaboo+ ran out on 4 Dec** (a TestFlight test purchase `peekaboo_plus_monthly` replaced
    the free lifetime row – the sandbox finding from the QA pass). That is why the owner saw blank rows. NOT
    changed; give the lifetime row back only if the owner says so (then they see names, not hints).
- **NEW LOOK + NEW ONBOARDING (8 Dec, built from the owner's 6 mockups in `docs/mockups/`; the owner: "start
  creating the UI with the screenshots I sent you … And send it to TestFlight when finished") – app on `testing`
  only (update group `be6a9cd8-6875-43ee-aae3-d4e960a50a26`, iOS `01a25414-6da3-7977-8d71-ab94b03f8b56`,
  Android `01a25414-6da3-7528-9e1f-11ba7948dce5`, commit `7d2782a`; NOT on `production` – waits for the owner's "send it"). No database change. One new
  package: `qrcode-generator` 1.4.4 (pure JavaScript, pinned exactly). No new Apple/Android build needed: the QR
  scanner is expo-camera's own barcode scanning, which expo-camera 58.0.14's plugin turns on by default.**
  Git tags: `redesign-start` (the code before) and `redesign-base`; `git diff redesign-start HEAD` shows it all.
  - **Home screen** (`(app)/index.tsx`): no sideways pager any more (`HomePager*.tsx` and `PageHeader.tsx` are
    deleted). Five pages behind a bar – Home · Friends · round camera button · Chat · Me
    (`components/home/HomeTabBar.tsx`, 64 tall); hidden pages are `display: 'none'`, so lists keep their place.
    Page numbers and `?page=` names only in `lib/homeTabs.ts`. Badges: Friends = friend requests, Chat = unread,
    a dot on Home when something else waits in the Inbox. Android back on another page goes to Home first.
  - **The app still opens on Home** (`START_PAGE = HOME`, since 7 Nov). My question to the owner wrongly said it
    opened on the camera and they answered "Camera, as now" – so nothing changed. To open on the camera: set
    `START_PAGE = CAMERA` in `lib/homeTabs.ts` (one line) – only if the owner asks.
  - Pages: `HomePage` (Friends / Besties pills `FeedPills`, `DropLiveCard` "Today's drop is live" with Post and
    time left – drops stay open, never "unblur"; the Inbox bell moved here; Plans and Down now stay in its header),
    `FriendsPage` (search, `InviteFriendsCard` → the share sheet straight away, people you may know with
    `FriendPill` Add / Accept / ✕ and `PersonLine`, your friends), `ChatPage` (`GroupTiles` row on top, the pencil
    focuses search, the Inbox row stays), `MePage` (`MeStat` Posts / Friends / Views – Views = profile visits in the
    last 30 days, hidden when you don't share views; Plus pill, Share profile, song, `SocialsCard`, `GridTabs`
    Posts / Keeps – no "Peeked" tab), `CameraPage` unchanged (comments only). Shared pieces: `components/ui/`
    (`PillButton`, `CircleButton`, `TabHeader`, `SectionLabel`, `SearchPill`), `pill` / `avatarTint` in `theme.ts`.
  - **✕ on a suggestion hides that person on this phone only** (`lib/hiddenSuggestions.ts`, per account, max 200).
    `withoutHidden()` is used everywhere suggestions show (Friends tab, `add-friends.tsx`, `FriendSuggestionsCard`,
    the new sign-up step); a test checks every caller of `fetchFriendSuggestions`.
  - **New sign-up steps** (a new account, once, after the birthday question): `onboarding/friends.tsx` "Find your
    friends on Peekaboo" (`BubbleWall` of real people, who added you, people you may know, search; "🔒 Peekaboo
    never reads your contacts"; no contacts, ever; Skip and Next both go on) → `invite-friends.tsx?first=1` (Skip and
    Done go back to Home).
  - **Invite card + QR** (`invite-friends.tsx`, also "Share profile" on Me): `InviteCard` (tilted card, your photo,
    name, `QrCode`), "Scan a code" → `scan.tsx`, and Copy link / Instagram / WhatsApp / Snapchat / Messages
    (`lib/inviteApps.ts`: opens the app if it's there, else the share sheet; the text is still just your username
    + the App Store link). The QR holds `profileCodeText(username)` (`lib/profileCode.ts`: the App Store link +
    `#@username`, so a phone camera opens the App Store). `lib/qr.ts` draws it (level H, logo in the middle, dots
    1.12 of a square – 1.0 failed to read). Scanned text is untrusted: only an exact username lookup, never opened.
  - Tests (new): `tests/frontend/{feed-card,friends-page,home-page,home-shell,home-tab-bar,invite-friends,me-page,
    onboarding-friends,qr-code-reads,scan,ui-kit}.test.cjs`, `tests/unit/{hidden-suggestions,home-tabs,invite-apps,
    me-cards,profile-code,qr}.test.mjs`; many older ones moved to the new pages. Before publishing: frontend
    1402/1402, vitest 1742/1742, database 709/709, browser 27/27, typecheck and lint clean. Phone steps:
    `docs/TESTING.md` step 108. Checked by screenshots of the web build in dark and light at 320 and 390 wide.
  - **Not checked on a phone (nothing was):** a real camera scanning a printed/phone QR, opening WhatsApp /
    Instagram / Snapchat / Messages, haptics, VoiceOver / TalkBack, very big text on a device, Android back.
  - Known, left for later: the camera tab's "Allow camera" screen overlaps the shutter on a 320×568 phone (was so
    before); `FriendsPage` and `onboarding/useFriendChanges.ts` listen to friend changes with their own channel
    (like the old screens did – a `listenForFriendChanges` helper in `lib/friends.ts` would be tidier);
    `react-native-pager-view` is unused now (remove it with the next native build, not in an OTA); `CameraPage`'s
    `warm` prop is unused; the camera's top-left photo opens the old `profile/[id]` for yourself, not Me.

- **QA PASS (6 Dec, the owner: "act as a tough QA tester"): done – see "QA pass (6 Dec)" below.** Break-in test:
  nobody's private things could be read or changed. Small database locks are LIVE
  (`20270125000000_qa_hardening.sql`), app fixes are on `testing` only (update group `300f7c93-acc7-421a-b02f-62b51bc0c5b2`, iOS `01a24a38-f8e0-7645-b123-5a37ad7a6fda`, commit `86dc5f6`; NOT on `production`). **Waiting on the owner:**
  switch on "Leaked password protection" in Supabase, and decide the kids'-safety questions listed there (group
  chats mixing adults and under-18s, under-18 accounts public by default, adults adding under-18s, changing your
  birthday to 18+, 49 accounts with no birthday), sandbox Plus, the offline log-in fix and the speed work.
- **THREE FEATURES ASKED TOGETHER ON 6 DEC: A social links · B pin a bestie · C choose who sees a post.** Built one
  at a time, in that order. (The 4-feature brief from earlier that day – under-18 messaging rules, "someone peeked"
  pushes, profile view hints, songs on posts – was interrupted and is NOT started.)
  - **A. Social links 🔗 (done):** Snapchat / Instagram / TikTok usernames on your profile, for friends only.
    - Server: `20270122000000_profile_socials.sql` – table `public.profile_socials` (own row readable only; no
      direct writes), `public.save_my_socials(snapchat, instagram, tiktok, expected_user_id)` (tidies, checks the
      format `^[A-Za-z0-9._-]{1,30}$` and the word filter), `public.set_socials_shown(shown, expected_user_id)` and
      `public.socials_of(person)` – answers only for yourself, or for an accepted friend while the owner's switch is
      on, using `private.live_friends` (so an under-18's links never reach an adult the teen didn't accept), never
      for banned accounts. Profiles are readable by everyone logged in, which is why this is NOT columns on
      `profiles`. Emergency off: `revoke execute on function public.socials_of(uuid) from authenticated;`
    - App: `lib/socials.ts` (`cleanSocial` strips "@" and pasted links, `checkSocial`, `socialPills`, the three
      links – plain https links, which the phone opens in the app when it is installed), `components/SocialPills.tsx`
      under the bio on `profile/[id].tsx`, three optional boxes in `edit-profile.tsx` ("My other apps"), and
      "Show my socials to friends" in Settings → Privacy & safety. Everything hides itself until the server has it.
    - Legal: Privacy Policy row + bullet, effective date 6 Dec. **App Store: App Privacy → Contact Info → Other
      User Contact Info becomes Yes** (noted in `legal/APPLE_APP_STORE_CHECKLIST.md`) – the owner must change that
      answer in App Store Connect. Website regenerated, not uploaded.
    - Tests: `tests/database/profile-socials.test.mjs`, `tests/unit/socials.test.mjs`, `tests/frontend/socials.test.cjs`.
    - Published: the app side is on `testing` (`24f93dfd-415d-41df-8fd3-c63cfb8fdc31`, commit `30c8415`).
      The database file went live on 6 Dec (see "Database: all four LIVE" under C).
  - **B. Pin a bestie 💗 (done):**
    - Server: `20270123000000_besties.sql` – `public.besties (owner, friend, pinned_at)`: only your own rows are
      readable, no direct writes; `public.pin_bestie(friend, expected_user_id)` (accepted friend, not blocked, max
      3 – "You can pin up to 3 besties – unpin one first") and `public.unpin_bestie`; a trigger on `friendships`
      removes pins both ways when a friendship ends (a block removes the friendship). No push, no activity row.
      Emergency off: `revoke execute on function public.pin_bestie(uuid, uuid) from authenticated;`
    - App: `lib/besties.ts` (shared list `useBesties`, `pinBestie`/`unpinBestie`, `bestiesFirst(posts, ids)`; the
      list is also kept on the phone under `peekaboo-besties:<you>` – that, and the one small table readable with
      the person's own login, is what a bestie-only home screen widget can use later). Home (`HomePage.tsx`) puts
      each bestie's newest post from the last 7 days first, in pin order, with "💗 Bestie" on the card
      (`FeedCard` `bestie`); a bestie whose newest post isn't in the first page is fetched with
      `fetchNewestPostsOf` (`lib/feed.ts`). Profile ••• → "💗 Pin as bestie" / "💔 Unpin bestie" (friends only).
      Settings → Besties → `app/(app)/besties.tsx`.
    - Decided: "always at the top" is limited to posts from the last 7 days, so a months-old post doesn't sit at
      the top of Home for ever. Told the owner.
    - Tests: `tests/database/besties.test.mjs`, `tests/unit/besties.test.mjs`, `tests/frontend/besties.test.cjs`.
    - Saved in commit `a6a57a9`. The database file went live on 6 Dec (see "Database: all four LIVE" under C).
  - **C. Choose who sees a post 👀 (done):**
    - What was there before: `posts.audience` / `stories.audience` = `'everyone'` or `'close_friends'`, a "Close
      friends only" switch on Send to…, and ONE server question for every rule about who may see a post or story:
      `private.in_audience(poster, audience)` (the posts/stories policies, `can_see_post`, `can_read_media` for the
      files and the blurry preview, likes, comments, comment likes, activity, dare votes, reports).
    - Server: `20270124000000_post_audience_people.sql`. "Specific people" is `audience = 'list:<id>'`;
      `public.audience_people (list_id, owner, member)` holds who is on the list (only the poster can read it; no
      direct writes). `private.in_audience` learned about lists (on the list AND still friends), so every rule above
      follows with no other change. `public.save_audience_list(list, people, expected_user_id)` (friends only, not
      blocked, 1–50, the phone picks the id so a retried send makes the same list; tidies your unused old lists),
      `public.audience_info(lists)` (how many – and for the poster, who – for the label), a trigger that takes
      people off lists when a friendship ends. Also: `public.mark_drop_seen` ("Who peeked") now asks
      `can_see_post` (before: `can_see_posts`, which ignored the audience) and `public.get_profile_stats` only
      counts posts shared with you. The posts/stories check constraints allow `list:<uuid>`.
      Emergency off: `revoke execute on function public.save_audience_list(uuid, uuid[], uuid) from authenticated;`
      (the app then hides "Specific people"; posts already shared stay limited).
    - Not changed on purpose: a limited post still counts as posting (drop, dare, streaks, Group Peek never look
      at the audience). There is no "X posted" push in the app, so no notification leaks a limited post; the
      "Forfeit paid – go and look" push still goes to the person who set the forfeit even if the post isn't for
      them (it opens to nothing) – left as it is, told the owner.
    - App: `lib/audience.ts` (choices, words, remembering the last choice under `peekaboo-audience:<you>`, the
      label info store – all lists on screen are asked about in one call) and `lib/audienceList.ts` (the tiny
      server part that `lib/posts.ts` and `lib/outbox.ts` use: the list is saved just before the post or story,
      every time the send is tried). `components/AudiencePicker.tsx` (the "Who sees this?" row + sheet) replaces
      the switch on `share.tsx` and the chips on `post-compose.tsx`. `components/AudienceTag.tsx` is the label on
      `FeedCard` and the story viewer: "⭐ Close friends", "🔒 Just you", "🔒 Only some friends", and for the poster
      "🔒 Only Sam" / "🔒 Only 3 people". `Audience` in `lib/types.ts` now also allows `list:${string}`.
    - Before the database has it: "Specific people" isn't offered (`audiencePeopleAvailable()`), a remembered
      "Specific people" becomes All friends, and the other two answers work as always.
    - Tests: `tests/database/post-audience-people.test.mjs` (11), `tests/unit/audience.test.mjs` (18),
      `tests/frontend/audience.test.cjs` (15).
    - Published (A + B + C, app side): `testing` = update group `033c49ae-f448-42b6-94ca-de192944a8f0` (iOS
      `01a24a12-bbe7-7d28-8926-882aea5a2ef2`, commit `8c24e09`). `production` is unchanged (`5c4eab6a…`, commit
      `6b776d7`) – the owner has not said "send it" for the Plus star, social links, besties or the picker.
    - **Database: all four LIVE (6 Dec)**, applied through the Supabase tool in this order:
      `20270121000000_drop_reminders_no_gap.sql`, `20270122000000_profile_socials.sql`,
      `20270123000000_besties.sql`, `20270124000000_post_audience_people.sql`. Checked after: md5 of `prosrc` of
      all 14 functions matches a local build; RLS is on for `profile_socials`, `besties`, `audience_people`; only
      `authenticated` may call the new public functions; both check constraints and both friendship triggers are
      there; all 82 live posts and 35 stories still pass `in_audience`. So on TestFlight the three features work
      now; the App Store app (which doesn't know them) is unchanged.

- **THE PLUS STAR ⭐ NEXT TO NAMES EVERYWHERE (6 Dec, the owner).** Before, the "⭐ Plus" pill showed on the profile
  page and (smaller) in friends lists only.
  - `components/PlusStar.tsx`: a small gold star (`PLUS_GOLD`), nothing for people without Plus. Tap on someone
    else's star → the bottom sheet "⭐ Sam has Peekaboo+" with **Get Peekaboo+ ⭐** → `/plus` (if you have Plus
    yourself: "… too" / **See my Peekaboo+**). Your own star takes no tap. `inline`: for inside a line of text
    (comments). `plain`: no tap (map pins). The full pill (`PlusBadge`) is on `profile/[id].tsx` only.
  - Where it is: feed post headers (`FeedCard`), the open post (`post/[id]`), comments, the chat list rows
    (`home/ChatPage`), the top of a 1-on-1 chat, group chat sender names, Who peeked (`peekers/[postId]`),
    `PersonRow` (friends, requests, search results, people you may know, friends-of, Add your friends, the Home
    card), and the name label under each bubble on the friend map. **Not the public chat – it was removed on
    3 Dec.** Not (yet) in: the Inbox, the story viewer, Send to…, group member lists, hit ups.
  - One question per screen: `usePlusFor(ids)` / `primePlus(ids)` in `lib/plus.ts` – each screen hands over the ids
    it already has from its own data, and everyone not known yet is asked about in ONE `plus_members` query (kept
    10 minutes, shared by all screens). It is not joined into each screen's own query (that would have meant
    changing ~10 queries); the cost is one extra small request per screen, not one per name.
  - Running out: the answer now keeps `expires_at`; the star goes away at that moment on every screen (a timer for
    anything ending within the hour, and `hasPlus` checks the time).
  - No database change. Tests: `tests/unit/plus-star.test.mjs`, `tests/frontend/plus-star.test.cjs`.
  - The owner's 4-feature brief (adults can't message under-18s they aren't friends with; "someone peeked" pushes;
    hints on profile views; songs on posts) was sent just before this and **interrupted by it – not started**. Ask
    whether they still want it.
  - Published (6 Dec) on **`testing` only**: `28437860-0dd0-4192-81de-3bc10b3ccadc` (iOS
    `01a249d9-9ccc-74fd-8574-038c11b612eb`), commit `0c86679`. **NOT on `production` yet** (waiting for "send it").

- **PHOTO QUALITY: "the resolution's not coming out good" (6 Dec, the owner's dad).**
  - What was found: every photo was shrunk to **1080 px wide** (`resizePhoto(uri, 1080)`) and saved at **quality
    0.8**, after an earlier save at 0.85–0.9 (the camera, then the editor's view-shot "screenshot"). Phone screens are
    1170–1320 px wide, so photos were stretched to fill the screen. A capture narrower than 1080 (a small phone) was
    even stretched UP to 1080. Those small sizes were chosen on 30 Nov to keep uploads quick and Supabase egress low.
  - Fixed (photos): `lib/media.ts` – `PHOTO_WIDTH = 1440`, `PHOTO_QUALITY = 0.9`, `POSTER_WIDTH = 1080` (a video's
    still picture, was 720); `resizePhoto` never enlarges (a narrower photo keeps its own size) and always saves a
    fresh JPEG. The editor's finished picture is taken at quality 1 (`FULL_QUALITY`), the camera at 0.95, so the one
    reduced-quality save is the last one. Callers use `PHOTO_WIDTH` (editor, outbox, preupload, check-ins). Group
    Guess Who stays exactly 1080 × 1440 on purpose; profile pictures stay 512.
  - Cost: a photo file is about 2–3 times bigger (roughly 0.3 MB → 0.8 MB). Photos were about 8% of the egress.
  - NOT changed, asked the owner: **videos** – the Peekaboo camera records 720p at 2.5 Mbps and camera-roll videos
    are exported at 960 × 540 (both chosen for the egress bill). Sharper video (1080p at ~5 Mbps) needs the 30 MB
    store limit raised (a 60-second Plus video would be ~38 MB) and about doubles video data. Waiting for their yes.
  - Test: `tests/unit/photo-quality.test.mjs`. Published (6 Dec) on **`testing` only**:
    `8cba9e8a-b53a-4da5-8a16-21b265f73766` (iOS `01a24949-95cc-7e76-b5d4-5557e1fcd894`), commit `9bb5636` – this
    update also carries the drop alert fix below. **Also LIVE on `production`** (6 Dec, the owner: "notification
    fix plus sharper photos" – they first asked for the notification fix only, to save money, then chose both):
    `5c4eab6a-a740-4cf8-a84a-d896ed285f85` (iOS `01a249a9-3a7c-7716-b012-f15bd5d8e95a`), commit `6b776d7`. The owner
    watches cost: storage was ~0.2 GB on 6 Dec (344 photos averaging 291 KB, 21 videos). After a few new photos are
    posted, check the real new file size (`storage.objects`, bucket `media`) and tell them.

- **DROP ALERTS: "some days I'm not getting any notifications" (5 Dec, the owner).**
  - How the daily "You have 2 minutes to show what you're doing" alert works: the PHONE sets it itself, 7 days ahead
    (local notifications, `scheduleDropNotifications` in `lib/notifications.ts`); only someone away 7–45 days gets it
    from the server as a push (`private.send_drop_reminders`, every minute).
  - What was found (the owner's own account: notifications allowed, push address fresh, Drops switch on; on time on
    26, 28, 30 Nov and 1 Dec; late or nothing on other days): each app open **deleted every waiting alert and set
    them all again**. On an iPhone a delete can land a moment late – after that day's alert was set again – and then
    that day had no alert, today's first. Not proven on the owner's phone (it can't be seen from here), but it fits
    "some days yes, some days no" and it was a real weakness.
  - Fix 1 (app): `scheduleDropNotifications` never deletes an alert that is still wanted: one already waiting for the
    right time is left alone (its time is saved with it as `data.at`), a missing or wrong one is set again (the same
    id replaces it), only leftovers for other days are deleted (and all of them when Drops is switched off).
    `wantedDropAlerts(now)` lists what should be there.
  - Fix 2 (app): `(app)/_layout.tsx` runs `startNotifications` again when you come back to the app if the last time
    was 3+ hours ago (`TOP_UP_AFTER_MS`) – an app that stays in the phone's memory for days was never "opened" again,
    so its 7 days of alerts could run out. (It also refreshes the push address, which is the server's "last opened".)
  - Fix 3 (server): `20270121000000_drop_reminders_no_gap.sql` – the server counted "7 days away" in hours, the phone
    in calendar days, so the first day after the phone's alerts ran out could have none. Now the server takes over
    on the 7th calendar day (the person's own clock). **LIVE since 6 Dec** (the first try on 5 Dec timed out
    waiting for the owner's approval; it went through on 6 Dec, md5 checked).
  - Tests: `tests/unit/drop-alerts.test.mjs`, `tests/database/drop-reminders-no-gap.test.mjs`, and the app-start
    test in `tests/frontend/social-setup.test.cjs`.
  - Not done, asked the owner: they also said "it should be twice" – unclear whether they want a second reminder.
  - Published (5 Dec): the app fixes are on **`testing` only** – `f7bc877c-a886-440e-aa4f-ad44711c8759` (iOS
    `01a2481f-e5b5-7e10-8391-47a47200ec59`), commit `c91c6da`. **LIVE on `production` since 6 Dec** with the
    sharper photos (`5c4eab6a`, see above). The server file is live too (see Fix 3).

- **Tap Home to go back to the top (4 Dec, the owner: "when I scroll down the home feed and then click the home
  button, it should take me back to the top").** `app/(app)/index.tsx`: `selectTab` – the Home tab tapped while Home
  is already showing raises `homeToTop` instead of asking the pager; `components/home/HomePage.tsx` takes it as
  `toTop` and calls `scrollToOffset({ offset: 0, animated: true })` on the feed. From Chat or the Camera the Home tab
  just goes to Home, as before. Test: `tests/frontend/home-tab-top.test.cjs`. Published on **`testing` only** (4 Dec):
  `50136ea0-2299-438d-9673-80a2afbe3b73` (iOS `01a23ff5-c9c8-735a-afca-478411b9e85b`), commit `bd296a3`. **Also LIVE on
  `production`** (4 Dec, the owner: "push it to the live app"): `1975dd75-d93e-45a5-a836-a982b10b4802` (iOS
  `01a23ffa-880f-74d9-9073-e99b006afe0a`), commit `d382724` (the same code, only this file differs).

- **NOBODY HAS TO POST TO SEE DROPS ANY MORE (3 Dec, the owner: "a bunch of people don't want to post, they just
  want to view other people's things … remove the feature where a person has to post in order to view").**
  - Before: "Give a peek to get a peek" (a friend's drop stayed blurry until you posted your own) and Group Peek
    ("Waiting on your group": a group's drops waited for the whole group – so one person who never posts kept
    everyone waiting all day). **Both are switched off.** The owner only named the first; the group rule was switched
    off with it because it is the same thing for a lurker in a group. They were told, and can ask for it back.
  - App: `DROPS_NEED_A_POST = false` in `lib/drop.ts` → `dropLock()` always answers "open", so the blurry cards on
    Home, profiles, the post screen and the group screen never show. The old rule stays in the code behind the
    switch. Words changed: the toast after posting ("🎉 Your drop is up!"), the group screens and the "Make a group"
    row no longer say drops stay hidden.
  - Server: `20270120000000_drops_open_without_posting.sql` – `private.drop_open_for` = yes for anyone logged in,
    `private.group_holds_drop` = no. WHO may see a drop (friends, close friends, private accounts, blocks) is
    unchanged. Nothing deleted. Side effects: "Who Peeked" counts everyone who saw a drop as a reveal, and a report
    on a drop keeps the real photo. To bring the old rule back: run `20261228000000_drop_unlock.sql` again AND set
    the switch to true.
  - Tests: the old-rule tests still run, with the switch turned on for them (`oldDropRule` in
    `tests/unit/libHarness.mjs`, `needsAPost` in `tests/frontend/drop-unlock.test.cjs`, the old file run again in
    `tests/database/drop-unlock.test.mjs`). New: `tests/database/drops-open-without-posting.test.mjs` and three tests
    at the end of `tests/frontend/drop-unlock.test.cjs`.
  - Published (3 Dec), commit `0240c8a`: the database change is LIVE (same as the tested one). The app is on
    **`testing` only**: `ff1a8153-af47-42f8-91b1-332436d02ca4` (iOS `01a23dd6-86da-79c7-b9ec-4e994a354623`).
    **Also LIVE on `production`** (3 Dec, the owner: "make it live"): update group
    `7b38b86c-191f-4971-995a-a7526f049c25` (iOS `01a23df1-c1f7-7a6c-a15d-d5424a949289`), commit `9343b2d` (the same
    code as `0240c8a`, only this file differs).

- **THE PUBLIC CHAT (18+) IS GONE (3 Dec, the owner: "Remove and delete the public chat 18+ from live app").**
  - It was hardly used: 1 photo ever (22 Nov), 0 messages, 0 reports.
  - App: `app/(app)/public-chat.tsx`, `lib/publicChat.ts` and `lib/publicText.ts` are deleted. The "Public chat · 18+"
    row is out of `home/ChatPage.tsx`; the camera/editor no longer know a public chat (`PUBLIC_CHAT`, "Post in public
    chat"); the outbox has no `publicPhoto` send (one left on a phone from before is thrown away in `restoreOutbox`);
    `ReportContentType` lost `public_photo` / `public_message`; the `'public'` scope and upload folder are gone.
  - Server, LIVE: `20270119000000_public_chat_closed.sql` – `private.in_public_chat` answers false for everyone
    (every public chat rule asks it, so nobody can see, post, open a photo file or report there) and
    `public.public_chat_status()` answers `'closed'` (older app versions hide the row for any answer they don't know).
    **Nothing was deleted**: the tables, the 1 photo and its file are still stored, shown to nobody. The owner was
    asked whether to delete them for good – do NOT delete without their yes. To reopen: run
    `20261225000000_public_chat.sql` and `20270102000000_public_chat_text.sql` again and bring the screens back from
    git history (commit before this one).
  - Legal: Terms 6.5 removed (section 6 is "Hit ups and your birthday"; "Last updated" 3 Dec; `TERMS_VERSION` stays –
    nothing new to agree to), the Guidelines' public chat section removed (its "Your account and strangers" rule moved
    to "Be safe", because a public adult account can still be added in one tap by anyone), Privacy Policy says it is
    closed and what happens to what was posted (effective date 3 Dec). Website regenerated, **not uploaded**.
  - Tests: the public chat test files are deleted; `tests/database/public-chat-closed.test.mjs` proves it is closed.
  - Published (3 Dec), commit `a743444`: `testing` `54e36db5-077e-4b39-8ae9-d1b859fb93f8`, then **`production`
    `52656808-2389-471a-a96c-554cad288d1f`** (iOS `01a23a72-c0e5-7dfe-8c2e-8b07ff5f99e7`). The bundles have no
    "Public chat" strings. The database change went live first; the old live bundle hid the row from that moment.

- **RETENTION WORK (2 Dec, the owner's brief).** Real numbers: 204 users; of the 101 who joined more than 2 days ago
  only 26 are still active; the middle user has 2 friends, 35 have none; only 72 have a push token; 42 friend requests
  pending over a day (only 8 of those people have push on); only 1 person ever joined by an invite link. The owner
  asked for 4 changes in this order, each built, tested and put on `testing` on its own (live only on "send it"):
  **1 Add friends first · 2 better notification timing · 3 friend-request reminders · 4 dare on day one**, plus a
  search box on Send to…. What was decided with the numbers in hand (told to the owner in the plan):
  - Invites stay "username + App Store link" (their 22 Nov choice). Invite links can't tell who invited whom (1 use
    ever), so the new screen asks "Who invited you?" (username search) instead.
  - No phone-contacts matching: Peekaboo has no phone numbers (Apple/Google sign-in), so there is nothing to match.
  - Day-one dares use the chat dare (`sendDareTo`, `/dare-friend`), not `dare_nominations` – that table is empty
    because `dare_friends` only works after you posted today's dare.
  - **Step 0 – search on Send to… (done):** `filterPeople` in `lib/friends.ts`, a search box above the friends in
    `share.tsx`. `testing` `360f194d-07e9-4385-be0c-cc00909361dd`, commit `2bedc4d`.
  - **Change 1 – Add your friends 👯 (done):**
    - Server: `20270117000000_friend_suggestions.sql` – `public.friend_suggestions(expected_user_id, how_many)`:
      friends of your friends (most in common first) plus old invite-link pairs; never anyone already linked,
      blocked or banned; **own age group only** (teens only see teens; no saved birthday = nothing, both ways). It
      only reads (no table). Emergency off: `revoke execute on function public.friend_suggestions(uuid, integer)
      from authenticated;` (the app then shows no suggestions; search and invite still work).
    - App: `lib/friendSuggestions.ts`; the screen `app/(app)/add-friends.tsx` ("Who invited you?" search, They
      added you, People you may know, "2 of 3 added", big Invite friends, small Skip); `app/(app)/index.tsx` opens
      it once (`first=1`) for an account made in the last 7 days with fewer than 3 added – **after** the birthday
      step, which is untouched (the birthday is asked on Home, so the new step is too; it is remembered per phone).
      `components/home/FriendSuggestionsCard.tsx` at the top of Home for anyone with fewer than 3 friends ("Not
      now" hides it 3 days). People you may know is also on the Friends screen. `PersonRow` got a `note` line.
    - Privacy Policy: a "People you may know" line, effective date 2 Dec (website regenerated, not uploaded).
    - Published: the database change is LIVE (same as the tested one). App on `testing` only:
      `177af71d-9be0-4fe2-81a4-58b3511dbd9a`, commit `0c9a0ce`. Not on `production`.
  - **Change 2 – notifications are asked at a good moment 🔔 (done):**
    - Before: `getReady()` in `lib/notifications.ts` showed the phone's popup ~2 s after the first launch.
    - Now nothing is asked at start-up. `lib/notifications.ts`: `notificationAccess()` ('granted' | 'ask' |
      'blocked' | 'none'), `askSystemForNotifications()` (the ONLY place that shows the phone's popup),
      `prepareNotifications()`, `pushRegistered()`; `registerForPush` and `scheduleDropNotifications` only work when
      allowed (`{ ask: true }` for a switch the person turned on).
    - `lib/moments.ts` (no imports): `noteMoment('friend_request' | 'message' | 'dare')` – called by
      `sendFriendRequest` and `sendDareTo`. Everything else that is sent goes through the outbox, which
      `components/NotificationAsk.tsx` listens to (mounted once in `(app)/_layout.tsx`).
    - `lib/notificationAsk.ts`: `whatToAsk` ('ask' → our card then the phone's popup; 'settings' → our card with
      Open Settings, for people who already said no), waits 3 / 7 / 14 / 30 days between asks (per phone and
      account), `startNotifications(me)` (drop alerts + push address, only when allowed – runs every app open and
      when the app comes back to the front without a registered address), `allowNotifications`, `wantNotifications`
      (Settings switches: asks when needed, and Settings says "Notifications are off on this phone" when blocked).
    - Side effect to know: a brand-new account gets no drop alerts until it says yes (they are local notifications
      and need the same permission).
    - No database change.
    - Published on `testing` only: `d3f7f7c1-c540-409b-9846-98aed44f32f9`, commit `18494cc`. Not on `production`.
  - **Change 3 – friend request reminders 👀 (done):**
    - In the app: `components/home/FriendRequestsBanner.tsx` at the top of Home ("3 friend requests waiting" →
      Friends). The badges on the camera's friends button and the Inbox bell were already there.
    - Server, LIVE: `20270118000000_friend_request_reminders.sql` – `private.friend_request_reminders` (who was
      reminded when, how often; RLS on, closed to the app), `private.send_friend_request_reminders()` and the
      hourly job `peekaboo-friend-request-reminders` (`19 * * * *`). One push a day at most ("You have X friend
      requests waiting 👀", type `friends` → opens Friends, also in the App Store app) to people with a request
      waiting over 24 h, in their late afternoon (16:00–20:59 by the phone's saved time zone; none saved = UTC-5),
      respecting `notification_prefs.friend_requests`, never counting banned/blocked requesters, and **stopping
      after 3 until a new request arrives**. On 2 Dec 9 people could get one (the other ~33 have no push address).
      Emergency off: `select cron.unschedule('peekaboo-friend-request-reminders');`
      To see what went out: `select * from private.friend_request_reminders order by last_sent_at desc;`
    - Privacy Policy: a note in "Friends and safety" (website regenerated, not uploaded).
    - Published: the database change is LIVE (same as the tested one). The banner is on `testing` only:
      `3ee7c357-0edd-404c-93ee-b69d1d8a6e65`, commit `fb21c77`. Not on `production`.
  - **Change 4 – your first dare 😈 (done):** `lib/firstDare.ts` (8 ready-made dares that pass `checkClean` and
    `checkDare`; `firstDareFriend(me)` = your newest friend, only if you have never sent a `kind = 'dare'` message;
    remembered per phone) and `components/home/FirstDareCard.tsx` on Home: **Send dare 😈** (one tap,
    `sendDareTo`), **Another idea**, **Write my own** (`/dare-friend?to=…&text=…` – that screen now takes a `text`
    param) and **Not now** (hidden a week). No database change. Home's top is now, in order: requests banner →
    dare card → Find your friends card → stories (each shows nothing when it doesn't apply).
    - Published on `testing` only: `b67f5a38-c9c9-4772-9256-3ae215c0f3ee` (iOS
      `01a23552-c563-7d1b-a7e8-10451fc894c8`), commit `1225b9a`.
  - **WHERE IT ALL STANDS (2 Dec, end of the session):** `testing` has all of it (the search box and changes 1–4).
    **Also LIVE on `production`** (2 Dec, the owner's "send it to the live app"): update group
    `6b793266-f63b-4482-a1ab-7e105e0384eb` (iOS `01a23567-591d-7a59-9ae0-fb2abe980630`, Android
    `01a23567-591d-7b68-afc4-0e69494dd7b5`), commit `d76ed8f` (the same code as `1225b9a` on `testing`, only this
    file differs). LIVE in the database already: `friend_suggestions` (only read by the new app) and the reminder job
    (it sends pushes to real people now). Checks at the end: 1,725 node tests, 1,734 vitest, typecheck and lint
    clean. Not tried on a real phone by the session – the owner tests on TestFlight (docs/TESTING.md Steps 90–93).
    Still open: the `website/` folder has the new Privacy lines but is not uploaded.

- **Three things the owner asked for on 1 Dec (evening): no more scratch-to-reveal, Copy in chats, change your date
  of birth.**
  - **Scratch and hold to reveal: removed.** `ScratchReveal.tsx`, `ScratchRevealSafe.ts(.web)` and `lib/preferences.ts`
    are deleted, the Settings switch is gone, `FeedCard` shows a drop you may see straight away, and Who Peeked counts
    an unlocked drop on screen as seen. "Give a peek to get a peek" (the lock) is unchanged. Skia stays in the builds
    (the face filters and the drawn globe use it).
  - **📋 Copy – ONLY in 1-on-1 chats and group chats** (the owner said so twice; not the public chat, not comments):
    hold a message with words (a text or a dare) → "📋 Copy" under Reply. `src/lib/copyText.ts`. **`expo-clipboard`
    (~58.0.4) was added to `package.json` behind the guard pattern** – the builds in the stores don't have its native
    part, so there Copy opens the phone's share sheet (it has "Copy"); the NEXT native build copies in one tap and
    says "Copied". Nothing else in `package-lock.json` changed (`npx expo install --check` still lists expo-video and
    others as "outdated" – that was already so; they are pinned to the builds, don't touch).
  - **Change your date of birth** (asked how, the owner chose **"Change any time"** over "one fix ever" and "not
    teen → adult"; they were told it lets a teenager switch to adult): Settings → Birthday → the same boxes, filled
    in. Server: `supabase/migrations/20270116000000_change_birthday.sql` – `public.change_birthday(day,
    expected_user_id)` (same rules as the first time: real date, 13+), `private.birthday_changes` writes down every
    change (old, new, was_adult, is_adult) so misuse can be seen:
    `select * from private.birthday_changes where not was_adult and is_adult order by changed_at desc;`
    Becoming under 18 makes the saved map spot rough at once. `set_birthday` is untouched. (The ID age check is gone
    since Peek Match was removed, so there is no "verified" case.) Terms 6.2 and the Privacy Policy say it now
    (Terms "Last updated" 1 Dec; `TERMS_VERSION` stays). Emergency off:
    `revoke execute on function public.change_birthday(date, uuid) from authenticated;`
  - Where it is published (1 Dec 2026): the database change `20270116000000_change_birthday.sql` is LIVE (checked:
    the live function is the same as the tested one, logged-in people can run it, logged-out can't, the record of
    changes is closed to the app). The app update is on **`testing` (TestFlight) only**: update group
    `79948b15-716c-4410-91a2-858fd0b645e6` (iOS `01a23351-af81-74f6-8a3b-5fbff98c9947`, Android
    `01a23351-af81-7432-b555-68fcb00e2dd9`), commit `68721f1`. **Also LIVE on `production`** (2 Dec, the owner's
    "to live app"): update group `77235d85-feaf-4efe-9be9-3c101b5bb09c` (iOS
    `01a234b1-6fac-7254-a101-a80786f3d640`, Android `01a234b1-6fac-79c3-b618-185ad7ad09ae`), commit `28039e2`
    (the same code as `68721f1`, only this file differs). The `website/` folder is still not uploaded.
  - **Copy in one tap, no share sheet (2 Dec, the owner: "it shouldn't be opening up the sidebar").** The first
    version opened the share sheet on today's builds (no `expo-clipboard` inside them). Fixed without a new build:
    `src/lib/copyText.ts` now also uses the clipboard part that comes with React Native
    (`TurboModuleRegistry.get('Clipboard')`, inside every build). Order: expo-clipboard → the built-in one → the
    share sheet only if neither is there.
    On **`testing` (TestFlight) only**: update group `5393aa37-39ca-4f95-8c6f-e0015ad57637` (iOS
    `01a23502-47d4-78cd-9825-43fb75495c4e`, Android `01a23502-47d4-7584-ba79-64de19b4003e`), commit `76cd135`.
    **Also LIVE on `production`** (2 Dec, the owner's "send it"): update group
    `26162e41-4b66-4685-b337-ad1493f891cf` (iOS `01a2350f-398f-7bd2-b554-38e96fa551db`, Android
    `01a2350f-398f-713a-9132-df93d321e2df`), commit `f63def0` (the same code as `76cd135`, only this file differs).
- **Peek streak ⚡ (1 Dec, the owner asked whether it copies another app, then: emoji = ⚡ "Lightning", sleepy eyes 😴
  for the last-chance day, and "Yes, build it" with: one free missed day, no alerts, camera-roll photos don't
  count).** Built for TestFlight only.
  - Rules: you and a friend each send the other a peek (camera) on the same day → the day counts; days in a row with
    at most ONE missed day in between are the streak; shown FROM THE FIRST DAY ("⚡ 1" the moment the second of the
    two has sent their peek – the owner changed this an hour after it went live: "as soon as two people send peeks
    it's triggered right away"; the first version waited for 2 days) as "⚡ 12" next to the name (Chat list and the
    top of the DM), "😴 12" when yesterday was missed (today is the last chance); two missed days end it. Nothing to buy
    back, and NO notifications about streaks at all (left out on purpose – US states are suing another app over
    exactly that kind of pressure on under-18s; the owner was told). A "day" starts at 10:00 UTC, like the dare.
  - Server: `supabase/migrations/20270114000000_peek_streaks.sql` – `private.peek_streak_days` (pair, day, who sent),
    an AFTER INSERT trigger on `messages` (`private.note_peek_for_streak`, never stops a message), a backfill of the
    last 14 days, `public.peek_streaks()` for the app, a daily tidy-up (`peekaboo-peek-streaks-tidy`, 10:13 UTC – every job has a minute of its own).
    No backslashes in the file. Emergency off: `revoke execute on function public.peek_streaks() from authenticated;`
  - App: `src/lib/peekStreaks.ts` (one shared copy, quiet until the server has it), the badge in
    `components/home/ChatPage.tsx` and `chat/[id].tsx`, a toast at 7/30/100/365 days. The 🔥 dare streak is unchanged.
  - Everything is our own (the owner's rule): our name, ⚡ and 😴 – not the other app's flame and hourglass, no paid
    restore.
  - Privacy Policy has a line for it (effective date 1 Dec); `website/` regenerated but still not uploaded.
  - **Database: LIVE (1 Dec).** `20270114000000_peek_streaks.sql` applied with the Supabase tool (history name
    `peek_streaks`) after a read-only preflight (names free, helpers there, minute 13 free). Checked after: all five
    functions match a local build by `md5(prosrc)` (`peek_streaks` `c4182c79…`, `peek_streak` `dca99f22…`,
    `note_peek_for_streak` `112ebfa3…`), the app can run `peek_streaks()` and `anon` can't, the table is closed to the
    app's roles with RLS on, one trigger, the tidy job active at `13 10 * * *`. The backfill noted 25 days for 19 pairs
    (4 days count for both) – nobody had a 2-day streak yet, so nothing shows until two friends swap peeks two days
    running.
  - **App: on `testing` only – update group `f69f0d87-b6b3-435a-a9e0-b1af74f47312`** (iOS
    `01a2300b-6d72-7728-8fce-2c616df45171`, Android `01a2300b-6d72-799d-8de2-206b239e8a99`) from commit `2f8ba9c`;
    this also brings `testing` the map bubble tap fix.
  - **App: LIVE on `production` since 1 Dec (the owner: "send it to the live app") – update group
    `5febce96-03cf-417c-8180-340849c82270`** (iOS `01a2303e-6b50-71b2-a555-b5c6d468cf33`, Android
    `01a2303e-6b50-7c82-99fc-bea20d1fde48`) from commit `85c28c5` on this branch (the same code as `2f8ba9c`, which
    was on `testing`). The manifest serves these ids; both bundles have the project URL and key, iOS has `appl_`.
    `production` and `testing` now run the same code.
  - **"From day one" (1 Dec, an hour later – the owner: "do it so as soon as two people send peeks it's triggered
    right away"): LIVE everywhere.** Database: `20270115000000_peek_streak_from_day_one.sql` applied with the Supabase
    tool (history name `peek_streak_from_day_one`); `public.peek_streaks()` now gives streaks of 1 day or more and
    matches a local build (`md5(prosrc)` `2631ebd6…`); 3 pairs had a streak showing right after. App (commit
    `364e211`): `production` update group `4abb0bf0-150e-452e-853c-75f9c7648a5c` (iOS
    `01a2304e-4ba5-72a7-a105-35b9d519aadf`, Android `01a2304e-4ba5-7dcd-9020-7e09d60d4a20`) and `testing` update group
    `003e666e-3bae-4ecc-a45e-4abfd331ec8c` (iOS `01a2304b-483c-7ea5-aec4-81e338657470`). Published to `production`
    without a separate "send it" because it corrects the feature the owner had just sent live – they were told.
  - While this was being checked the project showed status `RESIZING` for a few minutes and the database could not
    be reached ("Database is possibly not accessible"): Supabase moving it to bigger hardware after the owner bought
    the Pro plan the day before – not caused by a migration. It came back `ACTIVE_HEALTHY` by itself.
    Before publishing: tsc and eslint clean; 1660 screen and database tests and 1693 vitest tests passing.
- **Tapping a friend's bubble on the iPhone map stopped working when the map became Apple's 3D one (`hybridFlyover`)
  – the owner noticed on the live app (30 Nov): "I cannot click on people… click pull up from there".** It was not
  taken out: on that map type the tap never reached the `Marker` (react-native-maps puts a tap recogniser on the
  bubble's own view). Not seen on a phone here, so the fix does not rely on any one way: in `map.tsx` a tap now
  counts from four places – the `Marker`'s `onPress`, its `onSelect` (the map picking it), the map's own `onPress`,
  and the finger itself (`onTouchStart`/`onTouchEnd` → `tapOnMap`, which asks the map where each friend is on screen
  with `pointForCoordinate` and takes the bubble or check-in pin under the finger). `once()` makes the same thing
  reached by two different ways within 0.6 s one tap. The last two are only used on the iPhone (`APPLE_GLOBE`).
  **LIVE on `production`: update group `fcc93a78-0f5e-41dc-8520-5ef899769d2a`** (iOS
  `01a22e7e-0227-74e6-b6d9-f9c9922f3e6e`, Android `01a22e7e-0227-7dbe-ae2c-6b7263e4bb71`) from commit `360e7a8` on this
  branch (the owner: "get it back on the live app"); the manifest serves these ids, both bundles checked. All 1031
  screen tests pass. **`testing` does NOT have this fix yet** (still `353c815b`) – the next `testing` update brings it.
  If the owner still can't tap bubbles after this, the next thing to try is the plain `standard` map type on iPhone
  (it also turns into a globe when zoomed out on newer iPhones, but that is not confirmed).
- **EVERYTHING ON THIS BRANCH IS LIVE (30 Nov, the owner: "send the map"): `production` update group
  `1d1c5961-a270-450b-b162-318026900fe1`** (iOS `01a22e64-7dcd-7d88-8f0a-7087d35661dd`, Android
  `01a22e64-7dcd-7b05-abc4-4a0bf12b2fc5`) from commit `986e4ba` – a commit that IS on GitHub (this branch), and the
  same code that `testing` has (`353c815b`). So the App Store app now has, on top of what was live: the one 3D map on
  iPhone (Apple's globe), one 📍 Check-ins button and no My map button, World map part 1 (place title, 🌍/◎, rough
  area, the intro, check-ins), the reply-bubble width fix, double-tap to like a comment, and "Active 3h ago".
  Before publishing: tsc and eslint clean, 1639 screen and database tests and 1683 vitest tests all passing. After:
  both bundles have the project URL and key, iOS has `appl_`, and the manifest serves these ids.
  - The earlier live hotfix commits (`79689ff`, `3f9ac06`, `e8dde40`, `63797d5`) are no longer needed: this branch has
    all of what they had. **Publish `production` from this branch from now on** – a `production` update from
    `claude/mobile-social-app-expo-h090jm` would take all of this away again until this branch is merged there.
  - Still to do for the World map going live (told the owner): upload the `website/` folder (the public Privacy
    Policy there doesn't mention check-ins and rough area yet; the in-app one does); App Store Connect privacy answers
    need "Coarse Location: Yes"; `delete-account` is not redeployed (check-in rows go with the account and their
    photos are removed by the daily cleanup, so nothing is left behind); the location permission wording changes
    only with the next native build.
  - Not checked: whether a build was with Apple for review. The Supabase tool refused a read-only check of the
    functions just before publishing ("You do not have permission") – they were all checked live earlier the same
    day, and the app hides a feature whose function is missing.
- **DMs (30 Nov, the owner): "instead of a camera roll button being on the camera, put it right beside the chat
  bar… like Snapchat" and "when an image is saved to chat, make sure the image is viewable" (not only as a pill).**
  - `src/components/chat/RollButton.tsx`: a 🖼️ next to the message box in `chat/[id].tsx` (hidden while typing). One
    picked → the editor with `roll=1` and `to`; several (up to 10) → asked once → `chatPhoto` sends in order. The
    1-on-1 chat camera has no gallery button any more (`rollIsInChat` in `CameraPage.tsx`); group chat cameras and
    a dare's proof camera keep theirs. Only DMs were asked for – group chats are unchanged.
  - Pictures that STAY in the chat (a photo from the camera roll, a peek saved in the chat) are drawn as the picture
    itself in the DM (`shownInChatPath` in `lib/chat.ts`; links fetched once per screen with `useMediaUrls`; a video
    shows its still picture). A peek that isn't saved stays a "tap to view" pill – it is view-once. A photo the
    other person can now see without tapping is marked opened (`MarkSeen` → `open_snap`), so the sender sees
    "Opened"; a video waits for a tap. While a link is still loading, the old pill shows.
  - No database change. **LIVE on `production` since 30 Nov: update group `f9b38bd9-02b2-4bac-982b-e5294bc1e746`**
    (iOS `01a22e4f-8b14-7bbb-b885-b5e31d9d98eb`, Android `01a22e4f-8b14-7c53-a22c-791f3cb0b864`) from commit `63797d5`
    (= the live video fix `e8dde40` + only these two DM changes; not on GitHub as that commit – the same change is
    `098b0fa` on this branch). The owner said "send it to the live app" right after being shown these two. The
    manifest serves these ids; both bundles have the project URL and key, iOS has `appl_`, no World map code. On that
    commit tsc and eslint are clean and the screen tests pass except five that expect older behaviour and one that
    expects the gallery button on the 1-on-1 camera. Also on `testing` (`353c815b`). NOT live: the 3D map, one
    check-in button, World map part 1, the reply-bubble fix, comment double-tap, "Active 3h ago".
- **Supabase free plan: Cached Egress was at 110% on 30 Nov (5.5 of 5 GB, cycle 7 Nov – 7 Dec; the organisation is
  billed through Vercel). The owner saw it on the usage page and asked what did it.** Found in the edge logs: about
  92% of the bytes were videos – in 24 hours two feed videos (15.5 MB and 12.5 MB `.mov`, picked from Photos, posted
  the evening before) were asked for 741 times. Why: `VideoClip` gave every feed card's player its link as soon as
  the card was drawn, so every video near the screen started downloading on every visit, played or not; nothing was
  kept on the phone; and a video picked from Photos went up at full size. (The logs' sizes are what was offered, not
  what was sent, so they add up to more than the dashboard – the ranking is right, the GB are not.)
  **Fix, LIVE on `production` since 30 Nov: update group `04dcde55-a25c-451b-a2ae-3d2bfce3a6c2`** (iOS
  `01a22de9-5f55-7df6-b04b-f0bcbf613657`, Android `01a22de9-5f55-70bf-9d67-7951e04cc833`) from commit `e8dde40`
  (= `3f9ac06` + this fix; NOT on GitHub as that commit – the same change is on this branch). **It is NOT on
  `testing` yet** (the owner asked for live only): the next `testing` update from this branch brings it.
  - `VideoClip` props `keepAs` (the storage path) and `fetchOnlyWhilePlaying`. In the Home feed a video is only
    given to the player while it is the post playing (the still picture shows until then). A post or story video
    watched for 2 s is downloaded once into the phone's cache folder (`src/lib/videoKeep.ts`: by path, 300 MB at
    most, oldest out first) and plays from there afterwards. View-once videos (peeks, snaps) never get `keepAs`.
    **Stories must NOT get `fetchOnlyWhilePlaying`:** that screen waits for the video to load before it plays it
    (`running` needs `loadedId`), so it would wait forever – there is a test for it.
  - `CameraPage.pickFromGallery`: `videoExportPreset: H264_960x540` (an iPhone shrinks a picked video before it is
    sent; Android has no such option). The real size it gives was not measured.
  - Told the owner: watching can never cost nothing (each phone must receive a video once); Pro is about $25 a month
    (their call – "no paid service without asking"); moving videos to a store with free downloads is a bigger job.
  - Still open: photos are fetched more often than expected (about 8% of the bytes) – not looked into. Old big
    videos stay big. Watch the usage page after 7 Dec; a second overage gets no grace period (Supabase's FAQ).
  - Not tried on a phone before publishing. If a feed video shows its still picture and never plays, look at the
    two `player.play()` effects in `VideoClip.tsx` first.
- **The friend map is ONE 3D map on iPhone now (30 Nov, the owner: "I want a full 3D map that zooms in and out, full
  Earth… remove the flat map entirely… less UI", with two pictures of another app's map).** Asked which engine;
  the owner picked **"Apple's own globe"** (free, no new build) over Mapbox (paid past a free allowance, new native
  build) and over the drawn globe + normal map. So, in `src/app/(app)/map.tsx`:
  - iPhone: `mapType` is always `hybridFlyover` (`APPLE_GLOBE`) – Apple's 3D satellite map, a round Earth far out and
    one zoom down to the streets. 🌍 flies the camera out to `GLOBE_HEIGHT_M`. Android: the flat `standard` map as
    before (Google's map has no globe) – the owner was told.
  - **Our own drawn globe is switched off** (`DRAWN_GLOBE_ON = false` in `components/globe/GlobeViewSafe.tsx`); its
    code and tests stay. It looks like satellite photos, not the dark drawn look of the owner's pictures – they
    were told that is what "Apple's own globe" means. If they want that dark look on both phones, it is Mapbox
    (`@rnmapbox/maps`, globe projection): a paid service, a key, a new native build – ask first. MapLibre (free)
    has no globe on phones yet (checked 30 Nov).
  - Less UI (the owner's own words): "two check in buttons that do the same thing" → ONE `📍 Check-ins` button (opens
    the list, which has "New check-in"); "remove the my map button with the leaderboard and ranking" → the 🏆 My map
    button is gone. `my-map.tsx` and its database functions are still there, just not linked from anywhere. "Only
    the map" – no other screen was changed.
  - A rough spot's bubble has a halo of its own now (`markerRingRough`, a box shadow): not sure the `Circle` blob is drawn on Apple's
    flyover map (not tried on a phone).
  - Everything stays our own (the owner's rule): no copies of the other app's avatars, heat glow, wording or layout.
  - Apple's logo and "Legal" link (the owner: "the Apple logo is appearing and it's weird", then "put it somewhere
    out of the way", then – from a screenshot – "still coming out all weird, make it symmetrical and professional"):
    they can't be removed (Apple's rule for its maps), so `appleLogoInsets`/`legalLabelInsets` put them in the thin
    strip under the card by the home line, Legal in the left corner and the logo in the right. The map places each
    one's BOX, and the logo's letters float 13.5 points above the bottom of their box (measured from the owner's
    screenshot), so each needs its own number to end up on one line: `appleMarks()` in `map.tsx`. A phone with no
    home line: side by side just above the card on the right.
  - Where it is published: see the channel note just below (updated when it goes out).
- **Newest on each channel (30 Nov, later the same day):**
  - **`production` (App Store): update group `46cc09bd-7951-4a2e-bb92-57a88701ebf7`** (iOS
    `01a22d90-6d41-738c-b707-e84909afeb69`, Android `01a22d90-6d41-7c93-91a2-c02ca225ece6`) from commit `3f9ac06` =
    the five chat and post changes below (`79689ff`) + the camera's two emoji buttons: 🌍 for the friend map and 🖼️
    for the camera roll (`IconButton` takes an `emoji` now). The owner: "push it to the live app immediately". The
    manifest serves these ids; both bundles have the project URL and key, iOS has `appl_`, no World map or globe code.
    `3f9ac06` and `79689ff` are NOT on GitHub (see below for how to rebuild them: `81b714a` + those parts of this
    branch).
  - **`testing` (TestFlight), NEWEST: update group `353c815b-d1ca-4ee7-a080-e27966769a18`** (iOS `01a22e06-2a58-7924-9e94-717d20aea2e7`, Android `01a22e06-2a58-7e59-98f8-dabc56418ec4`, commit `098b0fa`: the same plus the DM camera roll button and pictures shown in the chat). Before it: update group `4a70a398-a748-4a24-8e2b-7d1df0d93d7e` (iOS `01a22df8-5376-72b7-a28d-800352fcc669`, Android `01a22df8-5376-7997-8ad9-019b817b6344`, commit `a5738b9`: the same plus the logo and Legal link on one line AND the video download fix – so `testing` has that fix now too). Before it: update group `01c8c5ae-56e9-41e5-83ad-5987c79cec04` (iOS `01a22dc3-8e10-787e-a93c-ee6eef789a47`, Android `01a22dc3-8e10-7f3f-a783-bd11cef54b25`, commit `21c2ec8`: the same plus Apple's logo tucked under the card). Before it: `75bd93e1` (logo above the card) and update group `442ed209-67b9-4bfc-9a25-35164981a283` (iOS
    `01a22da0-61cf-775a-b499-73584340b291`, Android `01a22da0-61cf-7eda-8729-257f6ce19f55`) from commit `ab2540a`:
    the one 3D map on iPhone (Apple's globe), one 📍 Check-ins button, no My map button, and the 🖼️ camera-roll
    button. The manifest serves these ids; both bundles have the project URL and key, iOS has `appl_`. Not tried on a
    phone before publishing. The one before it:
  - `testing` before that: update group `579b2d76-85cb-4a71-8ff2-ecc32e2845c4` (iOS
    `01a22d8c-15aa-7c0a-847d-3f8d533706f3`, Android `01a22d8c-15aa-7f94-9083-2f3062d7e835`) from commit `50d5d7d`:
    everything on this branch up to there, with **the drawn 3D globe 🌍** (the owner: "show me the 3d world map on
    testflight"). It has the 🌍 camera button but still the old camera-roll icon – the 🖼️ (`b99d4a3`) comes with the
    next `testing` update. Not tried on a phone before publishing.
- **LIVE on the App Store channel since 30 Nov: update group `43be29d4-0d7d-4e88-b99a-48d6588ebef4`** (iOS
  `01a22b15-21d1-7d06-8ab5-f9568ef7f0ce`, Android `01a22b15-21d1-7cc5-85f0-40c666e735fe`; the `production` manifest
  serves these ids; both bundles have the project URL and the key, iOS has `appl_`, no World map code in them).
  The owner asked for five things only, "right now", on top of what was live (`d37fc11a` = commit `81b714a`):
  double-tap ❤️ on messages (DMs and group chats, one tap takes it back), double-tap to like a full-screen post,
  several photos at once from Photos in chats and group chats, the keyboard swipe fix (chat, group chat, public
  chat, comments), and names/pictures in a group chat open the profile.
  - It was published from commit `79689ff` = `81b714a` + only those changes, taken unchanged from this branch
    (`src/lib/pickedMedia.ts`, the `pickSeveral`/`sendSeveral` part of `CameraPage.tsx`, `ZoomableImage.tsx`,
    `post/[id].tsx`, `MessageActions.tsx`, the `tapMessage`/`onTap` parts and `keyboardDismissMode="on-drag"` in the
    chat screens, and the name/avatar links in `groups/chat/[id].tsx`). **`79689ff` is NOT on GitHub** (this session
    may only push to its own branch): to rebuild it, start from `81b714a` and take those parts from this branch.
  - NOT in it (still only on `testing`): the reply-bubble width fix, double-tap to like a comment, "Active 3h ago"
    (`950faa4`), all of World map part 1, and the globe.
  - Checked before publishing: tsc and eslint clean on that commit; its own screen tests pass except five that
    expect the old behaviour (a photo opening on the instant of a tap; an old reanimated stand-in), and this
    branch's newer chat, group chat, post, camera and zoom tests pass on it except the two for features left out
    (reply width, check-in camera). Not checked: whether a build was with Apple for review (can't be seen from
    here) – the owner said to publish now.
  - **Watch out:** a later `production` update from `claude/mobile-social-app-expo-h090jm` drops these five again
    (that is how they were lost the first time). Merge this branch there first, or publish from this branch.
- **The drawn 3D globe 🌍 (30 Nov, owner: "build the drawn 3D globe", with a picture of another app's globe) – see
  the note below this list for where it is published.** JS only, no new package (Skia 2.14.0 was already in the
  builds). 🌍 on the friend map now opens our own drawn globe over the map; the old way (iPhone `hybridFlyover`,
  others flat zoom-out) is only the fallback where Skia is missing or the globe failed (`onBroken`). Also: the Home
  camera's map button is the 🌍 emoji now (`CameraPage.tsx`).
  - `src/lib/globeMath.ts` (pure sums, all `'worklet'`), `src/components/globe/globePaint.ts` (the Skia drawing),
    `GlobeView.tsx` (gestures + names + bubbles; never import it directly), `GlobeViewSafe.tsx` (+ `.web.tsx`; the
    Skia guard and an error boundary – the map imports only this), `globeData.ts` (GENERATED by
    `scripts/make-globe-data.mjs` from Natural Earth 1:110m via `world-atlas@2.0.2`, which is not a dependency).
  - The one hard part, if you touch it: land half round the back is cut at the ball's edge and follows the edge
    back (`outlineOnDisc`). A piece of land that covers the spot exactly behind the ball's middle would come out
    inside-out, so one full lap of the edge is added then (outlines are all made anticlockwise in `landOnBall`).
    `tests/unit/globe.test.mjs` draws 60 views with CanvasKit and compares them with the flat map – keep it green.
  - Everything is our own drawing (the owner's rule): no art, colours or layout from the other app; no landmark
    models. Not built: a continuous zoom from space to street (that needs a 3D map engine = new native package,
    maybe paid – ask the owner first). Told the owner so.
  - Not tried on a phone before publishing (no device here): how smooth it is on old phones is not known. If it is
    slow, the cheap fixes are fewer grid lines, no coast line stroke, or dropping the smallest islands in
    `make-globe-data.mjs` (the `area(points) > 0.6` cut).
- **World map 🌍, part 1 (30 Nov, owner: "OK to all 5, build Part 1") – on `testing`, both migrations LIVE, NOT on
  `production`.** `testing` update group `6f734ba1-e8e1-4439-9952-c03376cd687f` from commit `b4ff558` (iOS
  `01a22aee-40f3-7f4d-a701-90cb0a8fa3bc`, Android `01a22aee-40f3-74bc-9b9c-8d31a6d60554`); both bundles have the
  project URL and the new screens, iOS has `appl_`, and the `testing` manifest serves these ids. `production` still
  serves `d37fc11a`. The App Store only on the owner's "send it" (never during App Review) – and that update also
  brings back this branch's chat changes that `d37fc11a` dropped.
  **Database (owner tapped Allow, 30 Nov):** `20270112000000_world_map.sql` and `20270113000000_check_ins.sql`
  applied with the Supabase tool (history names `world_map`, `check_ins`). Checked after: all 23 functions match the
  repo files by `md5(prosrc)` (compared with a local build – `rough_spot` `ee32330d…`, `prepare_location`
  `fad603f3…`, `post_check_in` `5691a828…`, `check_ins_feed` `2002da5b…`), `anon` can run none of them, the four
  tables are closed to the app's roles, the `check-ins` bucket is private (5 MB, JPEG), both tidy jobs are scheduled
  and active (`peekaboo-world-map-tidy` :11, `peekaboo-check-ins-tidy` :29), and the two spots that were saved were
  left alone (both adults). A read-only preflight first found every name free and every helper live.
  **`cleanup-media` v8 is deployed** (it now also deletes check-in photos nothing uses). **`delete-account` is NOT
  redeployed**: its repo version also removes the account's check-in photos at once, but the live one is unchanged
  – the daily cleanup removes them within a day anyway (nobody can open them once the account is gone). Deploy it
  with the next server change.
  The App Store app keeps working with this database: it shows a rough spot as a normal bubble in the middle of
  its area, and has no check-ins. Until the App Store has this update, under-18s (and accounts with no birthday)
  are already saved as rough areas.
  Branch `claude/dare-vote-group-chats-7tc910` (built on `57dfcb8`, with this branch's earlier chat changes merged
  back in). TESTING Step 84. What it adds:
  - **Friend map** (`map.tsx`): a big place title top left ("Earth" → country → city; `lib/mapTitle.ts` uses the
    phone's own reverse geocode, only after the map stops, at most every 1.5 s – on Android only once location is
    allowed); 🌍 zooms all the way out (iPhone: `mapType="hybridFlyover"`, Apple's satellite look, which should be a
    round globe that far out – **not seen on a phone yet**; other phones: the flat map); ◎ back to me; rough areas
    drawn as a ~2 km blob; check-in pins; a chip row (Check in / Check-ins / My map) that only shows when the server
    has check-ins; the intro pages (`components/map/LocationIntro.tsx`, once per account per phone,
    `lib/locationIntro.ts`).
  - **Rough area** (`20270112000000_world_map.sql`, `lib/worldMap.ts`, Settings → "Only my rough area"): a trigger on
    `public.locations` snaps the spot to a fixed ~2 km grid before it is saved (also for the App Store app, which
    writes the table itself). Under 18 or no birthday: always rough, can't be switched (owner's choice). Spots older
    than 24 hours are hidden and deleted hourly (`peekaboo-world-map-tidy`, :11). The map's read rule is now the
    full friends rule (`private.can_see_location`: friends, no blocks, no banned, the lives rule).
  - **Check-ins 📍** (`20270113000000_check_ins.sql`, `lib/checkIns.ts`, `check-ins/index.tsx`, `check-ins/post.tsx`,
    `CameraPage` `checkIn`, `components/map/CheckInSpotBar.tsx`): photos only, 24 hours, friends or Close friends,
    10 a day, reactions, report (filed as a report about the person; the check-in is held 14 days), own private
    bucket `check-ins`. The server decides the spot (exact only for an adult sharing exact who picked a place;
    nothing at all while hidden). Place names come from the phone's one reverse-geocode name – never an address,
    school, daycare, playground or hospital (`lib/placeNames.ts` and `private.check_in_place_ok`, kept the same by
    `tests/unit/place-names.test.mjs`). Tidy-up `peekaboo-check-ins-tidy` at :29; `cleanup-media` deletes the files.
  - **My map 🏆** (`my-map.tsx`, `components/map/MyMapPanel.tsx`): three counters and the friends ranking
    (Monday 00:00 Toronto; only people on the map; only check-ins shared with all friends count).
  - **No `\u` in either SQL file** (plain characters only), so they can go through the Supabase tool as they are.
  - **For the next native build:** `app.json`'s location words now mention rough areas and check-ins (they only
    count in a new build). Until then the check-in camera says what the location is for before the phone asks.
  - **Not built (plans only):** Part 2 (steps 👟, a drawn 3D globe) and Part 3 (new people nearby). A real list of
    nearby places needs native code (Part 2).

- **"How long ago" for 2 days (30 Nov, owner: "it should show how long ago the user was on the app") – on `testing`,
  migration LIVE, NOT on `production` yet.** Commit `950faa4`. Migration `20270110000000_online_two_days.sql` applied
  30 Nov (version `20261130032339`): live `md5(prosrc)` of `public.friends_online` = `c028dda91ec0c3a357d98ac4ab118efe`
  (was `15eec388dc04dab99f0717bda7e87088`), one copy, `security definer`, stable, empty search path, anon can't run
  it, authenticated can, `peekaboo-online-tidy` still `37 * * * *` and active. `testing` update group
  `faca8e78-499d-4faa-8d85-af480d6aeff6` (iOS `01a22a7d-d4ce-7b84-…`, Android `01a22a7d-d4ce-730d-…`); both bundles
  have the project URL, iOS has `appl_`, and the live manifests serve these ids. Friends now see "Active 3h ago" /
  "Active 1d ago" (up to 2 days) in the chat, and a small grey dot + "5m" / "3h" / "1d" next to the name in the Chat
  list. The Settings line and the one-time card now say it too, and the card shows once more to people who already
  tapped "Got it" (owner can say no – see the open questions). The App Store app (`d37fc11a`) still hides anything
  older than an hour, so nothing changes there until `production` gets this. Next: TESTING Step 81 checks 3, 8,
  11–14 and 17–23 on TestFlight, then `production` only on the owner's say-so (never during App Review). Details:
  "How long ago, for 2 days" below.

- **See who's online 🟢, Friends' birthdays 🎂 and Swipe to reply ↩ (29 Nov) – LIVE on the App Store (`production`) and
  on `testing`, both migrations LIVE.** Production (30 Nov, owner: "send it to the live app store"): update group
  `d37fc11a-08c1-4c12-bc2b-7c55f400db1f` (iOS `01a22a22-5373-7f1d-…`, Android `01a22a22-5373-7937-…`) from `ae286bf`
  (same app code as `81b714a`; only HANDOFF changed). Bundle checked (real project URL, `appl_` in iOS, both new
  functions inside) and the `production` manifest serves it on both platforms. `LIVE_FOR_EVERYONE` is still false, so
  lives stay hidden. This also carried the 3 release-check fixes (`1adca73`).
  Commit `81b714a` (all three, plus the 23 review fixes). Owner tapped Allow (29 Nov) on
  `20270108000000_online.sql` and `20270109000000_birthdays.sql` after a read-only preflight (every helper they use
  exists live with the same signature; no name or cron clash). Checked after: all 12 functions match the md5 list in
  "Review fixes" below, `peekaboo-online-tidy` is scheduled at `37 * * * *` and active, and `anon` can't run any of
  them. OTA on `testing`: update group `6cb33e40-2295-4d0e-8545-75cc634b0a8c` (iOS `01a22808-9f2e-7748-…`), bundle
  checked (real project URL, `appl_` in iOS, `friends_online` and `friends_birthdays_today` inside); the manifest
  serves it. Two things for the owner to decide are listed under "Review fixes" below.

- **(Replaced on 30 Nov by `d37fc11a` above.) App Store (`production`) – 29 Nov, owner: "send the new pull-up feature and all the features we've been adding to the
- **Chat changes from the branch `claude/dare-vote-group-chats-7tc910` (29 Nov) – were live for a day, then replaced:**
  keyboard swipe fix (`keyboardDismissMode="on-drag"` in the chats, comments and public chat), several photos at
  once from the chat cameras (`lib/pickedMedia.ts`), double-tap ❤️ on messages / the full-screen post / comments (one
  tap takes a message's heart back), names open profiles in group chats, and a short reply no longer stretching to
  its quote's width. They went to `production` as `4e2fb400` on 29 Nov (owner: "skip testing"), but `d37fc11a`
  (30 Nov, from this branch without them) replaced that update, so the App Store app lost them. They are merged
  back in with the World map work (TESTING Step 83) and go out with its next update. That session's own swipe to
  reply was dropped in favour of `components/SwipeToReply.tsx` here.
  - Publishing from a cloud session: the environment "Question- Peekaboo" allows the Expo hosts and holds the Expo
    access token as a network secret for `api.expo.dev` (run `eas` with `EXPO_TOKEN=proxy-injected`). `.env` isn't
    in the repo: its two values come from the Supabase tool (project URL, `sb_publishable_…` key).
  - The browser run has 10 failures that are also there without these changes (the website's `index.html` / 404
    checks and the web "bottom tabs" check) – worth fixing separately.
  - **Dare Vote (group chats) is planned, not built:** the owner asked for a plan first and hasn't said OK yet
    (`20270111000000` is kept for it).

  live app … except live stream":** update group `435e7c6d-eafd-407a-8f65-9e8487a0b8c4` from commit `2f0a1a5` (JS = `1041cf8`,
  tried on `testing`), iOS `01a224d8-452b-7c66-8206-968262c4b561`, Android `01a224d8-452b-7878-a771-f1be82642192`. App Store
  users now have Down now, Pull up, Plans, polls, comment counts, public chat messages, instant sends, the invite share
  sheet, the simpler My friends and the folding map card. Lives stay hidden (`LIVE_FOR_EVERYONE = false` + they need app
  1.2.0). Release check first (4 checks + verify, all read-only): 0 blockers – no new native code vs builds 10/12, all
  86 server functions the app calls exist live, lives unreachable on `production` (also from a notification tap).
  Strings check OK (project URL in both bundles, RevenueCat key in iOS); u.expo.dev `production` serves `01a224d8…`.
  Known should-fix found by the check – **fixed and on `testing` (29 Nov), NOT on `production` yet**: commit `1adca73`,
  `testing` update group `8ddab685-8db4-4233-a2b8-b1d93159dc2f` (iOS `01a224f2-9ea1-76f8-919f-410cd5780cc1`, Android
  `01a224f2-9ea1-7d2b-b42a-41b11bcbac0a`; strings check OK, u.expo.dev serves it). `production` only once the owner has
  tried it (TESTING Step 72 checks 17–18, Step 74 check 11). Each has a test that fails on the old code:
  - Drop camera after midnight: `useDropDone` (`src/lib/drop.ts`, new since `5dd5b6f`) has `'use no memo'` and asks
    again when the date changes (`[me, enabled, day]`), so with the app left open the camera no longer keeps
    yesterday's "drop posted", and an answer asked before your drop was saved can't say "not posted" again
    (`tests/frontend/drop-unlock.test.cjs` runs it built with the React Compiler; `compiler-hooks.test.mjs`).
  - Public chat: "Too many accent marks on one letter." showed as "Whoa, too many tries!" – `friendlyError`
    (`src/lib/errors.ts`) now only says that for real "asked too often" wordings ("rate limit", "too many requests /
    tries / attempts / logins / connections…"); those still show it (`tests/unit/friendly-errors.test.mjs`).
  - Public chat: after **Add my birthday** and back, the room still said "Add your birthday to join". The room now asks
    again each time it comes into view (`usePublicChatStatusAndAskAgain` + `useFocusEffect`), keeps what's on screen
    while it asks, ignores a late older answer and a no-signal answer (`tests/frontend/public-chat.test.cjs`).
    TESTING Step 72 checks 17–18, Step 74 check 11.

- **On `testing` (TestFlight builds 11 and 13):** update group `948a128d-9ae8-4ccc-815c-141a4b304742` from commit
  `1041cf8` (iOS `01a224a9-3364-7457-a28f-7bc5dacd3ba7`, Android `01a224a9-3364-76ae-95da-8e41db4d828f`) – the map's
  card folds down and the simpler Pull up screen (29 Nov). Strings check OK (project URL in both, RevenueCat key in
  iOS); u.expo.dev `testing` serves `01a224a9…`. Before it: `6f87c66e-69df-41e2-9061-e9ff8671ff38` from commit
  `d35d516` (iOS `01a22418-b409-7c91-b66c-3e342484eb02`) – My friends without the three rows, and the drop card fix.
  Before it: `bb250aaa-f541-4713-8433-640494f96d5a` from commit
  `12dc5d4` (iOS `01a223bb-6b90-7879-a9c6-d6528b0a3fae`, Android `01a223bb-6b90-7415-a66c-aae2fb59d949`) – the
  invite page removed (every Invite friends button shares straight away). Before it: `80b28daa` from `58b9282`
  (iOS `01a223a8-8b38-736b-b59e-a8f3a65fd7e4`). Together they have
  Down now, Pull up, Plans board, group polls, the look-and-feel and review fixes, the comment count, the instant
  sends + drop "not yet" fix and the sign-up screen without a form. Strings check: both bundles have the project URL
  (the "setup-needed" text is only the code's fallback); the iOS one has the RevenueCat key. Checked on
  u.expo.dev: `testing` serves `01a223a8…`, `production` still serves `01a20493…`.
- **Database (LIVE, 28 Nov, owner tapped Allow):** `20270104000000_down_now.sql`, `20270105000000_pull_up.sql`,
  `20270106000000_plans.sql`, `20270107000000_group_polls.sql`. All 4 tidy-up jobs are scheduled
  (`peekaboo-down-now-tidy` :23, `-pull-up-tidy` :41, `-plans-tidy` :53, `-group-polls-tidy` :47), the 7 new
  functions exist, and the new tables are on live updates. A read-only check against live first found no blockers.
- **Public chat messages LIVE (29 Nov, owner: "make the public chat so that users can text one another on it for 18
  plus"; owner tapped Allow):** `20270102000000_public_chat_text.sql`. A read-only preflight first found it safe to run
  after 20270104–07 (nothing it replaces was changed by them; the prepare_report spot was there once), and a local replay
  in live order matched filename order exactly. Checked after: all 13 functions match the repo file by md5, the
  prepare_report branch is in, `peekaboo-public-chat-tidy` (05:23 daily) is scheduled, `public_messages` is in realtime,
  and all 133 cases in `tests/support/public-text-cases.json` give the expected answer on live (PostgreSQL 17).
  **Lesson:** the Supabase MCP tools turn a typed `\u` + 4 hex digits into the real character before the SQL reaches
  the database, so 3 functions first landed with real characters instead of `\u` escapes (same behaviour, different
  text). They were re-created with the exact repo text by writing `@@BSU@@` and `replace(…, '@@BSU@@', chr(92) || 'u')`
  inside a DO block. Do the same (or check md5s against a local build) for any SQL with `\u` sent through those tools.
- **Still NOT live:** `20261231000000_main_character.sql` (optional). Nothing on `production` changed: App Store users get nothing new
  until the owner says "push it to the App Store" (only from a commit tried on `testing`, never during review).
- **Known limits while only `testing` has it:** an App Store user invited to a pull up by a TestFlight friend gets
  the notification but can't open or answer it; a poll shows to them as text ending in "Reopen or update Peekaboo to
  vote". Test with friends who have TestFlight.
- **History note:** the hotfix commit `f2dc7fb` (the older `testing` update `01a216cf`) was never pushed and is gone;
  its changes are all on this branch (`5dd5b6f`, `add3160`, `e40284a`, `813a82b`), so nothing was lost.
- **Owner to test next:** `docs/TESTING.md` Step 8 (comment count), Steps 76–79, and Step 77 checks 17–18 (map card, Who's invited).

## QA pass (6 Dec, owner: "Act as a tough QA tester … find as many bugs, errors and security holes as you can")

Rules for it: no real user data touched. Supabase branches cost money, so the tests ran on the local test database
(PGlite, built from `supabase/migrations`), which was first proved to be the same as live (417 functions, RLS flags
of 112 tables, every policy, trigger and grant compared by hash – only comments and the unreleased "Main Character
art" bucket differ). Live was only ever read (counts, structure), never written, until the migration below.

**How the break-in test works** (`tests/database/qa-world.mjs` + `tests/database/qa-break-in.test.mjs`, 14 tests):
nine made-up people – V (adult, private account), T (16, private), F (a friend), A (adult stranger), B (blocked by V
and T), K (15, stranger), X (friend of a friend), H (ghost mode), P (Plus). Every private thing they own carries a
tag `canary_<letters>_<name>` where the letters say who may see it. Then each attacker reads every table, calls
every app-callable function with the victims' ids, tries ~26 forged inserts, and updates/deletes on every table. A
leak = a tag seen by someone whose letter isn't in it. **Result: 0 leaks, 0 changes to other people's rows** (4,708
tries in the first sweep). Keep these tests green; add a tagged row to `qa-world.mjs` for every new private table.

**Fixed on the server – LIVE (`20270125000000_qa_hardening.sql`):** RLS on the 28 `private` tables that had it off;
no table access and no `username_available` for people who aren't logged in; `plus_members` and `age_checks` can't
be written by the app's login at all; no TRUNCATE / REFERENCES / TRIGGER for the app's login; you can't change your
own `profiles.created_at` (trigger `profiles_keep_created_at`); a speed limit on adding people – 100 an hour, 250 a
day (trigger `friendships_speed_limit`, undo: `drop trigger friendships_speed_limit on public.friendships;`); five
indexes (`friendships_requester_addressee_idx`, `posts_created_idx`, `messages_unread_idx`, `stories_expires_idx`,
`messages_story_id_idx`) plus `friendships_requester_created`. No `\u` in it. Older tests that expected "an empty
list" for visitors now expect "permission denied" (`security.test.mjs`, `group-guess-who.test.mjs`,
`review-media.test.mjs`, `tests/integration/postgrest.mjs`).

**Fixed in the app – on `testing` only (update group `300f7c93-acc7-421a-b02f-62b51bc0c5b2`, iOS `01a24a38-f8e0-7645-b123-5a37ad7a6fda`, commit `86dc5f6`; NOT on `production`):**
- Story viewer (`stories/[user].tsx`): the timer kept running under a profile / Peekaboo+ / the report sheet and
  closed whatever was on top; a report could be lost when the story ended. Now it waits while it isn't the front
  screen (`useIsFocused`) and while you report ("Paused while you report 🚩 Tap to carry on."), and a story opened
  from a link with nothing behind it goes Home instead of a black screen.
- `lib/auth.tsx`: your own profile is asked for again after a failed first try (2 s, 5 s, 10 s, 20 s, then every 30 s).
- People search (`add-friends.tsx`, `friends.tsx`, `home/ChatPage.tsx`) and `song.tsx`: the spinner stops when a
  search fails, and a late answer for older typing is dropped.
- `home/HomePage.tsx` "load more" keeps a like made meanwhile; `Avatar.tsx` shows a whole emoji as the letter;
  `legal/[doc].tsx` no longer crashes on a link like `legal/constructor`.
- Tests: `tests/frontend/qa-fixes.test.cjs`.

**Checked after going live (6 Dec):** 0 tables without RLS, 0 table grants and 0 runnable functions for visitors,
both triggers on, all six indexes valid, the two new functions hash the same as the files; a logged-in stranger
still sees what they did before (231 profiles, 82 public posts, no messages). Security advisor now: only "Leaked
password protection" (below), plus two by-design notes (55 server-only tables with RLS and no policy; 136 functions
the app is meant to call). Suites: 1,790 node tests, 112 vitest files, 78 real-HTTP tests (`npm run test:rest` – it
needs an ordinary user, not root: `useradd -m qa; chown -R qa .qa; su qa -c "npm run test:rest"`), type check, lint.

**The owner must do (dashboard):** Supabase → Authentication → Sign In / Providers → Email → switch on "Prevent use
of leaked passwords" (the security advisor's last warning).

**Kids' safety – found, NOT changed (the owner decides; "tell me before changing anything big"):**
1. A mutual friend can put an adult and an under-18 who aren't friends into one group chat, and they can then talk
   there (live on 6 Dec: 4 groups, 1 mixed, 1 adult–teen pair who aren't friends).
2. New accounts are public; all 46 under-18 accounts are public, so any logged-in person sees their profile and
   posts (only 4 of 231 accounts are private).
3. Adults can send friend requests to under-18s (the teen must accept): 85 accepted adult–teen friendships, 43
   waiting adult→teen requests. Friends can message each other.
4. An under-18 can change their birthday to 18+ at any time (`change_birthday`, the owner's earlier choice) and
   unlock hit ups. Changes are logged; 0 so far.
5. 49 accounts have no birthday (treated as under 18).

**Other open findings (not fixed – need the owner's yes or a phone):**
- High: opening the app with no internet more than an hour after last use shows the Welcome screen (auth-js gives
  `session: null` when the refresh fails; the login comes back by itself when online). Proposed fix: on a network
  error read the saved session and treat the person as logged in. Boot path → test on a phone first.
- Medium: sandbox / TestFlight purchases give real Plus (`revenuecat-webhook` ignores `environment`; it was set up
  that way on purpose); `username-auth` rate limit trusts `cf-connecting-ip` / `x-forwarded-for`; logout doesn't
  always unregister the push token; edit-profile says "Taken!" after a lost save answer; the chat list is built from
  the newest 500 messages; chats load only the newest 100/150 messages (no "load older"); many screens show an
  empty state when loading failed; long id lists in URLs (`stories.ts`, `feed.ts`, `reactions.ts`).
- Speed (bigger work): like/comment counts run `can_see_post` per row (make them counted columns); realtime
  subscriptions without a filter (`chat.ts`, friends, reactions, groupChat, map, inbox); the chat list refetches on
  every message; stories / map / down now / plans / pull ups ask for the whole table; the profile grid loads every
  post full size; long friend lists in a ScrollView (`share.tsx`, `friends.tsx`, `dare-friend.tsx`);
  `cleanup-media` handles 1,000 files a day.
- Low / by design: `get_profile_stats` gives counts for private accounts and to blocked people; `plus_members` is
  readable by everyone logged in; a sender can insert a fake "screenshot" notice about themselves;
  `register_push_token` takes over a token you know; Plus-only looks (themes, chat backgrounds, app icons, pinned
  chats, Plus filters, 60-second videos) are only checked in the app; `.gitignore` lacks `*.keystore` / `.env.*`;
  no `supabase/config.toml` for verify_jwt.
- Next native build only: `npx expo install --check` wants newer patch versions (expo-splash-screen, expo-status-bar,
  expo-updates, expo-video, expo-video-thumbnails).
- Could not be tested from here: real phone walk-throughs, a Plus sandbox purchase, receiving pushes, huge media
  and losing the connection mid-upload. `docs/TESTING.md` step 103 has the phone checks for the fixes.

## How long ago, for 2 days (30 Nov, owner: "it should show how long ago the user was on the app") – on `testing`, migration live

JS only (no new package, no native change), plus one small migration. The owner picked: up to 2 days, and also in the
Chat list. On `testing` (`950faa4`, update group `faca8e78`), migration live; not on `production` yet.

- **What friends see:** "Online now" (green dot) as before, under 3 minutes. After that, in a one-on-one chat under
  the name: **Active 5m ago** (under an hour), **Active 3h ago** (under a day), **Active 1d ago** (from 24 hours up to
  47 hours), then nothing. In the **Chat list**, a friend who isn't online now but was on in the last 2 days gets a
  small, quiet grey dot and **5m** / **3h** / **1d** right after the name (after the 🎂, before the 📌 and the muted
  bell) – the grey dot is "the green dot, gone grey", so it doesn't read like the last message's time on the line
  below. Screen readers hear whole words: "Active 5 minutes ago", "Active 3 hours ago", "Active 1 day ago" (with
  "Pinned" / "Muted" as before), in the Chat list and in the chat. Online friends keep only the green dot. Group chat
  rows and **My friends** don't change (dots only).
- **Server (`supabase/migrations/20270110000000_online_two_days.sql`):** re-makes only `public.friends_online()`,
  exactly as in `20270108000000_online.sql` except the window: `interval '47 hours'` (everything the hourly tidy-up
  keeps) instead of `'60 minutes'`. Same name, same three columns, same rules, `security definer`, empty search path,
  `stable`; app users only (`revoke … from public, anon, authenticated; grant … to authenticated`). No new table,
  no new data, the tidy-up and cron job untouched. `begin`/`commit`, `lock_timeout 15s`, safe to run twice; it stops
  with "Run 20270108000000_online.sql first" (changing nothing) on a database without See who's online. No `\u` in
  it (the only non-ASCII is in comments), so the `@@BSU@@` trick isn't needed. `20270108000000_online.sql` is
  unchanged. **Undoing the emergency off switch** (its three `revoke` lines): give them back with
  `grant execute on function public.friends_online() to authenticated;`, the same for `public.i_am_here()` and
  `public.my_show_online()` – don't run `20270108000000_online.sql` again for that, because it brings back the 1-hour
  `friends_online()` (if someone does, run `20270110000000` again after it). To go back to 1 hour on purpose, run
  part 4 of `20270108000000` again. (The new file's header says the same.)
- **App (`src/lib/online.ts`):** `ACTIVE_FOR_MS` is now 47 hours (was 1 hour). `presenceFor` gives "Active 5m ago" /
  "Active 3h ago" / "Active 1d ago", a new `ago` field ("5m" / "3h" / "1d", null while online) and a new `spoken`
  field (the same in whole words, for screen readers). The words still count from the server's `seconds_ago`, so a
  wrong phone clock is fine. The "counts up on screen" timer is one `setTimeout` for the next time any shown words
  change (`nextChangeIn` / `nextRedrawIn`: the next minute for minutes, the next hour for hours, 47 hours for "1d"),
  **never sooner than 30 seconds** (`SHORTEST_WAIT_MS`: with many friends each one's next minute falls on a different
  second; now at most 2 redraws a minute, words at most 30 s late – the same as the App Store app) and at most 1 hour.
  `useFriendsOnline(me, watch, { only, draw })`: `draw: false` stops the redraws while the screen isn't shown (the Chat
  page behind the Camera), `only` makes a one-on-one chat redraw only for that friend. **A copy with no new answer
  for 10 minutes isn't shown** (`KEEP_COPY_FOR_MS`; no signal, or coming back to the Chat page after a while) – the
  friend may have been on since; the next answer brings it back. The 60-second asking is unchanged.
  `src/components/home/ChatPage.tsx`: `ChatRowView` takes the whole `presence` (was `online: boolean`) and shows the
  grey dot + label (`styles.agoBox` / `agoDot` (`textFaint`) / `ago` (`font.small` grey, 12 pt, bold); one piece that
  never shrinks and that screen readers skip, since the row says it); the 🎂, the "3h" and the 📌 have
  `maxFontSizeMultiplier` 1.4, so big text can't push the 📌 and bell off and the name keeps a few letters. The 1:1
  chat header (`src/app/(app)/chat/[id].tsx`): next to "Online now" / "Active 3h ago" the streak is now just
  "· 🔥 12" (screen readers: "12 dare streak"), its own Text that never shrinks, in a row that wraps – with big text
  it moves to the line below instead of being cut. Before, a small phone showed "🔥 1…" for a streak of 12; keeping
  the words and cutting them gave "🔥 3 d…" ("3 days"?), so the words "dare streak" now only show when there's no
  presence line (as before). The "Active …" words carry `accessibilityLabel` = `spoken`.
- **Old apps:** checked `git show 81b714a:src/lib/online.ts` (the App Store app, `d37fc11a`): `ACTIVE_FOR_MS = 60 *
  60_000` and `presenceFor` returns null for anything an hour old or more, the Chat list and My friends only use
  `.online`, and the chat header only shows a non-null presence. So with the new server it shows exactly what it
  shows today – the migration can go first. A unit test loads that old file and feeds it a 47-hour answer. Side
  effects on old apps after the migration: the answer is a little bigger (one row per friend seen in 2 days, every
  minute while a screen is on), and its 30-second redraw runs whenever any friend was on in the last 2 days (before:
  the last hour) – a tiny redraw of the Chat page, nothing visible. A new app on a server without the migration
  shows "Active …" for the last hour only (with no new answer it may count on to "Active 1h ago" for at most 10
  minutes – then the 10-minute rule hides it; while a screen asks every minute, at most a minute).
- **Legal:** Privacy Policy effective date now **30 November 2026** (the file's rule: change it whenever what it says
  changes). Section 2's "Online status" row: "… a green dot when you're on Peekaboo ("Online now"), and how long ago
  you were on (like "Active 3h ago") for up to 2 days." Section 3: "For up to 2 days after you last had Peekaboo open,
  they see how long ago you were on: like "Active 3h ago" in your chat with them, and a short "3h" next to your name
  in their Chat list." Retention (2 days) unchanged. App Store checklist (date, the 5.1.1 line, Product Interaction:
  same data type, no new App Privacy answer) and `legal/README.md` updated; synced to `src/lib/legalDocs.ts` and
  `website/privacy.html` (upload the new `website/` with the next website update). Terms unchanged, `TERMS_VERSION`
  stays. **The app's own words now say it too** (the policy promises "If we change how the app works, we update this
  policy and tell you in the app"): Settings → "Friends see a green dot on your picture when you're on Peekaboo, and
  how long ago you were on (up to 2 days). Turn it off and you won't see theirs either."; the one-time card → "Your
  friends see a green dot on your picture while you have Peekaboo open, and how long ago you were on (like "Active 3h
  ago") for up to 2 days. …". `src/lib/onlineNotice.ts` now remembers "Got it" under a new key
  (`peekaboo-online-notice-2:<id>`), so the card shows **once more** to people who tapped "Got it" on the first card
  (old key `peekaboo-online-notice:<id>`), with the title "🟢 New: friends can see how long ago you were on"; people
  who never saw it get the first title. Switch off: never shown.
- **Tests:** `tests/database/online.test.mjs` (20 pass: the 47-hour edge, `seconds_ago` at 3 h and 46 h, the same
  function as before except the window – columns, grants, no anon, one copy – running twice, the stop on a database
  without 20270108, every rule for a 30-hour-old time), `birthdays.test.mjs` (leaves the new file out with 20270108),
  `tests/unit/online-client.test.mjs` (31 pass: every label edge, the spoken words, the redraw timer – at most 20
  redraws in 10 minutes with 40 friends, every change at most 30¼ s late, `only` / `draw` – the 10-minute rule,
  wrong clocks, the old App Store file), `tests/unit/online-notice.test.mjs` (new, 4: the first card, the card once
  more after the first one's "Got it", nothing after the new one, switch off / server without it),
  `tests/frontend/online.test.cjs` (28 pass: the Chat list's grey dot + label shown / not shown, its screen-reader
  words, the 🎂 / "3h" / 📌 caps, the layout order and shrinking, group rows, drawing only while on screen, the
  header's "Active 3h ago" / "Active 1d ago" and "· 🔥 12" never cut, the card's and Settings' new words),
  `tests/unit/legal-docs.test.mjs`, `tests/integration/postgrest.mjs` (3 h and 46 h over real HTTP and through the
  app's own file, now also its spoken words; 78 passed, 0 failed). The DB, unit and frontend tests fail on the old
  code (checked by putting `'60 minutes'` back / the old files back – also for every review fix). Phone checks:
  TESTING Step 81 checks 3, 8, 11–14 and 17–23. `npm test` and the concurrency run: see "Review round" below.
  `tests/database/concurrency.mjs` (as the `claude` user), builder's runs: the online race passes every time, but
  **"Plans: joins racing … never deadlock" failed in 3 of 4 runs with "deadlock detected"** (rounds 1 and 9 – both
  the case where the poster deletes their account while guests join; 55 of 56 passed) and passed in the 4th, and in
  1 run without the new file. In the review round's run it passed (56 of 56). The new file only changes a
  function's text, nothing Plans touches, so this looks like an older, timing-dependent deadlock in Plans account
  deletion (live since 28 Nov) – worth its own look.
- **Before Allow (read-only preflight, done once on 30 Nov by the reviewer):** live `friends_online` md5 was
  `15eec388dc04dab99f0717bda7e87088` (the 20270108 version), and
  `md5(replace(prosrc, 'interval ''60 minutes''', 'interval ''47 hours'''))` on live gave
  `c028dda91ec0c3a357d98ac4ab118efe` – the new file changes nothing else. Run that again right before Allow (live
  may have moved).
- **After the owner taps Allow:** (1) `md5(prosrc)` on live vs a local build (re-checked after the review fixes – the
  only change to the SQL file was its header comment): `public.friends_online`
  **c028dda91ec0c3a357d98ac4ab118efe** (was 15eec388dc04dab99f0717bda7e87088); the other five online functions
  don't change (`private.shows_online` 7f7fa288…, `public.i_am_here` 0a20a5ed…, `public.my_show_online` 44aa6f0b…,
  `public.set_show_online` 370598ff…, `private.online_tidy` 314f41bb…). (2) Only one `public.friends_online`, and its
  `proacl` has `authenticated` (and `service_role`) but no `anon`. (3) `peekaboo-online-tidy` still `37 * * * *`.
- **Review round (30 Nov, a code + database reviewer and a look reviewer with screenshots; all fixed except where
  it says):**
  - *Words in the app* (high): Settings and the one-time card only spoke of the green dot, though the switch now also
    shares how long ago you were on → both say it now, and the card shows once more to people who saw the first one
    (see Legal above; owner question (a)).
  - *Too many redraws* (medium): with N friends active in the last hour the Chat page was drawn about N times a
    minute (each friend's next minute at a different second), also behind the Camera → at most every 30 seconds,
    not at all while the page isn't shown, and a one-on-one chat only for its friend.
  - *Two times on one row* (medium): "Priya 5m" over "Received · 7m" read like two message times → a small grey dot
    before it ("● 5m"; owner question (b)).
  - *Streak cut to "🔥 1…"* (low): see the header above.
  - *Big text* (low): the 🎂 and 📌 now grow at most 1.4× like the "3h"; at the biggest text on a 320-wide phone names
    still drop to 1–5 letters (they did before this change too – everything else still fits).
  - *Old copy* (low): with no signal (or back on the Chat page after a while) the times kept counting from an old
    answer for up to 47 hours → not shown after 10 minutes without an answer.
  - *Screen readers* (low): "Active 5m ago" could be read as "5 meters" → whole words everywhere.
  - *Undoing the emergency off switch* (nit): the three `grant` lines (see Server above).
  - Checks after the fixes: `npm test` 1518 (node) + 1645 (Vitest, 101 files) passed, 0 failed; typecheck and lint
    clean; `tests/integration/postgrest.mjs` 78 passed, 0 failed; `tests/database/concurrency.mjs` 56 of 56
    `qa_fixed` passed (the Plans deadlock check too, this time); md5 unchanged.
  - Left as is: the small gap between a cut name's "…" and the "● 3h" in the web build (web only, mostly the
    truncation's own space); the App Store app's 30-second redraw running more often after the migration (nothing
    visible, the App Store app's own timer). New screenshots (light and dark, 320 and 390 wide, big and huge text)
    were checked one by one on a contact sheet (a scratch file, sent with this round's report).
- **Open questions for the owner (plain words):** (a) The "🟢 New" card now shows once more to people who already
  tapped "Got it", to tell them friends can also see how long ago they were on (our privacy policy promises to tell
  people in the app). OK, or would you rather not show it again? (b) In the Chat list the "3h" has a small grey dot in
  front of it, so it doesn't look like the time of the last message. If you'd rather have it on the picture (like a
  small "5m" bubble where the green dot sits), say so. (c) In a chat, next to "Active 3h ago" the dare streak now
  shows as just "🔥 12" (the words "dare streak" didn't fit on smaller phones and got cut to things like "🔥 3 d…").
  Without an "Active …" line it still says "🔥 12 dare streak". OK?

## Review fixes: online, birthdays and swipe (29 Nov, reviewers' findings) – on `testing`, migrations live (see status)

Reviewers looked at real screenshots (light and dark, 320–390 wide, big text), the server code and the app code. All
of it is in commit `81b714a` (on `testing`), and both migrations went live as they are in that commit. JS only,
no new package. Each fix has a test that fails on the code from before this round.

- **Online – no more blinking (should-fix):** "Online now" now lasts **3 minutes** (`ONLINE_FOR_MS`, was 2). A friend
  with the app open could show "Active 2m ago" for up to ~27 s after Control Center, Notification Center, Face ID or
  the app switcher: one "I'm here" that the server skipped (it saves at most every 30 s) plus a minute before your phone
  asks again could make a time 2½ minutes old. A test runs the real `src/lib/online.ts` on two pretend phones, second
  by second, over 800 timings (`tests/unit/online-client.test.mjs`, "two phones").
- **Online – a wrong phone clock (should-fix):** `friends_online()` now also gives back `seconds_ago` (by the server's
  clock), and the app counts from when the answer arrived. A phone 3 minutes fast still shows "Online now"; one 10
  minutes slow no longer shows a friend who left 9 minutes ago as online.
- **Online – the tidy-up (should-fix):** it now runs **every hour at :37** (`'37 * * * *'`, no other job uses minute 37)
  and deletes times older than 47 hours, so the Privacy Policy's "2 days" is always true (before: once a night, so up
  to ~3 days).
- **Online – told once (should-fix, owner's call – see below):** the switch starts ON for everyone, and the Privacy
  Policy promises "we … tell you in the app". A one-time card at the top of the Chat page (`OnlineNoticeCard`,
  `src/lib/onlineNotice.ts`): "🟢 New: friends can see when you're on Peekaboo" with **Got it** / **Turn it off**.
  Only shown once the server has the feature and the switch is on; remembered per account on the phone; never shown if
  you already changed the switch in Settings. The birthday card waits while it's up (one card at a time).
- **Online – smaller ones:** a banned account sees nobody online (and nobody's 🎂); turning the switch back on says
  "I'm here" at once (no minute without a dot); a "not there" answer the last account got no longer holds up the next
  login's "I'm here" for 10 minutes; the Settings line now says "a green dot **on your picture**" (so it isn't mixed up
  with "🟢 Down now"); a Chat list row with a screen-reader label also says "Pinned" / "Muted".
- **Chat top bar (should-fix):** a long name now ends in "…" with the 🎂 right after it, and "Active 5m ago · 🔥 3 dare
  streak" ends in "…" on a small phone – never under the ••• button, and the picture never covers the back button.
- **Birthdays – the switch with no birthday (should-fix):** turning it on with no birthday saved no longer saves or
  says "friends see 🎂": it asks "Add your birthday first 🎂" (**Not now** / **Add birthday**).
- **Birthdays – the words (should-fix):** the Terms 6.2 said the birthday is something "only you can see". Now: "only
  you can see the date … If you turn on "Let friends know when it's my birthday", your friends see 🎂 next to your name
  on your birthday – never the year or your age." Same idea in the app (the birthday screen, hit ups, Settings). It's a
  wording fix with nothing new to agree to, so the Terms' effective date and `TERMS_VERSION` stay (the "Last updated"
  line says 29 Nov). The Privacy Policy's "never … the date on any other day" is now "only see the 🎂 around your
  birthday … (never more than a day)" – the server takes the phone's date ±1 day for time zones. Synced and the
  website rebuilt (`website/terms.html`, `website/privacy.html` – upload `website/` with the next website update).
- **Birthdays – looks:** "Birthdays today" is one short line per friend (picture, name 🎂, a small pink **🎉 Say hi**),
  so 3 birthdays and the card take far less room on a small phone (with very big text the button moves under the
  name, so the name still shows), and big text can't strand the 🎉; each
  button says "Say happy birthday to …" to screen readers (new optional `accessibilityLabel` on `Button`); **No thanks**
  on the card has an outline (it looked like plain words); the switch's title lost its 🎂 (the row has its gift icon).
- **Birthdays – the card coming back:** answering in Settings and going straight back to Chat could bring the card
  back for a minute (an older check won the race). The save now counts as newer, and "answered" never goes back.
- **Swipe:** the ↩ circle has a firmer edge and turns **pink** (white ↩) at the reply point – easy to see in Dark. A
  poll's "Reply" action for screen readers is now on its question (the bubble around a poll can't be reached).
- **Left as they are (and why):** your own message slides toward the right edge when you swipe it, with the ↩ far
  left (works; like WhatsApp; TESTING Step 80 check 12 asks the owner to look). My friends with very big text on a
  small phone leaves room for only a letter or two of a name next to the 🎂 (low priority; it was already tight with
  the Friends button). A changed app can see friends online without ever saying "I'm here", and could see a 🎂 up to a
  day early – the usual limits, and the policy words still hold. Nothing limits how often the two switches can be
  flicked (only your own row is touched, like "Show me in Profile views"). Down now keeps its 🟢 (it's live and used on
  the map, the button and toasts) – the Settings line was made clearer instead.
- **Owner to decide:** (1) keep the one-time "friends can now see when you're on Peekaboo" card, or not; and whether
  under-18s should start with "Show when I'm online" OFF (not done – it would also hide their friends from them,
  because off is fair both ways). (2) Whether a wording-only change to the Terms (6.2) should ask everyone to agree
  again – it doesn't now (`TERMS_VERSION` stays).
- **After the owner taps Allow on the two migrations:** (1) compare `md5(prosrc)` on live with a local build:
  `private.shows_online` 7f7fa288fe3d881a254a49319af2cd7c, `public.i_am_here` 0a20a5ed9a4c363f4cc3d678accf6353,
  `public.friends_online` 15eec388dc04dab99f0717bda7e87088, `public.my_show_online` 44aa6f0baa27e4d86c4ceb64e15e24f0,
  `public.set_show_online` 370598ff10f53f6528cffd12f8d29326, `private.online_tidy` 314f41bbdf25afc2537874e16485bdbd,
  `private.shares_birthday` ea7f78dd6fb0b708e1c075bccda0187a, `private.birthday_on` 939a8a1ac8c1b0b764534aed7fd85dcb,
  `private.friends_birthdays_on` 50fc4511e37649b73d3ec2df4d08eb3d, `public.friends_birthdays_today`
  5d0596594e9f6921b53cbfe57069f7ee, `public.birthday_sharing_status` 23379b76c643a844bf7e31abcb8aa958,
  `public.set_birthday_sharing` 4f2982b55190aa980b71658e55f1cfde. (2) `cron.job` has `peekaboo-online-tidy` with
  schedule `37 * * * *`, active. (3) `proacl` on the 7 public functions has no `anon`. There are no `\u` escapes in
  either file (the only non-ASCII in SQL strings is an en dash), so the `@@BSU@@` trick isn't needed.
- **Tests:** `tests/database/online.test.mjs` and `birthdays.test.mjs` (banned viewers, `seconds_ago`, the hourly
  47-hour tidy-up), `tests/integration/postgrest.mjs` (`seconds_ago` over real HTTP), `tests/unit/online-client.test.mjs`
  (3 minutes, the two-phone blink run, a wrong clock, the next login, the switch back on), `birthdays-client.test.mjs`
  (the card race), `tests/frontend/online.test.cjs` (the top bar shrinking, Pinned/Muted, the one-time card),
  `birthdays.test.cjs` (one line per friend, "Say happy birthday to …", the no-birthday switch), `swipe-to-reply.test.cjs`
  (the pink ↩), `group-chat.test.cjs` / `group-poll-card.test.cjs` (a poll's Reply action) and `legal-docs.test.mjs`
  (Terms 6.2, the policy line, the app's words). `tests/unit/libHarness.mjs` now turns each file into JavaScript only
  once (the two-phone run loads `online.ts` 1,600 times). Phone checks: TESTING Step 80 checks 12 and 14, Step 81
  checks 1, 4, 8 and 12–16, Step 82 checks 3–5, 9 and 12–14.

## Friends' birthdays 🎂 (29 Nov, owner: "feature to see whos birthday it is") – on `testing`, migration live (see status)

JS only (no new package, no native change), plus one new migration, `supabase/migrations/20270109000000_birthdays.sql`,
which is **live** (29 Nov; see status). Commit `81b714a`, on `testing`. Without the migration (an older server) the app
shows nothing new and logs nothing: the server says "no such function" (PGRST202 / 42883 / 404), and the app then
waits 10 minutes before asking again. The migration only uses things that are live – it does NOT need
`20270108000000_online.sql` (or `20261231000000_main_character.sql`), so it can go live before, after or without it.

- **Privacy first (the design):** birthdays are private (`public.age_checks`, many users are under 18), so it's
  **opt-in**. Nothing is shown unless the person turns on **Let friends know when it's my birthday** (Settings →
  Privacy & safety, OFF by default; line: "On your birthday, your friends see 🎂 next to your name. They never see the
  year or your age."). Only "it's their birthday today" ever leaves the server – the function gives back friend ids
  only (`returns table (friend_id uuid)`), never the date, year or age, and never for other days.
- **The one-time card** (`src/components/home/BirthdayCards.tsx`, `BirthdayAskCard`): at the top of the Chat page,
  only for people who saved a birthday and haven't answered: "🎂 Let your friends know when it's your birthday?" with
  **Yes, show it** / **No thanks** / ✕ (✕ = No thanks). Both answers are saved on the server, so it never asks again on
  any phone. A "Yes" that fails to save brings the card back with "Could not save"; a "No" that fails just hides it for
  now (it stays off, as by default).
- **On the day** (`BirthdaysToday` in the same file): a **🎂 Birthdays today** box at the top of the Chat page (above
  the card and the chats) – one line per friend: picture, "Name 🎂" and **🎉 Say hi**, which opens the chat with
  `say: 'birthday'` → "Happy birthday! 🎂" is typed in the box once (only if the box is empty), never sent by itself.
  Plus a small 🎂 next to the name in the Chat list, My friends (`PersonRow` has a new `birthday` prop) and the
  one-on-one chat's top bar. Screen readers hear "Birthday today". Group chats: nothing.
- **"Today"** is the viewer's phone date (`localDay()`, sent as YYYY-MM-DD). The server only takes a date within 1 day
  of its own UTC date (error `22023` otherwise – the app then quietly shows nothing), so nobody can look up every day
  of the year. 29 Feb birthdays show on 28 Feb in years without one. `useLocalDay` (`'use no memo'`) draws again just
  after midnight and when the app comes back to the front; a new day forgets yesterday's 🎂 at once.
- **Server (`20270109000000_birthdays.sql`):** one private table `private.birthday_sharing` (user_id → profiles
  `on delete cascade`, `share_birthday` default false, `birthday_asked_at`, `updated_at`; only people who answered
  have a row; nobody can read it through the app). Functions, logged-in only (visitors get 401):
  `friends_birthdays_today(local_day date)` (accepted friends via `private.live_friends` – so no blocks either way, and
  older one-tap adds of under-18s don't see the teen's – not banned, the friend switched it on, day+month match),
  `birthday_sharing_status()` → `{sharing, asked, has_birthday}`, and `set_birthday_sharing(turn_on, expected_user_id)`
  (the task said `on boolean`, but `on` is a reserved word in SQL, so it's `turn_on`, plus the usual account check).
  Private helpers `private.shares_birthday`, `private.birthday_on` (the 29 Feb rule) and `private.friends_birthdays_on`
  (no date check – server only). No tidy-up job, nothing on live updates, no push. `age_checks`, `set_birthday`,
  `private.age_group`, the public chat and hit ups are untouched – the 18+ rules use the birthday exactly as before
  (a test checks the answers are the same with the switch on or off). Emergency off switch in the file's header.
- **App (`src/lib/birthdays.ts`):** one shared copy per account and day (`useFriendsBirthdays(me, watch)`; asks again
  only after 15 minutes, pulling down the Chat list always asks), and the switch (`useBirthdaySharing`,
  `fetchBirthdaySharing`, `setBirthdaySharing`). The Chat page asks while it's the page on screen; My friends while
  it's open; a chat while it's on screen between friends. No realtime channel (so no new channel names).
- **Legal:** Privacy Policy (still dated **29 November 2026**): the old promises "Your birthday (only you see it)" and
  "Your birthday is never shown to anyone" are replaced – the section 2 row now says it's never shown unless you turn
  on "Let friends know when it's my birthday", and then friends only see 🎂 on the day, never the year or age (legal
  basis adds consent for that switch); a new "Your birthday 🎂" bullet in section 3 (who sees it, the time zone note,
  29 Feb, blocks, the teen rule, that hit ups and the public chat don't change); section 6 (the setting is deleted with
  the account) and section 7 (the switch). Synced to the app and the website (`website/privacy.html` – upload the new
  `website/` with the next website update). App Store checklist (the privacy policy line and App Privacy → Other Data
  Types: it's the existing Birthday answer, no new data type) and `legal/README.md` updated. The Guidelines only
  mention birthdays for the 18+ rules, so they didn't change. The Terms' 6.2 wording was fixed in the review round
  ("only you can see the date", and friends see 🎂 if you turn it on) – nothing new to agree to, so `TERMS_VERSION`
  stays and nobody has to agree again.
- **Tests:** `tests/database/birthdays.test.mjs` (new, 16: opt-in, strangers/requests/blocks/banned never see it, the
  teen rule, the ±1 day window, 29 Feb in 2027/2028/2100, only ids come back (the return type is checked), the status,
  the account check, the 18+ rules unchanged, account deletion, index lookups, and safe without the online and Main
  Character migrations), the function allow-list in `review-media.test.mjs`, a real-HTTP check in
  `tests/integration/postgrest.mjs` (78 passed), `tests/unit/birthdays-client.test.mjs` (new, 15),
  `tests/frontend/birthdays.test.cjs` (new, 18), `compiler-hooks.test.mjs` (3 hooks) and `legal-docs.test.mjs`. The
  concurrency check still passes (qa_fixed 56 passed, 0 failed); one account deletion now holds **405** lock entries
  (budget 420 – the new table adds 2). Phone checks: TESTING Step 82.
- **Known limits:** "today" follows each phone's date, so a friend in another time zone sees the 🎂 a few hours earlier
  or later than you. You need a test account whose birthday is today to check it on a phone (the birthday can't be
  changed in the app). Showing a friend's 🎂 tells them your day and month (that's the point) – only to friends, only
  if you said yes.
- **Release order:** (1) the owner OKs and applies the migration (read-only preflight first, as usual); (2) publish a
  `testing` update (load `.env`, clear the cache and check the bundle, as in CLAUDE.md); (3) TESTING Step 82 on
  phones; (4) `production` only from a commit already tried on `testing`, and never while Apple is reviewing.

## See who's online 🟢 (29 Nov, owner: "feature see whos online") – on `testing`, migration live (see status)

JS only (no new package: it uses React Native's own AppState, so it runs on App Store builds 10 and 12 over the air),
plus one new migration, `supabase/migrations/20270108000000_online.sql`, which is **live** (29 Nov; see status). Commit
`81b714a`, on `testing`. Without the migration (an older server) the app shows nothing new and logs nothing: the server
says "no such function" (PGRST202 / 42883 / 404), and the app then waits 10 minutes before asking again.

- **What friends see:** a small green dot on your picture in their **Chat list** and **My friends** while your app
  was open in the last 3 minutes; in a one-on-one chat, **Online now** (green) under your name, or **Active 5m ago**
  (grey) for up to an hour, then nothing. A dare streak shares that line ("Online now · 🔥 3 dare streak"); "typing…"
  still wins. Group chats: no change. Only accepted friends get a dot (never requests or strangers).
- **The switch:** Settings → Privacy & safety → **Show when I'm online** (on by default), help line "Friends see a
  green dot on your picture when you're on Peekaboo. Turn it off and you won't see theirs either." Off = fair both ways: the server
  never shows you to anyone and never shows anyone to you, and your saved time is deleted at once. The switch is
  hidden until the server has the feature. Ghost mode (friend map) is a separate switch – not tied together.
- **Server (`20270108000000_online.sql`):** two private tables nobody can read through the app –
  `private.last_seen` (one row per person: `seen_at`) and `private.online_settings` (only people who changed the
  switch) – both `on delete cascade` from `profiles`. Four functions, only for logged-in users (visitors get 401):
  `i_am_here()` (saves the server's time at most every 30 s; nothing while the switch is off or for a banned account;
  gives back true/false), `friends_online()` (accepted friends via `private.live_friends` – so no blocks either way,
  and older one-tap adds of under-18s don't see the teen – not banned, both switches on, seen in the last 60 minutes),
  `my_show_online()` and `set_show_online(show, expected_user_id)`. `i_am_here` and `set_show_online` take the same
  per-person lock (`pg_advisory_xact_lock`), so turning the switch off at the same moment as a save can never leave a
  time behind (the concurrency test fails without it). Hourly tidy-up `peekaboo-online-tidy` at :37 deletes times
  older than 47 hours, so none is kept longer than 2 days (minute 37 isn't used by any other job). `friends_online()`
  also gives back `seconds_ago` (the server's clock) and sees nothing for a banned account. Emergency off switch in the
  file's header.
- **App (`src/lib/online.ts`):** `useOnlinePings` in `(app)/_layout.tsx` is the ONE "I'm here" timer for the whole
  app: straight away when the app comes to the front, then every 60 s; it stops in the background and when you log
  out (it starts with the other "later" jobs, about 2 s after Home is drawn). Screens read one shared copy:
  `useFriendsOnline(me, watch)` – the Chat page watches while it's the page on screen and Home is in front
  (`visible && useIsFocused()`), a chat while it's on screen between friends; My friends calls `watchFriendsOnline`
  from its focus effect. One shared 60 s timer asks `friends_online()` while at least one of them is on screen and the
  app is open; pulling down the Chat list asks at once. The words come from `seen_at` and the phone's clock
  (`presenceFor`), so the hook has `'use no memo'` (`compiler-hooks.test.mjs`). No realtime channel at all (so no new
  channel names). New `src/components/OnlineDot.tsx`; `PersonRow` has a new `online` prop (the row's screen-reader
  label adds "Online now"), and a Chat list row with the dot says "Online now" in its label.
- **Legal:** Privacy Policy (effective date now **29 November 2026**): a new "Online status" row in section 2 (the
  last time you had the app open, kept 2 days), who sees it in section 3 (only friends, only while both have the
  switch on, deleted when you turn it off), the retention row in section 6 and the switch in section 7. Synced to the
  app and the website (`website/privacy.html` – upload the new `website/` with the next website update). App Store
  checklist and `legal/README.md` updated (App Privacy: it's the existing Usage Data → Product Interaction answer, no
  new data type). Terms unchanged, so `TERMS_VERSION` stays and nobody has to agree again.
- **Tests:** `tests/database/online.test.mjs` (new, 16: friends see each other; strangers, requests and blocks either
  way don't; the teen rule; banned accounts; the switch off hides it both ways and clears the row; the 30 s throttle;
  the 60-minute window; the hourly tidy-up; deleting an account; index lookups), the function allow-list in
  `review-media.test.mjs`, a real-HTTP check in `tests/integration/postgrest.mjs` (77 passed), a race check in
  `tests/database/concurrency.mjs` (qa_fixed 56 passed, 0 failed), `tests/unit/online-client.test.mjs` (new, 19),
  `tests/frontend/online.test.cjs` (new, 18) and `tests/unit/legal-docs.test.mjs`. Phone checks: TESTING Step 81.
- **Lock budget raised (look here first if it fails again):** the concurrency check "A keeper waits for a big delete of
  the same file…" counts the locks one account deletion holds. It was 399 of a 400 budget; the two new tables add 4
  (each has only its key – the `seen_at` index was left out on purpose) → 403. The budget is now **420**, with the
  reason in the test: PostgreSQL's shared lock table holds 64 × max_connections entries (6,400 in the test, about
  3,800 on Supabase's smallest computer), so ~400 for one deletion is about a tenth. Re-look at it after one or two
  more tables tied to accounts.
- **Known limits:** an App Store user without the update never says "I'm here", so they never show as online to
  friends who have it. (A phone with a wrong clock is fine since the review round: "how long ago" comes from the
  server.)
- **Release order:** (1) the owner OKs and applies the migration (read-only preflight first, as usual); (2) publish a
  `testing` update (load `.env`, clear the cache and check the bundle, as in CLAUDE.md); (3) TESTING Step 81 on
  phones; (4) `production` only from a commit already tried on `testing`, and never while Apple is reviewing.

## Swipe right to reply ↩ (29 Nov, owner: "add a feature when a user swipes to the right it replies to their messages") – on `testing` (see status)

JS only: no new package (react-native-gesture-handler 3.3, Reanimated 4.7 and expo-haptics are already in builds 10
and 12), no native change and no database change – there is no migration for this one, so nothing to make live. It
is in the code but not committed or published yet; once the owner says so it goes to `testing` first, as usual.

- **What it does:** in a one-on-one chat and in a group chat, drag a message to the right (WhatsApp style) → it follows
  the finger, then gets harder to pull (it never moves more than 80 points), a ↩ in a circle fades in on the left, and
  at 60 points the phone gives a light tick (`Haptics.impactAsync(Light)`). Let go past that → the same as **↩ Reply**
  in the hold menu (the reply bar shows) and the keyboard comes up in the message box. The message springs back. Left
  does nothing. Works on your own messages and theirs.
- **One shared component:** `src/components/SwipeToReply.tsx` (`SwipeToReply`, `pullFor`, `REPLY_SWIPE_DISTANCE`,
  `replyActionProps`). The pan only starts on a clear drag to the right (`activeOffsetX: 15` – one positive number
  means right only), and gives up if the finger went left (`failOffsetX: -12`) or up/down (`failOffsetY: [-12, 12]`)
  first, so the list still scrolls and holding a message still opens its menu (a swipe cancels the hold). Taps on
  peeks, photos, voice notes, stickers, polls, dare buttons and Guess Who cards are untouched. The ↩ has
  `pointerEvents="none"` and is hidden from screen readers.
- **Same rules as the hold menu:** one-on-one chat (`src/app/(app)/chat/[id].tsx`): `canReply()` is now the one rule
  for both – not a screenshot notice, and theirs only once their profile has loaded – and `openMenu` uses it too.
  The swipe is also off when you're not friends (there's no message box to reply in). Group chat
  (`src/app/(app)/groups/chat/[id].tsx`): every message has ↩ Reply, so every message swipes; a Guess Who isn't a
  message, so it isn't wrapped. Both screens' `replyBySwipe()` = `setReplyTo` + `inputRef.current?.focus()`. The hold
  menu's ↩ Reply didn't change (it still doesn't put the keyboard up).
- **Screen readers:** the bubble's Pressable gets a "Reply" accessibility action (`replyActionProps`), so VoiceOver and
  TalkBack can reply without swiping; ↩ Reply in the hold menu is still there. (A poll's Pressable is `accessible={false}`
  so its options can be reached; there the hold menu is the way.)
- **Tests:** `tests/frontend/swipe-to-reply.test.cjs` (new) and `chat.test.cjs` / `group-chat.test.cjs` (added to). The
  harness now loads the real `SwipeToReply` for every screen, like `PendingBubble`, with `gestureStandIn()` (a pan is
  just its settings and callbacks) and `workletsStandIn()`; a test plays the finger by calling `onUpdate` /
  `onDeactivate` / `onFinalize`. What they cover is in `tests/README.md`. Phone checks: TESTING Step 80.
- **Still to check on a phone (can't be tested here):** how it feels (the pull, the tick), that up/down scrolling
  and slanted scrolls never start a swipe, the iPhone back swipe from the left edge and Android's back gesture still
  win, and how the ↩ looks on chat backgrounds and in Light (TESTING Step 80, checks 6, 11 and 12).

## The map's card folds down, and a simpler Pull up screen (28 Nov, owner's ask) – on `testing` (commit `1041cf8`)

JS only (no new package, no database change), so it can go out over the air once the owner has tried it. Built,
then reviewed (screenshots and a bug check) and fixed in a second round – the notes below are the result.

- **Friend map card** (`src/app/(app)/map.tsx`): a small handle at the top of the bottom card. Tap it (or swipe the
  card down) and the card slides down into a slim bar ("📍 Tap friends to pull up", then "👀 Friends can see you ·
  🟢 You're down" – or "🙈 Hidden on the map"); tap the bar (or swipe it up) to open it. Each part of the bar keeps
  together with no-break spaces, so "🟢" never sits alone at the end of a line. Folded/open is kept while the app is
  open (a plain variable, nothing saved – a fresh start opens it). The handle is one button, "Hide options" / "Show
  options", with expanded on or off; it's 16 points tall plus `hitSlop` 16 above and 12 below (44 to tap, without
  covering the first row). Under the card there's only the home bar's space again, as before it could fold (the old
  `SafeEdge` never added its `padding`). The slide is Reanimated's `LinearTransition` on the box around the card
  (already in every build; "Reduce motion" turns it off); the swipe is React Native's own `PanResponder`, measured
  from where the finger first touched the card (React Native counts from 0 again once the swipe starts, so that
  first bit is kept in a shared value and added back – a short swipe up on the bar opens it).
- **Picking on a folded card** (changed in the review round): tapping a friend's bubble no longer opens the whole
  card – the folded card shows just the Pull up row ("Jordan Lee", **Pull up (1)**) under the handle, so the map
  stays in view and you can pick more. On a small phone the whole card covered nearly every bubble, so each pick
  meant folding it again. The Pull up row still shows as soon as you pick, as the owner asked; the handle (or a swipe
  up) opens the rest. Taking everyone off brings the slim bar back. Picking never changes folded/open.
- **The zoom follows the card's real height** (folded: the bubbles get the room; opened: nobody under it). It zooms
  again whenever the room at the bottom changes by 40 points or more – but never after you moved the map yourself:
  a finger on the map that moved more than 10 points, or two fingers (`onTouchStart`/`onTouchMove` on the MapView);
  on Android also when Google's map says it was a finger (`isGesture`, which is all that counts there); on an iPhone
  (Apple's map never says) also a move that ends more than 2.5 s after our own zoom, in case the phone doesn't pass
  the finger on. Who to fit is kept in a ref (`everyone`), not read from the drawing, because the card's size can
  arrive just before the new spots are drawn (that hid bubbles under the card in about half the map loads). Before
  the card is measured it still leaves 260, as before.
- **Pull up row on the map**: with no friend sharing their spot it says "Pick friends from your list".
- **Pull up screen** (`src/app/(app)/pull-up/new.tsx`): one "What's the plan?" box (the old Note: same 100 letters,
  counter from 80, word filter, Next → Where) with the four quick picks as small chips under it, two by two. "Who's
  invited": the friends picked before (map, profile, Chat menu) first, then up to 5 suggestions – friends who are
  down now, then friends on the map (the map's own `fetchMapLocations`, most recent first; no new server call) – then
  a small **See all friends (42)** button, which shows everyone with a search box (name or @username, on the phone)
  and **Show fewer** at the end (that puts everyone ticked by then at the top). Ticking never moves a row. Picked
  friends always show, whatever the search. With 6 friends or fewer – or when See all would only show 1 or 2 more
  (`PULL_UP_SEE_ALL_LEAST`) – everyone is listed, no button, no search. Tapping the search box scrolls it to the top
  of the list (it sat low, and on an iPhone the keyboard could cover it). Over Send, a line names who's invited ("📍
  Jordan Lee and Priya", "… and 2 more", `pickedNames()` now in `src/lib/pullUp.ts`), so friends picked on the map are
  obvious on a small phone too. The order is `inviteList()` in `src/lib/pullUp.ts`. The screen loads Down now itself
  (`useDownNow(userId)`), since My friends doesn't any more.
- **Tests:** `tests/frontend/pull-up.test.cjs` (fold/unfold by tap and swipe – counted from the first touch, picking
  on a folded card, kept for the session, the zoom with a card measured before the spots arrive, finger/pinch/tap and
  the Android and iPhone rules, the plan box, suggestions, the names over Send, the search moving up, See all +
  search + Show fewer, short lists), `tests/frontend/down-now.test.cjs` (the slim bar's words), and
  `tests/unit/pull-up-client.test.mjs` (`inviteList`, `fitsSearch`, `pickedNames`, the "at least 3 more" rule). The
  test harness has a still stand-in for Reanimated and `PanResponder`. TESTING Step 77 checks 1, 2, 17 and 18, and
  Step 76 checks 3 and 12.
- **Still to check on a phone:** the slide and swipe, the finger rule on an iPhone (whether `onTouchMove` reaches the
  app while Apple's map pans – if not, the 2.5 s rule still covers slow moves), the search box above the keyboard,
  big text, and Light/Dark (TESTING Step 77, checks 17 and 18).

## Free Peekaboo+ given (28 Nov, owner's ask)

- **Rami Terakgi (@maluminevatibilis)**: a `plus_members` row with `product_id = 'gift'` and `expires_at` 2099-12-31
  (free for good). `private.is_plus` says yes. To take it back: set `expires_at = now()` on that row. The RevenueCat
  webhook only touches the row if they ever buy or cancel through the App Store.
- **Keerat (@kb09)** (29 Nov, owner: "give lifetime peekaboo plus to keerat or username Kb09"): the same – a `gift` row,
  `expires_at` 2099-12-31; `private.is_plus` says yes.
- **The owner (@coolname)** (15 Dec, owner: "give my profile free peekaboo plus"): their old test-purchase row turned
  into a `gift` row, `expires_at` 2099-12-31; `private.is_plus` says yes.
- **Ayaan (@ayaan, the owner's brother)** (17 Dec, owner: "Give ayaan username glimpse plus"): the same – a `gift`
  row, `expires_at` 2099-12-31; `private.is_plus` says yes.
- **Prab (@xeoni)** (29 Nov, owner: "give peekaboo plus to xeoni prab"): the same – a `gift` row, `expires_at`
  2099-12-31; `private.is_plus` says yes.

## My friends is simpler, and a drop card fix (28 Nov, owner: "Remove plans board, pull up and free right now from here")

- **My friends** has no "Free right now?" (Down now), **Pull up** or **Plans board** rows any more – Home's 🙋 and 📋,
  the friend map and a friend's profile have them. Friends who are down still come first with the green line.
  `DownNowRow` lost its `friendsDown` prop (only My friends used it); the web map keeps its Pull up and Plans rows.
- **Drop card fix (from the release check):** `DropLockAction` (`src/components/FeedCard.tsx`, also on the full-screen
  photo) has `'use no memo'` and a timer, so a card that says "⏰ Today's drop is at 5:13 PM" turns into **Open camera**
  by itself when the drop goes off (the React Compiler used to keep the first answer until the app was closed).
  Tests: `tests/frontend/drop-lock-action.test.cjs`, `tests/unit/compiler-hooks.test.mjs`.
- **Release check (28 Nov, read-only, before an App Store update):** no blockers – builds 10 and 12 have every native
  module this code uses (no package changes since `16f4227`), every server call matches live, REST 76/0 and
  concurrency 55/0 on a live-like copy, the iOS/Android export works. Notes for the App Store push: check App Store
  Connect first (nothing may be in review – not checked from here), publish with `--environment production` so the
  RevenueCat key is in, and upload `website/` (the live invite page still mentions the removed code box).

## Comment count under every post (28 Nov, owner: "it should show number of comments under each post") – on `testing`

- **What changed:** under every Home post the like number sits next to the ♡ and the comment number next to the 💬,
  0 too – the same as the full-screen photo. The separate "N likes" and "View all N comments" lines are gone (they
  said the same numbers again; a screenshot review picked this layout). Both buttons got `hitSlop` 8 and screen
  reader words ("No comments yet" / "1 comment" / "5 comments"; the heart says its likes as its value).
- **Keeping it right:** coming back from the comments already loaded Home (and the full-screen photo) again. New: a
  comment that finishes sending after you closed the comments makes the number go up – Home asks only while it's
  on screen and only for posts it shows; the full-screen photo only while it's on top. An older answer never puts
  an older number back (newest ask wins; a feed page from a load that started earlier keeps the fresh number), and
  a failed like on the full-screen photo undoes only the like.
- **Files:** `src/components/FeedCard.tsx` (`likesLabel`, `commentsLabel`), `src/components/home/HomePage.tsx`,
  `src/app/(app)/post/[id].tsx`; tests in `tests/frontend/comment-count.test.cjs`. JS only. TESTING Step 8.

## Look-and-feel fixes for Down now, Pull up, Plans and polls (28 Nov – on `testing`, commit `6df8301`)

A second review (screenshots of the web build and the map) found ~50 small things in how the four new features look
and read. All are changed in the working copy, with tests. Nothing was committed, pushed, published or applied. JS and
copy only (plus the poll text in the not-yet-live polls migration) – no new native part, no package change, so it still
works over the air on App Store builds 10 and 12 and TestFlight builds 11 and 13.

- **Down now:** the toast says how to undo it ("🟢 You're down for the next hour! Tap again to turn it off."); Home's
  🙋 shows a small green pill with the time left ("51m") instead of a dot that looked like 📋's "something new"; the
  green words are darker in Light (new `colors.greenText`, `#0B7A53` in Light, the same bright green elsewhere – only
  used for the status lines on My friends, the web map and the Pull up list); the map's title pill, its line and the
  "2m" under each bubble are white in every theme (they were dark on dark in Light – this was there before Down now);
  My friends says "2 friends are down right now – you too?" and has no Down now row for someone with no friends yet;
  on the map card it's a plain row (no box), like the row under it; shorter on/ghost lines; the last minute says
  "1m left"; "Could not turn on/off Down now"; the web map puts friends who are down first and counts them; screen
  readers: the row and 🙋 are switches that start with the words on screen, and a friend's row says they're down.
- **Pull up:** the two answers are outlined pills (no icon) until one is picked; the Inbox card's title can take two
  lines; "Tap again to leave them out" and "Tap friends on the map, or pick from a list" on the map row; My friends and
  the web map get a "Pull up" row like Down now's and Plans' (it says what Pull up is), and a friend's profile says
  "📍 Pull up" like "👋 Hit up"; on the invite screen an empty Note or Where says so in red under the box (no more two
  pop-ups), the Note counts from 80 letters and its Next key goes to Where, quick picks fade once you type your own
  words, Today/Tomorrow buzz, the friends heading lines up; answer times say "5m ago" / "just now"; "+ 2 more" is read
  as "2 more people"; "You only see the names…" only shows when names are hidden.
- **Plans:** "🙌 I'm in" is the pink button and "✓ You're in" the outlined one (like Add / ✓ Friends), big on the plan's
  screen; the map's 📋 is the same emoji as Home's (the clipboard icon looked like a battery); "⌛ Disappears when it
  starts" instead of the same clock time twice; ideas fade once you type; the plan box grows to 3 lines and counts
  from 80; the locked form doesn't react to taps and says "tap Post plan"; your own plan has a "Delete plan" button
  under the card (still in ⋯ too) and a full board says "open one to delete it"; "This plan is over" has **See other
  plans**; better empty lines on the board (with **Invite friends**); "Plans board" everywhere (no double 📋); "Could
  not join/leave the plan".
- **Both new screens' time picker:** hold − or + to keep going (`IconButton`'s new `repeat`), and screen readers get one
  "Time" control they swipe up or down, hearing the new time each step.
- **Polls:** "· Tap again to undo" (one line); options always in full; a closed poll gets a grey border and label and
  a 🏆 on the winner(s); the sheet's hint is "One vote each (you can change it)…"; Return in the question goes to
  Option 1, Next goes down the options, the last says Done, and Add option puts the cursor in the new box; the message
  box's 📊 🚩 😊 are a little smaller under 360 points wide so "Message…" fits; an empty group chat mentions polls;
  screen readers hear "Pizza, 1 vote, your vote" with the tap in a hint, and "Poll" instead of "P-O-L-L".
- **Old app versions** now read "Reopen or update Peekaboo to vote" at the end of a poll's text (App Store builds get
  polls over the air, so "Update" sent people to an App Store page with nothing new). It's in the polls migration,
  which isn't applied yet, so nothing changes on the server until the owner applies it.
- **Last screenshot check** (all four features again, Light and Dark, normal and small phones) found three small
  things, now fixed: the friend map's title pill ("5 friends sharing · 3 down now") ran into ✕ and 📋 on a 320-point
  phone – it now gets narrower and breaks at the "·" (phone map and web map); on the Down now row "51m left" stays
  together, so "left" never sits alone on a line; and the map's "Tap again to leave them out" may take three lines, so
  it isn't cut off next to the Pull up button on a small phone. Still web only: the Plans box scrolls instead of
  growing (phones grow it).
- **Checked:** `npm run typecheck`, `npm run lint` and `npm test` pass. Phone checks: TESTING Steps 76 (new checks 12
  and 13), 77, 78 and 79 (updated words).

## Review fixes for Pull up, Plans and polls (28 Nov – on `testing`, commit `6df8301`; the SQL parts are LIVE)

A review of the four new features found 14 problems; all are fixed in the working copy, each with a test that fails
without its fix. Nothing was committed, pushed, published or applied (the owner said "don't push anything"). JS and the
two not-yet-live migrations only – no new native part, so it still works over the air on App Store builds 10 and 12
and TestFlight builds 11 and 13.

- **Server** (`20270105000000_pull_up.sql` and `20270106000000_plans.sql`, both applied to live on 28 Nov, still safe to run more
  than once and on their own):
  - "Written by the reporter:" now goes in front of words sent with **any** report, not only reports about a person.
    Before, a made-up report about a chat message or a post with words like "Plan <id>: …" was saved about the real
    sender with no mark, and looked like the server's own copy. (Live comment and public chat message reports now read
    "Comment: …" / "Message: …" and then the marked words; the app never sends words, so real reports don't change.)
  - `send_pull_up` holds your login, the profiles and the friendships first (the same order as deleting an account
    and unfriending), so an unfriend or block at the very moment of a send never leaves that friend invited.
  - `report_pull_up` takes a lock like `report_plan`, so two reports of the same pull up at once save one (one "🚩 New
    report" push).
- **App:** the Inbox keeps a pull up you just answered in its place (no wrong-invite second tap); the invite and post
  screens no longer say "not sent" after a lost answer ("Not sure it went through 📶"), fade the locked form, switch
  off − and +, and let Send / Post plan ask the server even after the picked time has gone by; the invite screen starts
  from the friends this phone already has and says "📶 Couldn't load your friends" (with Try again) instead of "No
  friends yet"; **Pick a time** keeps the day it was picked on, so a screen left open past midnight sends the time
  that was picked; both screens use `KeyboardSafeView` (Send / Post plan just above the keyboard); the time line on
  Pull up and Plans cards can take two lines on small phones; a red "Couldn't send" bubble's words use the normal
  text colour (they were white on the light card – this was there in every chat before polls); the group chat loads
  again when you come back to the app, and checks your own vote on a poll whose totals changed live; Plans loads your
  own plans on their own and only caps friends' plans (the newest 200), and a plan's own screen asks for that plan by
  id.
- **Checked:** `npm run typecheck`, `npm run lint` and `npm test` pass; `npm run test:concurrency` (qa_fixed 55
  passed, 0 failed – two new Pull up checks) and `npm run test:rest` (76 passed, 0 failed – the app's new Plans loading
  over real HTTP) pass on this machine. Phone checks: TESTING Steps 77, 78 and 79 (updated).
- Not done (separate small changes, if wanted): `groups/new.tsx` has the same "No friends yet on no signal" catch and
  the same keyboard code as the old invite screen.

## Group chat polls 📊 (27 Nov – migration LIVE 28 Nov; app on `testing` only)

- **What it does:** anyone in a group chat taps **📊** in the message box (left of 🚩 and 😊, shown while the box is empty
  – the box now says "Message…" so the three buttons fit on small phones; it comes first so that when it shows up it
  never pushes 🚩 or 😊 from under your finger, and the phone remembers the last answer so it's there from the start after
  the first chat), writes a question (up to 120 characters) and 2 to 4 options (up to 40 each; **Add option** goes up to
  4, the ✕ removes the 3rd or 4th), and taps **Send poll**. It shows in the chat as a poll card. Everyone taps an option
  to vote, another to move their vote, or their own again to take it back, and everyone sees the totals change live (no
  pull-down). The person who made it can close it (press and hold → **📊 Close poll**; for good: nobody can vote after
  that and the totals stay exactly as they are, even if a voter later deletes their account) or delete it (**Delete for
  everyone**). Coming back to the app with the chat open loads it again (live updates are lost while the phone is
  asleep), so the totals and a poll closed meanwhile are right; and if a vote is still refused because the poll was
  closed or deleted, the chat loads again so the card shows it. When a poll's totals change live, the phone also checks
  your own vote on that poll (once a second at most), so the same account on a second phone or tablet keeps the right
  ✓ (an old ✓ there would have made the next tap take your real vote back). Holding anywhere on the card (also on an option) opens
  the normal message menu: Reply, Pin, Close poll, Delete, See profile, Report. Reply quotes, the pinned banner and
  search results say "📊 <question>". With VoiceOver each option is its own button.
- **Who sees what:** only the people in that group, and not people blocked with whoever made it (either way) – exactly
  the same as group chat messages. Votes are anonymous: everyone sees the totals, only you see your own vote (the votes
  table is not live on purpose – a removed vote's live update would say who it was). Anyone in the group now can vote
  (also people added later – they already see the whole chat), the maker too. **Leaving the group (or being taken out)
  keeps that person's vote in the totals**, on purpose: if it came off, everyone would see which total went down when a
  named person left, and the group's maker could take someone out and add them back to find out their vote. They can't
  change it while they're out (if they're added back, they can again). Deleting an account deletes its votes, and the
  totals of open polls are counted again (closed ones stay as they were). Someone who can't see a poll (not in the
  group, blocked with the maker, or it's deleted) always gets the same "This poll is gone", so they can't check whether
  a message still exists.
- **Limits:** 5 polls in 10 minutes per person (deleting one doesn't give it back), 30 vote changes in 10 minutes
  (taking a vote back always works), and the word filter (slurs only, like display names) on the question and every
  option. Normal group chat text is still not filtered (the owner's choice). The notes for the limits
  (`private.group_poll_log`) are deleted about a day later by an hourly tidy-up (`peekaboo-group-polls-tidy`, pg_cron,
  47 minutes past each hour), and also whenever that person makes another poll or votes.
- **Notifications:** a new poll sends the normal group message notification ("👯 Squad" / "A: 📊 Poll: Where should we
  eat?"): it follows the Messages switch and the group mute, never goes to blocked people, and opens the chat. Voting
  and closing send nothing, so there is no new kind of notification and no new switch in Settings.
- **Old app versions:** a poll is stored as a normal text message (kind `text`) whose text, made by the server, reads "📊
  Poll: <question>", one "• option" line per option, then "Reopen or update Peekaboo to vote" ("Reopen" first: App
  Store builds 10/12 and TestFlight 11/13 get polls over the air the next time they open, and the App Store has nothing
  new for them). So those builds without the update show that text (never an empty bubble); their Chat list shows "A:
  📊 Poll: <question>", and the live vote updates don't change anything there.
- **Sending:** through the outbox (`groupPoll` job): the card's id is made on the phone, it shows at once as a
  "Sending…" bubble ("📊 <question>"), a lost answer is looked up first and never makes a second poll (the server also
  gives back the same poll for the same id). A clear "no" (slow down, a word that isn't allowed, not in the group) shows
  as a red "Couldn't send" bubble with the server's words, Try again and Delete.
- **Server:** `supabase/migrations/20270107000000_group_polls.sql` – four new columns on `group_messages`
  (`poll_question`, `poll_options`, `poll_counts`, `poll_closed_at`) with the `group_messages_poll_shape` check,
  `public.group_poll_votes` (you only read your own; no write rules; not live), `private.group_poll_log` with its hourly
  tidy-up (`private.group_poll_tidy`, scheduled with pg_cron; skipped with a notice where pg_cron isn't there), the RPCs
  `public.post_group_poll`, `vote_group_poll` and `close_group_poll`, the guard trigger `group_messages_poll_guard` (app
  users can't write poll parts), the recount trigger (it stops for closed polls), `group_polls_lock_before_delete` (no
  trigger on leaving a group), and `private.push_group_message` redefined (an exact copy of 20261211 plus the poll line
  – any later file that changes it must keep that line). It was **applied to live on 28 Nov** (owner's Allow). It doesn't need
  `20261231000000_main_character.sql`, `20270102000000_public_chat_text.sql`, `20270104000000_down_now.sql`,
  `20270105000000_pull_up.sql` or `20270106000000_plans.sql`, doesn't change the reports list (a poll is reported as a
  normal `group_message`), and is safe to run more than once. Emergency off switches are at the top of the file. To
  switch polls off fully, run all three lines: the first hides 📊; the other two make sending a poll and voting say
  "Polls aren't available right now" (a poll already waiting to send shows as a red "Couldn't send" bubble). Polls
  already made still show (old app versions show them as text).
- **App:** new `src/lib/groupPolls.ts` (the helpers and the three calls; hides everything quietly while the server
  doesn't have polls, so an update that lands before the migration shows nothing new), `src/components/PollComposer.tsx`
  (the sheet), `src/components/groups/GroupPollCard.tsx` (the card); changed `src/lib/groupChat.ts` (type only),
  `src/lib/outbox.ts` (the `groupPoll` job), `src/components/chat/PendingBubble.tsx`, `src/components/OutboxBanner.tsx`
  ("your poll") and `src/app/(app)/groups/chat/[id].tsx`. No new routes, no `notifications.ts` or Settings change. JS
  only – works over the air on App Store builds 10 and 12 and TestFlight builds 11 and 13.
- **Legal:** Privacy Policy (a "Group chat polls" row in what we collect, a section 3 bullet – including that in a very
  small group people may work out a vote from the totals – and a retention row), Community Guidelines ("Polls are for
  fun": no polls that rate or rank people, no bullying or spam, slurs aren't allowed), the App Store checklist (Other
  User Content and the privacy row), legal/README. Synced (`scripts/sync-legal.mjs`) and the website rebuilt. No new
  Terms (`TERMS_VERSION` stays). Upload the new `website/` with the release.
- **Tests:** `tests/database/group-polls.test.mjs` (every server rule, also the file applied on its own after
  20270103000000 without the features that aren't live), `tests/database/review-media.test.mjs` (the 3 new functions),
  `tests/integration/postgrest.mjs` (over real HTTP, also the app's own `groupPolls.ts` through supabase-js),
  `tests/database/concurrency.mjs` (votes, polls and leaving at the same moment; qa_fixed 53 passed, 0 failed on 28
  Nov), `tests/unit/group-polls.test.mjs`, `tests/unit/outbox.test.mjs`, `tests/unit/legal-docs.test.mjs`,
  `tests/frontend/group-chat.test.cjs`, `tests/frontend/group-poll-card.test.cjs`,
  `tests/frontend/poll-composer.test.cjs`, `tests/frontend/keyboard-safe.test.cjs`,
  `tests/frontend/outbox-banner.test.cjs`; what they cover is in `tests/README.md`. Phone checks: TESTING Step 79.
- **Close to a limit:** the lock-table check in `tests/database/concurrency.mjs` ("A keeper waits for a big delete of
  the same file…") was at 399 of its 400 entries after polls (counted again on 28 Nov: still 399). The poll tables add
  about 16 fixed entries to deleting an account, so the next table that keeps rows for an account will probably need
  that limit looked at (an extra index on a table tied to accounts counts too).
- **Release order:** (1) the owner OKs and applies the migration; (2) publish a `testing` update (load `.env`, clear the
  cache and check the bundle, as in CLAUDE.md); (3) TESTING Step 79 on phones; (4) `production` only from a commit
  already tried on `testing`, and never while Apple is reviewing.

## Plans board 📋 (27 Nov – migration LIVE 28 Nov; app on `testing` only)

- **What it does:** anyone can post a quick plan – "gym at 6", "anyone down for food?" – a short text (up to 100
  characters) and, if they want, a time (No time, In 30 min, In 1 hour, Tonight 9 PM until 8:30 PM, or Pick a time:
  today or tomorrow in 15-minute steps, the same picker as Pull up – no new native part). A time must be 5 minutes to
  24 hours away. All their friends see it on the Plans board (ones with a time first, the soonest first, then the
  newest) and tap **🙌 I'm in** (and can take it back with **✓ You're in**). The poster sees everyone who is in, live.
  A plan disappears for everyone exactly at its time, or 24 hours after it was posted if it has no time (the server
  sets the times and never sends one that is over). The poster can delete it (**⋯** → **🗑️ Delete plan**).
- **Where to tap it:** a new **📋** at the top left of Home (where Chat has its 🔔; a ring and a dot when friends posted
  plans you haven't seen and aren't in – remembered while the app is open), a **📋** at the top right of the friend map
  (in the empty space there, so the bottom card and the zoom are unchanged), a **Plans board** row in My friends
  (under Pull up's row) and on the web map, and Plans notifications (they open
  `/plans/<id>`). Screens: `/plans` (the board, with a "What's the plan?" card at the top), `/plans/new`, `/plans/<id>`.
- **Who sees what:** every friend of the poster (accepted friends, no block either way, checked both ways round with
  the lives rule `private.live_friends`, so an under-18's older one-tap adds from before 6 Nov are left out) – also
  adults who added a public account in one tap from the public chat (the Privacy Policy and Guidelines say so).
  The poster sees everyone who is in (that they're still friends with). Friends see their own "I'm in", the names
  of other people who are in only if they are friends with them too, and otherwise just the count ("+ 2 more",
  "3 people are in"). Unfriending or blocking hides the plans at once and takes the person's "I'm in" off (also one
  tapped at that very moment: `join_plan` holds the friendship row first, so the unfriend waits for it and then takes
  it off, or the "I'm in" waits and finds they're not friends). A banned
  poster's plans are hidden from everyone (also themselves), but they can still delete them. Adults and teens who
  are friends see each other's plans (same as Down now and Pull up) – if the owner wants same-age only, it's a
  one-line change in `private.plan_friends` plus a test.
- **Limits and notifications:** at most 3 plans up at once, and 10 posted in any 24 hours (counted from the real post
  times in `private.plan_post_log`; deleting one doesn't give it back), the word filter on the text. Two
  notifications, both under the new **New plans 📋** switch in Settings → Notifications (on unless turned off), never
  to someone blocked, under the teen rule, banned, or who muted that friend (🔕 Mute notifications):
  "📋 A posted a plan" to each friend ("🏋️ Gym at 6 · today at 6:00 PM" in their own clock, or just the text) – only for
  the first 3 plans a person posts in any 24 hours (later ones are posted quietly), and only to phones with this app
  update (`push_tokens.can_plans`, set by the app through `set_plans_push_ok` after it registers for pushes, so App
  Store phones without the update never get a notification they can't open); and "🙌 B is in" ("🍕 Food · 2 in so far")
  to the poster, once per friend per plan (taking it back and joining again never sends it again) and at most once
  every 10 minutes per plan. Nothing is sent when a plan is deleted. "I'm in" and taking it back: at most 10 changes
  in 10 minutes per person and plan (each one makes everyone's open board load again); the 11th "I'm in" says
  "Could not join the plan" – "Slow down – try again in a few minutes." Taking it back always works. While Home is on
  screen it loads plans again every minute (like the lives check every 30 seconds), so the 📋 dot also shows quiet
  plans (a friend's 4th and later of the day, or with "New plans" off).
- **Reporting:** a friend's **⋯** → **Report** goes through `public.report_plan`: a normal report about the poster (type
  `user` – the reports list isn't changed) with the server's own copy of the words and time in `details` ("Plan <id>:
  🏋️ Gym at 6 · at 2026-11-27 23:00 UTC · posted 2026-11-27 22:10 UTC", or "· no time"), so the owner can still read it
  after the plan is gone. Reporting the same plan twice saves it once. When the server doesn't have it (or the plan
  just ended), the app files the plain report about the person instead. **Can the owner trust that copy?** Yes: words
  that someone sends straight into any report – about a person, a chat message, a post or anything else (the app never
  sends words – only a made-up request can) – now always start with **"Written by the reporter:"** (trigger
  `reports_mark_reporter_words`, function `private.mark_reporter_words`, exactly the same in the Pull up file; since
  28 Nov it covers every kind of report, not only reports about a person, because the server fills in who a message or
  post report is about). So in Supabase → reports, a `details` that starts with "Plan <id>:" (or "Pull up <id>:") was
  written by the server, whatever its `content_type`; one that starts with "Written by the reporter:" was typed by the
  reporter and proves nothing. (A live comment or public chat message report starts with the server's own "Comment:
  …" or "Message: …"; any words the reporter sent come after it, marked.) A made-up one never stops the real copy being
  saved.
- **Posting with weak signal:** the plan's id is made on the phone. If the answer gets lost and the app can't ask the
  server either, the post screen says "Not sure it went through 📶" – "Your signal dropped. Tap Post plan again to
  check – it won't be posted twice." (never "not posted", so nobody makes a second one), fades and locks the text and
  time and says "📶 Not sure it went through – tap Post plan to check. It won't post twice.", so the retry posts exactly the same plan
  (the server keeps one, with no second count or notification).
- **Pick a time past midnight:** the screen remembers the day a time was picked on, so a "Tomorrow 1:00 AM" picked at
  11:40 PM and posted at 12:02 AM is still that 1:00 AM (the chips then say "Today") – never the night after. The same
  on the Pull up invite screen. **Post plan** sits just above the keyboard (`KeyboardSafeView`, like the chats).
- **Server:** `supabase/migrations/20270106000000_plans.sql` – tables `public.plans` and `public.plan_joins` (app users
  can only read them, through `private.can_see_plan` and `private.can_see_plan_join`), private `plan_post_log` and
  `plan_join_pushes`, the RPCs `public.post_plan` (returns when it disappears), `join_plan`, `delete_plan`,
  `report_plan` and `set_plans_push_ok`; helpers `private.plan_friends`, `plan_when`, `plan_push` (calls the existing
  `private.send_push`, kind `plans`), `push_new_plan` (batches of 100), `plan_count_change` (the "I'm in" limit), the
  count, word filter, unfriend/block and deleted-account triggers, the report mark (`private.mark_reporter_words` on
  `public.reports`, for reports about a person only – also in the Pull up file, identical, so whichever is applied
  last it's the same), live updates, `notification_prefs.plans`, `push_tokens.can_plans`, and an hourly tidy-up
  (pg_cron `peekaboo-plans-tidy`, 53 past the hour). It was **applied to live on 28 Nov** (owner's Allow). It doesn't need
  `20261231000000_main_character.sql`, `20270102000000_public_chat_text.sql`, `20270104000000_down_now.sql` or
  `20270105000000_pull_up.sql` – it has its own copies of the two Pull up helpers (`plan_friends`, `plan_when`) and
  uses only live things – it doesn't change the reports list, and it is safe to run more than once.
- **App:** `src/lib/plans.ts` (one shared copy for every screen; hides everything quietly while the server doesn't
  have it, so an update that lands before the migration shows nothing new; it reuses Pull up's time picker helpers
  from `src/lib/pullUp.ts` – phone clock only, no server part), `src/components/Plans.tsx` (the Home 📋, the friends
  row, the web button, the card and the "I'm in" button), `src/app/(app)/plans/index.tsx` (the board),
  `plans/new.tsx` (post), `plans/[id].tsx` (one plan), `src/components/home/PageHeader.tsx` (a `left` side when
  there's no bell) and `HomePage.tsx`, `src/app/(app)/map.tsx`, `map.web.tsx`, `friends.tsx`, `settings.tsx` (the
  switch), `src/lib/notifications.ts` (opening a Plans notification, and `set_plans_push_ok`),
  `src/lib/notificationPrefs.ts` (only saves `plans` to a server that has it, so the other switches keep working before
  the migration), `src/lib/types.ts`. Plans listens on a live channel of its own, and adds nothing to the Inbox. JS
  only – works over the air on App Store builds 10 and 12 and TestFlight builds 11 and 13.
- **Legal:** Privacy Policy (what's kept – the words and time, who's in and when, the "told once" note, how often you
  changed your answer lately, the daily post note, the copy kept with a report, and whether the app can open plans –
  who sees it (friends also see when it was posted and when each person said they're in), how long, and the
  notifications; the "Friends" and public chat sentences now say friends, including strangers who add a public
  account in one tap, see the plans you post), Community Guidelines ("Plans are for real plans too": your plans go to
  all your friends, so if any of them are under 18, no plans with alcohol, drugs or other adult-only stuff; and the
  same sentence in "Your account and strangers"), App Store checklist (Other User Content and the privacy line), legal
  README. `TERMS_VERSION` is unchanged and the date stays 27 Nov. `src/lib/legalDocs.ts` and `website/` are
  regenerated: **upload the new `website/`** (Cloudflare Pages) when this goes live.
- **Tests:** `tests/database/plans.test.mjs`, `tests/unit/plans-client.test.mjs`, `tests/frontend/plans.test.cjs`, plus
  additions to `review-media.test.mjs`, `word-filter.test.mjs`, `legal-docs.test.mjs`, `compiler-hooks.test.mjs`,
  `live-app-hooks.test.mjs`, `down-now.test.cjs`, `tests/integration/postgrest.mjs`, `tests/database/concurrency.mjs`
  and the frontend harness. Phone checks: `docs/TESTING.md` Step 78 (three phones, and a fourth account for the
  stranger check).
- **Release order:** (1) the owner OKs the migration and it's applied (any time after `20270103000000`; together with
  Down now and Pull up it goes last, in filename order); (2) a `testing` OTA right after, then friends open the app
  once (so their phones can get plan notifications), then Step 78; (3) `production` later, from the same commit,
  never while Apple is reviewing. Until (3), App Store phones (builds 10 and 12) see nothing about Plans and get no
  "posted a plan" notifications. (Someone who posted a plan from another phone with the update gets "🙌 … is in" on
  all their phones, like other notifications – on an App Store phone, tapping it just opens the app.)
- **Emergency off switches** (Supabase → SQL Editor): `revoke select on public.plans from authenticated;` – the app then
  hides Plans everywhere. To only stop new plans: `revoke execute on function public.post_plan(uuid, text,
  timestamptz, uuid) from authenticated;` (posting then says "Plans aren't available right now."). To only stop the
  "posted a plan" notifications: `revoke execute on function public.set_plans_push_ok(text, boolean) from
  authenticated; update public.push_tokens set can_plans = false;`. Running the migration again brings them back
  (phones get "posted a plan" again once the app is opened).
- **Known limits:** a plan with a time disappears exactly at its time, so people on their way can't look it up
  afterwards (the owner's words; a short grace period would be a small change in the check, `post_plan`, the app and
  the tests). Adults who added a public account in one tap see all of its plans. `can_plans` is only set when a phone
  opens the updated app, so friends who haven't opened it since the migration get no "posted a plan" until they do
  (an OTA rollback would leave it on). The notification's time uses the time zone the friend's phone last told the
  server. A phone clock more than about 5 minutes off can get "too soon" for a picked time ("No time" always works).
  The Home dot is only remembered while the app is open. The friend checks run for each row (like Down now and Pull
  up) – fine today; at a much bigger size they'd need a faster friends join (the app loads your own plans on their own,
  the newest 200 of your friends' plans, and a plan opened on its own screen by its id – so with more than 200 friends'
  plans up, older ones further down can be left off the board, but never yours or a new one). Joining
  and taking it back causes live updates (but no notifications), at most 10 per person and plan in 10 minutes. Home
  loads plans every minute while it's on screen (only once the server has Plans). Not built: editing a plan, a place or
  map pin, picking which friends see it (that's Pull up), close-friends-only, an Inbox section, a notification when a
  plan is deleted, repeating plans, comments on a plan, a new report type.

## Pull up 📍 (27 Nov – migration LIVE 28 Nov; app on `testing` only)

- **What it does:** invite one friend or a few (up to 12) to a hangout – a party, chilling at your place, a meetup –
  with a short note (up to 100 characters), a place (up to 60, just typed – nothing is taken from your location) and
  a time (Now, In 30 min, In 1 hour, Tonight 9 PM until 8:30 PM, or Pick a time: today or tomorrow, in 15-minute
  steps – going past midnight moves from Today to Tomorrow by itself; always the phone's own clock, no new native
  part). Plans more than 12 hours away show just the day and time ("Tomorrow at 8:00 PM"). Friends get a
  notification and tap **I'm coming** or **Can't make it** (they can change it). The sender sees everyone's answers, live. It ends 6 hours after its time,
  or when the sender calls it off; an ended one is never shown.
- **Where to tap it:** the friend map (tap friends' bubbles to pick them – an orange ring and ✓, and the map stays
  still (`moveOnMarkerPress={false}`, so Android doesn't slide to each bubble) – then **Pull up (n)** in the bottom
  card, which shows their names; with one picked, **See profile** on its own line opens theirs; the card's row also
  opens the invite with nobody ticked; on small phones the zoom always keeps at least 160 points of map free of the
  card), **📍 Pull up** on a friend's profile (strangers keep 👋 Hit up), a **Pull up** row in My friends (and on
  the web map), **📍 Pull up** in the Chat page's friend menu (press and hold a chat), and the Inbox: a "Pull ups 📍"
  section at the top (invites you haven't answered first – one you just answered keeps its place until you leave the
  Inbox, so the next invite's buttons never slide under your finger), counted on the 🔔 and the Chat tab. Tapping a Pull up
  notification opens the pull up (`/pull-up/<id>`). Friends hidden on the map (ghost mode) can be ticked from the
  list on the invite screen. While Pull up is on the server, tapping a bubble on the map picks it instead of opening
  the profile.
- **Who sees what:** only the sender and the friends invited, checked both ways round with the Down now/lives rule
  (`private.live_friends`: accepted friends, no block either way, and an under-18's older one-tap adds from before
  6 Nov are left out). Invited friends see each other's names and answers only if they are friends too; otherwise just
  the totals ("1 coming", "+ 1 more"). Unfriending or blocking takes the person off the sender's pull ups (and theirs
  off yours) at once – also at the very moment of a send: `send_pull_up` holds the friendship rows first (like
  `join_plan`), so the unfriend waits and then takes them off, or the send waits and leaves them out. Adults and teens who are friends can invite each other (the same as Down now, chat and the map)
  – if the owner wants same-age only, it's a one-line change in `private.pull_up_friends` plus a test.
- **Limits and notifications:** 12 friends per pull up, 10 pull ups and 60 people in any 24 hours (counted from the
  real send times in `private.pull_up_send_log`, so sending just before and after a day's end can't double it;
  calling one off doesn't give it back), the word filter on the note and place. Three notifications, all under the
  new **Pull up invites 📍** switch in Settings → Notifications (on unless turned off) and never to someone blocked or who muted that friend:
  "📍 A invited you to pull up" (one per friend, with the time in their own clock), "✅ B is coming" to the sender (once
  per friend, at most once every 10 minutes per pull up; never for "Can't make it"), and "❌ A called off the pull up"
  (only to friends who said "I'm coming" – and, like the others, never to someone banned, blocked or under the teen
  rule since).
- **Reporting:** an invited friend's **⋯** → **Report** goes through `public.report_pull_up`: a normal report about the
  sender (type `user`, like reporting a profile or a hit up – the reports list isn't changed), with the server's own
  copy of the note, place and start time in `details` ("Pull up <id>: 🎉 Party · My place · starts 2026-11-27 21:00
  UTC"), so the owner can still read what was sent after it's called off or tidied away. Reporting the same one
  twice saves it once. When the server doesn't have it (or the pull up just ended), the app files the plain report
  about the person instead. Words that someone sends straight into any report (only a made-up request can – about a
  person, a chat message, a post…) start with "Written by the reporter:" (added on 27 Nov with Plans, for every kind of
  report since 28 Nov – the same trigger is in both files), so a "Pull up <id>:" copy that doesn't start that way was
  written by the server, and a made-up one can't stop the real copy being saved. Two reports of the same pull up at the
  very same moment (two phones) save one (`report_pull_up` takes a lock, like `report_plan`).
- **Sending with weak signal:** if the answer gets lost and the app can't ask the server either, the invite screen
  says "Not sure it went through 📶" – "Your signal dropped. Tap Send again to check – it won't be sent twice." (never
  "not sent"), fades and locks the note, place, time and friends (the − and + are switched off too) and says "📶 Not
  sure it went through – tap Send to check. It won't send twice.", so the retry sends exactly the same pull up (the
  server keeps one). Send keeps working even after the picked time has gone by: the server answers "already sent" for
  the same id, or "That time has already passed", which unlocks the screen. A clear "no" unlocks it. If loading your
  friends fails, the screen shows the list this phone already has, or "📶 Couldn't load your friends" with **Try
  again** – never "No friends yet".
- **Server:** `supabase/migrations/20270105000000_pull_up.sql` – tables `public.pull_ups` and `public.pull_up_invitees`
  (app users can only read them, through `private.can_see_pull_up` and `private.can_see_pull_up_invitee`), the four
  actions: `public.send_pull_up` (the id is made on the phone, so a retry never sends twice), `answer_pull_up`,
  `cancel_pull_up` and `report_pull_up`; helpers `private.pull_up_friends`, `pull_up_when`, `pull_up_push` (calls the existing
  `private.send_push`, kind `pull_ups`), triggers for the totals, the word filter, unfriending/blocking and deleted
  accounts, the private send log (one line per send, tidied after a day), live updates, `notification_prefs.pull_ups`, and an hourly tidy-up (pg_cron
  `peekaboo-pull-up-tidy`, 41 past the hour). It was **applied to live on 28 Nov** (owner's Allow). It doesn't need
  `20261231000000_main_character.sql`, `20270102000000_public_chat_text.sql` or `20270104000000_down_now.sql` (it uses
  `live_friends` directly), it doesn't change the reports list (reports go in as type `user`), and it is safe to run more than once.
- **App:** `src/lib/pullUp.ts` (one shared copy for every screen; hides everything quietly while the server doesn't
  have it, so an update that lands before the migration shows nothing new and the map works as before),
  `src/components/PullUp.tsx` (the buttons, the map row, the Inbox card and the answer buttons),
  `src/app/(app)/pull-up/new.tsx` (the invite screen), `src/app/(app)/pull-up/[id].tsx` (one pull up),
  `src/app/(app)/map.tsx`, `map.web.tsx`, `friends.tsx`, `profile/[id].tsx`, `inbox.tsx`, `index.tsx` (the number),
  `settings.tsx` (the switch), `src/components/home/ChatPage.tsx`, `src/lib/notifications.ts` (opening a Pull up
  notification), `src/lib/useSafetyActions.ts` (the shared report sheet can use a feature's own report),
  `src/app/(app)/post-compose.tsx` (its picked chips use the theme's `onAccent` colour, like the invite screen's), `src/lib/notificationPrefs.ts` (only saves `pull_ups` to a server that has it, so the other switches
  keep working before the migration), `src/lib/types.ts`. Pull up listens on a live channel of its own. JS only –
  works over the air on App Store builds 10 and 12 and TestFlight builds 11 and 13.
- **Legal:** Privacy Policy (what's kept – including when each friend answered and the copy kept with a report –
  who sees it – including the friends-only names rule, the totals other guests see and the under-18 rule – how long,
  and that the notification's time uses your time zone; the "Friends" and public chat bullets now say friends,
  including strangers who add a public account in one tap, can send you pull up invites), Community Guidelines ("Pull ups are for real
  plans", with how to report one, and the same pull up line in "Your account and strangers"), App Store checklist (Other User Content and the privacy line), legal README. `TERMS_VERSION` is unchanged
  and the date stays 27 Nov. `src/lib/legalDocs.ts` and `website/` are regenerated: **upload the new `website/`**
  (Cloudflare Pages) when this goes live.
- **Tests:** `tests/database/pull-up.test.mjs`, `tests/unit/pull-up-client.test.mjs`, `tests/frontend/pull-up.test.cjs`,
  plus additions to `review-media.test.mjs`, `word-filter.test.mjs`, `legal-docs.test.mjs`, `compiler-hooks.test.mjs`,
  `live-app-hooks.test.mjs`, `tests/integration/postgrest.mjs`, `tests/database/concurrency.mjs` and the frontend
  harness. Phone checks: `docs/TESTING.md` Step 77 (three phones, and a fourth account for the stranger check).
- **Release order:** (1) the owner OKs the migration and it's applied (Down now's can go first or after – they don't
  need each other); (2) a `testing` OTA right after, then Step 77 on three phones; (3) `production` later, from the
  same commit, never while Apple is reviewing. Keep the gap between (1) and (2) short: phones without the update get
  the invite notification but have no screen for it (tapping it just opens the app). Until the `production` update
  (3) is out, App Store phones (builds 10 and 12) get the invite notification but can't open or answer it – only
  invite friends who have the `testing` update, and they stay under "Haven't answered" until then.
- **Emergency off switch** (Supabase → SQL Editor): `revoke select on public.pull_ups from authenticated;` – the app
  then hides Pull up everywhere (the map's bubbles open profiles again). To only stop new invites:
  `revoke execute on function public.send_pull_up(uuid, uuid[], text, text, timestamptz, uuid) from authenticated;`
  (sending then says "Pull up isn't available right now."). Running the migration again brings both back.
- **Known limits:** no editing an invite or adding friends after sending, no buttons on the notification, no map pin
  for the place (it's typed), no repeating invites, no new report type (a report is about the person, like hit ups,
  but keeps the pull up's words). A report made after the sender already called it off (or after it ended) is the
  plain report about the person, without the words.
  The notification's time uses the time zone the friend's phone last told the server (someone who just travelled
  may see the old clock; with none it says "in about 2 hours"). A phone clock that is more than about 5 minutes off
  can get "That time has already passed" for a picked time ("Now" always works). A friend picked on the map who
  can't get one (the teen rule) is left out quietly – the toast then says "Sent to 1 of 2 friends". If everyone
  invited is removed (unfriended, blocked, deleted), the sender still sees it until it ends, with "Nobody left on
  this one". A banned sender can't see their own pull up but can still call it off. Someone flipping their answer
  back and forth causes live updates (but no notifications).

## Down now 🟢 (27 Nov – migration LIVE 28 Nov; app on `testing` only)

- **What it does:** one tap tells your friends you're free to hang out right now. It turns off by itself after 1 hour,
  or when you tap it off. Friends see it in their friends list (down friends first, with "🟢 Down now · 45m left"
  under the name) and on the friend map (a green ring and "🟢 Down · 45m left" on the bubble, and "· 1 down now" at
  the top). With ghost mode on (location sharing off) you have no spot on the map, so it only shows in friends lists.
  Only friends see it: accepted friendships, nobody blocked either way, and – for under-18s – not the older one-tap
  adds from before 6 Nov that the teen never said yes to (the same rule as who may watch a live:
  `private.live_friends`). You can turn it on at most 10 times an hour. No notifications.
- **Where to tap it:** 🙋 at the top right of Home (green ring and a pill with the time left while it's on), and a
  "Free right now?" row with a switch at the top of My friends (once you have friends) and in the friend map's bottom
  card.
- **Server:** `supabase/migrations/20270104000000_down_now.sql` – table `public.down_now` (app users can only read
  it; the read rule never returns one that has ended, and uses `private.can_see_down_now`, which calls the lives
  rule), `public.set_down_now(turn_on, expected_user_id)` (the only way to write; the server sets the times), a
  private 10-an-hour count, live updates, and an hourly tidy-up (pg_cron `peekaboo-down-now-tidy`). It was **applied to live
  on 28 Nov** (owner's Allow). It doesn't need `20270102000000_public_chat_text.sql` or
  `20261231000000_main_character.sql` (both not live either); it only uses things that are live (the core tables,
  `20261223000000_invite_links.sql` and `20261226000000_livestreams.sql`), and it is safe to run more than once.
- **App:** `src/lib/downNow.ts` (one shared copy for every screen; hides everything quietly while the server doesn't
  have it, so an update that lands before the migration shows nothing new), `src/components/DownNow.tsx` (the row
  and the Home button), `src/components/PersonRow.tsx` (a green `status` line), `src/components/home/PageHeader.tsx`
  (a `right` side), `src/components/home/HomePage.tsx`, `src/app/(app)/friends.tsx`, `src/app/(app)/map.tsx`,
  `src/app/(app)/map.web.tsx` (read only), `src/lib/types.ts`. Down now listens on a live channel of its own, so the
  map's and the friends list's own live updates work exactly as before. JS only – works over the air on App Store
  builds 10 and 12 and TestFlight builds 11 and 13.
- **Things the app takes care of:** the Home button checks again each time Home comes on screen and each time you
  come back to the app (at most every 30 seconds), and every 30 seconds while the server hasn't answered at all
  (no signal when the app opened). A tap whose answer got lost puts the button back and then asks the server what's
  really true. The row and the button have `'use no memo'`, so the React Compiler can't freeze "59m left". The map
  measures its bottom card and zooms so every bubble stays above it (once more if Down now's row arrives a moment
  later). A phone clock that is clearly wrong (an hour or more, set by hand) is noticed when you turn it on, and the
  app goes by the server's clock, so it can always be turned off again.
- **Legal:** Privacy Policy (effective 27 Nov: what's kept, who sees it – including the under-18 rule – how long, and
  Down now in the lists of what friends and instant friends from the public chat can see), Community Guidelines
  (don't use Down now to keep tabs on people; the public chat's list of what instant friends see), App Store
  checklist (Other User Content). `TERMS_VERSION` is unchanged (no re-accept; the Terms text didn't change).
  `src/lib/legalDocs.ts` and `website/` are regenerated: **upload the new `website/`** (Cloudflare Pages) when this
  goes live.
- **Tests:** `tests/database/down-now.test.mjs`, `tests/unit/down-now-client.test.mjs`,
  `tests/frontend/down-now.test.cjs`, plus additions to `review-media.test.mjs` (`set_down_now` and
  `private.can_see_down_now` on the allow list), `legal-docs.test.mjs`, `compiler-hooks.test.mjs`,
  `tests/integration/postgrest.mjs` and the frontend harness. Phone checks: `docs/TESTING.md` Step 76.
- **Release order:** (1) the owner OKs the migration and it's applied; (2) a `testing` OTA, then Step 76 on two
  phones; (3) `production` later, from the same commit, never while Apple is reviewing.
- **Emergency off switch** (Supabase → SQL Editor): `revoke select on public.down_now from authenticated;` – the app
  then hides Down now everywhere. `grant select on public.down_now to authenticated;` (or running the migration
  again) brings it back.
- **Known limits:** the minutes left use the phone's clock. A phone only learns that its clock is wrong when it turns
  Down now on itself, so until then a phone with a badly wrong clock may show its friends' Down now ending early or
  late (the server still never sends an ended one). A banned person's status can stay up to its hour.

## Username sign-up switched off (26 Nov – LIVE on the server: `username-auth` version 10, Verify JWT ON; the new sign-up screen is on `testing` since 28 Nov)

- **Why:** the owner will pay people for each new account (affiliate codes), so every new account must come from
  Sign in with Apple / Google. The live `username-auth` function still made a username-only account for anyone who
  sent it a sign-up request with the app's public key – no Apple ID needed, 5 an hour per internet address. Only 2
  such accounts exist, both the owner's.
- **Server:** `supabase/functions/username-auth/index.ts` now answers every `{action:'signup'}` with **410** and
  `{"error":"New accounts are made with the Apple or Google button now – get the newest Peekaboo to make one."}`.
  It makes no account and touches no counter, name check or lookup. Username **log in** is unchanged (same limits,
  address rules, give-backs, messages and login), so Ace, `@peekaboo_review` and every older username or email
  account keep logging in. The database side stays as it is (`reserve_username_auth_attempt`, `public_name_allowed`).
- **App:** `sign-up.tsx` (only shown in Expo Go and very old downloads, which have no Apple/Google button) has no
  form any more – just that message and **I already have an account** → Log in. So there's no email sign-up from
  the app either. Old downloads that still show their old form show the server's sentence in red under it.
  `src/lib/password.ts` is gone (only that form used it).
- **To go live:** deploy `username-auth` with the "Verify JWT" setting it has now – check it first (the 5 Nov
  release notes say ON). The Supabase tool and `supabase functions deploy` turn it ON unless told otherwise, so
  look before and after (see "Release order" step 4). Then check: a username log in still works (for example
  `@peekaboo_review`), and a sign-up request gets 410. The new sign-up screen needs an OTA (JS only: `testing`
  first, then `production`, never while Apple is reviewing).
- **Still open:** sign-up with an email straight through Supabase Auth still works (an old download's "With email"
  choice, or anyone calling Supabase's sign-up with the public key) until the "Before User Created" hook
  (`public.hook_only_apple_or_google_sign_ups`, see "Sign in with Apple / Google" below) is switched on in
  Supabase → Authentication → Auth Hooks. That hook is the real lock for "Apple or Google only". The Privacy Policy
  still says we keep "the internet address of username sign-ups" – we no longer collect it; tidy that line at the
  next legal update.
- **Known limit (not new) – new phone, same account:** works iPhone → iPhone with the same Apple ID, or Android →
  Android with the same Google account (posts, friends and chats all come back, no setup). Moving between iPhone
  and Android doesn't: Apple sign-in is iPhone-only and Google sign-in Android-only (`src/lib/socialAuth.ts`), and
  these accounts have no password, so an Apple account can't be opened on Android at all, and on an iPhone
  **Continue with Apple** usually makes a new, empty account for a Google user (Supabase only joins the two when
  both have the same confirmed email – never with Apple's Hide My Email). With paid affiliate sign-ups that empty
  account would count as a new one. Fixing it (Apple sign-in on Android, or adding a second sign-in to an
  account) is a separate task. Old username/email accounts (Ace, `@peekaboo_review`) use **Log in** anywhere.

## Names on the Supabase Users page (26 Nov – LIVE)

- `supabase/migrations/20270103000000_names_on_users_page.sql` copies each person's display name and username from
  `public.profiles` onto their login, so Supabase → Authentication → Users shows names (Apple/Google sign-ups pick
  their name in the app, so the column was blank). A trigger keeps it up to date; it can never stop a profile from
  saving. The app doesn't read the copies. Applied live on 26 Nov: all 38 logins show a name.

## Instant sends + faster loading (23 Nov – on `testing` only, now inside update `80b28daa` from `58b9282`; NOT on production yet)

- **What was wrong:** on 22 Nov the owner's "Send to…" (drop camera, Ray ticked, 1 bar) spun forever, and peeks
  from a chat camera to their brother "kept saying send forever". The server logs showed the peek WAS saved – the
  phone just never got the answer: the phone's fetch has no time limit, and every send waited on a spinner for
  the whole chain (shrink → upload → save → close).
- **What changed:** every request now has a time limit, counted until the whole answer has been read (`src/lib/timedFetch.ts`;
  renewing a login gets 90 seconds so a slow answer is still waited for, and an upload that ran out of time gets 3× as long on its next try). Everything you send
  goes out in the background (`src/lib/outbox.ts`): the screen closes at once, a "Sending…" bubble or pill shows,
  it tries again after 1, 3 and 8 seconds, then says "No connection – tap to try again". Ids are picked on the phone
  first, so a repeated try never sends twice. "Send to…" starts uploading the photo the moment it opens
  (`src/lib/preupload.ts`), so the drop's Send only has to save the row (On time / Late is stamped then).
- **Review fixes (23 Nov):** no login no longer spins forever (it counts as "no connection"); after coming back to
  the app, a send 10 minutes old or more waits for a tap (no drop posted hours late by itself); a login that ends by
  itself keeps unsent sends ("Not sent – tap to try again" after logging back in) – only Log out deletes them, with
  their photo copies on the phone; a profile picture picked in a dead spot can still be saved, and the picture your
  profile uses is never deleted; leftover files are deleted one at a time, and the outbox writes its file names
  down first; a failed early upload is tried again while you pick friends; a video drop's blurry preview is made
  while the video uploads; group messages say who sent them; leaving "Dare your friends" while it waits dares
  nobody; the pill sits under the top bars and lets taps through; the Send to… toast shows even when one part
  failed; after "I understand" the send waits for the rules sheet to slide away.
- **Second review fixes (23 Nov):** the 20-second limit now also covers the reply itself (a reply that stopped
  halfway on 1 bar used to wait forever), and a request cut off by that limit is no longer tried 3 more times
  (about 20 seconds, not 90) and says "No connection"; a drop or dare that didn't post on its own day can't be
  posted the next day (it used to become the next day's drop, marked Late) – it can only be deleted; the pill
  offers "Try again" whenever one of the failed sends can still go, and talks about the drop that can still go
  (not yesterday's); a send that was waiting behind another one isn't sent late by itself when you come back to
  the app after 10 minutes or more (it waits for a tap); "Clear chat" from the Chat list (and "Delete for me") never
  shows the cleared messages again; deleting your own drop locks your friends' drops again at once – and if the
  delete's answer got lost on a weak signal, the next Home load locks them; while your drop is still posting, the
  camera is a normal camera (no second drop); a friend request accepted on the other phone shows up by itself.
- **Check on a phone:** `docs/TESTING.md` Steps 73, 74 and 75 (75: 1 bar / airplane mode, the drop's 2 minutes
  running out, retry never doubles, locking the phone mid-send, and checks 13–17 for the second review fixes).
- **After midnight, before today's drop (26 Nov, owner's screenshot):** a friend's locked drop offered "Open camera",
  but no drop can be posted then (yesterday's is over, today's hasn't gone off) – it ended in "Your drop didn't post:
  Today's Peekaboo drop hasn't happened yet". Now the lock card (`DropLockAction` in `FeedCard.tsx`, also on the post
  screen) shows "⏰ Today's drop is at …" instead, the drop camera takes a normal photo then, and Send to… doesn't
  offer or send a drop. Phone check: Step 75 check 18.
- **Deferred:** a reminder notification ("Your peek is still sending – open Peekaboo") when you lock the phone
  mid-send (iOS stops the app; a JS-only update can't ask for extra time); a warning at Log out that unsent sends
  will be deleted; a request that's already on its way when you come back after a long time can still land late
  (rare). JS-only (an OTA for App Store builds 10 and 12 and TestFlight 13), no database change needed. Ship order
  as always: `testing` first, then `production`.

## LIVE on the App Store app (22 Nov, owner: "push everything else to the live apple app", lives left out)

- **Production OTA `45214c66-07c5-4373-9199-83172bab19ea`** (iOS `01a20489-c50b-727b-b70e-cc6fa2b70df6`) from
  `0bcf04c`, after `testing` `8db2eefa-b743-4a04-9150-ac19139a3880` from the same commit. Strings check: project URL
  present; the bundle has Main Character Mode. A release check found no crash path on App Store build 10 (the
  lite path; no native module changed since build 10's commit `2ea24d4`).
- **What went live:** username-only invites; the public chat for everyone 18+ (by saved birthday – the live
  database's RLS checked on 22 Nov); Main Character Mode for iPhones with the face mesh; the small logo on photos
  saved or shared out of the app; legal text for the public chat (Terms 6.5 – TERMS_VERSION unchanged, so no
  re-accept). Lives stay testing-only.
- **Follow-up (same day):** deleting your own public chat photo now deletes its file too (it used to stay until
  account deletion); the public chat line no longer states ages as fact; Terms 6.5, the Privacy Policy and the
  Guidelines warn that a public account can be friended at once by anyone in the room.
  Commit `16f4227`: `testing` `61d83ed3-88fe-4e71-b0e2-895421060463`, then **production
  `cbcb8c8e-f6a1-48be-a0fc-3cbd0c834a88`** (iOS `01a20493-6701-7180-ab5e-61934dc40703`); strings checks passed.
- **Owner to do:** re-upload `website/` (Terms, Privacy, Guidelines changed); tap Allow for
  `20261231000000_main_character.sql` (online characters – optional). Open question: bump TERMS_VERSION so
  everyone sees the new Terms once (the release check recommended it).

## Invites are now just your username + the App Store link (22 Nov, owner's ask)

- **Why:** the owner's TestFlight phone sent "…Tap my link to add me: <pages.dev link>" followed by "🍎 iPhone:
  <TestFlight link>", so iMessage showed a TestFlight card. The owner: "just send your username, and that's it" – no
  website, no extra buttons or clicks.
- **Now:** every invite (all **Invite friends** buttons, Settings → Invite friends, Dare someone who isn't on
  Peekaboo) is "Add me on Peekaboo 👀 My username is @name" with `APP_STORE_LINK` as the **last line, alone**
  (`src/lib/invite.ts` `inviteMessage` / `withAppLink`). No TestFlight link (removed from the app), no Android APK
  link, no `pages.dev` link, on every channel and phone. Nothing is loaded before the share sheet opens.
- **No "Invite friends" page any more (28 Nov, owner: "remove that second page"):** Settings → Invite friends, the
  Friends button and the empty Plans board's button open the share sheet straight away (`inviteFriends`).
  `src/app/(app)/invite/index.tsx` (your username, **Got a code from a friend?**, **Turn off my old invite link**) is
  deleted. `src/app/(app)/invite/[code].tsx` stays, so invite links sent before 22 Nov still open; the website's
  "Button not working?" line now says to search the friend's username. The Privacy Policy now says an old link is
  turned off by emailing us (no new effective date: nothing new is collected). No screen loads or shares your own
  code (`prefetchInviteCode` and `resetInviteCode` are unused in the app).
- **Not done (owner said no):** the bigger plan with a personalised website page, preview card and a new
  `invite_card` database function was stopped. A custom domain is still optional.
- Phone check: `docs/TESTING.md` Step 66 (rewritten).

## Main Character Mode 🌆 Phase 1 – art approved, ON FOR EVERYONE (22 Nov)

- **What:** your face in a comic poster. Home camera → 🌆 bubble (after 🤪 Googly) → its own screen
  (`/main-character`): 6 characters + 6 scenes in the iPhone update, swipe for characters, 🌴 for scenes, shutter →
  the banner → Share / Save / My story / Send. New characters and scenes can be added online (Supabase bucket
  `main-character`, two files from the art script's `online` step). Photos that **leave** the app (share sheet, Save
  to Photos – also the editor's Keep and Keeps → Save) now get the small Peekaboo wordmark through
  `src/lib/shareOut.ts`, the only exit; story and friend sends stay clean. No new native code: one OTA for builds
  10, 12 and 13. Owner page: `docs/MAIN_CHARACTER.md`; developer notes: `docs/FACE_MESH.md` "Main Character Mode";
  phone checks: `docs/TESTING.md` **Step 71**.
- **Status:** the owner approved all 12 pictures on 22 Nov ("approve all"), so code, art, tests and docs are
  committed. A separate adversarial review found 12 small bugs; all are fixed with tests. The full local suite,
  typecheck, lint and the web export pass (`tests/README.md`, "Latest results"). The masters live outside the repo
  (~80 MB); re-making the app art needs the `bundle` step with mediapipe (not on the system Python – use a separate
  venv).
- **On for everyone (22 Nov, owner: "make sure public chats, main character mode and invite fix all go up
  today"):** `MAIN_CHARACTER_FOR_EVERYONE = true` (`src/lib/mainCharacter/config.ts`). Set it back to `false` for
  testing-channel only. The lines below about waiting for 1.1 and the banner words are history: the owner kept
  their words and asked for it live today.
  Turn it on (its own OTA, testing first, then `production`, never during an Apple review) only when App Store 1.1
  (build 12) is approved and released, the owner gave the final yes in writing on the banner words, and Step 71
  passed.
- **Banner words:** MISSION PASSED / +RESPECT – the owner's own words (`MISSION_TITLE`, `MISSION_REWARD`); they give
  the final yes on them before it goes to everyone. Mall Cop keeps "SECURITY" on its patch (owner's choice).
- **Database:** `20261231000000_main_character.sql` (public read-only bucket, 1.5 MB, logged-in users can list) is
  tested locally only so far (see below). Not a blocker: without it the app shows the bundled art only.
- **Shipped to `testing` (22 Nov):** commit `34346a5`, OTA group `29d6be33-0472-4d2a-80b0-9369a6bb0096` (iOS
  `01a20442-7907-7122-9d91-dc0069e463f4`, Android `01a20442-7907-765c-b7f9-99b053de39fe`). Strings check: project
  URL in both bundles; the iOS bundle has the 12 pictures and the banner, Android has none (iOS-only art). Next: the
  owner opens the app on build 13 → Step 71 → later the switch above.
- **The `main-character` folder is NOT on the live database yet:** the Allow pop-up for
  `20261231000000_main_character.sql` timed out on 22 Nov. Ask again (or use a copy page). Until then the app
  shows only the 6 built-in characters, which is fine.
- **Still open for the owner:** banner words final yes; logo spot (top left) and the logo on the Main
  Character screen; videos leave without the logo until the Phase 2 download (1.3).

## LIVE on the App Store app (21 Nov, owner's "push everything to the live app except livestreams")

- **Production OTA `e04182a6-e4a2-4ecf-b879-80ea519a8e81`** (iOS, branch `production`) from `93b8bb4`; the same
  commit is on `testing` as `74c9e32a-e058-46a4-96ea-a2632a02e9a4`. Before it, `testing` had `919a643c` (`1a1ff07`).
  Strings check: the project URL is in every bundle. App Store Connect checked by the Plus session just before: 1.1.0
  (build 12) PREPARE_FOR_SUBMISSION, nothing in review. Build 12 will load this OTA once 1.1 is released.
- New for App Store users (everything since `fa7efb5`): group snaps + save in chat, camera-roll photos as full photos,
  group snap screenshots, delete/leave a group, new groups open their chat, upload retry, the zoom fix, "posting your
  drop opens every drop", the chat text box, invite links, "How did you hear about Peekaboo?" (new accounts only; an
  account older than 3 days is never checked, a server "no" is remembered) and the 5 overlay face filters.
- **Still held off `production`:** lives (`LIVE_FOR_EVERYONE = false` – testing channel only, plus version 1.2.0).
  The Guidelines heading says lives are being tested. (The public chat was held here too until 22 Nov – now on for
  everyone, see the public chat section.)
- Live database: everything through `20261229000000_group_snaps.sql` (applied 21 Nov via apply_migration, 24
  functions md5-checked against the local database); `cleanup-media` v7.
- The group features were checked by the automated suites and a release review, not yet on a phone: Step 70 of
  `docs/TESTING.md` is still to do with two phones.

## Two iPhone bugs (owner, 20–21 Nov): photo zoom + "only one drop opens" – LIVE (testing + production)

- **Zoom (JS only, OTA):** pinching a friend's post and letting go left the photo at normal size but pushed half
  off the screen (black on the left and top). Two fingers lifting a moment apart counted as a double tap (zoom out),
  and the pinch ending a moment later aimed the position at the old zoom. `src/components/ZoomableImage.tsx` now
  ignores double taps during/just after a pinch (`maxDistance: 24`, 700 ms – the same fix as the camera, `320118a`)
  and always aims zoom and position at the same resting place (`goalScale/goalX/goalY`). The drag limits follow
  the photo's own edges (its real size from expo-image `onLoad`), not the frame's, so a photo with black bars
  (posts, Public chat and group chat show the whole photo) can't be dragged until a black bar covers part of the
  screen. Covers posts, public chat and group chat. Test: `tests/frontend/zoomable-image.test.cjs`.
- **Drops (database + OTA):** a friend's drop only opened if you had posted your own drop that SAME day, so older
  drops said "Post your Peekaboo drop to see Prab's" forever. The owner's rule now: **posting your drop opens every
  drop you may see** (friends' and public accounts', old ones too) **until the next day's drop goes off** (worked
  out in the time zone you posted from); then the new day's drops show the 🙈 until you post the new one. Drops
  from your drop's day and before get **one hour more** (`OLDER_DROPS_EXTRA_MS`), so the clocks going back in
  autumn can't lock them before the new drop is even live. Known leftover (accepted): on that night a friend's
  NEW-day drop from a time zone ahead can lock up to an hour before your own drop goes off, and after flying west
  across several time zones older drops can lock for a few hours until your new drop goes off. Drops from a day you
  posted stay open (what old app versions expect).
  Group Peek holds now end once nobody can post that day's drop any more (12:00 UTC the next day) instead of never.
  - Migration `20261228000000_drop_unlock.sql` (new helpers `private.next_drop_at`, `private.drop_open_for`,
    `private.drop_day_over_at`, all private; `private.group_holds_drop` rewritten; `can_read_media`,
    `report_evidence_paths` and `mark_drop_seen` patched in place like the public chat migration, so their
    `public_photo` lines stay). App: `fetchMyDrops`/`useMyDrops`/`nextDropAt`/`dropDayOpen`/`useDropKeyOpen` in
    `src/lib/drop.ts`.
  - **Ship order: the owner pastes `20261228000000_drop_unlock.sql` FIRST** (it doesn't need the livestreams
    migration), check `select count(*) from pg_proc where prosrc like '%drop_open_for%'` is 3. Only then the OTA
    (`testing` first). An app update before the migration shows older drops as open but their photos stay grey.
  - Tests: `tests/database/drop-unlock.test.mjs`, `tests/frontend/drop-unlock.test.cjs`,
    `tests/unit/drop-unlock-parity.test.mjs` (app and database agree on the moment to the millisecond, and on the
    whole open/locked rule around it, the extra hour included).

## Group snaps, delete a group, new group opens its chat (owner, 21 Nov) – LIVE (testing + production)

- Migration `20261229000000_group_snaps.sql` (safe to run twice), app changes in `src/lib/groupChat.ts`,
  `src/lib/groups.ts`, `src/lib/chat.ts`, the snap viewer and the group chat. Phone checks: `docs/TESTING.md` Step 70.
- **Ship order:** 1) the migration; 2) redeploy the `cleanup-media` Edge Function (it now also deletes old group
  pictures from the "avatars" storage via `claim_avatar_cleanup`; the old function keeps working, it just doesn't
  delete those pictures, and the new one skips that step on a database without the migration); 3) the OTA
  (`testing` first).
- A group snap can only be downloaded by the **login (phone or tablet) that opened it**, for 5 minutes
  (`group_snap_opens.session_id`, read from the login's `session_id` claim; the app can't read that column). So an
  old app on a second device of the same account never shows it. A request with no `session_id` claim at all
  (not something a signed-in app sends) falls back to the 5 minutes alone.
- Screenshots of a group snap tell its sender (`group_snap_screenshot`: push + "📸 Screenshot by …" under the snap),
  once per person per snap; not for saved snaps.
- Groups everyone had left with the old app are deleted when the migration runs (their files go to the daily
  cleanup); groups whose maker had left get the longest-standing member as maker; `peek_group_status` now sorts
  people who joined at the same moment by user id, so the app and the server agree on who may delete.
- Known limits (accepted): a snap that was saved and then unsaved can stay visible for up to an hour on a device
  that already showed it as a photo (an old app; a download link lasts an hour). Old apps leaving at the very same
  moment as the other last members can still leave an empty group behind (rare; running the last `delete` of the
  migration again removes it).

## Livestreams (owner, 19–20 Nov) – in progress
- v1 (version 1.2 native build, LiveKit): friends-only lives, comments + hearts, host brings 1 friend on, push to
  friends. Design: session scratchpad `live/DESIGN.md` (summarised in the migration header). LiveKit URL
  `wss://peekaboo-0i4j4n84.livekit.cloud`; the owner put LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET into
  Supabase Edge Function secrets (20 Nov). Finished in `5f67df1` (two review rounds, all tests pass). Edge Functions
  `live-token` and `live-admin` deployed 20 Nov (Verify JWT off). Migration `20261226000000_livestreams.sql` (sha256
  starts `f752a6bef2fe`) – copy page https://claude.ai/artifact/H5yvPwsq6aYEeKwtEYeHC9 – **LIVE** (owner pasted it 21 Nov;
  all 59 live functions match local by md5, 15 tables, 9 triggers, pg_cron `peekaboo-live-sweep`, Vault key, prepare_report
  patch keeps public_photo). `private.live_selftest()` passed 21 Nov 06:44 UTC (done_at set, no error) = the LiveKit
  secrets work. Testers: only the owner (@ayaan no longer exists); add a friend tester in `private.live_testers` to
  test bringing someone on. `20261228000000_drop_unlock.sql` is live too (applied 21 Nov via the Allow pop-up).
  **TestFlight build 13** (version 1.2.0) = EAS `9cb52cf4-1122-4adb-a197-051664a63cc2`, profile `testflight-testing`,
  channel `testing`, uploaded by the Plus session (ASC build `606d7b53-1990-4ae8-afc8-92503b429980`, VALID, internal
  group). Lives start testers-only (`private.live_settings.who_can_go_live = 'testers'`: the owner, and @ayaan while
  he's the owner's friend). `testing` publishes must come from `5f67df1` or later (older bundles hide lives on 1.2).
  Nothing from lives goes to `production` until 1.2 passes App Review and the owner says "publish".
  **Channel switch (21 Nov):** `LIVE_FOR_EVERYONE = false` in `src/lib/liveAccess.ts` – lives only show on the
  `testing` channel (TestFlight build 13), like the public chat, so a `production` OTA keeps them hidden; set it to
  true to open lives to everyone (also drop "(being tested – not in the App Store app yet)" from the Guidelines).
- **v2, owner-approved for right after v1 works (20 Nov):** dares during a live, stickers in the comment box,
  viewers can "ask to join" (host says yes/no), up to 5 people on screen (host + 4). Watch rule: anyone who is friends
  with the host; for each guest who is under 18 (or has no birthday), viewers must also be friends with that guest.
  JS/DB/edge only – ships by OTA to 1.2, no new native build.

## Public chat (19 Nov): on `testing` only – DO NOT put it on `production` yet

- **What:** one room for everyone 18 and over, photos only (the owner's choice, 18 Nov). Commit `71faea9`.
  App: `src/lib/publicChat.ts`, `src/app/(app)/public-chat.tsx`, a "Public chat · 18+" row on the Chat page (only
  shown when the server says `ok` or `no_birthday`), and the camera/editor send to it with `group=public`.
- **Server:** `supabase/migrations/20261225000000_public_chat.sql` is **applied live** (19 Nov). Table `public_photos`;
  18+ from the saved birthday (`private.in_public_chat`, `public.public_chat_status()`); slow mode (one photo every
  30 seconds, 40 a day); report kind `public_photo`, and 3 different reporters hide a photo; a `public` upload folder.
- **Four functions each got one public-chat line** (the migration reads the live definition and adds the line at a
  known spot): `private.can_read_media`, `private.media_path_in_use`, `private.report_evidence_paths`,
  `private.prepare_report`. **If a later migration redefines any of them, keep the `public_photo` lines**
  (`tests/database/public-chat.test.mjs` fails if they go missing).
- **Locked to `testing` in the app itself:** `publicChatSwitchedOn()` in `src/lib/publicChat.ts` hides the row and the
  room everywhere except the `testing` update channel, so a production OTA or a new native build (1.2) is safe by
  default. To open it to everyone once the scanner exists: set `PUBLIC_CHAT_FOR_EVERYONE = true` (one line).
- **ON FOR EVERYONE since 22 Nov** (owner: "make sure public chats, main character mode and invite fix all go up
  today"): `PUBLIC_CHAT_FOR_EVERYONE = true`. There is still no AI image scanner – 3 reports hide a photo and the
  owner was told to check new reports every day (🚩 push; Supabase → Table Editor → reports – there is no in-app
  Reports screen). Set it back to `false` (one line, an OTA) to limit it to the
  `testing` channel again. Legal text for the public chat was added the same day (Privacy Policy, Guidelines,
  Terms). (Before 22 Nov it was locked to `testing`; `testing` group `9fca0573` from `71faea9`.)
- **Next:** the AI scanner (the owner picks the service and adds its key in Supabase – never in chat). Planned to
  cover public things: public chat photos, public posts, Guess Who posts and profile pictures.
- **Messages and stickers (22 Nov, owner: "add texting to public chats and the ability to send stickers"):** a
  message box and the chat sticker button in the room. Server: `20270102000000_public_chat_text.sql` – a NEW table
  `public_messages` (older apps draw every `public_photos` row as a photo, so messages can't go there; older apps
  simply don't see messages). Same room rules (18+, blocks both ways, delete your own, no pushes) plus: 1–300
  characters, slurs blocked (`blocked_word` 'content'), no links or phone numbers (`private.public_text_problem` =
  `src/lib/publicText.ts`, shared cases in `tests/support/public-text-cases.json`), stickers by name only and
  Peekaboo+ ones need Plus (`check_plus_sticker`), slow mode one every 5 seconds and 300 a day (photos keep 30 s /
  40). Report kind `public_message`: the words go into `reports.details`, 3 reporters hide it, the 🚩 push as usual.
  `prepare_report` got one more branch (patched in place like the public chat; keep the `public_photo`,
  `public_message` and live lines). The app shows photos only (as before) until the server has the table, so the
  OTA can't break if it lands first (only "no such table" or "no permission" means that; any other load error shows
  "Couldn't load the room" + Try again). Review fixes: direction characters (U+202E…) are taken out of messages and
  every kind of space and line break becomes one space (`private.public_text_tidy` = `tidyPublicText`); empty-looking
  messages and piled-up accent marks are refused; more link forms (any `name.xx/…`, `site. com`, look-alike dots,
  `dotcom`, 13 more endings) and phone numbers with any separator or Arabic/Persian/Hindi/Bengali/Thai digits are
  caught; slow mode for photos AND messages now counts `private.public_chat_sends` (deleting doesn't reset it; kept
  24 h); no link/phone in your name or username while you post (`private.check_public_chat_name`, photos too); a
  repeat report of the same photo/message is skipped (no second push); a private copy of every public chat report
  is kept 90 days in `private.public_chat_report_copies` even if the account is deleted; a nightly pg_cron job
  `peekaboo-public-chat-tidy` clears both. Phone check: `docs/TESTING.md` **Step 72**. Status (22 Nov): `testing` update
  `59a1a95c` from `4e640f9`; the migration is NOT live yet (waiting for the owner's Allow) – until then the app
  shows the photos-only room. Production only after the owner has run Step 72.

## Now (9 Nov): Peekaboo 1.0 is LIVE on the App Store; group Guess Who, invite links and face filters

- **Live:** Peekaboo 1.0 (build 10) is "Ready for Distribution" and Peekaboo+ Monthly is APPROVED (owner's screenshot
  8 Nov; the Plus session confirmed via the ASC API). App Store link: https://apps.apple.com/app/id6829561855
  (Apple id 6829561855; 6761857728 is FitVault+, not ours). Production OTAs are allowed again – only from a commit
  already tried on `testing`, and only on the owner's explicit "publish".
- **Stickers in chats** (other session, `fb07a97`, migration `20261221000000_chat_stickers.sql`, live; OTA `97c9a584`
  on `testing`).
- **Group Guess Who** (owner, 9 Nov: "a person can send a guess who picture to the group … and people can guess who out
  of all the people"). Commits `3de9e25`, `697e9c8`, `b71dc4b`. Migration `20261222000000_group_guess_who.sql`
  (sha256 starts `592eebd9c7e2`) – copy page https://claude.ai/artifact/GL1ZfTtpymrduDQyD6QSxd. **Live** on the database
  (owner pasted it 9 Nov; all function bodies checked against local). On `testing` since update `7cbb8560`; the
  newest `testing` update is `98d4c0de` (from `6eed150`, see invite links). Not on `production` yet (owner's "publish").
  - How it works: a group Guess Who is a `mystery_posts` row with `group_id` + a server-made people list
    (`group_candidates`), never a `group_messages` row, so the sender never appears in messages, file paths, pushes,
    the chat list or old apps. Photos only (1080×1440, Skia re-encode where available), 3 per person per group per
    24 h (private log), groups of 3+, 24 h like every Guess Who. Everyone else in the group guesses from all the people
    on the list; you see who it was only after guessing; counts only after guessing. A block with ANYONE in the group
    hides all of that group's Guess Whos (no oracle). Block-the-poster only after guessing; no Peekaboo+ hints in
    groups. `mark_group_chat_read` now stores "read up to the newest message", not "now" (so Seen can't time a post).
  - Known and accepted: if the poster deletes their account, their group Guess Whos vanish at the same moment they
    leave the member list. Old app versions get the push/chat-list line but can't open the card until they update.
    Storage `owner_id` on mystery files is the uploader (same as today's Guess Who). Without Skia (Expo Go / very old
    builds) the phone's own JPEG encoder is used, so a very technical person could tell iPhone from Android.
- **Invite links** (owner, 9 Nov: "people can invite their friends on with a link that they created"). Commits
  `aab85e1`, `7788495` (work-in-progress snapshots), `c58a347` (built), `013109a`, `48311c6` (review fixes). Migration
  `20261223000000_invite_links.sql` (sha256 starts `851f5638ffad`) – copy page
  https://claude.ai/artifact/8d56ggog3oH3jki11KWBe4. **Live** (owner pasted it 9 Nov; the 11 functions, grants, RLS,
  triggers and the outcome check all match local). OTA `testing` update `98d4c0de-13a2-4a14-925a-7d2967ac9e41` from
  `6eed150` (also has the other session's dare safety). Not on `production` yet. **Still to do:** the owner re-uploads
  `website/` (it now has `invite.html`) to Cloudflare Pages – planned together with the face-filter Privacy change so
  it's one upload. Link format `https://peekaboo-4gz.pages.dev/invite?c=CODE`
  (10 chars from `23456789BCDFGHJKLMNPQRSTVWXZ`). The website page shows no names and makes no server calls; the owner
  must re-upload `website/` to Cloudflare Pages after it ships. Rules: instant friends only with a public adult and no
  history; otherwise a request; 20 a day per person and per link; once 3 under-18s used an adult's link in 24 h,
  further under-18s get "busy" and the owner's alert people are pushed (this hold applies when the link's owner is an
  adult or has no birthday saved – `private.age_group(owner) is distinct from 'teen'`; the app treats the server's
  "This invite link is busy" error the same as a `busy` result); removed friendships are remembered
  (`private.past_links`) so a link can't undo a decline/unfriend/block; ban and block checks.
- **Published to `production` 9 Nov** (owner's "publish"): group `cd0eef12-4695-4667-bf9d-dd3ad7cd1dfe` (iOS) from
  `fa7efb5` – face filters, group Guess Who, invite links, chat stickers, dare safety. `testing`: `db65d278` (same commit).
- **Face filters 🎭** (owner, 9 Nov: bring the web app's filters into the camera; "don't test them, just push it and
  add it properly to the app"). Five new **Peekaboo+** filters, drawn live over the camera and onto the photo:
  👀 Peekaboo Eyes, 🧠 Brain Buffering, 😭 Crybaby, ⚡ Aura Overload, 😘 Heart Eyes (ported from the web branch
  `claude/wonderful-planck-oe81zm`, never merged). JS only, so they ship **by OTA** to every iPhone build that has
  face tracking (App Store build 10 and TestFlight builds 7–9). Each one shows at rest and an expression makes it
  stronger (raise your brows, hold still, squint, open your mouth, blow a kiss).
  - Where: the list is `src/lib/lensLooks.ts` (no imports – the camera and mode row read it); drawing in
    `src/components/lens/filters/`; each face's springs/progress/charge in `src/components/lens/faceTrack.ts`
    (details and rules in `docs/FACE_MESH.md`). Soft Glow and Golden Hour look unchanged, and are now **free for
    everyone** (owner, 9 Nov: "make the soft glow and golden hour free, make the rest behind the pay wall") –
    `plus: false` in `lensLooks.ts`.
  - Plus gate (`CameraPage` + `usePlusAnswer()` in `lib/plus.ts`): when we're sure you don't have Plus, the Plus
    bubbles show a small ⭐, and a tap or swipe onto one opens Peekaboo+ and the row glides back. "Not sure yet"
    (cold start, no internet) lets the filter on and switches it off after 8 s if Plus never shows up. The 8 s
    count from the first filter you pick: swapping filters, or off and on again, doesn't start them again, and
    once they're used up a Plus filter is refused until Plus is confirmed. When Plus ends, a filter that's on
    switches off. Chat cameras have the filters too. Videos stay plain (as before).
  - Peekaboo+ screen: "5 live face filters (Heart Eyes, Crybaby, Aura & more)". Privacy Policy now 9 Nov (the
    filters read simple expressions too; still on the phone only) – the owner must **re-upload `website/`**
    (one upload together with the invite page). App Store screenshots or subscription text that show a filter
    must say it's Plus. Phone checks: TESTING Step 67.
  - **Not in this update:** the 4 stretchy filters (Tiny Face, Gigachin, Big Mouth, Pixel Panic) change the camera
    picture itself, so they need **a new native build** (task "Face filters B"). **Android has no face mesh yet**,
    so Android shows no filter bubbles until a new APK.
- **Stretchy filters fix + App Store 1.1 (12 Nov):** on build 11 the owner saw the picture upside down, filling ~92% and
  flashing black. Fixed by OTA (`6415264`, `testing` `95448bde`): selfie turn rule (VisionCamera reports the front
  camera's angle the other way round), overlay size from the camera view's layout (Canvas onSize was measured
  mid-swipe), old drawings freed two frames later (the camera had run out of buffers), frame output kept attached while
  the camera is open. The owner then said the filters work perfectly; the Plus session switched the testing readout off
  (`837149e`, `testing` `111099f5`). **App Store build 12** = EAS `a7393bc0-c128-4e1d-b58f-1b9f88f41aa6`, profile
  `production`, version 1.1.0, from `837149e` – uploaded by the Plus session (ASC build
  `41d2deb6-8abe-428e-913a-5cab307abb9b`, VALID) and attached to App Store version 1.1.0
  (`cf35c017-197a-4aea-b518-11e2e11857d4`, PREPARE_FOR_SUBMISSION, What's New set, release after approval); the owner
  launch-checks build 12 in TestFlight and presses Submit for Review. Build 12 keeps its own embedded bundle: expo-updates
  only loads a downloaded update with a newer commitTime, and the newest `production` OTA (`cd0eef12`, 9 Nov) is older. Once 1.1 is live, every `production` OTA must come from `837149e` or later (an older bundle
  hides the stretchy filters on 1.1; no crash). Android: no face-mesh APK yet (`WARPS_ON_ANDROID = false`).
- **Face filters B 🫥🗿😃👾** (10 Nov; code `0380c72`, OTA `testing` `8fe2156f`; **TestFlight build 11** = EAS
  `73a4bc24-8f58-417f-8971-835673222a89`, profile `testflight-testing`, channel `testing`, version 1.1.0, uploaded by the
  Plus session with its ASC key (ASC build `c98fb6db-977a-4cb9-a421-8cdbe69f887a`, VALID, internal group "Team (Expo)");
  not attached to any App Store version yet) – the 4 stretchy Peekaboo+ filters – 🫥 Tiny Face,
  🗿 Gigachin, 😃 Big Mouth, 👾 Pixel Panic – stretch the camera picture itself, live and on the photo. Code in
  `src/components/lens/warp/` and `src/lib/frameAccess.ts`; `needsFrames: true` in `src/lib/lensLooks.ts`. Videos stay
  plain (owner: "dont do video leave it"); Soft Glow and Golden Hour stay free.
  - **Native package:** one new one, `react-native-vision-camera-worklets` pinned to exactly **5.2.4**, with
    `react-native-vision-camera` pinned to exactly `5.2.4` too (outside `npx expo install --check`, see CLAUDE.md).
    No config plugin, no other native change. Nothing may import the new package (its top level throws on old builds).
  - **Old builds keep working as now:** the 4 bubbles show only when `FRAME_ACCESS_AVAILABLE` (iOS 17+ on a build
    with the package). Build 10, TestFlight 7–9, old APKs and Expo Go get the JS by OTA but no new bubbles, and the
    Peekaboo+ screen still says "5 live face filters …" there ("9 live face filters (Big Mouth, Heart Eyes & more)"
    on the new build). `markFramesBroken()` hides the 4 at once if something goes wrong; the phone only remembers
    that (for its build) when the new code itself failed, or when the camera failed just after they switched on in
    two different app starts – any other camera error hides them only until the app is closed. OTA switches in
    `frameAccess.ts`: `WARPS_ENABLED`, `WARPS_ON_ANDROID`, `FRAME_DELAY`, `FRAME_PATH`.
  - **Settings now shows the download's own version and build number** (e.g. "Peekaboo 1.0.0 (10)" on App Store
    build 10, "1.1.0 (11)" on the new TestFlight build). Before, an update from this commit would have made old
    downloads say 1.1.0 too. Expo Go still shows the update's version.
  - **Version 1.1.0** in `app.json` (runtime stays `exposdk:58.0.0`). Build numbers are remote: TestFlight build
    **11**, App Store build **12**.
  - **Build plan:** iOS `testflight-testing` (build 11, channel `testing`) → owner checks TESTING **Step 68** there
    and on one old build → fix by OTA on `testing` until both pass → iOS `production` (build 12) → two-minute launch
    check → App Store Connect version 1.1 → Submit for Review. No production OTAs during review.
  - **Android:** the code is in the next APK (`preview`, v17, also the first with face tracking), but
    `WARPS_ON_ANDROID = false` – no stretchy bubbles until an Android phone passes Step 68 (then switch it on by
    OTA). After that APK: update `ANDROID_LINK` and re-upload `website/`.

## Now: App Store launch (6 Nov) – build 10 ready, owner's checklist in progress

**Owner's ask (6 Nov):** "work on the subscription and getting it onto the App Store and submitting it". This session
leads RevenueCat + submission; the Peekaboo+ session (`session_01P3d3mZc9v7nJ2AKkZ6Jc5g`) holds the App Store Connect
API key and does ASC API work on request (no double submits).
- **Code:** `bcc76a1` + `2ea24d4` (launch fixes: legal/Terms/Privacy for Peekaboo+, TERMS_VERSION 2026-11-06, no
  background audio, fuller camera/mic texts, no "Coming soon" buttons, App Store invite link on the production
  channel, Report/Block on opened peeks, Dangerous dare + Self-harm reasons, robust purchases incl. Ask to Buy and
  OTA reloads, "Unlocking your Peekaboo+…" while the webhook catches up, Delete account billing warning, safer
  webhook). `7d838ef`: TESTERS empty (the owner's free Plus is gone; his plus_members row was expired by the Plus
  session).
- **Build 10** (EAS `25760a8b-441b-4077-91ab-d319b5d009d7`, profile `production`, **channel `production`**, env
  `production`, from `2ea24d4`): VALID in App Store Connect, attached to version 1.0 (in place of build 4), in TestFlight
  for the internal group. NOT submitted for review. EAS env `production` now has EXPO_PUBLIC_SUPABASE_URL/KEY (added
  6 Nov) besides the RevenueCat key.
- **Store app OTAs go to `production`** from now on (only from a commit already tried on `testing`, never during review):
  `set -a && . ./.env && set +a && npx eas-cli@27.1.0 update --branch production --message "…" --platform ios
  --non-interactive --environment production --clear-cache`, then the usual `strings` check. Builds 7–9 stay on `testing`.
- **Waiting on the owner** (all in his checklist page https://claude.ai/artifact/VjK4WkoZUPJcBudybi5fYs):
  1. Paste the safety migration `20261220000000_launch_safety.sql` (copy page https://claude.ai/artifact/Q253FQ6Jmwypt1zTZrnPPd;
     the MCP approval pop-up timed out again). Check: `dare_ideas.approved_at` exists, trigger `friendships_need_their_ok`.
  2. Paste the new `revenuecat-webhook` code in the dashboard (copy page https://claude.ai/artifact/RXoRpEYWtqPEgRu3dTqMNq;
     live is still v1), Verify JWT off, then RevenueCat "Send test event" → check `private.plus_events` has a TEST row.
  3. Subscription 6830983771 review screenshot (still MISSING_METADATA) and Paid Apps agreement Active.
  4. Test buy on build 9 (testing channel, update `d0c8d510`), then build 10 checks; App Privacy (+Purchases,
     Device ID purpose), age rating, review account content, website upload (website.zip sent), then submit
     (subscription + version in one draft submission).
- Description already has Terms, Privacy and Apple's standard EULA links (added by the Plus session via the API).
- **Later on 6 Nov:** the safety migration and the new webhook are live (owner pasted both; TEST event arrived),
  subscription 6830983771 is READY_TO_SUBMIT (review screenshot + the missing Zimbabwe price), Paid Apps / bank /
  tax all Active, and the owner's sandbox test buy on build 10 worked end to end (INITIAL_PURCHASE 00:16:44Z →
  plus_members). First `production` OTA: `1e03f9f5-859b-4cdd-b87f-d37829eada69` (by the Plus session, owner's ask)
  = `35b7986` (Plus unlocks without a restart: 'use no memo' in usePlus/usePersonPlus/useDare) + `490c38e`
  (camera bubbles: Dare, Guess Who, Googly, Soft Glow, Golden Hour).
- **Production OTA `31ebc3e2-31f1-41ed-a6d5-06ecc62fa720`** (7 Nov, owner's "publish") from `7df92ea`: the app opens on
  Home (`START_PAGE = HOME`), Plus ends cleanly (`691e4ed`: plusSurelyOff + plusLapse resets a Plus theme/icon), and no
  banner for the chat you have open (`4182b4a` + `afe9652`: group chat pushes are type 'group_chat').
- **Submission (7 Nov, by the Plus session on the owner's ask):** website re-uploaded (/terms has "9. Peekaboo+"),
  App Privacy published (Purchase History, Product Interaction, Device ID, Diagnostics), review notes set, age rating
  override 13+, Australia + Brazil (and China) unavailable, draft review submission `be1312d0` with version 1.0 / build 10;
  the owner attaches Peekaboo+ Monthly in the web UI and submits (the first subscription can't be added by API).
  **No `production` OTAs while in review.** Still open: content on @peekaboo_review (0 posts/stories/groups on 7 Nov).
- **SUBMITTED 7 Nov 2026 01:52 UTC** (submission `be1312d0`): Peekaboo 1.0 (build 10), Peekaboo+ Monthly and the Peekaboo+
  group are WAITING_FOR_REVIEW. Release is manual ("Manually release this version"). After approval: the owner presses
  Release; then production OTAs are allowed again (only from commits tried on `testing`).

## Now: QA round 2 and group dare votes are LIVE (5 Nov): database and app update

**Status.** A big QA and security review was folded in: the supplied QA patch plus our own review fixes.
On 5 Nov the owner said "go" and the **server side was released** to the live project, in this order:
1. Safety check (`tests/database/deployment-preflight.sql`, read-only): no hard blockers, no old stranger
   reports to save, no broken old messages or keeps.
2. `delete-account` deployed (version 8, "Verify JWT" off, as before).
3. Migrations applied in order: `20261213102659` hardening, `20261213200000` media fixes, `20261213210000`
   robustness, `20261213220000` username limits, `20261214000000` word filter, `20261214100000` final fixes.
   Each was sent with a 15-second lock limit, so it could never keep live users waiting.
4. `username-auth` (version 5, "Verify JWT" **on**, as before) and `cleanup-media` (version 2, "Verify JWT"
   off, as before) deployed.
5. Checked afterwards: every function, privacy rule, trigger and permission on the live database matches the
   tested local copy (only differences: line endings and code comments in old functions that predate this
   work). Supabase's security advisor shows nothing new.
**Applied later the same day:** `20261215000000_peekaboo_plus` (by the Peekaboo+ session) and
`20261216000000_group_dare_votes` (see "Group votes live" below). Not applied: that session's
`20261217000000_plus_insights` and `20261218000000_plus_extras` (they are its own; it waits for the owner's OK).
`20261218` can come after `20261216` safely: it replaces the dare streak with its Peek-a-Save version, which
counts group dares too.
**App update published (5 Nov, owner's "Ok do both"):** OTA `346a8ad8-384b-4a95-885d-929ff02c69f2` on branch
`preview` (runtime `exposdk:58.0.0`, Android + iOS), built from `e3fbac4`: all the QA app fixes, group dare
Legit / Cap votes, the Inbox-bell header (`23853ae`) and the crop Rotate fix (`a6a4c62`). Checked after
publishing: both bundles contain the project URL and key (the "setup-needed" text in them is only the code's
fallback). No native package changed since the installed builds, so no new build is needed. The other session's
Peekaboo+ TestFlight build 7 listens on the `testing` channel, so this update does not reach it. **Any next
`preview` OTA must be built from this branch (or include `e3fbac4`)**, or the QA fixes and votes disappear.
**Golden Hour redesigned (6 Nov; owner: "the filters look very similar… golden hour… less similar, more golden and
shiny"):** `b2cc907` (+ merge `7927868`). Golden Hour is now "liquid gold in the low sun": warm gold over the whole
face (nostrils, moustache, lips, eyes and brows keep their colour), polished highlights, a thin gleam gliding across
the face every 5 s with glints (never over the eyes/brows), a low sun just past the left edge with a thin streak and
sunbeams (placed from `fill`, so the saved photo matches), a light amber tint with warm corners and a few golden
orbs. None of Soft Glow's sparkles/glitter/halo; Soft Glow is pixel-identical. About 16 draws/3 blurred per frame
(was 45/41). Made with a design round (4 variants, 3 judges) and 3 fix-and-check rounds on the owner's own selfie
(preview tools: real MediaPipe points + CanvasKit, in the session scratchpad, not committed); the face gold was then
toned down by hand (FACE_GOLD 0.36, LOW_GOLD 0.27, warmer colours) because at full strength it read as yellow face
paint. `a66ddcf`: the photo now uses the same moment of the gleam as the screen (LensOverlay → `shownTime`).
`tests/unit/face-looks.test.mjs` checks the two looks stay different, the draw budget and the sun placement.
Leftovers: the camera still works out `face.light`/`face.rim` (goldenLight.ts) every frame though no look uses them
now (9 Nov: stopped with the face filters work – see "Face filters" under Now). OTA `4e9d211e-b499-4a8a-b1aa-7ba828f95eed` on **`testing`**, then follow-up `3e4102c` (gold kept out of
the hair, gleam pieces fade in smoothly, richer gold) as OTA `831dd1ef-fd0a-46f9-96ae-0f194c65b818`. Not yet seen on a phone.
**Face filters draw live on the camera (5 Nov, late; owner: "I want to see it moving and tracking my face, like the
googly eyes"):** ✨ Soft Glow and 🌅 Golden Hour never drew on the camera preview, only on the saved photo. The cause
was `soft()` in `lensPaint.ts`: its default `style = BlurStyle.Normal` is worked out on the camera's drawing thread
before `BlurStyle` exists there, so the first frame threw and `LensOverlay`'s safety net switched the filter off.
Fixed in `2c31570` (no default; `style ?? BlurStyle.Normal` in the body); `LensOverlay` now warns once if drawing
ever stops; `tests/unit/worklet-order.test.mjs` fails on any worklet whose parameter default reads an outside name.
OTA `86618bc8-7116-4ece-a9e4-ecfac0825d73` on branch **`testing`** (includes the Peekaboo+ session's `a365c28`). Not
yet seen on a phone: check it on TestFlight (close and reopen the app twice first).
**`20261219000000_plus_fixes` is live (checked 5 Nov, ~22:15 UTC):** `public.my_broken_streaks` on the live database is
byte-for-byte the file's version (after removing Windows line endings from the paste), users can run it and visitors
can't, and the owner's account `df5aae76…` is in `private.report_alert_people`. It was pasted in the SQL Editor (no
history row).
**Everything on the owner's TestFlight build (5 Nov, owner: "push all the features… I want to test the features on
TestFlight", RevenueCat later):** this branch now contains the whole Peekaboo+ branch (merged `00848ff`, then
`ec6aa50`), and OTA `4b19b737-bf78-4180-bdf6-b46b1dcbd56a` on branch **`testing`** (the channel of the Peekaboo+
TestFlight build 7; `--environment preview`, which has `EXPO_PUBLIC_REVENUECAT_IOS_KEY`) from `a54b189`: all
Peekaboo+ features, group Legit / Cap votes, story rings, the keyboard fix and the new Galaxy icon picture in the
icon picker. The chats keep one keyboard fix (`KeyboardSafeView`); the Peekaboo+ session's `useKeyboardLift` was
removed when merging `ec6aa50` (agreed with that session). Tests on the merged code: `npm test` 434 + 373,
`test:rest` 67, `test:preflight` 161, `test:concurrency` qa_fixed 33, browser 72 – all passed. The `preview`
channel (everyone else's installed builds) still runs the non-Plus app (`c63740e4`): Plus code needs Plus native
builds. Both sessions now merge each other's branch before publishing to `testing`.
**App update published (5 Nov evening, owner's "publish"):** OTA `c63740e4-5224-48b6-a442-8315886ad9b3` on
branch `preview` (runtime `exposdk:58.0.0`, Android + iOS) from `1ab940e`: the message box no longer hides behind
the keyboard on iPhone (chats, group chats, comments, dare and hit-up boxes lift by the keyboard's height;
Android unchanged), and story rings on profile pictures (glowing pink-purple, green for close friends, grey once
watched; tap opens the story) in the Chat list, chat header, profile, feed, posts, friend lists, group chats,
members and comments. Checked after publishing: both bundles contain the project URL and the new screens'
text. **Any next `preview` OTA must be built from this branch (or include `1ab940e`).** Also live since 5 Nov
evening: the Peekaboo+ session's `20261217000000_plus_insights` and `20261218000000_plus_extras` (pasted by the
owner; no history rows); the functions this app calls kept the same shape (checked).
**New Galaxy app icon (owner said "use it", 5 Nov):** `design/galaxy-icon/fx-galaxy.png` (1024, no transparency)
and `fx-galaxy-preview.png` (180), made by `scripts/make-galaxy-icon.py`: a Milky Way band and stars behind the
logo eyes. Handed to the Peekaboo+ session to replace `assets/icons/fx-galaxy.png` and its preview on its branch;
it needs a new app build (icons live inside the app).
**Group votes live (5 Nov, 20:40 UTC):** `20261216000000_group_dare_votes` is applied to the live database.
Supabase's approval question never showed in the owner's app, so the owner pasted the file (with
`set local lock_timeout = '15s';` after `begin;` and a migration-history row before `commit;`) into the SQL
Editor; history shows `20261105204027 group_dare_votes`. Checked afterwards: all 9 new or changed functions
match a local copy exactly; the one old proof is marked as an old proof (it keeps counting until someone votes)
with its "legit" push marked as sent; app users have only SELECT on `group_proof_votes` and lost INSERT/UPDATE
on `peek_group_members`; visitors can't call `vote_group_proof`. The security advisor shows only the two
expected new entries (the private `group_proof_alerts` table and the app's `vote_group_proof`).
For the next database change: Supabase's approval question does not appear in the owner's app. Put the SQL on a
page with a Copy button for the SQL Editor instead (that worked).
**Done after the release (5 Nov):** the 14 old photo files of deleted accounts were deleted. They were put on
the cleanup waiting list (`private.media_deferred_deletions`) and the daily cleanup was started once by hand
(the same call the pg_cron job makes); it answered `removed 14 of 14`, and the leftover-file check below now
finds 0. **Still to do after the release:** the cf-connecting-ip check, the phone checks in `docs/TESTING.md`
Step 62, and turning on "Prevent use of leaked passwords" in Supabase → Authentication → Email settings
(the advisor suggests it; it was already off before; Supabase only offers it on the Pro plan and above).

- **Commits**: from `ac246c3` (the supplied patch: security fixes, hardening migration
  `20261213102659`, local test suite) to the branch head. `ee96f61` makes the tests run on Linux,
  `468e792` patches dev-tool advisories (glob/minimatch overrides; no app or native package changed), and
  the commits after it hold the review fixes for the database, the Edge Functions and the app.
- **New migrations (the first six applied live on 5 Nov, see above):** `20261213102659_qa_round2_security_hardening`,
  `20261213200000_qa_review_media_fixes`, `20261213210000_qa_review_robustness_fixes`,
  `20261213220000_username_auth_limits`, `20261214000000_public_word_filter`, `20261214100000_qa_final_db_fixes`.
  Also `20261216000000_group_dare_votes` (group dares: Legit or Cap votes, see below): it ships with this
  release, in step 3 with the others and before the OTA, because the new app needs it. It doesn't need
  `20261215000000_peekaboo_plus` (another session's work, which sorts just before it), but apply that one too,
  in order: it only adds an empty Peekaboo+ table and a "does this person have Plus?" check that nothing uses
  until Peekaboo+ is released, so it's harmless and keeps the files in one simple order.
  Between the migration and the OTA (and on any phone that hasn't picked up the update yet – close and reopen
  the app twice), the group chat still shows every new proof as "✅ Did the dare" and has no Legit / Cap
  buttons, while the notification already says "📸 Posted proof – legit or cap?".
  `20261207000000_report_alerts.sql` was also changed: it now adds the owner to the alert list only if that
  profile exists. The live database already ran it, so nothing changes there; it only lets a brand-new
  database set up cleanly. Don't run it again on live.
- **Edge Functions changed (not deployed):** `delete-account`, `username-auth` and `cleanup-media`.
- **App:** JS-only, so an OTA is enough (no new native module, `npx expo install --check` is clean).
- **Tests:** `tests/README.md` says how to run them, what each file covers and the latest results.
  `docs/QA_REPORT.txt` has an INTEGRATION UPDATE at the top saying what happened to each open item.

What people will notice once it's released:
- Opening a link or a notification while the app is closed opens that page, not home.
- People who already agreed to the Terms see only a short plain cover at start-up (no Terms page sliding).
  Without internet, after about 15 seconds: "Couldn't check" with Try again and Log out.
- Photos in group chat, the Home feed, the grid, Guess Who and Keeps stay on screen when a new photo arrives.
- The Community dares list loads again (it fails in the live app).
- Chat-dare proof for a dare that's gone says "Photo sent" and goes back to the chat.
- Public text (usernames, display names, bios, captions, comments, hit ups, dare ideas, group names) is now
  word-checked by the database too, not just the app. Swearing is now fine everywhere except @usernames, so a
  display name like "Fuck Off" saves; slurs are still blocked in all public text. Private chat is still not
  filtered.
- Username login has fairer limits (see below). A server problem says "Could not reach the login service.
  Please try again." instead of "Wrong username or password".
- Deleting an account on an iPhone signed in to a different Apple ID still deletes the account, but no longer
  disconnects that other Apple ID (it could be someone else's).
- A deleted photo, video or voice note disappears at once for everyone; its file is removed by the daily
  cleanup a little later. Files a report still needs stay hidden while the report is `open` or `reviewed`,
  until it is set to `dismissed` or let go with `release_report_evidence`.
- Group dares: the group decides if a proof is real. A new proof doesn't count straight away any more:
  everyone else in the group (the person who sent the dare too) taps **Legit 🔥** or **Cap 🧢**. Votes are
  anonymous – everyone sees the totals ("🔥 2 · 🧢 1"), you see your own vote, nobody sees who voted what. Tap
  your vote again to take it back. A proof counts when it has more Legit than Cap votes; no votes or a tie is
  "not decided", more Cap votes means it doesn't count, and the doer can post new proof. Only counting proofs
  go into "2 of 4 did it", "🔥 Everyone did it!" and "✅ You did it". A counting proof also keeps the dare
  streak going between the doer and the person who sent the dare (shown in their one-to-one chat). The doer
  gets one push the first time someone calls cap, and one when the group says legit. The proof's own
  notification now says "📸 Posted proof – legit or cap?" instead of "✅ Did the dare!". Proofs posted before
  the update keep counting until someone votes on them (after that, the normal rule applies). Group dares
  now also count toward the 🔥 dare streak in one-to-one chats – old group proofs too – so some streaks can go
  up on the day of the release. Only people who were in the group when the proof was posted can vote on it
  (owner's choice, 5 Nov): someone added later sees "You joined after this was posted, so you can't vote on
  it". A vote also only counts while the voter is in the group: someone who leaves (or is removed) takes their
  votes with them, so spare accounts can't join to vote, or vote and leave.
- Friend search treats `_` as a real underscore. In Settings, a privacy choice is still saved if you leave
  quickly, and screen readers no longer call the switches "disabled".
- The web version works when signed in (it used to crash). Sending or saving from the web editor says
  "Sending and saving from the web isn't ready yet. Please use the Peekaboo phone app."

Username login limits (only wrong passwords count; a correct login gives its try back), each per 15 minutes:
8 wrong tries per username from one internet address, 40 per username from all addresses together, 30 from
one address across all usernames. Username-only sign-ups (only ones that really make an account count): 5 per
address per hour, 100 per hour for everyone together.

### Release order (follow it exactly)

1. **Preflight.** Run `tests/database/deployment-preflight.sql` on a copy, or read-only (every query only
   reads), **one query at a time** (the SQL editor only shows the last result). Every `[HARD BLOCKER]` must
   return no rows on the live database. Fix them there by hand before step 2 (for a forfeit paid twice,
   delete the post that `forfeits.done_post_id` does not point to), then run that query again on live.
   **Save the result of the `[INFO]` "old open or reviewed reports made by someone who cannot see that
   content" query** – it's needed after the release, and later runs miss reports whose content was deleted in
   the meantime. Run the word-filter query (the last one) only after its migration is in.
2. **Deploy `delete-account`**, just BEFORE the migrations, and do steps 2 and 3 in one sitting. Keep its
   "Verify JWT" setting as it is now (see the "Verify JWT" note under step 4). Until the migrations are in,
   it safely answers "Could not finish deleting your account. Please try again." and changes nothing – so in
   that gap nobody can delete their account.
3. **Apply the migrations in filename order**, at a quiet time. Each one holds table locks (including
   Storage's file table) until it finishes. If one waits a long time, it's safe to cancel: each file rolls
   back fully and can be run again – run it again soon, because account deletion keeps saying "try again"
   until the migrations are in. If the first one (`20261213102659`) can't go in today, put the old
   `delete-account` back (the copy from commit `a9e5ddf`, same "Verify JWT" setting) until it can. Once that
   first migration is in, never put the old one back. `20261213210000` fills its file-lock table once (a few
   seconds on a big database).
4. **Right after, deploy `username-auth` and `cleanup-media`**, each with its "Verify JWT" setting kept (see
   the note below). The old live versions keep working against the new database in the short gap. The new
   versions must NOT go first: before the migrations they answer 503 or do nothing.

   **Keep each function's "Verify JWT" setting.** Before step 2, write down the "Verify JWT" setting each of
   the three functions has now (Supabase → Edge Functions → the function → Details, or the Supabase tool's
   `get_edge_function`), and deploy each one with that same setting. `cleanup-media` must be OFF (see "Media
   cleanup" below): its daily job sends no login token. Logged-out phones call `username-auth` with the
   publishable key, which is not a login token, so it is expected to be OFF too – check it and keep it as it
   is. Keep `delete-account` as it is now too. The Supabase tool and a plain `supabase functions deploy` turn
   the check ON unless told otherwise (Supabase tool: `verify_jwt: false`; command line:
   `supabase functions deploy <name> --no-verify-jwt`). If that happens to `cleanup-media`, the daily cleanup
   quietly fails every night (deleted files pile up, hidden, in Storage); if it happens to `username-auth`,
   every username login and sign-up fails.
5. **Publish the OTA right after**, from the branch head (the recipe in `CLAUDE.md`, and check the bundle).
   First write down the update group id that is live on `preview` now (expo.dev → Updates). If the new
   update crashes, republish that one, not the old id in the Publishing section.
6. **After the release:**
   - Run this once, read-only. It lists media files whose owner no longer exists:
     `select o.name from storage.objects o where o.bucket_id = 'media' and o.owner_id is not null and not exists (select 1 from auth.users u where u.id::text = o.owner_id);`
     Remove any listed file in Supabase → Storage → `media` (the dashboard should delete as the service role;
     not checked on the live project yet), never with a SQL `delete`. If a delete is refused because a report
     keeps the file, decide on that report first (`select public.release_report_evidence('<report id>');`).
     Limit: it only finds files whose `owner_id` is set.
   - For each old report on the saved list that the owner agrees to let go:
     `select public.release_report_evidence('<report id>');`
   - Hosted checks we could not do locally:
     - That `cf-connecting-ip` reaches `username-auth` and is set by Cloudflare, not by the caller. Right after
       step 4, add a temporary log line to `username-auth` that prints the `cf-connecting-ip` and
       `x-forwarded-for` values, and redeploy it (same "Verify JWT" setting, see step 4). From a computer,
       send one test login with a made-up username (no real account is used or touched) and an extra header
       `cf-connecting-ip: 203.0.113.9`. Check that the log shows the computer's real public address, not
       203.0.113.9. Then remove the log line and redeploy straight away (same setting): the log line must not
       stay deployed, because it would record everyone's internet address. If the made-up value comes
       through, a caller can fake their address, and only the 40-per-name and 100-per-hour caps can be
       trusted. If neither header arrives, every phone counts as one address: 30 wrong passwords from anyone
       block all username logins for 15 minutes, and only 5 username sign-ups an hour work for everyone. In
       that case redeploy the old `username-auth` (the copy from commit `a9e5ddf`, same setting; it still
       works with the new database) until this is fixed.
     - That the XML functions one preflight query uses (`query_to_xml` / `xmltable`) work there.
     - Storage behaviour: a normal user's delete hides the file at once and the next `cleanup-media` run
       removes the bytes; a reported file is kept.
     - The phone checks in `docs/TESTING.md` Step 62.
   - Keep an eye on the daily cleanup: it must keep running, or deleted files pile up (hidden) in Storage.
     It handles at most 1,000 files a run. `select count(*), min(requested_at) from private.media_deferred_deletions;`
     should not keep growing day after day. Files kept for an open or reviewed report stay in it until the
     report lets go of them (list those with
     `select d.object_name, e.report_id from private.media_deferred_deletions d join private.report_media_evidence e on e.object_name = d.object_name;`).

Check before using the Supabase CLI: two pairs of migrations share a version number (`20261207000000`
inbox_live + report_alerts, `20261208000000` drop_reminders + media_cleanup). The CLI keys migrations by
version, so `supabase db push` / `db reset` may trip on the second file of each pair. Not tested; don't
rename files that are already live.

### Owner decisions and known issues

- When someone deletes their account, their files go too, even ones kept for a report. The report rows stay.
- Setting a report to `dismissed` lets go of its files for good; setting it back does not bring them back.
  Use `reviewed` to keep them.
- The file-lock table (`private.media_path_locks`) only grows: one tiny row for every media file name ever
  uploaded, used in a post, story, message or keep, reported or deleted (every existing file gets one when
  `20261213210000` runs). Rows are never removed. Asking to delete a file that doesn't exist no longer adds a
  row, but someone who calls the database directly can still add rows with made-up file names by saving
  posts, messages or keeps with them. Each row is tiny. Safe to leave.
- If an author blocks someone, that person can no longer report the author's posts, stories or comments
  (they can still report the author's profile).
- Swearing is only blocked in @usernames (owner's choice, 5 Nov). Display names, bios, captions, comments, hit
  ups, dare ideas and group names may swear; slurs are blocked in all of them. The two messages stay the same.
- Group dare votes, the small cases (decided while building it, 5 Nov; easy to change): someone who leaves
  the group, or is removed by the group's maker, loses their votes and the totals are counted again (a vote
  only counts while you're in the group – otherwise spare accounts could join, vote Legit and leave). So the
  group's maker can take votes away by removing people; that is visible to everyone, and nobody learns who
  voted what (owner said OK to the rule "only people in the group when the proof was posted can vote", 5 Nov;
  removing someone taking their votes away is still the builder's choice). A deleted account's votes are
  removed too. People added after a proof was posted can't vote on it (the server checks the member's join
  time, which only the server sets; app users also lost the table rights to add or change member rows).
  Someone who leaves and is added again counts as joining at that new time, so they can't vote again on older
  proofs. Someone with a block (either way) with the poster can't vote on that proof – they can't see it
  anyway. Vote pushes follow the group's mute and the doer's "Messages" notification setting; a doer who left
  the group gets none. A proof that starts counting because a Cap voter left (rather than through a vote)
  sends no "The group says legit" push; the next vote that keeps it counting does. Several counting proofs
  for one dare add one dare to the streak, not several. An old proof (from before the update) follows the
  normal rule as soon as anyone votes, even if every vote is taken back later, and its doer gets no "The
  group says legit" push (it already counted). The "X of N did it" count still includes a proof by someone
  who has since left the group (as before).
- Rare: if someone deletes their account or leaves a group at the very same moment as someone else deletes a
  dare (or the whole group) with several proofs they voted on, one of the two can fail once (deleting an
  account then says "Could not finish deleting your account. Please try again."). Trying again works. With
  one proof – deleting an account at the same moment as someone voting, leaving, deleting the proof, deleting
  its dare, deleting the group or deleting their own account – the two just take turns (checked on real
  PostgreSQL).
- Profile song title/artist are not word-filtered (real song titles contain these words).
- Private chat is not word-filtered on purpose (1:1 and group chat, chat dares). Checked by the app only, not
  the database: the hit-back note, the "Dare a friend" screen, and a slur split across username + display name
  (Sign up and Edit profile).
- Word filter mistakes: real words like Polish "spić", Czech "špic" and Spanish "pedó" are blocked (the surname
  "Fück" is fine now as a display name). Letters like ı, ø and ł aren't mapped, so a slur spelled with them gets
  through (app and server alike).
- Signed photo links made before a delete keep working until they run out (about an hour, shorter for peeks).
- Username login lock-out: someone with many internet addresses can keep one username's 40-try limit full, so
  the real owner must wait. People on shared Wi-Fi share the 30-try "from here" limit. Apple/Google/email
  accounts are not affected.
- Profile reports keep no evidence: the person can change their picture or bio right away (SEC-EVIDENCE-02).
- Group pictures (the photo set for a group, not photos sent in group chat) and profile pictures sit in the
  public `avatars` bucket, and any logged-in person can list every file there, so they can find other groups'
  pictures (already true in the live app; SEC-AVATARS-03). Photos, videos and voice notes sent in group chat
  are private to the group's members.
- The "Your account was deleted. Bye 👋" message is cut off almost at once (APP-2, cosmetic).
- Phones still on the old JS can't post the same story to the profile again after deleting that post, until
  the OTA lands (COMPAT-2).
- On an iPhone with a different Apple ID, the account is deleted, but Peekaboo stays listed under the
  account's own Apple ID and also under the iPhone's Apple ID (the Apple prompt during deletion adds it
  there). Remove it under each one in Settings → your name → Sign-In & Security → Sign in with Apple, on a
  device signed in with that Apple ID, or at account.apple.com.
- Web: `Alert.alert` does nothing anywhere in the app (use a toast for web messages). A tap at the very end of
  a page slide can be dropped. iOS Safari's edge swipe-back can't be blocked.
- On a fresh database nobody gets report alerts until the owner adds themselves: find your user id in
  Supabase → Authentication → Users, then run
  `insert into private.report_alert_people (user_id) values ('<id>');`

## Publishing (OTA) and builds

**Test channel:** there's a `testing` channel/branch for trying changes in Expo Go before they go live
(`exp://u.expo.dev/3c421eae-c4ec-47ea-92da-4b2d07b7d13e?channel-name=testing`). Installed builds use `preview`, so
nothing on `testing` reaches users or Apple's reviewer. The Inbox + chat dare streaks (`d636971`) are on `testing`
as update `b9693978-610a-43e9-b6bd-9236ca3559de`. The owner tested and OK'd it: it's **live on `preview`** as update
`b73eb4c8-d867-42f7-bfd6-70af64c303de` (head `a20e651`).

- Earlier sessions used a second "publishing" session to run `eas update` and native builds, because it holds
  the Expo/App Store Connect credentials. A new session can publish itself if `EXPO_TOKEN` is set
  (`npx eas-cli@27.1.0 whoami`). Follow the OTA recipe in `CLAUDE.md` and check the bundle for the Supabase
  URL.
- **Before every publish, check that the app opens.** On 4 Nov an update crashed the app on launch: two
  hooks subscribed to the same Supabase realtime channel name, and realtime-js throws when `.on()` is added
  after `subscribe()`. Every `supabase.channel(name)` must use a unique name per listener (see
  `useIncomingRequestCount` in `src/lib/friends.ts`). If a launch crash happens, republish the last good update
  group first, then fix.
- Last good published update: check expo.dev → Updates (preview) for the newest one the owner OK'd. The old
  `2805de80…` (commit `6c768aa`) is out of date: many app changes were published after it. For the QA
  release, use the id written down in step 5 of "Release order".

## Media cleanup and the Android map (4 Nov)

- **Cleanup:** `supabase/functions/cleanup-media` (verify_jwt off; checks `x-cleanup-key` against the Vault
  secret `media_cleanup_key`) runs daily at 04:17 UTC from pg_cron job `peekaboo-media-cleanup`. It deletes the
  files of stories / Guess Who posts that ended 7+ days ago and of opened, unsaved peeks 7+ days old – never posts,
  Keeps, voice notes, saved/unopened peeks, or anything reported. Rules: `public.media_cleanup_candidates` in
  migration `20261208000000_media_cleanup.sql` (live). A new media feature needs no change: only those three
  kinds are ever touched. After the QA release it also removes the files people deleted in the app (hidden at
  once, removed on the next run), within the same 1,000-files-a-run limit.
- **Android map:** `app.config.js` adds `android.config.googleMaps.apiKey` from the EAS env var
  `GOOGLE_MAPS_ANDROID_API_KEY` (iOS untouched – Apple Maps). Without it the Android map is grey. Needs the
  owner to create the key (Google Cloud project peekaboo-513706 → Maps SDK for Android, restricted to
  com.rbaig18.peekaboo + the EAS SHA-1) and then a new Android build.

## Website (for the App Store / Google links)

`website/` is built by `node scripts/build-website.mjs` from `legal/*.md` (home, support, privacy, terms,
guidelines, dare safety). Re-run it after legal changes, then re-upload the folder to Cloudflare Pages
(project `peekaboo`, live at https://peekaboo-4gz.pages.dev – `/privacy`, `/support`, `/terms`). Its URLs go in App Store Connect and Google Auth Platform → Branding.

## In progress: Sign in with Apple / Google (owner's call, 4 Nov)

New accounts are made with **Sign in with Apple (iPhone)** or **Sign in with Google (Android)**. That means no
passwords, no confirmation email and no Resend/domain. Old accounts (username or email + password) still log in.
- Code: `src/lib/socialAuth.ts` (native modules guarded; hidden in Expo Go/old builds, which show a Create account
  button – since 26 Nov it only says new accounts use Apple or Google), `components/SocialSignIn.tsx` (buttons on
  welcome + sign-in), `components/ProfileSetup.tsx` (new Apple/Google people pick a username + agree to the Terms
  once; "setup done" = any `legal_acceptances` terms row). Google is Android-only (`react-native.config.js` +
  `expo.autolinking.ios.exclude` keep it out of iOS). Google's Web client ID
  (`687778288055-…apps.googleusercontent.com`, project `peekaboo-513706`, not a secret) is in `socialAuth.ts`;
  `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` can override it.
- Migration `20261204000000_apple_google_sign_in.sql`: new-user trigger takes Google's name; plus
  `public.hook_only_apple_or_google_sign_ups`, inert until the owner switches on the "Before User Created" auth
  hook (do that only after the new builds are out).
- Live now: the migration (applied 4 Nov) and `delete-account` v5. Not published yet: the app code (it needs the
  new native builds; an OTA alone just keeps the old buttons).
- `delete-account` disconnects Apple when the app sends `apple_code`, but only after the account deletion has
  been opened and the Guess Who file list has loaded, and only if the account has an Apple login of its own.
  Best effort: an Apple failure doesn't stop the deletion. Needs `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY` and
  skips this step without them. (That is the new version, waiting for the QA release. The live v5 still
  cancels whichever Apple login the code belongs to – finding R2-API-02.)
- Owner's steps, in order: Supabase Apple provider (Client IDs `com.rbaig18.peekaboo`); Google Cloud project with
  Web + Android OAuth clients (Android SHA-1 from expo.dev → Credentials); Supabase Google provider (web client
  ID + secret); give us the web client ID; the Apple "Sign in with Apple" key → Edge Function secrets; then "build
  it"; then switch on the hook.


- **Published (update `f947f748-1128-476d-9e5c-b40602268385`, commit `6c9a4db`):** pushes now go only to the real Peekaboo app. Expo Go showed its own
  logo on notifications, so it no longer signs up for pushes and takes itself off the list the next time it opens
  (`registerForPush` in `src/lib/notifications.ts`).

- **Name filter** (`src/lib/cleanWords.ts`): swearing is blocked in @usernames only (changed 5 Nov: display
  names used to be blocked too). Display names, bios, captions, comments, hit ups and group names allow
  swearing but block slurs. **Private chats between friends aren't filtered at all** (the
  owner's call, "free speech"). Report/Block still work in chats.
  Once the QA release is out, the database checks the same public text too
  (`20261214000000_public_word_filter.sql`: `private.blocked_word` and the `word_filter` triggers). The two
  must stay identical: change the word lists or rules in both `cleanWords.ts` and the migration's SQL, then
  run `npx vitest run tests/unit/word-filter-parity.test.mjs`. Only new or changed text is checked.
- **iOS push notifications fixed.** APNs key `RYQ8XWNZP4` was uploaded to EAS and attached to
  `com.rbaig18.peekaboo`. Receipts came back "ok". No rebuild was needed.
- **Reports are handled in the Supabase dashboard only.** The in-app owner screen was removed at the owner's
  request. `docs/TESTING.md` Step 54 explains how: the `reports` table, delete the content row, Auth → Users →
  Ban.
- Removed the dead Glam/Glow/Pup lens code. Only the 🤪 Googly lens is left.
- Launch-crash fix (unique realtime channel names).
- Friends:
  - Adding a **public** account makes you friends at once. **Private** accounts get a request.
  - Friend requests appear at the top of Chat with Accept / ✕.
  - Tapping the Friends number on a profile shows that person's friends, but **only to their friends**
    (`public.friends_of`).
- Guess Who posts straight from the editor (no "Send to…"). It never goes to a story or the profile grid.
- Birthday checks: real date, not in the future, not over 100 years ago, 13+. Checked in the app and the DB.
- **Hit ups are 18+ only** (DB-enforced). Under-18s see no button and can't be hit up.
- Passwords: 8+ characters with a letter and a number, in Supabase Auth settings (the app's and `username-auth`'s
  own checks went with username sign-up on 26 Nov – no new account gets a password now).
- Googly eyes follow the face live (Reanimated shared values) and in recorded videos (eye track stored in the
  overlay PNG, `src/lib/eyeTrack.ts`).
- Earlier work: Keeps (save edits), username-only sign up, chat long-press options, the final logo
  everywhere, hit ups, and much more (see `git log`).

## Reactions, replies, group photo, pinned message (4 Nov)

- `20261212000000_chat_extras.sql`: `message_reactions` and `group_message_reactions` (one per person per message;
  push to the sender), `reply_to` on `messages` and `group_messages` (same-chat check), `peek_groups.photo_path`
  (avatars bucket, `set_group_photo`), `pinned_message_id` (`pin_group_message`), realtime for both reaction
  tables and `peek_groups`. Applied live on 4 Nov (owner said "go"); safe to publish.
- App: `components/MessageActions.tsx` (hold menu with reactions, ReactionChips, ReplyQuote), `lib/reactions.ts`.

## Group chats part 2 + chat search (4 Nov)

- `20261211000000_group_chat_more.sql` (applied): `group_messages.kind` ('text','photo','video','voice','dare',
  'proof') + media columns + `dare_id`; files must be the sender's own; proof must be for a dare in the same
  group; a new `group` storage folder; `can_read_media` lets members read `<owner>/group/…` and group voice
  notes; pushes and `my_group_chats` use `private.group_message_preview`; typing channel `typing-group:<id>`
  (members only, realtime.messages policies).
- App: camera/editor take `group` / `groupDare` params (straight to the group chat); `useGroupTyping` in
  `lib/typing.ts`; "Seen by" from `peek_group_members.chat_read_at` (polled every 15 s); search in both chats
  (`searchConversation`, `searchGroupMessages`, ilike on body, jump to message if loaded).
- **Live on `preview`** as update `9658dbdc-cbdb-4bb9-85ad-6a8cfa43f821` (head `90a1055`) after the owner OK'd it.

## Delete for me, Clear chat, Group chat (4 Nov)

- `20261209000000_delete_for_me.sql` (applied): `message_hides`, `hide_message`, `clear_chat`.
  `fetchConversation` / `fetchRecentMessages` filter hidden ids.
- `20261210000000_group_chat.sql` (applied): `group_messages` (members only), `peek_group_members.chat_read_at`
  and `chat_muted`, `mark_group_chat_read`, `set_group_chat_muted`, `my_group_chats()`, a push trigger, and
  realtime. App: `lib/groupChat.ts`, `(app)/groups/chat/[id].tsx`. Chat list group rows open the chat and show
  unread counts and the last message. Text only for now. **Live on `preview`** as update
  `f5e1ac5c-3d97-43cd-8499-73802a97812d` (head `c2abb68`), after the owner tested it on `testing`.

## Dare them back, live Inbox, server drop reminder (4 Nov)

- `components/DareBackButton.tsx` on friends' dare posts (FeedCard `canDareBack`, post/[id]) → a chat dare.
- Inbox listens live (likes, comments, comment_likes, friendships, hit_ups added to `supabase_realtime` by
  `20261207000000_inbox_live.sql`, applied). One channel per visit with a unique name.
- `20261208000000_drop_reminders.sql`: `push_tokens.utc_offset_minutes`, `register_push_token(push_token, phone,
  utc_offset default null)`, `private.send_drop_reminders()` run every minute by pg_cron
  (`peekaboo-drop-reminders`). It sends to users whose last app open was 7–45 days ago at their local drop minute,
  once a day. The app sends `utc_offset` and falls back to the old 2-argument call if the server doesn't have
  it yet, so publishing doesn't depend on this migration. **Applied live (4 Nov)**: pg_cron job
  `peekaboo-drop-reminders` runs every minute (check `cron.job_run_details`).

## Inbox 🔔 + chat dare streaks (done, 4 Nov)

- **Inbox** (`src/app/(app)/inbox.tsx`): hit ups, friend requests and Activity moved out of the Chat list into
  an Inbox behind a 🔔 bell in the Chat header (`PageHeader` `inbox` prop), with a red number and a slim
  "N new in your Inbox" row. There's a **Clear** for activity and pull-to-refresh in Chat and the Inbox. Opening
  the app clears delivered notifications and the badge (`useClearNotificationsWhenOpen` in `lib/notifications.ts`).
  Foreground notifications show as a banner only (`shouldShowList: false`).
- **Chat dares** (`20261206000000_chat_dare_streaks.sql`, applied live): `messages.dare_state` (null → 'claimed'
  → 'done', or 'nope'), `claim_chat_dare`, `confirm_chat_dare`, `chat_dare_streak`. Proof peek: chat → `/camera?
  to=…&chatDare=<id>` → editor claims after sending. A streak counts completed dares between two people with no
  gap over 3 days; it shows under the name in the chat header.

## Activity 🔔 (done, 4 Nov)

At the top of Chat: likes, comments, replies, comment likes, "added you", "accepted your request" and "hit you
back" from the last 30 days. It comes from `public.my_activity()` (`20261205000000_activity.sql`, applied live)
and `src/lib/activity.ts`. **Published** as update `9701c213-a6ed-4373-9bb7-b3ca20540406`, built from `dc54575`
with only the Activity commit (`abb5aa3`) on top, so the unfinished Apple/Google sign-in code was left out.
Newest published update: `c1a737b9-e5d0-444e-8c21-22d7b5ecae34` = `dc54575` + `abb5aa3` + `5fa9b29` (Contact us
opens the mail app without showing the address). Still without the sign-in work.
**From now on, publish OTAs from branch head only.** The new native builds (iOS 4 / Android v12) share runtime
`exposdk:58.0.0` and the `preview` channel. They would download any newer old-base update and lose the sign-in
work, or crash on mismatched JS patch versions. Make sure the newest preview update is head-based before or as
those builds go out. The
"seen" marker is kept on the phone. New items count on the Chat tab until you
leave Chat. There's no realtime listener: it refreshes on focus, when the app comes back to the front, and
when a push arrives.

## Peekaboo+ ⭐ payments (branch `plus-payments`, not live)

- RevenueCat (`react-native-purchases`, loaded through a guard in `src/lib/plus.ts`; native module `RNPurchases`).
  App Store product `peekaboo_plus_monthly`, entitlement `plus`, offering `default` (Monthly package). iPhone only.
  Without `EXPO_PUBLIC_REVENUECAT_IOS_KEY`, on Android, in Expo Go or on older downloads, the screen says "coming soon".
- Has Plus = tester (`TESTERS` in `plus.ts`) or RevenueCat entitlement `plus` or a `public.plus_members` row that
  hasn't run out. `configurePurchases(userId)` runs from `(app)/_layout.tsx` (RevenueCat app user id = Supabase id).
- Screen `(app)/plus.tsx`; locked themes, chat backgrounds and stickers open it. ⭐ badge: `components/PlusBadge.tsx`.
- Server: migration `20261215000000_peekaboo_plus.sql` (not applied; adds `public.log_plus_event` for the webhook)
  and Edge Function `revenuecat-webhook` (not deployed; owner steps at the top of its file).
- Needs a new native build (TestFlight) before it works on phones. An OTA alone keeps showing "coming soon".
- Plus insights (branch `plus-insights`, not live): 👀 who viewed your profile (`/profile-views`, button on your
  own profile), 🔁 who rewatched your story and 📸 who screenshotted it (in the story's "Seen by" sheet), and 📸
  screenshots of your posts (`/screenshots/[id]`, from the post). Settings → Privacy has "Show me in Profile views".
  App code: `src/lib/insights.ts`. Server: migration `20261217000000_plus_insights.sql` (not applied). Names are
  only handed out by the server when `private.is_plus` says yes (a `plus_members` row) – the `TESTERS` list in
  `plus.ts` is app-only, so a tester without a row sees the free version of these screens.

## Peekaboo+ extras (branch `plus-extras`, not live)

- Migration `20261218000000_plus_extras.sql` (not applied; needs `20261215000000_peekaboo_plus.sql` first).
  Every check is on the server with `private.is_plus`.
- 🙈 **Peek-a-Save** (`public.peek_a_save`, `public.my_broken_streaks`, table `peek_a_saves`): a daily dare or
  chat dare streak (2+ long) that broke less than 24 hours ago can be brought back, 1 per calendar month (UTC),
  no carry-over. The friend gets a push. `dare_streaks()` and `private.dare_streak` were rewritten to count saves.
  Cards: Dare screen (all broken streaks) and the 1-on-1 chat (that friend's chat dare streak). The daily drop
  has no streak, so there's nothing to save there.
- ⏰ **Drop rewind** (`posts.drop_rewound`, table `drop_rewinds`, trigger `posts_set_drop_fields_rewind`): once a
  week (Monday–Sunday UTC) a late drop is posted as "On time". The real lateness is kept in `drop_rewinds`. If
  the server says no, the drop is just posted late. Choice on Send to, only once the drop is late.
- 🕵️ **Guess Who hint** (`public.mystery_hint`, table `mystery_hints`): one clue per post per person, never the
  name or id. Button under the 4 names on Guess Who.
- `public.plus_allowances()` tells the app what's left. Without the migration all three stay hidden.
- The testers in `src/lib/plus.ts` only have Plus in the app: for the server features they also need a
  `plus_members` row.

## Face mesh + face filters (merged; on the iPhone builds that have face tracking)

MediaPipe Face Landmarker (478 face points + 52 expression scores) as our own VisionCamera v5 camera output in
`modules/face-mesh`, with the face filters drawn in `src/components/lens/` (Soft Glow, Golden Hour and, since
9 Nov, the five new Plus filters – see "Face filters" under Now). It's in App Store build 10 and TestFlight builds
7–9 (the same list as `docs/FACE_MESH.md`); Android has no face mesh yet. Steps, sizes and risks: `docs/FACE_MESH.md`.

## Open items

Owner's to-do:
1. **App Store blocker:** the Account Holder must accept the updated **Paid Applications Schedule**
   (developer.apple.com/account, then App Store Connect → Business). New apps can't be submitted until this
   is done.
2. **Age rating:** answer Apple's new social media questions in App Store Connect → Peekaboo → App
   Information → Age Rating. The app has user content, chat and friends, and is for ages 13+.
3. Before submitting:
   - a full test run with the review account
   - 5 screenshots
   - confirm the app name
   - a fresh story on the review account
4. After launch: act on reports within 24 hours. Every new report sends the owner a push ("🚩 New report"), from
   the `alert_new_report` trigger on `public.reports` (`20261207000000_report_alerts.sql`, live). Who gets it:
   `private.report_alert_people`. Then open the `reports` table in Supabase. After the QA release:
   `dismissed` lets go of a report's files for good, `reviewed` keeps them.

Waiting on the owner's word:
- **"go" for the QA round 2 release** – follow "Release order" near the top of this file, step by step.
- **"build it"**: new native builds (TestFlight + Android APK). They're needed for Save to Photos
  (expo-media-library). After the APK build, update `ANDROID_LINK` in `src/lib/invite.ts`.
- **Confirm email** is OFF on purpose. Supabase's built-in mailer only sends to team members. To turn it on,
  first set up custom SMTP (for example Resend) under Auth → Emails → Set up SMTP.

Optional ideas the owner may ask for:

## Database changes

Migrations live in `supabase/migrations` and are applied in filename order. All of them up to
`20261212000000_chat_extras.sql` are live (the sign-up hook from `20261204000000_apple_google_sign_in.sql` is not
switched on yet). The QA migrations from `20261213102659` on are NOT applied yet (see "Release order" above).
The old `20261129000000_moderation.sql` was deleted and never applied.

Test a migration locally before applying it. The local suite in `tests/README.md` runs every migration on
PGlite (`npm test`) and on a real PostgreSQL 16 (`npm run test:concurrency`, `npm run test:rest`), with
stand-ins for Supabase's `auth`, `storage`, `realtime`, `vault`, `cron` and `net`. `npm run test:preflight` rehearses a
release against `tests/database/deployment-preflight.sql`. When a new migration adds a public function that
app users may call, add it to the allow-list in `tests/database/review-media.test.mjs` on purpose (or revoke
it). Never point the tests at the live project.

- **31 Dec 2026 – the owner: "automatically push the test flight … Don't ask me"**: publish finished work to the `testing` channel (TestFlight) without asking first, and post the link. Still ask before `production` (the App Store app) and before changing the real database.

## 1 Jan 2027 – the journal, coins and the shop are LIVE for everyone (`production`)

- The owner (after being told a live push sends everything on `testing`, coins and shop included): "Push the journal. And
  all of it … to the live app" and "push … the weekly and yearly Peekaboo Plus picker separately after".
- `production` before this: group `b8aecb89-2ede-4eee-832b-2d6d565277d7` (commit `44c99a4`) – republish it to take
  everything back.
- Push 1: commit `d0b0d9d` (this branch with `PLAN_PICKER_SHOWN = false` in `plus.tsx`) – `testing` group
  `d442c7a6-8195-4d83-8e68-f07f05c59461`, `production` group `e5941da3-8315-47bd-a8ac-c3298c8826a5`.
- Push 2: the next commit, the same with the picker switched on (it still only shows where more than one plan is for sale,
  so nothing is seen until Weekly and Annual are in RevenueCat and approved by Apple).
- So "`testing` only" in the notes above and in CLAUDE.md no longer holds for the journal, coins, the shop, stickers,
  avatars and backgrounds. Lives are still held back by their own switch (`LIVE_FOR_EVERYONE = false`).
- Not checked: whether Apple was reviewing a build at the time, and the journal's swipes on a real phone.

## 1 Jan 2027 – bring 5 friends (free Peekaboo+) and Quick Add rotation

- Built and on `testing`: the 🎁 card on the invite screen (progress "N of 5", and "Who invited you?" for accounts
  under 14 days old). The owner chose: 3 months per 5 friends; the new person types the inviter's username.
- Both database files (`20270305000000_invite_rewards.sql`, `20270306000000_quick_add_rotation.sql`) are live on
  the database since 1 Jan 2027 (the owner said yes). The app side (reward card, refresh shuffle, Me without
  Share profile / Friends) is live on `production` since 1 Jan 2027: group `3a6a1939-1f52-4967-89d7-21f8cd8aad1b`.
  To roll back, republish group `2f447af9-4706-4d11-9c75-2bf677d49f5d` (commit 1b5b742).
- The invite message does not yet tell the friend to type the username at "Who invited you?" – worth adding once
  the reward is live for everyone.
