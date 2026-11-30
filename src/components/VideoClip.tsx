import { useEvent, useEventListener } from 'expo';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { TrackedEyes } from '@/components/TrackedEyes';
import { readTrack, type EyeTrack } from '@/lib/eyeTrack';
import { keepVideo, keptVideo } from '@/lib/videoKeep';

export type VideoClipProps = {
  uri: string;
  // Still picture shown until the video is ready.
  posterUri?: string | null;
  // The text and stickers that were added, shown on top.
  overlayUri?: string | null;
  // Googly eyes that follow the faces (from the googly lens). Normally read from the sticker layer picture;
  // the editor passes it in directly (null = none).
  eyeTrack?: EyeTrack | null;
  contentFit?: 'cover' | 'contain';
  playing: boolean;
  muted?: boolean;
  loop?: boolean;
  // Called with the video's length in seconds once it's loaded, and when it reaches the end.
  onDuration?: (seconds: number) => void;
  onEnd?: () => void;
  style?: StyleProp<ViewStyle>;
  // The video's place in the store (its path) – for videos people watch more than once (posts, stories).
  // With it, once you've watched a bit of the video a copy is kept on the phone, so the next time costs no
  // download (lib/videoKeep.ts). Leave it out for view-once things (peeks, snaps) and for videos that are on the
  // phone already.
  keepAs?: string | null;
  // With `keepAs`, in a list (the Home feed): don't fetch the video until it is the one playing. Until then only
  // its still picture shows. (Before, every video near the screen started downloading, played or not.)
  // NOT for a screen that waits for the video to load before it starts playing it (stories): it would wait forever.
  fetchOnlyWhilePlaying?: boolean;
};

// A video you've watched for this long is worth keeping (scrolling past one doesn't fetch all of it).
export const KEEP_AFTER_MS = 2000;

// Plays a short video (with its text/sticker layer on top). Use VideoClip from VideoClipSafe instead of this file.
export function VideoClip({
  uri,
  posterUri,
  overlayUri,
  eyeTrack,
  contentFit = 'cover',
  playing,
  muted = false,
  loop = true,
  onDuration,
  onEnd,
  style,
  keepAs,
  fetchOnlyWhilePlaying = false,
}: VideoClipProps) {
  // The kept copy, if the phone has one. Looked up when the video starts or stops playing – never in the middle,
  // or it would jump back to the start.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const kept = useMemo(() => (keepAs ? keptVideo(keepAs) : null), [keepAs, playing]);
  // What the player opens: the kept copy if there is one, otherwise the store's link – or, in a list, nothing at
  // all until it plays (just the still picture shows, and nothing is downloaded).
  const source = kept ?? (keepAs && fetchOnlyWhilePlaying && !playing ? null : uri);
  const player = useVideoPlayer(source, (created) => {
    created.loop = loop;
    created.muted = muted;
  });
  const { status } = useEvent(player, 'statusChange', { status: player.status });

  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [player, playing]);
  // The video was only given to the player when it started playing (a list, or a kept copy swapped in): once it
  // has loaded, say "play" again, in case the first "play" came before there was anything to play.
  useEffect(() => {
    if (playing && status === 'readyToPlay') player.play();
  }, [player, playing, status]);

  useEffect(() => {
    setMuted(player, muted);
  }, [player, muted]);

  // Watched for a moment and not kept yet: keep a copy for next time (in the background; this play carries on
  // from the store).
  useEffect(() => {
    if (!keepAs || kept || !playing) return;
    const timer = setTimeout(() => void keepVideo(keepAs, uri), KEEP_AFTER_MS);
    return () => clearTimeout(timer);
  }, [keepAs, kept, playing, uri]);

  // Moving googly eyes hidden in the sticker layer picture (see lib/eyeTrack.ts).
  const [found, setFound] = useState<{ uri: string; track: EyeTrack | null } | null>(null);
  useEffect(() => {
    if (eyeTrack !== undefined || !overlayUri) return;
    let live = true;
    readTrack(overlayUri).then((track) => {
      if (live) setFound({ uri: overlayUri, track });
    });
    return () => {
      live = false;
    };
  }, [overlayUri, eyeTrack]);
  const track = eyeTrack !== undefined ? eyeTrack : found && found.uri === overlayUri ? found.track : null;
  const videoTime = useCallback(() => player.currentTime, [player]);

  useEventListener(player, 'sourceLoad', ({ duration }) => onDuration?.(duration));
  useEventListener(player, 'playToEnd', () => onEnd?.());

  return (
    <View style={[styles.box, style]}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit={contentFit} nativeControls={false} />
      {status !== 'readyToPlay' && posterUri ? (
        <Image source={{ uri: posterUri }} style={StyleSheet.absoluteFill} contentFit={contentFit} />
      ) : null}
      {overlayUri ? (
        <Image source={{ uri: overlayUri }} style={StyleSheet.absoluteFill} contentFit={contentFit} pointerEvents="none" />
      ) : null}
      {track ? <TrackedEyes track={track} time={videoTime} contentFit={contentFit} /> : null}
    </View>
  );
}

// The player is a native object that's meant to be changed after it's made (sound on/off).
function setMuted(player: VideoPlayer, muted: boolean) {
  player.muted = muted;
}

const styles = StyleSheet.create({
  box: {
    overflow: 'hidden',
    backgroundColor: '#000',
  },
});
