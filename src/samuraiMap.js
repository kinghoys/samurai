import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGridTexture, createWorldBoxGeometry } from './textures.js';

/**
 * Expanded Samurai Shrine & Parkour Duel Arena built on the 96m x 96m mossy-slate plane
 * using measured CC0 .glb assets staged in `/models/world/`.
 *
 * Zones:
 * - A (North z=-15): Shogun Shrine Terrace, Stairs, Bell, Drums, Main Altar & Guardian Dragon
 * - B (Center z=0..29): Ceremonial Torii Gates, Flagstone Spine, South Trail & Entry Gate
 * - C (West x=-15..-24): Wall-Run Dojo Ruins, Stepped Pillars & Upper Dojo Loft (y=4.0m)
 * - D (East x=+14..+26): Lotus Pond, Crimson Arched Bridge, Boulders Perch & Samurai Outpost
 * - E (Southwest x=-19, z=23): 2-Tier Samurai Watchtower & Flank Wall-Run Panel
 * - F (Far North z=-33): Rear Zen Rock Sanctuary behind the Main Altar
 */
export function buildSamuraiMap(scene, maxAnisotropy = 8, { onColliderAdded, renderer = null, camera = null } = {}) {
  const mapGroup = new THREE.Group();
  mapGroup.name = 'samurai-map';
  scene.add(mapGroup);

  const colliders = [];
  const beacons = [];
  const targets = [];

  // -------------------------------------------------------
  // 1. SEAMLESS MUDDY WAR-CAMP TERRAIN + MEDIEVAL STONE MATERIALS
  // -------------------------------------------------------
  const texLoader = new THREE.TextureLoader();
  function loadPbrSet(dir, srgbDiff = true) {
    const diff = texLoader.load(`${dir}/diff_1k.jpg`);
    if (srgbDiff) diff.colorSpace = THREE.SRGBColorSpace;
    const nor = texLoader.load(`${dir}/nor_1k.jpg`);
    const rough = texLoader.load(`${dir}/rough_1k.jpg`);
    for (const t of [diff, nor, rough]) {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = maxAnisotropy;
    }
    return { diff, nor, rough };
  }

  const mudPbr = loadPbrSet('/textures/mud');
  const floorPbr = loadPbrSet('/textures/forest_floor');
  const cobblePbr = loadPbrSet('/textures/cobble_road');
  const mossyStonePbr = loadPbrSet('/textures/mossy_stone');

  // Continuous 96m x 96m world-blended Muddy War-Camp Ground (tileSize=3.2 => 1 repeat = 3.2m)
  // Mixes churned war-camp mud across the courtyard/roads/pond with forest-leaf soil on the outer field
  const matGround = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: mudPbr.diff,
    normalMap: mudPbr.nor,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: mudPbr.rough,
    roughness: 0.9,
    metalness: 0.02,
  });

  matGround.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorDiff = { value: floorPbr.diff };
    shader.uniforms.uFloorNor = { value: floorPbr.nor };
    shader.uniforms.uFloorRough = { value: floorPbr.rough };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uFloorDiff;
        uniform sampler2D uFloorNor;
        uniform sampler2D uFloorRough;
        varying vec3 vTerrainWorld;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbmTerrain(vec2 p) {
          return 0.65 * vnoise(p) + 0.35 * vnoise(p * 2.13 + vec2(7.3, 1.9));
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 groundUv = vTerrainWorld.xz * (1.0 / 3.4);
          vec2 macroUv = vTerrainWorld.xz * 0.085;
          float nMacro = fbmTerrain(macroUv);
          float nDetail = fbmTerrain(vTerrainWorld.xz * 0.34 + vec2(4.2, 8.7));

          // War-camp courtyard & shrine approach bias (inner arena + South War-Camp stays trampled mud,
          // blending smoothly into earthy forest-leaf turf toward outer woods)
          float campDist = length(vTerrainWorld.xz * vec2(0.95, 0.78));
          float pondMud = 1.0 - smoothstep(4.0, 14.0, length(vTerrainWorld.xz - vec2(21.0, 6.5)));
          float dojoMud = 1.0 - smoothstep(4.0, 14.0, length(vTerrainWorld.xz - vec2(-17.0, 4.0)));
          float southCampMud = 1.0 - smoothstep(6.0, 21.0, length(vTerrainWorld.xz - vec2(2.0, 46.0)));
          float eastRiverMud = 1.0 - smoothstep(7.0, 23.0, length(vTerrainWorld.xz - vec2(44.0, 4.0)));
          float westTempleMud = 1.0 - smoothstep(8.0, 26.0, length(vTerrainWorld.xz - vec2(-46.0, -4.0)));
          float northRidgeMud = 1.0 - smoothstep(8.0, 26.0, length(vTerrainWorld.xz - vec2(0.0, -58.0)));
          float eastHarborMud = 1.0 - smoothstep(10.0, 30.0, length(vTerrainWorld.xz - vec2(74.0, 26.0)));
          float westOnsenMud = 1.0 - smoothstep(10.0, 28.0, length(vTerrainWorld.xz - vec2(-88.0, 12.0)));
          float campWeight = 1.0 - smoothstep(14.0, 34.0, campDist);
          float areaBias = max(max(max(campWeight, southCampMud), max(eastRiverMud, westTempleMud)), max(max(max(northRidgeMud, eastHarborMud), westOnsenMud), max(pondMud, dojoMud)));
          float forestMask = clamp((1.0 - areaBias) * 0.78 + (nMacro - 0.45) * 0.85, 0.0, 1.0);
          forestMask = smoothstep(0.28, 0.76, forestMask);

          vec3 mudCol = texture2D(map, groundUv).rgb * vec3(0.84, 0.78, 0.71);
          vec3 floorCol = texture2D(uFloorDiff, groundUv * 0.92).rgb * vec3(0.86, 0.84, 0.76);
          float grime = mix(0.82, 1.08, nDetail);
          vec3 baseCol = mix(mudCol, floorCol, forestMask) * grime;

          // Subtle damp darkened ruts & muddy moisture pockets (organic FBM, never oval stickers)
          float wetMask = smoothstep(0.56, 0.76, nMacro * 0.65 + nDetail * 0.35 + pondMud * 0.25) * (1.0 - forestMask * 0.7);
          baseCol *= mix(1.0, 0.74, wetMask);
          diffuseColor.rgb *= baseCol;
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          vec2 gUvR = vTerrainWorld.xz * (1.0 / 3.4);
          float nMR = fbmTerrain(vTerrainWorld.xz * 0.085);
          float nDR = fbmTerrain(vTerrainWorld.xz * 0.34 + vec2(4.2, 8.7));
          float pondR = 1.0 - smoothstep(4.0, 14.0, length(vTerrainWorld.xz - vec2(21.0, 6.5)));
          float dojoR = 1.0 - smoothstep(4.0, 14.0, length(vTerrainWorld.xz - vec2(-17.0, 4.0)));
          float southR = 1.0 - smoothstep(6.0, 21.0, length(vTerrainWorld.xz - vec2(2.0, 46.0)));
          float eastR = 1.0 - smoothstep(7.0, 23.0, length(vTerrainWorld.xz - vec2(44.0, 4.0)));
          float westR = 1.0 - smoothstep(8.0, 26.0, length(vTerrainWorld.xz - vec2(-46.0, -4.0)));
          float northR = 1.0 - smoothstep(8.0, 26.0, length(vTerrainWorld.xz - vec2(0.0, -58.0)));
          float harborR = 1.0 - smoothstep(10.0, 30.0, length(vTerrainWorld.xz - vec2(74.0, 26.0)));
          float onsenR = 1.0 - smoothstep(10.0, 28.0, length(vTerrainWorld.xz - vec2(-88.0, 12.0)));
          float campR = 1.0 - smoothstep(14.0, 34.0, length(vTerrainWorld.xz * vec2(0.95, 0.78)));
          float fMaskR = smoothstep(0.28, 0.76, clamp((1.0 - max(max(max(campR, southR), max(eastR, westR)), max(max(max(northR, harborR), onsenR), max(pondR, dojoR)))) * 0.78 + (nMR - 0.45) * 0.85, 0.0, 1.0));
          float wMaskR = smoothstep(0.56, 0.76, nMR * 0.65 + nDR * 0.35 + max(pondR, eastR * 0.65) * 0.25) * (1.0 - fMaskR * 0.7);

          float rMud = texture2D(roughnessMap, gUvR).g;
          float rFloor = texture2D(uFloorRough, gUvR * 0.92).g;
          float baseR = mix(rMud, rFloor, fMaskR);
          roughnessFactor *= mix(baseR, baseR * 0.42, wMaskR);
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec2 gUvN = vTerrainWorld.xz * (1.0 / 3.4);
          float campN = 1.0 - smoothstep(14.0, 34.0, length(vTerrainWorld.xz * vec2(0.95, 0.78)));
          float fMaskN = smoothstep(0.28, 0.76, clamp((1.0 - campN) * 0.78, 0.0, 1.0));

          vec3 nMud = texture2D(normalMap, gUvN).xyz * 2.0 - 1.0;
          vec3 nFlr = texture2D(uFloorNor, gUvN * 0.92).xyz * 2.0 - 1.0;
          vec3 mapN = mix(nMud, nFlr, fMaskN);
          mapN.xy *= normalScale;
          normal = normalize(tbn * mapN);
        #endif`
      );
  };

  const matRim = new THREE.MeshStandardMaterial({
    color: 0x22201b,
    roughness: 0.9,
    metalness: 0.05,
  });
  const matCobbleRoad = new THREE.MeshStandardMaterial({
    color: 0xc8c4ba,
    map: cobblePbr.diff,
    normalMap: cobblePbr.nor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: cobblePbr.rough,
    roughness: 0.88,
    metalness: 0.03,
  });
  const matStoneBlock = new THREE.MeshStandardMaterial({
    color: 0xbabcb6,
    map: mossyStonePbr.diff,
    normalMap: mossyStonePbr.nor,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: mossyStonePbr.rough,
    roughness: 0.86,
    metalness: 0.03,
  });
  const matDarkWood = new THREE.MeshStandardMaterial({
    color: 0x452d1f,
    normalMap: mudPbr.nor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: mudPbr.rough,
    roughness: 0.78,
    metalness: 0.03,
  });
  const matCrimsonWood = new THREE.MeshStandardMaterial({
    color: 0x7c231b,
    normalMap: mudPbr.nor,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughnessMap: mudPbr.rough,
    roughness: 0.66,
    metalness: 0.04,
  });

  const waterNormalsTex = texLoader.load('/textures/waternormals.jpg');
  waterNormalsTex.wrapS = THREE.RepeatWrapping;
  waterNormalsTex.wrapT = THREE.RepeatWrapping;
  waterNormalsTex.anisotropy = maxAnisotropy;
  const waterUniforms = {
    uWaterTime: { value: 0 },
    uWaterNorm: { value: waterNormalsTex },
  };
  const matWater = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.08,
    metalness: 0.14,
    transparent: true,
    opacity: 0.86,
  });
  matWater.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
    shader.uniforms.uWaterNorm = waterUniforms.uWaterNorm;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWaterWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWaterTime;
        uniform sampler2D uWaterNorm;
        varying vec3 vWaterWorld;`
      )
      .replace(
        '#include <map_fragment>',
        `vec2 wUv1 = vWaterWorld.xz * 0.14 + vec2(uWaterTime * 0.035, uWaterTime * 0.075);
        vec2 wUv2 = vWaterWorld.xz * 0.24 + vec2(-uWaterTime * 0.055, uWaterTime * 0.045);
        vec3 n1 = texture2D(uWaterNorm, wUv1).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(uWaterNorm, wUv2).xyz * 2.0 - 1.0;
        vec3 wNorm = normalize(vec3((n1.x + n2.x) * 0.48, 1.0, (n1.y + n2.y) * 0.48));
        vec3 viewDirW = normalize(cameraPosition - vWaterWorld);
        float fresnel = pow(1.0 - clamp(dot(wNorm, viewDirW), 0.0, 1.0), 2.8);
        vec3 sunDirW = normalize(vec3(0.46, 0.72, 0.36));
        float sunSpec = pow(max(dot(reflect(-viewDirW, wNorm), sunDirW), 0.0), 68.0);
        vec3 deepWater = vec3(0.05, 0.26, 0.33);
        vec3 skyRefl = vec3(0.48, 0.74, 0.87);
        vec3 wColor = mix(deepWater, skyRefl, clamp(fresnel * 0.88 + 0.14, 0.0, 1.0));
        float plungeDist = length(vWaterWorld.xz - vec2(46.8, -9.2));
        float plungeFoam = (1.0 - smoothstep(1.2, 4.4, plungeDist)) * (0.35 + 0.35 * sin(plungeDist * 4.5 - uWaterTime * 5.2));
        wColor += vec3(0.95, 0.92, 0.82) * sunSpec * 1.1 + vec3(0.86, 0.96, 1.0) * clamp(plungeFoam, 0.0, 0.75);
        diffuseColor.rgb *= wColor;
        diffuseColor.a = clamp(0.80 + fresnel * 0.14 + plungeFoam * 0.18, 0.78, 0.96);`
      );
  };

  function addBoxVisual(minX, maxX, minY, maxY, minZ, maxZ, material, { tileSize = 4, solid = true } = {}) {
    const w = maxX - minX;
    const h = maxY - minY;
    const d = maxZ - minZ;
    const geom = createWorldBoxGeometry(w, h, d, tileSize);
    const mesh = new THREE.Mesh(geom, material);
    mesh.position.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
    mesh.receiveShadow = true;
    mesh.castShadow = maxY > 0.28;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mapGroup.add(mesh);
    if (solid) {
      colliders.push({ type: 'box', minX, maxX, minY, maxY, minZ, maxZ });
    }
    return mesh;
  }

  function pushCollider(box) {
    colliders.push(box);
    onColliderAdded?.(box);
  }

  function addColliderBox(cx, baseY, cz, w, h, d) {
    pushCollider({
      type: 'box',
      minX: cx - w * 0.5,
      maxX: cx + w * 0.5,
      minY: baseY,
      maxY: baseY + h,
      minZ: cz - d * 0.5,
      maxZ: cz + d * 0.5,
    });
  }

  function registerWorldBoxCollider(worldBox, mode = 'box', colliderScale = 0.88) {
    if (mode === 'none') return;
    if (mode === 'trunk') {
      const cx = (worldBox.min.x + worldBox.max.x) * 0.5;
      const cz = (worldBox.min.z + worldBox.max.z) * 0.5;
      pushCollider({
        type: 'box',
        minX: cx - 0.58,
        maxX: cx + 0.58,
        minY: worldBox.min.y,
        maxY: Math.min(worldBox.max.y, worldBox.min.y + 5.5),
        minZ: cz - 0.58,
        maxZ: cz + 0.58,
      });
      return;
    }
    const cx = (worldBox.min.x + worldBox.max.x) * 0.5;
    const cz = (worldBox.min.z + worldBox.max.z) * 0.5;
    const hw = Math.max(0.22, (worldBox.max.x - worldBox.min.x) * 0.5 * colliderScale);
    const hd = Math.max(0.22, (worldBox.max.z - worldBox.min.z) * 0.5 * colliderScale);
    pushCollider({
      type: 'box',
      minX: cx - hw,
      maxX: cx + hw,
      minY: worldBox.min.y,
      maxY: worldBox.max.y,
      minZ: cz - hd,
      maxZ: cz + hd,
    });
  }

  // Tightly voxelizes curved/hollow/sloped meshes (e.g. coiled Dragon, irregular mossy boulders, tree trunks)
  // into small XZ columns so hollow arches, leaning trunks & rock slopes match real mesh geometry.
  function registerMeshVoxelColliders(
    obj,
    cellSize = 0.72,
    shrink = 0.04,
    { materialRegex = null, maxHeightOffset = Infinity } = {}
  ) {
    const objBox = new THREE.Box3().setFromObject(obj);
    const maxAllowedY = objBox.min.y + maxHeightOffset;
    const cells = new Map();
    const v = new THREE.Vector3();
    const c = new THREE.Vector3();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();

    const stampPoint = (px, py, pz) => {
      if (py > maxAllowedY) return;
      const gx = Math.floor(px / cellSize);
      const gz = Math.floor(pz / cellSize);
      const key = ((gx + 2048) << 12) + (gz + 2048);
      let list = cells.get(key);
      if (!list) {
        list = [];
        cells.set(key, list);
      }
      // Group vertically separated spans inside the same XZ cell (e.g. under-arch vs dragon back)
      let merged = false;
      for (const band of list) {
        if (py >= band.minY - 0.85 && py <= band.maxY + 0.85) {
          band.minY = Math.min(band.minY, py);
          band.maxY = Math.max(band.maxY, py);
          merged = true;
          break;
        }
      }
      if (!merged) {
        list.push({ minY: py, maxY: py });
      }
    };

    obj.traverse((child) => {
      if (!child.isMesh || !child.visible || !child.geometry) return;
      if (materialRegex) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        const matches = mats.some((m) => m && materialRegex.test(m.name || ''));
        if (!matches) return;
      }
      const pos = child.geometry.attributes.position;
      if (!pos) return;
      const idx = child.geometry.index;
      const count = idx ? idx.count : pos.count;
      const mw = child.matrixWorld;
      const triCount = Math.floor(count / 3);
      const triStride = triCount > 2400 ? Math.ceil(triCount / 1800) : 1;
      const inc = 3 * triStride;

      for (let i = 0; i < count; i += inc) {
        const i0 = idx ? idx.getX(i) : i;
        const i1 = idx ? idx.getX(i + 1) : i + 1;
        const i2 = idx ? idx.getX(i + 2) : i + 2;
        if (i2 >= pos.count) break;
        a.fromBufferAttribute(pos, i0).applyMatrix4(mw);
        b.fromBufferAttribute(pos, i1).applyMatrix4(mw);
        v.fromBufferAttribute(pos, i2).applyMatrix4(mw);
        if (a.y > maxAllowedY && b.y > maxAllowedY && v.y > maxAllowedY) continue;
        const maxEdge = Math.max(a.distanceTo(b), b.distanceTo(v), a.distanceTo(v));
        const steps = Math.min(6, Math.max(1, Math.ceil(maxEdge / (cellSize * 0.55))));
        for (let ui = 0; ui <= steps; ui++) {
          const u = ui / steps;
          for (let vi = 0; vi <= steps - ui; vi++) {
            const w = vi / steps;
            const t = 1 - u - w;
            stampPoint(
              a.x * t + b.x * u + v.x * w,
              a.y * t + b.y * u + v.y * w,
              a.z * t + b.z * u + v.z * w
            );
          }
        }
      }
    });

    for (const [key, bands] of cells.entries()) {
      const gx = (key >> 12) - 2048;
      const gz = (key & 4095) - 2048;
      const minX = gx * cellSize + shrink;
      const maxX = (gx + 1) * cellSize - shrink;
      const minZ = gz * cellSize + shrink;
      const maxZ = (gz + 1) * cellSize - shrink;
      for (const band of bands) {
        if (band.minY <= objBox.min.y + 0.55) band.minY = objBox.min.y;
        if (band.maxY - band.minY < 0.08) band.maxY = band.minY + 0.14;
        pushCollider({
          type: 'box',
          minX,
          maxX,
          minY: band.minY,
          maxY: band.maxY,
          minZ,
          maxZ,
        });
      }
    }
    return cells.size;
  }

  // Main ground slab (-112..108 X, -84..70 Z for Sections 1-6)
  addBoxVisual(-112, 108, -2.0, 0, -84, 70, matGround, { tileSize: 3.4 });
  addBoxVisual(-112.6, 108.6, -2.6, -2.0, -84.6, 70.6, matRim, { tileSize: 8, solid: false });

  // Helper: Medieval Stone Road segment with chiseled flanking stone curb borders
  function addStoneRoad(minX, maxX, minZ, maxZ, curbAxis = 'x', h = 0.055) {
    addBoxVisual(minX, maxX, 0, h, minZ, maxZ, matCobbleRoad, { tileSize: 2.3, solid: false });
    const cw = 0.28;
    const ch = h + 0.045;
    if (curbAxis === 'x') {
      addBoxVisual(minX - cw, minX, 0, ch, minZ, maxZ, matStoneBlock, { tileSize: 2.2, solid: false });
      addBoxVisual(maxX, maxX + cw, 0, ch, minZ, maxZ, matStoneBlock, { tileSize: 2.2, solid: false });
    } else if (curbAxis === 'z') {
      addBoxVisual(minX, maxX, 0, ch, minZ - cw, minZ, matStoneBlock, { tileSize: 2.2, solid: false });
      addBoxVisual(minX, maxX, 0, ch, maxZ, maxZ + cw, matStoneBlock, { tileSize: 2.2, solid: false });
    }
  }

  // Carved Circular Stone Duel Plaza in Central Courtyard (x=0, z=5.5, radius=4.3m)
  const plazaDisc = new THREE.Mesh(new THREE.CylinderGeometry(4.3, 4.45, 0.06, 36), matCobbleRoad);
  plazaDisc.position.set(0, 0.03, 5.5);
  plazaDisc.receiveShadow = true;
  mapGroup.add(plazaDisc);
  // Subtle UV repeat matching road cobblestone density
  plazaDisc.geometry.attributes.uv.array.forEach((v, idx, arr) => {
    arr[idx] = v * 3.6;
  });
  plazaDisc.geometry.attributes.uv.needsUpdate = true;

  const plazaRim = new THREE.Mesh(new THREE.TorusGeometry(4.35, 0.16, 8, 40), matStoneBlock);
  plazaRim.rotation.x = Math.PI * 0.5;
  plazaRim.position.set(0, 0.06, 5.5);
  plazaRim.receiveShadow = true;
  plazaRim.castShadow = true;
  mapGroup.add(plazaRim);

  // -------------------------------------------------------
  // 2. GTA-STYLE STREAMING GLB LOADER (Concurrency pool + Cached sanitization + Sector culling)
  // -------------------------------------------------------
  const loader = new GLTFLoader();
  const modelCache = new Map();
  const modelPriority = new Map();
  const modelMetaCache = new WeakMap();
  const fetchQueue = [];
  const mountQueue = [];
  const MAX_CONCURRENT_FETCHES = 6;
  let activeFetches = 0;
  let totalScheduledAssets = 0;
  let mountedAssets = 0;
  let inFlightLoads = 0;
  let corePendingCount = 0;

  // Spatial Sector Chunks & Detail Groups:
  // Core/South chunks load at boot; outer chunks lazy-load only when player approaches within streamRadius!
  const sectors = [
    { name: 'center', x: 0, z: 4, streamRadius: Infinity, loaded: true, deferred: [], group: new THREE.Group() },
    { name: 'south', x: 2, z: 48, streamRadius: Infinity, loaded: true, deferred: [], group: new THREE.Group() },
    { name: 'east', x: 52, z: 0, streamRadius: 56, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'west', x: -52, z: -4, streamRadius: 56, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'north', x: 0, z: -60, streamRadius: 72, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'harbor', x: 86, z: 32, streamRadius: 74, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'onsen', x: -90, z: 12, streamRadius: 74, loaded: false, deferred: [], group: new THREE.Group() },
  ];
  for (const s of sectors) {
    mapGroup.add(s.group);
  }
  function getNearestSectorObj(x, z) {
    let best = sectors[0];
    let bestD = Infinity;
    for (let i = 0; i < sectors.length; i++) {
      const s = sectors[i];
      const d = (x - s.x) * (x - s.x) + (z - s.z) * (z - s.z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }
  function getNearestSector(x, z) {
    return getNearestSectorObj(x, z).group;
  }
  function getTargetChunk(x, z) {
    if (x * x + (z - 20) * (z - 20) <= 46 * 46) return sectors[0];
    return getNearestSectorObj(x, z);
  }

  // 2 Pooled PointLight slots tracking nearest campfires/sanctuaries (3x cheaper fragment shading than 6 global lights)
  const lightAnchors = [];
  const pooledLights = [
    new THREE.PointLight(0xff9b42, 0, 18, 1.4),
    new THREE.PointLight(0xff9b42, 0, 18, 1.4),
  ];
  mapGroup.add(pooledLights[0], pooledLights[1]);
  function registerLightAnchor(x, y, z, color, intensity, distance, decay) {
    lightAnchors.push({ x, y, z, color, intensity, distance, decay });
  }

  function pumpFetchQueue() {
    while (activeFetches < MAX_CONCURRENT_FETCHES && fetchQueue.length > 0) {
      fetchQueue.sort((a, b) => (modelPriority.get(a.url) ?? 1e9) - (modelPriority.get(b.url) ?? 1e9));
      const item = fetchQueue.shift();
      activeFetches++;
      loader
        .loadAsync(item.url)
        .then(item.resolve, item.reject)
        .finally(() => {
          activeFetches--;
          pumpFetchQueue();
        });
    }
  }

  function loadModelCached(url, prioDistSq = 0) {
    const prevPrio = modelPriority.get(url);
    if (prevPrio === undefined || prioDistSq < prevPrio) {
      modelPriority.set(url, prioDistSq);
    }
    if (!modelCache.has(url)) {
      const p = new Promise((resolve, reject) => {
        fetchQueue.push({ url, resolve, reject });
        pumpFetchQueue();
      });
      modelCache.set(url, p);
    }
    return modelCache.get(url);
  }

  const texUploadQueue = [];
  const uploadedTexSet = new WeakSet();
  const compiledSceneUrls = new Set();

  function queueTexturesFromMeta(meta) {
    if (!meta || !meta.textures || !renderer?.initTexture) return;
    for (let i = 0; i < meta.textures.length; i++) {
      const tex = meta.textures[i];
      if (tex && !uploadedTexSet.has(tex)) {
        uploadedTexSet.add(tex);
        texUploadQueue.push(tex);
      }
    }
  }

  function flushTexUpload(maxPerFrame = 1) {
    if (!renderer?.initTexture || texUploadQueue.length === 0) return false;
    let uploaded = 0;
    while (texUploadQueue.length > 0 && uploaded < maxPerFrame) {
      const tex = texUploadQueue.shift();
      try {
        renderer.initTexture(tex);
      } catch {}
      uploaded++;
    }
    return uploaded > 0;
  }

  function sanitizeGltfOnce(gltf) {
    let meta = modelMetaCache.get(gltf.scene);
    if (meta) return meta;
    const textures = [];
    const seenTex = new Set();
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((child) => {
      if (!child.isMesh) return;
      if (/outline|_collider/i.test(child.name)) {
        child.visible = false;
        return;
      }
      child.receiveShadow = true;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (/outline|_collider/i.test(mat.name)) {
          child.visible = false;
          continue;
        }
        // ToxSam Blender GLBs default non-metal wood/stone/foliage to metallicFactor=0.5
        const isTrueMetal = /bell|metal|gold|brass|iron|steel|copper|bronze|blade|visor/i.test(mat.name || '');
        if (!isTrueMetal && mat.metalness > 0.08) {
          mat.metalness = 0.04;
          mat.roughness = Math.max(mat.roughness ?? 0.72, 0.65);
        }
        for (const tKey of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
          const t = mat[tKey];
          if (t && t.isTexture && !seenTex.has(t)) {
            seenTex.add(t);
            textures.push(t);
          }
        }
        if (mat.map) {
          mat.map.anisotropy = Math.min(4, maxAnisotropy);
        }
        mat.envMapIntensity = isTrueMetal ? 0.9 : 0.45;
        mat.needsUpdate = true;
      }
    });
    const rawBox = new THREE.Box3().setFromObject(gltf.scene);
    const rawH = Math.max(0.001, rawBox.max.y - rawBox.min.y);
    meta = { rawH, textures };
    modelMetaCache.set(gltf.scene, meta);
    return meta;
  }

  function finalizeMountJob(job, isGameplay = false) {
    const { url, gltf, x, y, z, rotY, scale, targetHeight, collide, colliderScale, isCore, resolve } = job;
    try {
      const meta = sanitizeGltfOnce(gltf);
      const obj = gltf.scene.clone(true);

      const s = targetHeight ? targetHeight / meta.rawH : scale;
      obj.scale.setScalar(s);
      obj.rotation.y = rotY;
      obj.position.set(0, 0, 0);
      obj.updateMatrixWorld(true);

      const worldBox = new THREE.Box3().setFromObject(obj);
      const cx = (worldBox.min.x + worldBox.max.x) * 0.5;
      const cz = (worldBox.min.z + worldBox.max.z) * 0.5;
      const dy = y - worldBox.min.y;
      obj.position.set(x - cx, dy, z - cz);
      obj.updateMatrixWorld(true);

      const heightSpan = worldBox.max.y - worldBox.min.y;
      const isFoliage = /Bush|Flower|fern|Lantern_01|diya|bucket|stool|pot|vase|basket|carpet|cushion/i.test(url);
      const allowCast = heightSpan >= 1.25 && !isFoliage;
      const isSmallDetail = heightSpan < 2.25 && !/Bridge|Dragon|Altar|Tabern|Door|Wall|Roof|Tree|rock_face/i.test(url);

      const finalBox = new THREE.Box3(
        new THREE.Vector3(worldBox.min.x + (x - cx), worldBox.min.y + dy, worldBox.min.z + (z - cz)),
        new THREE.Vector3(worldBox.max.x + (x - cx), worldBox.max.y + dy, worldBox.max.z + (z - cz))
      );

      obj.traverse((ch) => {
        if (ch.isMesh) {
          ch.castShadow = allowCast;
          ch.receiveShadow = true;
        }
        ch.matrixAutoUpdate = false;
        ch.updateMatrix();
      });

      const needsAsyncCompile = isGameplay && !compiledSceneUrls.has(url) && renderer?.compileAsync && camera;
      if (needsAsyncCompile) {
        obj.visible = false;
      } else {
        compiledSceneUrls.add(url);
      }
      (isSmallDetail ? getNearestSector(x, z) : mapGroup).add(obj);

      if (needsAsyncCompile) {
        renderer
          .compileAsync(obj, camera, scene)
          .then(() => {
            compiledSceneUrls.add(url);
            obj.visible = true;
          })
          .catch(() => {
            obj.visible = true;
          });
      }

      if (collide === 'voxel') {
        registerMeshVoxelColliders(obj, 0.72, 0.04);
      } else if (collide === 'trunk') {
        const trunkStamped = registerMeshVoxelColliders(obj, 0.52, -0.04, {
          materialRegex: /wood|trunk|bark/i,
          maxHeightOffset: 6.2,
        });
        if (finalBox.max.y - finalBox.min.y > 3.8) {
          const cxT = (finalBox.min.x + finalBox.max.x) * 0.5;
          const czT = (finalBox.min.z + finalBox.max.z) * 0.5;
          const hw = Math.max(0.9, (finalBox.max.x - finalBox.min.x) * 0.34);
          const hd = Math.max(0.9, (finalBox.max.z - finalBox.min.z) * 0.34);
          pushCollider({
            type: 'box',
            minX: cxT - hw,
            maxX: cxT + hw,
            minY: finalBox.min.y + 3.0,
            maxY: finalBox.max.y,
            minZ: czT - hd,
            maxZ: czT + hd,
          });
        }
        if (!trunkStamped) {
          registerWorldBoxCollider(finalBox, 'trunk', colliderScale);
        }
      } else {
        registerWorldBoxCollider(finalBox, collide, colliderScale);
      }
      resolve(obj);
    } catch (err) {
      console.warn('Failed mounting map asset:', url, err);
      resolve(null);
    } finally {
      mountedAssets++;
      if (isCore) corePendingCount = Math.max(0, corePendingCount - 1);
    }
  }

  function flushMountQueue(budgetMs = 5.5, isGameplay = false) {
    if (mountQueue.length === 0) return false;
    if (isGameplay && texUploadQueue.length > 0) return false;
    const t0 = performance.now();
    if (mountQueue.length > 1) {
      mountQueue.sort((a, b) => a.prioDistSq - b.prioDistSq);
    }
    let mountedThisFrame = 0;
    let voxelThisFrame = 0;
    const maxItems = isGameplay ? 2 : 999;
    while (mountQueue.length > 0 && mountedThisFrame < maxItems) {
      const next = mountQueue[0];
      const isVoxel = next.collide === 'voxel' || next.collide === 'trunk';
      if (isGameplay && isVoxel && voxelThisFrame >= 1) break;
      mountQueue.shift();
      finalizeMountJob(next, isGameplay);
      mountedThisFrame++;
      if (isVoxel) voxelThisFrame++;
      if (performance.now() - t0 >= budgetMs) break;
    }
    return mountedThisFrame > 0;
  }

  function enqueueGltfLoad(url, opts, resolve) {
    const { x = 0, y = 0, z = 0, rotY = 0, scale = 1, targetHeight = null, collide = 'none', colliderScale = 0.88 } = opts;
    inFlightLoads++;
    totalScheduledAssets++;
    const prioDistSq = x * x + (z - 12) * (z - 12);
    const isCore = prioDistSq <= 52 * 52;
    if (isCore) corePendingCount++;
    loadModelCached(url, prioDistSq)
      .then((gltf) => {
        inFlightLoads = Math.max(0, inFlightLoads - 1);
        const meta = sanitizeGltfOnce(gltf);
        queueTexturesFromMeta(meta);
        mountQueue.push({ url, gltf, x, y, z, rotY, scale, targetHeight, collide, colliderScale, prioDistSq, isCore, resolve });
      })
      .catch((err) => {
        inFlightLoads = Math.max(0, inFlightLoads - 1);
        mountedAssets++;
        if (isCore) corePendingCount = Math.max(0, corePendingCount - 1);
        console.warn('Failed loading map asset:', url, err);
        resolve(null);
      });
  }

  function placeGltfAsset(
    url,
    opts = {}
  ) {
    const { x = 0, z = 0 } = opts;
    const chunk = getTargetChunk(x, z);
    return new Promise((resolve) => {
      if (chunk.loaded) {
        enqueueGltfLoad(url, opts, resolve);
      } else {
        chunk.deferred.push({ kind: 'gltf', url, opts, resolve });
      }
    });
  }

  async function mountMossBoulderNow(rockNodeName, opts) {
    const { x = 0, y = 0, z = 0, rotY = 0, targetHeight = 2.0, collide = 'voxel', colliderScale = 0.86 } = opts;
    try {
      const url = rockNodeName.startsWith('rock_moss_set_02')
        ? '/models/rock_moss_set_02/rock_moss_set_02.gltf'
        : '/models/rock_moss_set_01/rock_moss_set_01.gltf';
      const prioDistSq = x * x + (z - 12) * (z - 12);
      const gltf = await loadModelCached(url, prioDistSq);
      sanitizeGltfOnce(gltf);
      const srcNode = gltf.scene.getObjectByName(rockNodeName) || gltf.scene.children[0];
      if (!srcNode) return null;
      const obj = srcNode.clone(true);

      const tmpBox = new THREE.Box3().setFromObject(obj);
      const rawH = Math.max(0.001, tmpBox.max.y - tmpBox.min.y);
      obj.scale.setScalar(targetHeight / rawH);
      obj.rotation.y = rotY;
      obj.position.set(0, 0, 0);
      obj.updateMatrixWorld(true);

      const worldBox = new THREE.Box3().setFromObject(obj);
      const cx = (worldBox.min.x + worldBox.max.x) * 0.5;
      const cz = (worldBox.min.z + worldBox.max.z) * 0.5;
      obj.position.set(x - cx, y - worldBox.min.y, z - cz);
      obj.updateMatrixWorld(true);
      obj.traverse((ch) => {
        ch.matrixAutoUpdate = false;
        ch.updateMatrix();
      });
      mapGroup.add(obj);

      const finalBox = new THREE.Box3().setFromObject(obj);
      if (collide === 'voxel') {
        registerMeshVoxelColliders(obj, 0.78, 0.05);
      } else {
        registerWorldBoxCollider(finalBox, collide, colliderScale);
      }
      return obj;
    } catch (err) {
      console.warn('Failed loading moss boulder:', rockNodeName, err);
      return null;
    }
  }

  function placeMossBoulder(rockNodeName, opts = {}) {
    const { x = 0, z = 0 } = opts;
    const chunk = getTargetChunk(x, z);
    if (chunk.loaded) {
      return mountMossBoulderNow(rockNodeName, opts);
    }
    return new Promise((resolve) => {
      chunk.deferred.push({ kind: 'boulder', rockNodeName, opts, resolve });
    });
  }

  function activateChunk(chunk) {
    if (chunk.loaded) return;
    chunk.loaded = true;
    const list = chunk.deferred;
    chunk.deferred = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (item.kind === 'gltf') {
        enqueueGltfLoad(item.url, item.opts, item.resolve);
      } else if (item.kind === 'boulder') {
        mountMossBoulderNow(item.rockNodeName, item.opts).then(item.resolve);
      }
    }
  }

  // Helper: place hollow archways with left/right pillar colliders + overhead crossbeam so center stays passable
  function placeArchGate(x, z, rotY = 0, scale = 1) {
    placeGltfAsset('/models/world/ArchBanner.glb', { x, y: 0, z, rotY, scale });
    const halfSpan = 2.1 * scale;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    addColliderBox(x - halfSpan * cos, 0, z + halfSpan * sin, 0.7 * scale, 4.9 * scale, 0.7 * scale);
    addColliderBox(x + halfSpan * cos, 0, z - halfSpan * sin, 0.7 * scale, 4.9 * scale, 0.7 * scale);
    // Segmented overhead lintel crossbeams so players can parkour across Torii top bars without passing through
    for (const f of [-0.65, 0, 0.65]) {
      const lx = x + halfSpan * f * cos;
      const lz = z - halfSpan * f * sin;
      addColliderBox(lx, 3.65 * scale, lz, 1.55 * scale, 1.35 * scale, 1.55 * scale);
    }
  }

  // Instanced batches for 40+ standing lantern cedar posts, arms & stone footings (3 draw calls instead of 120)
  const lanternPostMats = [];
  const lanternArmMats = [];
  const lanternFootMats = [];
  const lDummy = new THREE.Object3D();

  // Helper: mount hanging paper lantern onto a grounded dark-cedar samurai lantern post
  function placeStandingLantern(x, baseY, z, { url = '/models/world/Lamp01.glb', armDir = 1, postH = 2.75 } = {}) {
    lDummy.rotation.set(0, 0, 0);
    lDummy.position.set(x, baseY + postH * 0.5, z);
    lDummy.scale.set(0.16, postH, 0.16);
    lDummy.updateMatrix();
    lanternPostMats.push(lDummy.matrix.clone());

    lDummy.position.set(x + armDir * 0.28, baseY + postH - 0.12, z);
    lDummy.scale.set(0.68, 0.12, 0.12);
    lDummy.updateMatrix();
    lanternArmMats.push(lDummy.matrix.clone());

    lDummy.position.set(x, baseY + 0.12, z);
    lDummy.scale.set(0.46, 0.24, 0.46);
    lDummy.updateMatrix();
    lanternFootMats.push(lDummy.matrix.clone());

    placeGltfAsset(url, { x: x + armDir * 0.48, y: baseY + postH - 1.55, z, targetHeight: 0.95, collide: 'box', colliderScale: 0.78 });
    addColliderBox(x, baseY, z, 0.48, postH, 0.48);
  }

  // -------------------------------------------------------
  // 3. ZONE A — NORTH SHOGUN SHRINE TERRACE (0, 0, -15)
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
  placeGltfAsset('/models/world/MainAltar.glb', { x: 0, y: 1.82, z: -21.5, scale: 1.15, collide: 'box', colliderScale: 0.92 });

  // Guardian Dragon Statue towering behind Main Altar (mesh-voxelized so hollow loop & rear Zen Peak never float!)
  placeGltfAsset('/models/world/Dragon.glb', { x: 0, y: 1.82, z: -24.2, rotY: 0, targetHeight: 3.4, collide: 'voxel' });

  placeGltfAsset('/models/world/BellStructure.glb', { x: 0, y: 1.82, z: -10.5, scale: 1, collide: 'voxel' });
  placeGltfAsset('/models/world/Bell.glb', { x: 0, y: 1.82 + 0.92, z: -10.5, scale: 0.95, collide: 'box', colliderScale: 0.85 });

  for (const sx of [-5.2, 5.2]) {
    placeGltfAsset('/models/world/Drum.glb', { x: sx, y: 1.82, z: -16.5, scale: 1, collide: 'box', colliderScale: 0.9 });
    placeStandingLantern(sx * 0.72, 1.82, -5.0, {
      url: '/models/world/Lamp01.glb',
      armDir: sx > 0 ? -1 : 1,
      postH: 2.55,
    });
    placeGltfAsset('/models/world/Banner.glb', { x: sx * 0.62, y: 1.82, z: -4.2, targetHeight: 3.1, collide: 'box', colliderScale: 0.35 });
    placeGltfAsset('/models/world/Fence01.glb', { x: sx > 0 ? 7.3 : -7.3, y: 1.82, z: -11, rotY: Math.PI * 0.5, scale: 1 });
    addColliderBox(sx > 0 ? 7.3 : -7.3, 1.82, -11, 0.55, 1.8, 6.0);
  }

  // -------------------------------------------------------
  // 4. ZONE B — CENTRAL DUEL COURTYARD & SOUTH TRAIL
  // -------------------------------------------------------
  placeArchGate(0, 15.5, 0, 1.08);
  placeArchGate(-12.5, 5.0, Math.PI * 0.36, 0.96);
  placeArchGate(12.5, 5.0, -Math.PI * 0.36, 0.96);
  placeArchGate(0, 29.0, 0, 1.02);

  // Main Medieval Stone Spine & Branching Stone Roads (replacing old grey rectangle slats)
  addStoneRoad(-1.65, 1.65, 9.5, 33.5, 'x', 0.052);   // South Gate -> Courtyard Duel Plaza
  addStoneRoad(-1.85, 1.85, 1.1, 2.2, 'x', 0.052);    // Duel Plaza North Apron -> Shrine Stairs
  addStoneRoad(4.1, 15.4, 5.2, 7.8, 'z', 0.05);       // East Stone Road -> Crimson Lotus Bridge
  addStoneRoad(-14.6, -4.1, 4.1, 6.5, 'z', 0.05);     // West Stone Road -> Dojo Ruins Gate
  addStoneRoad(16.0, 26.8, -12.8, -10.6, 'z', 0.045); // Northeast Stone Apron -> Tavern Porch

  placeStandingLantern(-4.2, 0, 13.5, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.85 });
  placeStandingLantern(4.2, 0, 13.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.85 });
  placeStandingLantern(-4.2, 0, 3.2, { url: '/models/world/Lamp01.glb', armDir: 1, postH: 2.7 });
  placeStandingLantern(4.2, 0, 3.2, { url: '/models/world/Lamp01.glb', armDir: -1, postH: 2.7 });
  placeStandingLantern(-3.8, 0, 27.2, { url: '/models/world/Lamp02.glb', armDir: 1, postH: 2.7 });
  placeStandingLantern(3.8, 0, 27.2, { url: '/models/world/Lamp02.glb', armDir: -1, postH: 2.7 });

  // South entry trail props (auto-measured colliders)
  placeGltfAsset('/models/world/Cart.glb', { x: -6.2, y: 0, z: 25.0, rotY: 0.48, targetHeight: 1.85, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/world/SignPost.glb', { x: 4.5, y: 0, z: 24.5, rotY: -0.45, targetHeight: 2.15, collide: 'box', colliderScale: 0.45 });

  // -------------------------------------------------------
  // 5. ZONE C — WEST WALL-RUN RUINS, PILLARS & UPPER DOJO LOFT
  // -------------------------------------------------------
  // Tall wall tuned for wall-running & wall slashes (11.5m long x 5.65m tall)
  placeGltfAsset('/models/world/RoomWall01.glb', { x: -17.5, y: 0, z: -5.5, rotY: Math.PI * 0.5, scale: 0.72 });
  addColliderBox(-17.5, 0, -5.5, 0.65, 5.6, 11.5);

  // Dark stone launch blocks flanking West wall-run lane (clean geometry, ledge-hangable)
  addBoxVisual(-17.0, -14.2, 0, 1.45, -14.5, -12.0, matStoneBlock, { tileSize: 2, solid: true });
  addBoxVisual(-17.0, -14.2, 0, 2.55, -17.8, -15.2, matStoneBlock, { tileSize: 2, solid: true });

  // Stepped West Wall-Kick Pillars leading onto the y=4.0m Dojo Loft
  addBoxVisual(-24.8, -22.2, 0, 1.75, -4.6, -2.0, matStoneBlock, { tileSize: 2, solid: true });
  addBoxVisual(-24.8, -22.2, 0, 2.95, -9.2, -6.6, matStoneBlock, { tileSize: 2, solid: true });

  // Elevated Upper Dojo Loft Deck (y=4.0m)
  addBoxVisual(-24.4, -18.0, 0, 3.85, -16.8, -10.4, matStoneBlock, { tileSize: 3, solid: true });
  addBoxVisual(-24.6, -17.8, 3.85, 4.05, -17.0, -10.2, matDarkWood, { tileSize: 2, solid: true });
  placeGltfAsset('/models/world/Banner.glb', { x: -23.8, y: 4.05, z: -16.2, rotY: Math.PI * 0.25, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });
  placeStandingLantern(-18.6, 4.05, -11.0, { url: '/models/world/Lamp02.glb', armDir: -1, postH: 2.4 });

  placeGltfAsset('/models/world/Bench_01_Art.glb', { x: -13.0, y: 0, z: 11.0, rotY: 0.25, scale: 1.0, collide: 'box', colliderScale: 0.92 });

  for (const [bx, bz] of [[-14.8, -0.5], [-15.8, 0.8], [14.5, 11.5]]) {
    placeGltfAsset('/models/world/Barrel.glb', { x: bx, y: 0, z: bz, scale: 1.05, collide: 'box', colliderScale: 0.9 });
  }

  // -------------------------------------------------------
  // 6. ZONE D — EAST HIGH-GROUND BOULDERS, LOTUS POND, CRIMSON BRIDGE & OUTPOST
  // -------------------------------------------------------
  // Photorealistic CC0 Mossy Boulders overlooking central courtyard (voxelized so sloped rock sides match mesh!)
  placeMossBoulder('rock_moss_set_01_rock01', { x: 16.0, y: 0, z: -2.0, rotY: 0.4, targetHeight: 2.35, collide: 'voxel' });
  placeMossBoulder('rock_moss_set_01_rock03', { x: 19.5, y: 0, z: -8.0, rotY: -0.5, targetHeight: 3.75, collide: 'voxel' });

  // Sculpted mossy shoreline stones framing the mud pond bank (all solid!)
  placeMossBoulder('rock_moss_set_01_rock05', { x: 15.2, y: -0.05, z: 2.4, rotY: 1.1, targetHeight: 1.15, collide: 'voxel' });
  placeMossBoulder('rock_moss_set_01_rock06', { x: 25.6, y: -0.05, z: 10.6, rotY: 2.4, targetHeight: 1.35, collide: 'voxel' });
  placeMossBoulder('rock_moss_set_01_rock04', { x: 26.2, y: -0.05, z: 2.6, rotY: -0.8, targetHeight: 1.45, collide: 'voxel' });

  placeStandingLantern(14.5, 0, -11.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.85 });

  // Serene Lotus Pond (x = +16..+26, z = +2.5..+10.5) framed with stone & stepping stones
  const pondWater = new THREE.Mesh(new THREE.PlaneGeometry(10.0, 8.2), matWater);
  pondWater.rotation.x = -Math.PI * 0.5;
  pondWater.position.set(21.0, 0.025, 6.5);
  pondWater.receiveShadow = true;
  mapGroup.add(pondWater);
  addBoxVisual(15.6, 26.4, 0, 0.14, 2.1, 2.5, matStoneBlock, { tileSize: 2, solid: false });
  addBoxVisual(15.6, 26.4, 0, 0.14, 10.5, 10.9, matStoneBlock, { tileSize: 2, solid: false });

  // Stepping stones along southern pond bank (walkable/steppable)
  for (const [sx, sz, url, sc] of [
    [16.8, 9.2, '/models/world/Stone01.glb', 0.55],
    [19.2, 9.4, '/models/world/Stone02.glb', 0.65],
    [21.6, 9.3, '/models/world/Stone01.glb', 0.58],
    [24.0, 9.1, '/models/world/Stone02.glb', 0.62],
  ]) {
    placeGltfAsset(url, { x: sx, y: 0, z: sz, rotY: sx * 0.4, scale: sc, collide: 'box', colliderScale: 0.88 });
  }

  // Crimson Arched Garden Bridge spanning across Lotus Pond (x = 15.2..26.8, z = 6.5)
  // West Ramp (15.2..19.2: y 0.0 -> 1.15)
  addBoxVisual(15.2, 19.2, 0.0, 0.45, 5.3, 7.7, matDarkWood, { tileSize: 2, solid: false });
  colliders.push({
    type: 'ramp',
    minX: 15.2,
    maxX: 19.2,
    minZ: 5.3,
    maxZ: 7.7,
    yStart: 0.05,
    yEnd: 1.15,
    axis: 'x',
    dir: 1,
    thickness: 0.35,
  });
  // Center Bridge Deck (19.2..22.8, y = 1.15)
  addBoxVisual(19.2, 22.8, 0.85, 1.15, 5.25, 7.75, matCrimsonWood, { tileSize: 2, solid: true });
  // East Ramp (22.8..26.8: y 1.15 -> 0.0)
  addBoxVisual(22.8, 26.8, 0.0, 0.45, 5.3, 7.7, matDarkWood, { tileSize: 2, solid: false });
  colliders.push({
    type: 'ramp',
    minX: 22.8,
    maxX: 26.8,
    minZ: 5.3,
    maxZ: 7.7,
    yStart: 1.15,
    yEnd: 0.05,
    axis: 'x',
    dir: 1,
    thickness: 0.35,
  });
  // Bridge visual ramp decks & crimson posts + hanging lanterns
  for (const [rx, rotZ] of [[17.2, 0.27], [24.8, -0.27]]) {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(4.25, 0.16, 2.4), matCrimsonWood);
    deck.position.set(rx, 0.58, 6.5);
    deck.rotation.z = rotZ;
    deck.castShadow = true;
    deck.receiveShadow = true;
    mapGroup.add(deck);
  }
  for (const px of [19.2, 22.8]) {
    for (const pz of [5.3, 7.7]) {
      const railPost = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.15, 0.18), matCrimsonWood);
      railPost.position.set(px, 1.65, pz);
      railPost.castShadow = true;
      mapGroup.add(railPost);
    }
  }
  placeStandingLantern(15.6, 0, 4.4, { url: '/models/world/Lamp03.glb', armDir: 1, postH: 2.55 });
  placeStandingLantern(26.4, 0, 8.6, { url: '/models/world/Lamp03.glb', armDir: -1, postH: 2.55 });

  // Northeast Samurai Outpost Tavern & Porch (x=25.5, z=-16.0) — tighter roof eaves (0.72)
  placeGltfAsset('/models/world/Tabern.glb', { x: 25.5, y: 0, z: -16.0, rotY: -Math.PI * 0.28, targetHeight: 5.8, collide: 'box', colliderScale: 0.72 });
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: 21.5, y: 0, z: -12.8, rotY: 0.2, targetHeight: 0.42, collide: 'box', colliderScale: 0.94 });

  // Southeast Merchant Cart & Signpost near Pond/Bridge approach
  placeGltfAsset('/models/world/Cart.glb', { x: 18.2, y: 0, z: 14.8, rotY: -0.65, targetHeight: 1.85, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/world/SignPost.glb', { x: 14.4, y: 0, z: 8.8, rotY: -0.8, targetHeight: 2.15, collide: 'box', colliderScale: 0.45 });

  // -------------------------------------------------------
  // 7. ZONE E — SOUTHWEST 2-TIER WATCHTOWER & FLANK WALL (x=-19.5, z=23.0)
  // -------------------------------------------------------
  // Approach step
  addBoxVisual(-24.8, -22.5, 0, 0.95, 21.5, 24.5, matStoneBlock, { tileSize: 2, solid: true });
  // Lower deck (y=1.9m)
  addBoxVisual(-22.5, -16.5, 0, 1.9, 20.0, 26.0, matStoneBlock, { tileSize: 3, solid: true });
  // Upper lookout tower deck (y=3.9m)
  addBoxVisual(-21.6, -17.4, 1.9, 3.9, 20.9, 25.1, matDarkWood, { tileSize: 2, solid: true });
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: -19.5, y: 3.9, z: 23.0, targetHeight: 0.25, collide: 'box', colliderScale: 0.94 });
  // Flank parkour timber wall panel east of Watchtower for swift wall-runs/wall-kicks
  placeGltfAsset('/models/world/RoomWall01.glb', { x: -14.85, y: 0, z: 21.5, rotY: Math.PI * 0.5, targetHeight: 4.4 });
  addColliderBox(-14.85, 0, 21.5, 0.72, 4.4, 8.8);

  // -------------------------------------------------------
  // 8. ZONE F — NORTH REAR ZEN ROCK GARDEN BEHIND ALTAR (z = -28..-35)
  // -------------------------------------------------------
  addBoxVisual(-5.6, -3.0, 0, 1.82, -29.2, -26.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-3.8, 3.8, 0, 2.15, -35.8, -30.2, matCobbleRoad, { tileSize: 2.4, solid: true });
  placeStandingLantern(-3.2, 2.15, -30.8, { url: '/models/world/Lamp03.glb', armDir: 1, postH: 2.35 });
  placeStandingLantern(3.2, 2.15, -30.8, { url: '/models/world/Lamp03.glb', armDir: -1, postH: 2.35 });

  // -------------------------------------------------------
  // 9. PERIMETER VALLEY TREES, BOULDERS, BUSHES & FLOWERS
  // -------------------------------------------------------
  const trees = [
    { url: '/models/world/Tree_01_Art.glb', x: -24, z: 14, rotY: 0.3, scale: 0.85 },
    { url: '/models/world/Tree_02_Art.glb', x: 24, z: 14, rotY: 1.9, scale: 0.85 },
    { url: '/models/world/Tree_04_Art.glb', x: -27, z: -22, rotY: 0.8, scale: 0.9 },
    { url: '/models/world/Tree_03_Art.glb', x: 31, z: -22, rotY: 2.2, scale: 2.15 },
    { url: '/models/world/Tree_02_Art.glb', x: -13.5, z: -39.5, rotY: 0.1, scale: 0.95 },
    { url: '/models/world/Tree_03_Art.glb', x: -30, z: 26, rotY: 1.3, scale: 2.15 },
    { url: '/models/world/Tree_01_Art.glb', x: 28, z: 24, rotY: 2.8, scale: 0.85 },
  ];
  for (const t of trees) {
    placeGltfAsset(t.url, { x: t.x, y: 0, z: t.z, rotY: t.rotY, scale: t.scale, collide: 'trunk' });
  }

  for (const [rockName, rx, rz, ry, h] of [
    ['rock_moss_set_01_rock02', -27, -4, 0.9, 3.4],
    ['rock_moss_set_01_rock04', 30, 2, -0.7, 3.2],
    ['rock_moss_set_01_rock05', -16, -29, 1.4, 2.9],
    ['rock_moss_set_01_rock01', 16, -29, 2.1, 3.0],
    ['rock_moss_set_01_rock06', -13.5, 29.5, -1.2, 2.6],
  ]) {
    placeMossBoulder(rockName, { x: rx, y: 0, z: rz, rotY: ry, targetHeight: h, collide: 'voxel' });
  }

  for (const [url, bx, bz, ry] of [
    ['/models/world/Bush_01_Art.glb', -8.5, 15.5, 0.3],
    ['/models/world/Bush_02_Art.glb', 8.5, 15.5, 1.2],
    ['/models/world/Bush_01_Art.glb', -10.2, -3.8, 0.8],
    ['/models/world/Bush_02_Art.glb', 10.2, -3.8, 2.2],
    ['/models/world/Bush_01_Art.glb', -20.5, 6.0, 1.7],
    ['/models/world/Bush_02_Art.glb', 20.5, 12.2, 0.4],
    ['/models/world/Flower_02_a_Art.glb', -5.2, 16.5, 0.5],
    ['/models/world/Flower_02_a_Art.glb', 5.2, 16.5, 1.8],
    ['/models/world/Flower_01_a.glb', 15.2, 3.5, 0.2],
    ['/models/world/Flower_02_a_Art.glb', 25.0, 3.2, 1.1],
    ['/models/world/Flower_02_a_Art.glb', -3.4, 28.4, 2.4],
    ['/models/world/Flower_01_a.glb', 3.4, 28.4, 0.9],
  ]) {
    placeGltfAsset(url, {
      x: bx,
      y: 0,
      z: bz,
      rotY: ry,
      scale: 1.0,
      collide: /Bush_/i.test(url) ? 'box' : 'none',
      colliderScale: 0.78,
    });
  }

  // -------------------------------------------------------
  // 10. SECTION 1 — SOUTH WAR-CAMP ENCAMPMENT & GATEHOUSE (z = +32 -> +68)
  // -------------------------------------------------------
  // Stone Road Extension -> Supply Crossroad Plaza -> Pavilion Spur & South Cliff Trail
  addStoneRoad(-1.65, 1.65, 33.5, 41.2, 'x', 0.052);
  addBoxVisual(-4.2, 4.2, 0, 0.055, 41.2, 49.0, matCobbleRoad, { tileSize: 2.3, solid: false });
  addBoxVisual(-4.48, -4.2, 0, 0.10, 41.2, 49.0, matStoneBlock, { tileSize: 2.2, solid: false });
  addBoxVisual(4.2, 4.48, 0, 0.10, 41.2, 43.8, matStoneBlock, { tileSize: 2.2, solid: false });
  addBoxVisual(4.2, 4.48, 0, 0.10, 46.2, 49.0, matStoneBlock, { tileSize: 2.2, solid: false });
  addStoneRoad(4.2, 10.6, 43.8, 46.2, 'z', 0.05);       // East Camp Spur -> Supply Pavilion
  addStoneRoad(-1.55, 1.55, 49.0, 64.5, 'x', 0.052);   // South Gate Lookout Road

  // South Cliff Watchstone Terminal Pad (z = 64.5..68.2)
  addBoxVisual(-3.2, 3.2, 0, 0.22, 64.5, 68.2, matStoneBlock, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/wooden_lantern_01/wooden_lantern_01.gltf', { x: -2.6, y: 0.22, z: 65.0, targetHeight: 0.62, collide: 'box' });
  placeGltfAsset('/models/wooden_lantern_01/wooden_lantern_01.gltf', { x: 2.6, y: 0.22, z: 65.0, targetHeight: 0.62, collide: 'box' });

  // Open-Walled East Supply Pavilion / Gatehouse (x = 11.4..19.6, z = 40.5..49.5)
  addBoxVisual(10.6, 11.4, 0, 0.20, 43.6, 46.4, matCobbleRoad, { tileSize: 2.0, solid: true }); // Entry step
  addBoxVisual(11.4, 19.6, 0, 0.38, 40.5, 49.5, matStoneBlock, { tileSize: 2.6, solid: true }); // Stone foundation
  placeGltfAsset('/models/world/RoomFloor.glb', { x: 15.5, y: 0.33, z: 45.0, rotY: 0, scale: 0.52 });
  for (const [cx, cz] of [[12.3, 41.4], [18.7, 41.4], [12.3, 48.6], [18.7, 48.6]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.38, z: cz, targetHeight: 0.16 });
    placeGltfAsset('/models/world/Column.glb', { x: cx, y: 0.38, z: cz, targetHeight: 2.85, collide: 'box', colliderScale: 0.72 });
  }
  // Timber roof beam ring + properly scaled pitched tiled roof overhanging all 4 sides cleanly
  addBoxVisual(12.0, 19.0, 3.05, 3.26, 41.1, 48.9, matDarkWood, { tileSize: 2.5, solid: true });
  placeGltfAsset('/models/world/Roof.glb', { x: 15.5, y: 3.16, z: 45.0, rotY: Math.PI * 0.5, scale: 0.225, collide: 'voxel' });
  placeGltfAsset('/models/world/Banner.glb', { x: 11.9, y: 0.40, z: 42.6, rotY: Math.PI * 0.5, targetHeight: 2.65, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: 11.9, y: 0.40, z: 47.4, rotY: Math.PI * 0.5, targetHeight: 2.65, collide: 'box', colliderScale: 0.35 });

  // Supplies inside & beside Pavilion
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 17.6, y: 0.41, z: 42.2, rotY: 0.15, targetHeight: 0.92, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: 17.6, y: 0.41, z: 43.5, rotY: -0.25, targetHeight: 0.85, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 17.5, y: 1.33, z: 42.3, rotY: 0.4, targetHeight: 0.78, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 17.4, y: 0.41, z: 46.8, rotY: -Math.PI * 0.45, targetHeight: 0.68, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Barrel.glb', { x: 13.4, y: 0.41, z: 47.6, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Barrel.glb', { x: 14.5, y: 0.41, z: 47.8, scale: 1.0, collide: 'box', colliderScale: 0.9 });

  // Glowing War-Camp Campfire Courtyard (x = 6.8, z = 40.8..49.5)
  placeGltfAsset('/models/stone_fire_pit/stone_fire_pit.gltf', { x: 6.8, y: 0, z: 40.8, rotY: 0.5, targetHeight: 0.46, collide: 'box', colliderScale: 0.85 });
  const emberCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xff7a22 })
  );
  emberCore.scale.set(1.2, 0.55, 1.2);
  emberCore.position.set(6.8, 0.16, 40.8);
  mapGroup.add(emberCore);
  registerLightAnchor(6.8, 1.25, 40.8, 0xff842b, 5.2, 14, 1.6);

  // Camp Tables, Stools, Buckets & Lanterns around Campfire
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 4.5, y: 0, z: 38.2, rotY: 0.28, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01.gltf', { x: 3.6, y: 0, z: 39.2, rotY: 0.6, targetHeight: 0.48, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01.gltf', { x: 5.5, y: 0, z: 39.0, rotY: -0.3, targetHeight: 0.48, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_bucket_01/wooden_bucket_01.gltf', { x: 8.6, y: 0, z: 39.6, rotY: 0.8, targetHeight: 0.44, collide: 'box', colliderScale: 0.88 });

  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 7.4, y: 0, z: 49.8, rotY: -0.22, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01.gltf', { x: 6.4, y: 0, z: 50.6, rotY: 0.4, targetHeight: 0.48, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: 9.2, y: 0, z: 51.0, rotY: 0.55, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/world/Barrel.glb', { x: 10.4, y: 0, z: 50.6, scale: 1.0, collide: 'box', colliderScale: 0.9 });

  // Hanging Wooden Lantern Posts lining South Supply Plaza
  for (const [lx, lz, dir] of [[-4.8, 41.2, 1], [-4.8, 48.8, 1], [10.4, 41.8, -1], [-4.2, 57.5, 1], [4.2, 57.5, -1]]) {
    const lPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.55, 0.16), matDarkWood);
    lPost.position.set(lx, 1.275, lz);
    lPost.castShadow = true;
    mapGroup.add(lPost);
    const lArm = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.11, 0.11), matDarkWood);
    lArm.position.set(lx + dir * 0.22, 2.45, lz);
    mapGroup.add(lArm);
    addColliderBox(lx, 0, lz, 0.42, 2.55, 0.42);
    placeGltfAsset('/models/wooden_lantern_01/wooden_lantern_01.gltf', { x: lx + dir * 0.4, y: 1.72, z: lz, targetHeight: 0.62, collide: 'box', colliderScale: 0.78 });
  }

  // War-Camp Palisade Fences (straight Fence01 flanking North road & perimeter — clear of stone road & decks!)
  placeGltfAsset('/models/world/Fence01.glb', { x: -7.8, y: 0, z: 36.2, rotY: 0.08, scale: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Fence01.glb', { x: -12.6, y: 0, z: 37.8, rotY: 0.48, scale: 0.72, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Fence01.glb', { x: 8.6, y: 0, z: 35.6, rotY: -0.1, scale: 0.78, collide: 'box', colliderScale: 0.9 });

  // West Supply Deck (WoodPlatform 4.25m x 4.25m at scale 1.0), Crates & grounded Supply Cart beside it
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: -11.6, y: 0, z: 46.5, rotY: 0.12, scale: 1.0, collide: 'box', colliderScale: 0.94 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: -12.2, y: 0.17, z: 46.0, rotY: 0.1, targetHeight: 1.0, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: -10.8, y: 0.17, z: 47.2, rotY: -0.4, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/world/Cart.glb', { x: -7.2, y: 0, z: 50.8, rotY: 2.35, targetHeight: 1.85, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/world/Barrel.glb', { x: -6.4, y: 0, z: 46.4, scale: 1.05, collide: 'box', colliderScale: 0.9 });

  // Section 1 Southern Cliffs, Stumps, Moss Boulders (sunk -0.26m into earth so zero under-gap), Ferns & Forest Border
  for (const [rockName, rx, rz, ry, h] of [
    ['rock_moss_set_02_rock07', -16.5, 58.0, 0.4, 3.2],
    ['rock_moss_set_02_rock08', -9.2, 62.5, 1.8, 2.4],
    ['rock_moss_set_02_rock09', 8.5, 62.0, -0.9, 2.7],
    ['rock_moss_set_02_rock10', 17.5, 57.5, 2.2, 3.3],
    ['rock_moss_set_02_rock11', 23.0, 44.0, -1.4, 2.8],
    ['rock_moss_set_02_rock12', -22.5, 42.5, 0.7, 2.6],
  ]) {
    placeMossBoulder(rockName, { x: rx, y: -0.28, z: rz, rotY: ry, targetHeight: h, collide: 'voxel' });
  }

  for (const [sx, sz, ry, h] of [[-14.5, 53.2, 0.4, 1.05], [14.0, 54.5, 1.9, 1.15], [6.5, 58.5, -0.7, 0.95]]) {
    placeGltfAsset('/models/tree_stump_01/tree_stump_01.gltf', { x: sx, y: 0, z: sz, rotY: ry, targetHeight: h, collide: 'voxel' });
  }

  for (const [fx, fz, ry, h] of [
    [-13.0, 54.2, 0.3, 0.85], [-16.0, 52.0, 1.4, 0.95], [12.5, 53.5, 2.1, 0.9],
    [15.6, 56.0, 0.8, 0.85], [5.2, 59.5, 1.6, 0.9], [-5.8, 60.5, 2.5, 0.85],
    [20.8, 48.0, 1.1, 0.92], [-18.5, 47.0, 0.2, 0.92],
  ]) {
    placeGltfAsset('/models/fern_02/fern_02.gltf', { x: fx, y: 0, z: fz, rotY: ry, targetHeight: h });
  }

  for (const t of [
    { url: '/models/world/Tree_01_Art.glb', x: -24.5, z: 54.0, rotY: 1.1, scale: 0.9 },
    { url: '/models/world/Tree_03_Art.glb', x: 25.0, z: 53.0, rotY: 2.3, scale: 2.15 },
    { url: '/models/world/Tree_02_Art.glb', x: -11.5, z: 65.5, rotY: 0.5, scale: 0.88 },
    { url: '/models/world/Tree_04_Art.glb', x: 12.0, z: 65.5, rotY: 2.9, scale: 0.9 },
  ]) {
    placeGltfAsset(t.url, { x: t.x, y: 0, z: t.z, rotY: t.rotY, scale: t.scale, collide: 'trunk' });
  }

  // -------------------------------------------------------
  // 10B. SECTION 2 — EAST WATERFALL GROTTO, RIVER PIER & CLIFF OVERLOOK (x = +28 -> +66, z = -24 -> +32)
  // -------------------------------------------------------
  // East River Approach Stone Road connecting Crimson Lotus Bridge (x = 26.8) -> Arched River Bridge
  addStoneRoad(26.8, 34.4, 5.4, 7.6, 'z', 0.052);
  addStoneRoad(47.6, 51.4, 5.4, 15.6, 'x', 0.052); // East Bank Stone Road -> Pier & Cliff steps

  // Sparkling North-South Mountain River Channel (x = 34.8..47.4, z = -17..+26)
  const riverWater = new THREE.Mesh(new THREE.PlaneGeometry(12.6, 43.0), matWater);
  riverWater.rotation.x = -Math.PI * 0.5;
  riverWater.position.set(41.1, 0.025, 4.5);
  riverWater.receiveShadow = true;
  mapGroup.add(riverWater);

  // Sculpted river stone banks framing West & East shores cleanly
  addBoxVisual(34.2, 34.9, 0, 0.16, -17.0, 5.2, matStoneBlock, { tileSize: 2.4, solid: false });
  addBoxVisual(34.2, 34.9, 0, 0.16, 7.8, 26.0, matStoneBlock, { tileSize: 2.4, solid: false });
  addBoxVisual(47.2, 47.9, 0, 0.16, -17.0, 5.2, matStoneBlock, { tileSize: 2.4, solid: false });
  addBoxVisual(47.2, 47.9, 0, 0.16, 7.8, 26.0, matStoneBlock, { tileSize: 2.4, solid: false });

  // Grand Arched River Bridge (Bridge01.glb at x = 41.0, z = 6.5, span 14.3m x 5.28m)
  // Visual arch + silky-smooth matching dual ramps & solid left/right bridge railings
  placeGltfAsset('/models/world/Bridge01.glb', { x: 41.0, y: 0.0, z: 6.5, rotY: Math.PI * 0.5, scale: 0.48 });
  addBoxVisual(33.9, 34.5, 0, 0.34, 4.6, 8.4, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(47.5, 48.1, 0, 0.34, 4.6, 8.4, matStoneBlock, { tileSize: 1.8, solid: true });
  colliders.push(
    { type: 'ramp', minX: 34.3, maxX: 41.0, minZ: 4.75, maxZ: 8.25, yStart: 0.34, yEnd: 1.24, axis: 'x', dir: 1, thickness: 0.4 },
    { type: 'ramp', minX: 41.0, maxX: 47.7, minZ: 4.75, maxZ: 8.25, yStart: 1.24, yEnd: 0.34, axis: 'x', dir: 1, thickness: 0.4 }
  );
  addColliderBox(41.0, 0.25, 4.18, 13.8, 1.75, 0.72); // North bridge railing (solid)
  addColliderBox(41.0, 0.25, 8.82, 13.8, 1.75, 0.72); // South bridge railing (solid)

  // River Ford Stepping Stones across South Stream (z = 21.6, low wide stones only, solid!)
  for (const [sx, sz, url, sc] of [
    [35.6, 21.6, '/models/world/Stone04.glb', 0.85],
    [38.3, 22.0, '/models/world/Stone01.glb', 0.72],
    [41.0, 21.5, '/models/world/Stone02.glb', 0.78],
    [43.8, 22.0, '/models/world/Stone01.glb', 0.72],
    [46.3, 21.5, '/models/world/Stone04.glb', 0.84],
  ]) {
    placeGltfAsset(url, { x: sx, y: -0.06, z: sz, rotY: sx * 0.6, scale: sc, collide: 'box', colliderScale: 0.88 });
  }

  // East Timber River Pier & Supply Dock (x = 42.0..52.6, z = 15.2..20.6)
  addBoxVisual(48.0, 52.6, 0, 0.44, 15.2, 20.6, matStoneBlock, { tileSize: 2.2, solid: true }); // Pier stone abutment
  addBoxVisual(42.0, 48.0, 0.30, 0.44, 15.8, 20.0, matDarkWood, { tileSize: 2.0, solid: true }); // Cantilevered timber pier deck
  for (const px of [42.4, 45.2]) {
    for (const pz of [16.1, 19.7]) {
      addBoxVisual(px - 0.14, px + 0.14, 0, 0.85, pz - 0.14, pz + 0.14, matDarkWood, { tileSize: 1.0, solid: true }); // Mooring pilings
    }
  }
  placeGltfAsset('/models/world/Fence01.glb', { x: 45.2, y: 0.44, z: 15.95, rotY: 0, scale: 0.85, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 49.4, y: 0.44, z: 19.4, rotY: 0.2, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: 50.6, y: 0.44, z: 19.6, rotY: -0.35, targetHeight: 0.82, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 46.4, y: 0.44, z: 19.1, rotY: Math.PI * 0.55, targetHeight: 0.66, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Barrel.glb', { x: 48.8, y: 0.44, z: 16.2, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 53.8, y: 0, z: 17.5, rotY: 0.4, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01.gltf', { x: 54.6, y: 0, z: 18.6, rotY: -0.2, targetHeight: 0.48, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_bucket_01/wooden_bucket_01.gltf', { x: 43.8, y: 0.44, z: 19.2, rotY: 0.9, targetHeight: 0.44, collide: 'box', colliderScale: 0.88 });

  // Pier & Riverside Lantern Posts (cleanly spaced from bridge rails & stone curbs)
  for (const [lx, baseY, lz, dir] of [[32.6, 0, 3.8, 1], [49.2, 0.44, 15.3, -1], [52.6, 0, 7.6, -1]]) {
    const lPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.55, 0.16), matDarkWood);
    lPost.position.set(lx, baseY + 1.275, lz);
    lPost.castShadow = true;
    mapGroup.add(lPost);
    const lArm = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.11, 0.11), matDarkWood);
    lArm.position.set(lx + dir * 0.22, baseY + 2.45, lz);
    mapGroup.add(lArm);
    addColliderBox(lx, baseY, lz, 0.42, 2.55, 0.42);
    placeGltfAsset('/models/wooden_lantern_01/wooden_lantern_01.gltf', { x: lx + dir * 0.4, y: baseY + 1.72, z: lz, targetHeight: 0.62, collide: 'box', colliderScale: 0.78 });
  }

  // East Waterfall Cliff, Hidden Grotto Cove & Upper Cliff Overlook (x = 49.5..64.5, z = -17.0..+4.0)
  // Upper Cliff Overlook Deck (y = 5.2m) & Rear Rock Spine (walkable Grotto cave underneath at x = 48.5..55.5, z = -12.5..-5.5!)
  addBoxVisual(55.5, 63.0, 0, 5.2, -16.5, -2.5, matStoneBlock, { tileSize: 3.0, solid: true });
  addBoxVisual(51.4, 55.5, 4.35, 5.2, -13.5, -5.5, matStoneBlock, { tileSize: 2.6, solid: true }); // Overhanging waterfall lip
  addBoxVisual(48.0, 55.5, 0, 0.22, -12.8, -5.2, matCobbleRoad, { tileSize: 2.0, solid: true }); // Dry Grotto floor pad (open entry from South & West bank!)

  // Feathered Cascading Waterfall CanvasTexture + Soft Mist Pool Glow (no opaque donut ring!)
  const wfCanvas = document.createElement('canvas');
  wfCanvas.width = 256;
  wfCanvas.height = 512;
  const wfCtx = wfCanvas.getContext('2d');
  const wfGrad = wfCtx.createLinearGradient(0, 0, 0, 512);
  wfGrad.addColorStop(0.0, 'rgba(205, 245, 255, 0.05)');
  wfGrad.addColorStop(0.08, 'rgba(195, 242, 255, 0.84)');
  wfGrad.addColorStop(0.65, 'rgba(140, 218, 245, 0.76)');
  wfGrad.addColorStop(0.90, 'rgba(225, 248, 255, 0.68)');
  wfGrad.addColorStop(1.0, 'rgba(225, 248, 255, 0.0)');
  wfCtx.fillStyle = wfGrad;
  wfCtx.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 65; i++) {
    const sx = Math.random() * 236 + 10;
    const sw = 2 + Math.random() * 7;
    const sy = Math.random() * 380 + 20;
    const sh = 60 + Math.random() * 140;
    wfCtx.fillStyle = `rgba(255, 255, 255, ${(0.14 + Math.random() * 0.26).toFixed(2)})`;
    wfCtx.fillRect(sx, sy, sw, Math.min(sh, 490 - sy));
  }
  // Soften left/right edges cleanly
  const sideFade = wfCtx.createLinearGradient(0, 0, 256, 0);
  sideFade.addColorStop(0.0, 'rgba(0,0,0,1)');
  sideFade.addColorStop(0.12, 'rgba(0,0,0,0)');
  sideFade.addColorStop(0.88, 'rgba(0,0,0,0)');
  sideFade.addColorStop(1.0, 'rgba(0,0,0,1)');
  wfCtx.globalCompositeOperation = 'destination-out';
  wfCtx.fillStyle = sideFade;
  wfCtx.fillRect(0, 0, 256, 512);
  const wfTex = new THREE.CanvasTexture(wfCanvas);
  wfTex.colorSpace = THREE.SRGBColorSpace;
  wfTex.wrapS = THREE.RepeatWrapping;
  wfTex.wrapT = THREE.RepeatWrapping;

  const waterfallMat = new THREE.MeshStandardMaterial({
    map: wfTex,
    color: 0xdff6ff,
    emissive: 0x3b86b2,
    emissiveIntensity: 0.35,
    roughness: 0.16,
    metalness: 0.04,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  // Single cohesive diagonal veil anchored from stone lip (x = 51.4, y = 5.15) into water channel (x = 46.8, y = 0.02)
  const waterfallVeil = new THREE.Mesh(new THREE.PlaneGeometry(5.8, 6.8), waterfallMat);
  waterfallVeil.position.set(49.1, 2.58, -9.2);
  waterfallVeil.rotation.y = -Math.PI * 0.5;
  waterfallVeil.rotation.x = 0.69;
  mapGroup.add(waterfallVeil);

  const mistCanvas = document.createElement('canvas');
  mistCanvas.width = 256;
  mistCanvas.height = 256;
  const mistCtx = mistCanvas.getContext('2d');
  const mistGrad = mistCtx.createRadialGradient(128, 128, 10, 128, 128, 126);
  mistGrad.addColorStop(0.0, 'rgba(240, 252, 255, 0.72)');
  mistGrad.addColorStop(0.45, 'rgba(200, 240, 255, 0.36)');
  mistGrad.addColorStop(1.0, 'rgba(180, 232, 255, 0.0)');
  mistCtx.fillStyle = mistGrad;
  mistCtx.fillRect(0, 0, 256, 256);
  const mistTex = new THREE.CanvasTexture(mistCanvas);
  mistTex.colorSpace = THREE.SRGBColorSpace;
  const splashMist = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 7.6),
    new THREE.MeshBasicMaterial({ map: mistTex, transparent: true, depthWrite: false, side: THREE.DoubleSide })
  );
  splashMist.rotation.x = -Math.PI * 0.5;
  splashMist.position.set(46.2, 0.045, -9.2);
  mapGroup.add(splashMist);

  // Secret Behind-the-Waterfall Grotto Shrine Cache (x = 53.5, z = -9.2, cleanly walkable from South grotto trail!)
  placeGltfAsset('/models/stone_fire_pit/stone_fire_pit.gltf', { x: 53.2, y: 0.22, z: -8.6, rotY: 0.4, targetHeight: 0.44, collide: 'box', colliderScale: 0.85 });
  registerLightAnchor(53.2, 2.2, -9.2, 0xffaa55, 4.4, 12, 1.5);
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 54.4, y: 0.22, z: -10.8, rotY: -Math.PI * 0.4, targetHeight: 0.68, collide: 'box', colliderScale: 0.9 });

  // Stepped Stone Cliff Ledges ascending cleanly to Upper Overlook (y = 5.2m) + Stone Wall-Run Buttress
  addBoxVisual(52.5, 55.5, 0, 1.35, -1.8, 1.2, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(56.2, 59.4, 0, 2.70, 0.6, 3.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(55.5, 59.2, 0, 4.05, -2.5, 0.4, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(60.2, 61.1, 0, 5.4, -4.5, 3.5, matStoneBlock, { tileSize: 2.4, solid: true });

  // Upper Cliff Overlook Lanterns & Banner (clear of rocks)
  placeGltfAsset('/models/world/Banner.glb', { x: 56.2, y: 5.2, z: -15.2, rotY: 0, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });
  placeStandingLantern(54.2, 5.2, -6.4, { url: '/models/world/Lamp02.glb', armDir: -1, postH: 2.4 });

  // Grounded Mossy Cliff Flanks & Riverbank Boulders (proportioned to sit firmly on shore without hovering over water!)
  for (const [rockName, rx, ry, rz, rotY, h] of [
    ['rock_moss_set_01_rock02', 53.5, -0.35, -15.2, 0.8, 2.8],
    ['rock_moss_set_02_rock08', 53.8, -0.32, -3.4, -0.6, 1.9],
    ['rock_moss_set_02_rock11', 62.5, -0.35, -14.2, 1.9, 3.6],
    ['rock_moss_set_02_rock12', 62.8, -0.35, -4.5, -1.3, 3.5],
    ['rock_moss_set_01_rock03', 49.2, -0.32, -16.8, 0.5, 3.1],
    ['rock_moss_set_02_rock08', 33.4, -0.28, -5.5, 1.1, 1.85],
    ['rock_moss_set_02_rock09', 33.2, -0.28, 14.0, -0.9, 1.8],
    ['rock_moss_set_01_rock04', 61.5, -0.32, 9.5, 0.4, 2.8],
    ['rock_moss_set_02_rock10', 58.2, -0.32, 22.0, 1.8, 2.4],
    ['rock_moss_set_02_rock07', 49.8, -0.28, 23.5, -0.5, 1.65],
  ]) {
    placeMossBoulder(rockName, { x: rx, y: ry, z: rz, rotY, targetHeight: h, collide: 'voxel' });
  }

  // Moss carpets, ferns & Section 2 Riverbank Trees (solid trunks + canopies, zero pink cliff puffs!)
  for (const [mx, mz, ry, sc] of [
    [48.8, -3.8, 0.5, 1.4], [52.2, -7.2, 1.9, 1.5], [49.4, 10.2, -0.8, 1.4],
    [34.0, 1.5, 0.2, 1.3], [33.8, 11.8, 2.4, 1.4],
  ]) {
    placeGltfAsset('/models/moss_01/moss_01.gltf', { x: mx, y: 0, z: mz, rotY: ry, scale: sc });
  }
  for (const [fx, fz, ry, h] of [
    [51.5, 12.2, 0.3, 0.9], [54.0, 14.0, 1.4, 0.95], [32.5, 13.5, 2.2, 0.9],
    [33.2, -11.5, 0.7, 0.92], [49.8, 22.2, 1.8, 0.88], [58.5, 15.0, 0.4, 0.95],
    [32.8, 3.2, 0.4, 1.15], [49.6, 3.4, 1.6, 1.15], [56.8, 19.8, 2.1, 1.15],
  ]) {
    placeGltfAsset('/models/fern_02/fern_02.gltf', { x: fx, y: 0, z: fz, rotY: ry, targetHeight: h });
  }
  for (const t of [
    { url: '/models/world/Tree_01_Art.glb', x: 56.5, z: 25.5, rotY: 0.6, scale: 0.92 },
    { url: '/models/world/Tree_02_Art.glb', x: 62.5, z: 14.5, rotY: 1.8, scale: 0.9 },
    { url: '/models/world/Tree_03_Art.glb', x: 50.5, z: -20.5, rotY: 2.5, scale: 2.15 },
    { url: '/models/world/Tree_04_Art.glb', x: 62.5, z: -19.5, rotY: 0.9, scale: 0.9 },
  ]) {
    placeGltfAsset(t.url, { x: t.x, y: 0, z: t.z, rotY: t.rotY, scale: t.scale, collide: 'trunk' });
  }

  // -------------------------------------------------------
  // 10C. SECTION 3 — WEST BAMBOO FOREST, SHADOW NINJA DOJO & GRAND TEMPLE SANCTUARY (x = -26 -> -72, z = -38 -> +28)
  // -------------------------------------------------------
  // 1) West Ceremonial Stone Avenue & Forecourt Plaza
  addStoneRoad(-35.2, -14.6, 4.1, 6.5, 'z', 0.052);
  placeArchGate(-28.0, 5.3, Math.PI * 0.5, 1.04); // West Sanctuary Torii Gate

  // Temple & Dojo Forecourt Stone Plaza (x = -43.8..-35.2, z = -6.0..15.8)
  addBoxVisual(-43.8, -35.2, 0, 0.058, -6.0, 15.8, matCobbleRoad, { tileSize: 2.4, solid: false });
  addBoxVisual(-44.1, -34.9, 0, 0.10, -6.3, -6.0, matStoneBlock, { tileSize: 2.2, solid: false });
  addBoxVisual(-44.1, -34.9, 0, 0.10, 15.8, 16.1, matStoneBlock, { tileSize: 2.2, solid: false });
  addStoneRoad(-45.5, -42.5, -10.5, -6.0, 'x', 0.055); // North spur -> Grand Temple Stairs
  addStoneRoad(-44.8, -43.8, 10.6, 15.4, 'z', 0.055);  // West spur -> Shinobi Dojo Entry

  // Forecourt courtyard lanterns, benches & potted greenery
  placeStandingLantern(-35.4, 0, 2.8, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.8 });
  placeStandingLantern(-35.4, 0, 8.0, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.8 });
  placeStandingLantern(-43.2, 0, -5.2, { url: '/models/world/Lamp04.glb', armDir: 1, postH: 2.65 });
  placeStandingLantern(-38.6, 0, -5.2, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.65 });
  placeGltfAsset('/models/painted_wooden_bench/painted_wooden_bench_1k.gltf', { x: -36.5, y: 0, z: -1.8, rotY: -Math.PI * 0.5, targetHeight: 0.92, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/painted_wooden_bench/painted_wooden_bench_1k.gltf', { x: -36.5, y: 0, z: 12.2, rotY: -Math.PI * 0.5, targetHeight: 0.92, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/pachira_aquatica_01/pachira_aquatica_01_1k.gltf', { x: -36.6, y: 0, z: -4.4, rotY: 0.4, targetHeight: 1.85, collide: 'box', colliderScale: 0.72 });
  placeGltfAsset('/models/pachira_aquatica_01/pachira_aquatica_01_1k.gltf', { x: -36.6, y: 0, z: 14.4, rotY: 1.7, targetHeight: 1.85, collide: 'box', colliderScale: 0.72 });

  // 2) LANDMARK A — GRAND 2-TIER PAGODA TEMPLE SANCTUARY (x = -52.5..-35.5, z = -31.5..-13.5)
  addBoxVisual(-52.5, -35.5, 0, 1.82, -31.5, -13.5, matStoneBlock, { tileSize: 2.8, solid: true });
  placeGltfAsset('/models/world/RoomFloor.glb', { x: -44.0, y: 1.76, z: -22.5, rotY: 0, scale: 1.05 }); // Flush dark-cedar hall inlay
  placeGltfAsset('/models/world/Carpet01.glb', { x: -44.0, y: 1.83, z: -21.0, rotY: 0, scale: 0.72 });  // Crimson prayer runner

  // Ceremonial Stone Stairs climbing straight onto the Temple Terrace (z = -10.5..-14.8, y = 0->1.82)
  placeGltfAsset('/models/world/EntranceStairs.glb', { x: -44.0, y: 0, z: -12.2, rotY: 0, scale: 1.05 });
  colliders.push({
    type: 'ramp',
    minX: -46.1,
    maxX: -41.9,
    minZ: -14.7,
    maxZ: -9.8,
    yStart: 0,
    yEnd: 1.82,
    axis: 'z',
    dir: -1,
    thickness: 0.38,
  });

  // 6 Sacred Colonade Pillars + Silk Banners + Side Fence Rails (all solid)
  for (const px of [-49.2, -38.8]) {
    for (const pz of [-15.2, -22.5, -29.8]) {
      placeGltfAsset('/models/world/ColumnBase.glb', { x: px, y: 1.82, z: pz, targetHeight: 0.22 });
      placeGltfAsset('/models/world/Column.glb', { x: px, y: 1.82, z: pz, targetHeight: 3.15, collide: 'box', colliderScale: 0.72 });
    }
    placeGltfAsset('/models/world/Fence01.glb', { x: px < -44 ? -50.6 : -37.4, y: 1.82, z: -22.5, rotY: Math.PI * 0.5, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  }
  placeGltfAsset('/models/world/Banner.glb', { x: -47.4, y: 1.82, z: -14.3, rotY: 0, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: -40.6, y: 1.82, z: -14.3, rotY: 0, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });

  // Sacred Sanctuary Interior: Offering Console, Brass Urns, Dragon Guardian, Chandelier, Drums & Zafu Cushions
  placeGltfAsset('/models/world/Dragon.glb', { x: -44.0, y: 1.82, z: -28.8, rotY: 0, targetHeight: 3.15, collide: 'voxel' });
  placeGltfAsset('/models/chinese_console_table/chinese_console_table_1k.gltf', { x: -44.0, y: 1.82, z: -25.8, rotY: 0, targetHeight: 1.02, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/brass_vase_01/brass_vase_01_1k.gltf', { x: -45.0, y: 2.84, z: -25.8, rotY: 0.2, targetHeight: 0.65, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/brass_vase_01/brass_vase_01_1k.gltf', { x: -43.0, y: 2.84, z: -25.8, rotY: -0.4, targetHeight: 0.65, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/carved_wooden_elephant/carved_wooden_elephant_1k.gltf', { x: -46.8, y: 1.82, z: -26.2, rotY: 0.35, targetHeight: 0.92, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/chinese_cabinet/chinese_cabinet_1k.gltf', { x: -48.6, y: 1.82, z: -19.5, rotY: Math.PI * 0.5, targetHeight: 2.25, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/chinese_chandelier/chinese_chandelier_1k.gltf', { x: -44.0, y: 3.72, z: -21.5, rotY: 0, targetHeight: 1.1 });
  registerLightAnchor(-44.0, 4.1, -22.2, 0xffb44c, 6.2, 20, 1.4);

  for (const sx of [-1, 1]) {
    placeGltfAsset('/models/world/Drum.glb', { x: -44.0 + sx * 3.8, y: 1.82, z: -24.5, scale: 1.0, collide: 'box', colliderScale: 0.9 });
    placeGltfAsset('/models/chinese_screen_panels/chinese_screen_panels_1k.gltf', { x: -44.0 + sx * 4.5, y: 1.82, z: -27.8, rotY: sx * -0.45, targetHeight: 2.1, collide: 'box', colliderScale: 0.9 });
    placeGltfAsset('/models/antique_ceramic_vase_01/antique_ceramic_vase_01_1k.gltf', { x: -44.0 + sx * 2.6, y: 1.82, z: -15.6, rotY: sx * 0.5, targetHeight: 0.72, collide: 'box', colliderScale: 0.85 });
    for (const cz of [-18.2, -20.6, -23.0]) {
      placeGltfAsset('/models/world/Cushion.glb', { x: -44.0 + sx * 2.2, y: 1.82, z: cz, scale: 1.45, collide: 'box', colliderScale: 0.85 });
    }
  }

  // Double-Tier Pagoda Roofs (Lower Walkable Roof Balcony @ y=5.22m + Clerestory Box + Upper Spire Roof)
  addBoxVisual(-50.8, -37.2, 4.88, 5.22, -31.2, -13.8, matDarkWood, { tileSize: 2.6, solid: true });
  placeGltfAsset('/models/world/Roof.glb', { x: -44.0, y: 4.98, z: -22.5, rotY: 0, scale: 0.38 });
  // Lower Tier perimeter eaves slope colliders (walkable roof around clerestory!)
  addColliderBox(-44.0, 5.22, -22.5, 6.8, 3.2, 6.8); // Upper Clerestory chamber core
  addBoxVisual(-47.4, -40.6, 5.22, 8.4, -25.9, -19.1, matCrimsonWood, { tileSize: 2.4, solid: true });
  placeGltfAsset('/models/world/Roof.glb', { x: -44.0, y: 8.2, z: -22.5, rotY: 0, scale: 0.22 });
  // Lightweight stepped spire roof colliders (9.2m -> 6.0m -> 3.0m) so rooftop duels & arrows are 100% solid
  addColliderBox(-44.0, 8.2, -22.5, 8.8, 1.35, 8.4);
  addColliderBox(-44.0, 9.55, -22.5, 5.8, 1.8, 5.5);
  addColliderBox(-44.0, 11.35, -22.5, 2.9, 2.2, 2.8);
  placeGltfAsset('/models/world/Bell.glb', { x: -44.0, y: 5.5, z: -16.8, scale: 0.9, collide: 'box', colliderScale: 0.85 });

  // Stepped Parkour Stone Ledges climbing West flank of Temple onto Lower Roof Eaves (y = 1.82 -> 3.45 -> 5.22)
  addBoxVisual(-55.2, -52.5, 0, 1.82, -21.0, -18.0, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-54.8, -51.6, 0, 3.45, -24.8, -21.8, matStoneBlock, { tileSize: 2.0, solid: true });

  // 3) LANDMARK B — SHADOW SHINOBI MARTIAL ARTS DOJO (x = -61.5..-44.8, z = 4.6..21.4)
  // Stone plinth + flush timber floor + Front Entry Steps (open East doorway at x = -44.8, z = 11.5..14.5)
  addBoxVisual(-61.5, -44.8, 0, 0.44, 4.6, 21.4, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(-61.0, -45.2, 0.40, 0.46, 5.1, 20.9, matDarkWood, { tileSize: 2.4, solid: true });
  addBoxVisual(-44.8, -43.8, 0, 0.24, 10.6, 15.4, matCobbleRoad, { tileSize: 1.8, solid: true }); // Front entry step

  // Open Sliding East Doorway (Door.glb) + flanking solid timber Dojo Walls on all 4 sides
  placeGltfAsset('/models/world/Door.glb', { x: -44.8, y: 0.46, z: 13.0, rotY: -Math.PI * 0.5, targetHeight: 4.1 });
  addColliderBox(-44.8, 2.95, 13.0, 0.75, 1.65, 3.2); // Overhead door lintel (center doorway open 0.46..2.95m!)
  for (const dz of [7.9, 18.1]) {
    placeGltfAsset('/models/world/RoomWall01.glb', { x: -44.8, y: 0.46, z: dz, rotY: Math.PI * 0.5, targetHeight: 4.1 });
    addColliderBox(-44.8, 0.46, dz, 0.55, 4.1, 6.6);
  }
  for (const wz of [8.8, 17.2]) {
    placeGltfAsset('/models/world/RoomWall01.glb', { x: -61.2, y: 0.46, z: wz, rotY: Math.PI * 0.5, targetHeight: 4.1 }); // West wall
    addColliderBox(-61.2, 0.46, wz, 0.55, 4.1, 8.4);
  }
  for (const wx of [-57.2, -48.9]) {
    placeGltfAsset('/models/world/RoomWall01.glb', { x: wx, y: 0.46, z: 4.8, rotY: 0, targetHeight: 4.1 }); // North wall
    addColliderBox(wx, 0.46, 4.8, 8.4, 4.1, 0.55);
    placeGltfAsset('/models/world/RoomWall01.glb', { x: wx, y: 0.46, z: 21.2, rotY: 0, targetHeight: 4.1 }); // South wall
    addColliderBox(wx, 0.46, 21.2, 8.4, 4.1, 0.55);
  }

  // Twin Dojo Entry Lanterns framing the Front Doorway
  placeStandingLantern(-43.6, 0, 10.2, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.75 });
  placeStandingLantern(-43.6, 0, 15.8, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.75 });

  // Dojo Interior: Sparring Mat, Sensei Dais, Shomen Screen, Chandelier, Tea Corner & Disciples Mats
  placeGltfAsset('/models/world/Carpet01.glb', { x: -52.2, y: 0.46, z: 13.0, rotY: Math.PI * 0.5, scale: 0.85 });
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: -58.8, y: 0.46, z: 13.0, rotY: 0, scale: 0.82, collide: 'box', colliderScale: 0.94 }); // Sensei dais
  placeGltfAsset('/models/chinese_screen_panels/chinese_screen_panels_1k.gltf', { x: -60.2, y: 0.60, z: 13.0, rotY: Math.PI * 0.5, targetHeight: 2.35, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Poster01.glb', { x: -60.8, y: 1.5, z: 9.2, rotY: Math.PI * 0.5, targetHeight: 2.3 });
  placeGltfAsset('/models/world/Poster01.glb', { x: -60.8, y: 1.5, z: 16.8, rotY: Math.PI * 0.5, targetHeight: 2.3 });
  placeGltfAsset('/models/chinese_console_table/chinese_console_table_1k.gltf', { x: -58.4, y: 0.60, z: 13.0, rotY: Math.PI * 0.5, targetHeight: 0.92, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/brass_vase_01/brass_vase_01_1k.gltf', { x: -58.4, y: 1.52, z: 13.0, rotY: 0.5, targetHeight: 0.62, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/chinese_chandelier/chinese_chandelier_1k.gltf', { x: -53.0, y: 3.45, z: 13.0, rotY: 0, targetHeight: 1.05 });
  registerLightAnchor(-53.0, 3.8, 13.0, 0xff9b42, 6.0, 20, 1.35);

  // North Interior Tea & Strategy Corner
  placeGltfAsset('/models/chinese_tea_table/chinese_tea_table_1k.gltf', { x: -55.2, y: 0.46, z: 7.4, rotY: 0.2, targetHeight: 0.68, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/chinese_stool/chinese_stool_1k.gltf', { x: -56.6, y: 0.46, z: 7.4, rotY: Math.PI * 0.5, targetHeight: 0.62, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/chinese_stool/chinese_stool_1k.gltf', { x: -53.8, y: 0.46, z: 7.4, rotY: -Math.PI * 0.5, targetHeight: 0.62, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/world/Table01.glb', { x: -49.0, y: 0.46, z: 6.8, rotY: 0, scale: 1.15, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/antique_katana_01/antique_katana_01_1k.gltf', { x: -49.0, y: 1.36, z: 6.8, rotY: 0.4, targetHeight: 1.05 });
  placeGltfAsset('/models/chinese_cabinet/chinese_cabinet_1k.gltf', { x: -59.5, y: 0.46, z: 6.2, rotY: Math.PI * 0.5, targetHeight: 2.25, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/chinese_armchair/chinese_armchair_1k.gltf', { x: -57.6, y: 0.60, z: 13.0, rotY: Math.PI * 0.5, targetHeight: 1.25, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/antique_ceramic_vase_01/antique_ceramic_vase_01_1k.gltf', { x: -46.8, y: 0.46, z: 6.5, rotY: 0.3, targetHeight: 0.72, collide: 'box', colliderScale: 0.85 });

  // South Interior Disciples Kneeling Row, Taiko Drum & Training Crates
  for (const cx of [-55.8, -53.4, -51.0, -48.6]) {
    placeGltfAsset('/models/world/Cushion.glb', { x: cx, y: 0.46, z: 18.6, scale: 1.45, collide: 'box', colliderScale: 0.85 });
  }
  placeGltfAsset('/models/world/Drum.glb', { x: -58.0, y: 0.46, z: 18.6, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: -46.8, y: 0.46, z: 19.2, rotY: 0.15, targetHeight: 0.85, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/world/Barrel.glb', { x: -48.2, y: 0.46, z: 19.4, scale: 1.0, collide: 'box', colliderScale: 0.9 });

  // Dojo Roof Beams, Solid Ceiling & Climbable Walkable Japanese Tiled Roof (y = 4.55m -> peak 14.5m)
  addBoxVisual(-61.4, -44.6, 4.40, 4.72, 4.6, 21.4, matDarkWood, { tileSize: 2.6, solid: true });
  placeGltfAsset('/models/world/RoomRoofBeam.glb', { x: -53.0, y: 4.10, z: 13.0, rotY: Math.PI * 0.5, scale: 0.98 });
  placeGltfAsset('/models/world/Roof.glb', { x: -53.0, y: 4.65, z: 13.0, rotY: 0, scale: 0.41 });
  addColliderBox(-53.0, 4.65, 13.0, 16.4, 1.85, 15.8);
  addColliderBox(-53.0, 6.50, 13.0, 11.4, 2.35, 10.8);
  addColliderBox(-53.0, 8.85, 13.0, 6.6, 2.6, 6.2);
  addColliderBox(-53.0, 11.45, 13.0, 3.0, 2.8, 2.9);

  // Side Stone Climb Steps beside South Wall of Dojo -> Ninja Rooftop Access!
  addBoxVisual(-51.5, -48.8, 0, 1.8, 21.5, 24.0, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-55.2, -52.2, 0, 3.3, 21.5, 24.0, matStoneBlock, { tileSize: 2.0, solid: true });

  // 4) EMERALD BAMBOO GROVE & ZEN BOULDERS (Feathered leaf blades & Solid Clump Colliders)
  const bambooMat = new THREE.MeshStandardMaterial({ color: 0x3b7630, roughness: 0.56, metalness: 0.04 });
  const bambooNodeMat = new THREE.MeshStandardMaterial({ color: 0x22461c, roughness: 0.74, metalness: 0.02 });
  const bambooLeafMat = new THREE.MeshStandardMaterial({ color: 0x4b9238, roughness: 0.68, side: THREE.DoubleSide });
  const leafCardGeom = new THREE.PlaneGeometry(1.15, 0.85);
  function addBambooCluster(cx, cz, stalks = 5, radius = 0.85, height = 6.8) {
    const grp = new THREE.Group();
    grp.position.set(cx, 0, cz);
    for (let i = 0; i < stalks; i++) {
      const ang = (i / stalks) * Math.PI * 2 + (cx + cz) * 0.37;
      const dist = i === 0 ? 0.08 : 0.28 + ((i * 19) % 7) * 0.055;
      const sx = Math.cos(ang) * dist;
      const sz = Math.sin(ang) * dist;
      const h = height * (0.78 + ((i * 13) % 5) * 0.08);
      const culm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, h, 6), bambooMat);
      culm.position.set(sx, h * 0.5, sz);
      culm.rotation.z = Math.sin(ang) * 0.045;
      culm.rotation.x = Math.cos(ang) * 0.045;
      culm.castShadow = true;
      culm.receiveShadow = true;
      grp.add(culm);
      for (let ny = 1.2; ny < h - 0.8; ny += 1.35) {
        const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.045, 6), bambooNodeMat);
        ring.position.set(sx, ny, sz);
        grp.add(ring);
      }
      // Graceful crossed arched leaf sprays instead of pyramid cones
      for (let bi = 0; bi < 3; bi++) {
        const leaf = new THREE.Mesh(leafCardGeom, bambooLeafMat);
        leaf.position.set(sx + Math.cos(ang + bi * 2.1) * 0.25, h - 0.45 - bi * 0.55, sz + Math.sin(ang + bi * 2.1) * 0.25);
        leaf.rotation.set(0.45, ang + bi * 1.9, 0.35);
        grp.add(leaf);
      }
    }
    grp.traverse((ch) => {
      ch.matrixAutoUpdate = false;
      ch.updateMatrix();
    });
    mapGroup.add(grp);
    addColliderBox(cx, 0, cz, radius * 1.45, height, radius * 1.45); // Solid trunk-clump collider!
  }

  for (const [bx, bz, cnt, h] of [
    [-34.0, -21.0, 5, 7.2], [-34.0, -27.5, 5, 6.8], [-55.5, -28.0, 6, 7.6], [-56.0, -14.5, 5, 7.0],
    [-44.0, -34.5, 6, 7.8], [-39.0, -34.0, 5, 7.0], [-49.5, -34.5, 5, 7.4],
    [-64.5, 2.0, 6, 7.5], [-65.0, 10.5, 6, 7.8], [-64.5, 18.5, 6, 7.2],
    [-58.5, 25.0, 5, 6.8], [-44.0, 24.5, 5, 6.5], [-34.0, 20.5, 5, 6.8], [-64.0, -10.0, 6, 7.4],
  ]) {
    addBambooCluster(bx, bz, cnt, 0.8, h);
  }

  // Grounded Zen Garden Boulders, Moss, Ferns & Sakura Trees in Section 3 (all solid colliders!)
  for (const [rockName, rx, ry, rz, rotY, h] of [
    ['rock_moss_set_01_rock02', -57.5, -0.30, -6.5, 0.5, 2.6],
    ['rock_moss_set_02_rock08', -33.2, -0.26, -8.5, 1.4, 2.1],
    ['rock_moss_set_02_rock09', -32.8, -0.26, 19.2, -0.7, 2.0],
    ['rock_moss_set_01_rock05', -64.0, -0.32, -24.0, 2.0, 3.4],
  ]) {
    placeMossBoulder(rockName, { x: rx, y: ry, z: rz, rotY, targetHeight: h, collide: 'voxel' });
  }
  for (const [mx, mz, ry, sc] of [
    [-34.5, -18.5, 0.6, 1.4], [-55.0, -11.0, 1.7, 1.5], [-42.0, 17.5, -0.5, 1.4], [-63.5, 6.5, 2.1, 1.4],
  ]) {
    placeGltfAsset('/models/moss_01/moss_01.gltf', { x: mx, y: 0, z: mz, rotY: ry, scale: sc });
  }
  for (const [fx, fz, ry, h] of [
    [-33.5, -16.0, 0.3, 0.95], [-54.5, -8.0, 1.3, 0.95], [-43.5, 19.5, 2.1, 0.9], [-62.5, 15.0, 0.8, 1.0],
  ]) {
    placeGltfAsset('/models/fern_02/fern_02.gltf', { x: fx, y: 0, z: fz, rotY: ry, targetHeight: h });
  }
  for (const t of [
    { url: '/models/world/Tree_03_Art.glb', x: -58.5, z: -32.5, rotY: 1.4, scale: 2.15 },
    { url: '/models/world/Tree_01_Art.glb', x: -66.5, z: -18.0, rotY: 0.7, scale: 0.92 },
    { url: '/models/world/Tree_02_Art.glb', x: -67.0, z: 24.5, rotY: 2.3, scale: 0.95 },
    { url: '/models/world/Tree_04_Art.glb', x: -34.0, z: -35.0, rotY: 1.8, scale: 0.9 },
  ]) {
    placeGltfAsset(t.url, { x: t.x, y: 0, z: t.z, rotY: t.rotY, scale: t.scale, collide: 'trunk' });
  }

  // -------------------------------------------------------
  // 10D. SECTION 4 — NORTH SACRED MOUNTAIN RIDGE, CLIFF FORTRESS & SKY SANCTUARY (x = -46 -> +46, z = -38 -> -82)
  // -------------------------------------------------------
  // 1) Mountain Causeway & Flanking Defile Cliffs connecting Zen Sanctuary Peak (z = -35.8) -> Fortress Gatehouse
  addBoxVisual(-2.4, 2.4, 0, 1.1, -38.8, -35.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addStoneRoad(-2.0, 2.0, -54.8, -38.8, 'x', 0.055);
  placeArchGate(0, -45.5, 0, 1.06); // North Mountain Pass Torii Gate
  placeStandingLantern(-3.2, 0, -41.5, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.85 });
  placeStandingLantern(3.2, 0, -41.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.85 });
  placeStandingLantern(-3.4, 0, -51.8, { url: '/models/world/Lamp04.glb', armDir: 1, postH: 2.75 });
  placeStandingLantern(3.4, 0, -51.8, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.75 });

  // Towering Sculpted Defile Cliffs & Mountain Boulders framing the Fortress Approach (all solid!)
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: -16.5, y: -0.35, z: -47.5, rotY: 0.42, targetHeight: 6.0, collide: 'voxel' });
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: 16.5, y: -0.35, z: -47.5, rotY: -0.42, targetHeight: 6.0, collide: 'voxel' });
  placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: -9.5, y: -0.25, z: -42.5, rotY: 0.8, targetHeight: 2.5, collide: 'voxel' });
  placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: 9.8, y: -0.25, z: -43.0, rotY: -1.2, targetHeight: 2.6, collide: 'voxel' });

  // 2) GRAND NORTHERN CLIFF FORTRESS BASTION (x = -22..+22, z = -56.5..-53.5)
  // Left & Right Stone Curtain Walls (y = 0..4.4m) + Timber Rampart Walkways + Fence01 Parapets
  for (const [minX, maxX] of [[-17.2, -3.4], [3.4, 17.2]]) {
    addBoxVisual(minX, maxX, 0, 4.4, -56.6, -53.4, matStoneBlock, { tileSize: 2.8, solid: true });
    addBoxVisual(minX - 0.15, maxX + 0.15, 4.4, 4.7, -56.8, -53.2, matDarkWood, { tileSize: 2.4, solid: true });
    const midX = (minX + maxX) * 0.5;
    placeGltfAsset('/models/world/Fence01.glb', { x: midX, y: 4.7, z: -53.4, rotY: 0, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  }
  // Overhead Stone Gatehouse Bridge spanning cleanly across open center archway (x = -3.4..+3.4, y = 4.2..5.8m)
  addBoxVisual(-3.6, 3.6, 4.15, 4.7, -56.8, -53.2, matDarkWood, { tileSize: 2.2, solid: true });
  addBoxVisual(-3.4, 3.4, 4.7, 5.85, -56.6, -53.4, matStoneBlock, { tileSize: 2.4, solid: true });
  placeGltfAsset('/models/world/Banner.glb', { x: -4.2, y: 1.8, z: -53.1, rotY: 0, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: 4.2, y: 1.8, z: -53.1, rotY: 0, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });

  // Heavy Iron-Bound Oak Castle Doors pinned wide open inward on Fortress Gatehouse jambs!
  placeGltfAsset('/models/large_castle_door/large_castle_door_1k.gltf', { x: -2.9, y: 0, z: -57.2, rotY: 1.15, targetHeight: 4.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/large_castle_door/large_castle_door_1k.gltf', { x: 2.9, y: 0, z: -57.2, rotY: -1.15, targetHeight: 4.0, collide: 'box', colliderScale: 0.9 });

  // Corner Fortress Watch Towers (x = -19.5 & +19.5, z = -55.0, y = 6.2m + Climbable Roof.glb!)
  for (const tx of [-19.5, 19.5]) {
    addBoxVisual(tx - 3.0, tx + 3.0, 0, 6.0, -58.0, -52.0, matStoneBlock, { tileSize: 2.8, solid: true });
    addBoxVisual(tx - 3.2, tx + 3.2, 6.0, 6.25, -58.2, -51.8, matDarkWood, { tileSize: 2.4, solid: true });
    placeGltfAsset('/models/world/Roof.glb', { x: tx, y: 6.25, z: -55.0, rotY: 0, scale: 0.21 });
    addColliderBox(tx, 6.25, -55.0, 8.2, 1.4, 8.0);
    addColliderBox(tx, 7.65, -55.0, 5.2, 1.9, 5.0);
    addColliderBox(tx, 9.55, -55.0, 2.6, 2.2, 2.5);
    placeStandingLantern(tx, 6.25, -52.6, { url: '/models/world/Lamp02.glb', armDir: tx > 0 ? -1 : 1, postH: 2.35 });
  }

  // Stepped Inner Courtyard Ramps climbing onto 4.7m Fortress Battlements (East & West inside courtyard!)
  for (const sx of [-15.2, 15.2]) {
    addBoxVisual(sx - 1.5, sx + 1.5, 0, 1.55, -62.5, -59.8, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(sx - 1.5, sx + 1.5, 0, 3.10, -59.8, -57.2, matStoneBlock, { tileSize: 2.0, solid: true });
  }

  // 3) INNER WARLORD COURTYARD & NORTHERN SHOGUN THRONE SANCTUARY (x = -16..+16, z = -76..-57)
  addBoxVisual(-14.5, 14.5, 0, 0.055, -72.0, -56.6, matCobbleRoad, { tileSize: 2.6, solid: false });
  addStoneRoad(-2.0, 2.0, -66.0, -54.8, 'x', 0.06);

  // Shogun's Northern Throne Pavilion (x = -7.0..+7.0, y = 0..1.45, z = -75.5..-67.5)
  addBoxVisual(-7.2, 7.2, 0, 1.45, -75.5, -67.5, matStoneBlock, { tileSize: 2.8, solid: true });
  placeGltfAsset('/models/world/RoomFloor.glb', { x: 0, y: 1.40, z: -71.5, rotY: Math.PI * 0.5, scale: 0.72 });
  placeGltfAsset('/models/world/Carpet01.glb', { x: 0, y: 1.50, z: -70.6, rotY: 0, scale: 0.58 });
  placeGltfAsset('/models/world/EntranceStairs.glb', { x: 0, y: 0, z: -65.8, rotY: 0, scale: 0.85 });
  colliders.push({
    type: 'ramp',
    minX: -1.8,
    maxX: 1.8,
    minZ: -67.8,
    maxZ: -64.2,
    yStart: 0,
    yEnd: 1.45,
    axis: 'z',
    dir: -1,
    thickness: 0.35,
  });
  for (const [cx, cz] of [[-5.6, -68.4], [5.6, -68.4], [-5.6, -74.6], [5.6, -74.6]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 1.45, z: cz, targetHeight: 0.18 });
    placeGltfAsset('/models/world/Column.glb', { x: cx, y: 1.45, z: cz, targetHeight: 3.15, collide: 'box', colliderScale: 0.72 });
  }
  addBoxVisual(-6.2, 6.2, 4.45, 4.78, -75.0, -68.0, matDarkWood, { tileSize: 2.5, solid: true });
  placeGltfAsset('/models/world/Roof.glb', { x: 0, y: 4.75, z: -71.5, rotY: 0, scale: 0.33 });
  addColliderBox(0, 4.75, -71.5, 13.0, 1.8, 12.6);
  addColliderBox(0, 6.55, -71.5, 8.2, 2.2, 8.0);
  addColliderBox(0, 8.75, -71.5, 3.8, 2.4, 3.6);

  // Throne Pavilion Interior: Dragon Crest, Shogun Console, Brass Urns, Folding Screen, Chandelier & Taiko Drums
  placeGltfAsset('/models/world/Dragon.glb', { x: 0, y: 1.45, z: -73.8, rotY: 0, targetHeight: 2.35, collide: 'voxel' });
  placeGltfAsset('/models/chinese_console_table/chinese_console_table_1k.gltf', { x: 0, y: 1.45, z: -71.8, rotY: 0, targetHeight: 0.96, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/brass_vase_01/brass_vase_01_1k.gltf', { x: -0.9, y: 2.41, z: -71.8, rotY: 0.3, targetHeight: 0.62, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/brass_vase_01/brass_vase_01_1k.gltf', { x: 0.9, y: 2.41, z: -71.8, rotY: -0.3, targetHeight: 0.62, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/chinese_chandelier/chinese_chandelier_1k.gltf', { x: 0, y: 3.48, z: -70.4, rotY: 0, targetHeight: 1.0 });
  registerLightAnchor(0, 3.8, -70.8, 0xffa43c, 5.8, 18, 1.4);
  placeGltfAsset('/models/world/Drum.glb', { x: -3.8, y: 1.45, z: -71.2, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Drum.glb', { x: 3.8, y: 1.45, z: -71.2, scale: 1.0, collide: 'box', colliderScale: 0.9 });

  // Inner Courtyard War-Supplies, Brazier Campfire, Cart & Benches
  placeGltfAsset('/models/stone_fire_pit/stone_fire_pit.gltf', { x: -7.5, y: 0, z: -61.5, rotY: 0.3, targetHeight: 0.48, collide: 'box', colliderScale: 0.85 });
  registerLightAnchor(-7.5, 1.3, -61.5, 0xff7e24, 4.8, 14, 1.6);
  placeGltfAsset('/models/world/Cart.glb', { x: 9.2, y: 0, z: -61.0, rotY: -0.8, targetHeight: 1.85, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 10.6, y: 0, z: -65.5, rotY: 0.25, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: -10.8, y: 0, z: -65.5, rotY: -0.3, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: -10.4, y: 0, z: -67.2, rotY: 0.45, targetHeight: 0.68, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Barrel.glb', { x: 11.8, y: 0, z: -66.0, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/painted_wooden_bench/painted_wooden_bench_1k.gltf', { x: -7.2, y: 0, z: -63.8, rotY: 0.4, targetHeight: 0.9, collide: 'box', colliderScale: 0.9 });

  // 4) Northern Alpine Cliffs, Ridge Boulders, Bamboo, Ferns & Sakura Trees (solid colliders!)
  for (const [rx, ry, rz, rotY, h] of [
    [-25.5, -0.35, -62.0, 0.9, 6.2],
    [25.5, -0.35, -62.0, -0.9, 6.2],
    [-16.0, -0.35, -77.5, 0.3, 6.4],
    [16.0, -0.35, -77.5, -0.3, 6.4],
    [0.0, -0.35, -79.5, 1.5, 6.8],
  ]) {
    placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: rx, y: ry, z: rz, rotY, targetHeight: h, collide: 'voxel' });
  }
  for (const [bx, by, bz, rotY, h] of [
    [-24.0, -0.25, -48.0, 0.4, 2.8],
    [24.0, -0.25, -48.0, 2.1, 2.8],
    [-10.5, -0.22, -76.5, 1.1, 2.4],
    [10.5, -0.22, -76.5, -1.1, 2.4],
  ]) {
    placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: bx, y: by, z: bz, rotY, targetHeight: h, collide: 'voxel' });
  }
  for (const [bx, bz, cnt, h] of [
    [-26.0, -56.0, 5, 7.2], [26.0, -56.0, 5, 7.2], [-22.5, -70.0, 6, 7.5], [22.5, -70.0, 6, 7.5],
  ]) {
    addBambooCluster(bx, bz, cnt, 0.85, h);
  }
  for (const [fx, fz, ry, h] of [
    [-6.5, -43.5, 0.3, 0.95], [6.5, -43.5, 1.5, 0.95], [-13.5, -59.5, 2.1, 0.9], [13.5, -59.5, 0.6, 0.9],
  ]) {
    placeGltfAsset('/models/fern_02/fern_02.gltf', { x: fx, y: 0, z: fz, rotY: ry, targetHeight: h });
  }
  for (const t of [
    { url: '/models/world/Tree_01_Art.glb', x: -29.5, z: -68.0, rotY: 0.4, scale: 0.95 },
    { url: '/models/world/Tree_04_Art.glb', x: 29.5, z: -68.0, rotY: 2.2, scale: 0.92 },
    { url: '/models/world/Tree_03_Art.glb', x: -8.5, z: -79.0, rotY: 1.1, scale: 2.15 },
    { url: '/models/world/Tree_02_Art.glb', x: 9.0, z: -79.0, rotY: 2.7, scale: 0.95 },
  ]) {
    placeGltfAsset(t.url, { x: t.x, y: 0, z: t.z, rotY: t.rotY, scale: t.scale, collide: 'trunk' });
  }

  // -------------------------------------------------------
  // 10E. OUTER VALLEY RING TRAILS & WOODLAND CORNERS (Connecting SW, SE, NE & NW Sectors)
  // -------------------------------------------------------
  // 1) Southwest Dojo <-> War-Camp Woodland Trail (x = -46..-16, z = +26..+54)
  for (const [rx, rz, ang] of [[-41, 29, 0.72], [-35, 35, 0.72], [-29, 41, 0.72], [-23, 47, 0.72]]) {
    const stepStone = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 4.4), matCobbleRoad);
    stepStone.position.set(rx, 0.03, rz);
    stepStone.rotation.y = ang;
    stepStone.receiveShadow = true;
    stepStone.matrixAutoUpdate = false;
    stepStone.updateMatrix();
    mapGroup.add(stepStone);
  }
  placeGltfAsset('/models/painted_wooden_bench/painted_wooden_bench_1k.gltf', { x: -37.5, y: 0, z: 36.8, rotY: 2.3, targetHeight: 0.9, collide: 'box', colliderScale: 0.9 });
  placeStandingLantern(-33.5, 0, 32.5, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.7 });
  placeStandingLantern(-26.5, 0, 44.5, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.65 });
  addBambooCluster(-46.5, 34.0, 5, 0.85, 7.2);
  addBambooCluster(-39.0, 46.5, 5, 0.85, 6.8);
  addBambooCluster(-30.5, 55.5, 5, 0.85, 7.0);
  placeMossBoulder('rock_moss_set_02_rock10', { x: -45.0, y: -0.28, z: 48.0, rotY: 1.2, targetHeight: 2.8, collide: 'voxel' });
  placeGltfAsset('/models/tree_stump_01/tree_stump_01.gltf', { x: -34.0, y: 0, z: 44.0, rotY: 0.7, targetHeight: 1.1, collide: 'voxel' });
  placeGltfAsset('/models/world/Tree_01_Art.glb', { x: -50.0, y: 0, z: 42.0, rotY: 0.5, scale: 0.92, collide: 'trunk' });
  placeGltfAsset('/models/world/Tree_04_Art.glb', { x: -38.0, y: 0, z: 58.0, rotY: 1.9, scale: 0.9, collide: 'trunk' });

  // 2) Southeast River Ford <-> Supply Pavilion Rest Outpost (x = +22..+50, z = +26..+52)
  for (const [rx, rz, ang] of [[42, 27, -0.78], [36, 33, -0.78], [30, 39, -0.78], [24, 44, -0.78]]) {
    const stepStone = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 4.4), matCobbleRoad);
    stepStone.position.set(rx, 0.03, rz);
    stepStone.rotation.y = ang;
    stepStone.receiveShadow = true;
    stepStone.matrixAutoUpdate = false;
    stepStone.updateMatrix();
    mapGroup.add(stepStone);
  }
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: 35.5, y: 0, z: 41.0, rotY: 0.65, scale: 1.0, collide: 'box', colliderScale: 0.94 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 35.0, y: 0.17, z: 40.5, rotY: 0.4, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/world/Barrel.glb', { x: 36.4, y: 0.17, z: 41.5, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeStandingLantern(32.0, 0, 34.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.7 });
  placeMossBoulder('rock_moss_set_01_rock04', { x: 46.5, y: -0.30, z: 38.0, rotY: 0.8, targetHeight: 2.6, collide: 'voxel' });
  placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: 41.0, y: -0.22, z: 49.0, rotY: 1.6, targetHeight: 2.2, collide: 'voxel' });
  placeGltfAsset('/models/fern_02/fern_02.gltf', { x: 38.5, y: 0, z: 36.5, rotY: 0.9, targetHeight: 0.95 });
  placeGltfAsset('/models/world/Tree_02_Art.glb', { x: 48.0, y: 0, z: 48.0, rotY: 2.4, scale: 0.92, collide: 'trunk' });

  // 3) Northeast Alpine Mountain Ridge (x = +28..+60, z = -72..-24)
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: 44.0, y: -0.35, z: -42.0, rotY: -0.65, targetHeight: 6.2, collide: 'voxel' });
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: 36.0, y: -0.35, z: -56.0, rotY: -1.1, targetHeight: 5.8, collide: 'voxel' });
  placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: 38.0, y: -0.25, z: -30.0, rotY: 0.5, targetHeight: 2.6, collide: 'voxel' });
  placeStandingLantern(34.5, 0, -35.5, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.7 });
  placeStandingLantern(28.5, 0, -47.5, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.7 });
  placeGltfAsset('/models/world/Tree_02_Art.glb', { x: 52.0, y: 0, z: -36.0, rotY: 0.3, scale: 0.95, collide: 'trunk' });
  placeGltfAsset('/models/world/Tree_04_Art.glb', { x: 45.0, y: 0, z: -64.0, rotY: 1.5, scale: 0.95, collide: 'trunk' });

  // 4) Northwest Bamboo Sanctuary Link (x = -60..-24, z = -72..-34)
  placeArchGate(-32.0, -46.0, -0.68, 0.96); // Forest Shrine Torii Link
  placeStandingLantern(-28.5, 0, -40.5, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.7 });
  addBambooCluster(-42.0, -48.0, 5, 0.85, 7.2);
  addBambooCluster(-49.0, -56.0, 6, 0.85, 7.5);
  addBambooCluster(-36.5, -60.0, 5, 0.85, 7.0);
  placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: -46.0, y: -0.25, z: -43.5, rotY: 0.9, targetHeight: 2.5, collide: 'voxel' });
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: -55.0, y: -0.35, z: -65.0, rotY: 0.85, targetHeight: 6.0, collide: 'voxel' });
  placeGltfAsset('/models/world/Tree_01_Art.glb', { x: -60.0, y: 0, z: -48.0, rotY: 1.2, scale: 0.95, collide: 'trunk' });

  // -------------------------------------------------------
  // 10F. SECTION 5 — EAST COASTAL HARBOR QUAY, CORSAIR WAR-JUNK BOAT & ISLAND SHRINE (x = +64 -> +106, z = -18 -> +62)
  // -------------------------------------------------------
  // Harbor Avenue connecting East River Bank -> Harbor Stone Quay & Pavilions
  addStoneRoad(51.4, 65.0, 15.6, 18.8, 'z', 0.055);
  addStoneRoad(63.2, 66.2, 18.8, 38.0, 'x', 0.055);
  addBoxVisual(64.5, 68.0, 0, 0.48, 12.0, 44.0, matStoneBlock, { tileSize: 2.6, solid: true }); // Harbor Stone Quay Promenade

  // Sparkling Eastern Samurai Bay & Harbor Cove Water Basin (animated Fresnel matWater!)
  const harborBayWater = new THREE.Mesh(new THREE.PlaneGeometry(38.5, 78.0), matWater);
  harborBayWater.rotation.x = -Math.PI * 0.5;
  harborBayWater.position.set(86.8, 0.04, 23.0);
  harborBayWater.receiveShadow = true;
  harborBayWater.matrixAutoUpdate = false;
  harborBayWater.updateMatrix();
  mapGroup.add(harborBayWater);

  // Harbor Master's Quay Pavilion & Armory (x = 57.5..64.5, z = 24..34)
  addBoxVisual(57.2, 64.5, 0, 0.48, 24.0, 34.0, matStoneBlock, { tileSize: 2.4, solid: true });
  placeGltfAsset('/models/world/RoomFloor.glb', { x: 60.8, y: 0.42, z: 29.0, rotY: 0, scale: 0.46 });
  for (const [cx, cz] of [[58.0, 24.8], [63.8, 24.8], [58.0, 33.2], [63.8, 33.2]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.48, z: cz, targetHeight: 0.16 });
    placeGltfAsset('/models/world/Column.glb', { x: cx, y: 0.48, z: cz, targetHeight: 2.85, collide: 'box', colliderScale: 0.72 });
  }
  addBoxVisual(57.6, 64.1, 3.25, 3.5, 24.4, 33.6, matDarkWood, { tileSize: 2.4, solid: true });
  placeGltfAsset('/models/world/Roof.glb', { x: 60.8, y: 3.45, z: 29.0, rotY: 0, scale: 0.24 });
  addColliderBox(60.8, 3.45, 29.0, 9.2, 1.5, 8.8);
  addColliderBox(60.8, 4.95, 29.0, 5.2, 1.8, 5.0);
  // Ladder leaning cleanly onto Harbor Pavilion Roof for quick rooftop sniper access!
  placeGltfAsset('/models/wooden_ladder_02/wooden_ladder_02_1k.gltf', { x: 56.6, y: 0.48, z: 29.0, rotY: Math.PI * 0.5, targetHeight: 3.25, collide: 'box', colliderScale: 0.85 });

  // Harbormaster Interior & Quay Supply Props (newly downloaded CC0 assets!)
  placeGltfAsset('/models/chinese_cabinet/chinese_cabinet_1k.gltf', { x: 58.6, y: 0.48, z: 26.8, rotY: Math.PI * 0.5, targetHeight: 2.1, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/chinese_armchair/chinese_armchair_1k.gltf', { x: 59.2, y: 0.48, z: 30.8, rotY: Math.PI * 0.4, targetHeight: 1.25, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 61.5, y: 0.48, z: 29.0, rotY: 0.1, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/antique_katana_01/antique_katana_01_1k.gltf', { x: 61.5, y: 1.26, z: 29.0, rotY: 0.3, targetHeight: 1.0 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 61.8, y: 1.26, z: 28.4, targetHeight: 0.42 });
  placeGltfAsset('/models/barrel_stove/barrel_stove_1k.gltf', { x: 65.8, y: 0.48, z: 23.2, rotY: 0.5, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: 66.4, y: 0.48, z: 32.5, rotY: 0.7, targetHeight: 0.42, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 66.2, y: 0.48, z: 34.8, rotY: -0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 66.4, y: 0.48, z: 18.0, rotY: Math.PI * 0.5, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });

  // Grand Timber Harbor Wharf Pier extending into the Bay (x = 68.0..81.5, z = 25.0..29.6)
  addBoxVisual(68.0, 81.5, 0.30, 0.48, 25.0, 29.6, matDarkWood, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/modular_wooden_pier/modular_wooden_pier_1k.gltf', { x: 72.5, y: -3.15, z: 27.3, rotY: Math.PI * 0.5, targetHeight: 5.2 });
  placeGltfAsset('/models/modular_wooden_pier/modular_wooden_pier_1k.gltf', { x: 78.2, y: -3.15, z: 27.3, rotY: Math.PI * 0.5, targetHeight: 5.2 });
  placeStandingLantern(70.0, 0.48, 25.3, { url: '/models/world/Lamp04.glb', armDir: 1, postH: 2.4 });
  placeStandingLantern(78.5, 0.48, 25.3, { url: '/models/world/Lamp04.glb', armDir: 1, postH: 2.4 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 74.5, y: 0.48, z: 28.6, rotY: 0.2, targetHeight: 0.92, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: 75.8, y: 0.48, z: 28.8, rotY: 1.1, targetHeight: 0.42, collide: 'box', colliderScale: 0.9 });

  // Boarding Ramp & Moored Crimson Samurai War-Junk Ship (x = 83.2..94.8, z = 20.0..38.8)
  addBoxVisual(80.8, 83.5, 0.45, 0.85, 26.2, 28.6, matDarkWood, { tileSize: 1.6, solid: false });
  colliders.push({ type: 'ramp', minX: 80.8, maxX: 83.5, minZ: 26.2, maxZ: 28.6, yStart: 0.48, yEnd: 1.15, axis: 'x', dir: 1, thickness: 0.3 });
  // Main Ship Hull & Deck (y = 1.15m) + Raised Aft Poop Castle Deck (z = 33.2..38.6, y = 2.35m)
  addBoxVisual(83.2, 94.8, 0.05, 1.15, 21.5, 38.6, matDarkWood, { tileSize: 2.6, solid: true });
  addBoxVisual(84.2, 93.8, 1.15, 2.35, 33.2, 38.4, matCrimsonWood, { tileSize: 2.4, solid: true });
  addBoxVisual(87.2, 90.8, 0.25, 1.15, 17.5, 21.5, matDarkWood, { tileSize: 2.0, solid: true }); // Fore prow
  // Ship Gunwale Railings (leaving East/West boarding gap clear!)
  addColliderBox(83.4, 1.15, 23.8, 0.4, 0.85, 4.4);
  addColliderBox(83.4, 1.15, 33.8, 0.4, 0.85, 9.2);
  addColliderBox(94.6, 1.15, 30.0, 0.4, 0.85, 16.5);
  // Central Mainmast, Crow's-Nest Overlook Platform & Crimson War Sail
  addBoxVisual(88.6, 89.4, 1.15, 9.8, 28.6, 29.4, matDarkWood, { tileSize: 2.0, solid: true });
  addBoxVisual(87.4, 90.6, 5.8, 6.15, 27.4, 30.6, matCrimsonWood, { tileSize: 1.8, solid: true }); // Crow's Nest
  placeGltfAsset('/models/world/Banner.glb', { x: 89.0, y: 4.5, z: 28.2, rotY: 0, targetHeight: 4.2 });
  placeGltfAsset('/models/world/Dragon.glb', { x: 89.0, y: 1.15, z: 18.4, rotY: Math.PI, targetHeight: 2.4, collide: 'voxel' }); // Golden Dragon Prow Figurehead!
  // War-Junk Deck Cannons, Cargo & Lanterns
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 84.8, y: 1.15, z: 25.0, rotY: -Math.PI * 0.5, targetHeight: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 84.8, y: 1.15, z: 31.8, rotY: -Math.PI * 0.5, targetHeight: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 92.6, y: 1.15, z: 24.5, rotY: 0.5, targetHeight: 0.95, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 89.0, y: 2.35, z: 37.2, rotY: Math.PI, targetHeight: 0.72, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 84.6, y: 2.35, z: 33.6, targetHeight: 0.48 });
  placeGltfAsset('/models/wooden_ladder_02/wooden_ladder_02_1k.gltf', { x: 88.2, y: 1.15, z: 32.8, rotY: 0, targetHeight: 1.35, collide: 'box', colliderScale: 0.85 });

  // Sea-Stack Stepping Stones & Coastal Corsair Island Shrine (x = 74..100, z = 44..58)
  for (const [sx, sz, h] of [[72.5, 42.5, 0.95], [77.5, 45.5, 1.15], [82.0, 48.0, 1.45]]) {
    placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: sx, y: -0.25, z: sz, rotY: sx * 0.4, targetHeight: h, collide: 'voxel' });
  }
  placeGltfAsset('/models/dead_tree_trunk/dead_tree_trunk_1k.gltf', { x: 75.0, y: 0.05, z: 44.0, rotY: 0.55, targetHeight: 0.75, collide: 'box', colliderScale: 0.9 });
  addBoxVisual(87.0, 97.0, 0, 3.4, 48.0, 56.5, matStoneBlock, { tileSize: 2.8, solid: true }); // Coastal Island Cliff Pad
  addBoxVisual(84.2, 87.2, 0, 1.85, 49.5, 53.5, matStoneBlock, { tileSize: 2.2, solid: true }); // Climb step onto Cliff Island
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: 99.5, y: -0.35, z: 52.0, rotY: -1.4, targetHeight: 6.2, collide: 'voxel' });
  placeGltfAsset('/models/carved_wooden_elephant/carved_wooden_elephant_1k.gltf', { x: 92.0, y: 3.4, z: 54.5, rotY: Math.PI, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });
  placeStandingLantern(88.2, 3.4, 49.2, { url: '/models/world/Lamp02.glb', armDir: 1, postH: 2.4 });
  placeGltfAsset('/models/fern_02/fern_02.gltf', { x: 94.5, y: 3.4, z: 49.5, rotY: 0.6, targetHeight: 0.95 });

  // -------------------------------------------------------
  // 10.6 SECTION 6 — WEST MOUNTAIN ONSEN VILLAGE, TEA MARKET & CANYON BRIDGE (x = -112..-72)
  // -------------------------------------------------------
  // Causeway Road extending West past the Dojo & Temple
  addStoneRoad(-84, -62, 3.6, 8.4, 'z', 0.055);
  placeArchGate(-74.5, 6.0, Math.PI * 0.5, 1.05);
  placeStandingLantern(-72.0, 0, 2.3, { url: '/models/world/Lamp02.glb', armDir: -1, postH: 2.5 });
  placeStandingLantern(-72.0, 0, 9.7, { url: '/models/world/Lamp02.glb', armDir: 1, postH: 2.5 });

  // Emerald Geothermal Onsen Hot-Spring Pool (x = -101..-79, z = -27..-5)
  const onsenWater = new THREE.Mesh(new THREE.PlaneGeometry(22.0, 22.0), matWater);
  onsenWater.rotation.x = -Math.PI / 2;
  onsenWater.position.set(-90.0, 0.14, -16.0);
  onsenWater.receiveShadow = true;
  onsenWater.matrixAutoUpdate = false;
  onsenWater.updateMatrix();
  mapGroup.add(onsenWater);

  // Mossy rock rim framing the Onsen (keeping South & East bathing entrances open)
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: -104.5, y: -0.4, z: -22.0, rotY: 0.85, targetHeight: 5.4, collide: 'voxel' });
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: -91.5, y: -0.4, z: -31.5, rotY: 1.55, targetHeight: 5.0, collide: 'voxel' });
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: -104.0, y: -0.35, z: -6.0, rotY: 0.2, targetHeight: 4.1, collide: 'voxel' });
  for (const [bx, bz, h] of [[-78.5, -26.5, 1.5], [-84.5, -28.0, 1.3], [-98.5, -27.5, 1.6], [-102.0, -14.0, 1.4]]) {
    placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: bx, y: -0.25, z: bz, rotY: bx * 0.3, targetHeight: h, collide: 'voxel' });
  }

  // Cedar Bathing Deck & Onsen Island Sanctuary
  addBoxVisual(-82.2, -77.5, 0, 0.36, -20.5, -11.5, matDarkWood, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/wooden_bucket_02/wooden_bucket_02_1k.gltf', { x: -79.2, y: 0.36, z: -13.2, targetHeight: 0.42, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01_1k.gltf', { x: -79.6, y: 0.36, z: -18.4, rotY: 0.4, targetHeight: 0.44, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/brass_diya_lantern/brass_diya_lantern_1k.gltf', { x: -81.4, y: 0.36, z: -12.4, targetHeight: 0.34 });
  addBoxVisual(-92.8, -87.2, 0, 0.65, -18.8, -13.2, matStoneBlock, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/world/BellStructure.glb', { x: -90.0, y: 0.65, z: -16.0, rotY: 0, targetHeight: 4.1, collide: 'voxel' });
  for (const [sx, sz, sUrl] of [
    [-84.8, -16.0, '/models/world/Stone01.glb'],
    [-84.4, -10.5, '/models/world/Stone03.glb'],
    [-90.0, -9.2, '/models/world/Stone04.glb'],
  ]) {
    placeGltfAsset(sUrl, { x: sx, y: -0.08, z: sz, rotY: sx * 0.3, scale: 0.72, collide: 'box', colliderScale: 0.9 });
  }

  // Ninja Tea Market & Weapons Stall (x = -100..-76, z = 4..26)
  addBoxVisual(-100.0, -76.0, 0, 0.06, 4.0, 26.0, matCobbleRoad, { tileSize: 2.4, solid: false });
  placeGltfAsset('/models/world/Tabern.glb', { x: -93.5, y: 0.06, z: 14.5, rotY: Math.PI * 0.5, targetHeight: 5.8, collide: 'voxel' });
  addBoxVisual(-82.5, -77.0, 0, 0.34, 15.0, 22.0, matDarkWood, { tileSize: 2.2, solid: true });
  addBoxVisual(-82.8, -76.7, 3.15, 3.65, 14.8, 22.2, matDarkWood, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/world/Roof.glb', { x: -79.75, y: 3.15, z: 18.5, rotY: Math.PI * 0.5, scale: 0.75 });
  for (const [px, pz] of [[-82.1, 15.4], [-77.4, 15.4], [-82.1, 21.6], [-77.4, 21.6]]) {
    addBoxVisual(px - 0.16, px + 0.16, 0.34, 3.15, pz - 0.16, pz + 0.16, matDarkWood, { tileSize: 1.5, solid: true });
  }
  placeGltfAsset('/models/chinese_sofa/chinese_sofa_1k.gltf', { x: -93.5, y: 0.06, z: 22.2, rotY: Math.PI, targetHeight: 0.92, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/chinese_commode/chinese_commode_1k.gltf', { x: -85.5, y: 0.06, z: 24.5, rotY: Math.PI, targetHeight: 1.85, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/antique_katana_01/antique_katana_01_1k.gltf', { x: -78.8, y: 0.34, z: 18.5, rotY: 0.7, targetHeight: 1.05, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: -77.8, y: 0.06, z: 12.2, targetHeight: 0.9, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: -76.5, y: 0.06, z: 12.6, rotY: 0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/barrel_stove/barrel_stove_1k.gltf', { x: -83.8, y: 0.06, z: 13.8, targetHeight: 0.95, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/ceramic_pot/ceramic_pot_1k.gltf', { x: -81.0, y: 0.34, z: 16.5, targetHeight: 0.42, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/ceramic_vase_03/ceramic_vase_03_1k.gltf', { x: -81.4, y: 0.34, z: 20.4, targetHeight: 0.45 });
  placeGltfAsset('/models/brass_diya_lantern/brass_diya_lantern_1k.gltf', { x: -78.5, y: 0.34, z: 20.6, targetHeight: 0.32 });
  placeGltfAsset('/models/wooden_ladder_02/wooden_ladder_02_1k.gltf', { x: -82.8, y: 0.06, z: 18.5, rotY: Math.PI * 0.5, targetHeight: 3.1, collide: 'box', colliderScale: 0.82 });
  placeStandingLantern(-87.0, 0.06, 6.2, { url: '/models/world/Lamp01.glb', armDir: 1, postH: 2.6 });
  placeStandingLantern(-96.0, 0.06, 20.5, { url: '/models/world/Lamp01.glb', armDir: -1, postH: 2.6 });

  // South Canyon Stream, Wooden Bridge Crossing & Cliffside Overlook (x = -108..-68, z = 31..60)
  const canyonWater = new THREE.Mesh(new THREE.PlaneGeometry(38.0, 11.0), matWater);
  canyonWater.rotation.x = -Math.PI / 2;
  canyonWater.position.set(-88.0, 0.14, 37.5);
  canyonWater.receiveShadow = true;
  canyonWater.matrixAutoUpdate = false;
  canyonWater.updateMatrix();
  mapGroup.add(canyonWater);

  placeGltfAsset('/models/world/Bridge01.glb', { x: -86.0, y: 0, z: 37.5, rotY: Math.PI * 0.5, scale: 0.48 });
  addColliderBox(-86.0, 0.0, 31.3, 3.2, 0.48, 2.2);
  addColliderBox(-86.0, 0.4, 33.4, 3.2, 0.62, 2.4);
  addColliderBox(-86.0, 0.92, 37.5, 3.2, 0.32, 6.2);
  addColliderBox(-86.0, 0.4, 41.6, 3.2, 0.62, 2.4);
  addColliderBox(-86.0, 0.0, 43.7, 3.2, 0.48, 2.2);
  addStoneRoad(-87.8, -84.2, 26.0, 31.0, 'x', 0.055);
  addStoneRoad(-87.8, -84.2, 44.0, 50.0, 'x', 0.055);

  // West Canyon Overlook Terrace & Cliffs
  addBoxVisual(-94.0, -82.0, 0, 2.8, 49.0, 58.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(-82.2, -79.2, 0, 1.48, 51.0, 55.5, matStoneBlock, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/rock_face_01/rock_face_01_1k.gltf', { x: -102.0, y: -0.35, z: 53.0, rotY: 1.1, targetHeight: 6.2, collide: 'voxel' });
  placeGltfAsset('/models/dead_tree_trunk_02/dead_tree_trunk_02_1k.gltf', { x: -73.0, y: 0.0, z: 45.5, rotY: 0.65, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });
  placeStandingLantern(-84.0, 2.8, 50.2, { url: '/models/world/Lamp03.glb', armDir: -1, postH: 2.4 });
  placeGltfAsset('/models/world/Tree_03_Art.glb', { x: -103.5, y: 0, z: 27.5, rotY: 1.1, scale: 2.15, collide: 'tree' });
  placeGltfAsset('/models/world/Tree_02_Art.glb', { x: -72.0, y: 0, z: 26.5, rotY: -0.4, scale: 1.85, collide: 'tree' });
  placeGltfAsset('/models/world/Tree_03_Art.glb', { x: -99.0, y: 0, z: 59.0, rotY: 2.2, scale: 2.15, collide: 'tree' });

  // -------------------------------------------------------
  // 11. 14 SHRINE VALLEY BEACONS & 17 PRACTICE TARGETS
  // -------------------------------------------------------
  const beaconSpecs = [
    { id: 1, x: 0.0, y: 1.82, z: -18.5, label: 'Shogun Dragon Altar' },
    { id: 2, x: -21.0, y: 4.05, z: -13.6, label: 'Dojo Wall-Run Loft' },
    { id: 3, x: 21.0, y: 1.15, z: 6.5, label: 'Crimson Lotus Bridge' },
    { id: 4, x: 19.5, y: 3.7, z: -8.0, label: 'East Boulder Overlook' },
    { id: 5, x: -19.5, y: 4.05, z: 23.0, label: 'Southwest Watchtower' },
    { id: 6, x: 0.0, y: 2.15, z: -33.2, label: 'Zen Sanctuary Peak' },
    { id: 7, x: 15.5, y: 0.41, z: 45.0, label: 'South War-Camp Gatehouse' },
    { id: 8, x: 58.5, y: 5.2, z: -13.0, label: 'East Waterfall Overlook' },
    { id: 9, x: -44.0, y: 1.83, z: -22.2, label: 'Grand Pagoda Temple' },
    { id: 10, x: -19.5, y: 6.25, z: -55.0, label: 'North Fortress Watchtower' },
    { id: 11, x: 89.0, y: 2.35, z: 35.5, label: 'Corsair War-Junk Deck' },
    { id: 12, x: 92.0, y: 3.4, z: 52.0, label: 'Coastal Island Shrine' },
    { id: 13, x: -90.0, y: 0.65, z: -16.0, label: 'Onsen Island Shrine' },
    { id: 14, x: -88.0, y: 2.8, z: 53.5, label: 'West Canyon Overlook' },
  ];

  const poleGeom = new THREE.CylinderGeometry(0.08, 0.09, 2.5, 14);
  const tipGeom = new THREE.SphereGeometry(0.2, 16, 12);
  const ringGeom = new THREE.RingGeometry(0.68, 0.92, 32);
  ringGeom.rotateX(-Math.PI / 2);

  for (const spec of beaconSpecs) {
    const group = new THREE.Group();
    group.position.set(spec.x, spec.y, spec.z);

    const poleMat = new THREE.MeshStandardMaterial({
      color: 0xf4f6f8,
      roughness: 0.35,
      metalness: 0.15,
    });
    const pole = new THREE.Mesh(poleGeom, poleMat);
    pole.position.y = 1.25;
    pole.castShadow = true;
    group.add(pole);

    const tipMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xff8a2b,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });
    const tip = new THREE.Mesh(tipGeom, tipMat);
    tip.position.y = 2.58;
    group.add(tip);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffa042,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const ring = new THREE.Mesh(ringGeom, ringMat);
    ring.position.y = 0.04;
    group.add(ring);

    mapGroup.add(group);
    beacons.push({
      ...spec,
      group,
      tip,
      tipMat,
      ring,
      ringMat,
      collected: false,
    });
  }

  const targetSpecs = [
    { x: -12.0, y: 0, z: 14.0 },
    { x: 16.0, y: 2.3, z: -2.0 },
    { x: -23.5, y: 1.75, z: -3.3 },
    { x: 21.5, y: 0.42, z: -12.8 },
    { x: -19.5, y: 1.9, z: 20.5 },
    { x: -12.2, y: 1.17, z: 46.0 },
    { x: 0.0, y: 0.22, z: 66.2 },
    { x: 42.6, y: 0.44, z: 18.0 },
    { x: 56.2, y: 5.2, z: -9.5 },
    { x: -52.5, y: 0.46, z: 13.0 },
    { x: -44.0, y: 5.22, z: -14.8 },
    { x: 0.0, y: 5.85, z: -55.0 },
    { x: 19.5, y: 6.25, z: -55.0 },
    { x: 89.0, y: 1.15, z: 22.8 },
    { x: 94.5, y: 3.4, z: 54.5 },
    { x: -97.5, y: 0.06, z: 18.0 },
    { x: -91.5, y: 2.8, z: 55.5 },
  ];
  const standGeom = new THREE.CylinderGeometry(0.12, 0.18, 0.85, 10);
  const coreGeom = new THREE.OctahedronGeometry(0.42, 0);

  for (const spec of targetSpecs) {
    const group = new THREE.Group();
    group.position.set(spec.x, spec.y, spec.z);

    const stand = new THREE.Mesh(standGeom, matStoneBlock);
    stand.position.y = 0.425;
    stand.castShadow = true;
    group.add(stand);

    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xff7b1a,
      emissive: 0xff5500,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.15,
    });
    const core = new THREE.Mesh(coreGeom, coreMat);
    core.position.y = 1.28;
    core.castShadow = true;
    group.add(core);

    mapGroup.add(group);
    targets.push({
      x: spec.x,
      y: spec.y + 1.2,
      z: spec.z,
      core,
      coreMat,
      cooldown: 0,
    });
  }

  const waterZones = [
    { minX: 16.0, maxX: 26.0, minZ: 2.5, maxZ: 10.5, surfaceY: 0.14, currentX: 0, currentZ: 0 },
    { minX: 45.2, maxX: 48.0, minZ: -12.0, maxZ: -6.4, surfaceY: 0.22, currentX: -2.4, currentZ: 0.6 },
    { minX: 34.8, maxX: 47.4, minZ: -17.0, maxZ: 26.0, surfaceY: 0.14, currentX: 0, currentZ: 1.05 },
    { minX: 67.5, maxX: 106.0, minZ: -16.0, maxZ: 62.0, surfaceY: 0.14, currentX: 0.35, currentZ: 0.45 },
    { minX: -101.0, maxX: -79.0, minZ: -27.0, maxZ: -5.0, surfaceY: 0.14, currentX: 0.18, currentZ: -0.15 },
    { minX: -107.0, maxX: -69.0, minZ: 32.0, maxZ: 43.0, surfaceY: 0.14, currentX: -0.95, currentZ: 0 },
  ];

  // Finalize instanced lantern woodwork & stone bases into 3 total draw calls
  if (lanternPostMats.length > 0) {
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const addBatch = (mats, material, castShadow) => {
      const im = new THREE.InstancedMesh(unitBox, material, mats.length);
      im.castShadow = castShadow;
      im.receiveShadow = true;
      for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
      im.instanceMatrix.needsUpdate = true;
      im.matrixAutoUpdate = false;
      im.updateMatrix();
      mapGroup.add(im);
    };
    addBatch(lanternPostMats, matDarkWood, true);
    addBatch(lanternArmMats, matDarkWood, false);
    addBatch(lanternFootMats, matStoneBlock, false);
  }

  let cullTimer = 0;

  function update(dt, focusX = 0, focusZ = 22, isGameplay = false) {
    const didTex = flushTexUpload(isGameplay ? 1 : 4);
    const didMount = flushMountQueue(inQueueBudgetMs(isGameplay), isGameplay);
    waterUniforms.uWaterTime.value += dt;
    wfTex.offset.y -= dt * 1.45;
    const pulse = 1.0 + Math.sin(waterUniforms.uWaterTime.value * 4.2) * 0.06;
    splashMist.scale.set(pulse, pulse, 1);

    // Every 0.2s update GTA-style sector detail visibility & 2 nearest pooled PointLights
    cullTimer -= dt;
    if (cullTimer <= 0) {
      cullTimer = 0.2;
      for (let i = 0; i < sectors.length; i++) {
        const s = sectors[i];
        const dx = focusX - s.x;
        const dz = focusZ - s.z;
        const distSq = dx * dx + dz * dz;
        if (!s.loaded && distSq <= s.streamRadius * s.streamRadius) {
          activateChunk(s);
        }
        s.group.visible = distSq <= 78 * 78;
      }
      // Assign 2 pooled PointLights to closest active light anchors
      let b0 = null;
      let d0 = Infinity;
      let b1 = null;
      let d1 = Infinity;
      for (let i = 0; i < lightAnchors.length; i++) {
        const a = lightAnchors[i];
        const d = (focusX - a.x) * (focusX - a.x) + (focusZ - a.z) * (focusZ - a.z);
        if (d < d0) {
          d1 = d0;
          b1 = b0;
          d0 = d;
          b0 = a;
        } else if (d < d1) {
          d1 = d;
          b1 = a;
        }
      }
      const pairs = [b0, b1];
      for (let i = 0; i < 2; i++) {
        const L = pooledLights[i];
        const A = pairs[i];
        if (A && (i === 0 ? d0 : d1) <= 46 * 46) {
          L.position.set(A.x, A.y, A.z);
          L.color.setHex(A.color);
          L.intensity = A.intensity;
          L.distance = A.distance;
          L.decay = A.decay;
        } else {
          L.intensity = 0;
        }
      }
    }
    return didTex || didMount;
  }

  function inQueueBudgetMs(isGameplay = false) {
    if (isGameplay) return 1.8;
    return mountQueue.length > 60 ? 6.5 : 4.5;
  }

  return {
    mapGroup,
    colliders,
    waterZones,
    beacons,
    targets,
    placeGltfAsset,
    update,
    getPendingLoadCount: () => inFlightLoads + mountQueue.length,
    getStreamProgress: () => {
      const total = Math.max(1, totalScheduledAssets);
      const pending = inFlightLoads + mountQueue.length;
      const pct = Math.min(100, Math.round(((total - pending) / total) * 100));
      let loadedChunks = 0;
      let deferredAssets = 0;
      for (let i = 0; i < sectors.length; i++) {
        if (sectors[i].loaded) loadedChunks++;
        else deferredAssets += sectors[i].deferred.length;
      }
      return {
        total,
        mounted: mountedAssets,
        pending,
        corePending: corePendingCount,
        pct,
        loadedChunks,
        totalChunks: sectors.length,
        deferredAssets,
      };
    },
    spawn: { x: 0, y: 0, z: 22, yaw: Math.PI },
    skyHex: 0x6b8ea0,
    fogHex: 0x6b8ea0,
  };
}
