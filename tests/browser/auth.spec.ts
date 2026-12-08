import { test, expect, type Page } from '@playwright/test';
import { Buffer } from 'node:buffer';

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1') { await route.continue(); return; }
    // Every off-machine request is blocked, including real storage and push hosts.
    if (url.hostname !== 'qa-backend.invalid') { await route.abort(); return; }
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,apikey,content-type,x-client-info', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'content-type': 'application/json' };
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return; }
    if (url.pathname.endsWith('/rpc/username_available')) {
      const taken = route.request().postDataJSON()?.name === 'qa_taken';
      await route.fulfill({ status: 200, headers, body: taken ? 'false' : 'true' }); return;
    }
    await route.fulfill({ status: 400, headers, body: JSON.stringify({ error: 'Wrong username or password.', message: 'Wrong username or password.', code: 'invalid_credentials' }) });
  });
});

// A pretend signed-in user and a pretend backend for them (nothing leaves this computer).
// `privateAccount` is what the pretend database has saved; set `rejectSave` to make the next saves fail.
async function signInWithFakeBackend(page: Page) {
  const id = '00000000-0000-4000-8000-000000000001';
  const user = { id, aud: 'authenticated', role: 'authenticated', email: 'qa@example.invalid', app_metadata: {}, user_metadata: {} };
  const jwtPart = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const accessToken = `${jwtPart({ alg: 'HS256', typ: 'JWT' })}.${jwtPart({ sub: id, exp: Math.floor(Date.now()/1000)+3600 })}.fake-qa-signature`;
  await page.addInitScript(({ session }) => localStorage.setItem('sb-qa-backend-auth-token', JSON.stringify(session)), {
    session: { user, access_token: accessToken, refresh_token: 'qa-refresh-no-access', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now()/1000)+3600 },
  });
  const state = { privateAccount: false, rejectSave: false };
  const profile = () => ({ id, username: 'qa_user', display_name: 'QA User', bio: '', avatar_path: null, is_private: state.privateAccount, location_sharing: false, hit_ups_from: 'everyone' });
  await page.route('https://qa-backend.invalid/**', async route => {
    const url = new URL(route.request().url());
    // Like the real backend, let the app read the row count (content-range) across origins.
    const headers = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', 'content-type': 'application/json', 'content-range': '0-0/1' };
    if (url.pathname.endsWith('/profiles')) {
      if (route.request().method() === 'PATCH') {
        if (state.rejectSave) { await route.fulfill({ status: 503, headers, body: JSON.stringify({ message: 'Local simulated database outage' }) }); return; }
        const change = route.request().postDataJSON();
        state.privateAccount = change.is_private ?? state.privateAccount;
      }
      await route.fulfill({ status: 200, headers, body: JSON.stringify(profile()) }); return;
    }
    if (url.pathname.endsWith('/legal_acceptances')) {
      await route.fulfill({ status: 200, headers, body: route.request().method() === 'HEAD' ? '' : '[]' }); return;
    }
    if (url.pathname.endsWith('/age_checks')) {
      // The QA user already saved a birthday, so the app doesn't jump to the one-time birthday question.
      await route.fulfill({ status: 200, headers, body: JSON.stringify([{ birthday: '2000-01-01' }]) }); return;
    }
    if (url.pathname.endsWith('/notification_prefs')) {
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ messages: false, friend_requests: false, likes: false, comments: false, drops: false }) }); return;
    }
    if (url.pathname.includes('/auth/v1/user')) {
      await route.fulfill({ status: 200, headers, body: JSON.stringify(user) }); return;
    }
    await route.fulfill({ status: 200, headers, body: '[]' });
  });
  return { id, state };
}

// The bar at the bottom of the home screen: Home · Friends · (camera) · Chat · Me. It is the last "tablist" on
// the page (a page above it may have small tabs of its own), so the five tabs are looked for inside it.
// There is no sideways pager any more (7 Dec 2026): a tap on a tab shows that page at once, nothing slides.
// A tab's spoken name starts with its word and may go on with what is waiting ("Chat, 1 unread"), a moment
// after the app has opened – so a tab is found by its first word.
type HomeTabName = 'Home' | 'Friends' | 'Camera' | 'Chat' | 'Me';
const homeTab = (page: Page, name: HomeTabName) =>
  page.getByRole('tablist').last().getByRole('tab', { name: new RegExp(`^${name}(,.*)?$`) });
