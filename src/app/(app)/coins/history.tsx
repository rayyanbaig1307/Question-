import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Bouncy } from '@/components/Bouncy';
import { CoinIcon } from '@/components/coins/CoinArt';
import { GoldHeader } from '@/components/coins/GoldHeader';
import {
  coinDayText,
  coinHistoryText,
  coinSignedText,
  coinsWord,
  fetchCoinHistory,
  fetchCoinNames,
  gold,
  useCoinsHere,
  type CoinHistoryRow,
} from '@/lib/coins';
import { radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// Coin history 🧾: every time coins came in or went out, newest first – bought, sent to a friend, got from a
// friend, spent on something, refunded. More rows load as you scroll down.
// The server keeps this list; the app only shows it.
// ---------------------------------------------------------------------------

// The server sends this many rows at a time; fewer means that was the last page.
const PAGE = 30;

// What a row says. Gifts name the other person ("someone" when that account is gone).
function rowWords(row: CoinHistoryRow, names: Map<string, string>): string {
  if (row.kind === 'gift_sent' || row.kind === 'gift_received') {
    const name = (row.otherUser && names.get(row.otherUser)) || 'someone';
    return row.kind === 'gift_sent' ? `Sent to ${name}` : `From ${name}`;
  }
  return coinHistoryText(row);
}

// One page of rows from the server, with the names of the people in its gifts.
type HistoryPage = { rows: CoinHistoryRow[]; names: Map<string, string> };
async function readPage(beforeId: number | undefined): Promise<HistoryPage> {
  const rows = await fetchCoinHistory(beforeId);
  const people = rows.map((row) => row.otherUser).filter((id): id is string => !!id);
  return { rows, names: await fetchCoinNames(people) };
}

export default function CoinHistoryScreen() {
  const here = useCoinsHere();
  const insets = useSafeAreaInsets();
  // null = the first page is still loading.
  const [rows, setRows] = useState<CoinHistoryRow[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [failed, setFailed] = useState(false);
  // True while the next page is loading (shows a small spinner at the bottom).
  const [loadingMore, setLoadingMore] = useState(false);
  // One page at a time, and stop asking after the last one.
  const loading = useRef(false);
  const done = useRef(false);

  // Puts one page from the server on the screen, under the rows that are already there.
  const show = (after: CoinHistoryRow[] | null, got: HistoryPage) => {
    if (got.rows.length < PAGE) done.current = true;
    if (got.names.size > 0) setNames((old) => new Map([...old, ...got.names]));
    setRows([...(after ?? []), ...got.rows]);
  };

  // The first page, when the screen opens.
  useEffect(() => {
    if (!here || loading.current) return;
    loading.current = true;
    readPage(undefined)
      .then((got) => show(null, got), () => setFailed(true))
      .finally(() => {
        loading.current = false;
      });
  }, [here]);

  // The next page (or the same one again after "Retry").
  const loadPage = (after: CoinHistoryRow[] | null) => {
    if (loading.current || done.current) return;
    loading.current = true;
    setFailed(false);
    if (after) setLoadingMore(true);
    readPage(after?.at(-1)?.id)
      .then((got) => show(after, got), () => setFailed(true))
      .finally(() => {
        loading.current = false;
        setLoadingMore(false);
      });
  };

  const retry = (
    <Bouncy accessibilityRole="button" accessibilityLabel="Couldn't load your coin history. Retry" onPress={() => loadPage(rows)} style={styles.retry}>
      <Text style={styles.retryText}>Couldn&apos;t load · Retry</Text>
    </Bouncy>
  );

  return (
    <View style={styles.fill}>
      <GoldHeader title="Coin history" />
      {!here ? (
        <View style={styles.middle}>
          <Text style={styles.emptyText}>Coins aren&apos;t here yet. Check back soon.</Text>
        </View>
      ) : rows === null ? (
        <View style={styles.middle}>
          {failed ? retry : <ActivityIndicator color={gold.gold} accessibilityLabel="Loading your coin history" />}
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => String(row.id)}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.xxl }]}
          onEndReached={() => {
            // After a failed page, only the Retry button asks again (no asking over and over).
            if (!failed) loadPage(rows);
          }}
          onEndReachedThreshold={0.5}
          renderItem={({ item }) => {
            const words = rowWords(item, names);
            const day = coinDayText(item.createdAt);
            const plus = item.amount > 0;
            return (
              <View
                style={styles.row}
                accessible
                accessibilityLabel={[words, day, item.amount === 0 ? coinsWord(0) : `${plus ? 'plus' : 'minus'} ${coinsWord(Math.abs(item.amount))}`].filter(Boolean).join(', ')}>
                <View style={styles.rowLeft}>
                  <Text style={styles.words} numberOfLines={2} maxFontSizeMultiplier={1.4}>
                    {words}
                  </Text>
                  <Text style={styles.day} maxFontSizeMultiplier={1.4}>
                    {day}
                  </Text>
                </View>
                <Text style={[styles.amount, plus ? styles.amountIn : styles.amountOut]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                  {coinSignedText(item.amount)}
                </Text>
              </View>
            );
          }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <CoinIcon size={64} />
              <Text style={styles.emptyTitle}>No coins yet</Text>
              <Text style={styles.emptyText}>When you buy, send, get or spend coins, it shows up here.</Text>
            </View>
          }
          ListFooterComponent={failed ? retry : loadingMore ? <ActivityIndicator color={gold.gold} style={styles.more} /> : undefined}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: gold.bg,
  },
  middle: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
  },
  list: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  rowLeft: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  words: {
    color: gold.text,
    fontSize: 16,
    fontWeight: '600',
  },
  day: {
    color: gold.textMuted,
    fontSize: 13,
  },
  amount: {
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  // Coins in: a soft green. Coins out: quiet grey.
  amountIn: {
    color: '#7CE0A3',
  },
  amountOut: {
    color: gold.textMuted,
  },
  empty: {
    alignItems: 'center',
    gap: space.sm,
    paddingTop: space.xxl * 2,
    paddingHorizontal: space.xl,
  },
  emptyTitle: {
    color: gold.text,
    fontSize: 20,
    fontWeight: '800',
  },
  emptyText: {
    color: gold.textMuted,
    fontSize: 15,
    lineHeight: 21,
    textAlign: 'center',
  },
  retry: {
    alignSelf: 'center',
    paddingVertical: space.md,
    paddingHorizontal: space.xl,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  retryText: {
    color: gold.gold,
    fontSize: 15,
    fontWeight: '700',
  },
  more: {
    paddingVertical: space.lg,
  },
});
