# Turns the owner's Glimpse icon (a white googly eye, a wink and three little lines on black) into every
# picture the app needs: the iPhone icon, the Android icon layers, the splash, the favicon, the notification
# icon, the eye alone (welcome screen, QR code) and the "glimpse" word as a logo.
# Run from the project folder:  python3 -I scripts/make-glimpse-assets.py [preview-folder]   (needs Pillow + numpy)
# Source: assets/brand/glimpse-icon.png (1024 × 1024, black background). The drawing in it sits up and to the
# right, so this script finds it and puts it in the middle.
# The old Peekaboo pictures are made by scripts/make-brand-assets.py; don't run that one any more, it would
# put the old pink icon back.
import os
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = sys.argv[1] if len(sys.argv) > 1 else None
img = f'{repo}/assets/images'
src = Image.open(f'{repo}/assets/brand/glimpse-icon.png').convert('RGB')
a = np.asarray(src).astype(float)
H, W = a.shape[:2]

# ---- find the drawing and make a see-through copy of it ----------------------------------------------------
v = a.max(2)
ys, xs = np.where(v > 8)
x0, y0, x1, y1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
print('drawing', (x0, y0, x1, y1))

# The background is the black that touches the edge. The pupil is black too, but it is closed in by the eye,
# so it stays.
dark = v <= 6
fill = Image.fromarray((dark * 255).astype(np.uint8)).copy()
ImageDraw.floodfill(fill, (0, 0), 128)  # the corner is background; fill every dark pixel joined to it
outside = np.asarray(fill) == 128
# Soft edges next to the background are a mix of black and either white (eye, wink, lines) or the grey ring.
grow = Image.fromarray((outside * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(7))
near = (np.asarray(grow) > 127) & ~outside
brightest = np.asarray(Image.fromarray(v.astype(np.uint8)).filter(ImageFilter.MaxFilter(7))).astype(float)
rgba = np.zeros((H, W, 4), float)
rgba[..., :3] = a
rgba[..., 3] = 255
rgba[outside, 3] = 0
white_edge = near & (brightest > 150)
grey_edge = near & ~white_edge
ring = float(np.median(a[540, 200:235].max(1)))  # the grey ring's colour
rgba[white_edge, :3] = 255
rgba[white_edge, 3] = np.clip(v[white_edge] / 255 * 255, 0, 255)
rgba[grey_edge, :3] = ring
rgba[grey_edge, 3] = np.clip(v[grey_edge] / ring * 255, 0, 255)
glyph = Image.fromarray(rgba.astype(np.uint8), 'RGBA').crop((x0, y0, x1, y1))
gw, gh = glyph.size

def centred(layer, size, longest, bg=(0, 0, 0, 0)):
    """The drawing scaled so its longest side is `longest` px, in the middle of a size × size square."""
    k = longest / max(layer.size)
    s = layer.resize((round(layer.width * k), round(layer.height * k)), Image.LANCZOS)
    canvas = Image.new('RGBA', (size, size), bg)
    canvas.alpha_composite(s, ((size - s.width) // 2, (size - s.height) // 2))
    return canvas

# ---- iPhone icon: black square, the drawing in the middle (no see-through, Apple wants none) ---------------
icon = centred(glyph, 1024, 780, (0, 0, 0, 255)).convert('RGB')
icon.save(f'{img}/icon.png')

# ---- Android: plain black background + the drawing inside the safe circle ----------------------------------
Image.new('RGB', (1024, 1024), (0, 0, 0)).save(f'{img}/android-icon-background.png')
# The launcher may cut the icon to a circle of 66% of the width: the drawing's corners must stay inside it.
safe = 1024 * 72 / 108 / 2 * 0.95
fit = 2 * safe / np.hypot(gw, gh) * max(gw, gh)
centred(glyph, 1024, fit).save(f'{img}/android-icon-foreground.png')

# Themed icon + notification icon: only the white parts, as white on see-through.
mono = np.asarray(glyph).astype(float).copy()
bright = mono[..., :3].max(2)
mono[..., 3] = np.where(bright > 100, mono[..., 3], 0) * np.clip((bright - 60) / 140, 0, 1)
mono[..., :3] = 255
mono_img = Image.fromarray(mono.astype(np.uint8), 'RGBA')
centred(mono_img, 1024, fit).save(f'{img}/android-icon-monochrome.png')
centred(mono_img, 96, 80).save(f'{img}/notification-icon.png')

# ---- the eye alone (welcome screen, Glimpse+ screen, middle of the QR code) --------------------------------
glyph.resize((600, round(600 * gh / gw)), Image.LANCZOS).save(f'{img}/logo-eyes.png')

# ---- the "glimpse" word as a logo: white letters for dark backgrounds, black for light ones ----------------
font_path = '/usr/share/fonts/opentype/inter/InterDisplay-ExtraBold.otf'
font = ImageFont.truetype(font_path, 400)
word = 'glimpse'
box = font.getbbox(word)
pad = 24
def wordmark(colour):
    w, h = box[2] - box[0] + 2 * pad, box[3] - box[1] + 2 * pad
    pic = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(pic).text((pad - box[0], pad - box[1]), word, font=font, fill=colour)
    return pic.resize((round(w * 240 / h), 240), Image.LANCZOS)
white_wm = wordmark((255, 255, 255, 255))
white_wm.save(f'{img}/wordmark-white.png')
# (the file keeps its old name "navy"; the letters are black now, to match the black and white look)
wordmark((0, 0, 0, 255)).save(f'{img}/wordmark-navy.png')
print('wordmark size', white_wm.size)

# ---- splash: the eye with the word under it, on a see-through background -----------------------------------
eye = glyph.resize((600, round(600 * gh / gw)), Image.LANCZOS)
wmk = white_wm.resize((520, round(520 * white_wm.height / white_wm.width)), Image.LANCZOS)
splash = Image.new('RGBA', (800, eye.height + 90 + wmk.height), (0, 0, 0, 0))
splash.alpha_composite(eye, ((800 - eye.width) // 2, 0))
splash.alpha_composite(wmk, ((800 - wmk.width) // 2, eye.height + 90))
splash.save(f'{img}/splash-icon.png')
print('splash size', splash.size)

# ---- favicon: the icon with rounded corners -----------------------------------------------------------------
fav = icon.resize((256, 256), Image.LANCZOS).convert('RGBA')
fm = Image.new('L', (256, 256), 0)
ImageDraw.Draw(fm).rounded_rectangle((0, 0, 255, 255), radius=58, fill=255)
fav.putalpha(fm)
fav.save(f'{img}/favicon.png')

# ---- the "Classic" picture on the App icon screen is the normal icon -----------------------------------------
icon.resize((180, 180), Image.LANCZOS).save(f'{repo}/assets/icons/preview/classic.png')

# ---- a preview sheet to look at everything (only when a folder is given) -----------------------------------
if not out:
    sys.exit(0)
sheet = Image.new('RGB', (1500, 900), (60, 60, 70))
d = ImageDraw.Draw(sheet)
sheet.paste(icon.resize((300, 300)), (40, 40))
fg = Image.open(f'{img}/android-icon-foreground.png').resize((300, 300))
bgp = Image.new('RGBA', (300, 300), (0, 0, 0, 255)); bgp.alpha_composite(fg)
cm = Image.new('L', (300, 300), 0); ImageDraw.Draw(cm).ellipse((50, 50, 250, 250), fill=255)
circ = Image.new('RGB', (300, 300), (60, 60, 70)); circ.paste(bgp.convert('RGB'), mask=cm)
sheet.paste(circ, (380, 40))
mono_p = Image.new('RGB', (300, 300), (40, 70, 60)); mono_p.paste((230, 240, 230), mask=Image.open(f'{img}/android-icon-monochrome.png').resize((300, 300)).split()[3])
sheet.paste(mono_p, (720, 40))
sp = Image.open(f'{img}/splash-icon.png'); sp = sp.resize((300, round(300 * sp.height / sp.width)))
dk = Image.new('RGB', (340, 340), (0, 0, 0)); dk.paste(sp, (20, (340 - sp.height) // 2), sp); sheet.paste(dk, (1080, 20))
light = Image.new('RGB', (1420, 220), (255, 255, 255))
nv = Image.open(f'{img}/wordmark-navy.png'); nv = nv.resize((round(nv.width * 100 / nv.height), 100)); light.paste(nv, (40, 60), nv)
ey = Image.open(f'{img}/logo-eyes.png'); ey = ey.resize((round(ey.width * 180 / ey.height), 180)); light.paste(ey, (900, 20), ey)
sheet.paste(light, (40, 400))
ww = Image.open(f'{img}/wordmark-white.png'); ww = ww.resize((round(ww.width * 100 / ww.height), 100))
blk = Image.new('RGB', (700, 200), (0, 0, 0)); blk.paste(ww, (40, 50), ww); sheet.paste(blk, (40, 660))
nt = Image.open(f'{img}/notification-icon.png'); nb = Image.new('RGB', (96, 96), (80, 80, 90)); nb.paste((255, 255, 255), mask=nt.split()[3]); sheet.paste(nb.resize((192, 192)), (800, 660))
for text, pos in [('iOS icon', (40, 350)), ('Android (circle)', (380, 350)), ('Android themed', (720, 350)), ('Splash', (1080, 365))]:
    d.text(pos, text, fill=(230, 230, 230))
sheet.save(f'{out}/glimpse-preview.png')
