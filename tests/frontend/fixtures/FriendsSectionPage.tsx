import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { CircleButton } from '@/components/ui/CircleButton';
import { SearchPill } from '@/components/ui/SearchPill';
import { TabHeader } from '@/components/ui/TabHeader';
import { colors, pageBackground, space } from '@/theme';
import { FriendsSearchResults, FriendsSection, useFriendsSection } from '@/components/home/friends/FriendsSection';
import { useTabBarSpace } from '@/components/home/HomeTabBar';

// TEST ONLY (tests/frontend/friends-section.test.cjs): the friends part of the Plans tab
// (src/components/home/friends/FriendsSection.tsx) on a page of its own, with a title, "Scan a code" and the search
// box, so its tests can check it the way people use it. Not part of the app: while the Plans tab is switched off
// (lib/homeTabs.ts) the Friends tab is src/components/home/FriendsPage.tsx, the page that was live before Plans.
export function FriendsSectionPage({ visible }: { visible: boolean }) {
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
  // See-through on a Peekaboo+ theme with a moving picture behind (theme.ts pageBackground).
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
