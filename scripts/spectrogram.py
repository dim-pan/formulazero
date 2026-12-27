"""Log-frequency spectrogram PNG (50 Hz-8 kHz) for eyeballing engine orders.

Usage: python3 scripts/spectrogram.py in.wav out.png [seconds_per_px]
"""
import sys, wave
import numpy as np
from PIL import Image, ImageDraw

src, dst = sys.argv[1], sys.argv[2]
with wave.open(src) as w:
    sr = w.getframerate()
    x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
n, hop = 4096, 512
win = np.hanning(n)
frames = np.array([np.abs(np.fft.rfft(x[i:i + n] * win)) for i in range(0, len(x) - n, hop)]).T
fq = np.fft.rfftfreq(n, 1 / sr)
H = 480
logf = np.geomspace(50, 8000, H)
img = np.array([np.interp(logf, fq, col) for col in frames.T]).T
db = 20 * np.log10(img + 1e-9)
db = np.clip((db - (db.max() - 70)) / 70, 0, 1)
im = Image.fromarray((np.flipud(db) ** 1.4 * 255).astype(np.uint8)).convert('RGB')
im = im.resize((min(1600, im.width), H))
d = ImageDraw.Draw(im)
for f in [100, 200, 300, 500, 700, 1000, 2000, 4000]:
    y = H - 1 - int(np.searchsorted(logf, f))
    d.line([(0, y), (12, y)], fill=(255, 80, 80))
    d.text((14, y - 6), f'{f}', fill=(255, 80, 80))
dur = len(x) / sr
for s in range(0, int(dur) + 1, 5):
    px = int(s / dur * im.width)
    d.line([(px, H - 10), (px, H)], fill=(80, 200, 255))
    d.text((px + 2, H - 22), f'{s}s', fill=(80, 200, 255))
im.save(dst)
print(dst, f'{dur:.1f}s')
