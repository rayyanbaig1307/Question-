import { useState } from 'react';
import { Alert, StyleSheet } from 'react-native';

import { useOverlays } from '@/components/Overlays';
import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import {
  UNFOLLOW_FRIEND_WORDS,
  answerFollowRequest,
  declineFriendAsk,
  followPerson,
  followToast,
  kindAfterAnswer,
  kindAfterUnfollow,
  unfollowPerson,
  type FollowRelation,
  type ShownKind,
} from '@/lib/follows';
import { RowClose } from './PersonLine';

// The buttons at the end of a row on the Friends tab (Quick Add and follow requests), in the new look:
//   nobody yet       → "Follow" (and a ✕ that hides the person, when `onHide` is given)
//   they follow you  → "Follow back" (and a ✕ that says no, when they also sent an old friend request – then they
//                      stop following you too)
//   they asked you   → pink "Accept" and a ✕ that declines
//   you asked them   → "Requested" (tap to cancel)
//   you follow them  → "Following" (tap to unfollow)
//   friends          → "Friends" (tap to unfollow, which ends the friendship)
// It does the same things and says the same words as components/FollowButton.tsx: keep the two in step.
// The server decides what "Follow" does, and the pill shows its answer until the page's next load says what changed.
// Accept, ✕ and Unfollow show what they did straight away too, so they can't be tapped twice while the page loads.
export function FollowPill({ person, relation, onChanged, onHide }: {
  person: { id: string; username: string };
  relation: FollowRelation;
  // Your follows changed: the page loads them again.
  onChanged: () => void;
  // The ✕ next to "Follow" (a suggestion you don't want to see).
  onHide?: () => void;
}) {
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  const [busy, setBusy] = useState(false);
  // What your last tap did, and what the relation was when you tapped. Shown until the relation changes.
  const [answer, setAnswer] = useState<{ kind: ShownKind; from: FollowRelation['kind'] } | null>(null);
  if (answer && relation.kind !== answer.from) setAnswer(null);
  const kind = answer?.kind ?? relation.kind;
  const at = `@${person.username}`;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
      onChanged();
    } catch (error) {
      Alert.alert('Oops', friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  const unfollow = (toast: string) => () =>
    run(async () => {
      await unfollowPerson(userId, person.id, relation);
      setAnswer({ kind: kindAfterUnfollow(relation), from: relation.kind });
      showToast(toast);
    });

  if (kind === 'none' || kind === 'follows_you') {
    const back = kind === 'follows_you';
    return (
      <>
        <PillButton
          title={back ? 'Follow back' : 'Follow'}
          small
          loading={busy}
          style={styles.pill}
          accessibilityLabel={back ? `Follow ${at} back` : `Follow ${at}`}
          onPress={() =>
            run(async () => {
              const result = await followPerson(userId, person.id);
              setAnswer({ kind: result, from: relation.kind });
              showToast(followToast(result, person.username));
            })
          }
        />
        {onHide && !back ? <RowClose label={`Hide ${at}`} onPress={onHide} disabled={busy} /> : null}
        {back && relation.kind === 'follows_you' && relation.wantsFriends && relation.linkId && !answer ? (
          <RowClose
            label={`Decline ${at}'s friend request`}
            disabled={busy}
            onPress={() =>
              run(async () => {
                await declineFriendAsk(relation);
                // Your own follow request to them stays (only their friend request goes).
              setAnswer({ kind: relation.kind === 'follows_you' && relation.youAsked ? 'requested' : 'none', from: relation.kind });
                showToast(`Request declined. ${at} doesn't follow you any more.`);
              })
            }
          />
        ) : null}
      </>
    );
  }

  if (relation.kind === 'asked_you' && !answer) {
    return (
      <>
        <PillButton
          title="Accept"
          tone="pink"
          small
          loading={busy}
          style={styles.pill}
          accessibilityLabel={`Accept ${at}'s follow request`}
          onPress={() =>
            run(async () => {
              const result = await answerFollowRequest(userId, person.id, true, relation);
              setAnswer({ kind: kindAfterAnswer(relation, result), from: relation.kind });
              showToast(result === 'friends' ? `You and ${at} are friends now! 🎉` : `${at} follows you now`);
            })
          }
        />
        <RowClose
          label={`Decline ${at}'s follow request`}
          disabled={busy}
          onPress={() =>
            run(async () => {
              await answerFollowRequest(userId, person.id, false, relation);
              setAnswer({ kind: kindAfterAnswer(relation, 'declined'), from: relation.kind });
              showToast('Request declined');
            })
          }
        />
      </>
    );
  }

  if (kind === 'requested') {
    return (
      <PillButton
        title="Requested"
        tone="soft"
        small
        loading={busy}
        style={styles.pill}
        accessibilityLabel={`Requested to follow ${at}`}
        accessibilityHint="Opens a way to cancel your request"
        onPress={() =>
          showOptions({
            title: `Cancel your follow request to ${at}?`,
            options: [{ label: 'Cancel request', destructive: true, onPress: unfollow('Request canceled') }],
          })
        }
      />
    );
  }

  if (kind === 'following') {
    return (
      <PillButton
        title="Following"
        tone="soft"
        small
        loading={busy}
        style={styles.pill}
        accessibilityLabel={`Following ${at}`}
        accessibilityHint="Opens a way to unfollow"
        onPress={() =>
          showOptions({
            title: at,
            options: [{ label: 'Unfollow', destructive: true, onPress: unfollow(`Unfollowed ${at}`) }],
          })
        }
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
      accessibilityLabel={`Friends with ${at}`}
      accessibilityHint="Opens a way to unfollow"
      onPress={() =>
        showOptions({
          title: at,
          message: UNFOLLOW_FRIEND_WORDS,
          options: [{ label: 'Unfollow', destructive: true, onPress: unfollow(`Unfollowed ${at}. You're not friends any more.`) }],
        })
      }
    />
  );
}

const styles = StyleSheet.create({
  // Wide enough that the button doesn't get narrower while it shows its spinner.
  pill: {
    minWidth: 64,
  },
});
