#!/usr/bin/env python3
"""Makes the small repeating pictures the journal is drawn with (assets/journal/*.png).

Everything is made here from random numbers and simple lines - nothing is copied from anywhere.
Run:  python3 scripts/make-journal-textures.py     (needs Pillow + numpy)

  leather.png   dark speckles, laid over the cover colour (the four leather covers)
  cloth.png     a fine weave (denim and forest cloth)
  marble.png    cream blotches on black (the school marble cover)
  grid.png      small squares (the old computer cover)
  dots.png      the dots on the paper
Each comes in three sizes (plain, @2x, @3x) so it is sharp on every phone.
"""
from pathlib import Path
import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parent.parent / 'assets' / 'journal'
OUT.mkdir(parents=True, exist_ok=True)


def smooth_noise(size, feature, seed, octaves=3):
    """Soft random blobs about `feature` pixels wide, that join up at the edges (so the picture can repeat)."""
    rng = np.random.default_rng(seed)
    fy = np.fft.fftfreq(size)[:, None]
    fx = np.fft.fftfreq(size)[None, :]
    total = np.zeros((size, size))
    amp = 1.0
    for _ in range(octaves):
        white = rng.standard_normal((size, size))
        blur = np.exp(-2 * (np.pi ** 2) * (feature ** 2) * (fx ** 2 + fy ** 2))
        layer = np.real(np.fft.ifft2(np.fft.fft2(white) * blur))
        layer /= layer.std() + 1e-9
        total += layer * amp
        amp *= 0.5
        feature /= 2
    total -= total.min()
    return total / total.max()


def save(name, rgba_for_scale):
    for scale in (1, 2, 3):
        image = Image.fromarray(rgba_for_scale(scale), 'RGBA')
        image.save(OUT / (f'{name}.png' if scale == 1 else f'{name}@{scale}x.png'), optimize=True)


def leather(scale):
    size = 120 * scale
    n = smooth_noise(size, 0.75 * scale, seed=4, octaves=2)
    alpha = np.clip((n - 0.48) * 3.0, 0, 1) * 0.5
    out = np.zeros((size, size, 4), np.uint8)
    out[..., 3] = (alpha * 255).astype(np.uint8)
    return out


def marble(scale):
    size = 150 * scale
    n = smooth_noise(size, 9 * scale, seed=11, octaves=3)
    alpha = np.clip((n - 0.5) * 14, 0, 1)
    out = np.zeros((size, size, 4), np.uint8)
    out[..., 0], out[..., 1], out[..., 2] = 242, 240, 230
    out[..., 3] = (alpha * 255).astype(np.uint8)
    return out


def cloth(scale):
    size = 30 * scale
    out = np.zeros((size, size, 4), np.uint8)
    step = 3 * scale
    for i in range(0, size, step):
        out[:, i:i + scale] = (255, 255, 255, 34)    # light threads going down
        out[i:i + scale, :] = (0, 0, 0, 51)          # dark threads going across
    return out


def grid(scale):
    size = 36 * scale
    out = np.zeros((size, size, 4), np.uint8)
    step = 9 * scale
    for i in range(0, size, step):
        out[:, i:i + scale] = (0, 0, 0, 34)
        out[i:i + scale, :] = (0, 0, 0, 34)
    return out


def dots(scale):
    cell, big = 20, 4                      # one dot every 20 points
    size = cell * scale * big
    yy, xx = np.mgrid[0:size, 0:size] / big
    c = cell * scale
    d = np.hypot((xx % c) - c / 2, (yy % c) - c / 2)
    alpha = np.clip(1.3 * scale - d + 0.5, 0, 1) * 0.4
    a = alpha.reshape(cell * scale, big, cell * scale, big).mean(axis=(1, 3))
    tile = np.zeros((cell * scale, cell * scale, 4), np.uint8)
    tile[..., 0], tile[..., 1], tile[..., 2] = 0x4a, 0x40, 0x2c
    tile[..., 3] = (a * 255).astype(np.uint8)
    return np.tile(tile, (4, 4, 1))


for name, maker in (('leather', leather), ('marble', marble), ('cloth', cloth), ('grid', grid), ('dots', dots)):
    save(name, maker)
print('made', sorted(p.name for p in OUT.glob('*.png')))
