#!/usr/bin/env python3
"""Draws the little camera pictures for the film cameras row on the home camera.

Run from the repo root:

    python3 -I scripts/make-camera-icons.py

Needs Pillow and numpy. No font and no picture files are needed: every camera
is drawn from plain shapes, so the pictures come out the same on every computer.

It writes one see-through PNG per look into assets/cameras/<id>.png, 216 x 216
(that is 72 points at 3x, so it stays sharp at 56 points on screen), and a
preview of all of them on black with their names into
docs/mockups/camera-icons-preview.png.

All the cameras are made-up, generic designs: no logos, no brand words, no copy
of a real product. They are drawn like shiny little product photos: a lamp at
the top left makes the top edges bright and the bottom edges dark, glass gets
white reflections, and metal gets soft streaks.

How it works: every picture is drawn 4x too big and then shrunk, so the edges
are smooth. Each shape is a "mask" (how much of each dot is inside the shape)
and is painted with a colour that can change across the shape.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "cameras"
PREVIEW = ROOT / "docs" / "mockups" / "camera-icons-preview.png"

SIZE = 216  # finished picture size in pixels
SS = 4  # draw 4x too big, then shrink
W = SIZE * SS

# Where every dot is, in finished-picture pixels (0 … 216). All drawing below uses these units.
YY, XX = np.mgrid[0:W, 0:W].astype(np.float32) / SS

RNG = np.random.default_rng(7)

# ---------------------------------------------------------------------------------------------------------
# Masks: how much of each dot is inside a shape (0 = outside, 1 = inside)
# ---------------------------------------------------------------------------------------------------------


def _draw(fn) -> np.ndarray:
    im = Image.new("L", (W, W), 0)
    fn(ImageDraw.Draw(im))
    return np.asarray(im, np.float32) / 255.0


def rrect(x0, y0, x1, y1, r) -> np.ndarray:
    r = max(0.0, min(r, (x1 - x0) / 2, (y1 - y0) / 2))
    return _draw(lambda d: d.rounded_rectangle([x0 * SS, y0 * SS, x1 * SS, y1 * SS], r * SS, fill=255))


def oval(cx, cy, rx, ry=None) -> np.ndarray:
    ry = rx if ry is None else ry
    return _draw(lambda d: d.ellipse([(cx - rx) * SS, (cy - ry) * SS, (cx + rx) * SS, (cy + ry) * SS], fill=255))


def poly(points) -> np.ndarray:
    return _draw(lambda d: d.polygon([(x * SS, y * SS) for x, y in points], fill=255))


def ring(cx, cy, r_out, r_in) -> np.ndarray:
    return cut(oval(cx, cy, r_out), oval(cx, cy, r_in))


def cut(a, b):
    """Shape a with shape b taken away."""
    return a * (1 - b)


def both(a, b):
    """Only where both shapes are."""
    return a * b


def join(*ms):
    out = ms[0]
    for m in ms[1:]:
        out = np.maximum(out, m)
    return out


def blur(m, radius) -> np.ndarray:
    im = Image.fromarray(np.clip(m * 255, 0, 255).astype(np.uint8))
    return np.asarray(im.filter(ImageFilter.GaussianBlur(radius * SS)), np.float32) / 255.0


def bbox(m):
    ys, xs = np.nonzero(m > 0.02)
    if len(xs) == 0:
        return 0, 0, 1, 1
    return xs.min() / SS, ys.min() / SS, (xs.max() + 1) / SS, (ys.max() + 1) / SS


# ---------------------------------------------------------------------------------------------------------
# Colours that change across a shape
# ---------------------------------------------------------------------------------------------------------


def col(c):
    return np.asarray(c, np.float32)


def fade(stops_, t):
    """A colour fade through several colours. stops_ = [(where 0–1, colour), …], t = 0–1 per dot."""
    t = np.clip(t, 0, 1)
    out = np.zeros(t.shape + (3,), np.float32)
    out[...] = col(stops_[0][1])
    for (p0, c0), (p1, c1) in zip(stops_, stops_[1:]):
        f = np.clip((t - p0) / max(p1 - p0, 1e-6), 0, 1)[..., None]
        inside = (t >= p0)[..., None]
        out = np.where(inside, col(c0) * (1 - f) + col(c1) * f, out)
    return out


def down(m, stops_):
    """A top-to-bottom colour fade over the height of shape m."""
    x0, y0, x1, y1 = bbox(m)
    return fade(stops_, (YY - y0) / max(y1 - y0, 1e-6))


def across(m, stops_):
    """A left-to-right colour fade over the width of shape m."""
    x0, y0, x1, y1 = bbox(m)
    return fade(stops_, (XX - x0) / max(x1 - x0, 1e-6))


def shade(c, f):
    """Make a colour (or colour picture) lighter (f > 1) or darker (f < 1)."""
    c = col(c)
    f = np.asarray(f, np.float32)
    if f.ndim == 2:
        f = f[..., None]
    lighter = c + (255 - c) * np.clip(f - 1, 0, 1)
    darker = c * np.clip(f, 0, 1)
    return np.where(f > 1, lighter, darker)


def angle(cx, cy):
    return np.arctan2(YY - cy, XX - cx)


LAMP = -3 * math.pi / 4  # the lamp is at the top left


def metal_sweep(cx, cy, strength=0.35, spokes=2):
    """Soft bright and dark streaks going round a centre, like turned metal."""
    a = angle(cx, cy)
    return 1 + strength * np.cos(spokes * (a - LAMP))


def bevel_light(m, width=2.5):
    """-1 … 1 per dot: how much an edge of the shape faces the lamp (top-left) or away from it."""
    b = blur(m, width)
    gy, gx = np.gradient(b)
    k = width * SS * 2.6
    return np.clip((gx * 0.55 + gy * 0.85) * k, -1, 1)


def grain(amount, size=0.6, seed=0):
    """Fine bumpy texture (like leather or plastic), around 1.0."""
    rng = np.random.default_rng(seed)
    n = rng.normal(0, 1, (W, W)).astype(np.float32)
    im = Image.fromarray(np.clip(n * 40 + 128, 0, 255).astype(np.uint8))
    n = (np.asarray(im.filter(ImageFilter.GaussianBlur(size * SS)), np.float32) - 128) / 40
    n /= max(n.std(), 1e-6)
    return 1 + n * amount


def brushed(amount, seed=1):
    """Thin side-to-side streaks, like brushed metal, around 1.0."""
    rng = np.random.default_rng(seed)
    row = rng.normal(0, 1, (W, 1)).astype(np.float32)
    row = np.repeat(row, W, axis=1)
    im = Image.fromarray(np.clip(row * 40 + 128, 0, 255).astype(np.uint8))
    n = (np.asarray(im.filter(ImageFilter.GaussianBlur(0.4 * SS)), np.float32) - 128) / 40
    n /= max(n.std(), 1e-6)
    return 1 + n * amount


# ---------------------------------------------------------------------------------------------------------
# The picture we paint on
# ---------------------------------------------------------------------------------------------------------


class Pic:
    def __init__(self):
        self.rgb = np.zeros((W, W, 3), np.float32)  # colour times how solid it is
        self.a = np.zeros((W, W), np.float32)  # how solid each dot is

    def put(self, m, c, alpha=1.0):
        m = np.clip(m * alpha, 0, 1)
        c = np.broadcast_to(col(c), (W, W, 3))
        self.rgb = self.rgb * (1 - m[..., None]) + c * m[..., None]
        self.a = self.a * (1 - m) + m

    def glow(self, m, c, alpha):
        """Paint only on top of what is already there (for reflections and shadows on a part)."""
        self.put(m * np.clip(self.a, 0, 1), c, alpha)

    def solid(self, m, base, top=1.14, bottom=0.72, edge=0.55, width=2.4, tex=None, gloss=0.0):
        """Paint a shiny 3D-looking part: lighter at the top, darker at the bottom, bright top-left edges,
        dark bottom-right edges, an optional texture and an optional glossy shine near the top."""
        x0, y0, x1, y1 = bbox(m)
        t = np.clip((YY - y0) / max(y1 - y0, 1e-6), 0, 1)
        f = top + (bottom - top) * t
        if tex is not None:
            f = f * tex
        c = shade(np.broadcast_to(col(base), (W, W, 3)) if np.ndim(base) == 1 else base, f)
        light = bevel_light(m, width) * edge
        c = shade(c, 1 + light)
        self.put(m, c)
        if gloss > 0:
            h = y1 - y0
            band = both(m, blur(rrect(x0 + 4, y0 + h * 0.06, x1 - 4, y0 + h * 0.38, h * 0.2), 2.5))
            self.put(band, (255, 255, 255), gloss)

    def shadow(self, cx, cy, rx, ry, alpha=0.55):
        """Soft shadow on the ground under the camera."""
        self.put(blur(oval(cx, cy, rx, ry), 5), (0, 0, 0), alpha)

    def image(self) -> Image.Image:
        a = np.clip(self.a, 0, 1)
        rgb = np.where(a[..., None] > 1e-4, self.rgb / np.maximum(a[..., None], 1e-4), 0)
        arr = np.dstack([np.clip(rgb, 0, 255), a * 255]).astype(np.uint8)
        return Image.fromarray(arr, "RGBA").resize((SIZE, SIZE), Image.LANCZOS)


# ---------------------------------------------------------------------------------------------------------
# Parts that many cameras share
# ---------------------------------------------------------------------------------------------------------


def lens(p: Pic, cx, cy, r, barrel=(38, 38, 42), front=(22, 22, 25), coat=(70, 60, 170), silver_ring=False,
         knurl=True, depth=1.0):
    """A camera lens seen from the front: barrel, ridged focus ring, black front ring and shiny glass."""
    a = angle(cx, cy)
    # Barrel – a soft shadow first so it seems to stick out of the body.
    p.glow(blur(oval(cx + 2.5 * depth, cy + 3.5 * depth, r * 1.02), 3), (0, 0, 0), 0.6)
    outer = oval(cx, cy, r)
    bc = shade(np.broadcast_to(col(barrel), (W, W, 3)), metal_sweep(cx, cy, 0.30))
    p.put(outer, shade(bc, 1 + bevel_light(outer, 2) * 0.6))
    # Ridged focus ring.
    if knurl:
        kr = ring(cx, cy, r * 0.93, r * 0.79)
        ridges = 0.82 + 0.3 * (np.cos(a * 64) > 0)
        kc = shade(np.broadcast_to(col(barrel), (W, W, 3)), metal_sweep(cx, cy, 0.25) * ridges)
        p.put(kr, kc)
        p.put(ring(cx, cy, r * 0.795, r * 0.775), (10, 10, 12), 0.8)
    # Silver front ring (for chrome lenses).
    if silver_ring:
        sr = ring(cx, cy, r * 0.79, r * 0.68)
        sc = shade(np.broadcast_to(col((205, 207, 212)), (W, W, 3)), metal_sweep(cx, cy, 0.35))
        p.put(sr, shade(sc, 1 + bevel_light(sr, 1.2) * 0.5))
        inner_r = r * 0.68
    else:
        inner_r = r * 0.77
    # Black front ring with small tick marks.
    fr = oval(cx, cy, inner_r)
    p.put(fr, shade(np.broadcast_to(col(front), (W, W, 3)), metal_sweep(cx, cy, 0.25)))
    ticks = both(ring(cx, cy, inner_r * 0.95, inner_r * 0.88), (np.cos(a * 36) > 0.93).astype(np.float32))
    p.put(ticks, (150, 150, 155), 0.55)
    # Glass.
    g_r = inner_r * 0.78
    glass = oval(cx, cy, g_r)
    d = np.sqrt((XX - cx) ** 2 + (YY - cy) ** 2) / g_r
    gc = fade([(0, (4, 4, 10)), (0.55, shade(coat, 0.25)), (0.85, shade(coat, 0.55)), (1, (12, 12, 16))], d)
    p.put(glass, gc)
    # Inner lens element ring.
    p.put(ring(cx, cy, g_r * 0.55, g_r * 0.5), shade(coat, 0.7), 0.45)
    p.put(ring(cx, cy, g_r * 0.99, g_r * 0.9), (0, 0, 0), 0.5)
    # Reflections: a big soft crescent top-left, a coloured arc bottom-right and a bright dot.
    cres = cut(oval(cx - g_r * 0.05, cy - g_r * 0.05, g_r * 0.86), oval(cx + g_r * 0.12, cy + g_r * 0.14, g_r * 0.86))
    cres = both(cres, (a < -0.6) & (a > -2.7)).astype(np.float32) * both(cres, 1)
    p.put(blur(both(cres, glass), 0.8), (255, 255, 255), 0.42)
    arc = cut(oval(cx + g_r * 0.05, cy + g_r * 0.05, g_r * 0.8), oval(cx - g_r * 0.1, cy - g_r * 0.1, g_r * 0.8))
    p.put(blur(both(arc, glass), 1.0), shade(coat, 1.5), 0.55)
    p.put(blur(oval(cx - g_r * 0.38, cy - g_r * 0.38, g_r * 0.13), 0.6), (255, 255, 255), 0.9)
    p.put(blur(oval(cx + g_r * 0.22, cy + g_r * 0.3, g_r * 0.07), 0.5), (255, 255, 255), 0.5)


def window(p: Pic, x0, y0, x1, y1, r=2.5, tint=(30, 40, 60), frame=(20, 20, 22)):
    """A small dark glass window (viewfinder) with a frame and a shine."""
    p.put(rrect(x0 - 1.4, y0 - 1.4, x1 + 1.4, y1 + 1.4, r + 1.2), frame)
    g = rrect(x0, y0, x1, y1, r)
    p.put(g, down(g, [(0, shade(tint, 1.35)), (0.5, shade(tint, 0.6)), (1, shade(tint, 0.35))]))
    sh = poly([(x0, y0), (x0 + (x1 - x0) * 0.55, y0), (x0 + (x1 - x0) * 0.25, y1), (x0, y1)])
    p.put(both(sh, g), (255, 255, 255), 0.22)
    p.put(both(rrect(x0, y0, x1, y0 + 1.2, 0.5), g), (255, 255, 255), 0.35)


def flash(p: Pic, x0, y0, x1, y1, r=2.0, frame=(200, 200, 204)):
    """A frosted flash window with fine ridges."""
    p.put(rrect(x0 - 1.4, y0 - 1.4, x1 + 1.4, y1 + 1.4, r + 1.2), frame)
    f = rrect(x0, y0, x1, y1, r)
    ridges = 0.92 + 0.1 * (np.cos((XX - x0) * 2.2) > 0)
    c = shade(down(f, [(0, (250, 250, 248)), (1, (195, 196, 200))]), ridges)
    p.put(f, c)
    p.put(both(rrect(x0, y0, x1, y0 + (y1 - y0) * 0.35, r), f), (255, 255, 255), 0.35)


def button(p: Pic, cx, cy, r, c=(200, 200, 205), shine=0.7):
    """A small round button seen from the front."""
    p.glow(blur(oval(cx + 0.8, cy + 1.2, r), 0.8), (0, 0, 0), 0.5)
    m = oval(cx, cy, r)
    p.put(m, shade(down(m, [(0, shade(c, 1.3)), (1, shade(c, 0.6))]), 1 + bevel_light(m, 0.8) * 0.4))
    p.put(oval(cx - r * 0.3, cy - r * 0.35, r * 0.35), (255, 255, 255), shine * 0.6)


def dial(p: Pic, x0, y0, x1, y1, c=(200, 200, 205), ridges=True):
    """A round dial on top of the camera, seen from the front (a short ridged cylinder)."""
    m = rrect(x0, y0, x1, y1, 1.4)
    t = np.clip((XX - x0) / max(x1 - x0, 1e-6), 0, 1)
    f = 0.55 + 0.75 * np.sin(np.pi * (0.15 + 0.7 * t)) ** 1.5  # round: bright in the middle
    if ridges:
        f = f * (0.85 + 0.2 * (np.cos(XX * 2.6) > 0))
    p.put(m, shade(np.broadcast_to(col(c), (W, W, 3)), f))
    p.put(rrect(x0, y0, x1, y0 + 1.3, 0.6), shade(c, 1.4), 0.9)


def lug(p: Pic, x, y, c=(190, 190, 195)):
    """A small strap ring holder on the side."""
    m = rrect(x - 2.2, y - 3.5, x + 2.2, y + 3.5, 1.5)
    p.put(m, shade(down(m, [(0, shade(c, 1.3)), (1, shade(c, 0.6))]), 1))


def chrome(m, base=(200, 202, 207)):
    """Shiny chrome: bright top, a dark band in the middle, lighter again at the bottom."""
    return shade(down(m, [(0, shade(base, 1.25)), (0.42, base), (0.55, shade(base, 0.62)), (1, shade(base, 0.95))]),
                 brushed(0.04))


def plastic(seed=0):
    """Smooth plastic or paint: only a very faint texture, so it doesn't look like sand."""
    return grain(0.006, 0.6, seed)


