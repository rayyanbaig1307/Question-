import { useState } from 'react';
import { Alert, StyleSheet } from 'react-native';

import { useOverlays } from '@/components/Overlays';
import { PillButton } from '@/components/ui/PillButton';
import { friendlyError } from '@/lib/errors';
import { removeFriendLink, respondToRequest, sendFriendRequest, type Relation } from '@/lib/friends';
import { RowClose } from './PersonLine';

// The buttons at the end of a row under "People you may know" on the Friends tab, in the new look:
//   nobody yet   → "Add" (and a ✕ that hides the person, when `onHide` is given)
//   they added you → pink "Accept" and a ✕ that declines
//   you asked them → "Requested" (tap to cancel)
//   friends      → "Friends" (tap to unfriend)
// It does the same things and says the same words as components/FriendButton.tsx: keep the two in step.
// The server decides what "Add" does (a request, or friends straight away), and the button shows its answer.
export function FriendPill({ person, relation, onChanged, listNumber, onHide }: {
  person: { id: string; username: string };
  relation: Relation;
  // Your friends changed: the page loads them again, and gives back the number that list will have.
  onChanged: () => number;
  // The number of the page's list of friends on screen (it goes up with each newer list).
  listNumber: number;
  // The ✕ next to "Add" (a suggestion you don't want to see).
  onHide?: () => void;
}) {
  const { showOptions, showToast } = useOverlays();
  const [busy, setBusy] = useState(false);
  // What the server answered to your "Add", and the number of the list the page asked for right after it. The
  // answer is shown until a list at least that new is on screen (loading it may fail for a while), so the button
  // never jumps back to "Add" in between. From then on the list says what is true – also when the request is gone
  // again (they said no, or you took it back on another screen).
  const [answer, setAnswer] = useState<{ kind: 'pending' | 'accepted'; list: number } | null>(null);
  if (answer && (relation.kind !== 'none' || listNumber >= answer.list)) setAnswer(null);
  const shown: Relation['kind'] =
    relation.kind !== 'none' ? relation.kind : answer?.kind === 'accepted' ? 'friends' : answer?.kind === 'pending' ? 'sent' : 'none';

  // `action` gives back the server's answer when it was an "Add".
  async function run(action: () => Promise<'pending' | 'accepted' | void>) {
    setBusy(true);
    try {
      const result = await action();
      const list = onChanged();
      if (result) setAnswer({ kind: result, list });
    } catch (error) {
      Alert.alert('Oops', friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  if (shown === 'none') {
    return (
      <>
        <PillButton
          title="Add"
          small
          loading={busy}
          style={styles.pill}
          accessibilityLabel={`Add @${person.username}`}
          onPress={() =>
            run(async () => {
              const result = await sendFriendRequest(person.id);
              showToast(result === 'accepted' ? `You and @${person.username} are friends! 🎉` : 'Friend request sent 💌');
              return result;
            })
          }
        />
        {onHide ? <RowClose label={`Hide @${person.username}`} onPress={onHide} disabled={busy} /> : null}
      </>
    );
  }

  if (relation.kind === 'received') {
    return (
      <>
        <PillButton
          title="Accept"
          tone="pink"
          small
          loading={busy}
          style={styles.pill}
          accessibilityLabel={`Accept @${person.username}`}
          onPress={() =>
            run(async () => {
              await respondToRequest(relation.linkId, true);
              showToast(`You and @${person.username} are friends! 🎉`);
            })
          }
        />
        <RowClose
          label={`Decline @${person.username}`}
          disabled={busy}
          onPress={() =>
            run(async () => {
              await respondToRequest(relation.linkId, false);
              showToast('Request declined');
            })
          }
        />
      </>
    );
  }

  // "Requested" and "Friends" open a small sheet to take it back. Until the page knows which request it is
  // (right after "Add"), a tap only asks the page to load your friends again; once that list is in, the button
  // follows it.
  const linkId = relation.kind === 'sent' || relation.kind === 'friends' ? relation.linkId : null;

  if (shown === 'sent') {
    return (
      <PillButton
        title="Requested"
        tone="soft"
        small
        loading={busy}
        style={styles.pill}
        accessibilityLabel={`Requested @${person.username}`}
        accessibilityHint="Opens a way to cancel your request"
        onPress={() => {
          if (!linkId) {
            onChanged();
            return;
          }
          showOptions({
            title: `Cancel your request to @${person.username}?`,
            options: [
              {
                label: 'Cancel request',
                destructive: true,
                onPress: () =>
                  run(async () => {
                    await removeFriendLink(linkId);
                    showToast('Request canceled');
                  }),
              },
            ],
          });
        }}
      />
    );
  }

  return (
    <PillButton
      title="Friends"
      tone="soft"
      small
      loading={busy}
      style={styles.pill}
      accessibilityLabel={`Friends with @${person.username}`}
      onPress={() => {
        if (!linkId) {
          onChanged();
          return;
        }
        showOptions({
          title: `@${person.username}`,
          options: [
            {
              label: 'Unfriend',
              destructive: true,
              onPress: () =>
                run(async () => {
                  await removeFriendLink(linkId);
                  showToast(`Unfriended @${person.username}`);
                }),
            },
          ],
        });
      }}
    />
  );
}

const styles = StyleSheet.create({
  // Wide enough that the button doesn't get narrower while it shows its spinner.
  pill: {
    minWidth: 64,
  },
});
