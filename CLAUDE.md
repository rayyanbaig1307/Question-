# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Peekaboo: a camera-first social app for close friends (stories, disappearing "peeks", chat, daily dare, daily drop, Guess Who, hit ups, friend map). Expo SDK 58 + expo-router + TypeScript on the client, Supabase (Postgres + RLS + Storage + three Edge Functions) as the whole back end. The owner is non-technical: user-facing copy and code comments are written in plain, simple English – keep that style.

## Start here

Read `docs/HANDOFF.md` first. It covers the current status, open items, the owner's preferences (plain words,
post links after every publish, never ask for keys in chat) and the launch-crash lesson. Work on branch
`claude/mobile-social-app-expo-h090jm`.

## Commands

```sh
npm install
npx expo start               # dev server (Expo Go); add --clear after changing .env
npm run typecheck            # tsc --noEmit
npm run lint                 # expo lint (eslint-config-expo)
npx expo install --check     # native package versions must match the SDK – see "Native builds"
node scripts/sync-legal.mjs  # after editing anything in legal/ (regenerates src/lib/legalDocs.ts)
node scripts/build-website.mjs  # also after legal/ changes (regenerates the public website/ folder)
```

Run `npm test`, typecheck and lint for the local regression suite. See `tests/README.md` for real HTTP/JWT, concurrent PostgreSQL and browser tests, their setup and their limits. `docs/TESTING.md` remains the manual phone checklist. Automated tests use invented users and local services only; do not point them at a real project.

