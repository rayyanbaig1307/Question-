import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { CircleButton } from '@/components/ui/CircleButton';
import { SearchPill } from '@/components/ui/SearchPill';
import { TabHeader } from '@/components/ui/TabHeader';
import { colors, pageBackground, space } from '@/theme';
import { FriendsSearchResults, FriendsSection, useFriendsSection } from './friends/FriendsSection';
import { useTabBarSpace } from './HomeTabBar';

// The friends tools as a page of their own: the title and "Scan a code", the search box, then the friends part
// (components/home/friends/FriendsSection.tsx – follow requests, My friends, Import contacts, the invite card and
// Quick Add). Since 18 Dec 2026 the second tab is "Plans" (components/home/PlansPage.tsx) and shows that same
// friends part at its bottom; this page is the same part on its own.
// The loading itself is in the section: fetchFollowState(userId) and friendAsksIn(follow, userId) decide who is
// under "Follow requests".
// `visible`: the home screen is showing and this is the page you're on. Nothing is loaded or listened to
// while it isn't.
export function FriendsPage({ visible }: { visible: boolean }) {
  const tabSpace = useTabBarSpace();
  // The search box.
  const [query, setQuery] = useState('');
  const friends = useFriendsSection(visible, query);
  const [refreshing, setRefreshing] = useState(false);

  const pullToRefresh = async () => {
    setRefreshing(true);
    await friends.refresh();
    setRefreshing(false);
  };

  return (
    <View style={styles.fill}>
      <TabHeader
        title="Friends"
        right={<CircleButton icon="qr-code-outline" label="Scan a code" onPress={() => router.push('/scan')} />}
      />
      <SearchPill
        value={query}
        onChangeText={setQuery}
        placeholder="Find people or friends"
        label="Find people or friends"
        style={styles.search}
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: tabSpace + space.lg }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.accent} />}>
        {friends.trimmed ? <FriendsSearchResults friends={friends} /> : <FriendsSection friends={friends} />}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // See-through on a Glimpse+ theme with a moving picture behind (theme.ts pageBackground).
  fill: {
    flex: 1,
    backgroundColor: pageBackground,
  },
  search: {
    marginHorizontal: space.lg,
    marginBottom: space.md,
  },
  content: {
    paddingHorizontal: space.lg,
    gap: space.md,
  },
});
