# Makes the small see-through pictures the film cameras lay over a photo (src/components/camera/FilmLayers.tsx):
#
#   assets/film/grain.png       128 × 128, repeats: film grain (light and dark specks)
#   assets/film/vignette.png    512 × 512, stretched: dark edges and corners, clear in the middle
#   assets/film/scratches.png   256 × 512, repeats: thin light scratches and a few dust specks (Old Film)
#   assets/film/pixel-grid.png  6 × 6, repeats: a faint grid that makes the photo look chunky (Webcam 03, Pixelo)
#
# Run from the project folder:  python3 -I scripts/make-film-textures.py   (needs Pillow)
# Always draws the same pictures (fixed random seed), so running it again changes nothing.
# These ship inside the app update (they are plain pictures, no new app build needed).
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out_dir = os.path.join(repo, 'assets', 'film')
os.makedirs(out_dir, exist_ok=True)
rng = random.Random(2126)


def grain():
    size = 128
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    px = img.load()
    for y in range(size):
        for x in range(size):
            v = rng.gauss(0, 1)
            if abs(v) < 0.35:
                continue
            shade = 255 if v > 0 else 0
            alpha = min(255, int(abs(v) * 70))
            px[x, y] = (shade, shade, shade, alpha)
    img.save(os.path.join(out_dir, 'grain.png'), optimize=True)


def vignette():
    size = 512
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    px = img.load()
    c = (size - 1) / 2
    for y in range(size):
        for x in range(size):
            # 0 in the middle, 1 at the middle of an edge, about 1.41 in a corner.
            d = math.hypot((x - c) / c, (y - c) / c)
            t = max(0.0, min(1.0, (d - 0.55) / 0.85))
            px[x, y] = (0, 0, 0, int(255 * t * t * (3 - 2 * t)))
    img.save(os.path.join(out_dir, 'vignette.png'), optimize=True)


def scratches():
    w, h = 256, 512
    img = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    for _ in range(5):
        x = rng.uniform(0, w)
        top = rng.uniform(-h * 0.2, h * 0.5)
        length = rng.uniform(h * 0.3, h * 1.1)
        drift = rng.uniform(-6, 6)
        draw.line([(x, top), (x + drift, top + length)], fill=(255, 250, 235, rng.randint(50, 110)), width=1)
    for _ in range(18):
        x, y = rng.uniform(0, w), rng.uniform(0, h)
        r = rng.uniform(0.6, 1.8)
        shade = 255 if rng.random() < 0.5 else 20
        draw.ellipse([x - r, y - r, x + r, y + r], fill=(shade, shade, shade, rng.randint(60, 140)))
    img = img.filter(ImageFilter.GaussianBlur(0.4))
    img.save(os.path.join(out_dir, 'scratches.png'), optimize=True)


def pixel_grid():
    size = 6
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.line([(size - 1, 0), (size - 1, size - 1)], fill=(0, 0, 0, 90))
    draw.line([(0, size - 1), (size - 1, size - 1)], fill=(0, 0, 0, 90))
    img.save(os.path.join(out_dir, 'pixel-grid.png'), optimize=True)


grain()
vignette()
scratches()
pixel_grid()
print('Wrote', ', '.join(sorted(os.listdir(out_dir))))
