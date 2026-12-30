import * as THREE from 'three';
import { WORLD_CONFIG } from '../config';
import type { AnimationName, WorldCollider } from '../types';
import type { McLarenController } from '../vehicle/mclarenController';
import type { TouchControls } from '../ui/touchControls';
import { isTouchDevice } from '../utils/mobile';
import type { HouseBVHSystem } from '../world/houseCollider';
import { getWalkableHeight } from '../world/terrain';
import type { LoadedCharacter } from './characterManager';

const WALK_SPEED = 2.65;
const RUN_SPEED = 6.15;
const STRAFE_WALK_SPEED = 2.4;
const STRAFE_RUN_SPEED = 4.6;
const GRAVITY = -23.0;
const JUMP_VEL_STANDING = 8.4;
const JUMP_VEL_RUNNING = 9.5;
const COYOTE_TIME = 0.12;
const JUMP_BUFFER_TIME = 0.12;
const WATER_SLOW_DEPTH = 0.18;
const WATER_MAX_DEPTH = 0.72;

function shortestAngleDiff(current: number, target: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class ThirdPersonController {
  public position = new THREE.Vector3(
    WORLD_CONFIG.spawnPoint.x,
    getWalkableHeight(WORLD_CONFIG.spawnPoint.x, WORLD_CONFIG.spawnPoint.z),
    WORLD_CONFIG.spawnPoint.z,
  );
  public facingYaw = Math.PI;
  public velocity = new THREE.Vector3();
  public cameraYaw = Math.PI;
  public cameraPitch = 0.24;
  public cameraDistance = 5.4;
  public pointerLocked = false;
  public grounded = true;
  public inWater = false;

  private active = false;
  private character: LoadedCharacter | null = null;
  private keys = new Set<string>();
  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private jumpStateTimer = 0;
  private isJumping = false;
  private smoothedCameraPos = new THREE.Vector3();
  private smoothedLookAt = new THREE.Vector3();
  private cameraInitialized = false;
  private canvas: HTMLCanvasElement;
  private colliders: WorldCollider[] = [];
  private houseBVH: HouseBVHSystem | null = null;
  private vehicle: McLarenController | null = null;
  private touchControls: TouchControls | null = null;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: () => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onPointerLockChangeBound: () => void;
  private readonly onBlurBound: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.onKeyDownBound = (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && this.active) {
        e.preventDefault();
      }
      this.keys.add(e.code);
      if (e.code === 'Space' && this.active) {
        this.jumpBufferTimer = JUMP_BUFFER_TIME;
      }
    };
    this.onKeyUpBound = (e) => this.keys.delete(e.code);
    this.onMouseMoveBound = (e) => {
      if (!this.active) return;
      if (this.pointerLocked) {
        this.cameraYaw -= e.movementX * 0.0028;
        this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + e.movementY * 0.0028, -0.22, 1.12);
      } else if (this.dragging) {
        const dx = e.clientX - this.lastPointerX;
        const dy = e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        this.cameraYaw -= dx * 0.0052;
        this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + dy * 0.0046, -0.22, 1.12);
      }
    };
    this.onMouseDownBound = (e) => {
      if (!this.active || e.target !== this.canvas) return;
      this.dragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (e.button === 0 && !isTouchDevice() && !this.pointerLocked && document.pointerLockElement !== this.canvas) {
        try {
          const maybePromise = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
          if (maybePromise && typeof maybePromise.catch === 'function') maybePromise.catch(() => {});
        } catch {
          // fallback to drag orbit
        }
      }
    };
    this.onMouseUpBound = () => {
      this.dragging = false;
    };
    this.onWheelBound = (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.cameraDistance = THREE.MathUtils.clamp(this.cameraDistance + e.deltaY * 0.0055, 2.2, 12.5);
    };
    this.onPointerLockChangeBound = () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
    };
    this.onBlurBound = () => {
      this.keys.clear();
      this.dragging = false;
    };

    window.addEventListener('keydown', this.onKeyDownBound, { passive: false });
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    window.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    this.canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  public setTouchControls(touch: TouchControls): void {
    this.touchControls = touch;
  }

  public applyCameraDrag(dx: number, dy: number): void {
    if (!this.active) return;
    this.cameraYaw -= dx * 0.0058;
    this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + dy * 0.0048, -0.22, 1.12);
  }

  public setColliders(colliders: WorldCollider[], houseBVH?: HouseBVHSystem, vehicle?: McLarenController): void {
    this.colliders = colliders;
    if (houseBVH) this.houseBVH = houseBVH;
    if (vehicle) this.vehicle = vehicle;
  }

  public teleportTo(pos: THREE.Vector3): void {
    this.position.copy(pos);
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.isJumping = false;
    this.cameraInitialized = false;
    if (this.character) {
      this.character.root.position.copy(pos);
    }
  }

  public attachCharacter(character: LoadedCharacter, resetPose = false): void {
    this.character = character;
    if (resetPose) {
      const groundY = getWalkableHeight(WORLD_CONFIG.spawnPoint.x, WORLD_CONFIG.spawnPoint.z);
      this.position.set(WORLD_CONFIG.spawnPoint.x, groundY, WORLD_CONFIG.spawnPoint.z);
      this.velocity.set(0, 0, 0);
      this.facingYaw = Math.PI;
      this.cameraYaw = Math.PI;
      this.cameraPitch = 0.24;
      this.cameraDistance = 5.4;
      this.grounded = true;
      this.isJumping = false;
      this.cameraInitialized = false;
    }
    character.root.position.copy(this.position);
    character.root.rotation.set(0, this.facingYaw, 0);
    character.play('Idle', { fadeDuration: 0.15 });
  }

  public setActive(active: boolean): void {
    this.active = active;
    if (!active) {
      this.keys.clear();
      this.dragging = false;
      if (document.pointerLockElement === this.canvas) document.exitPointerLock?.();
    } else {
      this.cameraInitialized = false;
    }
  }

  public getDesiredCameraPose(outPos: THREE.Vector3, outLook: THREE.Vector3): void {
    const height = this.character?.meta.heightMeters ?? 1.72;
    const pivotY = this.position.y + height * 0.8;
    const cosP = Math.cos(this.cameraPitch);
    const sinP = Math.sin(this.cameraPitch);
    const forwardX = Math.sin(this.cameraYaw);
    const forwardZ = Math.cos(this.cameraYaw);

    outLook.set(this.position.x, pivotY, this.position.z);
    outPos.set(
      this.position.x - forwardX * cosP * this.cameraDistance,
      pivotY + sinP * this.cameraDistance + 0.32,
      this.position.z - forwardZ * cosP * this.cameraDistance,
    );

    const camGround = getWalkableHeight(outPos.x, outPos.z);
    if (outPos.y < camGround + 0.65) outPos.y = camGround + 0.65;
  }

  private getSurfaceHeight(x: number, feetY: number, z: number): number {
    const terrainY = getWalkableHeight(x, z);
    if (!this.houseBVH) return terrainY;
    // Raycast against actual house floors, stairs, porches & balconies (supports stepping up stairs up to 0.72m!)
    const houseY = this.houseBVH.sampleFloorY(x, feetY, z, 0.72, 16.0);
    if (houseY !== null && houseY >= terrainY - 0.1) {
      return houseY;
    }
    return terrainY;
  }

  private resolveHorizontalCollisions(radius: number, charHeight: number): void {
    const prevX = this.position.x;
    const prevZ = this.position.z;
    const y = this.position.y;

    // 1. Cylinder obstacles (real tree trunks, scanned rocks, fences, firepit, lantern posts)
    for (const c of this.colliders) {
      if (y > c.maxY - 0.1) continue;
      if (c.kind === 'cylinder') {
        const dx = this.position.x - c.x;
        const dz = this.position.z - c.z;
        const dist = Math.hypot(dx, dz);
        const minDist = radius + c.radius;
        if (dist < minDist) {
          if (dist > 1e-4) {
            const push = minDist - dist;
            this.position.x += (dx / dist) * push;
            this.position.z += (dz / dist) * push;
          } else {
            this.position.x += minDist;
          }
        }
      }
    }

    // 2. Mesh-accurate House BVH walls, stilts & railings (doorways & stairs remain wide open!)
    if (this.houseBVH) {
      this.houseBVH.resolveCapsule(this.position, radius, charHeight, 0.56);
    }

    // 3. Parked McLaren body collision so player walks up cleanly beside driver's door
    if (this.vehicle) {
      this.vehicle.resolvePlayerCollision(this.position, radius);
    }

    // World boundary soft containment
    const r = Math.hypot(this.position.x, this.position.z);
    if (r > WORLD_CONFIG.playableRadius) {
      const s = WORLD_CONFIG.playableRadius / r;
      this.position.x *= s;
      this.position.z *= s;
    }

    // Deep-water resistance
    const bedY = getWalkableHeight(this.position.x, this.position.z);
    if (WORLD_CONFIG.waterLevel - bedY > WATER_MAX_DEPTH) {
      const prevDepth = WORLD_CONFIG.waterLevel - getWalkableHeight(prevX, prevZ);
      if (prevDepth <= WATER_MAX_DEPTH + 0.05) {
        this.position.x = prevX;
        this.position.z = prevZ;
      } else {
        const ox = this.position.x - WORLD_CONFIG.lakeCenter.x;
        const oz = this.position.z - WORLD_CONFIG.lakeCenter.z;
        const len = Math.hypot(ox, oz) || 1;
        this.position.x += (ox / len) * 0.25;
        this.position.z += (oz / len) * 0.25;
      }
    }
  }

  public update(dt: number, camera: THREE.PerspectiveCamera): void {
    const char = this.character;
    if (!char || !this.active) return;
    const clampedDt = Math.min(dt, 0.05);

    const tc = this.touchControls?.state;
    const touchActive = Boolean(tc && tc.magnitude > 0.12);

    const kbFwd =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const kbRight =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);

    const moveFwd = touchActive ? tc!.moveY : kbFwd;
    const moveRight = touchActive ? tc!.moveX : kbRight;
    const wantSprint =
      this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || Boolean(touchActive && tc!.sprint);
    const wantTurnL = this.keys.has('KeyQ');
    const wantTurnR = this.keys.has('KeyE');

    if (this.touchControls?.consumeJump()) {
      this.jumpBufferTimer = JUMP_BUFFER_TIME;
    }

    const camFwdX = Math.sin(this.cameraYaw);
    const camFwdZ = Math.cos(this.cameraYaw);
    const camRightX = -camFwdZ;
    const camRightZ = camFwdX;

    let inputX = camFwdX * moveFwd + camRightX * moveRight;
    let inputZ = camFwdZ * moveFwd + camRightZ * moveRight;
    const inputLen = Math.hypot(inputX, inputZ);
    const hasInput = inputLen > 0.05;
    if (hasInput) {
      inputX /= inputLen;
      inputZ /= inputLen;
    }
    const isPureStrafe = !touchActive && hasInput && moveFwd === 0 && moveRight !== 0;

    const surfaceNow = this.getSurfaceHeight(this.position.x, this.position.y, this.position.z);
    const waterDepth = WORLD_CONFIG.waterLevel - surfaceNow;
    this.inWater = waterDepth > WATER_SLOW_DEPTH;
    const waterFactor = this.inWater ? THREE.MathUtils.clamp(1 - waterDepth * 0.45, 0.62, 1.0) : 1.0;

    let targetSpeed = 0;
    if (hasInput) {
      targetSpeed =
        (isPureStrafe
          ? wantSprint
            ? STRAFE_RUN_SPEED
            : STRAFE_WALK_SPEED
          : wantSprint
            ? RUN_SPEED
            : WALK_SPEED) * waterFactor;
    }

    const tVel = 1 - Math.exp(-(hasInput ? 11.5 : 10.5) * clampedDt);
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, inputX * targetSpeed, tVel);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, inputZ * targetSpeed, tVel);

    if (this.grounded) this.coyoteTimer = COYOTE_TIME;
    else this.coyoteTimer = Math.max(0, this.coyoteTimer - clampedDt);
    if (this.jumpBufferTimer > 0) this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - clampedDt);

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0 && !this.isJumping) {
      const sprinting = wantSprint && hasInput && !isPureStrafe;
      this.velocity.y = sprinting ? JUMP_VEL_RUNNING : JUMP_VEL_STANDING;
      this.grounded = false;
      this.isJumping = true;
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      this.jumpStateTimer = 0;
      char.play(sprinting ? 'RunningJump' : 'Jump', {
        fadeDuration: 0.14,
        loopOnce: true,
        timeScale: sprinting ? 1.0 : 1.15,
        forceRestart: true,
      });
    }

    if (!this.grounded) {
      this.velocity.y += GRAVITY * clampedDt;
      this.jumpStateTimer += clampedDt;
    }

    const prevX = this.position.x;
    const prevZ = this.position.z;

    this.position.x += this.velocity.x * clampedDt;
    this.position.z += this.velocity.z * clampedDt;
    this.position.y += this.velocity.y * clampedDt;

    this.resolveHorizontalCollisions(char.meta.capsuleRadius, char.meta.heightMeters);

    if (WORLD_CONFIG.waterLevel - this.getSurfaceHeight(this.position.x, this.position.y, this.position.z) > WATER_MAX_DEPTH) {
      this.position.x = prevX;
      this.position.z = prevZ;
    }

    const surfaceY = this.getSurfaceHeight(this.position.x, this.position.y, this.position.z);
    if (this.position.y <= surfaceY) {
      this.position.y = surfaceY;
      if (this.velocity.y <= 0) {
        this.velocity.y = 0;
        if (this.isJumping && this.jumpStateTimer > 0.16) this.isJumping = false;
        this.grounded = true;
      }
    } else if (this.position.y - surfaceY < 0.34 && this.velocity.y <= 0 && !this.isJumping) {
      // Smoothly follow downward stairs & rolling hills
      this.position.y = surfaceY;
      this.velocity.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (hasInput) {
      const targetYaw = isPureStrafe ? this.cameraYaw : Math.atan2(inputX, inputZ);
      const diff = shortestAngleDiff(this.facingYaw, targetYaw);
      this.facingYaw += diff * (1 - Math.exp(-(isPureStrafe ? 10.5 : 9.2) * clampedDt));
    } else if (wantTurnL || wantTurnR) {
      const dir = wantTurnL ? 1 : -1;
      this.facingYaw += dir * 2.1 * clampedDt;
      this.cameraYaw += dir * 2.1 * clampedDt;
    }

    if (!this.isJumping && this.grounded) {
      const meta = char.meta;
      if (!hasInput && horizSpeed < 0.28) {
        if (wantTurnL) char.play('LeftTurn', { fadeDuration: 0.2, timeScale: 1.0 });
        else if (wantTurnR) char.play('RightTurn', { fadeDuration: 0.2, timeScale: 1.0 });
        else char.play('Idle', { fadeDuration: 0.2, timeScale: 1.0 });
      } else if (isPureStrafe) {
        const clip: AnimationName = moveRight < 0 ? (wantSprint ? 'LeftStrafe' : 'LeftStrafeWalk') : (wantSprint ? 'RightStrafe' : 'RightStrafeWalk');
        const nat = wantSprint ? meta.naturalStrafeRunSpeed : meta.naturalStrafeWalkSpeed;
        char.play(clip, { fadeDuration: 0.2, timeScale: THREE.MathUtils.clamp(horizSpeed / nat, 0.85, 1.45) });
      } else if (wantSprint) {
        char.play('Run', { fadeDuration: 0.2, timeScale: THREE.MathUtils.clamp(horizSpeed / meta.naturalRunSpeed, 0.9, 1.65) });
      } else {
        char.play('Walk', { fadeDuration: 0.2, timeScale: THREE.MathUtils.clamp(horizSpeed / meta.naturalWalkSpeed, 0.85, 1.6) });
      }
    }

    char.root.position.copy(this.position);
    char.root.rotation.set(0, this.facingYaw, 0);
    char.update(clampedDt);

    // Smooth camera (resets cleanly to 50° FOV on foot)
    if (Math.abs(camera.fov - 50) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, 50, 1 - Math.exp(-8 * clampedDt));
      camera.updateProjectionMatrix();
    }

    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();
    this.getDesiredCameraPose(desiredPos, desiredLook);

    if (!this.cameraInitialized) {
      this.smoothedCameraPos.copy(desiredPos);
      this.smoothedLookAt.copy(desiredLook);
      this.cameraInitialized = true;
    } else {
      const followAlpha = 1 - Math.exp(-10.5 * clampedDt);
      this.smoothedCameraPos.lerp(desiredPos, followAlpha);
      this.smoothedLookAt.lerp(desiredLook, followAlpha);
    }

    camera.position.copy(this.smoothedCameraPos);
    camera.lookAt(this.smoothedLookAt);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    window.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.removeEventListener('blur', this.onBlurBound);
  }
}
