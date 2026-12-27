"""Pack fal Patina car materials (refs/materials/car) into public/textures/car as webp.
Usage: python3 scripts/pack-car-materials.py
"""
import os
from PIL import Image, ImageEnhance

SRC, DST = 'refs/materials/car', 'public/textures/car'
# name: (albedo gain, size, contrast)
MATS = {'carbon': (0.55, 1024, 0.55), 'glove': (1.0, 512, 1.0), 'suede': (1.0, 512, 1.0), 'suit': (1.0, 512, 1.0),
        'suitQuilt': (1.0, 1024, 1.0), 'suitKnit': (1.0, 512, 1.0),
        'suitTwill': (1.0, 512, 1.0), 'suitRib': (1.0, 512, 1.0)}
os.makedirs(DST, exist_ok=True)
for name, (gain, size, contrast) in MATS.items():
    a = Image.open(f'{SRC}/{name}_basecolor.png').convert('RGB').resize((size, size), Image.LANCZOS)
    a = ImageEnhance.Contrast(a.point(lambda v: min(255, int(v * gain)))).enhance(contrast)
    a.save(f'{DST}/{name}_albedo.webp', quality=82, method=6)
    Image.open(f'{SRC}/{name}_normal.png').convert('RGB').resize((size, size), Image.LANCZOS).save(f'{DST}/{name}_normal.webp', quality=85, method=6)
    Image.open(f'{SRC}/{name}_roughness.png').convert('L').resize((size // 2, size // 2), Image.LANCZOS).save(f'{DST}/{name}_rough.webp', quality=85, method=6)
    print(name)
