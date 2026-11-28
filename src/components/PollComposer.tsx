import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';

import { Button } from '@/components/Button';
import { IconButton } from '@/components/IconButton';
import { KeyboardSafeView } from '@/components/KeyboardSafeView';
import { cleanPollText, POLL_MAX_OPTIONS, POLL_MIN_OPTIONS, POLL_OPTION_MAX, POLL_QUESTION_MAX, pollProblem } from '@/lib/groupPolls';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

// Each option box keeps its own key, so removing one in the middle doesn't mix up the others.
type Option = { key: number; text: string };
const startOptions = (): Option[] => [
  { key: 1, text: '' },
  { key: 2, text: '' },
];

// 📊 The pop-up for making a poll in a group chat: a question, 2 to 4 options ("Add option" up to 4), and Send.
// The server checks everything again (and makes the poll), so an old or changed app can't skip the rules.
// If you close it without sending, what you typed stays for next time (like the dare box).
export function PollComposer({ visible, onClose, onSend }: {
  visible: boolean;
  onClose: () => void;
  onSend: (question: string, options: string[]) => Promise<boolean>;
}) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<Option[]>(startOptions);
  const nextKey = useRef(3);
  const [busy, setBusy] = useState(false);
  // A fast double tap sends once.
  const sending = useRef(false);
  // Why it can't be sent yet (a repeat, a word that isn't allowed…), shown just above the button – outside the part
  // that scrolls, so it can always be seen, even with the keyboard up on a small phone.
  const [problem, setProblem] = useState<string | null>(null);
  const inputs = useRef(new Map<number, TextInputInstance | null>());
  // An option just added with "Add option": the cursor goes into it once it's on screen.
  const focusKey = useRef<number | null>(null);
  useEffect(() => {
    if (focusKey.current === null) return;
    inputs.current.get(focusKey.current)?.focus();
    focusKey.current = null;
  }, [options]);

  const filled = options.map((option) => cleanPollText(option.text)).filter((text) => text !== '');
  const ready = cleanPollText(question) !== '' && filled.length >= POLL_MIN_OPTIONS;

  function changeOption(key: number, text: string) {
    setOptions((current) => current.map((option) => (option.key === key ? { ...option, text } : option)));
    setProblem(null);
  }

  function addOption() {
    if (options.length >= POLL_MAX_OPTIONS) return;
    const key = nextKey.current++;
    focusKey.current = key;
    setOptions((current) => (current.length >= POLL_MAX_OPTIONS ? current : [...current, { key, text: '' }]));
    setProblem(null);
  }

  function removeOption(key: number) {
    setOptions((current) => (current.length <= POLL_MIN_OPTIONS ? current : current.filter((option) => option.key !== key)));
    setProblem(null);
  }

  async function send() {
    if (!ready || sending.current) return;
    const cleanQuestion = cleanPollText(question);
    const cleanOptions = options.map((option) => cleanPollText(option.text)).filter((text) => text !== '');
    const notOk = pollProblem(cleanQuestion, cleanOptions);
    if (notOk) {
      setProblem(notOk);
      // Put the keyboard away, so the whole sheet (and the box to fix) can be seen.
      Keyboard.dismiss();
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      const ok = await onSend(cleanQuestion, cleanOptions);
      if (ok) {
        setQuestion('');
        setOptions(startOptions());
        nextKey.current = 3;
        setProblem(null);
        onClose();
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSafeView style={styles.fill}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.sheet}>
          {/* The boxes scroll, so 4 options still fit above the keyboard on a small phone. */}
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>📊 Make a poll</Text>
            <Text style={styles.hint}>
              One vote each (you can change it). Everyone sees the totals live – nobody sees who voted for what.
            </Text>
            <TextInput
              value={question}
              onChangeText={(value) => {
                setQuestion(value);
                setProblem(null);
              }}
              placeholder="Ask the group something…"
              placeholderTextColor={colors.textFaint}
              keyboardAppearance={keyboardAppearance}
              selectionColor={colors.accent}
              multiline
              maxLength={POLL_QUESTION_MAX}
              autoFocus
              // Return goes on to Option 1 (a new line would only turn into a space anyway).
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => inputs.current.get(options[0].key)?.focus()}
              accessibilityLabel="Question"
              style={styles.question}
            />
            <Text style={styles.count}>
              {question.length}/{POLL_QUESTION_MAX}
            </Text>
            {options.map((option, index) => (
              <View key={option.key} style={styles.optionRow}>
                <TextInput
                  ref={(input) => {
                    inputs.current.set(option.key, input);
                  }}
                  value={option.text}
                  onChangeText={(value) => changeOption(option.key, value)}
                  placeholder={`Option ${index + 1}`}
                  placeholderTextColor={colors.textFaint}
                  keyboardAppearance={keyboardAppearance}
                  selectionColor={colors.accent}
                  maxLength={POLL_OPTION_MAX}
                  // "Next" goes on to the next option (the keyboard stays up); the last one says "Done".
                  returnKeyType={index === options.length - 1 ? 'done' : 'next'}
                  submitBehavior={index === options.length - 1 ? 'blurAndSubmit' : 'submit'}
                  onSubmitEditing={() => {
                    const next = options[index + 1];
                    if (next) inputs.current.get(next.key)?.focus();
                  }}
                  accessibilityLabel={`Option ${index + 1}`}
                  style={styles.option}
                />
                {index >= POLL_MIN_OPTIONS ? (
                  <IconButton
                    icon="close"
                    size={32}
                    background="transparent"
                    color={colors.textMuted}
                    label={`Remove option ${index + 1}`}
                    onPress={() => removeOption(option.key)}
                  />
                ) : null}
              </View>
            ))}
            {options.length < POLL_MAX_OPTIONS ? (
              <Pressable
                onPress={addOption}
                style={({ pressed }) => [styles.add, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Add option">
                <Ionicons name="add-circle" size={22} color={colors.purple} />
                <Text style={styles.addText}>Add option</Text>
              </Pressable>
            ) : null}
          </ScrollView>
          {problem ? (
            <Text style={styles.problem} accessibilityRole="alert">
              {problem}
            </Text>
          ) : null}
          <Button title="Send poll" icon="paper-plane" onPress={send} loading={busy} disabled={!ready} />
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
    gap: space.sm,
  },
  scroll: {
    flexGrow: 0,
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
  question: {
    minHeight: 70,
    maxHeight: 120,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    color: colors.text,
    fontSize: 17,
    fontWeight: '600',
    padding: space.md,
    textAlignVertical: 'top',
  },
  count: {
    ...font.small,
    alignSelf: 'flex-end',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  option: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    alignSelf: 'flex-start',
    minHeight: 44,
    paddingHorizontal: space.xs,
  },
  addText: {
    ...font.body,
    color: colors.purple,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.7,
  },
  problem: {
    ...font.small,
    color: colors.red,
    fontWeight: '700',
  },
});
