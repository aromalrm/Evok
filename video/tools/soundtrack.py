"""Evok launch soundtrack: original, made from scratch with numpy (no samples, no licences).

120 BPM, so one beat is 15 video frames at 30 fps and cuts land on beats. Run:
    python tools/soundtrack.py
"""
import wave
import numpy as np

SR = 44100
FPS = 30
SCENES = [80, 80, 160, 140, 150, 125, 125, 108, 110]
T = 14
TOTAL_FRAMES = sum(SCENES) - T * (len(SCENES) - 1)
DUR = TOTAL_FRAMES / FPS + 0.2
N = int(DUR * SR)
t = np.arange(N) / SR
mix = np.zeros((N, 2))
rng = np.random.default_rng(7)

# Scene starts in seconds; cuts are the midpoints of the transitions.
starts, f = [], 0
for d in SCENES:
    starts.append(f / FPS)
    f += d - T
cuts = [s + T / 2 / FPS for s in starts[1:]]
DROP = starts[1]           # the logo builds: the beat starts here
END = starts[-1]           # end card
BEAT = 0.5


def add(sig, at, gain=1.0, pan=0.0):
    i = int(at * SR)
    if i >= N:
        return
    sig = sig[: N - i]
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    mix[i : i + len(sig), 0] += sig * gain * l * 1.41
    mix[i : i + len(sig), 1] += sig * gain * r * 1.41


def env(n, a=0.005, d=0.2):
    x = np.arange(n) / SR
    return np.minimum(1, x / a) * np.exp(-x / d)


def kick():
    n = int(0.45 * SR)
    x = np.arange(n) / SR
    f = 42 + 110 * np.exp(-x / 0.035)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-x / 0.16) + 0.3 * np.tanh(np.sin(2 * np.pi * np.cumsum(f) / SR) * 3) * np.exp(-x / 0.03)


def hat(open_=False):
    n = int((0.18 if open_ else 0.05) * SR)
    noise = rng.standard_normal(n)
    hp = noise - np.concatenate([[0], noise[:-1]])
    return hp * env(n, 0.001, 0.06 if open_ else 0.012)


def clap():
    n = int(0.3 * SR)
    noise = rng.standard_normal(n)
    e = np.zeros(n)
    for k in (0, 0.01, 0.02):
        e += env(n, 0.001, 0.008) * (np.arange(n) / SR >= k)
    return noise * (e * 0.6 + env(n, 0.001, 0.12) * 0.5)


def tone(freq, dur, kind="saw", a=0.01, d=None, detune=0.0):
    n = int(dur * SR)
    x = np.arange(n) / SR
    out = np.zeros(n)
    for dt in ((-detune, 0, detune) if detune else (0,)):
        ph = (freq * (1 + dt)) * x
        if kind == "saw":
            out += 2 * (ph % 1) - 1
        elif kind == "sine":
            out += np.sin(2 * np.pi * ph)
        elif kind == "tri":
            out += 2 * np.abs(2 * (ph % 1) - 1) - 1
    out /= 3 if detune else 1
    e = np.minimum(1, x / a) * (np.exp(-x / d) if d else np.minimum(1, (dur - x) / 0.08))
    return out * e


def lowpass(sig, cutoff):
    # Simple one-pole low-pass, run twice.
    a = np.exp(-2 * np.pi * cutoff / SR)
    for _ in range(2):
        y = np.zeros_like(sig)
        acc = 0.0
        for i in range(len(sig)):
            acc = (1 - a) * sig[i] + a * acc
            y[i] = acc
        sig = y
    return sig


def whoosh(dur=0.6, up=True):
    n = int(dur * SR)
    x = np.linspace(0, 1, n)
    noise = rng.standard_normal(n)
    # Band sweep: mix of smoothed noise at a moving rate.
    sweep = np.zeros(n)
    k = 0.0
    for i in range(n):
        c = (0.02 + 0.5 * (x[i] if up else 1 - x[i])) ** 2
        k = (1 - c) * k + c * noise[i]
        sweep[i] = k
    shape = np.sin(np.pi * x) ** 2
    return sweep * shape * 3


def note(name):
    names = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}
    return 440 * 2 ** ((names[name[:-1]] + 12 * (int(name[-1]) + 1) - 69) / 12)


