import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ENV_ASSETS, FOREST_PRESETS, WORLD_CONFIG, type TimeOfDayConfig } from '../config';
import type { ForestQualityId, WorldCollider } from '../types';
import { HouseBVHSystem } from './houseCollider';
import {
  createGledistaLeafTexture,
  createStonePBRTextures,
  createThatchTexture,
} from './proceduralTextures';
import { getLakeFactor, getRoadFactor, getTerrainHeight, getTrailFactor } from './terrain';
import { isMobileViewport } from '../utils/mobile';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface TreePrimitive {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  isLeaf: boolean;
  height: number;
}

interface TreePlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  tint: THREE.Color;
  trunkRadius: number;
  distFromCenter: number;
}

interface SpeciesRuntime {
  key: string;
  groupKind: 'gledista' | 'carpinus' | 'elm' | 'fp';
  shadowMeshes: THREE.InstancedMesh[];
  outerMeshes: THREE.InstancedMesh[];
  placements: TreePlacement[];
}

interface GrassChunk {
  cx: number;
  cz: number;
  meshes: THREE.InstancedMesh[];
  countsByQuality: Record<ForestQualityId, number[]>;
}

export interface EnvironmentResult {
  group: THREE.Group;
  houseBVH: HouseBVHSystem;
  treeColliders: WorldCollider[];
  rockColliders: WorldCollider[];
  applyQuality: (quality: ForestQualityId) => void;
  applyTimeOfDay: (cfg: TimeOfDayConfig) => void;
  update: (elapsed: number, sunDir: THREE.Vector3, focusX: number, focusZ: number) => void;
  dispose: () => void;
}

/** Bulletproof GLTF node lookup handling Three.js GLTFLoader name sanitization (spaces->_, dots stripped). */
function findGltfNode(root: THREE.Object3D, rawName: string): THREE.Object3D | undefined {
  const sanitized = THREE.PropertyBinding.sanitizeNodeName(rawName);
  const alt = rawName.replace(/\s+/g, '_').replace(/[^\w\-]/g, '');
  return (
    root.getObjectByName(rawName) ??
    root.getObjectByName(sanitized) ??
    root.getObjectByName(alt) ??
    (() => {
      const target = alt.toLowerCase();
      let found: THREE.Object3D | undefined;
      root.traverse((o) => {
        if (found) return;
        const n = (o.name || '').replace(/\s+/g, '_').replace(/[^\w\-]/g, '').toLowerCase();
        if (n === target) found = o;
      });
      return found;
    })()
  );
}

function isFoliageMaterial(mat: THREE.Material): boolean {
  const n = (mat.name || '').toLowerCase();
  if (/leaf|leaves|foliage|branch|treebranch|pngitem|material__8|material__14/.test(n)) return true;
  const std = mat as THREE.MeshStandardMaterial;
  if (std.alphaMap || std.alphaTest > 0 || std.transparent) return true;
  return false;
}

function injectWindAndTranslucency(
  mat: THREE.MeshStandardMaterial,
  windUniforms: { uTime: { value: number }; uSunDir: { value: THREE.Vector3 } },
  isLeaf: boolean,
  height: number,
  ampScale = 1.0,
): void {
  const safeH = Math.max(height, 0.25);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uSunDir = windUniforms.uSunDir;
    shader.uniforms.uTreeH = { value: safeH };
    shader.uniforms.uAmp = { value: ampScale };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;
         uniform float uTreeH;
         uniform float uAmp;
         varying vec3 vFoliageWorldPos;
         varying float vCanopyH;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float hNorm = clamp(position.y / uTreeH, 0.0, 1.0);
         vCanopyH = hNorm;
         #ifdef USE_INSTANCING
           vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
           float phase = instOrigin.x * 0.16 + instOrigin.z * 0.21;
           float trunkSway = sin(uTime * 0.85 + phase) * 0.13 * uAmp * hNorm * hNorm;
           float branchSway = cos(uTime * 1.15 + phase * 1.3) * 0.08 * uAmp * hNorm * hNorm;
           transformed.x += trunkSway;
           transformed.z += branchSway;
           ${
             isLeaf
               ? `float flutter = sin(uTime * 2.6 + phase * 2.9 + position.x * 0.9 + position.z * 0.7) * 0.055 * uAmp * hNorm;
                  transformed.y += flutter * 0.4;
                  transformed.x += flutter;`
               : ''
           }
         #endif`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         #ifdef USE_INSTANCING
           vFoliageWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
         #else
           vFoliageWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         #endif`,
      );

    if (isLeaf) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uSunDir;
           varying vec3 vFoliageWorldPos;
           varying float vCanopyH;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           diffuseColor.rgb *= mix(0.72, 1.14, smoothstep(0.1, 0.88, vCanopyH));`,
        )
        .replace(
          '#include <dithering_fragment>',
          `vec3 viewDirL = normalize(vFoliageWorldPos - cameraPosition);
           float backLit = pow(clamp(dot(viewDirL, uSunDir), 0.0, 1.0), 2.8);
           gl_FragColor.rgb += diffuseColor.rgb * vec3(0.42, 0.46, 0.14) * backLit * (0.24 + 0.52 * vCanopyH);
           #include <dithering_fragment>`,
        );
    }
  };
  mat.customProgramCacheKey = () => `v2-wind-${isLeaf ? 'leaf' : 'bark'}-${safeH.toFixed(2)}-${ampScale.toFixed(2)}`;
}

