import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CHARACTERS, CHARACTER_ORDER } from '../config';
import type { AnimationName, CharacterId, CharacterMeta } from '../types';

export interface ActiveClipResult {
  requested: AnimationName;
  resolved: AnimationName;
  isFallback: boolean;
}

export interface LoadedCharacter {
  meta: CharacterMeta;
  root: THREE.Group;
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Map<AnimationName, THREE.AnimationAction>;
  clips: Map<AnimationName, THREE.AnimationClip>;
  hipBone: THREE.Object3D | null;
  restHipPos: THREE.Vector3;
  activeClip: ActiveClipResult;
  currentAction: THREE.AnimationAction | null;
  play: (
    name: AnimationName,
    options?: { fadeDuration?: number; loopOnce?: boolean; timeScale?: number; forceRestart?: boolean },
  ) => ActiveClipResult;
  lockRootMotion: () => void;
  update: (dt: number) => void;
  dispose: () => void;
}

const CROSSFADE_DEFAULT = 0.2;

/**
 * Strips horizontal root-motion drift directly from the root/hips bone's VectorKeyframeTrack
 * so loops, blends, and crossfades stay 100% locked to the physics capsule.
 */
function sanitizeClipRootMotion(
  clip: THREE.AnimationClip,
  meta: CharacterMeta,
  restHipPos: THREE.Vector3,
): THREE.AnimationClip {
  const cloned = clip.clone();
  const rootToken = meta.rootBoneName;
  const rx = restHipPos.x;
  const ry = restHipPos.y;
  const rz = restHipPos.z;

  for (const track of cloned.tracks) {
    if (!track.name.endsWith('.position')) continue;
    const nodePart = track.name.slice(0, track.name.lastIndexOf('.'));
    if (nodePart !== rootToken && !nodePart.endsWith(`/${rootToken}`) && !nodePart.endsWith(`.${rootToken}`)) {
      continue;
    }

    const values = track.values;
    const count = values.length / 3;
    const vIdx = meta.verticalAxis === 'x' ? 0 : meta.verticalAxis === 'y' ? 1 : 2;
    // Measure start frame vertical height to prevent subtle crouch/sinking drift between clips
    void vIdx;
    for (let i = 0; i < count; i++) {
      const base = i * 3;
      if (meta.lockAxes.includes('x')) values[base] = rx;
      if (meta.lockAxes.includes('y')) values[base + 1] = ry;
      if (meta.lockAxes.includes('z')) values[base + 2] = rz;
    }
  }
  return cloned;
}

