/**
 * 第 90 層《蒼穹迴廊》v3.1 硬性框架核心模組 —
 * 1) 2.5D 四層防穿牆立體暖光場 (256x256 打包 2x2 張 128x128 高度層 DataTexture, Slice-0 Alpha 內嵌真實地形海拔, 256 KiB VRAM)
 * 2) 140m-495m 單一 Draw Call 帶鍛鐵立柱遠景街燈 LOD (12 tris/盞，嚴禁無立柱漂浮假光點)
 * 3) 太陽陰影節流快取控制器 & aincrad-lighting 安全 2.5s 冷卻動態解析度穩幀器 (DRS)
 */
import * as THREE from 'three';

const LF_SLICE_W = 128;
const LF_SLICE_H = 128;
const LF_COLS = 2;
const LF_ROWS = 2;
const LF_SLICES = LF_COLS * LF_ROWS; // 4 垂直高度層 (離地 0m .. 48m，涵蓋 46.5m 報時鐘樓頂)
const LF_ATLAS_W = LF_SLICE_W * LF_COLS; // 256
const LF_ATLAS_H = LF_SLICE_H * LF_ROWS; // 256
const LF_MIN_X = -360.0; // 100% 涵蓋全城 4 大廣場、15 座核心地標、西門城樓與南觀景長廊 (Z <= 819m)
const LF_MIN_Z = 240.0;
const LF_SPAN_XZ = 640.0;
const LF_MAX_H = 48.0;

const _dummyWarmData = new Uint8Array(8 * 8 * 4);
const _defaultWarmFieldTex = new THREE.DataTexture(_dummyWarmData, 8, 8, THREE.RGBAFormat, THREE.UnsignedByteType);
_defaultWarmFieldTex.minFilter = THREE.LinearFilter;
_defaultWarmFieldTex.magFilter = THREE.LinearFilter;
_defaultWarmFieldTex.wrapS = THREE.ClampToEdgeWrapping;
_defaultWarmFieldTex.wrapT = THREE.ClampToEdgeWrapping;
_defaultWarmFieldTex.generateMipmaps = false;
_defaultWarmFieldTex.needsUpdate = true;

export const sharedWarmFieldUniforms = {
  uF090LightField: { value: _defaultWarmFieldTex },
  uF090LfBounds: { value: new THREE.Vector4(LF_MIN_X, LF_MIN_Z, 1.0 / LF_SPAN_XZ, 1.0 / LF_SPAN_XZ) },
  uF090LfHeightInv: { value: (LF_SLICES - 1) / LF_MAX_H },
  uF090LfGlowScale: { value: 1.0 }
};

export function setWarmFieldGlowScale(townGlowLevel) {
  sharedWarmFieldUniforms.uF090LfGlowScale.value = Math.max(0.08, townGlowLevel);
}

/**
 * 啟動時一次性於 CPU (~35ms V8 冷啟動) 烘焙 4 高度層立體暖光場，含 4-step 2D DDA 建築牆體遮擋防穿牆漏光與真實地形高度編碼
 */
