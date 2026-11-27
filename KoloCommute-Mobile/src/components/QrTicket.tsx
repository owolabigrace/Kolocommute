import { StyleSheet, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { AppText } from './AppText';
import { color, radius, space } from '@/theme/tokens';

/**
 * A punched bus ticket: QR above a perforation, validity below. The notches match the screen behind it,
 * so pass `ground` = the screen's background color.
 */
export function QrTicket({
  value,
  size,
  ground,
  msLeft,
  ttlMs,
  footer,
}: {
  value: string;
  size: number;
  ground: string;
  msLeft: number;
  ttlMs: number;
  footer?: string;
}) {
  const seconds = Math.ceil(msLeft / 1000);
  const mm = Math.floor(seconds / 60);
  const ss = String(seconds % 60).padStart(2, '0');
  const ratio = Math.max(0, Math.min(1, msLeft / ttlMs));
  const low = seconds <= 20;
  return (
    <View style={styles.ticket} accessible accessibilityLabel={`Payment QR code. Valid for ${mm} minutes ${ss} seconds.`}>
      <View style={styles.qrWrap}>
        <QRCode value={value} size={size} ecl="M" quietZone={0} color={color.stripe} backgroundColor={color.paper} />
      </View>
      <View style={styles.perforation}>
        <View style={[styles.notch, styles.notchLeft, { backgroundColor: ground }]} />
        <View style={styles.dashes} />
        <View style={[styles.notch, styles.notchRight, { backgroundColor: ground }]} />
      </View>
      <View style={styles.foot}>
        <View style={styles.footRow}>
          <AppText variant="smallStrong" color={low ? color.stop : color.ink}>
            Valid for {mm}:{ss}
          </AppText>
          {footer ? (
            <AppText variant="small" color={color.inkSoft}>
              {footer}
            </AppText>
          ) : null}
        </View>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${ratio * 100}%`, backgroundColor: low ? color.stop : color.stripe }]} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ticket: { backgroundColor: color.paper, borderRadius: radius.ticket, overflow: 'visible' },
  qrWrap: { alignItems: 'center', paddingTop: space.xxl, paddingBottom: space.xl },
  perforation: { height: 28, justifyContent: 'center' },
  dashes: { marginHorizontal: space.xxl, borderTopWidth: 2, borderStyle: 'dashed', borderColor: color.line },
  notch: { position: 'absolute', width: 28, height: 28, borderRadius: 14, top: 0 },
  notchLeft: { left: -14 },
  notchRight: { right: -14 },
  foot: { paddingHorizontal: space.xxl, paddingTop: space.sm, paddingBottom: space.xl, gap: space.sm },
  footRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  track: { height: 6, borderRadius: 3, backgroundColor: color.pavement, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
});
