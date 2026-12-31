// 📓 The journal's own pieces, loaded for real and wired together (the book, pages, cards, the big view), with a
// made-up server. Used by the journal tests. Nothing here talks to a real project.
const { React, loadScreen, loadPure, host, movingStandIn } = require('./harness.cjs');

const looks = loadPure('src/lib/journalLooks.ts');
const pagesLib = loadPure('src/lib/journalPages.ts');
const justAdded = loadPure('src/lib/journalJustAdded.ts');

const MAYA = { id: 'maya', username: 'maya', display_name: 'Maya', avatar_url: null, is_private: false };
const SAM = { id: 'sam', username: 'sam', display_name: 'Sam', avatar_url: null, is_private: false };

function entry(id, kind, body, more = {}) {
  return { id, user_id: 'maya', kind, body, caption: '', photo_path: null, audience: 'friends', created_at: '2026-12-28T14:58:00Z', updated_at: '2026-12-28T14:58:00Z', ...more };
}

// The journal library: the real rules and limits (src/lib/journal.ts), with a made-up server behind them.
function journalLib(state) {
  const real = loadPure('src/lib/journal.ts', {
    './communities': { checkCommunityText: () => null },
    './errors': { serverFailure: (error) => error },
    './journalLooks': looks,
    './media': { PHOTO_WIDTH: 1080, resizePhoto: async (uri) => uri, uploadJournalPhoto: async () => 'maya/photo.jpg' },
    './supabase': { supabase: {} },
  });
  const failing = (name) => { if (state.fail?.[name]) throw new Error(state.fail[name]); };
  return {
    ...real,
    fetchJournal: async (person) => { state.calls.push(['fetchJournal', person]); if (state.offline) throw new Error('Network request failed'); return state.noJournals ? null : state.entries; },
    countJournal: async () => state.entries.length,
    journalPhotoLinks: async (paths) => Object.fromEntries(paths.map((path) => [path, `https://files.test/${path}`])),
    fetchJournalLook: async (person) => { state.calls.push(['fetchJournalLook', person]); return { look: state.look, picked: state.picked }; },
    saveJournalLook: async (me, look) => { failing('saveJournalLook'); state.calls.push(['saveJournalLook', me, look]); state.look = look; state.picked = true; },
    addToJournal: async (...args) => { failing('addToJournal'); state.calls.push(['addToJournal', ...args]); return 'new-1'; },
    editJournalEntry: async (...args) => { failing('editJournalEntry'); state.calls.push(['editJournalEntry', ...args]); },
    deleteJournalEntry: async (me, which) => { failing('deleteJournalEntry'); state.calls.push(['deleteJournalEntry', me, which.id]); },
    reportJournalEntry: async (...args) => { state.calls.push(['reportJournalEntry', ...args]); },
    // state.marks: { entryId: { likes, liked, comments } }, or null = a server without hearts.
    fetchJournalMarks: async () => (state.marks === undefined ? {} : state.marks),
    setJournalLike: async (...args) => { failing('setJournalLike'); state.calls.push(['setJournalLike', ...args]); },
    COMMENT_MAX: 300,
    // state.comments: { entryId: [...] }, or null = a server without comments.
    fetchJournalComments: async (entry) => (state.comments === null ? null : [...((state.comments ?? {})[entry] ?? [])]),
    addJournalComment: async (me, entry, body) => {
      state.calls.push(['addJournalComment', me, entry, body.trim()]);
      state.comments = { ...(state.comments ?? {}), [entry]: [...((state.comments ?? {})[entry] ?? []), { id: 'new' + state.calls.length, user_id: me, username: me, display_name: null, avatar_path: null, body: body.trim(), created_at: '2026-12-29T10:00:00Z' }] };
      return 'new';
    },
    deleteJournalComment: async (me, id) => {
      state.calls.push(['deleteJournalComment', me, id]);
      for (const key of Object.keys(state.comments ?? {})) state.comments[key] = state.comments[key].filter((one) => one.id !== id);
    },
    reportJournalComment: async (...args) => { state.calls.push(['reportJournalComment', ...args]); },
  };
}

