import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { handOf, isDark, stampOf, type Cover, type JournalLook, coverOf } from '@/lib/journalLooks';
import { J, shade, shine } from './paper';
import { COVER_TEXTURE } from './textures';

// What a cover is made of: its colour, its feel (leather grain, cloth weave, marble blotches, computer squares)
// and a soft light across it. Used for the front, the back and the edge you see around the open pages.
export function Skin({ cover, style, children }: { cover: Cover; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[styles.skin, { backgroundColor: cover.colour }, style]}>
      <Image source={COVER_TEXTURE[cover.feel]} resizeMode="repeat" style={styles.fill} />
      <LinearGradient
        colors={[shine(0.2), shine(0), shade(0.27)]}
        locations={[0, 0.45, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.6 }}
        style={styles.fill}
        pointerEvents="none"
      />
      {children}
    </View>
  );
}

// The two Peekaboo eyes pressed into the cover: a light edge just under a darker one, so they look sunk in.
function PressedEyes({ cover, em }: { cover: Cover; em: number }) {
  const u = (7.6 * em) / 160;
  const dark = isDark(cover.colour);
  const pass = (colour: string, opacity: number, down: number) => (
    <View style={[styles.fill, { opacity, top: down * u }]}>
      {[7.5, 83.5].map((left) => (
        <View key={left} style={{ position: 'absolute', left: left * u, top: 5.5 * u, width: 69 * u, height: 69 * u, borderRadius: 35 * u, borderWidth: 5 * u, borderColor: colour }} />
      ))}
      {[36, 112].map((left) => (
        <View key={left} style={{ position: 'absolute', left: left * u, top: 33 * u, width: 28 * u, height: 28 * u, borderRadius: 14 * u, backgroundColor: colour }} />
      ))}
    </View>
  );
  return (
    <View style={{ width: 160 * u, height: 84 * u }}>
      {pass('#ffffff', 0.28, 2)}
      {pass(dark ? '#000000' : '#2a2418', dark ? 0.55 : 0.7, 0)}
    </View>
  );
}

// The front of the closed book. `em` = the book's width / 24, so it draws the same at any size.
// `bare`: no name (for the tiny book on a profile and the round cover dots).
export function CoverFront({ look, width, height, em, bare = false }: { look: JournalLook; width: number; height: number; em: number; bare?: boolean }) {
  const cover = coverOf(look.cover);
  const hand = handOf(look.hand);
  const name = { fontFamily: hand.family, fontSize: 1.75 * em * hand.size, lineHeight: 1.75 * em * hand.size * 1.15, textAlign: 'center' as const };
  return (
    <Skin
      cover={cover}
      style={{ width, height, borderTopLeftRadius: 0.5 * em, borderBottomLeftRadius: 0.5 * em, borderTopRightRadius: 1.7 * em, borderBottomRightRadius: 1.7 * em }}>
      {/* The back of the book (the spine side) is a little darker. */}
      <LinearGradient
        colors={[shade(0.33), shade(0.07), shade(0.4), shine(0.13)]}
        locations={[0, 0.7, 0.92, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 1.7 * em }}
      />
      {cover.feel === 'leather' ? (
        <View
          style={{ position: 'absolute', top: 0.7 * em, right: 0.7 * em, bottom: 0.7 * em, left: 2.4 * em, borderWidth: Math.max(1, 0.1 * em), borderStyle: 'dashed', borderColor: shine(0.33), borderRadius: 0.9 * em }}
        />
      ) : null}
      {cover.front === 'eyes' ? (
        <View style={{ position: 'absolute', top: '17%', left: width / 2 - 0.58 * 7.6 * em }}>
          <PressedEyes cover={cover} em={em} />
        </View>
      ) : null}
      {bare ? null : cover.front === 'label' ? (
        <View style={{ position: 'absolute', top: '40%', left: 1.9 * em, right: 2.9 * em, padding: 0.09 * em, backgroundColor: J.label }}>
          <View style={{ borderWidth: Math.max(1, 0.09 * em), borderColor: J.labelInk, paddingVertical: 0.45 * em, paddingHorizontal: 0.3 * em }}>
            <Text style={[name, { color: J.labelInk }]} numberOfLines={2} allowFontScaling={false}>
              {look.title}
            </Text>
          </View>
        </View>
      ) : (
        <Text style={[name, { position: 'absolute', left: 1.4 * em, right: 2.5 * em, bottom: '15%', color: stampOf(cover) }]} numberOfLines={2} allowFontScaling={false}>
          {look.title}
        </Text>
      )}
      {/* The stretchy band that holds the book shut. */}
      <View style={{ position: 'absolute', top: 0, bottom: 0, right: 2.5 * em, width: 1.2 * em, backgroundColor: cover.ribbon }}>
        <LinearGradient colors={[shade(0.33), shine(0.2), shine(0.07), shade(0.4)]} locations={[0, 0.3, 0.65, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.fill} />
      </View>
    </Skin>
  );
}

// The end of the ribbon that hangs out of the book: a band that curves away and gets thin.
export function RibbonTail({ colour, em, flip = false }: { colour: string; em: number; flip?: boolean }) {
  return (
    <View style={{ width: 3.4 * em, height: 5.6 * em, transform: [{ scaleX: flip ? -1 : 1 }] }} pointerEvents="none">
      <View style={{ width: 3.4 * em, height: 5.6 * em, borderLeftWidth: 0.9 * em, borderColor: colour, borderBottomLeftRadius: 3.4 * em }} />
      <View style={{ position: 'absolute', left: 0, top: 0, width: 3.4 * em, height: 5.6 * em, borderLeftWidth: 0.32 * em, borderColor: shade(0.14), borderBottomLeftRadius: 3.4 * em }} />
    </View>
  );
}

const styles = StyleSheet.create({
  skin: { overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
});
