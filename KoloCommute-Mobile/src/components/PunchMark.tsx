import { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Icon } from './Icon';
import { color } from '@/theme/tokens';

/**
 * The one celebratory motion in the app: a ticket punch. The mark stamps down (fast scale-in with a hard
 * haptic on contact), then a single ring ripples out. Reduced to a plain fade on failure.
 */
export function PunchMark({ kind = 'ok', ink = color.go, size = 104 }: { kind?: 'ok' | 'fail'; ink?: string; size?: number }) {
  const stamp = useRef(new Animated.Value(2.4)).current;
  const alpha = useRef(new Animated.Value(0)).current;
  const ring = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(alpha, { toValue: 1, duration: 120, useNativeDriver: true }),
      Animated.timing(stamp, { toValue: 1, duration: 190, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start(({ finished }) => {
      if (!finished) return;
      if (Platform.OS !== 'web') {
        void Haptics.impactAsync(kind === 'ok' ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      }
      if (kind === 'ok') Animated.timing(ring, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    });
  }, [alpha, stamp, ring, kind]);

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no">
      {kind === 'ok' ? (
        <Animated.View
          style={[
            styles.ring,
            { width: size, height: size, borderRadius: size / 2, borderColor: ink },
            { opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }), transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 1.9] }) }] },
          ]}
        />
      ) : null}
      <Animated.View
        style={[
          styles.disc,
          { width: size, height: size, borderRadius: size / 2, borderColor: ink, opacity: alpha, transform: [{ scale: stamp }] },
        ]}
      >
        <Icon name={kind === 'ok' ? 'check' : 'x'} size={size * 0.5} color={ink} stroke={3.4} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  disc: { borderWidth: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  ring: { position: 'absolute', borderWidth: 3 },
});
