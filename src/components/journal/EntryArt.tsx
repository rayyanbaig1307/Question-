import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import type { JournalEntry } from '@/lib/journal';
import { handOf, tapeOf, type Cover, type HandId } from '@/lib/journalLooks';
import { dayWords, PAGE, stampWords } from '@/lib/journalPages';
import { WINDOW_BOLD, WINDOW_FONT } from './fonts';
import { J, shade, shine } from './paper';

export type JournalPerson = { display_name: string | null; username: string; avatar_path: string | null };

type Props = {
  entry: JournalEntry;
  person: JournalPerson;
  // A link to its photo (missing while it loads, or when it can't be opened).
  photo?: string;
  cover: Cover;
  hand: HandId;
  // The size of everything: the page's width / 24.
  em: number;
  // Taped on tilted the other way (every second thing).
  other?: boolean;
  // The most lines of its words to show (the page), or all of them (the big view).
  lines?: number;
  // The biggest the phone's "larger text" setting may make the letters here.
  maxText?: number;
  // The big view: show the whole photo in its own shape. On the page a photo sits in a fixed frame.
  whole?: boolean;
  // The big view of your own thing: its words can be changed right where they are (in the window, on the page,
  // under the photo), not in a box somewhere else.
  edit?: { onChange: (words: string) => void; most: number; hint: string; label: string };
};

const SHADOW = '0 3px 10px rgba(45,32,18,0.33)';