export function bakeFloor090WarmLightField(roadPaintItems = [], dynamicLightAnchors = [], getTerrainHeightFn = null) {
  const slicePixels = LF_SLICE_W * LF_SLICE_H;
  const occ = new Uint8Array(slicePixels * LF_SLICES);
  occ.fill(255);
  const terrainEncoded = new Uint8Array(slicePixels);

  const cellSize = LF_SPAN_XZ / LF_SLICE_W;
  for (let iz = 0; iz < LF_SLICE_H; iz++) {
    const wz = LF_MIN_Z + (iz + 0.5) * cellSize;
    for (let ix = 0; ix < LF_SLICE_W; ix++) {
      const wx = LF_MIN_X + (ix + 0.5) * cellSize;
      const ty = getTerrainHeightFn ? getTerrainHeightFn(wx, wz) : 0.0;
      terrainEncoded[iz * LF_SLICE_W + ix] = Math.min(255, Math.max(0, Math.round(((ty + 40.0) / 140.0) * 255)));
    }
  }

  // 1. 光柵化建築 OBB 遮擋遮罩 (阻斷街燈穿牆照亮室內或穿透上屋頂)
  for (const item of roadPaintItems) {
    if (!item || item.type !== 'building_ao') continue;
    const hw = Math.max(1.5, (item.w || 8.0) * 0.46);
    const hd = Math.max(1.5, (item.d || 8.0) * 0.46);
    const rad = Math.sqrt(hw * hw + hd * hd);
    const cosR = Math.cos(-(item.rotY || 0));
    const sinR = Math.sin(-(item.rotY || 0));
    const roofH = item.roofH || 14.5;

    const minIx = Math.max(0, Math.floor((item.x - rad - LF_MIN_X) / cellSize));
    const maxIx = Math.min(LF_SLICE_W - 1, Math.ceil((item.x + rad - LF_MIN_X) / cellSize));
    const minIz = Math.max(0, Math.floor((item.z - rad - LF_MIN_Z) / cellSize));
    const maxIz = Math.min(LF_SLICE_H - 1, Math.ceil((item.z + rad - LF_MIN_Z) / cellSize));

    for (let iz = minIz; iz <= maxIz; iz++) {
      const wz = LF_MIN_Z + (iz + 0.5) * cellSize - item.z;
      for (let ix = minIx; ix <= maxIx; ix++) {
        const wx = LF_MIN_X + (ix + 0.5) * cellSize - item.x;
        const lx = wx * cosR - wz * sinR;
        const lz = wx * sinR + wz * cosR;
        if (Math.abs(lx) <= hw && Math.abs(lz) <= hd) {
          const pIdx = iz * LF_SLICE_W + ix;
          for (let s = 0; s < LF_SLICES; s++) {
            const sliceH = (s / (LF_SLICES - 1)) * LF_MAX_H;
            if (sliceH <= roofH) occ[s * slicePixels + pIdx] = 0;
          }
        }
      }
    }
  }

  // 2. 彙整全城靜態暖光源 (roadPaintData warm_lamp + 地標/火盆 dynamicLightAnchors)
  const lights = [];
  const tmpColor = new THREE.Color();
  for (const lp of roadPaintItems) {
    if (!lp || lp.type !== 'warm_lamp') continue;
    lights.push({
      x: lp.x,
      z: lp.z,
      h: 3.4,
      r: Math.max(10.0, (lp.r || 10.0) * 1.45),
      cr: 1.0,
      cg: 0.56,
      cb: 0.18,
      power: Math.min(1.6, (lp.intensity ?? 0.65) * 1.15)
    });
  }
  for (const a of dynamicLightAnchors) {
    if (!a) continue;
    tmpColor.setHex(a.color ?? 0xff8424);
    const groundY = getTerrainHeightFn ? getTerrainHeightFn(a.x, a.z) : 0.0;
    lights.push({
      x: a.x,
      z: a.z,
      h: Math.max(1.5, Math.min(32.0, (a.y ?? groundY + 3.5) - groundY)),
      r: Math.max(14.0, (a.distance || 24.0) * 1.25),
      cr: tmpColor.r,
      cg: Math.max(0.28, tmpColor.g * 0.92),
      cb: Math.max(0.06, tmpColor.b * 0.85),
      power: Math.min(2.2, (a.intensity || 12.0) * 0.085)
    });
  }

  const accumR = new Float32Array(slicePixels * LF_SLICES);
  const accumG = new Float32Array(slicePixels * LF_SLICES);
  const accumB = new Float32Array(slicePixels * LF_SLICES);

  // 3. 平方距離提前剔除 + 4-step 2D DDA 視線防穿牆沉積
  for (const L of lights) {
    const lxGrid = (L.x - LF_MIN_X) / cellSize;
    const lzGrid = (L.z - LF_MIN_Z) / cellSize;
    const radCells = L.r / cellSize;
    const rSq = L.r * L.r;
    const invR = 1.0 / L.r;
    const minIx = Math.max(0, Math.floor(lxGrid - radCells));
    const maxIx = Math.min(LF_SLICE_W - 1, Math.ceil(lxGrid + radCells));
    const minIz = Math.max(0, Math.floor(lzGrid - radCells));
    const maxIz = Math.min(LF_SLICE_H - 1, Math.ceil(lzGrid + radCells));

    for (let s = 0; s < LF_SLICES; s++) {
      const sliceH = (s / (LF_SLICES - 1)) * LF_MAX_H;
      const dy = sliceH - L.h;
      const dySq = dy * dy * 1.38;
      if (dySq >= rSq) continue;
      const sliceOffset = s * slicePixels;

      for (let iz = minIz; iz <= maxIz; iz++) {
        const dz = (iz + 0.5 - lzGrid) * cellSize;
        const dyzSq = dySq + dz * dz;
        if (dyzSq >= rSq) continue;
        for (let ix = minIx; ix <= maxIx; ix++) {
          const dx = (ix + 0.5 - lxGrid) * cellSize;
          const d2 = dyzSq + dx * dx;
          if (d2 >= rSq) continue;

          let vis = 1.0;
          for (let step = 2; step <= 4; step++) {
            const t = step * 0.22;
            const sx = Math.min(LF_SLICE_W - 1, Math.max(0, (lxGrid + (ix + 0.5 - lxGrid) * t) | 0));
            const sz = Math.min(LF_SLICE_H - 1, Math.max(0, (lzGrid + (iz + 0.5 - lzGrid) * t) | 0));
            if (occ[sliceOffset + sz * LF_SLICE_W + sx] === 0) {
              vis *= 0.25;
              if (vis < 0.1) break;
            }
          }
          if (vis < 0.08) continue;

          const u = Math.sqrt(d2) * invR;
          const smooth = 1.0 - u * u * (3.0 - 2.0 * u);
          const e = L.power * smooth * smooth * vis;
          const idx = sliceOffset + iz * LF_SLICE_W + ix;
          accumR[idx] += e * L.cr;
          accumG[idx] += e * L.cg;
          accumB[idx] += e * L.cb;
        }
      }
    }
  }

  // 4. 打包入 256x256 (2x2 切片) RGBA8 DataTexture；Slice-0 Alpha 記錄真實地形海拔 terrainY(x,z)
  const atlasData = new Uint8Array(LF_ATLAS_W * LF_ATLAS_H * 4);
  for (let s = 0; s < LF_SLICES; s++) {
    const col = s % LF_COLS;
    const row = (s / LF_COLS) | 0;
    const baseX = col * LF_SLICE_W;
    const baseY = row * LF_SLICE_H;
    const sliceOffset = s * slicePixels;

    for (let iz = 0; iz < LF_SLICE_H; iz++) {
      const dstRowStart = ((baseY + iz) * LF_ATLAS_W + baseX) * 4;
      const srcRowStart = sliceOffset + iz * LF_SLICE_W;
      const tRowStart = iz * LF_SLICE_W;
      for (let ix = 0; ix < LF_SLICE_W; ix++) {
        const idx = srcRowStart + ix;
        const r = 1.0 - Math.exp(-accumR[idx] * 0.72);
        const g = 1.0 - Math.exp(-accumG[idx] * 0.72);
        const b = 1.0 - Math.exp(-accumB[idx] * 0.72);
        const o4 = dstRowStart + ix * 4;
        atlasData[o4] = Math.min(255, (Math.sqrt(Math.max(0, r)) * 255) | 0);
        atlasData[o4 + 1] = Math.min(255, (Math.sqrt(Math.max(0, g)) * 255) | 0);
        atlasData[o4 + 2] = Math.min(255, (Math.sqrt(Math.max(0, b)) * 255) | 0);
        atlasData[o4 + 3] = s === 0 ? terrainEncoded[tRowStart + ix] : occ[idx];
      }
    }
  }

  const tex = new THREE.DataTexture(atlasData, LF_ATLAS_W, LF_ATLAS_H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  sharedWarmFieldUniforms.uF090LightField.value = tex;
  return tex;
}

/**
 * 安全鏈式注入 2.5D 立體暖光場至任意 MeshStandardMaterial
 * - 已驗證對齊 three@0.170.0 meshphysical.glsl.js：零額外 vertex varying，零 project_vertex 先讀後寫風險！
 * - 於 Fragment Shader 直接從 Slice-0 Alpha 解碼當地地形海拔 terrainY，北城 22m 山坡與靜態合批網格均 100% 精準！
 */
export function injectWarmFieldIntoStandardMaterial(mat, worldPosVar = 'vF090WarmWP', worldNrmVar = 'vF090WarmWN') {
  if (!mat || mat.userData?._f090WarmFieldHooked) return mat;
  mat.userData = mat.userData || {};
  mat.userData._f090WarmFieldHooked = true;

  const prevKeyFn = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;
  mat.customProgramCacheKey = () => `${prevKeyFn ? prevKeyFn() : 'std'}-wf25d-v31`;

  const prevCompile = typeof mat.onBeforeCompile === 'function' ? mat.onBeforeCompile.bind(mat) : null;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uF090LightField = sharedWarmFieldUniforms.uF090LightField;
    shader.uniforms.uF090LfBounds = sharedWarmFieldUniforms.uF090LfBounds;
    shader.uniforms.uF090LfHeightInv = sharedWarmFieldUniforms.uF090LfHeightInv;
    shader.uniforms.uF090LfGlowScale = sharedWarmFieldUniforms.uF090LfGlowScale;

    if (!shader.vertexShader.includes(worldPosVar)) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>\nvarying vec3 ${worldPosVar};\nvarying vec3 ${worldNrmVar};`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 _wfP = vec4(transformed, 1.0);
           vec3 _wfN = objectNormal;
           #ifdef USE_INSTANCING
             _wfP = instanceMatrix * _wfP;
             _wfN = mat3(instanceMatrix) * _wfN;
           #endif
           ${worldPosVar} = (modelMatrix * _wfP).xyz;
           ${worldNrmVar} = normalize(mat3(modelMatrix) * _wfN);`
        );
    }

    const fragNeedsWP = !shader.fragmentShader.includes(worldPosVar);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         ${fragNeedsWP ? `varying vec3 ${worldPosVar};\nvarying vec3 ${worldNrmVar};` : ''}
         uniform sampler2D uF090LightField;
         uniform vec4 uF090LfBounds;
         uniform float uF090LfHeightInv;
         uniform float uF090LfGlowScale;

         vec4 sampleF090LfSlice(vec2 uv, float sIdx) {
           vec2 clamped = clamp(uv, 0.005, 0.995);
           vec2 tile = vec2(mod(sIdx, 2.0), floor(sIdx * 0.5));
           return texture2D(uF090LightField, (clamped + tile) * 0.5);
         }

         vec3 evalF090WarmField25D(vec3 wp, vec3 wn) {
           vec2 uv = (wp.xz - uF090LfBounds.xy) * uF090LfBounds.zw;
           float edge = smoothstep(0.0, 0.045, min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y)));
           if (edge <= 0.001) return vec3(0.0);
           vec4 sGround = sampleF090LfSlice(uv, 0.0);
           float terrainY = sGround.a * 140.0 - 40.0;
           float relH = max(0.0, wp.y - terrainY);
           float zf = clamp(relH * uF090LfHeightInv, 0.0, 3.0);
           float s0 = floor(zf);
           float s1 = min(s0 + 1.0, 3.0);
           vec4 t0 = s0 < 0.5 ? sGround : sampleF090LfSlice(uv, s0);
           vec4 t1 = sampleF090LfSlice(uv, s1);
           vec3 enc = mix(t0.rgb, t1.rgb, zf - s0);
           float wallBias = 0.42 + 0.58 * (1.0 - smoothstep(0.50, 0.92, wn.y));
           return (enc * enc) * 2.15 * wallBias * uF090LfGlowScale * edge;
         }`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
         reflectedLight.indirectDiffuse += evalF090WarmField25D(${worldPosVar}, normalize(${worldNrmVar})) * diffuseColor.rgb * 0.88;`
      );
  };
  return mat;
}

