import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState } from 'react';
import { Animated, FlatList, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { JournalEntryView, type JournalPerson } from '@/components/journal/JournalEntryView';
import { HAND, paper } from '@/components/journal/paper';
import { journalPages, needsWholePage, type JournalEntry } from '@/lib/journal';
import { colors, space } from '@/theme';

// The rows of little dots on the paper.
const DOT_GAP = 22;

// The book 📓: the cover first, then its pages. Swipe to turn a page (it folds round the spine as it goes); tap the
// cover to open it. `onAdd`: your own journal – the next free place has a dashed "+" to add something.
export function JournalBook({ entries, photos, person, mine, startOpen, onOpen, onAdd }: {
  entries: JournalEntry[];
  photos: Record<string, string>;
  person: JournalPerson;
  mine: boolean;
  // Open at the newest page instead of the cover (after adding something).
  startOpen: boolean;
  onOpen: (entry: JournalEntry) => void;
  onAdd?: () => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scrollX] = useState(() => new Animated.Value(0));
  const [at, setAt] = useState(0);
  const list = useRef<FlatList<JournalEntry[] | null>>(null);
  const written = journalPages(entries);
  const last = written.at(-1);
  // Your own journal always has room for one more: on the last page, or on a fresh one after it.
  if (onAdd && (!last || last.length > 1 || needsWholePage(last[0]))) written.push([]);
  // The first "page" is the cover.
  const pages: (JournalEntry[] | null)[] = [null, ...written];
  const start = startOpen ? pages.length - 1 : 0;
  const measure = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize({ width, height });
    setAt((now) => now || start);
  };
  const turnTo = (page: number) => {
    Haptics.selectionAsync();
    list.current?.scrollToIndex({ index: page, animated: true });
  };

  return (
    <View style={styles.fill}>
      <View style={styles.fill} onLayout={measure}>
        {size.width > 0 ? (
          <Animated.FlatList
            ref={list}
            data={pages}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(_, index) => String(index)}
            initialScrollIndex={start}
            getItemLayout={(_, index) => ({ length: size.width, offset: size.width * index, index })}
            windowSize={5}
            scrollEventThrottle={16}
            onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
              useNativeDriver: true,
              listener: (event: { nativeEvent: { contentOffset: { x: number } } }) => {
                const page = Math.round(event.nativeEvent.contentOffset.x / size.width);
                setAt(Math.max(0, Math.min(pages.length - 1, page)));
              },
            })}
            renderItem={({ item, index }) => {
              const from = [(index - 1) * size.width, index * size.width, (index + 1) * size.width];
              const turn = scrollX.interpolate({ inputRange: from, outputRange: ['0deg', '0deg', '-62deg'], extrapolate: 'clamp' });
              const slide = scrollX.interpolate({ inputRange: from, outputRange: [0, 0, size.width * 0.32], extrapolate: 'clamp' });
              const fade = scrollX.interpolate({ inputRange: from, outputRange: [1, 1, 0.25], extrapolate: 'clamp' });
              return (
                <Animated.View
                  style={[
                    styles.sheet,
                    { width: size.width, height: size.height, opacity: fade, transform: [{ perspective: 1100 }, { translateX: slide }, { rotateY: turn }] },
                  ]}>
                  {item === null ? (
                    <Cover person={person} count={entries.length} onPress={() => (pages.length > 1 ? turnTo(1) : undefined)} />
                  ) : (
                    <Page number={index} height={size.height}>
                      {item.map((entry, i) => (
                        <Pressable
                          key={entry.id}
                          style={styles.entry}
                          onPress={() => onOpen(entry)}
                          accessibilityRole="button"
                          accessibilityLabel={`${entry.kind === 'tweet' ? 'Post' : entry.kind === 'photo' ? 'Photo' : 'Note'}: ${entry.body || 'no words'}`}>
                          <JournalEntryView
                            entry={entry}
                            person={person}
                            photo={entry.photo_path ? photos[entry.photo_path] : undefined}
                            index={index * 2 + i}
                            mine={mine}
                          />
                        </Pressable>
                      ))}
                      {onAdd && index === pages.length - 1 ? (
                        <Pressable onPress={onAdd} style={styles.add} accessibilityRole="button" accessibilityLabel="Add to your journal">
                          <Ionicons name="add" size={26} color={paper.red} />
                          <Text style={styles.addWords} maxFontSizeMultiplier={1.2}>
                            {entries.length ? 'add something' : 'add your first page'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </Page>
                  )}
                </Animated.View>
              );
            }}
          />
        ) : null}
      </View>
      <View style={styles.foot}>
        <Turn icon="chevron-back" label="Page before" off={at === 0} onPress={() => turnTo(at - 1)} />
        <Text style={styles.place} accessibilityLiveRegion="polite">
          {at === 0 ? 'Cover' : `Page ${at} of ${pages.length - 1}`}
        </Text>
        <Turn icon="chevron-forward" label="Next page" off={at >= pages.length - 1} onPress={() => turnTo(at + 1)} />
      </View>
    </View>
  );
}

