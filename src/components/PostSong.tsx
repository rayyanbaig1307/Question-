import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useRef } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { onlyThisPlays } from '@/components/SongCard';
import type { Song } from '@/lib/songs';
import { Audio } from '@/lib/voice';
import { colors, font, radius, space } from '@/theme';

// 🎵 The song on a post: a small strip at the bottom with the cover, the song's name and artist (tap them for the
// full song on Apple Music) and a ▶ / ⏸ button for Apple's 30-second preview.
//
// - `autoPlay` (the opened post): the preview starts by itself, goes round again when it ends, and stops when you
//   leave (`active` turns false, or the screen closes). Started this way it stays quiet when the phone is on
//   silent. Tapping ▶ yourself always plays it out loud, like a profile song.
// - Without `autoPlay`: it only plays when you tap ▶, and stops when `active` turns false.
// - Home shows a post's song its own way (under the name, with a speaker on the photo): FeedSong.tsx.
// - An app build without sound (older builds): the strip shows, without the button.
export function PostSong({
  song,
  autoPlay = false,
  active = true,
  onDark = false,
  onToggle,
}: {
  song: Song;
  autoPlay?: boolean;
  // On screen right now. When this turns false the song stops.
  active?: boolean;
  // On the dark panel under an opened post (white words).
  onDark?: boolean;
  // Told when the song is switched on or off: by itself (autoPlay), or by a tap on ▶ / ⏸.
  onToggle?: (playing: boolean) => void;
}) {
  return (
    <View style={[styles.row, onDark && styles.rowDark]}>
      <Image source={{ uri: song.artworkUrl }} style={styles.art} contentFit="cover" accessible={false} />
      <Pressable
        style={styles.words}
        onPress={() => Linking.openURL(song.linkUrl).catch(() => {})}
        hitSlop={6}
        accessibilityRole="link"
        accessibilityLabel={`Song: ${song.title} by ${song.artist}`}
        accessibilityHint="Opens the full song on Apple Music">
        <Text style={[styles.title, onDark && styles.onDark]} numberOfLines={1}>
          🎵 {song.title}
        </Text>
        <Text style={[styles.artist, onDark && styles.onDarkSoft]} numberOfLines={1}>
          {song.artist} · <Text style={styles.link}>Full song ↗</Text>
        </Text>
      </Pressable>
      {Audio ? <PlayButton url={song.previewUrl} autoPlay={autoPlay} active={active} onToggle={onToggle} /> : null}
    </View>
  );
}

// How long a song tapped on a post that isn't properly on screen keeps playing.
export const OFF_SCREEN_MS = 4000;

type Player = { loop: boolean };
// (Set in a helper: the player comes from a hook, and the lint rules don't allow changing such a value in place.)
function goRoundAgain(player: Player) {
  player.loop = true;
}

// Only drawn when the app has sound (Audio exists).
function PlayButton({
  url,
  autoPlay,
  active,
  onToggle,
}: {
  url: string;
  autoPlay: boolean;
  active: boolean;
  onToggle?: (playing: boolean) => void;
}) {
  const player = Audio!.useAudioPlayer(null);
  const status = Audio!.useAudioPlayerStatus(player);
  const loaded = useRef<string | null>(null);
  const told = useRef(onToggle);
  useEffect(() => {
    told.current = onToggle;
  }, [onToggle]);

  useEffect(() => {
    if (!active) return;
    if (autoPlay) {
      // Started by itself: quiet when the phone is on silent.
      playSong(player, loaded, url, false);
      told.current?.(true);
    }
    return () => {
      // You left the post (or it scrolled away): the song stops.
      try {
        player.pause();
      } catch {
        // the player is already gone with the screen
      }
    };
  }, [active, autoPlay, url, player]);

  // Started with a tap on a post that's mostly off the screen (so it never counted as "on screen"): it stops by
  // itself after a moment, instead of playing on while you scroll away.
  useEffect(() => {
    if (active || !status.playing) return;
    const timer = setTimeout(() => {
      try {
        player.pause();
      } catch {
        // the player is already gone
      }
    }, OFF_SCREEN_MS);
    return () => clearTimeout(timer);
  }, [active, status.playing, player]);

  function toggle() {
    if (status.playing) {
      player.pause();
      onToggle?.(false);
      return;
    }
    // You tapped ▶ yourself: it plays out loud.
    playSong(player, loaded, url, true);
    onToggle?.(true);
  }

  return (
    <Bouncy
      style={styles.play}
      pressScale={0.85}
      onPress={toggle}
      accessibilityLabel={status.playing ? 'Pause the song' : 'Play the song (a 30-second preview)'}>
      <Ionicons name={status.playing ? 'pause' : 'play'} size={16} color={colors.white} style={status.playing ? undefined : styles.playIcon} />
    </Bouncy>
  );
}

// (Also used by the song on a Home post – FeedSong.tsx.)
export function playSong(
  player: Player & { pause: () => void; play: () => void; replace: (source: { uri: string }) => void },
  loaded: { current: string | null },
  url: string,
  outLoud: boolean,
) {
  if (!Audio) return;
  onlyThisPlays(player);
  Audio.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: outLoud }).catch(() => {});
  try {
    if (loaded.current !== url) {
      player.replace({ uri: url });
      loaded.current = url;
    }
    goRoundAgain(player);
    player.play();
  } catch {
    // the player is gone (the screen closed while this was starting)
  }
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: 6,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  rowDark: {
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  art: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: colors.surface,
  },
  words: {
    flex: 1,
    gap: 1,
  },
  title: {
    ...font.small,
    color: colors.text,
    fontWeight: '800',
  },
  artist: {
    ...font.small,
    fontSize: 12,
  },
  link: {
    color: colors.pink,
    fontWeight: '800',
  },
  onDark: {
    color: colors.white,
  },
  onDarkSoft: {
    color: 'rgba(255,255,255,0.75)',
  },
  play: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.pink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playIcon: {
    marginLeft: 2,
  },
});
