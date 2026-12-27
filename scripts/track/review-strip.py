"""Unrolled review strip: satellite image vs surface codes and kerbs along the lap.

For a lap range, draws two aligned strips (left and right of the track, out to 40 m): the SkySat
image resampled into (distance along lap, offset from the centreline), and the codes the game
uses. Usage: python3 scripts/track/review-strip.py out.png [s0] [s1]
"""
import json, sys
import numpy as np
from PIL import Image, ImageDraw

out = sys.argv[1]
s0 = float(sys.argv[2]) if len(sys.argv) > 2 else 0
s1 = float(sys.argv[3]) if len(sys.argv) > 3 else 1000
d = json.load(open('public/track/brianza-park/track.json'))
g = json.load(open('scripts/track/data/skysat-georef.json'))
sat = np.asarray(Image.open('scripts/.cache/brianza-park/skysat-2018.jpg').convert('RGB'))
a0, a1, a2, a3, a4, a5 = g['affine']
x, z = np.array(d['x']), np.array(d['z']); n = len(x); step = d['step']; cell = d['runoffCell']
PX_PER_M_S, PX_PER_M_D, DMAX = 1.0, 4.0, 40
i0, i1 = int(s0 / step), int(s1 / step)
W, H = int((s1 - s0) * PX_PER_M_S), int(2 * DMAX * PX_PER_M_D)
COLORS = {'G': (70, 130, 60), 'T': (90, 90, 95), 'S': (205, 185, 140), 'P': (20, 140, 90), 'Q': (60, 180, 166), 'K': (220, 40, 40), 'R': (40, 40, 45), 'W': (255, 255, 255)}
img_sat = np.zeros((H, W, 3), np.uint8); img_code = np.zeros((H, W, 3), np.uint8)
for col in range(W):
    s = s0 + col / PX_PER_M_S; i = int(s / step) % n; j = (i + 1) % n
    tx, tz = x[j] - x[i - 1], z[j] - z[i - 1]; l = np.hypot(tx, tz); nx, nz = -tz / l, tx / l  # right normal
    hw = d['halfWidth'][i]
    for row in range(H):
        dd = (row / PX_PER_M_D) - DMAX  # negative = left
        px, pz = x[i] + nx * dd, z[i] + nz * dd
        u, v = a0 + a1 * px + a2 * pz, a3 + a4 * px + a5 * pz
        if 0 <= u < sat.shape[1] and 0 <= v < sat.shape[0]: img_sat[row, col] = sat[int(v), int(u)]
        ad = abs(dd); left = dd < 0
        kerb = d['kerbL' if left else 'kerbR'][i]; wall = d['wallL' if left else 'wallR'][i]
        if ad <= hw: c = 'R'
        elif ad <= hw + max(kerb, 0): c = 'K'
        elif ad > wall: c = 'W'
        else:
            codes = d['runoffL' if left else 'runoffR'][i]
            c = codes[min(len(codes) - 1, int((ad - hw - max(kerb, 0)) / cell))]
        img_code[row, col] = COLORS[c]
sheet = Image.new('RGB', (W, 2 * H + 30), (15, 15, 15))
sheet.paste(Image.fromarray(img_sat), (0, 0)); sheet.paste(Image.fromarray(img_code), (0, H + 30))
dr = ImageDraw.Draw(sheet)
for m in range(int(s0 // 50 * 50), int(s1) + 1, 50):
    px = int((m - s0) * PX_PER_M_S)
    if 0 <= px < W: dr.line([(px, H), (px, H + 30)], fill=(200, 200, 200)); dr.text((px + 2, H + 8), str(m), fill=(230, 230, 230))
sheet.save(out)
print(out, W, 'x', sheet.height, '(top: satellite, bottom: game codes; left of track at top of each strip)')
