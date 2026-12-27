"""Tree positions from a canopy mask of the track's aerial image (SkySat 2018 for brianza-park).

Usage: [TRACK=<id>] python3 scripts/trees/build-trees.py [<satellite.jpg>]   (needs numpy, opencv-python-headless)
Other tracks use their own ground.jpg, already aligned to the world grid. Writes public/track/<id>/trees.bin and a preview image to scripts/.cache/.
The image is CC BY-SA 4.0 (Planet Labs, Inc.), so trees.bin is CC BY-SA 4.0 too.
Outside the image (the north edge of the terrain tile) the OSM woodland trees from track.json are kept.
"""
import json, os, struct, sys
import numpy as np, cv2

ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
TRACK_ID = os.environ.get('TRACK', 'brianza-park')
TRACK = os.path.join(ROOT, 'public/track', TRACK_ID)
CELL = 2.0  # m per mask cell
SPACING = 7.0  # m, Poisson-disc minimum trunk spacing in closed woodland
SEARCH, REACH = 45, 6  # samples either side: distance to a barrier (opened corners put it far from the road), its side
WALL_CLEAR = 3.3  # m behind the barrier line before the first trunk (more than 3 m after rounding)
SPECIES = ['oak', 'hornbeam', 'plane', 'poplar', 'robinia', 'shrub']
SHRUB_SPACING = 3.8  # m, understory along woodland edges near the circuit
SHRUB_EDGE = 12  # m into the woodland from its edge
SHRUB_TRACK = 120  # m from the centreline

d = json.load(open(os.path.join(TRACK, 'track.json')))
if TRACK_ID == 'brianza-park':
    # Shared SkySat alignment (scripts/track/georef.mjs), the same transform as the draped ground image.
    GEO = json.load(open(os.path.join(ROOT, 'scripts/track/data/skysat-georef.json')))['affine']
    IMAGE, DARK = sys.argv[1], 100
else:
    IMAGE = os.path.join(TRACK, 'ground.jpg')
    DARK = 80  # city orthophoto: crowns are dark olive, dry grass is lighter but just as green
T = d['terrain']
x0, z0 = T['x0'], T['z0']
W = (T['nx'] - 1) * T['cell']; H = (T['nz'] - 1) * T['cell']
nx, nz = int(W / CELL), int(H / CELL)

def to_img(x, z):
    """World (x east, z south) -> pixel index coordinates (the georef puts pixel centres at +0.5)."""
    a = GEO
    return a[0] + a[1] * x + a[2] * z - 0.5, a[3] + a[4] * x + a[5] * z - 0.5

# ---------- canopy mask in image space ----------
im = cv2.imread(IMAGE).astype(np.float32)
if TRACK_ID != 'brianza-park':
    I = d['imagery']; cx = I['width'] / im.shape[1]; cz = I['height'] / im.shape[0]
    GEO = [-I['x0'] / cx, 1 / cx, 0, -I['z0'] / cz, 0, 1 / cz]
B, G, R = im[..., 0], im[..., 1], im[..., 2]
V = (R + G + B) / 3
m = cv2.blur(V, (5, 5)); std = np.sqrt(np.maximum(cv2.blur(V * V, (5, 5)) - m * m, 0))
std = cv2.medianBlur(np.clip(std * 8, 0, 255).astype(np.uint8), 9).astype(np.float32) / 8
exg = cv2.blur(2 * G - R - B, (9, 9))
# Crowns are green and textured by their own shadows; lawns and fairways are green but smooth.
score = (exg > 12) * (cv2.blur(V, (9, 9)) < DARK) * np.clip((std - 2.2) / 2.5, 0, 1)
score = cv2.GaussianBlur(score.astype(np.float32), (0, 0), 3)
mask = (score > 0.5).astype(np.uint8)
hsv = cv2.cvtColor(im.astype(np.uint8), cv2.COLOR_BGR2HSV)
paved = cv2.dilate(((hsv[..., 1] < 45) & (hsv[..., 2] > 70)).astype(np.uint8), np.ones((5, 5), np.uint8))
mask &= 1 - paved
mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))

