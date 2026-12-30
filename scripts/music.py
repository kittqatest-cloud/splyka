# Writes the music of the automatic edit: python scripts/music.py <folder for wav files> [name ...]
# Everything is computed here from sines and noise, no samples of anybody. The tracks are free for any use (CC0).
import sys, wave, numpy as np
R = 44100
f = lambda n: 440 * 2 ** ((n - 69) / 12)

class Song:
    def __init__(s, bpm, bars, seed):
        s.B = 60 / bpm; s.bars = bars; s.n = int(R * (bars * 4 * s.B + 4)); s.rng = np.random.default_rng(seed)
        s.dry = np.zeros((s.n, 2)); s.wet = np.zeros((s.n, 2)); s.duck = np.ones(s.n); s.pumped = np.zeros((s.n, 2))
    def add(s, at, x, g=1.0, pan=0.0, room=0.2, pump=False):
        i = int(at * R)
        if i >= s.n: return
        x = x[:s.n - i]; st = np.stack([x * np.sqrt((1 - pan) / 2), x * np.sqrt((1 + pan) / 2)], 1) * g
        (s.pumped if pump else s.dry)[i:i + len(x)] += st
        if room: s.wet[i:i + len(x)] += st * room
    def kick_duck(s, at, depth=.6, back=.24):
        i = int(at * R); k = int(back * R); k = min(k, s.n - i)
        if k > 0: s.duck[i:i + k] = np.minimum(s.duck[i:i + k], 1 - depth * (1 - np.linspace(0, 1, k)) ** 2)
    def done(s, size, bright, drive=1.15):
        # A room: noise that dies away, darker with time.
        k = int(size * R); t = np.arange(k) / R; ir = s.rng.normal(size=(k, 2)) * np.exp(-t * 6.9 / size)[:, None]
        F = np.fft.rfft(ir, axis=0); q = np.fft.rfftfreq(k, 1 / R); F *= (1 / (1 + (q / bright) ** 2) * (q > 160))[:, None]; ir = np.fft.irfft(F, k, axis=0); ir /= np.sqrt((ir ** 2).sum(0))
        m = 1 << int(np.ceil(np.log2(s.n + k)))
        wet = np.fft.irfft(np.fft.rfft(s.wet, m, axis=0) * np.fft.rfft(ir, m, axis=0), m, axis=0)[:s.n]
        x = s.dry + (s.pumped * s.duck[:, None]) + wet * (0.35 + .65 * s.duck[:, None])
        x = x - x.mean(0); x /= np.sqrt((x ** 2).mean()) * 6.5; x = np.tanh(x * drive) / np.tanh(drive * 1.6)
        t = np.arange(s.n) / R; x *= np.clip((t[-1] - t) / 3, 0, 1)[:, None]
        return x / np.abs(x).max() * .89

T = lambda l: np.arange(int(l * R)) / R
soft = lambda t, a, l, r: np.minimum(1, t / a) * np.minimum(1, np.maximum(0, l - t) / r)
def tone(n, l, harm, a=.005, d=None, r=.03, det=0.0, vib=0):
    t = T(l); ph = 2 * np.pi * (f(n + det) * t + (vib * np.sin(2 * np.pi * 5 * t) / (2 * np.pi * 5) * np.minimum(1, t / .5) * f(n) if vib else 0))
    o = sum(g * np.sin(h * ph) * (np.exp(-t * d * (1 + .35 * h)) if d else 1) for h, g in harm if f(n) * h < 15000)
    return o * soft(t, a, l, r)
SAW = lambda top, tilt=1.0: [(h, h ** -tilt) for h in range(1, top + 1)]
def chord(ns, l, harm, a, r, spread=.07):
    return [(sum(tone(n, l, harm, a, None, r, d) for n in ns), p) for d, p in ((-spread, -.7), (0, 0), (spread, .7))]
def pluck_string(rng, n, l, bright=.6):
    p = max(2, int(round(R / f(n)))); k = int(l * R); b = rng.uniform(-1, 1, p); b = bright * b + (1 - bright) * np.convolve(np.r_[b, b], np.ones(6) / 6)[p:2 * p]; b -= b.mean()
    out = np.empty(k + p); i = 0; damp = .996 if n > 60 else .998
    while i < k: out[i:i + p] = b; b = damp * .5 * (b + np.roll(b, 1)); i += p
    t = np.arange(k) / R; return out[:k] * np.minimum(1, (l - t) / .05)
