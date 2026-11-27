import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Icon } from './Icon';
import type { TxStatus } from '@/api';
import { color, radius, space } from '@/theme/tokens';

const LOOK: Record<TxStatus, { bg: string; fg: string; label: string }> = {
  pending: { bg: color.waitSoft, fg: color.wait, label: 'Settling' },
  confirmed: { bg: color.goSoft, fg: color.go, label: 'Confirmed' },
  failed: { bg: color.stopSoft, fg: color.stop, label: 'Failed' },
};

export function StatusPill({ status }: { status: TxStatus }) {
  const look = LOOK[status];
  return (
    <View style={[styles.pill, { backgroundColor: look.bg }]}>
      {status === 'confirmed' ? <Icon name="check" size={13} color={look.fg} stroke={3} /> : null}
      <AppText variant="smallStrong" color={look.fg}>
        {look.label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingVertical: 2,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
  },
});
