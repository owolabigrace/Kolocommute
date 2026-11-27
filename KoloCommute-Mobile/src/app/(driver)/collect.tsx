import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, failureMessage, type Charge, type Route } from '@/api';
import { demoRiderQr } from '@/api/mockDemo';
import { Amount } from '@/components/Amount';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Notice } from '@/components/Notice';
import { Screen } from '@/components/Screen';
import { useRoutes } from '@/hooks/queries';
import { isMock } from '@/lib/config';
import { getItem, setItem } from '@/lib/storage';
import { shortAddress } from '@/lib/format';
import { parseQr } from '@/lib/qr';
import { useSession } from '@/state/session';
import { tabScreenOptions } from '@/theme/navigation';
import { color, radius, space } from '@/theme/tokens';

type Phase =
  | { name: 'scan' }
  | { name: 'working' }
  | { name: 'settling'; charge: Charge }
  | { name: 'done'; charge: Charge }
  | { name: 'failed'; message: string; retry?: () => void };

const ROUTE_KEY = 'kolo.driver.route';

export default function Collect() {
  const wallet = useSession((s) => s.wallet)!;
  const qc = useQueryClient();
  const routes = useRoutes();
  const [routeId, setRouteId] = useState<string | null>(null);
  const [perm, requestPerm] = useCameraPermissions();
  const [focused, setFocused] = useState(false);
  const [phase, setPhase] = useState<Phase>({ name: 'scan' });
  const [hint, setHint] = useState<string | null>(null);
  const lock = useRef(false);
  const navigation = useNavigation();

  // The result panel is full-screen: hide the tab bar so a driver cannot wander off mid-charge.
  useEffect(() => {
    navigation.setOptions({ tabBarStyle: phase.name === 'scan' ? tabScreenOptions.tabBarStyle : { display: 'none' } });
  }, [navigation, phase.name]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // Remember the driver's route between shifts.
  useEffect(() => {
    void getItem(ROUTE_KEY).then((saved) => saved && setRouteId((cur) => cur ?? saved));
  }, []);
  const list = routes.data ?? [];
  const route: Route | undefined = list.find((r) => r.id === routeId) ?? list[0];
  const pickRoute = (r: Route) => {
    setRouteId(r.id);
    void setItem(ROUTE_KEY, r.id);
  };

  const reset = useCallback(() => {
    lock.current = false;
    setHint(null);
    setPhase({ name: 'scan' });
    void qc.invalidateQueries({ queryKey: ['today'] });
  }, [qc]);

  const submit = useCallback(
    async (qr: string, nonce: string) => {
      if (!route) return;
      lock.current = true;
      setPhase({ name: 'working' });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      try {
        const charge = await api.createCharge({ qr, routeId: route.id, driverWallet: wallet.address, idempotencyKey: nonce });
        if (charge.status === 'confirmed') setPhase({ name: 'done', charge });
        else if (charge.status === 'failed') setPhase({ name: 'failed', message: failureMessage(charge.failureReason) });
        else setPhase({ name: 'settling', charge });
      } catch (e) {
        if (e instanceof ApiError && e.reason) setPhase({ name: 'failed', message: failureMessage(e.reason) });
        else
          setPhase({
            name: 'failed',
            message: (e as Error).message || 'Could not reach the server.',
            // same QR + same idempotency key: safe to retry, never double-charges
            retry: () => void submit(qr, nonce),
          });
      }
    },
    [route, wallet.address],
  );

  // Poll until the settlement is final.
  useEffect(() => {
    if (phase.name !== 'settling') return;
    const charge = phase.charge;
    let tries = 0;
    const id = setInterval(async () => {
      tries += 1;
      try {
        const next = await api.getCharge(charge.id);
        if (next.status === 'confirmed') setPhase({ name: 'done', charge: next });
        else if (next.status === 'failed') setPhase({ name: 'failed', message: failureMessage(next.failureReason) });
        else if (tries >= 40) setPhase({ name: 'failed', message: 'Settlement is taking longer than expected. Check Today for the final status.' });
      } catch {
        /* keep polling; transient network errors are fine */
      }
    }, 1_200);
    return () => clearInterval(id);
  }, [phase]);

  useEffect(() => {
    if (phase.name === 'done') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    if (phase.name === 'failed') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
  }, [phase.name]);

  const onScanned = (result: BarcodeScanningResult) => {
    if (phase.name !== 'scan' || lock.current) return;
    const parsed = parseQr(result.data);
    if (!parsed.ok) {
      lock.current = true;
      setHint('That is not a KoloCommute code.');
      setTimeout(() => {
        lock.current = false;
        setHint(null);
      }, 1_800);
      return;
    }
    void submit(result.data, parsed.payload.nonce);
  };

  const simulate = async () => {
    const text = await demoRiderQr();
    const parsed = parseQr(text);
    if (parsed.ok) void submit(text, parsed.payload.nonce);
  };

  const showCamera = focused && phase.name === 'scan' && perm?.granted;

  return (
    <View style={styles.root}>
      <Screen scroll contentStyle={styles.content}>
        <View style={styles.header}>
          <AppText variant="title" accessibilityRole="header">
            Collect fare
          </AppText>
          <Pressable onPress={() => router.push('/settings')} hitSlop={12} accessibilityRole="button" accessibilityLabel="Settings" style={styles.iconBtn}>
            <Icon name="sliders" size={22} color={color.ink} />
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chips} accessibilityRole="radiogroup">
          {list.map((r) => {
            const on = r.id === route?.id;
            return (
              <Pressable
                key={r.id}
                onPress={() => pickRoute(r)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={[styles.chip, on && styles.chipOn]}
              >
                <AppText variant="bodyStrong" color={on ? color.danfo : color.ink}>
                  {r.name}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>

        {route ? (
          <View style={styles.fare}>
            <AppText variant="small" color={color.inkSoft}>
              Fare for this route
            </AppText>
            <Amount minor={route.fare} size="title" />
          </View>
        ) : routes.isError ? (
          <Notice tone="error" title="Could not load routes" body="Check your connection." actionLabel="Try again" onAction={() => void routes.refetch()} />
        ) : null}

        <View style={styles.viewport}>
          {showCamera ? (
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={onScanned}
            />
          ) : !perm ? (
            <ActivityIndicator color={color.paper} />
          ) : !perm.granted ? (
            <View style={styles.permission}>
              <AppText variant="bodyStrong" color={color.paper} align="center">
                Camera access is needed to scan riders' QR codes.
              </AppText>
              {perm.canAskAgain ? (
                <Button label="Allow camera" variant="danfo" onPress={() => void requestPerm()} />
              ) : (
                <Button label="Open settings" variant="danfo" onPress={() => void Linking.openSettings()} />
              )}
            </View>
          ) : null}
          {showCamera ? (
            <>
              <View style={[styles.corner, styles.tl]} />
              <View style={[styles.corner, styles.tr]} />
              <View style={[styles.corner, styles.bl]} />
              <View style={[styles.corner, styles.br]} />
              <View style={styles.viewportHint}>
                <AppText variant="smallStrong" color={color.paper}>
                  {hint ?? "Point at the rider's QR code"}
                </AppText>
              </View>
            </>
          ) : null}
        </View>

        {isMock ? (
          <Button label="Simulate a rider scan (demo)" variant="secondary" onPress={() => void simulate()} disabled={!route || phase.name !== 'scan'} style={styles.sim} />
        ) : null}
      </Screen>

      {phase.name !== 'scan' ? <ResultPanel phase={phase} onNext={reset} /> : null}
    </View>
  );
}

function ResultPanel({ phase, onNext }: { phase: Exclude<Phase, { name: 'scan' }>; onNext: () => void }) {
  const bg = phase.name === 'done' ? color.go : phase.name === 'failed' ? color.stop : phase.name === 'settling' ? color.danfo : color.pavement;
  const fg = phase.name === 'done' || phase.name === 'failed' ? color.paper : color.stripe;
  return (
    <View style={[styles.panel, { backgroundColor: bg }]} accessibilityViewIsModal accessibilityLiveRegion="polite">
      <SafeAreaView style={styles.panelInner}>
        <View style={styles.panelCenter}>
          {phase.name === 'working' ? (
            <>
              <ActivityIndicator size="large" color={fg} />
              <AppText variant="title" color={fg}>
                Checking pass…
              </AppText>
            </>
          ) : phase.name === 'settling' ? (
            <>
              <ActivityIndicator size="large" color={fg} />
              <AppText variant="display" color={fg} align="center">
                Settling
              </AppText>
              <Amount minor={phase.charge.amount} size="title" tone={fg} ngn={false} align="center" />
              <AppText variant="body" color={fg} align="center">
                Confirming on Solana. Keep the rider here for a moment.
              </AppText>
            </>
          ) : phase.name === 'done' ? (
            <>
              <View style={styles.bigCheck}>
                <Icon name="check" size={56} color={color.go} stroke={3} />
              </View>
              <AppText variant="display" color={fg} align="center">
                Fare collected
              </AppText>
              <Amount minor={phase.charge.amount} size="title" tone={fg} align="center" />
              <AppText variant="body" color={fg} align="center">
                {phase.charge.routeName} from {shortAddress(phase.charge.passengerWallet)}
              </AppText>
            </>
          ) : (
            <>
              <View style={styles.bigCheck}>
                <Icon name="x" size={56} color={color.stop} stroke={3} />
              </View>
              <AppText variant="display" color={fg} align="center">
                Not collected
              </AppText>
              <AppText variant="heading" color={fg} align="center">
                {phase.message}
              </AppText>
            </>
          )}
        </View>
        {phase.name === 'done' ? (
          <View style={styles.panelActions}>
            <Button label="View receipt" variant="secondary" onPress={() => router.push({ pathname: '/receipt/[id]', params: { id: phase.charge.id } })} />
            <Button label="Next rider" variant="primary" onPress={onNext} />
          </View>
        ) : phase.name === 'failed' ? (
          <View style={styles.panelActions}>
            {phase.retry ? <Button label="Try again" variant="secondary" onPress={phase.retry} /> : null}
            <Button label="Scan again" variant="primary" onPress={onNext} />
          </View>
        ) : null}
      </SafeAreaView>
    </View>
  );
}

const CORNER = 28;
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.pavement },
  content: { gap: space.lg },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  iconBtn: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: color.paper, alignItems: 'center', justifyContent: 'center' },
  chipScroll: { flexGrow: 0, flexShrink: 0 },
  chips: { gap: space.sm, paddingRight: space.xl, alignItems: 'center' },
  chip: { minHeight: 48, justifyContent: 'center', paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: color.paper },
  chipOn: { backgroundColor: color.stripe },
  fare: { gap: 2 },
  viewport: { height: 340, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: color.stripe, alignItems: 'center', justifyContent: 'center' },
  permission: { padding: space.xl, gap: space.lg, alignSelf: 'stretch' },
  viewportHint: { position: 'absolute', bottom: space.lg, backgroundColor: 'rgba(0,0,0,0.65)', paddingVertical: space.xs + 2, paddingHorizontal: space.md, borderRadius: radius.pill },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: color.danfo, borderWidth: 4 },
  tl: { top: space.xl, left: space.xl, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 10 },
  tr: { top: space.xl, right: space.xl, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 10 },
  bl: { bottom: space.xl, left: space.xl, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 10 },
  br: { bottom: space.xl, right: space.xl, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 10 },
  sim: { marginTop: space.xs },
  panel: { ...StyleSheet.absoluteFill },
  panelInner: { flex: 1, justifyContent: 'space-between', padding: space.xl },
  panelCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  panelActions: { gap: space.md },
  bigCheck: { width: 112, height: 112, borderRadius: 56, backgroundColor: color.paper, alignItems: 'center', justifyContent: 'center', marginBottom: space.md },
});
