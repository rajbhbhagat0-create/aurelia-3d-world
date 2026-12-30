import * as THREE from 'three';
import { GROUND_TEXTURES, WORLD_CONFIG } from '../config';

function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function noise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * (noise2D(x * freq, z * freq) * 2 - 1);
    freq *= 2.03;
    amp *= 0.48;
  }
  return value;
}

function distToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const apx = px - ax;
  const apz = pz - az;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, (apx * abx + apz * abz) / lenSq)) : 0;
  const dx = px - (ax + abx * t);
  const dz = pz - (az + abz * t);
  return dx * dx + dz * dz;
}

/**
 * Wide winding dirt/gravel loop road & scenic driveway built via closed CatmullRomCurve3
 * so you can drive and drift the McLaren P1 GTR smoothly through the entire 440m valley!
 */
const ROAD_CONTROL_POINTS: THREE.Vector3[] = [
  new THREE.Vector3(8.8, 0, 6.2),   // Scenic driveway right beside Modern Villa & courtyard
  new THREE.Vector3(24.0, 0, 9.0),
  new THREE.Vector3(52.0, 0, 14.0),
  new THREE.Vector3(86.0, 0, 8.0),
  new THREE.Vector3(114.0, 0, -18.0),
  new THREE.Vector3(116.0, 0, -62.0),
  new THREE.Vector3(88.0, 0, -102.0),
  new THREE.Vector3(38.0, 0, -118.0),
  new THREE.Vector3(-22.0, 0, -114.0),
  new THREE.Vector3(-78.0, 0, -96.0),
  new THREE.Vector3(-114.0, 0, -56.0),
  new THREE.Vector3(-112.0, 0, -8.0),
  new THREE.Vector3(-82.0, 0, 26.0),
  new THREE.Vector3(-48.0, 0, 18.0),
  new THREE.Vector3(-26.0, 0, 10.0),
  new THREE.Vector3(-8.0, 0, 13.0),
];

export const ROAD_CURVE = new THREE.CatmullRomCurve3(ROAD_CONTROL_POINTS, true, 'catmullrom', 0.48);
const ROAD_SAMPLES = 220;
const ROAD_PTS: Array<[number, number, number]> = []; // [x, z, baseH]

// Pre-sample road points once
for (let i = 0; i < ROAD_SAMPLES; i++) {
  const p = ROAD_CURVE.getPoint(i / ROAD_SAMPLES);
  ROAD_PTS.push([p.x, p.z, 0]);
}

function distToRoad(x: number, z: number): { dist: number; nearestIdx: number } {
  let minSq = Infinity;
  let nearestIdx = 0;
  for (let i = 0; i < ROAD_SAMPLES; i++) {
    const a = ROAD_PTS[i];
    const b = ROAD_PTS[(i + 1) % ROAD_SAMPLES];
    const dSq = distToSegmentSq(x, z, a[0], a[1], b[0], b[1]);
    if (dSq < minSq) {
      minSq = dSq;
      nearestIdx = i;
    }
  }
  return { dist: Math.sqrt(minSq), nearestIdx };
}

/** Walking paths between courtyard, cottage, villa, and pier */
const FOOT_PATHS: Array<Array<[number, number]>> = [
  [
    [0, -1],
    [-4.8, -2.8],
    [-10.2, -5.8],
    [-14.0, -7.8],
  ],
  [
    [0, -1],
    [5.2, -2.8],
    [11.0, -5.0],
    [14.8, -6.5],
  ],
  [
    [0, -1],
    [0, 7.5],
    [-0.8, 16.0],
    [-1.6, 24.0],
    [-2.0, 31.2],
  ],
];

/**
 * Raw natural valley height (before road leveling).
 */