def leather(amount=0.09, seed=3):
    """Fine pebbly leather: small soft bumps, not too strong, so it looks like leather and not sand."""
    return grain(amount * 0.45, 0.45, seed) * grain(amount * 0.25, 1.6, seed + 100)


# ---------------------------------------------------------------------------------------------------------
# The cameras. Each takes a Pic and draws one camera, about 184 px wide on the 216 px picture.
# ---------------------------------------------------------------------------------------------------------


def natural(p: Pic):
    """A plain black phone standing up, screen towards you, for 'no look'."""
    p.shadow(108, 204, 44, 5)
    x0, y0, x1, y1 = 64, 10, 152, 204
    # Side buttons.
    p.solid(rrect(x1 - 2, 52, x1 + 2.2, 72, 1.2), (70, 70, 76), edge=0.3)
    p.solid(rrect(x0 - 2.2, 46, x0 + 2, 58, 1.2), (70, 70, 76), edge=0.3)
    p.solid(rrect(x0 - 2.2, 64, x0 + 2, 82, 1.2), (70, 70, 76), edge=0.3)
    frame = rrect(x0, y0, x1, y1, 18)
    p.solid(frame, (92, 92, 100), top=1.3, bottom=0.6, edge=0.8, width=1.6)
    scr = rrect(x0 + 4, y0 + 4, x1 - 4, y1 - 4, 14.5)
    p.put(scr, down(scr, [(0, (26, 27, 33)), (0.6, (12, 12, 16)), (1, (6, 6, 8))]))
    # A faint glow on the screen and a soft diagonal reflection.
    p.glow(both(scr, blur(oval(108, 150, 50, 70), 12)), (60, 64, 84), 0.35)
    p.put(both(scr, poly([(x0, y0 + 30), (x1, y0 - 20), (x1, y0 + 40), (x0, y0 + 110)])), (255, 255, 255), 0.07)
    p.put(both(scr, poly([(x0, y0 + 118), (x1, y0 + 46), (x1, y0 + 56), (x0, y0 + 128)])), (255, 255, 255), 0.05)
    # Small round front camera at the top.
    p.put(oval(108, 24, 3.4), (2, 2, 4))
    p.put(oval(107.2, 23.2, 1.1), (90, 100, 160), 0.8)


