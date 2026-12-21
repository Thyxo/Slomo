# Laver app-ikonerne (koncentriske, lilla ringe på mørk baggrund). python3 scripts/make-icons.py
from PIL import Image, ImageDraw, ImageFilter
import math
S = 1024
img = Image.new('RGB', (S, S), (7, 6, 13))
glow = Image.new('RGB', (S, S), (0, 0, 0))
g = ImageDraw.Draw(glow)
for r, col in [(430, (76, 29, 149)), (330, (124, 58, 237)), (220, (14, 116, 144))]:
    g.ellipse([S/2-r, S/2-r, S/2+r, S/2+r], fill=col)
glow = glow.filter(ImageFilter.GaussianBlur(90))
img = Image.blend(img, glow, 0.85)
d = ImageDraw.Draw(img)
for i, r in enumerate([150, 215, 280, 345, 410]):
    a = int(235 - i * 38)
    d.ellipse([S/2-r, S/2-r, S/2+r, S/2+r], outline=(a, a - 10, 255), width=10)
# afspil-trekant
t = 95
pts = [(S/2 - t*0.75, S/2 - t), (S/2 - t*0.75, S/2 + t), (S/2 + t, S/2)]
d.polygon(pts, fill=(244, 241, 255))
img.resize((512, 512), Image.LANCZOS).save('icons/icon-512.png')
img.resize((512, 512), Image.LANCZOS).save('icons/maskable-512.png')
img.resize((192, 192), Image.LANCZOS).save('icons/icon-192.png')
img.resize((180, 180), Image.LANCZOS).save('icons/apple-touch-icon.png')
