"""Pack the fal bark photos and leaf cut-outs into the tree atlases.

Usage: python3 scripts/trees/textures.py   (after textures.mjs; needs numpy, pillow)
Writes public/textures/trees/bark.jpg (5 tileable cells) and leaves.webp (5 leaf-cluster cells).
"""
import os
import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
SRC = os.path.join(ROOT, 'scripts/.cache/trees')
OUT = os.path.join(ROOT, 'public/textures/trees')
os.makedirs(OUT, exist_ok=True)
ORDER = ['oak', 'hornbeam', 'plane', 'poplar', 'robinia']  # matches SPECIES in treeGen.ts
rng = np.random.default_rng(5)

def tileable(a):
    s = a.shape[0]
    off = np.roll(np.roll(a, s // 2, 0), a.shape[1] // 2, 1)
    ty = np.abs(np.linspace(-1, 1, a.shape[0]))[:, None]
    tx = np.abs(np.linspace(-1, 1, a.shape[1]))[None, :]
    m = (np.maximum(ty, tx) ** 3)[..., None]
    return a * (1 - m) + off * m

# Bark: 256 x 512 per cell, flattened lighting, tileable both ways.
cells = []
for name in ORDER:
    img = Image.open(f'{SRC}/bark-{name}.png').convert('RGB')
    img = img.crop((128, 0, 896, 1024)).resize((256, 512), Image.LANCZOS)
    a = np.asarray(img).astype(np.float32)
    low = np.asarray(img.filter(ImageFilter.GaussianBlur(60))).astype(np.float32) + 1
    a = a / low * low.mean(axis=(0, 1))
    a = a * (62 / a.mean())  # bark albedo around sRGB 62 (estimate)
    cells.append(tileable(a))
Image.fromarray(np.clip(np.hstack(cells), 0, 255).astype(np.uint8)).save(f'{OUT}/bark.jpg', quality=88)

# Leaves: each 512 cell is a cluster of rotated sprigs, about 70 % covered.
S = 512
cells = []
for name in ORDER:
    sprig = Image.open(f'{SRC}/leaf-{name}-cut.png').convert('RGBA')
    sprig = sprig.crop(sprig.getbbox())
    a = np.asarray(sprig).astype(np.float32)
    rgb = a[..., :3]
    if name == 'robinia':  # generated too yellow; real foliage is yellow-green
        rgb = rgb * [0.72, 0.95, 0.8]
    lum = rgb.mean(axis=2, keepdims=True)
    rgb = (lum + (rgb - lum) * 0.85) * [0.88, 1, 0.86]  # towards the deep green of the onboard frames
    a[..., :3] = rgb * (60 / rgb[a[..., 3] > 128].mean())  # leaf albedo around sRGB 60 (estimate)
    sprig = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    canvas = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    for k in range(20):
        sc = rng.uniform(0.36, 0.52) * S / max(sprig.size)
        sp = sprig.resize((int(sprig.size[0] * sc), int(sprig.size[1] * sc)), Image.LANCZOS)
        sp = sp.rotate(rng.uniform(0, 360), expand=True, resample=Image.BICUBIC)
        shade = rng.uniform(0.8, 1.15)
        arr = np.asarray(sp).astype(np.float32); arr[..., :3] *= shade
        sp = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
        ang = rng.uniform(0, 2 * np.pi); rad = np.sqrt(rng.uniform(0, 1)) * 0.3 * S if k else 0
        x = int(S / 2 + np.cos(ang) * rad - sp.size[0] / 2); y = int(S / 2 + np.sin(ang) * rad - sp.size[1] / 2)
        canvas.alpha_composite(sp, (max(min(x, S - sp.size[0]), 0), max(min(y, S - sp.size[1]), 0)))
    a = np.asarray(canvas).astype(np.float32)
    # Bleed leaf colour into transparent texels so mipmaps have no dark fringes.
    rgb, al = a[..., :3], a[..., 3:] / 255
    acc, w = rgb * al, al.copy()
    for r in (4, 12, 32, 96):
        acc = acc + np.asarray(Image.fromarray(np.clip(rgb * al, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32)
        w = w + np.asarray(Image.fromarray((al[..., 0] * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32)[..., None] / 255
    fill = acc / np.maximum(w, 1e-3)
    a[..., :3] = rgb * al + fill * (1 - al)
    cells.append(a)
Image.fromarray(np.clip(np.hstack(cells), 0, 255).astype(np.uint8)).save(f'{OUT}/leaves.webp', quality=90, method=6)
print('ok', os.path.getsize(f'{OUT}/bark.jpg'), os.path.getsize(f'{OUT}/leaves.webp'))