def daily35(p: Pic):
    """An everyday film point-and-shoot: silver body, black grip, big black lens."""
    p.shadow(108, 170, 82, 6)
    body = rrect(16, 62, 200, 166, 24)
    p.solid(body, chrome(body, (196, 198, 204)), top=1.0, bottom=0.9)
    grip = both(body, rrect(10, 56, 58, 172, 20))
    p.solid(grip, (34, 34, 38), tex=leather(0.12), edge=0.4)
    p.put(rrect(56, 64, 59, 164, 1), (0, 0, 0), 0.4)
    dial(p, 34, 54, 56, 63, (60, 60, 66))
    button(p, 172, 58, 5, (210, 70, 60))
    flash(p, 70, 72, 104, 86)
    window(p, 160, 72, 186, 88)
    p.put(oval(150, 80, 2.2), (255, 140, 40))
    p.put(oval(150, 80, 1.0), (255, 230, 180))
    lens(p, 128, 122, 38, barrel=(34, 34, 38), coat=(80, 70, 200))


def classic400(p: Pic):
    """A classic rangefinder: chrome top and bottom, black leather in the middle, silver lens."""
    p.shadow(108, 172, 84, 6)
    dial(p, 32, 46, 54, 58, (205, 207, 212))
    dial(p, 132, 44, 160, 58, (205, 207, 212))
    button(p, 172, 52, 4.2, (215, 215, 220))
    body = rrect(18, 56, 198, 168, 13)
    p.solid(body, chrome(body), top=1.0, bottom=0.92)
    mid = rrect(18, 88, 198, 158, 2)
    p.solid(both(body, mid), (30, 30, 33), tex=leather(0.13), edge=0.3, top=1.0, bottom=0.85)
    p.put(rrect(18, 87, 198, 88.6, 0.5), (255, 255, 255), 0.4)
    window(p, 30, 64, 62, 82, 2.5)
    window(p, 74, 66, 88, 80, 2)
    flash(p, 98, 66, 118, 80, 1.5)
    window(p, 166, 64, 186, 82, 2.5)
    lens(p, 118, 124, 40, barrel=(190, 192, 198), coat=(90, 70, 190), silver_ring=False)
    lug(p, 17, 74)
    lug(p, 199, 74)


