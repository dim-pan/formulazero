"""Shrink a GLB for the web: re-encode embedded images at a smaller size, keep geometry.
Usage: python3 scripts/pack-glb.py <in.glb> <out.glb> [max_px]
"""
import io, json, struct, sys
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
max_px = int(sys.argv[3]) if len(sys.argv) > 3 else 1024
data = open(src, 'rb').read()
jlen = struct.unpack('<I', data[12:16])[0]
gltf = json.loads(data[20:20 + jlen])
bin_start = 20 + jlen + 8
binary = data[bin_start:bin_start + struct.unpack('<I', data[20 + jlen:24 + jlen])[0]]

image_views = {img['bufferView'] for img in gltf.get('images', [])}
out = bytearray()
for i, bv in enumerate(gltf['bufferViews']):
    chunk = binary[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]
    if i in image_views:
        im = Image.open(io.BytesIO(chunk))
        im.thumbnail((max_px, max_px), Image.LANCZOS)
        buf = io.BytesIO()
        im.convert('RGB').save(buf, 'JPEG', quality=86)
        chunk = buf.getvalue()
    while len(out) % 4: out.append(0)
    bv['byteOffset'] = len(out)
    bv['byteLength'] = len(chunk)
    out += chunk
while len(out) % 4: out.append(0)
for img in gltf.get('images', []): img['mimeType'] = 'image/jpeg'
gltf['buffers'] = [{'byteLength': len(out)}]
js = json.dumps(gltf, separators=(',', ':')).encode()
js += b' ' * ((4 - len(js) % 4) % 4)
total = 12 + 8 + len(js) + 8 + len(out)
with open(dst, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, total))
    f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack('<II', len(out), 0x004E4942)); f.write(out)
print(dst, total // 1024, 'KB')
