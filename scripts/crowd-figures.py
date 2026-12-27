# Packs the low-poly Meshy spectators (crowd-meshy.mjs output) into public/crowd/figures.bin + figures.json.
# Faces get one colour each, sampled from the model texture, so no textures ship (about 25 KB per figure).
# Usage: python3 scripts/crowd-figures.py <inDir> <outDir>
import sys, json, struct, io, os
import numpy as np
from PIL import Image

HEIGHT = {'stand': 1.75, 'sit': 1.32}  # m, standing and seated spectator (estimates)
src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
DT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}

def load(path):
    b = open(path, 'rb').read()
    jl = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jl])
    bin_ = b[20 + jl + 8:]
    def acc(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]
        off = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        n = NC[a['type']]
        return np.frombuffer(bin_, DT[a['componentType']], a['count'] * n, off).reshape(a['count'], n)
    p = j['meshes'][0]['primitives'][0]
    img = j['images'][0]; v = j['bufferViews'][img['bufferView']]
    tex = Image.open(io.BytesIO(bin_[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])).convert('RGB')
    return acc(p['attributes']['POSITION']), acc(p['attributes']['TEXCOORD_0']), acc(p['indices']).ravel(), tex

meta, chunks, offset = [], [], 0
for name in sorted(n[:-4] for n in os.listdir(src) if n.endswith('.glb')):
    kind = 'sit' if name.startswith('sit') else 'stand'
    pos, uv, idx, tex = load(f'{src}/{name}.glb')
    pos = pos.astype(np.float64).copy()
    pos[:, 1] -= pos[:, 1].min()
    pos *= HEIGHT[kind] / pos[:, 1].max()
    pos[:, 0] -= (pos[:, 0].min() + pos[:, 0].max()) / 2
    tri = pos[idx].reshape(-1, 3, 3)
    # Seated: knees stick out forward. Turn the model so that forward is +z.
    if kind == 'sit':
        knees = pos[(pos[:, 1] > 0.35) & (pos[:, 1] < 0.6)]
        flip = knees[:, 2].mean() < pos[:, 2].mean()
    else:
        flip = False
    tri_uv = uv[idx].reshape(-1, 3, 2).mean(1)
    tw, th = tex.size
    t = np.array(tex.resize((256, 256)))
    px = np.clip((tri_uv[:, 0] % 1) * 255, 0, 255).astype(int); py = np.clip((tri_uv[:, 1] % 1) * 255, 0, 255).astype(int)
    col = t[py, px]  # glTF uv origin is top-left
    if flip: tri[:, :, 0] *= -1; tri[:, :, 2] *= -1
    pos_out = tri.reshape(-1, 3).astype(np.float32)
    col_out = np.repeat(col, 3, 0).astype(np.uint8)
    chunks += [pos_out.tobytes(), col_out.tobytes()]
    # Pad colours to 4 bytes so the next float array stays aligned.
    pad = (-len(col_out.tobytes())) % 4
    chunks.append(b'\0' * pad)
    meta.append({'name': name, 'kind': kind, 'verts': len(pos_out), 'pos': offset, 'col': offset + pos_out.nbytes})
    offset += pos_out.nbytes + col_out.nbytes + pad
    print(name, kind, len(tri), 'tris', 'flipped' if flip else '')
open(f'{out}/figures.bin', 'wb').write(b''.join(chunks))
json.dump(meta, open(f'{out}/figures.json', 'w'))
print(offset, 'bytes')
