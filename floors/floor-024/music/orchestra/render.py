"""Plays the scores of compose.py with recorded instruments and writes the music of the guardian fight.

    python fetch.py <sample folder>
    python compose.py
    python render.py <sample folder> --ffmpeg <ffmpeg with libmp3lame> [--wav <folder>] [--only boss-phase-1]

Needs numpy, scipy and numba. Every sound is a CC0 recording from samples.json; nothing is an oscillator. The hall is a
made impulse response. Writes docs/demos/floor-024/music/<id>.mp3, and <id>.wav plus one <id>.<part>.wav for each part into --wav.

The file holds the introduction, one lap of the loop, and `settle` more bars and a little of the next lap. The game loops from
`settle` bars after the introduction to the same place one lap later, where the tails of the lap before already sound, so the seam
needs no fade, and the padding of the MP3 encoder shifts both ends alike."""
import argparse
import json
import re
import subprocess
import warnings
from functools import lru_cache
from pathlib import Path

import numpy as np
from numba import njit
from scipy.io import wavfile
from scipy.ndimage import maximum_filter1d
from scipy.signal import butter, fftconvolve, lfilter, resample_poly, sosfilt

HERE = Path(__file__).resolve().parent
DEMO = HERE.parents[3] / 'docs/demos/floor-024/music'
RATE = 48000
EXTRA = .4  # seconds after the end of the loop, more than any decoder shifts a file
LOUDNESS, CEILING = -17, -1.5  # LUFS and dBTP of the files
NOTES = {n: i for i, n in enumerate(('C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'))}
BAD = {'BKCtbss_Spic_C1_v3_rr1'}  # not the note that its name says
ROOTS = {'trem_B2_v2_1': 47, 'Timpani1': 41.62, 'Timpani2': 46.79, 'Timpani3': 49.57, 'Timpani4': 52.51, 'Timpani5': 55.06}
STRINGS, BRASS, DRUMS = 'VSCO-2-CE/Strings/', 'VSCO-2-CE/Brass/', 'VCSL/Membranophones/Struck Membranophones/'
METAL, GIANT = 'VCSL/Idiophones/Struck Idiophones/', 'VSCO-2-CE/VSCO 1 Percussion/drums/other/ethnic/giant/'


def db(x):
    return 10 ** (x / 20)


# ---------- one recording ----------

