import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TIME_PRESETS, type TimeOfDayConfig } from '../config';
import type { TimePresetId } from '../types';

export interface AtmosphereSystem {
  sky: Sky;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  sunDirection: THREE.Vector3;
  applyPreset: (id: TimePresetId) => TimeOfDayConfig;
  update: (elapsed: number) => void;
  updateShadowTarget: (x: number, y: number, z: number) => void;
  resize: (width: number, height: number, dpr: number) => void;
  dispose: () => void;
}

export function createAtmosphere(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): AtmosphereSystem {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const sky = new Sky();
  sky.scale.setScalar(1800);
  scene.add(sky);

  // Tinted atmospheric dome layered for Overcast / Blue Hour Night dramatic skies
  const domeGeo = new THREE.SphereGeometry(1400, 32, 20);
  const domeUniforms = {
    uTopColor: { value: new THREE.Color(0x070d1e) },
    uHorizonColor: { value: new THREE.Color(0x1a2d4e) },
    uOpacity: { value: 0.0 },
  };
  const domeMat = new THREE.ShaderMaterial({
    uniforms: domeUniforms,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform float uOpacity;
      varying vec3 vDir;
      void main() {
        float t = smoothstep(-0.08, 0.58, vDir.y);
        vec3 col = mix(uHorizonColor, uTopColor, t);
        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });
  const tintedDome = new THREE.Mesh(domeGeo, domeMat);
  tintedDome.renderOrder = -2;
  scene.add(tintedDome);

  // Crisp night starfield dome (visible in Blue Hour / Night preset)
  const starCount = 1100;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(0.08 + Math.random() * 0.92);
    const r = 1150;
    starPos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
    starPos[i * 3 + 1] = Math.cos(phi) * r;
    starPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xdce8ff,
    size: 2.2,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  scene.add(stars);

  // Moon disc glowing softly during Blue Hour / Night
  const moonGeo = new THREE.CircleGeometry(34, 32);
  const moonMat = new THREE.MeshBasicMaterial({
    color: 0xd8e8ff,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    fog: false,
  });
  const moon = new THREE.Mesh(moonGeo, moonMat);
  scene.add(moon);

  // Subtle volumetric god-ray cone shafts in Golden Hour
  const godRayGeo = new THREE.ConeGeometry(42, 190, 24, 1, true);
  godRayGeo.translate(0, -95, 0);
  const godRayMat = new THREE.MeshBasicMaterial({
    color: 0xffd59c,
    transparent: true,
    opacity: 0.032,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const godRays = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const gr = new THREE.Mesh(godRayGeo, godRayMat);
    gr.position.set((i - 1) * 48, 86, -42 + i * 18);
    godRays.add(gr);
  }
  scene.add(godRays);

  const sunDirection = new THREE.Vector3();

  // Crisp 2048x2048 PCFSoftShadowMap directional sunlight / moonlight
  const sunLight = new THREE.DirectionalLight(0xffd092, 3.3);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  const shadowExtent = 48;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 260;
  sunLight.shadow.bias = -0.00042;
  sunLight.shadow.normalBias = 0.032;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0x9ec4e8, 0x735b3f, 0.92);
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0xb7d4f6, 0.55);
  scene.add(rimLight);

  scene.fog = new THREE.FogExp2(0xdcc5a8, 0.0041);

  // Offscreen PMREM environment scene matching active sky preset for real reflections on McLaren clearcoat, glass, skin & water
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(80);
  envScene.add(envSky);

  const envTintMat = domeMat.clone();
  const envTintDome = new THREE.Mesh(new THREE.SphereGeometry(75, 24, 14), envTintMat);
  envScene.add(envTintDome);

  const envGroundGeo = new THREE.CircleGeometry(65, 24);
  envGroundGeo.rotateX(-Math.PI / 2);
  const envGroundMat = new THREE.MeshBasicMaterial({ color: 0x4c523b });
  const envGround = new THREE.Mesh(envGroundGeo, envGroundMat);
  envGround.position.y = -2;
  envScene.add(envGround);

  let currentEnvRT: THREE.WebGLRenderTarget | null = null;

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.16, 0.48, 0.92);
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const bakeEnvironment = (cfg: TimeOfDayConfig) => {
    const uniforms = envSky.material.uniforms;
    uniforms['turbidity'].value = cfg.turbidity;
    uniforms['rayleigh'].value = cfg.rayleigh;
    uniforms['mieCoefficient'].value = cfg.mieCoefficient;
    uniforms['mieDirectionalG'].value = cfg.mieDirectionalG;
    uniforms['sunPosition'].value.copy(sunDirection);
    envGroundMat.color.setHex(cfg.hemiGroundColor).multiplyScalar(0.85);

    const hasTint = cfg.skyTopTint !== undefined && cfg.skyHorizonTint !== undefined;
    envTintMat.uniforms.uOpacity.value = hasTint ? (cfg.id === 'night' ? 0.94 : 0.72) : 0.0;
    if (hasTint) {
      envTintMat.uniforms.uTopColor.value.setHex(cfg.skyTopTint!);
      envTintMat.uniforms.uHorizonColor.value.setHex(cfg.skyHorizonTint!);
    }

    const rt = pmrem.fromScene(envScene, 0.025);
    if (currentEnvRT) currentEnvRT.dispose();
    currentEnvRT = rt;
    scene.environment = rt.texture;
  };

  const applyPreset = (id: TimePresetId): TimeOfDayConfig => {
    const cfg = TIME_PRESETS[id];
    const phi = THREE.MathUtils.degToRad(90 - cfg.elevationDeg);
    const theta = THREE.MathUtils.degToRad(cfg.azimuthDeg);
    sunDirection.setFromSphericalCoords(1, phi, theta).normalize();

    const uniforms = sky.material.uniforms;
    uniforms['turbidity'].value = cfg.turbidity;
    uniforms['rayleigh'].value = cfg.rayleigh;
    uniforms['mieCoefficient'].value = cfg.mieCoefficient;
    uniforms['mieDirectionalG'].value = cfg.mieDirectionalG;
    uniforms['sunPosition'].value.copy(sunDirection);

    const hasTint = cfg.skyTopTint !== undefined && cfg.skyHorizonTint !== undefined;
    sky.visible = cfg.id !== 'night';
    domeUniforms.uOpacity.value = hasTint ? (cfg.id === 'night' ? 1.0 : 0.78) : 0.0;
    if (hasTint) {
      domeUniforms.uTopColor.value.setHex(cfg.skyTopTint!);
      domeUniforms.uHorizonColor.value.setHex(cfg.skyHorizonTint!);
    }

    starMat.opacity = cfg.starOpacity;
    stars.visible = cfg.starOpacity > 0.01;
    moonMat.opacity = cfg.id === 'night' ? 0.92 : 0.0;
    moon.visible = cfg.id === 'night';
    if (moon.visible) {
      moon.position.copy(sunDirection).multiplyScalar(1050);
      moon.lookAt(0, 0, 0);
    }

    godRays.visible = cfg.id === 'golden';
    if (godRays.visible) {
      const q = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, -1, 0),
        sunDirection.clone().negate(),
      );
      for (const ch of godRays.children) ch.quaternion.copy(q);
    }

    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;
    hemiLight.color.setHex(cfg.hemiSkyColor);
    hemiLight.groundColor.setHex(cfg.hemiGroundColor);
    hemiLight.intensity = cfg.hemiIntensity;

    rimLight.color.setHex(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;
    rimLight.position.set(-sunDirection.x * 65, 24, -sunDirection.z * 65);

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.setHex(cfg.fogColor);
      scene.fog.density = cfg.fogDensity;
    }

    renderer.toneMappingExposure = cfg.exposure;
    bloomPass.strength = cfg.bloomStrength;
    bloomPass.threshold = cfg.bloomThreshold;

    bakeEnvironment(cfg);
    return cfg;
  };

  const shadowTexelSize = (shadowExtent * 2) / 2048;
  const updateShadowTarget = (x: number, y: number, z: number) => {
    const sx = Math.round(x / shadowTexelSize) * shadowTexelSize;
    const sz = Math.round(z / shadowTexelSize) * shadowTexelSize;
    sunLight.target.position.set(sx, y, sz);
    sunLight.position.set(
      sx + sunDirection.x * 110,
      y + sunDirection.y * 110,
      sz + sunDirection.z * 110,
    );
  };

  applyPreset('golden');
  updateShadowTarget(0, 2, 0);

  return {
    sky,
    sunLight,
    hemiLight,
    rimLight,
    composer,
    bloomPass,
    sunDirection,
    applyPreset,
    update: (elapsed: number) => {
      if (godRays.visible) {
        godRayMat.opacity = 0.028 + Math.sin(elapsed * 0.35) * 0.008;
      }
      if (stars.visible) {
        stars.rotation.y = elapsed * 0.002;
      }
    },
    updateShadowTarget,
    resize: (w: number, h: number, dpr: number) => {
      composer.setPixelRatio(dpr);
      composer.setSize(w, h);
      bloomPass.resolution.set(w * dpr, h * dpr);
    },
    dispose: () => {
      if (currentEnvRT) currentEnvRT.dispose();
      pmrem.dispose();
      domeGeo.dispose();
      domeMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      moonGeo.dispose();
      moonMat.dispose();
      godRayGeo.dispose();
      godRayMat.dispose();
      envGroundGeo.dispose();
      envGroundMat.dispose();
      composer.dispose();
    },
  };
}
