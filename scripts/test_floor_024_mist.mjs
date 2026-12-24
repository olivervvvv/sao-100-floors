import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLand } from '../docs/demos/floor-024/land.js';
import { createCity } from '../docs/demos/floor-024/city-map.js';
import { mapData, createMapState, distanceToLine, inside } from '../docs/demos/floor-024/map-state.js';
import { slide } from '../docs/demos/floor-024/walk.js';
import { speeds, wish } from '../docs/demos/floor-024/mover.js';
import { mistPack } from '../docs/demos/floor-024/wild-places.js';
import { dressing, fogAt, fogPeak, nearestBuoy, buoys, lower } from '../docs/demos/floor-024/mist-isles.js';
import { wanted } from '../docs/demos/floor-024/ambient.js';

const read = name => JSON.parse(readFileSync(new URL('../docs/demos/floor-024/world/'+name+'.json',import.meta.url)));
const world = read('data'), shapes = read('shapes'), city = createCity(read('city'));
const data = mapData(world,shapes), land = createLand(data,city), place = data.places.find(p => p.id === 'mist-isles');
const walk = (p,yaw) => slide(p,...wish({forward:1,right:0,yaw}).map(v => v*speeds.walk*.05),{city,land});

function follow(p, points) {
  for (const [x,y] of points) {
    for (let i=0;Math.hypot(x-p.x,-y-p.z) > 1;i++) {
      assert.ok(i < 20000,'stuck at '+p.x.toFixed(1)+', '+(-p.z).toFixed(1)+' on the way to '+x+', '+y);
      walk(p,Math.atan2(-y-p.z,p.x-x));
    }
  }
}

