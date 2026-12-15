import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useRef } from 'react';

import { useOverlays } from '@/components/Overlays';
import { deleteCommunityPost, likeCommunityPost, reportCommunityPost, type CommunityPost, type CommunityRole } from '@/lib/communities';
import { friendlyError } from '@/lib/errors';
import { REPORT_REASONS } from '@/lib/safety';

// What you can do with a community post, shared by a community's page and a post's page:
// like (it shows at once and goes back if the server says no), ••• Delete (your own, or any as the owner or a mod)
// or Report (anyone else's), and open the writer's profile.
// `update` changes one post on screen; `removed` takes it off the screen.
export function usePostActions({ me, role, update, removed, setLiked }: {
  me: string;
  role: CommunityRole | null;
  update: (id: string, change: (post: CommunityPost) => CommunityPost) => void;
  removed: (id: string) => void;
  setLiked: (id: string, liked: boolean) => void;
}) {
  const { showOptions, showToast } = useOverlays();
  // One like change at a time per post: a quick second tap waits for nothing and is ignored.
  const busy = useRef(new Set<string>());

  function like(post: CommunityPost, liked: boolean) {
    if (busy.current.has(post.id)) return;
    busy.current.add(post.id);
    Haptics.selectionAsync();
    setLiked(post.id, liked);
    update(post.id, (p) => ({ ...p, like_count: Math.max(0, p.like_count + (liked ? 1 : -1)) }));
    likeCommunityPost(me, post.id, liked)
      .then((count) => update(post.id, (p) => ({ ...p, like_count: count })))
      .catch((error) => {
        setLiked(post.id, !liked);
        update(post.id, (p) => ({ ...p, like_count: Math.max(0, p.like_count + (liked ? -1 : 1)) }));
        showToast(friendlyError(error));
      })
      .finally(() => busy.current.delete(post.id));
  }

  function remove(post: CommunityPost) {
    showOptions({
      title: 'Delete this post?',
      message: post.reply_to ? undefined : 'Its replies go too.',
      options: [
        {
          label: 'Delete',
          destructive: true,
          onPress: () => {
            deleteCommunityPost(me, post.id)
              .then(() => {
                removed(post.id);
                showToast('Deleted');
              })
              .catch((error) => showToast(friendlyError(error)));
          },
        },
      ],
    });
  }

  function report(post: CommunityPost) {
    showOptions({
      title: 'Why are you reporting this?',
      options: REPORT_REASONS.map((reason) => ({
        label: reason.label,
        onPress: () => {
          reportCommunityPost(me, post.id, reason.code)
            .then(() => showToast('Thanks – we will look at it'))
            .catch((error) => showToast(friendlyError(error)));
        },
      })),
    });
  }

  function menu(post: CommunityPost) {
    const mine = post.user_id === me;
    const canDelete = mine || role === 'owner' || role === 'mod';
    showOptions({
      options: [
        ...(post.author ? [{ label: `View @${post.author.username}`, onPress: () => router.push(`/profile/${post.user_id}`) }] : []),
        ...(canDelete ? [{ label: 'Delete post', destructive: true, onPress: () => remove(post) }] : []),
        ...(!mine ? [{ label: 'Report post', destructive: true, onPress: () => report(post) }] : []),
      ],
    });
  }

  return { like, menu, person: (post: CommunityPost) => router.push(`/profile/${post.user_id}`) };
}
