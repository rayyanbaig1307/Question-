import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useRef } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { onlyThisPlays } from '@/components/SongCard';
import type { Song } from '@/lib/songs';
import { Audio } from '@/lib/voice';
import { colors, font, radius, space } from '@/theme';

// 🎵 The song on a post. Two looks:
//
// - The strip (the opened post): the cover, the song's name and artist (tap them for the full song on Apple
//   Music) and a ▶ / ⏸ button for Apple's 30-second preview.
// - The chip (`chip`, on the picture of a post on Home): one small dark pill, "♫ Song · Artist". Tap it to play
//   the preview, tap again to stop. Long names are cut with "…".
//
// - `autoPlay` (the opened post): the preview starts by itself, goes round again when it ends, and stops when you
//   leave (`active` turns false, or the screen closes). Started this way it stays quiet when the phone is on
//   silent. Tapping ▶ yourself always plays it out loud, like a profile song.
// - Without `autoPlay` (Home): it only plays when you tap, and stops when the post scrolls away.
// - An app build without sound (older builds): the song still shows, but it can't be played.
export function PostSong({
  song,
  autoPlay = false,
  active = true,
  onDark = false,
  chip = false,
  onToggle,
}: {
  song: Song;
  autoPlay?: boolean;
  // On screen right now. When this turns false the song stops.
  active?: boolean;
  // On the dark panel under an opened post (white words).
  onDark?: boolean;
  // The small pill that sits on a post's picture on Home (instead of the strip).
  chip?: boolean;
  // Told when the song is switched on or off: by itself (autoPlay), or by a tap on ▶ / ⏸.
  onToggle?: (playing: boolean) => void;
}) {
  if (chip) {
    return Audio ? (
      <PlayChip song={song} autoPlay={autoPlay} active={active} onToggle={onToggle} />
    ) : (
      // No sound in this app build: the song's name, as plain words.
      <View style={styles.chip} accessible accessibilityRole="text" accessibilityLabel={`Song: ${song.title} by ${song.artist}`}>
        <ChipWords song={song} playing={false} />
      </View>
    );
  }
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

// The song's player: is it playing, and a way to switch it on and off. Shared by the ▶ button and the chip.
// Only used when the app has sound (Audio exists).
function useSongPlayer({
  url,
  autoPlay,
  active,
  onToggle,
}: {
  url: string;
  autoPlay: boolean;
  active: boolean;
  onToggle?: (playing: boolean) => void;
}): { playing: boolean; toggle: () => void } {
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

  return { playing: status.playing, toggle };
}

// The round ▶ / ⏸ button at the end of the strip. Only drawn when the app has sound (Audio exists).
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
  const { playing, toggle } = useSongPlayer({ url, autoPlay, active, onToggle });

  return (
    <Bouncy
      style={styles.play}
      pressScale={0.85}
      onPress={toggle}
      accessibilityLabel={playing ? 'Pause the song' : 'Play the song (a 30-second preview)'}>
      <Ionicons name={playing ? 'pause' : 'play'} size={16} color={colors.white} style={playing ? undefined : styles.playIcon} />
    </Bouncy>
  );
}

// The chip is 32 high: this much extra touch room above and below makes it 44 for your finger.
const CHIP_HIT_SLOP = { top: 6, bottom: 6 };

// The chip as a button: tap to play, tap again to stop. Only drawn when the app has sound (Audio exists).
// The card is told each time the song starts or stops – also when it stops without a tap (the post scrolled
// away, Home closed, another song started, or it never got going), so a video on the card can have its sound back.
function PlayChip({
  song,
  autoPlay,
  active,
  onToggle,
}: {
  song: Song;
  autoPlay: boolean;
  active: boolean;
  onToggle?: (playing: boolean) => void;
}) {
  // What the card was told last: is the song on?
  const toldOn = useRef(false);
  const tell = (on: boolean) => {
    toldOn.current = on;
    onToggle?.(on);
  };
  const { playing, toggle } = useSongPlayer({ url: song.previewUrl, autoPlay, active, onToggle: tell });
  const latestTell = useRef(tell);
  useEffect(() => {
    latestTell.current = tell;
  });
  // The player started or stopped by itself: tell the card. (Also checked when the post leaves the screen: a song
  // that was tapped but never started counts as stopped then.)
  useEffect(() => {
    if (playing !== toldOn.current) latestTell.current(playing);
  }, [playing, active]);

  return (
    <Bouncy
      style={styles.chip}
      pressScale={0.94}
      hitSlop={CHIP_HIT_SLOP}
      onPress={toggle}
      accessibilityRole="button"
      accessibilityLabel={`${playing ? 'Pause song' : 'Play song'}: ${song.title} by ${song.artist}`}
      accessibilityHint={playing ? undefined : 'Plays a 30-second preview'}>
      <ChipWords song={song} playing={playing} />
    </Bouncy>
  );
}

// What is inside the chip: a pink note (a pause sign while it plays), then "Song · Artist" on one line.
function ChipWords({ song, playing }: { song: Song; playing: boolean }) {
  return (
    <>
      <Ionicons name={playing ? 'pause' : 'musical-notes'} size={14} color={colors.pink} />
      <Text style={styles.chipText} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {song.title} · {song.artist}
      </Text>
    </>
  );
}

// (Also used by the song on a post – FeedSong.tsx, on Home and on the opened post.)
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
  // On a picture: a dark see-through pill with white words, the same in every theme (it sits on a photo, not on
  // the page). It is only as wide as its words, and never wider than the room it is given.
  chip: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.overlayStrong,
  },
  chipText: {
    flexShrink: 1,
    color: colors.white,
    fontSize: 13,
    fontWeight: '700',
  },
});
