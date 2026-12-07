-- =====================================================================
-- A song on a post 🎵 (the owner, 7 Dec 2026). Safe to run more than once.
--
-- When you make a post you can add a song (optional). Friends who open the post hear Apple's free 30-second
-- preview, and can tap through to the full song on Apple Music.
--
-- It works exactly like the profile song (20261115000000_profile_song.sql): only the song's details are saved –
-- its name, artist, cover art link, preview link and the Apple Music link. No music is uploaded or stored.
--
-- * Five new columns on posts, all empty for every post there is. Nothing is deleted or changed.
-- * The links must point to Apple, so nobody can put a strange link on a post.
-- * A song is all five or none (never half a song).
-- * Who can see the song: whoever can see the post (it is part of the post's row).
-- * The App Store app keeps working: it doesn't know the new columns and shows the post without a song.
--
-- To undo (SQL Editor):
--   alter table public.posts drop constraint posts_song_check;
--   alter table public.posts drop column song_title, drop column song_artist, drop column song_artwork_url,
--     drop column song_preview_url, drop column song_link_url;
-- =====================================================================
begin;
set local lock_timeout = '15s';

alter table public.posts
  add column if not exists song_title text,
  add column if not exists song_artist text,
  add column if not exists song_artwork_url text,
  add column if not exists song_preview_url text,
  add column if not exists song_link_url text;

alter table public.posts drop constraint if exists posts_song_check;
alter table public.posts add constraint posts_song_check check (
  -- all five, or none
  num_nonnulls(song_title, song_artist, song_artwork_url, song_preview_url, song_link_url) in (0, 5)
  and (song_title is null or char_length(song_title) between 1 and 200)
  and (song_artist is null or char_length(song_artist) between 1 and 200)
  -- only Apple's own addresses (the same rules as the profile song)
  and (song_artwork_url is null or (char_length(song_artwork_url) <= 1000
       and song_artwork_url ~ '^https://[a-z0-9.-]+\.mzstatic\.com/'))
  and (song_preview_url is null or (char_length(song_preview_url) <= 1000
       and song_preview_url ~ '^https://[a-z0-9.-]+\.(apple|mzstatic)\.com/'))
  and (song_link_url is null or (char_length(song_link_url) <= 1000
       and song_link_url ~ '^https://(music|itunes|geo\.music)\.apple\.com/'))
);

notify pgrst, 'reload schema';

commit;
