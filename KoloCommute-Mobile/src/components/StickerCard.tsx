import { StyleSheet, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { AppText } from './AppText';
import { color, radius, space } from '@/theme/tokens';

/** The driver's door sticker: a black board strip over a white QR. Static; safe to print and photograph. */
export function StickerCard({
  value,
  size,
  routeName,
  fareLabel,
  qrRef,
}: {
  value: string;
  size: number;
  routeName: string;
  fareLabel: string;
  qrRef?: (instance: { toDataURL: (cb: (data: string) => void) => void } | null) => void;
}) {
  return (
    <View style={styles.card} accessible accessibilityLabel={`Door sticker for ${routeName}, ${fareLabel}`}>
      <View style={styles.strip}>
        <AppText variant="board" color={color.danfo} align="center" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          PAY THE DRIVER
        </AppText>
      </View>
      <View style={styles.qr}>
        <QRCode value={value} size={size} ecl="M" quietZone={0} color={color.stripe} backgroundColor={color.paper} getRef={qrRef as never} />
      </View>
      <View style={styles.foot}>
        <AppText variant="bodyStrong" align="center">
          {routeName}
        </AppText>
        <AppText variant="smallStrong" color={color.inkSoft} align="center">
          {fareLabel}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: color.paper, borderRadius: radius.ticket, overflow: 'hidden', borderWidth: 4, borderColor: color.stripe },
  strip: { backgroundColor: color.stripe, paddingVertical: space.md, paddingHorizontal: space.lg },
  qr: { alignItems: 'center', paddingTop: space.xl, paddingBottom: space.lg },
  foot: { gap: 2, paddingBottom: space.xl, paddingHorizontal: space.lg },
});
