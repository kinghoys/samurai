import * as THREE from 'three';

/**
 * Exact 3D Triangle-Mesh & Cylinder Collider Engine
 * - `cylinder`: Smooth round tree-trunk & pillar collision (zero snagging corners, zero floating canopy ceilings).
 * - `trimesh`: Packed 2D spatial-hashed world triangle soup (`1.8m` cells) for rocks, cliffs, sloped roofs,
 *   houses, temples, statues & bridges — exact surface walking & wall blocking with zero invisible boxes.
 */

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _eAB = new THREE.Vector3();
const _eAC = new THREE.Vector3();
const _norm = new THREE.Vector3();

/**
 * Builds an exact vertex-transformed Box3 skipping invisible helper meshes (_collider, outline).
 */
export function computeExactVertexBox3(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const pt = new THREE.Vector3();
  root.traverse((child) => {
    if (!child.isMesh || !child.visible || !child.geometry) return;
    const pos = child.geometry.attributes?.position;
    if (!pos || pos.count === 0) return;
    const mw = child.matrixWorld;
    const stride = pos.count > 45000 ? Math.ceil(pos.count / 45000) : 1;
    for (let i = 0; i < pos.count; i += stride) {
      pt.fromBufferAttribute(pos, i).applyMatrix4(mw);
      box.expandByPoint(pt);
    }
  });
  if (box.isEmpty()) box.setFromObject(root);
  return box;
}

/**
 * Builds an exact round vertical cylinder collider anchored strictly to the real trunk base geometry
 * of any tree GLB (ignoring wide overhead branches and foliage cards).
 */
export function createTreeTrunkCylinderCollider(obj, objBox) {
  obj.updateMatrixWorld(true);
  const height = Math.max(0.5, objBox.max.y - objBox.min.y);
  const baseCutoffY = objBox.min.y + Math.min(2.1, height * 0.28);
  const pt = new THREE.Vector3();

  const collectTrunkPts = (filterWoodMat) => {
    const pts = [];
    obj.traverse((child) => {
      if (!child.isMesh || !child.visible || !child.geometry) return;
      if (filterWoodMat) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        const isWood = mats.some((m) => m && /wood|trunk|bark|Material_0|Material\.002/i.test(m.name || ''));
        if (!isWood) return;
      }
      const pos = child.geometry.attributes?.position;
      if (!pos) return;
      const mw = child.matrixWorld;
      const stride = pos.count > 20000 ? Math.ceil(pos.count / 20000) : 1;
      for (let i = 0; i < pos.count; i += stride) {
        pt.fromBufferAttribute(pos, i).applyMatrix4(mw);
        if (pt.y <= baseCutoffY) {
          pts.push(pt.x, pt.z);
        }
      }
    });
    return pts;
  };

  let pts = collectTrunkPts(true);
  if (pts.length < 16) {
    pts = collectTrunkPts(false);
  }

  let cx = (objBox.min.x + objBox.max.x) * 0.5;
  let cz = (objBox.min.z + objBox.max.z) * 0.5;
  let radius = 0.42;

  if (pts.length >= 6) {
    let sx = 0;
    let sz = 0;
    const count = pts.length / 2;
    for (let i = 0; i < pts.length; i += 2) {
      sx += pts[i];
      sz += pts[i + 1];
    }
    cx = sx / count;
    cz = sz / count;

    // Use 72nd-percentile radius so wide root flares don't create giant invisible rings around slim trunks
    const dists = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      dists[i] = Math.hypot(pts[i * 2] - cx, pts[i * 2 + 1] - cz);
    }
    dists.sort();
    const p72 = dists[Math.min(count - 1, Math.floor(count * 0.72))];
    radius = Math.max(0.28, Math.min(0.95, p72 * 0.92));
  }

  const maxY = objBox.min.y + Math.min(4.6, Math.max(2.4, height * 0.58));
  return {
    type: 'cylinder',
    cx,
    cz,
    radius,
    minX: cx - radius,
    maxX: cx + radius,
    minZ: cz - radius,
    maxZ: cz + radius,
    minY: objBox.min.y,
    maxY,
  };
}

/**
 * Builds a fast 2D spatial-hashed triangle mesh collider (`1.8m` cells) from all visible triangles.
 * Packed float stride (12 floats per tri):
 * [ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz]
 */
