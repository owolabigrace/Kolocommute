import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { config } from '@/lib/config';
import { formatNgn, formatUsdc } from '@/lib/money';
import { color } from '@/theme/tokens';

export interface AmountProps {
  minor: string;
  size?: 'numeral' | 'title' | 'body';
  sign?: '+' | '−';
  tone?: string;
  /** Show the naira estimate line. */
  ngn?: boolean;
  align?: 'left' | 'right' | 'center';
}

/** USDC is the real value. The naira line is a labelled estimate, never a quote. */
export function Amount({ minor, size = 'title', sign, tone = color.ink, ngn = true, align = 'left' }: AmountProps) {
  const variant = size === 'numeral' ? 'numeral' : size === 'title' ? 'title' : 'bodyStrong';
  const alignItems = align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start';
  return (
    <View style={{ alignItems }}>
      <View style={styles.row}>
        <AppText variant={variant} color={tone} accessibilityLabel={`${formatUsdc(minor)} USDC`}>
          {sign ?? ''}
          {formatUsdc(minor)}
        </AppText>
        <AppText variant={size === 'numeral' ? 'heading' : 'smallStrong'} color={tone} style={styles.unit}>
          USDC
        </AppText>
      </View>
      {ngn ? (
        <AppText variant="small" color={tone === color.ink ? color.inkSoft : tone} style={tone === color.ink ? undefined : { opacity: 0.85 }}>
          about {formatNgn(minor, config.ngnPerUsdc)} (estimate)
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  unit: { opacity: 0.8 },
});