const fitsTheScreen = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('signed-in settings preserve privacy after a failed save', async ({ page }) => {
  page.on('pageerror', error => console.log('Signed-in browser error:', error.message));
  const { state } = await signInWithFakeBackend(page);
  // Open Settings the way a person does: home → the Me tab → Settings.
  // (Opening /settings straight from a link is checked separately below.)
  await page.goto('/');
  await homeTab(page, 'Me').click();
  await expect(homeTab(page, 'Me')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByText('Privacy & safety', { exact: true })).toBeVisible();
  const privacy = page.getByRole('switch').first();
  // The row around the switch is not marked "disabled", so a normal click works (and screen readers don't
  // call the switch disabled).
  await expect(privacy).toBeEnabled();
  await expect(page.locator('[aria-disabled="true"]').filter({ has: privacy })).toHaveCount(0);
  // A plain click, not check(): the switch only flips once the save has worked, so check() would give up
  // before the answer comes back. The result is checked right after.
  await expect(privacy).not.toBeChecked();
  await privacy.click();
  await expect(privacy).toBeChecked();
  await expect.poll(() => state.privateAccount).toBe(true);
  state.rejectSave = true;
  const failedSave = page.waitForResponse(response =>
    response.url().includes('/profiles') && response.request().method() === 'PATCH' && response.status() === 503);
  await privacy.click();
  // The app really tried to save "public", and the save failed…
  await failedSave;
  // …so the switch stays on "private", and so does the saved account.
  await expect(privacy).toBeChecked();
  expect(state.privateAccount).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: `.qa/settings-${test.info().project.name}.png`, fullPage: true });
});

