import { useLocalSearchParams } from 'expo-router';

import { JournalDesk } from '@/components/journal/JournalDesk';

// Someone's journal 📓 (`id` = whose) as a screen of its own – opened from the little book on a profile.
// Everything is in components/journal/JournalDesk.tsx (Home's Journal tab shows the same thing for your own).
export default function JournalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <JournalDesk person={id} />;
}
