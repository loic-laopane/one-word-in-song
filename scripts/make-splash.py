"""Écran de démarrage natif Android (avant l'affichage de l'app web) à partir du visuel
src/assets/splash.jpg : recadré « cover » à chaque taille de drawable existante.
Usage : python3 scripts/make-splash.py"""
import glob
import os
from PIL import Image

src = Image.open('src/assets/splash.jpg').convert('RGB')
for path in sorted(glob.glob('android/app/src/main/res/drawable*/splash.png') + glob.glob('android/app/src/main/res/drawable*/splash.jpg')):
    w, h = Image.open(path).size
    scale = max(w / src.width, h / src.height)
    im = src.resize((round(src.width * scale), round(src.height * scale)), Image.LANCZOS)
    left, top = (im.width - w) // 2, (im.height - h) // 2
    out = path[:-4] + '.jpg'  # photo : JPEG, bien plus léger que PNG
    im.crop((left, top, left + w, top + h)).save(out, quality=85, optimize=True, progressive=False)
    if path != out:
        os.remove(path)
    print(out, w, h)