// Everything loaded. `me`: who is using the app. `state`: what the made-up server holds.
function loadJournal({ me = 'maya', state: given = {}, still = false, width = 390, height = 800, fontScale = 1 } = {}) {
  const state = { entries: [], look: looks.FIRST_LOOK, picked: true, calls: [], options: [], focus: [], ...given };
  const lib = journalLib(state);
  const rn = { ...movingStandIn({ still }), useWindowDimensions: () => ({ width, height, fontScale }) };
  const base = {
    '@/lib/journalLooks': looks,
    '@/lib/journalPages': pagesLib,
    '@/lib/journalJustAdded': justAdded,
    '@/lib/journalAddSpot': { loadAddSpot: async () => state.addSpot ?? null, saveAddSpot: async (...args) => { state.calls.push(['saveAddSpot', ...args]); } },
    '@/lib/journal': lib,
    '@/lib/auth': { useMe: () => ({ userId: me, profile: me === 'maya' ? MAYA : SAM }) },
    '@/lib/profiles': { fetchProfile: async (id) => (state.noProfile ? null : id === 'maya' ? MAYA : { ...SAM, id }) },
    '@/lib/safety': { REPORT_REASONS: [{ code: 'spam', label: 'Spam' }, { code: 'bullying', label: 'Bullying' }] },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (...args) => state.calls.push(['toast', ...args]), showOptions: (...args) => state.options.push(args) }) },
    'expo-image': { Image: host('ExpoImage') },
    'expo-font': { useFonts: () => [true] },
    './textures': { COVER_TEXTURE: { leather: 1, cloth: 2, marble: 3, computer: 4 }, PAPER_DOTS: 5 },
    './fonts': { useJournalFonts: () => true, WINDOW_FONT: 'Inter_400Regular', WINDOW_BOLD: 'Inter_700Bold' },
  };
  let screen;
  const load = (file, more = {}) => {
    screen = loadScreen(file, { ...base, ...more });
    Object.assign(screen.modules['react-native'], rn);
    Object.assign(screen.modules['expo-router'], { useFocusEffect: (run) => { React.useEffect(() => run(), [run]); } });
    return screen;
  };
  const paper = load('src/components/journal/paper.ts').exports;
  base['./paper'] = paper;
  base['./usePan'] = load('src/components/journal/usePan.ts').exports;
  const Cover = load('src/components/journal/Cover.tsx').exports;
  base['./Cover'] = Cover;
  const PaperBits = load('src/components/journal/PaperBits.tsx').exports;
  base['./PaperBits'] = PaperBits;
  const EntryArt = load('src/components/journal/EntryArt.tsx').exports;
  base['./EntryArt'] = EntryArt;
  base['./AddBox'] = load('src/components/journal/AddBox.tsx').exports;
  base['./PencilHeart'] = load('src/components/journal/PencilHeart.tsx').exports;
  const Page = load('src/components/journal/Page.tsx').exports;
  base['./Page'] = Page;
  const Book = load('src/components/journal/Book.tsx').exports;
  base['./Book'] = Book;
  const CloseUp = load('src/components/journal/CloseUp.tsx').exports;
  base['./CloseUp'] = CloseUp;
  const LookCard = load('src/components/journal/LookCard.tsx').exports;
  base['./LookCard'] = LookCard;
  const desk = load('src/components/journal/JournalDesk.tsx');
  const card = load('src/components/journal/JournalCard.tsx');
  const write = load('src/app/(app)/journal/write.tsx', {
    '@/components/journal/Book': Book, '@/components/journal/CloseUp': CloseUp, '@/components/journal/fonts': base['./fonts'],
    '@/components/journal/paper': paper, '@/components/journal/PaperBits': PaperBits,
    'expo-image-picker': {
      requestMediaLibraryPermissionsAsync: async () => ({ granted: true }), requestCameraPermissionsAsync: async () => ({ granted: true }),
      launchImageLibraryAsync: async (how) => { state.calls.push(['pickPhoto', how]); return state.pick ?? { canceled: true }; },
      launchCameraAsync: async () => ({ canceled: true }),
    },
  });
  return { state, lib, looks, pagesLib, justAdded, desk, card, write, parts: { Cover, PaperBits, EntryArt, Page, Book, CloseUp, LookCard } };
}

// Give the desk a size, the way a phone does once it has laid the screen out.
function layOut(tree, width = 390, height = 800) {
  const box = tree.root.findAll((node) => typeof node.props.onLayout === 'function' && node.type === 'View')[0];
  box.props.onLayout({ nativeEvent: { layout: { width, height } } });
}
const byLabel = (tree, label) => tree.root.findAll((node) => typeof node.type === 'string' && (label instanceof RegExp ? label.test(node.props.accessibilityLabel ?? '') : node.props.accessibilityLabel === label));
const words = (tree) => tree.root.findAll((node) => node.type === 'Text').map((node) => node.children.filter((child) => typeof child === 'string').join('')).filter(Boolean);

module.exports = { loadJournal, layOut, byLabel, words, entry, MAYA, SAM };