function extractPrimitivesFromObject(
  root: THREE.Object3D,
  windUniforms: { uTime: { value: number }; uSunDir: { value: THREE.Vector3 } },
  options: {
    gledistaLeafTex?: THREE.CanvasTexture;
    isGledista?: boolean;
    isElmOrCarpinus?: boolean;
    maxAnisotropy: number;
    enableWind?: boolean;
  },
): { primitives: TreePrimitive[]; height: number; radiusXZ: number } {
  root.updateMatrixWorld(true);
  const overallBox = new THREE.Box3().setFromObject(root);
  const size = overallBox.getSize(new THREE.Vector3());
  const center = overallBox.getCenter(new THREE.Vector3());
  const height = Math.max(0.2, size.y);
  const radiusXZ = Math.max(size.x, size.z) * 0.5;
  const shiftMatrix = new THREE.Matrix4().makeTranslation(-center.x, -overallBox.min.y, -center.z);

  const primitives: TreePrimitive[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const geo = obj.geometry.clone();
    const baked = shiftMatrix.clone().multiply(obj.matrixWorld);
    geo.applyMatrix4(baked);

    const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const leaf = options.enableWind === false ? false : isFoliageMaterial(origMat);
    const std = (origMat as THREE.MeshStandardMaterial).clone();
    std.side = THREE.DoubleSide;
    std.envMapIntensity = leaf ? 0.65 : 0.45;

    if (std.map) std.map.anisotropy = Math.min(options.maxAnisotropy, 16);
    if (std.normalMap) std.normalMap.anisotropy = Math.min(options.maxAnisotropy, 16);

    if (leaf) {
      if (options.isGledista && options.gledistaLeafTex) {
        std.map = options.gledistaLeafTex;
        std.alphaTest = 0;
        std.transparent = false;
        std.depthWrite = true;
        std.color.setHex(0xdce6bc);
        std.roughness = 0.58;
        std.metalness = 0.0;
      } else if (std.map) {
        // Real alpha-cutout branch/leaf PBR textures (forest_pack.glb Tree Branch, 8cxrBpAdi, etc.)
        std.alphaTest = 0.38;
        std.transparent = false;
        std.depthWrite = true;
        std.roughness = 0.58;
        std.metalness = 0.0;
      } else {
        // Real sculpted leaf geometry without textures (Carpinus / American Elm)
        std.color.multiplyScalar(options.isElmOrCarpinus ? 1.2 : 1.12);
        std.roughness = 0.62;
      }
    } else {
      std.roughness = Math.max(0.84, std.roughness);
      if (!std.map && options.isElmOrCarpinus) {
        std.color.multiplyScalar(1.08);
      }
    }

    if (options.enableWind !== false) {
      injectWindAndTranslucency(std, windUniforms, leaf, height, 1.0);
    }

    primitives.push({ geometry: geo, material: std, isLeaf: leaf, height });
  });

  return { primitives, height, radiusXZ };
}

