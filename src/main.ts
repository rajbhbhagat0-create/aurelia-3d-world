import './styles.css';
import * as THREE from 'three';
import { loadAllCharacters, type LoadedCharacter } from './character/characterManager';
import { ThirdPersonController } from './character/controller';
import { TIME_ORDER, WORLD_CONFIG } from './config';
import type { CharacterId, ForestQualityId, GamePhase, PlayMode, TimePresetId } from './types';
import { GameHUD } from './ui/hud';
import { TouchControls } from './ui/touchControls';
import { setupPwaUpdatePrompt } from './ui/updatePrompt';
import { capSceneTextures, getMaxAnisotropy, getTargetPixelRatio, isMobileViewport } from './utils/mobile';
import { McLarenController } from './vehicle/mclarenController';
import { loadEnvironment } from './world/environment';
import { createWorldProps } from './world/props';
import { createAtmosphere } from './world/skyAndLighting';
import { createTerrain, getWalkableHeight } from './world/terrain';
import { createLakeWater } from './world/water';

const QUALITY_ORDER: ForestQualityId[] = ['performance', 'balanced', 'lush'];

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const uiRoot = document.getElementById('ui-root') as HTMLElement;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  const dpr = getTargetPixelRatio();
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  // Register installable PWA Service Worker with glassmorphic OTA update popup
  setupPwaUpdatePrompt(uiRoot);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.12, 2400);

  let phase: GamePhase = 'loading';
  let playMode: PlayMode = 'onfoot';
  let selectedId: CharacterId = 'freya';
  let timeIndex = 0;
  let qualityIndex = 1; // Balanced
  let characters = new Map<CharacterId, LoadedCharacter>();
  let currentCharacter: LoadedCharacter | null = null;

  // Showcase orbit state
  let showcaseAngle = 0.08;
  let showcaseUserYaw = 0;
  let showcaseDragging = false;
  let showcaseLastX = 0;
  let showcaseAutoTimer = 0;

  let transitionProgress = 0;
  const transitionDuration = 1.25;
  const transStartPos = new THREE.Vector3();
  const transStartLook = new THREE.Vector3();
  const transEndPos = new THREE.Vector3();
  const transEndLook = new THREE.Vector3();
  const tempLook = new THREE.Vector3();

  const showcaseKeyLight = new THREE.SpotLight(0xffe6c2, 12, 12, Math.PI / 3.4, 0.72, 1.4);
  const spawnGroundY = getWalkableHeight(WORLD_CONFIG.spawnPoint.x, WORLD_CONFIG.spawnPoint.z);
  showcaseKeyLight.position.set(WORLD_CONFIG.spawnPoint.x + 2.2, spawnGroundY + 3.4, WORLD_CONFIG.spawnPoint.z + 3.8);
  showcaseKeyLight.target.position.set(WORLD_CONFIG.spawnPoint.x, spawnGroundY + 1.0, WORLD_CONFIG.spawnPoint.z);
  scene.add(showcaseKeyLight, showcaseKeyLight.target);

  const atmosphere = createAtmosphere(renderer, scene, camera, window.innerWidth, window.innerHeight);
  const lake = createLakeWater();
  scene.add(lake.mesh);

  const controller = new ThirdPersonController(canvas);
  const mclaren = new McLarenController(canvas, scene);

  const toggleVehicle = () => {
    if (phase !== 'playing' || !currentCharacter) return;
    if (playMode === 'driving') {
      exitVehicle();
    } else if (mclaren.getDistanceTo(controller.position) < 4.6) {
      enterVehicle();
    }
  };

  // Auto-shown translucent glassmorphic mobile touch controls (invisible on desktop PCs)
  const touchControls = new TouchControls(uiRoot, canvas, {
    onToggleVehicle: toggleVehicle,
    onCameraDrag: (dx, dy) => {
      if (playMode === 'driving') mclaren.applyCameraDrag(dx);
      else controller.applyCameraDrag(dx, dy);
    },
  });
  controller.setTouchControls(touchControls);
  mclaren.setTouchControls(touchControls);

  const syncAllLighting = (presetId: TimePresetId) => {
    const cfg = atmosphere.applyPreset(presetId);
    lake.setLighting(
      atmosphere.sunDirection,
      atmosphere.sunLight.color,
      cfg.waterShallowColor,
      cfg.waterDeepColor,
      cfg.fogColor,
      cfg.fogDensity,
    );
    env.applyTimeOfDay(cfg);
    props.applyTimeOfDay(cfg);
    mclaren.applyTimeOfDay(cfg);
    hud.setTimeLabel(presetId);
  };

  const hud = new GameHUD(uiRoot, {
    onSelectCharacter: (id) => {
      if (phase !== 'select' || id === selectedId) return;
      switchCharacter(id, true);
    },
    onEnterWorld: () => {
      if (phase !== 'select' || !currentCharacter) return;
      startWorldTransition();
    },
    onReturnToSelect: () => {
      if (phase !== 'playing') return;
      if (playMode === 'driving') exitVehicle();
      enterShowcase();
    },
    onCycleTime: () => {
      timeIndex = (timeIndex + 1) % TIME_ORDER.length;
      syncAllLighting(TIME_ORDER[timeIndex]);
    },
    onCycleQuality: () => {
      qualityIndex = (qualityIndex + 1) % QUALITY_ORDER.length;
      const q = QUALITY_ORDER[qualityIndex];
      env.applyQuality(q);
      const staticObs = [...env.treeColliders, ...env.rockColliders, ...props.colliders];
      controller.setColliders(staticObs, env.houseBVH, mclaren);
      mclaren.setWorldColliders(env.houseBVH, staticObs);
      hud.setQualityLabel(q);
    },
  });

  // Load V2 Real-Geometry World Assets (auto-capping anisotropy & texture sizes <= 2048 on mobile)
  const maxAniso = getMaxAnisotropy(renderer);
  hud.setLoading(0.05, 'Initializing 4-preset atmosphere & PMREM...');

  const terrain = await createTerrain(maxAniso, (msg) => hud.setLoading(0.12, msg));
  scene.add(terrain.mesh);

  const props = createWorldProps();
  scene.add(props.group);

  const env = await loadEnvironment(maxAniso, QUALITY_ORDER[qualityIndex], (msg, frac) =>
    hud.setLoading(frac ?? 0.35, msg),
  );
  scene.add(env.group);

  hud.setLoading(0.72, 'Loading McLaren P1 GTR supercar...');
  await mclaren.load(maxAniso);

  const staticObstacles = [...env.treeColliders, ...env.rockColliders, ...props.colliders];
  controller.setColliders(staticObstacles, env.houseBVH, mclaren);
  mclaren.setWorldColliders(env.houseBVH, staticObstacles);

  hud.setLoading(0.78, 'Loading Freya, Amber & Matt...');
  characters = await loadAllCharacters(maxAniso, (msg, frac) => {
    hud.setLoading(0.78 + frac * 0.2, msg);
  });
  for (const ch of characters.values()) {
    scene.add(ch.root);
  }

  // Ensure every texture respects mobile WebGL <= 2048px limit (downscales McLaren 4K map in memory on mobile/low-VRAM)
  if (isMobileViewport() || renderer.capabilities.maxTextureSize <= 2048) {
    const capped = capSceneTextures(scene, 2048);
    if (capped > 0) console.info(`[AURELIA Mobile] Capped ${capped} texture(s) to <= 2048px.`);
  }

  // Apply initial Golden Hour lighting across every subsystem
  syncAllLighting(TIME_ORDER[timeIndex]);

  const enterVehicle = () => {
    if (!currentCharacter || playMode === 'driving') return;
    playMode = 'driving';
    currentCharacter.root.visible = false;
    controller.setActive(false);
    mclaren.setDrivingActive(true);
    hud.setSelectedCharacter(selectedId);
  };

  const exitVehicle = () => {
    if (!currentCharacter || playMode === 'onfoot') return;
    playMode = 'onfoot';
    mclaren.setDrivingActive(false);
    const exitPos = mclaren.getDriverExitPosition();
    currentCharacter.root.visible = true;
    controller.teleportTo(exitPos);
    controller.facingYaw = mclaren.yaw;
    controller.cameraYaw = mclaren.yaw;
    controller.setActive(true);
    hud.setSelectedCharacter(selectedId);
  };

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyF') toggleVehicle();
  });

  const switchCharacter = (id: CharacterId, forShowcase: boolean) => {
    selectedId = id;
    for (const [cid, ch] of characters) {
      ch.root.visible = cid === id && playMode === 'onfoot';
    }
    const next = characters.get(id) ?? null;
    currentCharacter = next;
    hud.setSelectedCharacter(id);
    if (!next) return;

    if (forShowcase) {
      const y = getWalkableHeight(WORLD_CONFIG.showcasePoint.x, WORLD_CONFIG.showcasePoint.z);
      next.root.visible = true;
      next.root.position.set(WORLD_CONFIG.showcasePoint.x, y, WORLD_CONFIG.showcasePoint.z);
      next.root.rotation.set(0, 0, 0);
      next.play('Idle', { fadeDuration: 0.25, forceRestart: true });
      next.update(0);
    } else {
      controller.attachCharacter(next, true);
    }
  };

  const enterShowcase = () => {
    playMode = 'onfoot';
    controller.setActive(false);
    mclaren.setDrivingActive(false);
    phase = 'select';
    showcaseKeyLight.visible = true;
    showcaseUserYaw = 0;
    showcaseAutoTimer = 0;
    switchCharacter(selectedId, true);
    atmosphere.updateShadowTarget(WORLD_CONFIG.showcasePoint.x, spawnGroundY, WORLD_CONFIG.showcasePoint.z);
    hud.setPhase('select');
  };

  const startWorldTransition = () => {
    if (!currentCharacter) return;
    transStartPos.copy(camera.position);
    transStartLook.copy(tempLook);
    controller.attachCharacter(currentCharacter, true);
    currentCharacter.root.rotation.set(0, 0, 0);
    controller.getDesiredCameraPose(transEndPos, transEndLook);
    transitionProgress = 0;
    phase = 'transitioning';
    hud.setPhase('transitioning');
  };

  canvas.addEventListener('mousedown', (e) => {
    if (phase !== 'select') return;
    showcaseDragging = true;
    showcaseLastX = e.clientX;
    showcaseAutoTimer = 2.0;
  });
  window.addEventListener('mousemove', (e) => {
    if (!showcaseDragging || phase !== 'select') return;
    showcaseUserYaw -= (e.clientX - showcaseLastX) * 0.0085;
    showcaseLastX = e.clientX;
    showcaseAutoTimer = 2.2;
  });
  window.addEventListener('mouseup', () => {
    showcaseDragging = false;
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const curDpr = getTargetPixelRatio();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(curDpr);
    renderer.setSize(w, h);
    atmosphere.resize(w, h, curDpr);
  });

  switchCharacter(selectedId, true);
  renderer.compile(scene, camera);
  hud.setLoading(1.0, 'Entering Aurelia V2...');
  phase = 'select';
  hud.setPhase('select');

  const clock = new THREE.Clock();
  let smoothedFps = 60;
  let hudTick = 0;

  const animate = () => {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    const elapsed = clock.elapsedTime;
    if (dt > 0.0001) smoothedFps = smoothedFps * 0.92 + (1 / dt) * 0.08;

    canvas.classList.toggle('pointer-locked', controller.pointerLocked && playMode === 'onfoot');
    touchControls.setPlayingVisible(phase === 'playing');

    let focusX: number = WORLD_CONFIG.showcasePoint.x;
    let focusZ: number = WORLD_CONFIG.showcasePoint.z;

    if (phase === 'select' && currentCharacter) {
      if (showcaseAutoTimer > 0) showcaseAutoTimer = Math.max(0, showcaseAutoTimer - dt);
      else showcaseAngle += dt * 0.28;

      const orbitYaw = Math.sin(showcaseAngle) * 0.55 + showcaseUserYaw;
      const charHeight = currentCharacter.meta.heightMeters;
      const spX = WORLD_CONFIG.showcasePoint.x;
      const spZ = WORLD_CONFIG.showcasePoint.z;
      const spY = getWalkableHeight(spX, spZ);
      const portraitBoost = camera.aspect < 0.9 ? THREE.MathUtils.clamp((1.0 - camera.aspect) * 3.1, 0, 2.0) : 0;
      const dist = (charHeight > 1.8 ? 3.55 : 3.25) + portraitBoost;
      const lookOffset = camera.aspect < 0.9 ? -0.14 : 0.04;

      camera.position.set(
        spX + Math.sin(orbitYaw) * dist,
        spY + charHeight * 0.64 + Math.sin(elapsed * 0.45) * 0.05,
        spZ + Math.cos(orbitYaw) * dist,
      );
      tempLook.set(spX, spY + charHeight * (0.54 + lookOffset), spZ);
      camera.lookAt(tempLook);

      currentCharacter.update(dt);
      mclaren.update(dt, camera);
      atmosphere.updateShadowTarget(spX, spY, spZ);
      props.update(elapsed, spX, spZ);
    } else if (phase === 'transitioning' && currentCharacter) {
      transitionProgress = Math.min(1, transitionProgress + dt / transitionDuration);
      const ease = easeInOutCubic(transitionProgress);
      camera.position.lerpVectors(transStartPos, transEndPos, ease);
      camera.position.y += Math.sin(ease * Math.PI) * 0.65;
      tempLook.lerpVectors(transStartLook, transEndLook, ease);
      camera.lookAt(tempLook);

      currentCharacter.root.rotation.y = THREE.MathUtils.lerp(0, Math.PI, ease);
      currentCharacter.update(dt);
      mclaren.update(dt, camera);
      showcaseKeyLight.intensity = THREE.MathUtils.lerp(12, 0, ease);
      props.update(elapsed, currentCharacter.root.position.x, currentCharacter.root.position.z);

      if (transitionProgress >= 1) {
        showcaseKeyLight.visible = false;
        showcaseKeyLight.intensity = 12;
        phase = 'playing';
        controller.setActive(true);
        hud.setPhase('playing');
      }
    } else if (phase === 'playing' && currentCharacter) {
      if (playMode === 'driving') {
        mclaren.update(dt, camera);
        focusX = mclaren.position.x;
        focusZ = mclaren.position.z;
        atmosphere.updateShadowTarget(focusX, mclaren.position.y, focusZ);
      } else {
        controller.update(dt, camera);
        mclaren.update(dt, camera);
        focusX = controller.position.x;
        focusZ = controller.position.z;
        atmosphere.updateShadowTarget(focusX, controller.position.y, focusZ);
      }

      props.update(elapsed, focusX, focusZ);

      hudTick += dt;
      if (hudTick >= 0.08) {
        hudTick = 0;
        const speed = Math.hypot(controller.velocity.x, controller.velocity.z);
        const nearCar = playMode === 'onfoot' && mclaren.getDistanceTo(controller.position) < 4.6;
        touchControls.updateMode(playMode, nearCar);
        hud.updateTelemetry({
          mode: playMode,
          fps: smoothedFps,
          activeClip: currentCharacter.activeClip.resolved,
          requestedClip: currentCharacter.activeClip.requested,
          isFallback: currentCharacter.activeClip.isFallback,
          speed,
          grounded: controller.grounded,
          inWater: controller.inWater,
          pointerLocked: controller.pointerLocked,
          cameraYaw: playMode === 'driving' ? mclaren.yaw : controller.cameraYaw,
          playerX: focusX,
          playerZ: focusZ,
          nearCar,
          vehicle: playMode === 'driving' ? mclaren.getTelemetry() : null,
        });
      }
    }

    atmosphere.update(elapsed);
    lake.update(elapsed);
    env.update(elapsed, atmosphere.sunDirection, focusX, focusZ);
    atmosphere.composer.render();
  };

  animate();
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap Aurelia V2:', err);
  const label = document.querySelector('.loading-label');
  if (label) label.textContent = `Error loading assets: ${err instanceof Error ? err.message : String(err)}`;
});