test('the Mist Isles are open with a stone to arrive at, and the two outer roads exist', () => {
  assert.equal(place.open,true);
  assert.deepEqual(place.center,[1850,950]);
  for (const id of ['duel-island--mist-isles','mist-isles--sunken-town']) assert.equal(data.routes.find(r => r.id === id)?.open,true,id);
  assert.ok(land.stand(...place.arrive,place.level) !== null);
});
test('from the arrival spot on foot over each bridge to each isle and the pier', () => {
  const p = {x:place.arrive[0],z:-place.arrive[1]};
  follow(p,[[1850,950],[1880,950],[1850,950],[1850,970],[1850,950],[1816,950],[1850,950],[1850,931.5]]);
  assert.ok(land.stand(p.x,-p.z) !== null);
});
test('the willow trunk is solid and the pier ends in a railing over the water', () => {
  assert.equal(land.stand(1853.5,952.8),null);
  const p = {x:1850,z:-935};
  for (let i=0;i<200;i++) walk(p,Math.PI/2);
  assert.ok(-p.z < 931.5 && -p.z > 930.2,'pier end '+(-p.z));
});
test('both outer roads can be walked from the isles to the old town and the duel island', () => {
  const north = {x:1850,z:-967};
  follow(north,[[1838,980],[1068,1862]]);
  assert.ok(land.stand(north.x,-north.z) !== null);
  const west = {x:1813,z:-948.5};
  follow(west,[[1800,943],[418,699]]);
  assert.ok(land.stand(west.x,-west.z) !== null);
});
const dressed = dressing(land), solids = dressed.filter(p => p.radius);
test('plume grass and rocks stand on the rims of all four isles, solid where they are large', () => {
  const isles = [place.outline,...land.stops.filter(s => s.surface === 'mist').map(s => s.polygon)];
  assert.equal(isles.length,4);
  for (const ring of isles) {
    const [cx,cy] = [0,1].map(k => ring.reduce((sum,p) => sum+p[k],0)/ring.length), half = Math.max(...ring.map(p => p[0]))-cx;
    const mine = dressed.filter(({center:[x,y]}) => Math.hypot(x-cx,y-cy) < half);
    assert.ok(mine.some(p => p.kind === 'Plume') && mine.some(p => p.kind.startsWith('Rock')),cx+','+cy);
    // Only in the outer half, so the middle stays open.
    for (const {kind,center:[x,y]} of mine) assert.ok(Math.hypot(x-cx,y-cy) > half*.6,`${kind} ${x}, ${y}`);
  }
  for (const {kind,radius,center:[x,y]} of dressed) {
    if (kind.startsWith('Rock')) assert.ok(radius > 0,`${kind} ${x}, ${y}`);
    if (radius) assert.equal(land.stand(x,y),null,`${kind} ${x}, ${y}`);
  }
  for (const [x,y] of [[1815.5,950],[1886,950],[1850,972]]) assert.ok(land.stand(x,y) !== null,'isle ground '+x+','+y);
});
test('a rock is as wide as its collision and the props fit their budget', () => {
  const bytes = readFileSync(new URL('../docs/demos/floor-024/mist.glb',import.meta.url));
  const gltf = JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
  const parts = name => gltf.meshes[gltf.nodes.find(n => n.name === name).mesh].primitives;
  const triangles = name => parts(name).reduce((sum,p) => sum+gltf.accessors[p.indices].count/3,0);
  for (const {kind,radius,size} of dressed.filter(p => p.kind.startsWith('Rock'))) {
    const {min,max} = gltf.accessors[parts(kind)[0].attributes.POSITION], wide = [0,2].map(k => (max[k]-min[k])/2*size);
    assert.ok(radius < Math.max(...wide)+.08 && radius > Math.min(...wide)-.08,`${kind} ${radius} for ${wide.map(v => v.toFixed(2))}`);
  }
  // The rocks and the grass they replace had 5,808 triangles near and 2,700 far.
  const sum = end => dressed.reduce((all,{kind}) => all+triangles(kind+end)+(!end && kind !== 'Plume' ? triangles(kind.replace('Rock','Sprigs')) : 0),0);
  assert.ok(sum('') <= 5808 && sum('_Low') <= 2700,`${sum('')} ${sum('_Low')}`);
});
test('the willow keeps to its budget, its tips hang above the heads and every leaf takes the light as part of one round crown', () => {
  // No more than the models before the drawn tresses; the views of browser_floor_024_mist.py keep the rest of the budget.
  for (const [file,most,bytesMost] of [['mist.glb',1160,1124232],['mist_low.glb',400,404116]]) {
    const bytes = readFileSync(new URL('../docs/demos/floor-024/'+file,import.meta.url)), start = 28+bytes.readUInt32LE(12);
    const gltf = JSON.parse(bytes.subarray(20,start-8)), node = gltf.nodes.find(n => n.name === 'Willow');
    assert.ok(bytes.length <= bytesMost,`${file} ${bytes.length}`);
    for (const {name,bufferView} of gltf.images) assert.ok(gltf.bufferViews[bufferView].byteLength <= 500000,`${file} ${name}`);
    const {primitives} = gltf.meshes[node.mesh], leaf = primitives.find(p => gltf.materials[p.material].name === 'Leaf');
    assert.ok(primitives.reduce((sum,p) => sum+gltf.accessors[p.indices].count/3,0) <= most,file);
    const tips = gltf.accessors[leaf.attributes.POSITION].min[1]+node.translation[1]+lower;
    assert.ok(tips > .8+1.9,`${file}: tips ${tips.toFixed(2)} m above the lake`);
    const {bufferView,byteOffset = 0,count,componentType} = gltf.accessors[leaf.attributes.NORMAL], view = gltf.bufferViews[bufferView];
    assert.equal(componentType,5126);
    for (let i=0;i<count;i++) {
      const up = bytes.readFloatLE(start+(view.byteOffset ?? 0)+byteOffset+i*(view.byteStride ?? 12)+4);
      assert.ok(up > -.5,`${file}: a leaf turned down, ${up}`);
    }
  }
});
// Highest drawn turf or board under a map point, in metres above the lake, from the triangles of a model.
function surface(file) {
  const bytes = readFileSync(new URL('../docs/demos/floor-024/'+file,import.meta.url)), start = 28+bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20,start-8)), cells = new Map();
  const view = (id,parts) => {
    const {bufferView,byteOffset = 0,componentType,count} = gltf.accessors[id], v = gltf.bufferViews[bufferView];
    const at = start+(v.byteOffset ?? 0)+byteOffset, size = {5126:4,5125:4,5123:2,5121:1}[componentType], stride = v.byteStride ?? size*parts;
    const get = {5126:'readFloatLE',5125:'readUInt32LE',5123:'readUInt16LE',5121:'readUInt8'}[componentType];
    return {count,get:(i,k) => bytes[get](at+i*stride+k*size)};
  };
  for (const node of gltf.nodes) if (/^(Isle|Bridge|Pier)/.test(node.name)) for (const p of gltf.meshes[node.mesh].primitives) {
    if (!/^(Grass|Wood)$/.test(gltf.materials[p.material].name)) continue;
    const at = view(p.attributes.POSITION,3), index = view(p.indices,1);
    for (let i=0;i<index.count;i+=3) {
      const t = [0,1,2].map(k => { const v = index.get(i+k,0); return [1850+at.get(v,0),950-at.get(v,2),at.get(v,1)+lower]; });
      const [a,b] = [0,1].map(k => [Math.floor(Math.min(...t.map(q => q[k]))),Math.floor(Math.max(...t.map(q => q[k])))]);
      for (let x=a[0];x<=a[1];x++) for (let y=b[0];y<=b[1];y++) { const key = x+','+y; cells.has(key) || cells.set(key,[]); cells.get(key).push(t); }
    }
  }
  return (x,y) => {
    let best = -Infinity;
    for (const [a,b,c] of cells.get(Math.floor(x)+','+Math.floor(y)) ?? []) {
      const d = (b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]);
      if (Math.abs(d) < 1e-9) continue;
      const u = ((x-a[0])*(c[1]-a[1])-(c[0]-a[0])*(y-a[1]))/d, v = ((b[0]-a[0])*(y-a[1])-(x-a[0])*(b[1]-a[1]))/d;
      if (u >= -1e-6 && v >= -1e-6 && u+v <= 1+1e-6) best = Math.max(best,a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]));
    }
    return best;
  };
}
// A foot is wider than the gap between two boards.
const underfoot = (top,x,y) => Math.max(top(x,y),top(x+.03,y),top(x-.03,y),top(x,y+.03),top(x,y-.03));
const spurs = land.roads.filter(r => r.surface === 'mist');

