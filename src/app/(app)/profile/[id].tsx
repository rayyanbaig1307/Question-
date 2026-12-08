import { useIsFocused, useLocalSearchParams } from 'expo-router';

import { ProfilePage } from '@/components/profile/ProfilePage';

// Someone's profile – or your own, when it's opened from somewhere else than the Me tab.
// Everything on it is in components/profile/ProfilePage.tsx, which the Me tab shows too, so the two always look the
// same. It loads again every time this screen comes into view (e.g. after posting or editing).
export default function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const focused = useIsFocused();
  return <ProfilePage id={id} active={focused} />;
}