// One thing in a journal, drawn the way it sits on the paper:
// * a post – a little old computer window ("Classic mail") taped on, with their picture, name, @username, the date
//   and time, and maybe a photo (nothing is written under it);
// * writing – handwriting straight on the page, starting with the day;
// * a photo – a white print held on with tape, with the day + a few words under it.
export function EntryArt({ entry, person, photo, cover, hand, em, other = false, lines, maxText = 1.2, whole = false, edit }: Props) {
  const [shape, setShape] = useState<number | null>(null);
  const writing = handOf(hand);
  const day = dayWords(entry.created_at);
  const handText = (size: number) => ({ fontFamily: writing.family, fontSize: size * em * writing.size, lineHeight: size * em * writing.size * 1.32, color: J.ink });

  const box = (style: object) =>
    edit ? (
      <TextInput
        value={entry.body}
        onChangeText={edit.onChange}
        maxLength={edit.most}
        multiline
        scrollEnabled={false}
        placeholder={edit.hint}
        placeholderTextColor="rgba(60,60,60,0.45)"
        selectionColor={J.accent}
        keyboardAppearance="light"
        maxFontSizeMultiplier={maxText}
        style={[style, styles.box]}
        accessibilityLabel={edit.label}
      />
    ) : null;

  if (entry.kind === 'note') {
    const long = entry.body.length > PAGE.longNote;
    if (edit) {
      return (
        <View>
          <Text style={[handText(1.38), { color: J.accent }]} maxFontSizeMultiplier={maxText}>
            {day}
          </Text>
          {box(handText(long ? 1.1 : 1.38))}
        </View>
      );
    }
    return (
      <Text style={handText(long ? 1.1 : 1.38)} numberOfLines={lines} maxFontSizeMultiplier={maxText}>
        <Text style={{ color: J.accent }}>{day}  </Text>
        {entry.body}
      </Text>
    );
  }

  const tape = (
    <View
      style={{ position: 'absolute', top: -1 * em, left: '37%', width: 5.2 * em, height: 1.6 * em, backgroundColor: tapeOf(cover), opacity: 0.88, transform: [{ rotate: '-3deg' }] }}
      pointerEvents="none">
      <LinearGradient colors={[shine(0.2), shine(0), shine(0.13)]} locations={[0, 0.3, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
    </View>
  );
  const captionStyle = [handText(1.32), { marginTop: 0.5 * em, lineHeight: 1.32 * em * writing.size * 1.28 }];
  const caption = edit ? (
    <View>
      <Text style={[captionStyle, { color: J.accent }]} maxFontSizeMultiplier={maxText}>
        {day}
      </Text>
      {box(handText(1.32))}
    </View>
  ) : (
    <Text style={captionStyle} maxFontSizeMultiplier={maxText}>
      <Text style={{ color: J.accent }}>{day}  </Text>
      {entry.body}
    </Text>
  );
  const picture = (ratio: number, label: string) =>
    photo ? (
      // The whole photo, never cut. On the page its frame has a fixed shape, so a photo of another shape sits in
      // the middle with a soft blurred copy of itself filling the sides. The big view takes the photo's own shape.
      <View style={{ width: '100%', aspectRatio: whole && shape ? shape : ratio, overflow: 'hidden', backgroundColor: '#e7e2d6' }}>
        <Image source={photo} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={18} accessible={false} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.18)' }]} />
        <Image
          source={photo}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          transition={150}
          onLoad={whole ? (e) => (e.source?.width && e.source?.height ? setShape(Math.min(2.5, Math.max(0.5, e.source.width / e.source.height))) : null) : undefined}
          accessibilityLabel={label}
        />
      </View>
    ) : (
      <View style={{ width: '100%', aspectRatio: ratio, backgroundColor: '#e7e2d6' }} accessibilityLabel="Photo" />
    );
  const tilt = { transform: [{ rotate: other ? '1.1deg' : '-1.2deg' }] };

  if (entry.kind === 'photo') {
    return (
      <View>
        <View style={[{ width: '86%', padding: 0.5 * em, backgroundColor: J.print, boxShadow: SHADOW }, tilt]}>
          {picture(4 / 3, entry.body || 'Photo')}
          {tape}
        </View>
        {caption}
      </View>
    );
  }

  const stamp = stampWords(entry.created_at);
  const name = person.display_name || person.username;
  const letters = (size: number, bold = false) => ({ fontFamily: bold ? WINDOW_BOLD : WINDOW_FONT, fontSize: size * em, color: J.windowInk });
  return (
    <View>
      <View style={[{ padding: 0.4 * em, backgroundColor: J.print, boxShadow: SHADOW }, tilt]}>
        <View style={{ backgroundColor: J.window, borderRadius: 0.75 * em, borderWidth: 1, borderColor: shade(0.13), overflow: 'hidden' }}>
          <LinearGradient
            colors={[J.windowBarTop, J.windowBarBottom]}
            style={{ height: 1.9 * em, flexDirection: 'row', alignItems: 'center', gap: 0.4 * em, paddingHorizontal: 0.75 * em, borderBottomWidth: 1, borderBottomColor: shade(0.13) }}>
            {[cover.ribbon, J.windowDot, cover.colour].map((colour, i) => (
              <View key={i} style={{ width: 0.68 * em, height: 0.68 * em, borderRadius: 0.34 * em, backgroundColor: colour, borderWidth: StyleSheet.hairlineWidth, borderColor: shade(0.2) }} />
            ))}
            <View style={[StyleSheet.absoluteFill, styles.centre]} pointerEvents="none">
              <Text style={[letters(0.82), { color: J.windowBarWord }]} allowFontScaling={false}>
                Peekaboo
              </Text>
            </View>
          </LinearGradient>
          <View style={{ paddingVertical: 0.85 * em, paddingHorizontal: 0.95 * em }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 0.6 * em }}>
              <Avatar path={person.avatar_path} name={name} size={Math.round(2.3 * em)} />
              <View style={styles.names}>
                <Text style={[letters(1, true), { lineHeight: 1.25 * em }]} numberOfLines={1} maxFontSizeMultiplier={maxText}>
                  {name}
                </Text>
                <Text style={[letters(0.8), { opacity: 0.72 }]} numberOfLines={1} maxFontSizeMultiplier={maxText}>
                  @{person.username}
                </Text>
              </View>
              <Text style={[letters(0.8), { opacity: 0.72, textAlign: 'right', alignSelf: 'flex-start', lineHeight: 1.15 * em }]} maxFontSizeMultiplier={maxText}>
                {stamp.date}
                {'\n'}
                {stamp.time}
              </Text>
            </View>
            {edit ? (
              box({ ...letters(1), marginTop: 0.65 * em, lineHeight: 1.4 * em })
            ) : entry.body ? (
              <Text style={[letters(1), { marginTop: 0.65 * em, lineHeight: 1.4 * em }]} numberOfLines={lines} maxFontSizeMultiplier={maxText}>
                {entry.body}
              </Text>
            ) : null}
            {entry.photo_path ? <View style={{ marginTop: 0.6 * em }}>{picture(3 / 2, entry.body || 'Photo')}</View> : null}
          </View>
        </View>
        {tape}
      </View>
      {/* Nothing under a post: its window already has the day and the time. */}
    </View>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center', justifyContent: 'center' },
  box: { padding: 0, minHeight: 30, textAlignVertical: 'top' },
  names: { flex: 1, minWidth: 0 },
});
