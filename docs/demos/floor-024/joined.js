import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// What a person carries has its own mesh in the file. Here it joins the body, which saves a draw and a shadow draw.
export function joined(model) {
  const meshes = [];
  model.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
  const body = meshes.find(m => m.name === 'Body') ?? meshes[0];
  if (meshes.length > 1) {
    body.geometry = mergeGeometries([body,...meshes.filter(m => m !== body)].map(m => m.geometry));
    if (!body.geometry) throw Error('手持物無法併入人物');
    for (const m of meshes) if (m !== body) m.removeFromParent();
  }
  return body;
}
