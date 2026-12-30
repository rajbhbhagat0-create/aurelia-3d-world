import * as THREE from 'three';
import { WORLD_CONFIG, type TimeOfDayConfig } from '../config';
import type { WorldCollider } from '../types';
import {
  createEmberBedTextures,
  createSoftGlowSprite,
  createStonePBRTextures,
} from './proceduralTextures';
import { fbm2D, getTerrainHeight } from './terrain';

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

function makeOrganicStoneGeo(radius: number, heightScale: number, detail = 3): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(radius, 8 * detail, 6 * detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const n = 0.84 + 0.24 * fbm2D(vx * 2.3 + vy * 1.1, vz * 2.3 - vy * 1.4, 3);
    const yMul = vy < 0 ? heightScale * 0.55 : heightScale;
    pos.setXYZ(i, vx * n, vy * n * yMul, vz * n);
  }
  geo.computeVertexNormals();
  return geo;
}

export interface WorldPropsResult {
  group: THREE.Group;
  colliders: WorldCollider[];
  applyTimeOfDay: (cfg: TimeOfDayConfig) => void;
  update: (elapsed: number, focusX: number, focusZ: number) => void;
  dispose: () => void;
}

/**
 * V2 Homestead props: glowing campfire, recessed flagstone plaza, wooden lakeside pier,
 * courtyard lanterns, split-rail fence, shoreline reeds, soft bokeh pollen, and birds.
 * All fake trees & fake triangle grass spikes were completely removed in favor of real GLBs!
 */