# ---------- resample to the world grid ----------
gx, gz = np.meshgrid(x0 + (np.arange(nx) + 0.5) * CELL, z0 + (np.arange(nz) + 0.5) * CELL)
u, v = to_img(gx, gz)
inimg = (u >= 0) & (v >= 0) & (u < im.shape[1] - 1) & (v < im.shape[0] - 1)
canopy = cv2.remap(mask.astype(np.float32), u.astype(np.float32), v.astype(np.float32), cv2.INTER_LINEAR) > 0.5
canopy &= inimg
# No trees inside stands and buildings (buildings.json), with a margin; stands get extra depth behind
# them because the game pushes each stand back until its front clears the wall line.
dress = json.load(open(os.path.join(TRACK, 'buildings.json')))
built = np.zeros(canopy.shape, np.uint8)
cellpts = lambda P: np.round((np.array(P) - [x0, z0]) / CELL).astype(np.int32)
for b in dress['buildings']:
    cv2.fillPoly(built, [cellpts(b['poly'])], 1)
for st in dress['stands']:
    fx, fz = np.cos(st['yaw']), np.sin(st['yaw'])
    ax, az = np.array([fz, -fx]), np.array([fx, fz])  # stand length axis, facing axis
    c = np.array([st['x'], st['z']])
    L, D0, D1 = st['len'] / 2 + 5, -st['depth'] / 2 - 15, st['depth'] / 2 + 5
    cv2.fillPoly(built, [cellpts([c + ax * u + az * w for u, w in ((-L, D0), (L, D0), (L, D1), (-L, D1))])], 1)
built = cv2.dilate(built, np.ones((3, 3), np.uint8))  # 2 m margin
canopy &= built == 0

# Narrow strips (tree lines, avenues): distance to the canopy edge stays small.
dt = cv2.distanceTransform(canopy.astype(np.uint8), cv2.DIST_L2, 5) * CELL
narrow = cv2.dilate(dt, np.ones((9, 9), np.uint8)) < 9

# ---------- track clearance ----------
X, Z = np.array(d['x']), np.array(d['z'])
n = len(X)
tx_, tz_ = np.roll(X, -1) - np.roll(X, 1), np.roll(Z, -1) - np.roll(Z, 1)
l = np.hypot(tx_, tz_); rx, rz = -tz_ / l, tx_ / l  # right normal
wallL, wallR = np.array(d['wallL']), np.array(d['wallR'])

def track_dist(px, pz):
    """Distance from the centreline and the barrier offset on that side."""
    dd = (X - px) ** 2 + (Z - pz) ** 2
    i = int(np.argmin(dd))
    side = (px - X[i]) * rx[i] + (pz - Z[i]) * rz[i]
    return np.sqrt(dd[i]), (wallR[i] if side > 0 else wallL[i])

# Barrier polylines (the wall offsets either side), as drawn and collided with in the game.
BL = np.stack([X - rx * wallL, Z - rz * wallL], 1)
BR = np.stack([X + rx * wallR, Z + rz * wallR], 1)

def unfold(P):
    """Same as BarrierLines.unfold in packages/sim/src/track/barrierLine.ts: straighten spots where the line folds back."""
    for pas in range(40):
        fixed = False
        w = 3 + (pas >> 1)
        for i in range(n):
            b = (i + 1) % n
            sx, sz = P[b] - P[i]
            if sx * rz[i] - sz * rx[i] > 0.5 * np.hypot(sx, sz): continue
            a0, a1 = (i - w) % n, (i + w + 1) % n
            for k in range(1, 2 * w + 1):
                P[(a0 + k) % n] = P[a0] + (P[a1] - P[a0]) * (k / (2 * w + 1))
            fixed = True
        if not fixed: break
    return P
BL, BR = unfold(BL), unfold(BR)
for b in d.get('barriers', []):  # barriers with a line of their own
    q = np.array(b['pts']).reshape(-1, 2)
    (BL if b['side'] == 'L' else BR)[b['i0']:b['i0'] + len(q)] = q

