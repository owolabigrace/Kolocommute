import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { Amount } from '@/components/Amount';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { Screen } from '@/components/Screen';
import { StickerCard } from '@/components/StickerCard';
import { useDriverToday, useRoutes } from '@/hooks/queries';
import { formatUsdc } from '@/lib/money';
import { printSticker } from '@/lib/printSticker';
import { createSticker } from '@/lib/sticker';
import { getItem, setItem } from '@/lib/storage';
import { useSession } from '@/state/session';
import { color, radius, space } from '@/theme/tokens';
import type { Route } from '@/api';

const ROUTE_KEY = 'kolo.driver.route';

/**
 * The driver's screen: show the door sticker and watch fares land.
 *
 * The driver no longer scans anything. The sticker is static and printable, so collecting a fare does not
 * depend on the driver's phone being awake, charged, or online -- the rider's phone does the work. What
 * this screen is for is proving to the driver that money arrived, which is the part they actually care
 * about, and letting them print the sticker once.
 */
export default function Collect() {
  const wallet = useSession((s) => s.wallet)!;
  const routes = useRoutes();
  const today = useDriverToday(wallet.address);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const qrRef = useRef<{ toDataURL: (cb: (data: string) => void) => void } | null>(null);
  const { width } = useWindowDimensions();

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

  // Poll while the screen is open so a fare shows up within a second or two of the rider paying.
  useFocusEffect(
    useCallback(() => {
      const id = setInterval(() => void today.refetch(), 2_000);
      return () => clearInterval(id);
    }, [today]),
  );

  // Buzz once when the count goes up: the driver is looking at the road, not the screen.
  const lastCount = useRef<number | null>(null);
  useEffect(() => {
    const n = today.data?.count;
    if (n === undefined) return;
    if (lastCount.current !== null && n > lastCount.current) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    lastCount.current = n;
  }, [today.data?.count]);

  const onPrint = useCallback(() => {
    if (!route || !qrRef.current) return;
    setPrinting(true);
    setPrintError(null);
    qrRef.current.toDataURL((data) => {
      printSticker({ qrPng: data, routeName: route.name, fareLabel: `${formatUsdc(route.fare)} USDC` })
        .catch((e: unknown) => setPrintError((e as Error).message))
        .finally(() => setPrinting(false));
    });
  }, [route]);

  const size = Math.max(180, Math.min(260, width - space.xl * 4));

  if (!route) {
    return (
      <Screen>
        <Notice title="No routes yet" body="Routes come from the backend. Pull to refresh once it is reachable." />
      </Screen>
    );
  }

  return (
    <Screen scroll contentStyle={styles.body} refreshing={today.isRefetching} onRefresh={() => void today.refetch()}>
      <View style={styles.routes}>
        {list.map((r) => (
          <Pressable
            key={r.id}
            onPress={() => pickRoute(r)}
            accessibilityRole="button"
            accessibilityState={{ selected: r.id === route.id }}
            style={[styles.routeChip, r.id === route.id && styles.routeChipOn]}
          >
            <AppText variant="smallStrong" color={r.id === route.id ? color.paper : color.ink}>
              {r.name}
            </AppText>
          </Pressable>
        ))}
      </View>

      <StickerCard
        value={createSticker({ driver: wallet.address, routeId: route.id })}
        size={size}
        routeName={route.name}
        fareLabel={`${formatUsdc(route.fare)} USDC`}
        qrRef={(i) => (qrRef.current = i)}
      />

      <Button label={printing ? 'Preparing…' : 'Print this sticker'} variant="secondary" onPress={onPrint} />
      {printError ? <Notice tone="error" title="Could not print" body={printError} /> : null}

      <View style={styles.tally}>
        <AppText variant="small" color={color.inkSoft}>
          Collected today
        </AppText>
        <Amount minor={today.data?.total ?? '0'} size="title" />
        <AppText variant="small" color={color.inkSoft}>
          {today.data?.count ?? 0} {today.data?.count === 1 ? 'fare' : 'fares'}
        </AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, alignItems: 'stretch' },
  routes: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'center' },
  routeChip: { borderRadius: radius.pill, paddingVertical: space.xs + 2, paddingHorizontal: space.md, backgroundColor: color.paper, borderWidth: 1, borderColor: color.ink },
  routeChipOn: { backgroundColor: color.ink },
  tally: { backgroundColor: color.paper, borderRadius: radius.lg, padding: space.lg, alignItems: 'center', gap: space.xs },
});
