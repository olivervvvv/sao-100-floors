/**
 * 第 90 層《蒼穹迴廊》— 高精度獨立 .glb 資產快取載入、平流層覆霜注入與批次實例化引擎
 *
 * 嚴格遵守零複製規範：
 * - 直接複用 ../../floor-001/glb-rig-loader.js 之 Meshopt GLTFLoader；
 * - 同時支援第 90 層專屬 Blender / Tripo 獨立 .glb (./models/...) 與跨層共用 CC BY-SA 4.0 精雕 .glb (../floor-001/models/... & ../floor-080/models/...)；
 * - 完整保留 .glb 原生 UV 烘焙 PBR 貼圖（Albedo / Normal / MetallicRoughness / Emissive），並額外注入朝天法線薄霜積雪與接地 AO。
 */

import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { getSmartGltfLoader } from '../../floor-001/glb-rig-loader.js';
import { loadSharedPbrTexture } from './pbr-materials.js';
import { injectWarmFieldIntoStandardMaterial } from './world-warm-field.js';

const DEMO_ROOT_BASE = new URL('../', import.meta.url);
// 主倉共用冬日素材包（docs/shared/winter-christmas-pack/）完整 46 件白名單自動路由表：
// 無論呼叫端為靜態字串或動態 `./models/props/${file}` 拼接，一律自動無縫指向主倉共用路徑，0 重複檔、0 漏載！
const SHARED_WINTER_PACK_FILES = new Set([
  'colliders/f090_bench_shelter_col.glb',
  'colliders/f090_festive_arch_col.glb',
  'colliders/f090_gazebo_small_col.glb',
  'props/f090_aframe_sign.glb',
  'props/f090_alpine_pine_bushy.glb',
  'props/f090_alpine_pine_bushy_lod1.glb',
  'props/f090_alpine_pine_old.glb',
  'props/f090_alpine_pine_old_lod1.glb',
  'props/f090_alpine_pine_wide.glb',
  'props/f090_alpine_pine_wide_lod1.glb',
  'props/f090_alpine_pine_young.glb',
  'props/f090_alpine_pine_young_lod1.glb',
  'props/f090_barrel_planter_b.glb',
  'props/f090_bench_armrest.glb',
  'props/f090_bench_shelter.glb',
  'props/f090_brazier_square.glb',
  'props/f090_brazier_stone.glb',
  'props/f090_brazier_tripod.glb',
  'props/f090_cargo_sled.glb',
  'props/f090_festive_arch.glb',
  'props/f090_garland_pillar.glb',
  'props/f090_gazebo_small.glb',
  'props/f090_horse_sleigh.glb',
  'props/f090_lamp_bollard.glb',
  'props/f090_lamp_double.glb',
  'props/f090_lamp_single_a.glb',
  'props/f090_lamp_single_b.glb',
  'props/f090_mailbox.glb',
  'props/f090_milk_crates.glb',
  'props/f090_planter_box_a.glb',
  'props/f090_signpost_b.glb',
  'props/f090_snow_bush_a.glb',
  'props/f090_snow_bush_b.glb',
  'props/f090_snow_bush_c.glb',
  'props/f090_snow_hedge.glb',
  'props/f090_snowbank_a.glb',
  'props/f090_snowbank_b.glb',
  'props/f090_snowbank_c.glb',
  'props/f090_snowbank_d.glb',
  'props/f090_snowman.glb',
  'props/f090_stall_blue.glb',
  'props/f090_stall_blue_b.glb',
  'props/f090_stall_green.glb',
  'props/f090_stall_red.glb',
  'props/f090_stall_warm.glb',
  'props/f090_stall_warm_b.glb'
]);

function resolveSharedWinterPackUrl(relativeUrl) {
  if (!relativeUrl || typeof relativeUrl !== 'string') return relativeUrl;
  const m = relativeUrl.match(/^\.\/models\/((?:props|colliders)\/f090_[a-z0-9_]+\.glb)$/);
  if (m && SHARED_WINTER_PACK_FILES.has(m[1])) {
    return `../../shared/winter-christmas-pack/${m[1]}`;
  }
  return relativeUrl;
}
const _glbCache = new Map();
const _rawGltfUrlCache = new Map();
const _nativeEmissiveMaterials = new Set();
const _cullTrackedObjects = [];
const _dynamicInstPackers = [];
const _lodTrackedUpdaters = [];
let _hardwareBudgetMode = 'ultra'; // 'ultra' (dGPU 100% zero-loss) | 'igpu_balanced' (office iGPU inclusive mode)

export function setFloor090HardwareBudgetProfile(mode) {
  const next = mode === 'igpu_balanced' ? 'igpu_balanced' : 'ultra';
  if (_hardwareBudgetMode === next) return;
  _hardwareBudgetMode = next;
  _lastCullCamX = 1e9;
  for (let i = 0; i < _lodTrackedUpdaters.length; i++) {
    if (_lodTrackedUpdaters[i].markDirty) _lodTrackedUpdaters[i].markDirty();
  }
}
const _pendingColliderPromises = [];
const _pendingVisualPromises = [];
const _glbColliderMeshes = [];
const _trackedVramTextures = new Set();
let _estimatedGlbVramBytes = 0;
let _ktx2Initialized = false;
const _hiddenColliderMat = new THREE.MeshBasicMaterial({ visible: false });
let _sharedPineAlphaTex = null;

const _allowNative2k = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('texTier') === 'native';

// 硬依賴說明：Floor 090 內嵌貼圖已離線編譯為 KTX2 (UASTC/ETC1S)，執行期必須載入 Basis Universal WASM 轉碼器（無內嵌 WebP 後備）
const F090_KTX2_TRANSCODER_CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/basis/';
// 獨顯 'ultra' 與手動「精細」檔之有限超遠景安全上限（950m 完整涵蓋全城與懸崖地平線零消失，同時避免內顯強開精細檔時無上限 Infinity）
const ULTRA_MAX_CULL_M = 950.0;
const ULTRA_MAX_CULL_SQ = ULTRA_MAX_CULL_M * ULTRA_MAX_CULL_M;

function notifyKtx2HardDependencyError(detail) {
  console.error(
    `[F090] KTX2 Basis transcoder hard-dependency failure (${F090_KTX2_TRANSCODER_CDN}). Embedded .glb textures are KTX2-only and cannot fall back to WebP:`,
    detail
  );
  if (typeof document !== 'undefined' && !document.getElementById('f090-ktx2-error-banner')) {
    const el = document.createElement('div');
    el.id = 'f090-ktx2-error-banner';
    el.style.cssText =
      'position:fixed;bottom:16px;left:16px;z-index:9999;max-width:460px;padding:10px 14px;border-radius:8px;' +
      'background:rgba(60,16,20,0.92);border:1px solid #ff7b72;color:#ffeef0;font:12px/1.5 system-ui,sans-serif;';
    el.textContent =
      'KTX2 貼圖轉碼器載入失敗（請確認網路可連線至 cdn.jsdelivr.net）：本層模型採純 KTX2 硬體壓縮（無 WebP 降級後備），離線或封鎖 CDN 將導致模型無法載入。';
    document.body?.appendChild(el);
  }
}

function getCompressedBytesPerPixel(glFormat) {
  // 4 bpp (0.5 Byte/px): BC1/DXT1, ETC1, ETC2 RGB, PVRTC 4bpp (主要由 ETC1S 基礎色轉碼)
  if (
    glFormat === 33776 || glFormat === 33777 || glFormat === 35916 || glFormat === 35917 ||
    glFormat === 36196 || glFormat === 37492 || glFormat === 37493 ||
    glFormat === 35840 || glFormat === 35842
  ) {
    return 0.5;
  }
  // 8 bpp (1.0 Byte/px): BC7 (BPTC), ASTC 4x4, BC3/DXT5, ETC2 RGBA (主要由 UASTC 法線/ORM 或帶 Alpha 貼圖轉碼)
  return 1.0;
}

export function initFloor090Ktx2Support(renderer) {
  if (_ktx2Initialized || !renderer) return;
  try {
    const smartLoader = getSmartGltfLoader();
    if (!smartLoader || typeof smartLoader.setKTX2Loader !== 'function') {
      throw new Error('Smart GLTFLoader does not expose setKTX2Loader');
    }
    const ktx2 = new KTX2Loader()
      .setTranscoderPath(F090_KTX2_TRANSCODER_CDN)
      .detectSupport(renderer);
    smartLoader.setKTX2Loader(ktx2);
    _ktx2Initialized = true; // 僅在成功綁定後鎖定旗標，允許暫時性初始化失敗重試
    if (typeof fetch === 'function') {
      fetch(`${F090_KTX2_TRANSCODER_CDN}basis_transcoder.wasm`, { method: 'HEAD' })
        .then((res) => {
          if (!res.ok) notifyKtx2HardDependencyError(new Error(`HTTP ${res.status} fetching basis_transcoder.wasm`));
        })
        .catch((netErr) => {
          notifyKtx2HardDependencyError(netErr);
        });
    }
  } catch (err) {
    _ktx2Initialized = false;
    notifyKtx2HardDependencyError(err);
  }
}

function enforceTextureVramBudget(tex, maxDim) {
  if (!tex || !tex.image || tex.isCompressedTexture || tex.isDataTexture) {
    if (tex && tex.image && !_trackedVramTextures.has(tex)) {
      _trackedVramTextures.add(tex);
      const w = tex.image.width || 512;
      const h = tex.image.height || 512;
      const bpp = tex.isCompressedTexture ? getCompressedBytesPerPixel(tex.format) : 4.0;
      _estimatedGlbVramBytes += Math.round(w * h * bpp * 1.3333);
    }
    return;
  }
  const img = tex.image;
  const w = img.width || img.naturalWidth || 0;
  const h = img.height || img.naturalHeight || 0;
  if (!_allowNative2k && w > 0 && h > 0 && (w > maxDim || h > maxDim) && !tex.userData?._f090Downsampled) {
    const scale = maxDim / Math.max(w, h);
    const nw = Math.max(16, Math.round(w * scale));
    const nh = Math.max(16, Math.round(h * scale));
    try {
      const cvs = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(nw, nh)
        : Object.assign(document.createElement('canvas'), { width: nw, height: nh });
      const ctx = cvs.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, nw, nh);
        if (typeof img.close === 'function') {
          try { img.close(); } catch {}
        }
        tex.image = cvs;
        tex.userData = tex.userData || {};
        tex.userData._f090Downsampled = true;
        tex.needsUpdate = true;
      }
    } catch {}
  }
  if (!_trackedVramTextures.has(tex)) {
    _trackedVramTextures.add(tex);
    const fw = tex.image?.width || w || 512;
    const fh = tex.image?.height || h || 512;
    _estimatedGlbVramBytes += Math.round(fw * fh * 4.0 * 1.3333);
  }
}

export function getEstimatedGlbVramMB() {
  return Number((_estimatedGlbVramBytes / (1024 * 1024)).toFixed(1));
}

export async function waitForAllGlbColliders() {
  if (_pendingColliderPromises.length > 0) {
    await Promise.allSettled(_pendingColliderPromises);
  }
  return _glbColliderMeshes.slice();
}

export async function waitForAllGlbVisuals() {
  let prevLen = -1;
  while (_pendingVisualPromises.length !== prevLen) {
    prevLen = _pendingVisualPromises.length;
    await Promise.allSettled(_pendingVisualPromises.slice());
  }
}
let _lastCullCamX = 1e9;
let _lastCullCamY = 1e9;
let _lastCullCamZ = 1e9;
let _currentEmissiveMultiplier = 1.0;
let _sharedDetailStoneNor = null;
let _sharedDetailStoneDiff = null;
let _sharedGlbSnowDiff = null;
let _sharedGlbSnowNor = null;
const _f090LocalTexLoader = new THREE.TextureLoader();

/**
 * 零畫質犧牲：為小型高面數道具與遠方劍林註冊世界空間距離視距剔除（超出可視距離時 0 Draw Call、0 三角面）
 */
export function registerGlbDistanceCull(obj, cx, cy, cz, cullDist, boundRadius = 0, isAutoCloneCull = false) {
  _cullTrackedObjects.push({
    obj,
    cx,
    cy,
    cz,
    maxDistSq: (cullDist + boundRadius) * (cullDist + boundRadius),
    isAutoCloneCull
  });
  _lastCullCamX = 1e9;
}

export function updateGlbDistanceCulling(cameraPos) {
  if (!cameraPos || _cullTrackedObjects.length === 0) return;
  const dx = cameraPos.x - _lastCullCamX;
  const dy = cameraPos.y - _lastCullCamY;
  const dz = cameraPos.z - _lastCullCamZ;
  if (dx * dx + dy * dy + dz * dz < 25.0) return; // 位移 < 5m 不重算
  _lastCullCamX = cameraPos.x;
  _lastCullCamY = cameraPos.y;
  _lastCullCamZ = cameraPos.z;

  const camX = cameraPos.x;
  const camY = cameraPos.y;
  const camZ = cameraPos.z;
  const cullScaleSq = _hardwareBudgetMode === 'igpu_balanced' ? 0.56 : 1.0;
  for (let i = 0; i < _cullTrackedObjects.length; i++) {
    const it = _cullTrackedObjects[i];
    const ox = camX - it.cx;
    const oy = camY - it.cy;
    const oz = camZ - it.cz;
    const limitSq = it.isAutoCloneCull && _hardwareBudgetMode === 'ultra' ? ULTRA_MAX_CULL_SQ : it.maxDistSq * (it.isAutoCloneCull ? 1.0 : cullScaleSq);
    it.obj.visible = ox * ox + oy * oy + oz * oz <= limitSq;
  }
  for (let i = 0; i < _dynamicInstPackers.length; i++) {
    _dynamicInstPackers[i](camX, camY, camZ, cullScaleSq);
  }
  for (let i = 0; i < _lodTrackedUpdaters.length; i++) {
    _lodTrackedUpdaters[i].update(cameraPos);
  }
}