def piano(n, l, v=1.0):
    x = tone(n, l, [(1, 1), (2, .5 * v), (3, .28 * v), (4, .16 * v), (5, .08 * v), (6, .05 * v)], .003, 1.1 + (n - 48) * .035, .12); k = tone(n, .05, [(9, 1), (13, .7)], .001, 40); x[:len(k)] += .02 * k; return x
def bell(n, l): return tone(n, l, [(1, 1), (2.76, .35), (5.4, .12)], .002, 2.6, .1)
def keys(n, l): t = T(l); return np.sin(2 * np.pi * f(n) * t + 1.1 * np.exp(-t * 3) * np.sin(2 * np.pi * f(n) * t)) * np.exp(-t * 1.0) * soft(t, .006, l, .12)
def kick(hard=1.0): t = T(.34); return np.sin(2 * np.pi * (47 * t + (95 * hard) / 32 * (1 - np.exp(-t * 32)))) * np.exp(-t * 9.5) + .25 * hard * np.exp(-t * 400) * np.sin(2 * np.pi * 1800 * t)
def noise(rng, l, lo, hi, d):
    k = int(l * R); X = np.fft.rfft(rng.normal(size=k)); q = np.fft.rfftfreq(k, 1 / R); X *= (1 / (1 + (lo / np.maximum(q, 1)) ** 4)) * (1 / (1 + (q / hi) ** 4)); x = np.fft.irfft(X, k); return x / np.abs(x).max() * np.exp(-np.arange(k) / R / d)
def clap(rng): x = noise(rng, .24, 900, 6500, .06); return x + sum(np.r_[np.zeros(int(q * R)), x][:len(x)] * .6 for q in (.011, .023))
def snare(rng): t = T(.22); return .55 * noise(rng, .22, 1200, 9000, .055) + .5 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 22)
def hat(rng, l=.05, d=.014): return noise(rng, l, 7500, 16000, d)
def rise(rng, l): x = noise(rng, l, 600, 9000, 1e9); return x * (np.arange(len(x)) / len(x)) ** 2.5
def boom(): t = T(2.2); return np.sin(2 * np.pi * (38 * t + 14 * (1 - np.exp(-t * 9)))) * np.exp(-t * 2.1) * np.minimum(1, t / .004)
def sub(n, l, d=1.6): t = T(l); return np.tanh(1.6 * np.sin(2 * np.pi * f(n) * t)) * np.exp(-t * d) * soft(t, .006, l, .05)

def morning():  # warm, 92: a plucked guitar pattern, a soft pad and a light beat
    s = Song(92, 37, 3); B = s.B; ch = [([48, 55, 60, 64, 67], 36), ([43, 50, 59, 62, 67], 31), ([45, 52, 60, 64, 69], 33), ([41, 53, 57, 60, 65], 29)]; tune = [(0, 76, 1.5), (1.5, 74, .5), (2, 72, 2), (4, 71, 1.5), (5.5, 74, .5), (6, 67, 2), (8, 72, 1.5), (9.5, 71, .5), (10, 69, 2), (12, 69, 1), (13, 72, 1), (14, 77, 1), (15, 76, 1)]
    for b in range(s.bars):
        t = b * 4 * B; ns, r = ch[b % 4]; main = b >= 2 and b < 35
        for q, k in enumerate((0, 2, 3, 4, 1, 3, 4, 2)): s.add(t + q * B / 2 + (.012 if q % 2 else 0), pluck_string(s.rng, ns[k], 1.9, .45), .17 if q % 4 else .22, (-.35, .3)[q % 2], .28)
        for x, p in chord([n + 12 for n in ns[1:4]], 4 * B + .6, [(1, 1), (2, .25), (3, .08)], .9, .9, .05): s.add(t, x, .022, p, .6)
        if main:
            s.add(t, sub(r + 12, 2 * B, 1.0), .15, 0, 0); s.add(t + 2.5 * B, sub(r + 12, 1.3 * B, 1.2), .11, 0, 0)
            for q in (0, 2.5): s.add(t + q * B, kick(.5), .3, 0, .05)
            for q in range(8): s.add(t + q * B / 2, noise(s.rng, .09, 5000, 12000, .028), .035 if q % 2 == 0 else .06, .25, .1)
            for q in (1, 3): s.add(t + q * B, noise(s.rng, .12, 1500, 6000, .03), .09, -.1, .25)
        if b >= 6 and b < 34 and (b - 6) % 8 < 4 and (b - 6) % 4 == 0:
            for at, n, l in tune: s.add(t + at * B, piano(n, l * B + .5, .8), .13, .1, .45)
    return s.done(1.9, 4600, 1.05), 2 * 4 * B