def golden200(p: Pic):
    """A warm golden film compact with a black grip strip and a round lens bump."""
    p.shadow(108, 170, 82, 6)
    gold = (214, 182, 120)
    body = rrect(16, 64, 200, 164, 18)
    p.solid(body, shade(down(body, [(0, shade(gold, 1.3)), (0.45, gold), (1, shade(gold, 0.7))]), brushed(0.03)),
            top=1.0, bottom=0.95, gloss=0.18)
    strip = both(body, rrect(10, 96, 210, 140, 0))
    p.solid(strip, (40, 36, 32), tex=leather(0.12), edge=0.25, top=1.05, bottom=0.85)
    hump = oval(132, 116, 46, 44)
    p.solid(both(hump, rrect(80, 66, 190, 168, 10)), shade(gold, 0.96), edge=0.7, width=3)
    button(p, 46, 60, 6, (60, 50, 40))
    p.solid(rrect(150, 56, 186, 64, 2), (60, 50, 40), edge=0.4)
    window(p, 26, 72, 52, 88)
    flash(p, 160, 70, 190, 84)
    lens(p, 132, 116, 32, barrel=(50, 44, 38), coat=(170, 90, 60), knurl=False)


def haze(p: Pic):
    """A modern mirrorless camera in pale misty blue-grey with silver dials."""
    p.shadow(108, 170, 84, 6)
    mist = (176, 192, 202)
    hump = poly([(70, 64), (78, 38), (118, 38), (126, 64)])
    p.solid(both(hump, rrect(70, 36, 126, 70, 6)), mist, edge=0.7)
    window(p, 86, 44, 110, 54, 2, tint=(40, 50, 60))
    dial(p, 30, 50, 54, 62, (205, 207, 212))
    dial(p, 146, 50, 172, 62, (205, 207, 212))
    button(p, 182, 58, 4, (215, 215, 220))
    body = rrect(16, 60, 200, 166, 14)
    p.solid(body, mist, top=1.18, bottom=0.68, gloss=0.12, tex=plastic(5))
    lower = both(body, rrect(10, 92, 210, 172, 0))
    p.solid(lower, (44, 46, 50), tex=leather(0.12), edge=0.25, top=1.0, bottom=0.8)
    p.put(rrect(16, 91, 200, 92.5, 0.5), (255, 255, 255), 0.35)
    grip = both(body, rrect(10, 60, 48, 172, 14))
    p.solid(grip, (40, 42, 46), tex=leather(0.14), edge=0.4)
    p.put(oval(64, 76, 2), (255, 150, 60), 0.9)
    lens(p, 112, 120, 42, barrel=(38, 40, 44), coat=(80, 140, 170))


def filmstrip(p: Pic):
    """A classic film SLR: chrome top with a pointed viewfinder hump, black leather body, big lens."""
    p.shadow(108, 170, 84, 6)
    prism = poly([(76, 62), (86, 30), (130, 30), (140, 62)])
    p.solid(prism, chrome(prism, (60, 60, 66)), edge=0.8, width=2)
    p.put(poly([(86, 30), (130, 30), (128, 34), (88, 34)]), (230, 230, 236), 0.6)
    p.put(rrect(98, 38, 118, 48, 1.5), (24, 24, 28), 0.9)
    dial(p, 30, 50, 52, 62, (205, 207, 212))
    dial(p, 150, 48, 176, 62, (205, 207, 212))
    button(p, 186, 56, 3.6, (215, 215, 220))
    body = rrect(18, 58, 198, 162, 10)
    p.solid(body, chrome(body), top=1.0, bottom=0.95)
    mid = both(body, rrect(10, 84, 210, 154, 0))
    p.solid(mid, (28, 28, 31), tex=leather(0.13), edge=0.25, top=1.0, bottom=0.85)
    p.put(rrect(18, 83, 198, 84.5, 0.5), (255, 255, 255), 0.4)
    button(p, 64, 92, 4, (205, 205, 210))
    lug(p, 17, 72)
    lug(p, 199, 72)
    lens(p, 108, 118, 44, barrel=(30, 30, 33), coat=(70, 160, 110), silver_ring=True)


def snapsquare(p: Pic):
    """An instant camera: chunky cream box with a slot on top, big lens, flash and a coral button."""
    p.shadow(108, 186, 80, 6)
    cream = (238, 232, 220)
    body = rrect(22, 38, 194, 184, 28)
    p.solid(body, cream, top=1.1, bottom=0.72, gloss=0.2, tex=plastic(9))
    p.put(rrect(52, 40, 164, 45, 2.5), (40, 36, 34))
    p.put(rrect(52, 43.5, 164, 45, 1), (0, 0, 0), 0.8)
    flash(p, 36, 54, 88, 76, 4, frame=(220, 214, 204))
    window(p, 150, 54, 178, 74, 4)
    p.solid(ring(108, 124, 50, 46), shade(cream, 0.92), edge=0.9, width=1.5)
    p.solid(oval(108, 124, 46), shade(cream, 1.02), top=1.1, bottom=0.8, edge=0.7, width=3)
    lens(p, 108, 124, 36, barrel=(30, 30, 32), coat=(100, 80, 180), knurl=False)
    button(p, 176, 132, 8, (240, 120, 96))