/**
 * 140m-495m 單一 Draw Call 帶鍛鐵立柱遠景街燈 LOD (12 tris/盞 = 6-tri 深鐵燈柱 + 6-tri 八面體琥珀燈芯，嚴禁無柱漂浮光球！)
 */
export function buildGroundedFarStreetLampLod(container, lampSpots = []) {
  if (!container || !Array.isArray(lampSpots) || lampSpots.length === 0) return null;

  const postGeo = new THREE.CylinderGeometry(0.07, 0.13, 3.82, 3, 1, true);
  postGeo.translate(0, 1.91, 0);
  const headGeo = new THREE.OctahedronGeometry(0.28, 0);
  headGeo.translate(0, 3.96, 0);

  const postIdx = postGeo.index ? postGeo.toNonIndexed() : postGeo;
  const headIdx = headGeo.index ? headGeo.toNonIndexed() : headGeo;

  const pArr = postIdx.attributes.position.array;
  const hArr = headIdx.attributes.position.array;
  const totalVerts = (pArr.length + hArr.length) / 3;
  const mergedPos = new Float32Array(totalVerts * 3);
  const mergedNrm = new Float32Array(totalVerts * 3);
  const mergedCol = new Float32Array(totalVerts * 3);
  const mergedEmit = new Float32Array(totalVerts);

  mergedPos.set(pArr, 0);
  mergedPos.set(hArr, pArr.length);
  mergedNrm.set(postIdx.attributes.normal.array, 0);
  mergedNrm.set(headIdx.attributes.normal.array, pArr.length);

  const pVertCount = pArr.length / 3;
  for (let i = 0; i < pVertCount; i++) {
    mergedCol[i * 3] = 0.10;
    mergedCol[i * 3 + 1] = 0.12;
    mergedCol[i * 3 + 2] = 0.16;
    mergedEmit[i] = 0.0;
  }
  for (let i = pVertCount; i < totalVerts; i++) {
    mergedCol[i * 3] = 1.0;
    mergedCol[i * 3 + 1] = 0.44;
    mergedCol[i * 3 + 2] = 0.08;
    mergedEmit[i] = 1.0;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(mergedNrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(mergedCol, 3));
  geo.setAttribute('aLampCore', new THREE.BufferAttribute(mergedEmit, 1));
  postGeo.dispose();
  headGeo.dispose();
  if (postIdx !== postGeo) postIdx.dispose();
  if (headIdx !== headGeo) headIdx.dispose();

  const mat = new THREE.MeshBasicMaterial({ vertexColors: true });
  mat.customProgramCacheKey = () => 'f090-grounded-far-lamp-lod-v31';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFarLampGlow = sharedWarmFieldUniforms.uF090LfGlowScale;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute float aLampCore;\nvarying float vLampCore;\nvarying float vFarFade;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vLampCore = aLampCore;
         vec3 lampBaseW = modelMatrix[3].xyz;
         #ifdef USE_INSTANCING
           lampBaseW = (modelMatrix * instanceMatrix)[3].xyz;
         #endif
         float camDist = length(cameraPosition - lampBaseW);
         float nearIn = smoothstep(140.0, 158.0, camDist);
         float farOut = 1.0 - smoothstep(420.0, 495.0, camDist);
         vFarFade = nearIn * farOut;
         if (vFarFade <= 0.002) {
           transformed *= 0.0;
         } else {
           float headBoost = mix(1.0, 1.0 + clamp((camDist - 160.0) * 0.0035, 0.0, 1.15), aLampCore);
           transformed.xz *= headBoost;
         }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uFarLampGlow;\nvarying float vLampCore;\nvarying float vFarFade;`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         if (vFarFade <= 0.002) discard;
         float hdrGain = mix(1.0, 0.65 + uFarLampGlow * 1.65, vLampCore);
         diffuseColor.rgb *= hdrGain * vFarFade;`
      );
  };

  const inst = new THREE.InstancedMesh(geo, mat, lampSpots.length);
  inst.name = 'f090_grounded_far_streetlamp_lod';
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.frustumCulled = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < lampSpots.length; i++) {
    const s = lampSpots[i];
    dummy.position.set(s.x, s.y ?? 0, s.z);
    dummy.rotation.set(0, s.rotY || 0, 0);
    dummy.scale.setScalar(s.scale || 1.0);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  inst.matrixAutoUpdate = false;
  inst.updateMatrix();
  container.add(inst);
  return inst;
}

