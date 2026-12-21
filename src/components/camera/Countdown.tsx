import { Pressable, StyleSheet, Text } from 'react-native';

// ⏱️ The self-timer's countdown on the camera: a big number in the middle (3, 2, 1…). A tap anywhere stops it and no
// photo is taken. The camera page counts down (components/home/CameraPage.tsx) and takes the photo at 0.
export function Countdown({ left, onCancel }: { left: number; onCancel: () => void }) {
  return (
    <Pressable
      style={styles.fill}
      onPress={onCancel}
      accessibilityRole="button"
      accessibilityLabel={`Photo in ${left} seconds. Tap to stop the timer`}>
      <Text style={styles.number} allowFontScaling={false}>
        {left}
      </Text>
      <Text style={styles.hint} maxFontSizeMultiplier={1.3}>
        Tap to stop
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.15)',
    zIndex: 50,
    elevation: 50,
  },
  number: {
    color: '#FFFFFF',
    fontSize: 120,
    fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 12,
  },
  hint: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 15,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.7)',
    textShadowRadius: 6,
  },
});