test('the decks of the three bridges and the pier are drawn well above the lake from end to end, without a step', () => {
  assert.equal(spurs.length,4);
  for (const file of ['mist.glb','mist_low.glb']) {
    const top = surface(file);
    for (const {name,points:[[x0,y0],[x1,y1]]} of spurs) {
      const length = Math.hypot(x1-x0,y1-y0), ux = (x1-x0)/length, uy = (y1-y0)/length;
      for (const side of [-1.2,-.6,0,.6,1.2]) {
        let last = null;
        for (let s=.02;s<length;s+=.1) {
          const h = underfoot(top,x0+ux*s-uy*side,y0+uy*s+ux*side), at = `${file} ${name} ${s.toFixed(1)} m, ${side}`;
          // The waves stay below .4 m.
          assert.ok(h > .7,`${at}: ${h}`);
          if (last !== null) assert.ok(Math.abs(h-last) < .03,`${at}: step ${(h-last).toFixed(3)}`);
          last = h;
        }
      }
    }
  }
});
test('feet meet the drawn ground within 3 cm wherever people can stand on the isles, the bridges and the pier', () => {
  const rings = [place.outline,...spurs.map(r => r.polygon),...land.stops.filter(s => s.surface === 'mist').map(s => s.polygon)];
  for (const file of ['mist.glb','mist_low.glb']) {
    const top = surface(file);
    let count = 0;
    for (const ring of rings) {
      const [xs,ys] = [0,1].map(k => ring.map(p => p[k]));
      for (let x=Math.min(...xs);x<=Math.max(...xs);x+=.17) for (let y=Math.min(...ys);y<=Math.max(...ys);y+=.17) {
        const h = inside([x,y],ring) ? land.stand(x,y) : null;
        if (h === null) continue;
        count++;
        const gap = h-underfoot(top,x,y);
        assert.ok(Math.abs(gap) <= .03,`${file} ${x.toFixed(2)}, ${y.toFixed(2)}: ${gap.toFixed(3)}`);
      }
    }
    assert.ok(count > 15000,String(count));
  }
});
test('arrival, stone, roads and monsters keep their room', () => {
  const lines = [...land.roads.filter(r => r.surface === 'mist' || /mist-isles/.test(r.id)).map(r => r.points)];
  assert.ok(lines.length >= 5);
  const spawns = mistPack(land).pool;
  for (const {kind,center:[x,y],size,radius = 0} of dressed) {
    const name = `${kind} ${x}, ${y}`, wide = Math.max(radius,kind === 'Plume' ? .5*size : 0);
    assert.ok(Math.hypot(x-place.stone[0],y-place.stone[1]) > 2.5+radius,name+' at the stone');
    assert.ok(Math.hypot(x-place.arrive[0],y-place.arrive[1]) > 3+radius,name+' at the arrival spot');
    for (const points of lines) assert.ok(distanceToLine([x,y],points) > 1.3+radius,name+' on a road');
    for (const {at:[px,pz],stroll,kind:foe} of spawns) assert.ok(Math.hypot(x-px,-y-pz) > stroll+(foe === 'slime' ? .5 : 0)+wide-.3,`${name} in the way of a ${foe}`);
  }
});
test('nobody gets stuck between the rocks: every spot on the isles is joined to the middle, and a push out of any gap works', () => {
  const step = .1, seen = new Set(), key = (i,j) => i*100000+j, open = [];
  const free = (i,j) => land.stand(i*step,j*step) !== null;
  const rings = [place.outline,...land.stops.filter(s => s.surface === 'mist').map(s => s.polygon)];
  const visit = (i,j) => { if (!seen.has(key(i,j)) && free(i,j)) { seen.add(key(i,j)); open.push([i,j]); } };
  visit(18480,9445);
  while (open.length) {
    const [i,j] = open.pop();
    if (i < 18080 || i > 18940 || j < 9300 || j > 9790) continue;
    for (const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]]) visit(i+a,j+b);
  }
  for (const ring of rings) {
    const [xs,ys] = [0,1].map(k => ring.map(p => p[k]));
    for (let i=Math.ceil(Math.min(...xs)/step);i<=Math.max(...xs)/step;i++) for (let j=Math.ceil(Math.min(...ys)/step);j<=Math.max(...ys)/step;j++)
      if (free(i,j)) assert.ok(seen.has(key(i,j)),`cut off at ${(i*step).toFixed(1)}, ${(j*step).toFixed(1)}`);
  }
  let tried = 0;
  for (const {center:[x,y],radius} of solids) for (let k=0;k<12;k++) {
    const a = k*Math.PI/6, p = {x:x+(radius+.8)*Math.cos(a),z:-(y+(radius+.8)*Math.sin(a))};
    if (land.stand(p.x,-p.z) === null) continue;
    // Straight at the solid for two seconds, then some way must lead at least a metre off.
    for (let i=0;i<40;i++) walk(p,Math.atan2(-y-p.z,p.x-x));
    assert.ok(land.stand(p.x,-p.z) !== null);
    const out = Math.max(...Array.from({length:16},(_,d) => {
      const q = {...p};
      for (let i=0;i<20;i++) walk(q,d*Math.PI/8);
      return Math.hypot(q.x-p.x,q.z-p.z);
    }));
    assert.ok(out > 1,`held at ${p.x.toFixed(2)}, ${(-p.z).toFixed(2)}`);
    tried++;
  }
  assert.ok(tried > 100,String(tried));
});
test('the north road crosses its isle without anything in the way', () => {
  const north = {x:1850,z:-967};
  follow(north,[[1843.8,973.2],[1838,980]]);
  assert.ok(land.stand(north.x,-north.z) !== null);
});
test('the two long plank bridges and the north ferry pier each have a stop to rest at, reachable on foot', () => {
  const stops = ['duel-island--mist-isles','mist-isles--sunken-town'].map(id => data.routes.find(r => r.id === id).stops ?? []);
  stops.forEach(list => assert.equal(list.length,1));
  const [first,second] = stops.map(list => list[0]);
  assert.ok(first.props.some(p => p.kind === 'bench') && first.props.some(p => p.kind === 'lamp'));
  const centre = stop => [0,1].map(k => stop.polygon.reduce((sum,p) => sum+p[k],0)/stop.polygon.length);
  const from = [418,699], to = [1800,943], c = centre(first);
  assert.ok(Math.abs((c[0]-from[0])/(to[0]-from[0])-.5) < .01,'half way along the first bridge');
  assert.ok(land.stand(...centre(second)) !== null && land.stand(...c) !== null);
  const p = {x:c[0]-30,z:-(c[1]-30*(to[1]-from[1])/(to[0]-from[0]))};
  follow(p,[c]);
  assert.ok(land.stops.some(stop => stop.name === '北碼頭渡口'),'north pier stop');
  assert.ok(land.stand(400,668.5) !== null);
});
test('the map shows the isles and records the walk', () => {
  const map = createMapState(data,() => ({getItem:() => null,setItem() {}}));
  assert.equal(map.level('mist-isles'),'unknown');
  map.update([1850,950],.1);
  assert.equal(map.level('mist-isles'),'walked');
  assert.ok(map.places.find(p => p.id === 'mist-isles').stone);
});
test('the fog thickens towards the isles, the buoy bells ring within earshot, the sea bed sound follows the zone', () => {
  assert.equal(fogAt(0),fogPeak);
  assert.equal(fogAt(300),0);
  assert.ok(fogAt(150) > 0 && fogAt(150) < fogPeak);
  assert.equal(nearestBuoy([1850,950],1850,-950).distance > 20,true);
  const [bx,bz] = buoys[0];
  assert.equal(nearestBuoy([1850,950],1850+bx,-950+bz).gain,1);
  assert.equal(nearestBuoy([1850,950],1850,-1100).gain,0);
  assert.ok(lower < 0 && Math.abs(lower+1.65) < 1e-9);
  assert.ok(wanted('mist-isles',12).includes('amb-distant-bell'));
});