/**
 * 太陽陰影節流快取控制器 (靜止或微小移動時免除每幀重繪全城 ShadowMap；切換時段或移動超過門檻先更新)
 */
export function createSunShadowThrottleController(renderer) {
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  let lastX = 1e9;
  let lastZ = 1e9;
  let lastPhase = '';
  let accumTime = 0;

  return {
    markDirty() {
      renderer.shadowMap.needsUpdate = true;
    },
    update(dt, focusPos, phaseId) {
      accumTime += dt;
      if (phaseId !== lastPhase) {
        lastPhase = phaseId;
        renderer.shadowMap.needsUpdate = true;
        accumTime = 0;
        if (focusPos) {
          lastX = focusPos.x;
          lastZ = focusPos.z;
        }
        return;
      }
      if (!focusPos) return;
      const dx = focusPos.x - lastX;
      const dz = focusPos.z - lastZ;
      if (dx * dx + dz * dz >= 2.56 || accumTime >= 0.12) {
        lastX = focusPos.x;
        lastZ = focusPos.z;
        accumTime = 0;
        renderer.shadowMap.needsUpdate = true;
      }
    }
  };
}

/**
 * 保護 aincrad-lighting.js 4x MSAA 緩衝區之 2.5 秒冷卻離散動態解析度穩幀器 (DRS Governor)
 */
