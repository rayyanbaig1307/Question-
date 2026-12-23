import { useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/Button';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { changeBirthday, setBirthday } from '@/lib/birthday';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function formatBirthday(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

// Nobody on Peekaboo is under 13 or over 100.
export const MIN_AGE = 13;
export const MAX_AGE = 100;

// Why these Day / Month / Year boxes aren't a real birthday yet, or null when they are.
// A birthday can't be in the future, can't be more than 100 years ago, and you must be 13 or older.
export function checkBirthday(day: string, month: string, year: string, today: Date = new Date()): string | null {
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (!day || !month || year.length !== 4) return 'Type the day, month and a 4-digit year.';
  if (m < 1 || m > 12) return 'The month must be 1 to 12.';
  const date = new Date(y, m - 1, d);
  if (d < 1 || date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return `${MONTHS[m - 1]} ${y} doesn't have a day ${d}.`;
  }
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (date > now) return "That's in the future – check the year.";
  const oldest = new Date(now.getFullYear() - MAX_AGE, now.getMonth(), now.getDate());
  if (date < oldest) return `That's more than ${MAX_AGE} years ago – check the year.`;
  const youngest = new Date(now.getFullYear() - MIN_AGE, now.getMonth(), now.getDate());
  if (date > youngest) return `You need to be ${MIN_AGE} or older to use Peekaboo.`;
  return null;
}

// Day / Month / Year boxes, for adding your birthday.
// `change`: you already have one saved and are correcting it (Settings → Birthday) – the boxes start with the saved
// date, and saving changes it for `me` (the account this screen belongs to).
export function BirthdayForm({ onSaved, change }: { onSaved: () => void; change?: { me: string; current: string } }) {
  const [savedYear, savedMonth, savedDay] = change ? change.current.split('-') : ['', '', ''];
  const [day, setDay] = useState(() => (savedDay ? String(Number(savedDay)) : ''));
  const [month, setMonth] = useState(() => (savedMonth ? String(Number(savedMonth)) : ''));
  const [year, setYear] = useState(savedYear ?? '');
  const [saving, setSaving] = useState(false);
  // 🔒 Saving an under-18 birthday turns your "Private account" switch on (the server does it – 20270216). The
  // profile the app keeps in memory is loaded again afterwards, so Settings, Edit profile and "Who sees this" show
  // the switch as it really is (and Edit profile never saves the old "public" back).
  const { refreshProfile } = useMe();

  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  const problem = checkBirthday(day, month, year);
  const pad = (n: number) => String(n).padStart(2, '0');
  // Changing: the same date as the one that's saved is nothing to save.
  const same = !!change && problem === null && `${y}-${pad(m)}-${pad(d)}` === change.current;
  const valid = problem === null && !same;

  function confirm() {
    if (!valid) return;
    if (change) {
      Alert.alert(
        `Change it to ${d} ${MONTHS[m - 1]} ${y}?`,
        'Give your real date of birth. Some things on Peekaboo are only for people 18 and over, and work differently if you are under 18.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Change it', onPress: save },
        ],
      );
      return;
    }
    Alert.alert(`Is ${d} ${MONTHS[m - 1]} ${y} right?`, 'If you made a mistake, you can change it later in Settings → Birthday.', [
      { text: 'Fix it', style: 'cancel' },
      { text: "Yes, that's right", onPress: save },
    ]);
  }

  async function save() {
    setSaving(true);
    try {
      const date = `${y}-${pad(m)}-${pad(d)}`;
      if (change) await changeBirthday(change.me, date);
      else await setBirthday(date);
      await refreshProfile?.();
      onSaved();
    } catch (error) {
      Alert.alert(change ? 'Could not change your date of birth' : 'Could not save your birthday', friendlyError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.form}>
      <View style={styles.dateRow}>
        <DateBox label="Day" value={day} onChange={setDay} max={2} placeholder="DD" />
        <DateBox label="Month" value={month} onChange={setMonth} max={2} placeholder="MM" />
        <DateBox label="Year" value={year} onChange={setYear} max={4} placeholder="YYYY" wide />
      </View>
      {problem && day && month && year.length === 4 ? <Text style={styles.problem}>{problem}</Text> : null}
      {same ? <Text style={styles.problem}>That is the date you have saved now.</Text> : null}
      <Button title={change ? 'Save my date of birth' : 'Save my birthday'} icon="gift" disabled={!valid} loading={saving} onPress={confirm} />
    </View>
  );
}

function DateBox({ label, value, onChange, max, placeholder, wide = false }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  placeholder: string;
  wide?: boolean;
}) {
  return (
    <View style={[styles.dateBox, wide && styles.dateBoxWide]}>
      <Text style={styles.dateLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={(text) => onChange(text.replace(/[^0-9]/g, '').slice(0, max))}
        keyboardType="number-pad"
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        keyboardAppearance={keyboardAppearance}
        selectionColor={colors.accent}
        maxLength={max}
        style={styles.dateInput}
        accessibilityLabel={`Birthday ${label.toLowerCase()}`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: space.lg,
  },
  dateRow: {
    flexDirection: 'row',
    gap: space.sm,
  },
  dateBox: {
    flex: 1,
    gap: space.xs,
  },
  dateBoxWide: {
    flex: 1.5,
  },
  dateLabel: {
    ...font.label,
  },
  problem: {
    ...font.small,
    color: colors.red,
    textAlign: 'center',
    marginTop: -space.sm,
  },
  dateInput: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
});
