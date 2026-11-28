import { Linking, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Amount } from '@/components/Amount';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { DetailRow } from '@/components/DetailRow';
import { Icon } from '@/components/Icon';
import { Notice } from '@/components/Notice';
import { Screen } from '@/components/Screen';
import { txTitle } from '@/components/TxRow';
import { useTransaction } from '@/hooks/queries';
import { explorerTxUrl } from '@/lib/config';
import { proofOf } from '@/lib/proof';
import { shortAddress } from '@/lib/format';
import { useSession } from '@/state/session';
import { failureMessage } from '@/api';
import { color, radius, space } from '@/theme/tokens';

const FULL = new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' });

export default function Receipt() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const wallet = useSession((s) => s.wallet);
  const q = useTransaction(id, wallet?.address);
  const tx = q.data;
  // A single tested rule decides this; never re-derive it inline (see src/lib/proof.ts).
  const proof = proofOf(tx ?? {});

  const tone = !tx
    ? { bg: color.paper, fg: color.ink, label: '' }
    : tx.status === 'confirmed'
      ? { bg: color.go, fg: color.paper, label: tx.kind === 'topup' ? 'Top-up confirmed' : tx.direction === 'out' ? 'Payment confirmed' : 'Fare received' }
      : tx.status === 'pending'
        ? { bg: color.danfo, fg: color.stripe, label: 'Settling on Solana' }
        : { bg: color.stop, fg: color.paper, label: 'Payment failed' };

  return (
    <Screen scroll>
      <View style={styles.nav}>
        <Button label="Back" icon="back" variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={styles.back} />
      </View>

      {q.isError ? (
        <Notice tone="error" title="Could not load this receipt" body="Check your connection and try again." actionLabel="Try again" onAction={() => void q.refetch()} />
      ) : !tx ? (
        <AppText variant="body" color={color.inkSoft}>
          Loading receipt…
        </AppText>
      ) : (
        <>
          <View style={[styles.hero, { backgroundColor: tone.bg }]}>
            <View style={styles.heroIcon}>
              <Icon name={tx.status === 'failed' ? 'x' : tx.status === 'pending' ? 'refresh' : 'check'} size={26} color={tone.bg === color.danfo ? color.stripe : tone.bg} stroke={3} />
            </View>
            <AppText variant="title" color={tone.fg}>
              {tone.label}
            </AppText>
            <Amount minor={tx.amount} size="numeral" tone={tone.fg} ngn={false} />
            {tx.failureReason ? (
              <AppText variant="body" color={tone.fg}>
                {failureMessage(tx.failureReason)}
              </AppText>
            ) : null}
          </View>

          <View style={styles.card}>
            <DetailRow label={tx.kind === 'topup' ? 'Source' : 'Route'} value={txTitle(tx)} />
            <DetailRow label="When" value={FULL.format(new Date(tx.createdAt))} />
            {tx.counterparty ? (
              <DetailRow label={tx.direction === 'out' ? 'Paid to' : 'Paid by'} value={shortAddress(tx.counterparty)} copy={tx.counterparty} />
            ) : null}
            <DetailRow label="Receipt ID" value={tx.id} copy={tx.id} />
          </View>

          <View style={styles.proof}>
            <AppText variant="heading">Proof of payment</AppText>
            {proof.kind === 'simulated' ? (
              <Notice
                title="Simulated payment"
                body="This is demo data. It has no record on Solana, so there is nothing to verify on an explorer."
              />
            ) : proof.kind === 'signature' ? (
              <>
                <View style={styles.card}>
                  <DetailRow label="Signature" value={shortAddress(proof.signature, 8, 8)} copy={proof.signature} />
                </View>
                <Button label="View on Solana Explorer" icon="external" onPress={() => void Linking.openURL(explorerTxUrl(proof.signature))} />
              </>
            ) : (
              <Notice title="Proof appears after settlement" body="The Solana transaction signature shows up here once the payment settles." />
            )}
            {tx.sourceTxUrl ? (
              <Button label="View source transaction" icon="external" variant="secondary" onPress={() => void Linking.openURL(tx.sourceTxUrl!)} />
            ) : null}
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  nav: { marginLeft: -space.sm, marginBottom: space.sm },
  back: { alignSelf: 'flex-start', minHeight: 44, paddingHorizontal: space.sm },
  hero: { borderRadius: radius.lg, padding: space.xl, gap: space.md },
  heroIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: color.paper, alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: color.paper, borderRadius: radius.md, paddingHorizontal: space.lg, marginTop: space.lg },
  proof: { marginTop: space.xxl, gap: space.md },
});
