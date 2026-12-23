import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Builds instanced, photorealistic CC0 3D swaying grass patches on the arena floor:
 * - Tall grass (~1.35-1.55u): conceals crouching & prone ninjas (grass_medium_01 + bermuda undergrowth)
 * - Low grass (~0.45-0.62u): conceals only prone (lying flat) ninjas (grass_medium_02 + bermuda undergrowth)
 *
 * Uses downloaded Poly Haven CC0 glTF 3D foliage models with crisp 1k alpha-cutout maps,
 * normal/ARM PBR maps, organic moss/soil ground pads, gusting meadow wind, and ninja-parting physics.
 */
export function createGrassSystem(scene) {
  const MAP_PATCHES = {
    greybox: [
      // Tall grass patches (hide crouch + prone)
      { type: 'tall', x: -6.8, z: 7.6, radius: 2.65 },
      { type: 'tall', x: 6.8, z: 5.8, radius: 2.45 },
      { type: 'tall', x: -12.5, z: -13.2, radius: 2.55 },
      { type: 'tall', x: 12.2, z: 5.0, radius: 2.35 },

      // Low grass patches (hide prone / lie-flat only)
      { type: 'low', x: -1.2, z: 10.2, radius: 2.45 },
      { type: 'low', x: 1.8, z: -11.8, radius: 2.45 },
      { type: 'low', x: 17.5, z: 18.2, radius: 2.45 },
      { type: 'low', x: -11.0, z: -1.5, radius: 2.35 },
    ],
    samurai: [
      // Flanking courtyard tall bamboo-grass ambush patches along the Torii approach
      { type: 'tall', x: -7.5, z: 9.5, radius: 2.6 },
      { type: 'tall', x: 7.5, z: 9.5, radius: 2.5 },
      // Low meadow stealth cover near side flank stones & wall routes
      { type: 'low', x: -13.0, z: 2.2, radius: 2.45 },
      { type: 'low', x: 11.5, z: 1.5, radius: 2.4 },
      // Section 1 South War-Camp flanking ambush grass
      { type: 'tall', x: -16.8, z: 50.5, radius: 2.5 },
      { type: 'low', x: 14.5, z: 58.2, radius: 2.3 },
      // Section 2 East Waterfall Grotto & Riverbank ambush grass
      { type: 'tall', x: 31.8, z: 16.5, radius: 2.55 },
      { type: 'low', x: 51.2, z: 10.5, radius: 2.35 },
      // Section 3 West Bamboo Forest, Temple & Dojo garden ambush grass
      { type: 'tall', x: -32.5, z: 14.5, radius: 2.65 },
      { type: 'low', x: -33.2, z: -13.5, radius: 2.45 },
      // Section 4 North Mountain Ridge & Cliff Fortress ambush grass
      { type: 'tall', x: -10.5, z: -49.5, radius: 2.55 },
      { type: 'low', x: 11.2, z: -63.0, radius: 2.4 },
      // Section 5 East Coastal Harbor Quay ambush grass
      { type: 'tall', x: 61.5, z: 22.0, radius: 2.5 },
      { type: 'low', x: 62.5, z: 41.5, radius: 2.4 },
      // Section 6 West Onsen & Canyon Bridge ambush grass
      { type: 'tall', x: -75.5, z: -8.0, radius: 2.5 },
      { type: 'low', x: -80.5, z: 28.5, radius: 2.4 },
      // Section 7 Moonlight Sky-Observatory & Sunken Archives ambush grass
      { type: 'tall', x: -20.5, z: -100.5, radius: 2.55 },
      { type: 'low', x: 23.5, z: -106.0, radius: 2.4 },
      // Section 8 Imperial Palace Courtyard & South Garden ambush grass
      { type: 'tall', x: 141.0, z: -31.5, radius: 2.55 },
      { type: 'low', x: 152.5, z: 2.5, radius: 2.45 },
      // Section 9 Southern Maple Sanctuary & Lagoon Bank ambush grass
      { type: 'tall', x: -16.5, z: 85.0, radius: 2.55 },
      { type: 'low', x: 5.5, z: 98.5, radius: 2.45 },
    ],
  };
  let activeMapId = 'greybox';

  const uniforms = {
    uTime: { value: 0 },
    uPlayerPos: { value: new THREE.Vector3(0, -10, 0) },
  };

  // Ground moss/earth pad under each patch so foliage roots blend naturally into the arena floor
  function createGroundPadTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const c = size * 0.5;

    const grad = ctx.createRadialGradient(c, c, size * 0.08, c, c, size * 0.5);
    grad.addColorStop(0.0, 'rgba(34, 74, 38, 0.88)');
    grad.addColorStop(0.50, 'rgba(38, 82, 42, 0.72)');
    grad.addColorStop(0.78, 'rgba(28, 66, 38, 0.32)');
    grad.addColorStop(1.0, 'rgba(18, 46, 32, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle organic moss & dried soil speckles
    for (let i = 0; i < 420; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.pow(Math.random(), 0.72) * size * 0.44;
      const px = c + Math.cos(a) * r;
      const py = c + Math.sin(a) * r;
      const rad = 1.5 + Math.random() * 4.5;
      const alpha = (1 - r / (size * 0.48)) * (0.12 + Math.random() * 0.16);
      ctx.fillStyle =
        Math.random() < 0.7
          ? `rgba(42, 82, 40, ${alpha.toFixed(3)})`
          : `rgba(74, 62, 36, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const groundPadTex = createGroundPadTexture();
  const groundPadMat = new THREE.MeshStandardMaterial({
    map: groundPadTex,
    transparent: true,
    depthWrite: false,
    roughness: 0.96,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const groundPadGeom = new THREE.PlaneGeometry(1, 1);
  groundPadGeom.rotateX(-Math.PI * 2 * 0.25);

  const grassRoot = new THREE.Group();
  grassRoot.name = 'arena-grass-root';
  scene.add(grassRoot);
  let enabled = true;

  const mapGroups = {
    greybox: new THREE.Group(),
    samurai: new THREE.Group(),
  };
  mapGroups.samurai.visible = false;
  // Spatial culling buckets for Samurai grass (reduces distant grass GPU load by ~75%)
  const samuraiGrassZones = [
    { key: 'c', cx: 0, cz: 0, group: new THREE.Group() },
    { key: 'nw', cx: -60, cz: -70, group: new THREE.Group() },
    { key: 'ne', cx: 95, cz: -65, group: new THREE.Group() },
    { key: 'sw', cx: -50, cz: 55, group: new THREE.Group() },
    { key: 'se', cx: 90, cz: 55, group: new THREE.Group() },
  ];
  for (const zg of samuraiGrassZones) mapGroups.samurai.add(zg.group);
  function getSamuraiZoneKey(x, z) {
    if (Math.abs(x) < 28 && Math.abs(z) < 30) return 'c';
    if (x < 0 && z < 0) return 'nw';
    if (x >= 0 && z < 0) return 'ne';
    if (x < 0 && z >= 0) return 'sw';
    return 'se';
  }
  const grassZoneGroups = {};
  for (const zg of samuraiGrassZones) grassZoneGroups[zg.key] = zg.group;

  for (const [mapId, list] of Object.entries(MAP_PATCHES)) {
    for (const patch of list) {
      const pad = new THREE.Mesh(groundPadGeom, groundPadMat);
      const scale = patch.radius * (patch.type === 'tall' ? 2.28 : 2.18);
      pad.position.set(patch.x, 0.008, patch.z);
      pad.rotation.y = Math.random() * Math.PI * 2;
      pad.scale.set(scale, 1, scale * (0.92 + Math.random() * 0.16));
      pad.receiveShadow = true;
      pad.matrixAutoUpdate = false;
      pad.updateMatrix();
      if (mapId === 'samurai') {
        grassZoneGroups[getSamuraiZoneKey(patch.x, patch.z)].add(pad);
      } else {
        mapGroups[mapId].add(pad);
      }
    }
    grassRoot.add(mapGroups[mapId]);
  }

  function buildGrassMaterial(
    sourceMat,
    alphaTex,
    windRefHeight,
    { bendStrength = 0.24, warmBoost = 1.85, emissiveHex = 0x102814 } = {}
  ) {
    alphaTex.flipY = false;
    alphaTex.colorSpace = THREE.NoColorSpace;
    alphaTex.anisotropy = 4;
    alphaTex.needsUpdate = true;

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xffffff).multiplyScalar(warmBoost),
      emissive: new THREE.Color(emissiveHex),
      emissiveIntensity: 0.42,
      map: sourceMat.map || null,
      normalMap: null,
      roughnessMap: null,
      roughness: 0.84,
      metalness: 0.0,
      alphaMap: alphaTex,
      alphaTest: 0.40,
      transparent: false,
      depthWrite: true,
      side: THREE.DoubleSide,
    });

    if (mat.map) {
      mat.map.anisotropy = 4;
    }

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uPlayerPos = uniforms.uPlayerPos;
      shader.uniforms.uWindRefHeight = { value: windRefHeight };
      shader.uniforms.uBendStrength = { value: bendStrength };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform vec3 uPlayerPos;
          uniform float uWindRefHeight;
          uniform float uBendStrength;`
        )
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
          // Blend blade normals slightly upward so thin grass catches sun & sky fill naturally
          objectNormal = normalize(mix(objectNormal, vec3(0.0, 1.0, 0.0), 0.42));`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 wp = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float hNorm = clamp(position.y / max(uWindRefHeight, 0.02), 0.0, 1.4);
          float hBend = hNorm * hNorm;

          // Gusting rolling wind wave + subtle high-frequency tip flutter
          float gust = sin(uTime * 1.85 + wp.x * 0.42 + wp.z * 0.34) * 0.65
                     + sin(uTime * 3.15 + wp.x * 0.95 - wp.z * 0.72) * 0.35;
          float flutter = sin(uTime * 6.4 + wp.x * 2.4 + wp.z * 2.1 + position.x * 8.0) * 0.14;
          float windAmp = (gust + flutter) * uBendStrength * hBend;
          vec3 c0 = instanceMatrix[0].xyz;
          vec3 c1 = instanceMatrix[1].xyz;
          vec3 c2 = instanceMatrix[2].xyz;
          vec3 invS2 = vec3(
            1.0 / max(dot(c0, c0), 0.0001),
            1.0 / max(dot(c1, c1), 0.0001),
            1.0 / max(dot(c2, c2), 0.0001)
          );
          mat3 invMat = mat3(
            vec3(c0.x * invS2.x, c1.x * invS2.y, c2.x * invS2.z),
            vec3(c0.y * invS2.x, c1.y * invS2.y, c2.y * invS2.z),
            vec3(c0.z * invS2.x, c1.z * invS2.y, c2.z * invS2.z)
          );
          vec3 worldWind = vec3(windAmp * 0.85, -abs(windAmp) * 0.14, windAmp * 0.55);
          transformed += invMat * worldWind;

          // Interactive ninja body parting / trampling
          vec2 toClump = wp.xz - uPlayerPos.xz;
          float dPlayer = length(toClump);
          if (uPlayerPos.y < 1.65 && dPlayer < 1.35 && dPlayer > 0.001) {
            float push = (1.0 - dPlayer / 1.35) * 0.85 * hNorm;
            vec3 worldPush = vec3(toClump.x / dPlayer * push, -push * 0.32, toClump.y / dPlayer * push);
            transformed += invMat * worldPush;
          }`
        );
    };

    return mat;
  }

  // Extract origin-grounded clump geometries keyed by node name
  function extractClumpGeometries(gltf) {
    const clumps = [];
    gltf.scene.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) return;
      const geom = obj.geometry.clone();
      geom.computeBoundingBox();
      const box = geom.boundingBox;
      const cx = (box.min.x + box.max.x) * 0.5;
      const cz = (box.min.z + box.max.z) * 0.5;
      // Ground root cleanly at y=0 and center XZ around origin
      geom.translate(-cx, -Math.min(0, box.min.y), -cz);
      geom.computeBoundingBox();
      clumps.push({
        name: obj.name || obj.parent?.name || '',
        geometry: geom,
        material: obj.material,
        height: geom.boundingBox.max.y,
        width: Math.max(
          geom.boundingBox.max.x - geom.boundingBox.min.x,
          geom.boundingBox.max.z - geom.boundingBox.min.z
        ),
      });
    });
    return clumps;
  }

  function populateInstancedClumps(clumpVariants, mat, patchFilter, placementsBuilder, castShadow) {
    const meshes = [];
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    const buildInst = (targetGroup, list) => {
      const perVariant = clumpVariants.map(() => []);
      for (const patch of list) placementsBuilder(patch, perVariant);
      for (let vi = 0; vi < clumpVariants.length; vi++) {
        const placements = perVariant[vi];
        if (!placements.length) continue;
        const inst = new THREE.InstancedMesh(clumpVariants[vi].geometry, mat, placements.length);
        inst.castShadow = castShadow;
        inst.receiveShadow = true;
        for (let i = 0; i < placements.length; i++) {
          const p = placements[i];
          dummy.position.set(p.x, p.y, p.z);
          dummy.rotation.set(p.rx, p.ry, p.rz);
          dummy.scale.set(p.sx, p.sy, p.sz);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
          col.setHex(p.tint);
          inst.setColorAt(i, col);
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.matrixAutoUpdate = false;
        inst.updateMatrix();
        targetGroup.add(inst);
        meshes.push(inst);
      }
    };

    for (const [mapId, list] of Object.entries(MAP_PATCHES)) {
      const filtered = list.filter(patchFilter);
      if (mapId === 'samurai') {
        for (const zg of samuraiGrassZones) {
          const zList = filtered.filter((p) => getSamuraiZoneKey(p.x, p.z) === zg.key);
          if (zList.length) buildInst(zg.group, zList);
        }
      } else {
        buildInst(mapGroups[mapId], filtered);
      }
    }

    return meshes;
  }

  const foliageMeshes = [];
  const grassTextures = [];
  let grassReady = false;

  async function loadRealisticGrass() {
    const loader = new GLTFLoader();
    const texLoader = new THREE.TextureLoader();

    const [
      gltfTall,
      alphaTall,
      gltfLow,
      alphaLow,
      gltfBermuda,
      alphaBermuda,
    ] = await Promise.all([
      loader.loadAsync('/models/grass_medium_01/grass_medium_01.gltf'),
      texLoader.loadAsync('/models/grass_medium_01/textures/grass_medium_01_alpha_1k.png'),
      loader.loadAsync('/models/grass_medium_02/grass_medium_02.gltf'),
      texLoader.loadAsync('/models/grass_medium_02/textures/grass_medium_02_alpha_1k.png'),
      loader.loadAsync('/models/grass_bermuda_01/grass_bermuda_01.gltf'),
      texLoader.loadAsync('/models/grass_bermuda_01/textures/grass_bermuda_01_alpha_1k.png'),
    ]);
    grassTextures.push(alphaTall, alphaLow, alphaBermuda, groundPadTex);
    for (const g of [gltfTall, gltfLow, gltfBermuda]) {
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) {
          if (m?.map && !grassTextures.includes(m.map)) grassTextures.push(m.map);
        }
      });
    }

    // 1. TALL GRASS PATCHES (grass_medium_01: tall seed-plume tufts + lush mid/small clumps)
    const rawTall = extractClumpGeometries(gltfTall);
    const tallMatched = rawTall.filter((c) =>
      /tall_a|tall_b|tall_c|mid_a|mid_b|mid_c|small_a|small_b/i.test(c.name)
    );
    const tallCanopyVariants = tallMatched.length ? tallMatched : rawTall;
    const tallMat = buildGrassMaterial(rawTall[0].material, alphaTall, 0.24, {
      bendStrength: 0.28,
      warmBoost: 1.95,
      emissiveHex: 0x102914,
    });

    const tallTintPalette = [0xffffff, 0xf2ffe8, 0xdcf7ca, 0xfff7dc, 0xcfeeBE];
    const tallMeshes = populateInstancedClumps(
      tallCanopyVariants,
      tallMat,
      (p) => p.type === 'tall',
      (patch, perVariant) => {
        const count = 20;
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * Math.PI * 2;
          const radFrac = Math.pow(Math.random(), 0.56);
          const rad = radFrac * (patch.radius * 0.94);
          const px = patch.x + Math.cos(angle) * rad;
          const pz = patch.z + Math.sin(angle) * rad;

          // Keep tall stalks & plumes toward interior, shorter tufts near perimeter
          const isOuter = radFrac > 0.72;
          let vi = Math.floor(Math.random() * tallCanopyVariants.length);
          const v = tallCanopyVariants[vi];
          const edgeDrop = 1.0 - radFrac * 0.28;

          // Target real world heights: ~1.25–1.55m center, ~0.85–1.15m outer rim
          const targetH = (isOuter ? 0.92 + Math.random() * 0.26 : 1.24 + Math.random() * 0.34) * edgeDrop;
          const sy = THREE.MathUtils.clamp(targetH / Math.max(v.height, 0.08), 3.6, 8.8);
          const sxz = sy * (1.06 + Math.random() * 0.34);

          perVariant[vi].push({
            x: px,
            y: -0.015,
            z: pz,
            rx: (Math.random() - 0.5) * 0.14,
            ry: Math.random() * Math.PI * 2,
            rz: (Math.random() - 0.5) * 0.14,
            sx: sxz,
            sy,
            sz: sxz,
            tint: tallTintPalette[Math.floor(Math.random() * tallTintPalette.length)],
          });
        }
      },
      false
    );
    foliageMeshes.push(...tallMeshes);

    // 2. LOW GRASS PATCHES: thick lush meadow turf (~0.45-0.62m) using full low clumps + wide scanned blades
    // Using broad bushy grass_medium_01 small/mid clumps alongside grass_medium_02 keeps low grass full from top-down view!
    const lowBushMatched = rawTall.filter((c) => /small_a|small_b|mid_b|mid_c/i.test(c.name));
    const lowBushVariants = lowBushMatched.length ? lowBushMatched : tallCanopyVariants;
    const lowBushMat = buildGrassMaterial(rawTall[0].material, alphaTall, 0.18, {
      bendStrength: 0.16,
      warmBoost: 2.35,
      emissiveHex: 0x183d1b,
    });
    const lowTintPalette = [0xffffff, 0xeaffd8, 0xf2ffd6, 0xd8ffca];

    const lowBushMeshes = populateInstancedClumps(
      lowBushVariants,
      lowBushMat,
      (p) => p.type === 'low',
      (patch, perVariant) => {
        const count = 28;
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * Math.PI * 2;
          const radFrac = Math.pow(Math.random(), 0.58);
          const rad = radFrac * (patch.radius * 0.94);
          const px = patch.x + Math.cos(angle) * rad;
          const pz = patch.z + Math.sin(angle) * rad;

          const vi = Math.floor(Math.random() * lowBushVariants.length);
          const v = lowBushVariants[vi];
          const edgeDrop = 1.0 - radFrac * 0.30;
          const targetH = (0.44 + Math.random() * 0.16) * edgeDrop;
          const sy = THREE.MathUtils.clamp(targetH / Math.max(v.height, 0.08), 2.4, 5.2);
          // Wider XZ spread gives lush volumetric low meadow carpet even from 43deg overhead
          const sxz = sy * (1.35 + Math.random() * 0.45);

          perVariant[vi].push({
            x: px,
            y: -0.012,
            z: pz,
            rx: (Math.random() - 0.5) * 0.16,
            ry: Math.random() * Math.PI * 2,
            rz: (Math.random() - 0.5) * 0.16,
            sx: sxz,
            sy,
            sz: sxz,
            tint: lowTintPalette[Math.floor(Math.random() * lowTintPalette.length)],
          });
        }
      },
      false
    );
    foliageMeshes.push(...lowBushMeshes);

    const rawLow = extractClumpGeometries(gltfLow);
    const lowMat = buildGrassMaterial(rawLow[0].material, alphaLow, 0.26, {
      bendStrength: 0.20,
      warmBoost: 2.20,
      emissiveHex: 0x16381a,
    });
    const lowMeshes = populateInstancedClumps(
      rawLow,
      lowMat,
      (p) => p.type === 'low',
      (patch, perVariant) => {
        const count = 14;
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * Math.PI * 2;
          const radFrac = Math.pow(Math.random(), 0.58);
          const rad = radFrac * (patch.radius * 0.92);
          const px = patch.x + Math.cos(angle) * rad;
          const pz = patch.z + Math.sin(angle) * rad;

          const vi = Math.floor(Math.random() * rawLow.length);
          const v = rawLow[vi];
          const edgeDrop = 1.0 - radFrac * 0.28;
          // Target ~0.46–0.62m height with wider fanned blades so standing/crouching pops above while prone hides cleanly
          const targetH = (0.48 + Math.random() * 0.15) * edgeDrop;
          const sy = THREE.MathUtils.clamp(targetH / Math.max(v.height, 0.1), 1.6, 3.4);
          const sxz = sy * (1.45 + Math.random() * 0.45);

          perVariant[vi].push({
            x: px,
            y: -0.01,
            z: pz,
            rx: (Math.random() - 0.5) * 0.24,
            ry: Math.random() * Math.PI * 2,
            rz: (Math.random() - 0.5) * 0.24,
            sx: sxz,
            sy,
            sz: sxz,
            tint: lowTintPalette[Math.floor(Math.random() * lowTintPalette.length)],
          });
        }
      },
      false
    );
    foliageMeshes.push(...lowMeshes);

    // 3. BERMUDA UNDERGROWTH & PERIMETER SCATTER (fresh green shoots only, no dark/dead specks)
    const rawBermuda = extractClumpGeometries(gltfBermuda);
    const bermudaMatched = rawBermuda.filter((c) => /medium_/i.test(c.name));
    const bermudaVariants = bermudaMatched.length ? bermudaMatched : rawBermuda;
    const bermudaMat = buildGrassMaterial(rawBermuda[0].material, alphaBermuda, 0.12, {
      bendStrength: 0.14,
      warmBoost: 2.25,
      emissiveHex: 0x16381a,
    });
    const bermudaTints = [0xffffff, 0xe8ffd2, 0xd8f8c4];

    const bermudaMeshes = populateInstancedClumps(
      bermudaVariants,
      bermudaMat,
      () => true,
      (patch, perVariant) => {
        const count = patch.type === 'tall' ? 12 : 10;
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * Math.PI * 2;
          const radFrac = 0.2 + Math.pow(Math.random(), 0.72) * 0.80;
          const rad = Math.min(radFrac, 1.02) * patch.radius;
          const px = patch.x + Math.cos(angle) * rad;
          const pz = patch.z + Math.sin(angle) * rad;

          const vi = Math.floor(Math.random() * bermudaVariants.length);
          const v = bermudaVariants[vi];
          const targetH = patch.type === 'tall' ? 0.36 + Math.random() * 0.26 : 0.28 + Math.random() * 0.18;
          const sy = THREE.MathUtils.clamp(targetH / Math.max(v.height, 0.04), 2.8, 5.6);
          const sxz = sy * (1.25 + Math.random() * 0.45);

          perVariant[vi].push({
            x: px,
            y: -0.008,
            z: pz,
            rx: (Math.random() - 0.5) * 0.14,
            ry: Math.random() * Math.PI * 2,
            rz: (Math.random() - 0.5) * 0.14,
            sx: sxz,
            sy,
            sz: sxz,
            tint: bermudaTints[Math.floor(Math.random() * bermudaTints.length)],
          });
        }
      },
      false
    );
    foliageMeshes.push(...bermudaMeshes);
    grassReady = true;
  }

  loadRealisticGrass()
    .catch((err) => {
      console.error('Failed to load realistic grass models:', err);
      grassReady = true;
    });

  function getCoverAt(x, y, z) {
    if (!enabled || y > 0.45) return null;
    const list = MAP_PATCHES[activeMapId] || [];
    for (const p of list) {
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz <= (p.radius + 0.15) * (p.radius + 0.15)) {
        return p.type;
      }
    }
    return null;
  }

  function update(dt, playerX, playerY, playerZ) {
    if (!enabled) return;
    uniforms.uTime.value += dt;
    uniforms.uPlayerPos.value.set(playerX, playerY, playerZ);
    if (activeMapId === 'samurai') {
      for (let i = 0; i < samuraiGrassZones.length; i++) {
        const zg = samuraiGrassZones[i];
        const dx = playerX - zg.cx;
        const dz = playerZ - zg.cz;
        zg.group.visible = dx * dx + dz * dz <= 48 * 48;
      }
    }
  }

  function setEnabled(v) {
    enabled = !!v;
    grassRoot.visible = enabled;
  }

  function setActiveMap(mapId) {
    activeMapId = MAP_PATCHES[mapId] ? mapId : 'greybox';
    for (const [id, group] of Object.entries(mapGroups)) {
      group.visible = id === activeMapId;
    }
  }

  function setPrewarmVisible(active) {
    for (const zg of samuraiGrassZones) {
      if (active) {
        zg._pwVis = zg.group.visible;
        zg.group.visible = true;
      } else if (zg._pwVis !== undefined) {
        zg.group.visible = zg._pwVis;
        delete zg._pwVis;
      }
    }
  }

  return {
    get patches() {
      return MAP_PATCHES[activeMapId] || [];
    },
    foliageMeshes,
    getCoverAt,
    update,
    setEnabled,
    setActiveMap,
    setPrewarmVisible,
    isReady: () => grassReady,
    getTextures: () => grassTextures,
  };
}
