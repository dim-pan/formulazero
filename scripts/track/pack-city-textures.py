"""Crop the generated facades (city-textures.mjs) to whole storeys, even out their light, and write public/textures/city/*.jpg.

Usage: python3 scripts/track/pack-city-textures.py <rawDir>
"""
import os
import sys
import numpy as np
from PIL import Image, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), '../../public/textures/city')
# name: crop as fractions (top, bottom), size in px, seamless blend (stone only), saturation
JOBS = {
    'belle': (0, 1, 1024, False, 0.9), 'ochre': (0, 1, 1024, False, 0.62), 'rose': (0, 1, 1024, False, 0.8),
    'tower': (0, 1, 1024, False, 0.8), 'concrete': (0, 0.947, 1024, False, 0.8), 'glass': (0, 0.838, 1024, False, 0.8),
    'ornate': (0, 1, 1024, False, 0.85), 'shops': (0.505, 1, 1024, False, 0.9), 'stone': (0, 1, 1024, True, 0.6),
    'tunnel': (0.5, 1, 1024, False, 0.7),
}
os.makedirs(OUT, exist_ok=True)
for name, (t, b, size, seamless, sat) in JOBS.items():
    im = Image.open(os.path.join(sys.argv[1], f'{name}.png')).convert('RGB')
    w, h = im.size
    im = im.crop((0, int(t * h), w, int(b * h)))
    ow, oh = (size, size // 2) if name in ('shops', 'tunnel') else (size, size)
    im = im.resize((ow, oh), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32)
    low = np.asarray(im.filter(ImageFilter.GaussianBlur(size / 3))).astype(np.float32) + 1
    a = a / low * low.mean(axis=(0, 1))
    g = a.mean(axis=2, keepdims=True)
    a = g + (a - g) * sat
    if seamless:
        off = np.roll(np.roll(a, oh // 2, 0), ow // 2, 1)
        m = np.maximum.outer(np.abs(np.linspace(-1, 1, oh)), np.abs(np.linspace(-1, 1, ow))) ** 6
        a = a * (1 - m[..., None]) + off * m[..., None]
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(os.path.join(OUT, f'{name}.jpg'), quality=82, optimize=True)
    print(name, a.mean(axis=(0, 1)).round())