export function createWorldProps(): WorldPropsResult {
  const group = new THREE.Group();
  group.name = 'world_props';
  const colliders: WorldCollider[] = [];
  const rand = mulberry32(20261230);
  const disposables: Array<{ dispose: () => void }> = [];
  const lanternLights: THREE.PointLight[] = [];
  let lanternBaseIntensity = 3.2;

  const greyStoneTex = createStonePBRTextures(false);
  const warmStoneTex = createStonePBRTextures(true);
  const emberTex = createEmberBedTextures();
  const glowSprite = createSoftGlowSprite();
  disposables.push(
    greyStoneTex.map,
    greyStoneTex.bumpMap,
    warmStoneTex.map,
    warmStoneTex.bumpMap,
    emberTex.map,
    emberTex.emissiveMap,
    glowSprite,
  );

  const stoneMat = new THREE.MeshStandardMaterial({
    map: greyStoneTex.map,
    bumpMap: greyStoneTex.bumpMap,
    bumpScale: 0.08,
    roughness: 0.89,
    metalness: 0.03,
    envMapIntensity: 0.55,
  });
  const warmStoneMat = new THREE.MeshStandardMaterial({
    map: warmStoneTex.map,
    bumpMap: warmStoneTex.bumpMap,
    bumpScale: 0.06,
    roughness: 0.87,
    metalness: 0.03,
    envMapIntensity: 0.52,
  });
  const woodDarkMat = new THREE.MeshStandardMaterial({ color: 0x523b2a, roughness: 0.92, metalness: 0.02 });
  const woodPlankMat = new THREE.MeshStandardMaterial({ color: 0x76573e, roughness: 0.88, metalness: 0.02 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x26282a, roughness: 0.44, metalness: 0.84 });
  const lanternGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffe2ab,
    emissive: 0xffa84d,
    emissiveIntensity: 3.1,
    roughness: 0.25,
    metalness: 0.0,
  });
  disposables.push(stoneMat, warmStoneMat, woodDarkMat, woodPlankMat, ironMat, lanternGlowMat);

  // 1. Courtyard Stone Ring & Realistic Animated Campfire
  const fireGroup = new THREE.Group();
  const fx = WORLD_CONFIG.firepit.x;
  const fz = WORLD_CONFIG.firepit.z;
  const fy = getTerrainHeight(fx, fz);
  fireGroup.position.set(fx, fy, fz);

  const flatStoneGeo = makeOrganicStoneGeo(0.62, 0.2, 2);
  disposables.push(flatStoneGeo);
  const plazaRing = new THREE.InstancedMesh(flatStoneGeo, warmStoneMat, 28);
  plazaRing.receiveShadow = true;
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const r = 4.2 + (rand() - 0.5) * 0.28;
    dummy.position.set(Math.cos(a) * r, -0.02, Math.sin(a) * r);
    dummy.rotation.set((rand() - 0.5) * 0.04, rand() * Math.PI * 2, (rand() - 0.5) * 0.04);
    dummy.scale.set(0.85 + rand() * 0.45, 0.65 + rand() * 0.25, 0.72 + rand() * 0.35);
    dummy.updateMatrix();
    plazaRing.setMatrixAt(pIdx++, dummy.matrix);
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.2;
    const r = 2.48 + (rand() - 0.5) * 0.2;
    dummy.position.set(Math.cos(a) * r, -0.015, Math.sin(a) * r);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(0.75 + rand() * 0.32, 0.7, 0.64 + rand() * 0.3);
    dummy.updateMatrix();
    plazaRing.setMatrixAt(pIdx++, dummy.matrix);
  }
  fireGroup.add(plazaRing);

  const rimGeo = makeOrganicStoneGeo(0.28, 0.78, 2);
  disposables.push(rimGeo);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const st = new THREE.Mesh(rimGeo, stoneMat);
    st.position.set(Math.cos(a) * 0.88, 0.1, Math.sin(a) * 0.88);
    st.scale.set(1.0 + rand() * 0.32, 0.78 + rand() * 0.28, 0.88 + rand() * 0.28);
    st.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
    st.castShadow = true;
    st.receiveShadow = true;
    fireGroup.add(st);
  }

  const logGeo = new THREE.CylinderGeometry(0.072, 0.095, 1.08, 10);
  const charredWoodMat = new THREE.MeshStandardMaterial({ color: 0x261c16, roughness: 0.96 });
  disposables.push(logGeo, charredWoodMat);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const log = new THREE.Mesh(logGeo, charredWoodMat);
    log.position.set(Math.cos(a) * 0.18, 0.18, Math.sin(a) * 0.18);
    log.rotation.set(Math.PI * 0.38, a, 0);
    log.castShadow = true;
    fireGroup.add(log);
  }

  const emberMat = new THREE.MeshStandardMaterial({
    map: emberTex.map,
    emissiveMap: emberTex.emissiveMap,
    emissive: new THREE.Color(0xff7a2e),
    emissiveIntensity: 2.35,
    roughness: 0.96,
  });
  const emberBedGeo = new THREE.CircleGeometry(0.84, 24);
  emberBedGeo.rotateX(-Math.PI / 2);
  const emberBed = new THREE.Mesh(emberBedGeo, emberMat);
  emberBed.position.y = 0.09;
  fireGroup.add(emberBed);
  disposables.push(emberMat, emberBedGeo);

  const flameUniforms = { uTime: { value: 0 } };
  const flameShaderMat = new THREE.ShaderMaterial({
    uniforms: flameUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      void main() {
        vUv = uv;
        vec3 p = position;
        p.x += sin(uTime * 6.5 + uv.y * 5.0 + p.z * 3.0) * 0.09 * uv.y * uv.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      void main() {
        vec2 uv = vUv;
        float xDist = abs(uv.x - 0.5) * 2.0;
        float turb = noise(vec2(uv.x * 4.5, uv.y * 4.5 - uTime * 3.6)) * 0.65 + noise(vec2(uv.x * 8.0 + 3.1, uv.y * 7.0 - uTime * 5.4)) * 0.35;
        float width = mix(0.88, 0.08, pow(uv.y, 0.72));
        float shape = smoothstep(width, width * 0.12, xDist + (turb - 0.45) * 0.42 * (0.3 + uv.y));
        float vFade = smoothstep(0.0, 0.16, uv.y) * smoothstep(1.0, 0.25, uv.y + (turb - 0.5) * 0.28);
        vec3 col = mix(vec3(1.0, 0.92, 0.62), vec3(1.0, 0.45, 0.08), smoothstep(0.15, 0.58, uv.y + xDist * 0.25));
        col = mix(col, vec3(0.75, 0.14, 0.02), smoothstep(0.55, 0.95, uv.y));
        float alpha = clamp(shape * vFade * 1.15, 0.0, 0.95);
        gl_FragColor = vec4(col * alpha * 1.45, alpha);
      }
    `,
  });
  const flamePlaneGeo = new THREE.PlaneGeometry(1.05, 1.18, 6, 10);
  flamePlaneGeo.translate(0, 0.59, 0);
  for (let i = 0; i < 3; i++) {
    const fl = new THREE.Mesh(flamePlaneGeo, flameShaderMat);
    fl.position.y = 0.08;
    fl.rotation.y = (i / 3) * Math.PI;
    fireGroup.add(fl);
  }
  disposables.push(flameShaderMat, flamePlaneGeo);

  const sparkCount = 28;
  const sparkPos = new Float32Array(sparkCount * 3);
  const sparkMeta = Array.from({ length: sparkCount }, () => ({
    angle: rand() * Math.PI * 2,
    rad: rand() * 0.38,
    y: rand() * 1.8,
    speed: 0.45 + rand() * 0.75,
  }));
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  const sparkMat = new THREE.PointsMaterial({
    map: glowSprite,
    color: 0xffb255,
    size: 0.13,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sparks = new THREE.Points(sparkGeo, sparkMat);
  fireGroup.add(sparks);
  disposables.push(sparkGeo, sparkMat);

  const fireLight = new THREE.PointLight(0xff9d4a, 6.4, 18, 1.7);
  fireLight.position.set(0, 1.05, 0);
  fireGroup.add(fireLight);
  group.add(fireGroup);
  colliders.push({ kind: 'cylinder', label: 'firepit', x: fx, z: fz, radius: 1.2, maxY: fy + 1.2 });

  // 2. Refined Showcase Medallion at Spawn Point
  const sp = WORLD_CONFIG.spawnPoint;
  const spY = getTerrainHeight(sp.x, sp.z);
  const discGeo = new THREE.CylinderGeometry(2.05, 2.28, 0.14, 48);
  const discMesh = new THREE.Mesh(discGeo, warmStoneMat);
  discMesh.position.set(sp.x, spY - 0.045, sp.z);
  discMesh.receiveShadow = true;
  group.add(discMesh);
  const innerRingGeo = new THREE.RingGeometry(1.52, 1.62, 48);
  innerRingGeo.rotateX(-Math.PI / 2);
  const innerRingMat = new THREE.MeshStandardMaterial({ color: 0xb99c6b, roughness: 0.56, metalness: 0.38 });
  const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
  innerRing.position.set(sp.x, spY + 0.028, sp.z);
  innerRing.receiveShadow = true;
  group.add(innerRing);
  disposables.push(discGeo, innerRingGeo, innerRingMat);

  // 3. Recessed Flagstone Stepping Paths
  const stepPoints: Array<[number, number, number]> = [];
  const samplePath = (pts: Array<[number, number]>, spacing: number) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const count = Math.max(2, Math.floor(len / spacing));
      for (let s = 0; s <= count; s++) {
        const t = s / count;
        stepPoints.push([
          ax + (bx - ax) * t + (rand() - 0.5) * 0.4,
          az + (bz - az) * t + (rand() - 0.5) * 0.4,
          Math.atan2(bx - ax, bz - az),
        ]);
      }
    }
  };
  samplePath([[-3.8, -2.5], [-8.8, -5.0], [-12.2, -7.2]], 1.28);
  samplePath([[4.0, -2.6], [9.4, -4.8], [13.2, -6.4]], 1.28);
  samplePath([[-0.2, 10.2], [-1.0, 18.5], [-1.7, 28.0]], 1.35);

  const stepGeo = makeOrganicStoneGeo(0.5, 0.19, 2);
  const steppingStones = new THREE.InstancedMesh(stepGeo, warmStoneMat, stepPoints.length);
  steppingStones.receiveShadow = true;
  for (let i = 0; i < stepPoints.length; i++) {
    const [x, z, yaw] = stepPoints[i];
    const y = getTerrainHeight(x, z);
    dummy.position.set(x, y - 0.025, z);
    dummy.rotation.set((rand() - 0.5) * 0.05, yaw + (rand() - 0.5) * 0.65, (rand() - 0.5) * 0.05);
    dummy.scale.set(0.84 + rand() * 0.46, 0.7 + rand() * 0.2, 0.68 + rand() * 0.38);
    dummy.updateMatrix();
    steppingStones.setMatrixAt(i, dummy.matrix);
  }
  group.add(steppingStones);
  disposables.push(stepGeo);

  // 4. Scenic Wooden Lakeside Pier + Lanterns
  const pierGroup = new THREE.Group();
  const { x: pierX, z: pierZ, width: pierW, length: pierL, deckY } = WORLD_CONFIG.pier;
  const plankGeo = new THREE.BoxGeometry(pierW, 0.12, 0.34);
  const plankCount = Math.floor(pierL / 0.39);
  const planks = new THREE.InstancedMesh(plankGeo, woodPlankMat, plankCount);
  planks.castShadow = true;
  planks.receiveShadow = true;
  for (let i = 0; i < plankCount; i++) {
    dummy.position.set(pierX + (rand() - 0.5) * 0.04, deckY - 0.06, pierZ + i * 0.39);
    dummy.rotation.set((rand() - 0.5) * 0.01, (rand() - 0.5) * 0.02, 0);
    dummy.scale.set(0.98 + rand() * 0.04, 1, 1);
    dummy.updateMatrix();
    planks.setMatrixAt(i, dummy.matrix);
  }
  pierGroup.add(planks);

  const beamGeo = new THREE.BoxGeometry(0.18, 0.22, pierL);
  for (const side of [-1, 1]) {
    const beam = new THREE.Mesh(beamGeo, woodDarkMat);
    beam.position.set(pierX + side * (pierW * 0.44), deckY - 0.2, pierZ + pierL * 0.5 - 0.15);
    beam.castShadow = true;
    beam.receiveShadow = true;
    pierGroup.add(beam);
  }

  const postGeo = new THREE.CylinderGeometry(0.11, 0.13, 3.6, 10);
  const lanternBodyGeo = new THREE.BoxGeometry(0.22, 0.32, 0.22);
  const lanternCapGeo = new THREE.ConeGeometry(0.22, 0.14, 4);
  const postZPositions = [0.2, 3.2, 6.4, 9.4, pierL - 0.3];
  for (let i = 0; i < postZPositions.length; i++) {
    const zOff = postZPositions[i];
    const isEnd = i === postZPositions.length - 1;
    const isEntry = i === 0;
    for (const side of [-1, 1]) {
      const postX = pierX + side * (pierW * 0.48);
      const postZ = pierZ + zOff;
      const post = new THREE.Mesh(postGeo, woodDarkMat);
      const topY = isEnd ? deckY + 1.48 : deckY + 0.92;
      post.position.set(postX, topY - 1.8, postZ);
      post.castShadow = true;
      post.receiveShadow = true;
      pierGroup.add(post);
      if (isEnd || isEntry) {
        const cap = new THREE.Mesh(lanternCapGeo, ironMat);
        cap.position.set(postX, topY + 0.34, postZ);
        cap.rotation.y = Math.PI * 0.25;
        pierGroup.add(cap);
        const bulb = new THREE.Mesh(lanternBodyGeo, lanternGlowMat);
        bulb.position.set(postX, topY + 0.14, postZ);
        pierGroup.add(bulb);
        if (isEnd && side === 1) {
          const pierLight = new THREE.PointLight(0xffb45c, 4.5, 18, 1.7);
          pierLight.position.set(pierX, topY + 0.4, postZ);
          pierGroup.add(pierLight);
          lanternLights.push(pierLight);
        }
      }
    }
  }
  const rampLen = 2.6;
  const rampGeo = new THREE.BoxGeometry(pierW, 0.12, rampLen);
  const shoreY = getTerrainHeight(pierX, pierZ - rampLen);
  const ramp = new THREE.Mesh(rampGeo, woodPlankMat);
  ramp.position.set(pierX, (shoreY + deckY) * 0.5 - 0.05, pierZ - rampLen * 0.5 + 0.1);
  ramp.rotation.x = Math.atan2(shoreY - deckY, rampLen);
  ramp.receiveShadow = true;
  ramp.castShadow = true;
  pierGroup.add(ramp);
  group.add(pierGroup);
  disposables.push(plankGeo, beamGeo, postGeo, lanternBodyGeo, lanternCapGeo, rampGeo);

  // Courtyard Lantern Posts (clear of villa stairs & McLaren driveway)
  const lanternCoords: Array<[number, number]> = [
    [-5.8, -2.0],
    [5.8, -2.0],
    [-11.0, -6.2],
    [9.4, -4.4],
  ];
  const tallPostGeo = new THREE.CylinderGeometry(0.055, 0.08, 2.55, 8);
  const armGeo = new THREE.BoxGeometry(0.55, 0.06, 0.06);
  disposables.push(tallPostGeo, armGeo);
  for (const [lx, lz] of lanternCoords) {
    const ly = getTerrainHeight(lx, lz);
    const lGrp = new THREE.Group();
    lGrp.position.set(lx, ly, lz);
    const pole = new THREE.Mesh(tallPostGeo, woodDarkMat);
    pole.position.y = 1.25;
    pole.castShadow = true;
    lGrp.add(pole);
    const arm = new THREE.Mesh(armGeo, ironMat);
    arm.position.set(lx < 0 ? 0.24 : -0.24, 2.42, 0);
    lGrp.add(arm);
    const bulb = new THREE.Mesh(lanternBodyGeo, lanternGlowMat);
    bulb.position.set(lx < 0 ? 0.44 : -0.44, 2.2, 0);
    bulb.scale.setScalar(0.85);
    lGrp.add(bulb);
    const cap = new THREE.Mesh(lanternCapGeo, ironMat);
    cap.position.set(lx < 0 ? 0.44 : -0.44, 2.38, 0);
    cap.rotation.y = Math.PI * 0.25;
    cap.scale.setScalar(0.95);
    lGrp.add(cap);
    const pl = new THREE.PointLight(0xffb562, 2.8, 12.0, 1.8);
    pl.position.set(lx < 0 ? 0.44 : -0.44, 2.15, 0);
    lGrp.add(pl);
    lanternLights.push(pl);
    group.add(lGrp);
    colliders.push({ kind: 'cylinder', label: 'lantern', x: lx, z: lz, radius: 0.22, maxY: ly + 2.6 });
  }

  // 5. Split-Rail Fence framing shoreline meadow (with solid colliders for McLaren crashes!)
  const fenceChains: Array<Array<[number, number]>> = [
    [
      [-19.5, 27.5],
      [-14.0, 29.2],
      [-9.0, 30.0],
      [-4.8, 30.2],
    ],
    [
      [1.0, 30.1],
      [6.8, 29.5],
      [12.4, 28.0],
      [18.2, 25.8],
    ],
  ];
  const fPostGeo = new THREE.CylinderGeometry(0.08, 0.1, 1.18, 8);
  const fRailGeo = new THREE.BoxGeometry(0.08, 0.08, 1.0);
  disposables.push(fPostGeo, fRailGeo);
  for (const chain of fenceChains) {
    for (let i = 0; i < chain.length; i++) {
      const [x, z] = chain[i];
      const y = getTerrainHeight(x, z);
      const post = new THREE.Mesh(fPostGeo, woodDarkMat);
      post.position.set(x, y + 0.54, z);
      post.castShadow = true;
      post.receiveShadow = true;
      group.add(post);
      colliders.push({ kind: 'cylinder', label: 'fence', x, z, radius: 0.25, maxY: y + 1.2 });
      if (i < chain.length - 1) {
        const [nx, nz] = chain[i + 1];
        const ny = getTerrainHeight(nx, nz);
        const len = Math.hypot(nx - x, nz - z);
        for (const rh of [0.38, 0.78]) {
          const rail = new THREE.Mesh(fRailGeo, woodPlankMat);
          rail.position.set((x + nx) * 0.5, (y + ny) * 0.5 + rh, (z + nz) * 0.5);
          rail.scale.z = len;
          rail.lookAt(nx, ny + rh, nz);
          rail.castShadow = true;
          rail.receiveShadow = true;
          group.add(rail);
        }
      }
    }
  }

  // 6. Atmospheric Bokeh Golden-Hour Pollen Motes
  const moteCount = 180;
  const motePositions = new Float32Array(moteCount * 3);
  const moteSeeds = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i++) {
    motePositions[i * 3] = (rand() - 0.5) * 56;
    motePositions[i * 3 + 1] = 0.7 + rand() * 9.0;
    motePositions[i * 3 + 2] = (rand() - 0.5) * 56;
    moteSeeds[i] = rand() * Math.PI * 2;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMat = new THREE.PointsMaterial({
    map: glowSprite,
    color: 0xffe4b3,
    size: 0.19,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.frustumCulled = false;
  group.add(motes);
  disposables.push(moteGeo, moteMat);

  // 7. Distant Valley Birds
  const birdGeo = new THREE.BufferGeometry();
  birdGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [0, 0, 0.25, -0.75, 0.08, -0.18, 0, 0, -0.22, 0, 0, 0.25, 0, 0, -0.22, 0.75, 0.08, -0.18],
      3,
    ),
  );
  birdGeo.computeVertexNormals();
  const birdMat = new THREE.MeshBasicMaterial({ color: 0x262523, side: THREE.DoubleSide });
  const birds = Array.from({ length: 8 }, (_, i) => {
    const bm = new THREE.Mesh(birdGeo, birdMat);
    bm.scale.setScalar(0.75 + rand() * 0.45);
    group.add(bm);
    return {
      mesh: bm,
      radius: 34 + rand() * 44,
      speed: 0.12 + rand() * 0.08,
      phase: (i / 8) * Math.PI * 2,
      height: 28 + rand() * 18,
    };
  });
  disposables.push(birdGeo, birdMat);

  return {
    group,
    colliders,
    applyTimeOfDay: (cfg: TimeOfDayConfig) => {
      lanternBaseIntensity = cfg.lanternIntensity;
      lanternGlowMat.emissiveIntensity = cfg.id === 'night' ? 4.8 : cfg.id === 'overcast' ? 3.6 : 2.6;
      moteMat.opacity = cfg.id === 'night' ? 0.14 : cfg.id === 'overcast' ? 0.08 : 0.36;
      for (const l of lanternLights) l.intensity = lanternBaseIntensity;
    },
    update: (elapsed: number, focusX: number, focusZ: number) => {
      flameUniforms.uTime.value = elapsed;
      const flicker = Math.sin(elapsed * 9.5) * 0.55 + Math.sin(elapsed * 16.3) * 0.3;
      fireLight.intensity = Math.max(4.5, lanternBaseIntensity * 1.4 + 3.2) + flicker * 1.4;

      const spAttr = sparkGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < sparkCount; i++) {
        const sm = sparkMeta[i];
        sm.y += sm.speed * 0.016;
        if (sm.y > 2.2) sm.y = 0.08;
        const swirl = sm.angle + elapsed * 1.4 + sm.y * 1.8;
        const rad = sm.rad * (1 + sm.y * 0.35);
        spAttr.setXYZ(i, Math.cos(swirl) * rad, 0.18 + sm.y, Math.sin(swirl) * rad);
      }
      spAttr.needsUpdate = true;

      motes.position.set(focusX, 0, focusZ);
      const mp = moteGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < moteCount; i++) {
        const s = moteSeeds[i];
        let y = mp.getY(i) + Math.sin(elapsed * 0.55 + s) * 0.004;
        if (y > 9.8) y = 0.7;
        if (y < 0.5) y = 9.0;
        mp.setY(i, y);
        mp.setX(i, mp.getX(i) + Math.cos(elapsed * 0.3 + s * 1.3) * 0.004);
      }
      mp.needsUpdate = true;

      for (const b of birds) {
        const ang = elapsed * b.speed + b.phase;
        b.mesh.position.set(
          WORLD_CONFIG.lakeCenter.x + Math.cos(ang) * b.radius,
          b.height + Math.sin(elapsed * 0.7 + b.phase) * 2.0,
          WORLD_CONFIG.lakeCenter.z * 0.35 + Math.sin(ang) * b.radius * 0.75,
        );
        b.mesh.rotation.y = -ang;
        b.mesh.rotation.z = Math.sin(elapsed * 5.2 + b.phase) * 0.26;
      }
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