function calibrateCharacterMaterials(
  meta: CharacterMeta,
  model: THREE.Object3D,
  maxAnisotropy: number,
): void {
  // Hide covered inner undergarments on clothed characters where animated skinning pokes through denim/tops
  const hiddenMeshesByChar: Partial<Record<CharacterId, Set<string>>> = {
    matt: new Set(['boxers']),
    amber: new Set(['bra', 'underwear_bottoms']),
  };
  const hiddenSet = hiddenMeshesByChar[meta.id];

  model.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (hiddenSet && hiddenSet.has(obj.name.toLowerCase())) {
      obj.visible = false;
      return;
    }
    obj.frustumCulled = false; // prevents skinned meshes popping during camera sweeps

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    let hasOpaquePart = false;

    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      const name = (std.name || '').toLowerCase();
      if (hiddenSet && hiddenSet.has(name)) {
        obj.visible = false;
        return;
      }

      if (std.map) std.map.anisotropy = Math.min(maxAnisotropy, 16);
      if (std.normalMap) std.normalMap.anisotropy = Math.min(maxAnisotropy, 16);

      if (/cornea|tearline|eye_occlusion|glass/.test(name)) {
        std.transparent = true;
        std.depthWrite = false;
        std.roughness = /cornea/.test(name) ? 0.04 : 0.16;
        std.envMapIntensity = 1.65;
        std.side = THREE.FrontSide;
      } else if (/hair|brow|eyelash/.test(name)) {
        // Alpha-tested cutout stops ugly hair/eyelash depth sorting halos inside WebGL
        std.alphaTest = /eyelash/.test(name) ? 0.3 : 0.36;
        std.transparent = false;
        std.depthWrite = true;
        std.side = THREE.DoubleSide;
        std.roughness = Math.max(0.55, std.roughness);
        std.envMapIntensity = 0.65;
        hasOpaquePart = true;
      } else if (/skin|body|head|arm|leg/.test(name)) {
        std.roughness = Math.min(0.68, Math.max(0.46, std.roughness));
        std.envMapIntensity = 0.72;
        hasOpaquePart = true;
      } else if (/eye/.test(name)) {
        std.roughness = 0.18;
        std.envMapIntensity = 1.25;
        hasOpaquePart = true;
      } else if (/stockings|cap|boots|bra|boxers|skirt|top|under|canvas/.test(name)) {
        if (std.transparent) {
          // Ensure blended clothing doesn't vanish behind transparent sorting
          std.depthWrite = true;
          std.alphaTest = Math.max(std.alphaTest || 0, 0.12);
        }
        std.envMapIntensity = 0.78;
        hasOpaquePart = true;
      } else {
        std.envMapIntensity = 0.75;
        hasOpaquePart = true;
      }
      std.needsUpdate = true;
    }

    obj.castShadow = hasOpaquePart;
    obj.receiveShadow = true;
  });
}

