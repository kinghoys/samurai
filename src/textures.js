import * as THREE from 'three';

/**
 * Generates a crisp prototype grid CanvasTexture tagged in sRGB color space.
 */
export function createGridTexture({
  bg = '#0f4f7d',
  minorLine = 'rgba(130, 200, 245, 0.22)',
  majorLine = 'rgba(170, 225, 255, 0.42)',
  borderInset = false,
  size = 512,
  cells = 4,
  anisotropy = 8,
} = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  const step = size / cells;

  // Minor lines
  ctx.strokeStyle = minorLine;
  ctx.lineWidth = Math.max(1.5, size / 256);
  ctx.beginPath();
  for (let i = 1; i < cells; i++) {
    const p = i * step;
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
  }
  ctx.stroke();

  // Major tile border
  ctx.strokeStyle = majorLine;
  ctx.lineWidth = Math.max(2.5, size / 160);
  ctx.strokeRect(0, 0, size, size);

  if (borderInset) {
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, size - 16, size - 16);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a BoxGeometry whose UVs are scaled to true world units per face
 * so prototype grid textures never stretch on elongated blocks.
 */
export function createWorldBoxGeometry(w, h, d, tileSize = 2) {
  const geom = new THREE.BoxGeometry(w, h, d);
  const uv = geom.attributes.uv;
  const norm = geom.attributes.normal;

  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const u = uv.getX(i);
    const v = uv.getY(i);

    if (nx > 0.5) {
      // +X / -X faces span d (u) x h (v)
      uv.setXY(i, (u * d) / tileSize, (v * h) / tileSize);
    } else if (ny > 0.5) {
      // +Y / -Y faces span w (u) x d (v)
      uv.setXY(i, (u * w) / tileSize, (v * d) / tileSize);
    } else {
      // +Z / -Z faces span w (u) x h (v)
      uv.setXY(i, (u * w) / tileSize, (v * h) / tileSize);
    }
  }

  uv.needsUpdate = true;
  return geom;
}
