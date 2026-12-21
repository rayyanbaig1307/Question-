// Sponsored posts in Home 🚀: where they go, and when to ask the server for the next one.
//
// The owner's rule: every 5th spot in the feed is a boosted post – so one comes after every 4 normal posts
// (spots 5, 10, 15 …). Asking the server for a sponsored post COUNTS as one person having seen it, so the app
// only asks when the person has scrolled right up to that spot, and asks only once for each spot.
//
// `answers` is what the server said for each spot so far, in order: a post, or null when there was nothing to
// show (that spot is then simply left out – no gap, and it isn't asked for again).

// One sponsored post after this many normal posts.
export const POSTS_BETWEEN_SPONSORED = 4;

// The feed with the sponsored posts put in their spots. Also says which ids are the sponsored ones, and gives
// the normal posts on their own (`normal`).
// A sponsored post is never in the list twice: if the same post also arrives as a normal post, only the
// sponsored one is kept.
export function mixSponsored<T extends { id: string }>(
  posts: readonly T[],
  answers: readonly (T | null)[],
): { list: T[]; sponsored: Set<string>; normal: T[] } {
  const sponsored = new Set<string>();
  const list: T[] = [];
  const normal = posts.filter((post) => !answers.some((answer) => answer?.id === post.id));
  normal.forEach((post, index) => {
    list.push(post);
    if ((index + 1) % POSTS_BETWEEN_SPONSORED !== 0) return;
    const answer = answers[(index + 1) / POSTS_BETWEEN_SPONSORED - 1];
    if (answer && !sponsored.has(answer.id)) {
      sponsored.add(answer.id);
      list.push(answer);
    }
  });
  return { list, sponsored, normal };
}

// Where the next sponsored post would go in the list (0 = the first post): after the normal posts before it and
// the sponsored posts already above it. null while the normal posts before its spot aren't all there yet.
export function nextSponsoredPlace<T extends { id: string }>(posts: readonly T[], answers: readonly (T | null)[]): number | null {
  const mixed = mixSponsored(posts, answers);
  const needed = (answers.length + 1) * POSTS_BETWEEN_SPONSORED;
  if (mixed.normal.length < needed) return null;
  return needed + mixed.sponsored.size;
}

// Is it time to ask for the next sponsored post? Yes when the normal posts before its spot are all there AND
// the post just before the spot has been on screen. `deepest` is how far down the list the person has got: the
// place in the list (0 = the first post) of the lowest post that has been on screen, or -1 for none yet.
export function sponsoredSlotDue<T extends { id: string }>(posts: readonly T[], answers: readonly (T | null)[], deepest: number): boolean {
  const spot = nextSponsoredPlace(posts, answers);
  return spot !== null && deepest >= spot - 1;
}