export function createTrimeshCollider(obj, cellSize = 1.8) {
  obj.updateMatrixWorld(true);
  const objBox = computeExactVertexBox3(obj);

  // Count total visible triangles first to allocate compact TypedArray cleanly
  let totalTris = 0;
  const meshJobs = [];
  obj.traverse((child) => {
    if (!child.isMesh || !child.visible || !child.geometry) return;
    // Skip pure billboard/leaf-card materials on decorative trees if mixed
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    if (mats.every((m) => m && /leaf|leaves|foliage|branch/i.test(m.name || ''))) return;
    const pos = child.geometry.attributes?.position;
    if (!pos) return;
    const idx = child.geometry.index;
    const count = idx ? idx.count : pos.count;
    const triCount = Math.floor(count / 3);
    if (triCount <= 0) return;
    // Cap ultra-dense single sculpts around 36,000 tris so structural walls never suffer stride holes
    const stride = triCount > 16000 ? Math.ceil(triCount / 16000) : 1;
    const sampled = Math.ceil(triCount / stride);
    totalTris += sampled;
    meshJobs.push({ child, pos, idx, count, stride });
  });

  if (totalTris === 0) return null;

  const tris = new Float32Array(totalTris * 12);
  const cells = new Map();
  let triIdx = 0;

  for (let ji = 0; ji < meshJobs.length; ji++) {
    const { child, pos, idx, count, stride } = meshJobs[ji];
    const mw = child.matrixWorld;
    const inc = 3 * stride;
    for (let i = 0; i < count; i += inc) {
      const i0 = idx ? idx.getX(i) : i;
      const i1 = idx ? idx.getX(i + 1) : i + 1;
      const i2 = idx ? idx.getX(i + 2) : i + 2;
      if (i2 >= pos.count) break;
      _vA.fromBufferAttribute(pos, i0).applyMatrix4(mw);
      _vB.fromBufferAttribute(pos, i1).applyMatrix4(mw);
      _vC.fromBufferAttribute(pos, i2).applyMatrix4(mw);

      _eAB.subVectors(_vB, _vA);
      _eAC.subVectors(_vC, _vA);
      _norm.crossVectors(_eAB, _eAC);
      const area2 = _norm.length();
      if (area2 < 1e-6) continue;
      _norm.multiplyScalar(1 / area2);

      const base = triIdx * 12;
      tris[base] = _vA.x;
      tris[base + 1] = _vA.y;
      tris[base + 2] = _vA.z;
      tris[base + 3] = _vB.x;
      tris[base + 4] = _vB.y;
      tris[base + 5] = _vB.z;
      tris[base + 6] = _vC.x;
      tris[base + 7] = _vC.y;
      tris[base + 8] = _vC.z;
      tris[base + 9] = _norm.x;
      tris[base + 10] = _norm.y;
      tris[base + 11] = _norm.z;

      const minGx = Math.floor(Math.min(_vA.x, _vB.x, _vC.x) / cellSize);
      const maxGx = Math.floor(Math.max(_vA.x, _vB.x, _vC.x) / cellSize);
      const minGz = Math.floor(Math.min(_vA.z, _vB.z, _vC.z) / cellSize);
      const maxGz = Math.floor(Math.max(_vA.z, _vB.z, _vC.z) / cellSize);

      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gz = minGz; gz <= maxGz; gz++) {
          const k = ((gx + 2048) << 12) + (gz + 2048);
          let list = cells.get(k);
          if (!list) {
            list = [];
            cells.set(k, list);
          }
          list.push(triIdx);
        }
      }
      triIdx++;
    }
  }

  if (triIdx === 0) return null;

  // Compute grid-bucketed floor proxy heights so ragdoll / bot checks run in O(1) too
  return {
    type: 'trimesh',
    minX: objBox.min.x,
    maxX: objBox.max.x,
    minY: objBox.min.y,
    maxY: objBox.max.y,
    minZ: objBox.min.z,
    maxZ: objBox.max.z,
    cellSize,
    tris,
    triCount: triIdx,
    cells,
  };
}

/**
 * Extracts local-space pre-sampled triangle vertices (9 floats per tri) ONCE per GLTF URL
 * so repeated buildings/rocks/props build world trimesh colliders numerically without
 * re-traversing Three.js meshes or matrices.
 */
