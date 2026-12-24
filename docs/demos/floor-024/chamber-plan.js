// The lock chamber of the floor guardian as data: where one can walk and how high, what is in the way, where the bells and
// the drift logs are, and the water. Map metres outside, metres from the middle of the chamber inside (u east, v north).
// No DOM, no Three.js.
import { distanceToLine, inside } from './map-state.js';
import { margin } from './city-map.js';

const middle = [0,2990];
export const floor = 5.2, platform = 6.8;
// The water stands under the floor in the first part of the fight and 35 cm over it in the second.
export const waters = [4.95,5.55], basinBed = 3.6;
export const toMap = ([u,v,...rest]) => [middle[0]+u,middle[1]+v,...rest];

// ---------- ground ----------

const rect = (u0, v0, u1, v1) => [[u0,v0],[u1,v0],[u1,v1],[u0,v1]];
const circle = Array.from({length:72},(_,i) => [18*Math.cos(i*Math.PI/36),18*Math.sin(i*Math.PI/36)]);
// Ten steps of 16 cm on 32 cm treads. `from` is the foot of the flight, `way` the direction in which it climbs.
const flight = (ring, from, way, base = floor) => ({ring,level:(u,v) => base+.16*Math.min(10,Math.max(0,Math.floor(((u-from[0])*way[0]+(v-from[1])*way[1])/.32)+1))});
const flat = (ring, h) => ({ring,level:() => h});

export const shapes = {
  ring:flat(circle,floor),
  walks:[flat(rect(-6,0,6,20.8),floor),flat(rect(-6,-20.8,6,0),floor)],
  stairs:[flight(rect(-6,20.8,6,24),[0,20.8],[0,1]),flight(rect(-6,-24,6,-20.8),[0,-20.8],[0,-1]),
    flight(rect(14.8,-4,18,4),[14.8,0],[1,0]),flight(rect(-18,-4,-14.8,4),[-14.8,0],[-1,0])],
  platforms:[flat(rect(18,-10,30,10),platform),flat(rect(-30,-10,-18,10),platform),flat(rect(-12,24,12,36),platform),flat(rect(-12,-36,12,-24),platform)],
  hall:flat(rect(-16,-90,8,-39.2),floor),
  hallStairs:flight(rect(-4,-39.2,4,-36),[0,-39.2],[0,1])
};
const surfaces = [shapes.ring,...shapes.walks,...shapes.stairs,...shapes.platforms,shapes.hall,shapes.hallStairs].map(s => ({...s,
  box:[0,1].flatMap(k => [Math.min(...s.ring.map(p => p[k])),Math.max(...s.ring.map(p => p[k]))])}));

// Highest ground at a point, or null over a basin.
function ground(u, v) {
  let best = null;
  for (const s of surfaces) {
    const [u0,u1,v0,v1] = s.box;
    if (u < u0 || u > u1 || v < v0 || v > v1 || !inside([u,v],s.ring)) continue;
    const h = s.level(u,v);
    if (best === null || h > best) best = h;
  }
  return best;
}

// The travel stone in the hall, left of the walk to the guardian so the arrival beside it looks straight at him, and the pillars that carry its roof.
const stone = {kind:'travel-stone',at:[-5.8,-51.2],radius:.5,range:120};
export const pillars = [-50,-64,-78].flatMap(v => [[-14.6,v],[6.6,v]]).map(at => ({at,radius:.55}));
const circles = [stone,...pillars];
function clearance(u, v) {
  let best = Infinity;
  for (const {at:[x,y],radius} of circles) best = Math.min(best,Math.hypot(u-x,v-y)-radius);
  return best;
}

// Edges where the ground ends or drops more than a step. They carry the railings, and a walker who hits one slides along.
const step = (u, v) => ground(u,v);
// The arch in the south wall of the hall: no railing across it, so the side canal walks straight in.
const gate = [-8,0], inGate = (u, v) => u > gate[0] && u < gate[1] && Math.abs(v+90) < .3;
export const sides = surfaces.flatMap(surface => surface.ring.flatMap((a,i) => {
  const b = surface.ring[(i+1)%surface.ring.length], length = Math.hypot(b[0]-a[0],b[1]-a[1]), ux = (b[0]-a[0])/length, uy = (b[1]-a[1])/length;
  const runs = [], at = s => [a[0]+ux*s,a[1]+uy*s];
  let start = null;
  for (let s=.05;;s+=.1) {
    const done = s >= length, [u,v] = at(Math.min(s,length)), h = step(u-uy*.05,v+ux*.05), next = step(u+uy*.15,v-ux*.15);
    const open = !done && !inGate(u,v) && h !== null && (next === null || next < h-.35);
    if (open && start === null) start = s-.05;
    if (!open && start !== null) {
      runs.push({a:at(start),b:at(Math.min(length,s-.05)),ux,uy,length:Math.min(length,s-.05)-start,level:h ?? surface.level(...at(start))});
      start = null;
    }
    if (done) return runs;
  }
}));

const reach = [...Array(8).keys()].map(i => [margin*Math.cos(i*Math.PI/4),margin*Math.sin(i*Math.PI/4)]);
// Quarter-metre squares far from every rim, where only the height is left to ask for. Found out once.
const rims = surfaces.flatMap(({ring}) => ring.map((a,i) => [a,ring[(i+1)%ring.length]])), open = new Map();
function roomy(u, v) {
  const i = Math.floor(u*4), j = Math.floor(v*4), key = i*16384+j;
  if (!open.has(key)) {
    const p = [(i+.5)/4,(j+.5)/4], far = margin+.18;
    open.set(key,ground(...p) !== null && clearance(...p) > far && rims.every(rim => distanceToLine(p,rim) > far));
  }
  return open.get(key);
}

