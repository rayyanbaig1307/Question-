import Ionicons from '@expo/vector-icons/Ionicons';
import type { Ref } from 'react';
import { Pressable, StyleSheet, TextInput, View, type StyleProp, type TextInputInstance, type ViewStyle } from 'react-native';

import { colors, keyboardAppearance, radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// The rounded search box ("Search friends" on Chat, "Add or search friends").
// A magnifying glass on the left, and a ✕ on the right that empties the box once something is typed.
// `label` is what a screen reader calls the box. `inputRef` (or `ref`) reaches the text box inside, so
// another button can put the cursor in it: inputRef.current?.focus().
// It is as wide as the place it is put in: the page adds the space at the sides (or passes `style`).
// ---------------------------------------------------------------------------

type Props = {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  label: string;
  inputRef?: Ref<TextInputInstance>;
  // The same as inputRef: <SearchPill ref={…} /> works too.
  ref?: Ref<TextInputInstance>;
  autoFocus?: boolean;
  onSubmitEditing?: () => void;
  style?: StyleProp<ViewStyle>;
};

export function SearchPill({ value, onChangeText, placeholder, label, inputRef, ref, autoFocus = false, onSubmitEditing, style }: Props) {
  return (
    <View style={[styles.box, style]}>
      {/* Only for the eyes: a screen reader goes straight to the search box, which has its own name. */}
      <Ionicons name="search" size={18} color={colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
      <TextInput
        ref={inputRef ?? ref}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.accent}
        autoFocus={autoFocus}
        onSubmitEditing={onSubmitEditing}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        keyboardAppearance={keyboardAppearance}
        maxFontSizeMultiplier={1.3}
        style={styles.input}
        accessibilityLabel={label}
      />
      {value ? (
        <Pressable
          onPress={() => onChangeText('')}
          hitSlop={13}
          accessibilityRole="button"
          accessibilityLabel="Clear search">
          <Ionicons name="close-circle" size={18} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  // paddingVertical 0: Android adds its own space above and below the words otherwise.
  input: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    paddingVertical: 0,
  },
});
