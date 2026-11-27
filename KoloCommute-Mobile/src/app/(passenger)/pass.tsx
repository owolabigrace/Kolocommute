import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Pressable, Share, StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { mockBackend } from '@/api';
import { Amount } from '@/components/Amount';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Notice } from '@/components/Notice';
import { Screen } from '@/components/Screen';
import { TxRow } from '@/components/TxRow';
import { fundingLink, isMock } from '@/lib/config';
import { timeOf } from '@/lib/format';
import { usePass, useTransactions } from '@/hooks/queries';
import { useSession } from '@/state/session';
import { color, radius, space } from '@/theme/tokens';

export default function PassScreen() {
  const wallet = useSession((s) => s.wallet)!;
  const qc = useQueryClient();
  const [waiting, setWaiting] = useState(false);
  const [received, setReceived] = useState<string | null>(null);
  const pass = usePass(wallet.address, waiting ? 4_000 : 15_000);
  const txs = useTransactions(wallet.address, waiting ? 4_000 : 15_000);
  const prev = useRef<string | undefined>(undefined);

  // Detect a top-up landing: balance went up while we were waiting.
  useEffect(() => {
    const b = pass.data?.balance;
    if (b === undefined) return;
    if (prev.current !== undefined && BigInt(b) > BigInt(prev.current)) {
      setReceived((BigInt(b) - BigInt(prev.current)).toString());
      setWaiting(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    prev.current = b;
  }, [pass.data?.balance]);

  useEffect(() => {
    if (!received) return;
    const t = setTimeout(() => setReceived(null), 8_000);
    return () => clearTimeout(t);
  }, [received]);

  // Coming back from the browser/funding page: refresh straight away.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void qc.invalidateQueries();
    });
    return () => sub.remove();
  }, [qc]);

  // Stop fast-polling after 10 minutes so we never poll forever.
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setWaiting(false), 10 * 60_000);
    return () => clearTimeout(t);
  }, [waiting]);

  const link = fundingLink(wallet.address);
  const topUp = useCallback(async () => {
    setReceived(null);
    setWaiting(true);
    try {
      await Linking.openURL(link);
    } catch {
      setWaiting(false);
    }
  }, [link]);

  const share = useCallback(async () => {
    try {
      await Share.share({ message: `Top up my KoloCommute transit pass from any supported network: ${link}` });
    } catch {
      /* dismissed */
    }
  }, [link]);

  const refreshing = pass.isRefetching || txs.isRefetching;
  const recent = (txs.data ?? []).slice(0, 3);

  return (
    <Screen
      scroll
      refreshing={refreshing && !waiting}
      onRefresh={() => {
        void pass.refetch();
        void txs.refetch();
      }}
    >
      <View style={styles.header}>
        <AppText variant="title" accessibilityRole="header">
          Your pass
        </AppText>
        <Pressable onPress={() => router.push('/settings')} hitSlop={12} accessibilityRole="button" accessibilityLabel="Settings" style={styles.iconBtn}>
          <Icon name="sliders" size={22} color={color.ink} />
        </Pressable>
      </View>

      <View style={styles.card}>
        <AppText variant="small" color={color.inkSoft}>
          Balance
        </AppText>
        {pass.data ? (
          <Amount minor={pass.data.balance} size="numeral" />
        ) : pass.isError ? (
          <AppText variant="body" color={color.stop}>
            Could not load your balance. Pull down to retry.
          </AppText>
        ) : (
          <AppText variant="numeral" color={color.line}>
            0.00
          </AppText>
        )}
        {pass.data ? (
          <AppText variant="small" color={color.inkSoft}>
            Updated {timeOf(pass.data.updatedAt)}
          </AppText>
        ) : null}
      </View>

      {received ? (
        <View style={styles.gap}>
          <Notice title="Top-up received" body={`${(Number(received) / 1e6).toFixed(2)} USDC was added to your pass.`} />
        </View>
      ) : waiting ? (
        <View style={styles.gap}>
          <Notice title="Waiting for your top-up" body="Finish the transfer in your browser. Your balance updates here as soon as it lands on Solana." />
        </View>
      ) : null}

      <View style={styles.actions}>
        <Button label="Top up" icon="plus" onPress={() => void topUp()} hint="Opens the funding page in your browser" />
        <Button label="Ask someone to top up" icon="share" variant="secondary" onPress={() => void share()} />
        <AppText variant="small" color={color.inkSoft}>
          Fund from another network such as Base or Ethereum. It arrives as USDC on Solana.
        </AppText>
      </View>

      {isMock ? (
        <View style={styles.demo}>
          <AppText variant="smallStrong">Demo: skip the funding page</AppText>
          <Button
            label="Simulate a 5 USDC top-up from Base"
            variant="secondary"
            onPress={() => {
              mockBackend.demoTopUp(wallet.address, 5_000_000n, 'Base');
              void qc.invalidateQueries();
            }}
          />
        </View>
      ) : null}

      <View style={styles.sectionHead}>
        <AppText variant="heading">Recent</AppText>
        {recent.length > 0 ? <Button label="See all" variant="ghost" onPress={() => router.navigate('/(passenger)/rides')} style={styles.seeAll} /> : null}
      </View>
      {recent.length === 0 ? (
        <Notice title="Nothing yet" body="Top-ups and rides will show up here." />
      ) : (
        <View style={styles.list}>
          {recent.map((t) => (
            <TxRow key={t.id} tx={t} onPress={() => router.push({ pathname: '/receipt/[id]', params: { id: t.id } })} />
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.lg },
  iconBtn: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: color.paper, alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: color.paper, borderRadius: radius.lg, padding: space.xl, gap: space.xs },
  gap: { marginTop: space.md },
  actions: { gap: space.md, marginTop: space.xl },
  demo: { marginTop: space.xl, padding: space.lg, gap: space.md, borderRadius: radius.md, borderWidth: 2, borderStyle: 'dashed', borderColor: color.inkSoft },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.xxl, marginBottom: space.sm },
  seeAll: { minHeight: 40, paddingHorizontal: space.sm },
  list: { gap: space.sm },
});
