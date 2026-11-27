import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Amount } from '@/components/Amount';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Notice } from '@/components/Notice';
import { QrTicket } from '@/components/QrTicket';
import { StripeBand } from '@/components/StripeBand';
import { txTitle } from '@/components/TxRow';
import { useQrTicket } from '@/hooks/useQrTicket';
import { usePass, useTransactions } from '@/hooks/queries';
import { ensureDeviceRegistered } from '@/lib/register';
import { formatUsdc } from '@/lib/money';
import { useSession } from '@/state/session';
import { tabScreenOptions } from '@/theme/navigation';
import { color, radius, space } from '@/theme/tokens';
import type { Tx } from '@/api';

/** The money screen: opened at the bus door. Yellow ground, one big ticket, nothing else competing. */
export default function PayScreen() {
  const wallet = useSession((s) => s.wallet)!;
  const registeredFor = useSession((s) => s.registeredFor);
  const [focused, setFocused] = useState(false);
  const openedAt = useRef(Date.now());
  const dismissed = useRef(new Set<string>());
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const { width, height } = useWindowDimensions();

  useFocusEffect(
    useCallback(() => {
      openedAt.current = Date.now();
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  const registered = !!registeredFor && registeredFor.startsWith(`${wallet.address}:`);
  const pass = usePass(wallet.address, focused ? 5_000 : 15_000);
  const txs = useTransactions(wallet.address, focused ? 2_500 : false);
  const qr = useQrTicket(wallet.address, focused && registered);

  // A fare that landed after this screen opened = "you paid".
  const paid: Tx | undefined = (txs.data ?? []).find(
    (t) => t.kind === 'fare' && t.direction === 'out' && new Date(t.createdAt).getTime() >= openedAt.current - 1_000 && !dismissed.current.has(t.id),
  );

  const balance = pass.data ? BigInt(pass.data.balance) : null;
  const showQr = registered && !!qr.text && balance !== null && balance > 0n;
  const navigation = useNavigation();
  useEffect(() => {
    navigation.setOptions({ tabBarStyle: paid ? { display: 'none' } : tabScreenOptions.tabBarStyle });
  }, [navigation, paid]);
  // Fit the ticket to the screen: ~400px of the height goes to header, ticket chrome and the tab bar.
  const ticketSize = Math.max(180, Math.min(280, width - space.xl * 2 - space.xxl * 2, height - 400));

  const link = async () => {
    setLinking(true);
    setLinkError(null);
    try {
      await ensureDeviceRegistered(wallet);
    } catch (e) {
      setLinkError((e as Error).message);
    } finally {
      setLinking(false);
    }
  };

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={styles.top}>
        <View style={styles.titleRow}>
          <AppText variant="title" color={color.stripe} accessibilityRole="header">
            Pay your fare
          </AppText>
          {balance !== null ? (
            <View style={styles.chip} accessibilityLabel={`Balance ${formatUsdc(balance)} USDC`}>
              <AppText variant="smallStrong">{formatUsdc(balance)} USDC</AppText>
            </View>
          ) : null}
        </View>
      </SafeAreaView>
      <StripeBand text="Show this to the driver" />

      <ScrollView style={styles.scroll} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {!registered ? (
          <Notice
            title="Link this phone to your pass"
            body="Sign once in your wallet so drivers can verify your QR code. Signing does not move any funds."
            actionLabel={linking ? 'Waiting for wallet…' : 'Link this phone'}
            onAction={() => void link()}
          />
        ) : balance !== null && balance === 0n ? (
          <Notice
            title="Your pass is empty"
            body="Top up before you board. It takes a minute from any supported network."
            actionLabel="Top up"
            onAction={() => router.navigate('/(passenger)/pass')}
          />
        ) : showQr && qr.text ? (
          <QrTicket value={qr.text} size={ticketSize} ground={color.danfo} msLeft={qr.msLeft} ttlMs={qr.ttlMs} footer="Refreshes itself" />
        ) : qr.error ? (
          <Notice tone="error" title="No QR code" body={qr.error} actionLabel="Try again" onAction={() => void qr.refresh()} />
        ) : (
          <AppText variant="body" align="center">
            Preparing your code…
          </AppText>
        )}
        {linkError ? <Notice tone="error" title="Could not link this phone" body={linkError} /> : null}
        {showQr ? (
          <AppText variant="small" align="center" color={color.stripe} style={styles.note}>
            A screenshot stops working when the timer ends.
          </AppText>
        ) : null}
      </ScrollView>

      {paid ? (
        <PaidOverlay
          tx={txs.data?.find((t) => t.id === paid.id) ?? paid}
          onDone={() => {
            dismissed.current.add(paid.id);
            void txs.refetch();
            void pass.refetch();
          }}
        />
      ) : null}
    </View>
  );
}

/** The one celebratory moment: the ticket is punched. */
function PaidOverlay({ tx, onDone }: { tx: Tx; onDone: () => void }) {
  const fade = useRef(new Animated.Value(0)).current;
  const lift = useRef(new Animated.Value(24)).current;
  useEffect(() => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }),
      Animated.spring(lift, { toValue: 0, friction: 7, useNativeDriver: true }),
    ]).start();
  }, [fade, lift]);
  const settling = tx.status === 'pending';
  const failed = tx.status === 'failed';
  return (
    <Animated.View style={[styles.overlay, { opacity: fade, backgroundColor: failed ? color.stop : color.go }]} accessibilityViewIsModal>
      <SafeAreaView style={styles.overlayInner}>
        <Animated.View style={[styles.overlayContent, { transform: [{ translateY: lift }] }]}>
          <View style={styles.bigCheck}>
            <Icon name={failed ? 'x' : 'check'} size={56} color={failed ? color.stop : color.go} stroke={3} />
          </View>
          <AppText variant="display" color={color.paper} align="center">
            {failed ? 'Payment failed' : 'Paid'}
          </AppText>
          <Amount minor={tx.amount} size="title" tone={color.paper} align="center" ngn={false} />
          <AppText variant="body" color={color.paper} align="center">
            {txTitle(tx)}
          </AppText>
          <AppText variant="smallStrong" color={color.paper} align="center">
            {failed ? 'You were not charged.' : settling ? 'Settling on Solana…' : 'Confirmed'}
          </AppText>
        </Animated.View>
        <View style={styles.overlayActions}>
          <Button label="View receipt" variant="secondary" onPress={() => router.push({ pathname: '/receipt/[id]', params: { id: tx.id } })} />
          <Button label="Done" variant="primary" onPress={onDone} />
        </View>
      </SafeAreaView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.danfo },
  top: { backgroundColor: color.danfo },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: space.lg },
  chip: { backgroundColor: color.paper, borderRadius: radius.pill, paddingVertical: space.xs + 2, paddingHorizontal: space.md },
  scroll: { flex: 1 },
  body: { flexGrow: 1, paddingHorizontal: space.xl, paddingTop: space.xxl, paddingBottom: space.xl, gap: space.lg },
  note: { opacity: 0.8 },
  overlay: { ...StyleSheet.absoluteFill },
  overlayInner: { flex: 1, justifyContent: 'space-between', padding: space.xl },
  overlayContent: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  bigCheck: { width: 112, height: 112, borderRadius: 56, backgroundColor: color.paper, alignItems: 'center', justifyContent: 'center', marginBottom: space.md },
  overlayActions: { gap: space.md },
});
