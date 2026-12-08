import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Linking, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { EmptyState } from '@/components/EmptyState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PillButton } from '@/components/ui/PillButton';
import { SearchPill } from '@/components/ui/SearchPill';
import { useMe } from '@/lib/auth';
import { loadContacts, pickMoreContacts, searchContacts, smsLink, type ContactRow } from '@/lib/contacts';
import { inviteMessage } from '@/lib/invite';
import { colors, font, radius, space } from '@/theme';

// How much the words may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

type State = { kind: 'loading' } | { kind: 'denied' } | { kind: 'ok'; rows: ContactRow[]; limited: boolean };

// 📇 Invite contacts (the owner, 8 Dec 2026): your phone's contacts, A to Z, with a search box. "Invite" opens a
// text message to that person with your username and the App Store link – you send it yourself. Your contacts are
// only read on this phone (lib/contacts.ts): nothing goes to Peekaboo's server.
export default function InviteContacts() {
  const { profile } = useMe();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [search, setSearch] = useState('');
  // People you tapped Invite for on this visit (the button then says "Invited").
  const [invited, setInvited] = useState<Set<string>>(() => new Set());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const result = await loadContacts();
      if (mounted.current) setState(result);
    } catch {
      if (mounted.current) setState({ kind: 'denied' });
    }
  }, []);

  // The first look (the phone asks "Allow Peekaboo to access your contacts?" the first time).
  useEffect(() => {
    loadContacts()
      .catch((): State => ({ kind: 'denied' }))
      .then((result) => {
        if (mounted.current) setState(result);
      });
  }, []);

  // Coming back from the phone's Settings (where you may have allowed contacts): look again.
  useEffect(() => {
    const listener = AppState.addEventListener('change', (next) => {
      if (next === 'active') load();
    });
    return () => listener.remove();
  }, [load]);

  function invite(row: ContactRow) {
    Haptics.selectionAsync();
    Linking.openURL(smsLink(row.phone, inviteMessage(profile?.username))).catch(() => {});
    setInvited((now) => new Set(now).add(row.id));
  }

  async function chooseMore() {
    try {
      await pickMoreContacts();
    } finally {
      load();
    }
  }

  const rows = state.kind === 'ok' ? searchContacts(state.rows, search) : [];

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Invite contacts" />
      {state.kind === 'loading' ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : state.kind === 'denied' ? (
        <EmptyState
          emoji="📇"
          title="Peekaboo can't see your contacts"
          message="Allow Contacts in your phone's Settings to invite people from your contacts. They stay on your phone – Peekaboo never uploads them.">
          <PillButton title="Open Settings" icon="settings-outline" onPress={() => Linking.openSettings().catch(() => {})} />
        </EmptyState>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => row.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.xl }]}
          ListHeaderComponent={
            <View style={styles.top}>
              <SearchPill value={search} onChangeText={setSearch} placeholder="Search contacts" label="Search contacts" />
              <Text style={styles.note} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                Tap Invite to text someone your username and the app link. Your contacts stay on your phone.
              </Text>
              {state.limited ? (
                <View style={styles.limited}>
                  <Text style={styles.limitedText} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                    You shared only some of your contacts.
                  </Text>
                  <PillButton title="Choose more" tone="soft" small onPress={chooseMore} />
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            <Text style={styles.empty} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {search.trim() ? `Nobody called "${search.trim()}" in your contacts.` : 'No contacts with a phone number.'}
            </Text>
          }
          renderItem={({ item }) => {
            const done = invited.has(item.id);
            return (
              <View style={styles.row}>
                <Avatar name={item.name} size={44} />
                <View style={styles.words}>
                  <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                    {item.name}
                  </Text>
                  <Text style={styles.phone} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                    {item.phone}
                  </Text>
                </View>
                <PillButton
                  title={done ? 'Invited' : 'Invite'}
                  tone={done ? 'soft' : 'solid'}
                  icon={done ? 'checkmark' : undefined}
                  small
                  accessibilityLabel={`${done ? 'Invite again' : 'Invite'} ${item.name}`}
                  onPress={() => invite(item)}
                />
              </View>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    marginTop: space.xl,
  },
  list: {
    paddingHorizontal: space.lg,
  },
  top: {
    gap: space.md,
    paddingBottom: space.md,
  },
  note: {
    ...font.small,
  },
  limited: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  limitedText: {
    ...font.small,
    flex: 1,
  },
  empty: {
    ...font.small,
    textAlign: 'center',
    marginTop: space.xl,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  words: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  name: {
    ...font.body,
    fontWeight: '800',
  },
  phone: {
    ...font.small,
  },
});