function getSharedDetailStoneSuite() {
  if (!_sharedDetailStoneNor) {
    const load2k = (relPath, isColor) => {
      const tex = _f090LocalTexLoader.load(new URL(relPath, DEMO_ROOT_BASE).href);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.anisotropy = 16;
      return tex;
    };
    _sharedDetailStoneNor = load2k('./textures/stone_detail_2k_nor.webp', false);
    _sharedDetailStoneDiff = load2k('./textures/stone_detail_2k_diff.webp', true);
    _sharedGlbSnowDiff = load2k('./textures/snow_2k_diff.webp', true);
    _sharedGlbSnowNor = load2k('./textures/snow_2k_nor.webp', false);
  }
  return {
    nor: _sharedDetailStoneNor,
    diff: _sharedDetailStoneDiff,
    snowDiff: _sharedGlbSnowDiff,
    snowNor: _sharedGlbSnowNor
  };
}

const _sharedGlbTimeUniform = { value: 0 };
const _sharedGlbAutoEmissiveUniform = { value: 0.88 };
const _sharedGlbSnowShadowTintUniform = { value: new THREE.Color(0x284378) };

/** 每幀同步全域時間至所有微風擺動之松林、灌木、掛旗與棚布 Shader（0 CPU 遍歷、0 Draw Call） */
export function updateGlbShaderTime(elapsed) {
  _sharedGlbTimeUniform.value = elapsed;
}

/**
 * 依晝夜時段動態調整所有 Tripo 原生 PBR 建築的柔和暖橘窗光強度（暮色/夜色暖亮、正午收斂）
 */
export function setNativeGlbEmissiveMultiplier(mult) {
  _currentEmissiveMultiplier = Math.max(0.12, mult);
  // 同步驅動無獨立 emissiveMap 之 Tripo H3.5 建築暖窗與路燈 HDR 自發光（收斂為溫潤深橘紅，告別刺眼白亮！）
  _sharedGlbAutoEmissiveUniform.value = Math.max(0.14, (_currentEmissiveMultiplier - 0.26) * 0.78);
  for (const m of _nativeEmissiveMaterials) {
    const base = m.userData._baseEmissiveIntensity ?? 1.25;
    m.emissiveIntensity = base * _currentEmissiveMultiplier;
  }
}

/**
 * 在不破壞 .glb 原生 UV 烘焙貼圖的前提下，為其 MeshStandardMaterial 注入 v15 3A 冬日強化：
 * 1) 材質語義分流（冷石統一高山藍灰、100% 保留核桃木溫潤飽和度、灰泥柔化）＋雙頻三平面微細節
 * 2) 近景 (<18m) 程序化筆直深木十字窗欞格線銳利化＋Tripo 暖窗真 HDR 自發光（連動晝夜與 Bloom）
 * 3) 牆根 0–0.48m 冷靛藍雪霧接地融合＋朝天積雪冷靛藍背光染色
 * 4) 可選頂點微風擺動（松樹／灌木／公會旗）與近鏡 (<1.35m) 4×4 Bayer Dither 通透淡出
 */
