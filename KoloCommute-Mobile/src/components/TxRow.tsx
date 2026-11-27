import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Amount } from './Amount';
import { StatusPill } from './StatusPill';
import type { Tx } from '@/api';
import { timeOf } from '@/lib/format';
import { color, radius, space } from '@/theme/tokens';

export function txTitle(tx: Tx): string {
  if (tx.kind === 'topup') return `Top-up from ${tx.sourceChain ?? 'another chain'}`;
  return tx.routeName ?? 'Ride';
}

export function TxRow({ tx, onPress }: { tx: Tx; onPress?: () => void }) {
  const failed = tx.status === 'failed';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${txTitle(tx)}, ${tx.status}`}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: color.pavement }]}
    >
      <View style={styles.main}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {txTitle(tx)}
        </AppText>
        <View style={styles.meta}>
          <AppText variant="small" color={color.inkSoft}>
            {timeOf(tx.createdAt)}
          </AppText>
          <StatusPill status={tx.status} />
        </View>
      </View>
      <Amount
        minor={tx.amount}
        size="body"
        align="right"
        sign={tx.direction === 'in' ? '+' : '−'}
        tone={failed ? color.inkSoft : tx.direction === 'in' ? color.go : color.ink}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: color.paper,
    borderRadius: radius.md,
  },
  main: { flex: 1, gap: 4 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
