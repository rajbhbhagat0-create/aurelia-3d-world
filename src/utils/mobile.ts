import * as THREE from 'three';

/**
 * Detects touch-capable / mobile devices cleanly without hiding controls on touch laptops
 * or showing touch clutter on desktop mouse+keyboard setups.
 */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const noHover = window.matchMedia?.('(hover: none)').matches ?? false;
  const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  return coarse || (noHover && hasTouch);
}

export function isMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return isTouchDevice() || Math.min(window.innerWidth, window.innerHeight) <= 720;
}

/**
 * Caps pixel ratio at 1.75 on mobile devices to keep high sharpness + smooth FPS without crashing mobile GPUs.
 * Desktop stays capped at 2.0 unchanged.
 */
export function getTargetPixelRatio(): number {
  const raw = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return isMobileViewport() ? Math.min(raw, 1.75) : Math.min(raw, 2.0);
}

export function getMaxAnisotropy(renderer: THREE.WebGLRenderer): number {
  const hw = renderer.capabilities.getMaxAnisotropy();
  return isMobileViewport() ? Math.min(hw, 4) : Math.min(hw, 16);
}

function downscaleImageToCanvas(
  img: CanvasImageSource & { width?: number; height?: number },
  maxSize: number,
): HTMLCanvasElement | null {
  const w = Number(img.width ?? 0);
  const h = Number(img.height ?? 0);
  if (w <= 0 || h <= 0 || Math.max(w, h) <= maxSize) return null;

  const scale = maxSize / Math.max(w, h);
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, nw, nh);
  return canvas;
}

/**
 * Ensures every uploaded WebGL texture stays <= maxSize (2048px on mobile WebGL)
 * WITHOUT modifying any source asset files on disk or reducing sharpness on textures already <= 2048px.
 */
export function capSceneTextures(root: THREE.Object3D, maxSize = 2048): number {
  const visited = new Set<string>();
  let resizedCount = 0;
  const texProps: Array<keyof THREE.MeshPhysicalMaterial> = [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'aoMap',
    'emissiveMap',
    'bumpMap',
    'alphaMap',
  ];

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      const mat = m as THREE.MeshPhysicalMaterial;
      for (const prop of texProps) {
        const tex = mat[prop] as THREE.Texture | null | undefined;
        if (!tex || !tex.image || visited.has(tex.uuid)) continue;
        visited.add(tex.uuid);
        const canvas = downscaleImageToCanvas(
          tex.image as CanvasImageSource & { width?: number; height?: number },
          maxSize,
        );
        if (canvas) {
          tex.image = canvas;
          tex.needsUpdate = true;
          resizedCount++;
        }
      }
    }
  });
  return resizedCount;
}