function generateTreePlacements(
  count: number,
  seed: number,
  trunkBase: number,
  minSepBase: number,
  scaleRange: [number, number],
  placedAvoid: Array<{ x: number; z: number; minSep: number }>,
  ringBias: 'inner' | 'mid' | 'outer',
): TreePlacement[] {
  const rand = mulberry32(seed);
  const results: TreePlacement[] = [];

  for (let attempt = 0; attempt < 3800 && results.length < count; attempt++) {
    let x: number;
    let z: number;
    const a = rand() * Math.PI * 2;
    if (ringBias === 'inner') {
      const r = 25 + Math.pow(rand(), 0.72) * 85;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    } else if (ringBias === 'mid') {
      const r = 32 + Math.pow(rand(), 0.68) * 145;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    } else {
      const r = 46 + Math.pow(rand(), 0.62) * 142;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    }

    // Keep clearing, spawn sightline, houses, McLaren driveway, lake, and wide driving road 100% open!
    if (Math.hypot(x, z - 2) < 25.0) continue;
    if (Math.abs(x) < 13.0 && z > -2 && z < 34) continue;
    if (Math.hypot(x - WORLD_CONFIG.fantasyHouse.x, z - WORLD_CONFIG.fantasyHouse.z) < 13.5) continue;
    if (Math.hypot(x - WORLD_CONFIG.houseModern.x, z - WORLD_CONFIG.houseModern.z) < 15.2) continue;
    if (Math.hypot(x - WORLD_CONFIG.mclarenSpawn.x, z - WORLD_CONFIG.mclarenSpawn.z) < 10.5) continue;
    if (getLakeFactor(x, z) > 0.04) continue;
    if (getRoadFactor(x, z) > 0.02) continue; // Keep entire winding road loop clear for driving & drifting!
    if (getTrailFactor(x, z) > 0.14) continue;

    let tooClose = false;
    for (const ex of placedAvoid) {
      if (Math.hypot(x - ex.x, z - ex.z) < Math.max(minSepBase, ex.minSep) * 0.72) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const y = getTerrainHeight(x, z);
    if (y < WORLD_CONFIG.waterLevel + 0.48) continue;

    const scale = scaleRange[0] + rand() * (scaleRange[1] - scaleRange[0]);
    const tint = new THREE.Color().setHSL(
      0.0 + (rand() - 0.5) * 0.03,
      0.04 + rand() * 0.06,
      0.92 + (rand() - 0.5) * 0.16,
    );
    if (rand() > 0.8) tint.setHex(0xedf0be);
    else if (rand() < 0.22) tint.setHex(0xd4e2cf);

    placedAvoid.push({ x, z, minSep: minSepBase * scale });
    results.push({
      x,
      y: y - 0.22,
      z,
      yaw: rand() * Math.PI * 2,
      scale,
      tint,
      trunkRadius: trunkBase * scale,
      distFromCenter: Math.hypot(x, z),
    });
  }

  results.sort((a, b) => a.distFromCenter - b.distFromCenter);
  return results;
}

export async function loadEnvironment(
  maxAnisotropy: number,
  initialQuality: ForestQualityId,
  onProgress?: (label: string, fraction?: number) => void,
): Promise<EnvironmentResult> {
  const loader = new GLTFLoader();
  const group = new THREE.Group();
  group.name = 'environment_root';
  const houseBVH = new HouseBVHSystem();
  const treeColliders: WorldCollider[] = [];
  const rockColliders: WorldCollider[] = [];
  const windUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(-0.5, 0.25, -0.8).normalize() },
  };
  const disposables: Array<{ dispose: () => void }> = [];
  const houseLights: THREE.PointLight[] = [];
  const windowMaterials: THREE.MeshPhysicalMaterial[] = [];

  // ------------------------------------------------------------------
  // 1. Load Houses & Build Mesh-Accurate BVH Interior/Stair Colliders
  // ------------------------------------------------------------------
  onProgress?.('Loading houses & building mesh-accurate BVH interiors...', 0.28);
  const [fantasyGltf, modernGltf] = await Promise.all([
    loader.loadAsync(ENV_ASSETS.fantasyHouse),
    loader.loadAsync(ENV_ASSETS.houseModern),
  ]);

  const thatchTex = createThatchTexture();
  thatchTex.anisotropy = Math.min(maxAnisotropy, 16);
  const gledistaLeafTex = createGledistaLeafTexture();
  gledistaLeafTex.anisotropy = Math.min(maxAnisotropy, 16);
  const villaPatioTex = createStonePBRTextures(true);
  villaPatioTex.map.repeat.set(4, 4);
  villaPatioTex.bumpMap.repeat.set(4, 4);
  villaPatioTex.map.anisotropy = Math.min(maxAnisotropy, 16);
  disposables.push(thatchTex, gledistaLeafTex, villaPatioTex.map, villaPatioTex.bumpMap);

  // Fantasy Cottage (walkable rooms, stairs & upper balcony!)
  const fHouse = fantasyGltf.scene;
  fHouse.name = 'fantasy_house';
  fHouse.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.map) std.map.anisotropy = Math.min(maxAnisotropy, 16);
      if (std.normalMap) std.normalMap.anisotropy = Math.min(maxAnisotropy, 16);
      if (/thatch/i.test(std.name)) {
        std.map = thatchTex;
        std.alphaTest = 0;
        std.transparent = false;
        std.depthWrite = true;
        std.side = THREE.DoubleSide;
        std.color.setHex(0xe8d8ba);
        std.roughness = 0.9;
        std.metalness = 0.0;
        std.normalScale.set(1.35, 1.35);
      } else {
        std.color.setHex(0xdfd3c3);
        std.roughness = Math.max(0.76, std.roughness);
      }
      std.envMapIntensity = 0.65;
      std.needsUpdate = true;
    }
  });
  const fBoxLocal = new THREE.Box3().setFromObject(fHouse);
  const fCenter = fBoxLocal.getCenter(new THREE.Vector3());
  const fWrapper = new THREE.Group();
  fHouse.position.set(-fCenter.x, -fBoxLocal.min.y, -fCenter.z);
  fWrapper.add(fHouse);
  const fhCfg = WORLD_CONFIG.fantasyHouse;
  const fhGroundY = getTerrainHeight(fhCfg.x, fhCfg.z);
  fWrapper.position.set(fhCfg.x, fhGroundY - 0.14, fhCfg.z);
  fWrapper.rotation.y = fhCfg.yaw;
  fWrapper.scale.setScalar(fhCfg.scale);
  group.add(fWrapper);
  houseBVH.addHouse('fantasy_house', fWrapper);

  // Warm interior & porch glow inside Fantasy Cottage (shines dramatically at night!)
  const fLightMain = new THREE.PointLight(0xffa94d, 4.5, 18, 1.6);
  fLightMain.position.set(fhCfg.x, fhGroundY + 3.8, fhCfg.z);
  const fLightUpper = new THREE.PointLight(0xffbb66, 3.2, 14, 1.7);
  fLightUpper.position.set(fhCfg.x + 1.5, fhGroundY + 6.4, fhCfg.z + 1.2);
  group.add(fLightMain, fLightUpper);
  houseLights.push(fLightMain, fLightUpper);

  // Modern Villa (elevated patio, open stairs, upper rooms & balcony!)
  const mHouse = modernGltf.scene;
  mHouse.name = 'house_modern';
  mHouse.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const isGroundPatio = obj.name.toLowerCase().includes('ground');
    obj.receiveShadow = true;
    obj.castShadow = !isGroundPatio;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const upgraded: THREE.Material[] = [];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.map) std.map.anisotropy = Math.min(maxAnisotropy, 16);
      if (/glass/i.test(std.name)) {
        const glassMat = new THREE.MeshPhysicalMaterial({
          name: std.name,
          color: new THREE.Color(0x9cb4c7),
          emissive: new THREE.Color(0xffb562),
          emissiveIntensity: 0.12,
          roughness: 0.06,
          metalness: 0.14,
          reflectivity: 0.95,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
          envMapIntensity: 1.85,
          transparent: true,
          opacity: 0.72,
        });
        windowMaterials.push(glassMat);
        upgraded.push(glassMat);
        disposables.push(glassMat);
        continue;
      }
      if (/black metarial|black/i.test(std.name)) {
        std.color.setHex(0x1f2328);
        std.metalness = 0.78;
        std.roughness = 0.34;
        std.envMapIntensity = 1.25;
      } else if (/blue wall/i.test(std.name)) {
        std.color.setHex(0x3a526e);
        std.roughness = 0.78;
      } else if (/wall dark/i.test(std.name)) {
        std.color.setHex(0x2d3f54);
        std.roughness = 0.76;
      } else if (/roof/i.test(std.name)) {
        std.color.setHex(0x404347);
        std.roughness = 0.72;
      } else if (/ground floor/i.test(std.name)) {
        std.map = villaPatioTex.map;
        std.bumpMap = villaPatioTex.bumpMap;
        std.bumpScale = 0.04;
        std.color.setHex(0xc8c0b4);
        std.roughness = 0.85;
      } else {
        std.roughness = Math.max(0.55, std.roughness);
      }
      std.needsUpdate = true;
      upgraded.push(std);
    }
    obj.material = Array.isArray(obj.material) ? upgraded : upgraded[0];
  });
  mHouse.updateMatrixWorld(true);
  const mBoxLocal = new THREE.Box3().setFromObject(mHouse);
  const mCenter = mBoxLocal.getCenter(new THREE.Vector3());
  const mWrapper = new THREE.Group();
  mHouse.position.set(-mCenter.x, -mBoxLocal.min.y, -mCenter.z);
  mWrapper.add(mHouse);
  const mhCfg = WORLD_CONFIG.houseModern;
  const mhGroundY = getTerrainHeight(mhCfg.x, mhCfg.z);
  mWrapper.position.set(mhCfg.x, mhGroundY - 0.12, mhCfg.z);
  mWrapper.rotation.y = mhCfg.yaw;
  mWrapper.scale.setScalar(mhCfg.scale);
  group.add(mWrapper);
  houseBVH.addHouse('house_modern', mWrapper);

  const mLightLower = new THREE.PointLight(0xffcc88, 3.8, 18, 1.6);
  mLightLower.position.set(mhCfg.x, mhGroundY + 2.8, mhCfg.z + 1.5);
  const mLightUpper = new THREE.PointLight(0xffca80, 5.2, 22, 1.5);
  mLightUpper.position.set(mhCfg.x, mhGroundY + 6.8, mhCfg.z + 1.0);
  group.add(mLightLower, mLightUpper);
  houseLights.push(mLightLower, mLightUpper);

  // ------------------------------------------------------------------
  // 2. Load ALL Real 3D Trees & Rocks (ZERO fake cartoon trees!)
  // ------------------------------------------------------------------
  onProgress?.('Loading real 3D forest packs (Gledista, Carpinus, Elm, ForestPack)...', 0.36);
  const [gledistaGltf, carpinusGltf, elmGltf, forestPackGltf] = await Promise.all([
    loader.loadAsync(ENV_ASSETS.treeGledista),
    loader.loadAsync(ENV_ASSETS.treeCarpinus),
    loader.loadAsync(ENV_ASSETS.treeAmericanElm),
    loader.loadAsync(ENV_ASSETS.forestPack),
  ]);

  const maxBudget = FOREST_PRESETS.lush;
  const placedAvoid: Array<{ x: number; z: number; minSep: number }> = [];
  const runtimes: SpeciesRuntime[] = [];
  const dummy = new THREE.Object3D();

  const buildTreeRuntime = (
    key: string,
    groupKind: SpeciesRuntime['groupKind'],
    primitives: TreePrimitive[],
    placements: TreePlacement[],
  ) => {
    const shadowMeshes: THREE.InstancedMesh[] = [];
    const outerMeshes: THREE.InstancedMesh[] = [];
    const nearMax = Math.min(maxBudget.shadowTreesPerSpecies, placements.length);
    const farMax = Math.max(0, placements.length - nearMax);

    for (const prim of primitives) {
      disposables.push(prim.geometry, prim.material);

      if (nearMax > 0) {
        const sm = new THREE.InstancedMesh(prim.geometry, prim.material, nearMax);
        sm.name = `tree_${key}_shadow`;
        sm.castShadow = true;
        sm.receiveShadow = true;
        for (let i = 0; i < nearMax; i++) {
          const p = placements[i];
          dummy.position.set(p.x, p.y, p.z);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.setScalar(p.scale);
          dummy.updateMatrix();
          sm.setMatrixAt(i, dummy.matrix);
          sm.setColorAt(i, p.tint);
        }
        sm.instanceMatrix.needsUpdate = true;
        if (sm.instanceColor) sm.instanceColor.needsUpdate = true;
        sm.computeBoundingSphere();
        group.add(sm);
        shadowMeshes.push(sm);
      }

      if (farMax > 0) {
        const om = new THREE.InstancedMesh(prim.geometry, prim.material, farMax);
        om.name = `tree_${key}_outer`;
        om.castShadow = false;
        om.receiveShadow = true;
        for (let i = 0; i < farMax; i++) {
          const p = placements[nearMax + i];
          dummy.position.set(p.x, p.y, p.z);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.setScalar(p.scale);
          dummy.updateMatrix();
          om.setMatrixAt(i, dummy.matrix);
          om.setColorAt(i, p.tint);
        }
        om.instanceMatrix.needsUpdate = true;
        if (om.instanceColor) om.instanceColor.needsUpdate = true;
        om.computeBoundingSphere();
        group.add(om);
        outerMeshes.push(om);
      }
    }

    runtimes.push({ key, groupKind, shadowMeshes, outerMeshes, placements });
  };

  // Classic 3 tree GLBs
  buildTreeRuntime(
    'gledista',
    'gledista',
    extractPrimitivesFromObject(gledistaGltf.scene, windUniforms, {
      gledistaLeafTex,
      isGledista: true,
      maxAnisotropy,
    }).primitives,
    generateTreePlacements(maxBudget.gledista, 44101, 0.44, 7.6, [0.9, 1.3], placedAvoid, 'inner'),
  );
  buildTreeRuntime(
    'carpinus',
    'carpinus',
    extractPrimitivesFromObject(carpinusGltf.scene, windUniforms, {
      isElmOrCarpinus: true,
      maxAnisotropy,
    }).primitives,
    generateTreePlacements(maxBudget.carpinus, 55202, 0.36, 6.4, [0.95, 1.45], placedAvoid, 'inner'),
  );
  buildTreeRuntime(
    'elm',
    'elm',
    extractPrimitivesFromObject(elmGltf.scene, windUniforms, {
      isElmOrCarpinus: true,
      maxAnisotropy,
    }).primitives,
    generateTreePlacements(maxBudget.elm, 66303, 0.62, 11.4, [0.76, 1.12], placedAvoid, 'mid'),
  );

  // ALL 7 real ForestPack tree species with packed 2K PBR bark & perforated branch foliage!
  const fpTreeNames = ['Tree 2', 'Tree 3', 'Tree 4', 'Tree 7', 'Tree 8', 'Tree 10', 'Tree 11'];
  let loadedFpTrees = 0;
  fpTreeNames.forEach((tn, idx) => {
    const obj = findGltfNode(forestPackGltf.scene, tn);
    if (!obj) return;
    loadedFpTrees++;
    const { primitives } = extractPrimitivesFromObject(obj, windUniforms, { maxAnisotropy });
    const ring: 'inner' | 'mid' | 'outer' = idx % 3 === 0 ? 'mid' : idx % 3 === 1 ? 'outer' : 'inner';
    buildTreeRuntime(
      `fp_${tn.replace(/\s+/g, '_').toLowerCase()}`,
      'fp',
      primitives,
      generateTreePlacements(
        maxBudget.forestPackTreesPerSpecies,
        77000 + idx * 1337,
        0.52,
        8.8,
        [0.82, 1.42],
        placedAvoid,
        ring,
      ),
    );
  });

  // ------------------------------------------------------------------
  // 3. Real Scanned 2K Rocks (Stone 1, Stone 2, Stone 3) & Fallen Branch
  // ------------------------------------------------------------------
  const randRock = mulberry32(314159);
  const rockNames = ['Stone 1', 'Stone 2', 'Stone 3'];
  const rockGroups: Array<{ mesh: THREE.InstancedMesh; data: Array<{ x: number; y: number; z: number; r: number }> }> = [];

  for (const rn of rockNames) {
    const obj = findGltfNode(forestPackGltf.scene, rn);
    if (!obj) continue;
    const { primitives } = extractPrimitivesFromObject(obj, windUniforms, {
      maxAnisotropy,
      enableWind: false,
    });
    if (!primitives.length) continue;
    const prim = primitives[0];
    disposables.push(prim.geometry, prim.material);

    const maxR = maxBudget.rocksPerSpecies;
    const inst = new THREE.InstancedMesh(prim.geometry, prim.material, maxR);
    inst.name = `real_${rn.replace(/\s+/g, '_').toLowerCase()}`;
    inst.castShadow = true;
    inst.receiveShadow = true;
    const data: Array<{ x: number; y: number; z: number; r: number }> = [];

    for (let attempt = 0; attempt < 900 && data.length < maxR; attempt++) {
      const isShore = data.length < 7;
      let x: number;
      let z: number;
      if (isShore) {
        const a = randRock() * Math.PI * 2;
        x = WORLD_CONFIG.lakeCenter.x + Math.cos(a) * WORLD_CONFIG.lakeRadiusX * (0.85 + randRock() * 0.25);
        z = WORLD_CONFIG.lakeCenter.z + Math.sin(a) * WORLD_CONFIG.lakeRadiusZ * (0.85 + randRock() * 0.25);
        if (Math.abs(x - WORLD_CONFIG.pier.x) < 3.4 && z < WORLD_CONFIG.pier.z + 12) continue;
      } else {
        const a = randRock() * Math.PI * 2;
        const r = 26 + randRock() * 135;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        if (getLakeFactor(x, z) > 0.12) continue;
        if (getRoadFactor(x, z) > 0.04) continue;
        if (getTrailFactor(x, z) > 0.15) continue;
      }
      const y = getTerrainHeight(x, z);
      const s = isShore ? 0.55 + randRock() * 0.72 : 0.75 + randRock() * 1.45;
      dummy.position.set(x, y - 0.35 * s, z);
      dummy.rotation.set((randRock() - 0.5) * 0.18, randRock() * Math.PI * 2, (randRock() - 0.5) * 0.18);
      dummy.scale.set(s * (0.9 + randRock() * 0.4), s * (0.72 + randRock() * 0.35), s * (0.9 + randRock() * 0.4));
      dummy.updateMatrix();
      inst.setMatrixAt(data.length, dummy.matrix);
      data.push({ x, y, z, r: s * 1.05 });
    }
    inst.count = data.length;
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
    rockGroups.push({ mesh: inst, data });
  }

  // ------------------------------------------------------------------
  // 4. REAL 3D Botanical Grass Pack (grass_pack.glb) — Chunked & Distance-Culled!
  // ------------------------------------------------------------------
  onProgress?.('Seeding real 3D grass_pack.glb meadows (distance-culled chunks)...', 0.62);
  const grassGltf = await loader.loadAsync(ENV_ASSETS.grassPack);

  // Select clean, lush green low-to-mid poly 3D grass & clover clumps (ZERO winter snow, ZERO demo ground slab!)
  const grassPrototypeNames = [
    'clump.001',     // 768 tris lush grass clump
    'small.001',     // 808 tris grass patch
    'weed 01.001',   // 547 tris meadow weed
    'weed 01.002',   // 304 tris grass weed
    'Grass tiny 1',  // 1032 tris fine grass cluster
    'clover flower.001', // 1476 tris clover flowers!
  ];

  const grassProtos: Array<{ primitives: TreePrimitive[]; scaleMul: number }> = [];
  for (const gn of grassPrototypeNames) {
    const obj = findGltfNode(grassGltf.scene, gn);
    if (!obj) continue;
    const { primitives } = extractPrimitivesFromObject(obj, windUniforms, {
      maxAnisotropy,
      enableWind: true,
    });
    // Ensure real 3D grass never turns pitch black from DoubleSide normal flips!
    for (const p of primitives) {
      const mat = p.material;
      mat.roughness = 0.78;
      mat.metalness = 0.0;
      mat.envMapIntensity = 0.62;
      const oldCompile = mat.onBeforeCompile;
      mat.onBeforeCompile = (shader, r) => {
        oldCompile(shader, r);
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
           normal = normalize(normal * 0.45 + (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz * 0.75);`,
        );
      };
      mat.customProgramCacheKey = () => `v2-real-grass-${gn.replace(/\W+/g, '_')}`;
      disposables.push(p.geometry, mat);
    }
    grassProtos.push({ primitives, scaleMul: gn.includes('clover') ? 2.1 : 2.35 });
  }
  console.info(
    `[Aurelia V2] Real assets ready — ForestPack species: ${loadedFpTrees}/7, Rock species: ${rockGroups.length}/3, Grass prototypes: ${grassProtos.length}/6`,
  );

  // Spatial grid of chunks (radius ~90m around village & scenic meadows along road)
  const CHUNK_SIZE = 32;
  const GRID_MIN = -3;
  const GRID_MAX = 3;
  const grassChunks: GrassChunk[] = [];
  const randGrass = mulberry32(80802026);
  let activeGrassRadius = FOREST_PRESETS[initialQuality].grassChunksRadius;

  if (grassProtos.length > 0) {
    // Generate candidate placements bucketed by spatial chunk for zero runtime CPU overhead
    const chunkBuckets = new Map<string, Array<{ protoIdx: number; mat: THREE.Matrix4; tint: THREE.Color }>>();
    const totalCandidates = maxBudget.grassPerType * grassProtos.length;

    for (let i = 0; i < totalCandidates; i++) {
      const a = randGrass() * Math.PI * 2;
      const r = Math.sqrt(randGrass()) * 116;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = getTerrainHeight(x, z);
      if (y < WORLD_CONFIG.waterLevel + 0.16) continue;
      if (getRoadFactor(x, z) > 0.08) continue;
      if (getTrailFactor(x, z) > 0.32) continue;
      if (Math.hypot(x - WORLD_CONFIG.fantasyHouse.x, z - WORLD_CONFIG.fantasyHouse.z) < 8.5) continue;
      if (Math.hypot(x - WORLD_CONFIG.houseModern.x, z - WORLD_CONFIG.houseModern.z) < 10.6) continue;
      if (Math.hypot(x - WORLD_CONFIG.spawnPoint.x, z - WORLD_CONFIG.spawnPoint.z) < 2.65) continue;

      const gx = Math.floor(x / CHUNK_SIZE);
      const gz = Math.floor(z / CHUNK_SIZE);
      if (gx < GRID_MIN || gx > GRID_MAX || gz < GRID_MIN || gz > GRID_MAX) continue;

      const protoIdx = i % grassProtos.length;
      const proto = grassProtos[protoIdx];
      const s = (0.78 + randGrass() * 0.72) * proto.scaleMul;
      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set((randGrass() - 0.5) * 0.12, randGrass() * Math.PI * 2, (randGrass() - 0.5) * 0.12);
      dummy.scale.set(s * (0.9 + randGrass() * 0.35), s * (0.85 + randGrass() * 0.48), s * (0.9 + randGrass() * 0.35));
      dummy.updateMatrix();

      const tint = new THREE.Color().setHSL(0.2 + (randGrass() - 0.5) * 0.05, 0.06 + randGrass() * 0.1, 0.9 + randGrass() * 0.18);
      const key = `${gx},${gz}`;
      let bucket = chunkBuckets.get(key);
      if (!bucket) {
        bucket = [];
        chunkBuckets.set(key, bucket);
      }
      bucket.push({ protoIdx, mat: dummy.matrix.clone(), tint });
    }

    for (const [key, items] of chunkBuckets) {
      const [gx, gz] = key.split(',').map(Number);
      const meshes: THREE.InstancedMesh[] = [];
      const countsPerf: number[] = [];
      const countsBal: number[] = [];
      const countsLush: number[] = [];

      for (let pi = 0; pi < grassProtos.length; pi++) {
        const sub = items.filter((it) => it.protoIdx === pi);
        if (sub.length === 0) continue;
        const proto = grassProtos[pi];
        for (const prim of proto.primitives) {
          const im = new THREE.InstancedMesh(prim.geometry, prim.material, sub.length);
          im.castShadow = false;
          im.receiveShadow = true;
          for (let j = 0; j < sub.length; j++) {
            im.setMatrixAt(j, sub[j].mat);
            im.setColorAt(j, sub[j].tint);
          }
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
          im.computeBoundingSphere();
          group.add(im);
          meshes.push(im);
          countsPerf.push(Math.max(1, Math.round(sub.length * 0.38)));
          countsBal.push(Math.max(1, Math.round(sub.length * 0.68)));
          countsLush.push(sub.length);
        }
      }

      if (meshes.length > 0) {
        grassChunks.push({
          cx: (gx + 0.5) * CHUNK_SIZE,
          cz: (gz + 0.5) * CHUNK_SIZE,
          meshes,
          countsByQuality: {
            performance: countsPerf,
            balanced: countsBal,
            lush: countsLush,
          },
        });
      }
    }
  }

  let currentQuality: ForestQualityId = initialQuality;

  const applyQuality = (quality: ForestQualityId) => {
    currentQuality = quality;
    const preset = FOREST_PRESETS[quality];
    activeGrassRadius = preset.grassChunksRadius;
    treeColliders.length = 0;
    rockColliders.length = 0;

    for (const rt of runtimes) {
      const cap =
        rt.groupKind === 'gledista'
          ? preset.gledista
          : rt.groupKind === 'carpinus'
            ? preset.carpinus
            : rt.groupKind === 'elm'
              ? preset.elm
              : preset.forestPackTreesPerSpecies;

      const totalWanted = Math.min(cap, rt.placements.length);
      const nearMax = Math.min(preset.shadowTreesPerSpecies, totalWanted);
      const farWanted = Math.max(0, totalWanted - nearMax);

      for (const sm of rt.shadowMeshes) {
        sm.count = nearMax;
        sm.visible = nearMax > 0;
      }
      for (const om of rt.outerMeshes) {
        om.count = Math.min(farWanted, om.instanceMatrix.count);
        om.visible = om.count > 0;
      }

      for (let i = 0; i < totalWanted; i++) {
        const p = rt.placements[i];
        treeColliders.push({
          kind: 'cylinder',
          label: `tree_${rt.key}`,
          x: p.x,
          z: p.z,
          radius: p.trunkRadius,
          maxY: p.y + 12,
        });
      }
    }

    for (const rg of rockGroups) {
      const count = Math.min(preset.rocksPerSpecies, rg.data.length);
      rg.mesh.count = count;
      for (let i = 0; i < count; i++) {
        const r = rg.data[i];
        rockColliders.push({
          kind: 'cylinder',
          label: 'rock',
          x: r.x,
          z: r.z,
          radius: r.r,
          maxY: r.y + r.r * 1.4,
        });
      }
    }

    for (const ch of grassChunks) {
      const counts = ch.countsByQuality[quality];
      for (let i = 0; i < ch.meshes.length; i++) {
        ch.meshes[i].count = counts[i];
      }
    }
  };

  const applyTimeOfDay = (cfg: TimeOfDayConfig) => {
    for (const l of houseLights) {
      l.intensity = cfg.windowGlowIntensity;
    }
    for (const wm of windowMaterials) {
      wm.emissiveIntensity = cfg.id === 'night' ? 1.85 : cfg.id === 'overcast' ? 0.52 : cfg.id === 'golden' ? 0.24 : 0.04;
      wm.opacity = cfg.id === 'night' ? 0.92 : 0.72;
    }
  };

  applyQuality(initialQuality);

  return {
    group,
    houseBVH,
    treeColliders,
    rockColliders,
    applyQuality,
    applyTimeOfDay,
    update: (elapsed: number, sunDir: THREE.Vector3, focusX: number, focusZ: number) => {
      windUniforms.uTime.value = elapsed;
      windUniforms.uSunDir.value.copy(sunDir).normalize();

      const isMobile = isMobileViewport();
      // Real-time spatial chunk distance culling for 3D grass_pack.glb (smooth tighter LOD on mobile)
      const grassRadius = isMobile ? Math.min(activeGrassRadius, 52) : activeGrassRadius;
      const cullSq = (grassRadius + CHUNK_SIZE * 0.72) ** 2;
      for (const ch of grassChunks) {
        const dx = ch.cx - focusX;
        const dz = ch.cz - focusZ;
        const vis = dx * dx + dz * dz <= cullSq;
        for (let i = 0; i < ch.meshes.length; i++) {
          ch.meshes[i].visible = vis;
        }
      }

      // Smooth outer tree instance distance culling on mobile GPUs without altering desktop visuals
      if (isMobile) {
        const treeDistSq = 150 * 150;
        for (const rt of runtimes) {
          if (rt.outerMeshes.length === 0) continue;
          const totalCap =
            rt.groupKind === 'gledista'
              ? FOREST_PRESETS[currentQuality].gledista
              : rt.groupKind === 'carpinus'
                ? FOREST_PRESETS[currentQuality].carpinus
                : rt.groupKind === 'elm'
                  ? FOREST_PRESETS[currentQuality].elm
                  : FOREST_PRESETS[currentQuality].forestPackTreesPerSpecies;
          const anyClose = rt.placements
            .slice(0, Math.min(totalCap, rt.placements.length))
            .some((p) => (p.x - focusX) ** 2 + (p.z - focusZ) ** 2 <= treeDistSq);
          for (const om of rt.outerMeshes) {
            om.visible = anyClose && om.count > 0;
          }
        }
      }
    },
    dispose: () => {
      houseBVH.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
