import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, statSync } from 'node:fs';
import { createChoice, createMusic, trackOf, tapeNear, tapeFar } from '../docs/demos/floor-024/music.js';
import { createTape, timesOf } from '../docs/demos/floor-024/tape.js';

const demo = new URL('../docs/demos/floor-024/music/',import.meta.url), source = new URL('../floors/floor-024/music/',import.meta.url);
const score = name => JSON.parse(readFileSync(new URL(name+'.json',demo)));
const phases = ['boss-phase-1','boss-phase-2'];
const wait = () => new Promise(done => setTimeout(done,0));

// An AudioContext on a clock of its own that remembers its buffer sources and what is done to their gain.
function context() {
  const c = {currentTime:0,sampleRate:8,destination:{},sources:[]};
  const param = () => { const calls = []; return {value:0,calls,...Object.fromEntries(['setValueAtTime','linearRampToValueAtTime','cancelScheduledValues','setTargetAtTime'].map(k => [k,(...a) => calls.push([k,...a])]))}; };
  const node = () => ({gain:param(),Q:param(),frequency:param(),delayTime:param(),pan:param(),connect(to) { this.to = to; return to ?? this; },disconnect() {},start(t) { this.started = t; },stop(t) { this.stopped = t; }});
  for (const k of ['createGain','createOscillator','createBiquadFilter']) c[k] = node;
  c.createBufferSource = () => { const s = node(); c.sources.push(s); return s; };
  c.createBuffer = () => ({getChannelData:() => new Float32Array(8)});
  c.decodeAudioData = async data => ({tape:data});
  return c;
}
const taped = c => c.sources.filter(s => s.buffer?.tape);
const fetcher = log => async url => { log.push(String(url).split('/').at(-1)); return {ok:true,arrayBuffer:async () => String(url)}; };

test('boss recordings: small enough, both copies of the score agree, and the loop lies inside the file on whole bars', () => {
  for (const id of [...phases,'mist-isles']) assert.deepEqual(score(id),JSON.parse(readFileSync(new URL(id+'.json',source))),id);
  for (const id of phases) {
    const spec = score(id), file = new URL(spec.recording.file,demo), {bar,from,to} = timesOf(spec), size = statSync(file).size;
    assert.ok(size <= 1.5e6 && size > 5e5,id+' '+size);
    assert.ok(from > 0 && Math.abs((to-from)/bar-Math.round((to-from)/bar)) < 1e-9);
    // A whole number of samples at both usual rates, so the loop never drifts.
    for (const rate of [44100,48000]) assert.ok(Math.abs((to-from)*rate-Math.round((to-from)*rate)) < 1e-6);
    // Frames of 144 kbit/s on average: the file is longer than the end of the loop.
    assert.ok(size*8/144000 > to-4,id+' reaches '+to);
  }
  assert.ok(score('boss-phase-2').bpm > score('boss-phase-1').bpm);
});

test('recordings are fetched near the guardian only, once, and let go far away', async () => {
  const c = context(), asked = [], scores = Object.fromEntries([...phases,'field-explore'].map(n => [n,score(n)]));
  const music = createMusic(() => c,scores,{fetcher:fetcher(asked)});
  music.start();
  music.update({guardian:tapeFar+50},.1);
  music.update({},.1);
  assert.deepEqual(asked,[]);
  music.update({guardian:tapeNear-1},.1); music.update({guardian:tapeNear-1},.1);
  await wait();
  music.update({guardian:tapeNear+10},.1);
  assert.deepEqual(asked.sort(),['boss-phase-1.mp3','boss-phase-2.mp3']);
  music.update({guardian:tapeFar+1},.1);
  music.update({guardian:tapeNear-1},.1);
  assert.equal(asked.length,4);
});