function buildLoadedCharacter(
  meta: CharacterMeta,
  gltfScene: THREE.Object3D,
  rawClips: THREE.AnimationClip[],
  maxAnisotropy: number,
): LoadedCharacter {
  calibrateCharacterMaterials(meta, gltfScene, maxAnisotropy);

  const root = new THREE.Group();
  root.name = `character_${meta.id}`;
  root.add(gltfScene);

  // Ground character feet accurately at Y=0 inside root
  gltfScene.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(gltfScene);
  if (isFinite(bbox.min.y)) {
    gltfScene.position.y -= bbox.min.y;
  }

  // Locate exact root/hips bone for double root-motion lock
  const hipBone = gltfScene.getObjectByName(meta.rootBoneName) ?? null;
  const restHipPos = hipBone ? hipBone.position.clone() : new THREE.Vector3();

  // Extract true Idle frame-0 hip rest position if present
  const idleRaw = rawClips.find((c) => c.name === 'Idle');
  if (idleRaw) {
    const posTrack = idleRaw.tracks.find((t) => {
      if (!t.name.endsWith('.position')) return false;
      const n = t.name.slice(0, t.name.lastIndexOf('.'));
      return n === meta.rootBoneName || n.endsWith(`/${meta.rootBoneName}`);
    });
    if (posTrack && posTrack.values.length >= 3) {
      restHipPos.set(posTrack.values[0], posTrack.values[1], posTrack.values[2]);
    }
  }

  const mixer = new THREE.AnimationMixer(gltfScene);
  const actions = new Map<AnimationName, THREE.AnimationAction>();
  const clips = new Map<AnimationName, THREE.AnimationClip>();

  for (const raw of rawClips) {
    const name = raw.name as AnimationName;
    const sanitized = sanitizeClipRootMotion(raw, meta, restHipPos);
    clips.set(name, sanitized);
    const action = mixer.clipAction(sanitized);
    action.enabled = true;
    actions.set(name, action);
  }

  const lockRootMotion = () => {
    if (!hipBone) return;
    if (meta.lockAxes.includes('x')) hipBone.position.x = restHipPos.x;
    if (meta.lockAxes.includes('y')) hipBone.position.y = restHipPos.y;
    if (meta.lockAxes.includes('z')) hipBone.position.z = restHipPos.z;
  };

  let currentAction: THREE.AnimationAction | null = null;
  let activeClip: ActiveClipResult = {
    requested: 'Idle',
    resolved: 'Idle',
    isFallback: false,
  };

  const resolveClip = (requested: AnimationName): ActiveClipResult => {
    if (actions.has(requested)) {
      return { requested, resolved: requested, isFallback: false };
    }
    const mapped = meta.fallbackMap[requested];
    if (mapped && actions.has(mapped)) {
      return { requested, resolved: mapped, isFallback: true };
    }
    if (actions.has('Jump') && (requested === 'JumpUp' || requested === 'RunningJump')) {
      return { requested, resolved: 'Jump', isFallback: true };
    }
    return { requested, resolved: 'Idle', isFallback: true };
  };

  const play = (
    requested: AnimationName,
    options?: { fadeDuration?: number; loopOnce?: boolean; timeScale?: number; forceRestart?: boolean },
  ): ActiveClipResult => {
    const fadeDuration = options?.fadeDuration ?? CROSSFADE_DEFAULT;
    const loopOnce = options?.loopOnce ?? false;
    const timeScale = options?.timeScale ?? 1.0;
    const forceRestart = options?.forceRestart ?? false;

    const resolvedInfo = resolveClip(requested);
    const nextAction = actions.get(resolvedInfo.resolved);
    if (!nextAction) return activeClip;

    nextAction.setEffectiveTimeScale(timeScale);
    nextAction.setLoop(loopOnce ? THREE.LoopOnce : THREE.LoopRepeat, loopOnce ? 1 : Infinity);
    nextAction.clampWhenFinished = loopOnce;

    if (currentAction === nextAction && !forceRestart) {
      activeClip = resolvedInfo;
      return resolvedInfo;
    }

    if (currentAction && currentAction !== nextAction) {
      nextAction.reset();
      nextAction.setEffectiveWeight(1.0);
      nextAction.play();
      currentAction.crossFadeTo(nextAction, fadeDuration, false);
    } else {
      nextAction.reset();
      nextAction.setEffectiveWeight(1.0);
      nextAction.fadeIn(fadeDuration).play();
    }

    currentAction = nextAction;
    activeClip = resolvedInfo;
    return resolvedInfo;
  };

  // Start immediately in looping Idle breathing pose
  play('Idle', { fadeDuration: 0.0 });
  mixer.update(0);
  lockRootMotion();

  return {
    meta,
    root,
    model: gltfScene,
    mixer,
    actions,
    clips,
    hipBone,
    restHipPos,
    get activeClip() {
      return activeClip;
    },
    get currentAction() {
      return currentAction;
    },
    play,
    lockRootMotion,
    update: (dt: number) => {
      mixer.update(dt);
      lockRootMotion();
    },
    dispose: () => {
      mixer.stopAllAction();
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      });
    },
  };
}

export async function loadAllCharacters(
  maxAnisotropy: number,
  onProgress?: (label: string, fraction: number) => void,
): Promise<Map<CharacterId, LoadedCharacter>> {
  const loader = new GLTFLoader();
  const map = new Map<CharacterId, LoadedCharacter>();
  const progressByChar: Record<CharacterId, number> = { freya: 0, amber: 0, matt: 0 };

  const emitProgress = (activeName: string) => {
    const avg = (progressByChar.freya + progressByChar.amber + progressByChar.matt) / 3;
    onProgress?.(`Loading ${activeName}...`, avg);
  };

  await Promise.all(
    CHARACTER_ORDER.map(async (id) => {
      const meta = CHARACTERS[id];
      const gltf = await loader.loadAsync(meta.url, (evt) => {
        if (evt.total > 0) {
          progressByChar[id] = evt.loaded / evt.total;
          emitProgress(meta.name);
        }
      });
      progressByChar[id] = 1;
      emitProgress(meta.name);
      const loaded = buildLoadedCharacter(meta, gltf.scene, gltf.animations, maxAnisotropy);
      loaded.root.visible = false;
      map.set(id, loaded);
    }),
  );

  return map;
}