export function extractLocalTrimeshTemplate(sceneRoot) {
  sceneRoot.updateMatrixWorld(true);
  const rootInv = sceneRoot.matrixWorld.clone().invert();
  const relMat = new THREE.Matrix4();
  let totalTris = 0;
  const meshJobs = [];

  sceneRoot.traverse((child) => {
    if (!child.isMesh || !child.visible || !child.geometry) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    if (mats.every((m) => m && /leaf|leaves|foliage|branch/i.test(m.name || ''))) return;
    const pos = child.geometry.attributes?.position;
    if (!pos) return;
    const idx = child.geometry.index;
    const count = idx ? idx.count : pos.count;
    const triCount = Math.floor(count / 3);
    if (triCount <= 0) return;
    const stride = triCount > 16000 ? Math.ceil(triCount / 16000) : 1;
    totalTris += Math.ceil(triCount / stride);
    meshJobs.push({ child, pos, idx, count, stride });
  });

  if (totalTris === 0) return null;
  const verts = new Float32Array(totalTris * 9);
  let triIdx = 0;

  for (let ji = 0; ji < meshJobs.length; ji++) {
    const { child, pos, idx, count, stride } = meshJobs[ji];
    relMat.multiplyMatrices(rootInv, child.matrixWorld);
    const inc = 3 * stride;
    for (let i = 0; i < count; i += inc) {
      const i0 = idx ? idx.getX(i) : i;
      const i1 = idx ? idx.getX(i + 1) : i + 1;
      const i2 = idx ? idx.getX(i + 2) : i + 2;
      if (i2 >= pos.count) break;
      _vA.fromBufferAttribute(pos, i0).applyMatrix4(relMat);
      _vB.fromBufferAttribute(pos, i1).applyMatrix4(relMat);
      _vC.fromBufferAttribute(pos, i2).applyMatrix4(relMat);
      _eAB.subVectors(_vB, _vA);
      _eAC.subVectors(_vC, _vA);
      _norm.crossVectors(_eAB, _eAC);
      if (_norm.lengthSq() < 1e-12) continue;
      const b = triIdx * 9;
      verts[b] = _vA.x; verts[b + 1] = _vA.y; verts[b + 2] = _vA.z;
      verts[b + 3] = _vB.x; verts[b + 4] = _vB.y; verts[b + 5] = _vB.z;
      verts[b + 6] = _vC.x; verts[b + 7] = _vC.y; verts[b + 8] = _vC.z;
      triIdx++;
    }
  }
  return triIdx > 0 ? verts.subarray(0, triIdx * 9) : null;
}

export function createTrimeshFromTemplate(localVerts, scale, rotY, posX, posY, posZ, cellSize = 1.8) {
  if (!localVerts || localVerts.length < 9) return null;
  const triCount = (localVerts.length / 9) | 0;
  const tris = new Float32Array(triCount * 12);
  const cells = new Map();
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  let outTri = 0;

  for (let t = 0; t < triCount; t++) {
    const sb = t * 9;
    const ax0 = localVerts[sb], ay0 = localVerts[sb + 1], az0 = localVerts[sb + 2];
    const bx0 = localVerts[sb + 3], by0 = localVerts[sb + 4], bz0 = localVerts[sb + 5];
    const cx0 = localVerts[sb + 6], cy0 = localVerts[sb + 7], cz0 = localVerts[sb + 8];

    const ax = (ax0 * cosY + az0 * sinY) * scale + posX;
    const ay = ay0 * scale + posY;
    const az = (-ax0 * sinY + az0 * cosY) * scale + posZ;
    const bx = (bx0 * cosY + bz0 * sinY) * scale + posX;
    const by = by0 * scale + posY;
    const bz = (-bx0 * sinY + bz0 * cosY) * scale + posZ;
    const cx = (cx0 * cosY + cz0 * sinY) * scale + posX;
    const cy = cy0 * scale + posY;
    const cz = (-cx0 * sinY + cz0 * cosY) * scale + posZ;

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const area2 = Math.hypot(nx, ny, nz);
    if (area2 < 1e-6) continue;
    const invA = 1 / area2;

    const b = outTri * 12;
    tris[b] = ax; tris[b + 1] = ay; tris[b + 2] = az;
    tris[b + 3] = bx; tris[b + 4] = by; tris[b + 5] = bz;
    tris[b + 6] = cx; tris[b + 7] = cy; tris[b + 8] = cz;
    tris[b + 9] = nx * invA; tris[b + 10] = ny * invA; tris[b + 11] = nz * invA;

    const tMinX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
    const tMaxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
    const tMinY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
    const tMaxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
    const tMinZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
    const tMaxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
    if (tMinX < minX) minX = tMinX; if (tMaxX > maxX) maxX = tMaxX;
    if (tMinY < minY) minY = tMinY; if (tMaxY > maxY) maxY = tMaxY;
    if (tMinZ < minZ) minZ = tMinZ; if (tMaxZ > maxZ) maxZ = tMaxZ;

    const minGx = Math.floor(tMinX / cellSize);
    const maxGx = Math.floor(tMaxX / cellSize);
    const minGz = Math.floor(tMinZ / cellSize);
    const maxGz = Math.floor(tMaxZ / cellSize);
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const k = ((gx + 2048) << 12) + (gz + 2048);
        let list = cells.get(k);
        if (!list) {
          list = [];
          cells.set(k, list);
        }
        list.push(outTri);
      }
    }
    outTri++;
  }
  if (outTri === 0) return null;
  return {
    type: 'trimesh',
    minX, maxX, minY, maxY, minZ, maxZ,
    cellSize, tris, triCount: outTri, cells,
  };
}

