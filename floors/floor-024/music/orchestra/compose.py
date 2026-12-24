"""Writes the two scores of the guardian fight, ../boss-phase-1.json and ../boss-phase-2.json. Original music for floor 24.

    python compose.py

Both are in 7/8, felt 2+2+3, on C sharp (Phrygian dominant), and share two themes:
  hammer   C# - G# - A : a fifth up like the bell, then the half step above it, answered on the way down;
  sluice   the wide tune over F#m - D - A - E, when the gate gives way.
Phase 1 (120 BPM) states both at walking weight. Phase 2 (150 BPM) packs two bars of the hammer into one, throws the sluice
an octave up, breaks down to bell and choir on the hammer stretched out, and returns a whole step higher.
Bars 0 and 1 of each are an introduction that the loop does not repeat.
A bar is written in sixteenths, 0 to 13; a note is (start, pitch, length, strength)."""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = [HERE.parent, HERE.parents[3] / 'docs/demos/floor-024/music']
STEPS = 14

# Chords: pitch class of the root (C# = 1), third, and three pad notes around middle C.
CHORDS = {'C#': (1, 4, (56, 61, 65)), 'D': (2, 4, (57, 62, 66)), 'E': (4, 4, (56, 59, 64)), 'F#m': (6, 3, (57, 61, 66)),
          'A': (9, 4, (57, 61, 64)), 'Bm': (11, 3, (59, 62, 66)), 'G#m': (8, 3, (59, 63, 68)), 'B': (11, 4, (59, 63, 66)),
          'F#': (6, 4, (58, 61, 66)), 'C#m': (1, 3, (56, 61, 64)), 'D#': (3, 4, (58, 63, 67)), 'G#': (8, 4, (56, 60, 63))}


def low(chord, floor):
    """The root of the chord, at or above `floor`."""
    return floor + (CHORDS[chord][0] - floor) % 12


class Score:
    def __init__(self, bars):
        self.bars, self.voices = bars, {}

    def add(self, name, bar, notes, up=0, by=1.0):
        line = self.voices.setdefault(name, [[] for _ in range(self.bars)])
        for start, pitch, length, strength in notes:
            line[bar].append([start / 4, pitch + up, min(length, STEPS - start) / 4, round(min(1, max(.05, strength * by)), 3)])

    def tune(self, name, bar, phrase, up=0, by=1.0):
        for i, notes in enumerate(phrase):
            self.add(name, bar + i, notes, up, by)


def line(*bars, strength=.85):
    """Bars of (pitch, length) from the first sixteenth on; pitch 0 is a rest. Notes on the three beats are stronger."""
    made = []
    for bar in bars:
        at, notes = 0, []
        for pitch, length in bar:
            if pitch:
                notes.append((at, pitch, length, strength + (.1 if at in (0, 4, 8) else 0)))
            at += length
        assert at == STEPS, bar
        made.append(notes)
    return made


# ---------- the themes ----------

HAMMER = line([(61, 4), (68, 4), (69, 6)], [(68, 4), (66, 4), (65, 6)], [(61, 4), (68, 4), (71, 6)], [(69, 2), (68, 2), (66, 4), (68, 6)],
              [(73, 4), (71, 4), (69, 6)], [(71, 4), (69, 4), (68, 6)], [(69, 4), (68, 4), (66, 6)], [(68, 2), (66, 2), (65, 2), (62, 2), (61, 6)])
HAMMER_UNDER = ['C#', 'C#', 'C#', 'D', 'F#m', 'E', 'D', 'C#']
SLUICE = line([(73, 8), (69, 2), (71, 2), (73, 2)], [(74, 8), (73, 2), (71, 2), (69, 2)], [(76, 8), (73, 2), (74, 2), (76, 2)], [(74, 4), (73, 4), (71, 6)],
              [(73, 8), (78, 2), (76, 2), (73, 2)], [(78, 8), (76, 2), (74, 2), (69, 2)], [(74, 4), (73, 4), (71, 6)], [(73, 4), (68, 4), (77, 6)])
SLUICE_UNDER = ['F#m', 'D', 'A', 'E', 'F#m', 'D', 'Bm', 'C#']
# The slow line of horns and cellos below the sluice.
UNDERTOW = line([(61, 8), (57, 6)], [(62, 8), (57, 6)], [(64, 8), (61, 6)], [(59, 8), (56, 6)],
                [(61, 8), (66, 6)], [(66, 8), (62, 6)], [(62, 8), (59, 6)], [(61, 8), (65, 6)], strength=.75)
