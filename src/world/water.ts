import * as THREE from 'three';
import { WORLD_CONFIG } from '../config';
import { getTerrainHeight } from './terrain';

export interface LakeWater {
  mesh: THREE.Mesh;
  update: (elapsed: number) => void;
  setLighting: (sunDir: THREE.Vector3, sunColor: THREE.Color, shallow: number, deep: number, fogColor: number, fogDensity: number) => void;
  dispose: () => void;
}

export function createLakeWater(): LakeWater {
  const width = WORLD_CONFIG.lakeRadiusX * 2.5;
  const depth = WORLD_CONFIG.lakeRadiusZ * 2.5;
  const geo = new THREE.PlaneGeometry(width, depth, 96, 72);
  geo.rotateX(-Math.PI / 2);

  // Bake terrain depth into vertex attribute for Beer-Lambert absorption & crisp shoreline foam
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const depths = new Float32Array(posAttr.count);
  for (let i = 0; i < posAttr.count; i++) {
    const wx = posAttr.getX(i) + WORLD_CONFIG.lakeCenter.x;
    const wz = posAttr.getZ(i) + WORLD_CONFIG.lakeCenter.z;
    const bedY = getTerrainHeight(wx, wz);
    depths[i] = Math.max(0, WORLD_CONFIG.waterLevel - bedY);
  }
  geo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));

  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(-0.5, 0.25, -0.8).normalize() },
    uSunColor: { value: new THREE.Color(0xffd29a) },
    uShallowColor: { value: new THREE.Color(0x3f8b8c) },
    uDeepColor: { value: new THREE.Color(0x163242) },
    uSkyHorizon: { value: new THREE.Color(0xe6cfb2) },
    uSkyZenith: { value: new THREE.Color(0x4b7eb3) },
    uFogColor: { value: new THREE.Color(0xd9c7b0) },
    uFogDensity: { value: 0.0052 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    vertexShader: /* glsl */ `
      attribute float aDepth;
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vDepth;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vDepth = aDepth;
        vec3 p = position;
        vec4 worldPos = modelMatrix * vec4(p, 1.0);
        float w1 = sin(worldPos.x * 0.42 + uTime * 1.15) * cos(worldPos.z * 0.36 + uTime * 0.9);
        float w2 = sin(worldPos.x * 0.85 - worldPos.z * 0.72 + uTime * 1.65);
        float waveAmp = smoothstep(0.0, 0.45, aDepth) * 0.045;
        worldPos.y += (w1 * 0.65 + w2 * 0.35) * waveAmp;
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyZenith;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying float vDepth;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float waveHeight(vec2 p) {
        float h = 0.0;
        h += noise(p * 0.42 + vec2(uTime * 0.14, -uTime * 0.09)) * 0.50;
        h += noise(p * 0.95 - vec2(uTime * 0.19, uTime * 0.16)) * 0.28;
        h += noise(p * 2.15 + vec2(uTime * 0.31, uTime * 0.23)) * 0.14;
        h += noise(p * 4.40 - vec2(uTime * 0.42, -uTime * 0.29)) * 0.08;
        return h;
      }

      void main() {
        float eps = 0.14;
        float h0 = waveHeight(vWorldPos.xz);
        float hx = waveHeight(vWorldPos.xz + vec2(eps, 0.0));
        float hz = waveHeight(vWorldPos.xz + vec2(0.0, eps));
        vec3 N = normalize(vec3((h0 - hx) * 1.15, 1.0, (h0 - hz) * 1.15));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        vec3 R = reflect(-V, N);
        vec3 H = normalize(L + V);

        // Fresnel reflectance
        float ndotv = max(dot(N, V), 0.0);
        float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.2);

        // Sky gradient reflection
        float skyT = clamp(R.y * 1.65, 0.0, 1.0);
        vec3 reflColor = mix(uSkyHorizon, uSkyZenith, pow(skyT, 0.65));

        // Subtle mountain reflection silhouette tint
        reflColor = mix(reflColor * 0.72, reflColor, smoothstep(-0.02, 0.18, R.y));

        // Beer-Lambert depth absorption
        float absorb = 1.0 - exp(-vDepth * 1.15);
        vec3 waterBody = mix(uShallowColor, uDeepColor, absorb);

        // Subtle sunlit underwater caustics in shallows
        float causticMask = (1.0 - smoothstep(0.15, 1.45, vDepth));
        float c1 = abs(noise(vWorldPos.xz * 1.7 + vec2(uTime * 0.35, -uTime * 0.22)) - 0.5);
        float c2 = abs(noise(vWorldPos.xz * 2.1 - vec2(uTime * 0.28, uTime * 0.33)) - 0.5);
        float caustics = pow(1.0 - min(c1 + c2, 1.0), 4.0) * causticMask;
        waterBody += uSunColor * caustics * 0.22;

        // Crisp sun specular sparkle path
        float specBroad = pow(max(dot(N, H), 0.0), 48.0) * 0.45;
        float specSharp = pow(max(dot(N, H), 0.0), 360.0) * 2.8;
        vec3 spec = uSunColor * (specBroad + specSharp);

        vec3 color = mix(waterBody, reflColor, clamp(fresnel * 0.88, 0.0, 0.92)) + spec;

        // Delicate animated shoreline foam lap
        float foamNoise = noise(vWorldPos.xz * 2.2 + vec2(uTime * 0.2, uTime * 0.15));
        float shoreLine = (1.0 - smoothstep(0.02, 0.36 + foamNoise * 0.14, vDepth));
        float lap = 0.5 + 0.5 * sin(vDepth * 18.0 - uTime * 2.6 + foamNoise * 4.0);
        float foam = shoreLine * (0.42 + 0.42 * lap);
        color = mix(color, mix(vec3(0.88, 0.92, 0.91), uSunColor, 0.25), foam * 0.55);

        // Smooth alpha feather at very edge so water never shows jagged polygon shore
        float alpha = smoothstep(0.0, 0.28, vDepth) * mix(0.66, 0.94, max(absorb, fresnel));

        // Exponential distance fog matching scene FogExp2
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(color, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'lake_water';
  mesh.position.set(WORLD_CONFIG.lakeCenter.x, WORLD_CONFIG.waterLevel, WORLD_CONFIG.lakeCenter.z);
  mesh.renderOrder = 2;

  return {
    mesh,
    update: (elapsed: number) => {
      uniforms.uTime.value = elapsed;
    },
    setLighting: (sunDir, sunColor, shallow, deep, fogColor, fogDensity) => {
      uniforms.uSunDir.value.copy(sunDir).normalize();
      uniforms.uSunColor.value.copy(sunColor);
      uniforms.uShallowColor.value.setHex(shallow);
      uniforms.uDeepColor.value.setHex(deep);
      uniforms.uFogColor.value.setHex(fogColor);
      uniforms.uFogDensity.value = fogDensity;
      uniforms.uSkyHorizon.value.setHex(fogColor).lerp(sunColor, 0.24);
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