def seg_dist(P, px, pz, i):
    best = 1e9
    for k in range(i - SEARCH, i + SEARCH + 1):
        a, b = P[k % n], P[(k + 1) % n]
        s_ = b - a
        t = np.clip(((px - a[0]) * s_[0] + (pz - a[1]) * s_[1]) / max(s_ @ s_, 1e-9), 0, 1)
        best = min(best, np.hypot(px - a[0] - s_[0] * t, pz - a[1] - s_[1] * t))
    return best

def pen(P, side, px, pz, j):
    """Same as BarrierLines.penetration: offset past the line along the centreline's outward normal."""
    best, out = 1e18, -1e9
    for k in range(j - REACH, j + REACH + 1):
        a, b = k % n, (k + 1) % n
        s_ = P[b] - P[a]
        l2 = s_ @ s_
        if l2 < 1e-9: continue
        t = np.clip(((px - P[a][0]) * s_[0] + (pz - P[a][1]) * s_[1]) / l2, 0, 1)
        q = P[a] + s_ * t
        d2 = (px - q[0]) ** 2 + (pz - q[1]) ** 2
        if d2 >= best: continue
        best = d2
        o = np.array([rx[a] * (1 - t) + rx[b] * t, rz[a] * (1 - t) + rz[b] * t]) * side
        o /= np.hypot(*o)
        out = (px - q[0]) * o[0] + (pz - q[1]) * o[1]
    return out

def clear_of_track(px, pz):
    """Outside the barrier on the nearest side and at least WALL_CLEAR from both barrier lines."""
    dd = (X - px) ** 2 + (Z - pz) ** 2
    i = int(np.argmin(dd))
    if np.sqrt(dd[i]) > 80: return True
    dist, wall = track_dist(px, pz)
    if dist < wall + WALL_CLEAR: return False
    side = 1 if (px - X[i]) * rx[i] + (pz - Z[i]) * rz[i] > 0 else -1
    if pen(BR if side > 0 else BL, side, px, pz, i) < WALL_CLEAR: return False
    return seg_dist(BL, px, pz, i) > WALL_CLEAR and seg_dist(BR, px, pz, i) > WALL_CLEAR

