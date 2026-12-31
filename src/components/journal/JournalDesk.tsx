import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Book, Desk, type BookHandle, type BookStage } from './Book';
import { CloseUp } from './CloseUp';
import { useJournalFonts } from './fonts';
import { LookCard } from './LookCard';
import { J } from './paper';
import { Choices, Hand, PaperButton, PaperCard, PaperTitle } from './PaperBits';
import { useOverlays } from '@/components/Overlays';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { fetchJournal, fetchJournalLook, fetchJournalMarks, setJournalLike, type JournalMark, journalPhotoLinks, journalTitleProblem, reportJournalComment, reportJournalEntry, saveJournalLook, type JournalComment, type JournalEntry } from '@/lib/journal';
import { FIRST_LOOK, type JournalLook } from '@/lib/journalLooks';
import { loadAddSpot, saveAddSpot, type AddSpot } from '@/lib/journalAddSpot';
import { takeJustAdded } from '@/lib/journalJustAdded';
import { pageOf, paginate } from '@/lib/journalPages';
import { fetchProfile } from '@/lib/profiles';
import { REPORT_REASONS } from '@/lib/safety';
import type { Profile } from '@/lib/types';

// What the book shows: everything, or only one kind of thing.
type Only = 'all' | 'tweet' | 'photo' | 'note';
const ONLY_CHOICES: { key: Only; label: string }[] = [
  { key: 'all', label: 'everything' },
  { key: 'tweet', label: 'posts' },
  { key: 'photo', label: 'photos' },
  { key: 'note', label: 'writing' },
];

type Loaded = {
  profile: Profile | null;
  entries: JournalEntry[] | null;
  photos: Record<string, string>;
  look: JournalLook;
  // Have they picked a cover yet? (Your own journal, not yet: the welcome card.)
  picked: boolean;
  failed?: boolean;
};

type Props = {
  // Whose journal.
  person: string;
  // Inside Home's Journal tab (not a screen of its own): no back arrow while the book is shut, and it only loads
  // and listens while `active` (the tab is the one showing).
  embedded?: boolean;
  active?: boolean;
  // Room to leave free at the bottom (Home's tab bar).
  bottomSpace?: number;
};