test('phase 1 plays its recording, phase 2 comes in on a bar line of it, and leaving stops both', async () => {
  const c = context(), scores = Object.fromEntries([...phases,'field-explore'].map(n => [n,score(n)]));
  const music = createMusic(() => c,scores,{fetcher:fetcher([])});
  music.start();
  music.update({guardian:20},.1);
  await wait(); await wait();
  c.currentTime = 10;
  music.update({guardian:20,fighting:true,boss:1},.1);
  assert.deepEqual([music.playing,music.tape],['boss-phase-1','boss-phase-1']);
  const [one] = taped(c), first = timesOf(scores['boss-phase-1']);
  assert.ok(one.loop && one.loopStart === first.from && one.loopEnd === first.to);
  c.currentTime = 47.3;
  music.update({guardian:20,fighting:true,boss:2},.1);
  const two = taped(c)[1], bars = (two.started-one.started)/first.bar;
  assert.equal(music.tape,'boss-phase-2');
  assert.ok(Math.abs(bars-Math.round(bars)) < 1e-6 && two.started > 47.3 && two.started <= 47.33+first.bar,bars+' bars');
  assert.ok(one.stopped > two.started && one.stopped < two.started+.5,'the old piece dies away under the new one');
  music.update({guardian:20,fighting:true,boss:2},.1);
  assert.equal(taped(c).length,2,'a phase starts once');
  c.currentTime = 60;
  music.update({guardian:20,boss:0},.1);
  assert.equal(music.tape,null);
  assert.equal(music.playing,'field-explore');
  assert.ok(two.stopped >= 60);
});

test('until the recording has arrived the notes are played, then it takes over', async () => {
  const c = context(), scores = {'boss-phase-1':score('boss-phase-1')};
  let send;
  const music = createMusic(() => c,scores,{fetcher:() => new Promise(done => { send = () => done({ok:true,arrayBuffer:async () => 'x'}); })});
  music.start();
  const state = {guardian:20,fighting:true,boss:1};
  music.update(state,.1);
  assert.deepEqual([music.playing,music.tape],['boss-phase-1',null]);
  send(); await wait(); await wait();
  music.update(state,.1);
  assert.deepEqual([music.playing,music.tape],['boss-phase-1','boss-phase-1']);
});

test('a download that fails is tried again later, and a piece cut off while it rises leaves from the level it has', async () => {
  const c = context(), scores = {'boss-phase-1':score('boss-phase-1')};
  let tries = 0;
  const tape = createTape(() => c,scores,{fetcher:async () => { if (++tries === 1) throw new Error('offline'); return {ok:true,arrayBuffer:async () => 'x'}; }});
  tape.load('boss-phase-1'); await wait(); await wait();
  tape.load('boss-phase-1');
  assert.equal(tries,1);
  assert.equal(tape.play('boss-phase-1'),null);
  c.currentTime = 11;
  tape.load('boss-phase-1'); await wait(); await wait();
  assert.equal(tries,2);
  tape.play('boss-phase-1',{fade:2});
  const [source] = taped(c);
  c.currentTime = source.started+1;
  tape.stop(.5);
  const set = source.to.gain.calls.filter(([k]) => k === 'setValueAtTime').at(-1);
  assert.ok(Math.abs(set[1]-scores['boss-phase-1'].recording.gain/2) < 1e-9);
});

test('the mist isles have their own piece, and a fight there comes first', () => {
  const choose = createChoice(), at = (state,dt = .1) => choose({zone:'mist-isles',...state},dt);
  assert.equal(at({}),'mist');
  assert.equal(trackOf('mist',12),'mist-isles');
  assert.equal(trackOf('mist',22,true),'mist-isles');
  assert.equal(at({fighting:true},1),'fight');
  assert.equal(at({},10),'mist');
  assert.equal(choose({zone:null},.1),'field');
  const c = context(), scores = {'mist-isles':score('mist-isles'),'field-combat':score('field-combat'),harbor:score('harbor')}, music = createMusic(() => c,scores);
  music.start();
  for (const [state,track] of [[{zone:'duel-island'},'harbor'],[{zone:'mist-isles'},'mist-isles'],[{zone:'mist-isles',fighting:true},'field-combat'],[{zone:'mist-isles'},'mist-isles']]) {
    for (let i = 0; i < 60; i++) music.update({hours:12,...state},.1);
    assert.equal(music.playing,track);
  }
});

test('main.js tells the music how far the guardian is, and phase 2 begins with the change', () => {
  const main = readFileSync(new URL('../docs/demos/floor-024/main.js',import.meta.url),'utf8');
  assert.match(main,/guardian\.state === 'shift' \? 2 : guardian\.phase/);
  assert.match(main,/guardian:Math\.hypot\(player\.position\.x-lockChamber\.center\[0\],player\.position\.z\+lockChamber\.center\[1\]\)/);
});
