"""Measure engine-order amplitudes and the noise envelope from a reference onboard recording.

Tracks the cycle frequency (rpm / 120 for a four-stroke) per window by harmonic-comb fit, then
reads the magnitude of each order. Only measurements are written, never the audio itself.
Usage: python3 scripts/measure-orders.py ref.wav out.json on=5:11 off=13:16
"""
import json, sys, wave
import numpy as np

src, dst = sys.argv[1], sys.argv[2]
segs = dict(a.split('=') for a in sys.argv[3:])
with wave.open(src) as w:
    sr = w.getframerate()
    x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768

ORDERS = 64
N = 16384
win = np.hanning(N)
fq = np.fft.rfftfreq(N, 1 / sr)

def comb_f0(mag, lo=60, hi=130):
    """Cycle frequency maximising summed log-magnitude over the first 12 orders."""
    best, bf = -1e9, lo
    lm = np.log(mag + 1e-9)
    for f0 in np.arange(lo, hi, 0.1):
        idx = np.round(np.arange(1, 13) * f0 * N / sr).astype(int)
        score = lm[idx].sum()
        if score > best: best, bf = score, f0
    return bf

def measure(t0, t1):
    rows, noise, f0s = [], [], []
    for i in range(int(t0 * sr), int(t1 * sr) - N, N // 4):
        X = np.abs(np.fft.rfft(x[i:i + N] * win))
        f0 = comb_f0(X)
        f0s.append(f0)
        amps = []
        for k in range(1, ORDERS + 1):
            c = int(round(k * f0 * N / sr))
            amps.append(X[c - 2:c + 3].max())
        rows.append(amps)
        # Noise: median magnitude between orders, in log-spaced bands.
        between = np.ones_like(X, dtype=bool)
        for k in range(1, ORDERS + 1):
            c = int(round(k * f0 * N / sr)); between[max(0, c - 4):c + 5] = False
        edges = np.geomspace(60, 16000, 25)
        noise.append([np.median(X[(fq >= a) & (fq < b) & between]) if ((fq >= a) & (fq < b) & between).any() else 1e-9
                      for a, b in zip(edges, edges[1:])])
    amps = np.median(np.array(rows), axis=0)
    ref = amps.max()
    nz = np.median(np.array(noise), axis=0)
    return {
        'cycleHz': float(np.median(f0s)),
        'rpm': float(np.median(f0s) * 120),
        'orderDb': [round(float(20 * np.log10(a / ref)), 1) for a in amps],
        'noiseDb': [round(float(20 * np.log10(n / ref)), 1) for n in nz],
        'noiseBandsHz': [round(float(e)) for e in np.geomspace(60, 16000, 25)],
    }

out = {}
for name, rng in segs.items():
    t0, t1 = map(float, rng.split(':'))
    out[name] = measure(t0, t1)
    m = out[name]
    top = sorted(range(ORDERS), key=lambda k: -m['orderDb'][k])[:8]
    print(f"{name}: cycle {m['cycleHz']:.1f} Hz = {m['rpm']:.0f} rpm; strongest orders (x cycle):",
          [(k + 1, m['orderDb'][k]) for k in sorted(top)])
json.dump(out, open(dst, 'w'))