# Chords: Am – F – C – G, two beats each (one bar = 4 beats; each chord lasts a bar).
CHORDS = [("A2", ["A3", "C4", "E4"]), ("F2", ["F3", "A3", "C4"]), ("C3", ["G3", "C4", "E4"]), ("G2", ["G3", "B3", "D4"])]

# Intro: a rising filtered tone and ticks under the counter.
riser_len = DROP
n = int(riser_len * SR)
x = np.arange(n) / SR
f = 110 * 2 ** (x / riser_len * 2)
riser = (2 * ((np.cumsum(f) / SR) % 1) - 1) * (x / riser_len) ** 2 * 0.35
add(lowpass(riser, 1800), 0, 0.5)
for k in range(24):
    add(tone(1800 + k * 40, 0.03, "sine", 0.001, 0.01), 0.15 + k * 0.06, 0.12, (-1) ** k * 0.4)
add(whoosh(1.2, up=True), DROP - 1.1, 0.25)

# Beat from the drop until the end card.
beat_end = END
k = 0
tb = DROP
while tb < beat_end - 0.01:
    in_bar = k % 4
    add(kick(), tb, 0.9)
    add(hat(), tb + BEAT / 2, 0.18, 0.3)
    if in_bar in (1, 3):
        add(clap(), tb, 0.32, -0.1)
    if k % 8 == 7:
        add(hat(True), tb + BEAT * 0.75, 0.12, -0.3)
    k += 1
    tb += BEAT

# Bass and pads, a chord per bar.
bar = 4 * BEAT
tb, c = DROP, 0
while tb < END + bar:
    root, pad = CHORDS[c % 4]
    dur = min(bar, DUR - tb)
    if dur <= 0.05:
        break
    for s in range(4):  # pumping bass, ducked by the kick
        if tb + s * BEAT >= END:
            break
        add(lowpass(tone(note(root), BEAT * 0.9, "saw", 0.004, 0.25), 420), tb + s * BEAT + 0.06, 0.45)
    padsig = sum(tone(note(p), dur, "saw", 0.25, None, 0.006) for p in pad)
    add(lowpass(padsig, 1500), tb, 0.10, -0.2)
    add(lowpass(padsig, 1500), tb + 0.012, 0.10, 0.2)
    tb += bar
    c += 1

# A little pluck melody over the swipe and tasks scenes.
MEL = ["E5", "C5", "A4", "C5", "E5", "G5", "E5", "D5"]
for scene in (2, 5):
    st = starts[scene] + 0.25
    for i, nm in enumerate(MEL * 2):
        tt = st + i * BEAT / 2
        if tt > starts[scene] + SCENES[scene] / FPS - 0.6:
            break
        add(tone(note(nm), 0.35, "tri", 0.003, 0.12), tt, 0.13, 0.35 * ((-1) ** i))

# Whooshes on every cut.
for i, ct in enumerate(cuts[:-1]):
    add(whoosh(0.5, up=i % 2 == 0), ct - 0.28, 0.16, (-1) ** i * 0.5)

# End card: a big hit and a ringing chord.
add(kick(), END, 1.1)
add(clap(), END, 0.4)
ring = sum(tone(note(p), 3.2, "sine", 0.005, 1.4) for p in ["A3", "E4", "A4", "C5", "E5"])
add(ring, END, 0.16)
add(lowpass(sum(tone(note(p), 3.2, "saw", 0.01, 1.2, 0.006) for p in ["A2", "E3", "A3"]), 900), END, 0.18)

# Side-chain style duck after each kick, then a soft limiter.
duck = np.ones(N)
tb = DROP
while tb < END:
    i = int(tb * SR)
    m = min(N - i, int(0.22 * SR))
    duck[i : i + m] *= 1 - 0.45 * np.exp(-np.arange(m) / SR / 0.08)
    tb += BEAT
mix *= duck[:, None]
fade = np.minimum(1, (DUR - t) / 0.6)[:, None]
mix = np.tanh(mix * 1.1) * fade * 0.9

pcm = (mix * 32767).astype(np.int16)
with wave.open("public/soundtrack.wav", "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print(f"{DUR:.1f}s, drop at {DROP:.2f}s, end card at {END:.2f}s, cuts {[round(c, 2) for c in cuts]}")