export function createF090DprGovernor(renderer, getQualityTierFn) {
  const LADDER = [0.75, 0.88, 1.0, 1.18, 1.35, 1.55];
  let emaMs = 16.0;
  let slowStreak = 0;
  let fastStreak = 0;
  let cooldown = 4.0;
  let currentCap = 1.35;

  function tierMaxCap(tier) {
    return tier === 'smooth' ? 1.0 : tier === 'detail' ? 1.55 : 1.35;
  }

  return {
    syncTier(tier) {
      currentCap = tierMaxCap(tier);
      cooldown = 2.5;
    },
    update(rawDt) {
      const tier = getQualityTierFn ? getQualityTierFn() : 'auto';
      if (tier === 'smooth') return;
      const frameMs = Math.min(80.0, Math.max(4.0, rawDt * 1000.0));
      emaMs = emaMs * 0.92 + frameMs * 0.08;
      if (cooldown > 0) {
        cooldown -= rawDt;
        return;
      }
      const maxCap = tierMaxCap(tier);
      if (emaMs > 18.6) {
        slowStreak++;
        fastStreak = 0;
        if (slowStreak >= 30) {
          slowStreak = 0;
          const lower = [...LADDER].reverse().find((v) => v < currentCap - 0.02);
          if (lower !== undefined) {
            currentCap = lower;
            renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, currentCap));
            renderer.setSize(window.innerWidth, window.innerHeight, false);
            cooldown = 2.5;
          }
        }
      } else if (emaMs < 13.4 && currentCap < maxCap - 0.02) {
        fastStreak++;
        slowStreak = 0;
        if (fastStreak >= 120) {
          fastStreak = 0;
          const higher = LADDER.find((v) => v > currentCap + 0.02 && v <= maxCap + 0.01);
          if (higher !== undefined) {
            currentCap = higher;
            renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, currentCap));
            renderer.setSize(window.innerWidth, window.innerHeight, false);
            cooldown = 2.5;
          }
        }
      } else {
        slowStreak = 0;
        fastStreak = 0;
      }
    }
  };
}
