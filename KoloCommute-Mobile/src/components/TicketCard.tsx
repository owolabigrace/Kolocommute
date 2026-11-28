import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { color, radius } from '@/theme/tokens';

/**
 * A ticket-shaped surface: semicircle bites out of both edges at `notchY`, colored to match the screen behind.
 * Replaces the generic rounded card.
 */
export function TicketCard({
  children,
  ground,
  background = color.paper,
  notchY,
  style,
}: {
  children: ReactNode;
  ground: string;
  background?: string;
  /** Distance from the top to the notch center. Omit for a plain ticket with no side bites. */
  notchY?: number;
  style?: ViewStyle;
}) {
  return (
    <View style={[styles.card, { backgroundColor: background }, style]}>
      {children}
      {notchY !== undefined ? (
        <>
          <View style={[styles.notch, { top: notchY - 13, left: -13, backgroundColor: ground }]} />
          <View style={[styles.notch, { top: notchY - 13, right: -13, backgroundColor: ground }]} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.ticket },
  notch: { position: 'absolute', width: 26, height: 26, borderRadius: 13 },
});
