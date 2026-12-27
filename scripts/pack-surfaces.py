"""Grade and pack fal Patina surface materials for the track.

Reads refs/materials/<name>_{basecolor,normal,roughness,height}.png and writes
public/textures/surfaces/<name>_{albedo,normal,rough}.webp (+ _height.webp for relief) plus manifest.json
(tile size in metres, mean linear albedo luminance). Maps are already seamless.
Usage: python3 scripts/pack-surfaces.py
"""
import json, os
import numpy as np
from PIL import Image

SRC, DST = 'refs/materials', 'public/textures/surfaces'
# name: (tile metres, brightness gain, saturation, rgb multiply, target mean roughness)
# Patina's roughness maps run glossy; the shader keeps their pattern but re-centres them on
# physically plausible means (asphalt and gravel very rough, painted kerbs semi-matte).
GRADE = {
    'asphalt':  (2.0, 0.64, 1.00, (1.00, 1.00, 1.04), 0.88),  # matched to onboard footage (gain acts on sRGB)
    'runoff':   (2.5, 0.66, 0.90, (1.00, 1.00, 1.02), 0.90),
    'grass':    (2.0, 0.80, 1.00, (1.00, 1.00, 0.92), 0.92),
    'gravel':   (0.85, 0.72, 0.95, (1.00, 0.99, 0.96), 0.93),  # 0.85 m tile: 1-4 cm pebbles
    'paint':    (2.5, 0.62, 0.70, (0.85, 1.00, 0.90), 0.72),  # deep, matte run-off green, not mint
    'kerb':     (1.5, 0.85, 1.00, (1.00, 1.00, 1.00), 0.62),
    'concrete': (3.0, 0.75, 1.00, (1.00, 1.00, 1.00), 0.85),
}
RELIEF = {'gravel', 'grass'}  # height maps for parallax and cavity shading
os.makedirs(DST, exist_ok=True)

def srgb_to_lin(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)

manifest = {}
for name, (tile, gain, sat, tint, target_rough) in GRADE.items():
    a = np.asarray(Image.open(f'{SRC}/{name}_basecolor.png').convert('RGB')).astype(np.float32) / 255
    grey = a.mean(axis=2, keepdims=True)
    a = np.clip((grey + (a - grey) * sat) * gain * np.array(tint), 0, 1)
    Image.fromarray((a * 255).astype(np.uint8)).save(f'{DST}/{name}_albedo.webp', quality=80, method=6)
    Image.open(f'{SRC}/{name}_normal.png').convert('RGB').save(f'{DST}/{name}_normal.webp', quality=82, method=6)
    Image.open(f'{SRC}/{name}_roughness.png').convert('L').resize((512, 512), Image.LANCZOS).save(f'{DST}/{name}_rough.webp', quality=82, method=6)
    if name in RELIEF:
        Image.open(f'{SRC}/{name}_height.png').convert('L').resize((512, 512), Image.LANCZOS).save(f'{DST}/{name}_height.webp', quality=85, method=6)
    lin = srgb_to_lin(a)
    lum = float((0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]).mean())
    rough = float(np.asarray(Image.open(f'{SRC}/{name}_roughness.png').convert('L')).mean() / 255)
    manifest[name] = {'tile': tile, 'meanLum': round(lum, 4), 'meanRough': round(rough, 3), 'roughness': target_rough}
    print(f'{name:9s} tile {tile} m, mean albedo lum {lum:.3f}, mean roughness {rough:.2f}')
json.dump(manifest, open(f'{DST}/manifest.json', 'w'), indent=2)
json.dump(manifest, open('apps/web/src/track/surfaces.json', 'w'), indent=2)  # imported by the runtime
total = sum(os.path.getsize(f'{DST}/{f}') for f in os.listdir(DST))
print(f'total {total / 1e6:.2f} MB')
