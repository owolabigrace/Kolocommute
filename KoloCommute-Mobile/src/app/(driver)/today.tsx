import { FlatList, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Amount } from '@/components/Amount';
import { AppText } from '@/components/AppText';
import { Notice } from '@/components/Notice';
import { Screen } from '@/components/Screen';
import { TxRow } from '@/components/TxRow';
import { useDriverToday } from '@/hooks/queries';
import { useSession } from '@/state/session';
import { color, radius, space } from '@/theme/tokens';

export default function Today() {
  const wallet = useSession((s) => s.wallet)!;
  const q = useDriverToday(wallet.address);
  const data = q.data;
  return (
    <Screen padded={false}>
      <FlatList
        data={data?.items ?? []}
        keyExtractor={(t) => t.id}
        refreshing={q.isRefetching}
        onRefresh={() => void q.refetch()}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.head}>
            <AppText variant="title" accessibilityRole="header">
              Today
            </AppText>
            <View style={styles.total}>
              <AppText variant="small" color={color.inkSoft}>
                Collected
              </AppText>
              <Amount minor={data?.total ?? '0'} size="numeral" />
              <AppText variant="smallStrong">
                {data?.count ?? 0} {data?.count === 1 ? 'fare' : 'fares'}
              </AppText>
            </View>
            {q.isError ? <Notice tone="error" title="Could not load today's fares" body="Pull down to try again." /> : null}
          </View>
        }
        renderItem={({ item }) => (
          <View style={styles.item}>
            <TxRow tx={item} onPress={() => router.push({ pathname: '/receipt/[id]', params: { id: item.id } })} />
          </View>
        )}
        ListEmptyComponent={q.isLoading || q.isError ? undefined : <Notice title="No fares yet today" body="Scan a rider's QR code on the Collect tab. Each fare appears here." />}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: space.xxl },
  head: { gap: space.lg, marginBottom: space.lg },
  total: { backgroundColor: color.paper, borderRadius: radius.lg, padding: space.xl, gap: space.xs },
  item: { marginBottom: space.sm },
});
