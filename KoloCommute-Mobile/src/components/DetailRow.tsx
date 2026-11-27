import { Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { color, space } from '@/theme/tokens';

export function DetailRow({ label, value, copy }: { label: string; value: string; copy?: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    if (!copy) return;
    try {
      await Clipboard.setStringAsync(copy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <View style={styles.row}>
      <AppText variant="small" color={color.inkSoft} style={styles.label}>
        {label}
      </AppText>
      <View style={styles.valueWrap}>
        <AppText variant="bodyStrong" align="right" style={styles.value} selectable>
          {value}
        </AppText>
        {copy ? (
          <Pressable onPress={onCopy} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Copy ${label}`}>
            {copied ? <AppText variant="smallStrong" color={color.go}>Copied</AppText> : <Icon name="copy" size={18} color={color.inkSoft} />}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: space.lg, paddingVertical: space.md },
  label: { width: 96, paddingTop: 2 },
  valueWrap: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: space.sm },
  value: { flexShrink: 1 },
});
