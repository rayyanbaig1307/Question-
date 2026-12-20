#!/usr/bin/env python3
"""Draws the gold coin pictures for the coins feature.

Run from the repo root:

    python3 -I scripts/make-coin-assets.py
    python3 -I scripts/make-coin-assets.py --preview docs/mockups/coin-assets-preview.png

Needs Pillow and numpy (pip install pillow numpy). Nothing else: every shape
(the dollar sign too) is drawn from plain geometry, so no font is needed and
the pictures come out the same on every computer.

It writes these see-through PNGs into assets/coins/:

    coin.png          512x512  the big shiny dollar coin
    coin-small.png     96x96   a bolder, simpler coin that still reads at 20 px
    coin-stack-2.png  \
    coin-stack-3.png   } 96 high, 2 / 3 / 4 small coins overlapping sideways
    coin-stack-4.png  /
    crown.png         512 wide the jewelled gold crown
    sparkle.png       128x128  a soft white-gold four-point sparkle

How it works: every picture is drawn 4x too big and then shrunk, so the edges
are smooth. The metal look comes from a "height map" (how far each dot sticks
out) lit by a lamp at the top left, and the result is coloured with a gold
colour scale from deep brown-gold to almost white.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "coins"
SS = 4  # draw 4x too big, then shrink
APP_DARK = (11, 11, 12)  # the app's dark background, #0B0B0C (previews only)

# The lamp: up and to the left, a bit towards the viewer.
LIGHT = np.array([-0.52, -0.62, 0.59])
LIGHT = LIGHT / np.linalg.norm(LIGHT)
HALF = LIGHT + np.array([0.0, 0.0, 1.0])
HALF = HALF / np.linalg.norm(HALF)


# ---------------------------------------------------------------- colours ---

def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def make_ramp(stops: list[tuple[float, str]]):
    """A colour scale: a number 0..1 -> a colour, blended between the stops."""
    pos = np.array([p for p, _ in stops])
    cols = np.array([hex_rgb(c) for _, c in stops], dtype=np.float64)

    def ramp(t: np.ndarray) -> np.ndarray:
        t = np.clip(t, 0.0, 1.0)
        return np.stack([np.interp(t, pos, cols[:, i]) for i in range(3)], axis=-1)

    return ramp


GOLD = make_ramp([
    (0.00, "#2E1B00"),
    (0.14, "#5E3C00"),
    (0.28, "#8A5A00"),
    (0.42, "#B8860B"),
    (0.56, "#E0A822"),
    (0.66, "#F5C542"),
    (0.80, "#FFE58A"),
    (0.92, "#FFF4BF"),
    (1.00, "#FFFDF0"),
])

JEWELS = {
    "red": make_ramp([(0, "#3A0008"), (0.35, "#B3122B"), (0.62, "#F0354F"), (0.85, "#FF9AA8"), (1, "#FFFFFF")]),
    "blue": make_ramp([(0, "#04143F"), (0.35, "#1B4FB0"), (0.62, "#3D8BFF"), (0.85, "#A6D4FF"), (1, "#FFFFFF")]),
    "green": make_ramp([(0, "#00280F"), (0.35, "#0E8A3C"), (0.62, "#2FCB66"), (0.85, "#A5F2BE"), (1, "#FFFFFF")]),
}


# ---------------------------------------------------------------- helpers ---

def smoothstep(a: float, b: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _box(a: np.ndarray, r: int, axis: int) -> np.ndarray:
    """A box blur along one direction (edges are repeated)."""
    if r < 1:
        return a
    pad = [(0, 0), (0, 0)]
    pad[axis] = (r + 1, r)
    c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis)
    n = a.shape[axis]
    hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
    lo = np.take(c, np.arange(0, n), axis=axis)
    return (hi - lo) / (2 * r + 1)


def blur(a: np.ndarray, radius: float) -> np.ndarray:
    """Soft blur of a picture kept as numbers (three box blurs are as good as a Gaussian)."""
    r = max(1, int(round(radius * 0.94)))
    out = a.astype(np.float64)
    for _ in range(3):
        out = _box(_box(out, r, 0), r, 1)
    return out


def shift(a: np.ndarray, dx: float, dy: float) -> np.ndarray:
    return np.roll(np.roll(a, int(round(dy)), axis=0), int(round(dx)), axis=1)


def lighting(height: np.ndarray, shine: float = 40.0):
    """Lights a height map. Gives (how lit, mirror glint), 'how lit' is 0 on flat parts."""
    gy, gx = np.gradient(height)
    norm = np.sqrt(gx * gx + gy * gy + 1.0)
    nx, ny, nz = -gx / norm, -gy / norm, 1.0 / norm
    lit = nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2] - LIGHT[2]
    glint = np.clip(nx * HALF[0] + ny * HALF[1] + nz * HALF[2], 0, 1) ** shine
    flat = HALF[2] ** shine
    return lit, np.clip(glint - flat, 0, None)


def to_image(rgb: np.ndarray, alpha: np.ndarray, size: tuple[int, int]) -> Image.Image:
    """Numbers -> a see-through picture, shrunk to its final size."""
    rgba = np.dstack([np.clip(rgb, 0, 255), np.clip(alpha, 0, 1) * 255]).astype(np.uint8)
    # Shrink colour and see-through-ness together ("premultiplied") so no dark rim appears.
    im = Image.fromarray(rgba, "RGBA").convert("RGBa")
    return im.resize(size, Image.LANCZOS).convert("RGBA")


def grid(w: int, h: int):
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    return x + 0.5, y + 0.5


def stamp_path(size: tuple[int, int], pts: list[tuple[float, float, float]]) -> np.ndarray:
    """Draws a thick line as many round dots (x, y, radius). Gives a 0..1 picture."""
    im = Image.new("L", size, 0)
    d = ImageDraw.Draw(im)
    for x, y, r in pts:
        d.ellipse([x - r, y - r, x + r, y + r], fill=255)
    return np.asarray(im, dtype=np.float64) / 255.0


# ------------------------------------------------------------ dollar sign ---

def dollar_mask(px: int, cx: float, cy: float, unit: float, weight: float, bar: float) -> np.ndarray:
    """The $ drawn from geometry: two joined arcs for the S and one upright bar.

    unit   = half of the coin's width in dots (so sizes below are parts of the coin)
    weight = how thick the S is, bar = how thick the upright bar is.
    """
    a_x, a_y = 0.215 * unit, 0.158 * unit  # each bowl of the S is an oval this big
    pts = []
    n = 260
    # Top bowl: from the top-right tip, over the top, down the left, to the middle.
    for i in range(n + 1):
        s = i / n
        ang = math.radians(28 + (270 - 28) * s)
        pts.append((a_x * math.cos(ang), -a_y - a_y * math.sin(ang), s * 0.5))
    # Bottom bowl: from the middle, down the right, under, to the bottom-left tip.
    for i in range(1, n + 1):
        s = i / n
        ang = math.radians(90 - (90 + 152) * s)
        pts.append((a_x * math.cos(ang), a_y - a_y * math.sin(ang), 0.5 + s * 0.5))
    dots = []
    for x, y, s in pts:
        # Fat in the middle sweep, a little slimmer at the two tips - like a real S.
        w = weight * unit * (0.80 + 0.20 * math.sin(math.pi * s) ** 0.8)
        dots.append((cx + x, cy + y, w / 2))
    m = stamp_path((px, px), dots)
    # The upright bar, poking out above and below the S.
    top, bottom = cy - 0.475 * unit, cy + 0.475 * unit
    half = bar * unit / 2
    im = Image.new("L", (px, px), 0)
    ImageDraw.Draw(im).rounded_rectangle([cx - half, top, cx + half, bottom], radius=half * 0.55, fill=255)
    return np.maximum(m, np.asarray(im, dtype=np.float64) / 255.0)


# ------------------------------------------------------------------- coin ---

def draw_coin(size: int, small: bool) -> Image.Image:
    px = size * SS
    x, y = grid(px, px)
    c = px / 2
    R = px / 2 - SS * (0.5 if small else 2)  # the coin's outer edge, in dots
    dx, dy = (x - c) / R, (y - c) / R
    r = np.hypot(dx, dy)
    th = np.arctan2(dy, dx)
    rng = np.random.default_rng(7)

    if small:
        ridges, r_reed, r_rim = 18, 0.87, 0.71
        ring_r, ring_w = 0.0, 0.0  # no thin ring: the thick rim does the job
        weight, bar, s_scale = 0.185, 0.100, 1.20
        face_tone, sign_tone = -0.27, 0.22
    else:
        ridges, r_reed, r_rim = 110, 0.915, 0.80
        ring_r, ring_w = 0.725, 0.011
        weight, bar, s_scale = 0.150, 0.070, 1.14
        face_tone, sign_tone = -0.15, 0.11

    in_reed = smoothstep(r_reed - 0.004, r_reed + 0.004, r)
    in_rim = smoothstep(r_rim - 0.004, r_rim + 0.004, r) * (1 - in_reed)
    in_face = 1 - smoothstep(r_rim - 0.004, r_rim + 0.004, r)

    # --- how far each part sticks out (in dots) ---
    mid, halfw = (r_reed + r_rim) / 2, (r_reed - r_rim) / 2
    u = np.clip((r - mid) / halfw, -1, 1)
    rim_h = np.cos(u * math.pi / 2) ** 0.8 * (0.050 if small else 0.042) * R
    height = rim_h * (np.abs((r - mid) / halfw) < 1)
    if ring_w:
        height = height + np.exp(-((r - ring_r) / ring_w) ** 2) * 0.012 * R
    # The edge band is a touch lower than the rim and rounds off at the very outside.
    height = height + in_reed * 0.02 * R * (1 - smoothstep(0.955, 1.0, r))

    sign = dollar_mask(px, c, c, R * s_scale, weight, bar)
    bevel = (0.016 if small else 0.013) * R
    sign_soft = blur(sign, bevel)
    sign_h = smoothstep(0.08, 0.92, sign_soft) * bevel * (3.4 if small else 3.0)
    height = height + sign_h
    on_sign = smoothstep(0.42, 0.58, sign_soft)

    lit, glint = lighting(height, shine=30.0)

    # --- tone: a number 0..1 that the gold colour scale turns into colour ---
    tone = np.full_like(r, 0.60)

    # Face: darker brushed gold with a soft diagonal band of light.
    d = (dx + dy) / math.sqrt(2)  # runs from the top left to the bottom right
    face = face_tone - 0.085 * d
    face = face + 0.13 * np.exp(-((d + 0.30) / 0.24) ** 2)
    if not small:
        face = face + 0.05 * np.exp(-((d - 0.17) / 0.045) ** 2)
        # Brushed look: very fine straight streaks, all lying the same way.
        streak = rng.normal(0, 1, 4096)
        kernel = np.ones(5) / 5
        streak = np.convolve(streak, kernel, mode="same")
        idx = np.clip(((d + 1.2) / 2.4 * 4095), 0, 4095).astype(int)
        face = face + 0.020 * streak[idx]
        # ...and a faint grain so it does not look like plastic.
        face = face + rng.normal(0, 0.010, r.shape)
    # A glossy patch over the upper left of the face, ending in a soft curved edge.
    gloss = 1 - smoothstep(0.97, 1.03, np.hypot(dx + 0.52, dy + 0.62) / 1.0)
    face = face + (0.035 if small else 0.045) * gloss
    tone = tone + in_face * face

    # Rim and edge: a slow light-to-dark sweep around the coin, like polished metal.
    th_l = math.atan2(LIGHT[1], LIGHT[0])
    sweep = 0.10 * np.cos(th - th_l) + 0.05 * np.cos(2 * (th - th_l) + 0.6)
    tone = tone + (in_rim + in_reed) * sweep

    # Reeded edge: many fine ridges, light on one side and dark on the other.
    wave = np.cos(ridges * th)
    ridge = np.tanh(2.2 * wave)
    tone = tone + in_reed * ((0.09 if small else 0.13) * ridge - 0.07)
    # A dark groove between the ridged edge and the rim, and one at the rim's inside.
    tone = tone - 0.20 * np.exp(-((r - r_reed) / (0.012 if small else 0.007)) ** 2)
    tone = tone - 0.16 * np.exp(-((r - r_rim) / (0.014 if small else 0.008)) ** 2)
    # The outermost hairline goes deep gold so the coin has a crisp outline.
    tone = tone - 0.30 * smoothstep(0.972, 1.0, r)

    # The $: brighter than the face, with its shadow falling down and to the right.
    off = (0.030 if small else 0.024) * R
    shadow = shift(blur(sign, bevel * 1.6), off, off)
    tone = tone - in_face * (1 - on_sign) * shadow * (0.36 if small else 0.32)
    # A thin dark line hugging the $ keeps it readable when the coin is tiny.
    hug = blur(sign, bevel * 0.9)
    tone = tone - in_face * (1 - on_sign) * smoothstep(0.05, 0.5, hug) * (0.16 if small else 0.05)
    tone = tone + on_sign * (sign_tone - 0.05 * d)

    tone = tone + lit * (0.60 if small else 0.62) + glint * 0.9

    alpha = 1 - smoothstep(1 - 1.5 / R * SS / 4, 1 + 1.5 / R * SS / 4, r)
    return to_image(GOLD(tone), alpha, (size, size))


def draw_stack(coin_small: Image.Image, count: int) -> Image.Image:
    """Small coins overlapping sideways: the front coin on the left, the rest peeking out."""
    h = coin_small.height
    step = round(h * 0.34)
    w = h + step * (count - 1)
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    # A soft dark edge on each coin that sits on top, so the coins do not melt together.
    a = np.asarray(coin_small, dtype=np.float64)[..., 3] / 255.0
    pad = Image.new("L", (h + 12, h + 12), 0)
    pad.paste(Image.fromarray((a * 255).astype(np.uint8)), (6, 6))
    shade = np.asarray(pad.filter(ImageFilter.GaussianBlur(2.2)), dtype=np.float64) / 255.0
    shade_im = Image.fromarray(
        np.dstack([np.zeros_like(shade)] * 3 + [shade * 150]).astype(np.uint8), "RGBA")
    for i in range(count - 1, -1, -1):  # back coin first
        if i < count - 1:
            # Only darken where there is already a coin behind.
            behind = out.split()[3]
            layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            layer.paste(shade_im, (i * step - 6 + 3, -6 + 1))
            la = Image.composite(layer.split()[3], Image.new("L", (w, h), 0), behind)
            layer.putalpha(la)
            out = Image.alpha_composite(out, layer)
        tile = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        tile.paste(coin_small, (i * step, 0))
        out = Image.alpha_composite(out, tile)
    return out


# ------------------------------------------------------------------ crown ---

CROWN_W, CROWN_H = 512, 336
CROWN_TOP = 58  # the crown is planned on a taller sheet; this many dots of empty top are cut off


def draw_crown() -> Image.Image:
    W, H = CROWN_W * SS, CROWN_H * SS
    x, y = grid(W, H)
    X, Y = x / SS, y / SS + CROWN_TOP  # work in final-picture dots

    tips = [(44, 150), (148, 116), (256, 98), (364, 116), (468, 150)]
    valleys = [(140, 232), (217, 222), (295, 222), (372, 232)]
    base_l, base_r = (74, 336), (438, 336)
    poly = [base_l, tips[0]]
    for i in range(4):
        poly += [valleys[i], tips[i + 1]]
    poly += [base_r]

    def mask_of(draw_fn) -> np.ndarray:
        im = Image.new("L", (W, H), 0)
        draw_fn(ImageDraw.Draw(im))
        return np.asarray(im, dtype=np.float64) / 255.0

    body = mask_of(lambda d: d.polygon([(px * SS, (py - CROWN_TOP) * SS) for px, py in poly], fill=255))
    # Round the sharp corners a little (blur, then cut again).
    body = smoothstep(0.35, 0.65, blur(body, 3.0 * SS))

    # The band along the bottom, bent a little as if seen from just above.
    u = (X - 256) / 196.0
    bend = 1 - np.clip(u, -1, 1) ** 2
    band_top, band_bot = 296 + 14 * bend, 356 + 18 * bend
    band = ((Y > band_top) & (Y < band_bot) & (np.abs(u) < 1)).astype(np.float64)
    band = smoothstep(0.35, 0.65, blur(band, 2.5 * SS))
    body = body * (Y < band_bot - 4)

    # --- height map ---
    b = 5.0 * SS
    height = smoothstep(0.05, 0.95, blur(body, b)) * b * 2.6
    # Each spike has a ridge down its middle: left half catches the light, right half is shaded.
    axes = [((tx, ty), (bx, 330)) for (tx, ty), bx in zip(tips, [104, 178, 256, 334, 408])]
    dist = np.full_like(X, 1e9)
    for (tx, ty), (bx, by) in axes:
        vx, vy = bx - tx, by - ty
        t = np.clip(((X - tx) * vx + (Y - ty) * vy) / (vx * vx + vy * vy), 0, 1)
        dist = np.minimum(dist, np.hypot(X - (tx + t * vx), Y - (ty + t * vy)))
    height = height + body * (0.36 * (90 - np.minimum(dist, 90)) * SS)
    # The band sits proud of the body, with a raised bead line along its top and bottom.
    band_h = smoothstep(0.05, 0.95, blur(band, 4.0 * SS)) * 4.0 * SS * 3.0
    v = (Y - band_top) / (band_bot - band_top)  # 0 at the band's top, 1 at its bottom
    beads = np.exp(-((v - 0.13) / 0.07) ** 2) + np.exp(-((v - 0.87) / 0.07) ** 2)
    band_h = band_h + band * beads * 5.5 * SS
    height = height * (1 - band) + band_h

    lit, glint = lighting(height, shine=26.0)

    tone = np.full_like(X, 0.57)
    # The crown is round: lighter left of centre, darker towards the far sides.
    tone = tone + 0.10 * np.exp(-((u + 0.30) / 0.30) ** 2) - 0.13 * np.clip(np.abs(u) - 0.25, 0, 1) ** 1.5
    tone = tone - 0.05 * (Y - 200) / 200  # a little darker lower down
    tone = tone + band * (0.03 + 0.07 * np.exp(-((u + 0.36) / 0.16) ** 2) - 0.10 * np.clip(u, 0, 1) ** 2)
    # A streak of shine across the spikes.
    dd = (X + Y * 0.8)
    tone = tone + (1 - band) * 0.07 * np.exp(-((dd - 395) / 26) ** 2)
    tone = tone + lit * 0.74 + glint * 0.30
    # A crisp bright line down the ridge of every spike, and more glow towards the tips.
    tone = tone + (1 - band) * (0.20 * np.exp(-(dist / 1.5) ** 2) + 0.05 * np.clip((250 - Y) / 130, 0, 1))
    # The band throws a thin shadow up onto the body.
    tone = tone - (1 - band) * 0.22 * np.exp(-np.clip(band_top - Y, 0, None) / 5.0) * (np.abs(u) < 1)

    rgb = GOLD(tone)
    alpha = np.maximum(body, band)

    def ball(cx: float, cy: float, rad: float, ramp, base: float = 0.56, ring: float = 0.0):
        """A shiny ball: gold for the tips, coloured for round jewels (with a gold ring)."""
        nonlocal rgb, alpha
        if ring:
            # Gold setting around a jewel.
            rr = np.hypot(X - cx, Y - cy)
            m = 1 - smoothstep(rad + ring - 0.6, rad + ring + 0.6, rr)
            prof = np.cos(np.clip((rr - rad - ring / 2) / (ring / 2 + 1.5), -1, 1) * math.pi / 2)
            nxr, nyr = (X - cx) / np.maximum(rr, 1e-6), (Y - cy) / np.maximum(rr, 1e-6)
            side = np.clip((rr - rad - ring / 2) / (ring / 2), -1, 1)
            l_ring = (nxr * LIGHT[0] + nyr * LIGHT[1]) * side
            t_ring = 0.50 + 0.36 * l_ring + 0.10 * prof
            # Drop shadow of the setting on the band.
            sh = 1 - smoothstep(rad + ring, rad + ring + 5, np.hypot(X - cx - 2.2, Y - cy - 2.6))
            rgb = rgb * (1 - 0.38 * sh[..., None] * (1 - m[..., None]))
            rgb = rgb * (1 - m[..., None]) + GOLD(t_ring) * m[..., None]
            alpha = np.maximum(alpha, m)
        rr = np.hypot(X - cx, Y - cy)
        m = 1 - smoothstep(rad - 0.6, rad + 0.6, rr)
        nz = np.sqrt(np.clip(1 - (rr / rad) ** 2, 0, 1))
        nx, ny = (X - cx) / rad, (Y - cy) / rad
        diff = nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]
        spec = np.clip(nx * HALF[0] + ny * HALF[1] + nz * HALF[2], 0, 1) ** 28
        t = base + 0.36 * (diff - 0.45) + 0.55 * spec
        # A little bounced light on the dark side makes it look round, not flat.
        t = t + 0.10 * np.clip(-(nx * LIGHT[0] + ny * LIGHT[1]) - 0.45, 0, 1) * (1 - nz)
        t = t - 0.22 * smoothstep(0.86, 1.0, rr / rad)
        rgb = rgb * (1 - m[..., None]) + ramp(t) * m[..., None]
        alpha = np.maximum(alpha, m)

    # Gold balls on the five tips (the middle one a bit bigger).
    for i, (tx, ty) in enumerate(tips):
        rad = 23 if i == 2 else 20
        lean = (tx - 256) / 210.0
        ball(tx + lean * 4, ty - 5, rad, GOLD, base=0.60)

    # Round jewels on the band, following its bend.
    def band_mid(px: float) -> float:
        uu = (px - 256) / 196.0
        bb = 1 - uu * uu
        return (296 + 14 * bb + 356 + 18 * bb) / 2

    for px_, colour, rad in [(112, "green", 12.0), (182, "blue", 13.0), (256, "red", 15.5),
                             (330, "blue", 13.0), (400, "green", 12.0)]:
        ball(px_, band_mid(px_), rad, JEWELS[colour], base=0.50, ring=4.5)

    # The big blue diamond in the middle of the crown.
    gx, gy, hw, hh = 256.0, 228.0, 27.0, 36.0
    k = np.abs(X - gx) / hw + np.abs(Y - gy) / hh  # 1 on the diamond's edge
    setting = 1 - smoothstep(1.24 - 0.02, 1.24 + 0.02, k)
    gem = 1 - smoothstep(1.0 - 0.02, 1.0 + 0.02, k)
    sh = 1 - smoothstep(1.24, 1.42, np.abs(X - gx - 2.5) / hw + np.abs(Y - gy - 3) / hh)
    rgb = rgb * (1 - 0.40 * sh[..., None] * (1 - setting[..., None]))
    # Gold setting: lit on its top-left sides, dark on its bottom-right sides.
    sx, sy = np.sign(X - gx) / hw, np.sign(Y - gy) / hh
    sn = np.hypot(sx, sy)
    edge_l = (sx / sn) * LIGHT[0] + (sy / sn) * LIGHT[1]
    t_set = 0.52 + 0.30 * edge_l * np.where(k > 1.12, 1.0, -1.0)
    rgb = rgb * (1 - setting[..., None]) + GOLD(t_set) * setting[..., None]
    # Cut faces: four around the outside, one flat "table" in the middle.
    facet = np.where(Y < gy, np.where(X < gx, 0.80, 0.58), np.where(X < gx, 0.50, 0.30))
    facet = facet + 0.10 * (1 - k)
    table = 1 - smoothstep(0.50 - 0.02, 0.50 + 0.02, k)
    t_table = 0.66 - 0.16 * ((X - gx) / hw + (Y - gy) / hh)
    t_gem = facet * (1 - table) + t_table * table
    # Thin bright lines where the faces meet.
    seam = np.exp(-(np.abs(X - gx) / 1.1) ** 2) + np.exp(-(np.abs(Y - gy) / 1.1) ** 2)
    t_gem = t_gem + 0.16 * seam * (1 - table) + 0.14 * np.exp(-((k - 0.50) / 0.035) ** 2)
    # A white glint near the top left.
    t_gem = t_gem + 0.75 * np.exp(-(((X - gx + 7) / 4.5) ** 2 + ((Y - gy + 11) / 6.5) ** 2))
    rgb = rgb * (1 - gem[..., None]) + JEWELS["blue"](t_gem) * gem[..., None]
    alpha = np.maximum(alpha, setting)

    return to_image(rgb, alpha, (CROWN_W, CROWN_H))


# ---------------------------------------------------------------- sparkle ---

def draw_sparkle(size: int = 128) -> Image.Image:
    px = size * SS
    x, y = grid(px, px)
    dx, dy = (x - px / 2) / (px / 2), (y - px / 2) / (px / 2)
    ax, ay = np.abs(dx), np.abs(dy)
    r = np.hypot(dx, dy)
    # A four-point star: thin arms that pinch in towards the middle.
    star = np.sqrt(ax) + np.sqrt(ay)  # 1 on the star's outline
    core = 1 - smoothstep(0.80, 0.98, star)
    arms = np.exp(-(ay / (0.035 + 0.02 * (1 - ax))) ** 2) * (1 - smoothstep(0.55, 0.97, ax))
    arms = np.maximum(arms, np.exp(-(ax / (0.035 + 0.02 * (1 - ay))) ** 2) * (1 - smoothstep(0.55, 0.97, ay)))
    glow = np.exp(-(r / 0.30) ** 2) * 0.55 + np.exp(-(r / 0.55) ** 2) * 0.16
    alpha = np.clip(np.maximum(core, arms * 0.9) + glow * (1 - core), 0, 1)
    alpha = alpha * (1 - smoothstep(0.90, 1.0, np.maximum(ax, ay)))
    # White in the middle, warming to pale gold at the tips and in the glow.
    warm = np.clip(r / 0.75, 0, 1) * (1 - 0.5 * core) + 0.35 * (1 - core)
    warm = np.clip(warm, 0, 1)[..., None]
    rgb = np.array([255, 255, 255]) * (1 - warm) + np.array(hex_rgb("#FFE9A6")) * warm
    return to_image(rgb, alpha, (size, size))


# ---------------------------------------------------------------- preview ---

def write_preview(path: Path, pics: dict[str, Image.Image]) -> None:
    """One sheet with everything on the app's dark background, to judge the art by eye."""
    sheet = Image.new("RGBA", (1400, 900), APP_DARK + (255,))

    def put(im: Image.Image, xy: tuple[int, int], size: tuple[int, int] | None = None, resample=Image.LANCZOS):
        if size:
            im = im.resize(size, resample)
        sheet.alpha_composite(im, xy)

    put(pics["coin"], (40, 40))
    put(pics["sparkle"], (20, 30), (90, 90))
    put(pics["sparkle"], (440, 440), (64, 64))
    put(pics["crown"], (600, 40))
    put(pics["sparkle"], (1150, 60))
    put(pics["coin-small"], (1150, 230))
    put(pics["coin-stack-2"], (40, 600))
    put(pics["coin-stack-3"], (220, 600))
    put(pics["coin-stack-4"], (430, 600))
    # The small coin at the sizes the app really uses...
    xx = 40
    for s in (20, 28, 40, 48, 64):
        put(pics["coin-small"], (xx, 740), (s, s))
        xx += s + 24
    put(pics["crown"], (xx, 740), (64, round(64 * CROWN_H / CROWN_W)))
    for n in (2, 3, 4):
        st = pics[f"coin-stack-{n}"]
        xx += 90
        put(st, (xx, 746), (round(st.width * 36 / 96), 36))
    # ...and blown up 8x (blocky on purpose) to check it still reads as a $ coin.
    for s, xy in ((20, (700, 480)), (28, (900, 480))):
        tiny = Image.new("RGBA", (s, s), APP_DARK + (255,))
        tiny.alpha_composite(pics["coin-small"].resize((s, s), Image.LANCZOS))
        put(tiny, xy, (s * 8, s * 8), Image.NEAREST)
    # The crown above a profile photo, as on the profile mockup.
    d = ImageDraw.Draw(sheet)
    cx, cy = 1260, 620
    d.ellipse([cx - 78, cy - 78, cx + 78, cy + 78], fill=(245, 197, 66, 255))
    d.ellipse([cx - 70, cy - 70, cx + 70, cy + 70], fill=APP_DARK + (255,))
    d.ellipse([cx - 64, cy - 64, cx + 64, cy + 64], fill=(249, 115, 22, 255))
    put(pics["crown"], (cx - 36, cy - 124), (72, round(72 * CROWN_H / CROWN_W)))
    path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(path, optimize=True)


# ------------------------------------------------------------------- main ---

def main(argv: list[str]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    pics: dict[str, Image.Image] = {
        "coin": draw_coin(512, small=False),
        "coin-small": draw_coin(96, small=True),
        "crown": draw_crown(),
        "sparkle": draw_sparkle(128),
    }
    for n in (2, 3, 4):
        pics[f"coin-stack-{n}"] = draw_stack(pics["coin-small"], n)
    for name, im in pics.items():
        im.save(OUT / f"{name}.png", optimize=True)
        print(f"wrote assets/coins/{name}.png  {im.width}x{im.height}")
    if "--preview" in argv:
        target = Path(argv[argv.index("--preview") + 1])
        write_preview(target if target.is_absolute() else Path.cwd() / target, pics)
        print(f"wrote preview {target}")


if __name__ == "__main__":
    main(sys.argv[1:])
