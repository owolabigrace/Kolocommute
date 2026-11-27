import { Linking, StyleSheet, View } from 'react-native';
import Constants from 'expo-constants';
import { Redirect, router } from 'expo-router';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { DetailRow } from '@/components/DetailRow';
import { Screen } from '@/components/Screen';
import { config, explorerAddressUrl, isMock } from '@/lib/config';
import { shortAddress } from '@/lib/format';
import { useSession } from '@/state/session';
import { color, radius, space } from '@/theme/tokens';

export default function Settings() {
  const wallet = useSession((s) => s.wallet);
  const role = useSession((s) => s.role);
  const signOut = useSession((s) => s.signOut);
  if (!wallet) return <Redirect href="/connect" />;

  let host = '';
  try {
    host = config.apiUrl ? new URL(config.apiUrl).host : '';
  } catch {
    host = config.apiUrl;
  }

  return (
    <Screen scroll>
      <View style={styles.head}>
        <AppText variant="title" accessibilityRole="header">
          Settings
        </AppText>
        <Button label="Close" variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={styles.close} />
      </View>

      <AppText variant="heading" style={styles.h}>
        Wallet
      </AppText>
      <View style={styles.card}>
        <DetailRow label="Address" value={shortAddress(wallet.address, 6, 6)} copy={wallet.address} />
        <DetailRow label="Type" value={wallet.kind === 'demo' ? 'Demo wallet' : 'Solana wallet'} />
      </View>
      {wallet.kind === 'seeker' ? (
        <Button label="View address on Explorer" icon="external" variant="ghost" onPress={() => void Linking.openURL(explorerAddressUrl(wallet.address))} style={styles.link} />
      ) : null}

      <AppText variant="heading" style={styles.h}>
        Mode
      </AppText>
      <View style={styles.card}>
        <DetailRow label="Using the app as" value={role === 'driver' ? 'Driver' : 'Rider'} />
      </View>
      <Button
        label={role === 'driver' ? 'Switch to rider' : 'Switch to driver'}
        variant="secondary"
        onPress={() => router.replace('/role')}
        style={styles.link}
      />

      <AppText variant="heading" style={styles.h}>
        This build
      </AppText>
      <View style={styles.card}>
        <DetailRow label="Data" value={isMock ? 'Demo (simulated)' : 'Live'} />
        <DetailRow label="Network" value={config.cluster === 'devnet' ? 'Solana devnet' : 'Solana mainnet'} />
        {host ? <DetailRow label="Server" value={host} /> : null}
        <DetailRow label="Version" value={Constants.expoConfig?.version ?? 'dev'} />
      </View>

      <View style={styles.foot}>
        <Button
          label="Disconnect wallet"
          variant="secondary"
          onPress={() => void signOut().then(() => router.replace('/connect'))}
          hint="Signs you out on this phone. Your pass and funds stay with your wallet."
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.md },
  close: { minHeight: 44, paddingHorizontal: space.md },
  h: { marginTop: space.xl, marginBottom: space.sm },
  card: { backgroundColor: color.paper, borderRadius: radius.md, paddingHorizontal: space.lg },
  link: { marginTop: space.sm },
  foot: { marginTop: space.huge },
});
