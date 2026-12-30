import * as THREE from 'three';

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

/**
 * Generates a rich weathered golden-brown layered straw thatch albedo texture
 * to pair with fantasy_house.glb's intact 2K thatch_n normal & roughness maps
 * (replacing the broken all-black thatch_opacity_rgba texture in the GLB).
 */
export function createThatchTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(7711);

  // Warm shadowed straw base
  ctx.fillStyle = '#5a4326';
  ctx.fillRect(0, 0, size, size);

  // Layered thatch courses (horizontal shade bands like real bundles)
  for (let band = 0; band < 12; band++) {
    const by = (band / 12) * size;
    const bh = size / 12;
    const grad = ctx.createLinearGradient(0, by, 0, by + bh);
    grad.addColorStop(0, 'rgba(34, 24, 14, 0.55)');
    grad.addColorStop(0.35, 'rgba(138, 106, 62, 0.25)');
    grad.addColorStop(0.85, 'rgba(176, 138, 82, 0.3)');
    grad.addColorStop(1, 'rgba(26, 18, 10, 0.62)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, by, size, bh);
  }

  // Thousands of individual straw reeds catching golden sunlight
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 34 + rand() * 78;
    const tilt = (rand() - 0.5) * 9;
    const hue = 32 + rand() * 14;
    const sat = 30 + rand() * 24;
    const lit = 26 + rand() * 34;
    ctx.strokeStyle = `hsla(${hue}, ${sat}%, ${lit}%, ${0.42 + rand() * 0.48})`;
    ctx.lineWidth = 1.2 + rand() * 2.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + tilt, y + len);
    ctx.stroke();
  }

  // Subtle moss patches near crevices
  for (let i = 0; i < 90; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 18 + rand() * 44;
    const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
    grad.addColorStop(0, 'rgba(72, 86, 44, 0.22)');
    grad.addColorStop(1, 'rgba(72, 86, 44, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Rich botanical Honey Locust (Gleditsia triacanthos) foliage albedo texture
 * replacing the broken pure-black Material__8_rgba & Material__14_rgba maps.
 */
export function createGledistaLeafTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(3399);

  // Rich sunlit canopy leaf base so individual sculpted leaf cards have zero black edges
  ctx.fillStyle = '#3b5c22';
  ctx.fillRect(0, 0, size, size);

  // Delicate mottled sunlit & shaded leaflet venation
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 10 + rand() * 26;
    const ry = 20 + rand() * 44;
    const rot = (rand() - 0.5) * 1.4;
    const hue = 76 + rand() * 28;
    const sat = 38 + rand() * 24;
    const lit = 24 + rand() * 24;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = `hsla(${hue}, ${sat}%, ${lit}%, 0.72)`;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Fine sunlit leaf veins & highlights
  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 8 + rand() * 22;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(154, 184, 72, 0.25)');
    grad.addColorStop(1, 'rgba(154, 184, 72, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Mottled weathered granite / sandstone + mossy patina PBR maps
 * for stepping stones, boulders, campfire rocks, and showcase disc.
 */
export function createStonePBRTextures(warm = false): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const rand = mulberry32(warm ? 1204 : 8821);
  cCtx.fillStyle = warm ? '#7c6e5b' : '#6b6861';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Broad mineral blotches
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 12 + rand() * 58;
    const shade = 65 + Math.floor(rand() * 90);
    const cg = cCtx.createRadialGradient(x, y, 2, x, y, r);
    const rw = warm ? Math.min(255, shade + 24) : shade + 4;
    const gw = warm ? Math.min(255, shade + 12) : shade + 2;
    const bw = warm ? Math.max(0, shade - 10) : shade - 4;
    cg.addColorStop(0, `rgba(${rw},${gw},${bw},0.34)`);
    cg.addColorStop(1, `rgba(${rw},${gw},${bw},0)`);
    cCtx.fillStyle = cg;
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    const bg = bCtx.createRadialGradient(x, y, 2, x, y, r);
    const bv = Math.floor(60 + rand() * 140);
    bg.addColorStop(0, `rgba(${bv},${bv},${bv},0.35)`);
    bg.addColorStop(1, `rgba(128,128,128,0)`);
    bCtx.fillStyle = bg;
    bCtx.beginPath();
    bCtx.arc(x, y, r, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Fine mineral grain & lichen/moss flecks
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.8 + rand() * 2.8;
    if (rand() > 0.86) {
      cCtx.fillStyle = `rgba(82, 98, 56, ${0.18 + rand() * 0.25})`;
    } else {
      const v = rand() > 0.5 ? 210 : 40;
      cCtx.fillStyle = `rgba(${v},${v - 5},${v - 12},${0.08 + rand() * 0.14})`;
    }
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    const bv = rand() > 0.5 ? 220 : 35;
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.18)`;
    bCtx.beginPath();
    bCtx.arc(x, y, r * 1.1, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Delicate hairline rock crevices
  for (let i = 0; i < 36; i++) {
    let x = rand() * size;
    let y = rand() * size;
    cCtx.strokeStyle = 'rgba(28, 24, 20, 0.35)';
    bCtx.strokeStyle = 'rgba(18, 18, 18, 0.65)';
    cCtx.lineWidth = 1 + rand() * 1.5;
    bCtx.lineWidth = 1.5 + rand() * 2;
    cCtx.beginPath();
    bCtx.beginPath();
    cCtx.moveTo(x, y);
    bCtx.moveTo(x, y);
    for (let s = 0; s < 6; s++) {
      x += (rand() - 0.5) * 44;
      y += (rand() - 0.5) * 44;
      cCtx.lineTo(x, y);
      bCtx.lineTo(x, y);
    }
    cCtx.stroke();
    bCtx.stroke();
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap };
}

/**
 * Glowing charred wood ash & live ember bed texture for campfire pit.
 */
export function createEmberBedTextures(): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const size = 256;
  const col = document.createElement('canvas');
  col.width = size;
  col.height = size;
  const cCtx = col.getContext('2d')!;

  const em = document.createElement('canvas');
  em.width = size;
  em.height = size;
  const eCtx = em.getContext('2d')!;

  const rand = mulberry32(4510);
  cCtx.fillStyle = '#1b1715';
  cCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // Dusty grey ash edges, dark charcoal center
  const ashGrad = cCtx.createRadialGradient(size / 2, size / 2, 18, size / 2, size / 2, size / 2);
  ashGrad.addColorStop(0, '#1e1612');
  ashGrad.addColorStop(0.6, '#2a2420');
  ashGrad.addColorStop(1, '#46413b');
  cCtx.fillStyle = ashGrad;
  cCtx.fillRect(0, 0, size, size);

  // Glowing ember cracks near center
  for (let i = 0; i < 160; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.pow(rand(), 0.72) * size * 0.38;
    const x = size / 2 + Math.cos(a) * d;
    const y = size / 2 + Math.sin(a) * d;
    const r = 4 + rand() * 14;
    const eg = eCtx.createRadialGradient(x, y, 0.5, x, y, r);
    const hot = rand() > 0.45;
    eg.addColorStop(0, hot ? 'rgba(255, 196, 82, 0.95)' : 'rgba(255, 86, 20, 0.85)');
    eg.addColorStop(0.55, 'rgba(210, 48, 8, 0.45)');
    eg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    eCtx.fillStyle = eg;
    eCtx.beginPath();
    eCtx.arc(x, y, r, 0, Math.PI * 2);
    eCtx.fill();
  }

  // Charred wood chunks obscuring parts of ember glow
  for (let i = 0; i < 70; i++) {
    const x = size * 0.16 + rand() * size * 0.68;
    const y = size * 0.16 + rand() * size * 0.68;
    const r = 3 + rand() * 8;
    cCtx.fillStyle = `rgba(18, 15, 14, ${0.7 + rand() * 0.3})`;
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();
    eCtx.fillStyle = 'rgba(0, 0, 0, 0.75)';
    eCtx.beginPath();
    eCtx.arc(x, y, r * 0.85, 0, Math.PI * 2);
    eCtx.fill();
  }

  const map = new THREE.CanvasTexture(col);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(em);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  return { map, emissiveMap };
}

/**
 * Soft circular radial bokeh particle sprite (eliminates square WebGL point artifacts).
 */
export function createSoftGlowSprite(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 250, 232, 1)');
  grad.addColorStop(0.28, 'rgba(255, 224, 164, 0.72)');
  grad.addColorStop(0.65, 'rgba(255, 198, 118, 0.18)');
  grad.addColorStop(1, 'rgba(255, 198, 118, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * High-detail painted organic broadleaf tree silhouette (alpha-tested RGBA)
 * for distant hillside forest LOD billboards — zero low-poly faceted blobs!
 */
export function createDistantTreeBillboardTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(6042);

  ctx.clearRect(0, 0, w, h);

  // Subtle branching trunk near base
  ctx.strokeStyle = '#3b2e22';
  ctx.lineCap = 'round';
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.99);
  ctx.lineTo(w * 0.5, h * 0.5);
  ctx.stroke();

  const drawBranch = (x0: number, y0: number, x1: number, y1: number, width: number) => {
    ctx.strokeStyle = '#403326';
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };
  drawBranch(w * 0.5, h * 0.65, w * 0.34, h * 0.42, 11);
  drawBranch(w * 0.5, h * 0.62, w * 0.67, h * 0.38, 11);
  drawBranch(w * 0.5, h * 0.52, w * 0.44, h * 0.25, 8);
  drawBranch(w * 0.5, h * 0.52, w * 0.58, h * 0.24, 8);

  // Organic layered foliage tufts clustered naturally across upper crown
  const clusters: Array<[number, number, number]> = [
    [0.5, 0.22, 0.16],
    [0.35, 0.31, 0.15],
    [0.65, 0.31, 0.15],
    [0.24, 0.46, 0.13],
    [0.76, 0.46, 0.13],
    [0.42, 0.42, 0.16],
    [0.58, 0.42, 0.16],
    [0.32, 0.58, 0.13],
    [0.68, 0.57, 0.13],
    [0.5, 0.54, 0.15],
    [0.48, 0.14, 0.11],
  ];

  // Dark inner shadow foliage pass (soft mid-forest green so distant canopies feel atmospheric, never black)
  for (const [cx, cy, cr] of clusters) {
    for (let i = 0; i < 65; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * cr * w;
      const x = cx * w + Math.cos(ang) * dist;
      const y = cy * h + Math.sin(ang) * dist * 0.85;
      const lr = 7 + rand() * 16;
      const lit = 22 + rand() * 12;
      ctx.fillStyle = `hsl(${88 + rand() * 22}, ${28 + rand() * 14}%, ${lit}%)`;
      ctx.beginPath();
      ctx.ellipse(x, y, lr, lr * (0.65 + rand() * 0.5), rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Sunlit mid & top-crown dappled leaf clusters
  for (const [cx, cy, cr] of clusters) {
    const heightLight = 1 - cy;
    for (let i = 0; i < 55; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * cr * w * 0.92;
      const x = cx * w + Math.cos(ang) * dist;
      const y = cy * h + Math.sin(ang) * dist * 0.8 - 6;
      const lr = 5 + rand() * 12;
      const lit = 22 + heightLight * 20 + rand() * 14;
      ctx.fillStyle = `hsl(${82 + rand() * 26}, ${34 + rand() * 18}%, ${lit}%)`;
      ctx.beginPath();
      ctx.ellipse(x, y, lr, lr * (0.6 + rand() * 0.55), rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Natural tapered meadow grass tuft texture (RGBA) with fine wispy blades.
 */
export function createGrassTuftTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(2044);

  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < 24; i++) {
    const bx = w * 0.12 + (i / 23) * w * 0.76 + (rand() - 0.5) * 14;
    const tipX = bx + (rand() - 0.5) * 58;
    const tipY = h * (0.06 + rand() * 0.42);
    const width = 6 + rand() * 8;
    const ctrlX = (bx + tipX) * 0.5 + (rand() - 0.5) * 18;
    const ctrlY = h * (0.45 + rand() * 0.25);

    const grad = ctx.createLinearGradient(bx, h, tipX, tipY);
    const hue = 76 + rand() * 20;
    grad.addColorStop(0, `hsl(${hue}, 30%, 28%)`);
    grad.addColorStop(0.55, `hsl(${hue}, 34%, 38%)`);
    grad.addColorStop(1, `hsl(${hue - 5}, 36%, 46%)`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - width * 0.5, h);
    ctx.quadraticCurveTo(ctrlX - width * 0.25, ctrlY, tipX, tipY);
    ctx.quadraticCurveTo(ctrlX + width * 0.25, ctrlY, bx + width * 0.5, h);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
