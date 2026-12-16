"""Écran de démarrage à partir du visuel assets/splash.png (portrait).
Usage : python3 scripts/make-splash.py

- src/assets/splash.jpg : le visuel pour l'écran de démarrage de l'app web ;
- drawables natifs Android (affichés avant l'app web), à chaque taille existante :
  en portrait, recadrage « cover » ; en paysage, le visuel entier en hauteur au centre,
  sur un fond flouté du même visuel (sinon le logo serait coupé)."""
import glob
import os
from PIL import Image, ImageFilter

src = Image.open('assets/splash.png').convert('RGB')
src.save('src/assets/splash.jpg', quality=88, optimize=True)
print('src/assets/splash.jpg', *src.size)


def cover(im, w, h):
    scale = max(w / im.width, h / im.height)
    im = im.resize((max(w, round(im.width * scale)), max(h, round(im.height * scale))), Image.LANCZOS)
    left, top = (im.width - w) // 2, (im.height - h) // 2
    return im.crop((left, top, left + w, top + h))


for path in sorted(glob.glob('android/app/src/main/res/drawable*/splash.png') + glob.glob('android/app/src/main/res/drawable*/splash.jpg')):
    w, h = Image.open(path).size
    if w > h:
        out_im = cover(src, w, h).filter(ImageFilter.GaussianBlur(max(w, h) / 40))
        out_im = Image.blend(out_im, Image.new('RGB', (w, h), (0x0e, 0x05, 0x22)), 0.45)
        fit = src.resize((round(src.width * h / src.height), h), Image.LANCZOS)
        out_im.paste(fit, ((w - fit.width) // 2, 0))
    else:
        out_im = cover(src, w, h)
    out = path[:-4] + '.jpg'  # photo : JPEG, bien plus léger que PNG
    out_im.save(out, quality=85, optimize=True, progressive=False)
    if path != out:
        os.remove(path)
    print(out, w, h)
