// 🔗 The link on a profile (src/lib/profileLink.ts in the app, private.tidy_link + private.link_problem in
// supabase/migrations/20270131000000_profile_link.sql on the server). Both must say the same about every link, so
// both tests (tests/unit/profile-link.test.mjs and tests/database/profile-link.test.mjs) go through this one list.
// Each case: [what someone typed, what it is tidied to, what the check says: null = fine, or WRONG / TOO_LONG /
// WORDS].

export const WRONG = "That link doesn't look right. Try something like yoursite.com";
export const TOO_LONG = 'That link is too long – 200 characters at the most.';
export const WORDS = "Let's keep it clean – that word can't be in a username or name.";

const longPath = (letters) => `https://example.com/${'a'.repeat(letters)}`;

export const LINK_CASES = [
  // Good ones, tidied.
  ['mysite.com', 'https://mysite.com', null],
  ['  MySite.COM/Shop ', 'https://mysite.com/Shop', null],
  ['http://mysite.com/a?b=c#d', 'https://mysite.com/a?b=c#d', null],
  ['HTTP://MySite.com', 'https://mysite.com', null],
  ['HTTPS://Www.Example.com', 'https://www.example.com', null],
  ['Https://Example.com/Path', 'https://example.com/Path', null],
  ['https://EXAMPLE.com?Q=A', 'https://example.com?Q=A', null],
  ['https://linktr.ee/ray_b', 'https://linktr.ee/ray_b', null],
  ['https://shop.example.co.uk/items/1?ref=pb', 'https://shop.example.co.uk/items/1?ref=pb', null],
  ['my-band.bandcamp.com/album/first', 'https://my-band.bandcamp.com/album/first', null],
  ['xn--80ak6aa92e.com', 'https://xn--80ak6aa92e.com', null],
  ['https://example.com/@ray', 'https://example.com/@ray', null],
  [' example.com​\n', 'https://example.com', null],
  [longPath(180), longPath(180), null], // exactly 200
  // Nothing (takes the link off).
  ['', '', null],
  ['   ', '', null],
  // Too long.
  [longPath(181), longPath(181), TOO_LONG],
  // Number addresses, this computer, the home network.
  ['https://1.2.3.4/x', 'https://1.2.3.4/x', WRONG],
  ['192.168.0.1', 'https://192.168.0.1', WRONG],
  ['https://127.1', 'https://127.1', WRONG],
  ['https://[::1]/', 'https://[::1]/', WRONG],
  ['localhost', 'https://localhost', WRONG],
  ['https://app.localhost', 'https://app.localhost', WRONG],
  ['printer.local', 'https://printer.local', WRONG],
  // A name and password, or a port number.
  ['https://user:pass@example.com', 'https://user:pass@example.com', WRONG],
  ['https://me@example.com', 'https://me@example.com', WRONG],
  ['https://example.com:8080/x', 'https://example.com:8080/x', WRONG],
  ['example.com:8080/x', 'example.com:8080/x', WRONG],
  ['http://localhost:3000', 'https://localhost:3000', WRONG],
  // Not a web link.
  ['javascript:alert(1)', 'javascript:alert(1)', WRONG],
  ['ftp://example.com', 'ftp://example.com', WRONG],
  ['http:/example.com', 'http:/example.com', WRONG],
  ['//example.com', 'https:////example.com', WRONG],
  // Not a real web address.
  ['https://example', 'https://example', WRONG],
  ['https://-example.com', 'https://-example.com', WRONG],
  ['https://example.c', 'https://example.c', WRONG],
  ['https://example.com.', 'https://example.com.', WRONG],
  ['https://exa_mple.com', 'https://exa_mple.com', WRONG],
  // Spaces, hidden characters, letters that aren't on the keyboard, a backslash.
  ['https://exa mple.com', 'https://exa mple.com', WRONG],
  ['https://example.com/a b', 'https://example.com/a b', WRONG],
  ['https://example.com/\u0007', 'https://example.com/\u0007', WRONG],
  ['https://example.com/​x', 'https://example.com/​x', WRONG],
  ['https://exämple.com', 'https://exämple.com', WRONG],
  ['Kexample.com', 'https://Kexample.com', WRONG],
  ['https://example.com\\@evil.com', 'https://example.com\\@evil.com', WRONG],
  // The word filter (the same as the social usernames).
  ['https://example.com/fuck', 'https://example.com/fuck', WORDS],
  ['example.com/shit', 'https://example.com/shit', WORDS],
  ['https://example.com/porn', 'https://example.com/porn', WORDS],
];
