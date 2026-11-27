import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Notice } from '@/components/Notice';
import { StripeBand } from '@/components/StripeBand';
import { isMock } from '@/lib/config';
import { useSession } from '@/state/session';
import { color, radius, space } from '@/theme/tokens';
import {
  connectDemo,
  connectSeeker,
  getSeekerButton,
  walletAvailability,
  type Availability,
  type WalletSession,
} from '@/wallet';

export default function Connect() {
  const setWallet = useSession((s) => s.setWallet);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(async () => setAvailability(await walletAvailability()), []);
  useEffect(() => {
    void check();
  }, [check]);

  const finish = (w: WalletSession) => {
    setWallet(w);
    router.replace('/role');
  };

  const run = async (fn: () => Promise<WalletSession>) => {
    setBusy(true);
    setError(null);
    try {
      finish(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const SeekerButton = availability === 'certified' ? getSeekerButton() : null;
  const canConnect = availability === 'certified' || availability === 'other';

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={styles.hero}>
        <View style={styles.heroBody}>
          <View style={styles.mark}>
            <Icon name="bus" size={30} color={color.danfo} />
          </View>
          <AppText variant="display" style={styles.headline} accessibilityRole="header">
            Your money can come from anywhere. Your ride starts here.
          </AppText>
        </View>
      </SafeAreaView>

      <StripeBand text="KoloCommute" />

      <SafeAreaView edges={['bottom']} style={styles.panel}>
        <View style={styles.actions}>
          {error ? <Notice tone="error" title="Could not connect" body={error} /> : null}

          {SeekerButton ? (
            <SeekerButton variant="connect" theme="light" enabled={!busy} style={styles.seeker} onPress={() => void run(connectSeeker)} />
          ) : canConnect ? (
            <Button label="Connect wallet" icon="pass" loading={busy} onPress={() => void run(connectSeeker)} />
          ) : availability === 'none' ? (
            <Notice
              title="No Solana wallet on this phone"
              body="Install Phantom or Solflare, then check again."
              actionLabel="Check again"
              onAction={() => void check()}
            />
          ) : availability === 'unsupported' && !isMock ? (
            <Notice
              title="Open the Android app"
              body="Wallet connection works in the KoloCommute Android app, not in a browser."
            />
          ) : null}

          {isMock ? (
            <Button
              label="Use a demo wallet"
              variant={canConnect ? 'secondary' : 'primary'}
              loading={busy}
              onPress={() => void run(connectDemo)}
              hint="Creates a throwaway wallet for the demo. No real funds."
            />
          ) : null}

          <AppText variant="small" color={color.inkSoft} align="center">
            Connecting only shares your public address. It never moves money.
          </AppText>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.pavement },
  hero: { flex: 1, backgroundColor: color.danfo },
  heroBody: { flex: 1, justifyContent: 'space-between', paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: space.xxl },
  mark: { width: 56, height: 56, borderRadius: radius.md, backgroundColor: color.stripe, alignItems: 'center', justifyContent: 'center' },
  headline: { color: color.stripe },
  panel: { backgroundColor: color.pavement },
  actions: { padding: space.xl, gap: space.md },
  seeker: { height: 56, width: '100%' },
});
