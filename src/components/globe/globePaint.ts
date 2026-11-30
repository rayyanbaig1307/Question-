import { PaintStyle, Skia, TileMode, type SkCanvas } from '@shopify/react-native-skia';

import { lineOnDisc, outlineOnDisc } from '@/lib/globeMath';

// ---------------------------------------------------------------------------
// The drawing of the 3D globe 🌍: space with stars, a soft pink-purple glow (Peekaboo's own colours), a blue ball,
// thin grid lines, green land and a little light and shade so it looks round. Our own drawing – no pictures.
//
// It runs on the drawing thread (GlobeView.tsx) and in the tests with Skia's web version
// (tests/unit/globe-paint.test.mjs), which also makes the preview picture. No words are drawn here (the drawing
// thread has no fonts): country names and friends' bubbles are normal views on top (GlobeView.tsx).
//
// Every Skia object made here is put in `trash`; the caller lets go of them right after the drawing.
// ---------------------------------------------------------------------------

export type Disposable = { dispose: () => void };

// The colours (the same in Light and Dark: it's space).
const SPACE = ['#2B1658', '#150B30', '#07050F'];
const OCEAN = ['#74CBFF', '#2F88EA', '#153E9C'];
const LAND = '#5CCB7C';
const COAST = '#2F9A5C';

// Space and its stars. `turn`: how far the ball is turned (degrees) – the stars slide sideways with it, the bigger
// ("nearer") ones twice as fast. After a full turn every star is back where it was.
export function paintSpace(
  canvas: SkCanvas,
  width: number,
  height: number,
  cx: number,
  cy: number,
  starList: { x: number; y: number; size: number }[],
  turn: number,
  trash: Disposable[],
) {
  'worklet';
  const sky = Skia.Paint();
  trash.push(sky);
  const dark = Skia.Shader.MakeRadialGradient(
    { x: cx, y: cy },
    Math.max(width, height) * 0.85,
    [Skia.Color(SPACE[0]), Skia.Color(SPACE[1]), Skia.Color(SPACE[2])],
    [0, 0.55, 1],
    TileMode.Clamp,
  );
  trash.push(dark);
  sky.setShader(dark);
  canvas.drawRect(Skia.XYWHRect(0, 0, width, height), sky);

  const star = Skia.Paint();
  trash.push(star);
  star.setAntiAlias(true);
  star.setColor(Skia.Color('#FFFFFF'));
  for (let i = 0; i < starList.length; i++) {
    const one = starList[i];
    const slid = one.x * width - (turn / 360) * width * (one.size > 1.2 ? 2 : 1);
    const x = ((slid % width) + width) % width;
    star.setAlphaf(0.3 + 0.55 * (((i * 37) % 10) / 10));
    canvas.drawCircle(x, one.y * height, one.size, star);
  }
}