`.env` (gitignored, see `.env.example`) holds `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Without them `src/lib/supabase.ts` points at a dummy host and the root layout shows the `SetupNeeded` screen instead of crashing.

## Architecture

- **Routing** (`src/app`): `_layout.tsx` wraps everything in gesture/theme/`OverlayProvider` (toasts, sheets) and `AuthProvider`, then switches between the logged-out screens (`welcome`, `sign-in`, `sign-up`, `legal/`) and the `(app)` group. `(app)/_layout.tsx` shows `ProfileSetup` first for new Apple/Google accounts, gates on terms acceptance (`TermsGate`) and schedules local drop notifications.
- **Sign up / log in**: new accounts use Sign in with Apple (iOS) or Google (Android) via `lib/socialAuth.ts` + `supabase.auth.signInWithIdToken`. Old accounts log in with username or email + password (`sign-in.tsx`). `sign-up.tsx` has no form any more (only shown where Apple/Google sign-in isn't available: Expo Go, old builds): it says new accounts are made with the Apple or Google button and links to Log in.
- **Home** (`(app)/index.tsx`): a `PagerView` with Chat ← Camera → Home. The camera page (`components/home/CameraPage.tsx`) has a `ModeDial` of mode bubbles (googly lens, dare, Guess Who) above the shutter; the shutter ring colour follows the mode. `CameraPage` is reused for chat cameras (`sendTo`) and for dare/drop/forfeit/guess cameras via props.
- **Getting people started** (2 Dec 2026, retention): Home's top shows, in order and only when they apply, `home/FriendRequestsBanner` (requests waiting), `home/FirstDareCard` (a friend but no dare sent yet – `lib/firstDare.ts`) and `home/FriendSuggestionsCard` (fewer than 3 friends). `(app)/index.tsx` opens `add-friends.tsx` once for a new account, after the birthday question. People you may know come from `public.friend_suggestions` (own age group only – `lib/friendSuggestions.ts`). Notifications are never asked for at start-up: `components/NotificationAsk.tsx` asks after a send (`lib/moments.ts`, `lib/notificationAsk.ts`); only `askSystemForNotifications` may show the phone's popup.
- **Capture flow**: camera → `editor.tsx` (filters, text, stickers; flattened with `react-native-view-shot`) → `share.tsx` ("Send to…": story / profile / friends / dare / drop / guess). Mode context travels as route params (`to`, `dare`, `drop`, `guess`, `forfeit`). From a chat camera (`to` only) the editor sends the peek directly and skips `share`.
- **Who sees a post** (6 Dec 2026): `posts.audience` / `stories.audience` is `'everyone'`, `'close_friends'` or `'list:<id>'` (specific people – `public.audience_people`). Every server rule about seeing a post or story asks `private.in_audience(poster, audience)`; never check the audience in the app. The picker is `components/AudiencePicker.tsx`, the label `components/AudienceTag.tsx`, the logic `lib/audience.ts` + `lib/audienceList.ts`.
- **Data layer** (`src/lib`): one module per feature (`posts.ts`, `stories.ts`, `chat.ts`, `friends.ts`, `hitups.ts`, `dares.ts`, `drop.ts`, …) that calls Supabase directly; screens call these, not `supabase` itself. `lib/types.ts` holds the shared row types; `lib/errors.ts` turns errors into friendly text.
- **Database** (`supabase/migrations`): the source of truth for tables, RLS policies, storage buckets and SQL functions; applied in filename order. Privacy is enforced by RLS, not the client. When joining tables with several FKs between them, use explicit PostgREST FK hints (an ambiguous embed returns HTTP 300 / PGRST201). Edge Functions (excluded from tsc/eslint): `supabase/functions/delete-account`, `supabase/functions/cleanup-media` (daily pg_cron cleanup of expired story/Guess Who/opened-peek files), and `supabase/functions/username-auth` (log in by username – older username-only accounts have a stand-in `@noemail.peekaboo.invalid` email; rate-limited via `username_auth_log`. Making accounts there is switched off since 26 Nov 2026: `{action:'signup'}` gets 410 and the Apple/Google message).
- **Logic duplicated client/server – keep in sync**:
  - Daily drop time: `dropMinute()` in `src/lib/drop.ts` must match `private.drop_minute` in the drop migration. Everyone gets the same local clock time (10:00–22:00) and a 2‑minute window. Drop alerts are *local* scheduled notifications (`lib/notifications.ts`), not server push.
  - Drop unlock ("give a peek to get a peek") is **switched off since 3 Dec 2026**: nobody has to post to see drops, and Group Peek groups don't wait for everyone. App: `DROPS_NEED_A_POST = false` in `src/lib/drop.ts` (`dropLock` always says open). Server: `20270120000000_drops_open_without_posting.sql` (`private.drop_open_for` = yes, `private.group_holds_drop` = no). The old rule is still in the code behind the switch: `nextDropAt()`/`dropDayOpen()` in `src/lib/drop.ts` match `private.next_drop_at`/`private.drop_open_for` in `20261228000000_drop_unlock.sql` (`tests/unit/drop-unlock-parity.test.mjs` compares them with both switched back on). To bring it back: set the switch to true AND run `20261228000000_drop_unlock.sql` again.
  - Daily dare: `dareFor(day)` in `src/lib/dares.ts` picks from `DARES` by day number; the dare rolls over at `NEW_DARE_HOUR_UTC`. Community overrides come from the `daily_dares` table. `docs/DARES.md` lists the dares; regenerate it when `DARES` changes.
- **Optional native modules**: some features need native code that Expo Go or older APKs lack (video, audio, video thumbnails, Skia drawing, the vision-camera/nitro face lens). They are loaded through guards – `requireOptionalNativeModule` / `TurboModuleRegistry.get` in `components/VideoClipSafe.tsx`, `lib/voice.ts`, `lib/copyText.ts` (one-tap Copy: expo-clipboard, else React Native's built-in `Clipboard` via `TurboModuleRegistry.get`, which is in every build; the share sheet only if neither), `lib/media.ts`, `lib/faceLens.ts`, `lib/keeps.ts` (expo-media-library), `lib/socialAuth.ts` (Apple/Google sign-in), `components/globe/GlobeViewSafe.tsx` (the drawn 3D globe 🌍 on the friend map – Skia; never import `GlobeView.tsx` or `globePaint.ts` anywhere else), `lib/frameAccess.ts` (the camera's own pixels for the 4 stretchy face filters: `FRAME_ACCESS_AVAILABLE` checks Nitro for `WorkletQueueFactory`; never import `react-native-vision-camera-worklets` anywhere – its top level throws on older builds – and `useFrameOutput` (also `useDepthOutput`/`useAsyncRunner`) lives only in `components/lens/warp/FrameFeed.tsx`, which is `require`d only when `FRAME_ACCESS_AVAILABLE`; give the camera's `zoom`/`exposure` plain numbers only, never a SharedValue, which loads that package too – `tests/unit/frame-guard.test.mjs` checks all of this) – with a fallback UI. Follow this pattern for any new native dependency, and import the `*Safe` wrappers, not the real modules.
- **Brand**: the owner's logo pictures live in `assets/brand/` (icon + wordmark on the pink→purple gradient). `python3 scripts/make-brand-assets.py` (Pillow + numpy) lifts the eyes/wordmark off the gradient and writes every `assets/images/*` file: iOS icon, Android adaptive layers (foreground scaled into the safe circle, gradient background, white monochrome), splash (rounded tile + wordmark), favicon, notification icon, `wordmark-white/navy.png` and `logo-eyes.png`. In the app use `components/Wordmark.tsx` (Home header, welcome) – never retype the name as a logo. A new icon needs native builds (APK + TestFlight), not just an OTA.
- **Theme**: `src/theme.ts` (colors, `space`, `radius`, `font`); light/dark follows the user's choice or the phone.
- **Legal**: `legal/*.md` are the canonical Terms / Privacy / Guidelines / Dare Safety Rules. The app shows the copy in `src/lib/legalDocs.ts` (generated by `scripts/sync-legal.mjs`). Bump `TERMS_VERSION` / `DARE_RULES_VERSION` in `src/lib/legal.ts` when users must re-accept.

## Shipping

- **OTA (JS-only changes)** – EAS Update, branch/channel `preview`, runtime `exposdk:58.0.0` (`runtimeVersion.policy: sdkVersion`). Always load `.env` and clear the cache, otherwise the bundle can ship without the Supabase values:
  ```sh
  set -a && . ./.env && set +a
  npx eas-cli@27.1.0 update --branch preview --message "…" --platform all --non-interactive --environment preview --clear-cache
  ```
  Then verify: `strings dist/_expo/static/js/*/*.hbc` (also `strings -el`) must contain the project URL, not `setup-needed.supabase.co`. Pin `eas-cli@27.1.0` (27.2.0 fails to install).
  The App Store build (build 10+, profile `production`) listens on channel **`production`**: publish store fixes with `--branch production --environment production` (same checks), only from a commit already tried on `testing`, and never while Apple is reviewing. Owner TestFlight builds 7–9 use `testing`; older installs use `preview`.
- **Native builds** – needed for new native modules, app.json native config, icons/splash. Profiles in `eas.json`: `preview` (internal Android APK; the APK URL is hard-coded in `src/lib/invite.ts`), `testflight` (iOS store build on the preview channel, `ascAppId` set), `production`. EAS project `@rbaig18s-team/peekaboo`. Keep every Expo package at the version `npx expo install --check` expects: iOS uses prebuilt frameworks, and a mismatch (e.g. `expo-video` vs `expo-modules-jsi`) builds fine but crashes at launch with a dyld "symbol missing". `react-native-vision-camera` and `react-native-vision-camera-worklets` are pinned to the exact same version (5.2.4, no `^`): `npx expo install --check` doesn't know them, so check them by hand (`git diff package-lock.json`) and change both together, only with a new native build.
- **iOS / TestFlight** – App Store Connect API key credentials live in the EAS `production` environment (`EXPO_ASC_*`, `EXPO_APPLE_TEAM_ID`). The Apple team is shared with other apps of the same organisation: never revoke or reuse their certificates, keys or profiles. `docs/TESTFLIGHT.md` has the owner-facing steps.
