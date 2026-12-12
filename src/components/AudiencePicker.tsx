import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { AUDIENCE_PEOPLE_MAX, EVERYONE_PRIVATE, choiceLabel, type AudienceChoice } from '@/lib/audience';
import { fetchCloseFriendIds } from '@/lib/closeFriends';
import { filterPeople } from '@/lib/friends';
import type { Profile } from '@/lib/types';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

// 👀 "Who sees this?" – the row on "Send to…" (and when a story becomes a post) and the sheet it opens.
//
// Three answers: Friends and followers (a public account: Everyone), Close friends (your list in Settings), or
// Specific people (tick friends, for this one post). The row always says what is chosen, and turns pink when the post is limited, so it's never a surprise.
//
// `friends`: your friends (null while they load). `peopleAvailable`: this server can do "Specific people" (when it
// can't yet, that answer isn't shown). `publicAccount`: your account is public, so the first answer is "Everyone".
export function AudiencePicker({ me, value, onChange, friends, peopleAvailable, publicAccount = false }: {
  me: string;
  value: AudienceChoice;
  onChange: (choice: AudienceChoice) => void;
  friends: Profile[] | null;
  peopleAvailable: boolean;
  publicAccount?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  // What is ticked in the sheet (it only becomes the choice on Done).
  const [kind, setKind] = useState<AudienceChoice['kind']>(value.kind);
  const [ticked, setTicked] = useState<string[]>(value.kind === 'people' ? value.people : []);
  const [search, setSearch] = useState('');
  // How many people are on your close friends list (null: not known).
  const [closeCount, setCloseCount] = useState<number | null>(null);

  const nameOf = useMemo(() => {
    const names = new Map((friends ?? []).map((friend) => [friend.id, friend.display_name || friend.username]));
    return (id: string) => names.get(id) ?? null;
  }, [friends]);
  const limited = value.kind !== 'everyone';
  const label = choiceLabel(value, nameOf, publicAccount);

  function show() {
    setKind(value.kind);
    setTicked(value.kind === 'people' ? value.people : []);
    setSearch('');
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetchCloseFriendIds(me)
      .then((ids) => !cancelled && setCloseCount(ids.size))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, me]);

  function tick(id: string) {
    Haptics.selectionAsync();
    setTicked((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : current.length >= AUDIENCE_PEOPLE_MAX ? current : [...current, id],
    );
  }

  const nobodyTicked = kind === 'people' && ticked.length === 0;
  function done() {
    if (nobodyTicked) return;
    onChange(kind === 'people' ? { kind: 'people', people: ticked } : { kind });
    setOpen(false);
  }

  const shown = kind === 'people' ? filterPeople(friends ?? [], search) : [];
  const closeHint =
    closeCount === null
      ? 'Your list in Settings → Close friends'
      : closeCount === 0
        ? 'Nobody is on your list yet – add people in Settings → Close friends'
        : closeCount === 1
          ? '1 person on your list'
          : `${closeCount} people on your list`;

  const choices = (
    <View style={styles.choices} accessibilityRole="radiogroup">
      <Choice
        emoji={publicAccount ? '🌍' : '👥'}
        title={publicAccount ? 'Everyone' : EVERYONE_PRIVATE}
        subtitle={
          publicAccount
            ? 'Your account is public: anyone can see your posts. Stories go to your friends and followers.'
            : 'Your friends and the people who follow you'
        }
        selected={kind === 'everyone'}
        onPress={() => setKind('everyone')}
      />
      <Choice emoji="⭐" title="Close friends" subtitle={closeHint} selected={kind === 'close_friends'} onPress={() => setKind('close_friends')} />
      {peopleAvailable ? (
        <Choice
          emoji="🔒"
          title="Specific people"
          subtitle={
            kind === 'people' && ticked.length > 0
              ? `${ticked.length === 1 ? '1 friend' : `${ticked.length} friends`} ticked – only they see it`
              : 'Tick the friends who can see this one'
          }
          selected={kind === 'people'}
          onPress={() => setKind('people')}
        />
      ) : null}
      {kind === 'people' ? (
        (friends ?? []).length === 0 ? (
          <Text style={styles.empty}>{friends === null ? 'Loading your friends…' : 'No friends yet – add some first.'}</Text>
        ) : (
          <View style={styles.search}>
            <Ionicons name="search" size={18} color={colors.textFaint} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search friends"
              placeholderTextColor={colors.textFaint}
              selectionColor={colors.accent}
              keyboardAppearance={keyboardAppearance}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="Search friends"
              style={styles.searchInput}
            />
          </View>
        )
      ) : null}
    </View>
  );

  return (
    <>
      <Pressable
        onPress={show}
        accessibilityRole="button"
        accessibilityLabel={`Who sees this? ${label}`}
        accessibilityHint="Opens the choices"
        style={({ pressed }) => [styles.row, limited && styles.rowLimited, pressed && styles.pressed]}>
        <Text style={styles.rowEmoji}>👀</Text>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>Who sees this?</Text>
          <Text style={[styles.rowValue, limited && styles.rowValueLimited]} numberOfLines={2}>
            {label}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.textFaint} />
      </Pressable>

      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <View style={[styles.sheet, { paddingTop: space.lg }]}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              Who sees this?
            </Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={26} color={colors.text} />
            </Pressable>
          </View>
          <FlatList
            data={shown}
            keyExtractor={(friend) => friend.id}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={choices}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              kind === 'people' && (friends ?? []).length > 0 ? <Text style={styles.empty}>No friend called “{search.trim()}”.</Text> : undefined
            }
            renderItem={({ item }) => {
              const selected = ticked.includes(item.id);
              const name = item.display_name || item.username;
              return (
                <Pressable
                  onPress={() => tick(item.id)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={name}
                  style={({ pressed }) => [styles.friend, selected && styles.selected, pressed && styles.pressed]}>
                  <Avatar path={item.avatar_path} name={name} size={40} />
                  <Text style={styles.friendName} numberOfLines={1}>
                    {name}
                  </Text>
                  <Ionicons
                    name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                    size={28}
                    color={selected ? colors.accent : colors.textFaint}
                  />
                </Pressable>
              );
            }}
          />
          <View style={[styles.footer, { paddingBottom: insets.bottom + space.lg }]}>
            {nobodyTicked ? <Text style={styles.footerHint}>Tick at least one friend.</Text> : null}
            <Button title="Done" icon="checkmark" onPress={done} disabled={nobodyTicked} />
          </View>
        </View>
      </Modal>
    </>
  );
}

