// Plays the recorded pieces: a score whose `recording` names an MP3 (floors/floor-024/music/orchestra/render.py made it).
// The file holds the introduction, one lap and a little of the next one, and loops from `settle` bars after the introduction to the
// same place one lap later. Both ends sound alike, so neither the seam nor the padding of the encoder is heard.
// No DOM and no Three.js here.

export function timesOf({bpm,timeSignature:[beats,unit],loop,recording}) {
  const beat = 60/bpm, bar = beats*4/unit*beat, from = loop.startBeat*beat+recording.settle*bar;
  return {bar,from,to:from+(loop.endBeat-loop.startBeat)*beat};
}

// `line()` is the AudioContext or null.
export function createTape(line, scores, {base = new URL('./music/',import.meta.url),fetcher = (...a) => fetch(...a)} = {}) {
  const shelf = {}; // id -> {buffer} once it is decoded; empty while it is on its way
  let now = null;
  // Leaves the loudness it has at `t` and is silent at `t+fade`.
  function leave(track, t, fade) {
    const risen = track.rise ? Math.min(1,Math.max(0,(t-track.zero)/track.rise)) : 1;
    track.bus.gain.cancelScheduledValues(t);
    track.bus.gain.setValueAtTime(track.level*risen,t);
    track.bus.gain.linearRampToValueAtTime(0,t+fade);
    track.source.stop(t+fade+.05);
  }
  return {
    get playing() { return now?.id ?? null; },
    ready:id => Boolean(shelf[id]?.buffer),
    // Fetches and decodes a piece. A failure is tried again after ten seconds, on the next call.
    load(id) {
      const context = line(), file = scores[id]?.recording?.file, entry = shelf[id];
      if (!context?.decodeAudioData || !file || entry && !(entry.failed < context.currentTime-10)) return;
      const slot = shelf[id] = {};
      fetcher(new URL(file,base)).then(r => { if (r.ok === false) throw new Error(r.status); return r.arrayBuffer(); })
        .then(data => context.decodeAudioData(data)).then(buffer => { slot.buffer = buffer; })
        .catch(() => { slot.failed = context.currentTime; });
    },
    // Lets the sound of all pieces go (30 MB each when decoded), except the one that plays.
    drop() { for (const id in shelf) if (id !== now?.id) delete shelf[id]; },
    // Starts `id` from its introduction, faded in over `fade` seconds. When `onBar`, and another piece plays, it waits for the next
    // bar line of that one, enters there at full strength, and the old one dies away under it.
    // Returns the seconds until it starts, or null when it is not ready.
    play(id, {fade = 0,onBar = false} = {}) {
      const context = line(), buffer = shelf[id]?.buffer, spec = scores[id];
      if (!context || !buffer) return null;
      if (now?.id === id) return 0;
      const {bar,from,to} = timesOf(spec), rise = onBar && now ? 0 : fade, t = context.currentTime+.03;
      let at = t;
      if (now) {
        if (onBar) at = now.zero+Math.max(0,Math.ceil((t-now.zero)/now.bar))*now.bar;
        leave(now,at,onBar ? .3 : Math.max(.05,fade));
      }
      const source = context.createBufferSource(), bus = context.createGain(), level = spec.recording.gain ?? 1;
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = from;
      source.loopEnd = to;
      bus.gain.setValueAtTime(rise ? 0 : level,at);
      if (rise) bus.gain.linearRampToValueAtTime(level,at+rise);
      source.connect(bus).connect(context.musicOut ?? context.destination);
      source.start(at);
      now = {id,source,bus,level,rise,zero:at,bar};
      return at-context.currentTime;
    },
    stop(fade = .5) {
      const context = line();
      if (now && context) leave(now,context.currentTime,fade);
      now = null;
    }
  };
}
