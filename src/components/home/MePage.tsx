import { ProfilePage } from '@/components/profile/ProfilePage';
import { useMe } from '@/lib/auth';
import { space } from '@/theme';
import { useTabBarSpace } from './HomeTabBar';

// ---------------------------------------------------------------------------
// The Me tab: your own profile, laid out like the old app's profile (the owner, 8 Dec 2026) – the very same page
// as profile/[id].tsx (components/profile/ProfilePage.tsx), so the two never drift apart.
// From the top: @username and the settings gear, your picture and your numbers, your name, bio, Snapchat /
// Instagram / TikTok, "Share profile", your song, Edit profile / Friends / Keeps, 👀 Profile views, and your posts.
// `visible`: the home screen is showing and this is the page you're on. Nothing loads, and no song plays, while it
// isn't; it loads again each time you come back. `onCamera`: goes to the camera tab ("Take a photo" when your grid
// is empty).
// ---------------------------------------------------------------------------
export function MePage({ visible, onCamera }: { visible: boolean; onCamera: () => void }) {
  const { userId } = useMe();
  // The bottom of your grid stays clear of the tab bar.
  const bottomSpace = useTabBarSpace() + space.lg;
  return <ProfilePage id={userId} active={visible} tab={{ bottomSpace, onCamera }} />;
}
