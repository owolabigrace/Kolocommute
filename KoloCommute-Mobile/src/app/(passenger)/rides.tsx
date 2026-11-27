import { SectionList, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { AppText } from '@/components/AppText';
import { Notice } from '@/components/Notice';
import { Screen } from '@/components/Screen';
import { TxRow } from '@/components/TxRow';
import { useTransactions } from '@/hooks/queries';
import { dayLabel } from '@/lib/format';
import { useSession } from '@/state/session';
import { color, space } from '@/theme/tokens';
import type { Tx } from '@/api';

export function groupByDay(items: Tx[]): { title: string; data: Tx[] }[] {
  const groups: { title: string; data: Tx[] }[] = [];
  for (const tx of items) {
    const title = dayLabel(tx.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.title === title) last.data.push(tx);
    else groups.push({ title, data: [tx] });
  }
  return groups;
}

export default function Rides() {
  const wallet = useSession((s) => s.wallet)!;
  const txs = useTransactions(wallet.address);
  const sections = groupByDay(txs.data ?? []);
  return (
    <Screen padded={false}>
      <View style={styles.header}>
        <AppText variant="title" accessibilityRole="header">
          Rides and top-ups
        </AppText>
      </View>
      {txs.isError ? (
        <View style={styles.pad}>
          <Notice tone="error" title="Could not load your history" body="Check your connection and try again." actionLabel="Try again" onAction={() => void txs.refetch()} />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(t) => t.id}
          refreshing={txs.isRefetching}
          onRefresh={() => void txs.refetch()}
          contentContainerStyle={styles.list}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => (
            <AppText variant="smallStrong" color={color.inkSoft} style={styles.sectionTitle}>
              {section.title}
            </AppText>
          )}
          renderItem={({ item }) => (
            <View style={styles.item}>
              <TxRow tx={item} onPress={() => router.push({ pathname: '/receipt/[id]', params: { id: item.id } })} />
            </View>
          )}
          ListEmptyComponent={
            txs.isLoading ? undefined : <Notice title="No rides yet" body="Your top-ups and fares will show up here, newest first." />
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: space.md },
  pad: { paddingHorizontal: space.xl },
  list: { paddingHorizontal: space.xl, paddingBottom: space.xxl },
  sectionTitle: { marginTop: space.lg, marginBottom: space.sm },
  item: { marginBottom: space.sm },
});