def plastictoy(p: Pic):
    """A mint green plastic toy camera: rounded box, chunky ridged plastic lens."""
    p.shadow(108, 172, 84, 6)
    mint = (128, 206, 186)
    top = rrect(56, 44, 160, 70, 10)
    p.solid(top, mint, edge=0.6)
    p.put(rrect(98, 38, 118, 46, 2), (40, 44, 44))
    window(p, 64, 50, 86, 62, 3)
    button(p, 148, 54, 5, (250, 250, 250))
    body = rrect(18, 60, 198, 168, 22)
    p.solid(body, mint, top=1.15, bottom=0.68, gloss=0.25, tex=plastic(11))
    lug(p, 16, 86, (40, 44, 44))
    lug(p, 200, 86, (40, 44, 44))
    # Chunky plastic lens with ridges.
    p.glow(blur(oval(111, 122, 47), 3), (0, 0, 0), 0.55)
    outer = oval(108, 118, 46)
    a = angle(108, 118)
    p.put(outer, shade(np.broadcast_to(col((36, 38, 40)), (W, W, 3)), metal_sweep(108, 118, 0.3) *
                       (0.85 + 0.25 * (np.cos(a * 48) > 0))))
    lens(p, 108, 118, 36, barrel=(46, 48, 50), coat=(90, 160, 140), knurl=False)


def noir(p: Pic):
    """A twin lens camera (two lenses stacked) in black with silver trim – the classic black and white camera."""
    p.shadow(108, 206, 58, 6)
    hood = poly([(64, 26), (152, 26), (148, 12), (68, 12)])
    p.solid(hood, (40, 40, 44), edge=0.7)
    body = rrect(60, 24, 156, 204, 10)
    p.solid(body, (30, 30, 33), tex=leather(0.12), top=1.25, bottom=0.75, edge=0.6)
    plate = rrect(68, 30, 148, 196, 8)
    p.solid(plate, chrome(plate, (50, 50, 55)), edge=0.7, width=1.5)
    p.solid(rrect(66, 104, 150, 110, 2), (200, 202, 207), edge=0.6, width=1)
    side_cyl(p, 154, 166, 86, 10, (200, 202, 207), ridged=True, r=3)
    lens(p, 108, 70, 30, barrel=(28, 28, 30), coat=(90, 110, 170), silver_ring=True, knurl=False)
    lens(p, 108, 152, 34, barrel=(28, 28, 30), coat=(90, 110, 170), silver_ring=True)
    lug(p, 59, 40, (200, 202, 207))
    lug(p, 157, 40, (200, 202, 207))


def sepia80(p: Pic):
    """An old box camera: brown leather box with brass corners, a carry handle and a brass lens."""
    p.shadow(108, 182, 82, 6)
    brown = (120, 74, 44)
    brass = (210, 168, 90)
    handle = rrect(84, 30, 132, 48, 8)
    p.solid(cut(handle, rrect(90, 36, 126, 52, 5)), (80, 48, 28), edge=0.6, tex=leather(0.1))
    body = rrect(22, 44, 194, 180, 8)
    p.solid(body, brown, tex=leather(0.16, 13), top=1.2, bottom=0.65, edge=0.6)
    for (x, y) in [(22, 44), (194, 44), (22, 180), (194, 180)]:
        cm = both(body, oval(x, y, 15))
        p.solid(cm, brass, edge=0.6, width=1.2, tex=brushed(0.05))
    for (x, y) in [(36, 58), (180, 58), (36, 166), (180, 166)]:
        p.put(oval(x, y, 1.6), shade(brass, 0.5))
    window(p, 40, 58, 66, 76, 2, frame=shade(brass, 0.8))
    window(p, 150, 58, 176, 76, 2, frame=shade(brass, 0.8))
    p.solid(oval(108, 118, 46), shade(brown, 0.75), edge=0.8, width=2, tex=leather(0.1, 4))
    lens(p, 108, 118, 38, barrel=brass, coat=(160, 120, 70), knurl=True, front=(30, 22, 16))
    p.solid(rrect(160, 150, 176, 160, 2), brass, edge=0.6, width=1)


def digi05(p: Pic):
    """A slim silver pocket digital camera from the 2000s: lens on the right, flash and a little orange light."""
    p.shadow(108, 162, 86, 5)
    p.solid(rrect(32, 64, 56, 72, 2), (190, 192, 198), edge=0.5, width=1)
    p.solid(rrect(150, 64, 166, 72, 2), (190, 192, 198), edge=0.5, width=1)
    body = rrect(14, 68, 202, 158, 14)
    p.solid(body, shade(down(body, [(0, (236, 237, 240)), (0.5, (196, 198, 204)), (1, (150, 152, 158))]),
                        brushed(0.045)), top=1.0, bottom=0.95, edge=0.7)
    p.put(both(body, rrect(14, 130, 202, 158, 0)), (120, 122, 130), 0.25)
    p.solid(oval(146, 113, 36), (180, 182, 188), edge=0.8, width=2)
    lens(p, 146, 113, 31, barrel=(200, 202, 207), front=(30, 30, 34), coat=(60, 100, 200), knurl=False,
         silver_ring=True)
    flash(p, 28, 78, 64, 92, 2)
    window(p, 74, 78, 92, 90, 1.8)
    p.put(oval(100, 84, 2.6), (255, 130, 30))
    p.put(oval(99.4, 83.4, 1.0), (255, 230, 190), 0.9)
    p.put(oval(30, 146, 1.6), (70, 160, 255))


def cinematic(p: Pic):
    """A film-set cinema camera seen from the side: black box, top handle, long lens and a red record light."""
    p.shadow(112, 172, 88, 6)
    # Top handle.
    p.solid(rrect(80, 40, 168, 50, 4), (60, 60, 66), edge=0.8, top=1.4)
    p.solid(rrect(86, 46, 94, 62, 1.5), (60, 60, 66), edge=0.4)
    p.solid(rrect(154, 46, 162, 62, 1.5), (60, 60, 66), edge=0.4)
    # Body.
    body = rrect(72, 58, 196, 164, 6)
    p.solid(body, (54, 54, 60), top=1.4, bottom=0.62, tex=plastic(15), edge=0.9)
    p.put(rrect(78, 70, 190, 72, 0.5), (0, 0, 0), 0.5)
    p.put(rrect(78, 150, 190, 152, 0.5), (0, 0, 0), 0.5)
    window(p, 134, 82, 186, 112, 3, tint=(40, 60, 90))
    for i in range(5):
        p.put(rrect(140, 122 + i * 5, 182, 123.5 + i * 5, 0.6), (10, 10, 12), 0.8)
    p.put(oval(90, 82, 4), (230, 30, 40))
    p.put(oval(89, 81, 1.5), (255, 190, 190))
    # Lens from the side: rings of a cylinder, getting bigger to the front.
    side_cyl(p, 62, 74, 111, 30, (50, 50, 56))
    side_cyl(p, 46, 64, 111, 34, (60, 60, 66), ridged=True)
    side_cyl(p, 32, 48, 111, 32, (50, 50, 56))
    side_cyl(p, 18, 34, 111, 40, (58, 58, 64), ridged=True)
    p.put(rrect(46, 76, 64, 78, 0.5), (230, 180, 60), 0.9)
    p.put(rrect(14, 69, 20, 153, 2.5), shade(np.broadcast_to(col((30, 30, 34)), (W, W, 3)),
                                                0.6 + 0.6 * np.sin(np.pi * np.clip((YY - 69) / 84, 0, 1))))
    p.put(rrect(14, 76, 17, 100, 1.2), (120, 160, 230), 0.5)