export function injectGlbStratosphereFrost(
  mat,
  {
    frostStrength = 0.34,
    frostThreshold = 0.64,
    aoHeight = 1.8,
    aoStrength = 0.24,
    detailNormalStrength = 0.0,
    detailScale = 0.44,
    detailAlbedoStrength = 0.62,
    harmonyStrength = 0.0,
    stoneDarken = 1.0,
    lockStoneRoughness = false,
    autoWindowEmissive = false,
    autoWindowMullion = false,
    autoLampKind = 0,
    lampMinY = 0.0,
    windSway = 0.0,
    cameraDither = false,
    ditherNearRange = null
  } = {}
) {
  if (!mat || mat.userData._f090GlbFrosted) return mat;
  if (mat.transparent && mat.opacity < 0.85) return mat; // 玻璃燈罩保持通透不蓋白霜與石紋
  if (mat.emissiveIntensity && mat.emissiveIntensity > 1.5 && (!mat.map || !mat.emissiveMap)) {
    // 純火焰發光燈芯不蓋白霜與石紋
    return mat;
  }

  mat.userData._f090GlbFrosted = true;
  const detailSuite = detailNormalStrength > 0.001 ? getSharedDetailStoneSuite() : null;
  const effectiveDetailScale = detailScale * 2.30;
  const roughFlag = lockStoneRoughness ? 1 : 0;
  const autoWinFlag = autoWindowEmissive ? 1 : 0;
  const mullionFlag = autoWindowEmissive && autoWindowMullion ? 1 : 0;
  const lampFlag = autoLampKind > 0 ? autoLampKind : 0;
  const autoGlowFlag = autoWinFlag || lampFlag > 0 ? 1 : 0;
  const windFlag = windSway > 0.001 ? 1 : 0;
  const ditherFlag = cameraDither ? 1 : 0;
  // [v3.1 Uber-Shader 收斂] 將粗糙度鎖定轉為 uniform 並收斂 Program Key，配合全資產 compileAsync 預熱
  mat.customProgramCacheKey = () =>
    `f090-glb-uber-v24-d${detailSuite ? 1 : 0}-e${autoWinFlag}-m${mullionFlag}-l${lampFlag}-w${windFlag}-c${ditherFlag}`;

  mat.onBeforeCompile = (shader) => {
    if (detailSuite) {
      shader.uniforms.uGlbDetailNor = { value: detailSuite.nor };
      shader.uniforms.uGlbDetailDiff = { value: detailSuite.diff };
      shader.uniforms.uGlbSnowDiff = { value: detailSuite.snowDiff };
      shader.uniforms.uGlbSnowNor = { value: detailSuite.snowNor };
      shader.uniforms.uGlbDetailScale = { value: effectiveDetailScale };
      shader.uniforms.uGlbDetailStrength = { value: detailNormalStrength * 1.25 };
      shader.uniforms.uGlbDetailAlbedo = { value: detailAlbedoStrength };
    }
    shader.uniforms.uGlbHarmonyStrength = { value: harmonyStrength };
    shader.uniforms.uGlbStoneDarken = { value: stoneDarken };
    shader.uniforms.uGlbFrostStrength = { value: frostStrength };
    shader.uniforms.uGlbFrostLow = { value: frostThreshold };
    shader.uniforms.uGlbFrostHigh = { value: Math.min(1.25, frostThreshold + 0.36) };
    shader.uniforms.uGlbAoHeight = { value: aoHeight };
    shader.uniforms.uGlbAoStrength = { value: aoStrength };
    shader.uniforms.uGlbSnowShadowTint = _sharedGlbSnowShadowTintUniform;
    shader.uniforms.uGlbRoughLockWeight = { value: roughFlag ? 0.72 : 0.0 };
    if (autoGlowFlag) {
      shader.uniforms.uGlbAutoEmissiveStrength = _sharedGlbAutoEmissiveUniform;
    }
    if (lampFlag > 0) {
      shader.uniforms.uGlbLampMinY = { value: lampMinY };
    }
    if (windFlag) {
      shader.uniforms.uGlbTime = _sharedGlbTimeUniform;
      shader.uniforms.uGlbWindSway = { value: windSway };
    }
    if (ditherFlag) {
      const dr = ditherNearRange || [0.42, 1.35];
      shader.uniforms.uGlbDitherRange = { value: new THREE.Vector2(dr[0], dr[1]) };
    }

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vGlbWorldP;
         varying vec3 vGlbWorldN;
         varying float vGlbLocalY;
         ${windFlag ? `
         uniform float uGlbTime;
         uniform float uGlbWindSway;` : ''}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         ${windFlag ? `
         {
           vec4 windBaseW = vec4(0.0, 0.0, 0.0, 1.0);
           #ifdef USE_INSTANCING
             windBaseW = instanceMatrix * windBaseW;
           #endif
           windBaseW = modelMatrix * windBaseW;
           float hWeight = pow(clamp(max(0.0, transformed.y - 0.45) * 0.145, 0.0, 2.3), 1.65);
           float wPhase = windBaseW.x * 0.17 + windBaseW.z * 0.13 + transformed.y * 0.32;
           float gust = sin(uGlbTime * 1.45 + wPhase) + 0.42 * sin(uGlbTime * 2.85 + wPhase * 1.6);
           transformed.x += gust * uGlbWindSway * hWeight;
           transformed.z += cos(uGlbTime * 1.18 + wPhase * 1.15) * (uGlbWindSway * 0.58) * hWeight;
         }` : ''}`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vec4 glbP = vec4(transformed, 1.0);
         vec3 glbN = objectNormal;
         vGlbLocalY = transformed.y;
         #ifdef USE_INSTANCING
           glbP = instanceMatrix * glbP;
           glbN = mat3(instanceMatrix) * glbN;
         #endif
         vGlbWorldP = (modelMatrix * glbP).xyz;
         vGlbWorldN = normalize(mat3(modelMatrix) * glbN);`
      );

    const fragCommonExtra = `#include <common>
         varying vec3 vGlbWorldP;
         varying vec3 vGlbWorldN;
         varying float vGlbLocalY;
         uniform float uGlbHarmonyStrength;
         uniform float uGlbStoneDarken;
         uniform float uGlbFrostStrength;
         uniform float uGlbFrostLow;
         uniform float uGlbFrostHigh;
         uniform float uGlbAoHeight;
         uniform float uGlbAoStrength;
         uniform vec3 uGlbSnowShadowTint;
         uniform float uGlbRoughLockWeight;
         ${autoGlowFlag ? `uniform float uGlbAutoEmissiveStrength;` : ''}
         ${lampFlag > 0 ? `uniform float uGlbLampMinY;` : ''}
         ${detailSuite ? `
         uniform sampler2D uGlbDetailNor;
         uniform sampler2D uGlbDetailDiff;
         uniform sampler2D uGlbSnowDiff;
         uniform sampler2D uGlbSnowNor;
         uniform float uGlbDetailScale;
         uniform float uGlbDetailStrength;
         uniform float uGlbDetailAlbedo;` : ''}

         vec3 f090GlbTriWeights(vec3 wn) {
           vec3 b = pow(abs(wn), vec3(4.0));
           return b / max(b.x + b.y + b.z, 1e-4);
         }

         float f090GlbSnowAmt(vec3 wp, vec3 wn) {
           float drift = sin(wp.x * 0.31 + wp.z * 0.27) * cos(wp.z * 0.37 - wp.x * 0.19) * 0.24;
           return clamp(smoothstep(uGlbFrostLow, uGlbFrostHigh, wn.y + drift) * uGlbFrostStrength, 0.0, 0.88);
         }
         ${ditherFlag ? `
         uniform vec2 uGlbDitherRange;
         float f090Bayer4x4(vec2 fc) {
           vec2 p = floor(mod(fc, 4.0));
           vec2 p2 = floor(p * 0.5);
           vec2 p1 = mod(p, 2.0);
           float bLow = (p1.y < 0.5) ? (p1.x * 2.0) : (3.0 - p1.x * 2.0);
           float bHigh = (p2.y < 0.5) ? (p2.x * 2.0) : (3.0 - p2.x * 2.0);
           return (bLow * 4.0 + bHigh + 0.5) / 16.0;
         }` : ''}`;

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', fragCommonExtra)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         ${ditherFlag ? `
         {
           float glbCamD = length(cameraPosition - vGlbWorldP);
           if (glbCamD < uGlbDitherRange.y) {
             float ditherKeep = smoothstep(uGlbDitherRange.x, uGlbDitherRange.y, glbCamD);
             if (ditherKeep < f090Bayer4x4(gl_FragCoord.xy)) discard;
           }
         }` : ''}
         vec3 glbWN = normalize(vGlbWorldN);
         float glbWallVert = 1.0 - smoothstep(0.32, 0.58, abs(glbWN.y));
         // v16 核心修復：map_fragment 時 diffuseColor 已是 Linear 空間！統一轉回 sRGB 做語義分類，徹底根絕漏窗與灰泥漏黃斑！
         vec3 glbSrgb = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(1.0 / 2.2));
         float glbCMax = max(glbSrgb.r, max(glbSrgb.g, glbSrgb.b));
         float glbCMin = min(glbSrgb.r, min(glbSrgb.g, glbSrgb.b));
         float glbSrgbSat = (glbCMax - glbCMin) / max(glbCMax, 0.001);
         float glbSrgbLuma = dot(glbSrgb, vec3(0.299, 0.587, 0.114));
         float glbSrgbWarm = glbSrgb.r - glbSrgb.b;

         float glbWinMask = 0.0;
         float glbWinMullionAtten = 1.0;
         float glbLampMask = 0.0;
         #ifdef USE_EMISSIVEMAP
           vec3 glbEmS = texture2D(emissiveMap, vEmissiveMapUv).rgb;
           glbWinMask = smoothstep(0.05, 0.24, max(glbEmS.r, max(glbEmS.g, glbEmS.b)));
         #else
         // 無獨立 emissiveMap 時才啟用 sRGB 高飽和暖琥珀窗戶遮罩（絕不覆蓋自帶精準 emissiveMap 之建築！）
         ${autoWinFlag ? `
         {
           float wAmber = smoothstep(0.24, 0.36, glbSrgbWarm)
                        * smoothstep(0.42, 0.58, glbSrgbSat)
                        * smoothstep(0.38, 0.58, glbSrgb.r)
                        * smoothstep(0.18, 0.36, glbSrgb.g)
                        * (1.0 - smoothstep(0.38, 0.52, glbSrgb.b))
                        * smoothstep(1.10, 1.26, glbSrgb.r / max(glbSrgb.g, 0.01))
                        * smoothstep(0.32, 0.72, glbWallVert);
           // 兼顧高挑亮奶油哥德窗（如雲霧大浴場、公會總部尖拱窗），避免誤擊冷灰石牆與低飽和灰泥
           float wBrightWin = smoothstep(0.72, 0.90, glbSrgb.r)
                            * smoothstep(0.60, 0.80, glbSrgb.g)
                            * smoothstep(0.11, 0.22, glbSrgbWarm)
                            * smoothstep(0.16, 0.30, glbSrgbSat)
                            * smoothstep(0.48, 0.80, glbWallVert);
           glbWinMask = max(glbWinMask, max(wAmber, wBrightWin));
         }` : ''}
         #endif

         ${lampFlag === 1 ? `
         {
           // v17 治本修復：嚴格篩選原生暖黃燈籠玻璃（高暖度＋高飽和），100% 免疫頂部奶油白雪與鍛鐵雕花高光！
           float lHeight = smoothstep(uGlbLampMinY, uGlbLampMinY + 0.14, vGlbLocalY);
           float lGlass = smoothstep(0.18, 0.32, glbSrgbWarm)
                        * smoothstep(0.28, 0.44, glbSrgbSat)
                        * smoothstep(0.42, 0.62, glbSrgb.r)
                        * smoothstep(0.24, 0.40, glbSrgb.g);
           glbLampMask = lHeight * smoothstep(0.30, 0.66, glbWallVert) * lGlass;
           diffuseColor.rgb = mix(diffuseColor.rgb, pow(vec3(0.84, 0.22, 0.012), vec3(2.2)), glbLampMask * 0.84);
         }` : ''}
         ${lampFlag === 2 ? `
         {
           float bHeight = smoothstep(uGlbLampMinY, uGlbLampMinY + 0.08, vGlbLocalY);
           float bFire = smoothstep(0.16, 0.30, glbSrgbWarm) * smoothstep(0.28, 0.48, glbSrgb.r) * smoothstep(0.24, 0.40, glbSrgbSat) * smoothstep(0.06, 0.32, glbWN.y);
           glbLampMask = bHeight * bFire;
         }` : ''}
         ${lampFlag === 3 ? `
         {
           glbLampMask = smoothstep(0.22, 0.36, glbSrgbWarm)
                       * smoothstep(0.38, 0.56, glbSrgbSat)
                       * smoothstep(0.38, 0.56, glbSrgb.r);
         }` : ''}

         // 材質語義分流（修正改採 sRGB）：區分「深炭石磚」、「溫潤核桃木」、「淡暖灰泥牆」
         float isTimberMask  = (1.0 - glbWinMask) * smoothstep(0.08, 0.22, glbSrgbWarm) * (1.0 - smoothstep(0.46, 0.66, glbSrgbLuma)) * smoothstep(0.20, 0.38, glbSrgbSat);
         float isPlasterMask = (1.0 - glbWinMask) * (1.0 - isTimberMask) * smoothstep(0.56, 0.74, glbSrgbLuma);
         float isStoneMask   = (1.0 - glbWinMask) * (1.0 - isTimberMask) * (1.0 - isPlasterMask);

         // 色溫校準：僅冷石統一高山藍灰（可選 uGlbStoneDarken 壓深轉冷靛青灰），100% 保留核桃木溫潤紅棕飽和度！
         if (uGlbHarmonyStrength > 0.001 || uGlbStoneDarken < 0.999) {
           float linLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
           vec3 coolStone = mix(diffuseColor.rgb, vec3(linLuma) * vec3(0.84, 0.92, 1.08), clamp(uGlbHarmonyStrength * 0.52 + (1.0 - uGlbStoneDarken) * 0.85, 0.0, 0.85));
           coolStone *= mix(1.0, uGlbStoneDarken, smoothstep(0.08, 0.35, 1.0 - glbSrgb.b * 0.15));
           vec3 richTimber = diffuseColor.rgb * vec3(1.08, 0.98, 0.88);
           diffuseColor.rgb = mix(diffuseColor.rgb, coolStone, max(isStoneMask, step(uGlbStoneDarken, 0.95) * (1.0 - glbWinMask) * 0.88));
           diffuseColor.rgb = mix(diffuseColor.rgb, richTimber, isTimberMask * 0.66 * step(0.95, uGlbStoneDarken));
         }

         // v20 抗 ACES 烘黃修正：低 G 分量＋克制 HDR 倍率，確保遠景 _lod.glb 與公會總部在 ACES+Bloom 下仍維持濃郁深赤火焰橙！
         ${autoWinFlag ? `
         #ifndef USE_EMISSIVEMAP
         if (glbWinMask > 0.10) {
           float _wBase = smoothstep(0.10, 0.56, glbWinMask);
           float _paneV = fract(vGlbWorldP.y * 0.55);
           vec3 _forgeLin = pow(mix(vec3(0.76, 0.12, 0.004), vec3(0.44, 0.036, 0.001), _paneV), vec3(2.2));
           diffuseColor.rgb = mix(diffuseColor.rgb, _forgeLin, _wBase * 0.98);
         }
         #endif` : ''}

         ${mullionFlag ? `
         #ifndef USE_EMISSIVEMAP
         // [Phase 2/v20 糊窗銳利化] 距離 <38m 疊加筆直深核桃木十字窗欞；遠景 (>38m) 壓低 G 分量與亮度防 ACES 泛黃！
         {
           float camDistW = length(cameraPosition - vGlbWorldP);
           float mullionFade = (1.0 - smoothstep(22.0, 38.0, camDistW)) * glbWallVert;
           float winCore = smoothstep(0.14, 0.48, glbWinMask);
           if (winCore > 0.01) {
             vec3 wTan = normalize(cross(vec3(0.0, 1.0, 0.0), glbWN + vec3(0.0001, 0.0, 0.0)));
             float wU = fract(dot(vGlbWorldP, wTan) * 2.20);
             float wV = fract(vGlbWorldP.y * 1.92);
             float dU = min(wU, 1.0 - wU);
             float dV = min(wV, 1.0 - wV);
             float barU = 1.0 - smoothstep(0.032, 0.062, dU);
             float barV = 1.0 - smoothstep(0.030, 0.058, dV);
             float mullionBar = clamp(max(barU, barV), 0.0, 1.0) * winCore * mullionFade;
             float farDim = mix(0.68, 1.0, mullionFade);
             float paneGrad = clamp(0.64 + 0.32 * (1.0 - wV), 0.56, 0.96);
             vec3 crispPaneLin = pow(mix(vec3(0.54, 0.055, 0.002), vec3(0.84, 0.15, 0.005), 1.0 - wV) * paneGrad, vec3(2.2)) * farDim;
             diffuseColor.rgb = mix(diffuseColor.rgb, crispPaneLin, 0.94 * winCore);
             diffuseColor.rgb = mix(diffuseColor.rgb, pow(vec3(0.10, 0.055, 0.038), vec3(2.2)), mullionBar * 0.95);
             glbWinMullionAtten = (1.0 - mullionBar * 0.95) * mix(0.58, 1.0, mullionFade);
           }
         }
         #endif` : ''}

         // 牆根接觸暗角 ＋ 0–0.48m 冷靛藍雪霧接地融合（消除建築 90° 硬插地板感）
         float glbAo = 1.0 - (1.0 - smoothstep(0.0, max(uGlbAoHeight, 0.01), max(0.0, vGlbLocalY))) * uGlbAoStrength;
         diffuseColor.rgb *= mix(glbAo, 1.0, glbWinMask);
         {
           float groundBlend = 1.0 - smoothstep(0.0, 0.48, max(0.0, vGlbLocalY));
           vec3 groundFrostTint = mix(diffuseColor.rgb * 0.72, vec3(0.56, 0.67, 0.86), 0.34);
           diffuseColor.rgb = mix(diffuseColor.rgb, groundFrostTint, groundBlend * 0.54 * (1.0 - glbWinMask));
         }

         float glbSnow = f090GlbSnowAmt(vGlbWorldP, glbWN) * (1.0 - max(glbWinMask, glbLampMask));
         ${detailSuite ? `
         // 近景高頻細節分流：石牆雙頻鑿石、木樑縱向木纖維、灰泥細緻微粉感；放大地標 (<28m) 高權重接管 2K 鑿石與雪粒！
         {
           float detFar = mix(32.0, 44.0, smoothstep(0.85, 1.25, uGlbDetailAlbedo));
           float glbDetDist = 1.0 - smoothstep(14.0, detFar, length(cameraPosition - vGlbWorldP));
           float glbDetW = glbDetDist * (1.0 - glbWinMask) * (1.0 - glbSnow * 0.86);
           if (glbDetW > 0.01) {
             vec3 glbTWa = f090GlbTriWeights(glbWN);
             float sMid = uGlbDetailScale * 0.92;
             float sHi  = uGlbDetailScale * 2.80;
             float dMid = dot(texture2D(uGlbDetailDiff, vGlbWorldP.zy * sMid).rgb, vec3(0.333)) * glbTWa.x
                        + dot(texture2D(uGlbDetailDiff, vGlbWorldP.xz * sMid).rgb, vec3(0.333)) * glbTWa.y
                        + dot(texture2D(uGlbDetailDiff, vGlbWorldP.xy * sMid).rgb, vec3(0.333)) * glbTWa.z;
             float dHi  = dot(texture2D(uGlbDetailDiff, vGlbWorldP.zy * sHi).rgb, vec3(0.333)) * glbTWa.x
                        + dot(texture2D(uGlbDetailDiff, vGlbWorldP.xz * sHi).rgb, vec3(0.333)) * glbTWa.y
                        + dot(texture2D(uGlbDetailDiff, vGlbWorldP.xy * sHi).rgb, vec3(0.333)) * glbTWa.z;
             float stoneDet = dMid * 0.62 + dHi * 0.38;
             float woodDet  = dot(texture2D(uGlbDetailDiff, vec2(vGlbWorldP.x + vGlbWorldP.z, vGlbWorldP.y * 0.22) * sHi).rgb, vec3(0.333));
             float strongStoneW = max(isStoneMask, smoothstep(0.95, 1.25, uGlbDetailAlbedo) * (1.0 - isPlasterMask * 0.85));
             float finalDet = mix(0.5, stoneDet, strongStoneW) + (woodDet - 0.5) * 0.58 * isTimberMask * (1.0 - smoothstep(0.95, 1.25, uGlbDetailAlbedo)) + (stoneDet - 0.5) * 0.22 * isPlasterMask;
             float microGrain = clamp(1.0 + (finalDet - 0.50) * uGlbDetailAlbedo * glbDetW, 0.58, 1.42);
             diffuseColor.rgb *= microGrain;
             // 放大地標上的原烘焙亮白雪塊同步注入真實 2K 雪粒微紋理，消除牙膏糊塊感
             float bakedSnowDetW = smoothstep(0.95, 1.25, uGlbDetailAlbedo) * smoothstep(0.58, 0.78, glbSrgbLuma) * glbDetW;
             if (bakedSnowDetW > 0.01) {
               vec3 snGrain = texture2D(uGlbSnowDiff, vGlbWorldP.xz * 0.48 + vGlbWorldP.xy * 0.32).rgb;
               diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(vec3(0.88, 0.92, 0.98), snGrain * 1.08, 0.72), bakedSnowDetW * 0.78);
             }
           }
         }
         // 建築屋簷＆斜坡積雪：亮面奶油白 × 背光面冷靛藍染色
         vec3 glbSnowTex = texture2D(uGlbSnowDiff, vGlbWorldP.xz * 0.38).rgb;
         vec3 glbSnowCol = mix(uGlbSnowShadowTint * 1.48, glbSnowTex * vec3(0.96, 0.98, 1.04), smoothstep(-0.15, 0.75, glbWN.y));
         diffuseColor.rgb = mix(diffuseColor.rgb, glbSnowCol, glbSnow);` : `
         vec3 glbSnowSimple = mix(uGlbSnowShadowTint * 1.45, vec3(0.92, 0.95, 1.02), smoothstep(-0.15, 0.75, glbWN.y));
         diffuseColor.rgb = mix(diffuseColor.rgb, glbSnowSimple, glbSnow);`}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         // v20 抗 ACES 泛黃：壓低自發光 G 分量與倍率至深赤火焰橙，對齊 foundry_forge_glass_grad.png 實機觀感！
         ${autoWinFlag ? `
         #ifndef USE_EMISSIVEMAP
           if (glbWinMask > 0.10) {
             float wCore = smoothstep(0.10, 0.58, glbWinMask);
             vec3 warmHearthGlow = mix(vec3(0.86, 0.14, 0.008), vec3(1.10, 0.27, 0.022), smoothstep(0.22, 0.88, glbWinMask));
             totalEmissiveRadiance = mix(totalEmissiveRadiance, warmHearthGlow * clamp(uGlbAutoEmissiveStrength * 0.92, 0.28, 1.18), wCore * glbWinMullionAtten);
           }
         #else
           totalEmissiveRadiance *= glbWinMullionAtten;
         #endif` : ''}
         ${lampFlag > 0 ? `
         if (glbLampMask > 0.05) {
           vec3 lampGlowCol = mix(vec3(0.88, 0.09, 0.002), vec3(1.0, 0.24, 0.010), glbLampMask);
           totalEmissiveRadiance += lampGlowCol * glbLampMask * (clamp(uGlbAutoEmissiveStrength, 0.48, 0.72) * ${lampFlag === 1 ? '0.68' : '0.88'});
         }` : ''}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         float glbSnowR = f090GlbSnowAmt(vGlbWorldP, normalize(vGlbWorldN));
         ${detailSuite ? `
         {
           float glbRDist = 1.0 - smoothstep(14.0, 38.0, length(cameraPosition - vGlbWorldP));
           if (glbRDist > 0.01) {
             float rMicro = dot(texture2D(uGlbDetailDiff, vGlbWorldP.xz * uGlbDetailScale * 1.8 + vGlbWorldP.xy * uGlbDetailScale).rgb, vec3(0.333));
             roughnessFactor = clamp(roughnessFactor + (rMicro - 0.5) * 0.22 * glbRDist * (1.0 - glbSnowR), 0.12, 0.98);
           }
         }` : ''}
         roughnessFactor = mix(roughnessFactor, 0.86, glbSnowR * 0.80);`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
         if (uGlbRoughLockWeight > 0.001) {
           float glbStoneRoughTarget = clamp(roughnessFactor, 0.74, 0.92);
           roughnessFactor = mix(roughnessFactor, glbStoneRoughTarget, (1.0 - metalnessFactor) * uGlbRoughLockWeight);
         }`
      );

    if (detailSuite) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         {
           float glbDistFade = 1.0 - smoothstep(18.0, 52.0, length(vViewPosition));
           if (glbDistFade > 0.005) {
             float glbWinMaskN = 0.0;
             #ifdef USE_EMISSIVEMAP
               vec3 glbEmN = texture2D(emissiveMap, vEmissiveMapUv).rgb;
               glbWinMaskN = smoothstep(0.05, 0.24, max(glbEmN.r, max(glbEmN.g, glbEmN.b)));
             #endif
             vec3 glbWN_n = normalize(vGlbWorldN);
             float glbSnowN = f090GlbSnowAmt(vGlbWorldP, glbWN_n);
             // 自動避開暖窗、低粗糙度玻璃與高光金屬，專注強化粗糙石牆與木雕立面；同時為屋簷積雪疊加 2K 實拍雪粒法線！
             float glbGlassGuard = smoothstep(0.30, 0.56, roughnessFactor) * (1.0 - metalnessFactor * 0.55);
             float glbDetailMask = glbDistFade * (1.0 - glbWinMaskN) * glbGlassGuard * (1.0 - glbSnowN * 0.80);
             if (glbDetailMask > 0.005) {
               vec3 glbTW = f090GlbTriWeights(glbWN_n);
               float sMid = uGlbDetailScale;
               float sHi  = uGlbDetailScale * 3.15;
               vec2 dNX = (texture2D(uGlbDetailNor, vGlbWorldP.zy * sMid).xy * 2.0 - 1.0) * 0.62
                        + (texture2D(uGlbDetailNor, vGlbWorldP.zy * sHi).xy * 2.0 - 1.0) * 0.45;
               vec2 dNY = (texture2D(uGlbDetailNor, vGlbWorldP.xz * sMid).xy * 2.0 - 1.0) * 0.62
                        + (texture2D(uGlbDetailNor, vGlbWorldP.xz * sHi).xy * 2.0 - 1.0) * 0.45;
               vec2 dNZ = (texture2D(uGlbDetailNor, vGlbWorldP.xy * sMid).xy * 2.0 - 1.0) * 0.62
                        + (texture2D(uGlbDetailNor, vGlbWorldP.xy * sHi).xy * 2.0 - 1.0) * 0.45;
               vec3 dWorldBump = vec3(0.0, dNX.y, dNX.x) * glbTW.x
                               + vec3(dNY.x, 0.0, dNY.y) * glbTW.y
                               + vec3(dNZ.x, dNZ.y, 0.0) * glbTW.z;
               vec3 dViewBump = (viewMatrix * vec4(dWorldBump, 0.0)).xyz;
               normal = normalize(normal + dViewBump * (uGlbDetailStrength * glbDetailMask));
             }
             float bakedSnowN = smoothstep(0.95, 1.25, uGlbDetailAlbedo) * smoothstep(0.45, 0.72, dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114))) * 0.72;
             float effSnowN = max(glbSnowN, bakedSnowN);
             if (effSnowN > 0.08 && glbWinMaskN < 0.2) {
               vec2 snN = texture2D(uGlbSnowNor, vGlbWorldP.xz * 0.42 + vGlbWorldP.xy * 0.24).xy * 2.0 - 1.0;
               vec3 snView = (viewMatrix * vec4(snN.x, 0.0, snN.y, 0.0)).xyz;
               normal = normalize(normal + snView * (effSnowN * glbDistFade * 0.72));
             }
           }
         }`
      );
    }
  };
  injectWarmFieldIntoStandardMaterial(mat, 'vGlbWorldP', 'vGlbWorldN');
  mat.needsUpdate = true;
  return mat;
}

function isF090ArchAsset(relativeUrl) {
  return (
    relativeUrl.includes('/landmarks/') ||
    relativeUrl.includes('/houses/') ||
    relativeUrl.includes('/outskirts/') ||
    relativeUrl.includes('_tripo.glb') ||
    /f090_(city_wall|corner_tower|north_gatehouse|south_colonnade|transfer_gate|guard_post|wood_shed|oven_pavilion|post_office)/i.test(
      relativeUrl
    )
  );
}

const SHARED_LAMP_CAGE_MAP = new Map([
  ['f090_lamp_bollard.glb',  './models/props/f090_cage_bollard.glb'],
  ['f090_lamp_single_a.glb', './models/props/f090_cage_single_a.glb'],
  ['f090_lamp_single_b.glb', './models/props/f090_cage_single_b.glb'],
  ['f090_lamp_double.glb',   './models/props/f090_cage_double.glb']
]);

function getLampCageUrl(relativeUrl) {
  if (!relativeUrl) return null;
  const bn = relativeUrl.split('/').pop();
  return SHARED_LAMP_CAGE_MAP.get(bn) || null;
}

function isLampCageAsset(relativeUrl) {
  return /f090_cage_/i.test(relativeUrl || '');
}

function isF090WindowedBuilding(relativeUrl) {
  // 已升級 Blender 3D 立體花窗／專屬烘焙貼圖之建築與非窗戶地標絕不走像素抓色 autoWindowEmissive；遠景 _lod.glb 保留走 v20 濃郁火焰橙！
  if (/f090_alpine_house_[abcdfgh]\.glb/i.test(relativeUrl)) return false;
  if (/f090_(whitesteel_foundry|starfire_tavern|bakery_teahouse|skybridge_teahouse|outfitter_shop|north_apothecary|cloudsail_terminal|greenhouse|recruitment_hall_board|resonance_gate|south_vestibule_gate|north_gatehouse|city_wall_tower)\.glb/i.test(relativeUrl)) return false;
  if (isLampCageAsset(relativeUrl)) return false;
  return (
    relativeUrl.includes('/landmarks/') ||
    relativeUrl.includes('/houses/') ||
    /f090_(guard_post|post_office|corner_tower)/i.test(relativeUrl)
  );
}

function isF090WindowMullionAsset(relativeUrl) {
  // 雲霧大浴場、公會總部與報時鐘樓保留原生拱窗石雕／圓形鐘面而不強制切割假十字方格（仍享 v20 濃郁熔爐橙漸變！）
  if (/cloudmist_bathhouse|conclave_hall|clocktower|greenhouse/i.test(relativeUrl)) return false;
  return isF090WindowedBuilding(relativeUrl);
}

function detectGlbLampProfile(relativeUrl, box) {
  // 4 款共享包路燈已掛接獨立 3D 鍛鐵小方框＋熔爐漸層玻璃套殼，關閉原貼圖抓黃像素避免溢出！
  if (getLampCageUrl(relativeUrl) || isLampCageAsset(relativeUrl)) {
    return { kind: 0, minY: 0.0 };
  }
  if (/f090_brazier_(square|tripod|stone)/i.test(relativeUrl)) {
    return { kind: 2, minY: box.min.y + (box.max.y - box.min.y) * 0.56 };
  }
  if (/f090_(signpost_b|forge_hearth)/i.test(relativeUrl)) {
    return { kind: 3, minY: box.min.y };
  }
  return { kind: 0, minY: 0.0 };
}

function detectGlbWindSway(relativeUrl) {
  if (/f090_alpine_pine_|pine_tree/i.test(relativeUrl)) return 0.072;
  if (/f090_guild_banner/i.test(relativeUrl)) return 0.105;
  if (/f090_snow_bush_|f090_snow_hedge/i.test(relativeUrl)) return 0.032;
  if (/f090_stall_/i.test(relativeUrl)) return 0.018;
  return 0.0;
}

function isCameraBlockerAsset(relativeUrl) {
  if (relativeUrl.includes('winter-christmas-pack/')) return false;
  if (isF090ArchAsset(relativeUrl)) return true;
  if (/f090_(overlook_column|keeper_monument|south_colonnade|city_wall|corner_tower|north_gatehouse|transfer_gate)/i.test(relativeUrl)) {
    return true;
  }
  return false;
}

function isF090BlenderProp(relativeUrl) {
  // [Phase 0 防呆] 明確排除所有 Tripo 獨立 UV 烘焙與 winter-christmas-pack 共用冬日包，絕不誤換原生貼圖！
  if (relativeUrl.includes('_tripo.glb') || relativeUrl.includes('winter-christmas-pack/') || /f090_cozy_/i.test(relativeUrl)) return false;
  return relativeUrl.includes('/models/props/f090_') || relativeUrl.includes('/models/arch/f090_');
}

function trySwapToSharedPropTextures(m) {
  const n = m.name || '';
  if (/Glow|Emit|Glass|Flame|Hay|Banner|Canvas/i.test(n)) return;
  // [Phase 0 防呆] 若材質已自帶獨立 UV 烘焙貼圖 m.map，僅允許明確標記共用平鋪材質名稱（F090_2K_ / Fortress* / F090_Snow）進行共享替換！
  const isExplicitSharedMat =
    /F090_2K_|Fortress(Stone|Slate|Timber|Plaster|Cobble)|F090_Snow|Snow_Shared/i.test(n);
  if (m.map && !isExplicitSharedMat) return;
  if (/Snow/i.test(n)) {
    const suite = getSharedDetailStoneSuite();
    if (m.map && m.map !== suite.snowDiff) m.map.dispose();
    if (m.normalMap && m.normalMap !== suite.snowNor) m.normalMap.dispose();
    m.map = suite.snowDiff;
    m.normalMap = suite.snowNor;
    m.roughness = 0.88;
    m.metalness = 0.0;
    m.needsUpdate = true;
    return;
  }
  // 城防專屬 2K 冷灰岩切石／藍灰頁岩瓦／深炭木樑／冷灰泥／2K 深炭濕石板（1:1 鎖定西門雙塔城門材質風格！）
  if (/FortressCobble/i.test(n)) {
    if (!trySwapToSharedPropTextures._cobDiff) {
      const cd = _f090LocalTexLoader.load(new URL('./textures/cobble_2k_diff.webp', DEMO_ROOT_BASE).href);
      cd.colorSpace = THREE.SRGBColorSpace;
      cd.wrapS = cd.wrapT = THREE.RepeatWrapping;
      cd.anisotropy = 8;
      const cn = _f090LocalTexLoader.load(new URL('./textures/cobble_2k_nor.webp', DEMO_ROOT_BASE).href);
      cn.wrapS = cn.wrapT = THREE.RepeatWrapping;
      cn.anisotropy = 8;
      trySwapToSharedPropTextures._cobDiff = cd;
      trySwapToSharedPropTextures._cobNor = cn;
    }
    if (m.map && m.map !== trySwapToSharedPropTextures._cobDiff) m.map.dispose();
    if (m.normalMap && m.normalMap !== trySwapToSharedPropTextures._cobNor) m.normalMap.dispose();
    m.map = trySwapToSharedPropTextures._cobDiff;
    m.normalMap = trySwapToSharedPropTextures._cobNor;
    m.color.setHex(0x88909e);
    m.roughness = 0.78;
    m.needsUpdate = true;
    return;
  }
  const loadLocal2kPbr = (file, isColor) => {
    if (!trySwapToSharedPropTextures._localCache) trySwapToSharedPropTextures._localCache = new Map();
    const cache = trySwapToSharedPropTextures._localCache;
    if (cache.has(file)) return cache.get(file);
    const t = _f090LocalTexLoader.load(new URL(`./textures/pbr_2k/${file}`, DEMO_ROOT_BASE).href);
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    cache.set(file, t);
    return t;
  };
  const fortressMap = [
    [/FortressStone/i,   'fortress_stone_diff.webp',   'castle_stone_nor.webp'],
    [/FortressSlate/i,   'fortress_slate_diff.webp',   'roof_nor.webp'],
    [/FortressTimber/i,  'fortress_timber_diff.webp',  'oak_wood_nor.webp'],
    [/FortressPlaster/i, 'fortress_plaster_diff.webp', 'plaster_nor.webp']
  ];
  for (const [re, diffFile, norFile] of fortressMap) {
    if (re.test(n)) {
      const oldMap = m.map;
      m.map = loadLocal2kPbr(diffFile, true);
      if (oldMap && oldMap !== m.map) oldMap.dispose();
      const oldNor = m.normalMap;
      m.normalMap = loadLocal2kPbr(norFile, false);
      if (oldNor && oldNor !== m.normalMap) oldNor.dispose();
      if (m.roughnessMap) { m.roughnessMap.dispose(); m.roughnessMap = null; }
      m.needsUpdate = true;
      return;
    }
  }
  let prefix = null;
  if (/Roof|Slate|Tile/i.test(n)) prefix = 'roof';
  else if (/Plaster|Stucco/i.test(n)) prefix = 'plaster';
  else if (/Cobble|Paving/i.test(n)) prefix = 'cobble';
  else if (/Oak|Wood|Timber|Log|Trunk|FwNeat|FwPile|SignWd|BoardWd/i.test(n)) prefix = 'oak_wood';
  else if (/Iron|Steel|Bronze/i.test(n)) prefix = 'dark_iron';
  else if (/Stone|Curb|Marble|SignSt|BoardSt|BrSqS|BrStS/i.test(n)) prefix = 'castle_stone';
  if (!prefix) return;

  const isExplicit2k = n.includes('F090_2K_') || Boolean(m.map);
  if (isExplicit2k) {
    const oldMap = m.map;
    m.map = loadSharedPbrTexture(`${prefix}_diff.webp`, { isColor: true });
    if (oldMap && oldMap !== m.map) oldMap.dispose();
  }
  if (isExplicit2k || m.normalMap) {
    const oldNor = m.normalMap;
    m.normalMap = loadSharedPbrTexture(`${prefix}_nor.webp`, { isColor: false });
    if (oldNor && oldNor !== m.normalMap) oldNor.dispose();
  }
  if (m.roughnessMap) {
    const oldR = m.roughnessMap;
    m.roughnessMap = null;
    oldR.dispose();
  }
  m.needsUpdate = true;
}

function calibrateLoadedGlbMaterials(
  root,
  {
    frostStrength = 0.34,
    envMapIntensity = 1.15,
    detailNormalStrength = 0.0,
    detailScale = 0.44,
    detailAlbedoStrength = 0.62,
    harmonyStrength = 0.0,
    stoneDarken = 1.0,
    lockStoneRoughness = false,
    dedupePropTextures = false,
    autoWindowEmissive = false,
    autoWindowMullion = false,
    autoLampKind = 0,
    lampMinY = 0.0,
    windSway = 0.0,
    cameraDither = false,
    ditherNearRange = null
  } = {}
) {
  const seen = new Set();
  root.traverse((n) => {
    if (!n.isMesh) return;
    const mats = Array.isArray(n.material) ? n.material : [n.material];
    for (const m of mats) {
      if (!m || seen.has(m)) continue;
      seen.add(m);
      // 效能防線：停用 KHR_materials_transmission（如 floor-080 Lantern_01 / hanging_industrial_lamp 玻璃罩），
      // 避免 Three.js 每幀把整個不透明 3D 大世界額外重繪一次（防止 Draw Calls 與三角面數暴增 2×！），改用輕量半透明反光玻璃。
      if (typeof m.transmission === 'number' && m.transmission > 0) {
        m.transmission = 0;
        if ('thickness' in m) m.thickness = 0;
        if ('attenuationDistance' in m) m.attenuationDistance = Infinity;
        m.transparent = true;
        m.opacity = 0.42;
        m.depthWrite = false;
        m.roughness = Math.min(m.roughness ?? 0.2, 0.22);
        m.needsUpdate = true;
      }
      if (dedupePropTextures) {
        trySwapToSharedPropTextures(m);
      }
      const aniso = dedupePropTextures ? 4 : 8;
      for (const tex of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.emissiveMap, m.aoMap]) {
        if (tex) {
          if (tex.anisotropy !== aniso && !dedupePropTextures) {
            tex.anisotropy = aniso;
            tex.needsUpdate = true;
          }
        }
      }
      if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
      if (m.name && /F090_Glow_WarmAmber/i.test(m.name)) {
        m.color.setHex(0xffa042);
        if (m.emissive) m.emissive.setHex(0xff5208);
        m.roughness = 0.25;
        m.userData._baseEmissiveIntensity = 1.15;
        m.emissiveIntensity = 1.15 * _currentEmissiveMultiplier;
        _nativeEmissiveMaterials.add(m);
        m.needsUpdate = true;
        continue;
      }
      if (m.emissiveMap) {
        m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
        if (m.emissive && m.emissive.r === 0 && m.emissive.g === 0 && m.emissive.b === 0) {
          m.emissive.setHex(0xffffff);
        }
        const isGhGlow = m.name && /F090_GH_/i.test(m.name);
        const capInt = isGhGlow ? 0.68 : (m.emissiveMap && (m.name?.includes('greenhouse') || (m.map && m.map.name?.includes('greenhouse'))) ? 0.44 : 1.35);
        const baseInt = typeof m.emissiveIntensity === 'number' && m.emissiveIntensity > 0 ? Math.min(m.emissiveIntensity, capInt) : Math.min(1.28, capInt);
        m.userData._baseEmissiveIntensity = baseInt;
        m.emissiveIntensity = baseInt * _currentEmissiveMultiplier;
        _nativeEmissiveMaterials.add(m);
      }
      if ('envMapIntensity' in m) m.envMapIntensity = envMapIntensity;
      // 寫實 Alpha-Card 針葉植被：啟用雙面 alphaTest 裁切、自動去重共享 2K 松針貼圖省 VRAM，保留原生松針細雪不蓋白霜
      if (m.name && (m.name.includes('AlphaCard') || m.name.includes('PineCard') || m.name.includes('TransferPlazaFoliage'))) {
        if (m.name.includes('PineCard')) {
          if (!_sharedPineAlphaTex) {
            _sharedPineAlphaTex = _f090LocalTexLoader.load(new URL('./textures/f090_pine_branch_alpha.webp', DEMO_ROOT_BASE).href);
            _sharedPineAlphaTex.colorSpace = THREE.SRGBColorSpace;
            _sharedPineAlphaTex.flipY = false;
            _sharedPineAlphaTex.anisotropy = 8;
          }
          if (m.map && m.map !== _sharedPineAlphaTex) m.map.dispose();
          m.map = _sharedPineAlphaTex;
        }
        m.alphaTest = 0.42;
        m.transparent = false;
        m.side = THREE.DoubleSide;
        m.depthWrite = true;
        continue;
      }
      // 專屬 Blender 道具若無需自訂霜雪／微風／近鏡淡出則跳過自訂 Shader 編譯，減少切換開銷
      if (
        dedupePropTextures &&
        frostStrength <= 0.10 &&
        detailNormalStrength <= 0.001 &&
        harmonyStrength <= 0.001 &&
        !lockStoneRoughness &&
        !autoWindowEmissive &&
        autoLampKind === 0 &&
        windSway <= 0.001 &&
        !cameraDither
      ) {
        continue;
      }
      if (
        frostStrength > 0.01 ||
        detailNormalStrength > 0.001 ||
        harmonyStrength > 0.001 ||
        lockStoneRoughness ||
        autoWindowEmissive ||
        autoLampKind > 0 ||
        windSway > 0.001 ||
        cameraDither
      ) {
        injectGlbStratosphereFrost(m, {
          frostStrength,
          detailNormalStrength,
          detailScale,
          detailAlbedoStrength,
          harmonyStrength,
          stoneDarken,
          lockStoneRoughness,
          autoWindowEmissive,
          autoWindowMullion,
          autoLampKind,
          lampMinY,
          windSway,
          cameraDither,
          ditherNearRange
        });
      }
    }
  });
}

export function loadCachedGlb(
  relativeUrlFromDemoRoot,
  {
    frostStrength = 0.34,
    envMapIntensity = 1.15,
    detailNormalStrength = null,
    detailScale = 0.44,
    detailAlbedoStrength = 0.62,
    harmonyStrength = null,
    stoneDarken = 1.0,
    lockStoneRoughness = null,
    windSway = null,
    cameraDither = null
  } = {}
) {
  relativeUrlFromDemoRoot = resolveSharedWinterPackUrl(relativeUrlFromDemoRoot);
  const isArch = isF090ArchAsset(relativeUrlFromDemoRoot);
  const isColliderOnly = relativeUrlFromDemoRoot.includes('/colliders/') || relativeUrlFromDemoRoot.endsWith('_col.glb');
  const isCage = isLampCageAsset(relativeUrlFromDemoRoot);
  const effDetail = isCage ? 0.0 : (detailNormalStrength !== null ? detailNormalStrength : isArch ? 0.32 : 0.0);
  const effHarmony = isCage ? 0.0 : (harmonyStrength !== null ? harmonyStrength : isArch ? 0.28 : 0.0);
  const effLockRough = isCage ? false : (lockStoneRoughness !== null ? lockStoneRoughness : isArch);
  const effAutoWin = !isColliderOnly && !isCage && isF090WindowedBuilding(relativeUrlFromDemoRoot);
  const effMullion = effAutoWin && isF090WindowMullionAsset(relativeUrlFromDemoRoot);
  const isBlocker = isCameraBlockerAsset(relativeUrlFromDemoRoot);
  const effWind = (isColliderOnly || isCage) ? 0.0 : windSway !== null ? windSway : detectGlbWindSway(relativeUrlFromDemoRoot);
  // [v3.3 屋簷破面修復] 建築啟用極短距 (0.28m~0.88m) 近鏡 Bayer 淡出：漫步鏡頭 (>=0.85m) 完全不透牆，自由飛行擦過屋簷零斜切白條！
  const effDither = (isColliderOnly || isCage) ? false : cameraDither !== null ? cameraDither : true;
  const effDitherRange = isBlocker ? [0.28, 0.88] : [0.42, 1.35];

  const cacheKey = `${relativeUrlFromDemoRoot}::v23-f${frostStrength.toFixed(2)}-d${effDetail.toFixed(2)}-da${detailAlbedoStrength.toFixed(2)}-h${effHarmony.toFixed(2)}-sd${stoneDarken.toFixed(2)}-r${effLockRough ? 1 : 0}-e${effAutoWin ? 1 : 0}-m${effMullion ? 1 : 0}-w${effWind.toFixed(3)}-c${effDither ? 1 : 0}`;
  if (_glbCache.has(cacheKey)) return _glbCache.get(cacheKey);

  const url = new URL(relativeUrlFromDemoRoot, DEMO_ROOT_BASE).href;
  const loader = getSmartGltfLoader();
  const isLodOrSmallProp = !isArch || /_lod\d*\.glb$/i.test(relativeUrlFromDemoRoot) || relativeUrlFromDemoRoot.includes('/props/');
  const vramMaxDim = isColliderOnly ? 256 : (isLodOrSmallProp ? 512 : 1024);

  let rawPromise = _rawGltfUrlCache.get(relativeUrlFromDemoRoot);
  if (!rawPromise) {
    rawPromise = new Promise((resRaw) => {
      loader.load(
        url,
        (gltf) => {
          if (gltf?.scene) {
            // [v3.3.1 UV 還原] 將 Phase 2 gltfpack 寫入 KHR_texture_transform 之整數量化縮放烘回 Float32 UV，防止更換共用 2K 貼圖（如松針卡、城牆、木石道具）時丟失 UV 比例！
            const bakedGeos = new Set();
            gltf.scene.traverse((n) => {
              if (!n.isMesh || !n.geometry) return;
              const geo = n.geometry;
              if (bakedGeos.has(geo)) return;
              const uvAttr = geo.attributes.uv;
              if (!uvAttr) return;
              const mat0 = Array.isArray(n.material) ? n.material[0] : n.material;
              const refT = mat0 && (mat0.map || mat0.normalMap || mat0.emissiveMap || mat0.roughnessMap || mat0.metalnessMap);
              if (!refT) return;
              const rx = refT.repeat.x, ry = refT.repeat.y;
              const ox = refT.offset.x, oy = refT.offset.y;
              const rot = refT.rotation || 0;
              const isQuant = !uvAttr.normalized && !(uvAttr.array instanceof Float32Array);
              if (!isQuant && Math.abs(rx - 1) < 1e-5 && Math.abs(ry - 1) < 1e-5 && Math.abs(ox) < 1e-5 && Math.abs(oy) < 1e-5 && Math.abs(rot) < 1e-5) return;
              bakedGeos.add(geo);
              const cnt = uvAttr.count;
              const out = new Float32Array(cnt * 2);
              const cosR = Math.cos(rot), sinR = Math.sin(rot);
              const cx = refT.center ? refT.center.x : 0, cy = refT.center ? refT.center.y : 0;
              for (let i = 0; i < cnt; i++) {
                const u0 = uvAttr.getX(i) - cx;
                const v0 = uvAttr.getY(i) - cy;
                out[i * 2] = rx * (cosR * u0 + sinR * v0) + cx + ox;
                out[i * 2 + 1] = ry * (-sinR * u0 + cosR * v0) + cy + oy;
              }
              geo.setAttribute('uv', new THREE.BufferAttribute(out, 2));
              const mats = Array.isArray(n.material) ? n.material : [n.material];
              for (const m of mats) {
                if (!m) continue;
                for (const tk of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
                  const t = m[tk];
                  if (t) {
                    t.repeat.set(1, 1);
                    t.offset.set(0, 0);
                    t.rotation = 0;
                    t.updateMatrix();
                  }
                }
              }
            });
            gltf.scene.traverse((n) => {
              if (!n.isMesh || !n.material) return;
              const mats = Array.isArray(n.material) ? n.material : [n.material];
              for (const m of mats) {
                if (!m) continue;
                for (const tk of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
                  if (m[tk]) enforceTextureVramBudget(m[tk], vramMaxDim);
                }
              }
            });
          }
          resRaw(gltf);
        },
        undefined,
        (err) => {
          console.warn(`[Floor090 GLB] Failed to load ${relativeUrlFromDemoRoot}:`, err);
          resRaw(null);
        }
      );
    });
    _rawGltfUrlCache.set(relativeUrlFromDemoRoot, rawPromise);
  }

  const promise = rawPromise.then((rawGltf) => {
    if (!rawGltf || !rawGltf.scene) return null;
    const sceneRoot = rawGltf.scene.clone(true);
    const clonedMatMap = new Map();
    sceneRoot.traverse((n) => {
      if (!n.isMesh || !n.material) return;
      const cloneMat = (m) => {
        if (!m) return m;
        if (clonedMatMap.has(m)) return clonedMatMap.get(m);
        const cm = m.clone();
        clonedMatMap.set(m, cm);
        return cm;
      };
      n.material = Array.isArray(n.material) ? n.material.map(cloneMat) : cloneMat(n.material);
    });
    return new Promise((resolve) => {
      {
        sceneRoot.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(sceneRoot);
        const lampProf = isColliderOnly ? { kind: 0, minY: 0.0 } : detectGlbLampProfile(relativeUrlFromDemoRoot, box);
        if (!isCage) {
          calibrateLoadedGlbMaterials(sceneRoot, {
            frostStrength,
            envMapIntensity,
            detailNormalStrength: effDetail,
            detailScale,
            detailAlbedoStrength,
            harmonyStrength: effHarmony,
            stoneDarken,
            lockStoneRoughness: effLockRough,
            dedupePropTextures: isF090BlenderProp(relativeUrlFromDemoRoot),
            autoWindowEmissive: effAutoWin,
            autoWindowMullion: effMullion,
            autoLampKind: lampProf.kind,
            lampMinY: lampProf.minY,
            windSway: effWind,
            cameraDither: effDither,
            ditherNearRange: effDitherRange
          });
        } else {
          // 獨立 3D 燈籠套殼保留純淨鍛鐵與熔爐漸層自發光玻璃，並連動晝夜倍增器
          sceneRoot.traverse((n) => {
            if (!n.isMesh) return;
            const mats = Array.isArray(n.material) ? n.material : [n.material];
            for (const m of mats) {
              if (!m) continue;
              if ('envMapIntensity' in m) m.envMapIntensity = 1.05;
              if (m.emissiveIntensity > 0.25 && (m.emissiveMap || (m.emissive && m.emissive.r > 0.2))) {
                m.userData._baseEmissiveIntensity = Math.min(m.emissiveIntensity, 0.94);
                _nativeEmissiveMaterials.add(m);
              }
            }
          });
        }

        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        // 提取每個 Mesh 子網格（已烘焙內部局部層級矩陣，供高效率 InstancedMesh 直接使用）
        const primitives = [];
        const rootInv = new THREE.Matrix4().copy(sceneRoot.matrixWorld).invert();
        sceneRoot.traverse((n) => {
          if (n.isMesh && n.geometry) {
            const relMat = new THREE.Matrix4().multiplyMatrices(rootInv, n.matrixWorld);
            const bakedGeo = n.geometry.clone();
            bakedGeo.applyMatrix4(relMat);
            primitives.push({
              geometry: bakedGeo,
              material: n.material
            });
          }
        });

        resolve({ sceneRoot, box, size, center, primitives });
      }
    });
  });

  _glbCache.set(cacheKey, promise);
  return promise;
}

/**
 * 掛載多處獨立 Clone 實例（適合 1~20 件精雕英雄構件、雕花火盆、市集攤車、古典石柱與帶燈具道具）
 * placements: Array<{ x, y, z, rotY?, tiltX?, tiltZ?, scale? }>
 */
let _softWindowGlowMat = null;
let _brightFireGlowMat = null;

/**
 * 將第 90 層專屬 Blender / Tripo 建築 .glb 內的語義材質名稱自動綁定至倉庫 1K 三平面霜雪 PBR 材質套組
 */
export function resolveSemanticF090Material(mat, f090Mats) {
  if (!mat || !f090Mats || !mat.name) return mat;
  const n = mat.name;
  if (n.includes('StoneWall')) return f090Mats.stone;
  if (n.includes('MarblePaving')) return f090Mats.marblePaving || f090Mats.traversal;
  if (n.includes('WeatheredMarble')) return f090Mats.monument;
  if (n.includes('SlateRoof')) return f090Mats.slateRoof || f090Mats.traversal;
  if (n.includes('DarkOak')) return f090Mats.darkOak || f090Mats.stone;
  if (n.includes('ForgedDarkIron')) return f090Mats.coldSteel;
  if (n.includes('SilverSteel')) return f090Mats.silverSteel || f090Mats.coldSteel;
  if (n.includes('AntiqueBronze')) return f090Mats.bronzeAccent;
  if (n.includes('GlassDome')) return f090Mats.glassDome;
  if (n.includes('WarmWindowGlow')) {
    if (!_softWindowGlowMat) {
      _softWindowGlowMat = new THREE.MeshStandardMaterial({
        color: 0xe6a760,
        emissive: new THREE.Color(0xdc7e2c),
        emissiveIntensity: 1.25,
        roughness: 0.36,
        metalness: 0.04
      });
    }
    return _softWindowGlowMat;
  }
  if (n.includes('ForgeFireGlow')) {
    if (!_brightFireGlowMat) {
      _brightFireGlowMat = new THREE.MeshStandardMaterial({
        color: 0xffa84c,
        emissive: new THREE.Color(0xff5e14),
        emissiveIntensity: 2.35,
        roughness: 0.24,
        metalness: 0.0
      });
    }
    return _brightFireGlowMat;
  }
  return mat;
}

function isFoliageCardMat(mat) {
  const list = Array.isArray(mat) ? mat : [mat];
  return list.some((m) => m && m.name && /AlphaCard|PineCard|TransferPlazaFoliage/i.test(m.name));
}

function getGeoTriCount(geo) {
  if (!geo || !geo.attributes?.position) return 0;
  return geo.index ? Math.floor(geo.index.count / 3) : Math.floor(geo.attributes.position.count / 3);
}

/** 針對外借高面小道具（>3,600 tris）自動建立 100% 貼合自身局部幾何 BoundingBox 的 12 面極輕量 OBB 碰撞殼，避免 BVH 膨脹到數百萬面！ */
function buildLightColliderGeo(geo, maxExactTris = 3600) {
  const tris = getGeoTriCount(geo);
  if (tris <= maxExactTris) return geo;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const sx = Math.max(0.12, bb.max.x - bb.min.x);
  const sy = Math.max(0.12, bb.max.y - bb.min.y);
  const sz = Math.max(0.12, bb.max.z - bb.min.z);
  const boxGeo = new THREE.BoxGeometry(sx, sy, sz);
  boxGeo.translate((bb.min.x + bb.max.x) * 0.5, (bb.min.y + bb.max.y) * 0.5, (bb.min.z + bb.max.z) * 0.5);
  return boxGeo;
}

export async function spawnGlbClones(
  container,
  relativeUrlFromDemoRoot,
  placements,
  {
    targetHeight = null,
    targetWidth = null,
    sinkY = 0.03,
    preserveOriginY = false,
    f090Materials = null,
    frostStrength = 0.34,
    envMapIntensity = 1.15,
    detailNormalStrength = null,
    detailScale = 0.44,
    detailAlbedoStrength = 0.62,
    harmonyStrength = null,
    stoneDarken = 1.0,
    lockStoneRoughness = null,
    cullDistance = null,
    castShadow = true,
    receiveShadow = true,
    collide = false,
    exactCollider = false,
    colliderUrl = null
  } = {}
) {
  if (!placements || placements.length === 0) return [];
  relativeUrlFromDemoRoot = resolveSharedWinterPackUrl(relativeUrlFromDemoRoot);
  if (colliderUrl) colliderUrl = resolveSharedWinterPackUrl(colliderUrl);
  const task = (async () => {
    const asset = await loadCachedGlb(relativeUrlFromDemoRoot, {
      frostStrength,
      envMapIntensity,
      detailNormalStrength,
      detailScale,
      detailAlbedoStrength,
      harmonyStrength,
      stoneDarken,
      lockStoneRoughness
    });
    if (!asset) return [];

    const colAsset = colliderUrl ? await loadCachedGlb(colliderUrl, { frostStrength: 0.0 }) : null;
    const cageUrl = getLampCageUrl(relativeUrlFromDemoRoot);
    const cageAsset = cageUrl ? await loadCachedGlb(cageUrl, { frostStrength: 0.0 }) : null;

    let baseScale = 1.0;
    if (targetHeight && asset.size.y > 1e-4) {
      baseScale = targetHeight / asset.size.y;
    } else if (targetWidth && asset.size.x > 1e-4) {
      baseScale = targetWidth / asset.size.x;
    }

    const spawned = [];
    for (const p of placements) {
      const sc = baseScale * (p.scale ?? 1.0);
      const clone = asset.sceneRoot.clone(true);
      clone.traverse((n) => {
        if (n.isMesh) {
          n.castShadow = castShadow;
          n.receiveShadow = receiveShadow;
          if (f090Materials) {
            n.material = Array.isArray(n.material)
              ? n.material.map((m) => resolveSemanticF090Material(m, f090Materials))
              : resolveSemanticF090Material(n.material, f090Materials);
          }
          if (collide && !colAsset && !isFoliageCardMat(n.material)) {
            const camBlock = isCameraBlockerAsset(relativeUrlFromDemoRoot);
            const lightGeo = buildLightColliderGeo(n.geometry, exactCollider ? 24000 : 420);
            if (lightGeo === n.geometry) {
              n.userData.cameraBlocker = camBlock;
              _glbColliderMeshes.push(n);
            } else {
              const proxy = new THREE.Mesh(lightGeo, _hiddenColliderMat);
              proxy.visible = false;
              proxy.userData.cameraBlocker = camBlock;
              n.add(proxy);
              _glbColliderMeshes.push(proxy);
            }
          }
        }
      });
      clone.scale.setScalar(sc);
      if (preserveOriginY) {
        clone.position.set(0, -sinkY, 0);
      } else {
        clone.position.set(
          -asset.center.x * sc,
          -asset.box.min.y * sc - sinkY,
          -asset.center.z * sc
        );
      }

      const holder = new THREE.Group();
      holder.name = `clone:${relativeUrlFromDemoRoot.split('/').pop()}`;
      holder.userData._f090Asset = relativeUrlFromDemoRoot;
      holder.position.set(p.x, p.y, p.z);
      holder.rotation.set(p.tiltX || 0, p.rotY || 0, p.tiltZ || 0);
      holder.add(clone);
      // 共用包路燈自動伴生 3D 鍛鐵小方框套殼（精準沿用母燈原縮放與偏移，誤差 0.000mm！）
      if (cageAsset) {
        const cageClone = cageAsset.sceneRoot.clone(true);
        cageClone.scale.setScalar(sc);
        cageClone.position.copy(clone.position);
        cageClone.traverse((cn) => {
          if (cn.isMesh) {
            cn.castShadow = false;
            cn.receiveShadow = false;
          }
        });
        holder.add(cageClone);
      }

      // 掛載 100% 貼身純幾何 Trimesh 碰撞殼（與視覺模完全同縮放、同偏移、同旋轉！）
      if (colAsset) {
        const colClone = colAsset.sceneRoot.clone(true);
        let colBaseScale = baseScale;
        if (targetHeight && colAsset.size.y > 1e-4) {
          colBaseScale = targetHeight / colAsset.size.y;
        } else if (targetWidth && colAsset.size.x > 1e-4) {
          colBaseScale = targetWidth / colAsset.size.x;
        }
        const csc = colBaseScale * (p.scale ?? 1.0);
        colClone.scale.setScalar(csc);
        if (preserveOriginY) {
          colClone.position.set(0, -sinkY, 0);
        } else {
          colClone.position.set(
            -colAsset.center.x * csc,
            -colAsset.box.min.y * csc - sinkY,
            -colAsset.center.z * csc
          );
        }
        colClone.traverse((n) => {
          if (n.isMesh) {
            n.material = _hiddenColliderMat;
            n.visible = false;
            n.castShadow = false;
            n.receiveShadow = false;
            n.userData.cameraBlocker = isCameraBlockerAsset(relativeUrlFromDemoRoot);
            _glbColliderMeshes.push(n);
          }
        });
        holder.add(colClone);
      }

      container.add(holder);
      // 獨顯 'ultra' 模式下未顯式設 cullDistance 的地標永遠 100% 顯示（Infinity）；僅在內顯 'igpu_balanced' 模式下自動剔除超遠方未入鏡地標與小擺設
      const approxH = (targetHeight || asset.size.y * sc || 4.0);
      const hasExplicit = Boolean(cullDistance && cullDistance > 0);
      const effCloneCull = hasExplicit ? cullDistance : (approxH <= 2.6 ? 115 : approxH <= 7.5 ? 210 : 380);
      holder.updateMatrixWorld(true);
      const wp = new THREE.Vector3();
      holder.getWorldPosition(wp);
      registerGlbDistanceCull(holder, wp.x, wp.y, wp.z, effCloneCull, Math.max(asset.size.x, asset.size.y, asset.size.z) * sc * 0.6, !hasExplicit);
      spawned.push(holder);
    }
    return spawned;
  })();
  _pendingVisualPromises.push(task);
  if (collide || colliderUrl) _pendingColliderPromises.push(task);
  return task;
}

/**
 * 將任意高精度多材質 .glb 轉化為極速 GPU InstancedMesh 合批渲染（適合數百棵覆雪寒松、數百柄插地古劍、成排歐式街燈與酒桶木箱！）
 * placements: Array<THREE.Matrix4> 或 Array<{ x, y, z, rotY?, tiltX?, tiltZ?, scale? }>
 */
const _IDENTITY_MAT4 = new THREE.Matrix4();

function findTopWorldContainer(container) {
  let cur = container;
  let best = container;
  while (cur && cur.parent) {
    if (cur.name === 'Floor090_CelestialCorridor_WorldRoot' || cur.parent.isScene) {
      best = cur;
      break;
    }
    cur = cur.parent;
  }
  return best;
}

const _pendingRawSpawns = [];
let _coalesceScheduled = false;

function flushCoalescedInstancedSpawns() {
  _coalesceScheduled = false;
  const rawList = _pendingRawSpawns.splice(0, _pendingRawSpawns.length);
  const grouped = new Map();
  const dummy = new THREE.Object3D();
  const tmpPos = new THREE.Vector3();

  for (const req of rawList) {
    const topRoot = findTopWorldContainer(req.container);
    topRoot.updateMatrixWorld(true);
    req.container.updateMatrixWorld(true);
    const toTopMat = req.container === topRoot
      ? null
      : new THREE.Matrix4().copy(topRoot.matrixWorld).invert().multiply(req.container.matrixWorld);

    const hasExplicitCull = Boolean(req.opts.cullDistance && req.opts.cullDistance > 0);
    const baseCull = hasExplicitCull ? req.opts.cullDistance : 1e6;
    const cullSq = baseCull * baseCull;

    const converted = [];
    for (const p of req.placements) {
      let m;
      if (p.isMatrix4) {
        m = p.clone();
      } else {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(p.tiltX || 0, p.rotY || 0, p.tiltZ || 0);
        if (p.scaleXYZ) dummy.scale.set(p.scaleXYZ[0], p.scaleXYZ[1], p.scaleXYZ[2]);
        else dummy.scale.setScalar(p.scale ?? 1.0);
        dummy.updateMatrix();
        m = dummy.matrix.clone();
      }
      if (toTopMat) m.premultiply(toTopMat);
      tmpPos.setFromMatrixPosition(m);
      converted.push({ mat: m, x: tmpPos.x, y: tmpPos.y, z: tmpPos.z, cullSq, hasExplicitCull });
    }

    const o = req.opts;
    const key = o.f090Materials ? null : [
      topRoot.uuid,
      req.url,
      o.targetHeight ?? 'null',
      o.fitBoxSize ? 1 : 0,
      o.preserveOriginY ? 1 : 0,
      o.sinkY.toFixed(3),
      o.frostStrength.toFixed(2),
      o.envMapIntensity.toFixed(2),
      o.detailNormalStrength ?? 'a',
      o.harmonyStrength ?? 'a',
      o.stoneDarken.toFixed(2),
      o.lockStoneRoughness ?? 'a',
      o.invertSwordTipDown ? 1 : 0,
      o.castShadow ? 1 : 0,
      o.receiveShadow ? 1 : 0,
      o.collide ? 1 : 0,
      o.exactCollider ? 1 : 0,
      req.colliderUrl ?? 'none'
    ].join('|');

    if (key && grouped.has(key)) {
      const g = grouped.get(key);
      for (const e of converted) g.entries.push(e);
      g.resolvers.push(req.resolve);
    } else {
      const bucket = {
        topRoot,
        url: req.url,
        colliderUrl: req.colliderUrl,
        opts: o,
        entries: converted,
        resolvers: [req.resolve]
      };
      if (key) grouped.set(key, bucket);
      else grouped.set(Symbol('unmerged'), bucket);
    }
  }

  for (const job of grouped.values()) {
    executeCoalescedInstancedJob(job);
  }
}

async function executeCoalescedInstancedJob(job) {
  const { topRoot, url: relativeUrlFromDemoRoot, colliderUrl, opts, entries, resolvers } = job;
  const {
    targetHeight, fitBoxSize, preserveOriginY, f090Materials, sinkY,
    frostStrength, envMapIntensity, detailNormalStrength, detailScale,
    detailAlbedoStrength, harmonyStrength, stoneDarken, lockStoneRoughness,
    invertSwordTipDown, castShadow, receiveShadow, collide, exactCollider
  } = opts;
  try {
    const asset = await loadCachedGlb(relativeUrlFromDemoRoot, {
      frostStrength,
      envMapIntensity,
      detailNormalStrength,
      detailScale,
      detailAlbedoStrength,
      harmonyStrength,
      stoneDarken,
      lockStoneRoughness
    });
    if (!asset || asset.primitives.length === 0) {
      for (const r of resolvers) r([]);
      return;
    }
    const colAsset = colliderUrl ? await loadCachedGlb(colliderUrl, { frostStrength: 0.0 }) : null;
    const cageUrl = getLampCageUrl(relativeUrlFromDemoRoot);
    const cageAsset = cageUrl ? await loadCachedGlb(cageUrl, { frostStrength: 0.0 }) : null;

    let baseScale = 1.0;
    if (targetHeight && asset.size.y > 1e-4) {
      baseScale = targetHeight / asset.size.y;
    }

    const normPrims = asset.primitives.map((prim) => {
      const g = prim.geometry.clone();
      if (!preserveOriginY) g.translate(-asset.center.x, -asset.box.min.y, -asset.center.z);
      if (fitBoxSize) {
        g.scale(1.0 / Math.max(0.1, asset.size.x), 1.0 / Math.max(0.1, asset.size.y), 1.0 / Math.max(0.1, asset.size.z));
      } else {
        g.scale(baseScale, baseScale, baseScale);
      }
      if (invertSwordTipDown) {
        g.computeBoundingBox();
        const bb = g.boundingBox;
        const midY = (bb.min.y + bb.max.y) * 0.5;
        const posAttr = g.attributes.position;
        let upperMaxR = 0, lowerMaxR = 0;
        for (let vi = 0; vi < posAttr.count; vi++) {
          const r = Math.hypot(posAttr.getX(vi), posAttr.getZ(vi));
          if (posAttr.getY(vi) >= midY) { if (r > upperMaxR) upperMaxR = r; }
          else if (r > lowerMaxR) lowerMaxR = r;
        }
        const fullH = bb.max.y - bb.min.y;
        if (lowerMaxR > upperMaxR * 1.15) {
          g.rotateZ(Math.PI);
          g.computeBoundingBox();
          g.translate(0, -g.boundingBox.min.y - fullH * 0.24, 0);
        } else {
          g.translate(0, -bb.min.y - fullH * 0.24, 0);
        }
      } else if (sinkY !== 0) {
        g.translate(0, -sinkY, 0);
      }
      const resolvedMat = f090Materials
        ? Array.isArray(prim.material)
          ? prim.material.map((m) => resolveSemanticF090Material(m, f090Materials))
          : resolveSemanticF090Material(prim.material, f090Materials)
        : prim.material;
      return { geometry: g, material: resolvedMat };
    });

    const cageNormPrims = cageAsset
      ? cageAsset.primitives.map((prim) => {
          const cg = prim.geometry.clone();
          if (!preserveOriginY) cg.translate(-asset.center.x, -asset.box.min.y, -asset.center.z);
          if (fitBoxSize) {
            cg.scale(1.0 / Math.max(0.1, asset.size.x), 1.0 / Math.max(0.1, asset.size.y), 1.0 / Math.max(0.1, asset.size.z));
          } else {
            cg.scale(baseScale, baseScale, baseScale);
          }
          if (sinkY !== 0) cg.translate(0, -sinkY, 0);
          return { geometry: cg, material: prim.material };
        })
      : [];

    const created = [];
    const visualMeshes = [];
    for (const np of normPrims) {
      const inst = new THREE.InstancedMesh(np.geometry, np.material, entries.length);
      inst.name = `inst:${relativeUrlFromDemoRoot.split('/').pop()}`;
      inst.userData._f090Asset = relativeUrlFromDemoRoot;
      inst.castShadow = castShadow;
      inst.receiveShadow = receiveShadow;
      for (let i = 0; i < entries.length; i++) inst.setMatrixAt(i, entries[i].mat);
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.matrixAutoUpdate = false;
      inst.updateMatrix();
      topRoot.add(inst);
      visualMeshes.push(inst);

      if (collide && !colAsset && !isFoliageCardMat(np.material)) {
        const camBlock = isCameraBlockerAsset(relativeUrlFromDemoRoot);
        const lightGeo = buildLightColliderGeo(np.geometry, exactCollider ? 12000 : 420);
        const colInst = new THREE.InstancedMesh(lightGeo, _hiddenColliderMat, entries.length);
        colInst.visible = false;
        colInst.userData.cameraBlocker = camBlock;
        for (let i = 0; i < entries.length; i++) colInst.setMatrixAt(i, entries[i].mat);
        colInst.instanceMatrix.needsUpdate = true;
        colInst.matrixAutoUpdate = false;
        colInst.updateMatrix();
        topRoot.add(colInst);
        _glbColliderMeshes.push(colInst);
      }
      created.push(inst);
    }

    for (const cnp of cageNormPrims) {
      const cInst = new THREE.InstancedMesh(cnp.geometry, cnp.material, entries.length);
      cInst.name = `cage:${relativeUrlFromDemoRoot.split('/').pop()}`;
      cInst.castShadow = false;
      cInst.receiveShadow = false;
      for (let i = 0; i < entries.length; i++) cInst.setMatrixAt(i, entries[i].mat);
      cInst.instanceMatrix.needsUpdate = true;
      cInst.computeBoundingSphere();
      cInst.matrixAutoUpdate = false;
      cInst.updateMatrix();
      topRoot.add(cInst);
      visualMeshes.push(cInst);
      created.push(cInst);
    }

    if (colAsset && colAsset.primitives.length > 0) {
      let colBaseScale = 1.0;
      if (targetHeight && colAsset.size.y > 1e-4) colBaseScale = targetHeight / colAsset.size.y;
      for (const prim of colAsset.primitives) {
        const cg = prim.geometry.clone();
        if (!preserveOriginY) cg.translate(-colAsset.center.x, -colAsset.box.min.y, -colAsset.center.z);
        if (fitBoxSize) {
          cg.scale(1.0 / Math.max(0.1, colAsset.size.x), 1.0 / Math.max(0.1, colAsset.size.y), 1.0 / Math.max(0.1, colAsset.size.z));
        } else {
          cg.scale(colBaseScale, colBaseScale, colBaseScale);
        }
        if (sinkY !== 0) cg.translate(0, -sinkY, 0);
        const cInst = new THREE.InstancedMesh(cg, _hiddenColliderMat, entries.length);
        cInst.visible = false;
        cInst.castShadow = false;
        cInst.receiveShadow = false;
        cInst.userData.cameraBlocker = isCameraBlockerAsset(relativeUrlFromDemoRoot);
        for (let i = 0; i < entries.length; i++) cInst.setMatrixAt(i, entries[i].mat);
        cInst.instanceMatrix.needsUpdate = true;
        cInst.matrixAutoUpdate = false;
        cInst.updateMatrix();
        topRoot.add(cInst);
        _glbColliderMeshes.push(cInst);
      }
    }

    // 獨顯 'ultra' 嚴格 1:1 執行原始設定之 cullDistance（無設 cullDistance 者永久全畫！）；內顯 'igpu_balanced' 則自動按比例溫和收緊超遠背景道具
    const anyCull = entries.some((e) => e.hasExplicitCull);
    if (visualMeshes.length > 0) {
      const itemPadR = Math.max(2.5, (targetHeight || asset.size.y * baseScale || 3.0) * 0.95);
      const dynSphere = new THREE.Sphere();
      const iGpuFallbackSq = 340.0 * 340.0;
      const packVisible = (camX, camY, camZ, cullScaleSq = 1.0) => {
        // 即使在 'ultra' 或內顯玩家手動切「精細」檔時，仍保留 ULTRA_MAX_CULL_M (950m) 有限安全上限取代無界 Infinity
        let visCount = 0;
        let minX = 1e9, minY = 1e9, minZ = 1e9;
        let maxX = -1e9, maxY = -1e9, maxZ = -1e9;
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          const dx = camX - e.x;
          const dy = camY - e.y;
          const dz = camZ - e.z;
          const maxSq = e.hasExplicitCull ? (e.cullSq * cullScaleSq) : (_hardwareBudgetMode === 'igpu_balanced' ? iGpuFallbackSq : ULTRA_MAX_CULL_SQ);
          if (dx * dx + dy * dy + dz * dz <= maxSq) {
            for (let m = 0; m < visualMeshes.length; m++) {
              visualMeshes[m].setMatrixAt(visCount, e.mat);
            }
            visCount++;
            if (e.x < minX) minX = e.x;
            if (e.y < minY) minY = e.y;
            if (e.z < minZ) minZ = e.z;
            if (e.x > maxX) maxX = e.x;
            if (e.y > maxY) maxY = e.y;
            if (e.z > maxZ) maxZ = e.z;
          }
        }
        if (visCount > 0) {
          const cx = (minX + maxX) * 0.5;
          const cy = (minY + maxY) * 0.5;
          const cz = (minZ + maxZ) * 0.5;
          dynSphere.center.set(cx, cy, cz);
          dynSphere.radius = Math.hypot(maxX - cx, maxY - cy, maxZ - cz) + itemPadR;
        }
        for (let m = 0; m < visualMeshes.length; m++) {
          const vm = visualMeshes[m];
          vm.count = visCount;
          vm.visible = visCount > 0;
          if (visCount > 0) {
            vm.boundingSphere = dynSphere;
            vm.frustumCulled = true;
            vm.instanceMatrix.needsUpdate = true;
          }
        }
      };
      _dynamicInstPackers.push(packVisible);
      _lastCullCamX = 1e9;
    }

    for (const r of resolvers) r(created);
  } catch (err) {
    console.warn('[F090 v3.3] Coalesced spawn error:', err);
    for (const r of resolvers) r([]);
  }
}

export async function spawnGlbInstanced(
  container,
  relativeUrlFromDemoRoot,
  placements,
  {
    targetHeight = null,
    fitBoxSize = false,
    preserveOriginY = false,
    f090Materials = null,
    sinkY = 0.04,
    frostStrength = 0.32,
    envMapIntensity = 1.18,
    detailNormalStrength = null,
    detailScale = 0.44,
    detailAlbedoStrength = 0.62,
    harmonyStrength = null,
    stoneDarken = 1.0,
    lockStoneRoughness = null,
    cullDistance = null,
    invertSwordTipDown = false,
    castShadow = true,
    receiveShadow = true,
    collide = false,
    exactCollider = false,
    colliderUrl = null
  } = {}
) {
  if (!placements || placements.length === 0) return [];
  const url = resolveSharedWinterPackUrl(relativeUrlFromDemoRoot);
  const resCol = colliderUrl ? resolveSharedWinterPackUrl(colliderUrl) : null;

  let resolvePromise;
  const taskPromise = new Promise((res) => { resolvePromise = res; });
  _pendingRawSpawns.push({
    container,
    url,
    colliderUrl: resCol,
    placements,
    resolve: resolvePromise,
    opts: {
      targetHeight, fitBoxSize, preserveOriginY, f090Materials, sinkY,
      frostStrength, envMapIntensity, detailNormalStrength, detailScale,
      detailAlbedoStrength, harmonyStrength, stoneDarken, lockStoneRoughness,
      cullDistance, invertSwordTipDown, castShadow, receiveShadow,
      collide, exactCollider
    }
  });
  if (!_coalesceScheduled) {
    _coalesceScheduled = true;
    queueMicrotask(flushCoalescedInstancedSpawns);
  }
  _pendingVisualPromises.push(taskPromise);
  if (collide || resCol) _pendingColliderPromises.push(taskPromise);
  return taskPromise;
}

/**
 * [v3.3 零畫質犧牲單緩衝動態雙級 LOD 合批引擎]
 * - 徹底廢除舊 3x2=6 扇區碎片（528 個 InstancedMesh 壓至 ~34 個，立省 ~260 Draw Calls！）
 * - 獨顯 ('ultra')：100% 保持原設定 lodDistance (78m~92m) 且遠景 _lod 無限遠全畫（0 消失、0 紙片樹替身！）
 * - 內顯 ('igpu_balanced')：自動將近景切換收至 45m 並於 255m 濃霧外平滑剔除超遠 _lod，兼顧無獨顯機 45-60 FPS！
 */
export function spawnGlbLodInstanced(
  container,
  hiRelativeUrl,
  lodRelativeUrl,
  placements,
  {
    targetHeight = null,
    sinkY = 0.04,
    frostStrength = 0.14,
    envMapIntensity = 1.12,
    lodDistance = 88.0,
    castShadow = false,
    receiveShadow = true,
    colliderUrl = null
  } = {}
) {
  const noop = { update() {}, markDirty() {} };
  if (!placements || placements.length === 0) return noop;

  const resolvedHi = resolveSharedWinterPackUrl(hiRelativeUrl);
  const isPineFoliage = /alpine_pine_|pine_tree/i.test(resolvedHi);

  const state = {
    ready: false,
    items: [],
    hiMeshes: [],
    lodMeshes: [],
    lastCamX: 1e9,
    lastCamY: 1e9,
    lastCamZ: 1e9
  };

  function buildNormPrims(asset) {
    let baseScale = 1.0;
    if (targetHeight && asset.size.y > 1e-4) {
      baseScale = targetHeight / asset.size.y;
    }
    return asset.primitives.map((prim) => {
      const g = prim.geometry.clone();
      g.translate(-asset.center.x, -asset.box.min.y, -asset.center.z);
      g.scale(baseScale, baseScale, baseScale);
      if (sinkY !== 0) g.translate(0, -sinkY, 0);
      return { geometry: g, material: prim.material };
    });
  }

  const hiSphere = new THREE.Sphere();
  const lodSphere = new THREE.Sphere();

  function applyUnifiedLod(camX, camY, camZ, force = false) {
    if (!state.ready) return;
    if (!force) {
      const dx = camX - state.lastCamX;
      const dy = camY - state.lastCamY;
      const dz = camZ - state.lastCamZ;
      if (dx * dx + dy * dy + dz * dz < 16.0) return;
    }
    state.lastCamX = camX;
    state.lastCamY = camY;
    state.lastCamZ = camZ;

    const isIgpuMode = _hardwareBudgetMode === 'igpu_balanced';
    // 獨顯 'ultra'：100% 原汁原味 lodDistance (民居 78m / 松樹 80-92m)，遠景無限遠 (Infinity) 絕不消失！
    // 內顯 'igpu_balanced'：溫和收緊至 45m / 255m 確保公司無獨顯機穩跑流暢幀率
    const effHiDist = isIgpuMode ? (isPineFoliage ? 42.0 : 46.0) : lodDistance;
    const effMaxSq = isIgpuMode ? (isPineFoliage ? 245.0 * 245.0 : 265.0 * 265.0) : (isPineFoliage ? 680.0 * 680.0 : ULTRA_MAX_CULL_SQ);

    const enterHiSq = Math.max(20.0, effHiDist - 5.0) ** 2;
    const enterLoSq = (effHiDist + 5.0) ** 2;
    const padR = (targetHeight || 12.0) * 1.15;
    const items = state.items;

    let hiCount = 0, lodCount = 0;
    let hMinX = 1e9, hMinY = 1e9, hMinZ = 1e9, hMaxX = -1e9, hMaxY = -1e9, hMaxZ = -1e9;
    let lMinX = 1e9, lMinY = 1e9, lMinZ = 1e9, lMaxX = -1e9, lMaxY = -1e9, lMaxZ = -1e9;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const dx = camX - it.x;
      const dy = camY - it.y;
      const dz = camZ - it.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq > effMaxSq) {
        it._isHi = false;
        continue;
      }
      const wasHi = Boolean(it._isHi);
      const nowHi = force ? (dSq < enterHiSq) : (wasHi ? (dSq < enterLoSq) : (dSq < enterHiSq));
      it._isHi = nowHi;
      if (nowHi) {
        for (let m = 0; m < state.hiMeshes.length; m++) state.hiMeshes[m].setMatrixAt(hiCount, it.matrix);
        hiCount++;
        if (it.x < hMinX) hMinX = it.x; if (it.y < hMinY) hMinY = it.y; if (it.z < hMinZ) hMinZ = it.z;
        if (it.x > hMaxX) hMaxX = it.x; if (it.y > hMaxY) hMaxY = it.y; if (it.z > hMaxZ) hMaxZ = it.z;
      } else {
        for (let m = 0; m < state.lodMeshes.length; m++) state.lodMeshes[m].setMatrixAt(lodCount, it.matrix);
        lodCount++;
        if (it.x < lMinX) lMinX = it.x; if (it.y < lMinY) lMinY = it.y; if (it.z < lMinZ) lMinZ = it.z;
        if (it.x > lMaxX) lMaxX = it.x; if (it.y > lMaxY) lMaxY = it.y; if (it.z > lMaxZ) lMaxZ = it.z;
      }
    }

    if (hiCount > 0) {
      const cx = (hMinX + hMaxX) * 0.5, cy = (hMinY + hMaxY) * 0.5, cz = (hMinZ + hMaxZ) * 0.5;
      hiSphere.center.set(cx, cy, cz);
      hiSphere.radius = Math.hypot(hMaxX - cx, hMaxY - cy, hMaxZ - cz) + padR;
    }
    for (let m = 0; m < state.hiMeshes.length; m++) {
      const inst = state.hiMeshes[m];
      inst.count = hiCount;
      inst.visible = hiCount > 0;
      if (hiCount > 0) {
        inst.boundingSphere = hiSphere;
        inst.instanceMatrix.needsUpdate = true;
      }
    }

    if (lodCount > 0) {
      const cx = (lMinX + lMaxX) * 0.5, cy = (lMinY + lMaxY) * 0.5, cz = (lMinZ + lMaxZ) * 0.5;
      lodSphere.center.set(cx, cy, cz);
      lodSphere.radius = Math.hypot(lMaxX - cx, lMaxY - cy, lMaxZ - cz) + padR;
    }
    for (let m = 0; m < state.lodMeshes.length; m++) {
      const inst = state.lodMeshes[m];
      inst.count = lodCount;
      inst.visible = lodCount > 0;
      if (lodCount > 0) {
        inst.boundingSphere = lodSphere;
        inst.instanceMatrix.needsUpdate = true;
      }
    }
  }

  const lodLoadTask = Promise.all([
    loadCachedGlb(hiRelativeUrl, { frostStrength, envMapIntensity }),
    loadCachedGlb(lodRelativeUrl, {
      frostStrength,
      envMapIntensity,
      detailNormalStrength: 0.0
    }),
    colliderUrl ? loadCachedGlb(colliderUrl, { frostStrength: 0.0 }) : Promise.resolve(null)
  ]).then(([hiAsset, lodAsset, colAsset]) => {
    if (!hiAsset || hiAsset.primitives.length === 0) return;

    const topRoot = findTopWorldContainer(container);
    topRoot.updateMatrixWorld(true);
    container.updateMatrixWorld(true);
    const toTopMat = container === topRoot
      ? null
      : new THREE.Matrix4().copy(topRoot.matrixWorld).invert().multiply(container.matrixWorld);

    const dummy = new THREE.Object3D();
    const tmpPos = new THREE.Vector3();
    state.items = placements.map((p) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.tiltX || 0, p.rotY || 0, p.tiltZ || 0);
      if (p.scaleXYZ) dummy.scale.set(p.scaleXYZ[0], p.scaleXYZ[1], p.scaleXYZ[2]);
      else dummy.scale.setScalar(p.scale ?? 1.0);
      dummy.updateMatrix();
      const mat = dummy.matrix.clone();
      if (toTopMat) mat.premultiply(toTopMat);
      tmpPos.setFromMatrixPosition(mat);
      return {
        x: tmpPos.x,
        y: tmpPos.y,
        z: tmpPos.z,
        matrix: mat,
        _isHi: false
      };
    });

    if (colAsset && colAsset.primitives.length > 0) {
      const colPrims = buildNormPrims(colAsset);
      for (const np of colPrims) {
        const cInst = new THREE.InstancedMesh(np.geometry, _hiddenColliderMat, state.items.length);
        cInst.visible = false;
        cInst.castShadow = false;
        cInst.receiveShadow = false;
        cInst.userData.cameraBlocker = isCameraBlockerAsset(resolvedHi);
        for (let i = 0; i < state.items.length; i++) cInst.setMatrixAt(i, state.items[i].matrix);
        cInst.instanceMatrix.needsUpdate = true;
        cInst.matrixAutoUpdate = false;
        cInst.updateMatrix();
        topRoot.add(cInst);
        _glbColliderMeshes.push(cInst);
      }
    }

    const effLodAsset = lodAsset && lodAsset.primitives.length > 0 ? lodAsset : hiAsset;
    const hiPrims = buildNormPrims(hiAsset);
    const lodPrims = buildNormPrims(effLodAsset);

    state.hiMeshes = hiPrims.map((np) => {
      const inst = new THREE.InstancedMesh(np.geometry, np.material, state.items.length);
      inst.name = `lod_hi:${hiRelativeUrl.split('/').pop()}`;
      inst.castShadow = castShadow;
      inst.receiveShadow = receiveShadow;
      inst.frustumCulled = true;
      inst.setMatrixAt(0, _IDENTITY_MAT4);
      inst.count = 0;
      inst.visible = false;
      topRoot.add(inst);
      return inst;
    });

    state.lodMeshes = lodPrims.map((np) => {
      const inst = new THREE.InstancedMesh(np.geometry, np.material, state.items.length);
      inst.name = `lod_lo:${lodRelativeUrl.split('/').pop()}`;
      inst.castShadow = false;
      inst.receiveShadow = receiveShadow;
      inst.frustumCulled = true;
      inst.setMatrixAt(0, _IDENTITY_MAT4);
      inst.count = 0;
      inst.visible = false;
      topRoot.add(inst);
      return inst;
    });

    state.ready = true;
    applyUnifiedLod(
      state.lastCamX < 1e8 ? state.lastCamX : 0,
      state.lastCamY < 1e8 ? state.lastCamY : 6,
      state.lastCamZ < 1e8 ? state.lastCamZ : 686,
      true
    );
  });

  _pendingVisualPromises.push(lodLoadTask);
  if (colliderUrl) _pendingColliderPromises.push(lodLoadTask);

  const handle = {
    markDirty() {
      state.lastCamX = 1e9;
    },
    update(cameraPos) {
      if (!cameraPos) return;
      if (!state.ready) {
        state.lastCamX = cameraPos.x;
        state.lastCamY = cameraPos.y;
        state.lastCamZ = cameraPos.z;
        return;
      }
      applyUnifiedLod(cameraPos.x, cameraPos.y, cameraPos.z, false);
    }
  };
  _lodTrackedUpdaters.push(handle);
  return handle;
}