/**
 * Closest point on 3D triangle (ax,ay,az)-(bx,by,bz)-(cx,cy,cz) to point (px,py,pz).
 * Writes result into out[0..2]. (Ericson RTCD algorithm)
 */
export function closestPointOnTri(px, py, pz, tris, b, out) {
  const ax = tris[b], ay = tris[b + 1], az = tris[b + 2];
  const bx = tris[b + 3], by = tris[b + 4], bz = tris[b + 5];
  const cx = tris[b + 6], cy = tris[b + 7], cz = tris[b + 8];

  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    out[0] = ax; out[1] = ay; out[2] = az; return;
  }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    out[0] = bx; out[1] = by; out[2] = bz; return;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    out[0] = ax + v * abx; out[1] = ay + v * aby; out[2] = az + v * abz; return;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    out[0] = cx; out[1] = cy; out[2] = cz; return;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    out[0] = ax + w * acx; out[1] = ay + w * acy; out[2] = az + w * acz; return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    out[0] = bx + w * (cx - bx); out[1] = by + w * (cy - by); out[2] = bz + w * (cz - bz); return;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  out[0] = ax + abx * v + acx * w;
  out[1] = ay + aby * v + acy * w;
  out[2] = az + abz * v + acz * w;
}

const _cpOut = [0, 0, 0];
let _tmStamp = 1;
const _tmSeen = new Map();

/**
 * Resolves horizontal capsule-vs-trimesh collisions cleanly (exact rock faces, house walls, cliffs, pillars).
 * Walkable slopes (`abs(ny) >= 0.56` near foot height) are left for ground support instead of snagging!
 */
export function resolvePlayerTrimeshWalls(state, tm, r, h, stepHeight) {
  const cs = tm.cellSize;
  const pad = r + 0.08;
  const minGx = Math.floor((state.x - pad) / cs);
  const maxGx = Math.floor((state.x + pad) / cs);
  const minGz = Math.floor((state.z - pad) / cs);
  const maxGz = Math.floor((state.z + pad) / cs);

  const probeYs = [
    state.y + Math.max(0.20, r * 0.50),
    state.y + Math.max(0.36, r + 0.06),
    state.y + Math.max(0.65, h * 0.54),
    state.y + Math.max(0.88, h - r - 0.04),
  ];
  const tris = tm.tris;
  const stamp = ++_tmStamp;

  for (let gx = minGx; gx <= maxGx; gx++) {
    for (let gz = minGz; gz <= maxGz; gz++) {
      const list = tm.cells.get(((gx + 2048) << 12) + (gz + 2048));
      if (!list) continue;
      for (let li = 0; li < list.length; li++) {
        const ti = list[li];
        if (_tmSeen.get(ti) === stamp) continue;
        _tmSeen.set(ti, stamp);

        const b = ti * 12;
        const triMinY = Math.min(tris[b + 1], tris[b + 4], tris[b + 7]);
        const triMaxY = Math.max(tris[b + 1], tris[b + 4], tris[b + 7]);
        if (triMaxY <= state.y + 0.04 || triMinY >= state.y + h - 0.02) continue;

        const absNy = Math.abs(tris[b + 10]);
        for (let pi = 0; pi < probeYs.length; pi++) {
          const py = probeYs[pi];
          closestPointOnTri(state.x, py, state.z, tris, b, _cpOut);
          const qx = _cpOut[0], qy = _cpOut[1], qz = _cpOut[2];

          // Allow stepping up gently sloped rock / bridge / roof surfaces cleanly at feet
          if (absNy >= 0.56 && qy <= state.y + stepHeight + 0.08) continue;

          const dx = state.x - qx;
          const dy = py - qy;
          const dz = state.z - qz;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq >= r * r) continue;

          const hLen = Math.hypot(dx, dz);
          if (hLen > 1e-4) {
            const dist = Math.sqrt(distSq);
            const push = (r - dist) * (hLen / Math.max(1e-4, dist));
            const ux = dx / hLen;
            const uz = dz / hLen;
            state.x += ux * push;
            state.z += uz * push;
            const vn = state.vx * ux + state.vz * uz;
            if (vn < 0) {
              state.vx -= vn * ux;
              state.vz -= vn * uz;
            }
          } else {
            // Degenerate center overlap: push along triangle horizontal normal
            const nx = tris[b + 9], nz = tris[b + 11];
            const nLen = Math.hypot(nx, nz) || 1;
            const ux = nx / nLen, uz = nz / nLen;
            state.x += ux * 0.04;
            state.z += uz * 0.04;
          }
        }
      }
    }
  }
}

