import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { useOverlays } from '@/components/Overlays';
import { onlyThisPlays } from '@/components/SongCard';
import { MAX_SOUND_SECONDS, soundUrl } from '@/lib/sounds';
import { Audio, formatDuration } from '@/lib/voice';
import { colors, font, radius, space } from '@/theme';

// 🔊 The small "play sound" button – the same one on a profile, on a post and while you make a post.
// It never plays by itself: tap to play, tap again to pause. Only one sound plays at a time, it stops after
// 30 seconds, and it stops when `active` turns false (the post scrolled away, you left the screen).
// `onDark`: on the opened post's black top bar.
// `big`: as tall as the small buttons (38), for when it sits in a row next to one – your profile's sound
// next to Remove. `fill` also lets it take the rest of that row, with the words in the middle.
// Nothing is drawn on an app build without sound.
type Props = { path: string; label?: string; onDark?: boolean; active?: boolean; big?: boolean; fill?: boolean };

export function SoundButton(props: Props) {
  return Audio ? <Inner {...props} /> : null;
}

function Inner({ path, label = 'Sound', onDark = false, active = true, big = false, fill = false }: Props) {
  const { showToast } = useOverlays();
  const player = Audio!.useAudioPlayer(null);
  const status = Audio!.useAudioPlayerStatus(player);
  // The file this player has loaded (a link is only asked for on the first tap).
  const loaded = useRef<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const most = status.duration > 0 ? Math.min(status.duration, MAX_SOUND_SECONDS) : MAX_SOUND_SECONDS;
  const atEnd = status.didJustFinish || status.currentTime >= most - 0.05;

  // It stops by itself after 30 seconds.
  useEffect(() => {
    if (status.playing && status.currentTime >= MAX_SOUND_SECONDS) {
      player.pause();
      player.seekTo(0);
    }
  }, [status.playing, status.currentTime, player]);

  // The post scrolled away or the screen lost focus: quiet.
  useEffect(() => {
    if (active) return;
    try {
      player.pause();
    } catch {
      // the player is already gone with the screen
    }
  }, [active, player]);

  async function toggle() {
    if (fetching) return;
    if (status.playing) {
      player.pause();
      return;
    }
    if (loaded.current !== path) {
      setFetching(true);
      const url = await soundUrl(path).catch(() => null);
      setFetching(false);
      if (!url) {
        showToast("This sound can't be played right now.");
        return;
      }
      player.replace({ uri: url });
      loaded.current = path;
    } else if (atEnd) {
      player.seekTo(0);
    }
    onlyThisPlays(player);
    Audio!.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    player.play();
  }

  const ink = onDark ? colors.white : colors.text;
  return (
    <Bouncy
      style={[styles.pill, big && styles.big, fill && styles.fill, onDark ? styles.pillOnDark : null]}
      pressScale={0.92}
      onPress={toggle}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={status.playing ? 'Pause the sound' : `Play ${label === 'Sound' ? 'the sound' : label}`}>
      {fetching ? (
        <ActivityIndicator size="small" color={ink} style={[styles.spinner, big && styles.bigSpinner]} />
      ) : (
        <Ionicons name={status.playing ? 'pause' : 'play'} size={big ? 16 : 12} color={ink} />
      )}
      <Text style={[styles.words, big && styles.bigWords, { color: ink }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {status.playing ? formatDuration(Math.max(0, most - status.currentTime) * 1000) : label}
      </Text>
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    height: 26,
    paddingHorizontal: space.sm,
    borderRadius: 13,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    maxWidth: 220,
  },
  // The same height, roundness and text size as a small Button, so the two line up in one row.
  big: {
    height: 38,
    borderRadius: radius.pill,
    paddingHorizontal: space.lg,
    gap: space.sm,
  },
  fill: {
    flex: 1,
    alignSelf: 'auto',
    maxWidth: undefined,
    justifyContent: 'center',
  },
  pillOnDark: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderColor: 'rgba(255,255,255,0.3)',
  },
  spinner: {
    transform: [{ scale: 0.6 }],
    width: 12,
    height: 12,
  },
  bigSpinner: {
    transform: [{ scale: 0.8 }],
    width: 16,
    height: 16,
  },
  words: {
    ...font.small,
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  bigWords: {
    fontSize: 14,
  },
});