# ---------- Poisson disc sampling ----------
rng = np.random.default_rng(20180422)
def value_noise(scale, seed):
    r = np.random.default_rng(seed).random((nz // scale + 2, nx // scale + 2)).astype(np.float32)
    return cv2.resize(r, (nx, nz), interpolation=cv2.INTER_CUBIC)
patch = [value_noise(40, 10 + k) for k in range(5)]  # ~80 m species patches
density = value_noise(25, 99)

cs = SPACING / np.sqrt(2)
gw, gh = int(W / cs) + 1, int(H / cs) + 1
grid = -np.ones((gh, gw), np.int32)
pts = []
def ok(px, pz, r):
    gi, gj = int((pz - z0) / cs), int((px - x0) / cs)
    for a in range(max(gi - 2, 0), min(gi + 3, gh)):
        for b in range(max(gj - 2, 0), min(gj + 3, gw)):
            k = grid[a, b]
            if k >= 0 and (pts[k][0] - px) ** 2 + (pts[k][1] - pz) ** 2 < r * r: return False
    return True
cand = rng.random((int(W * H / SPACING ** 2 * 3), 2)) * [W, H] + [x0, z0]
for px, pz in cand:
    ci, cj = int((pz - z0) / CELL), int((px - x0) / CELL)
    if ci < 0 or cj < 0 or ci >= nz or cj >= nx or not canopy[ci, cj]: continue
    r = SPACING * (0.85 + 0.5 * density[ci, cj])  # denser and sparser stands
    if not ok(px, pz, r): continue
    if not clear_of_track(px, pz): continue
    grid[int((pz - z0) / cs), int((px - x0) / cs)] = len(pts)
    pts.append((px, pz, ci, cj))

# Understory shrubs at woodland edges near the circuit, clear of the trunks.
shrubs = []
sgrid = {}
def near_pts(px, pz, cells, r):
    gi, gj = int(pz // r), int(px // r)
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            for q in cells.get((gi + a, gj + b), ()):
                if (q[0] - px) ** 2 + (q[1] - pz) ** 2 < r * r: return True
    return False
tgrid = {}
for q in pts: tgrid.setdefault((int(q[1] // 3), int(q[0] // 3)), []).append(q)
cand = rng.random((int(W * H / SHRUB_SPACING ** 2 * 2), 2)) * [W, H] + [x0, z0]
for px, pz in cand:
    ci, cj = int((pz - z0) / CELL), int((px - x0) / CELL)
    if ci < 0 or cj < 0 or ci >= nz or cj >= nx or not canopy[ci, cj] or dt[ci, cj] > SHRUB_EDGE: continue
    if near_pts(px, pz, sgrid, SHRUB_SPACING) or near_pts(px, pz, tgrid, 3): continue
    dist, wall = track_dist(px, pz)
    if dist > SHRUB_TRACK or not clear_of_track(px, pz): continue
    sgrid.setdefault((int(pz // SHRUB_SPACING), int(px // SHRUB_SPACING)), []).append((px, pz))
    shrubs.append((px, pz, -2, -2))

# OSM woodland trees where the image has no coverage.
osm = np.array(d['trees']).reshape(-1, 2)
ou, ov = to_img(osm[:, 0], osm[:, 1])
outside = (ou < 0) | (ov < 0) | (ou >= im.shape[1]) | (ov >= im.shape[0])
extra = [(px, pz, -1, -1) for px, pz in osm[outside]]

# ---------- species, size, tint ----------
mix = np.array([0.34, 0.24, 0.12, 0.10, 0.20])  # oak, hornbeam, plane, poplar, robinia (estimate)
out = bytearray()
counts = [0] * len(SPECIES)
for px, pz, ci, cj in pts + extra + shrubs:
    if ci == -2:
        sp = 5
    elif ci >= 0 and narrow[ci, cj]:
        sp = 2 if rng.random() < 0.6 else (3 if rng.random() < 0.5 else 0)  # avenues: planes, poplars
    else:
        w = mix * np.array([0.3 + p[min(max(ci, 0), nz - 1), min(max(cj, 0), nx - 1)] ** 2 * 2 for p in patch])
        sp = int(rng.choice(5, p=w / w.sum()))
    counts[sp] += 1
    size = int(np.clip(rng.normal(150, 45), 30, 255))  # 0..255 -> 0.75..1.25 of species height
    out += struct.pack('<hhBBBB', int(round(px * 10)), int(round(pz * 10)), sp, size, int(rng.integers(256)), int(rng.integers(256)))

open(os.path.join(TRACK, 'trees.bin'), 'wb').write(out)
print('trees', len(pts), '+ osm', len(extra), '+ shrubs', len(shrubs), dict(zip(SPECIES, counts)), 'bytes', len(out))
os.makedirs(os.path.join(ROOT, 'scripts/.cache'), exist_ok=True)
prev = cv2.cvtColor((canopy * 120).astype(np.uint8), cv2.COLOR_GRAY2BGR)
col = [(40, 90, 200), (60, 200, 60), (220, 120, 40), (200, 60, 200), (60, 220, 220), (255, 255, 255)]
for k in range(0, len(out), 8):
    px, pz, sp = struct.unpack_from('<hhB', out, k)
    cv2.circle(prev, (int((px / 10 - x0) / CELL), int((pz / 10 - z0) / CELL)), 1, col[sp], -1)
for i in range(n): cv2.circle(prev, (int((X[i] - x0) / CELL), int((Z[i] - z0) / CELL)), 1, (255, 255, 255), -1)
cv2.imwrite(os.path.join(ROOT, 'scripts/.cache', f'trees-preview-{TRACK_ID}.png' if TRACK_ID != 'brianza-park' else 'trees-preview.png'), prev)