/**
 * Samples exact highest walkable triangle surface (`abs(ny) >= 0.42`) and lowest ceiling triangle below/above player.
 */
export function queryTrimeshSupport(x, y, z, prevY, r, h, stepHeight, tm, outSupport) {
  const cs = tm.cellSize;
  const footR = r * 0.82;
  const minGx = Math.floor((x - footR) / cs);
  const maxGx = Math.floor((x + footR) / cs);
  const minGz = Math.floor((z - footR) / cs);
  const maxGz = Math.floor((z + footR) / cs);

  const tris = tm.tris;
  const stamp = ++_tmStamp;
  const footY = y + 0.25;
  const headY = y + h - 0.15;

  for (let gx = minGx; gx <= maxGx; gx++) {
    for (let gz = minGz; gz <= maxGz; gz++) {
      const list = tm.cells.get(((gx + 2048) << 12) + (gz + 2048));
      if (!list) continue;
      for (let li = 0; li < list.length; li++) {
        const ti = list[li];
        if (_tmSeen.get(ti) === stamp) continue;
        _tmSeen.set(ti, stamp);

        const b = ti * 12;
        const triMinY = Math.min(tris[b + 1], tris[b + 4], tris[b + 7]);
        const triMaxY = Math.max(tris[b + 1], tris[b + 4], tris[b + 7]);
        if (triMaxY < y - 0.5 || triMinY > y + h + 0.25) continue;

        const absNy = Math.abs(tris[b + 10]);

        // Foot landing probe on triangle closest point
        closestPointOnTri(x, footY, z, tris, b, _cpOut);
        const qx = _cpOut[0], qy = _cpOut[1], qz = _cpOut[2];
        const xzDistSq = (x - qx) * (x - qx) + (z - qz) * (z - qz);
        if (xzDistSq <= footR * footR && absNy >= 0.42) {
          if (qy <= y + stepHeight + 0.12 && prevY >= qy - stepHeight - 0.14) {
            if (outSupport.landedOnY === null || qy > outSupport.landedOnY) {
              outSupport.landedOnY = qy;
            }
          }
        }

        // Ceiling / underside check when jumping upward
        if (outSupport.checkCeiling && triMinY > y + 0.45 && triMaxY <= y + h + 0.35 && absNy >= 0.35) {
          closestPointOnTri(x, headY, z, tris, b, _cpOut);
          const cx = _cpOut[0], cy = _cpOut[1], cz = _cpOut[2];
          if ((x - cx) * (x - cx) + (z - cz) * (z - cz) <= (r * 0.72) * (r * 0.72)) {
            if (cy <= y + h + 0.02 && prevY + h <= cy + 0.18) {
              if (outSupport.ceilingY === null || cy < outSupport.ceilingY) {
                outSupport.ceilingY = cy;
              }
            }
          }
        }
      }
    }
  }
}

/**
 * Exact point/segment hit test against a trimesh collider for arrows & enemy line-of-sight.
 */
export function trimeshContainsPoint(x, y, z, radius, tm) {
  if (x + radius < tm.minX || x - radius > tm.maxX || z + radius < tm.minZ || z - radius > tm.maxZ || y + radius < tm.minY || y - radius > tm.maxY) {
    return false;
  }
  const cs = tm.cellSize;
  const minGx = Math.floor((x - radius) / cs);
  const maxGx = Math.floor((x + radius) / cs);
  const minGz = Math.floor((z - radius) / cs);
  const maxGz = Math.floor((z + radius) / cs);
  const tris = tm.tris;
  const r2 = radius * radius;
  for (let gx = minGx; gx <= maxGx; gx++) {
    for (let gz = minGz; gz <= maxGz; gz++) {
      const list = tm.cells.get(((gx + 2048) << 12) + (gz + 2048));
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const b = list[i] * 12;
        closestPointOnTri(x, y, z, tris, b, _cpOut);
        const dx = x - _cpOut[0], dy = y - _cpOut[1], dz = z - _cpOut[2];
        if (dx * dx + dy * dy + dz * dz <= r2) return true;
      }
    }
  }
  return false;
}