function Turn({ icon, label, off, onPress }: { icon: 'chevron-back' | 'chevron-forward'; label: string; off: boolean; onPress: () => void }) {
  return (
    <Pressable disabled={off} onPress={onPress} hitSlop={10} style={[styles.turn, off ? styles.off : null]} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={22} color={colors.text} />
    </Pressable>
  );
}

function Cover({ person, count, onPress }: { person: JournalPerson; count: number; onPress: () => void }) {
  const name = person.display_name || person.username;
  return (
    <Pressable style={styles.cover} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${name}'s journal. Tap to open it`}>
      <LinearGradient colors={paper.cover} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.spine} />
      <View style={styles.band} />
      <View style={styles.label}>
        <Text style={styles.coverName} numberOfLines={2} adjustsFontSizeToFit maxFontSizeMultiplier={1.2}>
          {name}
        </Text>
        <Text style={styles.coverWord} maxFontSizeMultiplier={1.2}>
          journal
        </Text>
      </View>
      <Text style={styles.coverCount} maxFontSizeMultiplier={1.2}>
        {count === 0 ? 'Brand new' : count === 1 ? '1 thing inside' : `${count} things inside`} · tap to open
      </Text>
    </Pressable>
  );
}

function Page({ number, height, children }: { number: number; height: number; children: React.ReactNode }) {
  const rows = Math.max(0, Math.floor((height - 40) / DOT_GAP));
  return (
    <View style={styles.page}>
      <View style={styles.dots} pointerEvents="none">
        {Array.from({ length: rows }, (_, i) => (
          <View key={i} style={[styles.dotRow, { top: (i + 1) * DOT_GAP }]} />
        ))}
      </View>
      <LinearGradient colors={['rgba(60,44,24,0.24)', 'rgba(60,44,24,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.gutter} />
      <View style={styles.content}>{children}</View>
      <Text style={styles.number} maxFontSizeMultiplier={1.1}>
        {number}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sheet: { paddingHorizontal: space.lg, paddingVertical: space.xs, transformOrigin: 'left center' },
  cover: { flex: 1, borderRadius: 20, borderTopLeftRadius: 8, borderBottomLeftRadius: 8, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  spine: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 18, backgroundColor: 'rgba(20,8,40,0.18)' },
  band: { position: 'absolute', right: 34, top: 0, bottom: 0, width: 14, backgroundColor: paper.band },
  label: { width: '62%', backgroundColor: paper.page, borderRadius: 10, paddingVertical: 20, paddingHorizontal: 16, alignItems: 'center' },
  coverName: { fontFamily: HAND, fontSize: 40, lineHeight: 44, color: paper.ink, textAlign: 'center' },
  coverWord: { fontFamily: HAND, fontSize: 24, color: paper.red },
  coverCount: { position: 'absolute', bottom: 24, left: 30, fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  page: { flex: 1, backgroundColor: paper.page, borderRadius: 20, borderTopLeftRadius: 6, borderBottomLeftRadius: 6, borderRightWidth: 4, borderBottomWidth: 4, borderColor: paper.pageEdge, overflow: 'hidden' },
  dots: { ...StyleSheet.absoluteFill },
  dotRow: { position: 'absolute', left: 20, right: 14, height: 1, borderTopWidth: 1, borderStyle: 'dotted', borderColor: paper.dot },
  gutter: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 26 },
  content: { flex: 1, paddingLeft: 26, paddingRight: 18, paddingTop: 22, paddingBottom: 34, gap: 26 },
  entry: { flexShrink: 1 },
  number: { position: 'absolute', right: 16, bottom: 8, fontFamily: HAND, fontSize: 18, color: paper.faint },
  add: { minHeight: 92, borderWidth: 2, borderStyle: 'dashed', borderColor: 'rgba(29,36,64,0.32)', borderRadius: 10, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 },
  addWords: { fontFamily: HAND, fontSize: 24, color: paper.faint },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xl, paddingTop: space.sm },
  turn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.25 },
  place: { minWidth: 110, textAlign: 'center', fontSize: 14, fontWeight: '700', color: colors.textMuted },
});
