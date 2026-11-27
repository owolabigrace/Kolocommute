import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon } from './Icon';
import { color, radius, space } from '@/theme/tokens';

/** Inline problem or empty-state message. Says what happened and what to do. */
export function Notice({
  title,
  body,
  tone = 'info',
  actionLabel,
  onAction,
}: {
  title: string;
  body?: string;
  tone?: 'info' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}) {
  const error = tone === 'error';
  return (
    <View style={[styles.box, { backgroundColor: error ? color.stopSoft : color.paper }]} accessibilityRole={error ? 'alert' : undefined}>
      <View style={styles.head}>
        {error ? <Icon name="alert" size={22} color={color.stop} /> : null}
        <AppText variant="bodyStrong" color={error ? color.stop : color.ink} style={styles.title}>
          {title}
        </AppText>
      </View>
      {body ? <AppText variant="body" color={color.ink}>{body}</AppText> : null}
      {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} variant={error ? 'primary' : 'secondary'} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.md, padding: space.lg, gap: space.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1 },
});
