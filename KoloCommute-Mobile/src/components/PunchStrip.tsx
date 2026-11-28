import { StyleSheet, View } from 'react-native';
import { color } from '@/theme/tokens';

/** A punch-card row: solid dots are rides you can still afford, rings are used up. */
export function PunchStrip({ left, total = 10, on = color.danfo, off = '#6B6860' }: { left: number; total?: number; on?: string; off?: string }) {
  const n = Math.max(0, Math.min(total, left));
  return (
    <View style={styles.row} accessibilityElementsHidden importantForAccessibility="no">
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={[styles.dot, i < n ? { backgroundColor: on, borderColor: on } : { borderColor: off }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 6, flexWrap: 'nowrap' },
  dot: { width: 20, height: 20, borderRadius: 10, borderWidth: 3 },
});