def studio67(p: Pic):
    """A big medium-format camera: wide dark grey body, tall viewfinder hump, extra large lens."""
    p.shadow(108, 176, 88, 6)
    gun = (82, 84, 90)
    prism = poly([(66, 70), (78, 28), (138, 28), (150, 70)])
    p.solid(prism, gun, edge=0.85, width=2, top=1.4, bottom=0.8)
    p.put(rrect(96, 22, 120, 30, 1.5), (50, 52, 56))
    dial(p, 24, 56, 52, 68, (120, 122, 128))
    dial(p, 164, 56, 192, 68, (120, 122, 128))
    button(p, 176, 52, 4, (200, 60, 50))
    body = rrect(12, 64, 204, 172, 12)
    p.solid(body, gun, top=1.3, bottom=0.7, edge=0.6)
    mid = both(body, rrect(6, 84, 210, 162, 0))
    p.solid(mid, (34, 34, 37), tex=leather(0.14, 17), edge=0.25, top=1.0, bottom=0.82)
    p.put(rrect(12, 83, 204, 84.5, 0.5), (255, 255, 255), 0.25)
    grip = both(body, rrect(166, 64, 210, 172, 12))
    p.solid(grip, (28, 28, 30), tex=leather(0.16, 18), edge=0.45)
    lug(p, 11, 78, (150, 150, 156))
    lens(p, 104, 124, 50, barrel=(30, 30, 32), coat=(120, 80, 200), silver_ring=False)


def dusk125(p: Pic):
    """A chunky modern camera in deep plum with orange dials."""
    p.shadow(108, 170, 84, 6)
    plum = (112, 64, 126)
    orange = (246, 140, 58)
    hump = poly([(66, 64), (74, 36), (120, 36), (128, 64)])
    p.solid(both(hump, rrect(66, 34, 128, 70, 6)), plum, edge=0.75, top=1.3)
    p.put(rrect(84, 42, 110, 52, 2), (30, 20, 34))
    dial(p, 28, 50, 52, 62, orange)
    dial(p, 146, 50, 174, 62, orange)
    button(p, 184, 58, 4, (230, 230, 235))
    body = rrect(16, 60, 200, 166, 16)
    p.solid(body, plum, top=1.25, bottom=0.62, gloss=0.15, tex=plastic(19))
    grip = both(body, rrect(10, 60, 50, 172, 16))
    p.solid(grip, shade(plum, 0.55), tex=leather(0.12), edge=0.5)
    p.put(rrect(16, 150, 200, 152, 0.5), shade(orange, 0.9), 0.85)
    lens(p, 114, 116, 42, barrel=(34, 30, 36), coat=(240, 120, 60))


def sunfade(p: Pic):
    """A rounded peach summer compact with a white lens slider."""
    p.shadow(108, 168, 84, 6)
    peach = (246, 196, 176)
    body = rrect(16, 62, 200, 164, 34)
    p.solid(body, peach, top=1.15, bottom=0.7, gloss=0.25, tex=plastic(21))
    slide = rrect(92, 70, 194, 158, 30)
    p.solid(both(body, slide), (246, 242, 236), edge=0.7, width=2.5, top=1.1, bottom=0.75)
    button(p, 54, 60, 6, (250, 250, 250))
    flash(p, 30, 80, 62, 94, 3, frame=(236, 230, 224))
    window(p, 30, 104, 52, 118, 3)
    lens(p, 142, 114, 32, barrel=(40, 38, 40), coat=(240, 150, 120), knurl=False)


def infra(p: Pic):
    """A film SLR with a deep crimson body and a black lens with a pink-red glow."""
    p.shadow(108, 170, 84, 6)
    red = (170, 28, 46)
    prism = poly([(76, 62), (86, 30), (130, 30), (140, 62)])
    p.solid(prism, (36, 32, 34), edge=0.85, width=2, top=1.5)
    p.put(rrect(98, 38, 118, 48, 1.5), (14, 12, 14), 0.9)
    dial(p, 30, 50, 52, 62, (46, 42, 44))
    dial(p, 150, 48, 176, 62, (46, 42, 44))
    button(p, 186, 56, 3.6, (40, 36, 38))
    body = rrect(18, 58, 198, 162, 10)
    p.solid(body, red, top=1.25, bottom=0.6, gloss=0.18, tex=plastic(23))
    mid = both(body, rrect(10, 86, 210, 152, 0))
    p.solid(mid, (34, 22, 26), tex=leather(0.13), edge=0.25, top=1.0, bottom=0.82)
    p.put(rrect(18, 85, 198, 86.5, 0.5), (255, 160, 170), 0.4)
    lug(p, 17, 72, (60, 50, 54))
    lug(p, 199, 72, (60, 50, 54))
    lens(p, 108, 118, 44, barrel=(30, 26, 28), coat=(255, 60, 120))