function rawValleyHeight(x: number, z: number): number {
  const villageY = WORLD_CONFIG.villageElevation;
  const distFromCenter = Math.hypot(x, z);

  const macro = fbm2D(x * 0.0095 + 4.2, z * 0.0095 - 2.3, 4);
  const detail = fbm2D(x * 0.036 - 7.1, z * 0.036 + 5.8, 3);
  let h = villageY + macro * 5.6 + detail * 1.1;

  // Scenic surrounding valley ridges forming an amphitheater beyond the road loop
  const ridgeStart = smoothstep(78, 198, distFromCenter);
  const ridgeNoise = 0.62 + 0.55 * (0.5 + 0.5 * fbm2D(x * 0.015 + 12.0, z * 0.015 + 6.0, 3));
  const lakeViewOpen =
    1 -
    smoothstep(0.35, 0.95, (z - 32) / 120) * (1 - smoothstep(26, 86, Math.abs(x + 4))) * 0.62;
  h += ridgeStart * 24.0 * ridgeNoise * lakeViewOpen;

  // Dramatic forested hills behind the homestead
  const northBackdrop = smoothstep(-50, -165, z) * (1 - smoothstep(55, 160, Math.abs(x))) * 14.0;
  h += northBackdrop * (0.68 + 0.32 * fbm2D(x * 0.024, z * 0.024, 2));

  // Flat village clearing around (0, 0) & parked McLaren driveway
  const clearingFlat = 1 - smoothstep(22, 42, Math.hypot(x, z + 1));
  h = h * (1 - clearingFlat) + villageY * clearingFlat;

  // Exact flat pads under both houses
  const fPad = 1 - smoothstep(10.0, 17.5, Math.hypot(x - WORLD_CONFIG.fantasyHouse.x, z - WORLD_CONFIG.fantasyHouse.z));
  h = h * (1 - fPad) + villageY * fPad;

  const mPad = 1 - smoothstep(12.0, 19.5, Math.hypot(x - WORLD_CONFIG.houseModern.x, z - WORLD_CONFIG.houseModern.z));
  h = h * (1 - mPad) + villageY * mPad;

  // Scenic lake basin
  const lake = getLakeFactor(x, z);
  if (lake > 0.001) {
    const lakeBedY = -2.45 + fbm2D(x * 0.06, z * 0.06, 2) * 0.3;
    h = h * (1 - smoothstep(0.0, 0.85, lake)) + lakeBedY * smoothstep(0.0, 0.85, lake);
  }

  return h;
}

// Compute smoothed road elevation along loop so the McLaren drives fluidly with gentle crests
const rawRoadHeights = ROAD_PTS.map(([x, z]) => rawValleyHeight(x, z));
for (let i = 0; i < ROAD_SAMPLES; i++) {
  let sum = 0;
  const win = 6;
  for (let k = -win; k <= win; k++) {
    sum += rawRoadHeights[(i + k + ROAD_SAMPLES) % ROAD_SAMPLES];
  }
  ROAD_PTS[i][2] = Math.max(WORLD_CONFIG.waterLevel + 1.55, sum / (win * 2 + 1));
}

/**
 * Returns 0..1 for wide drivable gravel road & driveway.
 */
export function getRoadFactor(x: number, z: number): number {
  const { dist } = distToRoad(x, z);
  // 8.2m total drivable width (half-width 4.1m core + soft feathered shoulder to 6.4m)
  let f = 1 - smoothstep(3.8, 6.2, dist);
  // Scenic widened McLaren parking apron / driveway pad
  const padDist = Math.hypot((x - 8.8) * 0.72, z - 6.2);
  f = Math.max(f, 1 - smoothstep(4.2, 7.2, padDist));
  return f;
}

/**
 * Returns 0..1 for dirt/pebble trails & village plaza.
 */
export function getTrailFactor(x: number, z: number): number {
  let factor = getRoadFactor(x, z);
  const plazaDist = Math.hypot(x, z + 1.2);
  factor = Math.max(factor, 1 - smoothstep(5.2, 9.2, plazaDist));

  const spawnDist = Math.hypot(x - WORLD_CONFIG.spawnPoint.x, z - WORLD_CONFIG.spawnPoint.z);
  factor = Math.max(factor, (1 - smoothstep(2.4, 4.8, spawnDist)) * 0.85);

  const warp = fbm2D(x * 0.12, z * 0.12, 2) * 0.5;
  for (const poly of FOOT_PATHS) {
    for (let i = 0; i < poly.length - 1; i++) {
      const d = Math.sqrt(distToSegmentSq(x, z, poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]));
      factor = Math.max(factor, 1 - smoothstep(1.3 + warp * 0.2, 2.8 + warp * 0.4, d));
    }
  }
  return Math.max(0, Math.min(1, factor));
}

