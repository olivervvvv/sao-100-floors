// The rules by which far things leave the picture (far-view.js): size on the screen, slack at the edge, and what stands behind houses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { casting, lookouts, reachOf, smallest, talking, within } from '../docs/demos/floor-024/far-view.js';

test('a thing leaves the picture when it is smaller than three pixels, later on a finer screen', () => {
  const far = reachOf(1.8,900,48);
  assert.ok(Math.abs(1.8*900/(2*Math.tan(24*Math.PI/180)*far)-smallest) < 1e-9);
  assert.ok(far > 550 && far < 650,`a person ${far.toFixed()} m`);
  assert.ok(reachOf(1.8,1800,48) > 1.9*far);
});

test('what is shown stays a little longer, so nothing flickers on the line', () => {
  assert.equal(within(101,100,true),true);
  assert.equal(within(101,100,false),false);
  assert.equal(within(106,100,true),false);
  let shown = true, changes = 0;
  for (let i=0;i<200;i++) { const next = within(102+2*Math.sin(i),100,shown); if (next !== shown) changes++; shown = next; }
  assert.ok(changes <= 1,`${changes} changes`);
});

test('nobody changes body within talking distance, and shadows reach past the sun\'s 13 m', () => {
  assert.ok(talking >= 12 && casting >= 13);
});

test('the lookouts enclose the thing with room to spare on every side', () => {
  const box = {min:{x:-3,y:.8,z:-7},max:{x:3,y:6.8,z:-2}}, points = lookouts(box), side = k => points.map(p => p[k]);
  assert.ok(Math.min(...side(0)) <= box.min.x-1 && Math.max(...side(0)) >= box.max.x+1);
  assert.ok(Math.min(...side(2)) <= box.min.z-1 && Math.max(...side(2)) >= box.max.z+1);
  assert.ok(Math.max(...side(1)) >= box.max.y+1 && Math.min(...side(1)) < 1.1);
});
