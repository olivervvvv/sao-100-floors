"""The music of the guardian and of the mist isles in a real browser: which piece plays, that its sound reaches the music bus, that the
recordings are fetched only near the chamber, and that phase 2 enters on a bar line of phase 1."""
WATCH = """() => { window.tapes = []; const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function(at,...rest) {
    if (this.loopEnd > 10) tapes.push({at,from:this.loopStart,to:this.loopEnd,length:this.buffer.duration}); return start.call(this,at,...rest); }; }"""
# The loudest of 40 looks at the music bus, 50 ms apart.
LEVEL = """async () => { const line = test24.sound.line, ear = window.ear ??= (() => { const a = line.createAnalyser(); a.fftSize = 4096; line.musicOut.connect(a); return a; })();
  const data = new Float32Array(4096); let most = 0;
  for (let i = 0; i < 40; i++) { ear.getFloatTimeDomainData(data); most = Math.max(most,...data.map(Math.abs)); await new Promise(r => setTimeout(r,50)); }
  return most; }"""
NOW = "[test24.music.playing,test24.music.tape]"
BOSS = "test24.foes.foes?.all.find(f => f.phase !== undefined)"


def expect(page, track, tape, wait=20000):
    try:
        page.wait_for_function(f"([a,b]) => {{ const [p,t] = {NOW}; return p === a && t === b; }}", arg=[track, tape], timeout=wait)
    except Exception:
        raise AssertionError((track, tape, page.evaluate(NOW)))
    page.wait_for_timeout(2500)
    level = page.evaluate(LEVEL)
    print(f"  {track}: peak {level:.3f} on the music bus")
    assert .005 < level < 1, (track, level)


def run(opened):
    with opened() as page:
        page.wait_for_function("window.test24", timeout=120000)
        page.evaluate(WATCH)
        asked = []
        page.on("request", lambda r: asked.append(r.url.rsplit("/", 1)[-1]) if ".mp3" in r.url and "/music/" in r.url else None)
        page.keyboard.press("w")
        page.evaluate("test24.teleport(1848,-944.5)")
        expect(page, "mist-isles", None)
        assert not asked, asked
        page.evaluate("test24.teleport(0,-2925)")
        page.wait_for_function(f"Boolean({BOSS})", timeout=90000)
        page.wait_for_timeout(4000)
        assert sorted(asked) == ["boss-phase-1.mp3", "boss-phase-2.mp3"], asked
        page.evaluate("test24.player.set(0,5.2,-2971)")
        page.wait_for_timeout(300)
        page.evaluate(f"{BOSS}.hurt(1)")
        expect(page, "boss-phase-1", "boss-phase-1")
        assert page.evaluate(f"{BOSS}.phase") == 1
        page.evaluate(f"{BOSS}.hurt(45000)")
        page.wait_for_function(f"{BOSS}.state === 'shift'", timeout=5000)
        expect(page, "boss-phase-2", "boss-phase-2")
        one, two = page.evaluate("tapes")
        bars = (two["at"] - one["at"]) / 1.75
        print(f"  phase 2 after {bars:.4f} bars; files {one['length']:.2f} and {two['length']:.2f} s")
        assert abs(bars - round(bars)) < 1e-4, bars
        for tape in (one, two):
            assert tape["to"] < tape["length"], tape
        page.evaluate("test24.teleport(0,-2500)")
        page.wait_for_function("test24.music.tape === null", timeout=15000)
        print("  away from the chamber:", page.evaluate("test24.music.playing"))
