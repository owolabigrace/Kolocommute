import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import * as Haptics from 'expo-haptics';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';
import { color, radius, space } from '@/theme/tokens';

type Variant = 'primary' | 'danfo' | 'secondary' | 'ghost';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: Variant;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
  hint?: string;
}

const FACE: Record<Variant, { bg: string; fg: string; border?: string; press: string }> = {
  primary: { bg: color.ink, fg: color.paper, press: '#000000' },
  danfo: { bg: color.danfo, fg: color.stripe, press: color.danfoPress },
  secondary: { bg: color.paper, fg: color.ink, border: color.ink, press: color.pavement },
  ghost: { bg: 'transparent', fg: color.ink, press: 'rgba(0,0,0,0.06)' },
};

export function Button({ label, onPress, variant = 'primary', icon, loading, disabled, style, hint }: ButtonProps) {
  const face = FACE[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={() => {
        if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress?.();
      }}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: pressed ? face.press : face.bg,
          borderColor: face.border ?? 'transparent',
          opacity: disabled ? 0.45 : 1,
          transform: [{ scale: pressed ? 0.985 : 1 }],
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={face.fg} />
      ) : (
        <View style={styles.row}>
          {icon ? <Icon name={icon} size={22} color={face.fg} /> : null}
          <AppText variant="bodyStrong" color={face.fg} style={styles.label}>
            {label}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 56,
    borderRadius: radius.md,
    borderWidth: 2,
    paddingHorizontal: space.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  label: { fontSize: 17 },
});
