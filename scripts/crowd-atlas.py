# Packs fal-generated spectator rows (crowd-sheet.mjs output) into one sprite atlas plus crowd.json.
# Usage: python3 scripts/crowd-atlas.py <inDir> <out.png>. Cells are 64x128 px for 1.9 x 0.95 m, feet at the bottom,
# all figures at one scale (standing about 1.75 m, seated about 1.3 m). Figures cut off by the frame, back views
# and any with badges or logos are skipped (EXCLUDE, checked by eye).
import sys, glob, json, os
import numpy as np
from collections import deque
from PIL import Image, ImageFilter

CW, CH, COLS = 64, 128, 8
PX_PER_M = CH / 1.9
HEIGHT = {'stand': 1.75, 'sit': 1.32}
EXCLUDE = {('stand2', 5)}
src, out = sys.argv[1], sys.argv[2]

def largest_blob(mask):
    # 4-connected flood fill on a 2x downsampled mask; returns the full-size mask of the biggest blob.
    m = mask[::2, ::2]
    lab = np.zeros(m.shape, np.int32)
    best, best_n, cur = 0, 0, 0
    for y0, x0 in zip(*np.nonzero(m)):
        if lab[y0, x0]: continue
        cur += 1; n = 0; q = deque([(y0, x0)]); lab[y0, x0] = cur
        while q:
            y, x = q.popleft(); n += 1
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < m.shape[0] and 0 <= xx < m.shape[1] and m[yy, xx] and not lab[yy, xx]:
                    lab[yy, xx] = cur; q.append((yy, xx))
        if n > best_n: best, best_n = cur, n
    full = np.repeat(np.repeat(lab == best, 2, 0), 2, 1)[:mask.shape[0], :mask.shape[1]]
    return mask & full

def figures(path):
    im = Image.open(path).convert('RGBA')
    a = np.array(im)[:, :, 3] > 128
    # Figures touch, so cut at the low points of the column coverage, at least 90 px apart.
    proj = np.convolve(a.sum(0), np.ones(31) / 31, 'same')
    occ = np.where(proj > 0.05 * proj.max())[0]
    cuts, x = [occ[0]], occ[0] + 90
    while x < occ[-1] - 90:
        k = x + int(np.argmin(proj[x:x + 140]))
        if proj[k] < 0.6 * proj.max(): cuts.append(k); x = k + 90
        else: x += 140
    cuts.append(occ[-1] + 1)
    res = []
    rows_all = np.nonzero(a.any(1))[0]
    for x0, x1 in zip(cuts[:-1], cuts[1:]):
        if x1 - x0 < 60 or not a[:, x0:x1].any(): continue
        # Keep the biggest blob in the slice, which drops slivers of the neighbours.
        blob = largest_blob(a[:, x0:x1])
        ys, xs = np.nonzero(blob)
        # A blob running into the frame is cut off; a short blob is a sliver of a split figure.
        cut = ys.max() >= a.shape[0] - 3 or ys.min() <= 2 or ys.max() - ys.min() < 0.6 * (rows_all[-1] - rows_all[0])
        crop = np.array(im)[ys.min():ys.max() + 1, x0 + xs.min():x0 + xs.max() + 1].copy()
        soft = np.array(Image.fromarray(blob.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(5)))
        crop[:, :, 3] = np.minimum(crop[:, :, 3], soft[ys.min():ys.max() + 1, xs.min():xs.max() + 1])
        res.append((Image.fromarray(crop), cut))
    return res

groups = {}
for kind in ['stand', 'sit']:
    figs = []
    for path in sorted(glob.glob(f'{src}/{kind}*.png')):
        name = os.path.basename(path)[:-4]
        for i, (f, cut) in enumerate(figures(path)):
            # Seated figures split down the middle come out too narrow.
            if cut or (name, i) in EXCLUDE or (kind == 'sit' and f.width < 0.42 * f.height): continue
            figs.append(f)
    groups[kind] = figs
    print(kind, len(figs))

cells = groups['stand'] + groups['sit']
rows = (len(cells) + COLS - 1) // COLS
H = 1 << int(np.ceil(np.log2(rows * CH)))
atlas = Image.new('RGBA', (COLS * CW, H), (0, 0, 0, 0))
for i, f in enumerate(cells):
    kind = 'stand' if i < len(groups['stand']) else 'sit'
    s = min(HEIGHT[kind] * PX_PER_M / f.height, (CW - 2) / f.width)
    f = f.resize((max(1, round(f.width * s)), max(1, round(f.height * s))), Image.LANCZOS)
    cx, cy = (i % COLS) * CW, (i // COLS) * CH
    atlas.alpha_composite(f, (cx + (CW - f.width) // 2, cy + CH - f.height))
# Bleed colour into transparent pixels so mipmaps do not darken the edges.
rgb = np.array(atlas).astype(np.float32)
alpha = rgb[:, :, 3:4] / 255
col = Image.fromarray((rgb[:, :, :3] * alpha).astype(np.uint8))
w = Image.fromarray((alpha[:, :, 0] * 255).astype(np.uint8))
for _ in range(6):
    col = col.filter(ImageFilter.BoxBlur(2)); w = w.filter(ImageFilter.BoxBlur(2))
fill = np.array(col).astype(np.float32) / np.maximum(np.array(w)[:, :, None].astype(np.float32), 1) * 255
res = np.where(alpha > 0.5, rgb[:, :, :3], np.clip(fill, 0, 255))
Image.fromarray(np.dstack([res, rgb[:, :, 3]]).astype(np.uint8)).save(out, optimize=True)
meta = {'cols': COLS, 'rows': H // CH, 'width': 0.95, 'height': 1.9,
        'stand': [0, len(groups['stand'])], 'sit': [len(groups['stand']), len(groups['sit'])]}
json.dump(meta, open(out[:-4] + '.json', 'w'))
print(out, atlas.size, meta)