FAST = line([(61, 2), (68, 2), (69, 3), (68, 1), (66, 2), (68, 2), (65, 2)], [(66, 2), (65, 2), (62, 4), (65, 2), (62, 2), (61, 2)],
            [(61, 2), (68, 2), (71, 3), (69, 1), (68, 2), (69, 2), (71, 2)], [(69, 2), (68, 2), (66, 2), (65, 2), (68, 6)],
            [(73, 3), (71, 1), (69, 2), (71, 2), (73, 4), (69, 2)], [(71, 3), (69, 1), (68, 2), (69, 2), (71, 4), (68, 2)],
            [(69, 3), (68, 1), (66, 2), (68, 2), (69, 4), (66, 2)], [(68, 2), (66, 2), (65, 2), (62, 2), (61, 6)])
FAST_UNDER = ['C#', 'D', 'C#', 'C#', 'F#m', 'E', 'D', 'C#']
STRETCHED = line([(61, 8), (68, 6)], [(69, 14)], [(68, 8), (65, 6)], [(66, 14)], [(62, 8), (66, 6)], [(71, 14)], [(70, 8), (67, 6)], [(70, 6), (75, 8)])
STRETCHED_UNDER = ['C#', 'D', 'C#', 'D', 'Bm', 'Bm', 'D#', 'D#']
SCALE = [61, 62, 65, 66, 68, 69, 71]  # C# Phrygian dominant


# ---------- the machine under them ----------

def chug(chord, floor, shape, by=1.0):
    """Running sixteenths. `shape`: r root, 5 fifth, 8 octave, n the note that colours the chord above the octave, . rest."""
    root, third = low(chord, floor), CHORDS[chord][1]
    step = {'r': 0, '5': 7, '8': 12, 't': third, 'n': 13 if chord in ('C#', 'D#', 'G#') else 12 + third}
    loud = {0: 1, 4: .92, 8: .97, 11: .84}
    return [(i, root + step[c], 1, by * loud.get(i, .68 if i % 2 else .76)) for i, c in enumerate(shape) if c != '.']


SHAPES = {'cellos': 'rr8r5r8rn8r58r', 'violas': '8r5r8r5r8nr858', 'violins2': 'r5858n8585n858'}


def machine(s, bar, chord, sections, by=1.0):
    for name in sections:
        s.add(name, bar, chug(chord, {'cellos': 45, 'violas': 53, 'violins2': 61}[name], SHAPES[name], by))


def basses(s, bar, chord, by=1.0, full=False):
    r = low(chord, 28)
    hits = [(0, 1), (2, .7), (4, .9), (6, .7), (8, 1), (10, .75), (12, .8)] if full else [(0, 1), (4, .85), (8, .95), (10, .6), (12, .7)]
    s.add('basses', bar, [(i, r, 2, v * by) for i, v in hits])


def stabs(s, bar, chord, hits, by=1.0):
    """Low brass, short: fifth and third in the trombones, the root in the tuba."""
    a, b, c = CHORDS[chord][2]
    for at, length, v in hits:
        s.add('trombones', bar, [(at, p - 12, length, v * by) for p in (a, b, c)])
        s.add('tuba', bar, [(at, low(chord, 29), length, v * by)])


def held(s, bar, chord, by=1.0, brass=False, choir=True):
    notes = CHORDS[chord][2]
    if choir:
        s.add('choir', bar, [(0, p, 14, by) for p in (*notes, low(chord, 45))])
    if brass:
        s.add('trombones', bar, [(0, p - 12, 14, by * .85) for p in notes])
        s.add('tuba', bar, [(0, low(chord, 29), 14, by * .85)])


