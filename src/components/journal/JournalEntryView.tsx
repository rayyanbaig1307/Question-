import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { HAND, paper } from '@/components/journal/paper';
import type { JournalEntry } from '@/lib/journal';

export type JournalPerson = { username: string; display_name: string | null; avatar_path: string | null };

const AUDIENCE_ICON = { me: 'lock-closed', friends: 'people', everyone: 'earth' } as const;
const AUDIENCE_WORD = { me: 'Only you see this', friends: 'Friends see this', everyone: 'Everyone sees this' } as const;

// "Mon, Dec 28" for the page, "Dec 28, 2026 at 10:21 AM" for a post's window.
export function shortDay(iso: string): string {
  return new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
export function fullTime(iso: string): string {
  const date = new Date(iso);
  const day = date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  return `${day} at ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

// One thing in the journal, as it looks on the page:
// • a post: a little window with your picture, name, the time and the words (and a photo);
// • a note: handwriting straight on the paper;
// • a photo: a print held on with tape, with a few words under it.
// `big`: opened on its own, so nothing is cut short and the whole photo shows. `index` picks the tilt and the tape.
// `mine`: shows the little sign for who can see it.
export function JournalEntryView({ entry, person, photo, index = 0, big = false, mine = false }: {
  entry: JournalEntry;
  person: JournalPerson;
  photo?: string;
  index?: number;
  big?: boolean;
  mine?: boolean;
}) {
  const tilt = big ? '0deg' : ['-1.4deg', '1.2deg', '0.8deg'][index % 3];
  const tape = paper.tapes[index % paper.tapes.length];
  const who = mine ? (
    <Ionicons
      name={AUDIENCE_ICON[entry.audience]}
      size={12}
      color={entry.kind === 'tweet' ? paper.windowMuted : paper.faint}
      accessibilityLabel={AUDIENCE_WORD[entry.audience]}
    />
  ) : null;
  const hidden = entry.hidden ? <Text style={styles.hidden}>Hidden after reports – only you can see it</Text> : null;

  if (entry.kind === 'tweet') {
    const name = person.display_name || person.username;
    return (
      <View style={[styles.window, { transform: [{ rotate: tilt }] }]}>
        <View style={styles.bar}>
          <View style={[styles.light, { backgroundColor: '#FF5F57' }]} />
          <View style={[styles.light, { backgroundColor: '#FEBC2E' }]} />
          <View style={[styles.light, { backgroundColor: '#28C840' }]} />
          <Text style={styles.barTitle} maxFontSizeMultiplier={1.2}>
            Peekaboo
          </Text>
          <View style={styles.barEnd}>{who}</View>
        </View>
        <View style={styles.windowBody}>
          <View style={styles.author}>
            <Avatar path={person.avatar_path} name={name} size={36} />
            <View style={styles.names}>
              <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                {name}
              </Text>
              <Text style={styles.handle} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                @{person.username}
              </Text>
            </View>
          </View>
          {entry.body ? (
            <Text style={styles.post} maxFontSizeMultiplier={big ? 1.6 : 1.2}>
              {entry.body}
            </Text>
          ) : null}
          {entry.photo_path ? (
            <Image source={photo} style={[styles.postPhoto, big ? styles.postPhotoBig : null]} contentFit={big ? 'contain' : 'cover'} accessibilityLabel={`${name}'s photo`} />
          ) : null}
          <Text style={styles.time} maxFontSizeMultiplier={1.3}>
            {fullTime(entry.created_at)}
          </Text>
          {hidden}
        </View>
      </View>
    );
  }

  if (entry.kind === 'photo') {
    return (
      <View style={styles.photoBlock}>
        <View style={[styles.print, big ? styles.printBig : null, { transform: [{ rotate: tilt }] }]}>
          <Image source={photo} style={big ? styles.photoBig : styles.photo} contentFit={big ? 'contain' : 'cover'} accessibilityLabel={entry.body || 'A photo'} />
          <View style={[styles.tape, { backgroundColor: tape }]} />
        </View>
        <View style={styles.caption}>
          <Text style={styles.day} maxFontSizeMultiplier={1.2}>
            {shortDay(entry.created_at)}
          </Text>
          {who}
          {entry.body ? (
            <Text style={styles.captionWords} numberOfLines={big ? undefined : 2} maxFontSizeMultiplier={1.2}>
              {entry.body}
            </Text>
          ) : null}
        </View>
        {hidden}
      </View>
    );
  }

  return (
    <View style={styles.note}>
      <View style={styles.noteTop}>
        <Text style={styles.day} maxFontSizeMultiplier={1.2}>
          {shortDay(entry.created_at)}
        </Text>
        {who}
      </View>
      {/* A long note gets smaller letters on the page, so all of it fits. */}
      <Text style={[styles.words, !big && entry.body.length > 320 ? styles.wordsSmall : null]} maxFontSizeMultiplier={big ? 1.6 : 1.1}>
        {entry.body}
      </Text>
      {hidden}
    </View>
  );
}

const styles = StyleSheet.create({
  window: {
    backgroundColor: paper.window,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: paper.line,
    shadowColor: '#2D2012',
    shadowOpacity: 0.22,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 26,
    backgroundColor: paper.windowBar,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
  },
  light: { width: 9, height: 9, borderRadius: 5 },
  barTitle: { position: 'absolute', left: 60, right: 60, textAlign: 'center', fontSize: 12, fontWeight: '600', color: paper.windowMuted },
  barEnd: { marginLeft: 'auto' },
  windowBody: { padding: 12, gap: 8 },
  author: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  names: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '800', color: paper.windowText },
  handle: { fontSize: 13, color: paper.windowMuted },
  post: { fontSize: 16, lineHeight: 22, fontWeight: '500', color: paper.windowText },
  postPhoto: { width: '100%', aspectRatio: 4 / 3, borderRadius: 10, backgroundColor: paper.windowBar },
  postPhotoBig: { aspectRatio: 3 / 4 },
  time: { fontSize: 12, color: paper.windowMuted },
  photoBlock: { gap: 8, paddingTop: 8 },
  print: {
    alignSelf: 'flex-start',
    width: '78%',
    backgroundColor: '#FFFFFF',
    padding: 7,
    shadowColor: '#2D2012',
    shadowOpacity: 0.25,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  printBig: { width: '100%' },
  photo: { width: '100%', aspectRatio: 4 / 3, backgroundColor: '#EFEAE0' },
  photoBig: { width: '100%', aspectRatio: 3 / 4, backgroundColor: '#EFEAE0' },
  tape: { position: 'absolute', top: -10, alignSelf: 'center', left: '36%', width: 76, height: 20, opacity: 0.88, transform: [{ rotate: '-2deg' }] },
  caption: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  captionWords: { flex: 1, fontFamily: HAND, fontSize: 20, lineHeight: 22, color: paper.ink },
  day: { fontFamily: HAND, fontSize: 18, color: paper.red },
  note: { gap: 2 },
  noteTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  words: { fontFamily: HAND, fontSize: 25, lineHeight: 29, color: paper.ink },
  wordsSmall: { fontSize: 20, lineHeight: 23 },
  hidden: { fontSize: 12, fontStyle: 'italic', color: paper.red },
});
