import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { color, radius } from '@/theme/tokens';

/**
 * The painted board in a danfo's windshield. Danfo lettering (caps), rivets, a slight hand-hung tilt.
 * `tone="yellow"` = black lettering on yellow; `tone="black"` = yellow lettering on black (use on yellow grounds).
 */
export function DestinationBoard({
  text,
  sub,
  tone = 'yellow',
  tilt = -1.2,
  size = 'm',
}: {
  text: string;
  sub?: string;
  tone?: 'yellow' | 'black';
  tilt?: number;
  size?: 'm' | 'l';
}) {
  const face = tone === 'yellow' ? color.danfo : color.stripe;
  const ink = tone === 'yellow' ? color.stripe : color.danfo;
  const frame = tone === 'yellow' ? color.stripe : color.danfo;
  const rivets = [styles.tl, styles.tr, styles.bl, styles.br];
  return (
    <View style={[styles.outer, { backgroundColor: frame, transform: [{ rotate: `${tilt}deg` }] }]} accessible accessibilityRole="header" accessibilityLabel={sub ? `${text}. ${sub}` : text}>
      <View style={[styles.inner, { backgroundColor: face }]}>
        {rivets.map((r, i) => (
          <View key={i} style={[styles.rivet, r, { backgroundColor: ink }]} />
        ))}
        <AppText variant={size === 'l' ? 'boardXL' : 'board'} color={ink} align="center" numberOfLines={size === 'l' ? 1 : 2} adjustsFontSizeToFit minimumFontScale={0.5} style={styles.text}>
          {text.toUpperCase()}
        </AppText>
        {sub ? (
          <AppText variant="smallStrong" color={ink} align="center" style={styles.sub}>
            {sub}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: { borderRadius: radius.md, padding: 5 },
  inner: { borderRadius: radius.md - 5, paddingVertical: 12, paddingHorizontal: 26, alignItems: 'center', gap: 2 },
  text: { alignSelf: 'stretch' },
  sub: { opacity: 0.85 },
  rivet: { position: 'absolute', width: 6, height: 6, borderRadius: 3, opacity: 0.8 },
  tl: { top: 6, left: 7 },
  tr: { top: 6, right: 7 },
  bl: { bottom: 6, left: 7 },
  br: { bottom: 6, right: 7 },
});
