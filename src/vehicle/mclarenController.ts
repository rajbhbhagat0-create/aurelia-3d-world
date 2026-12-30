import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VEHICLE_ASSETS, WORLD_CONFIG, type TimeOfDayConfig } from '../config';
import type { VehicleTelemetry, WorldCollider } from '../types';
import type { TouchControls } from '../ui/touchControls';
import type { HouseBVHSystem } from '../world/houseCollider';
import { createSoftGlowSprite } from '../world/proceduralTextures';
import { getLakeFactor, getTerrainHeight, getTerrainNormal } from '../world/terrain';
import { CarAudioEngine } from './carAudio';

const WHEEL_RADIUS = 0.364;
const MAX_SPEED = 42.0;        // ~151 km/h normal
const MAX_BOOST_SPEED = 58.0;  // ~209 km/h turbo boost
const MAX_REVERSE = -14.0;
const GEAR_THRESHOLDS = [0, 10, 19, 28, 37, 46, 62];
const MAX_SKIDS = 280;
const MAX_SMOKE = 120;
const MAX_SPARKS = 80;

interface SmokeParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface SparkParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

export class McLarenController {
  public readonly group = new THREE.Group();
  public position = new THREE.Vector3();
  public yaw = WORLD_CONFIG.mclarenSpawn.yaw;
  public velocity = new THREE.Vector3(); // world X, Y, Z
  public active = false;
  public headlightsOn = false;

  private modelRoot: THREE.Object3D | null = null;
  private chassisTilt = new THREE.Group();
  private steerFront: THREE.Object3D[] = [];
  private wheelSpinners: Array<{ obj: THREE.Object3D; sign: number }> = [];
  private headLightMats: THREE.MeshStandardMaterial[] = [];
  private tailLightMats: THREE.MeshStandardMaterial[] = [];
  private headSpotL: THREE.SpotLight | null = null;
  private headSpotR: THREE.SpotLight | null = null;
  private tailPoint: THREE.PointLight | null = null;
  private contactShadow: THREE.Mesh | null = null;

  private keys = new Set<string>();
  private steerAngle = 0;
  private wheelSpin = 0;
  private pitchTilt = 0;
  private rollTilt = 0;
  private speedMs = 0;
  private gear = 1;
  private rpmNorm = 0;
  private boosting = false;
  private drifting = false;
  private crashCooldown = 0;
  private camShake = 0;
  private chaseYawOffset = 0;
  private chaseDragActive = false;
  private chaseLastX = 0;
  private chasePos = new THREE.Vector3();
  private chaseLook = new THREE.Vector3();
  private chaseInit = false;
  private nightDefaultLights = false;

  // Smooth continuous twin triangle-strip tire skid ribbons (zero boxy gaps!)
  private skidPositions: Float32Array;
  private skidGeo: THREE.BufferGeometry;
  private skidMesh: THREE.Mesh;
  private skidSegIdx = 0;
  private lastRearL: THREE.Vector3 | null = null;
  private lastRearR: THREE.Vector3 | null = null;
  private skidTimer = 0;

  // Tire drift dust/smoke particles
  private smokeParticles: SmokeParticle[] = [];
  private smokeGeo: THREE.BufferGeometry;
  private smokeMat: THREE.PointsMaterial;
  private smokePoints: THREE.Points;
  private smokeTimer = 0;

  // Metallic crash spark burst particles
  private sparkParticles: SparkParticle[] = [];
  private sparkGeo: THREE.BufferGeometry;
  private sparkMat: THREE.PointsMaterial;
  private sparkPoints: THREE.Points;

  private audio = new CarAudioEngine();
  private canvas: HTMLCanvasElement;
  private houseBVH: HouseBVHSystem | null = null;
  private obstacles: WorldCollider[] = [];
  private touchControls: TouchControls | null = null;
  private glowSprite: THREE.CanvasTexture;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: () => void;
  private readonly onBlurBound: () => void;

