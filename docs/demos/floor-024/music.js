// Which score plays, from where the player is and what is going on. The scores themselves are in music/*.json and are played by score.js;
// those with a `recording` are played by tape.js once it has arrived.
// No DOM and no Three.js here.
import { createScore, lengthOf } from './score.js';
import { createTape } from './tape.js';

// Seconds: a fight must hold `onset` before its music comes (walking past a sleeping crab is no fight), then the music holds `calm`
// after the last foe; the town holds `linger`.
export const onset = .5, calm = 4, linger = 3;
export const scoreNames = ['town-day','town-night','harbor','field-explore','field-combat','duel','boss-phase-1','boss-phase-2','victory','defeat','rain','winter-night','xmas-festive','mist-isles'];
const harbor = new Set(['dawn-harbor','pontoon-market','duel-island']);
const town = new Set(['panareze']);
const mist = new Set(['mist-isles']);
// Metres from the middle of the guardian's chamber within which its recordings are fetched, and beyond which they are let go.
export const tapeNear = 150, tapeFar = 220;
// Seconds of crossfade when this track arrives (music/README.md「轉場建議」).
const fades = {duel:1,'field-combat':.5,'boss-phase-1':.8,'boss-phase-2':.4,victory:.3,defeat:.4,harbor:2,'field-explore':2.4,'mist-isles':2.4,'town-day':2,'town-night':3,'xmas-festive':1.5};
// Written far quieter than the field piece (-40 against -31 LUFS as played), so it is lifted here; the score stays as it is.
const volumes = {'mist-isles':2.8};
const rainIn = 3, rainOut = 4;

export async function loadScores(base = new URL('./music/',import.meta.url), fetcher = fetch) {
  const scores = {};
  await Promise.all(scoreNames.map(async name => {
    try { scores[name] = await (await fetcher(new URL(name+'.json',base))).json(); } catch { /* silent */ }
  }));
  return scores;
}

// The kind of music for now. `boss` is 1 or 2 while the guardian fights, `duel` while Yue does. Stepping out of reach for a moment,
// or crossing a kerb, must not restart a track.
export function createChoice() {
  let now = 'field', fought = Infinity, left = Infinity, held = 0;
  return ({fighting,inTown,zone = null,boss = 0,duel = false}, dt) => {
    fought = fighting ? 0 : fought+dt;
    held = fighting ? held+dt : 0;
    left = inTown || town.has(zone) ? 0 : left+dt;
    if (boss) now = 'boss'+boss;
    else if (duel) now = 'duel';
    else if (fighting && (held >= onset || now === 'fight') || now === 'fight' && fought < calm) now = 'fight';
    else if (town.has(zone) || inTown || now === 'town' && left < linger) now = 'town';
    else now = harbor.has(zone) ? 'harbor' : mist.has(zone) ? 'mist' : 'field';
    return now;
  };
}
// In the year-end event the town around the Christmas fir plays the festive piece all day, and so does the group photo;
// the harbour keeps its quiet night piece from 18 to 05.
export const trackOf = (kind, hours, winter = false, photo = false) => photo || winter && kind === 'town' ? 'xmas-festive' : winter && (!kind || kind === 'harbor') && (hours >= 18 || hours < 5) ? 'winter-night' : ({fight:'field-combat',field:'field-explore',harbor:'harbor',mist:'mist-isles',duel:'duel',boss1:'boss-phase-1',boss2:'boss-phase-2'}[kind]
  ?? (hours >= 6 && hours < 18 ? 'town-day' : 'town-night'));

// `line()` is the AudioContext or null. `scores` may still be filling in.
export function createMusic(line, scores = {}, options) {
  const base = createScore(line,scores), tape = createTape(line,scores,options), weather = createScore(line,scores), choose = createChoice();
  let playing = null, started = false, cue = null, rainy = false;
  // The recordings weigh over a megabyte each and thirty once decoded, so they are only here near the guardian.
  function stock(away) {
    if (away < tapeNear) for (const id in scores) if (scores[id].recording) tape.load(id);
    if (away > tapeFar) tape.drop();
  }
  return {
    // Called from a player action, because browsers refuse sound before one.
    start() { started = true; },
    // The sound switch suspends the context, so line() is null and nothing plays: nothing to do here.
    mute() {},
    // A short piece over the rest: 'victory' after the guardian falls, 'defeat' when the player does. `after` seconds from now.
    play(id, after = 0) { if (scores[id]) cue = {id,wait:after,left:lengthOf(scores[id])*60/scores[id].bpm+1}; },
    // `state.guardian`: metres to the middle of its chamber.
    update(state, dt) {
      const kind = choose(state,dt);
      if (!started || !line()) return;
      stock(state.guardian ?? Infinity);
      let next = trackOf(kind,state.hours ?? 12,state.winter,state.photo);
      if (cue) {
        if (cue.wait > 0) cue.wait -= dt;
        else { next = cue.id; if ((cue.left -= dt) <= 0) cue = null; }
      }
      if (next !== playing && scores[next]) {
        const fade = playing?.startsWith('town') && next.startsWith('town') ? 3 : fades[next] ?? 2;
        // From one recording to another the change falls on a bar line. While a recording is on its way the browser plays the notes.
        if (tape.play(next,{fade:.02,onBar:true}) !== null) base.stop(fade);
        else { base.play(next,{fade,volume:volumes[next]}); tape.stop(fade); }
        playing = next;
      } else if (tape.ready(next) && tape.playing !== next && playing === next) {
        tape.play(next,{fade:.8});
        base.stop(.8);
      }
      if ((state.weather === 'light_rain') !== rainy) {
        rainy = !rainy;
        if (rainy) weather.play('rain',{fade:rainIn,volume:.8}); else weather.stop(rainOut);
      }
      base.update();
      weather.update();
    },
    get playing() { return playing; },
    // The recording that plays now, or null.
    get tape() { return tape.playing; },
    get raining() { return rainy; },
    dispose() { base.stop(.1); tape.stop(.1); tape.drop(); weather.stop(.1); }
  };
}