def webcam03(p: Pic):
    """A round ball webcam from the 2000s sitting on a little stand."""
    p.shadow(108, 196, 62, 6)
    base = oval(108, 186, 58, 12)
    p.solid(base, (200, 202, 208), top=1.25, bottom=0.6, edge=0.6)
    p.put(oval(108, 182, 54, 8), (230, 232, 236), 0.4)
    neck = poly([(96, 184), (100, 120), (116, 120), (120, 184)])
    p.solid(neck, across(neck, [(0, (120, 122, 128)), (0.4, (225, 226, 230)), (1, (110, 112, 118))]), edge=0.2)
    cx, cy, r = 108, 86, 66
    ball = oval(cx, cy, r)
    d = np.sqrt((XX - (cx - 22)) ** 2 + (YY - (cy - 26)) ** 2) / (r * 1.6)
    p.put(ball, fade([(0, (255, 255, 255)), (0.35, (226, 228, 234)), (0.75, (160, 164, 174)), (1, (100, 104, 114))], d))
    p.put(ring(cx, cy, r, r - 2.5), (60, 64, 74), 0.35)
    # Dark front face with a blue ring and the lens.
    face = oval(cx, cy + 4, 44)
    p.solid(face, (28, 30, 36), top=1.3, bottom=0.7, edge=0.6)
    p.put(ring(cx, cy + 4, 40, 36), (60, 150, 255), 0.85)
    p.put(blur(ring(cx, cy + 4, 41, 35), 1.5), (120, 200, 255), 0.5)
    lens(p, cx, cy + 4, 24, barrel=(40, 42, 48), coat=(60, 120, 220), knurl=False)
    p.put(oval(cx, cy - 50, 2.4), (90, 255, 120))
    p.put(blur(oval(cx - 30, cy - 34, 18, 10), 4), (255, 255, 255), 0.6)


def side_cyl(p: Pic, x0, x1, cy, half, c, ridged=False, r=2.0):
    """A round part seen from the side (a lying cylinder): bright stripe near the top, dark at the bottom."""
    m = rrect(x0, cy - half, x1, cy + half, r)
    t = np.clip((YY - (cy - half)) / (2 * half), 0, 1)
    f = 0.5 + 0.85 * np.sin(np.pi * (0.12 + 0.76 * t)) ** 1.2 - 0.18 * t
    f = f + 0.35 * np.exp(-((t - 0.28) / 0.07) ** 2)
    if ridged:
        f = f * (0.82 + 0.25 * (np.cos(XX * 2.4) > 0))
    p.put(m, shade(np.broadcast_to(col(c), (W, W, 3)), f))


def oldfilm(p: Pic):
    """An old home movie camera seen from the side: two film reels on top, black body, a lens and a hand grip."""
    p.shadow(112, 204, 66, 5)

    def reel(cx, cy, r):
        p.glow(blur(oval(cx + 2, cy + 3, r), 2), (0, 0, 0), 0.5)
        m = oval(cx, cy, r)
        a = angle(cx, cy)
        dd = np.sqrt((XX - cx) ** 2 + (YY - cy) ** 2) / r
        holes = both(((dd > 0.3) & (dd < 0.8)).astype(np.float32), (np.cos(3 * a) > 0.3).astype(np.float32))
        reel_m = cut(m, blur(holes, 0.5))
        p.solid(reel_m, (200, 202, 208), edge=0.8, width=1.4, top=1.3, bottom=0.62)
        p.put(ring(cx, cy, r, r - 1.6), (80, 82, 90), 0.6)
        p.put(both(ring(cx, cy, r * 0.97, r * 0.86), oval(cx, cy, r)), (40, 40, 44), 0.25)
        button(p, cx, cy, r * 0.2, (205, 207, 212))

    reel(80, 50, 32)
    reel(148, 56, 26)
    # Hand grip under the body, leaning back a little.
    grip = poly([(112, 150), (142, 150), (136, 206), (106, 206)])
    p.solid(both(grip, rrect(100, 140, 146, 207, 7)), (44, 38, 34), tex=leather(0.14, 41), edge=0.6, width=2,
            top=1.2, bottom=0.7)
    p.put(rrect(118, 160, 124, 172, 2.5), (200, 202, 207), 0.95)
    # Body.
    body = rrect(46, 80, 182, 158, 12)
    p.solid(body, (36, 34, 34), tex=leather(0.1, 25), top=1.35, bottom=0.7, edge=0.7)
    plate = both(body, rrect(40, 112, 190, 120, 0))
    p.solid(plate, chrome(plate, (200, 202, 207)), edge=0.3, width=1)
    window(p, 150, 90, 172, 106, 3)
    button(p, 66, 96, 4.5, (220, 60, 50))
    # Side winding key (round, seen face-on).
    p.solid(oval(112, 138, 9), chrome(oval(112, 138, 9)), edge=0.7, width=1)
    p.put(rrect(103, 136.6, 121, 139.4, 1), (90, 92, 98), 0.9)
    # Eyepiece at the back (right).
    side_cyl(p, 180, 192, 98, 9, (40, 40, 44), r=3)
    # Lens out of the front (left side): silver barrel, ridged ring, dark glass front.
    side_cyl(p, 34, 48, 118, 17, (196, 198, 204))
    side_cyl(p, 20, 36, 118, 21, (52, 52, 56), ridged=True)
    side_cyl(p, 14, 22, 118, 23, (196, 198, 204), r=2.5)
    p.put(rrect(12, 97, 16, 139, 2), fade([(0, (110, 150, 230)), (0.5, (30, 40, 80)), (1, (10, 10, 20))],
                                          (YY - 97) / 42))


def vivid(p: Pic):
    """A glossy cherry red digital compact with a big black lens."""
    p.shadow(108, 166, 84, 6)
    red = (214, 34, 48)
    p.solid(rrect(144, 56, 176, 66, 2), (50, 50, 54), edge=0.5, width=1)
    button(p, 58, 60, 5, (210, 212, 218))
    body = rrect(16, 62, 200, 160, 18)
    p.solid(body, red, top=1.22, bottom=0.55, gloss=0.35)
    grip = both(body, rrect(10, 62, 46, 166, 18))
    p.solid(grip, shade(red, 0.75), edge=0.6, width=2)
    p.solid(oval(118, 112, 44), shade(red, 0.9), edge=0.8, width=2.5)
    lens(p, 118, 112, 38, barrel=(26, 26, 30), coat=(220, 60, 120), knurl=True)
    flash(p, 160, 72, 190, 86, 2, frame=(40, 40, 44))
    p.put(oval(176, 98, 2.4), (255, 170, 60))


def throwaway(p: Pic):
    """A throw-away film camera in a paper wrapper: blue with a white band and orange stripes."""
    p.shadow(108, 170, 86, 6)
    blue = (46, 130, 210)
    p.solid(rrect(164, 54, 192, 66, 2), (40, 40, 44), edge=0.4)
    p.put(both(rrect(164, 54, 192, 66, 2), (np.cos(XX * 3.0) > 0.2).astype(np.float32)), (90, 90, 96), 0.8)
    button(p, 44, 60, 5, (40, 40, 44))
    body = rrect(14, 62, 202, 164, 8)
    p.solid(body, blue, top=1.2, bottom=0.65, tex=grain(0.012, 0.7, 27))
    band = both(body, rrect(10, 96, 210, 136, 0))
    p.solid(band, (244, 244, 240), edge=0.2, top=1.0, bottom=0.88, tex=grain(0.008, 0.7, 28))
    for x in (30, 50, 70):
        p.put(both(band, poly([(x, 136), (x + 10, 136), (x + 30, 96), (x + 20, 96)])), (250, 140, 40), 0.95)
    p.put(both(body, rrect(10, 136, 210, 141, 0)), (250, 140, 40), 0.95)
    p.put(both(body, rrect(10, 141, 210, 142, 0)), (0, 0, 0), 0.25)
    flash(p, 150, 72, 194, 92, 2, frame=(30, 30, 34))
    window(p, 24, 70, 44, 86, 2)
    p.solid(rrect(104, 92, 158, 146, 10), (30, 30, 34), edge=0.6)
    lens(p, 131, 119, 22, barrel=(36, 36, 40), coat=(100, 120, 200), knurl=False)


