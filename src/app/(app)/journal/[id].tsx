import { Caveat_700Bold } from '@expo-google-fonts/caveat/700Bold';
import { useFonts } from 'expo-font';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { JournalBook } from '@/components/journal/JournalBook';
import { JournalEntryView } from '@/components/journal/JournalEntryView';
import { paper } from '@/components/journal/paper';
import { useOverlays } from '@/components/Overlays';
import { RoundIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { deleteJournalEntry, fetchJournal, journalPhotoLinks, reportJournalEntry, type JournalEntry, type JournalKind } from '@/lib/journal';
import { fetchProfile } from '@/lib/profiles';
import { REPORT_REASONS } from '@/lib/safety';
import type { Profile } from '@/lib/types';
import { colors, space } from '@/theme';

type Loaded = { profile: Profile | null; entries: JournalEntry[] | null; photos: Record<string, string>; failed?: boolean };

// Someone's journal 📓 (`id` = whose). Your own: + adds a post, writing or a photo; tap something to change or delete
// it. Someone else's: only what they shared with you; tap something to see it big or report it.
// `newest=1`: open at the last page (after adding something) instead of the cover.
export default function JournalScreen() {
  const { id, newest } = useLocalSearchParams<{ id: string; newest?: string }>();
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  const [fontsReady, fontsFailed] = useFonts({ Caveat_700Bold });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [open, setOpen] = useState<JournalEntry | null>(null);
  const mine = id === userId;

  // An answer that comes in after a newer load started is left out.
  const asked = useRef(0);
  const load = useCallback(async () => {
    const ticket = ++asked.current;
    try {
      const [profile, entries] = await Promise.all([fetchProfile(id), fetchJournal(id)]);
      const photos = await journalPhotoLinks((entries ?? []).flatMap((entry) => entry.photo_path ?? []));
      if (ticket === asked.current) setLoaded({ profile, entries, photos });
    } catch (error) {
      console.warn('Could not load the journal', error);
      if (ticket === asked.current) setLoaded((before) => before ?? { profile: null, entries: null, photos: {}, failed: true });
    }
  }, [id]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const write = (kind: JournalKind) => router.push({ pathname: '/journal/write', params: { kind } });
  function add() {
    showOptions({
      title: 'Add to your journal',
      options: [
        { label: '💬 Post something', onPress: () => write('tweet') },
        { label: '✍️ Write on the page', onPress: () => write('note') },
        { label: '📷 Add a photo', onPress: () => write('photo') },
      ],
    });
  }

  function menu(entry: JournalEntry) {
    // The big view goes away first: two sheets can't be open at once on an iPhone.
    setOpen(null);
    showOptions({
      options: mine
        ? [
            { label: 'Change it', onPress: () => router.push({ pathname: '/journal/write', params: { kind: entry.kind, entry: entry.id } }) },
            { label: 'Delete', destructive: true, onPress: () => remove(entry) },
          ]
        : [{ label: 'Report', destructive: true, onPress: () => report(entry) }],
    });
  }

  function remove(entry: JournalEntry) {
    showOptions({
      title: 'Tear this out of your journal?',
      message: "You can't get it back.",
      options: [
        {
          label: 'Delete',
          destructive: true,
          onPress: () => {
            deleteJournalEntry(userId, entry)
              .then(() => {
                setLoaded((now) => (now ? { ...now, entries: now.entries?.filter((e) => e.id !== entry.id) ?? null } : now));
                showToast('Deleted');
              })
              .catch((error) => showToast(friendlyError(error)));
          },
        },
      ],
    });
  }

  function report(entry: JournalEntry) {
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

  const { profile = null, entries = null, photos = {} } = loaded ?? {};
  const title = mine ? 'My journal' : profile ? `${profile.display_name || profile.username}’s journal` : 'Journal';

  return (
    <View style={[styles.fill, { paddingBottom: insets.bottom + space.sm }]}>
      <ScreenHeader title={title} right={mine && entries ? <RoundIconButton icon="add" label="Add to your journal" onPress={add} /> : null} />
      {!loaded || !(fontsReady || fontsFailed) ? (
        <ActivityIndicator color={colors.accent} size="large" style={styles.loading} accessibilityLabel="Loading the journal" />
      ) : loaded.failed ? (
        <EmptyState emoji="📶" title="Couldn't open the journal" message="Check your connection and try again.">
          <Button
            title="Try again"
            icon="refresh"
            onPress={() => {
              setLoaded(null);
              void load();
            }}
          />
        </EmptyState>
      ) : !entries || !profile ? (
        <EmptyState emoji="📓" title="No journal here yet" message="Come back a little later." />
      ) : !mine && entries.length === 0 ? (
        <EmptyState emoji="📓" title="Nothing to read yet" message={`@${profile.username} hasn't shared any pages with you.`} />
      ) : (
        <JournalBook
          // A new thing in the book: draw it fresh, so it opens at the right page.
          key={entries.at(-1)?.id ?? 'empty'}
          entries={entries}
          photos={photos}
          person={profile}
          mine={mine}
          startOpen={newest === '1' && entries.length > 0}
          onOpen={setOpen}
          onAdd={mine ? add : undefined}
        />
      )}
      <Modal visible={!!open} transparent animationType="fade" onRequestClose={() => setOpen(null)}>
        <View style={styles.shade}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(null)} accessibilityRole="button" accessibilityLabel="Close" />
          {open && profile ? (
            <View style={[styles.big, { marginTop: insets.top + space.lg, marginBottom: insets.bottom + space.lg }]}>
              <ScrollView contentContainerStyle={styles.bigInside}>
                <JournalEntryView entry={open} person={profile} photo={open.photo_path ? photos[open.photo_path] : undefined} big mine={mine} />
              </ScrollView>
              <View style={styles.bigButtons}>
                <Button title="Close" variant="secondary" small onPress={() => setOpen(null)} />
                <Button title={mine ? 'Change or delete' : 'Report'} variant="secondary" small onPress={() => menu(open)} />
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  loading: { marginTop: space.xxl },
  shade: { flex: 1, backgroundColor: colors.overlayStrong, justifyContent: 'center', paddingHorizontal: space.lg },
  big: { flexShrink: 1, backgroundColor: paper.page, borderRadius: 18, overflow: 'hidden' },
  bigInside: { padding: space.lg },
  bigButtons: { flexDirection: 'row', justifyContent: 'space-between', padding: space.md, backgroundColor: colors.surface },
});
