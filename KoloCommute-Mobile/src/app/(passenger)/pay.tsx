import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Amount } from '@/components/Amount';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Notice } from '@/components/Notice';
import { StripeBand } from '@/components/StripeBand';
import { txTitle } from '@/components/TxRow';
import { usePass, useRoutes, useTransactions } from '@/hooks/queries';
import { ensureDeviceRegistered } from '@/lib/register';
import { formatUsdc } from '@/lib/money';
import { api, ApiError, failureMessage, type Route } from '@/api';
import { demoDriverWallet } from '@/api/mockDemo';
import { config, isMock } from '@/lib/config';
import { getDeviceKeys } from '@/lib/keys';
import { createQr } from '@/lib/qr';
import { parseSticker } from '@/lib/sticker';
import { shortAddress } from '@/lib/format';
import { useSession } from '@/state/session';
import { tabScreenOptions } from '@/theme/navigation';
import { color, radius, space } from '@/theme/tokens';
import type { Tx } from '@/api';

/** The money screen: opened at the bus door. Scan the driver's sticker, confirm, pay. */
export default function PayScreen() {
  const wallet = useSession((s) => s.wallet)!;
  const registeredFor = useSession((s) => s.registeredFor);
  const [focused, setFocused] = useState(false);
  const openedAt = useRef(Date.now());
  const dismissed = useRef(new Set<string>());
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const { width } = useWindowDimensions();

  const routes = useRoutes();
  const [perm, requestPerm] = useCameraPermissions();
  const [scanned, setScanned] = useState<{ driver: string; route: Route } | null>(null);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const lock = useRef(false);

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

  // A fare that landed after this screen opened = "you paid".
  const paid: Tx | undefined = (txs.data ?? []).find(
    (t) => t.kind === 'fare' && t.direction === 'out' && new Date(t.createdAt).getTime() >= openedAt.current - 1_000 && !dismissed.current.has(t.id),
  );

  const balance = pass.data ? BigInt(pass.data.balance) : null;
  const navigation = useNavigation();
  useEffect(() => {
    navigation.setOptions({ tabBarStyle: paid ? { display: 'none' } : tabScreenOptions.tabBarStyle });
  }, [navigation, paid]);

  const take = useCallback(
    (text: string) => {
      if (lock.current) return;
      const parsed = parseSticker(text);
      if (!parsed.ok) {
        // A rider pointing the camera at the wrong thing is the common case, not an attack.
        setHint(parsed.reason === 'not_kolocommute' ? 'That is not a KoloCommute sticker.' : 'That sticker is damaged. Ask the driver.');
        return;
      }
      const route = (routes.data ?? []).find((r) => r.id === parsed.sticker.routeId);
      if (!route) {
        setHint('That route is not running. Ask the driver to check their sticker.');
        return;
      }
      lock.current = true;
      setHint(null);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      setScanned({ driver: parsed.sticker.driver, route });
    },
    [routes.data],
  );

  const reset = useCallback(() => {
    lock.current = false;
    setScanned(null);
    setPayError(null);
  }, []);

  const pay = useCallback(async () => {
    if (!scanned) return;
    setPaying(true);
    setPayError(null);
    try {
      // One authorization, signed now, naming this driver and this route. The fare is never sent -- the
      // backend derives it from the route, so a tampered client cannot choose what it pays.
      const keys = await getDeviceKeys();
      const { text, payload } = createQr({
        wallet: wallet.address,
        driver: scanned.driver,
        routeId: scanned.route.id,
        keys,
        now: Date.now(),
        ttlMs: config.qrTtlMs,
      });
      // The nonce is the idempotency key, so a retry of this exact authorization can never double-charge.
      await api.createCharge({ authorization: text, idempotencyKey: payload.nonce });
      setScanned(null);
      lock.current = false;
    } catch (e) {
      setPayError(e instanceof ApiError && e.reason ? failureMessage(e.reason) : (e as Error).message);
    } finally {
      setPaying(false);
    }
  }, [scanned, wallet.address]);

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

  const camSize = Math.max(200, Math.min(320, width - space.xl * 2));
  const canScan = registered && balance !== null && balance > 0n;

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
      <StripeBand text={scanned ? 'Check this is right' : "Scan the driver's sticker"} />

      <ScrollView style={styles.scroll} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {!registered ? (
          <Notice
            title="Link this phone to your pass"
            body="Sign once in your wallet so the backend can verify your payments. Signing does not move any funds."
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
        ) : scanned ? (
          <View style={styles.confirm}>
            <AppText variant="smallStrong" align="center" color={color.stripe}>
              {scanned.route.name}
            </AppText>
            <Amount minor={scanned.route.fare} size="title" align="center" />
            <AppText variant="small" align="center" color={color.stripe}>
              to driver {shortAddress(scanned.driver)}
            </AppText>
            {payError ? <Notice tone="error" title="Payment failed" body={payError} /> : null}
            <View style={styles.confirmActions}>
              <Button label="Cancel" variant="secondary" onPress={reset} />
              <Button label={paying ? 'Paying…' : `Pay ${formatUsdc(scanned.route.fare)} USDC`} variant="primary" onPress={() => void pay()} />
            </View>
          </View>
        ) : !perm?.granted ? (
          <Notice
            title="Camera needed"
            body="KoloCommute uses the camera only to read the driver's sticker."
            actionLabel="Allow camera"
            onAction={() => void requestPerm()}
          />
        ) : (
          <View style={styles.camWrap}>
            <View style={[styles.cam, { width: camSize, height: camSize }]}>
              {focused && canScan ? (
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={(r: BarcodeScanningResult) => take(r.data)}
                />
              ) : (
                <ActivityIndicator />
              )}
            </View>
            {hint ? <Notice tone="error" title="Try again" body={hint} /> : null}
            {isMock ? (
              <Pressable onPress={() => take(`kolodrv1.${demoDriverWallet()}.${(routes.data ?? [])[0]?.id ?? 'yaba-oshodi'}`)}>
                <AppText variant="small" align="center" color={color.stripe} style={styles.note}>
                  Demo: tap here instead of scanning
                </AppText>
              </Pressable>
            ) : null}
          </View>
        )}
        {linkError ? <Notice tone="error" title="Could not link this phone" body={linkError} /> : null}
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
  camWrap: { alignItems: 'center', gap: space.lg },
  cam: { borderRadius: radius.lg, overflow: 'hidden', backgroundColor: color.stripe, alignItems: 'center', justifyContent: 'center' },
  confirm: { backgroundColor: color.paper, borderRadius: radius.lg, padding: space.xl, gap: space.md },
  confirmActions: { gap: space.md, marginTop: space.sm },
  overlay: { ...StyleSheet.absoluteFill },
  overlayInner: { flex: 1, justifyContent: 'space-between', padding: space.xl },
  overlayContent: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  bigCheck: { width: 112, height: 112, borderRadius: 56, backgroundColor: color.paper, alignItems: 'center', justifyContent: 'center', marginBottom: space.md },
  overlayActions: { gap: space.md },
});
