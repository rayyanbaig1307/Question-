const { loadScreen } = require('./harness.cjs');

// A profile screen (src/app/(app)/profile/[id].tsx) with everything on it. The screen itself is small: it hands the
// person's id to src/components/profile/ProfilePage.tsx, which draws the profile (the Me tab draws it too).
// `mocks` are given to both files. The result works like loadScreen's: render it with renderScreen, and `calls`
// (alerts, routes…) are the profile page's. The screen is always in view unless the test's 'expo-router' says not.
function loadProfileScreen(mocks = {}) {
  const withRouter = mocks['expo-router'] ? { ...mocks, 'expo-router': { useIsFocused: () => true, ...mocks['expo-router'] } } : mocks;
  const page = loadScreen('src/components/profile/ProfilePage.tsx', withRouter);
  const route = loadScreen('src/app/(app)/profile/[id].tsx', { ...withRouter, '@/components/profile/ProfilePage': page.exports });
  return { ...page, Component: route.Component, route };
}

module.exports = { loadProfileScreen };