export function getLakeFactor(x: number, z: number): number {
  const lx = (x - WORLD_CONFIG.lakeCenter.x) / WORLD_CONFIG.lakeRadiusX;
  const lz = (z - WORLD_CONFIG.lakeCenter.z) / WORLD_CONFIG.lakeRadiusZ;
  const wobble = fbm2D(x * 0.038 + 3.1, z * 0.038 - 1.7, 3) * 0.18;
  return 1 - smoothstep(0.62, 1.18, Math.hypot(lx, lz) + wobble);
}

/**
 * Analytic heightfield shared across terrain, houses, roads, trees, grass, player, and McLaren physics!
 */
export function getTerrainHeight(x: number, z: number): number {
  let h = rawValleyHeight(x, z);

  // Smooth lateral road grading so the McLaren drives flat across curves with gentle rolling crests
  const { dist, nearestIdx } = distToRoad(x, z);
  if (dist < 10.5) {
    const roadY = ROAD_PTS[nearestIdx][2];
    const blend = 1 - smoothstep(4.2, 10.2, dist);
    h = h * (1 - blend) + roadY * blend;
  }

  return h;
}

export function getWalkableHeight(x: number, z: number): number {
  const terrainY = getTerrainHeight(x, z);
  const { x: px, z: pz, width, length, deckY } = WORLD_CONFIG.pier;
  if (Math.abs(x - px) <= width * 0.5 + 0.18 && z >= pz - 0.6 && z <= pz + length) {
    return Math.max(terrainY, deckY);
  }
  return terrainY;
}

export function getTerrainNormal(x: number, z: number): THREE.Vector3 {
  const eps = 0.65;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  return new THREE.Vector3(hL - hR, 2 * eps, hD - hU).normalize();
}

function sampleDisplacementImage(img: HTMLImageElement | ImageBitmap): Uint8ClampedArray | null {
  try {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img as CanvasImageSource, 0, 0, size, size);
    return ctx.getImageData(0, 0, size, size).data;
  } catch {
    return null;
  }
}

export interface TerrainResult {
  mesh: THREE.Mesh;
  dispose: () => void;
}

