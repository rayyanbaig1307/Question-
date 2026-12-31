import { LinearGradient } from 'expo-linear-gradient';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { JournalEntry, JournalMark } from '@/lib/journal';
import { handOf, type Cover, type HandId } from '@/lib/journalLooks';
import { PAGE, type JournalPage } from '@/lib/journalPages';
import { EntryArt, type JournalPerson } from './EntryArt';
import { fold, J, shine } from './paper';
import { PencilHeart } from './PencilHeart';
import { PAPER_DOTS } from './textures';

type Props = {
  page: JournalPage<JournalEntry> | undefined;
  left: boolean;
  width: number;
  height: number;
  cover: Cover;
  hand: HandId;
  person: JournalPerson;
  photos: Record<string, string>;
  maxText: number;
  // Hearts and comment counts for the things on it (left out or null = not shown).
  marks?: Record<string, JournalMark> | null;
  onLike?: (entry: JournalEntry) => void;
  // Tapping a thing (see it big) and the "+ add something" box. Left out = the page is only a picture.
  onOpen?: (entry: JournalEntry) => void;
  onAdd?: () => void;
};

// One page of the open book: cream paper with dots, a shadow where it meets the middle, the month's name in big
// handwriting on the page a month starts on, the things taped and written on it, and "+ add something" after the
// last one.
export function PageView({ page, left, width, height, cover, hand, person, photos, maxText, marks, onLike, onOpen, onAdd }: Props) {
  const em = width / PAGE.wide;
  const writing = handOf(hand);
  const outer = 1.3 * em;
  const inner = 0.1 * em;
  const corners = left
    ? { borderTopLeftRadius: outer, borderBottomLeftRadius: outer, borderTopRightRadius: inner, borderBottomRightRadius: inner }
    : { borderTopLeftRadius: inner, borderBottomLeftRadius: inner, borderTopRightRadius: outer, borderBottomRightRadius: outer };
  const hint = { fontFamily: writing.family, color: J.ink };
  return (
    <View style={[styles.page, corners, { width, height }]}>
      <Image source={PAPER_DOTS} resizeMode="repeat" style={styles.fill} />
      {/* Darker towards the middle of the book, a touch darker at the outside edge. */}
      <LinearGradient
        colors={left ? [fold(0.11), fold(0), fold(0), fold(0.31)] : [fold(0.31), fold(0), fold(0), fold(0.11)]}
        locations={left ? [0, 0.1, 0.87, 1] : [0, 0.13, 0.9, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.fill}
        pointerEvents="none"
      />
      <LinearGradient colors={[shine(0.33), shine(0), fold(0.14)]} locations={[0, 0.45, 1]} start={{ x: left ? 1 : 0, y: 0 }} end={{ x: left ? 0.4 : 0.6, y: 1 }} style={styles.fill} pointerEvents="none" />
      {page ? (
        <View
          style={{
            paddingTop: (PAGE.padTop + (left ? 0 : PAGE.rightTop)) * em,
            paddingHorizontal: PAGE.padSide * em,
            paddingBottom: PAGE.padBottom * em,
            gap: PAGE.gap * em,
          }}>
          {page.month ? (
            <Text
              style={{ fontFamily: writing.family, fontSize: 2.7 * em * writing.size, lineHeight: PAGE.monthTall * em, color: J.accent, marginBottom: -0.5 * em }}
              numberOfLines={1}
              maxFontSizeMultiplier={maxText}
              accessibilityRole="header">
              {page.month}
            </Text>
          ) : null}
          {page.hint ? (
            <Text style={[hint, { fontSize: 1.75 * em * writing.size, lineHeight: 1.75 * em * writing.size * 1.35, opacity: 0.66 }]} maxFontSizeMultiplier={maxText}>
              {page.hint}
            </Text>
          ) : null}
          {page.items.map(({ entry, n, lines }) => {
            const art = (
              <EntryArt entry={entry} person={person} photo={entry.photo_path ? photos[entry.photo_path] : undefined} cover={cover} hand={hand} em={em} other={n % 2 === 1} lines={lines} maxText={maxText} />
            );
            const mark = marks?.[entry.id];
            // The thin line under it: a small pencil heart ♡ (tap to leave yours) and how many comments.
            const under = (
              <View style={{ height: PAGE.heartTall * em, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'flex-end', gap: 0.9 * em, paddingRight: 0.3 * em }}>
                {mark && mark.comments > 0 ? (
                  <Text style={{ fontFamily: writing.family, fontSize: 0.95 * em, color: J.accent, opacity: 0.8 }} allowFontScaling={false}>
                    {mark.comments === 1 ? '1 comment' : `${mark.comments} comments`}
                  </Text>
                ) : null}
                {mark ? <PencilHeart on={mark.liked} count={mark.likes} size={1.15 * em} family={writing.family} onPress={onLike ? () => onLike(entry) : undefined} what={entry.body || 'this photo'} /> : null}
              </View>
            );
            return onOpen ? (
              <View key={entry.id}>
                <Pressable onPress={() => onOpen(entry)} accessibilityRole="button" accessibilityLabel={`Look closer: ${entry.body || entry.caption || 'photo'}`}>
                  {art}
                </Pressable>
                {under}
              </View>
            ) : (
              <View key={entry.id}>
                {art}
                {under}
              </View>
            );
          })}
          {page.add ? (
            <Pressable
              onPress={onAdd}
              disabled={!onAdd}
              style={({ pressed }) => [styles.add, { width: '74%', height: PAGE.addTall * em, borderRadius: 0.5 * em, borderWidth: Math.max(1.5, 0.15 * em) }, pressed ? styles.pressed : null]}
              accessibilityRole="button"
              accessibilityLabel="Add something">
              <Text style={[hint, { fontSize: 1.3 * em * writing.size }]} maxFontSizeMultiplier={maxText}>
                <Text style={{ color: J.accent, fontSize: 2.08 * em * writing.size }}>+ </Text>
                add something
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: J.paper, overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
  add: { alignItems: 'center', justifyContent: 'center', borderStyle: 'dashed', borderColor: 'rgba(38,48,79,0.5)', transform: [{ rotate: '-0.6deg' }] },
  pressed: { opacity: 0.6 },
});
