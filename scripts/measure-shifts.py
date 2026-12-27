"""Find gear shifts in a reference onboard recording and measure how they behave.

Tracks the dominant engine line (bank firing, ~rpm/40) every 5 ms, finds sudden pitch steps,
and reports the pitch change, its duration, the level dip, and any high-frequency transient.
Usage: python3 scripts/measure-shifts.py ref.wav [lo_hz hi_hz]
"""
import sys, wave
import numpy as np

src = sys.argv[1]
lo, hi = (float(sys.argv[2]), float(sys.argv[3])) if len(sys.argv) > 3 else (170.0, 360.0)
with wave.open(src) as w:
    sr = w.getframerate()
    x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768

def band(sig, a, b):
    X = np.fft.rfft(sig)
    f = np.fft.rfftfreq(len(sig), 1 / sr)
    X[(f < a) | (f > b)] = 0
    return np.fft.irfft(X, len(sig))

eng = band(x, lo, hi)
hf = band(x, 3000, 9000)
hop, win = int(0.005 * sr), int(0.04 * sr)
t, f0, lvl, hfl = [], [], [], []
for i in range(0, len(x) - win, hop):
    seg = eng[i:i + win] * np.hanning(win)
    ac = np.correlate(seg, seg, 'full')[win - 1:]
    a, b = int(sr / hi), int(sr / lo)
    k = a + int(np.argmax(ac[a:b]))
    if 1 <= k < len(ac) - 1:
        y0, y1, y2 = ac[k - 1], ac[k], ac[k + 1]
        k = k + 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2 + 1e-12)
    t.append((i + win / 2) / sr); f0.append(sr / k)
    lvl.append(20 * np.log10(np.sqrt((x[i:i + win] ** 2).mean()) + 1e-9))
    hfl.append(20 * np.log10(np.sqrt((hf[i:i + win] ** 2).mean()) + 1e-9))
t, f0, lvl, hfl = map(np.array, (t, f0, lvl, hfl))
f0s = np.array([np.median(f0[max(0, j - 2):j + 3]) for j in range(len(f0))])

# A shift: pitch changes by >6% within 60 ms and holds the new value for the next 100 ms.
events, j = [], 25
while j < len(t) - 40:
    before = np.median(f0s[j - 20:j - 2])
    after = np.median(f0s[j + 10:j + 30])
    ch = (after - before) / before
    if abs(ch) > 0.06 and np.std(f0s[j - 20:j - 2]) / before < 0.03:
        seg = f0s[j - 4:j + 14]
        target = before + 0.9 * (after - before)
        k = np.argmax((seg - target) * np.sign(ch) >= 0)
        base_l = np.median(lvl[j - 20:j - 2]); base_h = np.median(hfl[j - 20:j - 2])
        dip = lvl[j - 4:j + 16].min() - base_l
        peak = lvl[j - 4:j + 16].max() - base_l
        hpk = hfl[j - 4:j + 16].max() - base_h
        events.append((t[j], ch * 100, k * 5, dip, peak, hpk, before * 40, after * 40))
        j += 40
    else:
        j += 1
print(f"{'time':>6} {'type':>5} {'pitch':>7} {'takes':>6} {'level dip':>9} {'level peak':>10} {'HF peak':>8}  rpm before->after (line x40)")
for (tt, ch, ms, dip, peak, hpk, rb, ra) in events:
    kind = 'UP' if ch < 0 else 'DOWN'
    print(f"{tt:6.2f} {kind:>5} {ch:+6.1f}% {ms:4d}ms {dip:+8.1f}dB {peak:+9.1f}dB {hpk:+7.1f}dB  {rb:6.0f} -> {ra:6.0f}")
