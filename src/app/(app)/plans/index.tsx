import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { openPlansTab } from '@/components/Plans';
import { colors, space } from '@/theme';

// /plans was the Plans board 📋. Since 18 Dec 2026 the plans live on the Plans tab (the second tab of the home
// screen), so this address only sends you there: an old link or an old button never ends on a second, different
// list of plans. One plan still has its own screen (/plans/<id>) – notifications open that.
export default function PlansScreen() {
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
