"""Build the exterior engine loop from a real trackside recording of a V6 turbo hybrid car.

Source: Freesound 410894 by wandererscapes (CC0), 2014, one car at full throttle receding down a
straight, 1.4 to 2.7 s. Steps: track the firing frequency, resample so the pitch is constant,
level each frequency band, then cut to a whole number of engine cycles with a crossfaded seam.
The game resamples this one loop to the rpm (no grains, so no rattle). Writes a small mono mp3 with
periodic padding either side (decoder delay can't click the seam) and a manifest to public/audio/.

Usage: python3 scripts/build-engine-samples.py [source]  (downloads the preview if omitted)
Needs numpy and ffmpeg.
"""
import json, os, subprocess, sys, tempfile, urllib.request, wave
import numpy as np

URL = 'https://cdn.freesound.org/previews/410/410894_7987814-hq.mp3'
SEG = (1.4, 2.7)  # s, cleanest full-throttle part: strongest tone, least wind and mic bump
SR = 44100
PAD_S = 0.1  # s of periodic padding either side
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'audio')


def load(path):
    tmp = tempfile.mktemp(suffix='.wav')
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', path, '-ac', '1', '-ar', str(SR), tmp], check=True)
    with wave.open(tmp) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768
    os.remove(tmp)
    return x


def track_firing(x, lo=380, hi=520, hop=0.01, n=8192):
    """Firing frequency per hop, by a harmonic sum over f, 2f, 3f with parabolic refinement."""
    win = np.hanning(n)
    fq = np.fft.rfftfreq(n, 1 / SR)
    cand = np.arange(lo, hi, 0.25)
    ts, fs = [], []
    for c in np.arange(n / 2 / SR, (len(x) - n / 2) / SR, hop):
        i = int(c * SR) - n // 2
        X = np.abs(np.fft.rfft(x[i:i + n] * win))
        sc = sum(np.interp(k * cand, fq, X) / k ** 0.5 for k in (1, 2, 3))
        j = int(np.clip(np.argmax(sc), 1, len(sc) - 2))
        a, b, d = sc[j - 1], sc[j], sc[j + 1]
        ts.append(c)
        fs.append(cand[j] + 0.25 * 0.5 * (a - d) / (a - 2 * b + d + 1e-12))
    fs = np.array(fs)
    med = np.array([np.median(fs[max(0, k - 7):k + 8]) for k in range(len(fs))])  # drop octave slips
    return np.array(ts), med


def flatten(x, ts, fs, f_ref):
    """Resample with a time-varying rate so the firing frequency is f_ref throughout."""
    out, p = [], ts[0] * SR
    end = ts[-1] * SR
    while p < end - 1:
        f = np.interp(p / SR, ts, fs)
        i = int(p)
        out.append(x[i] + (x[i + 1] - x[i]) * (p - i))
        p += f_ref / f
    return np.array(out)


def highpass(x, fc=140):
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    X *= 1 / np.sqrt(1 + (fc / np.maximum(f, 1)) ** 8)
    return np.fft.irfft(X, len(x))


def level(y, win_s=0.08):
    """Divide out the slow loudness envelope (the car receding, gusts) so the loop holds a constant level."""
    n = int(win_s * SR)
    k = np.hanning(n); k /= k.sum()
    env = np.sqrt(np.convolve(y ** 2, k, mode='same'))
    return y / np.maximum(env, env.max() * 0.05)


def level_bands(y, edges=(140, 1000, 3000, 7000, 20000)):
    """Level each band on its own: the highs (hiss, crowd) fluctuate apart from the tone and read as a rattle."""
    X = np.fft.rfft(y)
    f = np.fft.rfftfreq(len(y), 1 / SR)
    out = np.zeros_like(y)
    for lo, hi in zip(edges, edges[1:]):
        b = np.fft.irfft(np.where((f >= lo) & (f < hi), X, 0), len(y))
        rms = np.sqrt(np.mean(b ** 2))
        out += level(b, 0.05) * rms
    return out


def circular(y, period, fade_s=0.25):
    """Trim to a whole number of engine cycles and crossfade the tail into the head."""
    nf = int(fade_s * SR)
    k = int((len(y) - nf) / period)
    L = int(round(k * period))
    t = np.linspace(0, np.pi / 2, nf)
    z = y[:L].copy()
    z[:nf] = y[:nf] * np.sin(t) + y[L:L + nf] * np.cos(t)
    return z, k * period / SR


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else None
    if not path:
        path = tempfile.mktemp(suffix='.mp3')
        req = urllib.request.Request(URL, headers={'User-Agent': 'formula-sim-build'})
        open(path, 'wb').write(urllib.request.urlopen(req).read())
    x = load(path)
    x = x[int((SEG[0] - 0.2) * SR):int((SEG[1] + 0.2) * SR)]
    ts, fs = track_firing(x)
    f_ref = float(np.median(fs))
    y = level_bands(highpass(flatten(x, ts, fs, f_ref)))
    z, dur = circular(y, SR / (f_ref / 6))  # engine cycle = 6 firings for a V6
    z *= 0.25 / np.sqrt(np.mean(z ** 2))
    pad = int(PAD_S * SR)
    full = np.clip(np.concatenate([z[-pad:], z, z[:pad]]), -1, 1)
    tmp = tempfile.mktemp(suffix='.wav')
    with wave.open(tmp, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((full * 32767).astype(np.int16).tobytes())
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', tmp, '-ac', '1', '-b:a', '80k', os.path.join(OUT, 'engine-ext.mp3')], check=True)
    os.remove(tmp)
    man = {'file': 'engine-ext.mp3', 'rpm': round(f_ref * 20), 'loopStart': PAD_S, 'loopEnd': PAD_S + len(z) / SR}
    json.dump(man, open(os.path.join(OUT, 'engine-ext.json'), 'w'), indent=1)
    print(f"{f_ref * 20:.0f} rpm, {dur:.2f} s loop, {os.path.getsize(os.path.join(OUT, 'engine-ext.mp3')) // 1024} KB")


if __name__ == '__main__':
    main()
