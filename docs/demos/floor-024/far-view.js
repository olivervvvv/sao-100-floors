// What far things cost. A thing too small to make out on this screen is left out of the picture, a statue far away is drawn as its
// simple shape, and a person beyond talking distance wears the body of the light file (<name>_low.glb) on the same bones. The light
// body also casts the shadow at every distance. The rules at the top are plain numbers; three.js and the loader are passed in.

import { shadowIndex } from './fewer.js';

/** Pixels on the screen below which a thing is left out. */
export const smallest = 3;
/** Metres to the player at which a person changes body, and to which people cast a shadow (the sun's shadows reach about 13 m). */
export const talking = 15, casting = 16;

/** Metres at which `size` metres fill `pixels` of a picture `height` pixels high, seen with a field of view of `fov` degrees. */
export const reachOf = (size, height, fov, pixels = smallest) => size*height/(2*Math.tan(fov*Math.PI/360)*pixels);
/** Slack at the edge: what is shown stays a little longer, so nothing flickers while the player stands on the line. */
export const within = (distance, reach, was, slack = reach*.05) => distance < reach+(was ? slack : 0);

/** Points over a box and `room` metres round it, in two upright planes: when none can be seen, the thing is behind the houses. */
export function lookouts({min, max}, room = 1.5, n = 5) {
  const points = [], part = (a,b,i) => a-room+(b-a+2*room)*i/(n-1), mx = (min.x+max.x)/2, mz = (min.z+max.z)/2;
  for (let i=0;i<n;i++) for (let j=0;j<n;j++) {
    const y = min.y+.2+(max.y+room-min.y-.2)*j/(n-1);
    points.push([part(min.x,max.x,i),y,mz],[mx,y,part(min.z,max.z,i)]);
  }
  return points;
}

/**
 * Things that stand still. `add(object, {size, stand, swap})`: `size` in metres (by default the longest side of its box), `stand` a
 * simple shape drawn in its place beyond `swap` metres, `wall(from, to)` whether a house stands between two points: a thing wholly behind houses is left
 * out until the first of its points comes into sight. Returns the object.
 */
export function createFarView(T) {
  const things = [], spot = new T.Vector3();
  // A few points a frame. Any point in sight shows the thing at once; it goes only after every point has been covered twice in a row.
  function hidden(t) {
    for (let k=0;k<8 && t.points.length;k++) {
      t.turn = (t.turn+1)%t.points.length;
      t.covered = t.wall(spot,t.points[t.turn]) ? t.covered+1 : 0;
      if (!t.covered) break;
    }
    return t.points.length > 0 && t.covered >= 2*t.points.length;
  }
  const cone = new T.Frustum(), matrix = new T.Matrix4(), ball = new T.Sphere();
  return {
    things,
    /** Whether someone standing at a scene point can be in the picture. The room round him also covers a quick turn within one frame. */
    person:camera => (x, y, z) => {
      cone.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      ball.center.set(x,y+.9,z);
      ball.radius = 1.5+.15*ball.center.distanceTo(camera.getWorldPosition(spot));
      return cone.intersectsSphere(ball);
    },
    add(object, {size, stand = null, swap = Infinity, wall = null} = {}) {
      if (!object) return object;
      // A person's box would be measured bone by bone, so a size given by hand saves it.
      const box = size ? null : new T.Box3().setFromObject(object), side = box?.getSize(new T.Vector3());
      if (stand) stand.visible = false;
      things.push({object,stand,swap,at:box ? box.getCenter(new T.Vector3()) : object.getWorldPosition(new T.Vector3()),size:size ?? Math.max(side.x,side.y,side.z),near:true,seen:true,wall,points:wall && box ? lookouts(box) : [],turn:0,covered:0});
      return object;
    },
    update(camera, height) {
      camera.getWorldPosition(spot);
      for (const t of things) {
        const d = t.at.distanceTo(spot), seen = within(d,reachOf(t.size,height,camera.fov),t.seen) && !hidden(t), near = !t.stand || within(d,t.swap,t.near);
        if (seen === t.seen && near === t.near) continue;
        t.seen = seen;
        t.near = near;
        t.object.visible = seen && near;
        if (t.stand) t.stand.visible = seen && !near;
      }
    }
  };
}

/** Metres within which the points of a shadow body are joined: the shadow map shows nothing finer. */
const shadowCell = .045;

/** Bodies with a light twin. `load(file)` gives a glTF; `joined(scene)` its one skinned mesh. */
export function createLightBodies(T, load, joined) {
  const people = new Set(), spot = new T.Vector3();
  // The light body once more, drawn by the sun alone: outside the shadow pass its range starts behind its last triangle, and three.js
  // then leaves it out altogether. An empty range at the start would still cost a draw call for every person in the picture.
  function shade(body, low) {
    const shape = new T.BufferGeometry(), light = low.geometry;
    for (const [name,attribute] of Object.entries(light.attributes)) shape.setAttribute(name,attribute);
    shape.setIndex(shadowIndex(T,light,shadowCell));
    shape.morphAttributes = light.morphAttributes;
    shape.morphTargetsRelative = light.morphTargetsRelative;
    const rest = () => shape.setDrawRange(shape.index.count+3,0);
    rest();
    const caster = new T.SkinnedMesh(shape,new T.MeshBasicMaterial({colorWrite:false,depthWrite:false,side:body.material.side}));
    caster.name = 'Light shadow';
    caster.position.copy(body.position); caster.quaternion.copy(body.quaternion); caster.scale.copy(body.scale);
    caster.bindMode = body.bindMode;
    caster.bind(body.skeleton,body.bindMatrix);
    caster.morphTargetInfluences = body.morphTargetInfluences;
    caster.morphTargetDictionary = body.morphTargetDictionary;
    caster.customDepthMaterial = body.customDepthMaterial;
    caster.frustumCulled = body.frustumCulled;
    caster.onBeforeShadow = () => shape.setDrawRange(0,Infinity);
    caster.onAfterShadow = rest;
    return caster;
  }
  return {
    people,
    /** A body that is light already: only its shadow gets lighter. */
    plain(body) {
      people.add({body,caster:shade(body,body),near:true,light:null});
    },
    /** Gives `body` its twin from `file`. `swap` false keeps the full body on the screen at every distance (the heroes). */
    async add(body, file, {swap = true, finish = () => {}} = {}) {
      const low = joined((await load(file)).scene), bones = m => m.skeleton.bones.map(b => b.name).join();
      if (bones(low) !== bones(body)) throw Error(file+' 的骨架與原模型不同');
      finish(low);
      const caster = shade(body,low);
      people.add({body,caster,near:true,full:[body.geometry,body.material],light:swap ? [low.geometry,low.material] : null});
    },
    update(player) {
      for (const p of people) {
        // Not before the first frame, so that nothing which goes through a figure while the page is built (the glow of a quest) counts it.
        if (!p.caster.parent) p.body.parent.add(p.caster);
        const d = p.body.getWorldPosition(spot).distanceTo(player);
        p.body.castShadow = false;
        p.caster.castShadow = within(d,casting,p.caster.castShadow,2);
        if (!p.light) continue;
        const near = within(d,talking,p.near,2);
        if (near === p.near) continue;
        p.near = near;
        [p.body.geometry,p.body.material] = near ? p.full : p.light;
      }
    }
  };
}
