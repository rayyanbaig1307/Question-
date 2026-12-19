import type { Profile } from './types';

// ---------------------------------------------------------------------------
// Songs (on a profile, or on a post 🎵) come from Apple's free iTunes Search (no account or key needed). We only
// keep the song's details and links: a 30-second preview to play, and the full song on Apple Music. No music is stored.
// ---------------------------------------------------------------------------

// Music is switched off (15 Dec 2026, the owner: "remove music from profiles and from posts for now").
// While this is false: nobody can pick a song, no song is shown or played anywhere, and the app never asks
// Apple for songs. Songs already saved on profiles and posts stay in the database, just hidden.
// To bring music back, set it to true.
export const SONGS_ON: boolean = false;

export type Song = {
  id: number;
  title: string;
  artist: string;
  artworkUrl: string;
  previewUrl: string;
  linkUrl: string;
};

type ItunesResult = {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackViewUrl?: string;
};

// Profiles can be edited outside this app too. Only open song links from Apple's music hosts.
function appleUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https:\/\/(?:[a-z0-9-]+\.)*(?:apple\.com|mzstatic\.com)\//i.test(value);
}

export async function searchSongs(term: string): Promise<Song[]> {
  const query = term.trim();
  if (!SONGS_ON || !query) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(
      `https://itunes.apple.com/search?media=music&entity=song&limit=25&term=${encodeURIComponent(query)}`,
      { signal: controller.signal },
    );
    if (!response.ok) throw new Error("Couldn't search for songs right now");
    const data = (await response.json()) as { results?: ItunesResult[] };
    return (Array.isArray(data.results) ? data.results : [])
      .filter((r) => r && r.trackId && r.trackName && r.artistName && appleUrl(r.artworkUrl100) && appleUrl(r.previewUrl) && appleUrl(r.trackViewUrl))
      .map((r) => ({
        id: r.trackId!,
        title: r.trackName!,
        artist: r.artistName!,
        // A bigger cover than the tiny 100 px one.
        artworkUrl: r.artworkUrl100!.replace('100x100bb', '300x300bb'),
        previewUrl: r.previewUrl!,
        linkUrl: r.trackViewUrl!,
      }));
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Search took too long. Please try again.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// The five song fields, as they are saved on a profile or on a post.
export type SongRow = {
  song_title?: string | null;
  song_artist?: string | null;
  song_artwork_url?: string | null;
  song_preview_url?: string | null;
  song_link_url?: string | null;
};

// The song saved on a profile or a post (or null if there isn't one, or it isn't a whole, proper Apple song).
export function songOf(row: SongRow | null | undefined): Song | null {
  if (!SONGS_ON) return null;
  if (!row?.song_title || !row.song_artist || !row.song_artwork_url || !row.song_preview_url || !row.song_link_url) {
    return null;
  }
  if (!appleUrl(row.song_artwork_url) || !appleUrl(row.song_preview_url) || !appleUrl(row.song_link_url)) return null;
  return {
    id: 0,
    title: row.song_title,
    artist: row.song_artist,
    artworkUrl: row.song_artwork_url,
    previewUrl: row.song_preview_url,
    linkUrl: row.song_link_url,
  };
}

// The song on someone's profile (or null if they haven't picked one).
export function profileSong(profile: Profile | null | undefined): Song | null {
  return songOf(profile);
}

export function songFields(song: Song | null) {
  return {
    song_title: song?.title.slice(0, 200) ?? null,
    song_artist: song?.artist.slice(0, 200) ?? null,
    song_artwork_url: song?.artworkUrl ?? null,
    song_preview_url: song?.previewUrl ?? null,
    song_link_url: song?.linkUrl ?? null,
  };
}