function Choice({ emoji, title, subtitle, selected, onPress }: {
  emoji: string;
  title: string;
  subtitle: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}. ${subtitle}`}
      style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed]}>
      <Text style={styles.choiceEmoji}>{emoji}</Text>
      <View style={styles.rowText}>
        <Text style={styles.choiceTitle}>{title}</Text>
        <Text style={styles.choiceSubtitle}>{subtitle}</Text>
      </View>
      <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={26} color={selected ? colors.accent : colors.textFaint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: 'transparent',
    backgroundColor: colors.card,
  },
  rowLimited: {
    borderColor: colors.accent,
  },
  rowEmoji: {
    fontSize: 22,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    ...font.small,
    fontWeight: '700',
  },
  rowValue: {
    ...font.body,
    fontWeight: '800',
  },
  rowValueLimited: {
    color: colors.accent,
  },
  pressed: {
    opacity: 0.7,
  },
  sheet: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  sheetTitle: {
    flex: 1,
    ...font.heading,
    fontWeight: '700',
  },
  list: {
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    gap: space.sm,
  },
  choices: {
    gap: space.sm,
    paddingBottom: space.sm,
  },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 64,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: 'transparent',
    backgroundColor: colors.card,
  },
  selected: {
    borderColor: colors.accent,
  },
  choiceEmoji: {
    fontSize: 24,
  },
  choiceTitle: {
    ...font.body,
    fontWeight: '800',
  },
  choiceSubtitle: {
    ...font.small,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    marginTop: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: {
    flex: 1,
    minHeight: 44,
    ...font.body,
  },
  friend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: 'transparent',
    backgroundColor: colors.card,
  },
  friendName: {
    flex: 1,
    minWidth: 0,
    ...font.body,
    fontWeight: '700',
  },
  empty: {
    paddingVertical: space.md,
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
  footer: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.bg,
  },
  footerHint: {
    ...font.small,
    textAlign: 'center',
  },
});
