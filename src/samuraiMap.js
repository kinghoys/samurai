import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGridTexture, createWorldBoxGeometry } from './textures.js';

/**
 * Planned Samurai Shrine & Parkour Duel Arena built on the 96m x 96m mossy-slate plane
 * using measured CC0 .glb assets staged in `/models/world/`.
 *
 * All core physics colliders (terrace, stairs ramp, gate pillars, wall-run wall, boulders,
 * tree trunks) are registered synchronously from measured asset dimensions so physics,
 * ragdolls, and arrows work immediately while GLBs stream in asynchronously.
 */
export function buildSamuraiMap(scene, maxAnisotropy = 8) {
  const mapGroup = new THREE.Group();
  mapGroup.name = 'samurai-map';
  scene.add(mapGroup);

  const colliders = [];
  const beacons = [];
  const targets = [];

  // -------------------------------------------------------
  // 1. BASE 96m x 96m MOSSY STONE-SLATE GROUND PLANE
  // -------------------------------------------------------
  const planeTex = createGridTexture({
    bg: '#2c3d35',
    minorLine: 'rgba(182, 206, 178, 0.14)',
    majorLine: 'rgba(218, 232, 198, 0.28)',
    cells: 4,
    anisotropy: maxAnisotropy,
  });

  const matGround = new THREE.MeshStandardMaterial({
    map: planeTex,
    roughness: 0.86,
    metalness: 0.03,
  });
  const matRim = new THREE.MeshStandardMaterial({
    color: 0x1b2621,
    roughness: 0.9,
    metalness: 0.05,
  });
  const matFlagstone = new THREE.MeshStandardMaterial({
    color: 0x5c676c,
    roughness: 0.82,
    metalness: 0.06,
  });
  const matDarkWood = new THREE.MeshStandardMaterial({
    color: 0x3b261c,
    roughness: 0.72,
    metalness: 0.05,
  });
  const matStoneBlock = new THREE.MeshStandardMaterial({
    color: 0x455054,
    roughness: 0.76,
    metalness: 0.08,
  });

  function addBoxVisual(minX, maxX, minY, maxY, minZ, maxZ, material, { tileSize = 4, solid = true } = {}) {
    const w = maxX - minX;
    const h = maxY - minY;
    const d = maxZ - minZ;
    const geom = createWorldBoxGeometry(w, h, d, tileSize);
    const mesh = new THREE.Mesh(geom, material);
    mesh.position.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
    mesh.receiveShadow = true;
    mapGroup.add(mesh);
    if (solid) {
      colliders.push({ type: 'box', minX, maxX, minY, maxY, minZ, maxZ });
    }
    return mesh;
  }

  function addColliderBox(cx, baseY, cz, w, h, d) {
    colliders.push({
      type: 'box',
      minX: cx - w * 0.5,
      maxX: cx + w * 0.5,
      minY: baseY,
      maxY: baseY + h,
      minZ: cz - d * 0.5,
      maxZ: cz + d * 0.5,
    });
  }

  // Main ground slab (-48..48)
  addBoxVisual(-48, 48, -2.0, 0, -48, 48, matGround, { tileSize: 4 });
  addBoxVisual(-48.6, 48.6, -2.6, -2.0, -48.6, 48.6, matRim, { tileSize: 8, solid: false });

  // Subtle center duel courtyard stone ring at (0, 0.015, 5)
  const centerRing = new THREE.Mesh(
    new THREE.RingGeometry(2.3, 2.52, 48),
    new THREE.MeshBasicMaterial({ color: 0xe6c88a, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })
  );
  centerRing.rotation.x = -Math.PI * 0.5;
  centerRing.position.set(0, 0.015, 5);
  mapGroup.add(centerRing);

  // -------------------------------------------------------
  // 2. REUSABLE GLB LOADER (Auto-grounds minY to target y)
  // -------------------------------------------------------
  const loader = new GLTFLoader();
  const modelCache = new Map();

  async function placeGltfAsset(url, { x = 0, y = 0, z = 0, rotY = 0, scale = 1, targetHeight = null } = {}) {
    try {
      if (!modelCache.has(url)) {
        modelCache.set(url, loader.loadAsync(url));
      }
      const gltf = await modelCache.get(url);
      const obj = gltf.scene.clone(true);
      obj.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });

      const tmpBox = new THREE.Box3().setFromObject(obj);
      const rawH = Math.max(0.001, tmpBox.max.y - tmpBox.min.y);
      const s = targetHeight ? targetHeight / rawH : scale;
      obj.scale.setScalar(s);
      obj.rotation.y = rotY;
      obj.updateMatrixWorld(true);

      const worldBox = new THREE.Box3().setFromObject(obj);
      const cx = (worldBox.min.x + worldBox.max.x) * 0.5;
      const cz = (worldBox.min.z + worldBox.max.z) * 0.5;
      obj.position.set(x - cx, y - worldBox.min.y, z - cz);
      obj.updateMatrixWorld(true);
      mapGroup.add(obj);
      return obj;
    } catch (err) {
      console.warn('Failed loading map asset:', url, err);
      return null;
    }
  }

  // Helper: place hollow archways with left/right pillar colliders so center opening stays passable
  function placeArchGate(x, z, rotY = 0, scale = 1) {
    placeGltfAsset('/models/world/ArchBanner.glb', { x, y: 0, z, rotY, scale });
    const halfSpan = 2.1 * scale;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    addColliderBox(x - halfSpan * cos, 0, z + halfSpan * sin, 0.7 * scale, 4.9 * scale, 0.7 * scale);
    addColliderBox(x + halfSpan * cos, 0, z - halfSpan * sin, 0.7 * scale, 4.9 * scale, 0.7 * scale);
  }

  // Helper: mount hanging paper lantern onto a grounded dark-cedar samurai lantern post
  function placeStandingLantern(x, baseY, z, { url = '/models/world/Lamp01.glb', armDir = 1, postH = 2.75 } = {}) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, postH, 0.16), matDarkWood);
    post.position.set(x, baseY + postH * 0.5, z);
    post.castShadow = true;
    post.receiveShadow = true;
    mapGroup.add(post);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.12, 0.12), matDarkWood);
    arm.position.set(x + armDir * 0.28, baseY + postH - 0.12, z);
    arm.castShadow = true;
    mapGroup.add(arm);

    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.46), matStoneBlock);
    foot.position.set(x, baseY + 0.12, z);
    foot.castShadow = true;
    foot.receiveShadow = true;
    mapGroup.add(foot);

    placeGltfAsset(url, { x: x + armDir * 0.48, y: baseY + postH - 1.55, z, scale: 0.78 });
    addColliderBox(x, baseY, z, 0.48, postH, 0.48);
  }

  // -------------------------------------------------------
  // 3. ZONE A — NORTH SHOGUN SHRINE TERRACE (0, 0, -15)
  // BuildingBase: 15.55W x 1.82H x 23.42D -> Z spans [-26.71 .. -3.29]
  // EntranceStairs: 4.03W x 1.82H x 4.57D -> flush Z [-3.29 .. +1.28]
  // -------------------------------------------------------
  placeGltfAsset('/models/world/BuildingBase.glb', { x: 0, y: 0, z: -15, scale: 1 });
  addColliderBox(0, 0, -15, 15.3, 1.82, 23.1);

  placeGltfAsset('/models/world/EntranceStairs.glb', { x: 0, y: 0, z: -1.0, scale: 1 });
  colliders.push({
    type: 'ramp',
    minX: -2.0,
    maxX: 2.0,
    minZ: -3.3,
    maxZ: 1.25,
    yStart: 0,
    yEnd: 1.82,
    axis: 'z',
    dir: -1,
    thickness: 0.35,
  });

  // Shrine rooftop props (y = 1.82)
  placeGltfAsset('/models/world/MainAltar.glb', { x: 0, y: 1.82, z: -21.5, scale: 1.15 });
  addColliderBox(0, 1.82, -21.5, 3.2, 1.4, 2.2);

  placeGltfAsset('/models/world/BellStructure.glb', { x: 0, y: 1.82, z: -10.5, scale: 1 });
  placeGltfAsset('/models/world/Bell.glb', { x: 0, y: 1.82 + 0.92, z: -10.5, scale: 0.95 });
  addColliderBox(-1.5, 1.82, -10.5, 0.6, 3.4, 0.75);
  addColliderBox(1.5, 1.82, -10.5, 0.6, 3.4, 0.75);

  for (const sx of [-5.2, 5.2]) {
    placeGltfAsset('/models/world/Drum.glb', { x: sx, y: 1.82, z: -16.5, scale: 1 });
    addColliderBox(sx, 1.82, -16.5, 1.75, 1.55, 1.8);
    placeStandingLantern(sx * 0.72, 1.82, -5.0, {
      url: '/models/world/Lamp01.glb',
      armDir: sx > 0 ? -1 : 1,
      postH: 2.55,
    });
    placeGltfAsset('/models/world/Fence01.glb', { x: sx > 0 ? 7.3 : -7.3, y: 1.82, z: -11, rotY: Math.PI * 0.5, scale: 1 });
    addColliderBox(sx > 0 ? 7.3 : -7.3, 1.82, -11, 0.55, 1.8, 6.0);
  }

  // -------------------------------------------------------
  // 4. ZONE B — CENTRAL DUEL COURTYARD & CEREMONIAL GATES
  // -------------------------------------------------------
  placeArchGate(0, 15.5, 0, 1.08);
  placeArchGate(-12.5, 5.0, Math.PI * 0.36, 0.96);
  placeArchGate(12.5, 5.0, -Math.PI * 0.36, 0.96);

  // Clean weathered flagstone walkway from spawn (z=22) -> gate (z=15.5) -> courtyard -> stairs (z=1.3)
  for (let pz = 21.0; pz >= 2.2; pz -= 1.85) {
    const w = pz >= 4.5 && pz <= 6.5 ? 3.8 : 2.9;
    addBoxVisual(-w * 0.5, w * 0.5, 0, 0.045, pz - 0.72, pz + 0.72, matFlagstone, { tileSize: 2, solid: false });
  }

  placeStandingLantern(-4.2, 0, 13.5, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.85 });
  placeStandingLantern(4.2, 0, 13.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.85 });
  placeStandingLantern(-4.2, 0, 3.2, { url: '/models/world/Lamp01.glb', armDir: 1, postH: 2.7 });
  placeStandingLantern(4.2, 0, 3.2, { url: '/models/world/Lamp01.glb', armDir: -1, postH: 2.7 });

  // -------------------------------------------------------
  // 5. ZONE C — WEST WALL-RUN RUINS & STEALTH COVER (x = -16..-24)
  // -------------------------------------------------------
  // Tall wooden wall explicitly tuned for wall-running & wall slashes (11.5m long x 5.65m tall)
  placeGltfAsset('/models/world/RoomWall01.glb', { x: -17.5, y: 0, z: -5.5, rotY: Math.PI * 0.5, scale: 0.72 });
  addColliderBox(-17.5, 0, -5.5, 0.65, 5.6, 11.5);

  // Dark stone launch blocks flanking West wall-run lane (clean geometry, ledge-hangable)
  addBoxVisual(-17.0, -14.2, 0, 1.45, -14.5, -12.0, matStoneBlock, { tileSize: 2, solid: true });
  addBoxVisual(-17.0, -14.2, 0, 2.55, -17.8, -15.2, matStoneBlock, { tileSize: 2, solid: true });

  placeGltfAsset('/models/world/Bench_01_Art.glb', { x: -13.0, y: 0, z: 11.0, rotY: 0.25, scale: 1.0 });
  addColliderBox(-13.0, 0, 11.0, 3.8, 0.8, 1.4);

  for (const [bx, bz] of [[-14.8, -0.5], [-15.8, 0.8], [14.5, 11.5]]) {
    placeGltfAsset('/models/world/Barrel.glb', { x: bx, y: 0, z: bz, scale: 1.05 });
    addColliderBox(bx, 0, bz, 1.15, 1.25, 1.15);
  }

  // -------------------------------------------------------
  // 6. ZONE D — EAST HIGH-GROUND BOULDERS & BOW PERCH (x = +15..+24)
  // -------------------------------------------------------
  // Stepped rocks (y = 0 -> 2.4m -> 3.8m) overlooking central courtyard
  placeGltfAsset('/models/world/Rock_01_Art.glb', { x: 16.0, y: 0, z: -2.0, rotY: 0.4, scale: 1.0 });
  addColliderBox(16.0, 0, -2.0, 3.8, 2.3, 2.7);

  placeGltfAsset('/models/world/Rock_03_Art.glb', { x: 19.5, y: 0, z: -8.0, rotY: -0.5, scale: 0.88 });
  addColliderBox(19.5, 0, -8.0, 5.4, 3.7, 4.0);

  placeStandingLantern(14.5, 0, -11.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.85 });

  // -------------------------------------------------------
  // 7. VALLEY PERIMETER TREES, BOULDERS & SHRUBS (22–34m Ring)
  // Only slim trunk colliders on trees so branches remain runnable under!
  // -------------------------------------------------------
  const trees = [
    { url: '/models/world/Tree_01_Art.glb', x: -24, z: 14, rotY: 0.3, scale: 0.85 },
    { url: '/models/world/Tree_02_Art.glb', x: 24, z: 14, rotY: 1.9, scale: 0.85 },
    { url: '/models/world/Tree_04_Art.glb', x: -25, z: -22, rotY: 0.8, scale: 0.9 },
    { url: '/models/world/Tree_01_Art.glb', x: 25, z: -22, rotY: 2.5, scale: 0.9 },
    { url: '/models/world/Tree_02_Art.glb', x: 0, z: -33, rotY: 0.1, scale: 0.95 },
  ];
  for (const t of trees) {
    placeGltfAsset(t.url, { x: t.x, y: 0, z: t.z, rotY: t.rotY, scale: t.scale });
    addColliderBox(t.x, 0, t.z, 1.2, 5.5, 1.2);
  }

  for (const [rx, rz, ry, sc] of [
    [-26, -4, 0.9, 0.9],
    [27, 2, -0.7, 0.85],
    [-16, -29, 1.4, 0.82],
    [16, -29, 2.1, 0.82],
  ]) {
    placeGltfAsset('/models/world/Rock_03_Art.glb', { x: rx, y: 0, z: rz, rotY: ry, scale: sc });
    addColliderBox(rx, 0, rz, 5.2 * sc, 3.8 * sc, 3.8 * sc);
  }

  for (const [bx, bz, ry] of [
    [-8.5, 15.5, 0.3],
    [8.5, 15.5, 1.2],
    [-10.2, -3.8, 0.8],
    [10.2, -3.8, 2.2],
    [-20.5, 6.0, 1.7],
    [20.5, 7.0, 0.4],
  ]) {
    placeGltfAsset('/models/world/Bush_01_Art.glb', { x: bx, y: 0, z: bz, rotY: ry, scale: 1.0 });
  }

  return {
    mapGroup,
    colliders,
    beacons,
    targets,
    placeGltfAsset,
    spawn: { x: 0, y: 0, z: 22, yaw: Math.PI },
    skyHex: 0x5c7c89,
    fogHex: 0x5c7c89,
  };
}