// What land.js asks of a ground with heights of its own.
export const field = {
  id:'bellback-arena', center:middle,
  props:[{...stone,center:toMap(stone.at)}],
  on:(x, y) => ground(x-middle[0],y-middle[1]) !== null,
  height:(x, y) => ground(x-middle[0],y-middle[1]),
  stand(x, y, from) {
    const u = x-middle[0], v = y-middle[1], h = ground(u,v);
    if (h === null || Math.abs(h-from) > .35) return null;
    if (roomy(u,v)) return h;
    if (clearance(u,v) < margin) return null;
    return reach.every(([du,dv]) => { const edge = ground(u+du,v+dv); return edge !== null && Math.abs(edge-h) <= .35; }) ? h : null;
  },
  along(x, y) {
    const p = [x-middle[0],y-middle[1]];
    let best = Infinity, side;
    for (const s of sides) {
      const gap = distanceToLine(p,[s.a,s.b]);
      if (gap < best) { best = gap; side = s; }
    }
    return side ? [side.ux,side.uy] : [1,0];
  }
};

// How deep a walker stands in water at a map point, with the water at the given height; null off the ground. In the
// second part of the fight the water stands at waters[1] and the whole floor is shallows of 0.35 m.
export function depth(x, y, water = waters[0]) {
  const h = ground(x-middle[0],y-middle[1]);
  return h === null ? null : Math.max(0,water-h);
}

// ---------- the room ----------

// Upright boxes that keep the camera out: walls of the chamber and the hall, the four platforms. Map places. The hall is open at
// its south end, where `gate` is the gap the side canal arrives through (u, from the middle of the chamber).
const box = (u0, v0, u1, v1, foot, top) => ({at:toMap([(u0+u1)/2,(v0+v1)/2]),half:[(u1-u0)/2,(v1-v0)/2],turn:0,foot,top});
export const walls = {chamber:[-32,-36,32,36],hall:[-16,-90,8,-36],high:20,hallHigh:9,door:[-4,4],gate};
export const barriers = [
  box(-33,-36,-32,36,basinBed,walls.high),box(32,-36,33,36,basinBed,walls.high),box(-33,36,33,37,basinBed,walls.high),
  box(-33,-37,-4,-36,basinBed,walls.high),box(4,-37,33,-36,basinBed,walls.high),
  box(-17,-91,-16,-36,floor-1,walls.hallHigh+floor),box(8,-91,9,-36,floor-1,walls.hallHigh+floor),box(-17,-91,walls.gate[0],-90,floor-1,walls.hallHigh+floor),box(walls.gate[1],-91,9,-90,floor-1,walls.hallHigh+floor),
  ...shapes.platforms.map(({ring}) => box(ring[0][0],ring[0][1],ring[2][0],ring[2][1],basinBed,platform))
];

// Bells hang from their yoke: `at` is the place on the map, `yoke` the height of the pivot, `drop` the length down to the lip.
// The first three take part in the fight, the two in the north only hang there.
export const bells = [
  {id:'bell-1',at:[-20,-20],yoke:13.2,drop:4.2,frame:'arm',turn:Math.PI/4},
  {id:'bell-2',at:[20,-20],yoke:13.2,drop:4.2,frame:'arm',turn:-Math.PI/4},
  {id:'bell-3',at:[0,0],yoke:17.5,drop:6.4,frame:'beam',turn:0},
  {id:'bell-4',at:[-24,20],yoke:12.4,drop:3.6,frame:'arm',turn:3*Math.PI/4,still:true},
  {id:'bell-5',at:[24,20],yoke:12.4,drop:3.6,frame:'arm',turn:-3*Math.PI/4,still:true}
].map(b => ({...b,map:toMap(b.at)}));

// Drift logs float in the basins beside the two lanes they are pushed along (v = ±9), and a heap lies in the south-east.
export const logs = [
  {id:'log-north',at:[-23.5,9],turn:.06,length:6.4},
  {id:'log-south',at:[23.5,-9],turn:-.05,length:6.2}
].map(l => ({...l,map:toMap(l.at)}));
export const heap = {at:[15.5,-22.5],turn:.5};

// Torches on the walls, as u, v, height and the way they face (radians, 0 = east).
export const torches = [[-31.6,-14],[-31.6,14],[31.6,-14],[31.6,14],[-15,35.6],[15,35.6],[-8,-35.6],[8,-35.6],[-15.6,-60],[7.6,-60],[-15.6,-82],[7.6,-82]]
  .map(([u,v]) => ({at:[u,v],height:(v < -36 ? floor : platform)+2.6,face:Math.abs(u) > 31 ? (u > 0 ? Math.PI : 0) : Math.abs(v) > 35 && v > -40 ? (v > 0 ? -Math.PI/2 : Math.PI/2) : u > 0 ? Math.PI : 0}));

// ---------- the fight ----------

// Where the guardian may go: the fighting ground with its walkways and stairs, not the platforms and not the hall. He wakes
// when the player steps onto it from the south stairs.
export const arena = {
  sleep:[0,0,Math.PI],
  ground:[shapes.ring,...shapes.walks,...shapes.stairs].map(({ring}) => ring.map(toMap)),
  refuge:[...shapes.platforms,shapes.hall,shapes.hallStairs].map(({ring}) => ring.map(toMap)),
  wake:toMap([0,-20.8])
};
