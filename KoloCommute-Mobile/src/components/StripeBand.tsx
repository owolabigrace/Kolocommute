import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { color, font, space } from '@/theme/tokens';

/** The danfo's black body stripe, with painted-style lettering. Used for route names and section anchors. */
export function StripeBand({ text, right }: { text: string; right?: ReactNode }) {
  return (
    <View style={styles.band}>
      <AppText variant="heading" color={color.danfo} style={styles.text} numberOfLines={1}>
        {text}
      </AppText>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  band: {
    backgroundColor: color.stripe,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  text: { fontFamily: font.black, letterSpacing: -0.4, flexShrink: 1 },
});