test('signed-in home opens on Home and the bottom tabs switch Home, Friends, Camera, Chat and Me', async ({ page }) => {
  // Any crash in the page fails this test.
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await signInWithFakeBackend(page);
  await page.goto('/');

  // One thing that is only on each page.
  const shutter = page.getByLabel('Take photo, or hold to record a video', { exact: true });
  const chatSearch = page.getByLabel('Search friends', { exact: true });
  // (The button's name also holds its icon, so find it by its words. Me has a "Take a photo" button too, further
  // down the page: Home's is the first one.)
  const homeTakePhoto = page.getByText('Take a photo', { exact: true }).first();
  const friendsTitle = page.getByRole('heading', { name: 'Friends', exact: true });
  const meSettings = page.getByRole('button', { name: 'Settings', exact: true });
  // The same two, also found while their page is hidden ("is it still there?").
  const friendsTitleKept = page.getByRole('heading', { name: 'Friends', exact: true, includeHidden: true });
  const meSettingsKept = page.getByRole('button', { name: 'Settings', exact: true, includeHidden: true });
  // The tab you are on is the only one marked as picked (for screen readers).
  const picked = async (name: HomeTabName) => {
    await expect(homeTab(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tablist').last().locator('[role="tab"][aria-selected="true"]')).toHaveCount(1);
  };

  // The app opens on Home, not on the camera (the owner, 7 Nov).
  await picked('Home');
  await expect(homeTakePhoto).toBeInViewport();
  await expect(shutter).toBeHidden();
  await expect(chatSearch).toBeHidden();
  // All five tabs fit side by side, also on the 320-wide phone.
  for (const name of ['Home', 'Friends', 'Camera', 'Chat', 'Me'] as const) await expect(homeTab(page, name)).toBeInViewport({ ratio: 1 });
  expect(await fitsTheScreen(page)).toBe(true);
  // Friends and Me are only built the first time you open them.
  await expect(friendsTitleKept).toHaveCount(0);
  await expect(meSettingsKept).toHaveCount(0);

  // Tap Friends: the Friends page shows, Home is hidden (not thrown away: it keeps its place).
  await homeTab(page, 'Friends').click();
  await picked('Friends');
  await expect(friendsTitle).toBeInViewport();
  await expect(homeTakePhoto).toBeHidden();
  await expect(homeTakePhoto).toBeAttached();
  expect(await fitsTheScreen(page)).toBe(true);

  // Tap Chat.
  await homeTab(page, 'Chat').click();
  await picked('Chat');
  await expect(chatSearch).toBeInViewport();
  // Friends is hidden now, and kept (it was opened once).
  await expect(friendsTitle).toBeHidden();
  await expect(friendsTitleKept).toHaveCount(1);
  await expect(meSettingsKept).toHaveCount(0);
  expect(await fitsTheScreen(page)).toBe(true);

  // Tap Me.
  await homeTab(page, 'Me').click();
  await picked('Me');
  await expect(meSettings).toBeInViewport();
  await expect(chatSearch).toBeHidden();
  expect(await fitsTheScreen(page)).toBe(true);

  // Tap the round camera button: the camera shows. Its own slot in the bar is empty there (the shutter sits
  // above it) and no tab is marked as picked; the other four stay where they were.
  await homeTab(page, 'Camera').click();
  await expect(shutter).toBeInViewport();
  await expect(meSettings).toBeHidden();
  await expect(meSettingsKept).toHaveCount(1);
  await expect(homeTab(page, 'Camera')).toHaveCount(0);
  await expect(page.getByRole('tablist').last().locator('[role="tab"][aria-selected="true"]')).toHaveCount(0);
  for (const name of ['Home', 'Friends', 'Chat', 'Me'] as const) await expect(homeTab(page, name)).toBeInViewport({ ratio: 1 });
  expect(await fitsTheScreen(page)).toBe(true);

  // Back to Home: the feed is there again and the camera is hidden.
  await homeTab(page, 'Home').click();
  await picked('Home');
  await expect(homeTakePhoto).toBeInViewport({ ratio: 1 });
  await expect(shutter).toBeHidden();

  // "Take a photo" on the Home page also jumps to the camera.
  await homeTakePhoto.click();
  await expect(shutter).toBeInViewport();
  await expect(homeTakePhoto).toBeHidden();

  expect(await fitsTheScreen(page)).toBe(true);
  await page.screenshot({ path: `.qa/home-${test.info().project.name}.png` });
  expect(pageErrors).toEqual([]);
});

// Moves to another page inside the running app, the way a tap on a link does (no reload).
async function openInsideApp(page: Page, path: string) {
  await page.evaluate(target => {
    history.pushState({}, '', target);
    dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, path);
}

test('signed-in photo editor on the web says Send and Save need the phone app', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await signInWithFakeBackend(page);
  await page.goto('/');
  await expect(homeTab(page, 'Camera')).toBeVisible();
  // A browser has no camera here, so open the editor with a tiny made-up photo (1×1 pixel).
  // (Inside the app, not by typing the address: see the deep-link check below.)
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  await openInsideApp(page, `/editor?uri=${encodeURIComponent(photo)}`);
  const sendTo = page.getByRole('button', { name: /^\W*Send to\W*$/ });
  const save = page.getByRole('button', { name: 'Save to Photos and Keeps', exact: true });
  await expect(sendTo).toBeVisible();

  // The web can't make the finished picture yet, so it must say so – not fail silently and leave you stuck.
  const message = page.getByText("Sending and saving from the web isn't ready yet. Please use the Peekaboo phone app.", { exact: true });
  await sendTo.click();
  await expect(message).toBeVisible();
  await expect(page).toHaveURL(/\/editor\?/);
  await expect(message).toBeHidden({ timeout: 10_000 });
  await save.click();
  await expect(message).toBeVisible();
  await expect(page).toHaveURL(/\/editor\?/);
  expect(pageErrors).toEqual([]);
});

test('signed-in deep link opens that page, not home', async ({ page }) => {
  // While the saved login is still loading, the app must not treat you as logged out: that used to send a
  // link like /settings (or a tapped notification when the app is closed, on phones too) to /welcome and
  // then to home. src/app/_layout.tsx now waits for the saved login before it shows any screen.
  await signInWithFakeBackend(page);
  await page.goto('/settings');
  // Wait until the app has finished loading (it shows either Settings or the home tabs)…
  await expect(page.getByText('Privacy & safety', { exact: true }).or(homeTab(page, 'Camera'))).toBeVisible();
  // …then it must be on Settings, not home ('/').
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByText('Privacy & safety', { exact: true })).toBeVisible();
});

test('welcome, sign-in, back, refresh, and empty form', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Peek it. Share it.', { exact: false })).toBeVisible();
  await page.screenshot({ path: `.qa/welcome-${test.info().project.name}.png`, fullPage: true });
  await page.getByRole('button', { name: 'I already have an account', exact: true }).click();
  await expect(page.getByText('Welcome back!')).toBeVisible();
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByText('Type your email or username, and your password.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Welcome back!')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Create account', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('bad credentials stay logged out, hostile text stays text', async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByPlaceholder('you@example.com or coolname').fill("<script>window.__xss=1</script>😈' OR 1=1--");
  await page.getByPlaceholder('Your password').fill('wrong-password');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByText('Wrong username or password.', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  expect(page.url()).toContain('sign-in');
});

test('sign-up has no form: it says new accounts use the Apple or Google button, and leads to log in', async ({ page }) => {
  await page.goto('/sign-up');
  await expect(page.getByText('New accounts use Apple or Google', { exact: true })).toBeVisible();
  await expect(page.getByText('New accounts are made with the Apple or Google button now', { exact: false })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Let's go!$/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Once the icon font has loaded, the button's name starts with its icon, so match the words at the end.
  await page.getByRole('button', { name: /I already have an account$/ }).click();
  await expect(page.getByText('Welcome back!')).toBeVisible();
});

test('protected deep links cannot show private content while logged out', async ({ page }) => {
  for (const route of ['/chat/00000000-0000-4000-8000-000000000001', '/keeps', '/settings']) {
    await page.goto(route);
    await expect(page.getByRole('button', { name: 'Create account', exact: true })).toBeVisible();
  }
});

test('network timeout gives an error and allows retry', async ({ page }) => {
  await page.route('https://qa-backend.invalid/functions/v1/username-auth', route => route.abort('timedout'));
  await page.goto('/sign-in');
  await page.getByPlaceholder('you@example.com or coolname').fill('qa_user');
  await page.getByPlaceholder('Your password').fill('wrong-pass1');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeEnabled();
  await expect(page.getByText(/Failed to send|Couldn.t|Something went wrong|network|connect/i)).toBeVisible();
});