  constructor(canvas: HTMLCanvasElement, scene: THREE.Scene) {
    this.canvas = canvas;
    this.group.name = 'mclaren_vehicle';
    this.group.add(this.chassisTilt);

    const sx = WORLD_CONFIG.mclarenSpawn.x;
    const sz = WORLD_CONFIG.mclarenSpawn.z;
    this.position.set(sx, getTerrainHeight(sx, sz), sz);
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
    scene.add(this.group);

    this.glowSprite = createSoftGlowSprite();

    // Continuous twin rubber skid ribbon BufferGeometry (2 tris per segment * 2 tires)
    this.skidPositions = new Float32Array(MAX_SKIDS * 2 * 6 * 3);
    this.skidGeo = new THREE.BufferGeometry();
    this.skidGeo.setAttribute('position', new THREE.BufferAttribute(this.skidPositions, 3));
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x161412,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.skidMesh = new THREE.Mesh(this.skidGeo, skidMat);
    this.skidMesh.frustumCulled = false;
    scene.add(this.skidMesh);

    // Drift dust / smoke puff system
    this.smokeGeo = new THREE.BufferGeometry();
    this.smokeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SMOKE * 3), 3));
    this.smokeMat = new THREE.PointsMaterial({
      map: this.glowSprite,
      color: 0xd8cfc2,
      size: 2.05,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    this.smokePoints = new THREE.Points(this.smokeGeo, this.smokeMat);
    this.smokePoints.frustumCulled = false;
    scene.add(this.smokePoints);

    // Metallic crash sparks system
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SPARKS * 3), 3));
    this.sparkMat = new THREE.PointsMaterial({
      map: this.glowSprite,
      color: 0xffb84d,
      size: 0.36,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.sparkPoints = new THREE.Points(this.sparkGeo, this.sparkMat);
    this.sparkPoints.frustumCulled = false;
    scene.add(this.sparkPoints);

    this.onKeyDownBound = (e) => {
      if (this.active && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      this.keys.add(e.code);
    };
    this.onKeyUpBound = (e) => this.keys.delete(e.code);
    this.onMouseDownBound = (e) => {
      if (!this.active || e.target !== this.canvas) return;
      this.chaseDragActive = true;
      this.chaseLastX = e.clientX;
    };
    this.onMouseMoveBound = (e) => {
      if (!this.active || !this.chaseDragActive) return;
      this.chaseYawOffset -= (e.clientX - this.chaseLastX) * 0.005;
      this.chaseLastX = e.clientX;
    };
    this.onMouseUpBound = () => {
      this.chaseDragActive = false;
    };
    this.onBlurBound = () => {
      this.keys.clear();
      this.chaseDragActive = false;
    };

    window.addEventListener('keydown', this.onKeyDownBound, { passive: false });
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  public async load(maxAnisotropy: number): Promise<void> {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(VEHICLE_ASSETS.mclaren);
    const root = gltf.scene;
    this.modelRoot = root;

    // Rotate 180 deg so the McLaren P1 GTR's true front nose faces +Z (forward!) and rear wing faces -Z (chase camera!)
    root.rotation.y = Math.PI;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    if (isFinite(box.min.y)) root.position.y -= box.min.y;
    root.updateMatrixWorld(true);

    const steerCandidates: THREE.Object3D[] = [];
    const wheelCandidates: THREE.Object3D[] = [];

    root.traverse((obj) => {
      if (obj.name.startsWith('STEER_')) steerCandidates.push(obj);
      else if (obj.name.startsWith('WHEEL_')) wheelCandidates.push(obj);

      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const nextMats: THREE.Material[] = [];

      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        const mn = std.name || '';
        if (std.map) std.map.anisotropy = Math.min(maxAnisotropy, 16);

        // Windshield / cockpit canopy glass
        if (mn === '.004') {
          const glass = new THREE.MeshPhysicalMaterial({
            name: mn,
            color: 0x26323e,
            roughness: 0.04,
            metalness: 0.15,
            clearcoat: 1.0,
            clearcoatRoughness: 0.02,
            transparent: true,
            opacity: 0.44,
            envMapIntensity: 2.2,
          });
          nextMats.push(glass);
          continue;
        }

        // White headlights (.031, .033)
        if (mn === '.031' || mn === '.033') {
          std.color.setHex(0xffffff);
          std.emissive.setHex(0xeef6ff);
          std.emissiveIntensity = 0.6;
          this.headLightMats.push(std);
          nextMats.push(std);
          continue;
        }

        // Volcano-red body racing trim (.030 is shared with front splitter stripe — keep it crisp painted trim, not neon!)
        if (mn === '.030') {
          const stripe = new THREE.MeshPhysicalMaterial({
            name: mn,
            color: 0xe63612,
            emissive: 0x500a00,
            emissiveIntensity: 0.18,
            metalness: 0.55,
            roughness: 0.18,
            clearcoat: 1.0,
            clearcoatRoughness: 0.04,
            envMapIntensity: 2.0,
          });
          nextMats.push(stripe);
          continue;
        }

        // Tire rubber (Material.006)
        if (mn === 'Material.006') {
          std.roughness = 0.88;
          std.metalness = 0.04;
          std.envMapIntensity = 0.45;
          nextMats.push(std);
          continue;
        }

        // Upgrade placeholder Blender purple ([0.3, 0, 0.7..0.8]) -> iconic McLaren Volcano Orange clearcoat!
        const c = std.color;
        if (c && Math.abs(c.r - 0.3) < 0.06 && c.g < 0.04 && c.b > 0.6) {
          const paint = new THREE.MeshPhysicalMaterial({
            name: mn,
            color: 0xe05218,
            metalness: 0.65,
            roughness: 0.18,
            clearcoat: 1.0,
            clearcoatRoughness: 0.04,
            envMapIntensity: 2.1,
          });
          nextMats.push(paint);
          continue;
        }

        // Glossy metallic clearcoat on primary livery textures & dark body panels
        if (mn === 'Material.005' || mn === '.017' || mn === '.036' || mn === '.037' || mn === '.034' || mn === '.028') {
          const glossy = new THREE.MeshPhysicalMaterial({
            name: mn,
            color: std.color.clone(),
            map: std.map ?? null,
            metalness: Math.max(0.55, std.metalness),
            roughness: Math.max(0.14, Math.min(0.32, std.roughness || 0.2)),
            clearcoat: 1.0,
            clearcoatRoughness: 0.05,
            envMapIntensity: 2.1,
          });
          nextMats.push(glossy);
          continue;
        }

        std.envMapIntensity = 1.05;
        nextMats.push(std);
      }

      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    });

    this.chassisTilt.add(root);
    this.chassisTilt.updateMatrixWorld(true);

    // Detect front steering pivots geometrically (positive Z inside chassisTilt = TRUE front nose!)
    const tmpPos = new THREE.Vector3();
    this.steerFront = [];
    for (const sc of steerCandidates) {
      sc.getWorldPosition(tmpPos);
      this.chassisTilt.worldToLocal(tmpPos);
      if (tmpPos.z > 0.1) this.steerFront.push(sc);
    }
    this.wheelSpinners = wheelCandidates.map((w) => ({ obj: w, sign: -1 }));

    // Dedicated glowing dual rear LED boomerang taillights positioned cleanly under the rear wing (z = -2.38!)
    const tailBarGeo = new THREE.BoxGeometry(0.46, 0.055, 0.06);
    for (const side of [-1, 1]) {
      const tMat = new THREE.MeshStandardMaterial({
        color: 0xff1a12,
        emissive: 0xff1810,
        emissiveIntensity: 1.2,
        roughness: 0.2,
      });
      this.tailLightMats.push(tMat);
      const tMesh = new THREE.Mesh(tailBarGeo, tMat);
      tMesh.position.set(side * 0.68, 0.69, -2.32);
      tMesh.rotation.z = side * 0.14;
      this.chassisTilt.add(tMesh);
    }

    // Subtle soft ground contact shadow directly under McLaren chassis
    const csGeo = new THREE.PlaneGeometry(2.65, 5.55);
    csGeo.rotateX(-Math.PI / 2);
    const csMat = new THREE.MeshBasicMaterial({
      map: this.glowSprite,
      color: 0x050506,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.contactShadow = new THREE.Mesh(csGeo, csMat);
    this.contactShadow.position.y = 0.04;
    this.group.add(this.contactShadow);

    // Real working twin headlights (SpotLights) & red taillight glow
    const spotL = new THREE.SpotLight(0xfff1d6, 0, 62, Math.PI / 4.2, 0.58, 1.3);
    spotL.position.set(0.68, 0.72, 2.15);
    spotL.target.position.set(0.55, -0.4, 24);
    const spotR = new THREE.SpotLight(0xfff1d6, 0, 62, Math.PI / 4.2, 0.58, 1.3);
    spotR.position.set(-0.68, 0.72, 2.15);
    spotR.target.position.set(-0.55, -0.4, 24);
    const tail = new THREE.PointLight(0xff2014, 0, 10, 2.0);
    tail.position.set(0, 0.62, -3.05);

    this.chassisTilt.add(spotL, spotL.target, spotR, spotR.target, tail);
    this.headSpotL = spotL;
    this.headSpotR = spotR;
    this.tailPoint = tail;

    this.setLights(this.nightDefaultLights, false);
  }

  public setTouchControls(touch: TouchControls): void {
    this.touchControls = touch;
  }

  public applyCameraDrag(dx: number): void {
    if (!this.active) return;
    this.chaseYawOffset -= dx * 0.0055;
  }

  public setWorldColliders(houseBVH: HouseBVHSystem, obstacles: WorldCollider[]): void {
    this.houseBVH = houseBVH;
    this.obstacles = obstacles;
  }

  public applyTimeOfDay(cfg: TimeOfDayConfig): void {
    this.nightDefaultLights = cfg.carLightsOn;
    this.setLights(cfg.carLightsOn, false);
  }

  private setLights(on: boolean, braking: boolean): void {
    this.headlightsOn = on;
    if (this.headSpotL && this.headSpotR) {
      this.headSpotL.intensity = on ? 26 : 0;
      this.headSpotR.intensity = on ? 26 : 0;
    }
    for (const m of this.headLightMats) {
      m.emissiveIntensity = on ? 8.5 : 0.45;
    }
    const brakeGlow = braking ? 9.5 : on ? 3.8 : 0.85;
    for (const m of this.tailLightMats) {
      m.emissiveIntensity = brakeGlow;
    }
    if (this.tailPoint) {
      this.tailPoint.intensity = braking ? 3.8 : on ? 1.8 : 0;
    }
  }

  public setDrivingActive(active: boolean): void {
    this.active = active;
    this.keys.clear();
    this.chaseDragActive = false;
    this.chaseInit = false;
    this.chaseYawOffset = 0;
    if (active) {
      this.audio.startDriving();
      this.setLights(this.nightDefaultLights || this.active, false);
    } else {
      this.audio.stopDriving();
      this.setLights(this.nightDefaultLights, false);
      this.lastRearL = null;
      this.lastRearR = null;
      // Park softly when exiting
      this.velocity.multiplyScalar(0.1);
      this.speedMs = 0;
    }
  }

  public getDriverExitPosition(): THREE.Vector3 {
    // Spawn player neatly outside driver's left door (+X local)
    const sideX = Math.cos(this.yaw) * 1.9;
    const sideZ = -Math.sin(this.yaw) * 1.9;
    const ex = this.position.x + sideX;
    const ez = this.position.z + sideZ;
    return new THREE.Vector3(ex, getTerrainHeight(ex, ez), ez);
  }

  public getDistanceTo(point: THREE.Vector3): number {
    return Math.hypot(point.x - this.position.x, point.z - this.position.z);
  }

  /**
   * Prevents the on-foot player from walking through the parked McLaren body.
   */
  public resolvePlayerCollision(pos: THREE.Vector3, playerRadius: number): void {
    const relX = pos.x - this.position.x;
    const relZ = pos.z - this.position.z;
    const cosY = Math.cos(-this.yaw);
    const sinY = Math.sin(-this.yaw);
    const localX = relX * cosY + relZ * sinY;
    const localZ = -relX * sinY + relZ * cosY;

    const halfW = 1.08;
    const halfL = 2.45;
    const cx = THREE.MathUtils.clamp(localX, -halfW, halfW);
    const cz = THREE.MathUtils.clamp(localZ, -halfL, halfL);
    const dx = localX - cx;
    const dz = localZ - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < playerRadius * playerRadius) {
      const dist = Math.sqrt(dSq) || 0.001;
      const push = playerRadius - dist;
      const lx = (dx / dist) * push;
      const lz = (dz / dist) * push;
      const cosW = Math.cos(this.yaw);
      const sinW = Math.sin(this.yaw);
      pos.x += lx * cosW + lz * sinW;
      pos.z += -lx * sinW + lz * cosW;
    }
  }

  public getTelemetry(): VehicleTelemetry {
    return {
      speedKmh: Math.round(Math.abs(this.speedMs) * 3.6),
      gear: this.gear,
      rpmNorm: this.rpmNorm,
      boosting: this.boosting,
      drifting: this.drifting,
      headlightsOn: this.headlightsOn,
    };
  }

  private spawnSparks(wx: number, wy: number, wz: number, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.sparkParticles.length >= MAX_SPARKS) this.sparkParticles.shift();
      this.sparkParticles.push({
        x: wx,
        y: wy + 0.35 + Math.random() * 0.4,
        z: wz,
        vx: (Math.random() - 0.5) * 14,
        vy: 3.0 + Math.random() * 7.5,
        vz: (Math.random() - 0.5) * 14,
        life: 0.45 + Math.random() * 0.35,
      });
    }
  }

  private appendRibbonQuad(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    rx: number,
    rz: number,
  ): void {
    const hw = 0.16;
    const base = this.skidSegIdx * 18; // 6 vertices * 3 floats
    const ax0 = p0.x - rx * hw;
    const az0 = p0.z - rz * hw;
    const bx0 = p0.x + rx * hw;
    const bz0 = p0.z + rz * hw;
    const ax1 = p1.x - rx * hw;
    const az1 = p1.z - rz * hw;
    const bx1 = p1.x + rx * hw;
    const bz1 = p1.z + rz * hw;
    const arr = this.skidPositions;
    // Tri 1
    arr[base] = ax0; arr[base + 1] = p0.y; arr[base + 2] = az0;
    arr[base + 3] = bx0; arr[base + 4] = p0.y; arr[base + 5] = bz0;
    arr[base + 6] = bx1; arr[base + 7] = p1.y; arr[base + 8] = bz1;
    // Tri 2
    arr[base + 9] = ax0; arr[base + 10] = p0.y; arr[base + 11] = az0;
    arr[base + 12] = bx1; arr[base + 13] = p1.y; arr[base + 14] = bz1;
    arr[base + 15] = ax1; arr[base + 16] = p1.y; arr[base + 17] = az1;
    this.skidSegIdx = (this.skidSegIdx + 1) % (MAX_SKIDS * 2);
  }

  private spawnDriftEffects(dt: number, fwdX: number, fwdZ: number, rightX: number, rightZ: number): void {
    this.skidTimer += dt;
    this.smokeTimer += dt;

    const rearX = this.position.x - fwdX * 1.32;
    const rearZ = this.position.z - fwdZ * 1.32;
    const curL = new THREE.Vector3(rearX + rightX * 0.78, 0, rearZ + rightZ * 0.78);
    curL.y = getTerrainHeight(curL.x, curL.z) + 0.04;
    const curR = new THREE.Vector3(rearX - rightX * 0.78, 0, rearZ - rightZ * 0.78);
    curR.y = getTerrainHeight(curR.x, curR.z) + 0.04;

    if (this.skidTimer >= 0.022) {
      this.skidTimer = 0;
      if (this.lastRearL && this.lastRearR) {
        const dL = this.lastRearL.distanceTo(curL);
        if (dL > 0.05 && dL < 3.0) {
          this.appendRibbonQuad(this.lastRearL, curL, rightX, rightZ);
          this.appendRibbonQuad(this.lastRearR, curR, rightX, rightZ);
          this.skidGeo.attributes.position.needsUpdate = true;
        }
      }
      this.lastRearL = curL.clone();
      this.lastRearR = curR.clone();
    }

    if (this.smokeTimer >= 0.025) {
      this.smokeTimer = 0;
      for (const pt of [curL, curR]) {
        if (this.smokeParticles.length >= MAX_SMOKE) this.smokeParticles.shift();
        this.smokeParticles.push({
          x: pt.x + (Math.random() - 0.5) * 0.25,
          y: pt.y + 0.22,
          z: pt.z + (Math.random() - 0.5) * 0.25,
          vx: (Math.random() - 0.5) * 1.6,
          vy: 0.7 + Math.random() * 1.1,
          vz: (Math.random() - 0.5) * 1.6,
          life: 0,
          maxLife: 0.75 + Math.random() * 0.45,
        });
      }
    }
  }

  private handleCrash(hitX: number, hitZ: number, nx: number, nz: number, impactSpeed: number): void {
    // Bounce & momentum loss
    const vn = this.velocity.x * nx + this.velocity.z * nz;
    if (vn < 0) {
      this.velocity.x -= 1.42 * vn * nx;
      this.velocity.z -= 1.42 * vn * nz;
      this.velocity.multiplyScalar(0.55);
    }
    const strength = THREE.MathUtils.clamp(impactSpeed / 22, 0.25, 1.0);
    if (this.crashCooldown <= 0 && impactSpeed > 3.2) {
      this.crashCooldown = 0.28;
      this.camShake = Math.min(1.0, this.camShake + strength * 0.85);
      this.spawnSparks(hitX, this.position.y, hitZ, Math.round(12 + strength * 22));
      this.audio.playCrash(strength);
    }
  }

  public update(dt: number, camera: THREE.PerspectiveCamera): void {
    const clampedDt = Math.min(dt, 0.05);
    if (this.crashCooldown > 0) this.crashCooldown = Math.max(0, this.crashCooldown - clampedDt);
    if (this.camShake > 0) this.camShake = Math.max(0, this.camShake - clampedDt * 2.8);

    // Update particles even when parked so sparks/smoke settle naturally
    this.updateParticles(clampedDt);

    if (!this.active) {
      // Gently settle chassis when parked
      const gy = getTerrainHeight(this.position.x, this.position.z);
      this.position.y = gy;
      this.group.position.copy(this.position);
      this.alignToTerrainSlope(clampedDt);
      this.audio.update(0, 0, false, 0);
      return;
    }

    const tc = this.touchControls?.state;
    const throttle = (this.keys.has('KeyW') || this.keys.has('ArrowUp') || tc?.gas ? 1 : 0);
    const brakeRev = (this.keys.has('KeyS') || this.keys.has('ArrowDown') || tc?.brake ? 1 : 0);
    const kbSteer =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);
    const touchSteer = tc && Math.abs(tc.moveX) > 0.1 ? -tc.moveX : 0;
    const steerIn = kbSteer !== 0 ? kbSteer : touchSteer;
    const handbrake = this.keys.has('Space') || Boolean(tc?.drift);
    this.boosting =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || Boolean(tc?.nitro)) &&
      throttle > 0 &&
      !handbrake;

    // Speed-sensitive steering angle (front wheels visibly turn!)
    const absSpeed = Math.abs(this.speedMs);
    const steerCap = THREE.MathUtils.lerp(0.56, 0.24, Math.min(1, absSpeed / 36));
    const targetSteer = steerIn * steerCap;
    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, targetSteer, 1 - Math.exp(-9.5 * clampedDt));

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    // Decompose velocity into forward & lateral components for realistic drifting!
    let vFwd = this.velocity.x * fwdX + this.velocity.z * fwdZ;
    let vLat = this.velocity.x * rightX + this.velocity.z * rightZ;

    // Engine acceleration / braking / turbo boost
    const topSpeed = this.boosting ? MAX_BOOST_SPEED : MAX_SPEED;
    const engineAccel = this.boosting ? 29.0 : 18.5;
    if (throttle > 0) {
      const falloff = Math.max(0.28, 1 - Math.max(0, vFwd) / topSpeed);
      vFwd += engineAccel * falloff * clampedDt;
    } else if (brakeRev > 0) {
      if (vFwd > 1.2) {
        vFwd -= 26.0 * clampedDt;
      } else {
        vFwd -= 11.5 * clampedDt;
      }
    } else {
      // Natural rolling + aero drag
      vFwd *= Math.exp(-1.15 * clampedDt);
    }

    if (handbrake) {
      vFwd *= Math.exp(-1.9 * clampedDt);
    }

    vFwd = THREE.MathUtils.clamp(vFwd, MAX_REVERSE, topSpeed);

    // Yaw turn rate + rear-grip drop when handbrake drifting!
    const dirSign = vFwd >= -0.2 ? 1 : -1;
    const turnGain = handbrake ? 2.55 : 1.75;
    const speedFactor = THREE.MathUtils.clamp(Math.abs(vFwd) / 6.5, 0, 1);
    const yawRate = this.steerAngle * turnGain * speedFactor * dirSign * 1.45;
    this.yaw += yawRate * clampedDt;

    // Lateral tire grip (tight normal grip vs silky tail-out drift on Space!)
    const lateralGrip = handbrake ? 1.55 : 7.8;
    vLat *= Math.exp(-lateralGrip * clampedDt);

    // Reconstruct world velocity using new heading
    const nFwdX = Math.sin(this.yaw);
    const nFwdZ = Math.cos(this.yaw);
    const nRightX = Math.cos(this.yaw);
    const nRightZ = -Math.sin(this.yaw);

    this.velocity.x = nFwdX * vFwd + nRightX * vLat;
    this.velocity.z = nFwdZ * vFwd + nRightZ * vLat;
    this.speedMs = vFwd;

    // Drift detection (visual smoke, skid marks & tire screech SFX)
    const slipRatio = Math.abs(vLat);
    this.drifting = (handbrake || slipRatio > 3.2) && Math.hypot(this.velocity.x, this.velocity.z) > 4.2;
    if (this.drifting) {
      this.spawnDriftEffects(clampedDt, nFwdX, nFwdZ, nRightX, nRightZ);
    } else {
      this.lastRearL = null;
      this.lastRearR = null;
    }

    // Move & resolve collisions
    this.position.x += this.velocity.x * clampedDt;
    this.position.z += this.velocity.z * clampedDt;

    // 1. Tree, Rock, Fence & Lantern Colliders
    const carRadius = 1.65;
    for (const c of this.obstacles) {
      if (c.kind !== 'cylinder') continue;
      const dx = this.position.x - c.x;
      const dz = this.position.z - c.z;
      const d = Math.hypot(dx, dz);
      const minDist = carRadius + c.radius;
      if (d < minDist) {
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        const impact = Math.hypot(this.velocity.x, this.velocity.z);
        this.position.x += nx * (minDist - d);
        this.position.z += nz * (minDist - d);
        this.handleCrash(c.x + nx * c.radius, c.z + nz * c.radius, nx, nz, impact);
      }
    }

    // 2. Mesh-Accurate House BVH Wall/Stilt Colliders!
    if (this.houseBVH) {
      const hit = this.houseBVH.collideVehicleCircle(this.position.x, this.position.y, this.position.z, 1.58, 1.15);
      if (hit.hit) {
        const pLen = Math.hypot(hit.pushX, hit.pushZ) || 1;
        const impact = Math.hypot(this.velocity.x, this.velocity.z);
        this.position.x += hit.pushX;
        this.position.z += hit.pushZ;
        this.handleCrash(hit.hitX, hit.hitZ, hit.pushX / pLen, hit.pushZ / pLen, impact);
      }
    }

    // Keep out of deep lake & inside playable valley ring
    if (getLakeFactor(this.position.x, this.position.z) > 0.38) {
      const ox = this.position.x - WORLD_CONFIG.lakeCenter.x;
      const oz = this.position.z - WORLD_CONFIG.lakeCenter.z;
      const len = Math.hypot(ox, oz) || 1;
      this.position.x += (ox / len) * 0.45;
      this.position.z += (oz / len) * 0.45;
      this.velocity.multiplyScalar(0.5);
    }
    const worldR = Math.hypot(this.position.x, this.position.z);
    if (worldR > WORLD_CONFIG.playableRadius - 4) {
      const s = (WORLD_CONFIG.playableRadius - 4) / worldR;
      this.position.x *= s;
      this.position.z *= s;
      this.velocity.multiplyScalar(0.4);
    }

    // Ground on terrain surface smoothly
    this.position.y = getTerrainHeight(this.position.x, this.position.z);
    this.group.position.copy(this.position);
    this.alignToTerrainSlope(clampedDt);

    // Wheel spin & true front steering visual rotation
    this.wheelSpin += (vFwd / WHEEL_RADIUS) * clampedDt;
    for (const sc of this.steerFront) sc.rotation.y = this.steerAngle;
    for (const ws of this.wheelSpinners) ws.obj.rotation.x = this.wheelSpin * ws.sign;

    // Dynamic chassis squat/dive/body-roll suspension feel
    const targetPitch = throttle > 0 ? (this.boosting ? -0.042 : -0.024) : brakeRev > 0 ? 0.032 : 0;
    const targetRoll = THREE.MathUtils.clamp(-yawRate * 0.038, -0.075, 0.075);
    this.pitchTilt = THREE.MathUtils.lerp(this.pitchTilt, targetPitch, 1 - Math.exp(-8 * clampedDt));
    this.rollTilt = THREE.MathUtils.lerp(this.rollTilt, targetRoll, 1 - Math.exp(-8 * clampedDt));
    this.chassisTilt.rotation.set(this.pitchTilt, 0, this.rollTilt);

    // Automatic 6-speed gearbox & RPM curve
    const absSpd = Math.abs(vFwd);
    let g = 1;
    for (let i = 1; i <= 6; i++) {
      if (absSpd >= GEAR_THRESHOLDS[i - 1]) g = i;
    }
    this.gear = g;
    const lo = GEAR_THRESHOLDS[g - 1];
    const hi = GEAR_THRESHOLDS[g] || 62;
    this.rpmNorm = THREE.MathUtils.clamp(0.16 + ((absSpd - lo) / Math.max(1, hi - lo)) * 0.84, 0.16, 1.0);

    // Brake lights glow bright red on braking / handbrake
    this.setLights(this.headlightsOn, brakeRev > 0 || handbrake);

    // Procedural Web Audio engine, turbo & tire screech!
    this.audio.update(this.rpmNorm, throttle, this.boosting, this.drifting ? Math.min(1, slipRatio / 10 + (handbrake ? 0.5 : 0)) : 0);

    // Dynamic Third-Person Chase Camera (auto-recenters, widens FOV on Turbo Boost, shakes on impact!)
    if (!this.chaseDragActive) {
      this.chaseYawOffset *= Math.exp(-2.8 * clampedDt);
    }
    const chaseYaw = this.yaw + this.chaseYawOffset;
    const camDist = 6.9 + Math.min(1.8, absSpd * 0.04) + (this.boosting ? 0.85 : 0);
    const camHeight = 2.45 + Math.min(0.45, absSpd * 0.01);
    const desiredPos = new THREE.Vector3(
      this.position.x - Math.sin(chaseYaw) * camDist,
      this.position.y + camHeight,
      this.position.z - Math.cos(chaseYaw) * camDist,
    );
    const camGround = getTerrainHeight(desiredPos.x, desiredPos.z);
    if (desiredPos.y < camGround + 0.85) desiredPos.y = camGround + 0.85;

    const desiredLook = new THREE.Vector3(
      this.position.x + Math.sin(this.yaw) * 2.2,
      this.position.y + 1.08,
      this.position.z + Math.cos(this.yaw) * 2.2,
    );

    if (!this.chaseInit) {
      this.chasePos.copy(desiredPos);
      this.chaseLook.copy(desiredLook);
      this.chaseInit = true;
    } else {
      const alpha = 1 - Math.exp(-9.2 * clampedDt);
      this.chasePos.lerp(desiredPos, alpha);
      this.chaseLook.lerp(desiredLook, 1 - Math.exp(-12.5 * clampedDt));
    }

    // Impact + turbo speed shake
    const boostShake = this.boosting ? 0.032 : 0;
    const shakeMag = this.camShake * 0.34 + boostShake;
    camera.position.set(
      this.chasePos.x + (Math.random() - 0.5) * shakeMag,
      this.chasePos.y + (Math.random() - 0.5) * shakeMag,
      this.chasePos.z + (Math.random() - 0.5) * shakeMag,
    );
    camera.lookAt(this.chaseLook);

    // Subtle dynamic FOV surge during high-speed Turbo Boost
    const targetFov = 52 + Math.min(9, absSpd * 0.16) + (this.boosting ? 8.5 : 0);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-6.5 * clampedDt));
      camera.updateProjectionMatrix();
    }
  }

  private alignToTerrainSlope(dt: number): void {
    const n = getTerrainNormal(this.position.x, this.position.z);
    const up = new THREE.Vector3(0, 1, 0);
    const slopeQuat = new THREE.Quaternion().setFromUnitVectors(up, n);
    const yawQuat = new THREE.Quaternion().setFromAxisAngle(up, this.yaw);
    const targetQuat = slopeQuat.multiply(yawQuat);
    this.group.quaternion.slerp(targetQuat, 1 - Math.exp(-10 * dt));
  }

  private updateParticles(dt: number): void {
    // Drift smoke puffs
    const sAttr = this.smokeGeo.attributes.position as THREE.BufferAttribute;
    for (let i = this.smokeParticles.length - 1; i >= 0; i--) {
      const p = this.smokeParticles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.smokeParticles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= Math.exp(-2.2 * dt);
      p.vz *= Math.exp(-2.2 * dt);
    }
    for (let i = 0; i < MAX_SMOKE; i++) {
      if (i < this.smokeParticles.length) {
        const p = this.smokeParticles[i];
        sAttr.setXYZ(i, p.x, p.y, p.z);
      } else {
        sAttr.setXYZ(i, 0, -999, 0);
      }
    }
    sAttr.needsUpdate = true;

    // Crash sparks
    const kAttr = this.sparkGeo.attributes.position as THREE.BufferAttribute;
    for (let i = this.sparkParticles.length - 1; i >= 0; i--) {
      const p = this.sparkParticles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.sparkParticles.splice(i, 1);
        continue;
      }
      p.vy -= 18 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
    }
    for (let i = 0; i < MAX_SPARKS; i++) {
      if (i < this.sparkParticles.length) {
        const p = this.sparkParticles[i];
        kAttr.setXYZ(i, p.x, p.y, p.z);
      } else {
        kAttr.setXYZ(i, 0, -999, 0);
      }
    }
    kAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.audio.dispose();
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.skidMesh.geometry.dispose();
    (this.skidMesh.material as THREE.Material).dispose();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    this.glowSprite.dispose();
    this.contactShadow?.geometry.dispose();
    void this.modelRoot;
  }
}
