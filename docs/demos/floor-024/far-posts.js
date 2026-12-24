// The plain form of a rail, a lamp or a pile for the middle distance: every part of the model becomes a box without the sides that nobody
// sees, in the part's own mean colour. A part thinner than `least` metres on two sides together with the one it sits on is left out.
export function plainForm(T, geometry, least = .1) {
  const {position:p, color:c} = geometry.attributes, index = geometry.index.array, ids = new Map(), root = [];
  const find = i => { while (root[i] !== i) i = root[i]; return i; };
  const corner = Array.from({length:p.count},(_,i) => {
    const key = [p.getX(i),p.getY(i),p.getZ(i)].map(v => Math.round(v*1e4)).join();
    if (!ids.has(key)) { ids.set(key,root.length); root.push(root.length); }
    return ids.get(key);
  });
  for (let i=0;i<index.length;i+=3) for (const k of [1,2]) root[find(corner[index[i+k]])] = find(corner[index[i]]);
  const parts = new Map();
  for (const i of index) {
    const key = find(corner[i]), part = parts.get(key) ?? {box:new T.Box3(),sum:[0,0,0],n:0};
    parts.set(key,part);
    part.box.expandByPoint(new T.Vector3().fromBufferAttribute(p,i));
    part.sum = part.sum.map((s,k) => s+c.getComponent(i,k));
    part.n++;
  }
  const position = [], normal = [], color = [];
  const boxes = [...parts.values()], tallest = Math.max(...boxes.map(b => b.box.max.y));
  for (const {box:{min:a,max:b},sum,n} of boxes) {
    const lying = b.x-a.x > 1;
    if (!lying && b.y-a.y < least && b.y < tallest) continue; // a thin band round the post
    const face = (corners, way) => { for (const k of [0,1,2,0,2,3]) { position.push(...corners[k]); normal.push(...way); color.push(...sum.map(s => s/n)); } };
    face([[a.x,a.y,b.z],[b.x,a.y,b.z],[b.x,b.y,b.z],[a.x,b.y,b.z]],[0,0,1]);
    face([[b.x,a.y,a.z],[a.x,a.y,a.z],[a.x,b.y,a.z],[b.x,b.y,a.z]],[0,0,-1]);
    if (lying || b.y === tallest || b.y-a.y < .4) face([[a.x,b.y,b.z],[b.x,b.y,b.z],[b.x,b.y,a.z],[a.x,b.y,a.z]],[0,1,0]);
    if (lying) continue;
    face([[b.x,a.y,b.z],[b.x,a.y,a.z],[b.x,b.y,a.z],[b.x,b.y,b.z]],[1,0,0]);
    face([[a.x,a.y,a.z],[a.x,a.y,b.z],[a.x,b.y,b.z],[a.x,b.y,a.z]],[-1,0,0]);
  }
  const out = new T.BufferGeometry();
  for (const [name,list] of Object.entries({position,normal,color})) out.setAttribute(name,new T.Float32BufferAttribute(list,3));
  return out;
}
