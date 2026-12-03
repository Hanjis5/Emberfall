# Builds card thumbnails from the painted full-body sprites.
# sm = 128x180 (grids, strips), lg = 256x358 (detail, summon). WebP, 5:7 crop from the top of the sprite.
# Usage: uv run --with pillow scripts/make-thumbs.py
import os, sys
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..', 'public', 'art')
SIZES = {'sm': (128, 180, 78), 'lg': (256, 358, 82)}

def crop(im):
    im = im.convert('RGBA')
    bb = im.getchannel('A').point(lambda a: 255 if a > 24 else 0).getbbox()
    if bb: im = im.crop(bb)
    w, h = im.size
    # head-and-torso window: 5:7, as wide as the sprite allows, anchored at the top with a little headroom
    cw = min(w, h * 5 / 7 * 0.92)
    ch = cw * 7 / 5
    pad = ch * 0.05
    x0 = (w - cw) / 2
    box = (round(x0 - pad * 0.7), round(-pad), round(x0 + cw + pad * 0.7), round(ch))
    out = Image.new('RGBA', (box[2] - box[0], box[3] - box[1]), (0, 0, 0, 0))
    out.paste(im, (-box[0], -box[1]))
    return out

n = 0
for side in ('heroes', 'enemies'):
    src = os.path.join(ROOT, side)
    for f in sorted(os.listdir(src)):
        if not f.endswith('.webp'): continue
        im = crop(Image.open(os.path.join(src, f)))
        for k, (tw, th, q) in SIZES.items():
            d = os.path.join(ROOT, 'thumbs', k, side); os.makedirs(d, exist_ok=True)
            t = im.resize((tw, th), Image.LANCZOS)
            t.save(os.path.join(d, f), 'WEBP', quality=q, method=6)
        n += 1
print('thumbs for', n, 'sprites')
