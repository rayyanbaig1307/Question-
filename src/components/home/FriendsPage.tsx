import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { PillButton } from '@/components/ui/PillButton';
import { TabHeader } from '@/components/ui/TabHeader';
import { pageBackground, space } from '@/theme';
import { useTabBarSpace } from './HomeTabBar';

// The Friends tab. A first, simple version: two buttons that open the screens that already exist (your
// friends list, and adding friends). The full page (search, invite, people you may know) takes its place.
// `visible`: the home screen is showing and this is the page you're on (nothing to load here yet).
export function FriendsPage({ visible }: { visible: boolean }) {
  const tabSpace = useTabBarSpace();

  return (
    <View style={styles.fill}>
      <TabHeader title="Friends" />
      <View style={[styles.body, { paddingBottom: tabSpace + space.lg }]}>
        <PillButton title="My friends" icon="people" onPress={() => router.push('/friends')} />
        <PillButton title="Add friends" icon="person-add" tone="soft" onPress={() => router.push('/add-friends')} />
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