test('the bridgehead lamp posts stand outside the 2.6 m walkway, and the bend buoy is off the bridge', async () => {
  const { headPosts, bridgeheads } = await import('../docs/demos/floor-024/harbor.js');
  const [[x,y,a]] = bridgeheads;
  for (const [px,py] of headPosts()) {
    const across = Math.abs(-(px-x)*Math.sin(a)+(py-y)*Math.cos(a));
    assert.ok(across > 1.3+.25,`post ${across.toFixed(2)} m from the centre line`);
  }
  const [bx,bz] = buoys[3];
  // The bridge passes (1800, 943); the buoy floats 5 m or more to its side.
  assert.ok(Math.hypot(1850+bx-1800,(950-bz)-943) > 5);
});

test('a low mound ({rise, reach} on a prop) is walked over: the ground rises smoothly to its top', () => {
  const [x,y] = [1850,972], rise = .32, reach = 1.1;
  const hilly = createLand({...data,routes:data.routes.map(r => r.stops?.[0].name !== '北島' ? r
    : {...r,stops:[{...r.stops[0],props:[{kind:'mound',center:[x,y],rise,reach}]}]})},city);
  assert.ok(Math.abs(hilly.stand(x,y,.8+rise)-(.8+rise)) < 1e-9);
  assert.equal(hilly.stand(x+reach+.1,y),.8,'flat beyond the mound');
  // No step is higher than a walker climbs.
  for (let d = 0; d < reach; d += .05) assert.ok(Math.abs(hilly.bump(x+d,y)-hilly.bump(x+d+.05,y)) < .05);
});
