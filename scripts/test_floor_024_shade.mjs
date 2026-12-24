import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { brightenShade, leafPaint, lift, liftShade, marks, stoneLight } from '../docs/demos/floor-024/shade-lift.js';

const folder = new URL('../docs/demos/floor-024/',import.meta.url);
const models = readdirSync(folder).filter(n => n.endsWith('.glb')).map(name => {
  const bytes = readFileSync(new URL(name,folder));
  return {name,gltf:JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)))};
});

test('no model carries a blank normal map, which turns its surface inside out and black in the sun', () => {
  let seen = 0;
  for (const {name,gltf} of models) for (const m of gltf.materials ?? []) {
    if (!m.normalTexture) continue;
    const texture = gltf.textures[m.normalTexture.index], image = gltf.images[texture.extensions?.EXT_texture_webp?.source ?? texture.source];
    // One flat colour packs into half a kilobyte; the smallest real relief is far above this.
    assert.ok(gltf.bufferViews[image.bufferView].byteLength > 2000,`${name} ${m.name}: ${image.name}`);
    seen++;
  }
  assert.ok(seen > 5,`${seen}`);
});

test('a model without a material is bare metal by the glTF default; only the harbour kit is, and its loader takes the metal out', () => {
  // The shadow stand-ins of the heroes (hero-shade.js) are only a shape for the sun and are never drawn themselves.
  const plain = models.filter(({name,gltf}) => !/^hero_\w+_shade\.glb$/.test(name) && gltf.meshes?.some(mesh => mesh.primitives.some(p => p.material === undefined))).map(m => m.name);
  assert.deepEqual(plain,['harbor.glb']);
  assert.match(readFileSync(new URL('harbor.js',folder),'utf8'),/o\.material\.metalness = 0/);
});

test('the shade lift goes in once, only touches sky light and keeps an earlier shader change', () => {
  const chunk = '#include <lights_fragment_end>', shader = {fragmentShader:`a ${chunk} b`};
  liftShade(shader,'evening');
  assert.equal(shader.fragmentShader.split(chunk).length,2);
  assert.ok(shader.fragmentShader.includes('indirectDiffuse *=') && !/[^n]directDiffuse/.test(shader.fragmentShader));
  const order = [], material = {onBeforeCompile() { order.push('first'); },customProgramCacheKey:() => 'own'}, other = {fragmentShader:chunk};
  brightenShade(material,lift.bark).onBeforeCompile(other);
  assert.deepEqual([order,material.customProgramCacheKey()],[['first'],'own|shade-lift 5.5']);
  assert.ok(other.fragmentShader.includes('5.50'));
});

test('leaf paint loses the black between the leaves, and only dark paint is brightened', () => {
  const plain = leafPaint([.006,.0065,.004]), bright = leafPaint([.006,.0065,.004],1.9);
  assert.match(plain,/vec3\(0\.0060,0\.0065,0\.0040\)/);
  assert.match(plain,/1\.\+0\.00\*/,'no gain unless asked for');
  assert.match(bright,/1\.\+1\.90\*\(1\.-smoothstep/);
});

test('straw does not glow like lamp paper, and a travel stone is marked for its moonlight', () => {
  const calls = [], color = {count:2,setY:(i,v) => calls.push(['green',i,v]),setZ:(i,v) => calls.push(['blue',i,v])};
  marks['straw-dummy'](color);
  marks['travel-stone'](color);
  assert.deepEqual(calls,[['green',0,1],['green',1,1],['blue',0,1],['blue',1,1]]);
  const shader = {fragmentShader:'#include <lights_fragment_end>'};
  stoneLight(shader);
  assert.match(shader.fragmentShader,/^#include <lights_fragment_end>\s+reflectedLight\.indirectDiffuse \+= .*vKit\.b\*evening/);
  const city = readFileSync(new URL('city.js',folder),'utf8');
  assert.match(city,/evening\*step\(vKit\.g,\.55\)/,'green over .55 is unlit');
  assert.match(city,/marks\[name\]\?\.\(/);
});
