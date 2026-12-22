import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGridTexture, createWorldBoxGeometry } from './textures.js';
import { WATER_WAVE_GLSL_COMMON, createFloatingBodiesManager } from './waterPhysics.js';
import {
  computeExactVertexBox3,
  createTreeTrunkCylinderCollider,
  createTrimeshCollider,
  createTrimeshFromTemplate,
  extractLocalTrimeshTemplate,
} from './meshCollider.js';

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
export function buildSamuraiMap(scene, maxAnisotropy = 8, { onColliderAdded, onWaterSplash = null, renderer = null, camera = null } = {}) {
  const mapGroup = new THREE.Group();
  mapGroup.name = 'samurai-map';
  scene.add(mapGroup);

  const colliders = [];
  const beacons = [];
  const targets = [];

  // Spatial Sector Chunks & Detail Groups (declared early so buildings, walls, roofs & GLBs mount into culled chunks):
  // Boot loads core Courtyard cleanly; adjacent & outer sectors stream lazily and toggle visibility by distance.
  const sectors = [
    { name: 'center', x: 0, z: 4, streamRadius: Infinity, visRadius: 72, loaded: true, deferred: [], group: new THREE.Group() },
    { name: 'south', x: 2, z: 48, streamRadius: Infinity, visRadius: 72, loaded: true, deferred: [], group: new THREE.Group() },
    { name: 'east', x: 52, z: 0, streamRadius: 56, visRadius: 72, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'west', x: -52, z: -4, streamRadius: 56, visRadius: 72, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'north', x: 0, z: -60, streamRadius: 68, visRadius: 76, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'harbor', x: 86, z: 32, streamRadius: 72, visRadius: 78, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'onsen', x: -90, z: 12, streamRadius: 72, visRadius: 78, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'observatory', x: 0, z: -110, streamRadius: 66, visRadius: 78, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'palace', x: 190, z: -18, streamRadius: 122, visRadius: 108, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'south_bay', x: 6, z: 98, streamRadius: 84, visRadius: 90, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'se_bay', x: 176, z: 92, streamRadius: 104, visRadius: 104, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'sw_woodland', x: -130, z: 86, streamRadius: 102, visRadius: 104, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'nw_highlands', x: -116, z: -102, streamRadius: 106, visRadius: 104, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'ne_ridge', x: 82, z: -112, streamRadius: 94, visRadius: 104, loaded: false, deferred: [], group: new THREE.Group() },
  ];
  for (const s of sectors) {
    s.detailGroup = new THREE.Group();
    s.group.add(s.detailGroup);
    s.group.visible = s.name === 'center' || s.name === 'south';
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
    if (x * x + (z - 16) * (z - 16) <= 34 * 34) return sectors[0];
    return getNearestSectorObj(x, z);
  }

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
  const tatamiPbr = loadPbrSet('/textures/tatami_mat');
  const parquetPbr = loadPbrSet('/textures/herringbone_parquet');
  const marblePbr = loadPbrSet('/textures/marble_mosaic_tiles');
  const plasterPbr = loadPbrSet('/textures/white_plaster_02');
  const roofTilePbr = loadPbrSet('/textures/roof_tiles');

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
          float northObsMud = 1.0 - smoothstep(12.0, 32.0, length(vTerrainWorld.xz - vec2(0.0, -112.0)));
          float southBayMud = 1.0 - smoothstep(12.0, 36.0, length(vTerrainWorld.xz - vec2(10.0, 96.0)));
          float campWeight = 1.0 - smoothstep(14.0, 34.0, campDist);
          float areaBias = max(max(max(campWeight, southCampMud), max(eastRiverMud, westTempleMud)), max(max(max(northRidgeMud, northObsMud), max(eastHarborMud, westOnsenMud)), max(max(pondMud, dojoMud), southBayMud)));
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
          float northObsR = 1.0 - smoothstep(12.0, 32.0, length(vTerrainWorld.xz - vec2(0.0, -112.0)));
          float southBayR = 1.0 - smoothstep(12.0, 36.0, length(vTerrainWorld.xz - vec2(10.0, 96.0)));
          float campR = 1.0 - smoothstep(14.0, 34.0, length(vTerrainWorld.xz * vec2(0.95, 0.78)));
          float fMaskR = smoothstep(0.28, 0.76, clamp((1.0 - max(max(max(campR, southR), max(eastR, westR)), max(max(max(northR, northObsR), max(harborR, onsenR)), max(max(pondR, dojoR), southBayR)))) * 0.78 + (nMR - 0.45) * 0.85, 0.0, 1.0));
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
  const matPalaceRoofTile = new THREE.MeshStandardMaterial({
    color: 0x3b444f,
    map: roofTilePbr.diff,
    normalMap: roofTilePbr.nor,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: roofTilePbr.rough,
    roughness: 0.56,
    metalness: 0.14,
  });
  const matBronzeGold = new THREE.MeshStandardMaterial({
    color: 0xd4a448,
    roughness: 0.28,
    metalness: 0.82,
  });
  function createFeudalCedarTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#473022';
    ctx.fillRect(0, 0, 512, 512);
    const planks = 8;
    const pw = 512 / planks;
    for (let i = 0; i < planks; i++) {
      const shade = 0.86 + ((i * 37) % 11) * 0.024;
      const r = Math.round(74 * shade);
      const g = Math.round(49 * shade);
      const b = Math.round(33 * shade);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(i * pw + 2, 0, pw - 4, 512);
      ctx.fillStyle = 'rgba(20,12,7,0.45)';
      ctx.fillRect(i * pw, 0, 2, 512);
      for (let s = 0; s < 16; s++) {
        ctx.fillStyle = s % 2 === 0 ? 'rgba(98,66,42,0.16)' : 'rgba(24,14,8,0.18)';
        ctx.fillRect(i * pw + 4 + ((s * 17 + i * 9) % (pw - 8)), 0, 2, 512);
      }
    }
    ctx.fillStyle = '#2b1b12';
    ctx.fillRect(0, 0, 512, 18);
    ctx.fillRect(0, 248, 512, 14);
    ctx.fillRect(0, 496, 512, 16);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAnisotropy;
    return tex;
  }
  const matPalacePlaster = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: createFeudalCedarTexture(),
    normalMap: mudPbr.nor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.78,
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
    depthWrite: false,
    opacity: 0.86,
  });
  matWater.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
    shader.uniforms.uWaterNorm = waterUniforms.uWaterNorm;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWaterTime;
        attribute float aShoreDist;
        varying float vShoreDist;
        varying vec3 vWaterWorld;
        ${WATER_WAVE_GLSL_COMMON}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 wp0 = (modelMatrix * vec4(transformed, 1.0)).xyz;
        transformed.y += evalWaterWave(wp0.xz, uWaterTime);
        vShoreDist = aShoreDist;`
      )
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWaterTime;
        uniform sampler2D uWaterNorm;
        varying float vShoreDist;
        varying vec3 vWaterWorld;
        ${WATER_WAVE_GLSL_COMMON}`
      )
      .replace(
        '#include <map_fragment>',
        `vec2 wUv1 = vWaterWorld.xz * 0.14 + vec2(uWaterTime * 0.035, uWaterTime * 0.075);
        vec2 wUv2 = vWaterWorld.xz * 0.24 + vec2(-uWaterTime * 0.055, uWaterTime * 0.045);
        vec3 n1 = texture2D(uWaterNorm, wUv1).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(uWaterNorm, wUv2).xyz * 2.0 - 1.0;
        vec3 waveN = evalWaterWaveNormal(vWaterWorld.xz, uWaterTime);
        vec3 wNorm = normalize(waveN + vec3((n1.x + n2.x) * 0.36, 0.0, (n1.y + n2.y) * 0.36));
        vec3 viewDirW = normalize(cameraPosition - vWaterWorld);
        float fresnel = pow(1.0 - clamp(dot(wNorm, viewDirW), 0.0, 1.0), 2.8);
        vec3 sunDirW = normalize(vec3(0.46, 0.72, 0.36));
        float sunSpec = pow(max(dot(reflect(-viewDirW, wNorm), sunDirW), 0.0), 68.0);
        vec3 deepWater = vec3(0.05, 0.26, 0.33);
        vec3 skyRefl = vec3(0.48, 0.74, 0.87);
        vec3 wColor = mix(deepWater, skyRefl, clamp(fresnel * 0.88 + 0.14, 0.0, 1.0));
        float plungeDist = length(vWaterWorld.xz - vec2(46.8, -9.2));
        float plungeFoam = (1.0 - smoothstep(1.2, 4.4, plungeDist)) * (0.35 + 0.35 * sin(plungeDist * 4.5 - uWaterTime * 5.2));
        float shoreBand = 1.0 - smoothstep(0.05, 1.35, vShoreDist);
        float shoreFoam = shoreBand * (0.45 + 0.45 * sin(vShoreDist * 6.5 - uWaterTime * 3.8 + vWaterWorld.x * 0.65));
        float totalFoam = clamp(max(plungeFoam, shoreFoam * 0.85), 0.0, 0.85);
        wColor += vec3(0.95, 0.92, 0.82) * sunSpec * 1.1 + vec3(0.86, 0.96, 1.0) * totalFoam;
        diffuseColor.rgb *= wColor;
        diffuseColor.a = clamp(0.42 + fresnel * 0.36 + totalFoam * 0.28, 0.40, 0.88);`
      );
  };

  function createWaterPlane(w, d, cx, cy, cz) {
    const segX = Math.max(8, Math.min(48, Math.round(w * 0.75)));
    const segZ = Math.max(8, Math.min(48, Math.round(d * 0.75)));
    const geom = new THREE.PlaneGeometry(w, d, segX, segZ);
    geom.rotateX(-Math.PI * 0.5);
    const uvAttr = geom.attributes.uv;
    const shoreArr = new Float32Array(uvAttr.count);
    for (let i = 0; i < uvAttr.count; i++) {
      const u = uvAttr.getX(i);
      const v = uvAttr.getY(i);
      const dx = Math.min(u, 1.0 - u) * w;
      const dz = Math.min(v, 1.0 - v) * d;
      shoreArr[i] = Math.min(dx, dz);
    }
    geom.setAttribute('aShoreDist', new THREE.BufferAttribute(shoreArr, 1));
    const mesh = new THREE.Mesh(geom, matWater);
    mesh.position.set(cx, cy, cz);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mapGroup.add(mesh);
    return mesh;
  }

  const floatingBodies = createFloatingBodiesManager(onWaterSplash);
  const swimmingFish = [];
  const wildlifeBirds = [];
  const activeMixers = [];

  function attachClipAnimation(obj, clipMatcher, timeScale = 1, randomStart = true) {
    const clips = obj?.userData?.animations || [];
    if (!clips.length) return null;
    const clip = (clipMatcher && clips.find(clipMatcher)) || clips[0];
    if (!clip) return null;
    const mixer = new THREE.AnimationMixer(obj);
    const action = mixer.clipAction(clip);
    action.timeScale = timeScale;
    action.play();
    if (randomStart && clip.duration > 0.05) {
      mixer.setTime(Math.random() * clip.duration);
    }
    activeMixers.push({ obj, mixer });
    return mixer;
  }

  function spawnSwimmingFish(
    url,
    { cx, cz, radiusX = 2.6, radiusZ = 2.2, depth = -0.68, speed = 0.65, phase = 0, targetHeight = 0.34, yawOffset }
  ) {
    const resolvedYawOffset = yawOffset !== undefined ? yawOffset : url.includes('koi_fish') ? -Math.PI * 0.5 : 0;
    placeGltfAsset(url, { x: cx, y: depth, z: cz, rotY: phase, targetHeight, collide: 'none' }).then((fishObj) => {
      if (!fishObj) return;
      fishObj.matrixAutoUpdate = true;
      attachClipAnimation(fishObj, null, 1.15 + (phase % 0.35), true);
      swimmingFish.push({ obj: fishObj, cx, cz, radiusX, radiusZ, depth, speed, phase, yawOffset: resolvedYawOffset });
    });
  }

  function spawnFloatingDuck(cx, cz, yaw = 0, phaseOffset = 0, isMale = false) {
    const url = isMale ? '/models/palace/mallard_duck_male.glb' : '/models/palace/mallard_duck.glb';
    const targetHeight = isMale ? 0.44 : 0.42;
    placeGltfAsset(url, { x: cx, y: -0.02, z: cz, rotY: yaw, targetHeight, collide: 'none' }).then((duckObj) => {
      if (!duckObj) return;
      duckObj.matrixAutoUpdate = true;
      if (isMale) attachClipAnimation(duckObj, null, 0.85, true);
      floatingBodies.registerBody({
        mesh: duckObj,
        baseY: -0.02 + Math.sin(phaseOffset) * 0.005,
        x: cx,
        z: cz,
        yaw,
        halfW: 0.22,
        halfL: 0.30,
        probeRadius: 0.14,
        buoyancyStrength: 28.0,
        linearDamp: 0.90,
        angularDamp: 0.92,
      });
    });
  }

  function spawnBird({
    mode = 'fly',
    cx = 0,
    cy = 8.5,
    cz = 0,
    x = 0,
    y = 0,
    z = 0,
    rotY = 0,
    radiusX = 8.0,
    radiusZ = 6.0,
    speed = 0.55,
    phase = 0,
    targetHeight = 0.44,
    yawOffset = 0,
    hop = false,
  }) {
    const sx = mode === 'fly' ? cx : x;
    const sy = mode === 'fly' ? cy : y;
    const sz = mode === 'fly' ? cz : z;
    placeGltfAsset('/models/palace/eurasian_robin.glb', {
      x: sx,
      y: sy,
      z: sz,
      rotY,
      targetHeight,
      collide: 'none',
    }).then((birdObj) => {
      if (!birdObj) return;
      if (mode === 'fly') {
        birdObj.matrixAutoUpdate = true;
        attachClipAnimation(birdObj, (c) => /air_fly_A0|air_fly_A1|air_fly/i.test(c.name), 1.08 + (phase % 0.25), true);
        wildlifeBirds.push({ obj: birdObj, cx, cy, cz, radiusX, radiusZ, speed, phase, yawOffset });
      } else {
        birdObj.matrixAutoUpdate = true;
        const clipRe = hop ? /land_hop_1|land_idle_A0/i : /land_idle_A0|land_idle_A1/i;
        attachClipAnimation(birdObj, (c) => clipRe.test(c.name), 0.9, true);
      }
    });
  }

  function addFloatingRaft(cx, cz, w, d, yaw = 0, rideable = true) {
    const g = new THREE.Group();
    const deck = new THREE.Mesh(createWorldBoxGeometry(w, 0.24, d, 1.8), matDarkWood);
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(deck);
    const rimF = new THREE.Mesh(createWorldBoxGeometry(w, 0.10, 0.18, 1.2), matCrimsonWood);
    rimF.position.set(0, 0.14, d * 0.5 - 0.12);
    g.add(rimF);
    const rimB = rimF.clone();
    rimB.position.set(0, 0.14, -d * 0.5 + 0.12);
    g.add(rimB);
    mapGroup.add(g);
    let deckCollider = null;
    if (rideable) {
      deckCollider = {
        type: 'box',
        minX: cx - w * 0.48,
        maxX: cx + w * 0.48,
        minY: -0.08,
        maxY: 0.16,
        minZ: cz - d * 0.48,
        maxZ: cz + d * 0.48,
      };
      pushCollider(deckCollider);
    }
    return floatingBodies.registerBody({
      mesh: g,
      baseY: 0.12,
      x: cx,
      z: cz,
      yaw,
      halfW: w * 0.45,
      halfL: d * 0.45,
      probeRadius: 0.24,
      buoyancyStrength: 34.0,
      deckCollider,
      deckBaseMinY: -0.04,
      deckBaseMaxY: 0.24,
    });
  }

  // Real Feudal Samurai Sailing Pinnace Ship (optimized from PolyHaven ship_pinnace.glb!)
  function placeSamuraiShip(cx, cz, yaw = 0, { scale = 1.35, buoyant = true } = {}) {
    const keelY = -0.96 * scale; // Aligns local y=0 waterline flush with ocean surface
    let shipDeckCollider = null;
    const shipExtraColliders = [];
    if (buoyant) {
      const cos = Math.abs(Math.cos(yaw));
      const sin = Math.abs(Math.sin(yaw));
      const hwLocal = 1.75 * scale;
      const hlLocal = 5.4 * scale;
      const hw = hwLocal * cos + hlLocal * sin;
      const hl = hlLocal * cos + hwLocal * sin;
      shipDeckCollider = {
        type: 'box',
        minX: cx - hw,
        maxX: cx + hw,
        minY: -1.1 * scale,
        maxY: 0.55 * scale,
        minZ: cz - hl,
        maxZ: cz + hl,
      };
      pushCollider(shipDeckCollider);
      // Solid mid-ship deckhouse/mast & cabin obstacle colliders so players cannot walk through superstructure
      const cabW = 1.05 * scale * cos + 1.65 * scale * sin;
      const cabL = 1.65 * scale * cos + 1.05 * scale * sin;
      const cabBox = {
        type: 'box',
        minX: cx - cabW,
        maxX: cx + cabW,
        minY: 0.55 * scale,
        maxY: 2.35 * scale,
        minZ: cz - cabL,
        maxZ: cz + cabL,
      };
      pushCollider(cabBox);
      shipExtraColliders.push({ box: cabBox, baseMinY: 0.55 * scale, baseMaxY: 2.35 * scale });
    }
    return placeGltfAsset('/models/palace/samurai_ship.glb', {
      x: cx,
      y: keelY,
      z: cz,
      rotY: yaw,
      scale,
      collide: buoyant ? 'none' : 'voxel',
      colliderScale: 0.88,
    }).then((shipObj) => {
      if (shipObj && buoyant) {
        shipObj.matrixAutoUpdate = true;
        floatingBodies.registerBody({
          mesh: shipObj,
          baseY: shipObj.position.y,
          x: cx,
          z: cz,
          yaw,
          halfW: 1.9 * scale,
          halfL: 6.2 * scale,
          probeRadius: 0.45,
          buoyancyStrength: 24.0,
          linearDamp: 0.90,
          angularDamp: 0.92,
          deckCollider: shipDeckCollider,
          deckBaseMinY: -1.1 * scale - shipObj.position.y,
          deckBaseMaxY: 0.55 * scale - shipObj.position.y,
          extraColliders: shipExtraColliders,
        });
      }
      return shipObj;
    });
  }

  const staticBoxBatches = [];
  function addBoxVisual(minX, maxX, minY, maxY, minZ, maxZ, material, { tileSize = 4, solid = true } = {}) {
    const w = maxX - minX;
    const h = maxY - minY;
    const d = maxZ - minZ;
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const geom = createWorldBoxGeometry(w, h, d, tileSize);
    const castSh = h >= 1.1 && maxY > 0.55;
    const mesh = new THREE.Mesh(geom, material);
    mesh.position.set(cx, cy, cz);
    mesh.receiveShadow = true;
    mesh.castShadow = castSh;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    const isGlobalTerrain = w >= 44 || d >= 44;
    if (isGlobalTerrain) {
      mapGroup.add(mesh);
    } else {
      const secObj = getTargetChunk(cx, cz);
      secObj.group.add(mesh);
      staticBoxBatches.push({ secObj, geom, material, castSh, cx, cy, cz, mesh });
    }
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

  // Authentic Feudal Japanese Kawara Hipped Roof builder (replaces rainbow circus-tent Roof.glb canopies!)
  function addJapaneseKawaraRoof(cx, baseY, cz, width, depth, { tiers = 1, openUpperGallery = false, matRoof, matTimber, matTrim, matGold } = {}) {
    const rMat = matRoof || matPalaceRoofTile;
    const tMat = matTimber || matDarkWood;
    const cMat = matTrim || matCrimsonWood;
    const gMat = matGold || matBronzeGold;

    const addRoofTier = (ty, w, d, roofH, addRidge = true, addFinial = false) => {
      // Dark cedar fascia eaves skirt
      addBoxVisual(cx - w * 0.5, cx + w * 0.5, ty, ty + 0.24, cz - d * 0.5, cz + d * 0.5, tMat, { tileSize: 2.2, solid: true });
      // Flared pyramidal 4-sided Kawara tiled hipped roof
      const topR = addRidge ? 0.24 : 0.46;
      const botR = Math.SQRT1_2;
      const pyrGeom = new THREE.CylinderGeometry(topR, botR, roofH, 4, 1);
      pyrGeom.rotateY(Math.PI * 0.25);
      const roofMesh = new THREE.Mesh(pyrGeom, rMat);
      roofMesh.scale.set(w * 1.04, 1, d * 1.04);
      roofMesh.position.set(cx, ty + 0.24 + roofH * 0.5, cz);
      roofMesh.castShadow = true;
      roofMesh.receiveShadow = true;
      roofMesh.matrixAutoUpdate = false;
      roofMesh.updateMatrix();
      const roofOwner = getTargetChunk(cx, cz).group;
      roofOwner.add(roofMesh);

      // Stepped solid colliders along roof slopes so ninjas can parkour onto every rooftop!
      addColliderBox(cx, ty + 0.24, cz, w * 0.88, roofH * 0.52, d * 0.88);
      addColliderBox(cx, ty + 0.24 + roofH * 0.52, cz, w * 0.48, roofH * 0.48, d * 0.48);

      if (addRidge) {
        const alongZ = d >= w;
        const rw = alongZ ? 0.34 : w * 0.58;
        const rd = alongZ ? d * 0.58 : 0.34;
        const ry = ty + 0.24 + roofH;
        const ridge = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.28, rd), cMat);
        ridge.position.set(cx, ry + 0.08, cz);
        ridge.castShadow = true;
        ridge.matrixAutoUpdate = false;
        ridge.updateMatrix();
        roofOwner.add(ridge);

        // Ornamental gilded end caps (oni-gawara)
        const capGeom = new THREE.BoxGeometry(0.42, 0.42, 0.42);
        for (const s of [-1, 1]) {
          const cap = new THREE.Mesh(capGeom, gMat);
          cap.position.set(cx + (alongZ ? 0 : s * rw * 0.5), ry + 0.16, cz + (alongZ ? s * rd * 0.5 : 0));
          cap.matrixAutoUpdate = false;
          cap.updateMatrix();
          roofOwner.add(cap);
        }
      }
      if (addFinial) {
        const fy = ty + 0.24 + roofH;
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.22, 1.55, 8), gMat);
        spire.position.set(cx, fy + 0.78, cz);
        spire.matrixAutoUpdate = false;
        spire.updateMatrix();
        roofOwner.add(spire);
      }
    };

    if (tiers <= 1) {
      addRoofTier(baseY, width, depth, Math.max(1.8, Math.min(width, depth) * 0.26), true, false);
    } else {
      const lowerH = Math.max(1.7, Math.min(width, depth) * 0.18);
      addRoofTier(baseY, width, depth, lowerH, false, false);
      const galW = width * 0.54;
      const galD = depth * 0.54;
      const galBaseY = baseY + 0.24 + lowerH * 0.72;
      const galH = openUpperGallery ? 2.5 : 2.15;
      if (openUpperGallery) {
        // Open crimson colonnade gallery + central wooden core instead of a plain red block
        addBoxVisual(cx - galW * 0.34, cx + galW * 0.34, galBaseY, galBaseY + galH, cz - galD * 0.34, cz + galD * 0.34, tMat, { tileSize: 2.0, solid: true });
        for (const sx of [-0.46, 0.46]) {
          for (const sz of [-0.46, 0.46]) {
            addBoxVisual(cx + sx * galW - 0.18, cx + sx * galW + 0.18, galBaseY, galBaseY + galH, cz + sz * galD - 0.18, cz + sz * galD + 0.18, cMat, { tileSize: 1.5, solid: true });
          }
        }
      } else {
        addBoxVisual(cx - galW * 0.46, cx + galW * 0.46, galBaseY, galBaseY + galH, cz - galD * 0.46, cz + galD * 0.46, cMat, { tileSize: 2.2, solid: true });
      }
      addRoofTier(galBaseY + galH, galW * 1.18, galD * 1.18, Math.max(1.8, Math.min(galW, galD) * 0.30), true, true);
    }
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

  // Exact Trimesh & Cylinder collider builders imported from ./meshCollider.js
  // (plus voxel fallback removed so curved rocks, sloped roofs, and round tree trunks never have blocky invisible walls)

  // Carved deep sunken water basins (-1.40m to -1.75m deep) + surrounding land ground (-112..212 X, -136..70 Z)
  function buildTerrainWithWaterBasins(minX, maxX, minZ, maxZ, basins) {
    const zSet = new Set([minZ, maxZ]);
    for (const b of basins) {
      zSet.add(Math.max(minZ, b.minZ));
      zSet.add(Math.min(maxZ, b.maxZ));
    }
    const zCuts = Array.from(zSet).sort((a, b) => a - b);
    for (let zi = 0; zi < zCuts.length - 1; zi++) {
      const z0 = zCuts[zi];
      const z1 = zCuts[zi + 1];
      if (z1 - z0 < 0.01) continue;
      const zMid = (z0 + z1) * 0.5;
      const bandBasins = basins
        .filter((b) => zMid > b.minZ && zMid < b.maxZ)
        .sort((a, b) => a.minX - b.minX);
      let curX = minX;
      for (const b of bandBasins) {
        const bx0 = Math.max(curX, b.minX);
        const bx1 = Math.min(maxX, b.maxX);
        if (bx0 > curX + 0.01) {
          addBoxVisual(curX, bx0, -2.0, 0, z0, z1, matGround, { tileSize: 3.4 });
        }
        curX = Math.max(curX, bx1);
      }
      if (curX < maxX - 0.01) {
        addBoxVisual(curX, maxX, -2.0, 0, z0, z1, matGround, { tileSize: 3.4 });
      }
    }
    for (const b of basins) {
      addBoxVisual(b.minX, b.maxX, -2.4, b.floorY, b.minZ, b.maxZ, matStoneBlock, { tileSize: 3.0 });
    }
  }

  const waterBasins = [
    { minX: 16.0, maxX: 26.0, minZ: 2.5, maxZ: 10.5, floorY: -1.45 },     // Lotus Pond
    { minX: 34.8, maxX: 47.4, minZ: -17.0, maxZ: 26.0, floorY: -1.55 },   // East Mountain River
    { minX: 67.5, maxX: 126.0, minZ: -16.0, maxZ: 62.0, floorY: -1.75 },  // East Harbor Bay & South Moat Strait
    { minX: 106.0, maxX: 126.0, minZ: -74.0, maxZ: -16.0, floorY: -1.75 }, // North Palace Moat Strait
    { minX: -101.0, maxX: -79.0, minZ: -27.0, maxZ: -5.0, floorY: -1.50 }, // West Onsen Hot Spring
    { minX: -107.0, maxX: -69.0, minZ: 32.0, maxZ: 43.0, floorY: -1.45 },  // West Canyon Stream
    { minX: -53.0, maxX: -19.0, minZ: -124.0, maxZ: -94.0, floorY: -1.65 }, // North Jade Ravine
    { minX: 140.0, maxX: 152.0, minZ: -12.0, maxZ: -2.0, floorY: -1.40 },  // Imperial Palace Koi Pond
    { minX: 12.0, maxX: 54.0, minZ: 74.0, maxZ: 112.0, floorY: -1.65 },    // Southern Jade Market Lagoon
    { minX: 84.0, maxX: 174.0, minZ: 66.0, maxZ: 118.0, floorY: -1.75 },   // South-East Naval Cove Bay
  ];
  buildTerrainWithWaterBasins(-176, 268, -166, 134, waterBasins);
  addBoxVisual(-176.6, 268.6, -2.6, -2.0, -166.6, 134.6, matRim, { tileSize: 8, solid: false });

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
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('/draco/');
  loader.setDRACOLoader(dracoLoader);
  const modelCache = new Map();
  const modelPriority = new Map();
  const modelMetaCache = new WeakMap();
  const boulderMetaCache = new Map();
  const fetchQueue = [];
  const deferredQueue = [];
  const mountQueue = [];
  let isGameplayStream = false;
  let activeFetches = 0;
  let totalScheduledAssets = 0;
  let mountedAssets = 0;
  let inFlightLoads = 0;
  let corePendingCount = 0;
  let prefetchCounter = 0;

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
    const maxF = isGameplayStream ? 1 : 3;
    while (activeFetches < maxF && fetchQueue.length > 0) {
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
        tex.__gpuReady = true;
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
    let hasSkin = false;
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((child) => {
      if (child.isSkinnedMesh) hasSkin = true;
      if (!child.isMesh) return;
      if (/outline|_collider|fluegel_door/i.test(child.name)) {
        child.visible = false;
        return;
      }
      child.receiveShadow = true;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (/outline|_collider|fluegel_door/i.test(mat.name)) {
          child.visible = false;
          continue;
        }
        // ToxSam Blender GLBs default non-metal wood/stone/foliage to metallicFactor=0.5
        const isTrueMetal = /bell|metal|gold|brass|iron|steel|copper|bronze|blade|visor/i.test(mat.name || '');
        if (!isTrueMetal && mat.metalness > 0.08) {
          mat.metalness = 0.04;
          mat.roughness = Math.max(mat.roughness ?? 0.72, 0.65);
        }
        // Clamp extreme PolyHaven/metalrough IOR (e.g. 1000) so wood/cloth never turns mirror-white
        if (typeof mat.ior === 'number' && mat.ior > 1.6) {
          mat.ior = 1.45;
        }
        if (typeof mat.specularIntensity === 'number' && mat.specularIntensity > 0.6) {
          mat.specularIntensity = 0.25;
        }
        for (const tKey of [
          'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap',
          'alphaMap', 'bumpMap', 'specularIntensityMap', 'specularColorMap',
          'clearcoatMap', 'clearcoatRoughnessMap',
        ]) {
          const t = mat[tKey];
          if (t && t.isTexture && !seenTex.has(t)) {
            seenTex.add(t);
            textures.push(t);
          }
        }
        if (mat.map) {
          mat.map.anisotropy = Math.min(4, maxAnisotropy);
        }
        if (/leaf|leaves|foliage|branch/i.test(mat.name || '') || /leaf/i.test(child.name || '')) {
          mat.metalness = 0.0;
          mat.roughness = Math.max(mat.roughness ?? 0.78, 0.72);
          mat.alphaTest = Math.max(mat.alphaTest || 0, 0.42);
          mat.transparent = false;
          mat.side = THREE.DoubleSide;
        }
        mat.envMapIntensity = isTrueMetal ? 0.9 : 0.45;
        mat.needsUpdate = true;
      }
    });
    const rawBox = computeExactVertexBox3(gltf.scene);
    const rawH = Math.max(0.001, rawBox.max.y - rawBox.min.y);
    const localTriVerts = !hasSkin ? extractLocalTrimeshTemplate(gltf.scene) : null;
    meta = { rawH, rawBox, localTriVerts, textures, hasSkin, animations: gltf.animations || [] };
    modelMetaCache.set(gltf.scene, meta);
    return meta;
  }

  function getBoulderMeta(rockNodeName, srcNode) {
    let meta = boulderMetaCache.get(rockNodeName);
    if (meta) return meta;
    srcNode.updateMatrixWorld(true);
    const rawBox = computeExactVertexBox3(srcNode);
    const rawH = Math.max(0.001, rawBox.max.y - rawBox.min.y);
    const localTriVerts = extractLocalTrimeshTemplate(srcNode);
    meta = { rawH, rawBox, localTriVerts };
    boulderMetaCache.set(rockNodeName, meta);
    return meta;
  }

  function computeTransformedBounds(localTriVerts, fallbackObj, scale, rotY, minYFallbackBox) {
    if (!localTriVerts || localTriVerts.length < 9) {
      const box = computeExactVertexBox3(fallbackObj);
      return {
        minX: box.min.x, maxX: box.max.x,
        minY: box.min.y, maxY: box.max.y,
        minZ: box.min.z, maxZ: box.max.z,
      };
    }
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < localTriVerts.length; i += 3) {
      const lx = localTriVerts[i], ly = localTriVerts[i + 1], lz = localTriVerts[i + 2];
      const wx = (lx * cosY + lz * sinY) * scale;
      const wy = ly * scale;
      const wz = (-lx * sinY + lz * cosY) * scale;
      if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
      if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
    }
    if (!Number.isFinite(minX) && minYFallbackBox) {
      return {
        minX: minYFallbackBox.min.x * scale, maxX: minYFallbackBox.max.x * scale,
        minY: minYFallbackBox.min.y * scale, maxY: minYFallbackBox.max.y * scale,
        minZ: minYFallbackBox.min.z * scale, maxZ: minYFallbackBox.max.z * scale,
      };
    }
    return { minX, maxX, minY, maxY, minZ, maxZ };
  }

  function finalizeMountJob(job, isGameplay = false) {
    const { kind, url, gltf, rockNodeName, x, y, z, rotY, scale, targetHeight, collide, colliderScale, isCore, resolve } = job;
    try {
      const meta = sanitizeGltfOnce(gltf);
      let obj;
      let instRawH = meta.rawH;
      let localTris = meta.localTriVerts;
      let rawBoxRef = meta.rawBox;

      if (kind === 'boulder') {
        const srcNode = gltf.scene.getObjectByName(rockNodeName) || gltf.scene.children[0];
        if (!srcNode) {
          resolve(null);
          return;
        }
        const bMeta = getBoulderMeta(rockNodeName, srcNode);
        instRawH = bMeta.rawH;
        localTris = bMeta.localTriVerts;
        rawBoxRef = bMeta.rawBox;
        obj = srcNode.clone(true);
      } else {
        obj = meta.hasSkin ? cloneSkinned(gltf.scene) : gltf.scene.clone(true);
        obj.userData.animations = meta.animations;
      }

      const s = targetHeight ? targetHeight / Math.max(0.05, instRawH) : scale;
      obj.scale.setScalar(s);
      obj.rotation.y = rotY;
      obj.position.set(0, 0, 0);

      const rotBounds = !meta.hasSkin
        ? computeTransformedBounds(localTris, obj, s, rotY, rawBoxRef)
        : null;
      let worldBox;
      if (rotBounds) {
        worldBox = rotBounds;
      } else {
        obj.updateMatrixWorld(true);
        const exact = computeExactVertexBox3(obj);
        worldBox = {
          minX: exact.min.x, maxX: exact.max.x,
          minY: exact.min.y, maxY: exact.max.y,
          minZ: exact.min.z, maxZ: exact.max.z,
        };
      }
      const cx = (worldBox.minX + worldBox.maxX) * 0.5;
      const cz = (worldBox.minZ + worldBox.maxZ) * 0.5;
      const isTreeMode = kind !== 'boulder' && (collide === 'trunk' || collide === 'tree' || /tree|maple|oak/i.test(url));
      const groundSink = isTreeMode ? 0.08 : 0.0;
      const offX = x - cx;
      const dy = y - worldBox.minY - groundSink;
      const offZ = z - cz;
      obj.position.set(offX, dy, offZ);
      obj.updateMatrixWorld(true);

      const heightSpan = worldBox.maxY - worldBox.minY;
      const isFoliage = kind !== 'boulder' && /Bush|Flower|fern|Lantern_01|diya|bucket|stool|pot|vase|basket|carpet|cushion/i.test(url);
      const allowCast = kind === 'boulder' ? heightSpan >= 2.2 : (heightSpan >= 2.15 && !isFoliage);
      const isSmallDetail = heightSpan < 1.9 && !/Bridge|Door|Wall|Floor|Ramp|Plank|Pier/i.test(url);
      const targetSector = getTargetChunk(x, z);
      const mountParent = targetSector ? (isSmallDetail ? targetSector.detailGroup : targetSector.group) : mapGroup;

      const finalBox = new THREE.Box3(
        new THREE.Vector3(worldBox.minX + offX, worldBox.minY + dy, worldBox.minZ + offZ),
        new THREE.Vector3(worldBox.maxX + offX, worldBox.maxY + dy, worldBox.maxZ + offZ)
      );

      obj.traverse((ch) => {
        if (ch.isMesh) {
          ch.castShadow = allowCast;
          ch.receiveShadow = true;
        }
        if (!meta.hasSkin && !ch.isBone) {
          ch.matrixAutoUpdate = false;
          ch.updateMatrix();
        }
      });

      const compileKey = kind === 'boulder' ? `${url}#${rockNodeName}` : url;
      const needsAsyncCompile = isGameplay && !compiledSceneUrls.has(compileKey) && renderer?.compileAsync && camera;
      if (needsAsyncCompile) {
        obj.visible = false;
      } else {
        compiledSceneUrls.add(compileKey);
      }
      mountParent.add(obj);

      if (needsAsyncCompile) {
        renderer
          .compileAsync(obj, camera, scene)
          .then(() => {
            compiledSceneUrls.add(compileKey);
            obj.visible = true;
          })
          .catch(() => {
            obj.visible = true;
          });
      }

      const spanMax = Math.max(
        finalBox.max.x - finalBox.min.x,
        finalBox.max.y - finalBox.min.y,
        finalBox.max.z - finalBox.min.z
      );
      if (collide === 'trunk' || collide === 'tree') {
        pushCollider(createTreeTrunkCylinderCollider(obj, finalBox));
      } else if (
        collide === 'voxel' ||
        collide === 'trimesh' ||
        (collide === 'box' &&
          (kind === 'boulder' ||
            spanMax >= 2.6 ||
            /house|villa|cottage|shelter|temple|pagoda|castle|shrine|sanctum|tower|chapel|ruin|mossy_rock|peak_mountain|dragon|statue|pillar|door|gate|carriage|cart|cannon|bell|ship|fountain|ladder|boulder|torii|deer|turtle/i.test(
              url
            )))
      ) {
        const tm = localTris
          ? createTrimeshFromTemplate(localTris, s, rotY, offX, dy, offZ, 1.8)
          : createTrimeshCollider(obj, 1.8);
        if (tm) {
          pushCollider(tm);
        } else {
          registerWorldBoxCollider(finalBox, 'box', colliderScale);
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
    if (isGameplay && budgetMs <= 0.6) return false;
    const t0 = performance.now();
    if (mountQueue.length > 1) {
      mountQueue.sort((a, b) => a.prioDistSq - b.prioDistSq);
    }
    let mountedThisFrame = 0;
    const maxItems = isGameplay ? 1 : 999;
    while (mountQueue.length > 0 && mountedThisFrame < maxItems) {
      const next = mountQueue[0];
      let meta = modelMetaCache.get(next.gltf.scene);
      if (!meta) {
        meta = sanitizeGltfOnce(next.gltf);
        queueTexturesFromMeta(meta);
        if (isGameplay) break; // Spread sanitize vs mount across frames so zero single-frame spikes occur
      }
      if (isGameplay && meta.textures.some((t) => t && !t.__gpuReady) && mountedThisFrame === 0) break;
      mountQueue.shift();
      finalizeMountJob(next, isGameplay);
      mountedThisFrame++;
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
        mountQueue.push({ kind: 'gltf', url, gltf, x, y, z, rotY, scale, targetHeight, collide, colliderScale, prioDistSq, isCore, resolve });
      })
      .catch((err) => {
        inFlightLoads = Math.max(0, inFlightLoads - 1);
        mountedAssets++;
        if (isCore) corePendingCount = Math.max(0, corePendingCount - 1);
        console.warn('Failed loading map asset:', url, err);
        resolve(null);
      });
  }

  function enqueueBoulderLoad(rockNodeName, opts, resolve) {
    const { x = 0, y = 0, z = 0, rotY = 0, scale = 1, targetHeight = 2.0, collide = 'trimesh', colliderScale = 0.86 } = opts;
    const url = rockNodeName.startsWith('rock_moss_set_02')
      ? '/models/rock_moss_set_02/rock_moss_set_02.gltf'
      : '/models/rock_moss_set_01/rock_moss_set_01.gltf';
    inFlightLoads++;
    totalScheduledAssets++;
    const prioDistSq = x * x + (z - 12) * (z - 12);
    const isCore = prioDistSq <= 52 * 52;
    if (isCore) corePendingCount++;
    loadModelCached(url, prioDistSq)
      .then((gltf) => {
        inFlightLoads = Math.max(0, inFlightLoads - 1);
        mountQueue.push({ kind: 'boulder', url, gltf, rockNodeName, x, y, z, rotY, scale, targetHeight, collide, colliderScale, prioDistSq, isCore, resolve });
      })
      .catch((err) => {
        inFlightLoads = Math.max(0, inFlightLoads - 1);
        mountedAssets++;
        if (isCore) corePendingCount = Math.max(0, corePendingCount - 1);
        console.warn('Failed loading moss boulder:', rockNodeName, err);
        resolve(null);
      });
  }

  function placeGltfAsset(url, opts = {}) {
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

  function placeMossBoulder(rockNodeName, opts = {}) {
    const { x = 0, z = 0 } = opts;
    const chunk = getTargetChunk(x, z);
    return new Promise((resolve) => {
      if (chunk.loaded) {
        enqueueBoulderLoad(rockNodeName, opts, resolve);
      } else {
        chunk.deferred.push({ kind: 'boulder', rockNodeName, opts, resolve });
      }
    });
  }

  function dispatchItem(item) {
    if (item.kind === 'gltf') {
      enqueueGltfLoad(item.url, item.opts, item.resolve);
    } else if (item.kind === 'boulder') {
      enqueueBoulderLoad(item.rockNodeName, item.opts, item.resolve);
    }
  }

  function activateChunk(chunk, immediate = false) {
    if (chunk.loaded) return;
    chunk.loaded = true;
    const list = chunk.deferred;
    chunk.deferred = [];
    if (immediate) {
      for (let i = 0; i < list.length; i++) dispatchItem(list[i]);
      return;
    }
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const ox = it.opts?.x || 0;
      const oz = it.opts?.z || 0;
      it._dSq = (ox - chunk.x) * (ox - chunk.x) + (oz - chunk.z) * (oz - chunk.z);
      deferredQueue.push(it);
    }
  }

  function pumpDeferredQueue(focusX, focusZ, isGameplay, isMoving = false) {
    if (deferredQueue.length > 0) {
      const cap = isGameplay ? 2 : 32;
      if (deferredQueue.length > 1) {
        for (let i = 0; i < deferredQueue.length; i++) {
          const it = deferredQueue[i];
          const ox = it.opts?.x || 0;
          const oz = it.opts?.z || 0;
          it._dSq = (ox - focusX) * (ox - focusX) + (oz - focusZ) * (oz - focusZ);
        }
        deferredQueue.sort((a, b) => a._dSq - b._dSq);
      }
      while (deferredQueue.length > 0 && inFlightLoads + mountQueue.length < cap) {
        dispatchItem(deferredQueue.shift());
      }
      return;
    }
    // Calm background pre-warming ONLY when standing still and pipeline is idle so sprinting stays silky-smooth
    if (isGameplay && !isMoving && corePendingCount === 0 && inFlightLoads === 0 && mountQueue.length === 0 && texUploadQueue.length === 0) {
      prefetchCounter = (prefetchCounter + 1) % 6;
      if (prefetchCounter !== 0) return;
      let bestChunk = null;
      let bestD = Infinity;
      for (let i = 0; i < sectors.length; i++) {
        const s = sectors[i];
        if (!s.loaded && s.deferred.length > 0) {
          const d = (focusX - s.x) * (focusX - s.x) + (focusZ - s.z) * (focusZ - s.z);
          if (d < bestD) {
            bestD = d;
            bestChunk = s;
          }
        }
      }
      if (bestChunk) {
        dispatchItem(bestChunk.deferred.shift());
        if (bestChunk.deferred.length === 0) bestChunk.loaded = true;
      }
    }
  }

  // Helper: place hollow archways with detailed Torii gate (exact trimesh keeps pillars solid & archway clear)
  function placeArchGate(x, z, rotY = 0, scale = 1) {
    placeGltfAsset('/models/world/torii_gate_grand.glb', { x, y: 0, z, rotY, targetHeight: 5.0 * scale, collide: 'trimesh' });
  }

  // True 360-degree closed cliff outcrop builder with exact trimesh collision on every rock contour
  function placeFullCliffOutcrop(x, z, rotY = 0, targetHeight = 5.8) {
    placeGltfAsset('/models/south/mossy_rock_wall.glb', {
      x,
      y: -0.45,
      z,
      rotY,
      targetHeight,
      collide: 'trimesh',
    });
    const r = Math.max(1.8, targetHeight * 0.36);
    placeMossBoulder('rock_moss_set_01_rock02', {
      x: x + Math.cos(rotY) * r,
      y: -0.28,
      z: z - Math.sin(rotY) * r,
      rotY: rotY + 0.8,
      targetHeight: targetHeight * 0.44,
      collide: 'voxel',
    });
    placeMossBoulder('rock_moss_set_02_rock09', {
      x: x - Math.cos(rotY) * r,
      y: -0.28,
      z: z + Math.sin(rotY) * r,
      rotY: rotY - 0.9,
      targetHeight: targetHeight * 0.40,
      collide: 'voxel',
    });
  }

  // Authentic Feudal Japanese Stone Tōmyōdai Watchtower Lighthouse (replaces cartoon ferry-era lighthouse)
  function addFeudalLighthouse(cx, baseY, cz) {
    addBoxVisual(cx - 2.6, cx + 2.6, baseY, baseY + 1.4, cz - 2.6, cz + 2.6, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(cx - 1.9, cx + 1.9, baseY + 1.4, baseY + 5.2, cz - 1.9, cz + 1.9, matStoneBlock, { tileSize: 2.2, solid: true });
    addBoxVisual(cx - 1.45, cx + 1.45, baseY + 5.2, baseY + 8.6, cz - 1.45, cz + 1.45, matStoneBlock, { tileSize: 2.0, solid: true });
    // Overhanging timber lookout deck & balustrade posts
    addBoxVisual(cx - 2.1, cx + 2.1, baseY + 8.6, baseY + 8.95, cz - 2.1, cz + 2.1, matDarkWood, { tileSize: 1.8, solid: true });
    for (const [px, pz] of [[cx - 1.6, cz - 1.6], [cx + 1.6, cz - 1.6], [cx - 1.6, cz + 1.6], [cx + 1.6, cz + 1.6]]) {
      addBoxVisual(px - 0.16, px + 0.16, baseY + 8.95, baseY + 10.6, pz - 0.16, pz + 0.16, matCrimsonWood, { tileSize: 1.4, solid: true });
    }
    const beaconGlow = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.55, 0),
      new THREE.MeshBasicMaterial({ color: 0xffb347 })
    );
    beaconGlow.position.set(cx, baseY + 9.75, cz);
    beaconGlow.matrixAutoUpdate = false;
    beaconGlow.updateMatrix();
    mapGroup.add(beaconGlow);
    registerLightAnchor(cx, baseY + 9.9, cz, 0xffae42, 5.6, 22, 1.4);
    addJapaneseKawaraRoof(cx, baseY + 10.6, cz, 4.8, 4.8, { tiers: 1 });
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

  // South entry trail props (detailed feudal wooden carriage + SignPost on stone plinth)
  placeGltfAsset('/models/world/feudal_carriage.glb', { x: -6.5, y: 0, z: 25.0, rotY: 0.48, targetHeight: 1.95, collide: 'box', colliderScale: 0.84 });
  addBoxVisual(4.05, 4.95, 0, 0.18, 24.05, 24.95, matStoneBlock, { tileSize: 1.6, solid: true });
  placeGltfAsset('/models/world/SignPost.glb', { x: 4.5, y: 0.18, z: 24.5, rotY: -0.45, targetHeight: 2.35, collide: 'box', colliderScale: 0.45 });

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

  // Serene Lotus Pond (x = +16..+26, z = +2.5..+10.5) framed with stone & deep-anchored stepping stones
  createWaterPlane(10.0, 8.2, 21.0, 0.04, 6.5);
  addFloatingRaft(17.8, 4.2, 1.8, 2.5, 0.18, true); // Rideable floating pond ferry raft!
  spawnFloatingDuck(23.5, 4.4, -0.7, 0.4, false);
  spawnFloatingDuck(24.4, 5.2, -1.3, 1.8, true);
  spawnFloatingDuck(19.6, 8.0, 0.9, 2.7, true);
  placeGltfAsset('/models/palace/turtle.glb', { x: 25.0, y: 0.02, z: 8.6, rotY: -0.8, targetHeight: 0.28, collide: 'none' });
  spawnSwimmingFish('/models/palace/guppy_fish.glb', { cx: 20.5, cz: 4.5, radiusX: 2.2, radiusZ: 1.4, depth: -0.55, speed: 0.75, phase: 0.2, targetHeight: 0.26 });
  spawnSwimmingFish('/models/palace/guppy_fish.glb', { cx: 22.8, cz: 7.8, radiusX: 1.8, radiusZ: 1.3, depth: -0.72, speed: 0.92, phase: 2.4, targetHeight: 0.24 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 21.2, cz: 4.9, radiusX: 2.4, radiusZ: 1.5, depth: -0.46, speed: 0.56, phase: 0.8, targetHeight: 0.36 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 19.4, cz: 7.6, radiusX: 2.1, radiusZ: 1.3, depth: -0.54, speed: 0.62, phase: 2.6, targetHeight: 0.34 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 23.2, cz: 5.8, radiusX: 1.7, radiusZ: 1.4, depth: -0.62, speed: 0.52, phase: 4.3, targetHeight: 0.38 });
  spawnBird({ mode: 'perch', x: 18.0, y: 0.14, z: 10.7, rotY: -2.4, targetHeight: 0.34, hop: true });
  spawnBird({ mode: 'perch', x: 23.8, y: 0.14, z: 2.3, rotY: 0.6, targetHeight: 0.34, hop: false });
  spawnBird({ mode: 'fly', cx: 21.0, cy: 6.2, cz: 6.5, radiusX: 7.8, radiusZ: 5.5, speed: 0.62, phase: 0.3, targetHeight: 0.44 });
  spawnBird({ mode: 'fly', cx: 21.0, cy: 7.0, cz: 6.5, radiusX: 6.4, radiusZ: 4.8, speed: 0.58, phase: 3.4, targetHeight: 0.42 });
  spawnBird({ mode: 'fly', cx: 0.0, cy: 9.8, cz: -8.0, radiusX: 11.0, radiusZ: 8.5, speed: 0.46, phase: 1.1, targetHeight: 0.46 });
  spawnBird({ mode: 'fly', cx: 0.0, cy: 10.6, cz: -8.0, radiusX: 9.5, radiusZ: 7.5, speed: 0.52, phase: 4.1, targetHeight: 0.44 });
  spawnBird({ mode: 'fly', cx: 45.0, cy: 8.8, cz: -2.0, radiusX: 9.0, radiusZ: 7.0, speed: 0.54, phase: 0.7, targetHeight: 0.44 });
  spawnBird({ mode: 'fly', cx: 92.0, cy: 10.5, cz: 22.0, radiusX: 12.0, radiusZ: 9.0, speed: 0.48, phase: 2.2, targetHeight: 0.46 });
  addBoxVisual(15.6, 26.4, 0, 0.14, 2.1, 2.5, matStoneBlock, { tileSize: 2, solid: false });
  addBoxVisual(15.6, 26.4, 0, 0.14, 10.5, 10.9, matStoneBlock, { tileSize: 2, solid: false });

  // Stepping stones + underwater stone pedestals along southern pond bank
  for (const [sx, sz, url, sc] of [
    [16.8, 9.2, '/models/world/Stone01.glb', 0.55],
    [19.2, 9.4, '/models/world/Stone02.glb', 0.65],
    [21.6, 9.3, '/models/world/Stone01.glb', 0.58],
    [24.0, 9.1, '/models/world/Stone02.glb', 0.62],
  ]) {
    addBoxVisual(sx - 0.55, sx + 0.55, -1.55, -0.02, sz - 0.55, sz + 0.55, matStoneBlock, { tileSize: 1.6, solid: true });
    placeGltfAsset(url, { x: sx, y: 0, z: sz, rotY: sx * 0.4, scale: sc, collide: 'box', colliderScale: 0.88 });
  }

  // Crimson Arched Garden Bridge spanning across Lotus Pond (x = 15.2..26.8, z = 6.5) + submerged stone piers
  addBoxVisual(19.0, 19.65, -1.55, 0.90, 5.35, 7.65, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(22.35, 23.0, -1.55, 0.90, 5.35, 7.65, matStoneBlock, { tileSize: 1.8, solid: true });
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

  // Northeast Samurai Outpost Townhouse & Porch (x=25.5, z=-16.0)
  placeGltfAsset('/models/palace/house_traditional.glb', { x: 25.5, y: 0, z: -16.0, rotY: -Math.PI * 0.28, targetHeight: 5.8, collide: 'box', colliderScale: 0.78 });
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: 21.5, y: 0, z: -12.8, rotY: 0.2, targetHeight: 0.42, collide: 'box', colliderScale: 0.94 });

  // Southeast Merchant Carriage & Signpost near Pond/Bridge approach
  placeGltfAsset('/models/world/feudal_carriage.glb', { x: 18.8, y: 0, z: 14.8, rotY: -0.65, targetHeight: 1.95, collide: 'box', colliderScale: 0.84 });
  addBoxVisual(13.95, 14.85, 0, 0.18, 8.35, 9.25, matStoneBlock, { tileSize: 1.6, solid: true });
  placeGltfAsset('/models/world/SignPost.glb', { x: 14.4, y: 0.18, z: 8.8, rotY: -0.8, targetHeight: 2.35, collide: 'box', colliderScale: 0.45 });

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

  for (const [url, bx, bz, ry, h, col] of [
    ['/models/pachira_aquatica_01/pachira_aquatica_01_1k.gltf', -8.5, 15.5, 0.3, 1.45, 'box'],
    ['/models/pachira_aquatica_01/pachira_aquatica_01_1k.gltf', 8.5, 15.5, 1.2, 1.45, 'box'],
    ['/models/fern_02/fern_02.gltf', -10.2, -3.8, 0.8, 1.15, 'none'],
    ['/models/fern_02/fern_02.gltf', 10.2, -3.8, 2.2, 1.15, 'none'],
    ['/models/pachira_aquatica_01/pachira_aquatica_01_1k.gltf', -20.5, 6.0, 1.7, 1.55, 'box'],
    ['/models/fern_02/fern_02.gltf', 20.5, 12.2, 0.4, 1.1, 'none'],
    ['/models/fern_02/fern_02.gltf', -5.2, 16.5, 0.5, 0.95, 'none'],
    ['/models/fern_02/fern_02.gltf', 5.2, 16.5, 1.8, 0.95, 'none'],
    ['/models/fern_02/fern_02.gltf', 15.2, 3.5, 0.2, 0.92, 'none'],
    ['/models/fern_02/fern_02.gltf', 25.0, 3.2, 1.1, 0.92, 'none'],
    ['/models/moss_01/moss_01.gltf', -3.4, 28.4, 2.4, 0.32, 'none'],
    ['/models/moss_01/moss_01.gltf', 3.4, 28.4, 0.9, 0.32, 'none'],
  ]) {
    placeGltfAsset(url, {
      x: bx,
      y: 0,
      z: bz,
      rotY: ry,
      targetHeight: h,
      collide: col,
      colliderScale: 0.72,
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
  // Timber roof beam ring + authentic Feudal Kawara Hipped Roof + flanking entrance banners
  addBoxVisual(12.0, 19.0, 3.05, 3.26, 41.1, 48.9, matDarkWood, { tileSize: 2.5, solid: true });
  addJapaneseKawaraRoof(15.5, 3.26, 45.0, 9.2, 10.2, { tiers: 1 });
  placeGltfAsset('/models/world/Banner.glb', { x: 11.7, y: 0.40, z: 41.6, rotY: Math.PI * 0.5, targetHeight: 2.65, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: 11.7, y: 0.40, z: 48.4, rotY: Math.PI * 0.5, targetHeight: 2.65, collide: 'box', colliderScale: 0.35 });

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
  placeGltfAsset('/models/world/feudal_carriage.glb', { x: -7.5, y: 0, z: 50.8, rotY: 2.35, targetHeight: 1.95, collide: 'box', colliderScale: 0.84 });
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
  createWaterPlane(12.6, 43.0, 41.1, 0.04, 4.5);
  addFloatingRaft(41.0, 12.2, 1.4, 1.4, 0.5, true);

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

  // River Ford Stepping Stones across South Stream (z = 21.6, perched on underwater stone pedestals!)
  for (const [sx, sz, url, sc] of [
    [35.6, 21.6, '/models/world/Stone04.glb', 0.85],
    [38.3, 22.0, '/models/world/Stone01.glb', 0.72],
    [41.0, 21.5, '/models/world/Stone02.glb', 0.78],
    [43.8, 22.0, '/models/world/Stone01.glb', 0.72],
    [46.3, 21.5, '/models/world/Stone04.glb', 0.84],
  ]) {
    addBoxVisual(sx - 0.65, sx + 0.65, -1.65, -0.02, sz - 0.65, sz + 0.65, matStoneBlock, { tileSize: 1.6, solid: true });
    placeGltfAsset(url, { x: sx, y: -0.06, z: sz, rotY: sx * 0.6, scale: sc, collide: 'box', colliderScale: 0.88 });
  }

  // East Timber River Pier & Supply Dock (x = 42.0..52.6, z = 15.2..20.6)
  addBoxVisual(48.0, 52.6, 0, 0.44, 15.2, 20.6, matStoneBlock, { tileSize: 2.2, solid: true }); // Pier stone abutment
  addBoxVisual(42.0, 48.0, 0.30, 0.44, 15.8, 20.0, matDarkWood, { tileSize: 2.0, solid: true }); // Cantilevered timber pier deck
  for (const px of [42.4, 45.2]) {
    for (const pz of [16.1, 19.7]) {
      addBoxVisual(px - 0.14, px + 0.14, -1.60, 0.85, pz - 0.14, pz + 0.14, matDarkWood, { tileSize: 1.0, solid: true }); // Mooring pilings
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
  // Single cohesive diagonal veil anchored squarely from stone lip (x = 51.4, y = 5.15) into water channel (x = 46.8, y = 0.02), framed by rock shoulders
  const waterfallVeil = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 6.8), waterfallMat);
  waterfallVeil.position.set(49.25, 2.56, -9.2);
  waterfallVeil.rotation.y = -Math.PI * 0.5;
  waterfallVeil.rotation.x = 0.65;
  mapGroup.add(waterfallVeil);
  placeMossBoulder('rock_moss_set_02_rock08', { x: 51.6, y: 3.6, z: -12.6, rotY: 0.5, targetHeight: 2.2, collide: 'voxel' });
  placeMossBoulder('rock_moss_set_02_rock08', { x: 51.6, y: 3.6, z: -5.8, rotY: -0.9, targetHeight: 2.2, collide: 'voxel' });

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
      placeGltfAsset('/models/world/Column.glb', { x: px, y: 1.82, z: pz, targetHeight: 4.95, collide: 'box', colliderScale: 0.72 });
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
  placeGltfAsset('/models/chinese_chandelier/chinese_chandelier_1k.gltf', { x: -44.0, y: 5.45, z: -21.5, rotY: 0, targetHeight: 1.1 });
  registerLightAnchor(-44.0, 5.6, -22.2, 0xffb44c, 6.2, 20, 1.4);

  for (const sx of [-1, 1]) {
    placeGltfAsset('/models/world/Drum.glb', { x: -44.0 + sx * 3.8, y: 1.82, z: -24.5, scale: 1.0, collide: 'box', colliderScale: 0.9 });
    placeGltfAsset('/models/chinese_screen_panels/chinese_screen_panels_1k.gltf', { x: -44.0 + sx * 4.5, y: 1.82, z: -27.8, rotY: sx * -0.45, targetHeight: 2.1, collide: 'box', colliderScale: 0.9 });
    placeGltfAsset('/models/antique_ceramic_vase_01/antique_ceramic_vase_01_1k.gltf', { x: -44.0 + sx * 2.6, y: 1.82, z: -15.6, rotY: sx * 0.5, targetHeight: 0.72, collide: 'box', colliderScale: 0.85 });
    for (const cz of [-18.2, -20.6, -23.0]) {
      placeGltfAsset('/models/world/Cushion.glb', { x: -44.0 + sx * 2.2, y: 1.82, z: cz, scale: 1.45, collide: 'box', colliderScale: 0.85 });
    }
  }

  // Double-Tier Feudal Kawara Pagoda Temple Roofs (Walkable Roof Balcony @ y=7.02m with generous Dragon headroom)
  for (const cx of [-50.4, -37.6]) {
    for (const cz of [-14.8, -30.2]) {
      addBoxVisual(cx - 0.2, cx + 0.2, 1.82, 6.72, cz - 0.2, cz + 0.2, matDarkWood, { tileSize: 1.5, solid: true });
    }
  }
  addBoxVisual(-51.0, -37.0, 6.68, 7.02, -31.4, -13.6, matDarkWood, { tileSize: 2.6, solid: true });
  addJapaneseKawaraRoof(-44.0, 7.02, -22.5, 16.0, 18.2, { tiers: 2, openUpperGallery: true });
  placeGltfAsset('/models/world/Bell.glb', { x: -44.0, y: 7.3, z: -16.8, scale: 0.9, collide: 'box', colliderScale: 0.85 });

  // Stepped Parkour Stone Ledges climbing West flank of Temple onto Lower Roof Eaves (y = 1.82 -> 3.55 -> 5.25 -> 7.02)
  addBoxVisual(-55.2, -52.5, 0, 1.82, -21.0, -18.0, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-54.8, -51.6, 0, 3.55, -24.8, -21.8, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-54.6, -51.4, 0, 5.25, -28.4, -25.4, matStoneBlock, { tileSize: 2.0, solid: true });

  // Building Step 1: West Grand Pagoda Temple Compound Boundary Wall (Hei enclosure + Torii entry)
  addCompoundBoundaryWall(-56.6, -34.6, -32.8, -32.2, 'temple'); // North boundary wall
  addCompoundBoundaryWall(-35.2, -34.6, -32.2, -10.6, 'temple'); // East boundary wall
  addCompoundBoundaryWall(-56.6, -56.0, -32.2, -10.6, 'temple'); // West boundary wall (clears flank parkour steps)
  addCompoundBoundaryWall(-56.0, -46.8, -11.2, -10.6, 'temple'); // South-West front wing
  addCompoundBoundaryWall(-41.2, -35.2, -11.2, -10.6, 'temple'); // South-East front wing
  for (const [px, pz] of [[-56.3, -32.5], [-34.9, -32.5], [-56.3, -10.9], [-34.9, -10.9], [-46.8, -10.9], [-41.2, -10.9]]) {
    addBoxVisual(px - 0.42, px + 0.42, 0, 3.4, pz - 0.42, pz + 0.42, matStoneBlock, { tileSize: 1.8, solid: true });
  }
  placeArchGate(-44.0, -10.2, 0, 0.96); // Ceremonial South Temple Gate framing stairs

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

  // Dojo Roof Beams, Solid Ceiling & Climbable Walkable Japanese Kawara Tiled Roof
  addBoxVisual(-61.4, -44.6, 4.40, 4.72, 4.6, 21.4, matDarkWood, { tileSize: 2.6, solid: true });
  addBoxVisual(-60.8, -45.2, 4.05, 4.40, 9.2, 9.7, matDarkWood, { tileSize: 2.0, solid: false });
  addBoxVisual(-60.8, -45.2, 4.05, 4.40, 16.3, 16.8, matDarkWood, { tileSize: 2.0, solid: false });
  addJapaneseKawaraRoof(-53.0, 4.72, 13.0, 18.6, 18.4, { tiers: 1 });

  // Side Stone Climb Steps beside South Wall of Dojo -> Ninja Rooftop Access!
  addBoxVisual(-51.5, -48.8, 0, 1.8, 21.5, 24.0, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-55.2, -52.2, 0, 3.3, 21.5, 24.0, matStoneBlock, { tileSize: 2.0, solid: true });

  // Building Step 2: Shadow Shinobi Dojo Courtyard Stockade Boundary Walls (enclosing Dojo + South rooftop steps)
  addCompoundBoundaryWall(-63.4, -62.9, 2.4, 25.3, 'stockade');   // West rear enclosure
  addCompoundBoundaryWall(-62.9, -42.6, 2.4, 2.9, 'stockade');    // North courtyard fence
  addCompoundBoundaryWall(-62.9, -42.6, 24.8, 25.3, 'stockade');  // South courtyard fence (clears 21.5..24.0 steps)
  addCompoundBoundaryWall(-43.1, -42.6, 2.9, 8.8, 'stockade');    // East front North wing
  addCompoundBoundaryWall(-43.1, -42.6, 17.2, 24.8, 'stockade');  // East front South wing
  for (const [px, pz] of [[-63.15, 2.65], [-63.15, 25.05], [-42.85, 2.65], [-42.85, 25.05], [-42.85, 8.8], [-42.85, 17.2]]) {
    addBoxVisual(px - 0.36, px + 0.36, 0, 2.95, pz - 0.36, pz + 0.36, matStoneBlock, { tileSize: 1.6, solid: true });
  }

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
    const cr = radius * 0.72;
    pushCollider({
      type: 'cylinder',
      cx,
      cz,
      radius: cr,
      minX: cx - cr,
      maxX: cx + cr,
      minZ: cz - cr,
      maxZ: cz + cr,
      minY: 0,
      maxY: height,
    }); // Smooth round bamboo clump trunk collider!
  }

  for (const [bx, bz, cnt, h] of [
    [-34.0, -21.0, 5, 7.2], [-34.0, -27.5, 5, 6.8], [-58.0, -28.0, 6, 7.6], [-58.2, -14.5, 5, 7.0],
    [-44.0, -34.5, 6, 7.8], [-39.0, -34.0, 5, 7.0], [-49.5, -34.5, 5, 7.4],
    [-64.5, 2.0, 6, 7.5], [-65.0, 10.5, 6, 7.8], [-64.5, 18.5, 6, 7.2],
    [-58.5, 26.8, 5, 6.8], [-44.0, 26.5, 5, 6.5], [-34.0, 20.5, 5, 6.8], [-64.0, -10.0, 6, 7.4],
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

  // Full 360-degree Sculpted Defile Cliffs & Mountain Boulders framing the Fortress Approach (all solid!)
  placeFullCliffOutcrop(-16.5, -47.5, 0.42, 5.8);
  placeFullCliffOutcrop(16.5, -47.5, -0.42, 5.8);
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

  // Corner Fortress Watch Towers (x = -19.5 & +19.5, z = -55.0, y = 6.2m + Climbable Kawara Roof)
  for (const tx of [-19.5, 19.5]) {
    addBoxVisual(tx - 3.0, tx + 3.0, 0, 6.0, -58.0, -52.0, matStoneBlock, { tileSize: 2.8, solid: true });
    addBoxVisual(tx - 3.2, tx + 3.2, 6.0, 6.25, -58.2, -51.8, matDarkWood, { tileSize: 2.4, solid: true });
    addJapaneseKawaraRoof(tx, 6.25, -55.0, 8.0, 7.8, { tiers: 1 });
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
    placeGltfAsset('/models/world/Column.glb', { x: cx, y: 1.45, z: cz, targetHeight: 4.75, collide: 'box', colliderScale: 0.72 });
  }
  addBoxVisual(-6.2, 6.2, 6.05, 6.38, -75.0, -68.0, matDarkWood, { tileSize: 2.5, solid: true });
  addJapaneseKawaraRoof(0, 6.38, -71.5, 14.4, 10.6, { tiers: 1 });

  // Throne Pavilion Interior: Dragon Crest, Shogun Console, Brass Urns, Folding Screen, Chandelier & Taiko Drums
  placeGltfAsset('/models/world/Dragon.glb', { x: 0, y: 1.45, z: -73.8, rotY: 0, targetHeight: 2.35, collide: 'voxel' });
  placeGltfAsset('/models/chinese_console_table/chinese_console_table_1k.gltf', { x: 0, y: 1.45, z: -71.8, rotY: 0, targetHeight: 0.96, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/brass_vase_01/brass_vase_01_1k.gltf', { x: -0.9, y: 2.41, z: -71.8, rotY: 0.3, targetHeight: 0.62, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/brass_vase_01/brass_vase_01_1k.gltf', { x: 0.9, y: 2.41, z: -71.8, rotY: -0.3, targetHeight: 0.62, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/chinese_chandelier/chinese_chandelier_1k.gltf', { x: 0, y: 5.05, z: -70.4, rotY: 0, targetHeight: 1.0 });
  registerLightAnchor(0, 5.3, -70.8, 0xffa43c, 5.8, 18, 1.4);
  placeGltfAsset('/models/world/Drum.glb', { x: -3.8, y: 1.45, z: -71.2, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Drum.glb', { x: 3.8, y: 1.45, z: -71.2, scale: 1.0, collide: 'box', colliderScale: 0.9 });

  // Inner Courtyard War-Supplies, Brazier Campfire, Cart & Benches
  placeGltfAsset('/models/stone_fire_pit/stone_fire_pit.gltf', { x: -7.5, y: 0, z: -61.5, rotY: 0.3, targetHeight: 0.48, collide: 'box', colliderScale: 0.85 });
  registerLightAnchor(-7.5, 1.3, -61.5, 0xff7e24, 4.8, 14, 1.6);
  placeGltfAsset('/models/world/feudal_carriage.glb', { x: 9.4, y: 0, z: -61.0, rotY: -0.8, targetHeight: 1.95, collide: 'box', colliderScale: 0.84 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 10.6, y: 0, z: -65.5, rotY: 0.25, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: -10.8, y: 0, z: -65.5, rotY: -0.3, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: -10.4, y: 0, z: -67.2, rotY: 0.45, targetHeight: 0.68, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Barrel.glb', { x: 12.6, y: 0, z: -66.0, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/painted_wooden_bench/painted_wooden_bench_1k.gltf', { x: -7.2, y: 0, z: -63.8, rotY: 0.4, targetHeight: 0.9, collide: 'box', colliderScale: 0.9 });

  // 4) Northern Alpine Cliffs, Ridge Boulders, Bamboo, Ferns & Sakura Trees (360-degree solid cliffs!)
  for (const [rx, rz, rotY, h] of [
    [-25.5, -62.0, 0.9, 5.8],
    [25.5, -62.0, -0.9, 5.8],
    [-16.0, -77.5, 0.3, 6.0],
    [16.0, -77.5, -0.3, 6.0],
    [0.0, -79.5, 1.5, 6.2],
  ]) {
    placeFullCliffOutcrop(rx, rz, rotY, h);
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
  placeFullCliffOutcrop(44.0, -42.0, -0.65, 5.8);
  placeFullCliffOutcrop(36.0, -56.0, -1.1, 5.4);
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
  placeFullCliffOutcrop(-55.0, -65.0, 0.85, 5.6);
  placeGltfAsset('/models/world/Tree_01_Art.glb', { x: -60.0, y: 0, z: -48.0, rotY: 1.2, scale: 0.95, collide: 'trunk' });

  // -------------------------------------------------------
  // 10F. SECTION 5 — EAST COASTAL HARBOR QUAY, CORSAIR WAR-JUNK BOAT & ISLAND SHRINE (x = +64 -> +106, z = -18 -> +62)
  // -------------------------------------------------------
  // Harbor Avenue connecting East River Bank -> Harbor Stone Quay & Pavilions
  addStoneRoad(51.4, 65.0, 15.6, 18.8, 'z', 0.055);
  addStoneRoad(63.2, 66.2, 18.8, 38.0, 'x', 0.055);
  addBoxVisual(64.5, 68.0, 0, 0.48, 12.0, 44.0, matStoneBlock, { tileSize: 2.6, solid: true }); // Harbor Stone Quay Promenade

  // Sparkling Eastern Samurai Bay & Imperial Palace Moat Strait (subdivided Gerstner waves + shoreline foam!)
  createWaterPlane(58.5, 78.0, 96.75, 0.04, 23.0);
  createWaterPlane(20.0, 58.0, 116.0, 0.04, -45.0);

  // Coastal Lighthouse (on matching 16m breakwater plinth + causeway link!) & Buoyant Samurai Kobaya Vessel + Floating Supply Rafts
  addBoxVisual(64.5, 80.5, -1.80, 1.15, -41.5, -27.5, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(70.5, 74.5, -1.80, 0.48, -27.5, -21.5, matStoneBlock, { tileSize: 2.2, solid: true });
  addFeudalLighthouse(72.5, 1.15, -34.5);
  placeSamuraiShip(77.5, -2.0, -0.35, { scale: 1.25, buoyant: true });
  spawnSwimmingFish('/models/palace/tuna_fish.glb', { cx: 74.0, cz: 10.0, radiusX: 4.2, radiusZ: 3.6, depth: -0.78, speed: 0.48, phase: 1.1, targetHeight: 0.46 });
  spawnSwimmingFish('/models/palace/tuna_fish.glb', { cx: 114.0, cz: -28.0, radiusX: 4.5, radiusZ: 5.5, depth: -0.82, speed: 0.42, phase: 2.9, targetHeight: 0.52 });
  spawnFloatingDuck(71.5, 22.0, 0.6, 0.9);
  addFloatingRaft(73.5, 36.2, 2.2, 3.0, -0.2, true);
  addFloatingRaft(114.5, -8.5, 2.4, 3.2, 0.15, true);

  // Harbor Master's Quay Pavilion & Armory (x = 57.5..64.5, z = 24..34)
  addBoxVisual(57.2, 64.5, 0, 0.48, 24.0, 34.0, matStoneBlock, { tileSize: 2.4, solid: true });
  placeGltfAsset('/models/world/RoomFloor.glb', { x: 60.8, y: 0.42, z: 29.0, rotY: 0, scale: 0.46 });
  for (const [cx, cz] of [[58.0, 24.8], [63.8, 24.8], [58.0, 33.2], [63.8, 33.2]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.48, z: cz, targetHeight: 0.16 });
    placeGltfAsset('/models/world/Column.glb', { x: cx, y: 0.48, z: cz, targetHeight: 2.85, collide: 'box', colliderScale: 0.72 });
  }
  addBoxVisual(57.6, 64.1, 3.25, 3.5, 24.4, 33.6, matDarkWood, { tileSize: 2.4, solid: true });
  addJapaneseKawaraRoof(60.8, 3.50, 29.0, 8.8, 11.2, { tiers: 1 });
  // Ladder leaning cleanly onto Harbor Pavilion Roof for quick rooftop sniper access!
  placeGltfAsset('/models/wooden_ladder_02/wooden_ladder_02_1k.gltf', { x: 56.6, y: 0.48, z: 29.0, rotY: Math.PI * 0.5, targetHeight: 3.25, collide: 'box', colliderScale: 0.85 });

  // Harbormaster Interior & Quay Supply Props (newly downloaded CC0 assets!)
  placeGltfAsset('/models/chinese_cabinet/chinese_cabinet_1k.gltf', { x: 58.6, y: 0.48, z: 26.8, rotY: Math.PI * 0.5, targetHeight: 2.1, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/chinese_armchair/chinese_armchair_1k.gltf', { x: 59.2, y: 0.48, z: 30.8, rotY: Math.PI * 0.4, targetHeight: 1.25, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 61.5, y: 0.48, z: 29.0, rotY: 0.1, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/antique_katana_01/antique_katana_01_1k.gltf', { x: 61.5, y: 1.26, z: 29.0, rotY: 0.3, targetHeight: 1.0 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 61.8, y: 1.26, z: 28.4, targetHeight: 0.42 });
  placeGltfAsset('/models/barrel_stove/barrel_stove_1k.gltf', { x: 65.8, y: 0.48, z: 23.2, rotY: 0.5, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: 66.4, y: 0.48, z: 32.5, rotY: 0.7, targetHeight: 0.22, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 66.2, y: 0.48, z: 34.8, rotY: -0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 66.4, y: 0.48, z: 18.0, rotY: Math.PI * 0.5, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });

  // Grand Timber Harbor Wharf Pier extending into the Bay (x = 68.0..81.5, z = 25.0..29.6)
  addBoxVisual(68.0, 81.5, 0.30, 0.48, 25.0, 29.6, matDarkWood, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/modular_wooden_pier/modular_wooden_pier_1k.gltf', { x: 72.5, y: -3.15, z: 27.3, rotY: Math.PI * 0.5, targetHeight: 5.2 });
  placeGltfAsset('/models/modular_wooden_pier/modular_wooden_pier_1k.gltf', { x: 78.2, y: -3.15, z: 27.3, rotY: Math.PI * 0.5, targetHeight: 5.2 });
  placeStandingLantern(70.0, 0.48, 25.3, { url: '/models/world/Lamp04.glb', armDir: 1, postH: 2.4 });
  placeStandingLantern(78.5, 0.48, 25.3, { url: '/models/world/Lamp04.glb', armDir: 1, postH: 2.4 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 74.5, y: 0.48, z: 28.6, rotY: 0.2, targetHeight: 0.92, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: 75.8, y: 0.48, z: 28.8, rotY: 1.1, targetHeight: 0.22, collide: 'box', colliderScale: 0.9 });

  // Boarding Gangplank & Real Moored Feudal Samurai Flagship (x = 85.4..90.6, z = 16.5..38.5)
  addBoxVisual(81.2, 85.8, 0.42, 0.82, 27.8, 30.2, matDarkWood, { tileSize: 1.6, solid: false });
  colliders.push({ type: 'ramp', minX: 81.2, maxX: 85.8, minZ: 27.8, maxZ: 30.2, yStart: 0.48, yEnd: 1.61, axis: 'x', dir: 1, thickness: 0.35 });
  placeSamuraiShip(88.0, 27.5, 0, { scale: 1.35, buoyant: false });
  // Walkable hull & waist/quarter/fore deck colliders aligned directly with samurai_ship.glb planks
  addColliderBox(88.0, -1.2, 27.6, 4.2, 2.81, 16.4);
  addColliderBox(88.0, 1.61, 21.8, 3.6, 1.29, 5.2);
  addColliderBox(88.0, 1.61, 33.4, 3.4, 0.97, 3.6);

  // Sea-Stack Stepping Stones & Coastal Corsair Island Shrine (x = 74..100, z = 44..58)
  for (const [sx, sz, h] of [[72.5, 42.5, 0.95], [77.5, 45.5, 1.15], [82.0, 48.0, 1.45]]) {
    addBoxVisual(sx - 0.85, sx + 0.85, -1.80, -0.15, sz - 0.85, sz + 0.85, matStoneBlock, { tileSize: 1.8, solid: true });
    placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: sx, y: -0.25, z: sz, rotY: sx * 0.4, targetHeight: h, collide: 'voxel' });
  }
  addBoxVisual(74.2, 75.8, -1.80, 0.0, 43.2, 44.8, matStoneBlock, { tileSize: 1.8, solid: true });
  placeGltfAsset('/models/dead_tree_trunk/dead_tree_trunk_1k.gltf', { x: 75.0, y: 0.05, z: 44.0, rotY: 0.55, targetHeight: 0.38, collide: 'box', colliderScale: 0.9 });
  addBoxVisual(87.0, 97.0, -1.80, 3.4, 48.0, 56.5, matStoneBlock, { tileSize: 2.8, solid: true }); // Coastal Island Cliff Pad
  addBoxVisual(84.2, 87.2, -1.80, 1.85, 49.5, 53.5, matStoneBlock, { tileSize: 2.2, solid: true }); // Climb step onto Cliff Island
  placeFullCliffOutcrop(99.5, 52.0, -1.4, 5.8);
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
  createWaterPlane(22.0, 22.0, -90.0, 0.04, -16.0);
  spawnFloatingDuck(-87.2, -20.5, 0.5, 0.6, false);
  spawnFloatingDuck(-85.8, -19.2, -1.4, 2.1, true);
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: -86.5, cz: -13.0, radiusX: 3.4, radiusZ: 2.8, depth: -0.52, speed: 0.54, phase: 0.4, targetHeight: 0.36 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: -94.0, cz: -20.0, radiusX: 3.2, radiusZ: 2.6, depth: -0.60, speed: 0.60, phase: 2.3, targetHeight: 0.34 });
  spawnSwimmingFish('/models/palace/guppy_fish.glb', { cx: -93.5, cz: -12.5, radiusX: 2.6, radiusZ: 2.2, depth: -0.65, speed: 0.80, phase: 1.1, targetHeight: 0.28 });
  spawnBird({ mode: 'perch', x: -81.2, y: 0.36, z: -15.5, rotY: 1.5, targetHeight: 0.34, hop: true });
  spawnBird({ mode: 'fly', cx: -88.0, cy: 8.2, cz: -14.0, radiusX: 9.0, radiusZ: 7.5, speed: 0.55, phase: 0.9, targetHeight: 0.44 });
  spawnBird({ mode: 'fly', cx: -88.0, cy: 9.0, cz: -14.0, radiusX: 8.0, radiusZ: 6.5, speed: 0.50, phase: 3.8, targetHeight: 0.42 });

  // Full 360-degree solid mossy rock cliffs framing the Onsen (keeping South & East bathing entrances open)
  placeFullCliffOutcrop(-104.5, -22.0, 0.85, 5.2);
  placeFullCliffOutcrop(-91.5, -31.5, 1.55, 5.0);
  placeFullCliffOutcrop(-104.0, -6.0, 0.2, 4.4);
  for (const [bx, bz, h] of [[-78.5, -26.5, 1.5], [-84.5, -28.0, 1.3], [-98.5, -27.5, 1.6], [-102.0, -14.0, 1.4]]) {
    placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: bx, y: -0.25, z: bz, rotY: bx * 0.3, targetHeight: h, collide: 'voxel' });
  }

  // Cedar Bathing Deck & Onsen Island Sanctuary (deep seabed foundations!)
  addBoxVisual(-82.2, -77.5, -1.55, 0.36, -20.5, -11.5, matDarkWood, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/wooden_bucket_02/wooden_bucket_02_1k.gltf', { x: -79.2, y: 0.36, z: -13.2, targetHeight: 0.42, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01_1k.gltf', { x: -79.6, y: 0.36, z: -18.4, rotY: 0.4, targetHeight: 0.44, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/brass_diya_lantern/brass_diya_lantern_1k.gltf', { x: -81.4, y: 0.36, z: -12.4, targetHeight: 0.34 });
  addBoxVisual(-92.8, -87.2, -1.55, 0.65, -18.8, -13.2, matStoneBlock, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/world/BellStructure.glb', { x: -90.0, y: 0.65, z: -16.0, rotY: 0, targetHeight: 4.1, collide: 'voxel' });
  for (const [sx, sz, sUrl] of [
    [-84.8, -16.0, '/models/world/Stone01.glb'],
    [-84.4, -10.5, '/models/world/Stone03.glb'],
    [-90.0, -9.2, '/models/world/Stone04.glb'],
  ]) {
    addBoxVisual(sx - 0.65, sx + 0.65, -1.60, -0.06, sz - 0.65, sz + 0.65, matStoneBlock, { tileSize: 1.6, solid: true });
    placeGltfAsset(sUrl, { x: sx, y: -0.08, z: sz, rotY: sx * 0.3, scale: 0.72, collide: 'box', colliderScale: 0.9 });
  }

  // Ninja Tea Market & Weapons Stall (x = -100..-76, z = 4..26)
  addBoxVisual(-100.0, -76.0, 0, 0.06, 4.0, 26.0, matCobbleRoad, { tileSize: 2.4, solid: false });
  placeGltfAsset('/models/palace/house_traditional.glb', { x: -93.5, y: 0.06, z: 14.5, rotY: Math.PI * 0.5, targetHeight: 5.8, collide: 'box', colliderScale: 0.85 });
  addBoxVisual(-82.5, -77.0, 0, 0.34, 15.0, 22.0, matDarkWood, { tileSize: 2.2, solid: true });
  addBoxVisual(-82.8, -76.7, 3.15, 3.65, 14.8, 22.2, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(-79.75, 3.65, 18.5, 6.8, 8.2, { tiers: 1 });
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
  createWaterPlane(38.0, 11.0, -88.0, 0.04, 37.5);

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
  placeFullCliffOutcrop(-102.0, 53.0, 1.1, 5.8);
  placeGltfAsset('/models/dead_tree_trunk_02/dead_tree_trunk_02_1k.gltf', { x: -73.0, y: 0.0, z: 45.5, rotY: 0.65, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });
  placeStandingLantern(-84.0, 2.8, 50.2, { url: '/models/world/Lamp03.glb', armDir: -1, postH: 2.4 });
  placeGltfAsset('/models/world/Tree_03_Art.glb', { x: -103.5, y: 0, z: 27.5, rotY: 1.1, scale: 2.15, collide: 'trunk' });
  placeGltfAsset('/models/world/Tree_02_Art.glb', { x: -72.0, y: 0, z: 26.5, rotY: -0.4, scale: 0.90, collide: 'trunk' });
  placeGltfAsset('/models/world/Tree_03_Art.glb', { x: -99.0, y: 0, z: 59.0, rotY: 2.2, scale: 2.15, collide: 'trunk' });

  // -------------------------------------------------------
  // 10.7 SECTION 7 — MOONLIGHT SKY-OBSERVATORY, SUNKEN ARCHIVES & CLOCKTOWER RUINS (z = -84..-134)
  // -------------------------------------------------------
  const matObsidian = new THREE.MeshStandardMaterial({
    color: 0x5c6882,
    map: mossyStonePbr.diff,
    normalMap: mossyStonePbr.nor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: mossyStonePbr.rough,
    roughness: 0.48,
    metalness: 0.14,
  });

  // Twin Mountain Passes behind North Fortress Cliffs (x = -19 & +19, z = -66..-98)
  addStoneRoad(-21.2, -17.2, -98.0, -66.0, 'x', 0.055);
  addStoneRoad(17.2, 21.2, -98.0, -66.0, 'x', 0.055);
  addStoneRoad(-21.2, 21.2, -99.5, -95.5, 'z', 0.055);

  // Centerpiece: Stepped 3-Tier Obsidian Moonlight Sky-Observatory (x = 0, z = -114)
  addBoxVisual(-13.5, 13.5, 0, 0.95, -127.5, -100.5, matStoneBlock, { tileSize: 3.0, solid: true });
  addBoxVisual(-9.2, 9.2, 0.95, 2.05, -123.2, -104.8, matObsidian, { tileSize: 2.6, solid: true });
  addBoxVisual(-5.4, 5.4, 2.05, 3.25, -119.4, -108.6, matObsidian, { tileSize: 2.2, solid: true });
  // East & West approach stone staircases up tiers
  addBoxVisual(-15.5, -13.5, 0, 0.48, -116.5, -111.5, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(13.5, 15.5, 0, 0.48, -116.5, -111.5, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-11.2, -9.2, 0.95, 1.52, -116.2, -111.8, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(9.2, 11.2, 0.95, 1.52, -116.2, -111.8, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-7.2, -5.4, 2.05, 2.66, -115.8, -112.2, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(5.4, 7.2, 2.05, 2.66, -115.8, -112.2, matStoneBlock, { tileSize: 2.0, solid: true });

  // 4 Observatory Columns + Overhead Open-Air Astral Armillary Ring Canopy (climbable!)
  for (const [cx, cz] of [[-4.4, -109.6], [4.4, -109.6], [-4.4, -118.4], [4.4, -118.4]]) {
    addBoxVisual(cx - 0.38, cx + 0.38, 3.25, 6.85, cz - 0.38, cz + 0.38, matObsidian, { tileSize: 2.0, solid: true });
    addBoxVisual(cx - 0.48, cx + 0.48, 3.25, 3.55, cz - 0.48, cz + 0.48, matBronzeGold, { tileSize: 1.5, solid: false });
  }
  addBoxVisual(-5.0, 5.0, 6.85, 7.25, -119.0, -117.6, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(-5.0, 5.0, 6.85, 7.25, -110.4, -109.0, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(-5.0, -3.6, 6.85, 7.25, -117.6, -110.4, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(3.6, 5.0, 6.85, 7.25, -117.6, -110.4, matObsidian, { tileSize: 2.4, solid: true });
  const armillaryOuter = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.14, 10, 36), matBronzeGold);
  armillaryOuter.position.set(0, 7.6, -114.0);
  armillaryOuter.rotation.x = Math.PI * 0.35;
  armillaryOuter.matrixAutoUpdate = false;
  armillaryOuter.updateMatrix();
  mapGroup.add(armillaryOuter);
  const armillaryInner = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.10, 8, 28), matBronzeGold);
  armillaryInner.position.set(0, 7.6, -114.0);
  armillaryInner.rotation.y = Math.PI * 0.25;
  armillaryInner.matrixAutoUpdate = false;
  armillaryInner.updateMatrix();
  mapGroup.add(armillaryInner);

  // Flanking Celestial Sight-Buttress Bridges tying monoliths cleanly into the Observatory Terrace
  addBoxVisual(-12.6, -11.4, 0.95, 5.8, -118.5, -109.5, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(11.4, 12.6, 0.95, 5.8, -118.5, -109.5, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(-11.4, -9.0, 0.95, 3.2, -115.6, -112.4, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(9.0, 11.4, 0.95, 3.2, -115.6, -112.4, matStoneBlock, { tileSize: 2.0, solid: true });

  // Center Astrolabe Compass Plinth + Twin Horse Statues + Suspended Chandelier
  addBoxVisual(-1.2, 1.2, 3.25, 4.15, -115.2, -112.8, matStoneBlock, { tileSize: 1.8, solid: true });
  placeGltfAsset('/models/seadogs_compass/seadogs_compass_1k.gltf', { x: 0, y: 4.15, z: -114.0, rotY: 0.35, targetHeight: 0.34, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/horse_statue_01/horse_statue_01_1k.gltf', { x: -3.2, y: 3.25, z: -110.8, rotY: 0.55, targetHeight: 0.95, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/horse_statue_01/horse_statue_01_1k.gltf', { x: 3.2, y: 3.25, z: -110.8, rotY: -0.55, targetHeight: 0.95, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/lantern_chandelier_01/lantern_chandelier_01_1k.gltf', { x: 0, y: 5.55, z: -114.0, targetHeight: 1.2 });
  registerLightAnchor(0, 5.4, -114.0, 0x7ae2ff, 5.4, 22, 1.35);

  // West Wing: Sunken Jade Ravine & Ancient Archival Vault (x = -54..-18, z = -92..-126)
  createWaterPlane(34.0, 30.0, -36.0, 0.04, -109.0);
  spawnFloatingDuck(-30.5, -103.0, 0.4, 0.7, false);
  spawnFloatingDuck(-29.2, -104.2, -1.6, 2.0, true);
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: -31.0, cz: -115.0, radiusX: 3.8, radiusZ: 3.0, depth: -0.58, speed: 0.52, phase: 0.5, targetHeight: 0.38 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: -25.0, cz: -112.0, radiusX: 3.2, radiusZ: 2.6, depth: -0.66, speed: 0.62, phase: 2.7, targetHeight: 0.35 });
  spawnSwimmingFish('/models/palace/tuna_fish.glb', { cx: -32.0, cz: -102.0, radiusX: 4.0, radiusZ: 3.2, depth: -0.78, speed: 0.46, phase: 1.5, targetHeight: 0.46 });
  spawnBird({ mode: 'fly', cx: -34.0, cy: 9.2, cz: -108.0, radiusX: 10.0, radiusZ: 8.0, speed: 0.50, phase: 1.8, targetHeight: 0.44 });

  // Stepping Aqueduct Stone Pillars across Jade Water (anchored down to -1.75m basin bed!)
  for (const [px, pz, h] of [[-23.5, -105.0, 0.85], [-29.0, -108.5, 1.05], [-34.5, -111.5, 1.22]]) {
    addBoxVisual(px - 1.35, px + 1.35, -1.75, h, pz - 1.35, pz + 1.35, matStoneBlock, { tileSize: 2.2, solid: true });
  }
  addBoxVisual(-51.0, -38.5, -1.75, 1.35, -121.0, -103.5, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(-38.5, -36.5, -1.75, 0.72, -114.0, -110.0, matStoneBlock, { tileSize: 2.0, solid: true });
  // Vault Arch Columns & East Supporting Pillars (grounded down cleanly!)
  addBoxVisual(-50.5, -49.2, 1.35, 5.2, -120.5, -104.0, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(-40.2, -38.9, 1.35, 5.2, -120.5, -118.2, matObsidian, { tileSize: 2.2, solid: true });
  addBoxVisual(-40.2, -38.9, 1.35, 5.2, -106.3, -104.0, matObsidian, { tileSize: 2.2, solid: true });
  addBoxVisual(-50.5, -38.9, 5.2, 5.7, -120.5, -118.2, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(-50.5, -38.9, 5.2, 5.7, -106.3, -104.0, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(-45.5, -43.5, 5.2, 5.7, -120.5, -104.0, matObsidian, { tileSize: 2.4, solid: true });

  // Brand-new Archival Vault Props (NO repeats!)
  placeGltfAsset('/models/wooden_bookshelf_worn/wooden_bookshelf_worn_1k.gltf', { x: -48.0, y: 1.35, z: -116.5, rotY: Math.PI * 0.5, targetHeight: 2.2, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_bookshelf_worn/wooden_bookshelf_worn_1k.gltf', { x: -48.0, y: 1.35, z: -108.5, rotY: Math.PI * 0.5, targetHeight: 2.2, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/book_encyclopedia_set_01/book_encyclopedia_set_01_1k.gltf', { x: -42.5, y: 2.22, z: -112.0, rotY: 0.4, targetHeight: 0.34 });
  addBoxVisual(-43.6, -41.4, 1.35, 2.22, -113.0, -111.0, matDarkWood, { tileSize: 1.6, solid: true }); // Scholar table
  addBoxVisual(-44.8, -43.2, 1.35, 2.3, -106.6, -105.0, matStoneBlock, { tileSize: 1.6, solid: true }); // Bust pedestal
  placeGltfAsset('/models/marble_bust_01/marble_bust_01_1k.gltf', { x: -44.0, y: 2.3, z: -105.8, rotY: Math.PI * 0.25, targetHeight: 0.95, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/kite_shield/kite_shield_1k.gltf', { x: -40.2, y: 1.35, z: -105.5, rotY: -0.6, targetHeight: 1.45, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/brass_pot_01/brass_pot_01_1k.gltf', { x: -40.5, y: 1.35, z: -118.5, targetHeight: 0.48, collide: 'box', colliderScale: 0.85 });
  registerLightAnchor(-44.0, 3.4, -112.0, 0xffaa48, 5.2, 20, 1.4);

  // Full 360-degree Ruin Cliffs, Stumps & Sorrel Flora (zero hollow rock_face_02 shells!)
  for (const [rx, rz, rotY, h] of [[-54.5, -112.0, 0.4, 5.8], [-44.0, -126.5, 1.5, 6.0], [-22.0, -129.0, 1.2, 5.2], [48.5, -116.0, -0.8, 5.6]]) {
    placeFullCliffOutcrop(rx, rz, rotY, h);
  }
  placeGltfAsset('/models/tree_stump_02/tree_stump_02_1k.gltf', { x: -24.5, y: 0, z: -93.0, rotY: 0.8, targetHeight: 0.95, collide: 'voxel' });
  placeGltfAsset('/models/shrub_sorrel_01/shrub_sorrel_01_1k.gltf', { x: -21.0, y: 0, z: -103.0, targetHeight: 0.20 });
  placeGltfAsset('/models/shrub_sorrel_01/shrub_sorrel_01_1k.gltf', { x: 25.0, y: 0, z: -102.0, rotY: 1.2, targetHeight: 0.20 });

  // East Wing: Ruined Clocktower Bastion & Gothic Statue Overlook (x = +18..+52, z = -92..-126)
  addStoneRoad(18.0, 33.0, -115.5, -111.5, 'z', 0.055);
  addBoxVisual(33.5, 44.5, 0, 0.6, -119.5, -108.5, matStoneBlock, { tileSize: 2.6, solid: true });
  // Open-air Clocktower Pillar Corners + Solid Grounded Stair Steps (zero floating mid-air blocks!) + Kawara Belfry Canopy
  for (const [cx, cz] of [[34.2, -109.2], [43.8, -109.2], [34.2, -118.8], [43.8, -118.8]]) {
    addBoxVisual(cx - 0.55, cx + 0.55, 0.6, 5.4, cz - 0.55, cz + 0.55, matStoneBlock, { tileSize: 2.2, solid: true });
    addBoxVisual(cx - 0.32, cx + 0.32, 5.85, 10.45, cz - 0.32, cz + 0.32, matCrimsonWood, { tileSize: 1.6, solid: true });
  }
  addBoxVisual(31.2, 34.2, 0.6, 2.15, -115.5, -112.0, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(33.5, 37.5, 0.6, 3.8, -109.5, -107.0, matObsidian, { tileSize: 2.0, solid: true });
  addBoxVisual(34.0, 44.0, 5.4, 5.85, -119.0, -109.0, matObsidian, { tileSize: 2.6, solid: true }); // Clocktower Sky-Perch Deck!
  addJapaneseKawaraRoof(39.0, 10.45, -114.0, 11.6, 11.6, { tiers: 1 });
  placeGltfAsset('/models/vintage_grandfather_clock_01/vintage_grandfather_clock_01_1k.gltf', { x: 39.0, y: 0.6, z: -115.8, rotY: 0, targetHeight: 2.65, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/lion_head/lion_head_1k.gltf', { x: 36.2, y: 0.6, z: -111.5, rotY: -Math.PI * 0.35, targetHeight: 1.05, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/lantern_chandelier_01/lantern_chandelier_01_1k.gltf', { x: 39.0, y: 3.9, z: -114.0, targetHeight: 1.15 });
  placeGltfAsset('/models/gothic_statue/gothic_statue_1k.gltf', { x: 41.2, y: 5.85, z: -114.0, rotY: -Math.PI * 0.5, targetHeight: 2.15, collide: 'voxel' });
  registerLightAnchor(39.0, 3.4, -114.0, 0xffaa44, 5.4, 20, 1.4);

  // -------------------------------------------------------
  // 10.8 SECTION 8 — FAR SEPARATE IMPERIAL PALACE ISLAND & WALKABLE 2-STOREY INTERIORS (x = +126..+208, z = -74..+12)
  // -------------------------------------------------------
  const matTatami = new THREE.MeshStandardMaterial({
    color: 0xe6e0be,
    map: tatamiPbr.diff,
    normalMap: tatamiPbr.nor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: tatamiPbr.rough,
    roughness: 0.84,
    metalness: 0.02,
  });
  const matParquet = new THREE.MeshStandardMaterial({
    color: 0xc2986b,
    map: parquetPbr.diff,
    normalMap: parquetPbr.nor,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: parquetPbr.rough,
    roughness: 0.48,
    metalness: 0.04,
  });
  const matMarbleTile = new THREE.MeshStandardMaterial({
    color: 0xdedad0,
    map: marblePbr.diff,
    normalMap: marblePbr.nor,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: marblePbr.rough,
    roughness: 0.28,
    metalness: 0.08,
  });
  function createShojiLatticeTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#e7c68d';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#332016';
    for (let x = 0; x <= 256; x += 64) ctx.fillRect(Math.min(x, 248), 0, 8, 256);
    for (let y = 0; y <= 256; y += 42) ctx.fillRect(0, Math.min(y, 248), 256, 8);
    ctx.fillRect(0, 0, 256, 12);
    ctx.fillRect(0, 244, 256, 12);
    ctx.fillRect(0, 0, 12, 256);
    ctx.fillRect(244, 0, 12, 256);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAnisotropy;
    return tex;
  }

  const matShojiScreen = new THREE.MeshStandardMaterial({
    map: createShojiLatticeTexture(),
    emissive: new THREE.Color(0xd99038),
    emissiveIntensity: 0.22,
    roughness: 0.82,
    metalness: 0.02,
  });

  // Grand Imperial Stone Causeway (Harbor Quay North -> Strait Bridge, x = 64.5..106.5, z = -21.5..-16.0)
  addBoxVisual(64.5, 68.0, 0, 0.48, -21.5, 12.0, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(68.0, 106.5, -1.80, 0.48, -21.5, -16.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(68.0, 106.5, 0.48, 0.54, -20.6, -16.9, matCobbleRoad, { tileSize: 2.4, solid: false });
  placeStandingLantern(74.0, 0.48, -21.1, { url: '/models/world/Lamp02.glb', armDir: 1, postH: 2.5 });
  placeStandingLantern(92.0, 0.48, -16.4, { url: '/models/world/Lamp02.glb', armDir: -1, postH: 2.5 });

  // Crimson Strait Bridge across 20m deep Ocean Moat (x = 106.5..126.0, z = -21.5..-16.0)
  addBoxVisual(106.5, 114.25, 0.48, 0.85, -21.0, -16.5, matDarkWood, { tileSize: 2.0, solid: false });
  colliders.push({ type: 'ramp', minX: 106.5, maxX: 114.25, minZ: -21.0, maxZ: -16.5, yStart: 0.48, yEnd: 1.85, axis: 'x', dir: 1, thickness: 0.4 });
  addBoxVisual(114.25, 118.25, 1.48, 1.85, -21.0, -16.5, matCrimsonWood, { tileSize: 2.0, solid: true });
  addBoxVisual(118.25, 126.0, 0.48, 0.85, -21.0, -16.5, matDarkWood, { tileSize: 2.0, solid: false });
  colliders.push({ type: 'ramp', minX: 118.25, maxX: 126.0, minZ: -21.0, maxZ: -16.5, yStart: 1.85, yEnd: 0.48, axis: 'x', dir: 1, thickness: 0.4 });
  addBoxVisual(111.2, 112.0, -1.80, 1.30, -20.8, -16.7, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(120.5, 121.3, -1.80, 1.30, -20.8, -16.7, matStoneBlock, { tileSize: 1.8, solid: true });
  addColliderBox(116.25, 1.0, -21.15, 19.2, 1.9, 0.35);
  addColliderBox(116.25, 1.0, -16.35, 19.2, 1.9, 0.35);
  placeGltfAsset('/models/palace/japanese-bridge.glb', { x: 116.25, y: 0.35, z: -18.75, rotY: 0, targetHeight: 3.6, collide: 'none' }).then((br) => {
    if (br) {
      br.matrixAutoUpdate = true;
      br.scale.x *= 2.25;
      br.scale.z *= 1.45;
      br.updateMatrixWorld(true);
    }
  });

  // Imperial Island Seawall Promenade + Water Exit Steps + Full Fortified Castle Perimeter (x = 131.5..252.0, z = -76.0..40.0)
  addBoxVisual(126.0, 129.0, -1.80, 0.48, -76.0, 40.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(124.4, 126.0, -0.80, 0.12, -2.0, 4.0, matStoneBlock, { tileSize: 1.8, solid: true }); // Swim climb-out stair shelf!
  addBoxVisual(129.0, 158.0, 0.0, 0.14, -34.0, 2.0, matMarbleTile, { tileSize: 2.8, solid: true }); // Imperial Marble Courtyard

  // Helper: Fortified Castle Curtain Wall (stone rampart base + charred cedar body + dark Kawara tile coping)
  function addImperialCurtainWall(x0, x1, z0, z1) {
    addBoxVisual(x0, x1, 0.0, 1.55, z0, z1, matStoneBlock, { tileSize: 2.6, solid: true });
    addBoxVisual(x0 + 0.08, x1 - 0.08, 1.55, 3.85, z0 + 0.08, z1 - 0.08, matPalacePlaster, { tileSize: 2.4, solid: true });
    addBoxVisual(x0 - 0.22, x1 + 0.22, 3.85, 4.28, z0 - 0.22, z1 + 0.22, matPalaceRoofTile, { tileSize: 2.0, solid: true });
  }

  // Helper: Reusable Feudal Compound Boundary Wall (Hei plaster, stone garden wall, or timber palisade stockade)
  function addCompoundBoundaryWall(x0, x1, z0, z1, style = 'temple') {
    if (style === 'stockade') {
      addBoxVisual(x0, x1, 0.0, 0.55, z0, z1, matStoneBlock, { tileSize: 2.2, solid: true });
      addBoxVisual(x0 + 0.08, x1 - 0.08, 0.55, 2.55, z0 + 0.08, z1 - 0.08, matDarkWood, { tileSize: 1.8, solid: true });
      addBoxVisual(x0 - 0.08, x1 + 0.08, 2.55, 2.75, z0 - 0.08, z1 + 0.08, matCrimsonWood, { tileSize: 1.8, solid: true });
    } else if (style === 'parapet') {
      addBoxVisual(x0, x1, 0.0, 1.15, z0, z1, matStoneBlock, { tileSize: 2.2, solid: true });
      addBoxVisual(x0 - 0.1, x1 + 0.1, 1.15, 1.35, z0 - 0.1, z1 + 0.1, matPalaceRoofTile, { tileSize: 2.0, solid: true });
    } else {
      addBoxVisual(x0, x1, 0.0, 0.95, z0, z1, matStoneBlock, { tileSize: 2.4, solid: true });
      addBoxVisual(x0 + 0.06, x1 - 0.06, 0.95, 2.85, z0 + 0.06, z1 - 0.06, matPalacePlaster, { tileSize: 2.2, solid: true });
      addBoxVisual(x0 - 0.18, x1 + 0.18, 2.85, 3.18, z0 - 0.18, z1 + 0.18, matPalaceRoofTile, { tileSize: 2.0, solid: true });
    }
  }

  // Helper: Fortified Corner Yagura Watch-Turret
  function addImperialCornerTurret(cx, cz) {
    addBoxVisual(cx - 3.6, cx + 3.6, 0.0, 2.1, cz - 3.6, cz + 3.6, matStoneBlock, { tileSize: 2.4, solid: true });
    addBoxVisual(cx - 2.6, cx + 2.6, 2.1, 5.2, cz - 2.6, cz + 2.6, matPalacePlaster, { tileSize: 2.2, solid: true });
    for (const [tx, tz] of [[cx - 2.7, cz - 2.7], [cx + 2.7, cz - 2.7], [cx - 2.7, cz + 2.7], [cx + 2.7, cz + 2.7]]) {
      addBoxVisual(tx - 0.24, tx + 0.24, 2.1, 5.4, tz - 0.24, tz + 0.24, matCrimsonWood, { tileSize: 1.5, solid: true });
    }
    addBoxVisual(cx - 3.1, cx + 3.1, 5.2, 5.5, cz - 3.1, cz + 3.1, matDarkWood, { tileSize: 2.0, solid: true });
    addJapaneseKawaraRoof(cx, 5.5, cz, 8.6, 8.6, { tiers: 1 });
  }

  // Imperial Iron Gatehouse Entry (wide-open gate flanking x = 131.5) + Full West Fortress Wall (-73..+37)
  placeGltfAsset('/models/palace/dragon_pillar.glb', { x: 127.6, y: 0.48, z: -22.2, rotY: Math.PI * 0.5, targetHeight: 4.6, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/dragon_pillar.glb', { x: 127.6, y: 0.48, z: -15.3, rotY: Math.PI * 0.5, targetHeight: 4.6, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/japan_statue_dragon.glb', { x: 130.6, y: 0.14, z: -22.4, rotY: -Math.PI * 0.5, targetHeight: 1.7, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/japan_statue_dragon.glb', { x: 130.6, y: 0.14, z: -15.1, rotY: -Math.PI * 0.5, targetHeight: 1.7, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/large_iron_gate/large_iron_gate_1k.glb', { x: 131.5, y: 0.14, z: -24.5, rotY: Math.PI * 0.5, targetHeight: 4.1, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/large_iron_gate/large_iron_gate_1k.glb', { x: 131.5, y: 0.14, z: -13.0, rotY: Math.PI * 0.5, targetHeight: 4.1, collide: 'box', colliderScale: 0.9 });
  addImperialCurtainWall(130.8, 132.4, -72.5, -27.2);
  addImperialCurtainWall(130.8, 132.4, -10.3, 36.5);
  for (const pz of [-27.0, -10.5]) {
    addBoxVisual(130.5, 132.7, 0.0, 4.4, pz - 0.85, pz + 0.85, matStoneBlock, { tileSize: 1.8, solid: true });
  }
  placeStandingLantern(130.0, 0.48, -22.2, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.8 });
  placeStandingLantern(130.0, 0.48, -15.3, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.8 });

  // North, East & South Imperial Castle Perimeter Walls + 4 Corner Watch-Turrets + East/South Gateways
  addImperialCurtainWall(135.0, 248.5, -76.8, -75.2); // North Castle Rampart
  addImperialCurtainWall(251.2, 252.8, -72.5, -24.0); // East Castle Rampart (North Wing)
  addImperialCurtainWall(251.2, 252.8, -13.5, 36.5);  // East Castle Rampart (South Wing)
  addImperialCurtainWall(135.0, 178.0, 39.2, 40.8);   // South Castle Rampart (West Wing)
  addImperialCurtainWall(190.0, 248.5, 39.2, 40.8);   // South Castle Rampart (East Wing)
  for (const [cx, cz] of [[131.6, -76.0], [252.0, -76.0], [131.6, 40.0], [252.0, 40.0]]) {
    addImperialCornerTurret(cx, cz);
  }
  // Grand East Gate & South Gate Piers + Ceremonial Portals
  for (const gz of [-24.0, -13.5]) {
    addBoxVisual(250.9, 253.1, 0.0, 4.5, gz - 0.85, gz + 0.85, matStoneBlock, { tileSize: 1.8, solid: true });
  }
  placeGltfAsset('/models/palace/imperial_portal_gate.glb', { x: 254.0, y: 0.0, z: -18.75, rotY: Math.PI * 0.5, targetHeight: 5.8, collide: 'voxel' });
  for (const gx of [178.0, 190.0]) {
    addBoxVisual(gx - 0.85, gx + 0.85, 0.0, 4.5, 38.9, 41.1, matStoneBlock, { tileSize: 1.8, solid: true });
  }
  placeGltfAsset('/models/world/torii_gate_grand.glb', { x: 184.0, y: 0.0, z: 42.5, rotY: 0, targetHeight: 6.2, collide: 'voxel' });
  addStoneRoad(182.0, 186.0, -2.0, 50.0, 'x', 0.055);
  addStoneRoad(211.5, 215.0, -68.0, 34.0, 'x', 0.055);
  addStoneRoad(188.0, 260.0, -20.5, -17.0, 'z', 0.055);

  // Palace Island Koi Pond Curb + Imperial Granite Lotus Fountain + Golden Pavilion + Wildlife
  addBoxVisual(139.6, 152.4, 0.0, 0.22, -12.4, -11.9, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(139.6, 152.4, 0.0, 0.22, -2.1, -1.6, matStoneBlock, { tileSize: 2.0, solid: true });
  createWaterPlane(12.0, 10.0, 146.0, 0.04, -7.0);
  addBoxVisual(144.4, 147.6, -1.45, 0.45, -8.6, -5.4, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(145.1, 146.9, 0.45, 0.92, -7.9, -6.1, matMarbleTile, { tileSize: 1.6, solid: true });
  placeGltfAsset('/models/world/OutterLamp.glb', { x: 146.0, y: 0.92, z: -7.0, rotY: 0, targetHeight: 2.45, collide: 'box', colliderScale: 0.85 });
  placeMossBoulder('rock_moss_set_01_rock02', { x: 143.9, y: -0.35, z: -5.5, rotY: 0.8, targetHeight: 1.25, collide: 'trimesh' });
  placeMossBoulder('rock_moss_set_02_rock08', { x: 148.2, y: -0.35, z: -8.3, rotY: -0.6, targetHeight: 1.15, collide: 'trimesh' });
  spawnFloatingDuck(142.2, -5.2, 0.8, 0.2, false);
  spawnFloatingDuck(149.2, -8.8, -2.1, 1.4, true);
  spawnFloatingDuck(142.8, -9.2, 0.4, 2.4, true);
  placeGltfAsset('/models/palace/turtle.glb', { x: 140.4, y: 0.22, z: -12.0, rotY: 0.6, targetHeight: 0.28, collide: 'none' });
  spawnSwimmingFish('/models/palace/guppy_fish.glb', { cx: 143.2, cz: -7.0, radiusX: 1.8, radiusZ: 2.4, depth: -0.62, speed: 0.78, phase: 0.5, targetHeight: 0.28 });
  spawnSwimmingFish('/models/palace/guppy_fish.glb', { cx: 149.0, cz: -6.8, radiusX: 1.8, radiusZ: 2.2, depth: -0.70, speed: 0.86, phase: 2.1, targetHeight: 0.26 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 142.6, cz: -6.8, radiusX: 1.6, radiusZ: 2.4, depth: -0.48, speed: 0.56, phase: 1.2, targetHeight: 0.36 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 149.2, cz: -7.2, radiusX: 1.7, radiusZ: 2.3, depth: -0.54, speed: 0.62, phase: 3.1, targetHeight: 0.38 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 146.0, cz: -4.2, radiusX: 2.6, radiusZ: 1.1, depth: -0.58, speed: 0.50, phase: 4.5, targetHeight: 0.35 });
  spawnBird({ mode: 'perch', x: 143.5, y: 0.22, z: -12.15, rotY: 0.4, targetHeight: 0.34, hop: true });
  spawnBird({ mode: 'perch', x: 148.5, y: 0.22, z: -1.85, rotY: -2.5, targetHeight: 0.34, hop: false });
  spawnBird({ mode: 'fly', cx: 154.0, cy: 9.5, cz: -14.0, radiusX: 12.0, radiusZ: 9.0, speed: 0.48, phase: 0.6, targetHeight: 0.46 });
  spawnBird({ mode: 'fly', cx: 154.0, cy: 10.4, cz: -14.0, radiusX: 10.5, radiusZ: 8.0, speed: 0.52, phase: 2.9, targetHeight: 0.44 });
  spawnBird({ mode: 'fly', cx: 154.0, cy: 11.0, cz: -14.0, radiusX: 13.0, radiusZ: 9.5, speed: 0.44, phase: 4.7, targetHeight: 0.45 });
  // Imperial Golden Shrine Pavilion (replaces corrupted golden_hall.glb cleanly)
  addBoxVisual(159.5, 174.5, 0.0, 0.35, -58.5, -49.5, matMarbleTile, { tileSize: 2.4, solid: true });
  addBoxVisual(164.5, 169.5, 0.0, 0.18, -49.5, -48.3, matStoneBlock, { tileSize: 1.8, solid: true });
  for (const [gx, gz] of [[161.2, -57.2], [172.8, -57.2], [161.2, -50.8], [172.8, -50.8]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: gx, y: 0.35, z: gz, targetHeight: 0.2 });
    placeGltfAsset('/models/world/Column.glb', { x: gx, y: 0.35, z: gz, targetHeight: 4.55, collide: 'box', colliderScale: 0.74 });
  }
  addBoxVisual(165.4, 168.6, 0.35, 4.90, -55.4, -52.6, matPalacePlaster, { tileSize: 2.2, solid: true });
  addBoxVisual(160.8, 173.2, 4.75, 4.98, -57.6, -50.4, matDarkWood, { tileSize: 2.4, solid: true });
  placeStandingLantern(163.2, 0.35, -50.8, { url: '/models/world/Lamp01.glb', armDir: 1, postH: 2.1 });
  placeStandingLantern(170.8, 0.35, -50.8, { url: '/models/world/Lamp01.glb', armDir: 1, postH: 2.1 });
  addJapaneseKawaraRoof(167.0, 4.98, -54.0, 14.0, 9.6, { tiers: 2, openUpperGallery: true });
  placeGltfAsset('/models/south/bell_tower.glb', { x: 144.0, y: 0.14, z: -27.5, rotY: 0, targetHeight: 7.4, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/chinese_house.glb', { x: 135.5, y: 0.0, z: 6.8, rotY: Math.PI * 0.5, targetHeight: 6.2, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/feudal_timber_villa.glb', { x: 170.0, y: 0.0, z: 6.8, rotY: Math.PI * 0.5, targetHeight: 6.2, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/vermilion_sanctum.glb', { x: 192.0, y: 0.0, z: -38.0, rotY: -Math.PI * 0.5, targetHeight: 10.5, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/stone_dragon_pillar.glb', { x: 155.4, y: 0.32, z: -21.4, rotY: -Math.PI * 0.5, targetHeight: 4.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/stone_dragon_pillar.glb', { x: 155.4, y: 0.32, z: -16.6, rotY: -Math.PI * 0.5, targetHeight: 4.2, collide: 'box', colliderScale: 0.85 });

  // Imperial Skyline Keep Citadel Wings (Textured Feudal Castles & Pagodas — zero untextured white buildings!)
  addBoxVisual(136.0, 156.0, 0.0, 3.6, -68.0, -48.0, matStoneBlock, { tileSize: 3.2, solid: true });
  placeGltfAsset('/models/palace/tenshukaku_castle.glb', { x: 146.0, y: 3.6, z: -58.0, rotY: 0, targetHeight: 16.5, collide: 'box', colliderScale: 0.88 });
  addBoxVisual(178.0, 198.0, 0.0, 2.2, -66.0, -46.0, matStoneBlock, { tileSize: 3.0, solid: true });
  // Walkable Grand North Audience Hall on Dark Stone Citadel Plinth (replaces white-podium chinese-palace-hall.glb!)
  addBoxVisual(184.5, 191.5, 0.0, 1.1, -46.0, -44.2, matStoneBlock, { tileSize: 2.0, solid: true }); // Approach step
  addBoxVisual(180.0, 196.0, 2.18, 2.24, -64.0, -48.0, matParquet, { tileSize: 2.4, solid: true });
  for (const [cx, cz] of [[180.8, -63.2], [195.2, -63.2], [180.8, -48.8], [195.2, -48.8], [184.8, -48.8], [191.2, -48.8]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 2.24, z: cz, targetHeight: 0.2 });
    placeGltfAsset('/models/world/Column.glb', { x: cx, y: 2.24, z: cz, targetHeight: 4.9, collide: 'box', colliderScale: 0.72 });
  }
  addBoxVisual(183.0, 193.0, 2.24, 7.15, -62.2, -55.0, matPalacePlaster, { tileSize: 2.4, solid: true });
  addBoxVisual(185.6, 190.4, 2.6, 5.8, -55.1, -54.85, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(180.4, 195.6, 7.10, 7.45, -63.6, -48.4, matDarkWood, { tileSize: 2.4, solid: true });
  addJapaneseKawaraRoof(188.0, 7.45, -56.0, 17.8, 17.6, { tiers: 2, openUpperGallery: true });
  placeGltfAsset('/models/world/MainAltar.glb', { x: 188.0, y: 2.24, z: -53.2, rotY: 0, targetHeight: 1.65, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/world/Drum.glb', { x: 183.5, y: 2.24, z: -51.5, scale: 0.95, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/world/Drum.glb', { x: 192.5, y: 2.24, z: -51.5, scale: 0.95, collide: 'box', colliderScale: 0.88 });
  // Solid 3-Tiered East Tenshukaku Castle Keep (replaces torn japanese-castle-tower.glb cleanly!)
  addBoxVisual(190.0, 206.0, 0.0, 2.8, -28.0, -10.0, matStoneBlock, { tileSize: 3.2, solid: true });
  addBoxVisual(192.0, 204.0, 2.8, 7.2, -25.0, -13.0, matPalacePlaster, { tileSize: 2.6, solid: true });
  for (const [kx, kz] of [[192.2, -24.8], [203.8, -24.8], [192.2, -13.2], [203.8, -13.2]]) {
    addBoxVisual(kx - 0.28, kx + 0.28, 2.8, 7.2, kz - 0.28, kz + 0.28, matDarkWood, { tileSize: 1.6, solid: true });
  }
  addJapaneseKawaraRoof(198.0, 7.2, -19.0, 15.2, 15.2, { tiers: 2, openUpperGallery: true });
  placeGltfAsset('/models/palace/pagoda_palace.glb', { x: 145.0, y: 0.0, z: 6.8, rotY: Math.PI, targetHeight: 13.5, collide: 'box', colliderScale: 0.88 });

  // Feudal Crimson & Charred-Cedar Timber Doorway / Shoji Window Wall Placer (replaces white brick European arches!)
  function addPalaceArchModule(cx, cz, axis, kind) {
    const isX = axis === 'x';
    const xA = isX ? cx - 2.0 : cx - 0.28;
    const xB = isX ? cx + 2.0 : cx + 0.28;
    const zA = isX ? cz - 0.28 : cz - 2.0;
    const zB = isX ? cz + 0.28 : cz + 2.0;
    // Top timber lintel & eaves beam (always present y = 3.25..4.32)
    addBoxVisual(xA, xB, 3.25, 4.32, zA, zB, matDarkWood, { tileSize: 2.0, solid: true });
    if (kind === 'window') {
      // Lower cedar wainscot + upper warm Shoji lattice screen
      addBoxVisual(xA, xB, 0.32, 1.38, zA, zB, matPalacePlaster, { tileSize: 2.0, solid: true });
      for (const offset of [-1.82, 1.82]) {
        const pxA = isX ? cx + offset - 0.18 : cx - 0.32;
        const pxB = isX ? cx + offset + 0.18 : cx + 0.32;
        const pzA = isX ? cz - 0.32 : cz + offset - 0.18;
        const pzB = isX ? cz + 0.32 : cz + offset + 0.18;
        addBoxVisual(pxA, pxB, 0.32, 3.28, pzA, pzB, matCrimsonWood, { tileSize: 1.5, solid: true });
      }
      const sxA = isX ? cx - 1.64 : cx - 0.12;
      const sxB = isX ? cx + 1.64 : cx + 0.12;
      const szA = isX ? cz - 0.12 : cz - 1.64;
      const szB = isX ? cz + 0.12 : cz + 1.64;
      addBoxVisual(sxA, sxB, 1.38, 3.25, szA, szB, matShojiScreen, { tileSize: 1.85, solid: true });
    } else {
      // Open crimson-framed ceremonial palace portal (2.6m wide clear passage)
      for (const offset of [-1.65, 1.65]) {
        const jxA = isX ? cx + offset - 0.35 : cx - 0.34;
        const jxB = isX ? cx + offset + 0.35 : cx + 0.34;
        const jzA = isX ? cz - 0.34 : cz + offset - 0.35;
        const jzB = isX ? cz + 0.34 : cz + offset + 0.35;
        addBoxVisual(jxA, jxB, 0.32, 3.28, jzA, jzB, matCrimsonWood, { tileSize: 1.6, solid: true });
      }
      addBoxVisual(
        isX ? cx - 1.9 : cx - 0.36,
        isX ? cx + 1.9 : cx + 0.36,
        3.08,
        3.36,
        isX ? cz - 0.36 : cz - 1.9,
        isX ? cz + 0.36 : cz + 1.9,
        matCrimsonWood,
        { tileSize: 1.8, solid: false }
      );
    }
  }

  // MAIN WALKABLE 2-STOREY IMPERIAL PALACE (x = 158..186, z = -34..-4, 1F y=0.32, 2F y=4.62)
  addBoxVisual(156.5, 187.5, 0.0, 0.32, -35.5, -2.5, matStoneBlock, { tileSize: 2.8, solid: true }); // Palace plinth
  addBoxVisual(154.6, 156.5, 0.0, 0.24, -22.2, -15.8, matStoneBlock, { tileSize: 2.0, solid: true }); // Entry step

  // 3 Distinct Interior PBR Floors (y = 0.30..0.34)
  addBoxVisual(158.1, 185.8, 0.30, 0.34, -22.0, -12.0, matMarbleTile, { tileSize: 2.6, solid: true }); // Throne & Audience Hall
  addBoxVisual(158.1, 185.8, 0.30, 0.34, -33.8, -22.0, matParquet, { tileSize: 2.2, solid: true });    // North Banquet & Tea Wing
  addBoxVisual(158.1, 185.8, 0.30, 0.34, -12.0, -4.2, matTatami, { tileSize: 1.8, solid: true });      // South Shogun Bedchamber

  // Exterior Walls + Arched Entrances & Windows
  // West Facade (x = 158.0)
  addBoxVisual(157.72, 158.28, 0.32, 4.32, -34.0, -31.0, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(158.0, -29.0, 'z', 'window');
  addBoxVisual(157.72, 158.28, 0.32, 4.32, -27.0, -21.0, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(158.0, -19.0, 'z', 'door'); // MAIN PALACE ENTRANCE!
  addBoxVisual(157.72, 158.28, 0.32, 4.32, -17.0, -11.0, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(158.0, -9.0, 'z', 'window');
  addBoxVisual(157.72, 158.28, 0.32, 4.32, -7.0, -4.0, matPalacePlaster, { tileSize: 2.6 });

  // North Outer Wall (z = -34.0)
  addBoxVisual(158.0, 166.0, 0.32, 4.32, -34.28, -33.72, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(168.0, -34.0, 'x', 'window');
  addBoxVisual(170.0, 174.0, 0.32, 4.32, -34.28, -33.72, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(176.0, -34.0, 'x', 'window');
  addBoxVisual(178.0, 186.0, 0.32, 4.32, -34.28, -33.72, matPalacePlaster, { tileSize: 2.6 });

  // South Outer Wall (z = -4.0) with South Tea-Garden Exit Doorway
  addBoxVisual(158.0, 166.0, 0.32, 4.32, -4.28, -3.72, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(168.0, -4.0, 'x', 'window');
  addBoxVisual(170.0, 178.0, 0.32, 4.32, -4.28, -3.72, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(180.0, -4.0, 'x', 'door');
  addBoxVisual(182.0, 186.0, 0.32, 4.32, -4.28, -3.72, matPalacePlaster, { tileSize: 2.6 });

  // East Outer Wall (x = 186.0)
  addBoxVisual(185.72, 186.28, 0.32, 4.32, -34.0, -21.0, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(186.0, -19.0, 'z', 'window');
  addBoxVisual(185.72, 186.28, 0.32, 4.32, -17.0, -4.0, matPalacePlaster, { tileSize: 2.6 });

  // North Interior Partition Wall (z = -22.0, 2 open doorways Throne Hall <-> Banquet Hall)
  addBoxVisual(158.0, 164.0, 0.32, 4.32, -22.28, -21.72, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(166.0, -22.0, 'x', 'door');
  addBoxVisual(168.0, 175.0, 0.32, 4.32, -22.28, -21.72, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(177.0, -22.0, 'x', 'door');
  addBoxVisual(179.0, 186.0, 0.32, 4.32, -22.28, -21.72, matPalacePlaster, { tileSize: 2.6 });

  // South Interior Partition Wall (z = -12.0, open doorway Throne Hall <-> Shogun Bedchamber)
  addBoxVisual(158.0, 169.0, 0.32, 4.32, -12.28, -11.72, matPalacePlaster, { tileSize: 2.6 });
  addPalaceArchModule(171.0, -12.0, 'x', 'door');
  addBoxVisual(173.0, 186.0, 0.32, 4.32, -12.28, -11.72, matPalacePlaster, { tileSize: 2.6 });

  // ROOM 1: GRAND THRONE & AUDIENCE HALL FURNITURE
  addBoxVisual(177.8, 179.2, 0.34, 0.50, -21.0, -17.0, matCrimsonWood, { tileSize: 1.8, solid: true });
  addBoxVisual(179.2, 185.0, 0.34, 0.68, -21.0, -17.0, matCrimsonWood, { tileSize: 2.0, solid: true });
  placeGltfAsset('/models/palace/royal-throne-chair.glb', { x: 183.0, y: 0.68, z: -19.0, rotY: -Math.PI * 0.5, targetHeight: 2.35, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/edo_armor.glb', { x: 180.5, y: 0.68, z: -20.6, rotY: -Math.PI * 0.45, targetHeight: 1.95, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/edo_armor.glb', { x: 180.5, y: 0.68, z: -17.4, rotY: -Math.PI * 0.55, targetHeight: 1.95, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/katana_rack.glb', { x: 175.6, y: 0.34, z: -20.8, rotY: 0, targetHeight: 1.15, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/castle-candle-chandelier.glb', { x: 168.0, y: 2.75, z: -19.0, targetHeight: 1.55 });
  placeGltfAsset('/models/palace/castle-candle-chandelier.glb', { x: 178.0, y: 2.75, z: -19.0, targetHeight: 1.55 });
  placeGltfAsset('/models/palace/castle-banquet-bench.glb', { x: 172.0, y: 0.34, z: -15.2, rotY: 0, targetHeight: 0.56, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/chinese_screen_panels/chinese_screen_panels_1k.gltf', { x: 184.4, y: 0.68, z: -21.2, rotY: -Math.PI * 0.5, targetHeight: 2.1, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/antique_ceramic_vase_01/antique_ceramic_vase_01_1k.gltf', { x: 184.4, y: 0.68, z: -16.8, rotY: 0, targetHeight: 0.72, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/world/Signbook.glb', { x: 175.0, y: 0.92, z: -13.6, rotY: Math.PI, targetHeight: 0.45 });
  addBoxVisual(174.2, 175.8, 0.34, 0.92, -14.2, -13.0, matDarkWood, { tileSize: 1.6, solid: true });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 160.2, y: 0.34, z: -21.0, targetHeight: 0.55 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 160.2, y: 0.34, z: -17.0, targetHeight: 0.55 });
  registerLightAnchor(170.0, 3.2, -19.0, 0xffaa48, 5.4, 22, 1.3);
  registerLightAnchor(181.0, 3.2, -19.0, 0xffbe55, 5.8, 22, 1.3);

  // ROOM 2: NORTH IMPERIAL BANQUET & TEA WING
  placeGltfAsset('/models/dining_table/dining_table_1k.gltf', { x: 171.5, y: 0.34, z: -28.0, rotY: 0, targetHeight: 0.85, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: 171.5, y: 1.19, z: -28.0, rotY: 0.4, targetHeight: 0.16 });
  placeGltfAsset('/models/palace/castle-banquet-bench.glb', { x: 171.5, y: 0.34, z: -26.1, rotY: 0, targetHeight: 0.54, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/palace/castle-banquet-bench.glb', { x: 171.5, y: 0.34, z: -29.9, rotY: Math.PI, targetHeight: 0.54, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/ArmChair_01/ArmChair_01_1k.gltf', { x: 168.4, y: 0.34, z: -28.0, rotY: Math.PI * 0.5, targetHeight: 1.15, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/ArmChair_01/ArmChair_01_1k.gltf', { x: 174.6, y: 0.34, z: -28.0, rotY: -Math.PI * 0.5, targetHeight: 1.15, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/castle-candle-chandelier.glb', { x: 171.5, y: 2.75, z: -28.0, targetHeight: 1.55 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 183.5, y: 0.34, z: -32.2, targetHeight: 0.55 });
  registerLightAnchor(171.5, 3.2, -28.0, 0xffaa44, 5.2, 20, 1.35);

  // ROOM 3: SOUTH SHOGUN BEDCHAMBER & TREASURY
  placeGltfAsset('/models/GothicBed_01/GothicBed_01_1k.gltf', { x: 182.2, y: 0.34, z: -7.8, rotY: -Math.PI * 0.5, targetHeight: 1.95, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/GothicCabinet_01/GothicCabinet_01_1k.gltf', { x: 174.5, y: 0.34, z: -5.1, rotY: Math.PI, targetHeight: 2.3, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/GothicCommode_01/GothicCommode_01_1k.gltf', { x: 161.4, y: 0.34, z: -5.2, rotY: Math.PI, targetHeight: 1.2, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/ornate_mirror_01/ornate_mirror_01_1k.gltf', { x: 161.4, y: 1.56, z: -4.52, rotY: Math.PI, targetHeight: 1.35 });
  placeGltfAsset('/models/sofa_03/sofa_03_1k.gltf', { x: 169.0, y: 0.34, z: -9.8, rotY: 0, targetHeight: 0.92, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 183.8, y: 0.34, z: -10.6, rotY: -Math.PI * 0.7, targetHeight: 0.72, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 160.2, y: 0.34, z: -10.5, targetHeight: 0.55 });
  registerLightAnchor(172.0, 3.2, -7.8, 0xffaa44, 5.0, 18, 1.4);

  // Grand Hardwood Interior Staircase (x = 160.2..168.8, z = -15.4..-12.8, y = 0.34 -> 4.62)
  for (let si = 0; si < 10; si++) {
    const sx0 = 160.2 + si * 0.86;
    const sy1 = 0.34 + (si + 1) * 0.428;
    addBoxVisual(sx0, sx0 + 0.88, 0.34, sy1, -15.4, -12.8, matDarkWood, { tileSize: 1.6, solid: false });
  }
  colliders.push({ type: 'ramp', minX: 160.2, maxX: 168.8, minZ: -15.4, maxZ: -12.8, yStart: 0.34, yEnd: 4.62, axis: 'x', dir: 1, thickness: 0.42 });

  // 2nd Floor / Ceiling Slab (y = 4.32..4.62) with wide-open Stairwell Cutout + Kawara Eaves
  addBoxVisual(157.5, 186.5, 4.32, 4.62, -34.5, -16.0, matParquet, { tileSize: 2.6, solid: true });
  addBoxVisual(157.5, 186.5, 4.32, 4.62, -12.2, -3.5, matParquet, { tileSize: 2.6, solid: true });
  addBoxVisual(157.5, 159.5, 4.32, 4.62, -16.0, -12.2, matParquet, { tileSize: 2.0, solid: true });
  addBoxVisual(169.5, 186.5, 4.32, 4.62, -16.0, -12.2, matParquet, { tileSize: 2.6, solid: true });

  // 2nd-Floor Sky-Verandah Kawara Roof Eave, Balustrades & Crown Upper Gallery
  addBoxVisual(156.4, 157.6, 4.28, 4.78, -35.6, -2.4, matPalaceRoofTile, { tileSize: 2.2, solid: true });
  addBoxVisual(186.4, 187.6, 4.28, 4.78, -35.6, -2.4, matPalaceRoofTile, { tileSize: 2.2, solid: true });
  addBoxVisual(156.4, 187.6, 4.28, 4.78, -35.6, -34.4, matPalaceRoofTile, { tileSize: 2.2, solid: true });
  addBoxVisual(156.4, 187.6, 4.28, 4.78, -3.6, -2.4, matPalaceRoofTile, { tileSize: 2.2, solid: true });
  // Verandah perimeter wooden balustrades + handrail posts (front open sky terrace) + rear Sanctuary columns supporting 2F Crown
  addBoxVisual(157.6, 158.1, 4.62, 5.42, -34.0, -4.0, matCrimsonWood, { tileSize: 2.0, solid: true });
  addBoxVisual(157.6, 186.4, 4.62, 5.42, -34.4, -33.9, matCrimsonWood, { tileSize: 2.0, solid: true });
  addBoxVisual(157.6, 186.4, 4.62, 5.42, -4.1, -3.6, matCrimsonWood, { tileSize: 2.0, solid: true });
  for (const [vx, vz] of [[158.1, -33.8], [158.1, -22.0], [158.1, -12.0], [158.1, -4.2]]) {
    addBoxVisual(vx - 0.25, vx + 0.25, 4.62, 5.65, vz - 0.25, vz + 0.25, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  for (const [vx, vz] of [[172.0, -33.5], [172.0, -4.5], [185.6, -33.5], [185.6, -4.5]]) {
    addBoxVisual(vx - 0.35, vx + 0.35, 4.62, 8.2, vz - 0.35, vz + 0.35, matCrimsonWood, { tileSize: 1.8, solid: true });
  }
  addBoxVisual(171.4, 186.6, 8.2, 8.65, -34.2, -3.8, matPalaceRoofTile, { tileSize: 2.4, solid: true });
  addJapaneseKawaraRoof(179.0, 8.65, -19.0, 17.6, 32.8, { tiers: 2, openUpperGallery: true });
  placeStandingLantern(163.5, 4.62, -26.0, { url: '/models/world/Lamp03.glb', armDir: 1, postH: 2.4 });
  placeStandingLantern(163.5, 4.62, -7.0, { url: '/models/world/Lamp03.glb', armDir: 1, postH: 2.4 });

  // Expanded East & South Fortified Palace Ward: Temples, Hot-Spring Bathhouse, Samurai Houses & Gardens (x = 138..245, z = -66..35)
  addBoxVisual(219.0, 242.0, 0.0, 0.22, -66.0, -46.0, matMarbleTile, { tileSize: 2.6, solid: true });
  placeGltfAsset('/models/palace/citadel_keep.glb', { x: 230.0, y: 0.22, z: -56.0, rotY: -Math.PI * 0.5, targetHeight: 11.5, collide: 'box', colliderScale: 0.88 });
  addBoxVisual(219.0, 243.0, 0.0, 0.25, -42.0, -24.0, matStoneBlock, { tileSize: 2.6, solid: true });
  placeGltfAsset('/models/south/onsen_bathhouse.glb', { x: 231.0, y: 0.25, z: -33.0, rotY: -Math.PI * 0.5, targetHeight: 5.2, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/rustic_wooden_shelter.glb', { x: 238.0, y: 0.0, z: -11.5, rotY: Math.PI, targetHeight: 5.0, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/samurai_townhouse.glb', { x: 229.0, y: 0.0, z: -4.0, rotY: -Math.PI * 0.5, targetHeight: 6.2, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/bamboo_retreat_house.glb', { x: 229.0, y: 0.0, z: 18.0, rotY: -Math.PI * 0.5, targetHeight: 6.6, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/house_traditional.glb', { x: 202.0, y: 0.0, z: 22.0, rotY: Math.PI, targetHeight: 6.0, collide: 'box', colliderScale: 0.88 });
  addBoxVisual(156.0, 168.0, 0.0, 0.35, 19.0, 29.5, matStoneBlock, { tileSize: 2.4, solid: true });
  // Walkable South-Ward Sacred Temple Pavilion (replaces torn southern_temple.glb!)
  addBoxVisual(157.0, 167.0, 0.33, 0.40, 20.0, 28.5, matParquet, { tileSize: 2.2, solid: true });
  for (const [cx, cz] of [[157.4, 20.4], [166.6, 20.4], [157.4, 28.0], [166.6, 28.0]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.40, z: cz, targetHeight: 0.18 });
    placeGltfAsset('/models/world/Column.glb', { x: cx, y: 0.40, z: cz, targetHeight: 4.55, collide: 'box', colliderScale: 0.72 });
  }
  addBoxVisual(160.2, 163.8, 0.40, 4.95, 25.0, 27.6, matPalacePlaster, { tileSize: 2.0, solid: true });
  addBoxVisual(160.6, 163.4, 0.90, 3.60, 24.88, 25.05, matShojiScreen, { tileSize: 1.6, solid: false });
  addBoxVisual(157.0, 167.0, 4.90, 5.22, 20.0, 28.5, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(162.0, 5.22, 24.2, 12.2, 10.6, { tiers: 2, openUpperGallery: true });
  placeGltfAsset('/models/world/MainAltar.glb', { x: 162.0, y: 0.40, z: 22.8, rotY: Math.PI, targetHeight: 1.45, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/south/feudal_kura.glb', { x: 142.0, y: 0.0, z: 24.0, rotY: Math.PI * 0.5, targetHeight: 6.2, collide: 'box', colliderScale: 0.88 });
  for (const [tx, tz, tr] of [
    [217.5, -56.0, 0.4],
    [244.5, -45.0, 1.2],
    [218.0, 6.0, 2.1],
    [244.0, 28.0, -0.7],
    [174.0, 26.0, 0.8],
    [150.0, -40.0, 1.5],
  ]) {
    placeGltfAsset('/models/world/Tree_01_Art.glb', { x: tx, y: 0.0, z: tz, rotY: tr, scale: 1.05, collide: 'trunk' });
  }
  placeStandingLantern(216.0, 0.0, -14.5, { url: '/models/world/Lamp02.glb', armDir: 1, postH: 2.4 });
  placeStandingLantern(216.0, 0.0, 10.0, { url: '/models/world/Lamp02.glb', armDir: 1, postH: 2.4 });
  placeStandingLantern(181.0, 0.0, 34.0, { url: '/models/world/Lamp01.glb', armDir: 1, postH: 2.3 });
  placeStandingLantern(187.0, 0.0, 34.0, { url: '/models/world/Lamp01.glb', armDir: -1, postH: 2.3 });

  // -------------------------------------------------------
  // 10.9 SECTION 9 — SOUTHERN COASTAL PORT, AUTUMN MAPLE SANCTUARY & LAGOON STILT VILLAGE (X: -66..+88, Z: +70..+132)
  // -------------------------------------------------------
  // Main Southern Gateway & Stone Flagstone Road framing Lagoon Shores cleanly (zero road inside pond!)
  addStoneRoad(-1.8, 1.8, 68.0, 92.0, 'x', 0.055);
  addStoneRoad(-42.0, 11.6, 80.5, 84.0, 'z', 0.055);    // West Southern Avenue stops cleanly at West shore
  addStoneRoad(8.4, 11.6, 73.6, 89.6, 'x', 0.055);      // West Lagoon Bank Promenade (North half)
  addStoneRoad(8.4, 11.6, 94.4, 115.6, 'x', 0.055);     // West Lagoon Bank Promenade (South half, clears Stilt deck)
  addStoneRoad(11.6, 54.0, 112.4, 115.6, 'z', 0.055);   // South Lagoon Promenade linking West shore -> East Port Quay
  placeGltfAsset('/models/south/stone_passage.glb', { x: 0.0, y: 0.0, z: 75.5, rotY: 0, targetHeight: 4.8, collide: 'trimesh' });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: -3.2, y: 0.0, z: 72.0, rotY: 0, targetHeight: 2.35, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 3.2, y: 0.0, z: 72.0, rotY: 0, targetHeight: 2.35, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/world/Fence_01_Post_Art.glb', { x: -5.4, y: 0.0, z: 72.0, rotY: 0, scale: 1.0, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/world/Fence_01_Art.glb', { x: -7.2, y: 0.0, z: 72.0, rotY: 0, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Fence01.glb', { x: 7.2, y: 0.0, z: 72.0, rotY: 0, scale: 0.85, collide: 'box', colliderScale: 0.9 });

  // Southern Jade Market Lagoon (x = 12..54, z = 74..112) + Buoyant Rafts + Wildlife
  createWaterPlane(42.0, 38.0, 33.0, 0.04, 93.0);
  addBoxVisual(11.6, 54.4, 0, 0.14, 73.6, 74.1, matStoneBlock, { tileSize: 2.2, solid: false });
  addBoxVisual(11.6, 54.4, 0, 0.14, 111.9, 112.4, matStoneBlock, { tileSize: 2.2, solid: false });
  addFloatingRaft(24.0, 88.0, 2.2, 3.0, 0.25, true);
  addFloatingRaft(31.0, 96.5, 2.4, 3.2, -0.35, true);
  spawnFloatingDuck(29.0, 84.5, 0.7, 0.3, false);
  spawnFloatingDuck(36.0, 102.0, -1.2, 1.5, true);
  spawnFloatingDuck(38.0, 100.5, -0.5, 2.6, false);
  spawnSwimmingFish('/models/palace/guppy_fish.glb', { cx: 26.0, cz: 95.0, radiusX: 3.4, radiusZ: 2.6, depth: -0.68, speed: 0.72, phase: 0.4, targetHeight: 0.30 });
  spawnSwimmingFish('/models/palace/tuna_fish.glb', { cx: 40.0, cz: 86.0, radiusX: 4.5, radiusZ: 3.5, depth: -0.82, speed: 0.45, phase: 2.2, targetHeight: 0.48 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 34.0, cz: 91.0, radiusX: 4.2, radiusZ: 3.2, depth: -0.54, speed: 0.55, phase: 1.1, targetHeight: 0.38 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 28.0, cz: 86.0, radiusX: 3.6, radiusZ: 2.8, depth: -0.60, speed: 0.62, phase: 3.4, targetHeight: 0.36 });
  placeGltfAsset('/models/palace/turtle.glb', { x: 14.2, y: 0.06, z: 81.5, rotY: 0.8, targetHeight: 0.30, collide: 'none' });

  // Stilt Lagoon Sanctuary + Plank Causeway + Stepping Stones
  addBoxVisual(15.2, 20.8, -1.75, 0.35, 89.2, 94.8, matStoneBlock, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/south/timber_stilt_house.glb', { x: 18.0, y: 0.35, z: 92.0, rotY: -Math.PI * 0.5, targetHeight: 5.8, collide: 'box', colliderScale: 0.88 });
  addBoxVisual(6.0, 15.2, -0.25, 0.36, 90.6, 93.4, matDarkWood, { tileSize: 2.0, solid: true });
  placeGltfAsset('/models/world/WoodenPlank01.glb', { x: 8.5, y: 0.36, z: 92.0, rotY: 0, scale: 1.0 });
  placeGltfAsset('/models/world/WoodenPlank02.glb', { x: 11.2, y: 0.36, z: 92.0, rotY: 0.04, scale: 1.0 });
  placeGltfAsset('/models/world/WoodenPlank03.glb', { x: 13.8, y: 0.36, z: 92.0, rotY: -0.04, scale: 1.0 });
  for (const [sx, sz] of [[24.5, 102.0], [29.5, 104.5], [35.0, 105.0], [41.5, 104.0], [48.5, 102.5]]) {
    addBoxVisual(sx - 0.72, sx + 0.72, -1.75, 0.02, sz - 0.72, sz + 0.72, matStoneBlock, { tileSize: 1.6, solid: true });
    placeGltfAsset(sx % 2 > 0.5 ? '/models/world/Stone01.glb' : '/models/world/Stone02.glb', { x: sx, y: 0.0, z: sz, rotY: sx * 0.5, scale: 0.72, collide: 'box', colliderScale: 0.9 });
  }

  // West Wing: Autumn Maple Sanctuary & Authentic Feudal Village (grand_imperial_temple.glb replaces white shrine.glb!)
  addBoxVisual(-31.5, -19.5, 0.0, 0.35, 88.0, 99.5, matStoneBlock, { tileSize: 2.4, solid: true });
  placeGltfAsset('/models/palace/grand_imperial_temple.glb', { x: -24.4, y: 0.35, z: 93.8, rotY: 0, targetHeight: 7.4, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: -21.2, y: 0.35, z: 88.8, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: -29.8, y: 0.35, z: 88.8, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  addBoxVisual(-53.0, -39.0, 0.0, 0.55, 81.0, 95.0, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(-39.0, -37.0, 0.0, 0.28, 85.0, 91.0, matStoneBlock, { tileSize: 2.0, solid: true });
  placeGltfAsset('/models/palace/vermilion_sanctum.glb', { x: -46.0, y: 0.55, z: 88.0, rotY: Math.PI * 0.5, targetHeight: 9.2, collide: 'box', colliderScale: 0.88 });

  // Building Step 3: Southern Autumn Maple Sanctuary Compound Boundary Wall (Hei enclosure around both shrines)
  addCompoundBoundaryWall(-54.2, -53.6, 79.4, 96.8, 'temple'); // West wall behind Vermilion Sanctum
  addCompoundBoundaryWall(-53.6, -37.2, 79.4, 80.0, 'temple'); // North-West border above Vermilion Sanctum
  addCompoundBoundaryWall(-34.6, -28.6, 84.6, 85.2, 'temple'); // North front West wing (grand temple)
  addCompoundBoundaryWall(-22.4, -13.9, 84.6, 85.2, 'temple'); // North front East wing (grand temple)
  addCompoundBoundaryWall(-14.5, -13.9, 85.2, 103.2, 'temple'); // East boundary wall (clears wide temple eaves)
  addCompoundBoundaryWall(-34.8, -13.9, 102.6, 103.2, 'temple'); // South back wall (grand temple)
  addCompoundBoundaryWall(-54.2, -34.2, 96.2, 96.8, 'temple'); // South back wall (vermilion sanctum)
  addCompoundBoundaryWall(-34.8, -34.2, 96.8, 102.6, 'temple'); // Connecting step wall
  for (const [px, pz] of [[-53.9, 79.7], [-37.2, 79.7], [-53.9, 96.5], [-34.5, 84.9], [-28.6, 84.9], [-22.4, 84.9], [-14.2, 84.9], [-14.2, 102.9], [-34.5, 102.9]]) {
    addBoxVisual(px - 0.40, px + 0.40, 0, 3.35, pz - 0.40, pz + 0.40, matStoneBlock, { tileSize: 1.8, solid: true });
  }
  placeGltfAsset('/models/south/torii_gate.glb', { x: -25.5, y: 0.0, z: 84.8, rotY: Math.PI * 0.5, targetHeight: 4.8, collide: 'trimesh' });
  placeGltfAsset('/models/south/onsen_bathhouse.glb', { x: -56.0, y: 0.0, z: 109.0, rotY: Math.PI * 0.5, targetHeight: 4.6, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/house_traditional.glb', { x: -21.0, y: 0.0, z: 114.0, rotY: Math.PI, targetHeight: 6.0, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/south/feudal_kura.glb', { x: -38.0, y: 0.0, z: 113.0, rotY: Math.PI * 0.92, targetHeight: 6.2, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/south/japanese_set.glb', { x: -16.8, y: 0.0, z: 72.5, rotY: 0.2, targetHeight: 2.5, collide: 'box', colliderScale: 0.88 });

  // Walkable Enterable Southern Relic Guildhall (timber columns + flush parquet + Kawara roof)
  addBoxVisual(-12.5, -1.5, 0.0, 0.25, 97.5, 108.5, matStoneBlock, { tileSize: 2.4, solid: true });
  addBoxVisual(-12.0, -2.0, 0.24, 0.30, 98.0, 108.0, matParquet, { tileSize: 2.2, solid: true });
  placeGltfAsset('/models/world/Carpet02.glb', { x: -7.0, y: 0.30, z: 103.0, rotY: 0, scale: 1.8 });
  placeGltfAsset('/models/world/Table02.glb', { x: -7.0, y: 0.30, z: 105.0, rotY: 0, targetHeight: 0.88, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/SmallBarrel_Art.glb', { x: -10.8, y: 0.30, z: 106.2, targetHeight: 0.85, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/world/Brick_Step_01_Art.glb', { x: -7.0, y: 0.0, z: 96.6, rotY: 0, targetHeight: 0.28, collide: 'box', colliderScale: 0.92 });
  addBoxVisual(-12.3, -11.7, 0.25, 3.65, 97.7, 108.3, matPalacePlaster, { tileSize: 2.4 });
  addBoxVisual(-2.3, -1.7, 0.25, 3.65, 97.7, 108.3, matPalacePlaster, { tileSize: 2.4 });
  addBoxVisual(-12.3, -1.7, 0.25, 3.65, 107.7, 108.3, matPalacePlaster, { tileSize: 2.4 });
  addBoxVisual(-12.3, -8.6, 0.25, 3.65, 97.7, 98.3, matPalacePlaster, { tileSize: 2.4 });
  addBoxVisual(-5.4, -1.7, 0.25, 3.65, 97.7, 98.3, matPalacePlaster, { tileSize: 2.4 });
  // Cedar corner timber framing + doorway posts
  for (const [gx, gz] of [[-12.1, 97.9], [-1.9, 97.9], [-12.1, 108.1], [-1.9, 108.1], [-8.6, 97.9], [-5.4, 97.9]]) {
    addBoxVisual(gx - 0.25, gx + 0.25, 0.25, 3.7, gz - 0.25, gz + 0.25, matDarkWood, { tileSize: 1.5, solid: true });
  }
  addColliderBox(-7.0, 3.05, 98.0, 3.2, 0.6, 0.6);
  addBoxVisual(-8.6, -5.4, 3.05, 3.65, 97.7, 98.3, matCrimsonWood, { tileSize: 1.8, solid: false });
  addBoxVisual(-12.6, -1.4, 3.65, 4.05, 97.4, 108.6, matDarkWood, { tileSize: 2.4, solid: true });
  addJapaneseKawaraRoof(-7.0, 4.05, 103.0, 12.6, 12.6, { tiers: 1 });
  registerLightAnchor(-7.0, 2.8, 103.0, 0xffaa48, 5.2, 18, 1.35);

  // Crimson Maple Trees (low-draw-call 2-primitive maple_tree.glb!), Boulders & Traditional Coastal Maritime Port
  for (const [mx, mz, h] of [[-12.5, 79.0, 6.2], [-34.0, 77.0, 6.8], [-55.0, 81.0, 6.5], [-46.0, 118.0, 6.4], [5.5, 108.0, 6.0]]) {
    placeGltfAsset('/models/south/maple_tree.glb', { x: mx, y: 0.0, z: mz, rotY: mx * 0.4, targetHeight: h, collide: 'trunk' });
  }
  // Natural mossy coastal boulders replacing stylized neon-purple rocks in Section 9
  for (const [rn, rx, rz, ry, h] of [
    ['rock_moss_set_01_rock02', -58.0, 92.0, 0.5, 2.8],
    ['rock_moss_set_02_rock08', -32.0, 121.0, 1.4, 2.2],
    ['rock_moss_set_01_rock05', 8.5, 119.5, 2.1, 2.4],
    ['rock_moss_set_02_rock10', 46.0, 120.0, -0.7, 2.5],
    ['rock_moss_set_01_rock03', -16.0, 124.0, 0.9, 2.6],
  ]) {
    placeMossBoulder(rn, { x: rx, y: -0.22, z: rz, rotY: ry, targetHeight: h, collide: 'voxel' });
  }

  // East Wing: Feudal Timber Coastal Port, Bell Watchtower, Kura Storehouse & Moored Samurai Kobaya
  addBoxVisual(54.0, 74.0, 0.0, 0.35, 76.0, 120.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(48.0, 54.0, 0.20, 0.36, 84.0, 96.0, matDarkWood, { tileSize: 2.0, solid: true });
  placeGltfAsset('/models/modular_wooden_pier/modular_wooden_pier_1k.gltf', { x: 51.0, y: -3.25, z: 90.0, rotY: Math.PI * 0.5, targetHeight: 5.2 });
  placeSamuraiShip(41.5, 86.5, -0.35, { scale: 1.15, buoyant: true });
  placeGltfAsset('/models/south/bell_tower.glb', { x: 61.5, y: 0.35, z: 86.5, rotY: -Math.PI * 0.5, targetHeight: 7.4, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/south/feudal_kura.glb', { x: 66.5, y: 0.35, z: 112.0, rotY: -Math.PI * 0.5, targetHeight: 6.4, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/south/torii_gate.glb', { x: 54.2, y: 0.35, z: 103.5, rotY: Math.PI * 0.5, targetHeight: 4.5, collide: 'voxel' });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 57.5, y: 0.35, z: 97.5, rotY: 0.3, targetHeight: 0.92, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 59.0, y: 0.35, z: 98.5, rotY: -0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 55.2, y: 0.35, z: 93.0, rotY: -Math.PI * 0.5, targetHeight: 1.0, collide: 'box', colliderScale: 0.9 });
  // Natural Southern Coastal Cliff Outcrops framed with boulders & vegetation (zero naked standalone blocks)
  placeGltfAsset('/models/south/mossy_rock_wall.glb', { x: 14.0, y: -0.45, z: 127.0, rotY: 0, targetHeight: 6.8, collide: 'box', colliderScale: 0.88 });
  placeMossBoulder('rock_moss_set_01_rock02', { x: 8.5, y: -0.25, z: 126.5, rotY: 0.7, targetHeight: 3.1, collide: 'voxel' });
  placeMossBoulder('rock_moss_set_01_rock04', { x: 19.5, y: -0.25, z: 126.2, rotY: -0.5, targetHeight: 2.8, collide: 'voxel' });
  placeGltfAsset('/models/south/mossy_rock_wall.glb', { x: -24.0, y: -0.45, z: 127.5, rotY: 0.25, targetHeight: 6.6, collide: 'box', colliderScale: 0.88 });
  placeMossBoulder('rock_moss_set_02_rock09', { x: -18.5, y: -0.25, z: 127.0, rotY: 1.1, targetHeight: 2.8, collide: 'voxel' });
  placeStandingLantern(53.5, 0.35, 96.0, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.6 });

  // -------------------------------------------------------
  // 10.10 SECTION 10 — SOUTH-EAST IMPERIAL NAVAL BAY, SHIPWRIGHT ARSENAL & CLIFF GUARDIAN CITADEL (x = 76..266, z = 46..134)
  // -------------------------------------------------------
  // Deep South-East Naval Cove + Floating Escort Ships, Wildlife & Pontoon Rafts
  createWaterPlane(90.0, 52.0, 129.0, 0.04, 92.0);
  placeSamuraiShip(128.0, 92.0, 0.42, { scale: 1.32, buoyant: true });
  placeSamuraiShip(98.0, 102.0, -0.48, { scale: 1.12, buoyant: true });
  addFloatingRaft(154.0, 88.0, 2.4, 3.2, -0.25, true);
  addFloatingRaft(142.0, 96.0, 2.4, 3.0, 0.2, true);
  spawnFloatingDuck(148.0, 79.0, 0.6, 0.4, true);
  spawnFloatingDuck(116.0, 82.0, -1.3, 2.0, false);
  spawnSwimmingFish('/models/palace/tuna_fish.glb', { cx: 138.0, cz: 102.0, radiusX: 5.5, radiusZ: 4.5, depth: -0.78, speed: 0.46, phase: 0.7, targetHeight: 0.48 });
  spawnSwimmingFish('/models/palace/tuna_fish.glb', { cx: 112.0, cz: 92.0, radiusX: 5.2, radiusZ: 4.2, depth: -0.82, speed: 0.42, phase: 2.9, targetHeight: 0.50 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 150.0, cz: 82.0, radiusX: 4.2, radiusZ: 3.4, depth: -0.56, speed: 0.54, phase: 1.5, targetHeight: 0.38 });
  spawnBird({ mode: 'perch', x: 148.0, y: 0.44, z: 64.5, rotY: 0.3, targetHeight: 0.34, hop: false });
  spawnBird({ mode: 'fly', cx: 134.0, cy: 11.0, cz: 88.0, radiusX: 14.0, radiusZ: 10.0, speed: 0.46, phase: 0.8, targetHeight: 0.46 });
  spawnBird({ mode: 'fly', cx: 134.0, cy: 11.8, cz: 88.0, radiusX: 12.0, radiusZ: 8.5, speed: 0.52, phase: 3.5, targetHeight: 0.44 });

  // Connecting Stone Boulevards linking Imperial Palace South Gate, Southern Coastal Port & Cliff Citadel
  addStoneRoad(182.0, 186.0, 50.0, 126.0, 'x', 0.055);
  addStoneRoad(74.0, 246.0, 122.0, 125.6, 'z', 0.055);
  addStoneRoad(186.0, 224.0, 82.0, 85.5, 'z', 0.055);

  // Imperial Naval Shipwright Dockyard & Artillery Wharf (x = 138..174, z = 48..79)
  addBoxVisual(138.0, 174.0, 0.0, 0.44, 48.0, 65.5, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(152.0, 158.0, 0.25, 0.45, 65.5, 79.0, matDarkWood, { tileSize: 2.0, solid: true });
  placeGltfAsset('/models/modular_wooden_pier/modular_wooden_pier_1k.gltf', { x: 155.0, y: -3.15, z: 72.5, rotY: 0, targetHeight: 5.2 });
  placeGltfAsset('/models/palace/feudal_timber_villa.glb', { x: 147.0, y: 0.44, z: 55.5, rotY: Math.PI, targetHeight: 5.8, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 166.5, y: 0.44, z: 62.5, rotY: Math.PI, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 169.5, y: 0.44, z: 57.5, rotY: -0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 160.5, y: 0.44, z: 55.0, rotY: 0.1, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/seadogs_compass/seadogs_compass_1k.gltf', { x: 160.5, y: 1.22, z: 55.0, rotY: 0.3, targetHeight: 0.24 });
  placeStandingLantern(152.6, 0.45, 69.0, { url: '/models/world/Lamp04.glb', armDir: 1, postH: 2.4 });
  placeStandingLantern(157.4, 0.45, 76.5, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.4 });

  // South-East Coastal Hamlet, Giant Oak Grove & Multi-Tier Emerald Cliff Bull Sanctuary (x = 188..262, z = 54..130)
  placeGltfAsset('/models/palace/forest_cottage.glb', { x: 204.0, y: 0.0, z: 62.0, rotY: -Math.PI * 0.5, targetHeight: 5.8, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/samurai_townhouse.glb', { x: 204.0, y: 0.0, z: 104.0, rotY: Math.PI, targetHeight: 6.2, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/bamboo_retreat_house.glb', { x: 226.0, y: 0.0, z: 110.0, rotY: Math.PI * 0.75, targetHeight: 6.4, collide: 'box', colliderScale: 0.88 });
  for (const [ox, oz, ry] of [[194.5, 92.0, 0.4], [246.0, 58.0, -0.8], [216.0, 118.0, 1.3]]) {
    placeGltfAsset('/models/palace/ancient_oak_tree.glb', { x: ox, y: 0.0, z: oz, rotY: ry, targetHeight: 11.2, collide: 'trunk' });
  }
  placeGltfAsset('/models/south/maple_tree.glb', { x: 194.0, y: 0.0, z: 74.0, rotY: 0.6, targetHeight: 6.4, collide: 'trunk' });

  // Two-Tier Emerald Cliff Plateau + Open Crimson Sacred Bull Canopy (x = 224..256, z = 74..98)
  addBoxVisual(224.0, 256.0, 0.0, 1.8, 74.0, 98.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(232.0, 252.0, 1.8, 3.6, 78.0, 94.0, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(221.0, 224.0, 0.0, 0.95, 81.5, 86.0, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(228.0, 232.0, 1.8, 2.75, 81.5, 86.0, matStoneBlock, { tileSize: 2.0, solid: true });
  for (const [cx, cz] of [[237.5, 81.5], [246.5, 81.5], [237.5, 90.5], [246.5, 90.5]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 3.6, z: cz, targetHeight: 0.18 });
    placeGltfAsset('/models/world/Column.glb', { x: cx, y: 3.6, z: cz, targetHeight: 5.4, collide: 'box', colliderScale: 0.72 });
  }
  addBoxVisual(237.0, 247.0, 8.9, 9.2, 81.0, 91.0, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(242.0, 9.2, 86.0, 11.8, 11.4, { tiers: 1 });
  placeGltfAsset('/models/palace/goshingyu_statue.glb', { x: 242.0, y: 3.6, z: 86.0, rotY: -Math.PI * 0.5, targetHeight: 3.1, collide: 'box', colliderScale: 0.88 });
  placeStandingLantern(234.5, 3.6, 81.0, { url: '/models/world/Lamp02.glb', armDir: -1, postH: 2.3 });
  placeStandingLantern(234.5, 3.6, 91.0, { url: '/models/world/Lamp02.glb', armDir: -1, postH: 2.3 });
  registerLightAnchor(242.0, 5.4, 86.0, 0xffaa44, 5.4, 20, 1.35);

  // Full 360-degree South-East Coastal Cliffs framing the frontier cleanly
  for (const [cx, cz, ry, h] of [[260.0, 86.0, -1.5, 7.0], [254.0, 116.0, -0.8, 6.4], [222.0, 129.0, 0.2, 5.8], [186.0, 130.0, -0.2, 5.4]]) {
    placeFullCliffOutcrop(cx, cz, ry, h);
  }

  // -------------------------------------------------------
  // 10.11 SECTION 11 — SOUTH-WEST ANCIENT WOODLAND, WILDLIFE DEER MEADOW & LANTERN PAGODA SHRINE (x = -172..-70, z = 46..132)
  // -------------------------------------------------------
  addStoneRoad(-89.8, -86.2, 58.0, 86.0, 'x', 0.055);
  addStoneRoad(-136.5, -86.2, 84.2, 87.6, 'z', 0.055);
  placeGltfAsset('/models/south/west_shrine_torii.glb', { x: -112.0, y: 0.0, z: 85.9, rotY: 0, targetHeight: 5.4, collide: 'voxel' });

  // Ancient Lantern Pagoda Sanctuary Dais & Carved Stone Toro Lanterns
  addBoxVisual(-151.5, -136.5, 0.0, 0.45, 78.5, 93.5, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(-136.5, -134.5, 0.0, 0.24, 83.5, 88.5, matStoneBlock, { tileSize: 2.0, solid: true });
  placeGltfAsset('/models/south/wooden_lamp_pagoda.glb', { x: -144.5, y: 0.45, z: 86.0, rotY: Math.PI * 0.5, targetHeight: 6.8, collide: 'box', colliderScale: 0.85 });
  spawnBird({ mode: 'perch', x: -139.5, y: 0.45, z: 84.0, rotY: 1.1, targetHeight: 0.34, hop: true });
  spawnBird({ mode: 'perch', x: -139.5, y: 0.45, z: 88.0, rotY: 2.0, targetHeight: 0.34, hop: false });
  spawnBird({ mode: 'fly', cx: -126.0, cy: 8.8, cz: 86.0, radiusX: 11.5, radiusZ: 8.5, speed: 0.48, phase: 0.5, targetHeight: 0.46 });
  spawnBird({ mode: 'fly', cx: -126.0, cy: 9.6, cz: 86.0, radiusX: 9.5, radiusZ: 7.5, speed: 0.54, phase: 3.3, targetHeight: 0.44 });
  placeGltfAsset('/models/south/carved_stone_lantern.glb', { x: -138.0, y: 0.45, z: 81.5, rotY: Math.PI * 0.5, targetHeight: 2.6, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/carved_stone_lantern.glb', { x: -138.0, y: 0.45, z: 90.5, rotY: Math.PI * 0.5, targetHeight: 2.6, collide: 'box', colliderScale: 0.85 });
  registerLightAnchor(-144.0, 3.2, 86.0, 0xff9f44, 5.4, 22, 1.35);

  // Building Step 4: SW Lantern Pagoda Shrine Compound Boundary Wall (Hei enclosure + East Torii portal)
  addCompoundBoundaryWall(-153.2, -152.6, 77.2, 94.8, 'temple'); // West rear wall behind shrine dais
  addCompoundBoundaryWall(-152.6, -135.2, 77.2, 77.8, 'temple'); // North boundary wall
  addCompoundBoundaryWall(-152.6, -135.2, 94.2, 94.8, 'temple'); // South boundary wall
  addCompoundBoundaryWall(-135.8, -135.2, 77.8, 82.6, 'temple'); // East front North wing
  addCompoundBoundaryWall(-135.8, -135.2, 89.4, 94.2, 'temple'); // East front South wing
  for (const [px, pz] of [[-152.9, 77.5], [-135.5, 77.5], [-152.9, 94.5], [-135.5, 94.5], [-135.5, 82.6], [-135.5, 89.4]]) {
    addBoxVisual(px - 0.40, px + 0.40, 0, 3.35, pz - 0.40, pz + 0.40, matStoneBlock, { tileSize: 1.8, solid: true });
  }
  placeGltfAsset('/models/south/torii_gate.glb', { x: -134.2, y: 0.0, z: 86.0, rotY: 0, targetHeight: 4.8, collide: 'trimesh' });

  // Forest Cottages, Meadow Barn & Retreat Lodge
  placeGltfAsset('/models/palace/forest_cottage.glb', { x: -134.0, y: 0.0, z: 56.0, rotY: 0.35, targetHeight: 5.8, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/bamboo_retreat_house.glb', { x: -148.0, y: 0.0, z: 114.0, rotY: Math.PI * 0.25, targetHeight: 6.4, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/palace/rustic_wooden_shelter.glb', { x: -104.0, y: 0.0, z: 114.0, rotY: -0.45, targetHeight: 5.0, collide: 'box', colliderScale: 0.88 });

  // Sika Deer Wildlife Glade & Wildflowers (unused Flower_01_a, Flower_02_a_Art, DeerArmature)
  for (const [dx, dz, dy] of [[-126.0, 103.0, 0.5], [-130.5, 107.0, -0.8], [-119.5, 67.0, 2.2]]) {
    placeGltfAsset('/models/south/sika_deer.glb', { x: dx, y: 0.0, z: dz, rotY: dy, targetHeight: 1.55, collide: 'box', colliderScale: 0.82 });
  }
  for (const [fx, fz, url] of [
    [-124.0, 99.0, '/models/world/Flower_01_a.glb'],
    [-128.5, 101.0, '/models/world/Flower_02_a_Art.glb'],
    [-122.0, 72.0, '/models/world/Flower_01_a.glb'],
    [-133.0, 80.0, '/models/world/Flower_02_a_Art.glb'],
    [-133.0, 92.0, '/models/world/Flower_02_a_Art.glb'],
  ]) {
    placeGltfAsset(url, { x: fx, y: 0.0, z: fz, rotY: fx * 0.3, targetHeight: 0.45, collide: 'none' });
  }

  // Ancient Woodland Gnarled Oaks, Crimson Maples & West Ridge Cliffs
  for (const [tx, tz, ry] of [[-157.0, 66.0, 0.5], [-157.0, 104.0, -0.7]]) {
    placeGltfAsset('/models/south/gnarled_ancient_tree.glb', { x: tx, y: 0.0, z: tz, rotY: ry, targetHeight: 8.8, collide: 'trunk' });
  }
  for (const [mx, mz, ry] of [[-122.0, 74.0, 0.3], [-124.0, 96.0, 1.4], [-142.0, 68.0, -0.8]]) {
    placeGltfAsset('/models/south/crimson_maple.glb', { x: mx, y: 0.0, z: mz, rotY: ry, targetHeight: 6.8, collide: 'trunk' });
  }
  for (const [cx, cz, ry, h] of [[-168.0, 86.0, 1.4, 6.4], [-166.0, 120.0, 0.8, 5.8], [-166.0, 50.0, 1.9, 6.0], [-128.0, 128.0, 0.1, 5.6]]) {
    placeFullCliffOutcrop(cx, cz, ry, h);
  }

  // -------------------------------------------------------
  // 10.12 SECTION 12 — NORTH-WEST HIGHLAND RUINS, MOUNTAIN CHAPEL & NORTH-EAST RIDGE PASS (x = -170..112, z = -164..-40)
  // -------------------------------------------------------
  // Highland Stone Boulevard climbing North from Onsen Shrine (-90, -28) -> (-90, -110) & West to Chapel Plaza
  addStoneRoad(-91.8, -88.2, -112.0, -32.0, 'x', 0.055);
  addStoneRoad(-134.0, -88.2, -106.0, -102.2, 'z', 0.055);
  addStoneRoad(-88.2, -52.0, -114.0, -110.2, 'z', 0.055);
  placeArchGate(-90.0, -48.0, 0, 1.04);

  // Monumental Samurai Castle Gatehouse & War Carriage Checkpoint
  placeGltfAsset('/models/south/castle_gate_joumon.glb', { x: -90.0, y: 0.0, z: -69.0, rotY: 0, targetHeight: 7.4, collide: 'trimesh' });
  placeGltfAsset('/models/south/war_carriage.glb', { x: -104.5, y: 0.0, z: -90.0, rotY: 0.55, targetHeight: 2.35, collide: 'trimesh' });

  // Ancient Highland Temple Pagoda Plinth, Compound Boundary Walls, Torii & Traditional Residences
  addBoxVisual(-144.0, -124.0, 0.0, 0.35, -114.0, -94.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(-124.0, -123.0, 0.0, 0.18, -106.0, -102.2, matStoneBlock, { tileSize: 2.0, solid: true }); // East threshold step apron
  placeGltfAsset('/models/palace/pagoda_palace.glb', { x: -134.0, y: 0.35, z: -104.0, rotY: Math.PI * 0.5, targetHeight: 9.8, collide: 'trimesh' });
  placeGltfAsset('/models/south/feudal_kura.glb', { x: -145.0, y: 0.0, z: -86.0, rotY: Math.PI * 0.5, targetHeight: 5.8, collide: 'trimesh' });
  placeGltfAsset('/models/palace/chinese_house.glb', { x: -120.5, y: 0.0, z: -124.0, rotY: 0.0, targetHeight: 6.2, collide: 'trimesh' });
  placeGltfAsset('/models/south/ryokan_inn.glb', { x: -146.0, y: 0.0, z: -64.0, rotY: Math.PI * 0.5, targetHeight: 6.8, collide: 'trimesh' });
  placeStandingLantern(-123.5, 0.35, -101.0, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.75 });
  placeStandingLantern(-123.5, 0.35, -107.0, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.75 });
  registerLightAnchor(-134.0, 3.2, -104.0, 0xffaa48, 5.4, 22, 1.35);
  // Step 5 Perimeter: NW Highland Pagoda 'temple' Hei walls + corner/gate stone piers + East Torii on stone road
  addCompoundBoundaryWall(-146.4, -145.8, -115.8, -92.2, 'temple'); // West rear boundary wall
  addCompoundBoundaryWall(-145.8, -121.8, -115.8, -115.2, 'temple'); // North boundary wall
  addCompoundBoundaryWall(-145.8, -121.8, -92.8, -92.2, 'temple'); // South boundary wall
  addCompoundBoundaryWall(-122.4, -121.8, -115.2, -107.4, 'temple'); // East front North wing
  addCompoundBoundaryWall(-122.4, -121.8, -100.6, -92.8, 'temple'); // East front South wing
  for (const [px, pz] of [[-146.1, -115.5], [-146.1, -92.5], [-122.1, -115.5], [-122.1, -92.5], [-122.1, -107.4], [-122.1, -100.6]]) {
    addBoxVisual(px - 0.42, px + 0.42, 0.0, 3.35, pz - 0.42, pz + 0.42, matStoneBlock, { tileSize: 1.5, solid: true });
  }
  placeGltfAsset('/models/south/torii_gate.glb', { x: -120.8, y: 0.0, z: -104.1, rotY: 0, targetHeight: 5.2, collide: 'trimesh' });

  // Solid 360-degree Granite & Moss Cliffs framing North-West Frontier (-164 Z)
  for (const [px, pz, ry, h] of [
    [-156.0, -142.0, 0.4, 7.6],
    [-112.0, -152.0, -0.3, 8.2],
    [-162.0, -84.0, 1.2, 7.0],
  ]) {
    placeFullCliffOutcrop(px, pz, ry, h);
  }
  for (const [ox, oz, ry] of [[-116.0, -72.0, 0.8], [-150.0, -118.0, -0.6]]) {
    placeGltfAsset('/models/palace/ancient_oak_tree.glb', { x: ox, y: 0.0, z: oz, rotY: ry, targetHeight: 11.0, collide: 'trunk' });
  }
  for (const [mx, mz, ry] of [[-102.0, -56.0, 0.3], [-126.0, -82.0, 1.7], [-78.0, -124.0, -0.9]]) {
    placeGltfAsset('/models/south/crimson_maple.glb', { x: mx, y: 0.0, z: mz, rotY: ry, targetHeight: 6.8, collide: 'trunk' });
  }
  for (const [rn, rx, rz, ry, h] of [
    ['rock_moss_set_01_rock02', -112.0, -122.0, 0.7, 3.2],
    ['rock_moss_set_02_rock08', -138.0, -82.0, 1.9, 2.8],
    ['rock_moss_set_01_rock05', -76.0, -84.0, -0.8, 3.0],
  ]) {
    placeMossBoulder(rn, { x: rx, y: -0.22, z: rz, rotY: ry, targetHeight: h, collide: 'trimesh' });
  }
  spawnBird({ mode: 'fly', cx: -116.0, cy: 10.5, cz: -96.0, radiusX: 13.0, radiusZ: 9.5, speed: 0.48, phase: 0.7, targetHeight: 0.46 });
  spawnBird({ mode: 'fly', cx: -116.0, cy: 11.4, cz: -96.0, radiusX: 11.0, radiusZ: 8.5, speed: 0.54, phase: 3.4, targetHeight: 0.44 });

  // Section 12B — North-East Frontier Mountain Pass (linking Clocktower -> Harbor North Pier!)
  addStoneRoad(44.5, 88.0, -115.8, -112.2, 'z', 0.055);
  addStoneRoad(84.2, 88.0, -115.8, -42.0, 'x', 0.055);
  placeGltfAsset('/models/south/ryokan_inn.glb', { x: 86.0, y: 0.0, z: -114.0, rotY: -Math.PI * 0.5, targetHeight: 7.0, collide: 'trimesh' });
  placeGltfAsset('/models/south/bell_tower.glb', { x: 64.0, y: 0.0, z: -102.0, rotY: 0.0, targetHeight: 7.8, collide: 'trimesh' });
  placeGltfAsset('/models/palace/feudal_timber_villa.glb', { x: 102.0, y: 0.0, z: -92.0, rotY: -Math.PI * 0.5, targetHeight: 6.4, collide: 'trimesh' });
  placeGltfAsset('/models/south/war_carriage.glb', { x: 74.0, y: 0.0, z: -94.0, rotY: -0.45, targetHeight: 2.3, collide: 'trimesh' });
  for (const [px, pz, ry, h] of [[96.0, -148.0, -0.7, 7.8], [58.0, -150.0, 0.2, 7.4]]) {
    placeFullCliffOutcrop(px, pz, ry, h);
  }
  for (const [mx, mz, ry] of [[68.0, -126.0, 0.5], [96.0, -86.0, -1.2], [74.0, -72.0, 2.0]]) {
    placeGltfAsset('/models/south/maple_tree.glb', { x: mx, y: 0.0, z: mz, rotY: ry, targetHeight: 6.4, collide: 'trunk' });
  }

  // -------------------------------------------------------
  // 11. 25 SHRINE VALLEY BEACONS & 28 PRACTICE TARGETS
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
    { id: 11, x: 88.0, y: 1.61, z: 29.8, label: 'Corsair Flagship Deck' },
    { id: 12, x: 92.0, y: 3.4, z: 52.0, label: 'Coastal Island Shrine' },
    { id: 13, x: -90.0, y: 0.65, z: -16.0, label: 'Onsen Island Shrine' },
    { id: 14, x: -88.0, y: 2.8, z: 53.5, label: 'West Canyon Overlook' },
    { id: 15, x: 0.0, y: 3.25, z: -110.5, label: 'Moonlight Sky-Observatory' },
    { id: 16, x: 37.5, y: 5.85, z: -114.0, label: 'Ruined Clocktower Spire' },
    { id: 17, x: 180.5, y: 0.68, z: -19.0, label: 'Imperial Throne Hall' },
    { id: 18, x: 168.0, y: 4.62, z: -25.0, label: 'Palace Sky Verandah' },
    { id: 19, x: -39.5, y: 0.55, z: 88.0, label: 'Southern Maple Temple' },
    { id: 20, x: 64.5, y: 0.35, z: 103.5, label: 'Southern Coastal Port' },
    { id: 21, x: 155.0, y: 0.45, z: 75.5, label: 'Imperial Naval Shipyard Pier' },
    { id: 22, x: 237.0, y: 3.6, z: 86.0, label: 'Emerald Cliff Bull Sanctuary' },
    { id: 23, x: -140.0, y: 0.45, z: 86.0, label: 'West Lantern Pagoda Glade' },
    { id: 24, x: -134.0, y: 0.35, z: -104.0, label: 'Highland Ruined Chapel' },
    { id: 25, x: 86.0, y: 0.0, z: -106.0, label: 'North-East Ridge Watchpost' },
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
    { x: -44.0, y: 7.02, z: -14.8 },
    { x: 0.0, y: 5.85, z: -55.0 },
    { x: 19.5, y: 6.25, z: -55.0 },
    { x: 88.0, y: 2.90, z: 22.8 },
    { x: 94.5, y: 3.4, z: 54.5 },
    { x: -97.5, y: 0.06, z: 18.0 },
    { x: -91.5, y: 2.8, z: 55.5 },
    { x: -44.0, y: 1.35, z: -117.5 },
    { x: 27.5, y: 0.06, z: -102.0 },
    { x: 147.0, y: 0.14, z: -28.0 },
    { x: 165.0, y: 0.34, z: -6.2 },
    { x: -24.5, y: 0.0, z: 104.5 },
    { x: 54.5, y: 0.35, z: 98.5 },
    { x: 162.5, y: 0.44, z: 60.5 },
    { x: 226.0, y: 1.8, z: 92.0 },
    { x: -130.0, y: 0.0, z: 64.0 },
    { x: -118.5, y: 0.0, z: -99.5 },
    { x: 76.0, y: 0.0, z: -110.0 },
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
    { minX: 16.0, maxX: 26.0, minZ: 2.5, maxZ: 10.5, surfaceY: 0.04, currentX: 0, currentZ: 0 },
    { minX: 45.2, maxX: 48.0, minZ: -12.0, maxZ: -6.4, surfaceY: 0.18, currentX: -2.4, currentZ: 0.6 },
    { minX: 34.8, maxX: 47.4, minZ: -17.0, maxZ: 26.0, surfaceY: 0.04, currentX: 0, currentZ: 1.05 },
    { minX: 67.5, maxX: 126.0, minZ: -16.0, maxZ: 62.0, surfaceY: 0.04, currentX: 0.35, currentZ: 0.45 },
    { minX: 106.0, maxX: 126.0, minZ: -74.0, maxZ: -16.0, surfaceY: 0.04, currentX: 0.25, currentZ: 0.35 },
    { minX: -101.0, maxX: -79.0, minZ: -27.0, maxZ: -5.0, surfaceY: 0.04, currentX: 0.18, currentZ: -0.15 },
    { minX: -107.0, maxX: -69.0, minZ: 32.0, maxZ: 43.0, surfaceY: 0.04, currentX: -0.95, currentZ: 0 },
    { minX: -53.0, maxX: -19.0, minZ: -124.0, maxZ: -94.0, surfaceY: 0.04, currentX: 0.25, currentZ: -0.35 },
    { minX: 140.0, maxX: 152.0, minZ: -12.0, maxZ: -2.0, surfaceY: 0.04, currentX: 0, currentZ: 0 },
    { minX: 12.0, maxX: 54.0, minZ: 74.0, maxZ: 112.0, surfaceY: 0.04, currentX: 0.18, currentZ: -0.15 },
    { minX: 84.0, maxX: 174.0, minZ: 66.0, maxZ: 118.0, surfaceY: 0.04, currentX: -0.22, currentZ: 0.16 },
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

  // Merge static architectural boxes per (sector, material, castShadow) -> slashes ~600+ draw calls down to ~60!
  if (staticBoxBatches.length > 0) {
    const bucketMap = new Map();
    const matIds = new WeakMap();
    let nextMatId = 1;
    for (let i = 0; i < staticBoxBatches.length; i++) {
      const rec = staticBoxBatches[i];
      let mid = matIds.get(rec.material);
      if (!mid) {
        mid = nextMatId++;
        matIds.set(rec.material, mid);
      }
      const key = `${rec.secObj.name}|${mid}|${rec.castSh ? 1 : 0}`;
      let list = bucketMap.get(key);
      if (!list) {
        list = { secObj: rec.secObj, material: rec.material, castSh: rec.castSh, items: [] };
        bucketMap.set(key, list);
      }
      list.items.push(rec);
    }
    for (const bucket of bucketMap.values()) {
      if (bucket.items.length < 2) continue;
      const geoms = [];
      for (let i = 0; i < bucket.items.length; i++) {
        const it = bucket.items[i];
        it.geom.translate(it.cx, it.cy, it.cz);
        geoms.push(it.geom);
      }
      const merged = mergeGeometries(geoms, false);
      if (merged) {
        for (let i = 0; i < bucket.items.length; i++) {
          const it = bucket.items[i];
          bucket.secObj.group.remove(it.mesh);
          it.geom.dispose();
        }
        const mMesh = new THREE.Mesh(merged, bucket.material);
        mMesh.castShadow = bucket.castSh;
        mMesh.receiveShadow = true;
        mMesh.matrixAutoUpdate = false;
        mMesh.updateMatrix();
        bucket.secObj.group.add(mMesh);
      }
    }
    staticBoxBatches.length = 0;
  }

  let cullTimer = 0;
  let wildlifeLodTick = 0;

  function update(dt, focusX = 0, focusZ = 22, isGameplay = false, freeCamActive = false, isMoving = false) {
    isGameplayStream = isGameplay;
    const budget = inQueueBudgetMs(isGameplay, dt);
    const tFrame = performance.now();
    const didTex = (isGameplay && dt > 0.025) ? false : flushTexUpload(isGameplay ? 1 : 6);
    const remainBudget = Math.max(0.4, budget - (performance.now() - tFrame));
    const didMount = flushMountQueue(remainBudget, isGameplay);
    pumpDeferredQueue(focusX, focusZ, isGameplay, isMoving);
    waterUniforms.uWaterTime.value += dt;
    floatingBodies.step(dt, waterUniforms.uWaterTime.value);
    const wt = waterUniforms.uWaterTime.value;
    for (let i = 0; i < swimmingFish.length; i++) {
      const f = swimmingFish[i];
      if (!f.obj.visible) continue;
      if ((focusX - f.cx) * (focusX - f.cx) + (focusZ - f.cz) * (focusZ - f.cz) > 78 * 78) continue;
      const th = wt * f.speed + f.phase;
      const nx = f.cx + Math.cos(th) * f.radiusX;
      const nz = f.cz + Math.sin(th * 2.0) * f.radiusZ * 0.5;
      const dx = -Math.sin(th) * f.radiusX * f.speed;
      const dz = Math.cos(th * 2.0) * f.radiusZ * f.speed;
      f.obj.position.set(nx, f.depth + Math.sin(wt * 2.2 + f.phase) * 0.08, nz);
      f.obj.rotation.y = Math.atan2(dx, dz) + (f.yawOffset || 0);
    }
    for (let i = 0; i < wildlifeBirds.length; i++) {
      const b = wildlifeBirds[i];
      if (!b.obj.visible) continue;
      if ((focusX - b.cx) * (focusX - b.cx) + (focusZ - b.cz) * (focusZ - b.cz) > 95 * 95) continue;
      const th = wt * b.speed + b.phase;
      const nx = b.cx + Math.cos(th) * b.radiusX;
      const nz = b.cz + Math.sin(th) * b.radiusZ;
      const ny = b.cy + Math.sin(wt * 1.4 + b.phase) * 0.65;
      const dx = -Math.sin(th) * b.radiusX * b.speed;
      const dz = Math.cos(th) * b.radiusZ * b.speed;
      b.obj.position.set(nx, ny, nz);
      b.obj.rotation.y = Math.atan2(dx, dz) + (b.yawOffset || 0);
      b.obj.rotation.z = -0.18;
    }
    const animDt = Math.min(dt, 0.05);
    wildlifeLodTick = (wildlifeLodTick + 1) % 3;
    for (let i = 0; i < activeMixers.length; i++) {
      const m = activeMixers[i];
      let vis = m.obj.visible;
      let p = m.obj.parent;
      while (vis && p && p !== mapGroup) {
        vis = p.visible;
        p = p.parent;
      }
      if (!vis) continue;
      const mdx = focusX - m.obj.position.x;
      const mdz = focusZ - m.obj.position.z;
      const mDistSq = mdx * mdx + mdz * mdz;
      if (mDistSq > 85 * 85) continue;
      if (mDistSq > 45 * 45) {
        m.accum = (m.accum || 0) + animDt;
        if (wildlifeLodTick === i % 3) {
          m.mixer.update(Math.min(m.accum, 0.12));
          m.accum = 0;
        }
      } else {
        m.mixer.update(animDt);
        m.accum = 0;
      }
    }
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
        const visR = freeCamActive ? Math.max(150, (s.visRadius || 94) + 32) : (s.visRadius || 94);
        s.group.visible = distSq <= visR * visR;
        if (s.group.visible && s.detailGroup) {
          const detR = freeCamActive ? 92 : 44;
          s.detailGroup.visible = distSq <= detR * detR;
        }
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

  function inQueueBudgetMs(isGameplay = false, dt = 0.016) {
    if (isGameplay) return dt > 0.028 ? 0.4 : 1.5;
    return mountQueue.length > 60 ? 5.5 : 4.0;
  }

  return {
    mapGroup,
    colliders,
    waterZones,
    beacons,
    targets,
    placeGltfAsset,
    update,
    getWaterTime: () => waterUniforms.uWaterTime.value,
    getPendingLoadCount: () => inFlightLoads + mountQueue.length + deferredQueue.length,
    getStreamProgress: () => {
      const total = Math.max(1, totalScheduledAssets + deferredQueue.length);
      const pending = inFlightLoads + mountQueue.length + deferredQueue.length;
      const pct = Math.min(100, Math.round(((total - pending) / total) * 100));
      let loadedChunks = 0;
      let deferredAssets = deferredQueue.length;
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
    loadAllChunks: () => {
      for (let i = 0; i < sectors.length; i++) {
        if (!sectors[i].loaded) activateChunk(sectors[i], true);
        sectors[i].group.visible = true;
      }
    },
    setAllChunksVisible: (vis) => {
      const prev = sectors.map((s) => s.group.visible);
      for (let i = 0; i < sectors.length; i++) sectors[i].group.visible = vis;
      return prev;
    },
    restoreChunksVisible: (prev) => {
      for (let i = 0; i < sectors.length; i++) {
        if (prev && i < prev.length) sectors[i].group.visible = prev[i];
      }
    },
    setWaterExportTint: (enabled) => {
      matWater.color.setHex(enabled ? 0x257488 : 0xffffff);
      matWater.needsUpdate = true;
    },
    spawn: { x: 0, y: 0, z: 22, yaw: Math.PI },
    skyHex: 0x6b8ea0,
    fogHex: 0x6b8ea0,
  };
}
