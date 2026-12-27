"""Turn a generated photo into a seamless, evenly lit albedo texture.

Usage: python3 scripts/make-tileable.py in.png out.jpg [target_mean_srgb] [size]
"""
import sys
import numpy as np
from PIL import Image, ImageFilter

src, dst = sys.argv[1], sys.argv[2]
target = float(sys.argv[3]) if len(sys.argv) > 3 else 70
size = int(sys.argv[4]) if len(sys.argv) > 4 else 1024

img = Image.open(src).convert('RGB')
w, h = img.size
img = img.crop((w // 8, h // 8, w - w // 8, h - h // 8)).resize((size, size), Image.LANCZOS)
a = np.asarray(img).astype(np.float32)

# Flatten lighting: divide out the very low frequencies (vignette, gradients).
low = np.asarray(img.filter(ImageFilter.GaussianBlur(size / 6))).astype(np.float32) + 1
a = a / low * low.mean(axis=(0, 1))

# Mostly neutral grey, keep a little stone colour.
grey = a.mean(axis=2, keepdims=True)
a = grey + (a - grey) * 0.35
a = a * (target / a.mean())

# Seamless: blend with a half-offset copy using a mask that hides the original seams.
off = np.roll(np.roll(a, size // 2, axis=0), size // 2, axis=1)
t = np.abs(np.linspace(-1, 1, size))
edge = np.maximum.outer(t, t) ** 4  # 1 at the borders, 0 in the middle
out = a * (1 - edge[..., None]) + off * edge[..., None]

Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(dst, quality=90)
print(dst, out.mean().round(1))
