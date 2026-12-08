import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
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

// What the button says for each relation (lib/follows.ts). The Quick Add pill (components/home/friends/FollowPill.tsx)
// says the same words: keep the two in step.
//   none        → "Follow"
//   follows_you → "Follow back" (and "Decline" / ✕ when they also sent an old friend request: you say no to being
//                 friends, and the server stops their follow of you too – "no" in their older app means that)
//   requested   → "Requested" (tap → cancel your request, after asking)
//   following   → "Following" (tap → Unfollow)
//   friends     → "Friends"   (tap → Unfollow, which ends the friendship – it says so)
//   asked_you   → "Accept" and "Decline" (the small one: ✕)
// The server decides what "Follow" does (it counts at once, it is a request, or you're friends now), and the button
// shows its answer until the screen's next load says what changed. When the server saved nothing (someone said no to
// you a few days ago, so you can't ask them again yet), the answer still shows "Requested" – like a real request.
// Accept, Decline and Unfollow also show what they did straight away, so they can't be tapped a second time while
// the screen loads again.
export function FollowButton({ person, relation, onChanged, small }: {
  person: { id: string; username: string };
  relation: FollowRelation;
  onChanged: () => void;
  small?: boolean;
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

  const follow = () =>
    run(async () => {
      const result = await followPerson(userId, person.id);
      setAnswer({ kind: result, from: relation.kind });
      showToast(followToast(result, person.username));
    });

  const unfollow = (toast: string) => () =>
    run(async () => {
      await unfollowPerson(userId, person.id, relation);
      setAnswer({ kind: kindAfterUnfollow(relation), from: relation.kind });
      showToast(toast);
    });

  if (kind === 'none' || kind === 'follows_you') {
    const back = kind === 'follows_you';
    const followButton = (
      <Button
        title={back ? 'Follow back' : 'Follow'}
        icon="person-add"
        small={small}
        fit={small}
        loading={busy}
        style={wantsFriends(relation) && !answer && !small ? styles.grow : undefined}
        accessibilityLabel={back ? `Follow ${at} back` : `Follow ${at}`}
        onPress={follow}
      />
    );
    if (!wantsFriends(relation) || answer) return followButton;
    // They follow you and sent an old friend request: Follow back makes you friends; Decline says no to that.
    return (
      <View style={styles.row}>
        {followButton}
        <Button
          title={small ? '✕' : 'Decline'}
          accessibilityLabel={`Decline ${at}'s friend request`}
          variant="secondary"
          small={small}
          fit={small}
          disabled={busy}
          style={small ? undefined : styles.grow}
          onPress={() =>
            run(async () => {
              await declineFriendAsk(relation);
              // Your own follow request to them stays (only their friend request goes).
              setAnswer({ kind: relation.kind === 'follows_you' && relation.youAsked ? 'requested' : 'none', from: relation.kind });
              showToast(`Request declined. ${at} doesn't follow you any more.`);
            })
          }
        />
      </View>
    );
  }

  if (kind === 'requested') {
    return (
      <Button
        title="Requested"
        icon="time-outline"
        variant="secondary"
        small={small}
        fit={small}
        loading={busy}
        accessibilityLabel={`Requested to follow ${at}. Tap to cancel`}
        onPress={() =>
          showOptions({
            title: `Cancel your follow request to ${at}?`,
            options: [{ label: 'Cancel request', destructive: true, onPress: unfollow('Request canceled') }],
          })
        }
      />
    );
  }

  if (kind === 'asked_you' && relation.kind === 'asked_you') {
    const asked = relation;
    return (
      <View style={styles.row}>
        <Button
          title="Accept"
          icon="checkmark"
          small={small}
          fit={small}
          loading={busy}
          style={small ? undefined : styles.grow}
          accessibilityLabel={`Accept ${at}'s follow request`}
          onPress={() =>
            run(async () => {
              const result = await answerFollowRequest(userId, person.id, true, asked);
              setAnswer({ kind: kindAfterAnswer(asked, result), from: asked.kind });
              showToast(result === 'friends' ? `You and ${at} are friends now! 🎉` : `${at} follows you now`);
            })
          }
        />
        <Button
          title={small ? '✕' : 'Decline'}
          // The small one is only a ✕: a screen reader says what it does, and to whom.
          accessibilityLabel={`Decline ${at}'s follow request`}
          variant="secondary"
          small={small}
          fit={small}
          disabled={busy}
          style={small ? undefined : styles.grow}
          onPress={() =>
            run(async () => {
              await answerFollowRequest(userId, person.id, false, asked);
              setAnswer({ kind: kindAfterAnswer(asked, 'declined'), from: asked.kind });
              showToast('Request declined');
            })
          }
        />
      </View>
    );
  }

  if (kind === 'following') {
    return (
      <Button
        title="Following"
        icon="checkmark"
        variant="secondary"
        small={small}
        fit={small}
        loading={busy}
        accessibilityLabel={`Following ${at}. Tap for options`}
        onPress={() =>
          showOptions({
            title: at,
            options: [{ label: 'Unfollow', destructive: true, onPress: unfollow(`Unfollowed ${at}`) }],
          })
        }
      />
    );
  }

  // Friends: you follow each other.
  return (
    <Button
      title="Friends"
      icon="checkmark-circle"
      variant="secondary"
      small={small}
      fit={small}
      loading={busy}
      accessibilityLabel={`Friends with ${at}. Tap for options`}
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

// They follow you and also sent you a friend request from the older app.
function wantsFriends(relation: FollowRelation): boolean {
  return relation.kind === 'follows_you' && relation.wantsFriends === true && !!relation.linkId;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  grow: {
    flex: 1,
  },
});