def drums(s, bar, kind, by=1.0):
    taiko = {'walk': [(0, 36, 1), (4, 43, .6), (8, 36, .9), (11, 43, .5), (12, 43, .6)],
             'drive': [(0, 36, 1), (3, 43, .5), (4, 36, .8), (6, 43, .5), (8, 36, 1), (10, 43, .55), (11, 43, .6), (12, 36, .7), (13, 43, .5)],
             'storm': [(0, 36, 1), (1, 43, .45), (2, 43, .55), (4, 36, .95), (6, 43, .6), (7, 43, .5), (8, 36, 1), (9, 43, .5), (10, 43, .6), (11, 36, .8), (12, 43, .7), (13, 43, .6)],
             'half': [(0, 36, 1), (8, 36, .7), (12, 43, .45), (13, 43, .5)],
             'fill': [(0, 36, 1), (2, 43, .6), (3, 43, .6), (4, 36, .8), (5, 43, .6), (6, 43, .7), (7, 43, .7), (8, 36, .9), (9, 43, .8), (10, 43, .8), (11, 36, .95), (12, 36, 1), (13, 43, .9)]}[kind]
    snare = {'walk': [(8, .5), (13, .3)], 'drive': [(4, .75), (7, .3), (11, .8), (13, .4)],
             'storm': [(2, .3), (4, .85), (6, .35), (7, .35), (9, .35), (11, .9), (12, .4), (13, .5)], 'half': [],
             'fill': [(i, .35 + .045 * i) for i in range(14)]}[kind]
    s.add('taiko', bar, [(i, p, 1, v) for i, p, v in taiko], by=by)
    s.add('snare', bar, [(i, 60, 1, v) for i, v in snare], by=by)


def timpani(s, bar, chord, hits=((0, 1), (8, .8), (12, .6)), by=1.0):
    r = low(chord, 38)
    s.add('timpani', bar, [(i, r, 2, v * by) for i, v in hits])


def crash(s, bar, v=.9, at=0):
    s.add('cymbal', bar, [(at, 84, 8 if at == 0 else 14 - at, v)])


def swell(s, bar, v=.8):
    """A cymbal roll that is loudest at the end of the bar."""
    s.add('swell', bar, [(0, 84, 14, v)])


def bell(s, bar, v=.9, pitch=49):
    s.add('bell', bar, [(0, pitch, 14, v)])


