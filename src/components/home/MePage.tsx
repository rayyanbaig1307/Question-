import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { PillButton } from '@/components/ui/PillButton';
import { TabHeader } from '@/components/ui/TabHeader';
import { useMe } from '@/lib/auth';
import { pageBackground, space } from '@/theme';
import { useTabBarSpace } from './HomeTabBar';

// The Me tab. A first, simple version: two buttons that open the screens that already exist (your profile,
// and Settings). The full page (your picture, numbers, posts and keeps) takes its place.
// `visible`: the home screen is showing and this is the page you're on (nothing to load here yet).
// `onCamera`: goes to the camera tab (the full page uses it for "Take a photo").
export function MePage({ visible, onCamera }: { visible: boolean; onCamera: () => void }) {
  const { userId } = useMe();
  const tabSpace = useTabBarSpace();

  return (
    <View style={styles.fill}>
      <TabHeader title="Me" />
      <View style={[styles.body, { paddingBottom: tabSpace + space.lg }]}>
        <PillButton title="My profile" icon="person" onPress={() => router.push(`/profile/${userId}`)} />
        <PillButton title="Settings" icon="settings-outline" tone="soft" onPress={() => router.push('/settings')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: pageBackground,
  },
  body: {
    flex: 1,
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
});
