import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLand } from '../docs/demos/floor-024/land.js';
import { createCity, inside } from '../docs/demos/floor-024/city-map.js';
import { mapData, distanceToLine } from '../docs/demos/floor-024/map-state.js';
import { slide, footing } from '../docs/demos/floor-024/walk.js';
import { field, floor, platform, waters, basinBed, depth, toMap, shapes, sides, walls, barriers, bells, logs, torches, arena, pillars } from '../docs/demos/floor-024/chamber-plan.js';

const read = name => JSON.parse(readFileSync(new URL(`../docs/demos/floor-024/world/${name}.json`,import.meta.url)));
const shapesJson = read('shapes'), city = createCity(read('city')), data = mapData(read('data'),shapesJson), land = createLand(data,city,[field]);
const ground = footing({city,land}), [cx,cy] = field.center, gap = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const stand = (u,v,from) => ground(cx+u,-(cy+v),from);
const spot = shapesJson.planned['bellback-arena'];
// Walks to a point in the chamber's own metres and returns the largest change of height in one step.
function walk(p, [u,v], limit = 6000) {
  const [x,y] = toMap([u,v]);
  let rise = 0;
  for (let i=0;gap([p.x,-p.z],[x,y]) > .3;i++) {
    assert.ok(i < limit,`stuck at ${(p.x-cx).toFixed(2)}, ${(-p.z-cy).toFixed(2)} on the way to ${u}, ${v}`);
    const d = gap([p.x,-p.z],[x,y]), before = p.y;
    slide(p,(x-p.x)/d*.025,-(y+p.z)/d*.025,{city,land});
    rise = Math.max(rise,Math.abs(p.y-before));
  }
  return rise;
}
const hero = () => { const [x,y] = spot.arrive; return {x,y:spot.level,z:-y}; };

test('the chamber is 64 x 72 m round (0, 2990), the floor at +5.2, the circle 18 m across the middle, platforms 1.6 m higher', () => {
  assert.deepEqual(field.center,[0,2990]);
  assert.deepEqual(walls.chamber,[-32,-36,32,36]);
  assert.equal(floor,5.2);
  assert.equal(platform,6.8);
  for (const [u,v] of [[0,0],[12,12.5],[-16.5,5],[-12,12],[0,20],[0,-20]]) assert.equal(stand(u,v,floor),floor,`${u}, ${v}`);
  for (const [u,v] of [[24,0],[-24,0],[0,30],[0,-30]]) assert.equal(stand(u,v,platform),platform,`${u}, ${v}`);
  for (const [u,v] of [[20,-20],[-20,20],[18.6,12],[-9,19]]) assert.equal(field.height(...toMap([u,v])),null,`basin at ${u}, ${v}`);
  const ring = shapes.ring.ring;
  for (const [u,v] of ring) assert.ok(Math.abs(Math.hypot(u,v)-18) < .01);
});

test('every quarter metre of the chamber and hall is either ground with a fixed height or a basin, and no ground lies outside the walls', () => {
  let open = 0;
  for (let u=-35;u<=35;u+=.25) for (let v=-95;v<=40;v+=.25) {
    const h = field.height(...toMap([u,v]));
    if (h === null) continue;
    open++;
    assert.ok([floor,platform].includes(h) || (h > floor && h < platform+.01),`${h} at ${u}, ${v}`);
    const [a,b,c,d] = walls.chamber, [e,f,g,k] = walls.hall;
    assert.ok((u >= a && u <= c && v >= b && v <= d) || (u >= e && u <= g && v >= f && v <= k),`ground outside at ${u}, ${v}`);
  }
  assert.ok(open > 40000,`${open} squares`);
});

test('ten steps of 16 cm on every stair and in the hall', () => {
  for (const [a,b] of [[[0,20.9],[0,23.9]],[[0,-20.9],[0,-23.9]],[[14.9,0],[17.9,0]],[[-14.9,0],[-17.9,0]],[[0,-39.1],[0,-36.1]]]) {
    const seen = new Set();
    for (let t=0;t<=1;t+=.01) seen.add(field.height(...toMap([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t])).toFixed(2));
    const heights = [...seen].map(Number).sort((x,y) => x-y);
    assert.ok(heights.length >= 10 && heights.length <= 11,`${heights}`);
    for (const [x,y] of heights.slice(1).map((h,i) => [heights[i],h])) assert.ok(Math.abs(y-x-.16) < .01);
  }
});

