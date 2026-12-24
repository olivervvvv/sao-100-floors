import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntent } from '../docs/demos/floor-024/pointer-intent.js';

// Plays [ms, 'down' | 'move' | 'up' | 'cancel', x] against a fake clock and returns what was sent and when.
function play(steps, answer = () => 'accepted') {
  let now = 0, timers = [];
  const sent = [], looks = [];
  const intent = createIntent({
    send(phase) { sent.push(phase+'@'+now); return answer(phase); },
    look(dx) { looks.push(dx); },
    later(run, ms) {
      const timer = {at:now+ms,run};
      timers.push(timer);
      return () => { timers = timers.filter(t => t !== timer); };
    }
  });
  function advance(to) {
    for (;;) {
      const next = timers.filter(t => t.at <= to).sort((a,b) => a.at-b.at)[0];
      if (!next) break;
      timers = timers.filter(t => t !== next);
      now = next.at;
      next.run();
    }
    now = to;
  }
  for (const [at,kind,x = 0] of steps) {
    advance(at);
    intent[kind](x,0,at);
  }
  advance(now+1000);
  return {sent,turned:looks.reduce((a,b) => a+b,0),looks};
}

test('clicks of 30, 80 and 230 ms attack and never turn the camera', () => {
  for (const [ms,start] of [[30,30],[80,40],[230,40],[250,40]]) {
    const {sent,looks} = play([[0,'down'],[ms,'up']]);
    assert.deepEqual(sent,['start@'+start,'stop@'+ms]);
    assert.deepEqual(looks,[]);
  }
});
test('a click that shakes by 4 px still attacks and leaves the camera alone', () => {
  const {sent,looks} = play([[0,'down'],[20,'move',4],[60,'move',-4],[90,'up',3]]);
  assert.deepEqual(sent,['start@40','stop@90']);
  assert.deepEqual(looks,[]);
});
test('dragging at once only turns, by the whole distance', () => {
  const {sent,turned} = play([[0,'down'],[10,'move',3],[16,'move',9],[60,'move',120],[200,'up',200]]);
  assert.deepEqual(sent,[]);
  assert.equal(turned,200);
});
test('dragging after 120 ms lowers the arm again', () => {
  const {sent,turned} = play([[0,'down'],[120,'move',7],[180,'move',50],[200,'up',50]]);
  assert.deepEqual(sent,['start@40','cancel@120']);
  assert.equal(turned,50);
});
test('holding still for 300 ms cancels, and the rest of the press belongs to the camera', () => {
  const {sent,looks} = play([[0,'down'],[300,'move',2],[320,'up',2]]);
  assert.deepEqual(sent,['start@40','cancel@251']);
  assert.deepEqual(looks,[2]);
});
test('a late timer does not turn a long hold into an attack', () => {
  const sent = [];
  const intent = createIntent({send(phase) { sent.push(phase); return 'accepted'; },look() {},later:() => () => {}});
  intent.down(0,0,0);
  intent.up(0,0,300);
  assert.deepEqual(sent,[]);
});
test('a press refused while an attack waits sends nothing more, yet can still turn', () => {
  const refuse = () => 'rejected';
  assert.deepEqual(play([[0,'down'],[90,'up',4]],refuse),{sent:['start@40'],turned:0,looks:[]});
  assert.deepEqual(play([[0,'down'],[20,'up']],refuse).sent,['start@20']);
  const drag = play([[0,'down'],[90,'move',30],[120,'up',30]],refuse);
  assert.deepEqual(drag.sent,['start@40']);
  assert.equal(drag.turned,30);
});
test('losing the window cancels a raised arm once', () => {
  assert.deepEqual(play([[0,'down'],[80,'cancel'],[90,'move',40],[100,'up',40]]),{sent:['start@40','cancel@80'],turned:0,looks:[]});
  assert.deepEqual(play([[0,'down'],[20,'cancel']]).sent,[]);
});
test('a quick click during a stall still attacks and never turns the camera, though both timers run before its events', () => {
  const sent = [], looks = [], timers = [];
  const intent = createIntent({send(phase) { sent.push(phase); return 'accepted'; },look(dx) { looks.push(dx); },later(run) { timers.push(run); return () => {}; }});
  intent.down(0,0,0);
  for (const run of timers) run();
  intent.move(3,1,40);
  intent.up(3,1,90);
  assert.deepEqual(looks,[]);
  assert.deepEqual(sent,['start','cancel','start','stop']);
});
test('a quick drag during a stall only turns', () => {
  const sent = [], looks = [], timers = [];
  const intent = createIntent({send(phase) { sent.push(phase); return 'accepted'; },look(dx) { looks.push(dx); },later(run) { timers.push(run); return () => {}; }});
  intent.down(0,0,0);
  for (const run of timers) run();
  intent.move(30,0,40);
  intent.up(30,0,90);
  assert.deepEqual(looks,[30]);
  assert.deepEqual(sent,['start','cancel']);
});
