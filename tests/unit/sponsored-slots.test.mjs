import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// 🚀 Sponsored posts in Home (src/lib/sponsoredSlots.ts): every 5th spot of the feed is a boosted post – one after
// every 4 normal posts. Asking the server for one counts as a person having seen it, so the app may only ask when
// the person has scrolled right up to that spot, and only once for each spot.
const { mixSponsored, nextSponsoredPlace, sponsoredSlotDue, POSTS_BETWEEN_SPONSORED } = loadLibrary('sponsoredSlots');

const posts = (count, from = 1) => Array.from({ length: count }, (_, index) => ({ id: `p${from + index}` }));
const ids = (list) => list.map((post) => post.id);

it('one sponsored post after every 4 normal posts', () => {
  expect(POSTS_BETWEEN_SPONSORED).toBe(4);
});

it('the sponsored posts sit in spots 5, 10, 15 … (counting from 1)', () => {
  const mixed = mixSponsored(posts(12), [{ id: 's1' }, { id: 's2' }, { id: 's3' }]);
  expect(ids(mixed.list)).toEqual(['p1', 'p2', 'p3', 'p4', 's1', 'p5', 'p6', 'p7', 'p8', 's2', 'p9', 'p10', 'p11', 'p12', 's3']);
  expect(mixed.list.map((post, index) => (mixed.sponsored.has(post.id) ? index + 1 : null)).filter(Boolean)).toEqual([5, 10, 15]);
  expect(ids(mixed.normal)).toEqual(ids(posts(12)));
});

it('with no answers yet the feed is just the feed', () => {
  const mixed = mixSponsored(posts(9), []);
  expect(ids(mixed.list)).toEqual(ids(posts(9)));
  expect(mixed.sponsored.size).toBe(0);
});

it('a spot with nothing to show is simply left out: no gap, and the next one keeps its own place', () => {
  const mixed = mixSponsored(posts(9), [null, { id: 's2' }]);
  expect(ids(mixed.list)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 's2', 'p9']);
});

it('a sponsored post only shows once its 4 normal posts are there', () => {
  expect(ids(mixSponsored(posts(3), [{ id: 's1' }]).list)).toEqual(['p1', 'p2', 'p3']);
  expect(ids(mixSponsored(posts(7), [{ id: 's1' }, { id: 's2' }]).list)).toEqual(['p1', 'p2', 'p3', 'p4', 's1', 'p5', 'p6', 'p7']);
});

it('the same post is never in the list twice', () => {
  // The sponsored post also arrives as a normal post (a later page): only the sponsored one is kept.
  const feed = [...posts(5), { id: 's1' }, ...posts(3, 6)];
  const mixed = mixSponsored(feed, [{ id: 's1' }]);
  expect(ids(mixed.list)).toEqual(['p1', 'p2', 'p3', 'p4', 's1', 'p5', 'p6', 'p7', 'p8']);
  // The server gave the same post for two spots: it shows once.
  const twice = mixSponsored(posts(8), [{ id: 's1' }, { id: 's1' }]);
  expect(ids(twice.list).filter((id) => id === 's1')).toHaveLength(1);
});

it('the first sponsored post is asked for only when the 4th post has been on screen', () => {
  const feed = posts(20);
  // Nothing has been on screen yet, or only the first posts: do not ask.
  expect(sponsoredSlotDue(feed, [], -1)).toBe(false);
  expect(sponsoredSlotDue(feed, [], 0)).toBe(false);
  expect(sponsoredSlotDue(feed, [], 2)).toBe(false);
  // The 4th post (place 3) is on screen: the 5th spot is next.
  expect(sponsoredSlotDue(feed, [], 3)).toBe(true);
});

it('never asks ahead: the second one waits until the post just before spot 10 has been on screen', () => {
  const feed = posts(20);
  const answers = [{ id: 's1' }];
  // The list is now p1 p2 p3 p4 s1 p5 p6 p7 p8 [spot 10]. Place 8 is p8.
  expect(sponsoredSlotDue(feed, answers, 4)).toBe(false);
  expect(sponsoredSlotDue(feed, answers, 7)).toBe(false);
  expect(sponsoredSlotDue(feed, answers, 8)).toBe(true);
});

it('after a spot with nothing, the next one is due one place earlier (the empty spot takes no room)', () => {
  const feed = posts(20);
  // The list is p1 … p8 [next spot]: place 7 is p8.
  expect(sponsoredSlotDue(feed, [null], 6)).toBe(false);
  expect(sponsoredSlotDue(feed, [null], 7)).toBe(true);
});

it('does not ask while the normal posts before the spot are not loaded yet', () => {
  expect(sponsoredSlotDue(posts(3), [], 2)).toBe(false);
  expect(sponsoredSlotDue(posts(7), [{ id: 's1' }], 7)).toBe(false);
  expect(sponsoredSlotDue(posts(8), [{ id: 's1' }], 8)).toBe(true);
});

it('an empty feed never asks', () => {
  expect(sponsoredSlotDue([], [], 10)).toBe(false);
});

it('nextSponsoredPlace: where the next one goes in the list, or null while its posts are not loaded', () => {
  expect(nextSponsoredPlace(posts(20), [])).toBe(4);
  expect(nextSponsoredPlace(posts(20), [{ id: 's1' }])).toBe(9);
  // An empty spot takes no room.
  expect(nextSponsoredPlace(posts(20), [null])).toBe(8);
  expect(nextSponsoredPlace(posts(20), [null, null, null])).toBe(16);
  expect(nextSponsoredPlace(posts(3), [])).toBe(null);
});