test('from the travel stone the hero walks to every platform and the middle, no step higher than a stair', () => {
  const stone = field.props[0];
  assert.deepEqual(stone.center,toMap([-5.8,-51.2]));
  assert.deepEqual(toMap([-5.8,-51.2]),spot.stone);
  assert.ok(gap(stone.center,spot.arrive) <= 2.5,'the prompt of the stone (2.6 m) is within reach on arrival');
  // The first view: from the follow camera, 5 m behind the hero, to the guardian no pillar, stone or wall stands in front.
  const [ax,ay] = spot.arrive, eye = [ax+5*Math.cos(spot.yaw),ay+5*Math.sin(spot.yaw)], line = [eye,toMap(arena.sleep.slice(0,2))];
  for (const p of pillars) assert.ok(distanceToLine(toMap(p.at),line) > 3,'a pillar stands in the first view');
  assert.ok(distanceToLine(stone.center,line) > 1.2,'the stone stands in the first view');
  const door = eye[0]+(line[1][0]-eye[0])*(toMap([0,-37])[1]-eye[1])/(line[1][1]-eye[1])-cx;
  assert.ok(door > walls.door[0]+.8 && door < walls.door[1]-.8,`the view passes the door at u ${door.toFixed(1)}`);
  const p = hero();
  assert.equal(ground(p.x,p.z,p.y),floor);
  for (const target of [[0,-60],[0,-37],[0,-30],[0,-21],[0,-10],[0,0],[0,21],[0,30],[12,0],[24,0],[12,0],[-12,0],[-24,0],[-12,0],[0,-21],[0,-30],[0,-37],[-4,-60]])
    assert.ok(walk(p,target) <= .17,`step to ${target}`);
});

test('the railings stand along every drop, the walker does not fall into a basin or through a pillar', () => {
  assert.ok(sides.length > 20);
  const p = {x:cx,y:floor,z:-cy};
  for (let i=0;i<2000;i++) slide(p,.025*Math.cos(.785),-.025*Math.sin(.785),{city,land});
  assert.ok(Math.hypot(p.x-cx,-p.z-cy) <= 18,`${p.x-cx}, ${-p.z-cy}`);
  assert.equal(p.y,floor);
  for (const {at:[u,v]} of pillars) assert.equal(stand(u,v,floor),null);
});

test('water: two heights, shallows over the floor in the second part, deep in the basins at both', () => {
  assert.deepEqual(waters,[4.95,5.55]);
  assert.ok(Math.abs(waters[1]-waters[0]-.6) < 1e-9);
  assert.equal(depth(cx,cy,waters[0]),0);
  assert.ok(Math.abs(depth(cx,cy,waters[1])-.35) < 1e-9);
  assert.equal(depth(...toMap([24,0]),waters[1]),0);
  assert.equal(depth(...toMap([20,-20]),waters[1]),null);
  assert.ok(basinBed < waters[0]-1);
  const p = hero();
  walk(p,[0,0]);
  assert.equal(p.y,floor,'the hero walks the floor at either water height');
});

test('bells hang at their places with the middle one highest, logs lie on y = ±9, torches on the walls', () => {
  assert.deepEqual(bells.map(b => b.id),['bell-1','bell-2','bell-3','bell-4','bell-5']);
  const middle = bells.find(b => b.id === 'bell-3');
  assert.deepEqual(middle.at,[0,0]);
  for (const b of bells) {
    assert.ok(b.yoke-b.drop >= platform+2,`${b.id} hangs above head height`);
    assert.ok(b.drop >= 2.7,'no shorter than the bell itself');
    assert.deepEqual(b.map,toMap(b.at));
    if (b.id !== 'bell-3') assert.equal(field.height(...b.map),null,`${b.id} hangs over water`);
  }
  for (const l of logs) assert.equal(Math.abs(l.at[1]),9);
  for (const {at:[u,v]} of torches) {
    const [a,b,c,d] = walls.chamber, [e,f,g,k] = walls.hall;
    const near = (x, lo, hi) => Math.min(Math.abs(x-lo),Math.abs(x-hi)) < .6;
    assert.ok(near(u,a,c) || near(v,b,d) || near(u,e,g) || near(v,f,k),`torch at ${u}, ${v}`);
  }
});

test('the outline, the fighting ground and the place stay as specified and closed to players', () => {
  assert.deepEqual(arena.sleep.slice(0,2),[0,0]);
  assert.ok(arena.ground.length >= 1 && arena.refuge.length >= 4);
  assert.ok(inside(toMap([0,-20.8]),arena.ground.flat().length > 0 ? arena.ground[0] : []) || arena.ground.some(r => inside(arena.wake,r)));
  assert.equal(shapesJson.places['bellback-arena'],undefined,'the place opens with the side canal flag, not before');
  assert.deepEqual(spot.arrive,[-3.5,2938]);
  for (const b of barriers) assert.ok(b.top > b.foot);
});
