// The light files of the heroes: the body for the phone, the stand-in for the shadow, and how the two share one geometry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rig as asunaRig } from '../docs/demos/floor-024/asuna.js';
import * as T from '../docs/demos/floor-041/three.module.min.js';
import { castBy, loadHero, outlineOnly } from '../docs/demos/floor-024/hero-shade.js';

const root = new URL(process.env.F024_MODELS ? 'file:///'+process.env.F024_MODELS+'/' : '../docs/demos/floor-024/',import.meta.url);
const read = name => { const b = readFileSync(new URL(name,root)), size = b.readUInt32LE(12); return {bytes:b,json:JSON.parse(b.subarray(20,20+size))}; };
const triangles = ({meshes,accessors}) => meshes.flatMap(m => m.primitives).reduce((n,p) => n+accessors[p.indices].count/3,0);
const joints = ({nodes,skins}) => skins[0].joints.map(i => nodes[i].name);
const arms = {kirito:['arms.glb','K'],asuna:['arms.glb','A'],yuuki:['arms_yuuki.glb','Y']};

for (const [hero,[file,letter]] of Object.entries(arms)) test(hero+': body, sword and shadow keep the budget and the skeleton',() => {
  const [full,low,phone,shade] = ['','_low','_phone','_shade'].map(s => read(`hero_${hero}${s}.glb`));
  const {meshes,nodes,accessors} = read(file).json;
  // A blade longer than its scabbard hangs without one (fight.js), so hers is never drawn.
  const drawn = hero === 'asuna' && asunaRig.sheath.short ? ['Sword_'] : ['Sword_','Scabbard_'];
  const gear = drawn.reduce((n,k) => n+meshes[nodes.find(o => o.name === k+letter).mesh].primitives.reduce((m,p) => m+accessors[p.indices].count/3,0),0);
  assert.deepEqual(joints(phone.json),joints(low.json));
  assert.deepEqual(joints(shade.json),joints(full.json));
  assert.deepEqual(joints(shade.json),joints(phone.json));
  assert.ok(triangles(shade.json) <= 1400,`${triangles(shade.json)} in the shadow`);
  assert.ok(triangles(phone.json)+triangles(shade.json)+gear <= 11_700,`phone ${triangles(phone.json)+triangles(shade.json)+gear}`);
  assert.ok(triangles(full.json)+triangles(shade.json)+gear <= 34_700,`laptop ${triangles(full.json)+triangles(shade.json)+gear}`);
  assert.ok(phone.bytes.length <= 700_000 && shade.bytes.length <= 90_000,`${phone.bytes.length} and ${shade.bytes.length} bytes`);
  assert.ok(!shade.json.images && !shade.json.materials);
  assert.deepEqual(phone.json.meshes[0].extras.targetNames,low.json.meshes[0].extras.targetNames);
  const box = j => { const a = j.meshes.flatMap(m => m.primitives).map(p => j.accessors[p.attributes.POSITION]); return [0,1,2].map(k => [Math.min(...a.map(q => q.min[k])),Math.max(...a.map(q => q.max[k]))]); };
  for (const [name,j,off] of [['phone',phone.json,.02],['shade',shade.json,.05]]) box(low.json).forEach((side,k) => side.forEach((v,i) => assert.ok(Math.abs(v-box(j)[k][i]) <= off,`${name} axis ${k}: ${box(j)[k][i]} for ${v}`)));
});

const figure = (points, faces, names = ['Root','Head']) => {
  const g = new T.BufferGeometry(), n = points.length;
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(points.flat()),3));
  g.setAttribute('uv',new T.BufferAttribute(new Float32Array(n*2),2));
  g.setAttribute('skinIndex',new T.BufferAttribute(new Uint8Array(n*4),4));
  g.setAttribute('skinWeight',new T.BufferAttribute(new Uint8Array(points.flatMap(() => [255,0,0,0])),4,true));
  g.setIndex(faces);
  const mesh = new T.SkinnedMesh(g,new T.MeshBasicMaterial()), bones = names.map(name => Object.assign(new T.Bone(),{name}));
  mesh.bind(new T.Skeleton(bones));
  return mesh;
};
const square = [[0,0,0],[1,0,0],[1,1,0],[0,1,0]];

test('each pass draws its own part of one geometry',() => {
  const body = figure(square,[0,1,2,0,2,3]), shade = figure([[0,0,1],[2,0,1],[0,2,1]],[0,1,2]), g = body.geometry;
  g.morphAttributes.position = [new T.BufferAttribute(new Float32Array(12).fill(.5),3)];
  shade.geometry.deleteAttribute('uv');
  const alone = body.geometry.attributes.position;
  castBy(T,body,shade);
  assert.equal(body.geometry.userData.built,alone,'the roll is measured on the body without its stand-in');
  assert.deepEqual(g.drawRange,{start:0,count:6});
  body.onBeforeShadow();
  assert.deepEqual([g.drawRange.start,...g.index.array.slice(6)],[6,4,5,6]);
  body.onAfterShadow();
  assert.deepEqual(g.drawRange,{start:0,count:6});
  assert.deepEqual([g.attributes.position.getX(5),g.attributes.skinWeight.getX(5),g.attributes.uv.count],[2,1,7]);
  assert.deepEqual([g.morphAttributes.position[0].getX(3),g.morphAttributes.position[0].getX(5)],[.5,0]);
  assert.throws(() => castBy(T,figure(square,[0,1,2]),figure(square,[0,1,2],['Root'])),/骨架/);
});

test('a sword may change its geometry and share it with its twin',() => {
  const grid = new T.PlaneGeometry(.2,1,20,100), one = new T.Mesh(grid), twin = new T.Mesh(grid), own = grid.index.count;
  outlineOnly(one,.05)(); outlineOnly(twin,.05)();
  const count = grid.index.count-own;
  assert.ok(count > 0 && count < own/4);
  assert.equal(grid.drawRange.count,own);
  const other = new T.Mesh(new T.PlaneGeometry(.2,1,4,20)); one.geometry = other.geometry;
  one.onBeforeShadow(); assert.equal(one.geometry.drawRange.start,0); one.onAfterShadow();
});

test('without its stand-in a hero still loads',async () => {
  const asked = [], body = figure(square,[0,1,2]), scene = new T.Group().add(body);
  const got = await loadHero(T,async file => { asked.push(file); if (file.includes('_shade')) throw new Error('404'); return {scene}; },'kirito',true);
  assert.equal(got,scene);
  assert.deepEqual(asked,['./hero_kirito_phone.glb','./hero_kirito_shade.glb']);
  assert.equal(body.geometry.index.count,3);
});
