# How to test each feature on your phone

The automated local-only suite and commands are in [tests/README.md](../tests/README.md).
Use a dedicated test project for this manual checklist. The automated suite never
needs a real Supabase URL, account or key. Its results do not replace phone checks:
camera, microphone, gestures, native playback, push and real Apple/Google login
still need a test build on a device. New accounts are made only with **Continue with Apple** (iPhone) or
**Continue with Google** (Android) – Step 56 – and those buttons are only in a real build (TestFlight or the APK).
Expo Go and older builds have no sign-up form any more (since 26 Nov 2026): there you can only log in to an
account that has a password (Step 2).

Before anything: do the one-time setup in the [README](../README.md), then run `npx expo start`
and scan the QR code with your phone (iPhone: Camera app, Android: Expo Go).

**Tip:** to test things between two people (friends, chat…), you need a second account. Make it one of these ways:
- On a real build (TestFlight or the APK): **Continue with Apple** with a second Apple ID, or **Continue with
  Google** with a second Google account (Step 56).
- On your test project: Supabase → **Authentication → Users → Add user → Create new user**. Type a made-up email
  like `test1@example.com` and a password, tick **Auto Confirm User**, then log in with them in the app
  (**I already have an account**). Do this on a test project where the "Before User Created" sign-up guard is
  switched off (see `docs/HANDOFF.md`), or it may say no. The account starts with a name like `@user3f9a1c` –
  change it in Edit profile – and shows the **Our Terms** page once (Step 40 item 1).

Accounts made with Apple or Google have no password, so they can't log in in Expo Go – use a real build for them.
You can log out and log in as the other person, or use a second phone.

**Something looks stuck?** Shake your phone → tap **Reload**.

---

## Step 1 – Project setup

1. Open the app. You should **not** see the "Almost ready! 🔌" screen.
   - If you do, your `.env` file is missing or wrong. Fix it, then run `npx expo start --clear`.
2. In Supabase, open **Table Editor** – you should see tables like `profiles`, `posts`, `stories`, `messages`.

## Step 2 – Sign up / log in

1. You land on the **Welcome** screen with the bouncing eyes 👀.
2. New accounts are made only with **Continue with Apple** (iPhone) or **Continue with Google** (Android) in the
   newest download – see Step 56.
   - In Expo Go and older downloads, **Create account** shows "New accounts use Apple or Google" and an
     **I already have an account** button – there's no form any more (since 26 Nov 2026). That button opens Log in.
3. Log in with an account that has a password (see the **Tip** at the top for making a test one), or make an
   account with Apple/Google on a real build → the app opens (you're logged in).
4. **Close the app completely and open it again** → you're still logged in.
5. Log out: tap your round picture (top-left) → ⚙️ gear (top-right) → **Log out** → back to Welcome.
6. Tap **I already have an account**:
   - Wrong password → "That email or password doesn't look right."
   - Right password → you're back in.
7. In Supabase → **Table Editor → profiles**, you'll see a row for each account.

## Step 3 – Profiles

Open your profile by tapping **your round picture in the top-left corner of the camera**.

1. Open your profile. You see your picture (a colorful letter for now), name, @username, **0 Posts · 0 Friends**,
   and "No posts yet 📸".
2. Tap **Edit profile**:
   - Tap **Change photo** → pick a picture → crop it into a square → it shows up right away.
   - Change your name and write a bio (watch the counter go up to 160).
   - Change your username to one that's taken (e.g. another account you made) → **Save** → "Taken!".
   - Change it to something free → **Save** → "Profile saved ✨" and the profile shows the new info.
3. Close and reopen the app → your new picture, name and bio are still there.
4. Pull down on your profile to refresh.
5. Tap the ⚙️ **gear** (top right) → **Settings**:
   - Flip **Private account** on → "Your account is private 🔒". Your profile now shows a **🔒 Private** badge.
   - **Blocked accounts** → "Nobody blocked" (until you block someone in step 5).
   - **Log out** asks first, then logs you out.
6. In Supabase → **Storage → avatars**, you'll see your picture in a folder named after your user id.

The photo grid, full-screen photo viewer, and deleting a post are tested in step 4 (once you can post).
**Report** and **Block** live in the **•••** menu on other people's profiles – try those
in step 5 (friends search).

## Step 4 – Camera + posting

1. Open the app → it goes **straight to the camera**. The first time, tap **Allow camera**.
   - Said no by accident? Tap **Open Settings** and turn the camera on for Expo Go.
2. **Swipe right** (or tap **Chat** at the bottom-left) → the Chat page. **Swipe left** twice (or tap **Stories**)
   → the Stories page. The 📷 button on those pages brings you back to the camera.
3. On the camera: tap 🔄 to flip to the selfie camera, ⚡ to turn the flash on (it turns yellow).
4. Tap the **big white circle** → your photo opens in the editor.
   - **Aa / T button** → type something → pick a color → the **Aa** circle switches between plain text and a
     colored bubble → **Done**. Tap the text later to change it.
   - **😊 button** → pick an emoji or a word sticker (LOL, OMG…).
   - **Drag** things with one finger. **Pinch** with two fingers to make them bigger/smaller, and **twist** to turn them.
   - Drag something to the **red trash can** at the bottom to remove it. ↩️ removes the last thing you added.
   - **✕** (top-left) asks before throwing the photo away.
5. Tap **Send to** → choose:
   - **My Story** (on by default) – friends can see it for 24 hours.
   - **Post to my profile** – type a caption if you want.
   - Tap **Send** → "Added to your story! ✨" and you're back on the camera.
6. Swipe to **Stories** → **My Story** shows your photo in a colorful ring with "1 photo · 23h left".
7. Take another photo, this time pick only **Post to my profile** with a caption → open your profile (top-left
   picture) → the photo is in your grid and the **Posts** count went up.
8. Tap the photo in the grid → it opens **full screen** with your caption at the bottom. Tap **•••** →
   **Delete post** → it disappears from your grid.
9. Tap the **🖼️ gallery button** (left of the shutter) → pick a photo from your phone → decorate and send it.
10. Check Supabase: **Table Editor → stories** and **posts** have your rows; **Storage → media** has the photos
    (in folders named after your user id).

**Good to know:** stories are hidden after 24 hours automatically. Friends' stories and the feed are
tested in steps 7 and 8.

## Step 5 – Friends

You need **two accounts** for this. Easiest: two phones. Or on one phone: log out and log in as the other
person when the steps say so (Settings → Log out).

1. As **Person A**: on the camera, tap the **👤+ button** (next to your picture, top-left) → **Friends**.
   - It says "Find your friends".
2. Type part of Person B's username → they show up. Tap **Add**. What happens depends on B's account and on B's
   age (from the birthday B saved in Settings → **Birthday**). A saved birthday can't be changed, so use one test
   account for each case below (made-up birthdays are fine):
   - B's account is **public** (the normal setting) **and B is 18 or over** → "You and @personB are friends! 🎉"
     straight away. No request. B gets a notification "You have a new friend 🎉 · personA added you as a friend".
   - B is **under 18**, or **hasn't saved a birthday** → "Friend request sent 💌", even if B's account is public.
     The button changes to **Requested**, B appears under **Waiting for them**, and nothing changes until B
     accepts. (This keeps strangers from becoming friends with a 13-year-old in one tap.)
   - B's account is **private** (Settings → Private account) → a friend request too, whatever B's age.
3. (Only if it was a request) As **Person B**: the **Chat** tab has a red number, and a **Friend requests 💌** box sits at
   the top of Chat with A's row and **Accept** / **✕**. (The 👤+ button on the camera shows a red 1 too.)
4. (Only if it was a request) Tap **Accept** → "You and @personA are friends! 🎉". Both of you now see each other under
   **My friends**, and the **Friends** count on your profiles went up.
   **Someone's friends:** on a **friend's** profile, tap the **Friends** number → their friends list, each with an
   **Add** button. On anyone you're not friends with, the number can't be tapped – add them first.
5. Tap Person A's row → their profile. You see a **Friends** button and a **👯 Friends** badge.
6. **Private accounts:** make Person B private (Settings). Log in as someone who is **not** B's friend and open
   B's profile → "🔒 This account is private". Friends of B can still see B's photos.
7. **Unfriend:** on a friend's profile tap **Friends** → **Unfriend**. Tap **Add friend** again to re-send.
8. **Cancel a request:** tap **Requested** → **Cancel request**.
9. **Report & block** (from step 3): on someone's profile tap **•••** (top-right):
   - **Report** → pick a reason → "Thanks for telling us 💛" → choose **Not now**.
     In Supabase → **Table Editor → reports**, you'll see the report.
   - **Block** → confirm. You go back, and they're removed from your friends.
     Logged in as the blocked person: searching for you finds nothing, and your profile is gone for them.
   - Undo it in **Settings → Blocked accounts → Unblock**.

## Step 6 – Chat + peeks

You need **two accounts that are friends** (step 5). Two phones make this much more fun, because messages
pop up live.

**Chat list**
1. **Swipe right** from the camera (or tap **Chat**). Your friends are listed, newest chats first.
   - No friends yet? It says so and offers a **Find friends** button.

**Messages**
2. As **Person A**: tap Person B → type "hi 👋" → tap the blue **↑** button. Your message shows on the right in purple,
   with "now · Delivered".
3. As **Person B**: the **Chat** button on the camera has a **red 1**. In the chat list, Person A shows
   **New Chat** in blue. Open it → the message is there (on the left).
4. Back on Person A's phone, under your message it now says **Opened** – without refreshing.
5. Write back and forth – new messages appear on the other phone within a second or two.
6. **Unsend:** press and hold your own message → **Unsend**. It disappears for both of you.
7. **Report:** press and hold the other person's message → **Report message** → pick a reason.

**Peeks** (photos that disappear once opened)
8. As **Person A**, in the chat with B, tap the pink **📷** button → take a photo (add stickers if you like)
   → **Send to** → Person B is already ticked (My Story is off) → **Send** → "Peek sent to 1 friend! 💌" and you're
   back in the chat, which shows "You sent a peek".
9. You can also send from the main camera: take a photo → **Send to** → tick one or more friends under
   **💌 Send as a peek** (you can tick My Story too).
10. As **Person B**: the chat list shows **New Peek** in pink. Open the chat → tap the pink
    **"New peek · tap to view"**. It opens full screen with a bar that runs down for **10 seconds**, then closes.
    Tap anywhere to close it sooner.
11. Tap the same peek again → it now says **Peek opened** and can't be opened again. 💨
    Person A sees **Opened** under it.
12. **No signal?** If the peek can't load, it says "Couldn't load the peek" and does **not** count as opened –
    try again later.
13. **Report a peek:** Person A sends B a new peek. B opens it and taps **⋯** (top right, next to **Save**):
    - While the menu is open, the peek is covered ("Peek hidden while the menu is open 🙈") and the timer bar
      stops. A video peek pauses under the cover.
    - **Cancel** → the peek is back and the bar carries on from where it stopped (a video plays on from the same
      spot, not from the start). Opened the menu right at the end? You get 1 extra second, but only once per
      peek: opening the menu again near the end gives no more time, so it can't be kept on screen this way.
    - **Report peek** → the peek is covered ("Peek hidden while you report it 🚩") and the timer stops → pick a
      reason → "Thanks for telling us 💛" → **Not now** or **Block**. Tap anywhere to close the peek.
    - Your own peek (open one you saved in the chat) has no ⋯ button.

**Safety checks**
14. Unfriend Person B (their profile → **Friends** → **Unfriend**). The chat screen now says
    "You need to be friends to chat." and the message box is gone.
15. In Supabase → **Storage → media**, opened peeks get deleted the next time the sender opens that chat.

## Step 7 – Stories

You need **two accounts that are friends** (step 5).

1. As **Person A**: take 2–3 photos and send each to **My Story**.
2. Swipe to **Stories** (left from the camera). **My Story** shows "3 photos · 23h left" with your latest photo.
   The small **＋** adds another photo.
3. Tap **My Story** → your story plays full screen:
   - Bars at the top fill up, one per photo, **5 seconds** each.
   - **Tap the right side** → next photo. **Tap the left side** → previous photo.
   - **Press and hold** → pauses. Let go → carries on.
   - At the bottom it says **"0 seen"**.
4. As **Person B**: on the Stories page, Person A appears under **Friends** with a **colorful ring**. Tap it → watch.
   When it ends, it closes (or moves on to the next friend with new stories).
5. Back on the Stories page, Person A's ring is now **grey** (seen).
6. As **Person A**: open **My Story** → it now says **"1 seen"**. Tap it → Person B is in the list.
7. **Delete a photo:** in your own story tap **•••** → **Delete this photo**.
8. **Report:** in a friend's story tap **•••** → **Report story**.
9. **Privacy check:** someone who is **not** your friend never sees your story ring.
10. Stories disappear by themselves **24 hours** after posting.

## Step 8 – Feed (likes + comments)

1. Post a couple of photos to your profile (camera → **Send to** → **Post to my profile**). Ask a friend to do the same.
2. Swipe to the **Stories** page and scroll down past the stories → the **Feed** shows posts from you and your
   friends, newest first. Pull down to refresh; keep scrolling to load older posts.
3. **Double-tap a photo** → a big pink ❤️ pops up and the post is liked. Tap the ❤️ under it to unlike/like.
   Under every post the number of likes sits next to the ❤️ and the number of comments next to the 💬 – **0 too**
   (since 28 Nov: the same as the full-screen photo; the old "N likes" and "View all N comments" lines are gone).
4. Tap the 💬 → **Comments**. Write one and tap the pink **↑**. Go back – the number next to the 💬 went up.
   On a weak signal (or Airplane mode, then back on), close the comments while your comment still says
   "Sending…": once it's in, the number on Home goes up by itself.
5. Press and hold a comment:
   - your own comment → **Delete comment**
   - someone else's → **Report comment** (and if it's on *your* post you can delete it too)
6. Tap **•••** on a post → **Open full screen** (likes and comments work there too). On your own post you can
   **Delete post**; on a friend's you can **Report post**.
7. **Privacy check:** someone who isn't your friend never sees your posts in their feed. (They *can* see them on your
   profile if your account is public – make it private in Settings to stop that.)

## Step 9 – Friend map + hide me

You need **two accounts that are friends**, ideally on two phones.

1. On the camera, tap the **🗺️ map button** (top-right). The Friend Map opens.
   - At the bottom it says **"🙈 You're hidden – Nobody can see where you are."** That's the default.
2. Tap **Show me to my friends** → your phone asks for location permission → allow it.
   - You appear on the map as your picture with a **pink** ring, labelled **"You"**.
   - The card now says **"👀 Friends can see you"**.
3. On your **friend's phone**, open the map → you show up with a **purple** ring, your name and "now".
   Tap your picture → it opens your profile.
4. Your spot updates whenever you open the app (and every few minutes while it's open).
5. Tap **Hide me** → "🙈 You're hidden on the map". On your friend's phone you disappear from the
   map **within a second or two**.
6. You can also flip **Hide me on the map** in **Settings** (profile → ⚙️).
7. **Privacy checks:**
   - Someone who is **not** your friend never sees you, even with sharing on.
   - If you unfriend or block someone, you vanish from their map.
   - In Supabase → **Table Editor → locations**, your row is deleted the moment you hide.

## Step 10 – Polish (fixes + feeling alive)

1. **Settings gear:** it no longer floats over every screen. Open your profile (your picture, top-left on the
   camera) → the pink/purple **⚙️** is at the top right. It only shows on *your* profile; on a friend's profile
   you see **•••** instead.
2. **Back buttons:** Edit profile, Friends, Settings, Chat, Comments and Send to all have a round **‹** button at
   the top left. Nothing is cut off.
3. **Square grid:** on your profile every photo is a perfect square, 3 per row, no black bars.
   Pick a wide photo from your camera roll on the camera screen → instead of black bars you'll see a blurry copy of
   the photo filling the gaps.
4. **Change photo:** profile → **Edit profile** → tap your picture. Choose **📸 Take a photo** or
   **🖼️ Choose from camera roll** (or **Remove photo**). Crop it, tap **Save**. The new picture shows straight away
   on your profile, the camera screen (top-left) and the top of the Chat page.
5. **Fun empty screens:** a new account with no friends sees "It's quiet in here… too quiet 👀" on Chat,
   "Crickets…" on the feed, and a lonely-grid message on the profile – each with big buttons. The emoji bobs.
6. **Invite friends:** tap **Invite friends** (Friends screen, Settings, the dashed **＋ Invite** circle in the
   stories row, or an empty screen). Your phone's share sheet opens with a message – send it by text, WhatsApp, etc.
   It's your username and the App Store link (since 22 Nov – see Step 66).
7. **Animations:** buttons squish and bounce when tapped; the shutter squishes, the screen flashes white and the
   phone buzzes when you take a photo; swiping between Chat, Camera and Stories gently shrinks and dims the page
   you're leaving.
8. **Vibrations:** taking a photo (strong tap), sending (happy double-buzz), liking a post (tap + the heart pops).
9. **Double-tap to flip:** on the camera, double-tap anywhere on the picture → it switches between the front
   (selfie) and back camera, with a little tap you can feel. Double-tap again to switch back.

## Step 11 – Daily Dare 🎯

1. Open the app on the camera: today's dare **pops down** in a pink banner (only if you haven't done it yet).
   It slides away by itself after about 6 seconds, or swipe it **up** to hide it. It won't pop up again that day.
   Tap it (or the round **🎯** button next to the add-friend button – it has a pink dot until you've done the dare).
2. The **Daily Dare** screen shows the dare, a live **"New dare in …"** countdown, and everyone's dare photos.
   (A new dare starts every day at 10:00 UTC = 6am New York.)
3. Tap **Do the dare 📸** → take a photo → decorate it → **Send to**. **🎯 Today's dare** is already ticked
   (add a caption if you like) → **Send**. You see "Dare done! 🎯🔥" and land back on the Dare screen with your photo
   in the grid.
4. The banner no longer pops up, and the **🎯** button on the camera shows a ✅.
5. Your dare photo also shows on your profile grid with a little 🎯, and in the feed with a pink
   **"🎯 Dare …"** tag. Tap the tag → the Dare screen.
6. You can also tick **🎯 Today's dare** on the Send screen after taking a normal photo.
7. **Privacy check:** dare photos from private accounts only show for their friends.

## Step 12 – Discover 🔥 (the endless scroll)

1. At the bottom of the home screen there's now a **tab bar**: 💬 Chat · 📷 Camera · ✨ Stories · 🔥 Discover.
   Tap a tab to jump there, or keep swiping left/right like before. Unread chats show a red number on 💬.
2. Tap **🔥 Discover**. You see one photo filling the whole screen. **Swipe up** for the next one, and the next…
3. Each photo shows who posted it (tap their name → their profile, where you can add them), the caption and any
   🎯 dare. On the right: **❤️ like**, **💬 comments**, **✈️ share**, **••• more** (report or block).
4. **Double-tap** a photo → big pink heart + buzz = liked.
5. Pull down on the first photo to refresh. At the very end: "You've seen it all! 🌱".
6. **Who shows up:** your own posts (marked **· You**, with **Delete post** in •••), posts from **public** accounts
   and from **your friends** – never private accounts you aren't friends with, never anyone you blocked (or who
   blocked you).
7. **Privacy check:** turn on **Private account** (Settings) → your posts disappear from strangers' Discover.
8. Block someone from **•••** → their posts vanish from your Discover straight away.

## Step 13 – Replay, save and "typing…" in chat

You need **two accounts that are friends** (two phones is easiest).

1. **Replay:** send a peek. Your friend opens it (10 seconds). In their chat it now says **🔁 Tap to replay** –
   they tap it and see it once more. After that it says **Peek opened** for good. On your side the status under
   your latest message says **Replayed 🔁**. (The replay is available for 24 hours after opening.)
2. **Save in chat:** press and hold a peek in the chat → **Save in chat 📌** (the phone buzzes). It turns purple with
   a 📌 and says **Saved peek · tap to view** – for **both** of you – and can be opened any time, with no timer.
   You can also tap **Save** at the top right while watching a peek.
3. **Unsave:** press and hold the saved peek → **Unsave**. It goes back to disappearing.
4. **Typing:** start typing a message. On your friend's phone, three bouncing dots appear at the bottom of the chat
   and **typing…** shows under your name at the top. They disappear when you stop typing for a few seconds, clear the
   box, or send the message.
5. **Privacy checks:** only the two people in a chat can save its peeks or see each other typing – never anyone else.

## Step 14 – Screenshot alerts 📸

Two friends, two phones.

1. In a chat, take a screenshot (iPhone: side button + volume up). Your friend's chat shows
   **"📸 Ayaan took a screenshot of the chat!"**, and on the Chat page their row says **Took a screenshot! 📸**.
2. Open a peek and screenshot it → they see **"📸 … took a screenshot of your peek!"**, and you get a little
   reminder that they'll see it.
3. Screenshot notices can't be unsent (press and hold does nothing on them).
4. Android: works on Android 14 and newer.

## Step 15 – Round of fixes

1. **Settings:** your profile → pink/purple ⚙️ (top right). It has Edit profile, Private account, Hide me on the map,
   Blocked accounts, Invite friends, Log out and **Delete account** (a warning, then you type your username and
   DELETE – it really deletes everything).
2. **Discover** (🔥 tab) is now the photo feed: your friends' posts and yours first, then
   **"✨ More from everyone on Peekaboo"**. It refreshes every time you open it; pull down to refresh too.
3. **Stories** (✨ tab) is only stories: a row of circles at the top (**My Story** first – tap the pink ＋ to add one),
   then big cards for friends' stories. No stories → a friendly message instead of an empty heading.
4. **Full photos:** in Discover, each photo shows whole (nothing cut off) with rounded corners, then ❤️ and 💬,
   the number of likes, and the caption.
5. **Dare pill:** on the camera, under your picture: **"🎯 Today's dare · …"**. Tap it → Dare screen. Pink dot = not done
   yet, ✅ = done.

## Step 16 – Peekaboo Drop 👀

1. The first time you open this version, allow **notifications**.
2. Once a day, at a surprise time between 10am and 10pm (the same time for everyone), you get
   **"Peekaboo! 👀 You have 2 minutes to show what you're doing."**
3. Tap it → the camera opens with a big **⏱ 2:00** countdown and today's dare under it (do the dare, or just show
   what you're doing).
4. Take the photo → **Send to**: **👀 Today's Peekaboo drop** is ticked (tick 🎯 Today's dare too if you did the
   dare) → **Send**. You land on Discover and see **"Drop posted · On time! 👀🔥"**.
5. Your drop shows a green **👀 On time** badge (or **⏰ Late by 3h** if you posted later) in Discover, on the photo
   and with a 👀 on your profile grid.
6. Missed the notification? After the drop time, the camera shows a **"👀 Peekaboo! 1:42 left"** pill (or
   **"Post today's drop · you're late"**) until you've posted.
7. Only one drop a day. Trying to post a drop before today's drop time says it hasn't happened yet.

## Step 17 – Peek to see 🙈

Two friends, two phones. Your friend posts today's drop first.

1. Open **Discover**: their drop shows as a **blurry picture** with **"Give a peek to get a peek 👀"** and an
   **Open camera** button. Same on their profile grid (🙈) and when you open it full screen.
2. Tap **Open camera** → take your drop → Send. You land back on Discover: **"🔓 All drops unlocked!"**, a happy
   buzz, and their photo pops into view.
3. **Every** drop opens, not just today's: scroll down to your friends' **older** drops (from days you skipped)
   and open their profiles – no 🙈 left anywhere. Public accounts' drops further down Home open too.
4. They stay open until the **next day's drop goes off**. Then the new day's drops show the 🙈 straight away
   until you post the new drop (late is fine). Older drops follow **an hour later** (so the clocks changing can't
   lock them before you can post). Drops from days you posted stay open for good.
5. This only applies to drop posts – normal posts, stories and chat are never blurred.
6. Never posted a drop at all? You only see the blurry previews.

## Step 18 – Hold to reveal (scratch) 👆

1. After you've posted your drop, friends' drops in **Discover** still start **blurred**, with
   **"👆 Hold & scratch to reveal"**.
2. Hold your finger on the photo for a moment, then move it around: the blur wipes away under your finger, with tiny
   buzzes. (A quick swipe still scrolls the feed.)
3. Once most of it is clear, the rest disappears with a little **pop** and a happy buzz. It stays clear.
4. Don't like it? **Settings → Peekaboo drops → Scratch to reveal drops** → off. Drop photos then show normally.

## Step 19 – Push notifications 🔔

You need two accounts that are friends, on two phones. On **iPhone**, push notifications work inside Expo Go.

1. Open Peekaboo and allow notifications if asked.
2. Close Peekaboo (or lock the phone). From the other phone:
   - send a chat or a peek → **"Ayaan – hey!"** / **"Sent you a peek 👀"**
   - send a friend request → **"New friend request 👋"**; accepting it → **"You have a new friend 🎉"**
   - like your post → **"Liked your post ❤️"**; comment → **"Commented: …"**
3. Tap a notification → Peekaboo opens on the right chat / friends screen / post / comments.
4. **Settings → Notifications**: switch any type off (Messages & peeks, Friend requests, Likes, Comments, Daily
   Peekaboo drop) → those stop. Switch back on → they come back.
5. Log out → that phone stops getting that account's notifications.

