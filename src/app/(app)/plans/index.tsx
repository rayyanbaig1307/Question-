import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { PlansPage } from '@/components/home/PlansPage';
import { openPlansTab } from '@/components/Plans';
import { PLANS_TAB_SHOWN } from '@/lib/homeTabs';
import { colors, space } from '@/theme';

// /plans. While the Plans tab is switched off (PLANS_TAB_SHOWN in lib/homeTabs.ts – the owner, 19 Dec 2026: the
// second tab stays Friends) this is the Plans screen: the same plans as the tab ("I'm down", Who's down, Today's
// plans, Make a plan, the small map) with a back button, opened from the 📋 on Home and on the map.
// While the tab is on, this address only sends you there: an old link or an old button never ends on a second,
// different list of plans. One plan still has its own screen (/plans/<id>) – notifications open that.
export default function PlansScreen() {
  return PLANS_TAB_SHOWN ? <ToPlansTab /> : <PlansOnItsOwn />;
}

function PlansOnItsOwn() {
  const focused = useIsFocused();
  return <PlansPage visible={focused} asScreen />;
}

function ToPlansTab() {
  useEffect(() => {
    openPlansTab();
  }, []);
  // Drawn for a moment while the home screen comes back.
  return (
    <View style={styles.fill}>
      <ActivityIndicator style={styles.loading} color={colors.accent} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    marginTop: space.xxl,
  },
});