// The ball: middle (cx, cy), `r` points big, with `lat0`/`lng0` facing you.
// `land` and `grid`: points on the ball (globeMath landOnBall / gridOnBall).
export function paintGlobe(
  canvas: SkCanvas,
  cx: number,
  cy: number,
  r: number,
  lat0: number,
  lng0: number,
  land: number[][],
  grid: number[][],
  trash: Disposable[],
) {
  'worklet';
  if (!(r > 1)) return;
  const RAD = Math.PI / 180;
  const sinTurn = Math.sin(lng0 * RAD);
  const cosTurn = Math.cos(lng0 * RAD);
  const sinTilt = Math.sin(lat0 * RAD);
  const cosTilt = Math.cos(lat0 * RAD);

  // 1. The glow round the ball: pink right at the edge, fading through purple to nothing.
  const glowSize = r * 1.3;
  const glow = Skia.Paint();
  trash.push(glow);
  glow.setAntiAlias(true);
  const glowShade = Skia.Shader.MakeRadialGradient(
    { x: cx, y: cy },
    glowSize,
    [Skia.Color('rgba(255,79,154,0)'), Skia.Color('rgba(255,79,154,0.6)'), Skia.Color('rgba(155,92,255,0.28)'), Skia.Color('rgba(155,92,255,0)')],
    [0.68, 0.77, 0.87, 1],
    TileMode.Clamp,
  );
  trash.push(glowShade);
  glow.setShader(glowShade);
  canvas.drawCircle(cx, cy, glowSize, glow);

  // 2. The sea: lighter where the light falls (top left), deeper away from it.
  const lightX = cx - r * 0.35;
  const lightY = cy - r * 0.42;
  const sea = Skia.Paint();
  trash.push(sea);
  sea.setAntiAlias(true);
  const seaShade = Skia.Shader.MakeRadialGradient(
    { x: lightX, y: lightY },
    r * 1.6,
    [Skia.Color(OCEAN[0]), Skia.Color(OCEAN[1]), Skia.Color(OCEAN[2])],
    [0, 0.5, 1],
    TileMode.Clamp,
  );
  trash.push(seaShade);
  sea.setShader(seaShade);
  canvas.drawCircle(cx, cy, r, sea);

  // Two lists used again for every outline (so a drawing doesn't make hundreds of new lists).
  const flat: number[] = [];
  const scratch: number[] = [];

  // 3. Thin grid lines (only the ones on the front).
  const lines = Skia.PathBuilder.Make();
  for (let g = 0; g < grid.length; g++) {
    lineOnDisc(grid[g], sinTurn, cosTurn, sinTilt, cosTilt, flat);
    let drawing = false;
    for (let i = 0; i + 2 < flat.length; i += 3) {
      if (flat[i + 2] === 1) {
        if (drawing) lines.lineTo(cx + flat[i] * r, cy - flat[i + 1] * r);
        else lines.moveTo(cx + flat[i] * r, cy - flat[i + 1] * r);
        drawing = true;
      } else {
        drawing = false;
      }
    }
  }
  const linesPath = lines.detach();
  trash.push(linesPath);
  const thin = Skia.Paint();
  trash.push(thin);
  thin.setAntiAlias(true);
  thin.setStyle(PaintStyle.Stroke);
  thin.setStrokeWidth(Math.max(0.5, r * 0.004));
  thin.setColor(Skia.Color('#FFFFFF'));
  thin.setAlphaf(0.13);
  canvas.drawPath(linesPath, thin);

  // 4. The land: every outline that is (partly) on the front, cut off neatly at the ball's edge.
  const shapes = Skia.PathBuilder.Make();
  for (let l = 0; l < land.length; l++) {
    outlineOnDisc(land[l], sinTurn, cosTurn, sinTilt, cosTilt, flat, scratch);
    if (flat.length < 6) continue;
    shapes.moveTo(cx + flat[0] * r, cy - flat[1] * r);
    for (let i = 2; i + 1 < flat.length; i += 2) shapes.lineTo(cx + flat[i] * r, cy - flat[i + 1] * r);
    shapes.close();
  }
  const landPath = shapes.detach();
  trash.push(landPath);
  // A darker line round the coast first, then the land over it (so pieces that touch show no seam).
  const coast = Skia.Paint();
  trash.push(coast);
  coast.setAntiAlias(true);
  coast.setStyle(PaintStyle.Stroke);
  coast.setStrokeWidth(Math.max(1, r * 0.012));
  coast.setColor(Skia.Color(COAST));
  canvas.drawPath(landPath, coast);
  const green = Skia.Paint();
  trash.push(green);
  green.setAntiAlias(true);
  green.setColor(Skia.Color(LAND));
  canvas.drawPath(landPath, green);

  // 5. Light and shade over everything, so it looks like a ball: a soft shine top left, darker towards the far edge.
  const round = Skia.Paint();
  trash.push(round);
  round.setAntiAlias(true);
  const roundShade = Skia.Shader.MakeRadialGradient(
    { x: lightX, y: lightY },
    r * 1.75,
    [Skia.Color('rgba(255,255,255,0.26)'), Skia.Color('rgba(255,255,255,0)'), Skia.Color('rgba(12,8,56,0)'), Skia.Color('rgba(12,8,56,0.6)')],
    [0, 0.34, 0.55, 1],
    TileMode.Clamp,
  );
  trash.push(roundShade);
  round.setShader(roundShade);
  canvas.drawCircle(cx, cy, r, round);

  // 6. A thin bright line round the edge.
  const edge = Skia.Paint();
  trash.push(edge);
  edge.setAntiAlias(true);
  edge.setStyle(PaintStyle.Stroke);
  edge.setStrokeWidth(Math.max(1, r * 0.006));
  edge.setColor(Skia.Color('#FFD6F0'));
  edge.setAlphaf(0.45);
  canvas.drawCircle(cx, cy, r, edge);
}