Where it works:
- **iPhone in Expo Go:** ✅ everything.
- **Android in Expo Go:** ❌ push (Expo Go on Android doesn't allow it) – the daily drop alert still works.
- **Android download (APK):** ❌ push until a free Firebase project is connected; ✅ daily drop alert.
- **iPhone from TestFlight / App Store:** ✅ everything (needs the Apple Developer account).

## Step 20 – Videos 🎥

1. On the camera, **hold** the shutter: it turns red and a red bar fills up – you're recording (up to 30 seconds, or 60 with Peekaboo+). With ⚡ on, the back light stays on the whole video; with the selfie camera a bright ring lights up the screen edges. Works with the googly lens too (the eyes follow your face in the video – see Step 42).
   Let go to stop. (The first time, allow the microphone – then hold again.) A quick tap still takes a photo.
2. The video plays in the editor. Add text/stickers if you like → **Send to** → pick My Story, a post, friends
   (as a peek), today's dare or your drop.
3. **Discover:** videos play by themselves when they scroll into view, with no sound – tap 🔈 for sound.
   Tap and hold → full screen with sound.
4. **Stories:** a video story plays for its full length, then moves on.
5. **Peeks:** a video peek plays once (and can be replayed once / saved, like photo peeks).
6. **Profile grid:** videos show a ▶ in the corner.
7. You can also pick a video (30 seconds or less, or 60 with Peekaboo+) from your camera roll with the 🖼️ button. Without Peekaboo+, a 30–60 second video says "Videos up to 60 s come with Peekaboo+ ⭐" and offers the Peekaboo+ page.

## Step 21 – Comments, replies and comment likes 💬

1. Open a post → tap 💬 → write a comment → send. It shows at the bottom of the list.
2. Tap **Reply** under someone's comment → a pink "Replying to …" bar shows above the box → send.
   Your reply sits tucked in under that comment. (Replying to a reply puts it under the same comment.)
   Tap ✕ on the bar to go back to a normal comment.
3. Tap the 🤍 next to a comment → it turns pink ❤️ and shows "1 like". Tap again to unlike.
4. Hold down on **your own** comment → **Delete comment** (its replies go too).
5. On **your own post**, hold down on anyone's comment → you can delete it.
6. Hold down on someone else's comment (not your post) → **Report comment**.
7. With push on: the post owner gets **"Commented: …"**, the person you replied to gets **"Replied: …"**,
   and liking a comment sends **"Liked your comment ❤️"**.

## Step 22 – Report and Delete account 🚩

1. **Report a post:** on Discover tap ••• on someone else's post → **Report post** → pick
   **Spam / Bullying / Nudity / Something else** → "Thanks for telling us 💛" (you can also block them).
2. **Report a story:** open a friend's story → ••• → **Report story** → pick a reason.
3. **Report a comment:** hold down on someone else's comment → **Report comment** → pick a reason.
4. Reports are saved privately (the person never finds out). They show up in Supabase → Table editor →
   **reports** (reason = spam / bullying / nudity / other).
5. **Delete account** (try with a test account!): Settings → **Delete account** → **Delete**. A box slides up:
   type your username in the first box and **DELETE** in capital letters in the second. **Delete forever** stays
   grey until both are right (try "delete" in small letters, or someone else's username: it stays grey). **Keep
   my account** closes it and nothing happens. With both right, tap **Delete forever**. You're logged
   out, and the account, its photos, videos, posts, stories, chats, comments and likes are gone for good.
   Logging in with it again says the login is wrong.

## Step 23 – Group Peek 👯

You need 2 friends on Peekaboo (or 2 test accounts) for this.
1. **Make a group:** Chat → 👯 Groups → **＋ New** (or Settings → Group Peek → ＋).
   Type a name, tick your friends, tap **Make group**. Your friends get "… added you to a group 👯".
   The new **group chat** opens straight away ("Say hi to the group!"). **Back** goes to where you started (the
   Chat list, or the Group Peek list) – never back to the form.
2. Tap the group's name at the top of the chat (or ••• → **👯 Group info & drops**): the group page shows
   **"Waiting on …" 👀**, a progress bar, and everyone's status (✅ Posted / ⏳ Not yet).
3. After the daily drop alert, post your drop. Back in the group: you're ✅, the others are still ⏳.
4. Your friends' drops stay blurred with 🙈 – in the group **and** in Discover ("Waiting on your group 👀") –
   even though you posted yours.
5. Tap **Nudge** next to someone who hasn't posted → they get "… nudged you 👀". Tapping Nudge again
   within 15 minutes says to give them a minute.
6. When the last person posts → open the group: "Everyone posted! 🎉", a happy buzz, and all the drops pop
   in one by one. They're now clear in Discover too. Tap one to open it full screen.
   If someone never posts that day's drop, the group's drops from that day open during the next day (once nobody
   can post that day's drop any more) instead of staying hidden for good.
7. ••• on the group page: **Edit group** (rename, add friends), **Leave group**, and – if you made it –
   **Delete group**. If you made it, hold down on a person to remove them.
8. The Discover row shows each group as "2/3 posted 👀" or "Everyone posted 🎉".

## Step 24 – Guess Who 🕵️

You need at least 2 friends on Peekaboo (with 4+ friends the guessing is harder).
1. **Post one:** Home → tap the **🕵️ Guess Who** circle → ＋ (or pick the 🕵️ mode on the camera). Take a
   photo/video, add text or stickers if you like → **Post Guess Who**. There's no "Send to…" step: it only
   ever goes to Guess Who, never to your story or your profile grid. It lasts 24 hours.
2. On your own card: "Your Guess Who 🤫" and, later, "3 guessed · 1 got it · 2 fooled 😈".
3. **On a friend's phone:** Discover → **🕵️ Guess Who · 1 to guess** → the card says "Who posted this?" with
   up to 4 names. Tap one → the real poster's picture pops in with flying emojis:
   "You got it! 🎉" or "Nope! It was … 😜". Only the first guess counts.
4. **Report:** ••• on a friend's card → **Report** → pick a reason. It's saved in Supabase → **reports**
   against the real poster (details say "Guess Who (anonymous) post") – the reporter isn't told who it was.
5. **Block:** ••• → **Block whoever posted this** → the card disappears and that person is blocked.
6. **Delete:** ••• on your own card → **Delete**.
7. The real poster is always saved in Supabase → **mystery_posts** (user_id).

## Step 25 – Who Peeked 👀

You need a friend's phone (or a test account) for this.
1. Post your Peekaboo drop.
2. **On your friend's phone:** they open Discover and scroll past your drop without revealing it
   (or before posting their own drop, so it's still locked).
3. **On your phone:** your drop in Discover now has a purple **"👀 0 peeked · 1 scrolled past"** pill. Tap it →
   **Who peeked**: your friend is under **💨 Scrolled past**.
4. **Friend:** posts their own drop, then holds and scratches yours clear (or opens it full screen).
5. **You:** pull down to refresh → **"👀 1 peeked · 0 scrolled past"**, and they move to **👀 Peeked**.
6. The pill also shows on your drop when you open it full screen. Only **you** see it – friends never see
   who peeked at your drop, and you never see this on anyone else's.

## Step 26 – Filters and stickers 🎨

1. Take a photo (or pick one from your camera roll). In the editor, **swipe left or right** on the photo:
   the colors change and the filter's name flashes up – No filter, Bubblegum 🍬, Grape 🍇, Sunny ☀️,
   Ocean 🌊, Noir 🖤, Vintage 📼. The little dots at the bottom show which one you're on.
2. Tap the 🙂 sticker button. At the top: **Peekaboo originals 👀** – googly eyes, one big googly eye,
   PEEKABOO 👀, a PEEK! speech bubble, an "I SEE YOU 👁️" sticky note and a CAUGHT 📸 stamp. Below: word
   stickers and emojis (👀 🔥 and more).
3. Stickers: **drag** with one finger, **pinch** to resize, **twist** two fingers to turn. Drag one onto the
   🗑️ to remove it.
4. Tap **Send to** and post it – the filter and stickers are part of the photo your friends see.
5. Videos get stickers and text, but no filters (the swipe and dots only show for photos).

## Step 27 – Voice notes 🎤

Works in Expo Go now. The Android download needs the next new version (voice notes add a new phone part).
1. Open a chat with a friend. With nothing typed, the right-hand button is a pink **🎤 mic**.
   (Start typing and it turns back into the send arrow.)
2. **Hold** the mic: the first time, allow the microphone, then hold again. While recording, a bar shows a red
   dot, the time and a moving waveform. **Let go to send.**
3. **Slide left** while holding ("‹ Slide to cancel") → the mic turns into a 🗑️ → let go to cancel.
4. A quick tap just reminds you to hold. Recordings under a second aren't sent; they stop at 1 minute.
5. The voice note shows in the chat as a bubble with ▶ play, its waveform and length. Tap ▶: it plays,
   the waveform fills in and the time counts down. Tap again to pause. Only one plays at a time.
6. Your friend gets "Sent you a voice note 🎤" (with push on), and the chat list shows "Voice note 🎤".
7. Hold down on a voice note → Unsend (yours) or Report (theirs).

## Step 28 – Reactions on stories 😂🔥😍😮👀

1. Open a friend's story. At the bottom there's a row: 😂 🔥 😍 😮 👀.
2. Tap one → a little buzz, a bunch of that emoji floats up the screen, and "Sent 🔥 to Sam" pops up.
   You can send more than one.
3. **Your friend's chat with you** now shows a bubble with a tiny picture of the story, the big emoji and
   "Reacted to your story" (you see "You reacted to Sam's story").
4. Their chat list says "Reacted 🔥 to your story", and with push on they get the same notification.
5. On **your own** story you still see "👁 N seen" instead of the emoji row.
6. Once the story is gone (after 24 hours or deleted), the reaction stays in the chat without the picture.

## Step 29 – Profile song 🎵

1. Your profile → **Add a profile song 🎵**.
2. Type a song or artist (e.g. "Espresso") → results appear with cover art.
3. Tap **▶** on any song → its free 30-second preview plays (the time left counts down). Tap again to pause.
   Only one preview plays at a time.
4. Tap **Pick** → back on your profile the song shows under your bio: cover art, name, artist, ▶ preview and
   **Full song on Apple Music ↗** (opens Apple Music).
5. **Change** → pick another, or **Remove song**.
6. Friends see your song on your profile and can play the preview too.
   (Peekaboo only saves the song's name and Apple links – never any music.)

## Step 30 – Close friends ⭐

1. Settings → **Close friends** → tap the ⭐ next to friends to add them (tap again to remove). Only you see
   this list.
2. Take a photo → **Send to…** → tick My Story and/or Post to my profile → **Who can see your story?**
   **🌍 Everyone** or **⭐ Close friends**.
3. Post to **Close friends**. On a close friend's phone: Stories shows your circle with a **green ring** and a
   "⭐ Close friends" tag on your card; the story shows "⭐ Close friends" at the top. Posts show the same tag.
4. On a friend who is **not** on your list: that story and post don't show up at all (and can't be opened).

## Step 31 – Dark, Light or Match phone 🌙☀️📱

1. Settings → **Appearance** → tap **☀️ Light**. Peekaboo restarts for a second and comes back in light colors
   (soft white background, same pink/purple style).
2. Check the main screens: Chat, Stories, Discover, profile, Settings, chats, comments. Text should
   be dark on light backgrounds; the camera, full-screen photos, peeks and stories stay dark (they're photos).
3. **📱 Match phone** → follows your phone's own light/dark setting. Switch your phone's appearance in its
   settings and come back – Peekaboo switches too.
4. **🌙 Dark** → back to the dark look.
(The Android download needs the next new version for "Match phone" to follow the phone; Light and Dark work.)

## Step 32 – (Peek Match was here – it's been removed and replaced by Hit ups, see Step 43)

## Step 33 – 3 tabs: Chat · Camera · Home 🏠

1. The bottom bar now has **3 tabs**: 💬 **Chat** · 📷 **Camera** · 🏠 **Home**. Peekaboo still opens on the **Camera**. Swipe left/right between them like Snapchat, or
   tap a tab.
2. **Home** is Stories + Discover in one, like Instagram's home page:
   - **Top row:** story circles that scroll sideways – **My Story** first (pink ＋ to add one; tap the circle to
     watch yours), then friends' stories (colorful ring = new, grey = seen, green = close friends), then an
     **Invite** circle at the end.
   - **Under it:** the Guess Who / Group Peek row, then the **feed**: your friends' posts (and yours) first, then
     "✨ More from everyone on Peekaboo". ❤️, 💬 and ••• work like before; pull down to refresh.
3. **Brand new account** (no friends' stories *and* no posts): one friendly "Welcome to Peekaboo!" message with
   **Take a photo** and **Invite friends** – not two empty sections.
4. **Top bars:** on **Chat** and **Home**, the 📷 button is top left and **your profile picture is top right** –
   tap it to open your profile.
5. **The Camera is cleaner:** top left = your picture (a red number on it = new friend requests) and a small
   **🎯 Dare** chip (tap it for today's dare); top right = flip and flash, side by side; bottom = gallery · shutter ·
   **map**. The "Add friends" button is gone from the camera – find friends from your profile or Chat.
6. Old habits still work: posting a drop lands you on **Home**; the Stories and Discover tabs are gone.

## Step 34 – Dares with some bite 🎯

1. Camera → **🎯 Dare** chip → the dare screen. Today's dare is one of **365** new ones – bold, messy and silly
   (cannonball in your clothes, crack an egg on a friend's head, ice bucket, eat a whole lemon, sing in a shop…).
   A new one every day at the usual time; the same dare only comes round again after a year.
2. Under the dare: the house rules – nobody gets hurt · no fire · no nudity · friends must be in on it.
3. Old dare posts still show a 🎯 tag; because the list changed, the text on posts from before this update
   now shows the new dare for that day (only test posts are affected).

## Step 35 – Camera modes 📷🎯👀🕵️

1. On the Camera, the loose "🎯 Dare" and "👀 Post today's drop" pills are gone. Just above the shutter there's a
   **mode dial**: **📷 Photo · 🎯 Dare · 👀 Drop · 🕵️ Guess Who**. Swipe it sideways or tap a mode – the one in
   the middle is what you'll post, and the shutter's ring takes its colour (white / pink / red / yellow).
   A pink dot on a mode means something's waiting there (dare not done yet, a drop to post).
2. **Dare**: today's dare shows above the dial (tap it for the rules). Snap → it's your answer to the dare.
3. **Drop**: above the dial you see the countdown ("👀 Peekaboo! 1:42 left", pulsing) or "⏰ Late by 3h · post anyway".
   Before today's drop has happened it says so and the shutter is dimmed (nothing to post yet).
4. **Guess Who**: "Posted without your name · friends guess who it was". Snap → posted anonymously.
5. Photo mode keeps the screen clean. Swiping left/right **outside** the dial still moves between Chat · Camera · Home.

## Step 36 – Dare chains 😈 ("I dare YOU")

Use 2 test accounts that are friends (A and B).
1. **A** does today's dare (Camera → Dare mode → snap → Send). Right after, a new screen: **Dare your friends 😈**.
   Tick B (up to 3 friends) → **Dare 1 friend** → "😈 Dared 1 friend – they have 24 hours".
   (**Dare someone who isn't on Peekaboo** opens the share sheet with the dare + download links.)
2. **B** gets a push: "🎯 You've been dared! A dared you to do today's dare. You have 24 hours ⏳". Tapping it opens the
   Dare screen, which shows **😈 Dared you today · A dared you · ⏳ 23h left**. On B's camera in Dare mode the line under
   the dare says "😈 A dared you · 23h left".
3. **B** does the dare → on both phones it flips to **✅ Did it**. A's Dare screen shows **🔗 Your dare chain** with
   "You dared B ✅", plus **Dare more friends (2 left)**.
4. You can only dare after doing the dare yourself, only friends, max 3 a day, and not someone who already did it.
5. If B doesn't do it within 24 hours it shows **💀 Ran out of time** (forfeits come in the next step).

## Step 37 – Forfeits 💀

Use the 2 friend test accounts from Step 36. A dare only becomes a forfeit after the 24 hours run out, so to test
it today, ask the chat to shorten one in the database (or wait a day).
1. **A** dared **B** and B didn't do it in time. On A's Dare screen, under **🔗 Your dare chain**, B's row now shows
   **Pick a forfeit 💀** → a list of 40 forfeits (nobody can type their own) → tap one → **Give this one**.
2. **B** gets a push "💀 You owe a forfeit – A picked yours: …". B's Dare screen shows **💀 Forfeits · You owe A: …**
   with **Pay it 📸**.
3. **Pay it 📸** opens the camera with "💀 YOUR FORFEIT" at the top. Snap → **Send to…** has **💀 Pay my forfeit**
   ticked → **Send** → "Forfeit paid 💀✅ Respect."
4. The post shows on B's profile and in Home with a purple **💀 Forfeit · …** tag. A gets a push "💀 Forfeit paid"
   and on A's Dare screen it says **✅ Paid** (tap to see the post).
5. You can't pick a forfeit early, for someone who did the dare, twice, or pay the same one twice.

## Step 38 – Dare streaks 🔥

Use 2 friend accounts (A and B).
1. Both do today's dare. On both Dare screens a **🔥 Dare streaks** box appears: "🔥 1 with B · ✅ Both done today".
2. Tomorrow, if only A does it: A sees "🔥 1 with B · ⏳ B still has to"; B's camera (Dare mode) shows
   "🔥 Keep your 1-day streak with A" under the dare, and B's Dare screen says "⚠️ Your turn – or it ends".
3. Both do it → 🔥 2. Miss a day (either of you) → back to 0 and the row disappears until you both do one again.
4. Streaks are worked out from your dare posts, so deleting a dare post can lower a streak.

## Step 39 – Community dares 💡

1. Dare screen → **💡 Suggest a dare for everyone · we approve ideas before they run** → the Ideas screen. The card
   says ideas with at least 3 🔥 get checked by the Peekaboo team. Type an idea (10–120 letters) → **Suggest**.
   One idea a day each. Dangerous words (fire, knife, roof, alcohol, nudity…) are refused by the database with
   "Keep it silly, not dangerous".
2. Everyone sees the ideas under **Top** / **New** with the suggester's @name. Tap 🔥 to vote (tap again to take it back).
   ••• on someone's idea → **Report** (3 reports from different people hide it); on your own → **Delete**.
3. **The owner's OK:** an idea with **at least 3 🔥** shows "👀 waiting for our check" after the @name. It can't run
   yet – votes alone are not enough.
   - To approve it (owner, Supabase dashboard): Table Editor → **dare_ideas** → read the text. Only approve it if
     it follows the Dare Safety Rules and you'd be happy for a 13-year-old to do it. Then fill its **approved_at**
     cell with the date and time now (for example `2026-11-06 09:00:00+00`) and save. The full steps are at the
     top of `supabase/migrations/20261220000000_launch_safety.sql`.
   - Back in the app (go back and open the Ideas screen again): the idea now shows "🔥 ready to run".
   - People can't approve ideas, not even their own: a new idea always starts with approved_at empty.
   - To take an approval back before it has run: set approved_at back to empty (NULL).
4. At the next dare change **after** the approval (10:00 UTC), the top **approved** idea with at least 3 🔥 that
   hasn't run yet becomes everyone's dare: the Dare screen card says **💡 COMMUNITY DARE · by @name**, and the
   camera's Dare mode shows it too. Dare posts from that day get a tag "🎯 Dare … · by @name". An approval never
   changes today's dare in the middle of the day.
5. No approved idea with 3 votes → the built-in list runs as usual. An idea only ever runs once.

## Step 40 – Terms & safety 📜

1. **Existing account:** open Peekaboo → a full-screen **Our Terms** page with a short summary. Tap any of the four
   links (Terms, Dare Safety Rules, Privacy, Guidelines) – the document opens right there, **Back** returns.
   **I agree** → into the app. (**Log out** is the only other way out.) It never shows again unless the Terms change.
2. **New account:** after **Continue with Apple/Google**, the **Almost there! 🎉** screen (Step 56 item 3) has the
   tick box "I agree to the Terms of Service (including the Dare Safety Rules) and the Privacy Policy" with
   tappable links. You can't finish without ticking it. After that you are **not** shown the Terms page again –
   the tick counted. (There's no sign-up form with a tick box any more: since 26 Nov 2026 new accounts are made
   only with Apple or Google.)
3. **First dare:** do a dare, a drop, pay a forfeit or suggest a dare idea → a **Before your first dare 🎯** sheet:
   the safety points + "I understand – let's go". **Not now** cancels. After agreeing once it never shows again.
4. **Settings → Legal & safety:** Terms, Privacy Policy, Community Guidelines, Dare Safety Rules all open in the app.
5. **Dare screen:** the house-rules line under today's dare now ends with **Full rules** (tap → Dare Safety Rules).
6. **Report** anything → the pop-up says "We review every report within 24 hours".
7. In Supabase → Table Editor → **legal_acceptances**: one row per person per document, with the date it happened.

## Step 41 – Hype rating 🔥 😬 💀 (replaces "Legit or cap")

Use 2 friend accounts (A and B) and one account that isn't friends with A (C).
1. **A** does today's dare (or pays a forfeit). On **B's** Home feed, A's post shows a row under the 🎯 tag:
   **How bold was it?  [🔥 0]  [😬 0]  [💀 0]** (🔥 Iconic · 😬 Mid · 💀 Unhinged).
2. **B** taps 💀 → it fills and counts 1. Tap it again → rating taken back. Tap 🔥 → switches to Iconic.
3. **A** gets a push the first time anyone rates the dare: "Your friends are rating your dare 👀" (only the first
   one, so no spam). On A's own post the row shows just the totals – you can't rate yourself.
4. Ratings are **anonymous**: everyone sees the totals, nobody sees who picked what.
5. After **3 ratings** the label shows the winner, e.g. **💀 Unhinged**.
6. The same row is on the full-screen post. **C** (not a friend) sees the totals but can't rate.
7. Only dare and forfeit posts have it; normal posts just have likes and comments.

## Step 42 – Googly lens 🤪 (live, like a Snapchat lens)

Needs the **new Android download (v9)** – it has the face tracking built in. Expo Go can't run it.
1. Open the Camera. On the round mode bubbles above the shutter, swipe to **🤪 Googly** (first bubble after the
   plain camera). The camera turns to the selfie side.
2. Point it at a face → a pair of googly eyes sits on the eyes and **follows the face** as it moves, tilts and
   comes closer. Up to 4 faces at once. Flip to the back camera with the flip button – works there too.
3. Tap the shutter → the photo opens in the editor with the googly eyes already on the faces. They're normal
   stickers now: drag, pinch to resize, or drop on the trash. Then **Send to** as usual.
4. **Hold** the shutter to record a video with the lens. When the video opens in the editor, the bottom says
   "👀 Sticking the eyes to your face… %". After a few seconds it says "The googly eyes follow your face!" – play
   it back: the eyes move with your face (turn, tilt, come closer). Send it as a story and as a peek in a chat:
   your friend sees the eyes moving too. (If it finds no face, the eyes stay as normal stickers.)
5. In **Expo Go** (or an older download) the 🤪 bubble shows "The googly lens works in the Peekaboo app download"
   and the camera stays normal. Your iPhone gets the lens once TestFlight is set up.

## Step 43 – Hit ups 👋 (Peek Match is gone)

You need 2 test accounts that **aren't friends**, both with a birthday saved, both 18+ (hit ups are adults only).
1. **The dating part is gone:** no Match tab, no dating profiles, no ID check, no Stripe. The bottom bar is just
   Chat · Camera · Home.
2. **Birthday:** if an account has none, Peekaboo asks once when it opens (or Settings → **Birthday**). Saved
   once, only you see it, can't be changed.
3. **Hit up:** on account A, open B's profile (search in Friends, or tap them on Home) → under **Add friend**
   there's **👋 Hit up**. Tap it → write a message if you want (up to 150 letters) → **Send hit up** → "Hit up
   sent 👋", and the button now says **Hit up sent ✓**.
4. **B gets it:** a notification "👋 A hit you up" (with push on – it uses the Friend requests switch). Tapping
   it opens **Chat**, where a **Hit ups 👋** box at the top shows A's picture, name and message. The Chat tab
   has a red number for it too.
5. **Hit back:** B taps **Hit back** → "You and A can chat now 🎉" → the chat opens with A's message already in
   it. They're friends now. A gets "👋 B hit you back!" (and **not** the usual "new friend" alert).
6. **Ignore** (try with a third account): the hit up disappears for B. A is **never told** – A's button keeps
   saying **Hit up sent ✓**.
7. **No messages until they hit back:** before B hits back, B isn't in A's Chat list and nothing else can be sent.
8. **Both hit each other up** → you're connected straight away (B sees **👋 Hit back – A hit you up** on A's
   profile).
9. **Safety rules:**
   - **Under 18:** someone whose birthday makes them under 18 never sees a Hit up button on anyone, and nobody
     sees one on them (it just looks unavailable – their age is never given away).
   - **Birthday checks:** month 13, day 32, a future date, a year more than 100 years ago, or an age under 13
     all show a red message under the boxes and the Save button stays off.
   - No birthday → tapping **👋 Hit up** says "Add your birthday first".
   - **They** have no birthday → tapping **👋 Hit up** says "<name> can't get hit ups yet" (they add it in Settings →
     Birthday, then it works).
   - 10 hit ups a day; the 11th says "You've used your 10 hit ups for today".
   - Settings → **Who can hit me up**: **Everyone** / **Friends of friends** (only people who share a friend
     with you) / **Nobody** (the button disappears for everyone).
   - Blocked (either way) → no button.
   - **•••** on every hit up in Chat → See profile · **Report** · **Block**.
10. **New Terms:** because the Terms changed (dating removed, hit up rules added), everyone sees "Our Terms"
    once more and taps agree.

## Step 44 – Your story from your profile 📸

1. Post something to **your story**, then open your profile (your picture, top right of Chat or Home).
2. Your profile picture now has the colorful ring → **tap it** → your story plays.
3. At the bottom of your own story: **👁 N seen** and **🗑 Delete**. Delete asks first, then removes that photo or
   video for everyone (••• → **Delete from my story** works too).
4. No story up → no ring, and tapping the picture does nothing. On a friend's profile, the ring means they have
   a story up – tap it to watch.

## Step 45 – See your story before you post it ✨

1. Take a photo (or video) → add text, stickers or a filter if you like → **Send to**.
2. Leave **My Story** ticked → **Send**. Your story now opens **full screen, exactly how friends will see it**
   ("This is how your story will look"), with **⭐ Close friends** at the top if you picked that.
3. **✏️ Edit** → back to the editor with your text and stickers still there. Change anything → **Send to** →
   **Send** → the preview again.
4. **Share to story** → it's posted. (If **Post to my profile** is ticked too, the profile preview comes next.)
5. **✕** at the top closes the preview without posting.

## Step 46 – A simpler "Send to…" screen 📤

1. Take a photo → **Send to**. At the top: your photo, **"Where should it go?"**, a one-line hint and an **✏️ Edit**
   button (back to the editor).
2. Just two groups:
   - **📣 Post it:** ✨ **My Story** (ticked already) and 🖼️ **My Profile**. When either is ticked, one switch
     appears: **⭐ Close friends only** (off = all your friends see it). A caption box shows for My Profile.
   - **💌 Send to friends:** tick friends to send it just to them (it disappears after they open it).
3. The big button at the bottom **says what will happen**: "Send to My Story", "Send to My Story + Sam",
   "Send to My Story + 2 more"… With nothing ticked it says "Pick where it goes" and can't be tapped.
4. **Today's dare**, **Guess Who**, **drop** and **forfeit** only show up when you took the photo for one of
   those (the 🎯 / 🕵️ / 👀 bubbles on the camera, or the Dare page) – and then they're already ticked.

## Step 47 – A cleaner Home 🏠

1. **Home** now has just the **story circles** on top, then the feed. The Guess Who / Group Peek buttons under
   the stories are gone.
2. **🕵️ Guess Who** is a circle in the story row, right after **My Story**. A red number = posts you can still
   guess (with a colorful ring); grey = nothing new. Tap it → the Guess Who page (＋ top right to post one).
3. **👯 Group Peeks** moved to **Chat**, above your chats: each group shows "2 of 4 posted today's drop" (green
   when everyone has). Tap one to open it; **＋ New** makes another. No groups yet → one **Make a group** row.
   (Settings → Group Peek still works too.)

## Step 48 – Post page and comments, Instagram style 💬

1. Open a post (tap it on your profile). The photo sits between the top bar and a **dark panel underneath**:
   ❤️ likes and 💬 comments, any dare tags, then the caption with the poster's name in bold – no more words
   floating on the photo. A long caption shows 3 lines; tap it to read the rest.
2. Tap **💬** (here or under a post on Home) → the comments **slide up from the bottom** over the post, with the
   post still showing dimmed behind. Write, reply, like and long-press to delete/report like before.
3. Close it by **dragging the grey bar at the top down**, **tapping the dimmed area above**, or the phone's back
   gesture. You're right back on the post (or Home), and the comment count is updated.

## Step 49 – Zoom into photos 🔍

1. Open your profile (or anyone's) → tap a photo in the grid.
2. **Pinch** with two fingers → it zooms in towards your fingers (up to 5×). Let go a little zoomed and it
   stays; let go at normal size and it snaps back.
3. While zoomed, **drag with one finger** to look around – it stops at the photo's edges.
4. **Double-tap** a spot → zooms in on it. Double-tap again → back to normal.
5. Not zoomed: one-finger swipes do what they did before (e.g. swipe back on iPhone). Videos don't zoom.
6. **The "half the screen" bug (21 Nov):** on a friend's photo, pinch towards the **top-left** and let go quickly,
   lifting your two fingers a moment apart. Do it 10 times, then again on a photo in **Public chat** and in a
   **group chat**. Every time the photo either stays zoomed with no black gap at any edge, or springs back to
   exactly its normal place – never shifted with black on the left and top.
7. A photo with **black bars** above and below it (a sideways photo from the camera roll is easiest): zoom in 2×
   and drag it hard up, down, left and right, also with your fingers on the black bar when you pinch. When you let
   go, the black bar never comes onto the screen past the photo's edge (while the zoomed photo is still shorter
   than the screen it just stays in the middle, up and down).

## Step 50 – Log in with a username 👤

1. Making an account with just a username is switched off (26 Nov 2026). On an old download that still shows
   **👤 Just a username**, fill it in and tap **Let's go!** → it says "New accounts are made with the Apple or
   Google button now – get the newest Peekaboo to make one." and no account is made (Supabase → Authentication →
   Users shows nothing new).
2. Accounts made with just a username before then still log in: **Log in** has one box, **Email or username**.
   Type the username (with or without @) and the password. Email accounts can log in with their username too.
   A wrong password says "Wrong username or password".
3. After 8 wrong passwords for the same username in 15 minutes it asks you to wait 15 minutes.

## Step 51 – The real logo 👀✨

Needs the **new downloads** (Android APK / TestFlight build) for the icon and loading screen; the in-app parts
arrive with the normal update.
1. **Home screen icon:** the googly eyes with the sparkle on the pink→purple square (iPhone), or inside the
   phone's circle/squircle (Android). Android "themed icons" show white eyes.
2. **Opening the app:** the loading screen shows the rounded icon tile with "peekab👀" under it.
3. **Home page:** the "peekab👀" wordmark sits in the top bar instead of the word Peekaboo (navy letters in
   light mode, white in dark mode).
4. **Welcome screen** (logged out): the eyes bob up and down above the wordmark, on the logo's colours.
5. **Android notifications:** the small icon in the status bar is the white eyes.

## Step 52 – Hold down a chat 📌🔕

1. **Chat** → press and hold a friend's row → a menu for that friend: **📌 Pin chat to top**, **🔕 Mute
   notifications**, **🙈 Hide their stories**, **⭐ Add to close friends**, **👤 See profile**, **🚫 Block**.
2. **Pin** → the chat jumps to the top of the list and shows a small 📌. Hold again → **Unpin**.
3. **Mute** → a 🔕 shows next to their name, and their messages, peeks and screenshot notices no longer send
   you a notification (the chat and the red number still update). Hold again → **Unmute**. Your messages to
   them still notify them as usual.
4. **Hide their stories** → their circle disappears from the story row on Home (their profile still shows the
   story). Hold again → **Show their stories again**.
5. **Close friends** toggles the same list as Settings → Close friends.

## Step 53 – Clean words 🧼

1. **Usernames: no swearing.** "fuckboy", "f.u.c.k", "the_shit" say "Let's keep it clean…" and won't save.
   Usernames like ishita, nazir, pornsak, hancock, scunthorpe are fine.
2. **Display names (your name on your profile) may swear:** "Fuck Off" or "Big Dick" saves, and so do real names
   like "Moby Dick" or "Alex Cock". (Changed 5 Nov: display names used to block swearing.)
3. **Bios, chats, comments, captions, hit ups, group names:** swearing is allowed.
4. **Slurs are blocked in public places** – display names, bios, captions, comments, hit ups, dare ideas, group
   names (also sneaky spellings like "n1gg3r"): "That word isn't allowed on Peekaboo" (in a username: "Let's keep
   it clean…"). After the QA round 2 release the database checks this too, with the same words and the same
   message (see Step 62).
5. **Private chats aren't filtered at all**: any word goes through in a chat or a chat dare to a friend.

## Step 54 – Reports (owner, in Supabase) 🚩

Reports are handled in the Supabase dashboard only – there's no owner screen in the app. Check at least once a
day and act within 24 hours.

1. Have a test account report a post, a comment, a message and a profile.
2. Supabase → **Table Editor → reports**: each report is a row with the reporter, the reported account, the
   reason, what kind of thing it was (`content_type`) and its id (`content_id`).
3. **Remove it:** open the matching table (posts, mystery_posts, stories, comments or messages), find the row
   with that id and delete it. Then set the report's `status` to `reviewed`.
4. **Ban someone:** Supabase → **Authentication → Users** → find them → **Ban user**. (Unban the same way.)
5. Nothing to do: set the report's `status` to `dismissed`.
6. **After the QA round 2 release:** an open or `reviewed` report keeps the reported photo/video file safe, even
   if its owner deletes it. `dismissed` lets go of the files for good (setting it back doesn't bring them back);
   the daily cleanup can then delete them. To let go of one report's files yourself, run
   `select public.release_report_evidence('<report id>');` in the SQL editor. Deleting a file in Storage that a
   report still keeps should be refused (not yet checked on the live project). One exception: if the reported
   person deletes their whole account, their files go too, even ones a report keeps, so save anything you need
   first.

## Step 55 – Keeps 📦 (save your edits)

1. Take a photo, add a filter/text/sticker → in the editor, tap the **⬇️** button (top row). It turns green ✓
   and says "Saved to Photos and your Keeps" (or just "Saved to your Keeps" on an older download without
   Photos access).
2. Your profile → **Keeps** → a grid of everything you saved (only you can see it). Tap one → full screen with
   **Save to Photos**, **Post it** (goes through the normal Send to… screen) and 🗑 delete.
3. The first save asks for permission to add to Photos; saying no still keeps it in Peekaboo.

## Step 56 – Sign in with Apple / Google 🍎

Needs the newest download (new TestFlight / APK). Expo Go shows a **Create account** button instead, which only
says that new accounts use Apple or Google (Step 2); very old downloads still show their old sign-up form.

1. **iPhone:** log out → the welcome screen shows **Continue with Apple** and **Log in with username or email**.
   Tap Continue with Apple → Face ID → the **Almost there! 🎉** screen.
2. **Android:** the same, with **Continue with Google** → pick a Google account → Almost there.
3. Almost there: your name is filled in (from Apple the first time, or from Google). Pick a username (✅ when it's
   free), tick **I'm 13 or older** and **I agree to the Terms** → **Let's go!** → the camera opens.
4. Back arrow or **Cancel and log out** on that screen → back to the welcome screen. Signing in again shows
   Almost there again (until you finish it).
5. Log out, then **Continue with Apple/Google** again → straight into the app (no setup the second time). The same
   works on a new phone **of the same kind** with the same Apple ID (or Google account): posts, friends and chats
   are all there. Moving between iPhone and Android doesn't work yet – Android has no Apple button (and Apple
   accounts have no password), and on an iPhone **Continue with Apple** usually makes a new, empty account for
   someone who signed up with Google.
6. **Old accounts:** **Log in with username or email** still works with the password, e.g. @coolname.
7. **Delete account** on an Apple account: Settings → Delete account → Apple asks for Face ID once more → the
   account is gone. On iPhone: Settings → your name → Sign-In & Security → Sign in with Apple → Peekaboo is no
   longer listed (needs the Apple key secrets, see `docs/HANDOFF.md`). If the iPhone uses a different Apple ID
   than the account, the account is still deleted. After the QA round 2 release, Peekaboo then stays listed
   under both Apple IDs (see Step 62).
8. **Sign-up guard** (once it's switched on): an old download's sign-up form with **📧 With email** says "New
   accounts are made with Apple or Google now. Update Peekaboo to the newest version." (Its **👤 Just a username**
   choice is refused even without the guard – Step 50.)

## Step 56 – Inbox 🔔 (activity, hit ups, friend requests)

1. **Chat** now shows only your chats (and Group Peeks). A **🔔 bell** next to your picture has a red number for
   new things; a slim "🔔 3 new in your Inbox" row shows above the chats while there's something new.
2. Tap the bell → **Inbox**: **Hit ups 👋** (Hit back / Ignore), **Friend requests 💌** (Accept / ✕) and
   **Activity** – "B liked your post ❤️", "B commented: “…”", "B replied to your comment", "B liked your comment",
   "B added you as a friend 🎉", "B accepted your friend request 🎉", "B hit you back 👋". New ones have a dot.
3. Tap an activity: likes/comments open the post, friend things open the profile.
4. **Clear** (next to Activity) empties the activity list. Leaving the Inbox marks everything as seen (the red
   numbers for activity go away; hit ups and requests stay until you answer them).
5. **Pull down** to refresh in Chat and in the Inbox.
6. **No more pile-ups:** opening Peekaboo clears its notifications off the lock screen and the number on the app
   icon. While the app is open, a new notification shows as a quick banner only.
7. Blocked people never show up; your own likes/comments never show up.

## Step 57 – Dares in chat: confirm + dare streak 🔥

1. A dares B in chat (🚩 button). B sees **Do it · send proof** and **Already did it? Tap ✅**.
2. B taps **Do it · send proof** → camera → sends a peek → "Proof sent 🎯 Now they confirm it". (Or B taps
   **Already did it? Tap ✅**.) A gets a notification "🎯 B did your dare!".
3. A's dare card: "B says they did it! Check the proof, then:" **✅ Confirm** / **❌ Nope**.
   - **Confirm** → the card turns green "✅ DARE COMPLETED"; B gets "✅ Dare completed!"; B's card shows
     **Dare A back 🎯**.
   - **Nope** → B sees "A says that didn't count – try again!" and can do it again.
4. **Dare streak:** each dare you two complete adds to "🔥 N dare streak" under the name at the top of the chat
   (next to "Online now" or "Active 3h ago" it's just "· 🔥 N", since 30 Nov). More than 3 days without a completed
   dare resets it.
5. Nobody can confirm their own dare or fake a completed one.

## Step 58 – Dare them back, live Inbox, drop reminder ⏰

1. **Dare them back:** a friend's daily-dare post (Home feed, or opened full screen) shows **🎯 Dare <name> back**.
   Write a dare → "Dare sent to <name> 🎯 It's in your chat" → it's a dare card in your chat with them (Step 57).
   Not shown on your own posts or on posts from people you're not friends with.
2. **Live Inbox:** keep the Inbox open on phone A. From phone B like A's post, comment, hit A up or add A – it
   appears on A within a second or two, no pull-down needed.
3. **Drop reminder from the server:** someone who hasn't opened Peekaboo for 7–45 days still gets
   "⏰ Peekaboo drop!" at their local drop time (once a day; not if they turned Drops off in Settings →
   Notifications). People who open the app normally get the phone's own reminder instead, never two.

## Step 59 – Delete for me, Clear chat, Group chat 💬

1. **Delete for me:** hold any message in a chat → **Delete for me**: it's gone from your chat only (your friend
   still has it). Your own messages also have **Delete for everyone** (gone for both).
2. **Clear chat:** in Chat, hold a friend's row → **🧹 Clear chat** → confirm. The chat is empty for you only;
   new messages show up as normal.
3. **Group chat:** Chat → **👯 Groups** → tap a group → its chat. Messages show the sender's name and picture;
   everyone in the group sees them live. Others get "👯 Group name · Ray: hey".
4. In the Chat list a group shows its latest message and a blue unread number.
5. **•••** in a group chat → **Group info & drops** (the Group Peek page) or **Mute group chat** (no notifications).
   The Group Peek page has a **💬 Group chat** button too.
6. Hold your own group message → **Delete for everyone**. Hold someone else's → See profile / Report.
7. Someone not in the group can't read or write its chat. Leaving or being removed ends access.

## Step 60 – Group chats: photos, voice, group dares, typing, Seen, search

1. **Photos/videos:** in a group chat tap 📷 → the gallery button → pick a photo or video → **Send to group** → it
   shows in the chat for everyone in the group (stays there). Others get "👯 Squad · Ray: 📷 Photo". (A picture
   **taken** with the camera goes as a snap that disappears – see Step 70.)
2. **Voice notes:** with nothing typed, hold 🎤, talk, let go → a voice note in the group chat.
3. **Group dares:** tap 🚩 → write a dare → "🎯 Ray dared the group". Each person taps **Do it · post proof** →
   camera → their photo/video appears as "⏳ Legit or cap? Vote!" for everyone else ("⏳ Waiting for votes" for
   them), and the rest of the group votes on it (see Step 62, check 14). The card shows "2 of 4 did it: …" (only proofs the group said are legit) and turns green
   with "🔥 Everyone did it!" when the whole group has.
4. **Typing:** while someone types, the top says "Sam is typing…".
5. **Seen:** under your newest message, "👁 Seen by Sam, Ali" (or "everyone") once they've opened the chat.
6. **Search:** group chat → ••• → **🔎 Search this chat**; one-on-one chat → the 🔎 button at the top right.
   Type a word → matching messages → tap one to jump to it.
7. Someone outside the group can't open the group's photos or voice notes.

## Step 61 – Reactions, replies, group photo, pinned message

1. **Reactions:** hold any message (one-on-one or group) → a row of ❤️ 😂 🔥 😮 😢 👍 on top → tap one. It shows
   under the message with a count; the sender gets "Ray · Reacted ❤️ to your message". Tap another to change it,
   the same one (or the chip under the message) to take it back.
2. **Reply:** hold a message → **↩ Reply** → a "Replying to …" bar above the box → send. Your message shows the
   one you answered above it.
3. **Group photo & name:** group chat → ••• → **📷 Change group photo** (pick a square photo) / **Remove group photo**
   / **✏️ Change name & people**. The photo shows in the Chat list and at the top of the group chat.
4. **Pinned message:** in a group chat hold a message → **📌 Pin to the top** → it shows in a bar under the name for
   everyone; tap it to jump there, ✕ (or hold → Unpin) to unpin.
5. People outside a chat can't react or pin; a reply can only point at a message in the same chat.

## Step 62 – Phone checks for the QA round 2 release 🧪

The automated tests can't prove these. Do them **after** the QA release (database first, then the app update –
see "Release order" in `docs/HANDOFF.md`). The new app needs the new database, so don't try it against the live
database before the migrations are in. Use the real app (TestFlight / APK) on **both an iPhone and an Android**.
These checks run on the live project (unlike the rest of this checklist). Use test accounts only, never a
real person's account (deleting can't be undone).

1. **Terms check at start-up:**
   - With an account that already agreed: close the app fully and open it. A short plain cover (a spinner),
     then the app. Nothing slides down and the Terms page never shows.
   - With an account that must agree (for example after a Terms change): after the short cover the **Our Terms**
     page shows. **I agree** → it slides away and you're in. **Log out** also works. ⚠️ If the Terms page ever
     fails to appear for someone who must agree, stop and report it – it's the legal gate.
   - Airplane mode on, open the app → after about 15 seconds **Couldn't check** with **Try again** and **Log out**.
     Airplane mode off → **Try again** → straight in (no Terms page if you agreed before).
2. **Chat ← Camera → Home:** swipe between the three pages and tap the tabs. The haptic tick on each page, the
   shrink/dim animation, the tab bar fading and the camera warming up are all as before. The Friend Map and
   hold-to-reveal photos still work.
3. **Links from a closed app:** close the app fully, then tap a chat or friend notification (or a `peekaboo://`
   link) → that page opens, not Home. The splash screen stays until it does, with no flash of the Welcome screen.
4. **Word filter:**
   - A display name, bio, caption, comment, hit up, dare idea or group name with a slur → "That word isn't
     allowed on Peekaboo." and it isn't saved.
   - A display name with swearing (Edit profile → Name → "Fuck Off") → it saves and shows on your profile.
   - A username with swearing → "Let's keep it clean – that word can't be in a username or name."
   - In a private chat (one-on-one or group, dares too) the same words still go through.
5. **Photos stay on screen:** in a group chat with photos, have someone send a new photo → the photos already
   there stay put (no blank flash). Same on the Home feed when you pull down to refresh.
6. **Community dares:** Dare screen → **💡 Suggest a dare for everyone · we approve ideas before they run** → the
   **🔥 Top** and **🆕 New** lists load, with each idea's @name.
7. **Chat-dare proof for a dare that's gone:** A dares B in chat. While B takes the proof photo, A holds the
   dare → **Delete for everyone**. B sends the photo → **Photo sent** "That dare isn't there any more, so it
   can't be marked as done. Your photo is already sent." → back to the chat (no endless "Tap Send again").
8. **Delete account with a different Apple ID** (use a throwaway Apple test account): on an iPhone signed in to
   a different Apple ID than the one the Peekaboo account uses, Settings → **Delete account** → approve the
   Apple prompt → the account is deleted (it is not blocked). Peekaboo then stays listed under both Apple IDs
   (the account's and the iPhone's). Remove it under each one by hand (see `docs/HANDOFF.md`).
9. **Username login after wrong passwords:** with a test account that has a password (log in with its
   username, not its email; not @coolname or the App Review account, since it gets locked for 15 minutes),
   type a wrong password 8 times from the same phone. The next try says "Lots of login tries for this
   username – wait 15 minutes and try again" (even with the right password). Switch from Wi-Fi to mobile data → the right password works. A right
   password never counts as a try.
10. **Settings privacy switch:** turn on airplane mode → flip **Private account** → "Could not save" and the switch
    stays where it was. Airplane mode off → flip it → "Your account is private 🔒". Flip it twice quickly on slow
    data and leave Settings at once → your profile shows your last choice. VoiceOver/TalkBack read each switch
    as a working switch (not "dimmed" or "disabled").
11. **Delete a sent peek or voice note** in a chat → it disappears with no error.
12. **Group photo:** change a group's photo → it works. On a flaky connection you may see an error, but nothing
    breaks.
13. **Web version** (`npx expo start`, then press **w**): log in, open the photo editor and tap **Send to** or the
    save button → "Sending and saving from the web isn't ready yet. Please use the Peekaboo phone app." In Chrome
    on Android, swiping right on Chat doesn't leave the app. (On iPhone Safari the edge swipe-back can still go
    back – a web page can't block it.)
14. **Group dares: Legit or Cap** (needs three phones with test accounts in one group – call them A, B and C):
    - A dares the group (🚩). B taps **Do it · post proof** and sends a photo. Everyone sees "⏳ Legit or cap?
      Vote!" on it (B sees "⏳ Waiting for votes"). The dare card still says "Nobody has done it yet", and B
      still has the **Do it · post proof** button. A and C got the usual "👯 Squad · B: 📸 Posted proof – legit or
      cap?" notification (not "Did the dare").
    - B's photo has no Legit / Cap buttons for B. A (who sent the dare) and C do have them.
    - C taps **Legit 🔥** → "You said legit 🔥", the button turns pink, and within a second or two all three
      phones show "🔥 1 · 🧢 0" and "✅ Legit – it counts". The card says "1 of 3 did it: B", B sees "✅ You
      did it", and B gets "The group says legit 🔥".
    - A taps **Cap 🧢** → all phones show "🔥 1 · 🧢 1" and "⚖️ Tie – not decided". The card goes back to "Nobody
      has done it yet" and B gets the **Do it** button back. B gets "Someone called cap on your proof 🧢".
    - C taps **Legit 🔥** again → "Vote taken back"; now "🔥 0 · 🧢 1" and "🧢 Cap – doesn't count" (cap
      majority). C taps **Cap 🧢**, then **Legit 🔥**: the totals follow, but B gets no more notifications.
    - Tap a button twice very quickly → only one vote is counted.
    - In the one-to-one chat between A and B, the 🔥 dare streak goes up while B's proof counts, and down
      again when it doesn't. A proof for your own dare never changes a streak.
    - Turn on airplane mode and tap a vote → "Vote not saved – …" and nothing changes. Try it on the web
      version too: you see the message there (no silent failure).
    - C leaves the group (or A, if A made the group, removes C) → on A's and B's phones C's vote disappears from
      the totals within a second or two ("🔥 0 · 🧢 1"). Add C back: on B's photo C now sees "You joined after
      this was posted, so you can't vote on it" instead of the buttons (C counts as joining again now) – also
      if C kept the chat open the whole time (it shows after the next message, or after C taps a vote once).
      On a new proof posted after that, C has the buttons again.
    - Add a fourth test account D to the group after B posted the photo → on B's photo D sees "🔥 0 · 🧢 1",
      "🧢 Cap – doesn't count" and "You joined after this was posted, so you can't vote on it", with no
      buttons. B posts a new proof for the dare → D has Legit / Cap on that one.
    - A proof posted before the update still shows "✅ Did the dare" and counts until someone votes on it. After
      the first vote it follows the normal rule, even if that vote is taken back (then "⏳ Legit or cap? Vote!"),
      and its poster gets no "The group says legit 🔥" for it.


## Step 63 – Message box above the keyboard, and story rings on pictures 💬🟣

**Message box (iPhone).** The owner's iPhone hid the message box behind the keyboard. Check on an iPhone,
also with Settings → Accessibility → Motion → **Reduce Motion** and **Prefer Cross-Fade Transitions** on:
1. Open a one-to-one chat and tap **Send a chat** → the keyboard opens and the box sits right on top of it
   (no gap, not hidden). Type a long message: the box grows upwards and stays visible.
2. Switch to the emoji keyboard and back (the keyboard changes height) → the box follows it.
3. Drag the messages down to close the keyboard → the box goes back to the bottom.
4. The same in a group chat, in **Write a dare** (🚩) and in **Hit up** on someone's profile.
5. On Android: everything works as before.

**Story rings.**
1. Friend B posts a story. On A's phone, B's picture gets a **glowing pink-purple ring** (green for a
   close-friends story) in: the Chat list, the top of the chat with B, B's profile, B's posts in the feed, a
   post opened on its own, friend lists, group chats (next to B's messages), the group's member list and
   comments. (Up to 30 seconds after B posts, or open Home to see it at once.)
2. Tap B's picture in any of those places → B's story opens. Close it → the ring turns **grey** (no glow) and
   still opens the story.
3. Without a story, tapping the picture does what it did before: the Chat list opens the chat, the chat top
   and the feed open the profile, comments open the profile. Holding a picture in the Chat list (or the
   member list) still opens the menu.
4. Your own story: your picture on your profile has the ring and opens your story.
5. Hide B's stories (hold B in the Chat list → hide stories) → B's ring goes away everywhere.

## Step 64 – Peekaboo+ ⭐ (buy, restore, delete account)

You need an iPhone with the newest **TestFlight** build. In TestFlight buying is free: Apple uses test
("sandbox") payments, so no real money is taken. A test subscription renews every day, up to 6 times, and then
stops by itself. Use a test account that doesn't have Peekaboo+ yet.

⚠️ Never tap **Subscribe** or **Restore purchases** while logged in as the App Review account
(`review@peekaboo.invalid`). The test subscription could move to it, and then Apple's reviewer would never see
the buy screen.

**Buy**
1. Settings → **⭐ Peekaboo+** (or tap a 🔒 theme in Settings → Appearance) → the Peekaboo+ screen: "Unlock it
   all ⭐", the list of extras, and at the bottom **Subscribe · (price)/month**. Under the button: the small print
   (charged to your Apple Account every month, renews by itself, cancel in Settings → your name → Subscriptions
   at least 24 hours before it renews) and **Restore purchases · Terms of Use · Privacy Policy**. Both documents
   open when you tap them.
   - No price after a few seconds → **Couldn't load the price · Retry**. Usually something in App Store Connect
     isn't finished yet (see `docs/HANDOFF.md`).
2. Tap **Subscribe** → Apple's buy sheet (free in TestFlight) → confirm → "Welcome to Peekaboo+ ⭐". The title now
   says "You're a member ⭐", every extra has a ✓, and the button is **Manage subscription** (it opens Apple's
   subscriptions sheet).
   - Close Apple's sheet without buying → nothing happens and nothing changes.
3. **"Unlocking…":** right after buying, the server can take a few seconds to hear about it. Straight away, open
   your profile → **👀 Profile views** (and also a story's viewers list, a post's screenshots, a Guess Who hint, Drop
   rewind or Peek-a-Save). They say **"⏳ Unlocking your Peekaboo+…"** – never the buy button again. Meanwhile
   the Peekaboo+ screen may say "A few extras, like who viewed your profile, can take a few seconds to switch on."
   - Wait a few seconds, then pull down (or tap it) → the names show.
   - Still "Unlocking…" after a minute → the server never heard about the purchase. Stop and tell Claude.
4. The extras that live only in the app work at once: a Plus theme, the Heart Eyes filter, 60-second videos.

**Restore**
5. Delete Peekaboo, install it again from TestFlight and log in to the **same** test account → Settings →
   ⭐ Peekaboo+ already says **You're a member ⭐** (there is no Restore button for members), and Profile views
   shows the names again. (Restore itself can only be tried on an account that doesn't have Plus – never the
   App Review account.)
6. (If you can) on an Apple Account that never bought it → **Restore purchases** → "We didn't find a Peekaboo+
   subscription on this Apple Account."

**Delete account with Peekaboo+**
7. Logged in to the test account that has Peekaboo+: Settings → **Delete account** → the first warning also
   says "If you pay for Peekaboo+, Apple keeps billing you until you cancel it. Please cancel it first." and has
   a **Manage subscription** button (it opens Apple's subscriptions sheet). Tap **Cancel** there unless you really
   want to delete this test account.
8. With an account that has no Peekaboo+, the same warning has no billing line and no **Manage subscription**.
9. Deleting an account does **not** cancel the subscription. Cancel it in Settings → your name → Subscriptions.

## Step 65 – Guess Who in a group chat 🕵️

You need a group chat with **at least 3 people** (you + 2 test accounts or friends).

1. Open the group chat → tap the **📷** button. The camera shows a **🕵️ Guess Who** bubble next to the lenses (not in
   a "post proof" camera, and not in a group of 2). Tap it: the ring turns yellow and it says "No name on it · the
   group guesses who sent it". Holding the shutter takes a photo (no video in this mode).
2. Take a photo → the editor shows a **3:4 box** in the middle: what's inside the box is exactly what gets sent. Add
   text or a sticker if you like (drag one to the bin at the bottom of the box to remove it) → **Send Guess Who**.
   You're back in the chat with "Guess Who sent 🕵️ No name on it – let the group guess!".
3. Your own card says **🕵️ Your Guess Who**, with no counts yet. Hold it or tap **⋯** → **Delete** is there.
4. On the other phones: a push **"🕵️ Someone posted a Guess Who – who was it?"** (never a name), and in the chat a
   card **🕵️ Who sent this?** in the middle (no avatar, no name), "N people can guess", and a name button for every
   person in the group except themselves. The Chat list line says "🕵️ Guess Who – who sent it?" with no name.
5. Tap a name → "You got it! It was X 🎯" or "Nope! It was X 🙈" plus "You guessed Y", and now the counts
   "N guessed · R got it". Only that phone sees the answer. ⋯ now offers **Report** and **Block whoever posted this**
   (before guessing: only Report).
6. Post 3 Guess Whos in the same group in a day → the 4th says "You can post 3 Guess Whos in this group a day"
   (deleting one doesn't give it back).
7. After 24 hours the card is gone from the chat.

## Step 66 – Invite friends 🔗 (changed 22 Nov: just your username and the App Store link)

1. Tap any **Invite friends** button (Home, Chat, Friends, Close friends, a new group, Dare a friend, the empty Plans
   board, Settings → Invite friends) → the share
   sheet opens straight away with exactly:
   "Add me on Peekaboo 👀 My username is @yourname" and, on its own last line,
   `https://apps.apple.com/app/id6829561855`. **No** TestFlight link, **no** Android download link and **no**
   `pages.dev` link – on the TestFlight build and on the App Store app alike.
2. Send it to yourself in iMessage → the message shows your words, then an **App Store card** with the Peekaboo icon
   (it can take a second to appear).
3. There is **no "Invite friends" page** any more (28 Nov, owner): Settings → **Invite friends**, the button at the
   top of Friends and the empty Plans board's button all open the same share sheet as step 1 straight away – no page
   with your username, codes or "Turn off my old invite link" in between.
4. On a second phone, search the username → **Add** works as usual.
5. **Old invite links still work** (people sent them before 22 Nov): open one → the website page → **Open in
   Peekaboo** → the invite screen with **Add**. (Its "Button not working?" line now says to search your friend's
   username. To turn an old link off, the person emails us – the owner runs `reset_invite_code` for them.)
6. Dare chain → **Dare someone who isn't on Peekaboo** → the message has the dare, "Get Peekaboo and add me – my username
   is @yourname" and the App Store link as the last line.

## Step 67 – Peekaboo+ face filters 🎭

Five new Peekaboo+ filters sit at the end of the camera's bubble row, after ✨ Soft Glow and 🌅 Golden Hour:
👀 Peekaboo Eyes, 🧠 Brain Buffering, 😭 Crybaby, ⚡ Aura Overload and 😘 Heart Eyes. iPhone only (App Store build 10
or a TestFlight build), after the update.

1. **With Peekaboo+:** swipe to each new bubble. The camera turns to the selfie side and the filter is drawn on your
   face straight away, and follows it when you move. Then try the expression: 👀 raise your eyebrows (the eyes pop
   bigger), 🧠 hold still, 😭 squint (more tears), ⚡ open your mouth (more lightning), 😘 blow a kiss (more hearts).
   Soft Glow and Golden Hour still look the same as before.
2. 🧠 **Brain Buffering:** hold still → the number counts up to 100 % (about 9 seconds) and the screen flashes green
   with a ✓. Move around while it's loading → it goes down again. Once it's at 100 %, shake your head → it starts
   again from 0.
3. Take a photo with each filter → the photo in the editor looks like the screen did (the tears, hearts, sparks and
   the brain's number are in the same places).
4. Two people in the picture → each face gets its own filter.
5. **Without Peekaboo+** (a test account without Plus): the five new filter bubbles have a small gold ⭐. Tap one,
   or swipe onto one → the Peekaboo+ screen opens, and when you come back the row has slid back to where you were
   (the camera stays plain). ✨ Soft Glow and 🌅 Golden Hour have no ⭐ and just work: they're free for everyone.
6. Open a chat → 📷 → the filters are in that camera's bubble row too (same ⭐ rule). Send a peek with a filter.
7. With a filter on, **hold** the shutter → it records a normal video without the filter (expected for now).
8. Plus ends while a filter is on (or log in to an account without Plus) → the filter switches off and the camera is
   plain again.
9. An older download or an Android phone → no filter bubbles at all (only Dare, Guess Who and Googly).
10. On the oldest iPhone you have: does the camera still feel smooth with each filter on? Tell us if one stutters.

## Step 68 – The 4 stretchy face filters 🫥🗿😃👾 (new TestFlight build, version 1.1)

Four new Peekaboo+ filters that stretch and squash the camera picture itself: 🫥 **Tiny Face**, 🗿 **Gigachin**,
😃 **Big Mouth** and 👾 **Pixel Panic**. They need the **new iPhone build** (TestFlight build 11, then the App Store
build 1.1) on **iOS 17 or newer**. On every older download their bubbles are simply not there. Android: not yet
(the code is in the next APK, but it stays switched off until an Android phone has passed these checks).

**A. On the new TestFlight build (do the same again on the App Store 1.1 build before it goes to Apple):**

1. The app opens normally (wait 10 seconds on the first screen, then go to the camera).
2. **With Peekaboo+**, swipe the bubble row: the 4 new bubbles sit between the other filters
   (👀 🫥 🗿 🧠 😭 😃 ⚡ 😘 👾, after ✨ Soft Glow and 🌅 Golden Hour). The row has 14 bubbles in all.
3. **Selfie camera → 😃 Big Mouth:** your mouth is big and bouncy, sits right on your mouth and follows your head the
   right way when you move left, right and tilt (not the opposite way). Open wide → it gets bigger. Then flip to the
   **back camera** and point it at someone (or a photo of a face) → it still sits on the mouth.
4. Try each one: 🫥 **Tiny Face** (a tiny face inside a soft blurred head – talk and it shrinks more), 🗿 **Gigachin**
   (a long chin – pout and the "CHIN POWER" meter climbs to "GIGACHIN" at 100 %), 👾 **Pixel Panic** (your face turns
   to big pixels with torn stripes and an ERROR tag – raise your brows for more). No black screen, no frozen picture,
   no line or edge around the stretched part.
5. The older filters still look the same as before: ✨ Soft Glow, 🌅 Golden Hour, 👀, 🧠, 😭, ⚡, 😘.
6. **Take a photo** with each of the 4 → the photo in the editor looks like the screen did, and it isn't narrower,
   wider or more zoomed in than a photo without a filter.
7. With a stretchy filter on, **hold** the shutter → a normal video without the filter (expected – videos stay plain).
8. **Chat camera:** open a chat → 📷 → the 4 new bubbles are there too. Send a peek with Big Mouth.
9. **Without Peekaboo+** (a test account without Plus): the 4 new bubbles have the small gold ⭐; tapping one opens
   the Peekaboo+ screen and the row slides back. The Peekaboo+ screen says **"9 live face filters (Big Mouth,
   Heart Eyes & more)"**.
10. **3 minutes of 🗿 Gigachin** on the selfie camera: the phone doesn't get hot and the camera doesn't stutter or
    slow down. Tell us if it does (it can be made lighter by an update, no new build needed).
11. With 😃 Big Mouth on, **double-tap to flip the camera** a few times: no flash of a frozen or back-to-front
    picture; after a moment the filter is back on the other camera.
12. **Two faces side by side** (you and a friend, cheek to cheek) with 👾 Pixel Panic, then 🗿 Gigachin: both faces get
    the filter, and there is no straight cut line through one face where the other face's filter starts.
13. **Settings** → at the very bottom it says **Peekaboo 1.1.0 (11)** (or the new build's number).

**A2. After the "upright, full screen, no flashing" update (12 Nov, TestFlight build 11, testing channel):**

Close the app fully and open it twice, so the update is in. Then:

1. **Selfie camera, each of the 4** (🫥 🗿 😃 👾): the picture is **the right way up** and **fills the whole
   screen** – no strip of plain camera on the right or at the bottom. Your face moves the same way as in the
   normal camera. 👾 Pixel Panic's blocks sit on your own face.
2. **Back camera**, the same checks, pointed at a face (a friend, or a photo of a face).
3. Swipe the bubbles from 🫥 Tiny Face to 😃 Big Mouth to 👾 Pixel Panic and back, through the other filters
   between them: **no black flash, no snapping** back and forth.
4. **One minute on 🗿 Gigachin**: no freezing, no switching back to the plain camera.
5. ✨ Soft Glow and 🌅 Golden Hour now reach the right and bottom edges too.
6. **Take a photo** with each of the 4: it matches the screen (the stretched part sits where it was).
7. **The small line at the top** (only on these testing builds, only with a stretchy filter on): send one
   screenshot with the selfie camera and one with the back camera. Expected: `… 90→270m R✓ … ok` (selfie) and
   `… 270→270 R✓ … ok` (back). Words at the end like `oob2` or `gap1` instead of `ok` are fine to send too – they
   tell us what to fix next.
8. After using a stretchy filter, pick 😘 Heart Eyes and **flip the camera** a few times: just one short flash
   each time, like before. Then pick 😃 Big Mouth on that camera: it works straight away, the right way up.
9. Swipe from the camera to Chat and back a few times with 🗿 Gigachin on: it comes back every time, no freezing.

**B. On an older iPhone build (App Store build 10, or TestFlight 7–9) after the update:**

1. The app opens normally.
2. The camera row is the same as before: no 🫥 🗿 😃 👾 bubbles. The 7 filters from Step 67 still work.
3. The Peekaboo+ screen still says "5 live face filters (Heart Eyes, Crybaby, Aura & more)".
4. **Settings** → at the very bottom it still says **Peekaboo 1.0.0** with the old build number, e.g. "1.0.0 (10)" –
   not 1.1.0. That is how you tell an old download from the new one.

If anything in A goes wrong, say which step and which camera (front or back). Most fixes can go out by update.

## Step 69 – Lives 🔴 (new TestFlight build, version 1.2)

You need **two iPhones on the new 1.2 TestFlight build** whose accounts are **friends** (both with a saved birthday),
plus, for the "old phones" checks, **TestFlight 11**, one older build on the testing channel (**TestFlight 9**) and
**Expo Go**. Lives start switched to "testers only" (you and @ayaan) – the steps to change who can go live are at the
top of `supabase/migrations/20261226000000_livestreams.sql`. Android stays off until an Android phone has passed
these checks too. If a step goes wrong, write down its number (and the G-number) – most fixes go out by update.

**First, before anything else:** on your phone, Camera → swipe the bubbles to 🔴 → tap the shutter → **Go live**.
The other phone sees you live. (This proves LiveKit, the secrets and the room all work.)

**A. Going live (phone A) and watching (phone B)**

1. Phone A: the 🔴 **Go live** bubble sits right after 🕵️ Guess Who. In 🔴 mode there's no gallery button, and the
   shutter opens the **Go live** sheet (no photo, no video). (G1)
2. The sheet says "Only your friends can watch", who gets a notification, and "We don't record or save your live –
   but friends watching could screen-record it". The first time, the **Live rules** card comes first → **I agree**.
3. **Microphone never allowed before** (or switch it off in iPhone Settings → Peekaboo first): Go live asks for it;
   tap **Don't allow** → the sheet says "Peekaboo needs your camera and microphone…" with **Open Settings**, and
   nothing starts. Allow it, come back, and tap Go live again. (G11)
4. A **3·2·1** countdown, then the **LIVE** pill and the timer. Phone B gets "🔴 … is live" (only once every 2 hours
   per friend), and a pink **LIVE** circle shows at the front of Home (Home checks every 30 seconds).
5. Phone B: tap the circle → "Starting…" with A's picture, then A's video full screen. **Phone B's silent switch
   on: you still hear A.** (G7)
6. Phone B: comment ("Add a comment…" – "Everyone watching sees your comment and name"), tap ❤️ and double-tap the
   video → hearts float up on **both** phones. (G2 – if A never sees B's hearts, tell us: hearts can be switched off
   by an update.) A bad word → "That word isn't allowed on Peekaboo." and nothing is sent.
7. Phone A: **👀 n** → the sheet lists B. Flip, mute (B hears nothing, then A again), ⋯ → **Turn comments off** → B
   sees "Comments are off".
8. **Bring on:** A → 👀 → **Bring on** B → "Bring … on?" → **Ask them**. B gets "🎥 … wants you on their live" with a
   60-second bar → **Join live** → (camera/mic allowed) → a split screen, A on top, B below, on **both** phones.
   **A hears B and B hears A.** (G7) B → **Leave stage** → back to watching. Ask again and let it run out → A sees
   "… didn't answer". B taps **Not now** → A sees "… said not now", and asking a third time says "You can't ask …
   again this live".
9. **Camera hand-off:** before going live, pick ✨ Soft Glow (or a face filter), then go to 🔴 and go live → the live
   camera works (no black screen). After the live, the filter camera works again. Same for B coming on stage. (G6)
10. **End:** A → ✕ → **End** → "That's a wrap 🎬" with minutes, friends, ❤️ and 💬 → **Done** → back to the camera.
    B sees "…'s live has ended" (never why) with **Say something nice 💬**, **Report** and **Block**.
11. **After a live:** play a story video with sound and record a voice note – sound works as before. Open an invite
    link – it still works. (G3, G7)

**B. When things go wrong (each on its own short live)**

1. A puts Peekaboo in the background for **10 seconds** → B sees A paused; A comes back → video, sound and A's own
   mute choice are back. For **more than 90 seconds** → the live ends ("Your connection dropped."). (G8)
2. A takes (or declines) a **phone call** mid-live → afterwards the sound and the mic work again. (G8)
3. **Airplane mode for 5 seconds at about minute 2**, then a **10-second app switch at about minute 2** – on A, then
   on B. Each time the live carries on (B may see "Reconnecting…" briefly). (G8)
4. A **removes** B (👀 → ⋯ → Remove from my live) → B sees "You were removed from this live." and can't get back in
   for that live. (G4)
5. A brings on a friend who is **not friends with B** → B goes to "Hang on a moment" **before** the new person's
   video appears, and comes back by itself when they leave the stage. (G4, G12)
6. **Unfriend or block mid-live** → the other person is out within a few seconds.
7. Two reports of the live (from two accounts) → the live ends ("Your live was ended for a safety check.").
8. Nobody joins for 5 minutes → "Nobody joined, so we ended your live." (lead: set `empty_minutes` lower to test).
   Time limit: set `max_minutes = 3` for a test → "That's 3 minutes!". (G8)
9. **A notification tapped mid-live** (a message, or the drop alert): A is asked "End your live to open this?" →
   **Stay** keeps the live going. No banners pop up over A's live.
10. **An app update waiting:** open the app **from a "… is live" notification** while an update is waiting → the
    live is never restarted; the update happens after **Done**. (G8)
11. **Home during the 3·2·1:** A taps Go live and presses Home before the countdown ends → no friend gets the "… is
    live" notification while A is away; A comes back → the live starts, with sound and camera. (G8)
12. **Watching, then a chat on top:** B taps a message notification while watching → the chat opens (no live
    banner blocks it); B goes back to the live → it rejoins by itself.
13. **On stage, then leaving:** B (on stage) taps ✕ → back on Home the camera works at once (not black or frozen).

**C. Old phones and other builds**

1. **TestFlight 11, TestFlight 9 and Expo Go** (after the update reaches them): no 🔴 bubble, no live circles on
   Home, no "Friends going live" switch in Settings, **no Terms screen**, and no "… is live" notification when a
   friend goes live. (G1)
2. **A 1.2 phone that never goes live:** opening the app is as fast as on build 12; a story video with sound, a voice
   note, the silent switch and AirPods all behave as before. (G7b)
3. **Settings** on the 1.2 build: Notifications has **Friends going live 🔴**; switch it off → no more live
   notifications for that phone. At the bottom: **Peekaboo 1.2.0** with the new build number.

**D. Checks for the developer (alongside A–C):** G5 (taking a co-host off really stops their camera), G9 (LiveKit's
participant list shows a hidden viewer) and G10 (after a live ends, an old host ticket can't rebuild the room – or the
one-minute check removes it again). G13 (review round 3): while a friend is on stage, a viewer who should wait and
reconnects with an old ticket (airplane mode for 20 s, then back) sees only the host, never the person on stage –
LiveKit refuses them the stage's camera (subscription permissions from `live_stage_allowlist`); a friend of both who
joins mid-stage sees the person on stage within about 5 seconds. Plan B for each gate is in the design.

## Step 70 – Snaps in group chats, photos from your camera roll, deleting a group 👀🗑️ (21 Nov)

Needs the database update `20261229000000_group_snaps.sql` first (the developer does this), then the app update.
You need 3 phones or test accounts in one group: **A** (you, who made the group), **B** and **C**.

**A. Snaps in a group chat**
1. A: open the group chat → 📷 → **take** a photo → the button says **Send snap** → tap it → "Snap sent 👀".
   In the chat A sees **"You sent a snap · ✓ Delivered"** – not the photo. B and C get "👯 Squad · A: 📸 Sent a snap".
2. B: the chat shows a pink **"New snap · tap to view"** pill (no photo in the chat). Tap it → the photo shows for
   10 seconds (a video plays to its end), then closes. The pill now says **"Tap to replay"** → tap → it shows once
   more → now **"Snap opened"** and can't be tapped.
3. A (within 15 seconds): under the snap **"👁 Opened by B"**; once C opens it too: **"👁 Opened by everyone"**.
   Before anyone taps it, it says only "✓ Delivered" – never "Seen by" as well, even after B and C opened the chat.
   **Screenshot:** B opens a new snap and takes a screenshot while it's on screen → B sees "📸 They'll see you took
   a screenshot"; A gets "👯 Squad · B: 📸 Took a screenshot of your snap" and the line under the snap adds
   "📸 Screenshot by B". A second screenshot of the same snap sends nothing more. A saved snap sends no notice
   (it's a normal photo). (On Android 13 and older, screenshots can't be noticed – same as one-on-one peeks.)
4. **Save in chat:** C opens a new snap, then holds it in the chat → **Save in chat 📌** (or taps **Save** while
   it's open) → "Saved in chat 📌 Everyone in the group can open it again". Now everyone sees it **as a normal photo**
   in the chat with "📌 Saved by C", and can open it full screen any time. C (or A, who sent it) can hold it →
   **Unsave** → it's a snap again (gone if it's over a day old).
5. Someone who hasn't opened a snap can't save it (no Save in chat when you hold a new one).
6. **A day later** a snap nobody saved says "Snap expired" (and "Expired · opened by …" for A).
7. **Someone added later:** add D to the group → D sees older snaps as "Sent before you joined" and can't open them.
8. **Report:** B opens a snap → ••• → **Report snap** → the snap is hidden while you report.
   **Bad signal:** B turns on airplane mode and taps a new snap → "Couldn't load the snap … tap it again in the next
   few minutes – that still counts as your first look". Back in the chat the pill says **"Tap to view"**. Airplane
   mode off, tap it within 4 minutes → it shows, and afterwards the pill says "Tap to replay" (the replay is still
   there). Wait longer than 4 minutes (or close the app) instead → the pill says "Tap to replay" and a tap uses the
   replay.
9. **Picked from Photos:** 📷 → gallery button → pick a photo → **Send to group** → it's a normal photo that stays.
10. **Still the same:** a group dare proof (**Do it · post proof**), a group 🕵️ Guess Who and the Public chat send
    exactly as before (never as a snap).
11. **An old app version** (a phone that hasn't updated yet) in the group: a snap shows as an empty grey box –
    never the photo. A saved snap shows as a normal photo there too. Also when one person is signed in on two
    devices: B opens a snap on the updated phone while an iPad (or second phone) with an older app is signed in to
    the same account and open in the group chat → the iPad still shows only the grey box (opening it only lets the
    phone that opened it download it). Known limit: if a snap is saved and later unsaved, a device that already
    showed it as a photo (an old app) can keep showing it for up to an hour, because a download link lasts an hour.

**B. Photos from your camera roll in a one-on-one chat**
1. A → a chat with B → 📷 → **take** a photo → **Send** → "Peek sent 👀" (a normal peek, as before).
2. A → 📷 → gallery button → pick a photo → **Send** → "Photo sent 📷". B's Chat list says **New Photo**; in the
   chat **"New photo · tap to view"** → it opens with no timer, label "Photo 📷", no Save/Unsave button, and ••• says
   **Report photo** (never "peek"). Afterwards it says "Photo · tap to view" and opens any time. B gets "Sent you a
   photo 📷".
3. An old app version shows it as "New peek · tap to view" → it opens and stays (a saved peek).

**C. Delete or leave a group**
1. A (who made it): group chat → ••• → at the bottom **🚪 Leave group** and **🗑️ Delete group**. Delete → the
   message says it deletes the group and its chat for everyone and can't be undone → **Delete group** → "Group
   deleted 🗑️" and you're on the **Chat list**. B and C: the group is gone from their Chat list.
2. B (didn't make it): ••• → only **🚪 Leave group** → **Leave** → "You left Squad" → Chat list.
3. Make a group with B, then B leaves: A is the **only one left** → ••• shows only **🗑️ Delete group** (the message
   says you're the only one left). The same works for someone who didn't make the group.
4. Make a group with B only, then add C later from the group page (✏️ Change name & people). Now A (the maker)
   leaves → B, who has been in it longest, now has **🗑️ Delete group** (and C only **🚪 Leave group**). (If B and C
   were both picked when the group was made, they joined at the same moment: then one of them gets Delete group –
   always the same one on every phone, and it's the one the server lets delete it.)
5. The last person in a group only sees **🗑️ Delete group** (see 3) – nobody is left to leave it to. (Only if two
   people leave at the very same moment does the second one's **Leave** delete the group: "nobody was left, so it's
   deleted".)
6. The same options are on the group page (tap the group's name → •••).
7. A deleted group's picture disappears within a day (the daily cleanup deletes it). Nothing to check on the phone:
   groups that everybody had left before this update (an old app's "Leave group" left them behind empty) are
   deleted when the database update runs, and their files go to the daily cleanup.

**D. Make a group → its chat opens** (see Step 23): Chat → ＋ New → pick friends → **Make group** → the new group chat
opens; Back goes to the Chat list.

**E. Uploads try again by themselves:** send several photos in a row in a group chat (also on bad signal, e.g.
walking out of Wi-Fi). A one-off hiccup no longer shows "server error": the app quietly tries again (up to 2 more
times) and the photo is sent **once**.


## Step 71 – Main Character Mode 🌆 (your face in a comic poster)

TestFlight **build 13** on the `testing` channel first, then the App Store app (on for everyone since 22 Nov). Also have an older
download handy for step 18 (Android or Expo Go). Write down the number of any step that goes wrong – most fixes go
out by update. What the mode is and how to add new characters: `docs/MAIN_CHARACTER.md`.

1. Home camera → swipe the mode row to 🌆 (right after 🤪 Googly) → the row **stays** there, the shutter ring turns
   orange and a card says "🌆 Main Character · your face in a comic poster · Tap to start". **No page opens.** Swipe
   between Chat / Camera / Home and back → still no page opens. Tap the card (or the shutter, or 🌆) → the Main
   Character screen fades in on the selfie camera. Holding the shutter on the home camera opens it too (no video
   starts). ✕ goes back. (The first time, the camera permission question may show: "Allow camera".)
2. Your face is in **Street Boss**'s face, in comic colours, and follows you when you move, turn and tilt your head.
   Talk and open your mouth wide → the face does **not** pump or squash. No room behind you shows round your face.
   Nothing is upside down or mirrored the wrong way. The small Peekaboo logo is top left.
3. Opening the screen starts the camera **once** (no second black flash a moment later).
4. Swipe left and right → each of the 6 characters (Street Boss, Getaway Driver, Beach Hustler, Night Rider, Rich
   Mogul, Mall Cop), the name pops up big; each one jumps to its own scene. Tap 🌴 → the scene changes (its name
   pops up under 🌴), the character stays; swipe again → the scene you picked stays. Swiping fast doesn't stutter.
   The first 3 visits show "Swipe ← → for a new character · 🌴 for a new scene". Close and reopen the screen → it
   starts on the character and scene you used last; if you had picked a scene with 🌴, your first swipe goes back
   to each character's own scene. With VoiceOver on (Settings → Accessibility): the screen reads "Character,
   Street Boss"; swipe up or down with one finger → the next or previous character, and its name is read out.
5. Flip → back camera on a friend's face → their face goes in.
6. Cover the camera or turn away → after a couple of seconds "Point the camera at a face 👀" and the face hole is
   skin coloured. Tap the shutter then → "We can't see a face – look at the camera 👀". Turn your head away **just
   as** you tap the shutter (try it on LITE too, step 11) → the same "We can't see a face" message, never "Couldn't
   make your poster". Two people → the bigger face is used.
7. Tap the shutter and **swipe straight away** → nothing changes; a white flash, then the **MISSION PASSED /
   +RESPECT** banner (pink-purple tilted band, blocky letters, a happy buzz) pops over the still-moving poster,
   then the finished poster. It looks like the screen did at the press (same face position, same character, same
   scene) and the face is sharp, not blurry. 🌴 and flip do nothing while it is being made. On the finished poster
   the ✕ (top left) sits above the poster, not on its corner.
8. **Share** → the iPhone share sheet: write down which of Instagram, TikTok and Snapchat show up and where each
   puts the picture. The shared picture has the small Peekaboo logo top left.
9. **Save** → "Saved to Photos ✅" → in Photos, with the logo. **My story** → *Send to…* with My Story ticked → post
   → you're back on Home, and your story has **no** logo. Posting and sending both go back to Home, so open the mode
   again and take a new poster for each of the next two: **Send** → *Send to…* with My Story **not** ticked → pick a
   friend → they get it as a peek, **no** logo. **Take another** → back to the live poster.
10. Hold the shutter on the Main Character screen → "Main Character videos are coming soon 🎬".
11. Tap the **FULL/LITE** pill (top right, testing channel only) → **LITE**: your real camera face shows through
    the hole, moving with you (no comic look live); move fast → it may lag a little but never jumps off screen;
    take a poster → it still has the comic look. This is what App Store build 10 shows. Tap it again → FULL.
12. **After step 11 (or any camera hiccup), go back to the home camera → the 4 stretchy Plus filters (🫥 🗿 😃 👾)
    are still there**, also after closing and reopening the app twice.
13. Editor → **Keep** a photo → the copy in Photos has the logo, the one in Keeps doesn't. Keeps → open it → Save to
    Photos → the logo is on that copy too. (Videos still go without the logo for now.) Colours: take a very
    colourful photo (bright pink or orange, or a bright sticker on it), Keep it, then put the copy in Photos next to
    the same photo inside the app → the colours look the same, not duller or more washed out (on the iPhone).
14. Plane mode → open the mode → the 6 characters still work. Back online: once the database update
    `20261231000000_main_character.sql` is done, upload a test character made with the `online` step (both files,
    `docs/MAIN_CHARACTER.md`) → close the app fully (swipe it away) and open it again, open the mode and wait a few
    seconds → the poster doesn't change by itself; swipe right from Street Boss → the new character is there, named
    from its file name, with the face in the right place, and the live face doesn't stall while it arrives. Also
    upload a scene with the **same name** into `backgrounds` → close and reopen the app, open the mode, tap 🌴 until
    its name pops up → the new scene shows behind the character (never a copy of the character itself).
15. Use it for 3 minutes → does the phone get hot, or the picture stutter or shimmer (flickering bands or lines on
    the face)? Try the oldest iPhone you have.
16. Friends with very light and very dark skin try it → does the face blend in and **still look like them** (skin
    not turned orange)?
17. While on the Main Character screen, start a live from another phone's invite (if lives are on for you) → the
    screen says "Your camera is busy with a live 🔴" and the camera hands over without an error; afterwards the
    poster comes back. Point the camera away from faces as the live ends → "Point the camera at a face 👀" shows,
    and the shutter says "We can't see a face" (no flash or banner) until it sees you again.
18. Android, Expo Go: no 🌆 bubble on the home camera. (After it is switched on for everyone: the App Store app,
    build 10, shows the bubble and the LITE look of step 11.)

## Step 72 – Messages and stickers in the public chat 💬 (22 Nov)

**Removed on 3 Dec 2026 – the public chat is gone (see Step 94). Skip this step.**

Needs the database update `20270102000000_public_chat_text.sql` first, then the update on the `testing` channel
(TestFlight). Use two adult accounts (A and B, birthdays 18+), one under-18 account (C), and if you can, a phone that
hasn't updated yet (D, 18+). Write down the number of any step that goes wrong.

1. A: Chat → **Public chat · 18+** → at the bottom there is a message box ("Say something to everyone"), a 📷 on the
   left and a 😊 sticker button inside the box. The line at the top says "Be kind · no links or phone numbers". The
   newest things are at the bottom, next to the box, like a normal chat.
2. A types "hi everyone 👋" → the ↑ button turns blue → tap it → the message shows at the bottom straight away and
   the box empties. B (in the room) sees it within a couple of seconds, with A's name and picture. The keyboard
   never covers the box (iPhone and Android).
3. A sends another message straight away → "Message not sent – Slow mode is on – one message every 5 seconds 🐢",
   and the words stay in the box. Wait 5 seconds → it sends.
4. A tries each of these → each one says why and nothing is sent: `example.com` and `see you at site dot com`
   ("Links aren't allowed in the public chat."), `www.example`, `name@gmail.com`, `555 123 4567` ("Phone numbers
   aren't allowed in the public chat."), a slur ("That word isn't allowed on Peekaboo."). Swearing like "this is
   so fucking good" **is** allowed. Typing more than 300 characters stops at 300 ("0 left" shows under the box).
5. 😊 → the sticker sheet (the same as in chats) → tap 👀 Googly eyes → it shows big in the room, no bubble. Tap a
   word sticker (LOL) → it shows as the pink word. Tap an emoji → it goes as a normal message. Without Peekaboo+,
   a ⭐ Peekaboo+ sticker opens the Peekaboo+ screen and nothing is sent; with Peekaboo+ it sends.
6. B holds A's message → "@A" with **Report message** and **See profile** → Report message → pick a reason →
   "Thanks for telling us 💛 … Do you also want to block them?" → **Not now**. The owner's phone gets "🚩 New
   report – Someone reported a public_message for …". In Supabase → Table Editor → `reports`, the newest row's
   `details` starts with `Message: "` and A's words.
7. A deletes that message (hold it → **Delete**) → it's gone for A and B. The report in Supabase still has the words.
8. A sends a new message. B and two more adults on the new app (3 different people) each report that same
   message → it disappears for everyone except A; A sees "🙈 Hidden: several people reported this message. Only you
   can see it." (Others see the change the next time the room reloads.) B reporting it a second time does nothing:
   no second "🚩 New report" on the owner's phone.
9. B blocks A (from the report question, or A's profile) → A's messages and photos leave B's room, and B's leave A's.
10. 📷 in the message box → the camera → take a photo → **Post in public chat** → it shows in the room as a big
    photo card, with ⋯ → Report photo / Delete like before. Photo slow mode is still 30 seconds; a photo right
    after a message is fine.
11. C (under 18) has no Public chat row and can't get in. An account with no birthday sees "Add your birthday to join".
12. D (an older app): the public chat shows only the photos, exactly as before – no empty grey boxes for messages.
13. Plane mode on → send → "Message not sent – Can't reach the internet…" and the words stay. Plane mode off → send.
14. Plane mode on → leave the room and open it again → "Couldn't load the room" with **Try again** (not the old
    photos-only room). Plane mode off → **Try again** → the room with the message box is back.
15. A sends a message and deletes it straight away, then sends another at once → "Slow mode is on…" (deleting
    doesn't start the 5 seconds again). Then type a message, tap ↑ and keep typing while it sends → the new words
    stay in the box.
16. A sets their name (Edit profile) to `see site.com` → in the public chat, ↑, 😊 and 📷 each say "Change your name
    first – Your name or username looks like a link or a phone number…" and nothing is sent. Change the name back →
    sending works again.
17. Messages that look empty or odd: a message of only spaces can't be sent (↑ stays grey). Paste a word with lots
    of accent marks piled on one letter (like "z̷̢̛͖̈́a̵l̶g̴o̷") → "Too many accent marks on one letter." (not "Whoa,
    too many tries!").
18. An adult account with no birthday saved: Chat → **Public chat · 18+** → "Add your birthday to join" → **Add my
    birthday** → save it → you're back in the room with the message box straight away (no need to leave and open
    it again).

## Step 73 – Instant sends 📤 (Send to…, chat cameras, texts, the drop)

Everything you send now goes out in the background: the screen closes (or the message shows) at once, with
"Sending…", and a small pill at the top says how it's going. Use two phones (yours and a test friend's) on the
`testing` update. On an iPhone, **Settings → Developer → Network Link Conditioner** can make the internet bad
on purpose (turn it on with "Very Bad Network", later "100% Loss"; turn it off at the end).

1. Normal internet. Chat with a friend → camera → take a photo → **Send** → you're back in the chat straight away
   with a faded "👀 Sending peek…" bubble, which becomes "You sent a peek · Delivered" a moment later. Your friend
   gets exactly one peek.
2. Type a text and tap Send twice quickly → the box empties at once, one faded "Sending…" bubble, then one message.
   Send 3 texts quickly → they arrive in the same order. Send a sticker and a voice note → each shows at once.
3. Hold a message → react 🔥 → it shows at once.
4. Camera → photo → Send to… → tick a friend and **My Story** → Send → the screen closes at once; the pill says
   "Sending…"; then a toast "Shared to … 🎉". The friend gets one peek, your story ring updates.
5. **The drop** (in the 2 minutes): drop camera → photo → Send to… → no "Before your first dare" sheet if you agreed
   before → Send → Home at once with "📤 Posting your drop…" at the top → then "Drop posted · On time! 👀🔥" and
   your friends' drops unlock.
6. Dare: do the Daily Dare → Send → you land on the Dare page and "Dare your friends" opens → pick a friend → "Dare
   1 friend" (it may say "Posting your dare…" for a moment) → the friend is dared.
7. **Very Bad Network**: repeat 1, 4 and 5 → each screen still closes at once and shows "Sending…"; it either gets
   through or says "Couldn't send · tap to try again" (outside the chat: a short red "⚠️ Not sent · tap" pill just
   under the top bar).
8. **100% Loss**: send a peek → it keeps saying "Sending…" while it tries (with no internet at all that can take a
   few minutes: each try waits up to a minute), then the bubble says "Couldn't send · tap to try again". Turn the
   internet back on → tap the bubble → **Try again** → exactly ONE peek arrives on the friend's phone (never two).
9. 100% Loss → send a text → close the app fully (swipe it away) while it says "Sending…" → internet on → open the
   app → the chat shows it as "Not sent – tap to try again" (it's never sent by itself later) → tap → Try again →
   one message arrives. Or Delete → it's gone.
10. Send to… → Edit → back to the editor → change something → Send to… → Send → the friend gets the final picture
    (with your change).
11. Go back from Send to… without sending (on a test account), wait 15 minutes, close and reopen the app → after the
    next daily clean-up, Supabase → Storage → media → your folder has no extra file left from that photo.
12. Edit profile → pick a new picture → Save → it saves quickly and the new picture shows everywhere.

## Step 74 – Faster loading ⚡ (Home, chats, peeks, the drop camera, Send to…)

Use the `testing` update, two phones, and a weak signal for the last checks (Network Link Conditioner → "Very Bad
Network", as in Step 73).

1. Close the app fully and open it → Home's posts show first; the story circles, the Guess Who number and the red
   number on the Chat tab can come a second or two later. Pull down on Home → it refreshes as before.
2. Scroll Home to the bottom → more posts load ("You're all caught up 🌱" at the very end). Like a post → the heart
   fills at once and stays filled after a pull-down.
3. Open a chat, go back, open it again → the messages are there at once (no spinner), and a new message from your
   friend still pops in.
4. While a chat with Friend A is open, have Friend B send you a message → Friend A's chat stays still (no flicker);
   the Chat list still shows Friend B's message.
5. Delete a message "for me" → it's gone; close and reopen the chat → still gone. Clear a chat from the Chat list →
   open it → empty.
6. Tap a new peek → it opens quickly; tap a video peek → it plays with its text and stickers.
7. **The drop**: during the 2 minutes, swipe to the camera → it's in drop mode at once (countdown at the top). Post
   your drop → Home → your friends' drops unlock straight away (with "🔓 All drops unlocked!").
8. Open the app from the drop notification → the drop camera opens → take the photo → Send to… → Send → On time.
9. Camera → photo → Send to… → your friends' names are there at once (no empty list first).
10. On "Very Bad Network": repeat 1, 3 and 7 → everything still works, just slower; nothing gets stuck.
11. **The drop after midnight**: post today's drop, then leave the app open on the camera past midnight (phone
    plugged in, screen on). Next day, when the drop goes off, the camera goes into drop mode by itself (or shows
    "Post today's drop · you're late" if you missed it) – it doesn't still think yesterday's drop counts.

## Step 75 – Sends on a bad signal, after leaving the app, and after logging out 📤 (review fixes, 23 Nov)

Use the `testing` update and two phones (yours and a test friend's). As in Step 73, **Settings → Developer → Network
Link Conditioner** makes the internet bad on purpose ("Very Bad Network" is about 1 bar; "100% Loss" is no internet).
Airplane mode works too. Turn both off at the end.

1. **Chat camera on 1 bar**: Very Bad Network → open the chat with your friend → camera → photo → **Send** → you're
   back in the chat at once with "👀 Sending peek…". Wait → it becomes your sent peek. Your friend gets exactly one.
2. **Chat camera with no internet, then back on**: airplane mode on → chat → camera → photo → Send → "Sending…"
   while it tries (about 15 seconds) → "Couldn't send · tap to try again". Within 10 minutes, turn airplane mode
   off from Control Center → back in the app it goes by itself (or tap it → Try again). Your friend gets exactly
   ONE peek.
3. **Retry never sends twice**: Very Bad Network → send a peek and 2 texts → if any says "Couldn't send · tap to try
   again", turn the bad network off → tap it → **Try again** → on your friend's phone every peek and text is there
   exactly once (never twice), and the texts are in the order you sent them.
4. **Send to… while the drop's 2 minutes run out**: open the drop alert → take the photo with about 20 seconds left
   → on Send to… untick "Today's drop" if it's ticked, tick a friend → wait until the 2 minutes are over → tap Send
   → Send to… closes at once (no spinning button) and the friend gets the peek once. Do it again with "Today's drop"
   ticked and Very Bad Network on → Send → Home at once with "📤 Posting your drop…" → "Drop posted · …" (Late is
   fine here). Your profile shows ONE drop.
5. **The photo uploads while you pick**: drop camera → photo → on Send to… stay 20 seconds (type a caption) with
   airplane mode on, then turn it off and wait 10 seconds → Send → the drop posts within a second or two.
6. **Locking the phone mid-send**: 100% Loss → send a peek → lock the phone at once → wait 15 minutes → turn the
   bad network off → unlock and open Peekaboo → the peek says "Not sent – tap to try again" (it is NOT sent by
   itself after so long) → tap → Try again → one peek arrives. Then: the same, but turn the bad network off and
   come back after 1 minute → it simply carries on and arrives by itself (it can take up to a minute).
7. **The pill**: 100% Loss → send a peek from Send to… → go to the Home camera → the "📤 Sending…" pill sits just
   under your picture and the flip / flash buttons; tap flip → the camera flips (the pill never takes the tap). When
   it fails it says "⚠️ Not sent · tap" → tap it → Try again / Delete.
8. **Send to… with one part refused**: tick My Story and a friend who has blocked the test account (or who isn't
   a friend any more) → Send → one toast says the peek couldn't be sent, and another says "Shared to your story! 🎉".
9. **Dare your friends, then leave**: Very Bad Network → do the Daily Dare → Send → on "Dare your friends" pick a
   friend → "Dare 1 friend" → while it says "Posting your dare…", tap back → open a chat → nothing closes by
   itself, no message pops up, and the friend is NOT dared.
10. **Profile picture in a dead spot**: airplane mode on → Edit profile → pick a new picture → wait 10 seconds →
    airplane mode off → Save → it saves (no "Can't reach the internet"), and the new picture shows everywhere.
11. **Log out deletes unsent sends**: 100% Loss → send a text → Settings → Log out → turn the bad network off → log
    back in → the text is gone (no "Not sent") and was never sent.
12. **First drop ever on this phone**: on a test account that never agreed to the dare rules, tick "Today's drop"
    and My Story → Send → "I understand" → the rules sheet slides away, then the story preview opens by itself
    (no second tap needed) → Share → Home.
13. **Clear a chat from the Chat list, then open it**: open a chat that has messages → back to the Chat list →
    long-press that chat → **🧹 Clear chat** → open it again → it's empty (the old messages never flash up). Do it once
    more with airplane mode on: the messages still don't come back.
14. **A failed drop left until the next day**: 100% Loss → post the drop → "⚠️ Drop not posted · tap" → close the
    app (swipe it away) and turn the bad network off. The NEXT day (within 24 hours), after that day's drop has
    gone off, open Peekaboo → tap the pill → it says "This drop was for an earlier day – it can't be posted now" with only
    **Delete** (no Try again). Leave it there, turn 100% Loss on again and post today's drop → it fails → tap the
    pill → it says "Your drop didn't post – tap the banner to try again" with **Try again** and **Delete (2)** →
    turn the bad network off → **Try again** → today's drop posts (and yesterday's photo is never posted).
15. **Deleting your own drop locks your friends' drops again**: post today's drop → your friends' drops open → on
    Home tap ⋯ on your drop → **Delete post** → Delete → your friends' drops are the blurry 🙈 cards again at once,
    and the camera offers today's drop again. Then on a weak signal: post the drop again, turn Very Bad Network
    on, delete it → if it says "Could not delete", turn the bad network off and pull Home down → if your drop is
    gone, your friends' drops are blurry again (never empty cards); if your drop is still there, they stay open.
16. **The camera while your drop is still posting**: Very Bad Network → post the drop → while the pill says "📤
    Posting your drop…", swipe to the Home camera → no drop timer or late-drop button → take a photo → on Send to…
    "Today's drop" is NOT ticked (it says "Your drop is still on its way…").
17. **A friend request accepted on the other phone**: send a friend request to the test account → stay on your
    Friends page → on the other phone accept it → within a few seconds they move to your friends by themselves
    (no pull-down needed). Same with the bell (Inbox) open when a new request comes in.
18. **After midnight, before today's drop** (the owner's 26 Nov screenshot): don't post yesterday's drop → after
    midnight open Home → a friend's locked drop says "Post today's drop when it goes off to see …'s" and
    "⏰ Today's drop is at …" – no "Open camera" button. Tap an old drop notification → the camera says today's drop
    hasn't happened yet, and your photo's Send to… has no "Today's drop" (send it to a friend instead). After the
    notification, the "Open camera" button is back.

## Step 76 – Down now 🟢 (27 Nov)

Only after the owner has OK'd and applied `20270104000000_down_now.sql`, and with the `testing` update. Before the
database change, the new update shows nothing new at all (no 🙋 button, no rows) – check that too if you can.

Use two phones that are friends (A and B), plus a third account C that is NOT a friend of A. A and B both share their
location (camera → 🗺️ map button → **Show me to my friends**).

1. **Turn it on**: on A, swipe to Home (the page with the Peekaboo logo) → tap **🙋** at the top right → a message
   says "🟢 You're down for the next hour! Tap again to turn it off." and the 🙋 button gets a green ring and a small
   green pill with the time left ("59m", in black) that counts down.
2. **Friends list**: on B, open Settings (profile → ⚙️) → **My friends** → A is at the top of "My friends" with
   "🟢 Down now · 59m left" in green under their @username (a darker green in the Light theme, easy to read). Since
   28 Nov there is **no** "Free right now?", Pull up or Plans board row at the top of My friends (the owner: Home's 🙋
   and 📋 and the friend map have them) – just the search box, **Invite friends** and the lists.
3. **Friend map**: on B, open the friend map (camera → 🗺️) → A's bubble has a green ring and "🟢 Down · 59m left"
   under the name, and the top says "1 friend sharing · 1 down now" (or "2 friends sharing · 1 down now" and so on,
   if more friends share). The card at the bottom has a small grey handle at the top, then "Free right now?" with a
   switch above the sharing part (a plain row like "Friends can see you" under it, no box of its own), and every
   bubble is above the card (none hidden under it when the map first zooms in – try opening the map a few times). Since
   28 Nov the card folds down: tap the handle → a slim bar that says "📍 Tap friends to pull up" and "👀 Friends can
   see you" (with "· 🟢 You're down" while you're down) – tap the bar to open it again (more in Step 77, check 17). In
   the Light theme too, "Friend Map" and the line under it are white and easy to read on the dark pill, and so is the
   "2m" under each bubble.
4. **Ghost mode**: on A, open the map → **Hide me**. On B's map, A is gone (no bubble anywhere), but B's friends list
   still shows A with "🟢 Down now · …". On A's map, the Down now row now says "Friends see it in their list, not on
   the map · …". Tap **Show me to my friends** again afterwards.
5. **Turn it off**: on A, tap 🙋 on Home again (or flip the switch on the map) → "👋 Down now is
   off". Keep B's friends list (or map) open while A does this → within a few seconds the green line (or ring) goes
   by itself, no pull-down needed.
6. **It ends by itself**: on A, turn it on and leave it. The minutes left count down while you look, on A's own row
   too (A: the friend map's card → "Friends can see you're free · 59m left", then 58m, 57m…, and the last minute says
   "1m left", never "0m left"). After 1 hour it's gone on both phones (the 🙋 button has no green ring or pill, B's
   list and map show nothing).
7. **Strangers never see it**: with A down, on C open the friend map and Settings → My friends → nothing about A
   (C isn't A's friend). Now the request case: on A, turn on Settings → **Private account**. On C, find A and tap
   **Add** → it says "Requested". C still sees nothing about A: no green line, and A only shows under "Waiting for
   them". On A, decline C's request and turn **Private account** off again. (With a public account, Add makes you
   friends straight away – then C would see it, and that's expected.)
8. **Blocking**: turn it on on both A and B. On B, block A (A's profile → **•••** at the top right → Block) → on B,
   A's green line and green ring are gone straight away (blocking also ends the friendship), and on A, B's green
   line is gone too. Undo it in Settings → Blocked accounts → Unblock, then add each other again.
9. **No signal**: on A, turn on airplane mode and tap 🙋 → "Could not turn on Down now" (or "…turn off…") with "Can't
   reach the internet…",
   and it stays as it was. Turn airplane mode off, swipe to the camera and back to Home → the 🙋 button shows the
   truth (green ring only if it's really on). Then close Peekaboo, turn airplane mode on, open Peekaboo → no 🙋
   button. Turn airplane mode off and stay on Home → within about 30 seconds the 🙋 button appears by itself.
10. **The limit**: on A, keep turning it off and on quickly. Every "on" in the last hour counts, including the ones
    from the checks above. Once it has been turned on 10 times within an hour, the next "on" says "Could not turn on
    Down now" – "You've turned on Down now a lot this hour – try again a bit later." – and it stays off. Turning it off
    still works. An hour after the first of those "on"s, it works again.
11. **No notifications**: none of the steps above sends a notification to anyone.
12. **Screen readers** (VoiceOver on iPhone, TalkBack on Android): on Home, the 🙋 button is read as "Down now, switch,
    off" (on: "Down now, 59m left, switch, on"). On the friend map, the "Free right now?" row is read as one switch that
    starts with "Free right now?" (the small switch inside isn't read again), and a friend who is down is read as
    "Open @their.name. Down now · 44m left". With iPhone Voice Control, saying "Tap Free right now" flips it. The
    handle at the top of the map's card is read as "Hide options, button, expanded" (folded: "Show options, button,
    collapsed", then the words in the bar, like "Tap friends to pull up. Friends can see you").
13. **Big text**: on the phone, turn text size up to the biggest (iPhone: Settings → Accessibility → Display & Text Size
    → Larger Text) → the 🙋 and 📋 on Home and the 📋 on the friend map stay inside their round buttons.

Two things the phones can't easily show, so the automated tests check them instead:
- Under-18s: friends who added an under-18 in one tap before friend requests needed the teen's OK (6 Nov) never see
  that teen's Down now – the same rule as lives (`tests/database/down-now.test.mjs`).
- A phone whose clock was set wrong by hand (an hour or more): it goes by the server's clock after you turn Down now
  on, so it still shows on, with the right minutes, and the next tap turns it off (`tests/unit/down-now-client.test.mjs`).
  Don't try this on a real phone: a wrong clock also upsets logging in.

## Step 77 – Pull up 📍 (27 Nov)

Only after the owner has OK'd and applied `20270105000000_pull_up.sql`, and with the `testing` update. Before the
database change, the new update shows nothing new at all – check that first if you can: tapping a friend's bubble on
the friend map still opens their profile, and there is no "Pull up" row, button or setting anywhere.

Until the `production` update is out too, App Store phones (builds 10 and 12) get the invite notification but can't
open or answer it – for these checks, only invite friends who have the `testing` update.

Use three phones: A, B and C. A is friends with B and with C, but B and C are NOT friends with each other. D is a
fourth account that is nobody's friend: use a fourth phone, or do step 15 by logging out of C and logging in as D.
A and B share their location (camera → 🗺️ map button → **Show me to my friends**); C can stay hidden.

1. **Pick on the map**: on A, open the friend map. Tap B's bubble → it gets an orange ring with a ✓, the map stays
   still (it doesn't slide to B), and the card at the bottom shows B's name, **See profile**, "Tap again to leave
   them out" and a **Pull up (1)** button. (With nobody picked the row says "Tap friends on the map, or pick from a
   list" – or "Pick friends from your list" when no friend shares their spot.) Tap B's bubble again → the
   ring and ✓ go away. Tap it once more to pick B
   again. Tap **See profile** in the card → B's profile opens. Go back to the map.
2. **Send**: tap **Pull up (1)** → the invite screen opens with B ticked at the top of "Who's invited", and "📍 B"
   (B's name) just above the Send button at the bottom – on a small phone too. The first box
   is **What's the plan?**, with 🎉 Party, 🛋️ Chill at mine, 📍 Meet up and 🍕 Food as small chips right under it,
   two by two (since 28 Nov there's no separate "Note" box). Tick C in the list (C has no bubble on the map, but is in the list –
   if A has more than 6 friends and C isn't listed, tap **See all friends (…)** first). First tap **Send to 2
   friends** with the boxes still empty → no pop-up:
   "Add a short note about the plan" and "Add where it is" show in red under the two boxes, and the screen scrolls
   back up to them. Tap **🎉 Party** (it fills in the plan box), type "My place" under Where,
   pick **In 1 hour** and tap **Send to 2 friends** → "📍 Sent to 2 friends!" and the pull up's page opens, with B and
   C under "Haven't answered (2)". (While you type, the Send button sits just above the keyboard – never hidden behind
   it, and no big gap.) (Before sending, if you like: tap **Pick a time**, then **Today**, and hold **+**
   down → it keeps going by itself, and past 11:45 PM it moves on to **Tomorrow** at 12:00 AM. Pick **In 1 hour**
   again.) (Typing your own words in the plan box fades the 🎉 🛋️ 📍 🍕 quick picks; clearing it brings them back. In
   the plan box, the keyboard's **Next** goes on to Where, and from 80 letters on it shows "85/100".)
3. **The invite notification**: B gets "📍 A invited you to pull up" with "🎉 Party · My place · today at 8:15 PM"
   (the time in B's own clock). Tap it → the pull up's page opens on B.
4. **I'm coming**: on B, both answers look like buttons before you answer (outlined pills, no ✓ icon on either). Tap
   **I'm coming** → "✅ You're coming! A will see it." and the button turns pink with a ✓. A gets
   "✅ B is coming" with "🎉 Party · 1 coming so far". A's page moves B to "Coming (1)" by itself (no pull-down
   needed), with "just now" (later "5m ago") next to B. Note the time: the next check needs it.
5. **The Inbox**: on C, swipe to Chat → the 🔔 at the top has a number. Open it → a "Pull ups 📍" card at the top
   with "1 coming" under the buttons. Tap the card → "Coming (1)" shows "+ 1 more" (not B's name, because B and C
   aren't friends), and at the bottom "You only see the names of people who are your friends." (That line only shows
   when some names are hidden.) On C, tap
   **Can't make it** → A's page shows C under "Can't make it (1)". A gets NO notification for that. A's Inbox card
   says "1 coming · 1 can't make it".
   Later, when B has two invites waiting (after check 9): on B, open the Inbox and tap **I'm coming** on the top card
   → it stays on top with its ✓ (it doesn't jump below the other one, so a quick second tap can't answer the other
   invite by mistake). Leave the Inbox and open it again → now the one still waiting for an answer is on top.
6. **No spam**: within 10 minutes of B tapping **I'm coming** in check 4, on C tap **I'm coming** → A's page moves C
   to "Coming", but A gets no second notification. (If more than 10 minutes have passed, A does get one for C –
   that's expected.) On B, tap **Can't make it** and then **I'm coming** again → no notification either way.
7. **Friends see names**: make B and C friends (C adds B, B accepts), then open the pull up again on C (pull down to
   refresh) → C now sees B's name under "Coming".
8. **Other ways in**: on A, open B's profile → a **📍 Pull up** button (where strangers have **👋 Hit up**). Open D's
   profile (search for D's username) → **Hit up**, no Pull up. Settings → **My friends** has **no** Pull up row any more
   (28 Nov). On the Chat page, press and hold B's chat → **📍 Pull
   up** in the menu. Each one opens the invite screen (from B's profile and the Chat menu with B already ticked).
9. **The setting**: on B, Settings → Notifications → turn off **Pull up invites 📍**. On A, send B another pull up →
   B gets no notification, but it is in B's Inbox. Turn the switch back on.
10. **Report**: on B, open that pull up → **⋯** at the top right → **Report** → pick a reason → "Thanks for telling
    us 💛" → **Not now**. In Supabase → Table Editor → **reports**, the newest row is about A, with type `user`, and
    its details start with "Pull up" and say the note, the place and the start time. (Afterwards, mark that test
    report as `dismissed`.)
11. **Call it off**: on A, open the first pull up → **⋯** at the top right → **❌ Call it off** → "Call off this pull
    up?" → **Call it off** → "❌ Pull up called off" and A's page goes back (it doesn't flash "This pull up is over"
    first). Everyone who said "I'm coming" (B and C now) gets "❌ A called off the pull up"; anyone who said "Can't
    make it" or didn't answer gets nothing. It disappears from every Inbox, and B's or C's phone that still had it
    open shows "This pull up is over". On A, call off the one from check 9 too, then look at the reports row from
    check 10 again → its details are still there.
12. **Blocking**: A sends B a new pull up. On B, block A (A's profile → **•••** → Block) → the pull up is gone from B's
    Inbox, and A's page no longer lists B. Undo it in Settings → Blocked accounts → Unblock, then add each other again.
13. **It ends by itself**: send one with **Now**. About 6 hours later it is gone from everyone's Inbox (and its page
    says "This pull up is over").
14. **No signal**: on A, fill in a pull up to B, turn on airplane mode and tap Send → "Not sure it went through 📶" with
    "Your signal dropped. Tap Send again to check – it won't be sent twice.", the screen stays, and it says "📶 Not sure
    it went through – tap Send to check. It won't send twice." The note, place, time and friends are faded and can't be
    changed now (the − and + of **Pick a time** don't bounce or buzz either, and holding them does nothing). Turn airplane mode off and tap Send again
    → it is sent, and B gets exactly ONE invite. (With **Pick a time** set a few minutes ahead, wait until that time
    has gone by before tapping Send again: Send still works – it is either sent, or the server says "That time has
    already passed" and the screen can be changed again.)
    Also with airplane mode on: open the invite screen from a friend's profile (**📍 Pull up**). If the phone already
    loaded your friends since the app opened, they show straight away; if not, it says "Couldn't load your friends –
    Check your connection and try again." with **Try again** – never "No friends yet".
15. **Strangers**: on D (see the top), look at the friend map, the Inbox and A's profile → nothing about A's pull ups
    anywhere.
16. **Limits and words** (do this last – after it, A can't send pull ups for 24 hours): put a slur in the note → "Pull
    up not sent" with "That word isn't allowed on Peekaboo." (swearing is fine). Only if A has 13 or more friends:
    try to tick a 13th friend → "That's a lot of people" (otherwise skip it – the automated tests check it). Send
    pull ups until A has sent 10 in the last 24 hours (counting the ones above) → the 11th says "You've sent a lot
    of pull ups today – try again tomorrow."
17. **The map's card folds down** (28 Nov – nothing is sent, so this works any time, also after check 16): on A, open
    the friend map. Tap the small handle at the top of the card (or swipe the card down) → it slides down into a slim
    bar ("📍 Tap friends to pull up", then "👀 Friends can see you", plus "· 🟢 You're down" while A is down), and the
    map zooms a little so the bubbles use the space. Tap the bar (or give it a short swipe up) → the card slides up
    again and the map makes room, so no bubble is under it. Fold it once more and tap B's bubble → the card stays
    folded but shows the Pull up row by itself (B's name and **Pull up (1)**), so the other bubbles stay in view; tap
    another friend's bubble → "B and C", **Pull up (2)**. Take both off again → the slim bar is back. Close the map and
    open it again → the card is the way you last left it (folded or open); after closing Peekaboo completely and
    opening it again, it starts open. Move the map with your finger – also straight after it opens and zooms – then
    fold or open the card → the map stays where you put it. On a small phone (or with the biggest text size), the
    bar's words take at most three lines, "🟢" stays with "You're down", and the handle is easy to tap (just above
    it counts too). Try it in Light and Dark. In ghost mode while down, the bar says "🙈 Hidden on the map · 🟢 You're
    down".
18. **Who's invited** (28 Nov – needs an account with more than 6 friends; nothing is sent): with B down now and some
    friends sharing their spot, on A open the invite screen from the friend map with one friend picked → that friend
    is first (ticked), then up to 5 more: friends who are down now first (with "🟢 Down now · …"), then friends on the
    map ("🗺️ On the map"), never the picked friend twice, then a small **See all friends (…)** button with the number
    of friends. Tick one of the suggestions → it stays where it is, and the line over Send names who's invited ("📍 B
    and C", "📍 B and 2 more"). Tap **See all friends** → everyone shows, with a search box under the picked friends.
    Tap the search box → it moves up to the top of the screen, above the keyboard. Type part of a name or an @username
    (big or small letters) → only those friends show, but the ticked ones always stay; type something nobody has → "No
    friends match …". The ✕ clears it. Tap **Show fewer** at the bottom → the short list again, with everyone you
    ticked at the top. With 6 friends or fewer (use another account), all of them show straight away, with no button
    and no search box – and the same when **See all** would only show 1 or 2 more friends. With airplane mode on, the
    screen still works (the friends this phone already has show, just without "On the map").

Things the phones can't easily show, so the automated tests check them instead:
- Under-18s: friends who added an under-18 in one tap before friend requests needed the teen's OK (6 Nov) can't send
  that teen a pull up or get one from them – the same rule as Down now and lives (`tests/database/pull-up.test.mjs`).
- The time in the notification uses the time zone the friend's phone last told the server; without one it says
  "in about 2 hours" (`tests/database/pull-up.test.mjs`).
- The 10 pull ups and 60 people count the real send times of the last 24 hours, so sending just before and just after
  midnight can't double them (`tests/database/pull-up.test.mjs`).
- Deleting an account, and two people answering at the very same moment (`tests/database/pull-up.test.mjs`,
  `tests/database/concurrency.mjs`).
- Words someone sends straight into a report (only a made-up request can, not the app) start with "Written by the
  reporter:" – whatever the report is about (a person, a chat message, a post…) – so a "Pull up …" copy in a report
  that doesn't start that way was written by the server (`tests/database/pull-up.test.mjs`).
- Sending at the very moment a friend unfriends or blocks: either way round, that friend is never left invited
  (`tests/database/concurrency.mjs`). Two reports of the same pull up at the same moment (two phones) save one.
- **Pick a time** on a screen left open past midnight: a "Tomorrow 1:00 AM" picked at 11:40 PM and sent at 12:02 AM is
  still that 1:00 AM (and the screen calls it "Today" by then) – never the next night (`tests/frontend/pull-up.test.cjs`).
- On a small phone (320 points wide) the time line on the Inbox card can take two lines, so "· in 25m" is never cut
  off (`tests/frontend/pull-up.test.cjs`).
- The map's card: a short drag springs back, a long one or a quick flick folds it (counted from where the finger
  first touched the card), sideways moves never do, and how much room the zoom leaves follows the card's real height
  – also when the card is measured just before the friends' spots arrive. A finger that moves the map (or a pinch)
  stops the zoom from following the card, also right after the map's own zoom; on Android only what the map itself
  says counts (`tests/frontend/pull-up.test.cjs`, `tests/frontend/down-now.test.cjs`). Which friends the invite screen
  suggests, when it lists everyone, and the search (`tests/unit/pull-up-client.test.mjs`).

## Step 78 – Plans board 📋 (27 Nov)

Only after the owner has OK'd and applied `20270106000000_plans.sql`, and with the `testing` update. Before the
database change, the new update shows nothing new at all – check that first if you can: there is no 📋 at the top
left of Home, no 📋 at the top right of the friend map, no "Plans board 📋" row in My friends and no "New plans 📋"
switch in Settings → Notifications.

Until the `production` update is out too, App Store phones (builds 10 and 12) see nothing about Plans and get no
"posted a plan" notifications – use phones with the `testing` update for these checks.

Use three phones: A, B and C. A is friends with B and with C, but B and C are NOT friends with each other. D is a
fourth account that is nobody's friend: use a fourth phone, or do check 15 by logging out of C and logging in as D.
After the database change, open the updated app once on A, B and C (so their phones can get plan notifications).
Good to know: only the first 3 plans each person posts in 24 hours send a notification (later ones are posted
quietly) – the checks below are in an order that fits that.

1. **Find it**: on A, tap the **📋** at the top left of Home → "Plans board 📋" opens, with "What's the plan?" at the
   top. Go back. Open the friend map → the same **📋** in a dark round button at the top right opens it too. (My friends
   has no Plans board row any more – 28 Nov.)
2. **Post with no time** (A's 1st plan): on the board, tap **What's the plan?** → tap **🍕 Food** (it fills in the text
   box). (Typing your own words instead fades the ideas – a tap on one would do nothing – and clearing the box brings
   them back. The box grows to about 3 lines, and from 80 letters on shows "85/100".) Leave **No time** picked → under it: "No set time – it disappears in 24 hours." Tap **Post plan** → "📋 Plan
   posted! Your friends can see it." and the plan's page opens, with "Who's in (0)" and "Nobody's in yet."
3. **The notification**: B and C each get "📋 A posted a plan" with "🍕 Food". Tap it on B → the plan's page opens.
4. **I'm in**: on B, the plan's page has a big pink **🙌 I'm in** button across the card (on the board it's a small pink
   one). Tap it → "🙌 You're in! A will see it." and the button changes to an outlined **✓ You're in**. A gets
   "🙌 B is in" with "🍕 Food · 1 in so far", and A's page shows B under "Who's in (1)" by itself (no pull-down needed).
   Note the time: check 5 needs it.
5. **Names only for friends**: on C, open the plan (from the board or the notification) → "Who's in (1)" shows "+ 1
   more" (not B's name, because B and C aren't friends), and at the bottom "You only see the names of people who are
   your friends." (that line only shows when some names are hidden). Within 10 minutes of check 4, tap **🙌 I'm in** on C → A's page shows B and C, but A gets NO second
   notification.
6. **Take it back**: on B, tap **✓ You're in** → "👋 You're out of this plan." and the count goes down on A's page. Tap
   **🙌 I'm in** again → A gets no notification this time either.
7. **A plan with a time** (A's 2nd plan): on A, post "Gym at 6" with **In 30 min** (under it: "Today at … – it
   disappears then.") → B's notification ends with "· today at …" (B's own clock). On B's board it comes first under
   "FRIENDS' PLANS", with "⏰ Today at … · in 30m". Open it on B → "⌛ Disappears when it starts" (the time is only on
   the ⏰ line above). Back on A, start another plan and try **Pick a time**: tap **Today**,
   then hold **−** (it keeps going by itself) until the time is before now → red "That time is too soon or has passed – pick a later one." and **Post
   plan** is greyed out. Tap **Tomorrow** and **+** until it's later than now → red "Pick a time in the next 24 hours."
   and Post is greyed out. Go back without posting.
8. **No signal** (A's 3rd plan): on A, write a plan, turn on airplane mode and tap **Post plan** → "Not sure it went
   through 📶" with "Your signal dropped. Tap Post plan again to check – it won't be posted twice.", and "📶 Not sure it went
   through – tap Post plan to check. It won't post twice." The text and the time are faded and can't be changed now (taps on them do nothing). Turn
   airplane mode off and tap **Post plan** again → it's posted once, and B and C each get exactly ONE notification.
9. **It disappears at its time**: after the 30 minutes of check 7, pull down on the board on A, B and C → "Gym at 6"
   is gone everywhere, and its page (if it was open) says "This plan is over" with a **See other plans** button that
   goes back to the board.
10. **The Home dot, and the daily notifications** (A's 4th plan): on B, go to Home and stay there. On A, post one more
    plan → this time B and C get NO notification (A already posted 3 today). Wait up to a minute on B's Home (Home
    checks for new plans every minute while it's on screen) → a dot (and a ring) shows on B's **📋** by itself. On B,
    open the board → the plan is there. Go back to Home → the dot is gone.
11. **The setting**: on A, Settings → Notifications → turn off **New plans 📋**. On C, post a plan → A gets no
    notification, but the plan is on A's board. Turn the switch back on.
12. **Mute**: on A, press and hold C's chat on the Chat page → **🔕 Mute notifications**. On C, post another plan → A
    gets no notification (the plan is still on A's board). Unmute C again (**🔔 Unmute notifications**).
13. **Report**: on B, open one of A's plans → **⋯** at the top right → **Report** → pick a reason → "Thanks for telling
    us 💛" → **Not now**. In Supabase → Table Editor → **reports**, the newest row is about A, with type `user`, and its
    details start with "Plan" and say the words and the time. (Afterwards, mark that test report as `dismissed`.)
14. **Delete**: on A, open that plan → under the card there's a quiet **Delete plan** button (it's in **⋯** too) → tap
    it → "Delete this plan?" → **Delete** → "🗑️ Plan
    deleted" and the page goes back (it doesn't flash "This plan is over" first). It's gone from B's and C's boards,
    and nobody gets a notification. Look at the reports row from check 13 again → its details are still there.
15. **Strangers**: on D (see the top), open the board → nothing of A's plans anywhere (and no notifications).
16. **Blocking**: on B, open one of A's plans and tap **🙌 I'm in** (A sees B under "Who's in"). Then on B, block A
    (A's profile → **•••** → Block) → A's plans are gone from B's board, and on A, B is no longer under "Who's in" on
    that plan (and the count went down). Undo it in Settings → Blocked accounts → Unblock, then add each other again.
17. **Limits and words** (do this last – after it, A can't post plans for 24 hours):
    - With room for one more plan, put a slur in the text → "Plan not posted" with "That word isn't allowed on
      Peekaboo." (swearing is fine). A refused plan doesn't count.
    - Post until A has 3 plans up at once → the card at the top of the board says "You have 3 plans up – open one to
      delete it.", and tapping it says "You have 3 plans up".
    - Delete plans to make room and keep posting → the 11th plan in 24 hours (counting the ones above, also the
      deleted ones) says "You've posted a lot of plans today – try again tomorrow."
    - On B, on one of A's plans B hasn't touched yet, tap **🙌 I'm in** and **✓ You're in** again and again → the 11th
      change within 10 minutes says "Could not join the plan" (or "Could not leave the plan") with "Slow down – try
      again in a few minutes." Taking it
      back always works; after 10 minutes "I'm in" works again. A got only one "is in" notification for it.

Things the phones can't easily show, so the automated tests check them instead:
- Under-18s: friends who added an under-18 in one tap before friend requests needed the teen's OK (6 Nov) don't see
  that teen's plans, and the teen doesn't see theirs – the same rule as Down now, Pull up and lives
  (`tests/database/plans.test.mjs`).
- A plan with no time disappears exactly 24 hours after it was posted, and one with a time exactly at its time, even
  before the hourly tidy-up (`tests/database/plans.test.mjs`).
- The 10 plans and 3 notifications count the real post times of the last 24 hours, so posting just before and just
  after midnight can't double them (`tests/database/plans.test.mjs`).
- Phones without the update never get "posted a plan" (`push_tokens.can_plans`, `tests/database/plans.test.mjs`).
- Deleting an account, many friends tapping "I'm in" at the very same moment, and "I'm in" at the very moment of an
  unfriend or block (it is always taken off) (`tests/database/plans.test.mjs`, `tests/database/concurrency.mjs`).
- Words someone sends straight into a report (only a made-up request can, not the app) start with "Written by the
  reporter:" – whatever the report is about (a person, a chat message, a post…) – so a "Plan …" copy in a report that
  doesn't start that way was written by the server (`tests/database/plans.test.mjs`).
- With more than 200 friends' plans up (an adult with hundreds of one-tap friends), your own plans and a plan someone
  just posted are never the ones left out, and a plan opened from a notification is looked up by its id
  (`tests/unit/plans-client.test.mjs`, `tests/integration/postgrest.mjs`).
- **Pick a time** on a screen left open past midnight still posts the time that was picked
  (`tests/frontend/plans.test.cjs`). On a small phone the card's time line can take two lines, so "· in 2h" is never
  cut off. While typing, **Post plan** sits just above the keyboard (`tests/frontend/keyboard-safe.test.cjs`).

## Step 79 – Group chat polls 📊 (27 Nov)

Only after the owner has OK'd and applied `20270107000000_group_polls.sql`, and with the `testing` update. Before the
database change, the new update shows nothing new – check that first if you can: in a group chat, the message box has
🚩 and 😊 but no 📊.

Use four phones in a group chat called "Squad" that A made: A, B and C have the `testing` update. D is an App Store
phone (build 10 or 12) WITHOUT the update, in the same group. E is a fifth account that is not in the group (or log
out of C and log in as E for check 14).

1. **Find it**: on A, open Squad → in the message box there are three small buttons: **📊**, then **🚩**, then **😊**. The
   box says "Message…" on one line (also on the smallest phone you have – there the three buttons are a little smaller).
   An empty Squad says "Text, send a photo 📷 or a voice note 🎤, make a poll 📊, or dare everyone 🚩." Type a letter →
   the three buttons step aside. Delete the letter → they're back. Go back to the
   Chat page and open Squad again → 📊 is there straight away (it doesn't pop in a moment later and push 🚩 aside).
2. **Make one**:
   - Tap **📊** → a sheet "📊 Make a poll" slides up, with "One vote each (you can change it). Everyone sees the totals
     live – nobody sees who voted for what." **Send poll** is grey.
   - Question "Where should we eat?" → tap the keyboard's **Next** → the cursor goes to Option 1 (no new line). Type
     **Pizza**, **Next**, **Tacos** (on the last option the key says **Done**). Tap **Add option** → a third box, with
     the cursor already in it: type **Sushi**.
     Tap **Add option** again → a fourth box, and the "Add option" row is gone (4 is the most). Tap the **✕** next to
     the fourth box → it goes, and "Add option" is back.
   - Tap **Send poll** → "Poll sent to the group 📊", the sheet closes, and the poll shows in the chat as a card with
     "📊 POLL", the question, the three options and "No votes yet – tap to vote".
3. **Notification**: B and C each get "👯 Squad" – "A: 📊 Poll: Where should we eat?". Tap it on B → the chat opens.
4. **Vote**: on B, tap **Pizza** → a ✓ and a purple border on Pizza, its bar fills, and under the card "1 vote · Tap
   again to undo" (on one line). Options of up to 40 letters always show in full, never cut off with "…". On A and C the count changes by itself (no pull-down needed). A gets no
   notification for the vote.
5. **Change and take back**: on B, tap **Tacos** → the vote moves (Pizza 0, Tacos 1). Tap **Tacos** again → it's
   taken back and the card says "No votes yet – tap to vote" again.
6. **Anonymous**: B and C each vote. On A, the card only shows numbers – never who voted for what (only your own ✓).
7. **Old app**: on D, the poll is a normal message:
   "📊 Poll: Where should we eat?" / "• Pizza" / "• Tacos" / "• Sushi" / "Reopen or update Peekaboo to vote". No empty bubble,
   no crash, and votes from the others don't change it. On D's Chat page, Squad's line says "A: 📊 Poll: Where should
   we eat?". D got the notification too.
8. **Sheet checks** (on A, tap 📊 again):
   - Options "Pizza" and "pizza" → Send poll → red "Two options are the same – change one." and nothing is sent.
   - A slur in the question or an option → red "That word isn't allowed on Peekaboo." and nothing is sent (swearing is
     fine).
   - Only one option filled in → **Send poll** stays grey.
   - The question stops at 120 characters (the counter says 120/120), and an option at 40.
   - On the smallest phone you have: fill in all 4 options with two the same and tap **Send poll** while the keyboard
     is up → the keyboard goes away and the red line shows just above **Send poll** (you don't have to scroll to see
     it).
   - Close the sheet by tapping the dark part above it → open it again → what you typed is still there.
9. **Close**: on A, press and hold the poll card → **📊 Close poll** → "Close this poll?" – "Nobody can vote after this.
   The results stay in the chat." → **Close poll** → "Poll closed 📊". The card now says "📊 POLL · CLOSED" (in grey) and
   "Closed · n votes", its border turns from purple to grey, and the option with the most votes is in bold with a 🏆
   (both on a tie) – also when it's your own pick. On B, the options can't be tapped any more, and
   B's press-and-hold menu has no "Close poll" (only the person who made it can close it).
   - **Missed close**: before A closes a poll, B opens Squad and locks the phone. A closes it, and C votes. B unlocks
     with Squad still open → within a moment the card says "📊 POLL · CLOSED" with C's vote in the count, by itself
     (the chat loads again when you come back to the app). If it ever still looks open, tap an option → "Vote not
     saved – This poll is closed" and the card changes by itself (tapping again doesn't keep giving the same message).
10. **Reply and pin**: on B, press and hold the poll → **↩ Reply** → the reply box says "📊 Where should we eat?". Send
    a reply → its quote says the same. Press and hold the poll → **📌 Pin to the top** → the banner at the top says
    "A: 📊 Where should we eat?". Unpin it.
11. **Mute**: on B, Squad's **•••** → **🔕 Mute group chat**. On A, make another poll → B gets no notification, but the
    poll is in the chat. Unmute it again.
12. **Block**: on C, block A (A's profile → **•••** → Block) → A's polls are gone from C's chat, and when A makes a new
    poll C gets no notification. Undo it in Settings → Blocked accounts → Unblock, then add each other again.
13. **Leave**: on C, vote on an open poll, then leave Squad (**•••** → **🚪 Leave group**) → on A, that poll's count
    stays the same (C's vote still counts – on purpose, so nobody can tell what C voted from a number going down).
    The closed poll from check 9 doesn't change either. Add C back afterwards in **✏️ Change name & people** → C's ✓
    is still on their option, and C can move it or take it back again.
14. **Not in the group**: on E, there's no Squad and nothing of its polls anywhere, and no notifications.
15. **Weak signal**: on A, turn on airplane mode and make a poll → a faded "Sending…" bubble with "📊 …" shows at once.
    Turn airplane mode off → it goes in once (on B there is exactly one new poll, and one notification).
16. **Slow down** (near the end – after it, A has to wait 10 minutes): on A, make 5 polls quickly (the ones above
    count if they were in the last 10 minutes). The 6th shows as a red "Couldn't send" bubble, with its question easy
    to read (also in the light theme) → tap it → "Slow down! You've made lots of polls – try again in a few minutes. 🙏"
    with **Try again** and **Delete**. Tap **Delete**.
17. **Report and delete**: on B, press and hold A's poll → **Report** → pick a reason → "Thanks…". On A, press and hold
    it → **Delete for everyone** → it's gone for everyone (also on D). Delete the other test polls the same way.
18. **VoiceOver** (an iPhone, if you can): Settings → Accessibility → VoiceOver on. In Squad, swipe through an open
    poll → the label is read as "Poll" (not spelled out), and each option on its own, like "Pizza, 1 vote, your vote",
    then a hint "Votes for this option" (or "Takes your vote back"); a closed poll's winner says ", most votes".
    Double-tap one → it votes. Turn VoiceOver off again.

Things the phones can't easily show, so the automated tests check them instead:
- Nobody can make a poll, change the totals or vote around the app (straight to the server), and the totals are always
  counted again from the votes, never added up (`tests/database/group-polls.test.mjs`,
  `tests/integration/postgrest.mjs`).
- The same account in Squad on two phones (or a phone and an iPad): moving a vote on one moves the ✓ on the other
  within a second or so, so tapping there never takes back the vote by mistake (`tests/frontend/group-chat.test.cjs`).
- The votes themselves never go out as live updates (only the totals on the message do), so who voted is never sent
  to anyone's phone (`tests/database/group-polls.test.mjs`).
- The 30 vote changes in 10 minutes (taking a vote back always works), a poll sent twice after a lost answer staying
  one poll with one notification, and deleting an account or leaving at the very moment someone votes
  (`tests/database/group-polls.test.mjs`, `tests/database/concurrency.mjs`, `tests/unit/outbox.test.mjs`).
- Being taken out of the group by its maker (and added back) doesn't change any total, a closed poll's totals stay
  when a voter deletes their account, and someone who can't see a poll gets the same "This poll is gone" whether it
  still exists or not (`tests/database/group-polls.test.mjs`).
- The notes behind the limits are deleted by the hourly tidy-up once they're a day old, also for someone who never
  makes a poll or votes again (`tests/database/group-polls.test.mjs`).
- The migration works on the live database as it is now, without the other new features
  (`tests/database/group-polls.test.mjs`).

## Step 80 – Swipe right to reply ↩ (29 Nov)

No database change. Only with the update that has it (not published yet – after the owner says so, it goes to
`testing` first). Use two phones, A and B, that are friends and in a group chat "Squad" together. Send a few texts
both ways first, plus a peek, a voice note and a sticker. In Squad, also send a photo, a poll and a dare.

1. **Their message**: on A, open the chat with B. Put your finger on one of B's texts and drag it to the right → the
   bubble follows your finger a little and a small **↩** in a circle fades in on the left. Keep going → a light tick
   (buzz). Let go → the bubble springs back, the bar "↩ Replying to B" with B's message shows above the box, and the
   keyboard comes up. Type "yes!" and send → your message shows B's text quoted above it, like a reply from the hold
   menu.
2. **Your own message**: drag one of your own texts to the right → "↩ Replying to yourself". Tap the **✕** on the bar
   → the reply is cancelled.
3. **Not far enough**: drag a message a little to the right and let go before the tick → it springs back and nothing
   happens (no bar, no keyboard).
4. **Left does nothing**: drag a message to the left → it doesn't move.
5. **Pull hard**: drag a message far to the right → it stops after a short way (it never slides off the screen), and
   springs back when you let go.
6. **Scrolling still works**: scroll the chat up and down with your thumb on the messages, also a bit slanted →
   it scrolls as before and the messages never jerk sideways.
7. **Holding still works**: press and hold a message → the menu opens as before, with **↩ Reply** in it.
8. **Taps still work**: tap a new peek → it opens; tap a voice note → it plays; tap a sticker or a reaction chip →
   the same as before. On a dare card, **Do it · send proof** and **Already did it? Tap ✅** still work.
9. **Kinds of messages**: a peek, a voice note, a sticker and a dare card each swipe to reply too. The "📸 … took a
   screenshot" line doesn't move.
10. **Group chat**: in Squad, do checks 1–8 again: B's message → "↩ Replying to B", yours → "↩ Replying to
    yourself". A photo (tap → it still opens big), a voice note, the poll (tap an option → it still votes; swipe it →
    "↩ Replying to …" with "📊 …"), the dare (**Do it · post proof** still works) and the Legit / Cap buttons. A Guess
    Who card doesn't move, and its guess buttons still work.
11. **Going back**: on an iPhone, swipe in from the very left edge of the screen → you go back to the Chat page as
    before (it doesn't start a reply). On Android with swipe navigation, swipe in from the left edge → back as before.
12. **Looks**: with a chat background (Peekaboo+ ⭐, chat **•••** → 🎨), in the Light theme and in Dark, the ↩ circle is
    easy to see while you drag, and it turns **pink** (with a white ↩) at the tick – let go then to reply. Drag your
    own message (on the right): it slides toward the right edge and the ↩ shows on the far left – check that this
    feels OK (the reviewers left it as it is, like WhatsApp; tell the developer if it looks wrong).
13. **Not friends**: in a chat with someone who isn't your friend any more ("You need to be friends to chat."),
    messages don't move when you drag them.
14. **VoiceOver** (an iPhone, if you can): Settings → Accessibility → VoiceOver on. In the chat, tap a message once,
    then swipe down (or up) → "Reply" → double-tap → the reply bar shows and the keyboard comes up. Pressing and
    holding a message still has **↩ Reply**. On Android with TalkBack, the message's actions (swipe up then right, or
    a three-finger tap) list **Reply**. In Squad, a **poll**: tap its question once → swipe down → "Reply" (the options
    are still read one by one, and still vote). Turn it off again.

Things the phones can't easily show, so the automated tests check them instead:
- Only a drag to the right past the reply point replies: a short one, one to the left, one the phone stopped, or one
  that came back before letting go never does, and the tick comes once each time you pass it
  (`tests/frontend/swipe-to-reply.test.cjs`).
- Both chats reply to the swiped message, put the keyboard up, send the reply with the text, and only let you swipe
  the messages the hold menu lets you reply to (`tests/frontend/chat.test.cjs`, `tests/frontend/group-chat.test.cjs`).

## Step 81 – See who's online 🟢 (29 Nov; how long ago for 2 days: 30 Nov)

Only after the owner has OK'd and applied `20270108000000_online.sql`, and with the update that has it (not
published yet – it goes to `testing` first). Before the database change, the new update shows nothing new at all: no
green dots, nothing under names in chats, and no "Show when I'm online" switch in Settings – check that too if you can.

Checks 17–23 (30 Nov, owner: "it should show how long ago the user was on the app") also need
`20270110000000_online_two_days.sql` applied, and the update that has it. Without that file the new update shows
"Active …" for the last hour only, as before.

Use two phones that are friends (A and B), plus a third account C that is NOT a friend of A.

1. **The dot in the Chat list**: open Peekaboo on A and leave it open. On B, swipe to the Chat page → A's picture has a
   small green dot on its bottom-right edge (with a dark ring round it, so it looks cut into the picture). Friends who
   haven't had Peekaboo open in the last 3 minutes have no dot.
2. **My friends**: on B, open Settings (profile → ⚙️) → **My friends** → A's picture has the green dot there too.
   Friend requests and "Waiting for them" never have one.
3. **In the chat**: on B, open the chat with A → under A's name at the top it says **Online now** in green. If you
   two have a dare streak, it's on the same line as just "· 🔥 3" ("Online now · 🔥 3"; since 30 Nov the words "dare
   streak" only show when there's no "Online now" / "Active …" line). When A is typing, it says "typing…" instead,
   as before.
4. **Going away**: on A, close Peekaboo (or go to the home screen). Keep B's chat with A open → within about 4
   minutes "Online now" turns into a grey **Active 3m ago**, and it keeps counting ("Active 4m ago"…) while you look.
   The green dot in B's Chat list goes too. After an hour it says **Active 1h ago** (then 2h, 3h…), from the next day
   **Active 1d ago**, and 2 days after A last had Peekaboo open, nothing shows under A's name at all.
5. **Coming back**: open Peekaboo on A again → within about a minute B sees "Online now" and the dot again (B's
   screen asks every minute; pull down the Chat list to see it at once).
6. **Group chats**: open a group chat with A in it → nothing about who's online (no change).
7. **Strangers never see it**: on C, look at the Chat page and My friends → no dot for A (C isn't A's friend). Then
   the request case: on A, turn on Settings → **Private account**. On C, find A and tap **Add** → "Requested". C still
   sees no dot for A. On A, decline C's request and turn **Private account** off again.
8. **The switch**: on A, Settings → **Privacy & safety** → **Show when I'm online** is on, with the line "Friends see
   a green dot on your picture when you're on Peekaboo, and how long ago you were on (up to 2 days). Turn it off and
   you won't see theirs either." (the words before 30 Nov stopped after "on Peekaboo"). Turn it off →
   "🙈 You're hidden – and you won't see who's online". Now, with Peekaboo open on both phones:
   - on B, A has no dot and nothing under the name in the chat (within about a minute);
   - on A, B has no dot either, and B's chat shows nothing under the name – fair both ways.
   Turn it back on → "🟢 Friends can see when you're online", and within about a minute both phones show the dots
   again (on B, pull down the Chat list: A's dot is back straight away – A's phone says "I'm here" as soon as the
   switch goes back on).
9. **Ghost mode is separate**: on A, open the friend map → **Hide me**. On B, A still has the green dot (ghost mode only
   hides you on the map). Then on A, turn **Show when I'm online** off: A's map setting doesn't change. Put both back.
10. **Blocking**: on B, block A (A's profile → **•••** → Block) → B sees nothing about A any more, and A sees nothing
    about B. Unblock and add each other again afterwards.
11. **Looks**: in the Light theme, with a Peekaboo+ theme and with a story ring on the picture, the dot is easy to see
    and sits on the edge of the picture (not hiding the face). With a bigger text size (phone settings), if "Online
    now · 🔥 3" doesn't fit on one line, "· 🔥 3" moves to the line below (never cut).
12. **Screen readers** (if you can): with VoiceOver or TalkBack on, a chat row with the dot reads "… Online now …",
    and in My friends "Open @… . Online now". A pinned chat with the dot still says "Pinned" (a muted one "Muted").
    A chat row with a small "3h" reads "… Active 3 hours ago …" (never just "3h", and never "5 meters" for "5m"), and in
    the chat the line under the name reads "Active 3 hours ago".
13. **Small phone** (an iPhone SE, or the smallest Android you have), in B's chat with A while you two have a dare
    streak of 10 or more: "Active 23h ago · 🔥 12" stays between A's picture and the **•••** button, whole (never
    "🔥 1…", never "12 d…"). With the biggest text size, "· 🔥 12" moves to a line of its own under "Active 23h ago"
    (which may end in "…"), never under the button – and A's picture never covers the back button.
14. **The one-time card**: the first time each account opens the Chat page after the update (once the database change
    is live), a card at the top says "🟢 New: friends can see when you're on Peekaboo" with **Got it** and **Turn it
    off**. **Got it** → the card goes and the switch stays on. On a second account: **Turn it off** → "🙈 You're hidden
    – and you won't see who's online", and in Settings the switch is off. Close and reopen Peekaboo → the card never
    comes back on that phone. If you already changed the switch in Settings, the card never shows. Its words (30 Nov):
    "Your friends see a green dot on your picture while you have Peekaboo open, and how long ago you were on (like
    "Active 3h ago") for up to 2 days…". **Shown once more**: on an account that tapped **Got it** on the first card
    (29 Nov) with the switch still on, after the update the card comes back once with the title "🟢 New: friends can
    see how long ago you were on" – **Got it** and it never comes back. An account with the switch off never sees it.
15. **Control Center doesn't blink**: with B's chat with A open, on A pull down Control Center (or Notification
    Center) for a second and let it go, a few times over 5 minutes → B keeps showing **Online now** the whole time.
16. **A wrong clock**: on B, turn off automatic date & time and set the clock 5 minutes fast → A (with Peekaboo open)
    still shows **Online now** on B. Put the clock back to automatic.
17. **How long ago in the Chat list** (30 Nov): on A, close Peekaboo. On B, about 4 minutes later, A's row in the
    Chat list has no green dot on the picture, and a small grey dot and a small grey **4m** right after A's name (after
    the 🎂 on A's birthday, before the 📌 and the muted bell). It counts up while you look (5m, 6m… – a new number can
    come up to half a minute late). The grey line under the name ("Received · 2d") is still about the last message,
    as before; the grey dot makes the "4m" read as "on Peekaboo 4 minutes ago", not as the message's time.
18. **Hours and days**: leave Peekaboo closed on A. A few hours later B's Chat list shows **3h** next to A's name and
    the chat says **Active 3h ago** under it; the next day **1d** and **Active 1d ago**. Two days after A last had
    Peekaboo open, nothing at all (no "1d", nothing under the name). Open Peekaboo on A → within about a minute B sees
    the dot and "Online now" again, and the "1d" is gone.
19. **Only where it should be**: a friend with the green dot never has a "3h" next to the name. Group chat rows never
    show one. **My friends** only ever shows dots – never "3h". Strangers and requests (check 7) see nothing, and with
    **Show when I'm online** off (check 8) there's no "3h" either way.
20. **Looks**: on the smallest phone you have, with the biggest text size, a friend with a long name, 🎂, 📌 and muted:
    the name ends in "…" (and still shows a few letters), and the "● 3h", 📌 and bell all stay in the row (never
    pushed off or under the ›; the 🎂, "3h" and 📌 grow only a little with big text). In Light and in Dark the "● 3h"
    is quiet grey and still easy to read, and it doesn't look like part of the name.
21. **The App Store app** (if you have a phone with it, after the database change): it still shows "Active 5m ago" for
    the last hour only, and nothing older – nothing breaks.
22. **No signal**: on B, with the Chat list open and some friends showing a dot or "3h", turn on airplane mode for 11
    minutes (stay on the Chat page) → after 10 minutes the dots and the "3h"s go (B can't know any more – a friend
    might be on right now). Turn airplane mode off → within about a minute they're back.
23. **Camera page stays smooth**: with 10+ friends who were on in the last hour, swipe to the Camera page and use a
    face filter for a minute → nothing stutters (the Chat list isn't drawn again while it's not on screen).

Things the phones can't easily show, so the automated tests check them instead:
- Friends only, never strangers, requests, blocks (either way), banned accounts or older one-tap adds of under-18s;
  the switch off hides it both ways and deletes the saved time; at most one save every 30 seconds; only the last 47
  hours (60 minutes before `20270110000000_online_two_days.sql`), with every rule the same for older times; deleting
  an account deletes both rows (`tests/database/online.test.mjs`, and over real HTTP in
  `tests/integration/postgrest.mjs`).
- Every label at its edge: "Online now" up to 2m59s, "3m" at 3 minutes, "59m", "1h" at an hour, "23h", "1d" at 24
  hours, still "1d" at 46h59m, nothing at 47 hours; screen readers hear whole words ("Active 5 minutes ago", "Active
  1 day ago"); the words are drawn again when they change, at most 30 seconds late and at most twice a minute even
  with 40 friends, only while the screen is on screen, and a one-on-one chat only for that friend; a copy with no new
  answer for 10 minutes isn't shown; the App Store app's code (commit `81b714a`) still hides anything older than an
  hour (`tests/unit/online-client.test.mjs`). The one-time card shows once more after "Got it" on the first card
  (`tests/unit/online-notice.test.mjs`). The Chat list's "● 3h": not for online friends or group rows, the row's
  screen-reader words, the name giving way first, the 🎂 / "3h" / 📌 growing only a little; the chat's "🔥 12" never
  cut (`tests/frontend/online.test.cjs`).
- "I'm here" racing the switch going off never leaves a time behind (`tests/database/concurrency.mjs`).
- "How long ago" comes from the server's clock; a banned account sees nobody; the hourly tidy-up keeps no time longer
  than 2 days (`tests/database/online.test.mjs`).
- A friend with the app open never blinks to "Active Xm ago" after Control Center or Face ID, whatever the timing,
  and a phone whose clock is wrong still shows it right – two pretend phones run the real code minute by minute
  (`tests/unit/online-client.test.mjs`).
- One "I'm here" timer for the whole app that stops in the background and when you log out; screens ask every minute
  only while they're on screen; before the database change it asks again only every 10 minutes and shows nothing
  (`tests/unit/online-client.test.mjs`, `tests/frontend/online.test.cjs`).

## Step 82 – Friends' birthdays 🎂 (29 Nov)

Only after the owner has OK'd and applied `20270109000000_birthdays.sql`, and with the update that has it (not
published yet – it goes to `testing` first). Before the database change, the new update shows nothing new at all: no
card, no 🎂, no "Birthdays today" and no birthday switch in Settings – check that too if you can.

You need a birthday that is **today** to see the 🎂. The birthday can't be changed in the app (it's saved once), so use
a test account whose birthday is today: make a new test account and type today's day and month (any year that makes
it 13 or older), or ask the developer to set a test account's birthday to today in Supabase. Use that account (A), a
friend of A (B), and a third account C that is NOT a friend of A.

1. **The one-time card**: on A, swipe to the Chat page → at the top: "🎂 Let your friends know when it's your
   birthday?" with the line "On your birthday, your friends see 🎂 next to your name. They never see the year or your
   age." and two buttons, **Yes, show it** and **No thanks** (and a small ✕).
2. **"No thanks"**: tap it → the card goes, and a message says "No problem – your birthday stays hidden. You can change
   this in Settings." Close and reopen Peekaboo → the card doesn't come back. Log in on another phone → it doesn't
   come back there either. On B: no 🎂 for A anywhere.
3. **The switch**: on A, Settings → **Privacy & safety** → **Let friends know when it's my birthday** (pink gift icon) is **off**,
   with the same line under it. Turn it on → "🎂 On your birthday, your friends see 🎂 next to your name". Under
   Account, the Birthday row now says "… · friends only see 🎂 on the day".
4. **What B sees** (pull down the Chat list to see it at once):
   - at the top of the Chat page, **🎂 Birthdays today** with one short line for A: A's picture, "A's name 🎂" and a
     small pink **🎉 Say hi** button on the same line;
   - a 🎂 next to A's name in the Chat list, in **My friends**, and at the top of the chat with A (next to the name).
   B never sees A's birthday date, the year or A's age anywhere.
5. **🎉 Say hi**: on B, tap it → the chat with A opens with "Happy birthday! 🎂" already typed in the box.
   Nothing is sent until B taps send. B can change the words first. Go back and open the chat with A from the Chat
   list → the box is empty (as before).
6. **Strangers never see it**: on C, look at the Chat page and search for A → no 🎂, no "Birthdays today". A friend
   request that hasn't been accepted doesn't show it either.
7. **Turning it off**: on A, turn the switch off → "🙈 Your birthday stays hidden". On B, pull down the Chat list →
   the 🎂 and "Birthdays today" are gone.
8. **Yes on the card**: with a second test account whose birthday is today and who hasn't answered yet, tap **Yes, show
   it** on the card → "🎂 Done! On your birthday, your friends see 🎂 next to your name", the card goes, and the switch
   in Settings is on.
9. **No birthday saved**: an account without a birthday never sees the card. In Settings the switch's line ends with
   "Add your birthday first (Account → Birthday)." Turn the switch on → it stays off and asks "Add your birthday
   first 🎂" with **Not now** / **Add birthday** (no "friends see 🎂" message). **Add birthday** opens the birthday
   screen ("Only you see the date (friends only see 🎂 on the day, if you turn that on)…"); after saving it, back in
   Settings the switch turns on normally.
10. **The day after**: leave B's Chat page open past midnight (or change B's phone date to tomorrow and reopen
    Peekaboo) → A's 🎂 and "Birthdays today" go. Changing the phone's date by more than a day shows nothing at all
    (the server only takes today's date, give or take a day).
11. **18+ things don't change**: an adult test account still sees the public chat and hit ups whether the switch is on
    or off; a teen account still doesn't.
12. **Looks**: in Light and Dark, with a Peekaboo+ theme, with a long name and with a bigger text size, the card and
    "Birthdays today" fit on a small phone (with 3 birthdays you still see chats below), the 🎂 stays next to the
    name (a long name is cut off with "…", not the 🎂), and the button text isn't cut off. With the biggest text on a
    small phone, **🎉 Say hi** moves under the name (on the right) so the name still shows. On the card, **No thanks**
    looks like a button (it has an outline), not plain words. With VoiceOver or TalkBack, a chat row with the 🎂 reads
    "… Birthday today …", and each **🎉 Say hi** says who it's for ("Say happy birthday to A").
13. **A long name on a small phone**: on the smallest phone you have, open the chat with a friend whose name is long
    (e.g. "Bartholomew Montgomery-Fitzgerald III") on their birthday → the name ends in "…" with the 🎂 right after it,
    nothing runs under the **•••** button, and their picture doesn't cover the back button.
14. **Answer, then straight back**: on a test account that hasn't answered, go to Settings and turn the switch on,
    then go straight back to the Chat page → the one-time card doesn't come back.

Things the phones can't easily show, so the automated tests check them instead:
- Off unless you turn it on; friends only – never strangers, requests, blocks (either way), banned accounts or older
  one-tap adds of under-18s; only friend ids come back (no date, no year, no age); a date more than a day from the
  server's is refused; 29 February shows on 28 February in other years; deleting an account deletes the setting; the
  18+ rules don't change (`tests/database/birthdays.test.mjs`, and over real HTTP in `tests/integration/postgrest.mjs`).
- The phone's own date; a new day forgets yesterday's 🎂; a late answer for another day or account is dropped; an
  older check can never bring the one-time card back after you answered; before the database change it asks again
  only every 10 minutes and shows nothing (`tests/unit/birthdays-client.test.mjs`, `tests/frontend/birthdays.test.cjs`).
- A banned account sees nobody's 🎂 (`tests/database/birthdays.test.mjs`).

## Step 83 – Keyboard swipe, several photos at once, double-tap ❤️, names open profiles (29 Nov)

Needs two phones (A and B, friends) and a group chat "Squad" with both in it. No database change.

1. **Keyboard swipe (the bug from the group chat)**: on A, open Squad and tap the message box so the keyboard is up.
   Swipe down on the messages → the keyboard goes away at once and the message box slides down with it. There is no
   empty block left between the message box and the keyboard while your finger is still down. Same in a one-on-one
   chat, in a post's comments and in the public chat.
2. **Several photos, group chat**: in Squad tap the pink 📷, then the pictures button (bottom left). The Photos picker
   now lets you pick up to 10, with a number on each. Pick 3 → "Send 3 photos?" → **Send** → you're back in the chat
   with three "Sending…" pictures, and on B they arrive in the order you picked them, as normal photos (they stay).
3. **Cancel**: do it again and tap **Cancel** → nothing is sent and you're still on the camera.
4. **One photo**: pick just 1 → the editor opens as before (text, stickers, crop).
5. **Several photos, one-on-one chat**: the same from a chat with B → the photos arrive as "New photo · tap to view"
   (they don't disappear).
6. **A video that's too long**: pick 2 photos and a video over 30 seconds (60 with Peekaboo+) → the question says
   "1 video is left out: videos can be up to 30 seconds and 30 MB." and the two photos still go.
7. **Still one at a time**: a dare proof camera ("Do it · post proof"), Guess Who mode and the public chat's camera
   only let you pick one.
8. **Double-tap ❤️ in a group chat**: on B, double-tap one of A's texts → a ❤️ shows under it (on A too, within a
   moment). Tap the message once → the ❤️ is taken back (tapping the ❤️ under it does the same). Double-tap a
   photo → ❤️, and the photo does not open; one tap still opens it (after a tiny pause), also when it has your ❤️ –
   take that one back by tapping the ❤️ under it.
9. **Double-tap ❤️ in a one-on-one chat**: the same on a text, a sticker or a dare card (one tap takes it back). A
   peek or photo pill still opens on the first tap.
10. **Double-tap to like a post**: open a post full screen (tap it on a profile) and double-tap the photo → a big
    heart pops up and the heart under it fills in. Double-tap again → it stays liked. Pinching still zooms, and a
    double tap while zoomed in zooms back out. Same on a video post. (Home already had double-tap to like.)
11. **Double-tap to like a comment**: in a post's comments, double-tap a comment → its heart fills in.
12. **Names open profiles**: in Squad, tap the name above someone's message → their profile opens. Tap their small
    picture → their story if they have one, otherwise their profile. In a one-on-one chat, tap the name at the top →
    their profile.
13. **Reply bubble (the owner's screenshot)**: reply to a long message with a short one ("ok") → your bubble is only
    as wide as "ok", on your side, under the quote. It is not stretched to the quote's width. Dare cards and polls
    are still full width.

## Step 84 – World map 🌍, part 1: place title, whole world, rough area, the intro, check-ins 📍 and My map 🏆 (30 Nov)

Needs the two database changes (`20270112000000_world_map.sql`, `20270113000000_check_ins.sql`) and the app update.
Use two phones that are friends: **A** is 18 or over (birthday saved), **B** is under 18 (birthday saved, 13–17).
Add a third account **C** that is nobody's friend for the "stranger" checks. Start with both A and B **hidden** on
the map.

1. **Intro (once)**: on A, open the friend map for the first time → three pages on the pink → purple background:
   "Your friends, on a map", "Exact spot or rough area", "Hide any time". Swipe or tap **Next**. **Not now** is on
   every page → tap it → the map shows, you're still hidden, and the phone never asked about location. Close the map
   and open it again → no intro.
2. **Intro before the phone asks**: on A, tap **Show me to my friends** → the pages show again → **Share my spot** →
   one card "Your phone will ask next" with only a **Continue** button → the phone's own location question → allow
   it → "👀 Your friends can see you now".
3. **Under 18**: on B, the second page says "Only your rough area". Go through it and share.
4. **Place title**: on A, the top left says the city you're in. Zoom out → the country → all the way out → **Earth**.
   Drag the map somewhere else and let go → the name changes about a second later. (Airplane mode: the last name
   stays.)
5. **Whole world 🌍**: tap 🌍 (top right) → the map zooms all the way out. On an iPhone it turns into a satellite
   picture of the Earth – **tell me whether it is a round globe**. Friends' bubbles are still on it. Tap ◎ → it
   flies back to you and the normal map is back. On A while hidden (and location allowed): ◎ still flies to you.
6. **Rough area (B)**: on A, look at B → a soft purple blob about 2 km wide with B's picture in the middle and
   "rough area · 5m" under the name – not where B really is. On B: Settings → **Only my rough area** is on and
   can't be switched; it says "That's how it is for everyone under 18."
7. **Rough area (A)**: on A, Settings → **Only my rough area** → on → "🌫️ Friends only see your rough area now". On
   B, A is now a blob too. Switch it off again → A is a dot at the real spot within a few seconds.
8. **Old spots**: (wait a day, or ask me to age one) a friend whose app wasn't opened for 24 hours is gone from the
   map, and comes back when they open the app.
9. **Check in (A)**: on the map tap **📍 Check in** → the camera says "CHECK IN · What are you up to?" and under the
   shutter is your spot (a place name, or your area) with **Change spot** → the list offers the place and "Just the
   area". It never offers a street address, a school, a daycare, a playground or a hospital. Take a photo (holding
   the shutter takes a photo too – no videos) → the editor → **Next** → "Check in": your photo, the spot, **Friends**
   or **Close friends** → **Post check-in** → back on the map with "📍 Checked in!".
10. **Check in (B)**: the same on B → **Change spot** only ever offers areas (no place names).
11. **Seeing it**: on B, the map has a pink "📍 …" pin for A's check-in (with "≈" if it's a rough one) → tap it →
    **Check-ins** opens with A's on top: the photo, "📍 place · area", "5m · 23h left". React with 🔥 → it's circled;
    tap it again → gone. **Reply** opens the chat with A. On A, the check-in says "🔥 B".
12. **Hidden**: on A, hide on the map, then check in → on B it's in the Check-ins list ("not on the map") with no
    pin on the map.
13. **Close friends**: on A, check in for **Close friends** with B not on the list → B doesn't see it at all.
14. **Stranger and blocked**: C sees no check-ins and no pins. On B, block A → A's check-ins are gone on B, and B's
    on A. Unblock and add each other again.
15. **Delete and report**: on A, **⋯** on your check-in → **Delete check-in** → gone on B straight away. On B, **⋯**
    on A's check-in → **Report** → pick a reason → "Thanks – we'll take a look 🙏" (it's in the reports as a report
    about A, with the check-in in the notes).
16. **10 a day**: the 11th check-in in 24 hours says "You've checked in 10 times today – try again tomorrow. 🙏".
17. **Empty list**: on C, open Check-ins → "Check in and show your friends what you're up to" with **New check-in**.
18. **My map 🏆**: on A tap **🏆 My map** → your own pink–purple map with your bubble, and three boxes: 📍 this week,
    🏙️ places, 🏆 ranking. Tap **places** → the cities of your check-ins, with **Clear my places**. Tap **ranking** →
    you and your friends on the map with this week's counts (C is not in it; a hidden friend is not in it). Hide A
    on the map → the ranking box shows "–" and "You're hidden on the map, so you're not in the ranking."
19. **After 24 hours**: yesterday's check-ins are gone from the list and the map.
20. **Light mode, big text, small phone**: Settings → Theme → Light, and the phone's largest text size → the intro,
    Check-ins, the Post step and My map still fit and can be read (things scroll instead of being cut off).
21. **VoiceOver** (an iPhone): the map title reads "Looking at Milton"; 🌍 is "See the whole world", ◎ is "Back to
    me"; a check-in pin reads "Bob checked in at …"; the ranking rows read "Number 1: Bob, 6 check-ins".
22. **Nothing else changed**: Pull up, Down now, Plans, the folding card, hiding on the map, chat cameras, stories
    and the online dots work as before.

Things the phones can't easily show, so the automated tests check them instead:
- With rough area on, the exact spot is never stored – not the one saved before, and none saved after – also when
  an older app writes the table itself (`tests/database/world-map.test.mjs`).
- A stranger, a waiting friend request, a blocked person (either way) and a banned account see no spot, no check-in
  and no check-in photo; the under-18 friends rule holds (`tests/database/world-map.test.mjs`,
  `tests/database/check-ins.test.mjs`).
- Under-18s: always rough, never a place name, and the server refuses "exact" (`tests/database/*.test.mjs`).
- Check-ins end after 24 hours, the photo then can't be opened, and the tidy-up and the daily cleanup remove the
  row and the file; the 10 a day; a send tried twice stays one check-in (`tests/database/check-ins.test.mjs`).
- The app and the database agree on which place names are fine (`tests/unit/place-names.test.mjs`).

## Step 85 – The drawn 3D globe 🌍 on the friend map, and 🌍 on the camera's map button (30 Nov)

> **Switched off (30 Nov, later):** the owner picked Apple's own 3D map instead – see Step 86. The drawn globe below
> is still in the code (`DRAWN_GLOBE_ON` in `GlobeViewSafe.tsx`), but 🌍 no longer opens it, so steps 2–16 here can't
> be done on a phone right now. Step 1 (the 🌍 on the camera) still holds.

Our own drawing (no pictures from anywhere else): a round Earth in space with a soft pink–purple glow, country
names and your friends' bubbles on it. It needs the app from TestFlight or the App Store (not Expo Go on an old
build). One phone is enough; two accounts A and B who are friends and both shown on the map make it nicer.

1. **The camera's map button**: on Home (the camera), the round button left of the shutter is now a 🌍. Tap it →
   the friend map opens, as before.
2. **Open the globe**: on the map tap **🌍** (top right). The map is replaced by a round Earth in space, facing where
   you are. The title says **Earth**, with "Spin it · Tap a place to go there" under it. The 🌍 button is pink, and the
   card at the bottom is folded down to its slim bar. The ball turns slowly by itself.
3. **Spin**: drag with one finger → the ball follows your finger, in every direction (it never flips over a pole).
   Flick it → it glides on a little and stops. Once you touch it, it stops turning by itself.
4. **Names and friends**: the big countries' names sit on their land and go round with the ball; near the edge
   they fade, and round the back they're gone. Your bubble (pink ring) and B's (purple; green if B is down now 🟢)
   sit where you are. Friends in about the same area share one bubble with a "+1".
5. **Pinch**: two fingers apart → the ball gets bigger and more country names show; together → smaller (it stops at
   a smallest size).
6. **Tap a place**: tap France → the globe closes and the normal map opens over France (about a country wide), and
   the title changes to match. The card is back the way you left it.
7. **Tap a bubble**: open the globe again, tap B's bubble → the normal map opens close in on B (Pull up, Down now
   and the bubbles work there as always).
8. **Pinch all the way in**: on the globe, pinch as big as it goes and let go → the normal map opens at the place
   that was facing you.
9. **🌍 again** on the globe → back to the normal map exactly as it was. **◎** on the globe → closes it and flies to
   you.
10. **Pinch out on the normal map**: with two fingers, zoom the normal map out as far as it goes → the globe takes
    over, facing where you were looking.
11. **The card on the globe**: tap the slim bar → the card opens over the bottom of the screen and the ball moves up
    to make room; fold it again → the ball moves back.
12. **Hidden**: with A hidden on the map, the globe still opens (facing where the map was looking) with B on it and
    no bubble for A.
13. **Rough area**: someone on "Only my rough area" has their bubble in the middle of their area on the globe too
    (never more exact than the normal map shows).
14. **Reduce Motion** (phone Settings → Accessibility → Motion): the globe doesn't turn by itself and doesn't glide
    after a flick; dragging and pinching still work.
15. **Light mode, big text, small phone**: the globe looks the same in Light (it's space); with the largest text the
    names stay small enough not to cover the ball; on a small phone the ball still fits between the title and the bar.
16. **VoiceOver**: 🌍 reads "See the whole world", and on the globe "Back to the map"; the globe reads "The whole
    world as a globe…"; a bubble reads "Bob. Opens the map here." and a double tap opens the map there.
17. **Nothing else changed**: the normal map, Pull up, Down now, Plans, check-ins 📍, My map 🏆, hiding on the map and
    chat cameras work as before.

Things the phones can't easily show, so the automated tests check them instead (`tests/unit/globe.test.mjs`,
`tests/frontend/world-map.test.cjs`):
- From 60 sides of the Earth, land is drawn where the flat map has land and sea where it has sea; every big
  country's name sits on its own land; land half round the back is cut off neatly at the ball's edge.
- A tap finds the right place under your finger; friends who are close together share a bubble.
- The globe is only loaded where the app has Skia; if it can't be drawn, 🌍 shows the world the old way (an iPhone:
  Apple's satellite globe; other phones: the flat map zoomed all the way out).

## Step 86 – One 3D map on iPhone (Apple's own globe), one check-in button, no My map button (30 Nov)

The owner: "a full 3D map that zooms in and out, full Earth… remove the flat map" and "less UI". An iPhone with the
app from TestFlight. (Android keeps its flat map: Google's map has no round Earth.)

1. **Open the map** (🌍 on the camera). It is Apple's 3D satellite map now – not the flat drawn one. It opens far
   out and flies in so everyone fits, as before.
2. **One zoom, Earth to street**: pinch out and out → the Earth becomes a round ball in space; the title says
   **Earth**. Pinch back in → down through the country and the city to your street, all in one go, no switch. The
   title follows ("Earth" → "Canada" → "Milton").
3. **Tilt and turn**: drag up or down with two fingers to tilt the map (buildings and hills stand up in places
   where Apple has them); twist two fingers to turn it.
4. **🌍** (top right) → flies all the way out to the whole Earth, over where you are. **◎** → flies back to you.
5. **Friends**: your bubble and your friends' bubbles sit on the map at every zoom, with their name and how long
   ago. Tapping a bubble still picks them for a Pull up 📍.
6. **Rough area**: a friend on "Only my rough area" has a soft purple halo round their bubble and "rough area"
   under their name. (The 2 km blob may or may not be drawn on Apple's 3D map – tell us which.)
7. **Check-ins – one button**: above the card there is ONE button, **📍 Check-ins** (with how many). No "Check in"
   button next to it and no **🏆 My map** button. Tap it → the list, with **New check-in** at the top.
8. **Check-in pins** still show on the map and open the check-in when tapped.
9. **Nothing else changed**: Pull up, Down now, Plans 📋, hiding on the map, the folding card and the intro pages
   work as before.
10. **Android** (if you have one): the map is the flat drawn one, 🌍 zooms it all the way out; the one **📍 Check-ins**
    button and no My map there too.

## Step 87 – DMs: camera roll button next to the message box, and saved pictures shown right in the chat (30 Nov)

Two phones, A and B, friends.

1. **The button**: open A's chat with B. Next to the message box, on the right, there is a **🖼️** (left of the mic).
   Type a letter → the 🖼️ steps aside for the Send button; clear it → it's back.
2. **One photo**: tap 🖼️ → pick one photo → it opens in the editor → Send → it's in the chat.
3. **Several**: tap 🖼️ → pick three (they get numbers 1, 2, 3) → "Send 3 photos?" → Send → all three arrive in that
   order. Cancel sends nothing.
4. **The picture is right there**: on both phones each of those photos shows as the picture itself in the chat – not
   a "Photo · tap to view" pill. Tap one → it opens full screen as before. Hold one → the usual menu.
5. **Opened**: when B has the chat open and the photo shows, A sees "Opened" under it without B tapping it.
6. **A saved peek**: A sends B a normal peek with the camera (view once) → on B it's a "New peek · tap to view" pill
   (NOT the picture). B opens it, holds it → **Save in chat 📌** → now it shows as the picture in the chat on both
   phones, with a small bookmark in its corner. **Unsave** → it goes back to a pill.
7. **A video from the camera roll**: shows its still picture with a ▶; tap → it plays full screen.
8. **The chat camera**: tap the camera button in the DM → the camera has no camera roll button any more (it's next
   to the message box now). A group chat's camera still has it.
9. **Nothing else changed**: peeks stay view-once, double-tap ❤️, swipe to reply, stickers, dares and voice notes
   work as before.

## Step 88 – Peek streak ⚡ (1 Dec)

Two phones, A and B, friends. Needs the database change `20270114000000_peek_streaks.sql` to be live (until then the
app shows nothing new).

1. **Day 1 – straight away**: A sends B a peek with the camera. Nothing yet. B sends A one back → the moment it is
   sent, **⚡ 1** shows next to the friend's name – in the Chat list and at the top of the chat – on both phones (the
   other phone may need the chat list pulled down, or a moment). (The owner, 1 Dec: "as soon as two people send
   peeks it's triggered right away" – the first version waited for day 2.)
2. **Day 2**: both send a peek again → **⚡ 2**. Friends who already swapped peeks on the days before the update start
   with the streak they have.
3. **What doesn't count**: a photo from the camera roll (the 🖼️ button), a text, a sticker, a voice note, a group
   chat. Only one of you sending a peek: that day doesn't count yet.
4. **One free missed day**: skip a whole day (nobody peeks). The next day the name shows **😴 2** – sleepy eyes: today
   is the last chance. Both send a peek → back to **⚡ 3**.
5. **It ends**: skip two days in a row → the number is gone. There is nothing to tap or buy to get it back; a new
   streak starts at ⚡ 1 the next time you both send a peek.
6. **A day starts at 5–6 in the morning** (10:00 UTC), not at midnight: a peek at 1 am still counts for the evening
   before.
7. **Well done**: when a streak goes up to 7, 30, 100 or 365 days, a small message says "⚡ 7 days! You and Sam are on a
   peek streak".
8. **No alerts**: no notification is ever sent about a streak (not "about to end" either).
9. **Private**: a third phone C sees nothing about A and B's streak. Block or unfriend → the streak is gone for both.
10. **Big text, small phone, VoiceOver**: the name ends in "…" before the ⚡ number is cut; a Chat list row reads
    "Sam. Peek streak, 12 days. …".
11. **Nothing else changed**: the 🔥 dare streak still shows on the line under the name; peeks, photos and chats work
    as before.

Things the phones can't easily show, so the automated tests check them instead (`tests/database/peek-streaks.test.mjs`,
`tests/unit/peek-streaks.test.mjs`, `tests/frontend/peek-streaks.test.cjs`): the day boundary, the free missed day
and the ending, that a streak problem never stops a message from sending, that nobody else can read the days, the
tidy-up, and that an account's days go when it is deleted.

## Step 89 – Copy a message, no more scratch-to-reveal, and change your date of birth (1 Dec)

**Copy 📋 (only in 1-on-1 chats and group chats)**
1. In a chat, hold a text message → the menu has **📋 Copy** right under Reply. Tap it.
   - It copies in one tap and says "Copied" – no share sheet opens (fixed 2 Dec). Paste it in another chat in
     Peekaboo, and in another app (Notes, Messages): the same words appear.
2. Paste it somewhere (Notes, another chat) → the same words.
3. Hold a peek, a photo, a sticker or a voice note → no Copy (there are no words).
4. The same in a group chat. In the public chat and in comments there is no Copy.

**Scratch and hold to reveal is gone**
5. On Home, a friend's drop that you may see (you posted yours) shows normally straight away – nothing to hold or
   scratch.
6. A drop you can't see yet is still blurred behind "Give a peek to get a peek".
7. Settings: there is no "Scratch to reveal drops" switch any more.

**Change your date of birth**
8. Settings → Account → **Birthday** shows your date and "tap to change". Tap it → "Change your date of birth 🎂",
   with the boxes filled in with the saved date. The button is off until you type a different date.
9. Type the right date → **Save my date of birth** → "Change it to …?" → **Change it** → "Date of birth changed 🎂",
   and Settings shows the new date.
10. Under 13, a date in the future, or 31 February → the button stays off and says why.
11. Change from 18+ to under 18 → the under-18 rules apply at once: the public chat and hit ups are gone, the friend
    map only shows your rough area ("Only my rough area" can't be switched off). Change back → they return.
12. An account with no birthday yet: Birthday opens "When's your birthday?" as before; the question before saving
    now says a mistake can be changed later in Settings.

## Step 90 – Search on Send to…, and Add your friends 👯 (2 Dec)

**Search on Send to…**
1. Take a photo → **Send to…** → under "Send to friends" there is a **Search friends** box. Type part of a name or
   username → only matching friends show. Friends you ticked stay ticked while you search (the button still says
   "Send to 2 friends"). The ✕ clears it. Nobody matches → "No friend called “…”".

**The Add your friends step (new accounts)**
2. Make a brand-new account. After the username and Terms, and after the birthday question (answer it or tap Not
   now), **Add your friends** opens by itself: "Peekaboo is better with friends 👯", "0 of 3 added", a
   **Who invited you?** search box, a big **Invite friends** button and a small **Skip for now**.
3. Type a friend's username → their row with **Add**. Tap it → "Friend request sent 💌" or "You and @… are
   friends! 🎉", and the count goes to "1 of 3 added" (a request you sent counts). The small button now says
   **Continue**.
4. If someone already added you, they are at the top under **They added you** with **Accept**.
5. Once you have 1 friend who has other friends, **People you may know** lists them with "2 friends in common".
   - A 15-year-old only ever sees other under-18s there; an adult only sees adults. An account with no birthday
     saved sees nobody there (and is shown to nobody).
   - Nobody you blocked (or who blocked you) is ever listed.
6. At 3 added the big button becomes **Let's go 🎉**. It, Continue and Skip all go to Home. The screen does not open
   by itself again on that phone.
7. **Invite friends** opens the share sheet with "Add me on Peekaboo 👀 My username is @…" and the App Store link.

**The card on Home (fewer than 3 friends)**
8. With 0–2 friends, Home shows **👯 Find your friends** at the top: up to 3 people you may know with **Add**, an
   **Add friends** button (opens the same screen, with a back arrow) and **Not now** (hides the card for 3 days).
9. With 3 friends or more the card is gone.
10. Friends screen: **People you may know** shows under your friend requests (up to 5).

## Step 91 – Notifications are asked at a good moment 🔔 (2 Dec)

1. Delete the app and install it again (or use a brand-new phone/account), log in. **No "Allow notifications?" popup
   appears** when the app opens.
2. Send a friend request (Friends → search → **Add**). About a second later a card slides up: **"Want to know when
   they add you back? 👀"** with **Yes, tell me** and **Not now**.
3. Tap **Not now** → the card goes away and the iPhone popup does NOT appear. Send a message straight after → no card
   (it waits 3 days before asking again, then 7, 14 and 30).
4. On another fresh install: send a message or a peek → **"Want to know when they reply? 👀"** → **Yes, tell me** →
   now the iPhone popup appears → **Allow** → "Notifications are on 🔔". Ask a friend to message you: the push
   arrives. (In Supabase → Table Editor → `push_tokens` your account now has a row.)
5. Someone who tapped **Don't Allow** on the iPhone popup before: after a send (at most every few days) the card
   says "Notifications are off for Peekaboo on this phone" with **Open Settings**. Turn them on there, come back to
   Peekaboo → it signs the phone up by itself (a push from a friend arrives).
6. Settings → Notifications → switch one off and on again: if the phone was never asked, the iPhone popup comes now;
   if they are off in the phone's Settings, an alert says so with **Open Settings**.
7. An account that already allows notifications sees none of this, and keeps getting pushes and drop alerts.

## Step 92 – Friend request reminders 👀 (2 Dec)

**The banner**
1. Account B sends account A a friend request. On A, Home shows a pink banner at the top: **👀 1 friend request
   waiting · See**. It appears within a moment (no need to reopen the app).
2. Tap it → Friends, with the request at the top. Accept or decline → back on Home the banner is gone.
3. No requests waiting → no banner.

**The reminder push (sent by the server, once a day)**
4. A needs notifications on. Leave B's request unanswered for more than 24 hours. Between 4pm and 9pm on A's own
   clock, A gets ONE push: "You have 1 friend request waiting 👀". Tap it → Friends.
5. The next day: one more. After 3 reminders it stops, unless a new request arrives.
6. Settings → Notifications → **Friend requests** off → no reminder.
7. The owner can see what went out in Supabase → SQL Editor:
   `select * from private.friend_request_reminders order by last_sent_at desc;`

## Step 93 – Your first dare 😈 (2 Dec)

1. Use an account that has at least 1 friend and has never sent a dare. Home shows a card: **😈 Dare Sam!** (your
   newest friend) with a dare already written, like “Send me your funniest face right now 🤪”.
2. **Another idea** → the dare changes. Tap it a few times: it goes round a list of 8.
3. **Send dare 😈** → "Dare sent to Sam 😈" and the card is gone for good. On Sam's phone the dare is in their chat
   with you, with **Do it**.
4. On another such account: **Write my own** → Dare a friend opens with Sam ticked and the dare in the box; change
   the words and send.
5. **Not now** → the card goes away for a week.
6. An account with no friends, or one that has sent a dare before, never sees the card.

## Step 94 – The public chat (18+) is gone (3 Dec)

1. Chat page: there is no **Public chat · 18+** row any more, for any account (18+, under 18, or no birthday).
2. An older app version that hasn't updated yet: the row disappears there too the next time the Chat page loads (the
   server now answers "closed").
3. Group chat cameras still work as before: take a photo in a group chat → **Send snap**; pick from the camera roll →
   up to 10 at once.
4. Settings → Legal: the Terms have no section 6.5, and the Community Guidelines have no "Public chat" part.

## Step 95 – You don't have to post to see drops (3 Dec)

1. Use an account that has NOT posted today's drop (or has never posted one). Open Home: your friends' drops show
   as normal photos. No blurry card, no "Give a peek to get a peek 👀".
2. Open a friend's profile: their old drops are normal pictures in the grid (no 🙈 tiles). Tap one: it opens.
3. A group (Chat → your group → the group screen): everyone's drops for today show even if not everyone has posted.
   No "Waiting on your group 👀" card. The line says "2 of 4 posted today." without "Drops stay hidden…".
4. Post your own drop: the toast says "🎉 Your drop is up!".
5. Still the same: a private account's drops are only for its friends; a "close friends only" drop is only for close
   friends; someone you blocked (or who blocked you) sees nothing.

## Step 96 – Tap Home to go back to the top (4 Dec)

1. On Home, scroll a long way down the feed. Tap the **Home** tab at the bottom → the feed glides back to the top
   (stories row and the first post), with a little tap you can feel.
2. Scroll down, go to Chat, come back with the Home tab → Home shows where you left it (one tap only switches pages).
   Tap Home again → now it goes to the top.

## Step 97 – The daily drop alert comes every day (5 Dec)

1. Notifications must be allowed for Peekaboo (iPhone Settings → Notifications → Peekaboo → Allow), and Peekaboo →
   Settings → Notifications → **Drops** must be on. Check iPhone Settings → Focus: a Focus (Work, Sleep, Do Not
   Disturb) silences it unless Peekaboo is allowed there.
2. Open Peekaboo once after the update (close and open it twice). That sets the alerts for the next 7 days.
3. For the next week: every day, between 10:00 and 22:00, "Peekaboo! 👀 – You have 2 minutes to show what you're
   doing." arrives – also on days you opened the app in the morning (that used to be when it could go missing).
4. If Peekaboo is open on screen at that moment, it shows as a banner at the top only (it isn't kept in the
   phone's notification list).
5. A day with no alert: write down the date, and whether you had opened the app earlier that day.

## Step 98 – Sharper photos (6 Dec)

1. After the update, take a NEW photo of something with fine detail (text on a page, hair, a tiled floor) and post it
   to your story and your profile, and send it as a peek.
2. Open it on another phone, full screen: text is crisp and edges are clean – no soft, slightly blurry look, no
   blocky patches in plain areas.
3. Compare with a photo posted before the update: the new one is clearly sharper. (Old photos stay as they were –
   they were saved small and can't be made sharper.)
4. Pick a photo from the camera roll and post it: just as sharp.
5. Sending is still quick on normal signal (a photo is under 1 MB).

## Step 99 – The Plus star ⭐ next to names everywhere (6 Dec)

Use two accounts: A has Peekaboo+, B doesn't. On B's phone:
1. **Feed:** A's post has a small gold star right after A's name. Open the post: the star is there too.
2. **Comments:** A's comment reads "A ⭐ nice one" – the star sits in the line, after the name.
3. **Chats:** the chat list row for A has the star after the name; so does the top of the chat with A. In a group
   chat, A's name over their messages has it.
4. **Who peeked** (on B's own drop, after A looked at it): A's row has the star.
5. **Friends:** My friends, friend requests, search results and People you may know all show the star after A's name
   (a small star now, not the "⭐ Plus" pill).
6. **Friend map:** the name under A's bubble has a tiny star.
7. **Profile:** A's profile still has the full "⭐ Plus" pill – and nowhere else has the pill.
8. **Tap the star** next to A's name (anywhere but the map): a small sheet says "⭐ A has Peekaboo+" with
   **Get Peekaboo+ ⭐** → the Peekaboo+ screen. On the map a tap on the bubble still picks the friend.
9. On A's phone: A's own name has the star in the feed; tapping it does nothing. Tapping another Plus user's star
   says "… has Peekaboo+ too".
10. People without Plus have no star anywhere, and names are not pushed out of place (try a long name on a small
    phone: the name ends in "…", the star stays).
11. When A's Plus ends, the star disappears everywhere (at the latest the next time the screen loads).

## Step 100 – Social links on your profile 🔗 (6 Dec)

Three accounts: A (adds links), B (A's friend), C (not A's friend).
1. A: Profile → Edit profile → **My other apps** has Snapchat, Instagram and TikTok boxes. Type `@ray.snap` in
   Snapchat → it becomes `ray.snap`. Paste `https://www.tiktok.com/@ray_tok?lang=en` in TikTok → `ray_tok`. Leave
   Instagram empty. **Save**.
2. Type `ray!snap` → Save → "Just the username: letters, numbers, dots, underscores and dashes." under that box,
   and nothing is saved.
3. A's own profile shows two pills under the bio: 👻 `@ray.snap` and 🎵 `@ray_tok` (no Instagram pill).
4. B opens A's profile: the same two pills. Tap one → Snapchat / TikTok opens on that profile (or the website if
   the app isn't installed).
5. C opens A's profile: **no pills at all**. Send A a friend request from C (not accepted yet): still none.
6. A: Settings → Privacy & safety → **Show my socials to friends** off → B sees no pills any more; A still sees
   them on their own profile with "🙈 Hidden from your friends". On again → B sees them again.
7. A empties the boxes and saves → the pills are gone for everyone.
8. Under 18: if A is under 18, an adult only sees A's pills when A accepted that adult's friend request.

## Step 101 – Pin a bestie 💗 (6 Dec)

1. Open a friend's profile → **•••** → **💗 Pin as bestie** → "Pinned – their newest post shows first on Home. Only
   you can see this." The same menu now says **💔 Unpin bestie**.
2. Home: that friend's newest post (if it is from the last 7 days) is the first card, with a pink **💗 Bestie** tag
   next to the time. Pin a second friend: their newest post comes second (the order you pinned them).
3. Pin 3, then try a fourth → "3 besties is the most – unpin one first", with **My besties**.
4. Settings → **Besties** shows "3 of 3 pinned" and your friends with hearts; tap a heart to unpin or pin.
5. Private: on the bestie's phone nothing changes and no notification arrives. Nobody else can see your besties.
6. Someone who isn't your friend has no "Pin as bestie" in their menu. Unfriend or block a bestie → the pin is gone.

## Step 102 – Choose who sees a post 👀 (6 Dec)

Needs the database change `20270124000000_post_audience_people.sql`. Before it, only "All friends" and "Close
friends" show in the picker.

Three accounts are best: A (posts), B and C (both friends of A).

1. On A: take a photo → **Send to…** → tick **My Profile** → the row **👀 Who sees this?** says "All friends".
2. Tap it → **Specific people** → tick **B** → **Done**. The row turns pink and says "🔒 B". Send.
3. On A: the post on Home has a white label **🔒 Only B**.
4. On B: the post is there with **🔒 Just you**. B can like and comment.
5. On C: the post is nowhere – not on Home, not on A's profile (A's post count is one lower for C), and a link to
   it opens nothing.
6. On A: take another photo → Send to… → the picker already says "🔒 B" (it remembers). Change it to
   **Close friends** → send → the post says **⭐ Close friends** for A and for the people on A's list.
7. Tick two people instead: they each see **🔒 Only some friends**; A sees "🔒 Only B and C".
8. A story sent the same way follows the same rule (only the ticked friends get the ring).
9. A drop or a dare posted for one person still counts as today's drop / dare for A.
10. Unfriend B on A → the "Just you" post is gone for B.
11. Light and Dark mode, big text and a small phone: the row and the sheet stay readable; the screen reader says
    "Who sees this? …" on the row and reads each answer as a radio button.

## Step 103 – QA fixes (6 Dec)

Needs the database change `20270125000000_qa_hardening.sql` for steps 6–7 only.

1. **Stories:** open a friend's story → tap their name to open their profile → wait 10 seconds. You stay on the
   profile (before, it closed by itself). Go back: the story carries on from where it was.
2. Open a story → **⋯** → **Report story**. The story waits ("Paused while you report 🚩 Tap to carry on.") while
   you pick a reason. Send or cancel, then tap the story: it carries on.
3. **Search:** Add friends → switch on Airplane mode → type a name. The spinner stops after a moment (before, it
   span for ever). Switch Airplane mode off and type again: results come.
4. Profile → Song → same Airplane-mode check: no endless spinner.
5. Give an account a name that starts with an emoji (🦋Mia) and no photo: the round picture shows 🦋, not a broken
   box.
6. **Adding people:** normal adding works as before. (Only an account that adds more than 100 people in one hour
   sees "Slow down! You've added lots of people – try again in a little while. 🙏".)
7. Edit profile → change your username → "taken / free" still works while logged in.
8. Home: scroll to the bottom so more posts load, liking one while they load: the like stays.

## Step 104 – Hints on Profile views, and the Plus badge in chats (6 Dec)

Needs the database change `20270126000000_profile_view_hints.sql`. Two accounts: A (no Peekaboo+) and B.

1. On B: open A's profile.
2. On A: **Me → 👀 Profile views**. Instead of a blank row there is one clue, like **"B•••• viewed you"**, **"A
   friend of Sam's viewed you"** or **"Someone viewed you 👀"**, with how long ago under it. The face is still 🙈 –
   no name, no photo.
3. Pull down to refresh a few times, and open A's profile again on B after an hour: that row keeps the **same**
   clue (a "times" clue only counts up).
4. With more than 20 viewers the list ends with "…and N more".
5. The button at the bottom says **Unlock with Plus to see who ⭐** and opens Peekaboo+.
6. On an account WITH Peekaboo+: the full list with names and photos, as before, no clues.
7. **The Plus pill everywhere:** someone with Peekaboo+ has the gold **⭐ Plus** pill (the same as on their
   profile) next to their name – no small star anywhere any more. Check: Home feed, an opened post, comments (the
   pill sits in the line, before the words), the chat list, the top of a chat, sender names in a group chat (a
   smaller pill), Who peeked, My friends, search, and the friend map's pins (a smaller pill).
8. Tapping the pill on someone else's name opens the small "has Peekaboo+" sheet. On your own name, and on a map
   pin, it does nothing. Someone without Plus shows nothing.
9. Light and Dark mode, big text and a small phone: a long name ends in "…" and the pill stays next to it.

## Step 105 – Small buttons on a friend's profile (6 Dec)

1. Open a friend's profile. Under their name there is one row of four small, equal buttons: **Message**, **Bestie**,
   **Pull up**, **Friends** (no more big "Friends" and "Pull up" buttons).
2. **Message** opens your chat with them.
3. **Bestie** pins them (the heart fills in and the button gets a pink edge; a note says only you can see it). Tap
   again to unpin. With 3 besties already it says "3 besties is the most".
4. **Pull up** opens the invite with them already ticked.
5. **Friends** shows "Unfriend" – nothing happens until you choose it.
6. Open someone who is NOT your friend: still the big **Add friend** and **Hit up** buttons.
7. Light and Dark mode, big text and a small phone: the four buttons stay side by side and the same size.

## Step 106 – A post with several photos and videos (7 Dec)

You need 2 phones with the TestFlight app (A and B are friends) – and, if you have it, a third phone that still has
the App Store app.

1. **A**: open the camera (the middle page). Tap the 🖼️ Photos button and pick **3 or more** – mix photos and a
   short video. The numbers on the pictures are the order. Tap Add/Done.
2. The **New post** screen opens: your picks in a row, the first one marked **Cover**, the others numbered, a ▶ on
   the video. Nothing has been sent yet.
3. Tap a picture: a menu lets you **Make it the cover**, **Move earlier / later** or **Remove** it. Tap **Add** (the
   last tile) to pick more. The most is 10 – at 10 the Add tile is gone.
4. Write a caption, choose who sees it, tap **Post 3 to my profile**. It says "Uploading 1 of 3…", then "Posted 🎉"
   and the post opens.
5. Swipe sideways through it. The corner says **2/3**, the dots at the bottom move, the video plays only while it is
   the one on screen (tap the 🔈 for sound). Pinch a photo to zoom; double-tap to like.
6. **A**: go to Home and your profile. On Home the post swipes sideways inside its card. On your profile grid the
   tile has a small "stack" mark in the corner.
7. **B**: sees the same post on Home, can swipe through all of them, like and comment as on any post.
8. Other way in: take ONE photo with the camera → Next → on "Send to…" tick **My Profile** → tap
   **📸 Add more photos or videos to this post** → pick more. Your photo (with its text/stickers) is the cover.
9. Picking just ONE from Photos still opens the editor, as before. In a chat, picking several still sends them to
   the chat, as before.
10. Dare 🎯, drop 👀 and Guess Who cameras still pick one only.
11. **A**: open the post → ••• → Delete. It is gone for B too (pull down to refresh).
12. Turn on aeroplane mode, try to post 3 photos: it says "Could not post… Nothing is lost". Turn it off and tap Post
    again: one post, not two.
13. **App Store app (third phone)**: the post shows its FIRST photo/video only, like a normal post. Liking,
    commenting and deleting work.
14. Privacy: make A's account private and unfriend B (or post for "Close friends" without B): B can't see the post
    or any of its photos.
15. Light and Dark mode, big text, a small phone: the New post screen and the swipe view still fit.


## Step 107 – A song on a post 🎵 (7 Dec)

You need 2 phones with the TestFlight app (A and B are friends) – and, if you have it, a third phone that still has
the App Store app. Turn the phones' sound up, and know where the silent switch is (iPhone: the side switch or
Control Centre → 🔔).

1. **A**: take a photo → Next → on "Send to…" tick **My Profile**. Under the caption there is a new row:
   **Add a song – Optional**. Tap it.
2. The **Song for your post 🎵** screen opens. Search for a song, tap ▶ to hear it, tap **Pick**. You are back on
   "Send to…" and the row now shows the song with a ✕. (Tap the row to change it; ✕ takes it off.)
3. Send the post. Open it on your profile: the song starts by itself. Under your name at the top there is one thin
   line: ♫ the song's name · the artist. In the photo's bottom-right corner there is a round speaker 🔊.
4. **B**: find the post on Home. The same thin line is under A's name, and the same speaker is on the photo. The
   song plays by itself while the post is on screen. Scroll the post away: it stops. Scroll back: it plays again.
5. **B**: tap the speaker: the song stops and the speaker shows as muted. Scroll to another post with a song: it
   stays silent too. Tap the speaker again: the song plays.
6. **B**: tap the post to open it. The song plays there (and goes round again when it ends). Go back, or open the
   comments or a profile: the song stops.
7. **Silent mode**: put B's phone on silent, close the app fully and open it again. Songs should stay quiet. Tap the
   speaker off and on again: now it plays out loud (you asked for it).
8. **B**: tap the song's name. Apple Music (or its web page) opens with the full song.
9. **A**: post a **video** with a song. On Home and opened: you hear the song, the video is silent, and the speaker
   turns the song off and on.
10. **A**: pick 3 photos (Photos button on the camera) → on **New post** there is the same **Add a song** row. Post
    it with a song and swipe through: the song keeps playing.
11. A post **without** a song looks exactly as before (no strip).
12. The profile song still works as before: Settings/Profile → song → pick one. It does not change any post.
13. Dare 🎯 and drop 👀 posts can have a song too. Stories, peeks to friends and Guess Who can't (no row there).
14. **App Store app (third phone)**: the post shows without the song strip, and everything else works.
15. Light and Dark mode, big text, a small phone: the song row and the strip still fit; long song names are cut
    with "…".

## Step 108 – The new look: 5 tabs, new sign-up steps and your QR invite card (8 Dec)

You need 2 phones with the TestFlight app: **A** (your account) and **B** (a second account). For steps 9–12 B
must be a **brand-new** account (Continue with Apple with another Apple ID). Open the app once, close it fully and
open it again so the update loads.

**The bar at the bottom**
1. **A**: the app opens on **Home** (as before). At the bottom: **Home · Friends · a round camera button · Chat ·
   Me**. Tap each one. Every page shows straight away; there is no swiping between pages any more.
2. Scroll down a little on Home, go to Chat, come back: Home is still where you left it. Tap **Home** again while on
   Home: it goes back to the top.
3. **Android only**: on Friends, Chat, Me or the camera, press the phone's back button: you land on Home, and the
   app stays open.

**Home**
4. At the top: the Peekaboo logo, 📋 Plans, 🙋 Down now and the 🔔 bell (the Inbox moved here). Under it the
   **Friends | Besties** pills: Besties shows only the friends you pinned 💗.
5. When the drop is on: a **Today's drop is live** card with **Post** and the time left. Tap Post: the drop camera
   opens. (Nobody has to post to see drops – that's unchanged.)
6. Posts look like before, in rounded cards (likes, comments, song ▶ if it has one).

**Friends**
7. Search, the **Invite friends to Peekaboo** card (tap it: the phone's share sheet opens with your username and
   the App Store link), **People you may know** with **Add** and **✕**, then your friends.
8. Tap ✕ on someone: they go away. Close the app, open it: still gone (only on this phone – the other person is
   never told). With a request from B waiting, A sees B with a pink **Accept** and a ✕ (✕ says no). The number on
   the Friends tab is the requests waiting.

**New sign-up steps (B, brand-new account)**
9. After the birthday question: **Find your friends on Peekaboo** – round photos at the top, then the people who
   added you and people you may know, a search box, and at the bottom **🔒 Your contacts never leave your phone**.
   Search A's username and tap **Add**: it says **Requested**.
10. Tap **Next** (or **Skip**): **your invite card** – a tilted card with your photo, name and a QR code, then
    **Scan a code** and Copy link / Instagram / WhatsApp / Snapchat / Messages. **Done** (or Skip) goes to Home.
11. **A**: the Friends tab shows a **1**; accept B.
12. These two steps only come once. Close and open the app: they don't come back.

**Your QR code**
13. **A**: Me → **Share profile**: the same invite card. Tap **Copy link**, paste it in Notes: just your username
    and the App Store link. Try **WhatsApp** and **Messages**: they open with the words typed in. **Instagram**
    and **Snapchat**: the words are copied, the screen says so, then the app opens. An app that isn't on the phone
    → the share sheet opens instead.
14. **B**: **Scan a code** (on B's invite card) → allow the camera → point it at A's QR code on A's phone: A's
    profile opens. Point it at any other QR code (a shop's): nothing opens, it says **That's not a Peekaboo code**.
15. A phone's normal camera app pointed at A's code opens Peekaboo's App Store page.

**Chat and Me**
16. **Chat**: a row of your groups as round tiles (and **+ New**), then your chats. The pencil at the top puts you
    in the search box. The number on the Chat tab = unread chats and peeks.
17. **Me**: your photo, **Posts / Friends / Views** (Views only shows if you share your profile views), the Plus
    pill if you have it, **Share profile**, your song and socials, then the **Posts | Keeps** tabs.

**Must still work (nothing here should have changed)**
18. Friend map 🌍 (hide from map too), Pull up 📍, Down now 🙋, Plans 📋, See who's online 🟢, stories, the chat
    cameras (camera inside a chat sends a peek straight to that chat).
19. **Light and Dark mode** (phone's Settings → Display), **big text** (Settings → Display & Brightness → Text Size,
    drag it to the right), and if you have one a **small phone** (iPhone SE): names get shorter with "…" but
    buttons stay readable and nothing overlaps (one old thing: on the smallest phones the camera's "Allow camera"
    button sits on top of the shutter until you allow the camera).
20. **VoiceOver** (iPhone: triple-click the side button if you set it up): each tab reads its name and its number,
    and the ✕ buttons say "Hide @name" or "Decline @name".
21. **App Store app (a third phone, if you have one)**: still works exactly as before – nothing changed on the
    server.

## Step 109 – Me page, Quick Add, Chat only shows people you messaged, group photos, profile link (8 Dec)

You need 2 phones with TestFlight: **A** (your account) and **B** (a second account, also 13+; for Quick Add both must
be on the same side of 18). Open the app, close it fully and open it again so the update loads.

**Bottom bar and Home**
1. The round camera button is pink → purple; the tab you are on is pink. There is no "I'm free now" / Down now button
   anywhere (Home, Friends, the map, a friend's profile).

**Me page (the old layout)**
2. **A**: tap **Me**. You see your picture, Posts and Friends numbers, name, bio, then your Snapchat / Instagram /
   TikTok buttons and your link, and **under them** Share profile with your QR card. Your posts are below.
3. Tap the gear (top right): Settings opens. Tap your Friends number: your friends list opens.

**Profile link 🔗 (public)**
4. **A**: Me → **Edit profile** → type `mysite.com` in **Link** → Save. It shows on Me as a "mysite.com" button.
5. **B** (NOT friends with A): search A's username, open the profile: the link is there. Tap it: "Open this link?"
   with the website's name → **Open** opens it.
6. **A**: Settings → turn **"Show my socials to friends"** off. **B** still sees the link (only the Snapchat /
   Instagram / TikTok names hide). Turn it back on.
7. **A**: type `javascript:alert(1)` or `hello` in Link → Save: "That link doesn't look right". Empty the box →
   Save: the link is gone for everyone.
8. **A** blocks **B**: B no longer sees A's profile or link. Unblock afterwards.

**Quick Add (Friends tab)**
9. **A**: tap **Friends**. Under Quick Add you see people your own age you haven't added, with "On Peekaboo" under
   their name (friends of friends first, "2 friends in common"). There is no My friends or Besties row on this page.
10. Tap **Add** on B: B gets a friend request as usual. Tap ✕ on someone: they go and the next person moves up.

**Chat: only people you messaged**
11. **A**: tap **Chat**. Under CHATS you only see friends you have sent something to. A friend you never wrote to
    is not there – search their name in **Search friends** and tap them to start a chat.
12. **B** (a friend A never wrote to) sends A a text or a sticker: on A it shows under **NEW**, bold. A opens it and
    goes back: B leaves NEW (until A replies – then B is under CHATS for good). The number on the Chat tab goes away
    too.

**Group photos**
13. **A**: Chat → a group → the group page: tap **Add a group photo** at the top → pick a photo → it shows on the
    group tile in Chat. Tap it again: **Change** or **Remove**. Making a new group also has the photo button.

**Every page**
14. Try Me, Friends, Chat and a group in **Light and Dark mode**, with **big text**, and on the smallest phone you
    have. With VoiceOver, the link button says "Link: mysite.com".
15. **App Store app (if you have a third phone)**: still works. It still lists every friend in Chat and doesn't show
    links (that comes with the update).


## Step 110 – Who liked a post ❤️, Save to Keeps 📦, and no "unlocks drops" words left (8 Dec)

Needs two phones, **A** and **B**, friends with each other, and the database file `20270201000000_kept_posts.sql` live.

**Who liked**
1. **B** likes one of **A**'s posts on Home. **A** (and anyone else who can see the post): tap the **number next to
   the ♡** → "Liked by" opens with B's name, @username and how long ago. Tap B → B's profile.
2. Tapping the **heart** itself still likes / unlikes; tapping the **number** never does.
3. Open the post full screen: the number next to the heart opens the same list.
4. A post with no likes: the list says "No likes yet".

**Save to Keeps**
5. **A**: on Home tap **•••** on B's post → **📦 Save to Keeps** → "Saved to your Keeps 📦".
6. **A**: Me → **Keeps** → tap **Saved posts**: B's post is there. Tap it → it opens full screen. **•••** there now
   says **📦 Remove from Keeps** – tap it, go back, pull down: it's gone.
7. Save it again. **B** deletes that post → on **A**, Keeps → Saved posts no longer shows it (pull down).
8. Save another B post that is for **Close friends**, then **B** blocks A (or B removes A as a follower and A
   doesn't follow B any more): it disappears from A's Saved posts. (With followers, an **Everyone** post stays while
   A still follows B – A can still see it.) B is never told anything when A saves.
9. **Kept** (the first pill) still shows what you kept from the editor, as before.

**No "unlocks" words**
10. Wait for the drop, take it, and on **Send to…** the "Today's drop" line now says "Your Peekaboo drop for today"
    (not "Unlocks everyone's drops"). Your drop → Who peeked: the top list says "Saw your drop".

## Step 111 – Import contacts 📇 (8 Dec)

Needs the **new app build** (TestFlight / App Store) that has contacts in it. On an older build the button simply
isn't there – that is expected.

1. Open the **Friends** tab. Just above **Invite friends to Peekaboo** there is a new card: 📖 **Import contacts** –
   "Invite friends from your phone", with a › on the right.
2. Tap it. The **first time**, the phone asks to let Peekaboo see your contacts, with the words "Peekaboo shows
   your contacts so you can text them an invite. They stay on your phone and are never uploaded."
   - iPhone (iOS 18+): you can pick **Share all** or **Select contacts**.
3. **Share all**: the **Invite contacts** screen lists everyone with a phone number, A to Z, with their number and
   an **Invite** button. People with no phone number aren't listed.
4. Type in the search box: the list narrows (by name, or by part of a number).
5. Tap **Invite** next to someone: the Messages app opens to them with "Add me on Peekaboo 👀 My username is
   @yourname" and the App Store link already typed. Send it (or cancel). Back in Peekaboo, the button now says
   **✓ Invited**.
6. **Only some contacts** (iPhone): on top it says "You shared only some of your contacts." with **Choose more** –
   it opens the phone's own picker; the ones you add show up after.
7. **Don't allow**: the screen says "Peekaboo can't see your contacts" with **Open Settings**. Allow Contacts there,
   come back to Peekaboo: the list shows by itself.
8. Android: the same, and Invite opens the phone's text message app.
9. Nothing about your contacts is sent to Peekaboo: your friends can't see who is in your contacts, and nobody is
   told you have their number.

## Step 112 – Followers and Following (8 Dec)

You need 2 phones with TestFlight: **A** (your account) and **B** (a second account, 18 or over, NOT friends with A
yet). Open the app, close it fully and open it again so the update loads. Check B's Settings → Privacy & safety:
**Private account** off for steps 1–6.

**Follow a public adult**
1. **A**: search B's username, open B's profile. Under the picture: **Posts**, **Followers** and **Following** numbers
   (no Friends number any more). The button says **Follow**.
2. Tap **Follow**: it turns into **Following**, toast "You're following @B". B's Followers number goes up by 1.
3. **B** gets "A started following you". On A's profile B sees **Follows you** and a **Follow back** button.
4. **B** posts a photo shared with **Everyone**, and one with **Close friends**. **A** sees only the Everyone one (on
   Home and on B's profile). A can like and comment on it. A can NOT chat with B, send B a peek or see B on the map.
5. **B** taps **Follow back**: toast "You and @A are friends now! 🎉". Now it works exactly like friends before: chat,
   peeks, map. Both see each other's numbers go up.
6. **A**: on B's profile tap **Friends** → **Unfollow**: it warns "you stop being friends". Tap it: not friends any
   more; B still follows A (A's Followers number stays).

**Private account**
7. **B**: Settings → Privacy & safety → turn **Private account** on. **A** (after unfollowing in step 6): open B's
   profile – only the picture, name, @username, 🔒 Private and the two numbers. No posts, bio, song or link. It says
   "This account is private".
8. **A** taps **Follow**: it says **Requested**. B gets "A wants to follow you". **B**: Friends tab (or the 🔔 Inbox)
   → **Follow requests** → **Accept**. Now A sees B's Everyone posts and stories. (Or **Decline**: A can't ask again
   for 7 days – the button still says Requested.)

**Under 18**
9. With a test account under 18 (public): following it is always a **request** – their stories and anything for
   friends stay hidden until they accept. (Their "Everyone" posts can still show, as for any public account.)

**Lists and removing**
10. **A**: Me → tap your **Followers** number: the **Followers | Following** screen opens. Tap **•••** on someone →
    **Remove follower**: they're gone (they aren't told). The words say what really happens: on a public adult
    account they can follow you again (block them to stop that); on a private account, or under 18, you get no new
    request from them for 7 days, and then only with your yes.
11. On a friend's profile the numbers open their lists too. On someone who isn't your friend, the numbers can't be
    tapped.

**Every page**
12. Try profiles, the lists and Follow requests in **Light and Dark mode**, with **big text** and on the smallest phone.
    With VoiceOver the button says "Follow @B", the numbers say "B's followers: 3". On the smallest phone, a row
    with two buttons (**Accept** + **Decline**, or **Follow back** + **Decline**) shows them on their own line under
    the name, with nothing cut off.
13. **App Store app (third phone, if you have one)**: still works. **Add** on a public adult now says **Requested**
    until they follow back (or accept) – friends are still friends, and chat, map and peeks are unchanged.
14. **App Store app + new app**: B (new app) asks to follow A (private, App Store app); then A taps **Add** on B.
    B taps **Accept** on A's request: they are friends at once (A gets "accepted your friend request"). Another time,
    B taps **Accept**, then **✕** on "wants to be friends": A doesn't follow B any more (B's Followers number goes
    down), and the bell's number matches what the Inbox shows.
