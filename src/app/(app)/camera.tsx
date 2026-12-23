import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { CameraPage } from '@/components/home/CameraPage';

// The camera on its own screen:
// - opened from a chat (?to=friend): whatever you take goes to that friend as a peek;
// - opened from a group chat (?group=<id>): the photo/video goes to that group chat
//   (&groupGuessOk=1: the group can have a Guess Who (at least 3 people, and the server has it), so the dial has a
//   Guess Who bubble – the photo then goes to the group with no name on it;
//   &groupGuess=1: it starts in that Guess Who mode);
// - opened for the Peekaboo drop (?drop=1): your photo becomes today's drop;
// - opened from Guess Who (?guess=1): your photo is posted anonymously for friends to guess;
// - opened from the friend map's "Check in" (?checkIn=1): your photo becomes a check-in 📍 with your spot.
export default function SoloCamera() {
  const { to, group, groupGuess, groupGuessOk, drop, guess, checkIn } = useLocalSearchParams<{
    to?: string;
    group?: string;
    groupGuess?: string;
    groupGuessOk?: string;
    drop?: string;
    guess?: string;
    checkIn?: string;
  }>();
  const focused = useIsFocused();
  return (
    <>
      <StatusBar style="light" />
      <CameraPage
        active={focused}
        sendTo={to}
        sendToGroup={group}
        groupGuess={groupGuess === '1'}
        groupGuessOk={groupGuessOk === '1'}
        drop={drop === '1'}
        guess={guess === '1'}
        checkIn={checkIn === '1'}
      />
    </>
  );
}
