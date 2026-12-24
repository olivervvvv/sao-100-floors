import * as T from 'three';
import { getSmartGltfLoader } from '../floor-001/glb-rig-loader.js';
import { lightPeople } from './people-light.js';
import { createLightBodies } from './far-view.js';
import { joined } from './joined.js';

// The light twins of the people and heroes on the laptop (far-view.js); main.js updates them once a frame.
export const lightBodies = createLightBodies(T, file => getSmartGltfLoader().loadAsync(file), joined);
// Loads the twin of a full file in the background; the person stays as he is until it is there, or if it fails.
export function lighten(body, file, options) {
  if (/_low\.glb$/.test(file)) { lightBodies.plain(body); return; }
  lightBodies.add(body, file.replace(/\.glb$/, '_low.glb'), {finish: low => { low.material.onBeforeCompile = body.material.onBeforeCompile; }, ...options})
    .catch(error => console.warn('輕量人物載入失敗 ' + file, error));
}

export async function loadProps(level) {
  const { scene } = await getSmartGltfLoader().loadAsync(lodFile('./props.glb',level));
  return (name, parent, position, yaw = 0) => {
    const source = scene.getObjectByName(name);
    if (!source) throw Error('道具不存在 ' + name);
    const copy = source.clone();
    copy.position.set(...position);
    copy.rotation.set(0, yaw, 0);
    parent.add(copy);
    return copy;
  };
}

// The lighter twin (<name>_low.glb) of a person off the laptop level.
export const lodFile = (file, level) => level === 'laptop' ? file : file.replace(/\.glb$/, '_low.glb');

export async function loadNpc(file, position, yaw) {
  const { scene: model, animations } = await getSmartGltfLoader().loadAsync(file);
  model.position.set(...position);
  model.rotation.y = yaw;
  lightPeople(model);
  const mixer = new T.AnimationMixer(model);
  const [idle, talk] = ['Idle', 'Talk'].map(name => {
    const clip = animations.find(item => item.name === name);
    if (!clip) throw Error(file + ' 缺少動作 ' + name);
    return mixer.clipAction(clip).play();
  });
  talk.setEffectiveWeight(0);
  let face;
  model.traverse(object => { if (object.morphTargetDictionary) face = object; });
  lighten(face, file);
  const { Blink, Talk } = face.morphTargetDictionary;
  let speech = 0, time = 0, nextBlink = 2;
  return {
    model,
    update(dt, talking) {
      time += dt;
      speech = T.MathUtils.damp(speech, Number(talking), 6, dt);
      idle.setEffectiveWeight(1 - speech);
      talk.setEffectiveWeight(speech);
      mixer.update(dt);
      if (time > nextBlink + .16) nextBlink = time + 1.8 + 3 * Math.random();
      face.morphTargetInfluences[Blink] = Math.sin(Math.PI * T.MathUtils.clamp((time - nextBlink) / .16, 0, 1));
      const open = .5 + .3 * Math.sin(time * 17) + .2 * Math.sin(time * 29);
      face.morphTargetInfluences[Talk] = speech * open;
    }
  };
}