def run_up(s, bar, first, count=14, start=0, name='violins', by=.8, step=1):
    """Sixteenths along the scale of the piece."""
    i = SCALE.index(61 + (first - 61) % 12)
    octave = (first - SCALE[i]) // 12
    for n in range(count):
        k = i + n * step
        s.add(name, bar, [(start + n, SCALE[k % 7] + 12 * (octave + k // 7), 1, by * (.75 + .25 * n / count))])


# ---------- phase 1 ----------

def phase_one():
    s = Score(42)
    # The chamber: one toll, the water drawing back, the gate engine starting to turn.
    bell(s, 0, 1), s.add('gong', 0, [(0, 36, 14, .7)]), s.add('water', 0, [(0, 48, 14, .8)])
    s.add('low strings', 0, [(0, 37, 14, .7), (0, 49, 14, .6)]), s.add('low strings', 1, [(0, 38, 8, .8), (0, 50, 8, .7), (8, 37, 6, .9), (8, 49, 6, .8)])
    timpani(s, 0, 'C#', ((0, .9), (8, .5), (12, .55)))
    timpani(s, 1, 'C#', ((0, .8), (4, .6), (8, .8), (10, .6), (11, .7), (12, .8), (13, .9)))
    s.add('taiko', 1, [(i, 43, 1, .35 + .05 * i) for i in (4, 6, 8, 9, 10, 11, 12, 13)]), swell(s, 1, .8)
    at = 2
    for i in range(4):  # the engine alone
        machine(s, at + i, 'C#', ['cellos'] + (['violas'] if i > 1 else []), .85 + .04 * i)
        basses(s, at + i, 'C#', .95), drums(s, at + i, 'walk', .85)
        stabs(s, at + i, 'C#' if i % 2 == 0 else 'D', [(0, 2, 1), (8, 3, .9)] if i % 2 == 0 else [(0, 2, .9), (4, 2, .75), (8, 5, 1)], .85)
        timpani(s, at + i, 'C#' if i % 2 == 0 else 'D', by=.75)
    crash(s, at, .8), swell(s, at + 3, .5)
    at = 6
    for i, chord in enumerate(HAMMER_UNDER):  # the hammer, horns
        machine(s, at + i, chord, ['cellos', 'violas'], .85), basses(s, at + i, chord)
        drums(s, at + i, 'drive' if i % 4 != 3 else 'walk', .8), timpani(s, at + i, chord, by=.7)
        stabs(s, at + i, chord, [(0, 2, .9), (8, 2, .8), (11, 2, .6)], .72)
    s.tune('horns', at, HAMMER), bell(s, at, .8), crash(s, at, .7)
    at = 14
    for i, chord in enumerate(HAMMER_UNDER):  # again, trombones below, choir and violins above
        machine(s, at + i, chord, ['cellos', 'violas'], .9), basses(s, at + i, chord, full=True)
        drums(s, at + i, 'drive' if i != 7 else 'fill', .9), timpani(s, at + i, chord, by=.8)
        held(s, at + i, chord, .7)
        s.add('tuba', at + i, [(0, low(chord, 29), 6, .85), (8, low(chord, 29), 5, .8)])
    s.tune('horns', at, HAMMER, by=1.05), s.tune('trombones', at, HAMMER, up=-12, by=.95), bell(s, at, .85), crash(s, at, .85)
    for i, first in ((1, 73), (3, 77), (5, 80), (7, 73)):  # the violins answer on the long notes
        run_up(s, at + i, first, 6, 8, by=.85)
    s.add('violins', at + 0, [(8, 80, 2, .7), (10, 81, 2, .7), (12, 80, 2, .75)]), s.add('violins', at + 2, [(8, 83, 2, .7), (10, 81, 2, .7), (12, 83, 2, .75)])
    s.add('violins', at + 4, [(8, 85, 2, .75), (10, 81, 2, .7), (12, 85, 2, .75)]), s.add('violins', at + 6, [(8, 81, 2, .75), (10, 78, 2, .7), (12, 81, 2, .75)])
    swell(s, at + 7, .6)
    at = 22  # the gate works: a riff of the low brass against iron and drums, then the choir pulls it up
    riff = [(0, 37, 2, 1), (2, 37, 1, .7), (4, 38, 2, .9), (6, 37, 1, .7), (8, 41, 2, .95), (10, 38, 2, .8), (12, 37, 2, .85)]
    answer = [(0, 37, 2, 1), (2, 35, 1, .75), (4, 37, 4, .95)]
    for i, chord in enumerate(['C#', 'C#', 'D', 'C#', 'Bm', 'Bm', 'C#', 'C#']):
        if i < 4:
            notes = riff if i % 2 == 0 else answer
            s.add('tuba', at + i, notes, 1 if chord == 'D' else 0), s.add('trombones', at + i, notes, 12 + (chord == 'D')), s.add('basses', at + i, notes, 1 if chord == 'D' else 0)
            s.add('iron', at + i, [(4, 50, 2, .7), (11, 50, 2, .55)]), drums(s, at + i, 'half', .9)
            if i % 2:
                machine(s, at + i, chord, ['cellos'], .7), s.add('taiko', at + i, [(8, 36, 1, .9), (10, 43, 1, .7), (11, 43, 1, .7), (12, 36, 1, .9), (13, 43, 1, .8)])
        else:
            machine(s, at + i, chord, ['cellos', 'violas'], .68 + .08 * (i - 4)), basses(s, at + i, chord, .75 + .08 * (i - 4)), drums(s, at + i, 'half' if i < 6 else 'drive' if i == 6 else 'fill', .8 + .06 * (i - 4))
        held(s, at + i, chord, .5 + .06 * i, brass=i > 5)
        timpani(s, at + i, chord, by=.6 + .05 * i)
    bell(s, at, .85), bell(s, at + 4, .7), crash(s, at, .7), s.add('gong', at, [(0, 36, 14, .5)])
    s.tune('horns', at + 4, line([(62, 8), (66, 6)], [(71, 14)], [(68, 8), (65, 6)], [(68, 4), (71, 4), (73, 6)]), by=.9)
    s.tune('violins held', at + 4, line([(74, 14)], [(78, 14)], [(77, 14)], [(80, 8), (83, 6)], strength=.7)), swell(s, at + 7, 1)
    at = 30
    for i, chord in enumerate(SLUICE_UNDER):  # the sluice opens
        machine(s, at + i, chord, ['cellos', 'violas'], .9), basses(s, at + i, chord, full=True), drums(s, at + i, 'drive' if i % 4 != 3 else 'storm')
        held(s, at + i, chord, .85, brass=True), timpani(s, at + i, chord, by=.9)
    s.tune('violins held', at, SLUICE, up=12), s.tune('trumpets', at, SLUICE, by=.92), s.tune('horns', at, UNDERTOW, by=1.05)
    crash(s, at, 1), crash(s, at + 4, .85), bell(s, at, .8), swell(s, at + 3, .6), swell(s, at + 7, .8)
    at = 38  # the gate slams: the head of the hammer in all the brass, with holes
    machine(s, at, 'C#', ['cellos', 'violas'], .95), machine(s, at + 1, 'C#', ['cellos', 'violas'], .9), machine(s, at + 2, 'C#', ['cellos', 'violas'], .95)
    for name, up, by in (('horns', 0, 1.05), ('trombones', -12, 1), ('trumpets', 0, .9)):
        s.tune(name, at, HAMMER[:3], up, by)
        s.add(name, at + 3, [(0, 69 + up, 2, 1 * by), (2, 68 + up, 2, .9 * by), (4, 61 + up, 3, 1 * by)])
    for i in range(3):
        basses(s, at + i, 'C#', full=True), drums(s, at + i, 'drive'), timpani(s, at + i, 'C#'), held(s, at + i, 'C#', .7)
        s.add('tuba', at + i, [(0, 37, 3, 1), (4, 37, 3, .9), (8, 37, 5, .95)])
    s.add('basses', at + 3, [(0, 37, 2, 1), (4, 37, 3, 1)]), s.add('tuba', at + 3, [(0, 38, 3, 1), (4, 37, 3, 1)])
    s.add('taiko', at + 3, [(0, 36, 1, 1), (4, 36, 1, 1), (8, 43, 1, .6), (9, 43, 1, .6), (10, 43, 1, .7), (11, 36, 1, .8), (12, 43, 1, .8), (13, 43, 1, .85)])
    timpani(s, at + 3, 'C#', ((0, 1), (4, 1), (11, .7), (12, .8), (13, .9)))
    crash(s, at, .9), crash(s, at + 3, .8, 4), bell(s, at + 3, .7)
    return s


# ---------- phase 2 ----------

def phase_two():
    s = Score(50)
    # The dam breaks: bell, gong and the whole band on D against C sharp, then everything runs up into the first bar.
    bell(s, 0, 1), s.add('gong', 0, [(0, 36, 14, 1)]), crash(s, 0, 1), s.add('water', 0, [(0, 48, 14, 1)])
    stabs(s, 0, 'D', [(0, 5, 1), (8, 5, 1)]), s.add('horns', 0, [(0, 62, 5, 1), (8, 69, 6, 1)]), s.add('trumpets', 0, [(0, 74, 5, 1), (8, 81, 6, 1)])
    s.add('basses', 0, [(0, 38, 3, 1), (8, 38, 3, 1)]), s.add('low strings', 0, [(0, 38, 14, 1), (0, 50, 14, .9)]), s.add('low strings', 1, [(0, 37, 14, 1), (0, 49, 14, 1)])
    s.add('taiko', 0, [(0, 36, 1, 1), (4, 43, 1, .6), (6, 43, 1, .6), (8, 36, 1, 1), (11, 43, 1, .7), (12, 43, 1, .75), (13, 43, 1, .8)]), drums(s, 1, 'fill')
    timpani(s, 0, 'D', ((0, 1), (8, 1))), timpani(s, 1, 'C#', ((0, 1), (4, .7), (8, .8), (10, .8), (12, .9), (13, 1)))
    run_up(s, 1, 61, 14, by=1), run_up(s, 1, 61, 14, name='violas', by=.9), swell(s, 1, 1)
    at = 2
    for i, chord in enumerate(FAST_UNDER):  # the hammer, twice as dense
        machine(s, at + i, chord, ['cellos', 'violas'], .95), basses(s, at + i, chord, full=True), drums(s, at + i, 'storm' if i != 3 else 'fill', .9)
        stabs(s, at + i, chord, [(0, 2, 1), (4, 2, .8), (8, 2, .95), (11, 2, .8)], .85), timpani(s, at + i, chord, by=.85)
    s.tune('horns', at, FAST, by=1.05), s.tune('trumpets', at, FAST, by=.85), bell(s, at, .85), crash(s, at, 1), crash(s, at + 4, .8)
    at = 10
    for i, chord in enumerate(FAST_UNDER):  # an octave up, violins racing round it
        machine(s, at + i, chord, ['cellos', 'violas', 'violins2'], .95), basses(s, at + i, chord, full=True), drums(s, at + i, 'storm' if i % 4 != 3 else 'fill', 1)
        held(s, at + i, chord, .85), timpani(s, at + i, chord, by=.9)
        s.add('tuba', at + i, [(0, low(chord, 29), 3, 1), (4, low(chord, 29), 3, .85), (8, low(chord, 29), 5, .95)])
    s.tune('trumpets', at, FAST[:4], up=12, by=.95), s.tune('trumpets', at + 4, FAST[4:], by=1), s.tune('horns', at, FAST, by=1.05), s.tune('trombones', at, FAST, up=-12, by=.95)
    for i, first, way in ((1, 85, 1), (3, 92, -1), (4, 81, 1), (5, 80, 1), (6, 78, 1)):
        run_up(s, at + i, first, 8 if i != 3 else 14, 6 if i != 3 else 0, by=.9, step=way)
    run_up(s, at + 7, 73, 14, by=1), bell(s, at, .8), crash(s, at, .95), crash(s, at + 4, .85), swell(s, at + 7, .8)

    def sluice(at, under, up, last):
        for i, chord in enumerate(under):
            machine(s, at + i, chord, ['cellos', 'violas', 'violins2'], .95), basses(s, at + i, chord, full=True), drums(s, at + i, 'storm' if i != 7 else 'fill')
            held(s, at + i, chord, 1, brass=True), timpani(s, at + i, chord)
        tune = SLUICE[:7] + [last]
        s.tune('violins held', at, tune, up=12 + up, by=1.05), s.tune('trumpets', at, tune, up=up, by=1.05), s.tune('horns', at, UNDERTOW[:7], up=up, by=1.15)
        s.add('horns', at + 7, last, -12, 1), bell(s, at, .85)
        crash(s, at, 1), crash(s, at + 2, .7), crash(s, at + 4, 1), crash(s, at + 6, .8), swell(s, at + 3, .8), swell(s, at + 7, .7)

    sluice(18, SLUICE_UNDER, 0, SLUICE[7])
    at = 26  # the bottom of the lock: bell, choir and low brass on the stretched hammer, the cellos still counting
    for i, chord in enumerate(STRETCHED_UNDER):
        machine(s, at + i, chord, ['cellos'] + (['violas'] if i > 3 else []), .62 + .045 * i), drums(s, at + i, 'half' if i < 6 else 'drive' if i == 6 else 'fill', .85 + .02 * i)
        s.add('basses', at + i, [(0, low(chord, 28), 3, .9), (8, low(chord, 28), 3, .75)]), timpani(s, at + i, chord, by=.65 + .05 * i)
        held(s, at + i, chord, .75 + .03 * i), s.add('tuba', at + i, [(0, low(chord, 29), 14, .8)])
        if i < 6:
            s.add('iron', at + i, [(4, 50, 2, .7), (11, 50, 2, .5)])
        if i % 2 == 0:
            bell(s, at + i, .85, 49 if i < 4 else 47 if i == 4 else 51)
    s.tune('horns', at, STRETCHED, by=.95), s.tune('trombones', at, STRETCHED, up=-12, by=.95), s.add('gong', at, [(0, 36, 14, .7)]), s.add('water', at, [(0, 48, 14, .8)])
    s.tune('violins held', at + 4, line([(78, 14)], [(83, 14)], [(82, 8), (79, 6)], [(82, 6), (87, 8)], strength=.75)), crash(s, at, .8), swell(s, at + 6, .6), swell(s, at + 7, 1)
    sluice(34, ['G#m', 'E', 'B', 'F#', 'G#m', 'E', 'C#m', 'G#'], 2, [(0, 73, 4, 1), (4, 66, 4, .95), (8, 70, 6, 1)])
    at = 42  # hammer against hammer: horns call, trumpets answer a bar later, then blows with holes, then all of them fall down the scale
    for i in range(8):
        chord = 'D' if i in (3, 5) else 'C#'
        if i < 6:
            machine(s, at + i, chord, ['cellos', 'violas'], .95 if i < 4 else .8), timpani(s, at + i, chord)
        if i < 4:
            drums(s, at + i, 'storm'), basses(s, at + i, chord, full=True), held(s, at + i, chord, .8)
            stabs(s, at + i, chord, [(0, 2, 1), (8, 2, .9), (11, 2, .8)], .9)
        elif i < 6:
            stabs(s, at + i, chord, [(0, 2, 1), (3, 2, .9), (8, 4, 1)]), s.add('basses', at + i, [(0, low(chord, 28), 2, 1), (3, low(chord, 28), 2, .9), (8, low(chord, 28), 4, 1)])
            s.add('horns', at + i, [(0, 61 + (i == 5), 2, 1), (3, 68 + (i == 5), 2, 1), (8, 69 + (i == 5), 4, 1)]), s.add('trumpets', at + i, [(0, 73 + (i == 5), 2, .95), (3, 80 + (i == 5), 2, .95), (8, 81 + (i == 5), 4, 1)])
            s.add('taiko', at + i, [(0, 36, 1, 1), (3, 36, 1, .9), (8, 36, 1, 1), (12, 43, 1, .7), (13, 43, 1, .8)]), s.add('snare', at + i, [(0, 60, 1, .7), (3, 60, 1, .7), (8, 60, 1, .9)]), crash(s, at + i, .7, 8)
    s.add('horns', at, FAST[0], by=1.1), s.add('trumpets', at + 1, FAST[0], 12, .95), s.add('horns', at + 2, FAST[2], by=1.1), s.add('trumpets', at + 3, FAST[2], 12, .95)
    s.add('horns', at + 1, [(0, 61, 8, .8)]), s.add('horns', at + 3, [(0, 62, 8, .8)])
    fall = [85, 83, 81, 80, 78, 77, 74, 73, 71, 69, 68, 66, 65, 62]
    for name, up, by in (('violins', 0, 1), ('violas', -12, .95), ('horns', -12, .85), ('cellos', -24, 1), ('trombones', -24, .85)):
        s.add(name, at + 6, [(i, p + up, 1, by * (1 if i in (0, 4, 8) else .8)) for i, p in enumerate(fall)])
    drums(s, at + 6, 'drive'), timpani(s, at + 6, 'C#', ((0, 1), (4, .9), (8, 1)))
    for name, p in (('violas', 61), ('cellos', 49), ('basses', 37), ('horns', 61), ('trombones', 49), ('tuba', 37), ('trumpets', 73)):
        s.add(name, at + 7, [(0, p, 2, 1), (4, p + 1, 2, .95)])
    drums(s, at + 7, 'fill'), run_up(s, at + 7, 73, 7, 7, by=1), run_up(s, at + 7, 61, 7, 7, name='violas', by=.9)
    timpani(s, at + 7, 'C#', ((0, 1), (4, 1), (8, .7), (10, .8), (11, .9), (12, .9), (13, 1))), crash(s, at, 1), crash(s, at + 6, .9), swell(s, at + 7, .9)
    return s


# ---------- writing the files ----------

def voice(waveform, gain, attack, decay, sustain, release, cutoff, pan, patch):
    return {'waveform': waveform, 'gain': gain, 'pan': pan, 'filterHz': cutoff, 'patch': patch,
            'envelope': {'attack': attack, 'decay': decay, 'sustain': sustain, 'release': release}}


# `patch` names the recorded instrument of render.py. The rest is what a browser plays while the recording is on its way.
BAND = {
    'violins': voice('triangle', .05, .006, .08, .4, .08, 3600, -.45, 'violins short'),
    'violins held': voice('triangle', .055, .06, .2, .7, .2, 3400, -.45, 'violins long'),
    'violins2': voice('triangle', .035, .006, .08, .35, .08, 3000, -.2, 'violins short'),
    'violas': voice('triangle', .045, .006, .08, .35, .08, 2600, .2, 'violas short'),
    'cellos': voice('sawtooth', .03, .006, .08, .35, .08, 1900, .4, 'cellos short'),
    'basses': voice('triangle', .11, .006, .1, .5, .08, 700, .3, 'basses short'),
    'low strings': voice('sawtooth', .03, .3, .3, .7, .4, 700, .3, 'cellos trembling'),
    'horns': voice('triangle', .085, .03, .15, .75, .14, 2200, -.2, 'horns'),
    'trumpets': voice('sawtooth', .024, .025, .15, .7, .12, 2600, .15, 'trumpets'),
    'trombones': voice('sawtooth', .022, .03, .15, .7, .14, 1300, .3, 'trombones'),
    'tuba': voice('triangle', .07, .03, .15, .7, .14, 700, .1, 'tuba'),
    'choir': voice('triangle', .016, .2, .3, .7, .35, 1200, 0, 'choir'),
    'bell': voice('sine', .08, .003, .9, .2, 1.2, 4000, 0, 'bell'),
    'gong': voice('noise', .03, .01, .9, .2, 1.2, 400, 0, 'gong'),
    'taiko': voice('noise', .15, .002, .18, .08, .14, 600, 0, 'taiko'),
    'timpani': voice('sine', .13, .002, .2, .15, .18, 400, -.15, 'timpani'),
    'snare': voice('noise', .05, .001, .07, .05, .05, 4200, .05, 'snare'),
    'cymbal': voice('noise', .02, .002, .6, .15, .6, 8000, -.2, 'cymbal'),
    'swell': voice('noise', .012, 1.2, .2, .6, .1, 7000, .2, 'swell'),
    'iron': voice('sine', .025, .001, .12, .1, .1, 3000, .35, 'iron'),
    'water': voice('noise', .02, .8, .4, .5, .6, 900, 0, 'water'),
}


# The recordings are at -17 LUFS; in the game the field battle plays at about -27, phase 1 at -26 and phase 2 at -24.5.
GAINS = {'boss-phase-1': .376, 'boss-phase-2': .44}


def document(score, head):
    patterns, names, voices, instruments = {'rest': []}, {}, [], {}
    for name in BAND:
        if name not in score.voices:
            continue
        sequence, pitches = [], []
        for notes in score.voices[name]:
            notes = sorted(notes)
            pitches += [n[1] for n in notes]
            key = json.dumps([name, notes])
            if not notes:
                names[key] = 'rest'
            elif key not in names:
                names[key] = f'{name} {sum(1 for p in patterns if p.rsplit(" ", 1)[0] == name) + 1}'
                patterns[names[key]] = notes
            sequence.append(names[key])
        instruments[name] = {**BAND[name], 'range': [min(pitches), max(pitches)]}
        voices.append({'instrument': name, 'sequence': sequence})
    bar = STEPS / 4
    return {'schemaVersion': 1, **head, 'original': True, 'timeSignature': [7, 8], 'key': {'tonic': 'C#', 'scale': 'Phrygian dominant'},
            'bars': score.bars, 'loop': {'startBeat': 2 * bar, 'endBeat': score.bars * bar},
            'mix': {'lowpassHz': 7000, 'echo': {'delayMs': 150, 'feedback': .15, 'mix': .1, 'stereo': .2}, 'targetLoudnessDb': -17},
            'recording': {'file': head['id'] + '.mp3', 'gain': GAINS[head['id']], 'settle': 2},
            'instruments': instruments, 'patterns': patterns, 'voices': voices}


HEADS = [
    {'id': 'boss-phase-1', 'title': '撞鐘背甲・水閘之錘', 'scene': '守層 Boss 第一階段',
     'description': '7/8（2+2+3）的水閘機械：弦樂十六分音符與低音銅管重錘，法國號奏出「鐘聲五度再上半音」的錘主題，閘門開啟時小提琴與小號接上寬闊的洩洪主題。', 'bpm': 120},
    {'id': 'boss-phase-2', 'title': '撞鐘背甲・決堤', 'scene': '守層 Boss 第二階段',
     'description': '同一個錘主題壓縮成一小節，鼓組加密、小號上高八度；中段落到水底只剩鐘、合唱與低音銅管，再升高全音重現洩洪主題。', 'bpm': 150}]


def main():
    for score, head in zip((phase_one(), phase_two()), HEADS):
        body = document(score, head)
        lines = [f' {json.dumps(k)}: ' + ('{\n' + ',\n'.join(f'  {json.dumps(n)}: {json.dumps(v)}' for n, v in body[k].items()) + '\n }' if k in ('instruments', 'patterns')
                 else '[\n' + ',\n'.join('  ' + json.dumps(v) for v in body[k]) + '\n ]' if k == 'voices' else json.dumps(body[k], ensure_ascii=False)) for k in body]
        for folder in OUT:
            (folder / f"{head['id']}.json").write_text('{\n' + ',\n'.join(lines) + '\n}\n', encoding='utf8', newline='\n')
        print(head['id'], score.bars, 'bars,', sum(len(n) for v in score.voices.values() for n in v), 'notes')


if __name__ == '__main__':
    main()
