import test from 'node:test';
import assert from 'node:assert/strict';
import { createSolidGrid } from '../docs/demos/floor-024/solid-grid.js';
import { createHidden, outside } from '../docs/demos/floor-024/hidden-houses.js';

// One wall 40 m long and 10 m high along x at z = 0, as two triangles.
const wall = [-20,0,0, 20,0,0, 20,10,0, -20,0,0, 20,10,0, -20,10,0];
const mesh = {isMesh:true,material:{side:2},matrixWorld:{elements:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]},updateWorldMatrix() {},
  geometry:{attributes:{position:{count:wall.length/3,getX:i => wall[i*3],getY:i => wall[i*3+1],getZ:i => wall[i*3+2]}}}};
const {blocked, cast} = createSolidGrid([mesh]);
const box = (x,z,high = 4) => ({min:{x:x-2,y:0,z:z-2},max:{x:x+2,y:high,z:z+2}});

test('blocked 與 cast 對同一條線的答案一致', () => {
  let hits = 0;
  for (let i=0;i<400;i++) {
    const r = k => { const v = Math.sin(i*127.1+k*311.7)*43758.5453; return v-Math.floor(v); };
    const a = [60*r(1)-30,14*r(2),-1-30*r(3)], b = [60*r(4)-30,14*r(5),30*r(6)-10], d = b.map((v,k) => v-a[k]), n = Math.hypot(...d);
    const hit = cast(...a,...d.map(v => v/n),n) < n;
    assert.equal(blocked(...a,...b),hit,JSON.stringify([a,b]));
    hits += hit;
  }
  assert(hits > 50 && hits < 350);
});

test('只有整棟都在屋後的才不畫；沒查完之前全部畫', () => {
  const boxes = [box(0,15),box(0,-15),box(60,15),box(0,15,30)];
  const slow = createHidden(blocked,boxes,{ms:-1});
  assert.equal(slow.update({x:0,y:2,z:-10}),null);
  const hidden = createHidden(blocked,boxes,{ms:1e9}), list = hidden.update({x:0,y:2,z:-10});
  // Behind the wall; in front of it; past its end; higher than it.
  assert.deepEqual([...list],[1,0,0,0]);
  assert.equal(hidden.update({x:.5,y:2,z:-10.5}),list);
  let turns = 0;
  while (slow.update({x:0,y:2,z:-10}) === null && turns < 100) turns++;
  assert.deepEqual([...slow.update({x:0,y:2,z:-10})],[1,0,0,0]);
});

test('從高處或離城很遠看，不藏任何東西', () => {
  const hidden = createHidden(blocked,[box(0,15)],{ms:1e9});
  assert.equal(hidden.update({x:0,y:20,z:-10}),null);
  assert.equal(hidden.update({x:0,y:2,z:-900}),null);
});

test('檢查點都在物件外面', () => {
  const b = box(0,0);
  for (const [x,y,z] of outside(b)) assert(x < b.min.x || x > b.max.x || y > b.max.y || z < b.min.z || z > b.max.z);
});
