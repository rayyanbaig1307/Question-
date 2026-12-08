import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/Button';
import { KeyboardSafeView } from '@/components/KeyboardSafeView';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

// The word you have to type, in capital letters.
export const DELETE_WORDS = 'DELETE';

// Is the username typed right? An @ in front, spaces at the ends and capital letters don't matter.
export function usernameMatches(typed: string, username: string): boolean {
  const clean = typed.trim().replace(/^@/, '').toLowerCase();
  return username !== '' && clean === username.toLowerCase();
}

// Is the word typed right? Only in capitals – "delete" or "Delete" don't count.
export function deleteWordsMatch(typed: string): boolean {
  return typed.trim() === DELETE_WORDS;
}

// 🗑 The last step before an account is deleted: type your username, then DELETE in capitals. "Delete forever"
// only works once both are right. So nobody deletes their account by a slip of the finger.
export function DeleteAccountCheck({
  visible,
  username,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  username: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [name, setName] = useState('');
  const [words, setWords] = useState('');
  const ready = usernameMatches(name, username) && deleteWordsMatch(words);

  function close() {
    setName('');
    setWords('');
    onCancel();
  }

  function confirm() {
    if (!ready) return;
    setName('');
    setWords('');
    onConfirm();
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardSafeView style={styles.fill}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Keep my account" />
        <View style={styles.sheet}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>Are you really sure?</Text>
            <Text style={styles.hint}>
              @{username} will be deleted right now, with everything in it. This cannot be undone.
            </Text>

            <Text style={styles.label}>
              Type your username: <Text style={styles.strong}>{username}</Text>
            </Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder={username}
              placeholderTextColor={colors.textFaint}
              keyboardAppearance={keyboardAppearance}
              selectionColor={colors.red}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              accessibilityLabel="Your username"
              style={styles.input}
            />

            <Text style={styles.label}>
              Then type <Text style={styles.strong}>{DELETE_WORDS}</Text> in capital letters
            </Text>
            <TextInput
              value={words}
              onChangeText={setWords}
              placeholder={DELETE_WORDS}
              placeholderTextColor={colors.textFaint}
              keyboardAppearance={keyboardAppearance}
              selectionColor={colors.red}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              accessibilityLabel={`Type ${DELETE_WORDS} in capital letters`}
              style={styles.input}
            />

            <Button
              title="Delete forever"
              variant="danger"
              icon="trash"
              disabled={!ready}
              onPress={confirm}
              accessibilityLabel="Delete forever"
            />
            <Button title="Keep my account" variant="plain" onPress={close} />
          </ScrollView>
        </View>
      </KeyboardSafeView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheet: {
    maxHeight: '90%',
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: space.lg,
    paddingBottom: space.xl,
  },
  content: {
    gap: space.sm,
  },
  title: {
    ...font.heading,
  },
  hint: {
    ...font.small,
  },
  label: {
    ...font.small,
    marginTop: space.sm,
  },
  strong: {
    color: colors.text,
    fontWeight: '800',
  },
  input: {
    minHeight: 44,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
});