// Someone's journal 📓: a notebook on a dark desk. Tap it and it opens; swipe or tap the folded corners to turn
// pages; tap anything on a page to see it big.
// Your own: "+ add something" after the last thing, "Aa" changes the cover and handwriting, and the big view lets
// you change words or tear things out. Someone else's: only what they shared with you, and you can report it.
// Used by the journal screen (app/(app)/journal/[id].tsx) and by Home's Journal tab (your own journal).
export function JournalDesk({ person: id, embedded = false, active = true, bottomSpace = 0 }: Props) {
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  // The desk is as big as the room it is given (the whole screen, or Home's page above the tab bar).
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const width = room?.width ?? 0;
  const height = Math.max(0, (room?.height ?? 0) - bottomSpace);
  // The thing that was just added (from the "what's new?" card): the book opens at its page.
  const [show, setShow] = useState<string | null>(null);
  const fontsReady = useJournalFonts();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [marks, setMarks] = useState<Record<string, JournalMark> | null>(null);
  // A look being tried out on a card, not saved yet.
  const [trying, setTrying] = useState<JournalLook | null>(null);
  const [lookCard, setLookCard] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [stage, setStage] = useState<BookStage>('shut');
  const [big, setBig] = useState<string | null>(null);
  const book = useRef<BookHandle>(null);
  const mine = id === userId;

  // An answer that comes in after a newer load started is left out.
  const asked = useRef(0);
  const load = useCallback(async () => {
    const ticket = ++asked.current;
    try {
      const [profile, entries, found] = await Promise.all([fetchProfile(id), fetchJournal(id), fetchJournalLook(id)]);
      const photos = await journalPhotoLinks((entries ?? []).flatMap((entry) => entry.photo_path ?? []));
      if (ticket === asked.current) setLoaded({ profile, entries, photos, look: found.look, picked: found.picked });
      // Hearts and comment counts come after, so the book never waits for them (and a server without them is fine).
      fetchJournalMarks(id)
        .then((found) => (ticket === asked.current ? setMarks(found) : null))
        .catch(() => undefined);
    } catch (error) {
      console.warn('Could not load the journal', error);
      if (ticket === asked.current) setLoaded((before) => before ?? { profile: null, entries: null, photos: {}, look: FIRST_LOOK, picked: true, failed: true });
    }
  }, [id]);
  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      const added = takeJustAdded();
      if (added) setShow(added);
      void load();
    }, [load, active]),
  );

  const { profile = null, entries = null, photos = {} } = loaded ?? {};
  const textSize = Math.min(1.2, Math.max(1, fontScale || 1));
  // "Find": show only one kind of thing, and jump to a month.
  const [only, setOnly] = useState<Only>('all');
  const [findCard, setFindCard] = useState(false);
  const pages = useMemo(() => paginate((entries ?? []).filter((entry) => only === 'all' || entry.kind === only), { mine, textSize }), [entries, mine, textSize, only]);
  // The months in the book, newest first, each with the page it starts on.
  const months = useMemo(() => pages.flatMap((page, index) => (page.month ? [{ index, name: page.year ? `${page.month} ${page.year}` : page.month }] : [])).reverse(), [pages]);
  // Where you dragged the "+ add something" box (remembered on this phone).
  const [addSpot, setAddSpot] = useState<AddSpot | null>(null);
  useEffect(() => {
    if (!mine) return;
    let live = true;
    void loadAddSpot(userId).then((spot) => (live && spot ? setAddSpot(spot) : null));
    return () => {
      live = false;
    };
  }, [mine, userId]);
  const addMoved = (spot: AddSpot) => {
    setAddSpot(spot);
    void saveAddSpot(userId, spot);
  };
  const shown = show ? pageOf(pages, show) : -1;
  const showPage = shown >= 0 ? shown : null;
  const look = trying ?? loaded?.look ?? FIRST_LOOK;
  const hello = mine && !!loaded && !loaded.picked && !loaded.failed && stage === 'shut';
  const ready = !!loaded && fontsReady && !loaded.failed && !!entries && !!profile && width > 0 && height > 0;

  // Android's back button: first the card, then the open book, then the screen.
  useEffect(() => {
    if (!active) return;
    const listening = BackHandler.addEventListener('hardwareBackPress', () => {
      if (findCard) {
        setFindCard(false);
        return true;
      }
      if (lookCard) {
        setLookCard(false);
        setTrying(null);
        return true;
      }
      if (stage === 'open') {
        book.current?.close();
        return true;
      }
      return stage === 'moving';
    });
    return () => listening.remove();
  }, [lookCard, stage, active, findCard]);

  function back() {
    if (stage === 'open' && ready) book.current?.close();
    else if (stage !== 'moving' && !embedded) router.back();
  }

  // Save the look that was picked on a card. true = saved.
  async function saveLook(): Promise<boolean> {
    const next = { ...look, title: look.title.trim() || FIRST_LOOK.title };
    const wrong = journalTitleProblem(next.title);
    if (wrong) {
      setProblem(wrong);
      return false;
    }
    // Nothing changed (and it was saved before): nothing to send.
    const saved = loaded?.look;
    if (loaded?.picked && saved && saved.cover === next.cover && saved.hand === next.hand && saved.title === next.title) {
      setTrying(null);
      setProblem(null);
      return true;
    }
    setSaving(true);
    try {
      await saveJournalLook(userId, next);
      setLoaded((now) => (now ? { ...now, look: next, picked: true } : now));
      setTrying(null);
      setProblem(null);
      return true;
    } catch (error) {
      setProblem(friendlyError(error));
      return false;
    } finally {
      setSaving(false);
    }
  }
  const changeLook = (next: JournalLook) => {
    setTrying(next);
    setProblem(null);
  };

  function report(entry: JournalEntry) {
    // The big view goes away first: two sheets can't be open at once on an iPhone.
    setBig(null);
    showOptions({
      title: 'Why are you reporting this?',
      options: REPORT_REASONS.map((reason) => ({
        label: reason.label,
        onPress: () => {
          reportJournalEntry(userId, entry.id, reason.code)
            .then(() => showToast('Thanks – we will look at it'))
            .catch((error) => showToast(friendlyError(error)));
        },
      })),
    });
  }

  // A heart goes on (or comes off) at once; if the server says no, it is put back.
  function like(entry: JournalEntry) {
    const before = marks?.[entry.id] ?? { likes: 0, liked: false, comments: 0 };
    const next = { ...before, liked: !before.liked, likes: Math.max(0, before.likes + (before.liked ? -1 : 1)) };
    setMarks((now) => (now ? { ...now, [entry.id]: next } : now));
    setJournalLike(userId, entry.id, next.liked).catch((error) => {
      setMarks((now) => (now ? { ...now, [entry.id]: before } : now));
      showToast(friendlyError(error));
    });
  }
  const commentsCounted = (entry: string, count: number) =>
    setMarks((now) => (now ? { ...now, [entry]: { ...(now[entry] ?? { likes: 0, liked: false }), comments: count } } : now));

  function reportComment(comment: JournalComment) {
    setBig(null);
    showOptions({
      title: 'Why are you reporting this comment?',
      options: REPORT_REASONS.map((reason) => ({
        label: reason.label,
        onPress: () => {
          reportJournalComment(userId, comment.id, reason.code)
            .then(() => showToast('Thanks – we will look at it'))
            .catch((error) => showToast(friendlyError(error)));
        },
      })),
    });
  }

  const bigEntry = big ? entries?.find((entry) => entry.id === big) : undefined;
  const cardWide = width >= 760;
  // The welcome card starts under the small book and ends above the bottom of the room it has.
  const helloTop = Math.max(height * 0.29, 150);

  return (
    <View
      style={styles.fill}
      onLayout={(event) => {
        const { width: wide, height: tall } = event.nativeEvent.layout;
        // A screen that is covered by another one can be measured as "no size": keep the last real size then.
        if (wide > 0 && tall > 0 && (wide !== room?.width || tall !== room?.height)) setRoom({ width: wide, height: tall });
      }}>
      {ready && profile && entries ? (
        <Book
          ref={book}
          width={width}
          height={height}
          look={look}
          pages={pages}
          person={profile}
          photos={photos}
          marks={marks}
          onLike={like}
          addSpot={addSpot}
          onAddMoved={addMoved}
          maxText={1.2}
          mine={mine}
          withCard={mine && !loaded.picked}
          startOpen={showPage !== null || stage === 'open'}
          showPage={showPage}
          onOpenEntry={(entry) => setBig(entry.id)}
          onAdd={() => router.push({ pathname: '/journal/write', params: { hand: look.hand } })}
          onLook={() => {
            setProblem(null);
            setLookCard(true);
          }}
          onStage={setStage}
        />
      ) : (
        <>
          <Desk />
          {!loaded || !fontsReady ? (
            <ActivityIndicator color="#f7efdc" size="large" style={styles.middle} accessibilityLabel="Loading the journal" />
          ) : (
            <View style={styles.middle}>
              <PaperCard style={styles.note}>
                <PaperTitle hand="kalam" small>
                  {loaded.failed ? "couldn't open the journal" : 'no journal here yet'}
                </PaperTitle>
                <Hand hand="kalam">{loaded.failed ? 'Check your connection and try again.' : 'Come back a little later.'}</Hand>
                {loaded.failed ? (
                  <PaperButton
                    hand="kalam"
                    big
                    title="try again"
                    onPress={() => {
                      setLoaded(null);
                      void load();
                    }}
                  />
                ) : null}
              </PaperCard>
            </View>
          )}
        </>
      )}

      {/* The very first time: the welcome card lies on the desk with the book. */}
      {ready && hello ? (
        <LookCard
          kind="hello"
          look={look}
          onChange={changeLook}
          onDone={() => {
            void saveLook().then((saved) => saved && book.current?.open());
          }}
          busy={saving}
          problem={problem}
          style={
            cardWide
              ? { position: 'absolute', left: width * 0.5, top: height * 0.5 - 230, width: Math.min(430, width * 0.46), maxHeight: height - 28 }
              : { position: 'absolute', left: 14, right: 14, top: helloTop, maxHeight: height - helloTop - (embedded ? 0 : insets.bottom) - 12 }
          }
        />
      ) : null}

      {/* "Aa": make it yours. Tapping outside the card is the same as "done". */}
      {/* On the shut book: a button everyone can find for the cover, the handwriting and the name. */}
      {ready && mine && !hello && !lookCard && stage === 'shut' && loaded && !loaded.failed && entries ? (
        <Pressable
          onPress={() => setLookCard(true)}
          style={({ pressed }) => [styles.lookButton, { top: height - (embedded ? 0 : insets.bottom) - 62, opacity: pressed ? 0.7 : 1 }]}
          accessibilityRole="button"
          accessibilityLabel="Change the cover and handwriting">
          <Ionicons name="color-palette-outline" size={18} color="#f7efdc" />
          <Text style={styles.lookWords} maxFontSizeMultiplier={1.3}>
            Change cover & writing
          </Text>
        </Pressable>
      ) : null}

      {ready && lookCard && (stage === 'open' || stage === 'shut') ? (
        <View style={[styles.over, styles.centre, { height }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => void saveLook().then((saved) => saved && setLookCard(false))} accessibilityRole="button" accessibilityLabel="Done" />
          <LookCard
            kind="look"
            look={look}
            onChange={changeLook}
            onDone={() => void saveLook().then((saved) => saved && setLookCard(false))}
            onCloseBook={
              stage !== 'open'
                ? undefined
                : () => {
                    void saveLook().then((saved) => {
                      if (!saved) return;
                      setLookCard(false);
                      book.current?.close();
                    });
                  }
            }
            busy={saving}
            problem={problem}
            style={{ width: Math.min(430, width - 28), maxHeight: height - (embedded ? 0 : insets.top + insets.bottom) - 28 }}
          />
        </View>
      ) : null}

      {/* "Find": only posts / photos / writing, and jump to a month. */}
      {ready && findCard && stage === 'open' ? (
        <View style={[styles.over, styles.centre, { height }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFindCard(false)} accessibilityRole="button" accessibilityLabel="Done" />
          <PaperCard style={{ width: Math.min(430, width - 28), maxHeight: height - (embedded ? 0 : insets.top + insets.bottom) - 28, paddingVertical: 0, paddingHorizontal: 0 }}>
            <ScrollView contentContainerStyle={styles.find} showsVerticalScrollIndicator={false}>
              <PaperTitle hand={look.hand} small>
                find
              </PaperTitle>
              <Hand hand={look.hand} colour={J.cardHot}>
                show
              </Hand>
              <Choices hand={look.hand} label="Show" options={ONLY_CHOICES} value={only} onPick={setOnly} />
              <Hand hand={look.hand} colour={J.cardHot} style={styles.findGap}>
                jump to
              </Hand>
              <View style={styles.findMonths}>
                {months.map((month) => (
                  <PaperButton
                    key={month.index}
                    hand={look.hand}
                    title={month.name}
                    label={`Jump to ${month.name}`}
                    onPress={() => {
                      book.current?.goTo(month.index);
                      setFindCard(false);
                    }}
                  />
                ))}
              </View>
              <PaperButton hand={look.hand} big title="done" onPress={() => setFindCard(false)} />
            </ScrollView>
          </PaperCard>
        </View>
      ) : null}
      {ready && stage === 'open' && !findCard && !lookCard ? (
        <Pressable onPress={() => setFindCard(true)} hitSlop={10} style={[styles.findButton, { top: (embedded ? 0 : insets.top) + 6 }]} accessibilityRole="button" accessibilityLabel="Find: months and kinds">
          <Ionicons name={only === 'all' ? 'search' : 'funnel'} size={21} color="rgba(247,239,220,0.85)" />
        </Pressable>
      ) : null}

      {embedded && stage !== 'open' ? null : (
      <Pressable onPress={back} hitSlop={10} style={[styles.back, { top: (embedded ? 0 : insets.top) + 6 }]} accessibilityRole="button" accessibilityLabel={stage === 'open' && ready ? 'Close the journal' : 'Back'}>
        <Ionicons name="chevron-back" size={24} color="rgba(247,239,220,0.75)" />
      </Pressable>
      )}

      {bigEntry && profile ? (
        <CloseUp
          key={bigEntry.id}
          entry={bigEntry}
          person={profile}
          photo={bigEntry.photo_path ? photos[bigEntry.photo_path] : undefined}
          look={look}
          mine={mine}
          me={userId}
          width={width}
          onClose={() => setBig(null)}
          onReportComment={reportComment}
          mark={marks ? (marks[bigEntry.id] ?? { likes: 0, liked: false, comments: 0 }) : null}
          onLike={() => like(bigEntry)}
          onComments={(count) => commentsCounted(bigEntry.id, count)}
          onChanged={(changed) => {
            setLoaded((now) => (now ? { ...now, entries: now.entries?.map((entry) => (entry.id === changed.id ? changed : entry)) ?? null } : now));
            setBig(null);
          }}
          onTornOut={(gone) => {
            setLoaded((now) => (now ? { ...now, entries: now.entries?.filter((entry) => entry.id !== gone.id) ?? null } : now));
            setBig(null);
            showToast('Torn out');
          }}
          onReport={report}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#182828', overflow: 'hidden' },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  centre: { alignItems: 'center', justifyContent: 'center' },
  note: { maxWidth: 380, gap: 4 },
  over: { position: 'absolute', left: 0, right: 0, top: 0 },
  lookButton: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: 'rgba(247,239,220,0.14)', borderWidth: 1, borderColor: 'rgba(247,239,220,0.3)' },
  lookWords: { color: '#f7efdc', fontSize: 15, fontWeight: '600' },
  findButton: { position: 'absolute', right: 8, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  find: { paddingVertical: 16, paddingHorizontal: 22 },
  findGap: { marginTop: 8 },
  findMonths: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 },
  back: { position: 'absolute', left: 8, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