export async function createTerrain(
  maxAnisotropy: number,
  onProgress?: (label: string) => void,
): Promise<TerrainResult> {
  onProgress?.('Sculpting 440m valley & drivable gravel roads...');
  const loader = new THREE.TextureLoader();

  const [diffuse, normal, roughness, ao, displacement] = await Promise.all([
    loader.loadAsync(GROUND_TEXTURES.diffuse),
    loader.loadAsync(GROUND_TEXTURES.normal),
    loader.loadAsync(GROUND_TEXTURES.roughness),
    loader.loadAsync(GROUND_TEXTURES.ao),
    loader.loadAsync(GROUND_TEXTURES.displacement),
  ]);

  diffuse.colorSpace = THREE.SRGBColorSpace;
  normal.colorSpace = THREE.NoColorSpace;
  roughness.colorSpace = THREE.NoColorSpace;
  ao.colorSpace = THREE.NoColorSpace;
  displacement.colorSpace = THREE.NoColorSpace;

  const repeat = 52;
  for (const tex of [diffuse, normal, roughness, ao, displacement]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.anisotropy = Math.min(maxAnisotropy, 16);
    tex.needsUpdate = true;
  }

  const size = WORLD_CONFIG.terrainSize;
  const segs = WORLD_CONFIG.terrainSegments;
  const geometry = new THREE.PlaneGeometry(size, size, segs, segs);
  geometry.rotateX(-Math.PI / 2);
  geometry.setAttribute('uv1', geometry.attributes.uv.clone());

  const dispData = sampleDisplacementImage(displacement.image as HTMLImageElement);
  const posAttr = geometry.attributes.position as THREE.BufferAttribute;
  const uvAttr = geometry.attributes.uv as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);

  const grassLush = new THREE.Color(0x526f37);
  const grassSun = new THREE.Color(0x73843e);
  const forestFloor = new THREE.Color(0x3a4a2a);
  const roadGravel = new THREE.Color(0xcfbca0);
  const roadTrack = new THREE.Color(0x9a866c);
  const shoreSand = new THREE.Color(0x8e8067);
  const shoreWet = new THREE.Color(0x544b3c);
  const rockTint = new THREE.Color(0x78746a);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    let y = getTerrainHeight(x, z);

    if (dispData) {
      const u = ((uvAttr.getX(i) * repeat) % 1 + 1) % 1;
      const v = ((uvAttr.getY(i) * repeat) % 1 + 1) % 1;
      const px = Math.min(255, Math.floor(u * 255));
      const py = Math.min(255, Math.floor(v * 255));
      const hVal = dispData[(py * 256 + px) * 4] / 255 - 0.5;
      const fPad = 1 - smoothstep(10.0, 16.0, Math.hypot(x - WORLD_CONFIG.fantasyHouse.x, z - WORLD_CONFIG.fantasyHouse.z));
      const mPad = 1 - smoothstep(12.0, 18.0, Math.hypot(x - WORLD_CONFIG.houseModern.x, z - WORLD_CONFIG.houseModern.z));
      const rPad = getRoadFactor(x, z);
      const keepFlat = Math.max(fPad, mPad, rPad * 0.9);
      y += hVal * 0.2 * (1 - keepFlat);
    }
    posAttr.setY(i, y);
  }

  geometry.computeVertexNormals();
  const normAttr = geometry.attributes.normal as THREE.BufferAttribute;

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const ny = normAttr.getY(i);

    const macroMix = 0.5 + 0.5 * fbm2D(x * 0.04 + 2.1, z * 0.04 - 1.4, 3);
    const forestMask = smoothstep(26, 68, Math.hypot(x, z));
    tmpColor.copy(grassLush).lerp(grassSun, macroMix * 0.55).lerp(forestFloor, forestMask * 0.42);

    const slope = 1 - Math.max(0, Math.min(1, ny));
    tmpColor.lerp(rockTint, smoothstep(0.11, 0.34, slope));

    // Dirt/pebble trails and wide gravel driving road
    const trail = getTrailFactor(x, z);
    const road = getRoadFactor(x, z);
    tmpColor.lerp(roadGravel, trail * 0.85);
    // Subtle compacted tire-rut tone on main loop road
    const rutNoise = 0.5 + 0.5 * fbm2D(x * 0.18, z * 0.18, 2);
    tmpColor.lerp(roadTrack, road * rutNoise * 0.26);

    const shoreBand = 1 - smoothstep(WORLD_CONFIG.waterLevel - 0.15, WORLD_CONFIG.waterLevel + 1.05, y);
    tmpColor.lerp(shoreSand, shoreBand * 0.84);
    const wetBand = 1 - smoothstep(WORLD_CONFIG.waterLevel - 0.5, WORLD_CONFIG.waterLevel + 0.22, y);
    tmpColor.lerp(shoreWet, wetBand * 0.78);

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.MeshStandardMaterial({
    map: diffuse,
    normalMap: normal,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: roughness,
    roughness: 0.92,
    metalness: 0.02,
    aoMap: ao,
    aoMapIntensity: 0.76,
    displacementMap: displacement,
    displacementScale: 0.05,
    displacementBias: -0.025,
    vertexColors: true,
    envMapIntensity: 0.65,
  });

  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vTerrainWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vTerrainWorldPos;
         float hashTerrain(vec2 p) {
           return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
         }
         float noiseTerrain(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           vec2 u = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(hashTerrain(i), hashTerrain(i + vec2(1.0, 0.0)), u.x),
             mix(hashTerrain(i + vec2(0.0, 1.0)), hashTerrain(i + vec2(1.0, 1.0)), u.x),
             u.y
           );
         }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float nMacro = noiseTerrain(vTerrainWorldPos.xz * 0.032);
         float nMid = noiseTerrain(vTerrainWorldPos.xz * 0.14 + vec2(13.2, -7.4));
         float breakup = mix(0.84, 1.15, nMacro * 0.65 + nMid * 0.35);
         diffuseColor.rgb *= breakup;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         float wetness = 1.0 - smoothstep(-0.1, 0.38, vTerrainWorldPos.y);
         roughnessFactor = mix(roughnessFactor, 0.18, wetness * 0.85);`,
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;

  return {
    mesh,
    dispose: () => {
      geometry.dispose();
      material.dispose();
      diffuse.dispose();
      normal.dispose();
      roughness.dispose();
      ao.dispose();
      displacement.dispose();
    },
  };
}
