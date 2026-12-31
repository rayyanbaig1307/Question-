import type { ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';

import { COVERS, handOf, HANDS, type CoverId, type HandId } from '@/lib/journalLooks';
import { Skin } from './Cover';
import { J } from './paper';

// The pieces the journal's paper cards are made of 📓 (welcome, "make it yours", "what's new?", the big view):
// cream paper, everything in handwriting, the picked choice underlined – like notes on a slip of paper.
// Letters here grow with the phone's "larger text" setting (up to 1.5×); the cards scroll when they get long.
const MOST = 1.5;
// In a browser, no box drawn around the place you are typing in (the dashed line is enough).
const NO_RING = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null;

export function PaperCard({ children, style, flat = false }: { children: ReactNode; style?: StyleProp<ViewStyle>; flat?: boolean }) {
  return <View style={[styles.card, flat ? null : styles.tilted, style]}>{children}</View>;
}

export function Hand({ hand, size = 19, colour = J.cardInk, style, children, ...rest }: { hand: HandId; size?: number; colour?: string; style?: StyleProp<TextStyle>; children: ReactNode; numberOfLines?: number }) {
  const writing = handOf(hand);
  return (
    <Text style={[{ fontFamily: writing.family, fontSize: size * writing.size, lineHeight: size * writing.size * 1.4, color: colour }, style]} maxFontSizeMultiplier={MOST} {...rest}>
      {children}
    </Text>
  );
}

export function PaperTitle({ hand, children, small = false }: { hand: HandId; children: ReactNode; small?: boolean }) {
  const size = small ? 30 : 36;
  const writing = handOf(hand);
  return (
    <Text
      style={{ fontFamily: writing.family, fontSize: size * writing.size, lineHeight: size * writing.size * 1.2, color: J.cardHot, marginBottom: 6 }}
      maxFontSizeMultiplier={1.3}
      accessibilityRole="header">
      {children}
    </Text>
  );
}

// A name on the left ("cover", "writing", "who sees") and its choices on the right.
export function PaperRow({ hand, name, children }: { hand: HandId; name: string; children: ReactNode }) {
  return (
    <View style={styles.row}>
      <Hand hand={hand} colour={J.cardHot} style={styles.rowName}>
        {name}
      </Hand>
      <View style={styles.rowBody}>{children}</View>
    </View>
  );
}

// Words to tap, in a row. The picked one is underlined. `fonts`: each choice is written in its own handwriting.
export function Choices<T extends string>({ hand, options, value, onPick, label, fonts = false }: { hand: HandId; options: { key: T; label: string }[]; value: T; onPick: (key: T) => void; label: string; fonts?: boolean }) {
  return (
    <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((option) => {
        const on = option.key === value;
        return (
          <Pressable key={option.key} onPress={() => onPick(option.key)} style={styles.choice} accessibilityRole="radio" accessibilityState={{ selected: on, checked: on }} accessibilityLabel={option.label}>
            <View style={[styles.under, on ? styles.underOn : null]}>
              <Hand hand={fonts ? (option.key as unknown as HandId) : hand}>{option.label}</Hand>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export const HAND_CHOICES = HANDS.map((hand) => ({ key: hand.id, label: hand.name }));

// The eight covers as round dots of the real cover (colour and feel). The picked one has a ring.
export function CoverDots({ value, onPick }: { value: CoverId; onPick: (cover: CoverId) => void }) {
  return (
    <View style={styles.dots} accessibilityRole="radiogroup" accessibilityLabel="Cover">
      {COVERS.map((cover) => {
        const on = cover.id === value;
        return (
          <Pressable key={cover.id} onPress={() => onPick(cover.id)} style={styles.dotButton} accessibilityRole="radio" accessibilityState={{ selected: on, checked: on }} accessibilityLabel={cover.name}>
            <View style={[styles.ring, on ? styles.ringOn : null]}>
              <Skin cover={cover} style={styles.dot} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

// A place to write, with a dashed line under it.
export function PaperInput({ hand, style, ...rest }: TextInputProps & { hand: HandId }) {
  const writing = handOf(hand);
  return (
    <View>
      <TextInput
        placeholderTextColor="rgba(38,48,79,0.5)"
        selectionColor={J.cardHot}
        keyboardAppearance="light"
        maxFontSizeMultiplier={MOST}
        style={[{ fontFamily: writing.family, fontSize: 20 * writing.size, color: J.cardInk, paddingVertical: 6, paddingHorizontal: 0, minHeight: 44 }, NO_RING, style]}
        {...rest}
      />
      <View style={styles.dashes} />
    </View>
  );
}

// A handwritten button. `big`: the main one (thick underline).
export function PaperButton({ hand, title, onPress, big = false, disabled = false, warn = false, label }: { hand: HandId; title: string; onPress: () => void; big?: boolean; disabled?: boolean; warn?: boolean; label?: string }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.button, pressed || disabled ? styles.faded : null]}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={label ?? title}>
      <View style={big ? styles.bigUnder : null}>
        <Hand hand={hand} size={big ? 25 : 19} colour={warn ? J.warn : J.cardInk} style={big ? null : styles.quiet}>
          {title}
        </Hand>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: J.card, borderRadius: 3, paddingVertical: 22, paddingHorizontal: 24, boxShadow: '0 16px 40px rgba(0,0,0,0.67)' },
  tilted: { transform: [{ rotate: '0.5deg' }] },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 4 },
  rowName: { width: 78, paddingTop: 9 },
  rowBody: { flex: 1, minWidth: 0 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 0, alignItems: 'center' },
  choice: { minHeight: 44, justifyContent: 'center' },
  under: { borderBottomWidth: 2, borderBottomColor: 'transparent' },
  underOn: { borderBottomColor: J.cardHot },
  dots: { flexDirection: 'row', flexWrap: 'wrap' },
  dotButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  ring: { padding: 3, borderRadius: 18, borderWidth: 2, borderColor: 'transparent' },
  ringOn: { borderColor: J.cardInk },
  dot: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, borderColor: 'rgba(0,0,0,0.47)' },
  dashes: { height: 1, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(38,48,79,0.47)', borderRadius: 1 },
  button: { minHeight: 44, justifyContent: 'center', marginRight: 22 },
  bigUnder: { borderBottomWidth: 3, borderBottomColor: J.cardHot },
  quiet: { opacity: 0.8 },
  faded: { opacity: 0.45 },
});