def pitch_error(mono, midi):
    """Cents that a note is off its name, from the autocorrelation; 0 when the note is not clear."""
    n = min(len(mono), RATE // 2)
    if n < 4000:
        return 0
    x = mono[:n] * np.hanning(n)
    a = np.fft.irfft(np.abs(np.fft.rfft(x, 2 * n)) ** 2)[:n]
    hz = 440 * 2 ** ((midi - 69) / 12)
    lo, hi = int(44100 / hz / 1.045), int(44100 / hz * 1.045) + 2
    i = lo + int(a[lo:hi].argmax())
    if a[i] < .75 * a[0] or i in (lo, hi - 1):
        return 0
    bend = a[i - 1] - 2 * a[i] + a[i + 1]
    return 1200 * np.log2(44100 / (i + (a[i - 1] - a[i + 1]) / (2 * bend)) / hz)


class Take:
    """A recording: samples, its true pitch, the moment its attack is half up, its loudest moment, and its level."""

    def __init__(self, path):
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', wavfile.WavFileWarning)
            self.rate, x = wavfile.read(path)
        x = x.astype(np.float32) / (2 ** 31 if x.dtype == np.int32 else 2 ** 15)
        self.x = x if x.ndim == 2 else np.repeat(x[:, None], 2, 1)
        assert self.rate == 44100, path
        mono = self.x.mean(1)
        hop = self.rate // 200
        env = np.sqrt(np.convolve(mono ** 2, np.ones(2 * hop) / (2 * hop), 'same')[::hop])
        early = env[:300].max()
        self.rise = max(0, int(np.argmax(env > early * .45)) * hop)
        self.top = int(env.argmax()) * hop
        body = mono[self.rise:self.rise + int(.6 * self.rate)]
        self.level = float(np.sqrt(np.mean(body ** 2))) or 1
        self.root = None
        for name, root in ROOTS.items():
            if path.stem.startswith(name):
                self.root = root
        if self.root is None and (m := re.search(r'_([A-G]#?)(\d)(_|$)', path.stem)):
            self.root = NOTES[m[1]] + 12 * (int(m[2]) + 2)
            if 'chimes' not in path.stem:
                self.root += pitch_error(mono[self.rise + int(.05 * self.rate):], self.root) / 100


@lru_cache(None)
def takes(folder, pattern):
    found = sorted(p for p in (SAMPLES / folder).glob('*.wav') if re.search(pattern, p.stem) and p.stem not in BAD)
    assert found, (folder, pattern)
    return [Take(p) for p in found]


@lru_cache(None)
def kernel(step):
    """Windowed sincs for 512 places between two samples; lower when the recording is played faster, so nothing folds back."""
    span = max(1.0, step)
    d = (np.arange(-11, 13)[None] - np.arange(512)[:, None] / 512) / span
    w = np.sinc(d) * np.where(np.abs(d) < 12, .5 + .5 * np.cos(np.pi * d / 12), 0)
    return (w / w.sum(1, keepdims=True)).astype(np.float32)


@njit(cache=False, fastmath=True)
def lay(out, x, at, begin, step, count, gain, attack, hold, release, table):
    """Adds `count` samples of x, read from `begin` with `step`, at `at`."""
    for i in range(max(0, -at), min(count, out.shape[0] - at)):
        g = gain
        if i < attack:
            g *= .5 - .5 * np.cos(np.pi * i / attack)
        if i > hold:
            k = (i - hold) / release
            if k >= 1:
                break
            g *= (.5 + .5 * np.cos(np.pi * k)) * (1 - .3 * k)
        pos = begin + i * step
        base = int(np.floor(pos))
        row = int((pos - base) * 512)
        a = b = np.float32(0)
        if base >= 11 and base + 12 < x.shape[0]:
            for k in range(24):
                w = table[row, k]
                a += x[base - 11 + k, 0] * w
                b += x[base - 11 + k, 1] * w
        out[at + i, 0] += a * g
        out[at + i, 1] += b * g


# ---------- the instruments ----------

class Player:
    """Lays notes into the stereo track of one part."""

    def __init__(self, length):
        self.out, self.last = np.zeros((length, 2), np.float32), {}

    def play(self, group, seconds, hold, midi=None, shift=0, gain=0, release=.12, attack=.002, lead=.5, rng=None, near=2.6, top=False):
        """One take of `group` = (folder, pattern): a near one in pitch, never the one played last. `lead` seconds of the
        recording before its attack are kept; `top` puts its loudest moment, not its attack, on the beat."""
        pool = takes(*group)
        if midi is not None:
            best = min(abs(t.root - midi) for t in pool)
            pool = [t for t in pool if abs(t.root - midi) <= max(best + .3, min(near, best + 2.2))]
        if len(pool) > 1:
            pool = [t for t in pool if t is not self.last.get(group)]
        take = pool[int(rng.integers(len(pool)))]
        self.last[group] = take
        step = 2 ** (((midi - take.root) if midi is not None else 0) / 12 + shift / 12) * take.rate / RATE
        mark = take.top if top else take.rise
        begin = max(0, mark - lead * take.rate)
        before = (mark - begin) / step
        at = int(round(seconds * RATE - before))
        hold = int(before + hold * RATE)
        release = int(release * RATE)
        count = min(hold + release, int((len(take.x) - begin) / step))
        if count < hold + release:  # a take that ends early still ends softly
            release = min(release, count // 3)
            hold = count - release
        lay(self.out, take.x, at, begin, step, count, db(gain) * .05 / take.level, max(1, int(attack * RATE)), hold, max(1, release), kernel(round(max(1, step), 2)))


def loud(v):
    return (v - 1) * 20


def short_strings(folder, soft, hard, early=0):  # `early`: seconds that slow low notes start ahead of the beat
    def play(p, t, midi, hold, v, rng):
        # The bow is off the string soon; what rings on belongs to the hall.
        p.play((STRINGS + folder, hard if v > .62 else soft), t - early, max(.07, hold * .8), midi, gain=loud(v), release=.11, lead=.03, attack=.006, rng=rng)
    return play


def long_strings(folder, pattern, bite=None):
    def play(p, t, midi, hold, v, rng):
        p.play((STRINGS + folder, pattern), t - (.05 if 'trem' in folder else .02), hold, midi, gain=loud(v), release=.3, lead=.08, attack=.05, rng=rng)
        if bite:
            p.play((STRINGS + bite, r'_v2'), t, .16, midi, gain=loud(v) - 4, release=.15, lead=.03, attack=.004, rng=rng)
    return play


def brass(folder, held, tongued, players, tail=.16, early=0):
    def play(p, t, midi, hold, v, rng):
        for i in range(players):
            t2, bend = t - early + rng.normal(0, .006) + .004 * i, rng.normal(0, .045)
            if hold > .3:
                p.play((BRASS + folder + '/sus', held), t2, hold, midi, bend, loud(v), release=tail + .06, lead=.05, attack=.02, rng=rng)
                p.play((BRASS + folder + '/stac', tongued), t2, .14, midi, bend, loud(v) - 3, release=.14, lead=.04, attack=.004, rng=rng)
            else:
                p.play((BRASS + folder + '/stac', tongued), t2, max(.1, hold * .9), midi, bend, loud(v) + 2, release=tail, lead=.04, attack=.004, rng=rng)
    return play


def choir(p, t, midi, hold, v, rng):
    """Bowed sections with a slow start; the vowel is formed by the filters of the part (see VOWEL)."""
    folder, pattern = ('Cello Section/susvib', r'_v1') if midi < 58 else ('Viola Section/susvib', r'_v1')
    for i in range(3):
        p.play((STRINGS + folder, pattern), t + rng.normal(-.1, .03), hold + .1, midi, rng.normal(0, .08), loud(v), release=.6, lead=.02, attack=.28, rng=rng, near=4)


def bell(p, t, midi, hold, v, rng):
    tube = (METAL + 'Tubular Bells 1', r'(G#3|A#3)_ff')
    p.play(tube, t, 5.5, midi, gain=loud(v), release=2.5, lead=.01, rng=rng, near=30)
    p.play(tube, t, 3.5, midi + 12, gain=loud(v) - 9, release=2, lead=.01, rng=rng, near=30)
    p.play((METAL + 'Gong 1', r'gong_mf'), t, 3, shift=-5, gain=loud(v) - 10, release=2, lead=.02, rng=rng)


def gong(p, t, midi, hold, v, rng):
    p.play((METAL + 'Gong 1', r'gong_f+$'), t, 5, shift=-4, gain=loud(v), release=2.5, lead=.02, rng=rng)


def taiko(p, t, midi, hold, v, rng):
    if midi < 40:
        p.play((GIANT + 'mallet', r'_f+_' if v > .55 else r'_mf_'), t, .7, shift=-3 + rng.normal(0, .15), gain=loud(v), release=.5, lead=.02, rng=rng)
        p.play((DRUMS + 'Bass Drum 2', r'hit_f+$' if v > .6 else r'hit_mf'), t, .5, shift=rng.normal(0, .15), gain=loud(v) - 5, release=.6, lead=.02, rng=rng)
    else:
        p.play((DRUMS + 'Legacy Toms/tenor_lower', r'_f+_' if v > .6 else r'_m[fp]_'), t, .4, shift=-4 + rng.normal(0, .2), gain=loud(v), release=.4, lead=.02, rng=rng)
        p.play((GIANT + 'sticks', r'_(f|fff|mf)_'), t, .3, shift=-1 + rng.normal(0, .2), gain=loud(v) - 6, release=.3, lead=.02, rng=rng)


def snare(p, t, midi, hold, v, rng):
    layer = r'HitSN_v9' if v > .8 else r'HitSN_v7' if v > .55 else r'HitSN_v6' if v > .4 else r'HitSN_v5'
    p.play((DRUMS + 'Snare Drum, Modern 1', layer), t, .22, shift=-2 + rng.normal(0, .1), gain=loud(v), release=.25, lead=.01, rng=rng)
    p.play((DRUMS + 'Snare Drum, Rope Tension/Low', r'vl3' if v > .5 else r'vl2'), t, .25, gain=loud(v) - 3, release=.3, lead=.01, rng=rng)


def timpani(p, t, midi, hold, v, rng):
    p.play((DRUMS + 'Timpani 1/Hit', r'_v4_' if v > .6 else r'_v3_'), t, .9, midi, gain=loud(v), release=.9, lead=.01, rng=rng, near=3)


def cymbal(p, t, midi, hold, v, rng):
    p.play((METAL + 'Clash Cymbals 1', r'_ff' if v > .8 else r'_mf'), t, 1.6, shift=-1, gain=loud(v), release=2.4, lead=.01, rng=rng)


def swell(p, t, midi, hold, v, rng):
    p.play((METAL + 'Suspended Cymbal 1', r'cresc_(1.5|2)s'), t + hold - .03, .06, gain=loud(v), release=1.1, lead=hold, attack=hold * .5, rng=rng, top=True)


def iron(p, t, midi, hold, v, rng):
    p.play((METAL + 'Anvil', r'_v3_'), t, .35, shift=-8, gain=loud(v), release=.6, lead=.005, rng=rng)
    p.play((METAL + 'Brake Drum', r'BrakeDrum2_Hammer\d_v[23]'), t, .4, shift=-6, gain=loud(v) - 4, release=.5, lead=.005, rng=rng)


def water(p, t, midi, hold, v, rng):
    p.play(('VCSL/Membranophones/Other Membranophones/Ocean Drum', r'Sus_[23]'), t + hold * .55, hold * 1.2, gain=loud(v), release=1.8, lead=hold * .5, attack=hold * .6, rng=rng, top=True)


# name: how it plays, its level in the mix (LUFS of its loud moments), left -1 .. right 1, how much hall (dB), low cut, high cut (Hz)
PARTS = {
    'violins': (short_strings('Violin Section/Spic', r'_v1', r'_v2'), -23, -.4, -9, 180, 12000),
    'violins held': (long_strings('Violin Section/susVib', r'_v2', 'Violin Section/Spic'), -19.5, -.35, -8, 180, 11000),
    'violins2': (short_strings('Violin Section/Spic', r'_v1', r'_v2'), -26.5, -.15, -10, 180, 9000),
    'violas': (short_strings('Viola Section/spic', r'_v1', r'_v2'), -24, .2, -11, 120, 9000),
    'cellos': (short_strings('Cello Section/spic', r'_v1', r'_v2'), -21.5, .35, -12, 60, 9000),
    'basses': (short_strings('Solo Contrabass/Spic', r'_v1', r'_v[13]', .02), -22, .2, -15, 30, 5000),
    'low strings': (long_strings('Cello Section/trem', r'_v2'), -23, .25, -9, 40, 7000),
    'horns': (brass('F Horn', r'_v[34]', r'_v[23]', 4, .2), -18.5, -.25, -7, 80, 9000),
    'trumpets': (brass('Trumpet', r'_v3', r'_v3', 2), -20, .15, -8, 200, 8500),
    'trombones': (brass('Tenor Trombone', r'_v3', r'_v4', 2), -21, .3, -9, 60, 8000),
    'tuba': (brass('Tuba', r'_v3', r'_v2', 1, early=.03), -23, .1, -11, 30, 4000),
    'choir': (choir, -25, 0, -4, 90, 5200),
    'bell': (bell, -23, 0, -6, 45, 7000),
    'gong': (gong, -25, 0, -8, 40, 8000),
    'taiko': (taiko, -18.5, 0, -11, 32, 9000),
    'timpani': (timpani, -23, -.15, -10, 40, 7000),
    'snare': (snare, -25.5, .05, -11, 130, 11000),
    'cymbal': (cymbal, -26, -.2, -10, 300, 13000),
    'swell': (swell, -26, .25, -10, 350, 12000),
    'iron': (iron, -31, .35, -8, 200, 6000),
    'water': (water, -34, 0, -10, 100, 6000),
}
# An open "ah" that leans to "oh", as (Hz, width, level): what turns bowed sections into something like voices.
VOWEL = [(430, 130, 0), (780, 160, -3), (1150, 200, -10), (2650, 320, -15), (3300, 420, -19)]


# ---------- filters, levels, the hall ----------

def cut(x, low, high):
    x = sosfilt(butter(2, low, 'high', fs=RATE, output='sos'), x, axis=0)
    return sosfilt(butter(2, high, 'low', fs=RATE, output='sos'), x, axis=0)


def bell_curve(x, hz, q, gain):
    a, w = 10 ** (gain / 40), 2 * np.pi * hz / RATE
    al = np.sin(w) / (2 * q)
    b, a2 = np.array([1 + al * a, -2 * np.cos(w), 1 - al * a]), np.array([1 + al / a, -2 * np.cos(w), 1 - al / a])
    return lfilter(b / a2[0], a2 / a2[0], x, axis=0)


def shelf(x, hz, gain):
    """Lifts what lies above `hz`."""
    return x + (db(gain) - 1) * sosfilt(butter(1, hz, 'high', fs=RATE, output='sos'), x, axis=0)


def formants(x):
    out = np.zeros_like(x, np.float64)
    for hz, width, gain in VOWEL:
        out += db(gain) * sosfilt(butter(1, [hz - width / 2, hz + width / 2], 'band', fs=RATE, output='sos'), x, axis=0)
    return out + db(-20) * x


def weighted(x):
    """The K weighting of ITU-R BS.1770 at 48 kHz."""
    x = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, .73248077421585], x, axis=0)
    return lfilter([1, -2, 1], [1, -1.99004745483398, .99007225036621], x, axis=0)