def yard():  # warm, 108: strums, hand claps and a glockenspiel
    s = Song(108, 43, 4); B = s.B; ch = [([53, 57, 60, 65], 29), ([48, 55, 60, 64], 24), ([50, 57, 62, 65], 26), ([46, 53, 58, 62], 22)]; tune = [(0, 81, .5), (.5, 84, .5), (1, 81, .5), (1.5, 79, .5), (2, 77, 2), (4, 79, 1), (5, 76, 1), (6, 72, 2), (8, 77, .5), (8.5, 79, .5), (9, 81, 1), (10, 77, 2), (12, 74, 1), (13, 77, 1), (14, 79, 2)]
    for b in range(s.bars):
        t = b * 4 * B; ns, r = ch[b % 4]; main = 4 <= b < 40
        for q, up in ((0, 0), (1, 0), (1.5, 1), (2.5, 1), (3, 0), (3.5, 1)):
            for k, n in enumerate(ns[::-1] if up else ns): s.add(t + q * B + k * .011, pluck_string(s.rng, n + 12, .75, .7), .12 if not up else .085, .2 - .12 * k, .2)
        s.add(t, sub(r + 12, 1.6 * B, 1.3), .16, 0, 0); s.add(t + 2 * B, sub(r + 19, 1.4 * B, 1.4), .12, 0, 0)
        if main:
            for q in (0, 2): s.add(t + q * B, kick(.6), .36, 0, .04)
            for q in (1, 3): s.add(t + q * B, clap(s.rng), .13, -.15, .35)
            for q in range(8): s.add(t + q * B / 2, noise(s.rng, .06, 6000, 14000, .02), .04, .3, .05)
        if b >= 4 and b < 40 and b % 4 == 0 and (b // 4) % 3 != 0:
            for at, n, l in tune: s.add(t + at * B, bell(n, 1.2), .085, -.15, .5)
    return s.done(1.4, 5200, 1.1), 4 * 4 * B
def horizon():  # cinema, 72: piano, strings that grow, deep drums
    s = Song(72, 30, 5); B = s.B; ch = [([50, 57, 62, 65], 26), ([46, 53, 58, 62], 22), ([53, 57, 60, 65], 29), ([48, 55, 60, 64], 24)]; tune = [(0, 74, 1.5), (1.5, 77, .5), (2, 76, 2), (4, 74, 1.5), (5.5, 70, .5), (6, 72, 2), (8, 69, 1.5), (9.5, 72, .5), (10, 77, 2), (12, 76, 3)]
    for b in range(s.bars):
        t = b * 4 * B; ns, r = ch[b % 4]; full = min(1, max(0, (b - 2) / 8)); main = 8 <= b < 26
        for q, k in enumerate((0, 1, 2, 3, 2, 1, 2, 3)): s.add(t + q * B / 2, piano(ns[k] + 12, 1.8, .6), .13 if q else .17, (-.25, .25)[q % 2], .5)
        for x, p in chord(ns + [ns[2] + 12], 4 * B + 1, SAW(6 + int(6 * full), 1.45), 1.1, 1.0, .06): s.add(t, x, .016 + .03 * full, p, .6)
        s.add(t, sub(r + 12, 4 * B, .4), .1 + .1 * full, 0, .05)
        if main:
            s.add(t, boom(), .42, 0, .35)
            for q, g in ((2, .5), (3, .35), (3.5, .45)): s.add(t + q * B, kick(.4), .4 * g, (-.3, .3)[int(q * 2) % 2], .6)
            if b % 4 == 0:
                for at, n, l in tune: s.add(t + at * B, tone(n, l * B + .4, SAW(7, 1.6), .12, None, .35, 0, .006), .055, .05, .6)
        elif b in (4,):
            for at, n, l in tune: s.add(t + at * B, piano(n + 12, l * B + .6, .7), .12, .1, .6)
        if b in (7, 15): s.add(t, rise(s.rng, 4 * B), .07, 0, .5)
    return s.done(3.4, 3600, 1.1), 2 * 4 * B
def road():  # cinema, 88: a string pulse and big drums
    s = Song(88, 36, 6); B = s.B; ch = [([52, 59, 64, 67], 28), ([48, 55, 60, 64], 24), ([55, 59, 62, 67], 31), ([50, 57, 62, 66], 26)]
    for b in range(s.bars):
        t = b * 4 * B; ns, r = ch[(b // 2) % 4]; main = 8 <= b < 32; g = min(1, .45 + b / 16)
        for q in range(16): s.add(t + q * B / 4, tone(ns[(0, 1, 2, 1)[q % 4]] + (12 if q % 8 == 6 else 0), B * .24, SAW(10, 1.2), .012, 3, .05), (.1 if q % 4 == 0 else .065) * g, (-.45, .45)[(q // 2) % 2], .4)
        for x, p in chord([ns[0] + 12, ns[2] + 12, ns[3] + 12], 4 * B + .8, SAW(7, 1.5), .9, .8, .06): s.add(t, x, .03 * g, p, .6)
        s.add(t, sub(r + 12, 4 * B, .5), .17 * g, 0, .05)
        if main:
            for q, v in ((0, 1), (.75, .5), (1.5, .7), (2, .9), (3, .6), (3.5, .75)): s.add(t + q * B, kick(.5) + .3 * np.r_[snare(s.rng), np.zeros(len(kick(.5)) - len(snare(s.rng)))], .36 * v, (-.25, .25)[int(q * 4) % 2], .5)
            if b % 2 == 0: s.add(t, boom(), .4, 0, .3)
        if b in (7, 19): s.add(t, rise(s.rng, 4 * B), .12, 0, .4)
        if b in (8, 20): s.add(t, noise(s.rng, 2.4, 2500, 12000, .7), .12, 0, .6)
    return s.done(2.8, 4200, 1.2), 4 * 4 * B
def talk():  # story, 84: electric piano and a quiet beat with room for a voice
    s = Song(84, 34, 7); B = s.B; ch = [([53, 57, 60, 64], 29), ([52, 55, 59, 62], 28), ([50, 53, 57, 60], 26), ([48, 52, 55, 59], 24)]
    for b in range(s.bars):
        t = b * 4 * B; ns, r = ch[b % 4]; main = 2 <= b < 32
        for q, l in ((0, 1.9), (2.5, 1.2)):
            for k, n in enumerate(ns): s.add(t + q * B + k * .014, keys(n + (0 if q else 0), l * B), .085, (-.3, -.1, .1, .3)[k], .35)
        s.add(t, sub(r + 12, 1.8 * B, 1.1), .19, 0, 0); s.add(t + 2.5 * B, sub(r + 12, 1.1 * B, 1.3), .14, 0, 0)
        if main:
            for q in (0, 2.25): s.add(t + q * B, kick(.4), .34, 0, .04)
            for q in (1, 3): s.add(t + q * B, noise(s.rng, .14, 1200, 5200, .035), .13, 0, .25)
            for q in range(8): s.add(t + (q + (.12 if q % 2 else 0)) * B / 2, hat(s.rng), .04 if q % 2 else .025, .2, .03)
    return s.done(1.5, 3200, 1.0), 2 * 4 * B
def air():  # story, 96: muted plucks over a pad
    s = Song(96, 39, 8); B = s.B; ch = [([55, 59, 62, 66], 31), ([52, 55, 59, 64], 28), ([48, 55, 59, 64], 24), ([50, 57, 62, 64], 26)]
    for b in range(s.bars):
        t = b * 4 * B; ns, r = ch[b % 4]; main = 2 <= b < 37
        for q in range(8): s.add(t + q * B / 2, tone(ns[(0, 2, 1, 3, 2, 0, 3, 1)[q]] + 12, B * .8, [(1, 1), (2, .3), (3, .12)], .004, 5), .1 if q % 4 == 0 else .07, (-.4, .4)[q % 2], .45)
        for x, p in chord(ns, 4 * B + .8, [(1, 1), (2, .3), (3, .1)], .8, .8, .05): s.add(t, x, .03, p, .5)
        s.add(t, sub(r + 12, 3.6 * B, .6), .16, 0, 0)
        if main:
            for q in (0, 2): s.add(t + q * B, kick(.35), .28, 0, .05)
            for q in range(4): s.add(t + (q + .5) * B, noise(s.rng, .07, 5500, 13000, .02), .04, .2, .08)
    return s.done(2.2, 3600, 1.0), 2 * 4 * B

SONGS = dict(morning=morning, yard=yard, horizon=horizon, road=road, talk=talk, air=air)
if __name__ == '__main__':
    for name in sys.argv[2:] or SONGS:
        x, main = SONGS[name](); w = wave.open(f'{sys.argv[1]}/{name}.wav', 'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(R)
        w.writeframes((x * 32767).astype('<i2').tobytes()); w.close(); print(name, round(len(x) / R, 1), 's, main part at', round(main, 3))