def pixelo(p: Pic):
    """A chunky 1990s digital camera: two-tone grey with a teal side and a little block-dot sticker."""
    p.shadow(108, 170, 84, 6)
    grey = (196, 198, 206)
    p.solid(rrect(40, 52, 64, 62, 2), (80, 82, 90), edge=0.4)
    button(p, 160, 58, 5, (60, 200, 190))
    body = rrect(16, 58, 200, 166, 12)
    p.solid(body, grey, top=1.18, bottom=0.68, gloss=0.12, tex=plastic(29))
    side = both(body, rrect(10, 58, 56, 172, 12))
    p.solid(side, (48, 170, 168), edge=0.5, tex=plastic(30))
    p.put(rrect(55, 60, 57, 164, 0), (0, 0, 0), 0.35)
    colours = [(255, 80, 140), (255, 210, 60), (60, 200, 190), (80, 130, 255)]
    for i in range(3):
        for j in range(3):
            c = colours[(i * 3 + j) % 4]
            p.solid(rrect(66 + i * 8, 136 + j * 8, 72.5 + i * 8, 142.5 + j * 8, 1), c, edge=0.4, width=0.6)
    flash(p, 66, 70, 96, 84, 2, frame=(90, 92, 100))
    window(p, 104, 70, 120, 84, 2)
    p.solid(rrect(102, 82, 186, 152, 14), shade(grey, 0.85), edge=0.7)
    lens(p, 144, 117, 32, barrel=(50, 52, 58), coat=(60, 200, 180), knurl=False, silver_ring=True)


def playtime(p: Pic):
    """A bright kids' camera: sunny yellow, blue hand grips on both sides, a big red lens ring."""
    p.shadow(108, 176, 84, 6)
    yellow = (255, 204, 46)
    for x0, x1 in [(12, 52), (164, 204)]:
        g = rrect(x0, 72, x1, 170, 18)
        p.solid(g, (46, 120, 230), top=1.25, bottom=0.6, gloss=0.25, tex=plastic(31))
    button(p, 66, 54, 7, (240, 60, 60))
    button(p, 150, 54, 7, (240, 60, 60))
    body = rrect(36, 56, 180, 172, 28)
    p.solid(body, yellow, top=1.15, bottom=0.66, gloss=0.3, tex=plastic(33))
    window(p, 52, 70, 72, 88, 6)
    p.put(oval(164, 80, 6), (80, 220, 120))
    p.put(oval(162.5, 78.5, 2.2), (220, 255, 230), 0.8)
    p.solid(oval(108, 120, 42), (236, 52, 56), top=1.25, bottom=0.65, edge=0.8, width=2.5, gloss=0.2)
    lens(p, 108, 120, 32, barrel=(36, 36, 40), coat=(90, 140, 255), knurl=False)


# id → (name shown on screen, drawing). Order matches the camera row (free first, then Glimpse+).
CAMERAS = [
    ("natural", "Natural", natural),
    ("daily35", "Daily 35", daily35),
    ("classic400", "Classic 400", classic400),
    ("golden200", "Golden 200", golden200),
    ("haze", "Haze", haze),
    ("filmstrip", "Film Strip", filmstrip),
    ("snapsquare", "Snap Square", snapsquare),
    ("plastictoy", "Plastic Toy", plastictoy),
    ("noir", "Noir", noir),
    ("sepia80", "Sepia 80", sepia80),
    ("digi05", "Digi 05", digi05),
    ("cinematic", "Cinematic", cinematic),
    ("studio67", "Studio 67", studio67),
    ("dusk125", "Dusk 125", dusk125),
    ("sunfade", "Sunfade", sunfade),
    ("infra", "Infra", infra),
    ("webcam03", "Webcam 03", webcam03),
    ("oldfilm", "Old Film", oldfilm),
    ("vivid", "Vivid", vivid),
    ("throwaway", "Throwaway", throwaway),
    ("pixelo", "Pixelo", pixelo),
    ("playtime", "Playtime", playtime),
]
PLUS = {"cinematic", "studio67", "dusk125", "sunfade", "infra", "webcam03", "oldfilm", "vivid", "throwaway",
        "pixelo", "playtime"}


def font(size):
    for path in ["/usr/share/fonts/opentype/inter/Inter-SemiBold.otf",
                 "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def make_preview(pics):
    """All cameras on black with their names: big ones (216 px) and, under each, the real 56 pt size at 3x
    (168 px) and at 1x (56 px) to check they still read when small."""
    cols = 6
    cell_w, cell_h = 260, 330
    rows = math.ceil(len(pics) / cols)
    sheet = Image.new("RGB", (cols * cell_w, rows * cell_h + 60), (0, 0, 0))
    d = ImageDraw.Draw(sheet)
    d.text((20, 18), "Camera pictures – big (216 px), and at 56 px (real size on a 1x screen). * = Glimpse+",
           fill=(200, 200, 200), font=font(22))
    f = font(22)
    for i, (cid, name, im) in enumerate(pics):
        x = (i % cols) * cell_w
        y = 60 + (i // cols) * cell_h
        sheet.paste(im, (x + (cell_w - SIZE) // 2, y), im)
        small = im.resize((56, 56), Image.LANCZOS)
        sheet.paste(small, (x + 30, y + 232), small)
        label = name + (" *" if cid in PLUS else "")
        d.text((x + 100, y + 250), label, fill=(255, 255, 255), font=f)
    PREVIEW.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(PREVIEW)


def main():
    import sys

    only = set(sys.argv[1:])
    OUT.mkdir(parents=True, exist_ok=True)
    pics = []
    for cid, name, draw in CAMERAS:
        if only and cid not in only:
            continue
        p = Pic()
        draw(p)
        im = p.image()
        im.save(OUT / f"{cid}.png", optimize=True)
        pics.append((cid, name, im))
        print("made", cid)
    if not only:
        make_preview(pics)
        print("made", PREVIEW.relative_to(ROOT))


if __name__ == "__main__":
    main()