def blocks(x):
    """Loudness of every 400 ms, a new one each 100 ms."""
    power = np.cumsum(np.vstack([np.zeros((1, 2)), weighted(x) ** 2]), axis=0)
    ends = np.arange(int(.4 * RATE), len(x) + 1, RATE // 10)
    return -.691 + 10 * np.log10(np.maximum(1e-12, ((power[ends] - power[ends - int(.4 * RATE)]) / (.4 * RATE)).sum(1)))


def loudness(x):
    level = blocks(x)
    mean = lambda v: 10 * np.log10(np.mean(10 ** (v / 10)))
    level = level[level > -70]
    return mean(level[level > mean(level) - 10])


def true_peak(x):
    return 20 * np.log10(max(np.abs(resample_poly(x[:, c], 4, 1)).max() for c in (0, 1)))


def hall():
    """The lock chamber: wet stone and iron under a high roof. Noise that dies away, the low notes longest, after a few early echoes."""
    rng, n = np.random.default_rng(24), int(3.2 * RATE)
    t, out = np.arange(n) / RATE, np.zeros((n, 2))
    for hz, rt in ((125, 2.5), (250, 2.5), (500, 2.3), (1000, 2.0), (2000, 1.6), (4000, 1.1), (8000, .7)):
        noise = sosfilt(butter(2, [hz / 1.414, min(hz * 1.414, 20000)], 'band', fs=RATE, output='sos'), rng.normal(size=(n, 2)), axis=0)
        out += noise * (10 ** (-3 * t / rt))[:, None]
    out *= np.minimum(1, t / .03)[:, None]
    out /= np.sqrt((out ** 2).sum(0)).mean()
    late = int(.024 * RATE)
    out = np.vstack([np.zeros((late, 2)), out])[:n]
    for c in (0, 1):
        for _ in range(9):
            s = rng.uniform(.011, .085)
            out[int(s * RATE), c] += rng.choice((-1, 1)) * .22 * (1 - s / .11)
    return cut(out, 170, 9500)


def place(x, pan, width=.75):
    mid, side = x.mean(1), (x[:, 0] - x[:, 1]) / 2 * width
    angle = (pan + 1) * np.pi / 4
    return np.stack([(mid + side) * np.cos(angle), (mid - side) * np.sin(angle)], 1) * 1.414


def glue(x, over=-14.5, ratio=1.6):
    """A slow, shallow compressor on the whole band."""
    power = lfilter([1 - (k := np.exp(-1 / (.05 * RATE)))], [1, -k], (weighted(x) ** 2).sum(1))
    want = np.minimum(0, (over - 10 * np.log10(np.maximum(power, 1e-9))) * (1 - 1 / ratio))
    k = np.exp(-1 / (.12 * RATE))
    return x * db(lfilter([1 - k], [1, -k], want))[:, None]


def limit(x, ceiling):
    """Turns down just before a peak and back up after it; checks between the samples too."""
    peak = np.max([np.abs(resample_poly(x[:, c], 4, 1)).reshape(-1, 4).max(1) for c in (0, 1)], axis=0)
    need = np.minimum(1, db(ceiling - .15) / np.maximum(peak, 1e-9))
    ahead = int(.004 * RATE)
    low = 1 - maximum_filter1d(1 - need, 2 * ahead + 1)
    win = np.hanning(2 * ahead + 1)
    fast = np.convolve(low, win / win.sum(), 'same')
    k = np.exp(-1 / (.06 * RATE))  # let go slowly
    held = slow_release(fast, k)
    return x * held[:, None], 20 * np.log10(held.min())


@njit(cache=True)
def slow_release(g, k):
    out, now = np.empty_like(g), 1.0
    for i in range(len(g)):
        now = g[i] if g[i] < now else g[i] + (now - g[i]) * k
        out[i] = now
    return out


# ---------- a whole piece ----------

def times(track):
    bar = track['timeSignature'][0] * 4 / track['timeSignature'][1]
    beat = 60 / track['bpm']
    intro, lap = track['loop']['startBeat'] * beat, (track['loop']['endBeat'] - track['loop']['startBeat']) * beat
    settle = track['recording']['settle'] * bar * beat
    return bar, beat, intro, lap, settle


def perform(track, wav):
    bar, beat, intro, lap, settle = times(track)
    length = int(round((intro + lap + settle + EXTRA + 1) * RATE))
    dry, wet = np.zeros((length, 2)), np.zeros((length, 2))
    first = int(track['loop']['startBeat'] / bar)
    report = {}
    for index, voice in enumerate(track['voices']):
        name = voice['instrument']
        play, level, pan, send, low, high = PARTS[name]
        player = Player(length)
        order = list(range(track['bars'])) + list(range(first, first + track['recording']['settle'] + 1))
        for turn, b in enumerate(order):
            again = turn >= track['bars']
            # The same bar is played the same way each time round, so that both ends of the loop match.
            rng = np.random.default_rng([24, index, b])
            if b == first:
                player.last = {}
            for start, midi, size, v in track['patterns'][voice['sequence'][b]]:
                t = (b * bar + start) * beat + (lap if again else 0)
                stray = 0 if play in (swell, water, bell) else np.clip(rng.normal(0, .0045), -.01, .01)
                play(player, t + stray + .02, midi, size * beat, float(np.clip(v + rng.normal(0, .025), .05, 1.1)), rng)
        x = cut(player.out.astype(np.float64), low, high)
        if name == 'choir':
            x = formants(x)
        x = place(x, pan)
        heard = blocks(x)
        x *= db(level - np.percentile(heard[heard > heard.max() - 25], 85))
        report[name] = round(float(loudness(x)), 1)
        dry += x
        wet += x * db(send)
        if wav:
            save(wav / f"{track['id']}.{name}.wav", x)
    room = hall()
    mix = dry + np.stack([fftconvolve(wet[:, c], room[:, c])[:length] for c in (0, 1)], 1)
    mix = cut(mix, 30, 15500)
    mix = bell_curve(mix, 290, .8, -1.5)
    mix = bell_curve(mix, 3000, .7, -1.5)  # where blades and warnings speak
    mix = shelf(mix, 6000, 3)
    mix = glue(mix * db(-15 - loudness(mix)))
    for _ in range(3):
        mix *= db(LOUDNESS - loudness(mix))
        mix, least = limit(mix, CEILING)
    end = int(round((intro + lap + settle + EXTRA) * RATE))
    mix = mix[:end]
    # Both ends of the loop agree to a hair already; the last bit makes the next lap an exact copy.
    a, n = int(round((intro + settle) * RATE)), int(round(lap * RATE))
    seam = float(np.abs(mix[a:end - n] - mix[a + n:end]).max())
    fade = np.linspace(0, 1, int(.25 * RATE))[:, None]
    mix[a + n - len(fade):a + n] = mix[a + n - len(fade):a + n] * (1 - fade) + mix[a - len(fade):a] * fade
    mix[a + n:end] = mix[a:end - n]
    return mix, report, {'limiter': round(float(least), 1), 'seam before copy': round(seam, 4)}


def save(path, x):
    wavfile.write(path, RATE, np.round(np.clip(x, -1, 1) * 32767).astype(np.int16))


def main():
    global SAMPLES
    parser = argparse.ArgumentParser()
    parser.add_argument('samples', type=Path)
    parser.add_argument('--ffmpeg', default='ffmpeg')
    parser.add_argument('--wav', type=Path)
    parser.add_argument('--only', default='boss-phase-1,boss-phase-2')
    opts = parser.parse_args()
    SAMPLES = opts.samples
    wav = opts.wav or HERE / '__pycache__'
    wav.mkdir(parents=True, exist_ok=True)
    for name in opts.only.split(','):
        track = json.loads((HERE.parent / f'{name}.json').read_text(encoding='utf8'))
        mix, parts, notes = perform(track, opts.wav)
        save(wav / f'{name}.wav', mix)
        target = DEMO / track['recording']['file']
        subprocess.run([opts.ffmpeg, '-v', 'error', '-y', '-i', str(wav / f'{name}.wav'), '-map_metadata', '-1', '-c:a', 'libmp3lame', '-abr', '1', '-b:a', '144k', str(target)], check=True)
        print(name, f'{len(mix) / RATE:.2f} s', f'{loudness(mix):.1f} LUFS', f'{true_peak(mix):.1f} dBTP', notes, f'{target.stat().st_size / 1e6:.2f} MB')
        print('  ', parts)


if __name__ == '__main__':
    main()
