import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { PunchMark } from './PunchMark';
import { TicketCard } from './TicketCard';
import { color, space } from '@/theme/tokens';

/**
 * Full-screen outcome moment for both sides of a payment: a ticket drops in, then gets punched.
 * `ground` is the screen color behind the ticket (green on success, red on failure).
 */
export function ResultTicket({
  kind,
  ground,
  title,
  children,
}: {
  kind: 'ok' | 'fail';
  ground: string;
  title: string;
  children?: ReactNode;
}) {
  const drop = useRef(new Animated.Value(-420)).current;
  useEffect(() => {
    Animated.timing(drop, { toValue: 0, duration: 380, easing: Easing.out(Easing.back(1.1)), useNativeDriver: true }).start();
  }, [drop]);
  return (
    <Animated.View style={{ transform: [{ translateY: drop }] }}>
      <TicketCard ground={ground} notchY={188}>
        <View style={styles.top}>
          <PunchMark kind={kind} ink={kind === 'ok' ? color.go : color.stop} />
          <AppText variant="boardXL" color={color.stripe} align="center" numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.6} style={styles.title}>
            {title.toUpperCase()}
          </AppText>
        </View>
        <View style={styles.dashed} />
        <View style={styles.bottom}>{children}</View>
      </TicketCard>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  top: { alignItems: 'center', gap: space.lg, paddingTop: space.xxl, paddingHorizontal: space.xl, paddingBottom: space.xl, minHeight: 188 },
  title: { alignSelf: 'stretch' },
  dashed: { marginHorizontal: space.xl, borderTopWidth: 3, borderStyle: 'dashed', borderColor: color.line },
  bottom: { alignItems: 'center', gap: space.sm, paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: space.xxl },
});
