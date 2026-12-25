import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState, type ReactNode } from 'react';
import { Image, PanResponder, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { PlusPill } from '@/components/PlusBadge';
import {
  EXPOSURE_MAX,
  EXPOSURE_MIN,
  EXPOSURE_STEP,
  exposureLabel,
  FILM_LOOKS,
  dateStampOn,
  filmLook,
  SHAPES,
  shapeLabel,
  snapExposure,
  nudgeWhiteBalance,
  WB_PRESETS,
  WB_STEP,
  whiteBalanceWords,
  type FilmSettings,
  type LensId,
  type LensInfo,
  type TimerSeconds,
  type WbPreset,
} from '@/lib/filmCameras';

import { CAMERA_ICONS } from './filmPictures';

export type FlashSetting = 'off' | 'on' | 'auto';
// With the phone's text made bigger, the words here grow only this much: the buttons have fixed sizes.
const BIG_TEXT_LIMIT = 1.2;
// The round buttons: smaller on a narrow phone, so all seven fit across (no hidden "⋯" at the edge).
const NARROW_PHONE = 340;
type Panel = 'shape' | 'exposure' | 'lens' | 'colour' | 'flash' | 'timer' | 'more';

// 🎞️ The film camera controls above the shutter (plain photo mode only):
// - a row of round buttons: Shape · Exposure (±) · Lens (mm) · Colour (thermometer) · Flash · Timer · ⋯
// - under it, the row of film cameras (a little drawn camera and its name; the picked one has a white outline,
//   the Peekaboo+ ones a small ⭐ Plus pill while you don't have Peekaboo+).
// Tapping a round button opens its own small panel in the place of the camera row; tapping it again (it shows ⌄
// then) closes it. Everything here is free except the Peekaboo+ cameras – the camera page decides what happens when
// you pick one (`onPickLook`).
export function FilmBar({
  settings,
  onSettings,
  onPickLook,
  plusLocked,
  lenses,
  lens,
  lensText,
  onLens,
  flash,
  flashModes,
  onFlash,
  timer,
  onTimer,
  onReset,
}: {
  settings: FilmSettings;
  onSettings: (next: FilmSettings) => void;
  onPickLook: (id: string) => void;
  // Show the ⭐ on the Peekaboo+ cameras (you don't have Peekaboo+, or we're not sure yet).
  plusLocked: boolean;
  lenses: LensInfo[];
  // The lens button that's on (null after a pinch moved the zoom).
  lens: LensId | null;
  // What the lens button says ("35mm"); null after a pinch where the zoom can't be worked out.
  lensText: string | null;
  onLens: (id: LensId) => void;
  flash: FlashSetting;
  // Auto is only for the back camera (the selfie camera's flash is the screen: on or off).
  flashModes: FlashSetting[];
  onFlash: (next: FlashSetting) => void;
  timer: TimerSeconds;
  onTimer: (next: TimerSeconds) => void;
  onReset: () => void;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const toggle = (next: Panel) => {
    Haptics.selectionAsync();
    setPanel((now) => (now === next ? null : next));
  };
  const change = (patch: Partial<FilmSettings>) => onSettings({ ...settings, ...patch });
  const narrow = useWindowDimensions().width < NARROW_PHONE;

  const bubble = (key: Panel, label: string, content: ReactNode) => (
    <Pressable
      key={key}
      onPress={() => toggle(key)}
      style={[styles.bubble, narrow && styles.bubbleNarrow, panel === key && styles.bubbleOpen]}
      accessibilityRole="button"
      accessibilityLabel={panel === key ? `Close ${label}` : label}
      accessibilityState={{ expanded: panel === key }}>
      {panel === key ? <Ionicons name="chevron-down" size={20} color="#FFFFFF" /> : content}
    </Pressable>
  );
  const wbOn = settings.wb.preset !== 'auto';

  return (
    <View style={styles.wrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.bubbles, narrow && styles.bubblesNarrow]}>
        {bubble(
          'shape',
          'Shape',
          <Text style={styles.bubbleText} maxFontSizeMultiplier={BIG_TEXT_LIMIT} numberOfLines={1} adjustsFontSizeToFit>
            {shapeLabel(settings.shape)}
          </Text>,
        )}
        {bubble(
          'exposure',
          'Exposure',
          settings.exposure === 0 ? (
            <Text style={styles.bubbleSign} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              ±
            </Text>
          ) : (
            <Text style={styles.bubbleSmall} maxFontSizeMultiplier={BIG_TEXT_LIMIT} numberOfLines={1} adjustsFontSizeToFit>
              {exposureLabel(settings.exposure)}
            </Text>
          ),
        )}
        {bubble(
          'lens',
          'Lens',
          lensText ? (
            <Text style={styles.bubbleText} maxFontSizeMultiplier={BIG_TEXT_LIMIT} numberOfLines={1} adjustsFontSizeToFit>
              {lensText.replace('mm', '')}
              <Text style={styles.mm}>mm</Text>
            </Text>
          ) : (
            // Zoomed with a pinch where we can't tell how far: a magnifier instead of a number.
            <Ionicons name="search-outline" size={18} color="#FFFFFF" />
          ),
        )}
        {bubble(
          'colour',
          'Colour',
          // A colour shift is on: a small white dot under the thermometer (white, like everything picked here).
          <View style={styles.center}>
            <Ionicons name="thermometer-outline" size={20} color="#FFFFFF" />
            {wbOn ? <View style={styles.onDot} testID="colour-on" /> : null}
          </View>,
        )}
        {bubble(
          'flash',
          'Flash',
          <View style={styles.row}>
            <Ionicons name={flash === 'off' ? 'flash-off-outline' : 'flash-outline'} size={18} color={flash === 'on' ? '#FFE14D' : '#FFFFFF'} />
            {flash === 'auto' ? (
              <Text style={styles.tiny} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                A
              </Text>
            ) : null}
          </View>,
        )}
        {bubble(
          'timer',
          'Timer',
          timer === 0 ? (
            <Ionicons name="timer-outline" size={20} color="#FFFFFF" />
          ) : (
            <Text style={styles.bubbleText} maxFontSizeMultiplier={BIG_TEXT_LIMIT} numberOfLines={1} adjustsFontSizeToFit>
              {timer}s
            </Text>
          ),
        )}
        {bubble('more', 'More camera settings', <Ionicons name="ellipsis-horizontal" size={20} color="#FFFFFF" />)}
      </ScrollView>

      <View style={styles.panelArea}>
        {panel === null ? (
          <LooksRow picked={settings.look} plusLocked={plusLocked} onPick={onPickLook} />
        ) : panel === 'shape' ? (
          <Choices
            label="Shape"
            items={SHAPES.map((shape) => ({ key: shape, text: shapeLabel(shape) }))}
            picked={settings.shape}
            onPick={(shape) => change({ shape: shape as FilmSettings['shape'] })}
          />
        ) : panel === 'exposure' ? (
          <ExposureRuler value={settings.exposure} onChange={(exposure) => change({ exposure })} />
        ) : panel === 'lens' ? (
          <Choices
            label="Lens"
            items={lenses.map((info) => ({ key: info.id, text: `${info.mm}mm`, small: info.label }))}
            picked={lens ?? ''}
            onPick={(id) => onLens(id as LensId)}
          />
        ) : panel === 'colour' ? (
          <ColourPad settings={settings} onChange={(wb) => change({ wb })} />
        ) : panel === 'flash' ? (
          <Choices
            label="Flash"
            items={flashModes.map((mode) => ({ key: mode, text: mode === 'off' ? 'Off' : mode === 'on' ? 'On' : 'Auto' }))}
            picked={flash}
            onPick={(mode) => onFlash(mode as FlashSetting)}
          />
        ) : panel === 'timer' ? (
          <Choices
            label="Timer"
            items={[
              { key: '0', text: 'Off' },
              { key: '3', text: '3s' },
              { key: '10', text: '10s' },
            ]}
            picked={String(timer)}
            onPick={(seconds) => onTimer(Number(seconds) as TimerSeconds)}
          />
        ) : (
          <Choices
            label="More"
            items={[
              { key: 'grain', text: `Grain ${settings.grain ? 'on' : 'off'}`, on: settings.grain },
              { key: 'date', text: `Date ${dateStampOn(settings) ? 'on' : 'off'}`, on: dateStampOn(settings) },
              { key: 'reset', text: 'Reset all' },
            ]}
            picked=""
            onPick={(key) => {
              if (key === 'grain') change({ grain: !settings.grain });
              else if (key === 'date') change({ date: !dateStampOn(settings) });
              else {
                onReset();
                setPanel(null);
              }
            }}
          />
        )}
      </View>
    </View>
  );
}

// The sideways row of film cameras.
function LooksRow({ picked, plusLocked, onPick }: { picked: string; plusLocked: boolean; onPick: (id: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.looks}>
      {FILM_LOOKS.map((entry) => {
        const on = entry.id === filmLook(picked).id;
        return (
          <Pressable
            key={entry.id}
            onPress={() => {
              Haptics.selectionAsync();
              onPick(entry.id);
            }}
            style={[styles.look, on && styles.lookOn]}
            accessibilityRole="button"
            accessibilityLabel={`${entry.name} camera${entry.plus ? ', Peekaboo+' : ''}`}
            accessibilityState={{ selected: on }}>
            <Image source={CAMERA_ICONS[entry.icon]} style={styles.icon} resizeMode="contain" />
            {entry.plus && plusLocked ? (
              <View style={styles.star} pointerEvents="none">
                <PlusPill size="tiny" />
              </View>
            ) : null}
            <Text style={[styles.lookName, on && styles.lookNameOn]} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {entry.name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// A row of pill buttons, one of them picked.
function Choices({ label, items, picked, onPick }: {
  label: string;
  items: { key: string; text: string; small?: string; on?: boolean }[];
  picked: string;
  onPick: (key: string) => void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.choices}>
      {items.map((item) => {
        const on = item.key === picked || item.on === true;
        return (
          <Pressable
            key={item.key}
            onPress={() => {
              Haptics.selectionAsync();
              onPick(item.key);
            }}
            style={[styles.choice, on && styles.choiceOn]}
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${item.text}${item.small ? ` ${item.small}` : ''}`}
            accessibilityState={{ selected: on }}>
            <Text style={[styles.choiceText, on && styles.choiceTextOn]} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {item.text}
            </Text>
            {item.small ? (
              <Text style={[styles.choiceSmall, on && styles.choiceTextOn]} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                {item.small}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const STEPS = Math.round((EXPOSURE_MAX - EXPOSURE_MIN) / EXPOSURE_STEP);

// Exposure: a ruler from -2 to +2 in steps of 1/3. Drag along it (or tap a spot); the bubble above says the value,
// and a tap on the bubble puts it back to 0.
function ExposureRuler({ value, onChange }: { value: number; onChange: (next: number) => void }) {
  // The drag is set up once (PadDrag below); it is told the newest value and onChange after every draw.
  const [drag] = useState(
    () =>
      new PadDrag<number>((x, _y, width, _height, self) => {
        const next = snapExposure(EXPOSURE_MIN + (Math.min(width, Math.max(0, x)) / width) * (EXPOSURE_MAX - EXPOSURE_MIN));
        // Only a new step makes a click and a change.
        if (!self.isNew(next)) return;
        Haptics.selectionAsync();
        self.send(next);
      }),
  );
  useEffect(() => {
    drag.update(onChange, value);
  });
  const ticks = Array.from({ length: STEPS + 1 }, (_, index) => index);
  const at = (snapExposure(value) - EXPOSURE_MIN) / (EXPOSURE_MAX - EXPOSURE_MIN);
  return (
    <View style={styles.ruler}>
      <Pressable
        onPress={() => onChange(0)}
        style={styles.valueBubble}
        accessibilityRole="button"
        accessibilityLabel={`Exposure ${exposureLabel(value)}. Tap to set it back to 0`}>
        <Text style={styles.valueText} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {exposureLabel(value)}
        </Text>
      </Pressable>
      <View
        style={styles.track}
        onLayout={(event) => drag.setSize(event.nativeEvent.layout.width, event.nativeEvent.layout.height)}
        accessibilityRole="adjustable"
        accessibilityLabel="Exposure"
        accessibilityValue={{ text: exposureLabel(value) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) =>
          onChange(snapExposure(value + (event.nativeEvent.actionName === 'increment' ? EXPOSURE_STEP : -EXPOSURE_STEP)))
        }
        {...drag.responder.panHandlers}>
        <View style={styles.ticks} pointerEvents="none">
          {ticks.map((index) => (
            <View key={index} style={[styles.tick, index % 3 === 0 && styles.tickBig]} />
          ))}
        </View>
        <View style={[styles.marker, { left: `${at * 100}%` }]} pointerEvents="none" />
      </View>
      <View style={styles.rulerEnds} pointerEvents="none">
        <Text style={styles.rulerEnd} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          -2
        </Text>
        <Text style={styles.rulerEnd} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          0
        </Text>
        <Text style={styles.rulerEnd} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          +2
        </Text>
      </View>
    </View>
  );
}

// The colour pad's screen reader actions: how far each one moves the dot (warmer / cooler, pinker / greener).
const PAD_STEPS: Record<string, [number, number]> = {
  increment: [WB_STEP, 0],
  decrement: [-WB_STEP, 0],
  pinker: [0, WB_STEP],
  greener: [0, -WB_STEP],
};

const WB_ICONS: Record<Exclude<WbPreset, 'custom'>, keyof typeof Ionicons.glyphMap> = {
  auto: 'sync-outline',
  daylight: 'sunny-outline',
  cloudy: 'cloud-outline',
  tungsten: 'bulb-outline',
};

// Colour (white balance): a small pad – left cooler, right warmer, up pinker, down greener – with a dot you drag,
// and the quick buttons Auto · Daylight · Cloudy · Indoor light. It is a colour shift laid over the photo
// (expo-camera can't change the camera's own white balance).
function ColourPad({ settings, onChange }: { settings: FilmSettings; onChange: (wb: FilmSettings['wb']) => void }) {
  // The drag is set up once (PadDrag below); it is told the newest onChange after every draw.
  const [drag] = useState(
    () =>
      new PadDrag<FilmSettings['wb']>((x, y, width, height, self) => {
        const round = (n: number) => Math.round(n * 20) / 20;
        self.send({
          preset: 'custom',
          x: round(Math.min(1, Math.max(-1, (x / width) * 2 - 1))),
          y: round(Math.min(1, Math.max(-1, 1 - (y / height) * 2))),
        });
      }),
  );
  useEffect(() => {
    drag.update(onChange, null);
  });
  const { wb } = settings;
  const presetName = wb.preset === 'custom' ? 'Custom' : (WB_PRESETS.find((entry) => entry.id === wb.preset)?.label ?? 'Auto');
  return (
    <View style={styles.colour}>
      <View style={styles.padColumn}>
        <Text style={styles.padLabel} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {presetName}
        </Text>
        <View
          style={styles.pad}
          onLayout={(event) => drag.setSize(event.nativeEvent.layout.width, event.nativeEvent.layout.height)}
          // Screen readers: swipe up / down for warmer / cooler, and the actions menu for pinker / greener.
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Colour pad"
          accessibilityHint="Swipe up for warmer, down for cooler. More actions: pinker, greener."
          accessibilityValue={{ text: whiteBalanceWords(wb) }}
          accessibilityActions={[
            { name: 'increment', label: 'Warmer' },
            { name: 'decrement', label: 'Cooler' },
            { name: 'pinker', label: 'Pinker' },
            { name: 'greener', label: 'Greener' },
          ]}
          onAccessibilityAction={(event) => {
            const step = PAD_STEPS[event.nativeEvent.actionName];
            if (step) onChange(nudgeWhiteBalance(wb, step[0], step[1]));
          }}
          {...drag.responder.panHandlers}>
          <LinearGradient colors={['#6FA8FF', '#F2F2F2', '#FFAE5C']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <LinearGradient
            colors={['rgba(255,110,200,0.55)', 'rgba(255,255,255,0)', 'rgba(110,230,130,0.55)']}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <View style={styles.padCrossH} pointerEvents="none" />
          <View style={styles.padCrossV} pointerEvents="none" />
          <View style={[styles.padDot, { left: `${((wb.x + 1) / 2) * 100}%`, top: `${((1 - wb.y) / 2) * 100}%` }]} pointerEvents="none" />
        </View>
      </View>
      {WB_PRESETS.map((entry) => {
        const on = wb.preset === entry.id;
        return (
          <Pressable
            key={entry.id}
            onPress={() => {
              Haptics.selectionAsync();
              onChange({ preset: entry.id, x: entry.x, y: entry.y });
            }}
            style={[styles.wbButton, on && styles.wbButtonOn]}
            accessibilityRole="button"
            accessibilityLabel={`Colour: ${entry.label}`}
            accessibilityState={{ selected: on }}>
            <Ionicons name={WB_ICONS[entry.id]} size={18} color={on ? '#000000' : '#FFFFFF'} />
          </Pressable>
        );
      })}
    </View>
  );
}

// A finger dragging on the exposure ruler or the colour pad: where it is (from the top-left of the box), measured
// from where it first touched plus how far it moved (the touched spot's own position isn't reliable once moving).
// Set up once per control; the control tells it its size and its newest onChange.
class PadDrag<T> {
  width = 0;
  height = 0;
  startX = 0;
  startY = 0;
  private last: T | null = null;
  private onChange: ((next: T) => void) | null = null;
  readonly responder;

  constructor(onMove: (x: number, y: number, width: number, height: number, self: PadDrag<T>) => void) {
    const move = (x: number, y: number) => {
      if (this.width > 0 && this.height > 0) onMove(x, y, this.width, this.height, this);
    };
    this.responder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (event) => {
        this.startX = event.nativeEvent.locationX;
        this.startY = event.nativeEvent.locationY;
        move(this.startX, this.startY);
      },
      onPanResponderMove: (_event, gesture) => move(this.startX + gesture.dx, this.startY + gesture.dy),
    });
  }

  setSize(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  update(onChange: (next: T) => void, value: T | null) {
    this.onChange = onChange;
    if (value !== null) this.last = value;
  }

  // True (and remembered) when `next` is different from the value last sent or shown.
  isNew(next: T): boolean {
    if (next === this.last) return false;
    this.last = next;
    return true;
  }

  send(next: T) {
    this.onChange?.(next);
  }
}

const DARK = 'rgba(40,40,40,0.82)';

const styles = StyleSheet.create({
  wrap: {
    gap: 10,
  },
  bubbles: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: 6,
  },
  // 7 × 36 + 6 × 4 = 276: fits the 288 points a 320-wide phone has between the screen's side margins.
  bubblesNarrow: {
    gap: 4,
  },
  bubble: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: DARK,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  bubbleNarrow: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  center: {
    alignItems: 'center',
  },
  onDot: {
    position: 'absolute',
    bottom: -6,
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
  bubbleOpen: {
    backgroundColor: 'transparent',
  },
  bubbleText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  bubbleSign: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '600',
  },
  bubbleSmall: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  mm: {
    fontSize: 9,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tiny: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  panelArea: {
    minHeight: 76,
    justifyContent: 'center',
  },
  looks: {
    gap: 4,
    paddingHorizontal: 4,
  },
  look: {
    width: 70,
    alignItems: 'center',
    paddingVertical: 4,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  lookOn: {
    borderColor: '#FFFFFF',
  },
  icon: {
    width: 46,
    height: 40,
  },
  star: {
    position: 'absolute',
    top: 0,
    right: 2,
  },
  lookName: {
    marginTop: 3,
    color: 'rgba(255,255,255,0.8)',
    fontSize: 11,
    fontWeight: '600',
  },
  lookNameOn: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  choices: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
  },
  choice: {
    minWidth: 52,
    minHeight: 44,
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 22,
    backgroundColor: DARK,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceOn: {
    backgroundColor: '#FFFFFF',
  },
  choiceText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  choiceSmall: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 10,
    fontWeight: '600',
  },
  choiceTextOn: {
    color: '#000000',
  },
  ruler: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
  },
  valueBubble: {
    minWidth: 40,
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 12,
    backgroundColor: DARK,
    alignItems: 'center',
    justifyContent: 'center',
  },
  valueText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  track: {
    alignSelf: 'stretch',
    height: 28,
    justifyContent: 'center',
  },
  ticks: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tick: {
    width: 1.5,
    height: 10,
    backgroundColor: 'rgba(255,255,255,0.55)',
  },
  tickBig: {
    height: 18,
    backgroundColor: '#FFFFFF',
  },
  marker: {
    position: 'absolute',
    width: 3,
    height: 26,
    marginLeft: -1.5,
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
  },
  rulerEnds: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  rulerEnd: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 10,
    fontWeight: '600',
  },
  colour: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 4,
  },
  padColumn: {
    flex: 1,
    maxWidth: 170,
    alignItems: 'center',
    gap: 3,
  },
  padLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  pad: {
    alignSelf: 'stretch',
    height: 52,
    borderRadius: 12,
    overflow: 'hidden',
  },
  padCrossH: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    height: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  padCrossV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '50%',
    width: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  padDot: {
    position: 'absolute',
    width: 14,
    height: 14,
    marginLeft: -7,
    marginTop: -7,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  wbButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: DARK,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wbButtonOn: {
    backgroundColor: '#FFFFFF',
  },
});
