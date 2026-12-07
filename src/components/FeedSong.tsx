import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Linking, Pressable, StyleSheet, Text } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { playSong } from '@/components/PostSong';
import { feedSoundIsLoud, setFeedSound, useFeedSound } from '@/lib/feedSound';
import type { Song } from '@/lib/songs';
import { Audio } from '@/lib/voice';
import { colors, font, space } from '@/theme';

// 🎵 The song on a post – on Home and on the opened post – in two small parts:
// - `SongLine`: one thin line under the poster's name – a little ♫ and "Song · Artist". Tap it for the full song on
//   Apple Music.
// - `SongSound`: the sound itself, with a round speaker button in the photo's corner. The song plays by itself
//   while the post is the one on screen, goes round again when it ends, and stops when the post scrolls away or you
//   leave. Tap the speaker to turn the sound off (or back on) – for every post (lib/feedSound.ts).
//   Started by itself it stays quiet when the phone is on silent; once you tap the speaker on, it plays out loud.

// `onDark`: on the opened post's black top bar (white words).
export function SongLine({ song, onDark = false }: { song: Song; onDark?: boolean }) {
  return (
    <Pressable
      style={styles.line}
      onPress={() => Linking.openURL(song.linkUrl).catch(() => {})}
      hitSlop={6}
      accessibilityRole="link"
      accessibilityLabel={`Song: ${song.title} by ${song.artist}`}
      accessibilityHint="Opens the full song on Apple Music">
      <Ionicons name="musical-notes" size={12} color={onDark ? colors.white : colors.text} />
      <Text style={[styles.words, onDark && styles.wordsOnDark]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        <Text style={[styles.title, onDark && styles.titleOnDark]}>{song.title}</Text> · {song.artist}
      </Text>
    </Pressable>
  );
}

type Player = { loop: boolean; pause: () => void; play: () => void; replace: (source: { uri: string }) => void };

// Only drawn when the app has sound (Audio exists – see FeedCard).
export function SongSound({ url, active }: { url: string; active: boolean }) {
  const player = Audio!.useAudioPlayer(null) as Player;
  const soundOn = useFeedSound();
  // Not while another screen is open on top of Home (a profile, the comments, the opened post).
  const focused = useIsFocused();
  const loaded = useRef<string | null>(null);

  useEffect(() => {
    if (!active || !focused || !soundOn) return;
    playSong(player, loaded, url, feedSoundIsLoud());
    return () => {
      // The post scrolled away, you left Home, or you turned the sound off: the song stops.
      try {
        player.pause();
      } catch {
        // the player is already gone with the screen
      }
    };
  }, [active, focused, soundOn, url, player]);

  return (
    <Bouncy
      style={styles.sound}
      pressScale={0.85}
      hitSlop={8}
      onPress={() => setFeedSound(!soundOn)}
      accessibilityRole="button"
      accessibilityLabel={soundOn ? 'Turn the song off' : 'Turn the song on'}>
      <Ionicons name={soundOn ? 'volume-high' : 'volume-mute'} size={18} color={colors.white} />
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  words: {
    ...font.small,
    fontSize: 12,
    flexShrink: 1,
  },
  title: {
    color: colors.text,
    fontWeight: '700',
  },
  wordsOnDark: {
    color: 'rgba(255,255,255,0.75)',
  },
  titleOnDark: {
    color: colors.white,
  },
  sound: {
    position: 'absolute',
    right: space.md,
    bottom: space.md,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
