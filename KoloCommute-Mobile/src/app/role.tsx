import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { Notice } from '@/components/Notice';
import { Screen } from '@/components/Screen';
import { ensureDeviceRegistered } from '@/lib/register';
import { shortAddress } from '@/lib/format';
import { useSession } from '@/state/session';
import { color, radius, space } from '@/theme/tokens';
import { ApiError } from '@/api';

function Choice({ icon, title, body, onPress, disabled }: { icon: IconName; title: string; body: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${body}`}
      style={({ pressed }) => [styles.choice, pressed && { backgroundColor: color.danfo }, disabled && { opacity: 0.5 }]}
    >
      <View style={styles.choiceIcon}>
        <Icon name={icon} size={28} color={color.danfo} />
      </View>
      <View style={styles.choiceText}>
        <AppText variant="heading">{title}</AppText>
        <AppText variant="body" color={color.ink}>
          {body}
        </AppText>
      </View>
      <Icon name="chevronRight" size={22} color={color.ink} />
    </Pressable>
  );
}

export default function Role() {
  const wallet = useSession((s) => s.wallet);
  const setRole = useSession((s) => s.setRole);
  const signOut = useSession((s) => s.signOut);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!wallet) return <Redirect href="/connect" />;

  const rider = async () => {
    setLinking(true);
    setError(null);
    try {
      await ensureDeviceRegistered(wallet);
      setRole('passenger');
      router.replace('/(passenger)/pay');
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'Could not link this phone.');
    } finally {
      setLinking(false);
    }
  };

  const driver = () => {
    setRole('driver');
    router.replace('/(driver)/collect');
  };

  return (
    <Screen scroll>
      <View style={styles.head}>
        <AppText variant="title" accessibilityRole="header">
          How will you use KoloCommute?
        </AppText>
        <AppText variant="body" color={color.inkSoft}>
          Wallet {shortAddress(wallet.address)}. You can switch later in settings.
        </AppText>
      </View>

      <View style={styles.choices}>
        <Choice icon="qr" title="I'm riding" body="Top up a pass and pay fares with a QR code." onPress={() => void rider()} disabled={linking} />
        <Choice icon="scan" title="I'm driving" body="Scan riders' QR codes and collect fares." onPress={driver} disabled={linking} />
      </View>

      {linking ? (
        <Notice title="Approve in your wallet" body="Sign once to link this phone to your pass. Signing does not move any funds." />
      ) : null}
      {error ? <Notice tone="error" title="Could not link this phone" body={error} actionLabel="Try again" onAction={() => void rider()} /> : null}

      <View style={styles.foot}>
        <Button label="Use a different wallet" variant="ghost" onPress={() => void signOut().then(() => router.replace('/connect'))} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: space.sm, marginTop: space.xl, marginBottom: space.xxl },
  choices: { gap: space.md, marginBottom: space.xl },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    backgroundColor: color.paper,
    borderRadius: radius.lg,
    padding: space.xl,
  },
  choiceIcon: { width: 56, height: 56, borderRadius: radius.md, backgroundColor: color.stripe, alignItems: 'center', justifyContent: 'center' },
  choiceText: { flex: 1, gap: 2 },
  foot: { marginTop: 'auto', paddingTop: space.xl },
});
