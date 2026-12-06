# Peekaboo – Apple App Store checklist

Everything Apple asks for before Peekaboo (with the **Peekaboo+** subscription) can go on the App Store, and where each item stands. Updated **6 November 2026** for Apple's late-2026 rules, **20 November 2026** for lives 🔴 (app version 1.2.0), **22 November 2026** for the public chat 📸 (photos, then messages and stickers), and **27 November 2026** for Down now 🟢, Pull ups 📍, Plans 📋 and group chat polls 📊. Updated again **29 November 2026** for See who's online (the green dot). The same day also for Friends' birthdays 🎂. And **30 November 2026**: friends see how long ago you were on (like "Active 3h ago") for up to 2 days. And **1 December 2026**: peek streaks ⚡ (the days on which two friends sent each other a peek; no new kind of data for Apple's privacy answers), and a date of birth typed wrong can now be corrected in Settings (each change is recorded). And **2 December 2026**: People you may know 👯 (friends of your friends, only in your own age group; it uses the friends list we already have – no new kind of data for Apple's privacy answers), and one reminder push a day for friend requests that have waited more than a day (the app also asks for notifications after you send something now, not on the first launch). And **3 December 2026**: the **public chat was closed** and taken out of the app (the server refuses it for older app versions too; what was posted is shown to nobody). And **6 December 2026**: **social links** – people can add their Snapchat, Instagram and TikTok usernames to their profile, shown to their friends only (**this changes one App Privacy answer: Contact Info → Other User Contact Info is now Yes**). Google Play differences are at the end.

Legal operator everywhere: **2865113 Ontario Inc. (Ontario, Canada)**, rbaig18@z2automation.net.
Public pages: https://peekaboo-4gz.pages.dev (`/terms`, `/privacy`, `/support`, `/guidelines`, `/dare-safety`). They are built from this folder with `node scripts/build-website.mjs` – **upload the `website/` folder again after every change here** (Cloudflare → Workers & Pages → peekaboo → Create deployment).

## A. What must be in the app (App Store Review Guidelines)

| Apple rule | What it means | Peekaboo status |
| --- | --- | --- |
| **1.2 User-generated content** | A way to filter objectionable content, report it, block abusive users, published contact info, and acting on reports within 24 hours. | ✅ Report, with reasons (spam, bullying, nudity, dangerous dare, self-harm, something else): the ⋯ menu on posts, stories, opened peeks, profiles, Guess Who posts, dare ideas and hit ups; press and hold on comments and on chat and group messages. ✅ Block on profiles (⋯ → Block), on a chat in the Chat list (press and hold) and on hit ups (⋯), and offered after a report (not after reporting a Guess Who post, whose poster stays secret, or a dare idea), plus a Blocked accounts list. ✅ Word filter on public text (app + server). ✅ Every new report pushes "🚩 New report" to the owner. ✅ Contact us, Terms, Privacy, Guidelines and Dare Safety Rules in Settings → Legal & safety. **Public chat 📸 – closed on 3 Dec 2026 and taken out of the app.** What follows describes it as it was (18+ by the saved birthday; photos, messages and stickers): **Report photo** on every photo (⋯, or press and hold) and **Report message** on every message and sticker (press and hold), with Block offered after; 3 different people reporting a photo or message **hides** it from everyone except the person who posted it; people can **delete** their own; blocked people never see each other's photos or messages; slow mode (photos: one every 30 seconds, 40 a day; messages and stickers: one every 5 seconds, 300 a day); messages are checked by the server too – up to 300 characters, no slurs, and an automatic check that blocks **links** (also written out, like "site dot com") and phone numbers, also in the name and username people post with; reporting the same thing twice doesn't count (or push) twice. There is **no automatic photo scanner yet**, so reports are the only check. **Owner duty:** check reports daily, public chat reports included (section H). |
| **1.4.3 / 1.4.5 Physical harm, dares** | Don't urge people into challenges that could hurt them, or into alcohol or drugs. | ✅ Dares are social, not physical (`docs/DARES.md`). ✅ Dare Safety Rules must be accepted before the first dare (no alcohol or drugs, nobody gets hurt). ✅ Community dare ideas: word check, hidden after 3 reports, and an idea only becomes everyone's daily dare after you approve it (`approved_at`, in `supabase/migrations/20261220000000_launch_safety.sql` – the steps are at the top of that file). **That migration must be live before you submit.** ✅ "Dangerous dare 🚑" and "Self-harm" report reasons. |
| **2.1 Completeness** | No placeholders or crashes; the reviewer can reach every feature, including the subscription. | Demo account `review@peekaboo.invalid` (password only in App Store Connect). It must have content (posts, a story on submit day, a group, a chat) and **no Peekaboo+**, so the reviewer sees the real paywall. ✅ The editor's "Coming soon" buttons are gone. |
| **2.5.4 Background modes** | Only declare background modes the app really uses. | ✅ `app.json` no longer declares background audio (`expo-audio` with `enableBackgroundPlayback: false`). It only counts in a new native build, so the store build must be made after this change. ✅ Lives (1.2.0) add **no background modes**: the LiveKit plugin adds none, and a live pauses the camera and microphone when the app goes to the background (it ends after about 90 seconds away). Check the built 1.2 `Info.plist` has no `UIBackgroundModes`. |
| **1.2 / 2.5.14 Lives 🔴 (1.2.0)** | Live video from users needs the same report/block tools, and people must know when they're being recorded or broadcast. | ✅ Friends only (checked by the server on every join), up to 60 minutes, no recording. ✅ Before the first live (or the first time on someone's live) the **Live rules** card must be accepted (saved like the Terms, as `live_rules`); the Go live sheet says "Only your friends can watch", who gets a notification, and that friends could screen-record. ✅ Report and Block for the host and the co-host in the live's ⋯ menu, on live comments (press and hold), and on the end, removed and waiting cards (reports taken for 24 hours after a live). ✅ The host can remove (and block) viewers and delete comments; comments use the word filter and the dare-safety checks. ✅ Owner tools: end any live, stop someone going live, switch lives off (Table Editor steps at the top of `supabase/migrations/20261226000000_livestreams.sql`). |
| **3.1.1 In-App Purchase** | Digital extras must be sold with Apple's In-App Purchase. | ✅ Peekaboo+ uses Apple In-App Purchase through RevenueCat. No other way to pay. |
| **3.1.2 Subscriptions** | The buy screen shows the name, length, what you get, the full renewal price, how to cancel, Restore purchases, and links to the Terms of Use and Privacy Policy. The App Store description must also link both. | ✅ Peekaboo+ screen (`src/app/(app)/plus.tsx`): real store price on the button, "renews automatically every month… cancel at least 24 hours before", Restore purchases, Terms of Use and Privacy Policy links, Manage subscription for members. ✅ Terms section 9 has the full subscription terms. ✅ The App Store description already has a Peekaboo+ paragraph with the Terms and Privacy links. |
| **4.8 Sign in with Apple** | Apps that offer another social login must also offer Sign in with Apple. | ✅ On iPhone the only social login is Sign in with Apple (Google is Android-only). `usesAppleSignIn: true`. |
| **5.1.1(i) / 5.1.2 Privacy policy** | A privacy policy link in the app and in App Store Connect, matching what the app does (including every SDK). | ✅ Privacy Policy (3 Dec 2026) says the **public chat** was closed on 3 Dec 2026 (it used to cover: 18+, who sees the photos and messages and what is shown with them, how long they stay, the words kept with a report, the 90-day private copy of public chat reports and the 24-hour slow-mode note) and invites that share only your username, and names **LiveKit** (live video and sound; nothing recorded) and says how long live records, comments and reported-live snapshots are kept, and Down now 🟢 (friends only – not older one-tap adds of under-18s – for 1 hour, and not on the map in ghost mode), and Pull ups 📍 (only the friends you invite see the note, place and time; other guests' names only if they're friends too; deleted about an hour after they end; a reported one's note, place and time are kept with the report), and Plans 📋 (every friend sees them – also people who added a public account in one tap; other people's names only if they're friends too; gone when the time has passed or after 24 hours; a reported plan's words are kept with the report), and group chat polls 📊 (only the people in that group chat see them; votes are anonymous totals – each person sees only their own vote; kept like other group chat messages), and See who's online (friends only, only while both have "Show when I'm online" on; friends see "Online now", or how long ago you were on – like "Active 3h ago" – for up to 2 days; we keep only the last time you had the app open, for 2 days; turning it off deletes it), and Friends' birthdays 🎂 (never shown unless you turn on "Let friends know when it's my birthday"; then friends only see 🎂 next to your name on the day – never the year, your age or the date on other days). It also covers RevenueCat, purchase data, Peekaboo+ insights, the ⭐ badge, the on-device face filters and the simple face expressions they react to (Google ML Kit / MediaPipe; never stored or sent) and ML Kit's random code for each install, and says our providers protect data at least as well as the policy does. Upload the new `website/` before you publish App Privacy. |
| **5.1.1(ii) Permission texts** | Each permission text must say every use. | ✅ `app.json` (the same words in all three places: expo-camera, expo-image-picker and expo-audio): camera – "Peekaboo uses your camera to take photos and videos for your friends, for face filters like googly eyes, and to go live with your friends."; microphone – "Peekaboo uses your microphone to record sound for your videos, to send voice notes, and so your friends can hear you when you go live." They only count in a new native build (1.2.0). ⚠️ **Location (30 Nov, World map):** `app.json` now says "Peekaboo shows your spot (or only your rough area) to your friends on the friend map while location sharing is on, and adds your area to a check-in when you make one." – it only counts from the **next native build**. Until then phones show the old words ("…only when you turn location sharing on"), which don't mention check-ins: the check-in camera therefore says what the location is for itself ("Add your spot · uses your location once, for this check-in") before the phone asks. Ship the next build before making a point of check-ins in the store listing. ✅ **5.1.1(iv)** The friend map's intro pages come before the phone's location pop-up: "Not now" is only on the explainer pages; the one card right before the pop-up has a single button that says **Continue** (`components/map/LocationIntro.tsx`, `tests/frontend/world-map.test.cjs`). Location is only read while the app is open – no background location, no "Always" permission. |
| **5.1.1(v) Account deletion** | Delete account in the app. If the person has a subscription, tell them billing continues through Apple and how to cancel. | ✅ Settings → Delete account. ✅ For Peekaboo+ members the confirm step says Apple keeps billing until they cancel, with a Manage subscription button. Deleting also disconnects Sign in with Apple **only if** the `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY` secrets are set in Supabase (Edge Functions → Secrets). The Privacy Policy promises the disconnect, so check that both are there. |
| **Kids / age** | Not a kids app; minimum age 13. | ✅ "I'm 13 or older" at sign-up; hit ups 18+ only (checked by the server). ✅ Adding someone under 18 (or with no saved birthday) always sends a friend request they must accept, even if their account is public (same migration as 1.4.5, must be live before you submit). Don't pick the Kids category or "Made for Kids". |
| **Export compliance** | Declare encryption. | ✅ `usesNonExemptEncryption: false` in `app.json` (standard HTTPS only; live video uses WebRTC's standard transport encryption, DTLS-SRTP). **Re-confirm the export-compliance answer for 1.2** in App Store Connect. |
| **EULA (Terms of Use)** | Apple's standard EULA applies unless you add your own. Subscription apps must link the Terms of Use in the app and in the App Store listing. | Keep **Apple's standard EULA** (App Information → License Agreement: leave it as it is). ✅ The App Store description links Apple's standard EULA (https://www.apple.com/legal/internet-services/itunes/dev/stdeula/), our Terms and our Privacy Policy (section D). ✅ In the app, "Terms of Use" on the Peekaboo+ screen opens our Terms, and section 15 of our Terms has Apple's minimum terms. |

## B. App Privacy (App Store Connect → App Privacy)

Start with **"Yes, we collect data from this app"**. Unless a row says otherwise: **Linked to the user = Yes**, **Used for tracking = No** (no ads, no data brokers, no ad SDKs, so no App Tracking Transparency prompt), purpose **App Functionality**. Answers must include what the SDKs inside the app collect (RevenueCat, Google ML Kit, Expo).

| Apple category → data type | Collect? | What it is |
| --- | --- | --- |
| Contact Info → **Name** | Yes | Display name; the name Apple shares at sign-in |
| Contact Info → **Email Address** | Yes | Apple ID email or Hide-My-Email address; older accounts' email |
| Contact Info → Phone / Physical address | No | – |
| Contact Info → **Other User Contact Info** | Yes (from 6 Dec 2026) | Snapchat, Instagram and TikTok usernames, only if the person adds them; linked to the user; used for App Functionality; not used for tracking |
| Health & Fitness, Sensitive Info, Contacts, Browsing History | No | – |
| Financial Info | No | Apple handles payment; we never see card details |
| Location → **Precise Location** | Yes | Friend map, only while sharing is on (adults who share their exact spot); the spot of a check-in an adult makes at a named place while sharing their exact spot |
| Location → **Coarse Location** | **Yes (new, 30 Nov – World map)** | "Only my rough area" (the server saves the middle of a ~2 km square, never the exact spot; always for under-18s), check-ins made with "Just the area", and the city names of your own check-ins ("My map"). Purpose: App Functionality. Linked to the user. Not used for tracking |
| User Content → **Emails or Text Messages** | Yes | Chat and group chat messages |
| User Content → **Photos or Videos** | Yes | Posts, stories, peeks, drops, Guess Who, Keeps, profile and group pictures, **check-in photos** (30 Nov) |
| User Content → **Audio Data** | Yes | Voice notes and the sound in videos |
| User Content → **Customer Support** | Yes | Emails people send us |
| User Content → **Other User Content** | Yes | Captions, comments, bios, profile song, dare ideas, votes, reactions, hit-up notes, **live comments** (1.2), **Down now status** (free to hang out, 27 Nov), **Pull up invites** (note, place, time and answers, 27 Nov), **Plans** (words, time and who's in, 27 Nov), **Group chat polls** (question, options and votes, 27 Nov) |
| User Content → Gameplay Content | No | – |
| Search History | No | Searches are run, not stored; song searches go straight to Apple |
| Identifiers → **User ID** | Yes | Supabase account id (also the RevenueCat app user id) |
| Identifiers → **Device ID** | Yes | Two things: (1) the push-notification token we keep for each phone, saved with the account (App Functionality); (2) Google ML Kit's random code for this install (googly-eyes lens), which Google uses for App Functionality and Analytics and doesn't link to the person (from Google's ML Kit data-disclosure page, see Diagnostics). Apple asks "linked to the user?" only once for each data type, so answer: purposes **App Functionality** and **Analytics**, **Linked: Yes** (because of the push token – "No" would be wrong for it), **Tracking: No**. No advertising ID. |
| Purchases → **Purchase History** | Yes | Peekaboo+ status and renewals through RevenueCat. Purposes: **App Functionality** and **Analytics** (RevenueCat's subscription charts) |
| Usage Data → **Product Interaction** | Yes | Story views and rewatches, who peeked a drop, profile visits, screenshots of stories and posts (Peekaboo+ insights), last app open (drop reminders; also shown to friends as the **See who's online** green dot, 29 Nov, and as "Active 3h ago" for up to 2 days, 30 Nov), **watching lives** (who watched which live and when, hearts – 1.2) |
| Usage Data → Advertising Data / Other Usage Data | No | – |
| Diagnostics → **Performance Data** and **Other Diagnostic Data** | Yes | Google ML Kit (googly-eyes lens) sends Google technical data (device and app details, error codes, how fast it ran). **Linked: No. Purpose: Analytics. Tracking: No.** These answers don't come from our own code: they come from Google's ML Kit data-disclosure page (developers.google.com/ml-kit/ios-data-disclosure). That page couldn't be opened from the developer session, so open it once before you publish, and if it says something different, follow the page. **From 1.2 (lives):** LiveKit keeps connection-quality stats for each Peekaboo user ID, so **Performance Data** is probably **Linked: Yes** (purpose App Functionality) – Apple asks once per data type, so answer Linked: Yes for Performance Data from 1.2 on |
| Diagnostics → Crash Data | No | No crash-reporting SDK |
| Other Data → **Other Data Types** | Yes | Birthday (hit ups 18+ check; and, only if you turn on "Let friends know when it's my birthday", a 🎂 your friends see on the day – never the date or your age, 29 Nov), the "13 or older" confirmation, Terms acceptances, blocks and reports |

Privacy Policy URL: `https://peekaboo-4gz.pages.dev/privacy`. Then **Publish**. (App Privacy was filled in once before; edit it to add **Purchases → Purchase History**, **Product Interaction**, **Diagnostics**, and the **Analytics** purpose on **Device ID**.)

## C. Age rating (App Store Connect → App Information → Age Ratings)

Apple's new questionnaire is required for new apps (an Unrated app can't be published).

| Question | Answer | Why |
| --- | --- | --- |
| Parental Controls | No | No parent tools in the app |
| Age Assurance | No | Only "I'm 13 or older" and a typed birthday; no ID check and no Declared Age Range API |
| Unrestricted Web Access | No | No in-app browser |
| User-Generated Content | **Yes** | Photos, videos, stories, comments |
| Messaging and Chat | **Yes** | 1:1 and group chat, voice notes, hit ups |
| Social Media | **Yes** (the plain "Yes") | Home shows public posts with likes and comments. Don't pick "Yes, but disabled for users under 13" – that needs the Declared Age Range API |
| Advertising | No | No ads |
| Profanity or Crude Humor | Infrequent / Mild | People can swear in captions, comments and chat (slurs are blocked in public text) |
| Mature or Suggestive Themes | Infrequent / Mild | Some cheeky dares, and user content |
| Contests | Infrequent | Dare streaks, community dare votes, Legit/Cap votes |
| Horror/Fear, Alcohol/Tobacco/Drugs, Medical, Health or Wellness, Sexual Content or Nudity, Graphic Sexual Content, Cartoon/Realistic/Graphic Violence, Guns or Weapons, Simulated Gambling | None | Banned by the Guidelines and Dare Safety Rules |
| Gambling, Loot Boxes | No | – |
| Made for Kids | No | Peekaboo is 13+ |

**Lives (1.2.0):** re-check this questionnaire before submitting 1.2 – lives are live video between friends (friends only, no strangers, no discovery). They don't change any answer above (User-Generated Content, Messaging and Social Media are already Yes), but if Apple adds a live-streaming question, answer Yes.

**Expected result: 13+** (Social Media sets 13+ as the minimum), which matches the Terms. Australia shows 16+ and Brazil A16 for apps with social media. No override needed.

## D. App Store Connect listing

- **Name:** Peekaboo: Dare Your Friends (set). **Subtitle:** Photos, peeks & daily drops.
- **Category:** Social Networking (secondary: Photo & Video).
- **Support URL:** https://peekaboo-4gz.pages.dev/support · **Marketing URL:** https://peekaboo-4gz.pages.dev/ · **Privacy Policy URL:** https://peekaboo-4gz.pages.dev/privacy
- **Copyright:** 2026 2865113 Ontario Inc.
- **Description:** already has the Peekaboo+ paragraph (monthly, auto-renews, price shown before you buy, charged to the Apple Account, cancel at least 24 hours before renewal in Settings → your name → Subscriptions) plus links to Apple's standard EULA, our Terms (https://peekaboo-4gz.pages.dev/terms) and Privacy Policy.
- **Screenshots** (JPG or PNG, **no transparency**, up to 10 per size, iPhone only because `supportsTablet` is false):
  - **1206 × 2622** (iPhone with Dynamic Island, medium display) – **required**.
  - **1320 × 2868** (large display) – upload it too. Without it, Apple asks for the older 6.5" large set instead.
  - Pad, don't stretch, if your phone's shape differs. Screenshots that show Peekaboo+ extras (themes, moving chat backgrounds, the Peekaboo+ face filters – Peekaboo Eyes, Brain Buffering, Crybaby, Aura Overload, Heart Eyes – the ⭐ badge; googly eyes, Soft Glow and Golden Hour are free) must say they're part of Peekaboo+, or use the free look. If the subscription's description in App Store Connect lists the filters, keep it in step with the app.
  - 6 screenshots are uploaded; check they are in both sizes.
- **Content Rights:** "Yes, it contains third-party content" (iTunes song previews and user uploads) and confirm you have the rights.
- **Pricing:** the app itself is **Free**.
- **Release option:** "Manually release this version" for the first launch.
- **App Review Information:** sign-in required = Yes, the demo account, your contact name, phone and email, and notes that explain: how to log in ("Have a username and password? Log in", not Sign in with Apple), where Peekaboo+ is (Settings → ⭐ Peekaboo+, or a locked theme) and that it uses the sandbox, that the reviewer will see an updated Terms screen once (tap Agree), dares and the safety rules (community dare ideas only run after we approve them), hit ups (18+), location only while sharing is on, the face filters work on the phone only, and how Report and Block work.

### Version 1.2.0 (lives 🔴)

- **What's New:** "Go live with your friends 🔴".
- **App Privacy:** add **live comments** (Other User Content), **watching lives** (Product Interaction) and Performance Data **Linked: Yes** (section B), then Publish.
- **Export compliance:** re-confirm. **Age rating:** re-check (section C).
- **Review accounts:** a second account (`review2@peekaboo.invalid`, username `peekaboo_review2`), both with an adult birthday, friends with each other, both on the live testers list with `no_limits` – added by their account id on the owner's copy page, never by username (a stranger could take a username first). Steps in the build plan. Password only in App Store Connect.
- **Review notes (draft):** "Lives are friends-only: there is no discovery, no strangers and no recording. A live lasts at most 60 minutes. To try it, use two devices. On device A, sign in with email and password as review@peekaboo.invalid (peekaboo_review), open the Camera (allow the camera if asked), swipe the round bubbles to 🔴 and tap the shutter. The first time, the Live rules show: read them and tap **I agree**. Then tap **Go live 🔴** and allow the microphone (and the camera, if it wasn't allowed yet). On device B, sign in as review2@peekaboo.invalid (peekaboo_review2): a pink LIVE circle shows at the front of Home, and a notification arrives. On B, comment and tap ❤️. On A, tap 👀 to see who's watching, then **Bring on** to invite B onto a split screen (on B, tap **Join live**, allow the camera and microphone, then read the Live rules and tap **I agree**); either can leave the stage. Last, on B use ⋯ to Report or Block – please do this last, because **blocking ends the friendship** and B can't watch A again afterwards. A screen recording of all of this is attached."
- **Screen recording:** record both phones following the notes, and attach it in App Store Connect.
- Upload the new `website/` (Privacy Policy and Community Guidelines) **before** submitting 1.2.

## E. The Peekaboo+ subscription (App Store Connect → Monetization → Subscriptions)

- ✅ Group `Peekaboo+` (id 22547761) and product **`peekaboo_plus_monthly`** (1 month, US$6.99 / CA$9.99). The product ID must match RevenueCat and `src/lib/plus.ts`.
- ✅ RevenueCat: project, app, In-App Purchase key, entitlement `plus`, offering `default`.
- **Localization:** display name `Peekaboo+ Monthly` (2–30 characters, no emoji); description **45 characters or fewer**, e.g. `Profile views, themes, stickers and more` (40).
- **Review Information:** an **App Review screenshot** of the Peekaboo+ screen with the real price, taken on a TestFlight build while logged in to an account **without** Plus (still missing). You can replace it later, but not remove it.
- **Review notes:** "Open Settings (profile → gear) → ⭐ Peekaboo+, or tap a locked theme. The demo account has no Plus, so you can buy with a Sandbox account."
- **Purchase options:** App Store only (turn multiseat off). Family Sharing off (it can't be turned off again). No free trial or intro offer in 1.0.
- **Availability:** must match the app's countries (see F).
- **Server notifications:** App Store Server Notifications V2 URL from RevenueCat (production and sandbox). The RevenueCat webhook to Supabase (`revenuecat-webhook`, secret `REVENUECAT_WEBHOOK_AUTH`) is set but **untested**: make one sandbox purchase and check that a `plus_members` row appears.

## F. Business and compliance (owner only, on the website)

- **Paid Apps Agreement** (Business → Agreements) – Account Holder only. Until it says **Active**, the app gets no price and the reviewer can't buy. Then **Tax Forms** (W-8BEN-E for a Canadian company, plus the GST/HST number) and **Bank Account** in the company's name.
- **Small Business Program** (15% instead of 30%) – optional, Account Holder only; the whole team (the brother's apps too) counts toward the US$1M cap.
- **EU Digital Services Act (DSA)** – a required field. Selling a subscription makes 2865113 Ontario Inc. a **trader**, and Apple then shows the company's D-U-N-S address, phone and email on the product page in the 27 EU countries. Choose one:
  - declare **trader** and accept that the address is shown in the EU, or
  - leave **all 27 EU countries out** of the app's and the subscription's availability for now (then you're not trading in the EU).
  - Never declare "not a trader" while selling Peekaboo+ in the EU.
- **Australia and Brazil** have their own under-16 / child-safety rules for social apps. Leaving them out of 1.0 (with the EU decision) is the safe choice until a lawyer has looked.
- **Digital Goods and Services questionnaire** (if it shows): "Yes, customers can consume digital goods" → "uses Apple In-App Purchase exclusively". The EU answer is locked for 12 months.
- **Texas SB 2420** (age assurance and parent consent for under-18s since June 2026): not an App Review blocker, but ask a lawyer. It may later need Apple's Declared Age Range API (a native build).

## G. Submitting ("Add for Review")

The first subscription must go to Apple **together with the app**, in the same submission:

1. On the **iOS 1.0** version page, choose the store build (made with the EAS `production` profile).
2. On the subscription page (`Peekaboo+ Monthly`) → **Add for Review** → create a draft submission and include the **subscription group** and the **iOS 1.0 version**.
3. On the version page → **Add for Review** → add it to the same draft.
4. **Draft Submissions** (bottom right, or App Review in the sidebar) → check every item → **Submit for Review**.

Everything in the submission must be accepted before any of it is approved. After approval the status is "Pending Developer Release" → **Release This Version**.

## H. Operator's ongoing duties (these matter as much as the documents)

- Check reports at least daily and act within 24 hours (remove content, warn or ban). Keep a simple log of what you did.
- Answer emails to the contact address within a few days; privacy requests within 30 days.
- **Billing questions:** we can't refund – send people to reportaproblem.apple.com. If someone asks, delete their Peekaboo+ purchase log (`private.plus_events`) and their customer record in RevenueCat (the Privacy Policy promises this).
- Report any confirmed child-safety material to the authorities (in Canada: Cybertip.ca / local police) and keep the evidence.
- If a data breach happens, note what happened and tell affected users and the Privacy Commissioner as required.
- Review the dare list whenever you add dares.
- **Lives 🔴:** a "🚩 New report" about a live or a live comment comes like any other. The evidence is in `reports` (`content_type` `live` or `live_comment`) and the private snapshot (`private.live_snapshots`); ending a live, stopping someone going live and switching lives off are Table Editor steps at the top of `supabase/migrations/20261226000000_livestreams.sql`. Report any child-safety concern the same day.
- **Public chat 📸 – closed on 3 Dec 2026:** nobody can post or report there any more, so no new reports come in. For reports from before: A "🚩 New report" with `content_type` `public_photo` is a public chat photo (`content_id` is its id in `public_photos`). To remove it: Table Editor → `public_photos` → delete that row (or tick `hidden`). `public_message` is a public chat message or sticker: its words are in the report's `details` (kept even if the sender deleted it); to remove it: Table Editor → `public_messages` → delete that row (or tick `hidden`). If the report is gone (the person it was about deleted their account), the private copy is still there for 90 days: Table Editor → schema `private` → `public_chat_report_copies`, the row with the report's id (`report_id`, the same as in the push). To ban the person: Authentication → Users → **Ban user**. Report any child-safety concern the same day.
- **Reading a report's words** (`details`): the app never sends words of its own with a report. Words that start with "Written by the reporter:" were typed by the person reporting (only a made-up request can do that, on any kind of report) and prove nothing. A copy that starts "Plan <id>:" or "Pull up <id>:" without it was written by the server – what that plan or pull up really said, kept even after it's gone.
- **Community dare ideas:** every few days, look at ideas with 3 or more 🔥 and approve only safe ones (steps at the top of `supabase/migrations/20261220000000_launch_safety.sql`). With nothing approved, the built-in dares run.
- Keep the Privacy Policy and the App Privacy answers accurate when the app changes (new data, new providers or SDKs). After any change in `legal/`: run `node scripts/sync-legal.mjs` and `node scripts/build-website.mjs`, upload `website/`, and bump `TERMS_VERSION` (Terms) or `DARE_RULES_VERSION` (Dare Safety Rules) in `src/lib/legal.ts` if people must agree again. A small wording fix that doesn't change what people agree to needs no bump.

## I. Google Play differences

- Peekaboo+ can't be bought on Android yet (iPhone only). If it's added, Google Play Billing is required and the Terms and Privacy Policy need a Google Play section.
- Needs the same Privacy Policy URL, a **Data safety** form (same answers as section B), the IARC age rating questionnaire, and the "Account deletion" URL/in-app path.
- Google requires a **Target audience and content** declaration (not for children) and may ask for a **UGC policy** statement – the Community Guidelines cover it.
- Android background location is not used; the location permission needs the same justification text as iOS.
- **Lives on Android** stay off until an APK with LiveKit passes the phone checks. Before any Google Play upload: LiveKit's Android library declares a screen-sharing foreground service (`mediaProjection`), so either fill in Play's foreground-service declaration or remove the service with a small config plugin.
