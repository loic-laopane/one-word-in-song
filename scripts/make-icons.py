"""Icônes Android et écran de démarrage à partir du logo (assets/logo.png, carré aux coins arrondis
posés sur du noir).
Usage : python3 scripts/make-icons.py, puis python3 scripts/make-splash.py (écrans de démarrage natifs).

- ic_launcher : le logo tel quel, coins arrondis transparents (anciens lanceurs) ;
- ic_launcher_round : le logo rogné en cercle ;
- icône adaptative (Android 8+) : le logo plein cadre au premier plan (coins noirs remplacés par le
  fond voisin, le lanceur découpe sa forme), fond flouté du même visuel ;
- src/assets/splash.jpg : le logo au centre d'un fond violet, pour l'écran de démarrage."""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RES = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res')
DENSITIES = {'ldpi': 36, 'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}

src = Image.open(os.path.join(ROOT, 'assets', 'logo.png')).convert('RGB')
W, H = src.size

# Coins : le logo est un carré aux coins arrondis sur du noir. Rayon mesuré sur la diagonale (premier
# pixel clair depuis l'angle : à r·(1 − 1/√2) pour un coin de rayon r), puis masque dessiné (le noir des
# contours du dessin touche parfois le bord : pas de remplissage par couleur).
lum = np.asarray(src.convert('L')).astype(int)


def corner(ys, xs):
    # Premier pixel clair sur la diagonale depuis un angle ; aucun noir : logo plein cadre.
    return next((i for i, (y, x) in enumerate(zip(ys, xs)) if lum[y, x] > 40), 0)


n = min(W, H) // 2
# Le dessin touche parfois un angle (diagonale plus longue) : on garde la plus courte des quatre.
diag = min(corner(range(n), range(n)), corner(range(n), range(W - 1, W - 1 - n, -1)),
           corner(range(H - 1, H - 1 - n, -1), range(n)), corner(range(H - 1, H - 1 - n, -1), range(W - 1, W - 1 - n, -1)))
radius = round(diag / (1 - 2 ** -0.5)) + 2 if diag else 0
big = Image.new('L', (W * 4, H * 4), 0)
ImageDraw.Draw(big).rounded_rectangle((4, 4, W * 4 - 5, H * 4 - 5), radius=radius * 4, fill=255)
alpha = big.resize((W, H), Image.LANCZOS)
outside = np.asarray(alpha) < 250
rounded = src.copy()
rounded.putalpha(alpha)

# Coins remplis par le fond voisin (diffusion), pour les formes que le lanceur découpe.
px = np.asarray(src, dtype=np.float32).copy()
known = ~outside
k = known.astype(np.float32)
for _ in range(400):
    if known.all():
        break
    acc = np.zeros_like(px)
    cnt = np.zeros(k.shape, np.float32)
    for dy, dx in [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, 1), (-1, 1), (1, -1)]:
        acc += np.roll(px * k[..., None], (dy, dx), (0, 1))
        cnt += np.roll(k, (dy, dx), (0, 1))
    grow = (~known) & (cnt > 0)
    px[grow] = acc[grow] / cnt[grow][:, None]
    known = known | grow
    k = known.astype(np.float32)
filled = Image.fromarray(px.clip(0, 255).astype(np.uint8))
filled.paste(src, mask=Image.fromarray(np.where(outside, 0, 255).astype(np.uint8)).filter(ImageFilter.MinFilter(5)))
background = filled.resize((256, 256), Image.LANCZOS).filter(ImageFilter.GaussianBlur(24)).resize((W, H), Image.LANCZOS)


def circle(im):
    size = im.width
    m = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(m).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    out = im.convert('RGBA')
    out.putalpha(m.resize((size, size), Image.LANCZOS))
    return out


def save(im, path, size):
    im.resize((size, size), Image.LANCZOS).save(path, optimize=True)


for d, size in DENSITIES.items():
    folder = os.path.join(RES, f'mipmap-{d}')
    save(rounded, os.path.join(folder, 'ic_launcher.png'), size)
    save(circle(filled), os.path.join(folder, 'ic_launcher_round.png'), size)
    # Couches de l'icône adaptative : dessinées dans 72 dp (encart de 16,7 % sur 108 dp), soit 1,5 fois
    # la taille de l'icône classique (48 dp), sinon elles seraient étirées et floues.
    save(filled.convert('RGBA'), os.path.join(folder, 'ic_launcher_foreground.png'), size * 3 // 2)
    save(background, os.path.join(folder, 'ic_launcher_background.png'), size * 3 // 2)
# Sources gardées dans assets/ (même nom que pour @capacitor/assets).
save(filled, os.path.join(ROOT, 'assets', 'icon-only.png'), 1024)
save(filled, os.path.join(ROOT, 'assets', 'icon-foreground.png'), 1024)
save(background, os.path.join(ROOT, 'assets', 'icon-background.png'), 1024)
# Couleur de fond de l'icône (repli) : le bleu du bord du logo.
edge = tuple(int(c) for c in np.asarray(filled)[H // 2, 4])
bg_xml = os.path.join(RES, 'values', 'ic_launcher_background.xml')
open(bg_xml, 'w').write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#%02X%02X%02X</color>\n</resources>\n' % edge)

# Écran de démarrage : fond violet (dégradé radial, comme l'app), halo, logo au centre.
SW, SH = 1080, 1920
yy, xx = np.mgrid[0:SH, 0:SW].astype(np.float32)
r = np.sqrt(((xx - SW / 2) / SW) ** 2 + ((yy - SH / 2) / SW) ** 2) / 1.05
t = np.clip(r, 0, 1)[..., None]
inner, outer = np.array([0x3a, 0x11, 0x70], np.float32), np.array([0x0e, 0x05, 0x22], np.float32)
splash = Image.fromarray((inner * (1 - t) + outer * t).astype(np.uint8))
# Au milieu, assez petit pour rester entier une fois recadré en paysage (3:2 : 720 px de haut au centre).
side, cy = 600, SH // 2
glow = Image.new('L', (SW, SH), 0)
ImageDraw.Draw(glow).rounded_rectangle(((SW - side) // 2, cy - side // 2, (SW + side) // 2, cy + side // 2), radius=110, fill=150)
glow = glow.filter(ImageFilter.GaussianBlur(70))
splash.paste(Image.new('RGB', (SW, SH), (0x7b, 0x3c, 0xff)), mask=glow)
logo = rounded.resize((side, side), Image.LANCZOS)
splash.paste(logo, ((SW - side) // 2, cy - side // 2), logo)
splash.save(os.path.join(ROOT, 'src', 'assets', 'splash.jpg'), quality=88, optimize=True)
print('icônes et splash générés ; fond', '#%02X%02X%02X' % edge)
