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
  const canopyOccluders = [];
  const beacons = [];
  const targets = [];

  // Spatial Sector Chunks & Detail Groups (declared early so buildings, walls, roofs & GLBs mount into culled chunks):
  // Boot loads core Courtyard cleanly; adjacent & outer sectors stream lazily and toggle visibility by distance.
  const sectors = [
    { name: 'center', x: 0, z: 4, streamRadius: Infinity, visRadius: 74, loaded: true, deferred: [], group: new THREE.Group() },
    { name: 'south', x: 2, z: 48, streamRadius: Infinity, visRadius: 74, loaded: true, deferred: [], group: new THREE.Group() },
    { name: 'east', x: 52, z: 0, streamRadius: Infinity, visRadius: 74, loaded: true, deferred: [], group: new THREE.Group() },
    { name: 'west', x: -52, z: -4, streamRadius: Infinity, visRadius: 74, loaded: true, deferred: [], group: new THREE.Group() },
    { name: 'north', x: 0, z: -60, streamRadius: 68, visRadius: 78, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'harbor', x: 86, z: 32, streamRadius: 72, visRadius: 82, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'onsen', x: -90, z: 12, streamRadius: 72, visRadius: 82, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'observatory', x: 0, z: -110, streamRadius: 68, visRadius: 82, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'palace', x: 190, z: -18, streamRadius: 112, visRadius: 112, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'south_bay', x: 6, z: 98, streamRadius: 74, visRadius: 92, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'se_bay', x: 176, z: 92, streamRadius: 96, visRadius: 108, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'sw_woodland', x: -130, z: 86, streamRadius: 105, visRadius: 128, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'nw_highlands', x: -116, z: -102, streamRadius: 110, visRadius: 130, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'ne_ridge', x: 82, z: -112, streamRadius: 108, visRadius: 128, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'north_citadel', x: 0, z: -178, streamRadius: 104, visRadius: 130, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'west_farmstead', x: -198, z: 36, streamRadius: 120, visRadius: 138, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'east_yashiki', x: 286, z: -18, streamRadius: 120, visRadius: 138, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'south_port_town', x: 50, z: 164, streamRadius: 130, visRadius: 150, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'north_coast', x: 40, z: -265, streamRadius: 165, visRadius: 195, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'south_coast', x: 48, z: 270, streamRadius: 170, visRadius: 205, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'sw_coast', x: -185, z: 220, streamRadius: 155, visRadius: 185, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'se_coast', x: 265, z: 220, streamRadius: 155, visRadius: 185, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'west_coast', x: -295, z: 10, streamRadius: 165, visRadius: 195, loaded: false, deferred: [], group: new THREE.Group() },
    { name: 'east_coast', x: 375, z: -10, streamRadius: 165, visRadius: 195, loaded: false, deferred: [], group: new THREE.Group() },
  ];
  for (const s of sectors) {
    s.group.name = s.name;
    s.detailGroup = new THREE.Group();
    s.detailGroup.name = `${s.name}_detail`;
    s.group.add(s.detailGroup);
    s.maxObjDist = 0;
    s.maxDetailDist = 0;
    s.minX = s.x - 16; s.maxX = s.x + 16;
    s.minZ = s.z - 16; s.maxZ = s.z + 16;
    s.detMinX = s.x - 10; s.detMaxX = s.x + 10;
    s.detMinZ = s.z - 10; s.detMaxZ = s.z + 10;
    s.group.visible = s.name === 'center' || s.name === 'south';
    mapGroup.add(s.group);
  }
  function noteSectorBounds(s, x, z, isDetail = false) {
    if (!s) return;
    const d = Math.hypot(x - s.x, z - s.z);
    if (d > s.maxObjDist) s.maxObjDist = d;
    if (x - 6 < s.minX) s.minX = x - 6;
    if (x + 6 > s.maxX) s.maxX = x + 6;
    if (z - 6 < s.minZ) s.minZ = z - 6;
    if (z + 6 > s.maxZ) s.maxZ = z + 6;
    if (isDetail) {
      if (d > s.maxDetailDist) s.maxDetailDist = d;
      if (x - 4 < s.detMinX) s.detMinX = x - 4;
      if (x + 4 > s.detMaxX) s.detMaxX = x + 4;
      if (z - 4 < s.detMinZ) s.detMinZ = z - 4;
      if (z + 4 > s.detMaxZ) s.detMaxZ = z + 4;
    }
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
  const mudMossPbr = loadPbrSet('/textures/puddled_mud_moss');
  const leavesTwigsPbr = loadPbrSet('/textures/leaves_twigs');
  const puddledGroundPbr = loadPbrSet('/textures/puddled_ground');
  const coastSandPbr = loadPbrSet('/textures/coast_sand');
  const boatWoodPbr = loadPbrSet('/textures/boat_wood');
  const cobblePbr = loadPbrSet('/textures/cobble_road');
  const mossyStonePbr = loadPbrSet('/textures/mossy_stone');
  const tatamiPbr = loadPbrSet('/textures/tatami_mat');
  const parquetPbr = loadPbrSet('/textures/herringbone_parquet');
  const marblePbr = loadPbrSet('/textures/marble_mosaic_tiles');
  const plasterPbr = loadPbrSet('/textures/white_plaster_02');
  const roofTilePbr = loadPbrSet('/textures/roof_tiles');

  // Continuous multi-biome world-blended terrain (trampled war-camp mud, pebbled gravel,
  // lush mossy emerald meadow turf, and woodland leaf-litter & twigs — matte roughness >= 0.60)
  const matGround = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: mudPbr.diff,
    normalMap: mudPbr.nor,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: mudPbr.rough,
    roughness: 0.92,
    metalness: 0.01,
  });

  matGround.onBeforeCompile = (shader) => {
    shader.uniforms.uMudMossDiff = { value: mudMossPbr.diff };
    shader.uniforms.uMudMossNor = { value: mudMossPbr.nor };
    shader.uniforms.uLeavesDiff = { value: leavesTwigsPbr.diff };
    shader.uniforms.uLeavesNor = { value: leavesTwigsPbr.nor };
    shader.uniforms.uPuddledDiff = { value: puddledGroundPbr.diff };
    shader.uniforms.uPuddledNor = { value: puddledGroundPbr.nor };
    shader.uniforms.uCoastSandDiff = { value: coastSandPbr.diff };
    shader.uniforms.uCoastSandNor = { value: coastSandPbr.nor };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uMudMossDiff;
        uniform sampler2D uMudMossNor;
        uniform sampler2D uLeavesDiff;
        uniform sampler2D uLeavesNor;
        uniform sampler2D uPuddledDiff;
        uniform sampler2D uPuddledNor;
        uniform sampler2D uCoastSandDiff;
        uniform sampler2D uCoastSandNor;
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
          vec2 uvRaw = vTerrainWorld.xz * (1.0 / 3.8);
          float nMacro = fbmTerrain(vTerrainWorld.xz * 0.042);
          float nMid = fbmTerrain(vTerrainWorld.xz * 0.13 + vec2(3.1, 6.4));
          float nDetail = fbmTerrain(vTerrainWorld.xz * 0.38 + vec2(4.2, 8.7));
          vec2 groundUv = uvRaw + vec2(nMid - 0.5, nMacro - 0.5) * 0.22;
          // Rotated macro second-scale UV to eliminate all repeating patterns from aerial altitude
          vec2 rotUv = vec2(groundUv.x * 0.8 - groundUv.y * 0.6, groundUv.x * 0.6 + groundUv.y * 0.8) * 0.43 + vec2(1.7, 3.3);

          // War-camp courtyard & shrine approach bias (inner arena + South War-Camp keeps compact dirt/gravel)
          float campDist = length(vTerrainWorld.xz * vec2(0.95, 0.78));
          float pondMud = 1.0 - smoothstep(4.0, 14.0, length(vTerrainWorld.xz - vec2(21.0, 6.5)));
          float dojoMud = 1.0 - smoothstep(4.0, 14.0, length(vTerrainWorld.xz - vec2(-17.0, 4.0)));
          float southCampMud = 1.0 - smoothstep(6.0, 21.0, length(vTerrainWorld.xz - vec2(2.0, 46.0)));
          float eastRiverMud = 1.0 - smoothstep(7.0, 23.0, length(vTerrainWorld.xz - vec2(44.0, 4.0)));
          float westTempleMud = 1.0 - smoothstep(8.0, 24.0, length(vTerrainWorld.xz - vec2(-46.0, -4.0)));
          float northRidgeMud = 1.0 - smoothstep(8.0, 24.0, length(vTerrainWorld.xz - vec2(0.0, -58.0)));
          float campWeight = 1.0 - smoothstep(14.0, 34.0, campDist);
          float warCampBias = max(max(campWeight, southCampMud), max(max(eastRiverMud, westTempleMud), max(northRidgeMud, max(pondMud, dojoMud))));

          // Coastal pebbled gravel along southern port bay & eastern cove
          float southShoreMask = smoothstep(58.0, 128.0, vTerrainWorld.z) * (1.0 - smoothstep(145.0, 210.0, abs(vTerrainWorld.x)));
          float eastCoveMask = (1.0 - smoothstep(28.0, 66.0, length(vTerrainWorld.xz - vec2(126.0, 92.0)))) * 0.75;
          float coastMask = clamp(max(southShoreMask, eastCoveMask) + (nMid - 0.5) * 0.28, 0.0, 1.0);

          // Woodland leaf-litter & twig belt across northern ridges, SW woodland & forest pockets
          float northForestZone = smoothstep(-58.0, -135.0, vTerrainWorld.z) * smoothstep(24.0, 68.0, abs(vTerrainWorld.x));
          float westForestZone = smoothstep(-130.0, -172.0, vTerrainWorld.x) * (1.0 - smoothstep(18.0, 72.0, abs(vTerrainWorld.z + 75.0)));
          float swForestZone = 1.0 - smoothstep(28.0, 62.0, length(vTerrainWorld.xz - vec2(-134.0, 86.0)));
          float woodGlades = smoothstep(0.56, 0.78, nMacro * 0.72 + nMid * 0.28);
          float leavesMask = clamp(max(max(northForestZone, westForestZone), max(swForestZone, woodGlades * 0.65)) * (1.0 - warCampBias) * (1.0 - coastMask * 0.8), 0.0, 0.85);

          // Lush mossy emerald meadow turf everywhere else outside war-camp & harbor
          float meadowMask = smoothstep(0.22, 0.72, (1.0 - warCampBias) * 0.88 + (nMacro - 0.40) * 0.45) * (1.0 - coastMask * 0.72);

          // Coastal perimeter sand transition near outer island coastlines (-244/+326, -224/+204)
          float edgeWest = 1.0 - smoothstep(-244.0, -226.0, vTerrainWorld.x);
          float edgeEast = smoothstep(308.0, 326.0, vTerrainWorld.x);
          float edgeNorth = 1.0 - smoothstep(-224.0, -206.0, vTerrainWorld.z);
          float edgeSouth = smoothstep(186.0, 204.0, vTerrainWorld.z);
          float perimSand = clamp(max(max(edgeWest, edgeEast), max(edgeNorth, edgeSouth)) + (nMid - 0.5) * 0.24, 0.0, 1.0);

          vec3 mudCol = texture2D(map, groundUv).rgb * vec3(0.84, 0.78, 0.70);
          vec3 puddledCol = mix(texture2D(uPuddledDiff, groundUv * 1.15).rgb, texture2D(uPuddledDiff, rotUv).rgb, 0.42) * vec3(0.92, 0.88, 0.82);
          vec3 mossMudTex = mix(texture2D(uMudMossDiff, groundUv * 0.95).rgb, texture2D(uMudMossDiff, rotUv * 0.88).rgb, 0.48);
          // Shift warm ochre-tan bias of puddled_mud_with_moss into lush natural emerald-moss & spring grass while preserving texture grain
          float mossLum = dot(mossMudTex, vec3(0.32, 0.54, 0.14));
          vec3 emeraldTurf = mix(vec3(0.20, 0.36, 0.12), vec3(0.36, 0.55, 0.20), nDetail) * (0.65 + mossLum * 0.95);
          vec3 lushMeadow = mix(emeraldTurf, mossMudTex * vec3(0.48, 0.82, 0.36), 0.42);
          vec3 leavesCol = mix(texture2D(uLeavesDiff, groundUv * 1.08).rgb, texture2D(uLeavesDiff, rotUv).rgb, 0.44) * vec3(0.86, 0.78, 0.64);
          vec3 sandCol = mix(texture2D(uCoastSandDiff, groundUv * 1.1).rgb, texture2D(uCoastSandDiff, rotUv).rgb, 0.45) * vec3(1.02, 0.96, 0.84);

          vec3 innerMix = mix(mudCol, puddledCol, clamp(nMid * 0.6 + coastMask * 0.75, 0.0, 1.0));
          vec3 turfMix = mix(innerMix, lushMeadow, meadowMask);
          // Blend woodland leaf-litter pockets organically with forest moss so northern/western hills stay rich mossy green & leaf-dappled
          vec3 baseCol = mix(turfMix, leavesCol, leavesMask * (0.35 + woodGlades * 0.45));
          baseCol = mix(baseCol, sandCol, perimSand * 0.88);

          // Macro scale tonal variety so broad plains never show repetition
          baseCol *= mix(0.84, 1.14, nMacro * 0.6 + nDetail * 0.4);
          diffuseColor.rgb *= baseCol;
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          vec2 gUvR = vTerrainWorld.xz * (1.0 / 3.8);
          float nMR = fbmTerrain(vTerrainWorld.xz * 0.045);
          float nDR = fbmTerrain(vTerrainWorld.xz * 0.38 + vec2(4.2, 8.7));
          float rMud = texture2D(roughnessMap, gUvR).g;
          // Remap cleanly into matte soil/grass range [0.68, 0.95] so sunlight never causes white glare blobs
          float matteR = clamp(mix(0.68, 0.95, rMud) + (nMR - 0.5) * 0.10 + (nDR - 0.5) * 0.06, 0.66, 0.96);
          roughnessFactor *= matteR;
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec2 gUvN = vTerrainWorld.xz * (1.0 / 3.8);
          float nMN = fbmTerrain(vTerrainWorld.xz * 0.045);
          float campN = 1.0 - smoothstep(14.0, 34.0, length(vTerrainWorld.xz * vec2(0.95, 0.78)));
          float meadowN = smoothstep(0.22, 0.72, (1.0 - campN) * 0.85);
          float forestN = smoothstep(-58.0, -135.0, vTerrainWorld.z) * smoothstep(24.0, 68.0, abs(vTerrainWorld.x));
          float coastN = smoothstep(58.0, 128.0, vTerrainWorld.z) * (1.0 - smoothstep(145.0, 210.0, abs(vTerrainWorld.x)));

          vec3 nMud = texture2D(normalMap, gUvN).xyz * 2.0 - 1.0;
          vec3 nPudd = texture2D(uPuddledNor, gUvN * 1.15).xyz * 2.0 - 1.0;
          vec3 nMoss = texture2D(uMudMossNor, gUvN * 0.95).xyz * 2.0 - 1.0;
          vec3 nLeaf = texture2D(uLeavesNor, gUvN * 1.08).xyz * 2.0 - 1.0;
          vec3 mapN = mix(mix(nMud, nPudd, clamp(nMN * 0.5 + coastN * 0.75, 0.0, 1.0)), nMoss, meadowN);
          mapN = mix(mapN, nLeaf, clamp(forestN * 0.72, 0.0, 0.85));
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
  const matWarmCedarRoof = new THREE.MeshStandardMaterial({
    color: 0x6e4f34,
    map: roofTilePbr.diff,
    normalMap: roofTilePbr.nor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: roofTilePbr.rough,
    roughness: 0.72,
    metalness: 0.04,
  });
  const matCopperPatinaRoof = new THREE.MeshStandardMaterial({
    color: 0x355c4e,
    map: roofTilePbr.diff,
    normalMap: roofTilePbr.nor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: roofTilePbr.rough,
    roughness: 0.54,
    metalness: 0.22,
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

  const matBoatWood = new THREE.MeshStandardMaterial({
    color: 0xc29e7e,
    map: boatWoodPbr.diff,
    normalMap: boatWoodPbr.nor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: boatWoodPbr.rough,
    roughness: 0.72,
    metalness: 0.04,
  });
  const matCoastSand = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: coastSandPbr.diff,
    normalMap: coastSandPbr.nor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: coastSandPbr.rough,
    roughness: 0.88,
    metalness: 0.02,
  });
  matCoastSand.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSandWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSandWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uWaterTime;\nvarying vec3 vSandWorld;')
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 sUv1 = vSandWorld.xz * (1.0 / 6.5);
          vec2 sUv2 = vec2(sUv1.x * 0.8 - sUv1.y * 0.6, sUv1.x * 0.6 + sUv1.y * 0.8) * 0.48 + vec2(2.3, 1.7);
          vec3 sTex = mix(texture2D(map, sUv1).rgb, texture2D(map, sUv2).rgb, 0.45);
          float swashY = 0.08 + 0.045 * sin(vSandWorld.x * 0.14 + vSandWorld.z * 0.11 - uWaterTime * 1.65);
          float tideWet = 1.0 - smoothstep(-0.18, swashY + 0.06, vSandWorld.y);
          vec3 dryTint = vec3(1.04, 0.98, 0.86);
          vec3 wetTint = vec3(0.50, 0.44, 0.35);
          diffuseColor.rgb *= sTex * mix(dryTint, wetTint, tideWet);
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          float rS = texture2D(roughnessMap, vSandWorld.xz * (1.0 / 6.5)).g;
          float tideWetR = 1.0 - smoothstep(-0.15, 0.12, vSandWorld.y);
          roughnessFactor *= mix(clamp(mix(0.76, 0.96, rS), 0.72, 0.96), 0.42, tideWetR * 0.85);
        #endif`
      );
  };

  const waterNormalsTex = texLoader.load('/textures/waternormals.jpg');
  waterNormalsTex.wrapS = THREE.RepeatWrapping;
  waterNormalsTex.wrapT = THREE.RepeatWrapping;
  waterNormalsTex.anisotropy = maxAnisotropy;
  const waterUniforms = {
    uWaterTime: { value: 0 },
    uWaterNorm: { value: waterNormalsTex },
    uWaterSunDir: { value: new THREE.Vector3(0.46, 0.72, 0.36).normalize() },
    uWaterDeep: { value: new THREE.Color(0.05, 0.26, 0.33) },
    uWaterSkyRefl: { value: new THREE.Color(0.48, 0.74, 0.87) },
    uWaterSpecColor: { value: new THREE.Color(0.95, 0.92, 0.82) },
    uOceanDeep: { value: new THREE.Color(0.032, 0.18, 0.28) },
    uOceanShallow: { value: new THREE.Color(0.075, 0.35, 0.41) },
    uOceanSkyRefl: { value: new THREE.Color(0.42, 0.64, 0.76) },
    uWaterNight: { value: 0.0 },
  };
  const matWater = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.09,
    metalness: 0.13,
    transparent: true,
    depthWrite: false,
    opacity: 0.86,
  });
  matWater.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
    shader.uniforms.uWaterNorm = waterUniforms.uWaterNorm;
    shader.uniforms.uWaterSunDir = waterUniforms.uWaterSunDir;
    shader.uniforms.uWaterDeep = waterUniforms.uWaterDeep;
    shader.uniforms.uWaterSkyRefl = waterUniforms.uWaterSkyRefl;
    shader.uniforms.uWaterSpecColor = waterUniforms.uWaterSpecColor;
    shader.uniforms.uWaterNight = waterUniforms.uWaterNight;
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
        float shoreWaveDamp = smoothstep(0.12, 0.95, aShoreDist);
        transformed.y += evalWaterWave(wp0.xz, uWaterTime) * shoreWaveDamp;
        vShoreDist = aShoreDist;`
      )
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWaterTime;
        uniform sampler2D uWaterNorm;
        uniform vec3 uWaterSunDir;
        uniform vec3 uWaterDeep;
        uniform vec3 uWaterSkyRefl;
        uniform vec3 uWaterSpecColor;
        uniform float uWaterNight;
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
        vec3 sunDirW = normalize(uWaterSunDir);
        float sunSpec = pow(max(dot(reflect(-viewDirW, wNorm), sunDirW), 0.0), 68.0);
        vec3 wColor = mix(uWaterDeep, uWaterSkyRefl, clamp(fresnel * 0.88 + 0.14, 0.0, 1.0));
        float plungeDist = length(vWaterWorld.xz - vec2(46.8, -9.2));
        float plungeFoam = (1.0 - smoothstep(1.2, 4.4, plungeDist)) * (0.35 + 0.35 * sin(plungeDist * 4.5 - uWaterTime * 5.2));
        float shoreBand = 1.0 - smoothstep(0.02, 0.92, vShoreDist);
        float shoreFoam = shoreBand * (0.38 + 0.38 * sin(vShoreDist * 6.0 - uWaterTime * 3.4 + vWaterWorld.x * 0.65));
        float totalFoam = clamp(max(plungeFoam, shoreFoam * 0.52), 0.0, 0.72);
        vec3 foamTint = mix(vec3(0.88, 0.96, 1.0), vec3(0.30, 0.38, 0.55), uWaterNight * 0.82);
        wColor += uWaterSpecColor * sunSpec * 0.46 + foamTint * totalFoam;
        diffuseColor.rgb *= wColor;
        diffuseColor.a = clamp(0.68 + fresnel * 0.22 + totalFoam * 0.22, 0.66, 0.94);`
      );
  };

  const waterPlaneRecs = [];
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
    waterPlaneRecs.push({ geom, w, d, cx, cz });
    return mesh;
  }

  // Unified Ocean Shader matching matWater's exact wave normals, Fresnel, specular & color transition across harbor/canal mouths
  const matOcean = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.09,
    metalness: 0.13,
    transparent: true,
    depthWrite: false,
    opacity: 0.92,
  });
  matOcean.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
    shader.uniforms.uWaterNorm = waterUniforms.uWaterNorm;
    shader.uniforms.uWaterSunDir = waterUniforms.uWaterSunDir;
    shader.uniforms.uWaterDeep = waterUniforms.uWaterDeep;
    shader.uniforms.uWaterSkyRefl = waterUniforms.uWaterSkyRefl;
    shader.uniforms.uOceanDeep = waterUniforms.uOceanDeep;
    shader.uniforms.uOceanShallow = waterUniforms.uOceanShallow;
    shader.uniforms.uOceanSkyRefl = waterUniforms.uOceanSkyRefl;
    shader.uniforms.uWaterSpecColor = waterUniforms.uWaterSpecColor;
    shader.uniforms.uWaterNight = waterUniforms.uWaterNight;
    const OCEAN_COAST_GLSL = `
      float evalOceanCoastDist(vec2 xz) {
        float curveW = (sin(xz.y * 0.045) * 2.2 + cos(xz.y * 0.095) * 1.1);
        float curveN = (sin(xz.x * 0.045) * 2.2 + cos(xz.x * 0.095) * 1.1);
        float dxC = max((-261.2 + curveW) - xz.x, xz.x - (343.2 - curveW));
        float dzC = max((-241.2 + curveN) - xz.y, xz.y - (221.2 - curveN));
        return length(max(vec2(dxC, dzC), 0.0)) + min(max(dxC, dzC), 0.0);
      }
    `;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWaterTime;
        varying vec3 vOceanWorld;
        varying float vCoastDist;
        ${WATER_WAVE_GLSL_COMMON}
        ${OCEAN_COAST_GLSL}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 ow0 = (modelMatrix * vec4(transformed, 1.0)).xyz;
        float cd0 = evalOceanCoastDist(ow0.xz);
        float coastWaveDamp = smoothstep(-0.2, 7.5, cd0);
        transformed.y += evalWaterWave(ow0.xz, uWaterTime) * coastWaveDamp;
        vCoastDist = cd0;`
      )
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvOceanWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWaterTime;
        uniform sampler2D uWaterNorm;
        uniform vec3 uWaterSunDir;
        uniform vec3 uWaterDeep;
        uniform vec3 uWaterSkyRefl;
        uniform vec3 uOceanDeep;
        uniform vec3 uOceanShallow;
        uniform vec3 uOceanSkyRefl;
        uniform vec3 uWaterSpecColor;
        uniform float uWaterNight;
        varying vec3 vOceanWorld;
        varying float vCoastDist;
        ${WATER_WAVE_GLSL_COMMON}
        ${OCEAN_COAST_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        `vec2 oUv1 = vOceanWorld.xz * 0.14 + vec2(uWaterTime * 0.035, uWaterTime * 0.075);
        vec2 oUv2 = vOceanWorld.xz * 0.24 + vec2(-uWaterTime * 0.055, uWaterTime * 0.045);
        vec2 oUv3 = vOceanWorld.xz * 0.024 + vec2(uWaterTime * 0.010, -uWaterTime * 0.014);
        vec3 on1 = texture2D(uWaterNorm, oUv1).xyz * 2.0 - 1.0;
        vec3 on2 = texture2D(uWaterNorm, oUv2).xyz * 2.0 - 1.0;
        vec3 on3 = texture2D(uWaterNorm, oUv3).xyz * 2.0 - 1.0;
        float coastDist = evalOceanCoastDist(vOceanWorld.xz);
        float cFade = smoothstep(-0.5, 6.0, coastDist);
        vec3 oWaveN = evalWaterWaveNormal(vOceanWorld.xz, uWaterTime);
        float distFade = 1.0 - smoothstep(160.0, 560.0, length(cameraPosition.xz - vOceanWorld.xz));
        vec3 oNorm = normalize(mix(vec3(0.0, 1.0, 0.0), oWaveN, (0.65 + 0.35 * distFade) * (0.35 + 0.65 * cFade)) + vec3((on1.x + on2.x + on3.x * 0.35) * (0.18 + 0.18 * distFade), 0.0, (on1.y + on2.y + on3.y * 0.35) * (0.18 + 0.18 * distFade)));
        vec3 oView = normalize(cameraPosition - vOceanWorld);
        float oFresnel = pow(1.0 - clamp(dot(oNorm, viewDirSafe(oView)), 0.0, 1.0), 2.8);
        vec3 oSunDir = normalize(uWaterSunDir);
        float oSpec = pow(max(dot(reflect(-oView, oNorm), oSunDir), 0.0), 68.0);

        // Suppress beach-break surf inside open harbor/canal mouths so ship channels blend seamlessly
        float southHarborOpen = (1.0 - smoothstep(166.0, 178.0, vOceanWorld.x)) * smoothstep(-78.0, -68.0, vOceanWorld.x) * smoothstep(190.0, 212.0, vOceanWorld.z);
        float northMouthOpen = (1.0 - smoothstep(4.5, 11.0, abs(vOceanWorld.x + 53.0))) * smoothstep(-255.0, -220.0, -vOceanWorld.z);
        float westMouthOpen = (1.0 - smoothstep(2.0, 8.0, abs(vOceanWorld.z - 33.5))) * smoothstep(238.0, 270.0, -vOceanWorld.x);
        float mouthSuppress = clamp(southHarborOpen + northMouthOpen + westMouthOpen, 0.0, 1.0);

        // Near coast & harbor/canal mouths use EXACT matWater look; transition smoothly to deep pelagic sea far offshore
        float deepSeaFactor = smoothstep(26.0, 110.0, coastDist);
        vec3 baseShallowCol = mix(uWaterDeep, uWaterSkyRefl, clamp(oFresnel * 0.88 + 0.14, 0.0, 1.0));
        vec3 baseDeepCol = mix(uOceanDeep, uOceanSkyRefl, clamp(oFresnel * 0.78 + 0.12, 0.0, 1.0));
        vec3 oCol = mix(baseShallowCol, baseDeepCol, deepSeaFactor);

        // Multi-band organic breaking surf rollers + lacy broken sea-foam strictly along true waterline (coastDist ~ 0..7m)
        float foamTex = clamp((on1.x * 0.45 + on2.y * 0.45 + on3.x * 0.35) + 0.45, 0.0, 1.0);
        float swashZone = smoothstep(-2.0, 0.4, coastDist) * (1.0 - smoothstep(1.2, 8.5, coastDist)) * (1.0 - mouthSuppress);
        float wavePhase1 = coastDist * 0.82 - uWaterTime * 1.45 + sin(vOceanWorld.x * 0.08 + vOceanWorld.z * 0.07) * 1.8;
        float wavePhase2 = coastDist * 1.35 - uWaterTime * 2.05 + cos(vOceanWorld.x * 0.13 - vOceanWorld.z * 0.11) * 1.4;
        float roller1 = pow(clamp(sin(wavePhase1) * 0.5 + 0.5, 0.0, 1.0), 3.6);
        float roller2 = pow(clamp(sin(wavePhase2) * 0.5 + 0.5, 0.0, 1.0), 4.2) * 0.65;
        float edgeWash = 1.0 - smoothstep(-0.8, 2.2, abs(coastDist + sin(vOceanWorld.x * 0.18 + vOceanWorld.z * 0.15) * 0.65));
        float brokenSurf = (roller1 * 0.75 + roller2 * 0.55 + edgeWash * 0.68) * swashZone * smoothstep(0.26, 0.78, foamTex);
        float openWhitecap = smoothstep(0.76, 0.96, on1.x * 0.42 + on2.y * 0.42 + on3.y * 0.25) * 0.10 * distFade * smoothstep(2.0, 12.0, coastDist);
        float totalOceanFoam = clamp(max(brokenSurf * 0.54, openWhitecap), 0.0, 0.64);

        vec3 oFoamTint = mix(vec3(0.88, 0.96, 1.0), vec3(0.30, 0.38, 0.55), uWaterNight * 0.82);
        oCol += uWaterSpecColor * oSpec * mix(0.46, 0.38, deepSeaFactor) + oFoamTint * totalOceanFoam;
        diffuseColor.rgb *= oCol;
        diffuseColor.a = mix(clamp(0.70 + oFresnel * 0.20 + totalOceanFoam * 0.20, 0.68, 0.94), 0.98, deepSeaFactor);`
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>\nvec3 viewDirSafe(vec3 v) { return length(v) > 0.0001 ? v : vec3(0.0, 1.0, 0.0); }`
    );
  };

  const matOceanFar = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.14,
    metalness: 0.10,
    transparent: false,
    depthWrite: true,
  });
  matOceanFar.onBeforeCompile = matOcean.onBeforeCompile;

  function createOceanPlane(w, d, cx, cy, cz, segX = 48, segZ = 48, isFar = false) {
    const geom = new THREE.PlaneGeometry(w, d, segX, segZ);
    geom.rotateX(-Math.PI * 0.5);
    const mesh = new THREE.Mesh(geom, isFar ? matOceanFar : matOcean);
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
    activeMixers.push({ obj, mixer, visCached: true });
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

  // Real Feudal Sailing Ships & Diverse Harbor/Sea Fleet (Samurai Galleons, Asian Junk, Royal Dragon Barge, 2K Pinnace!)
  function placeSamuraiShip(cx, cz, yaw = 0, {
    scale = 1.35,
    buoyant = true,
    url = '/models/palace/samurai_ship.glb',
    targetHeight = null,
    rotFix = 0,
    keelOffset = -0.96,
  } = {}) {
    const keelY = keelOffset * scale; // Aligns waterline flush with ocean surface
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
    const assetOpts = {
      x: cx,
      y: keelY,
      z: cz,
      rotY: yaw + rotFix,
      collide: buoyant ? 'none' : 'voxel',
      colliderScale: 0.88,
    };
    if (targetHeight) assetOpts.targetHeight = targetHeight;
    else assetOpts.scale = scale;
    return placeGltfAsset(url, assetOpts).then((shipObj) => {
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
  const globalBatchSec = { name: '_global', group: mapGroup };
  const groundBlockedFootprints = [];
  function addBoxVisual(minX, maxX, minY, maxY, minZ, maxZ, material, { tileSize = 4, solid = true } = {}) {
    if (material !== matGround && material !== matRim && maxY > 0.01 && minY < 1.2) {
      groundBlockedFootprints.push([minX - 0.55, maxX + 0.55, minZ - 0.55, maxZ + 0.55]);
    }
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
    const isGlobalTerrain = w >= 120 || d >= 120;
    if (isGlobalTerrain) {
      mapGroup.add(mesh);
      staticBoxBatches.push({ secObj: globalBatchSec, geom, material, castSh, cx, cy, cz, mesh });
    } else {
      const secObj = getTargetChunk(cx, cz);
      secObj.group.add(mesh);
      noteSectorBounds(secObj, cx, cz, false);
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
      const roofSec = getTargetChunk(cx, cz);
      const roofOwner = roofSec.group;
      noteSectorBounds(roofSec, cx, cz, false);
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
    { minX: 15.0, maxX: 34.8, minZ: 1.8, maxZ: 12.8, floorY: -1.55 },     // Shogun Lotus Lake -> East River Canal
    { minX: 34.8, maxX: 47.4, minZ: -17.0, maxZ: 26.0, floorY: -1.65 },   // East Mountain River
    { minX: 38.5, maxX: 47.5, minZ: 26.0, maxZ: 74.0, floorY: -1.65 },    // South River Canal -> Southern Jade Lake
    { minX: 47.4, maxX: 67.5, minZ: 4.8, maxZ: 11.2, floorY: -1.65 },     // East Gorge Canal -> East Harbor Bay
    { minX: 67.5, maxX: 126.0, minZ: -16.0, maxZ: 62.0, floorY: -1.75 },  // East Harbor Bay & South Moat Strait
    { minX: 106.0, maxX: 126.0, minZ: -74.0, maxZ: -16.0, floorY: -1.75 }, // North Palace Moat Strait
    { minX: 126.0, maxX: 140.0, minZ: -9.8, maxZ: -4.2, floorY: -1.55 },  // Imperial Palace Water-Gate Canal
    { minX: 140.0, maxX: 152.0, minZ: -12.0, maxZ: -2.0, floorY: -1.45 }, // Imperial Palace Koi Pond
    { minX: 104.0, maxX: 126.0, minZ: 62.0, maxZ: 66.0, floorY: -1.75 },  // East Harbor <-> SE Naval Cove Strait
    { minX: -108.0, maxX: -79.0, minZ: -27.0, maxZ: -5.0, floorY: -1.55 }, // West Onsen Geothermal Lake
    { minX: -107.0, maxX: -98.0, minZ: -5.0, maxZ: 31.8, floorY: -1.55 }, // West Onsen South Canal
    { minX: -244.0, maxX: -107.0, minZ: 31.4, maxZ: 35.6, floorY: -1.60 }, // West Farmstead Ocean Canal
    { minX: -107.0, maxX: -69.0, minZ: 31.4, maxZ: 43.0, floorY: -1.55 }, // West Canyon River
    { minX: -58.0, maxX: -48.0, minZ: -224.0, maxZ: -124.0, floorY: -1.65 }, // North Mountain Ocean Canal
    { minX: -53.0, maxX: -19.0, minZ: -124.0, maxZ: -94.0, floorY: -1.65 }, // North Jade Ravine Lake
    { minX: 12.0, maxX: 54.0, minZ: 74.0, maxZ: 112.0, floorY: -1.65 },   // Southern Jade Market Lake
    { minX: 18.5, maxX: 29.5, minZ: 112.0, maxZ: 158.0, floorY: -1.70 },  // South Market Harbour Canal
    { minX: 84.0, maxX: 174.0, minZ: 66.0, maxZ: 118.0, floorY: -1.75 },  // South-East Naval Cove Bay
    { minX: 160.0, maxX: 172.0, minZ: 118.0, maxZ: 158.0, floorY: -1.75 }, // East Shipyard Ocean Canal
    { minX: -72.0, maxX: 172.0, minZ: 158.0, maxZ: 204.0, floorY: -1.85 }, // Far South Grand Commercial Port Harbour (joins East Canal & Ocean cleanly!)
  ];
  buildTerrainWithWaterBasins(-244, 326, -224, 204, waterBasins);
  addBoxVisual(-244.6, 326.6, -2.6, -2.0, -224.6, 204.6, matRim, { tileSize: 8, solid: false });

  // 360-degree Coastal Region Sandy Beaches, Seabed Shelf & Endless Pelagic Ocean Sea (overlap island edge + tapered canal mouths -> ZERO seams or square slabs!)
  function addCoastalBeachSegment(x0, x1, z0, z1, slopeDir, walkBand = 16.0, { taperMin = 0, taperMax = 0 } = {}) {
    const rimOverlap = 1.6;
    const mx0 = slopeDir === 'E' ? x0 - rimOverlap : x0;
    const mx1 = slopeDir === 'W' ? x1 + rimOverlap : x1;
    const mz0 = slopeDir === 'S' ? z0 - rimOverlap : z0;
    const mz1 = slopeDir === 'N' ? z1 + rimOverlap : z1;
    const w = mx1 - mx0;
    const d = mz1 - mz0;
    const segX = Math.max(slopeDir === 'W' || slopeDir === 'E' ? 24 : 40, Math.min(96, Math.round(w / 4.5)));
    const segZ = Math.max(slopeDir === 'N' || slopeDir === 'S' ? 24 : 40, Math.min(96, Math.round(d / 4.5)));
    const geom = new THREE.PlaneGeometry(w, d, segX, segZ);
    geom.rotateX(-Math.PI * 0.5);
    const pos = geom.attributes.position;
    const smoothstep = (e0, e1, v) => {
      const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0)));
      return t * t * (3 - 2 * t);
    };
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = (mx0 + mx1) * 0.5 + lx;
      const wz = (mz0 + mz1) * 0.5 + lz;
      let distOut = 0;
      let inDist = 0;
      let along = 0;
      if (slopeDir === 'N') {
        distOut = Math.max(0, z1 - wz);
        inDist = Math.max(0, wz - z1);
        along = wx;
      } else if (slopeDir === 'S') {
        distOut = Math.max(0, wz - z0);
        inDist = Math.max(0, z0 - wz);
        along = wx;
      } else if (slopeDir === 'W') {
        distOut = Math.max(0, x1 - wx);
        inDist = Math.max(0, wx - x1);
        along = wz;
      } else if (slopeDir === 'E') {
        distOut = Math.max(0, wx - x0);
        inDist = Math.max(0, x0 - wx);
        along = wz;
      } else if (slopeDir === 'CORNER') {
        const ix = x1 <= -240 ? x1 : x0;
        const iz = z1 <= -220 ? z1 : z0;
        const cx = Math.abs(wx - ix);
        const cz = Math.abs(wz - iz);
        distOut = Math.hypot(cx, cz);
        // Smoothly match the adjacent straight beach shoreCurve right along the x=ix and z=iz seams
        const tAngle = cx + cz > 0.01 ? cz / (cx + cz) : 0.5;
        const cX = Math.sin(ix * 0.045) * 2.2 + Math.cos(ix * 0.095) * 1.1;
        const cZ = Math.sin(iz * 0.045) * 2.2 + Math.cos(iz * 0.095) * 1.1;
        along = null;
        distOut += (cX * tAngle + cZ * (1.0 - tAngle)) * smoothstep(2.0, 10.0, distOut);
      }
      const span = slopeDir === 'W' || slopeDir === 'E' ? (x1 - x0) : (z1 - z0);
      const shoreCurve = along === null ? 0 : (Math.sin(along * 0.045) * 2.2 + Math.cos(along * 0.095) * 1.1);
      const effDist = distOut > 0 ? Math.max(0.0, distOut + shoreCurve * smoothstep(2.0, 10.0, distOut)) : 0;
      const t = Math.min(1.0, effDist / Math.max(1.0, span));
      const dune = Math.sin(wx * 0.07 + wz * 0.06) * 0.03 * (1.0 - t);
      let elev;
      if (inDist > 0) {
        const rimBase = 0.24 + dune * 0.5;
        elev = rimBase * (1.0 - smoothstep(0, rimOverlap, inDist)) + 0.004;
      } else {
        // Gentle dry beach crown (+0.24..0.30m) safely above calm coastal water, dropping smoothly below ocean past ~17.2m
        elev = t < 0.34 ? Math.max(0.22, 0.24 + smoothstep(0.0, 0.26, t) * 0.06 + dune * 0.6) : 0.28 - ((t - 0.34) / 0.66) * 1.92;
      }
      // Smoothly taper beach ends down below water near canal/harbor mouths so no square sandy edge sticks into waves!
      let mouthMul = 1.0;
      if (taperMin > 0) {
        const axisCoord = (slopeDir === 'W' || slopeDir === 'E') ? wz : wx;
        const axisStart = (slopeDir === 'W' || slopeDir === 'E') ? z0 : x0;
        mouthMul = Math.min(mouthMul, smoothstep(axisStart, axisStart + taperMin, axisCoord));
      }
      if (taperMax > 0) {
        const axisCoord = (slopeDir === 'W' || slopeDir === 'E') ? wz : wx;
        const axisEnd = (slopeDir === 'W' || slopeDir === 'E') ? z1 : x1;
        mouthMul = Math.min(mouthMul, smoothstep(axisEnd, axisEnd - taperMax, axisCoord));
      }
      if (mouthMul < 1.0) {
        elev = -1.42 + (elev - (-1.42)) * mouthMul;
      }
      pos.setY(i, elev);
    }
    geom.computeVertexNormals();
    const mesh = new THREE.Mesh(geom, matCoastSand);
    mesh.position.set((mx0 + mx1) * 0.5, 0, (mz0 + mz1) * 0.5);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mapGroup.add(mesh);

    // Walkable dry sand beach collider strip right outside island borders
    if (walkBand > 0) {
      if (slopeDir === 'N') pushCollider({ type: 'box', minX: x0 + taperMin * 0.4, maxX: x1 - taperMax * 0.4, minY: -0.5, maxY: 0.24, minZ: z1 - walkBand, maxZ: z1 });
      if (slopeDir === 'S') pushCollider({ type: 'box', minX: x0 + taperMin * 0.4, maxX: x1 - taperMax * 0.4, minY: -0.5, maxY: 0.24, minZ: z0, maxZ: z0 + walkBand });
      if (slopeDir === 'W') pushCollider({ type: 'box', minX: x1 - walkBand, maxX: x1, minY: -0.5, maxY: 0.24, minZ: z0 + taperMin * 0.4, maxZ: z1 - taperMax * 0.4 });
      if (slopeDir === 'E') pushCollider({ type: 'box', minX: x0, maxX: x0 + walkBand, minY: -0.5, maxY: 0.24, minZ: z0 + taperMin * 0.4, maxZ: z1 - taperMax * 0.4 });
    }
  }

  // Coastal Sand Beaches wrapping island borders cleanly around all 4 Ocean Mouths
  addCoastalBeachSegment(-244.0, -58.0, -266.0, -224.0, 'N', 15.0, { taperMax: 9.0 });  // North-West Beach
  addCoastalBeachSegment(-48.0, 326.0, -266.0, -224.0, 'N', 15.0, { taperMin: 9.0 });   // North-East Beach
  addCoastalBeachSegment(-286.0, -244.0, -224.0, 31.4, 'W', 15.0, { taperMax: 8.5 });   // West-North Beach
  addCoastalBeachSegment(-286.0, -244.0, 35.6, 204.0, 'W', 15.0, { taperMin: 8.5 });    // West-South Beach
  addCoastalBeachSegment(326.0, 368.0, -224.0, 204.0, 'E', 15.0);                       // East Grand Coast Beach
  addCoastalBeachSegment(-244.0, -72.0, 204.0, 246.0, 'S', 15.0, { taperMax: 9.0 });    // South-West Coastal Beach
  addCoastalBeachSegment(172.0, 326.0, 204.0, 246.0, 'S', 15.0, { taperMin: 9.5 });     // South-East Coastal Beach
  // Rounded sandy coastal corner coves (SE/SW/NE/NW)
  addCoastalBeachSegment(-286.0, -244.0, -266.0, -224.0, 'CORNER', 0);
  addCoastalBeachSegment(326.0, 368.0, -266.0, -224.0, 'CORNER', 0);
  addCoastalBeachSegment(-286.0, -244.0, 204.0, 246.0, 'CORNER', 0);
  addCoastalBeachSegment(326.0, 368.0, 204.0, 246.0, 'CORNER', 0);

  // Near + Far Ocean Planes matching exact water surface elevation y=0.04 & seamless canal/harbor mouths!
  createOceanPlane(1250, 340, 41, 0.04, -394, 112, 42);    // Near North Ocean (-584..666, -564..-224)
  createOceanPlane(1250, 340, 41, 0.04, 374, 112, 42);     // Near South Ocean (-584..666, 204..544)
  createOceanPlane(340, 428, -414, 0.04, -10, 42, 64);     // Near West Ocean (-584..-244, -224..204)
  createOceanPlane(340, 428, 496, 0.04, -10, 42, 64);      // Near East Ocean (326..666, -224..204)
  createOceanPlane(3090, 960, 41, 0.04, -1044, 16, 10, true);    // Far North Horizon Ocean
  createOceanPlane(3090, 960, 41, 0.04, 1024, 16, 10, true);     // Far South Horizon Ocean
  createOceanPlane(920, 1108, -1044, 0.04, -10, 10, 14, true);   // Far West Horizon Ocean
  createOceanPlane(920, 1108, 1126, 0.04, -10, 10, 14, true);    // Far East Horizon Ocean
  // Underwater stone-to-sand seabed apron under canal/harbor mouths so transparent water fades smoothly without cutoff edges
  addBoxVisual(-72.0, 172.0, -2.4, -1.75, 204.0, 214.0, matStoneBlock, { tileSize: 3.0, solid: false });
  addBoxVisual(-72.0, 172.0, -2.4, -1.95, 214.0, 240.0, matCoastSand, { tileSize: 5.5, solid: false });
  addBoxVisual(-58.0, -48.0, -2.4, -1.65, -234.0, -224.0, matStoneBlock, { tileSize: 3.0, solid: false });
  addBoxVisual(-58.0, -48.0, -2.4, -1.90, -256.0, -234.0, matCoastSand, { tileSize: 5.5, solid: false });
  addBoxVisual(-254.0, -244.0, -2.4, -1.60, 31.4, 35.6, matStoneBlock, { tileSize: 3.0, solid: false });
  addBoxVisual(-276.0, -254.0, -2.4, -1.85, 31.4, 35.6, matCoastSand, { tileSize: 5.5, solid: false });
  addBoxVisual(-680.0, 760.0, -3.2, -2.35, -680.0, 680.0, matCoastSand, { tileSize: 12.0, solid: false });

  // Helper: Medieval Stone Road segment with chiseled flanking stone curb borders
  const roadRects = [];
  const bridgeAnchors = [];
  function addStoneRoad(minX, maxX, minZ, maxZ, curbAxis = 'x', h = 0.055) {
    roadRects.push({ minX, maxX, minZ, maxZ, curbAxis, h });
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

  // Helper: High-Clearance Arched Canal Bridge (deckY >= 2.10m so 2-person boats sail cleanly underneath!)
  function addHighCanalBridge(axis, c0, c1, cross0, cross1, deckY = 2.15, rampLen = 4.2) {
    bridgeAnchors.push({ axis, c0, c1, cross0, cross1, deckY });
    const span = c1 - c0;
    const inner0 = c0 + Math.min(rampLen, span * 0.28);
    const inner1 = c1 - Math.min(rampLen, span * 0.28);
    if (axis === 'x') {
      // Road runs along X; canal flows along Z
      addBoxVisual(inner0 - 0.55, inner0 + 0.15, -1.75, deckY, cross0, cross1, matStoneBlock, { tileSize: 1.8, solid: true });
      addBoxVisual(inner1 - 0.15, inner1 + 0.55, -1.75, deckY, cross0, cross1, matStoneBlock, { tileSize: 1.8, solid: true });
      addBoxVisual(inner0, inner1, deckY - 0.24, deckY, cross0, cross1, matCrimsonWood, { tileSize: 2.0, solid: true });
      colliders.push(
        { type: 'ramp', minX: c0, maxX: inner0, minZ: cross0, maxZ: cross1, yStart: 0.055, yEnd: deckY, axis: 'x', dir: 1, thickness: 0.36 },
        { type: 'ramp', minX: inner1, maxX: c1, minZ: cross0, maxZ: cross1, yStart: deckY, yEnd: 0.055, axis: 'x', dir: 1, thickness: 0.36 }
      );
      const rLenL = inner0 - c0;
      const rLenR = c1 - inner1;
      const angL = Math.atan2(deckY - 0.055, rLenL);
      const angR = Math.atan2(deckY - 0.055, rLenR);
      const mL = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(rLenL, deckY - 0.055), 0.18, cross1 - cross0), matDarkWood);
      mL.position.set((c0 + inner0) * 0.5, (deckY + 0.055) * 0.5, (cross0 + cross1) * 0.5);
      mL.rotation.z = angL;
      mL.castShadow = true;
      mL.receiveShadow = true;
      const mR = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(rLenR, deckY - 0.055), 0.18, cross1 - cross0), matDarkWood);
      mR.position.set((inner1 + c1) * 0.5, (deckY + 0.055) * 0.5, (cross0 + cross1) * 0.5);
      mR.rotation.z = -angR;
      mR.castShadow = true;
      mR.receiveShadow = true;
      const sec = getTargetChunk((c0 + c1) * 0.5, (cross0 + cross1) * 0.5).group;
      sec.add(mL, mR);
      for (const px of [inner0, inner1]) {
        for (const pz of [cross0 + 0.18, cross1 - 0.18]) {
          addBoxVisual(px - 0.12, px + 0.12, deckY, deckY + 0.92, pz - 0.12, pz + 0.12, matCrimsonWood, { tileSize: 1.2, solid: false });
        }
      }
    } else {
      // Road runs along Z; canal flows along X
      addBoxVisual(cross0, cross1, -1.75, deckY, inner0 - 0.55, inner0 + 0.15, matStoneBlock, { tileSize: 1.8, solid: true });
      addBoxVisual(cross0, cross1, -1.75, deckY, inner1 - 0.15, inner1 + 0.55, matStoneBlock, { tileSize: 1.8, solid: true });
      addBoxVisual(cross0, cross1, deckY - 0.24, deckY, inner0, inner1, matCrimsonWood, { tileSize: 2.0, solid: true });
      colliders.push(
        { type: 'ramp', minX: cross0, maxX: cross1, minZ: c0, maxZ: inner0, yStart: 0.055, yEnd: deckY, axis: 'z', dir: 1, thickness: 0.36 },
        { type: 'ramp', minX: cross0, maxX: cross1, minZ: inner1, maxZ: c1, yStart: deckY, yEnd: 0.055, axis: 'z', dir: 1, thickness: 0.36 }
      );
      const rLenL = inner0 - c0;
      const rLenR = c1 - inner1;
      const angL = Math.atan2(deckY - 0.055, rLenL);
      const angR = Math.atan2(deckY - 0.055, rLenR);
      const mL = new THREE.Mesh(new THREE.BoxGeometry(cross1 - cross0, 0.18, Math.hypot(rLenL, deckY - 0.055)), matDarkWood);
      mL.position.set((cross0 + cross1) * 0.5, (deckY + 0.055) * 0.5, (c0 + inner0) * 0.5);
      mL.rotation.x = -angL;
      mL.castShadow = true;
      mL.receiveShadow = true;
      const mR = new THREE.Mesh(new THREE.BoxGeometry(cross1 - cross0, 0.18, Math.hypot(rLenR, deckY - 0.055)), matDarkWood);
      mR.position.set((cross0 + cross1) * 0.5, (deckY + 0.055) * 0.5, (inner1 + c1) * 0.5);
      mR.rotation.x = angR;
      mR.castShadow = true;
      mR.receiveShadow = true;
      const sec = getTargetChunk((cross0 + cross1) * 0.5, (c0 + c1) * 0.5).group;
      sec.add(mL, mR);
      for (const px of [cross0 + 0.18, cross1 - 0.18]) {
        for (const pz of [inner0, inner1]) {
          addBoxVisual(px - 0.12, px + 0.12, deckY, deckY + 0.92, pz - 0.12, pz + 0.12, matCrimsonWood, { tileSize: 1.2, solid: false });
        }
      }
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

  // 3 Pooled PointLight slots tracking nearest street lamps, houses & campfires cleanly (fast fragment shading + rich night glow)
  const lightAnchors = [];
  const POOL_LIGHT_COUNT = 3;
  const pooledLights = [];
  for (let i = 0; i < POOL_LIGHT_COUNT; i++) {
    const pl = new THREE.PointLight(0xff9b42, 0, 26, 1.35);
    pooledLights.push(pl);
    mapGroup.add(pl);
  }
  function registerLightAnchor(x, y, z, color, intensity, distance, decay, nightBoost = true) {
    lightAnchors.push({ x, y, z, color, intensity, distance, decay, nightBoost });
  }

  // Instanced warm lantern bulbs + additive soft glow halos + instanced street washi paper shades (only 4 draw calls total across 200+ lamps!)
  const lampGlows = [];
  const lampBulbMats = [];
  const lampHaloMats = [];
  const instLanternPaperMats = [];
  const instLanternCapMats = [];
  const houseAnchors = [];
  const nightGlowMats = new Map();
  const beaconGlowMats = [];
  const boatLanternMats = [];
  let nightGlowFactor = 0;
  const lampDummy = new THREE.Object3D();
  const matLampBulb = new THREE.MeshStandardMaterial({
    color: 0xffebd0,
    emissive: new THREE.Color(0xff9f38),
    emissiveIntensity: 0.16,
    roughness: 0.25,
    metalness: 0.0,
  });
  const matLanternPaper = new THREE.MeshStandardMaterial({
    color: 0xf6e6c8,
    emissive: new THREE.Color(0xff9a34),
    emissiveIntensity: 0.10,
    roughness: 0.72,
    metalness: 0.0,
  });
  const matLampHalo = new THREE.MeshBasicMaterial({
    color: 0xff9a34,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
  function registerLampGlow(x, y, z, { scale = 1.0, intensity = 5.4, distance = 22, registerPool = true } = {}) {
    for (let i = 0; i < lampGlows.length; i++) {
      const g = lampGlows[i];
      if (Math.abs(g.x - x) < 0.6 && Math.abs(g.z - z) < 0.6 && Math.abs(g.y - y) < 0.9) return;
    }
    lampGlows.push({ x, y, z, scale });
    lampDummy.rotation.set(0, 0, 0);
    lampDummy.position.set(x, y, z);
    lampDummy.scale.setScalar(scale);
    lampDummy.updateMatrix();
    lampBulbMats.push(lampDummy.matrix.clone());
    lampDummy.scale.setScalar(scale);
    lampDummy.updateMatrix();
    lampHaloMats.push(lampDummy.matrix.clone());
    if (registerPool) {
      registerLightAnchor(x, y + 0.15, z, 0xff9e3e, intensity, distance, 1.45, true);
    }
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

  function deinterleaveAndNormalizeGeom(srcGeom, relMatrix, keepKeys) {
    if (!srcGeom || !srcGeom.attributes || !srcGeom.attributes.position) return null;
    const work = new THREE.BufferGeometry();
    for (const k of keepKeys) {
      const attr = srcGeom.attributes[k];
      if (!attr) return null;
      if (attr.isInterleavedBufferAttribute) {
        const cnt = attr.count;
        const itemSize = attr.itemSize;
        const arr = new Float32Array(cnt * itemSize);
        for (let i = 0; i < cnt; i++) {
          arr[i * itemSize] = attr.getX(i);
          if (itemSize > 1) arr[i * itemSize + 1] = attr.getY(i);
          if (itemSize > 2) arr[i * itemSize + 2] = attr.getZ(i);
          if (itemSize > 3) arr[i * itemSize + 3] = attr.getW(i);
        }
        work.setAttribute(k, new THREE.BufferAttribute(arr, itemSize, attr.normalized));
      } else {
        work.setAttribute(k, attr.clone());
      }
    }
    if (srcGeom.index) work.setIndex(srcGeom.index.clone());
    const out = work.index ? work.toNonIndexed() : work;
    if (out !== work) work.dispose();
    out.applyMatrix4(relMatrix);
    if (relMatrix.determinant() < 0) {
      for (const k of Object.keys(out.attributes)) {
        const a = out.attributes[k];
        const sz = a.itemSize;
        const arr = a.array;
        for (let i = 0; i + 2 < a.count; i += 3) {
          const i1 = (i + 1) * sz;
          const i2 = (i + 2) * sz;
          for (let c = 0; c < sz; c++) {
            const tmp = arr[i1 + c];
            arr[i1 + c] = arr[i2 + c];
            arr[i2 + c] = tmp;
          }
        }
        a.needsUpdate = true;
      }
    }
    if (!out.attributes.normal) out.computeVertexNormals();
    return out;
  }

  function mergeStaticGltfByMaterial(sceneRoot) {
    const meshes = [];
    let hasUnsupported = false;
    sceneRoot.traverse((ch) => {
      if (!ch.isMesh || !ch.visible) return;
      if (!ch.geometry || Array.isArray(ch.material) || !ch.material || (ch.morphTargetInfluences && ch.morphTargetInfluences.length > 0)) {
        hasUnsupported = true;
        return;
      }
      meshes.push(ch);
    });
    if (hasUnsupported || meshes.length <= 1) return;

    const buckets = new Map();
    const matIds = new WeakMap();
    let nextMid = 1;
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      let mid = matIds.get(m.material);
      if (!mid) {
        mid = nextMid++;
        matIds.set(m.material, mid);
      }
      const glowHint = /paper|glass|glow|light|lamp|shade|candle|flame|washi|window|shoji|screen|lantern/i.test(m.name || '') ? 1 : 0;
      const key = `${mid}|${glowHint}`;
      let b = buckets.get(key);
      if (!b) {
        b = { mat: m.material, name: m.name || '', items: [] };
        buckets.set(key, b);
      }
      b.items.push(m);
    }
    if (buckets.size >= meshes.length) return;

    const invRoot = sceneRoot.matrixWorld.clone().invert();
    const relMat = new THREE.Matrix4();
    const builtMeshes = [];
    let failed = false;

    for (const b of buckets.values()) {
      let commonKeys = null;
      for (let i = 0; i < b.items.length; i++) {
        const g = b.items[i].geometry;
        if (!g || !g.attributes || !g.attributes.position) {
          failed = true;
          break;
        }
        const keys = ['position', 'normal', 'uv'].filter((k) => Boolean(g.attributes[k]));
        if (!commonKeys) commonKeys = keys;
        else commonKeys = commonKeys.filter((k) => g.attributes[k]);
      }
      if (failed || !commonKeys || !commonKeys.includes('position')) {
        failed = true;
        break;
      }
      const prepped = [];
      for (let i = 0; i < b.items.length; i++) {
        const m = b.items[i];
        relMat.multiplyMatrices(invRoot, m.matrixWorld);
        const pg = deinterleaveAndNormalizeGeom(m.geometry, relMat, commonKeys);
        if (!pg) {
          failed = true;
          break;
        }
        prepped.push(pg);
      }
      if (failed) {
        prepped.forEach((g) => g.dispose());
        break;
      }
      const mergedGeom = prepped.length === 1 ? prepped[0] : mergeGeometries(prepped, false);
      if (!mergedGeom) {
        prepped.forEach((g) => g.dispose());
        failed = true;
        break;
      }
      if (prepped.length > 1) prepped.forEach((g) => g.dispose());
      const mergedMesh = new THREE.Mesh(mergedGeom, b.mat);
      mergedMesh.name = b.name;
      mergedMesh.receiveShadow = true;
      builtMeshes.push(mergedMesh);
    }

    if (failed || builtMeshes.length === 0) {
      builtMeshes.forEach((m) => m.geometry?.dispose?.());
      return;
    }
    sceneRoot.clear();
    for (let i = 0; i < builtMeshes.length; i++) {
      sceneRoot.add(builtMeshes[i]);
    }
    sceneRoot.updateMatrixWorld(true);
  }

  function sanitizeGltfOnce(gltf, url = '') {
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
    const hasAnims = Boolean(gltf.animations && gltf.animations.length > 0);
    const isBoulderPack = /rock_moss_set_/i.test(url || '');
    if (!hasSkin && !hasAnims && !isBoulderPack) {
      mergeStaticGltfByMaterial(gltf.scene);
    }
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
      const meta = sanitizeGltfOnce(gltf, url);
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
      const isFarCoast = Math.abs(x) > 220 || Math.abs(z) > 195;
      const allowCast = !isFarCoast && (kind === 'boulder' ? heightSpan >= 2.8 : (heightSpan >= 3.2 && !isFoliage));
      const isSmallDetail = heightSpan < 1.9 && !/Bridge|Door|Wall|Floor|Ramp|Plank|Pier/i.test(url);
      const targetSector = getTargetChunk(x, z);
      const mountParent = targetSector ? (isSmallDetail ? targetSector.detailGroup : targetSector.group) : mapGroup;
      noteSectorBounds(targetSector, x, z, isSmallDetail);

      const finalBox = new THREE.Box3(
        new THREE.Vector3(worldBox.minX + offX, worldBox.minY + dy, worldBox.minZ + offZ),
        new THREE.Vector3(worldBox.maxX + offX, worldBox.maxY + dy, worldBox.maxZ + offZ)
      );

      const isLampAsset = /Lamp|lantern|chandelier|diya/i.test(url);
      const isHouseAsset = /ryokan|house_traditional|chinese_house|samurai_townhouse|bamboo_retreat|feudal_timber|chinese_farm_house/i.test(url);
      obj.traverse((ch) => {
        if (ch.isMesh) {
          ch.castShadow = allowCast;
          ch.receiveShadow = true;
          if (isLampAsset || isHouseAsset) {
            const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
            for (const m of mats) {
              if (!m || nightGlowMats.has(m)) continue;
              const nm = `${m.name || ''} ${ch.name || ''}`;
              const isWindowOrLampPart = isLampAsset
                ? (/paper|glass|glow|light|lamp|shade|candle|flame|washi|emissive|lattice|rice|core|lantern/i.test(nm) ||
                    (m.emissiveIntensity > 0) ||
                    (m.color && m.color.r > 0.56 && m.color.g > 0.42 && !/wood|iron|metal|stone|dark|bark|rock/i.test(nm)))
                : /window|shoji|glass|paper|glow|lamp|lantern|screen|door_paper/i.test(nm);
              if (isWindowOrLampPart) {
                const maxEm = isLampAsset ? 1.85 : 1.45;
                nightGlowMats.set(m, {
                  baseColor: m.emissive ? m.emissive.clone() : new THREE.Color(0xff9c38),
                  baseIntensity: m.emissiveIntensity || 0.08,
                  maxIntensity: maxEm,
                });
                if (!m.emissive || (m.emissive.r + m.emissive.g + m.emissive.b) < 0.05) {
                  m.emissive = new THREE.Color(isLampAsset ? 0xff9f3c : 0xffa64a);
                }
                m.emissiveIntensity = THREE.MathUtils.lerp(m.emissiveIntensity || 0.08, maxEm, nightGlowFactor);
              }
            }
          }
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
        if (isTreeMode && heightSpan > 2.2) {
          const rxCanopy = (finalBox.max.x - finalBox.min.x) * 0.54;
          const rzCanopy = (finalBox.max.z - finalBox.min.z) * 0.54;
          canopyOccluders.push({
            x: (finalBox.min.x + finalBox.max.x) * 0.5,
            y: finalBox.min.y + heightSpan * 0.64,
            z: (finalBox.min.z + finalBox.max.z) * 0.5,
            r: Math.max(1.4, Math.min(7.5, Math.max(rxCanopy, rzCanopy))),
            minY: finalBox.min.y + heightSpan * 0.28,
            maxY: finalBox.max.y,
          });
        }
      } else if (
        collide === 'voxel' ||
        collide === 'trimesh' ||
        (collide === 'box' &&
          (kind === 'boulder' ||
            /torii|mossy_rock|peak_mountain|dragon|gate|passage|\/models\/rocks\/|house|villa|sanctum|pagoda|castle|temple|kura|ryokan|townhouse|retreat|shrine|tower|inn|cottage|shelter|keep|door|bell|japanese_set/i.test(url)))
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
        meta = sanitizeGltfOnce(next.gltf, next.url);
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
    const { x = 0, y = 0, z = 0, rotY = 0, targetHeight = null } = opts;
    if (/stone_toro_lantern/i.test(url)) {
      registerLampGlow(x, y + (targetHeight || 2.15) * 0.72, z, { scale: 0.92, intensity: 5.2, distance: 22 });
    } else if (/wooden_lantern_01/i.test(url)) {
      registerLampGlow(x, y + (targetHeight || 0.62) * 0.54, z, { scale: 0.65, intensity: 4.4, distance: 18 });
    } else if (/chinese_chandelier|lantern_chandelier/i.test(url)) {
      registerLampGlow(x, y + (targetHeight || 1.05) * 0.45, z, { scale: 1.05, intensity: 5.8, distance: 22 });
    } else if (/brass_diya|Lantern_01/i.test(url)) {
      registerLampGlow(x, y + (targetHeight || 0.45) * 0.55, z, { scale: 0.55, intensity: 3.8, distance: 15 });
    } else if (/Lamp0|OutterLamp/i.test(url)) {
      registerLampGlow(x, y + (targetHeight || 0.95) * 0.48, z, { scale: 0.92, intensity: 5.2, distance: 22 });
    } else if (/ryokan|house_traditional|chinese_house|samurai_townhouse|bamboo_retreat|feudal_timber|chinese_farm_house/i.test(url)) {
      houseAnchors.push({ url, x, y, z, rotY, targetHeight: targetHeight || 6.2 });
    }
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

  // True 360-degree solid volumetric boulder & rock formations (ZERO 1-sided cliff face strips or flat pancake shells!)
  const cliffRockVariants = [
    { url: '/models/rocks/boulder_granite_04.glb', hMul: 0.88, sink: -0.36 },
    { url: '/models/rocks/boulder_granite_03.glb', hMul: 0.74, sink: -0.34 },
    { url: '/models/rocks/boulder_granite_05.glb', hMul: 0.82, sink: -0.36 },
    { url: '/models/rocks/boulder_moss_07.glb', hMul: 0.76, sink: -0.34 },
  ];
  function getCoastGroundSink(x, z, baseSink = -0.40) {
    const dx = x < -244 ? (-244 - x) : (x > 326 ? (x - 326) : 0);
    const dz = z < -224 ? (-224 - z) : (z > 204 ? (z - 204) : 0);
    const out = Math.max(dx, dz);
    if (out <= 0) return baseSink;
    const t = Math.min(1.0, out / 42.0);
    const beachY = t < 0.36 ? 0.12 : 0.14 - ((t - 0.36) / 0.64) * 1.62;
    return +(Math.min(baseSink, beachY - 0.52)).toFixed(2);
  }
  const accentRockNodes = [
    'rock_moss_set_01_rock02',
    'rock_moss_set_02_rock09',
    'rock_moss_set_01_rock04',
    'rock_moss_set_02_rock10',
    'rock_moss_set_02_rock11',
    'rock_moss_set_01_rock05',
    'rock_moss_set_02_rock12',
    'rock_moss_set_02_rock07',
  ];
  function placeFullCliffOutcrop(x, z, rotY = 0, targetHeight = 5.8) {
    const hash = Math.abs(Math.round(x * 7.3 + z * 13.7));
    const v = cliffRockVariants[hash % cliffRockVariants.length];
    const scaledH = +(targetHeight * v.hMul).toFixed(2);
    placeGltfAsset(v.url, {
      x,
      y: getCoastGroundSink(x, z, v.sink),
      z,
      rotY,
      targetHeight: scaledH,
      collide: 'trimesh',
    });
    const r = Math.max(2.1, targetHeight * 0.42);
    const nA = accentRockNodes[(hash + 1) % accentRockNodes.length];
    const nB = accentRockNodes[(hash + 4) % accentRockNodes.length];
    const ax = x + Math.cos(rotY) * r;
    const az = z - Math.sin(rotY) * r;
    placeMossBoulder(nA, {
      x: ax,
      y: getCoastGroundSink(ax, az, -0.26),
      z: az,
      rotY: rotY + 0.85,
      targetHeight: +(targetHeight * 0.42).toFixed(2),
      collide: 'voxel',
    });
    const bx = x - Math.cos(rotY) * r;
    const bz = z + Math.sin(rotY) * r;
    placeGltfAsset('/models/rocks/boulder_granite_05.glb', {
      x: bx,
      y: getCoastGroundSink(bx, bz, -0.24),
      z: bz,
      rotY: rotY - 0.9,
      targetHeight: +(Math.min(2.1, targetHeight * 0.30)).toFixed(2),
      collide: 'trimesh',
    });
    const cx = x + Math.sin(rotY) * (r * 0.72);
    const cz = z + Math.cos(rotY) * (r * 0.72);
    placeMossBoulder(nB, {
      x: cx,
      y: getCoastGroundSink(cx, cz, -0.24),
      z: cz,
      rotY: rotY + 1.4,
      targetHeight: +(targetHeight * 0.32).toFixed(2),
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
    beaconGlowMats.push(beaconGlow.material);
    beaconGlow.position.set(cx, baseY + 9.75, cz);
    beaconGlow.matrixAutoUpdate = false;
    beaconGlow.updateMatrix();
    mapGroup.add(beaconGlow);
    registerLampGlow(cx, baseY + 9.75, cz, { scale: 1.55, intensity: 6.4, distance: 28, registerPool: false });
    registerLightAnchor(cx, baseY + 9.9, cz, 0xffae42, 5.6, 24, 1.4, true);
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

    const lanternY = baseY + postH - 1.55;
    registerLampGlow(x + armDir * 0.48, lanternY + 0.45, z, { scale: 1.0, intensity: 5.5, distance: 22 });
    placeGltfAsset(url, { x: x + armDir * 0.48, y: lanternY, z, targetHeight: 0.95, collide: 'box', colliderScale: 0.78 });
    addColliderBox(x, baseY, z, 0.48, postH, 0.48);
  }

  // Zero-draw-call instanced cedar street/house lantern (uses batched posts, arms, feet, glowing washi shade, roof cap & halo!)
  function placeInstancedStandingLantern(x, baseY, z, { armDir = 1, postH = 2.68 } = {}) {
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

    const lx = x + armDir * 0.48;
    const ly = baseY + postH - 0.62;
    // Glowing washi paper box + dark cedar cap
    lDummy.position.set(lx, ly, z);
    lDummy.scale.set(0.36, 0.54, 0.36);
    lDummy.updateMatrix();
    instLanternPaperMats.push(lDummy.matrix.clone());

    lDummy.position.set(lx, ly + 0.30, z);
    lDummy.scale.set(0.52, 0.11, 0.52);
    lDummy.updateMatrix();
    instLanternCapMats.push(lDummy.matrix.clone());

    lDummy.position.set(lx, ly - 0.30, z);
    lDummy.scale.set(0.42, 0.08, 0.42);
    lDummy.updateMatrix();
    instLanternCapMats.push(lDummy.matrix.clone());

    registerLampGlow(lx, ly, z, { scale: 1.05, intensity: 5.8, distance: 26 });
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

  placeGltfAsset('/models/world/BellStructure.glb', { x: 0, y: 1.82, z: -10.5, scale: 1, collide: 'trimesh' });
  placeGltfAsset('/models/world/Bell.glb', { x: 0, y: 1.82 + 1.05, z: -10.5, scale: 0.95, collide: 'trimesh' });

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
  // 5. ZONE C — WEST SAMURAI LOOKOUT PAVILION & STEPPED TERRACE (x=-21.2, z=-13.6)
  // -------------------------------------------------------
  // Clean stepped stone approach from the West Dojo Road up onto the Upper Lookout Pavilion (y=4.05m)
  addStoneRoad(-24.8, -22.2, -2.0, 4.2, 'x', 0.05);
  addBoxVisual(-24.8, -22.2, 0, 0.90, -2.0, 0.4, matStoneBlock, { tileSize: 2, solid: true });
  addBoxVisual(-24.8, -22.2, 0, 1.75, -4.6, -2.0, matStoneBlock, { tileSize: 2, solid: true }); // Target 3 landing
  addBoxVisual(-24.8, -22.2, 0, 2.95, -9.2, -4.6, matStoneBlock, { tileSize: 2, solid: true });
  addBoxVisual(-24.8, -22.2, 0, 3.85, -10.8, -9.2, matStoneBlock, { tileSize: 2, solid: true });

  // Elevated Upper Lookout Pavilion Deck (y=4.05m) with timber columns & Kawara canopy roof
  addBoxVisual(-24.4, -18.0, 0, 3.85, -16.8, -10.4, matStoneBlock, { tileSize: 3, solid: true });
  addBoxVisual(-24.6, -17.8, 3.85, 4.05, -17.0, -10.2, matDarkWood, { tileSize: 2, solid: true });
  for (const [cx, cz] of [[-24.0, -16.4], [-18.4, -16.4], [-24.0, -10.8], [-18.4, -10.8]]) {
    addBoxVisual(cx - 0.16, cx + 0.16, 4.05, 7.05, cz - 0.16, cz + 0.16, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(-24.3, -18.1, 7.05, 7.35, -16.7, -10.5, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(-21.2, 7.35, -13.6, 8.2, 8.2, { tiers: 1 });
  placeGltfAsset('/models/world/Banner.glb', { x: -23.8, y: 4.05, z: -16.2, rotY: Math.PI * 0.25, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });
  placeStandingLantern(-18.6, 4.05, -11.0, { url: '/models/world/Lamp02.glb', armDir: -1, postH: 2.4 });

  placeGltfAsset('/models/world/Bench_01_Art.glb', { x: -13.0, y: 0, z: 11.0, rotY: 0.25, scale: 1.0, collide: 'box', colliderScale: 0.92 });

  for (const [bx, bz] of [[-13.8, 2.5], [-14.9, 2.1], [14.5, 11.5]]) {
    placeGltfAsset('/models/world/Barrel.glb', { x: bx, y: 0, z: bz, scale: 1.05, collide: 'box', colliderScale: 0.9 });
  }

  // -------------------------------------------------------
  // 6. ZONE D — EAST HIGH-GROUND BOULDERS, LOTUS POND, CRIMSON BRIDGE & OUTPOST
  // -------------------------------------------------------
  // Photorealistic CC0 Mossy Boulders overlooking central courtyard (voxelized so sloped rock sides match mesh!)
  placeMossBoulder('rock_moss_set_01_rock01', { x: 16.0, y: 0, z: -2.0, rotY: 0.4, targetHeight: 2.35, collide: 'voxel' });
  placeMossBoulder('rock_moss_set_01_rock03', { x: 19.5, y: 0, z: -8.0, rotY: -0.5, targetHeight: 3.75, collide: 'voxel' });

  // Sculpted mossy shoreline stones framing the Shogun Lotus Lake bank (all solid!)
  placeMossBoulder('rock_moss_set_01_rock05', { x: 14.2, y: -0.05, z: 2.0, rotY: 1.1, targetHeight: 1.15, collide: 'voxel' });
  placeMossBoulder('rock_moss_set_01_rock06', { x: 25.6, y: -0.05, z: 13.4, rotY: 2.4, targetHeight: 1.35, collide: 'voxel' });
  placeMossBoulder('rock_moss_set_01_rock04', { x: 26.2, y: -0.05, z: 1.1, rotY: -0.8, targetHeight: 1.45, collide: 'voxel' });

  placeStandingLantern(14.5, 0, -11.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.85 });

  // Serene Shogun Lotus Lake (x = +15..+34.8, z = +1.8..+12.8) connected cleanly East to Mountain River!
  createWaterPlane(19.8, 11.0, 24.9, 0.04, 7.3);
  addFloatingRaft(17.2, 8.6, 1.8, 2.2, 0.18, true); // Rideable pond raft tucked cleanly south of boat lane!
  spawnFloatingDuck(23.5, 4.4, -0.7, 0.4, false);
  spawnFloatingDuck(24.4, 5.2, -1.3, 1.8, true);
  spawnFloatingDuck(19.6, 8.0, 0.9, 2.7, true);
  placeGltfAsset('/models/palace/turtle.glb', { x: 25.0, y: 0.02, z: 11.6, rotY: -0.8, targetHeight: 0.28, collide: 'none' });
  spawnSwimmingFish('/models/palace/guppy_fish.glb', { cx: 20.5, cz: 4.5, radiusX: 2.2, radiusZ: 1.4, depth: -0.55, speed: 0.75, phase: 0.2, targetHeight: 0.26 });
  spawnSwimmingFish('/models/palace/guppy_fish.glb', { cx: 22.8, cz: 7.8, radiusX: 1.8, radiusZ: 1.3, depth: -0.72, speed: 0.92, phase: 2.4, targetHeight: 0.24 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 29.0, cz: 6.5, radiusX: 3.4, radiusZ: 2.2, depth: -0.46, speed: 0.56, phase: 0.8, targetHeight: 0.36 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 19.4, cz: 9.6, radiusX: 2.1, radiusZ: 1.3, depth: -0.54, speed: 0.62, phase: 2.6, targetHeight: 0.34 });
  spawnSwimmingFish('/models/palace/koi_fish.glb', { cx: 23.2, cz: 5.8, radiusX: 1.7, radiusZ: 1.4, depth: -0.62, speed: 0.52, phase: 4.3, targetHeight: 0.38 });
  spawnBird({ mode: 'perch', x: 18.0, y: 0.14, z: 13.0, rotY: -2.4, targetHeight: 0.34, hop: true });
  spawnBird({ mode: 'perch', x: 23.8, y: 0.14, z: 1.5, rotY: 0.6, targetHeight: 0.34, hop: false });
  spawnBird({ mode: 'fly', cx: 21.0, cy: 6.2, cz: 6.5, radiusX: 7.8, radiusZ: 5.5, speed: 0.62, phase: 0.3, targetHeight: 0.44 });
  spawnBird({ mode: 'fly', cx: 21.0, cy: 7.0, cz: 6.5, radiusX: 6.4, radiusZ: 4.8, speed: 0.58, phase: 3.4, targetHeight: 0.42 });
  spawnBird({ mode: 'fly', cx: 0.0, cy: 9.8, cz: -8.0, radiusX: 11.0, radiusZ: 8.5, speed: 0.46, phase: 1.1, targetHeight: 0.46 });
  spawnBird({ mode: 'fly', cx: 0.0, cy: 10.6, cz: -8.0, radiusX: 9.5, radiusZ: 7.5, speed: 0.52, phase: 4.1, targetHeight: 0.44 });
  spawnBird({ mode: 'fly', cx: 45.0, cy: 8.8, cz: -2.0, radiusX: 9.0, radiusZ: 7.0, speed: 0.54, phase: 0.7, targetHeight: 0.44 });
  spawnBird({ mode: 'fly', cx: 92.0, cy: 10.5, cz: 22.0, radiusX: 12.0, radiusZ: 9.0, speed: 0.48, phase: 2.2, targetHeight: 0.46 });
  addBoxVisual(14.8, 34.8, 0, 0.14, 1.4, 1.8, matStoneBlock, { tileSize: 2, solid: false });
  addBoxVisual(14.8, 34.8, 0, 0.14, 12.8, 13.2, matStoneBlock, { tileSize: 2, solid: false });

  // Stepping stones along southern lake bank (north channel stays 100% open for boats!)
  for (const [sx, sz, url, sc] of [
    [16.8, 11.6, '/models/world/Stone01.glb', 0.55],
    [19.2, 11.8, '/models/world/Stone02.glb', 0.65],
    [21.6, 11.7, '/models/world/Stone01.glb', 0.58],
    [24.0, 11.5, '/models/world/Stone02.glb', 0.62],
  ]) {
    addBoxVisual(sx - 0.55, sx + 0.55, -1.55, -0.02, sz - 0.55, sz + 0.55, matStoneBlock, { tileSize: 1.6, solid: true });
    placeGltfAsset(url, { x: sx, y: 0, z: sz, rotY: sx * 0.4, scale: sc, collide: 'box', colliderScale: 0.88 });
  }

  // Elevated Crimson Arched Lake & Canal Overpass (x = 14.0..34.8, z = 5.3..7.7, deck y = 2.05m -> full boat clearance!)
  addBoxVisual(25.7, 26.3, -1.55, 1.80, 5.4, 7.6, matStoneBlock, { tileSize: 1.8, solid: true }); // Mid-canal narrow stone pier
  addBoxVisual(33.8, 34.8, -1.55, 1.05, 4.6, 8.4, matStoneBlock, { tileSize: 1.8, solid: true }); // Shared East lake-shore pier
  // West Ramp (14.0..18.8: y 0.05 -> 2.05)
  addBoxVisual(14.0, 15.0, 0.0, 0.42, 5.3, 7.7, matDarkWood, { tileSize: 2, solid: false });
  colliders.push({ type: 'ramp', minX: 14.0, maxX: 18.8, minZ: 5.3, maxZ: 7.7, yStart: 0.05, yEnd: 2.05, axis: 'x', dir: 1, thickness: 0.35 });
  // High Overpass Span (18.8..29.6, y = 2.05, open 6.2m + 3.2m water arches underneath!)
  addBoxVisual(18.8, 29.6, 1.80, 2.05, 5.25, 7.75, matCrimsonWood, { tileSize: 2, solid: true });
  // East Ramp linking cleanly onto River Bridge01 West Pier (29.6..34.2: y 2.05 -> 1.69)
  colliders.push({ type: 'ramp', minX: 29.6, maxX: 34.2, minZ: 5.3, maxZ: 7.7, yStart: 2.05, yEnd: 1.69, axis: 'x', dir: 1, thickness: 0.35 });
  const bridgeSec = getTargetChunk(24, 6.5).group;
  const deckW = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.16, 2.4), matCrimsonWood);
  deckW.position.set(16.4, 1.05, 6.5);
  deckW.rotation.z = 0.39;
  deckW.castShadow = true;
  deckW.receiveShadow = true;
  bridgeSec.add(deckW);
  const deckE = new THREE.Mesh(new THREE.BoxGeometry(4.62, 0.16, 2.4), matCrimsonWood);
  deckE.position.set(31.9, 1.87, 6.5);
  deckE.rotation.z = -0.078;
  deckE.castShadow = true;
  deckE.receiveShadow = true;
  bridgeSec.add(deckE);
  for (const px of [19.0, 23.0, 29.4]) {
    for (const pz of [5.3, 7.7]) {
      const railPost = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.15, 0.18), matCrimsonWood);
      railPost.position.set(px, 2.55, pz);
      railPost.castShadow = true;
      bridgeSec.add(railPost);
    }
  }
  placeStandingLantern(14.8, 0, 4.2, { url: '/models/world/Lamp03.glb', armDir: 1, postH: 2.55 });
  placeStandingLantern(26.4, 0, 14.0, { url: '/models/world/Lamp03.glb', armDir: -1, postH: 2.55 });

  // Northeast Samurai Outpost Townhouse & Porch (textured feudal residence, zero white fallback!)
  placeGltfAsset('/models/palace/chinese_house.glb', { x: 25.5, y: 0, z: -16.0, rotY: -Math.PI * 0.28, targetHeight: 6.2, collide: 'trimesh' });
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: 19.6, y: 0, z: -11.8, rotY: 0.2, scale: 0.95, collide: 'box', colliderScale: 0.94 });

  // Southeast Merchant Carriage & Signpost near Pond/Bridge approach
  placeGltfAsset('/models/world/feudal_carriage.glb', { x: 18.8, y: 0, z: 14.8, rotY: -0.65, targetHeight: 1.95, collide: 'box', colliderScale: 0.84 });
  addBoxVisual(13.95, 14.85, 0, 0.18, 8.35, 9.25, matStoneBlock, { tileSize: 1.6, solid: true });
  placeGltfAsset('/models/world/SignPost.glb', { x: 14.4, y: 0.18, z: 8.8, rotY: -0.8, targetHeight: 2.35, collide: 'box', colliderScale: 0.45 });

  // -------------------------------------------------------
  // 7. ZONE E — SOUTHWEST 2-TIER SAMURAI WATCHTOWER (x=-19.5, z=23.0)
  // -------------------------------------------------------
  // Approach step
  addBoxVisual(-24.8, -22.5, 0, 0.95, 21.5, 24.5, matStoneBlock, { tileSize: 2, solid: true });
  // Lower deck (y=1.9m)
  addBoxVisual(-22.5, -16.5, 0, 1.9, 20.0, 26.0, matStoneBlock, { tileSize: 3, solid: true });
  // Upper lookout tower deck (y=3.9m) + Roofed Timber Watchtower Canopy
  addBoxVisual(-21.6, -17.4, 1.9, 3.9, 20.9, 25.1, matDarkWood, { tileSize: 2, solid: true });
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: -19.5, y: 3.9, z: 23.0, scale: 0.85, collide: 'none' });
  for (const [cx, cz] of [[-21.3, 21.2], [-17.7, 21.2], [-21.3, 24.8], [-17.7, 24.8]]) {
    addBoxVisual(cx - 0.14, cx + 0.14, 3.9, 6.65, cz - 0.14, cz + 0.14, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(-21.5, -17.5, 6.65, 6.95, 21.0, 25.0, matDarkWood, { tileSize: 1.8, solid: true });
  addJapaneseKawaraRoof(-19.5, 6.95, 23.0, 6.2, 6.2, { tiers: 1 });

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
    ['rock_moss_set_01_rock04', 30.5, -1.2, -0.7, 3.2],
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
    ['/models/fern_02/fern_02.gltf', 14.2, 4.2, 0.2, 0.92, 'none'],
    ['/models/fern_02/fern_02.gltf', 25.0, 0.9, 1.1, 0.92, 'none'],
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
    const lSec = getTargetChunk(lx, lz);
    const lPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.55, 0.16), matDarkWood);
    lPost.position.set(lx, 1.275, lz);
    lPost.castShadow = true;
    lSec.group.add(lPost);
    const lArm = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.11, 0.11), matDarkWood);
    lArm.position.set(lx + dir * 0.22, 2.45, lz);
    lSec.group.add(lArm);
    addColliderBox(lx, 0, lz, 0.42, 2.55, 0.42);
    placeGltfAsset('/models/wooden_lantern_01/wooden_lantern_01.gltf', { x: lx + dir * 0.4, y: 1.72, z: lz, targetHeight: 0.62, collide: 'box', colliderScale: 0.78 });
  }

  // Step 6 Perimeter: Full War-Camp Timber Palisade Stockade with North/South main gates & East/West trail sally ports
  addCompoundBoundaryWall(-20.6, -2.8, 33.6, 34.2, 'stockade'); // North-West palisade wing
  addCompoundBoundaryWall(2.8, 22.1, 33.6, 34.2, 'stockade');   // North-East palisade wing
  addCompoundBoundaryWall(-20.6, -3.2, 63.4, 64.0, 'stockade'); // South-West palisade wing
  addCompoundBoundaryWall(3.2, 22.1, 63.4, 64.0, 'stockade');   // South-East palisade wing
  addCompoundBoundaryWall(-20.6, -20.1, 34.2, 44.8, 'stockade'); // West palisade North wing
  addCompoundBoundaryWall(-20.6, -20.1, 49.0, 63.4, 'stockade'); // West palisade South wing (SW Dojo trail sally port at z=44.8..49.0)
  addCompoundBoundaryWall(21.6, 22.1, 34.2, 42.8, 'stockade');   // East palisade North wing (clears Pavilion eaves)
  addCompoundBoundaryWall(21.6, 22.1, 47.2, 63.4, 'stockade');   // East palisade South wing (SE Ford trail sally port at z=42.8..47.2)
  for (const [px, pz] of [
    [-20.35, 33.9], [21.85, 33.9], [-20.35, 63.7], [21.85, 63.7],
    [-2.8, 33.9], [2.8, 33.9], [-3.2, 63.7], [3.2, 63.7],
    [-20.35, 44.8], [-20.35, 49.0], [21.85, 42.8], [21.85, 47.2],
  ]) {
    addBoxVisual(px - 0.41, px + 0.41, 0, 3.05, pz - 0.41, pz + 0.41, matStoneBlock, { tileSize: 1.5, solid: true });
  }
  placeGltfAsset('/models/world/Banner.glb', { x: -2.5, y: 0, z: 33.1, rotY: 0, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: 2.5, y: 0, z: 33.1, rotY: 0, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });

  // West Supply Deck (WoodPlatform 4.25m x 4.25m at scale 1.0), Crates & grounded Supply Cart beside it
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: -11.6, y: 0, z: 46.5, rotY: 0.12, scale: 1.0, collide: 'box', colliderScale: 0.94 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: -12.2, y: 0.17, z: 46.0, rotY: 0.1, targetHeight: 1.0, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: -10.8, y: 0.17, z: 47.2, rotY: -0.4, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/world/feudal_carriage.glb', { x: -7.5, y: 0, z: 50.8, rotY: 2.35, targetHeight: 1.95, collide: 'box', colliderScale: 0.84 });
  placeGltfAsset('/models/world/Barrel.glb', { x: -6.4, y: 0, z: 46.4, scale: 1.05, collide: 'box', colliderScale: 0.9 });

  // Section 1 Southern Cliffs, Stumps, Moss Boulders (sunk -0.26m into earth so zero under-gap), Ferns & Forest Border
  for (const [rockName, rx, rz, ry, h] of [
    ['rock_moss_set_02_rock07', -16.5, 58.0, 0.4, 3.2],
    ['rock_moss_set_02_rock08', -10.2, 60.8, 1.8, 2.4],
    ['rock_moss_set_02_rock09', 9.2, 60.2, -0.9, 2.7],
    ['rock_moss_set_02_rock10', 17.5, 57.5, 2.2, 3.3],
    ['rock_moss_set_02_rock11', 25.4, 38.8, -1.4, 2.8],
    ['rock_moss_set_02_rock12', -24.2, 41.0, 0.7, 2.6],
  ]) {
    placeMossBoulder(rockName, { x: rx, y: -0.28, z: rz, rotY: ry, targetHeight: h, collide: 'voxel' });
  }

  for (const [sx, sz, ry, h] of [[-14.5, 53.2, 0.4, 1.05], [14.0, 54.5, 1.9, 1.15], [6.5, 58.5, -0.7, 0.95]]) {
    placeGltfAsset('/models/tree_stump_01/tree_stump_01.gltf', { x: sx, y: 0, z: sz, rotY: ry, targetHeight: h, collide: 'voxel' });
  }

  for (const [fx, fz, ry, h] of [
    [-13.0, 54.2, 0.3, 0.85], [-16.0, 52.0, 1.4, 0.95], [12.5, 53.5, 2.1, 0.9],
    [15.6, 56.0, 0.8, 0.85], [5.2, 59.5, 1.6, 0.9], [-5.8, 60.5, 2.5, 0.85],
    [20.2, 49.5, 1.1, 0.92], [-18.5, 43.2, 0.2, 0.92],
  ]) {
    placeGltfAsset('/models/fern_02/fern_02.gltf', { x: fx, y: 0, z: fz, rotY: ry, targetHeight: h });
  }

  for (const t of [
    { url: '/models/world/Tree_01_Art.glb', x: -24.5, z: 54.0, rotY: 1.1, scale: 0.9 },
    { url: '/models/world/Tree_03_Art.glb', x: 25.0, z: 53.0, rotY: 2.3, scale: 2.15 },
    { url: '/models/world/Tree_02_Art.glb', x: -11.5, z: 67.0, rotY: 0.5, scale: 0.88 },
    { url: '/models/world/Tree_04_Art.glb', x: 12.0, z: 67.0, rotY: 2.9, scale: 0.9 },
  ]) {
    placeGltfAsset(t.url, { x: t.x, y: 0, z: t.z, rotY: t.rotY, scale: t.scale, collide: 'trunk' });
  }

  // -------------------------------------------------------
  // 10B. SECTION 2 — EAST WATERFALL GROTTO, RIVER PIER & CLIFF OVERLOOK (x = +28 -> +66, z = -24 -> +32)
  // -------------------------------------------------------
  // East Bank Stone Road -> Pier & East Harbor Quay (clear of East Gorge Canal z = 4.8..11.2!)
  addStoneRoad(47.6, 51.4, 11.4, 15.6, 'x', 0.052);

  // Sparkling North-South Mountain River Channel + East Gorge Canal -> Harbor Bay + South River Canal -> Jade Lake
  createWaterPlane(12.6, 43.0, 41.1, 0.04, 4.5);
  createWaterPlane(20.1, 6.4, 57.45, 0.04, 8.0);   // East Gorge Canal into East Harbor Bay
  createWaterPlane(9.0, 48.0, 43.0, 0.04, 50.0);   // South River Canal into Southern Jade Lake
  addFloatingRaft(36.8, 14.4, 1.4, 1.4, 0.5, true);

  // Sculpted river stone banks framing West & East shores cleanly around canal junctions
  addBoxVisual(34.2, 34.9, 0, 0.16, -17.0, 1.6, matStoneBlock, { tileSize: 2.4, solid: false });
  addBoxVisual(34.2, 34.9, 0, 0.16, 13.0, 26.0, matStoneBlock, { tileSize: 2.4, solid: false });
  addBoxVisual(47.2, 47.9, 0, 0.16, -17.0, 4.6, matStoneBlock, { tileSize: 2.4, solid: false });
  addBoxVisual(47.2, 47.9, 0, 0.16, 11.4, 26.0, matStoneBlock, { tileSize: 2.4, solid: false });

  // Grand Arched River Bridge elevated on stone abutments (Bridge01.glb at x = 41.0, z = 6.5 -> 2.15m boat clearance!)
  placeGltfAsset('/models/world/Bridge01.glb', { x: 41.0, y: 1.35, z: 6.5, rotY: Math.PI * 0.5, scale: 0.48 });
  addBoxVisual(33.9, 34.7, -1.65, 1.69, 4.6, 8.4, matStoneBlock, { tileSize: 1.8, solid: true });
  // South-turning elevated timber overpass spanning cleanly above East Gorge Canal (z = 4.8..11.2, clearance y >= 1.62m!)
  addBoxVisual(47.5, 51.0, -1.65, 1.72, 3.6, 4.7, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(47.5, 51.0, -1.65, 1.72, 11.3, 12.4, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(47.5, 51.0, 1.62, 1.82, 4.5, 11.5, matDarkWood, { tileSize: 1.8, solid: true });
  const eastGorgeRampMesh = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.18, Math.hypot(3.5, 1.665)), matDarkWood);
  eastGorgeRampMesh.position.set(49.3, 0.88, 13.85);
  eastGorgeRampMesh.rotation.x = Math.atan2(1.665, 3.5);
  eastGorgeRampMesh.castShadow = true;
  eastGorgeRampMesh.receiveShadow = true;
  mapGroup.add(eastGorgeRampMesh);
  colliders.push(
    { type: 'ramp', minX: 34.3, maxX: 41.0, minZ: 4.75, maxZ: 8.25, yStart: 1.69, yEnd: 2.59, axis: 'x', dir: 1, thickness: 0.4 },
    { type: 'ramp', minX: 41.0, maxX: 47.7, minZ: 4.75, maxZ: 8.25, yStart: 2.59, yEnd: 1.69, axis: 'x', dir: 1, thickness: 0.4 },
    { type: 'ramp', minX: 47.6, maxX: 51.0, minZ: 12.1, maxZ: 15.6, yStart: 1.72, yEnd: 0.055, axis: 'z', dir: 1, thickness: 0.4 }
  );
  addColliderBox(41.0, 1.65, 4.18, 13.4, 1.65, 0.72); // North bridge railing (minY = 1.65 clear for boats!)
  addColliderBox(41.0, 1.65, 8.82, 13.4, 1.65, 0.72); // South bridge railing (minY = 1.65 clear for boats!)

  // River Ford Stepping Stones along sides (leaving x = 38.8..44.6 open center boat lane!)
  for (const [sx, sz, url, sc] of [
    [35.6, 21.6, '/models/world/Stone04.glb', 0.85],
    [37.4, 22.0, '/models/world/Stone01.glb', 0.72],
    [46.3, 21.5, '/models/world/Stone04.glb', 0.84],
  ]) {
    addBoxVisual(sx - 0.65, sx + 0.65, -1.65, -0.02, sz - 0.65, sz + 0.65, matStoneBlock, { tileSize: 1.6, solid: true });
    placeGltfAsset(url, { x: sx, y: -0.06, z: sz, rotY: sx * 0.6, scale: sc, collide: 'box', colliderScale: 0.88 });
  }

  // East Timber River Pier & Supply Dock (tucked East x = 44.8..48.2 so West river channel stays wide open!)
  addBoxVisual(48.0, 52.6, 0, 0.44, 15.2, 20.6, matStoneBlock, { tileSize: 2.2, solid: true }); // Pier stone abutment
  addBoxVisual(44.8, 48.0, 0.30, 0.44, 15.8, 20.0, matDarkWood, { tileSize: 2.0, solid: true }); // Cantilevered timber pier deck
  for (const px of [45.0, 47.0]) {
    for (const pz of [16.1, 19.7]) {
      addBoxVisual(px - 0.14, px + 0.14, -1.60, 0.85, pz - 0.14, pz + 0.14, matDarkWood, { tileSize: 1.0, solid: true }); // Mooring pilings
    }
  }
  placeGltfAsset('/models/world/Fence01.glb', { x: 46.5, y: 0.44, z: 15.95, rotY: 0, scale: 0.85, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 49.4, y: 0.44, z: 19.4, rotY: 0.2, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: 50.6, y: 0.44, z: 19.6, rotY: -0.35, targetHeight: 0.82, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 46.4, y: 0.44, z: 19.1, rotY: Math.PI * 0.55, targetHeight: 0.66, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Barrel.glb', { x: 48.8, y: 0.44, z: 16.2, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 53.8, y: 0, z: 17.5, rotY: 0.4, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01.gltf', { x: 54.6, y: 0, z: 18.6, rotY: -0.2, targetHeight: 0.48, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_bucket_01/wooden_bucket_01.gltf', { x: 45.6, y: 0.44, z: 19.2, rotY: 0.9, targetHeight: 0.44, collide: 'box', colliderScale: 0.88 });

  // Pier & Riverside Lantern Posts (cleanly spaced from bridge rails & canals)
  for (const [lx, baseY, lz, dir] of [[32.6, 0, 0.9, 1], [49.2, 0.44, 15.3, -1], [52.6, 0, 12.2, -1]]) {
    const lSec = getTargetChunk(lx, lz);
    const lPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.55, 0.16), matDarkWood);
    lPost.position.set(lx, baseY + 1.275, lz);
    lPost.castShadow = true;
    lSec.group.add(lPost);
    const lArm = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.11, 0.11), matDarkWood);
    lArm.position.set(lx + dir * 0.22, baseY + 2.45, lz);
    lSec.group.add(lArm);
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
  // Grounded solid granite boulders framing waterfall lip down to ground y=0 (zero flat/hollow cliff faces or floating boulders!)
  placeGltfAsset('/models/rocks/boulder_granite_05.glb', { x: 52.8, y: -0.35, z: -14.2, rotY: 0.45, targetHeight: 5.4, collide: 'trimesh' });
  placeGltfAsset('/models/rocks/boulder_granite_04.glb', { x: 52.8, y: -0.30, z: -4.4, rotY: -0.6, targetHeight: 5.2, collide: 'trimesh' });
  placeGltfAsset('/models/rocks/boulder_moss_07.glb', { x: 47.4, y: -0.20, z: -15.2, rotY: 0.8, targetHeight: 1.6, collide: 'trimesh' });
  placeGltfAsset('/models/rocks/boulder_granite_05.glb', { x: 47.2, y: -0.18, z: -3.2, rotY: -0.5, targetHeight: 1.4, collide: 'trimesh' });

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
    { url: '/models/world/Tree_01_Art.glb', x: 52.5, z: 37.5, rotY: 0.6, scale: 0.92 },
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

  // Ceremonial Stone Stairs climbing straight onto the Temple Terrace (z = -9.6..-13.5, y = 0->1.82)
  placeGltfAsset('/models/world/EntranceStairs.glb', { x: -44.0, y: 0, z: -11.8, rotY: 0, scale: 1.05 });
  colliders.push({
    type: 'ramp',
    minX: -46.1,
    maxX: -41.9,
    minZ: -13.20,
    maxZ: -9.55,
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
  placeGltfAsset('/models/world/Bell.glb', { x: -44.0, y: 7.3, z: -16.8, scale: 0.9, collide: 'trimesh' });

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
  const bDummy = new THREE.Object3D();
  function addBambooCluster(cx, cz, stalks = 5, radius = 0.85, height = 6.8) {
    const culmGeoms = [];
    const nodeGeoms = [];
    const leafGeoms = [];
    for (let i = 0; i < stalks; i++) {
      const ang = (i / stalks) * Math.PI * 2 + (cx + cz) * 0.37;
      const dist = i === 0 ? 0.08 : 0.28 + ((i * 19) % 7) * 0.055;
      const sx = Math.cos(ang) * dist;
      const sz = Math.sin(ang) * dist;
      const h = height * (0.78 + ((i * 13) % 5) * 0.08);
      const culmG = new THREE.CylinderGeometry(0.06, 0.08, h, 6);
      bDummy.position.set(sx, h * 0.5, sz);
      bDummy.rotation.set(Math.cos(ang) * 0.045, 0, Math.sin(ang) * 0.045);
      bDummy.scale.set(1, 1, 1);
      bDummy.updateMatrix();
      culmG.applyMatrix4(bDummy.matrix);
      culmGeoms.push(culmG);

      for (let ny = 1.2; ny < h - 0.8; ny += 1.35) {
        const ringG = new THREE.CylinderGeometry(0.072, 0.072, 0.045, 6);
        bDummy.position.set(sx, ny, sz);
        bDummy.rotation.set(0, 0, 0);
        bDummy.updateMatrix();
        ringG.applyMatrix4(bDummy.matrix);
        nodeGeoms.push(ringG);
      }
      for (let bi = 0; bi < 3; bi++) {
        const leafG = leafCardGeom.clone();
        bDummy.position.set(sx + Math.cos(ang + bi * 2.1) * 0.25, h - 0.45 - bi * 0.55, sz + Math.sin(ang + bi * 2.1) * 0.25);
        bDummy.rotation.set(0.45, ang + bi * 1.9, 0.35);
        bDummy.updateMatrix();
        leafG.applyMatrix4(bDummy.matrix);
        leafGeoms.push(leafG);
      }
    }
    const sec = getTargetChunk(cx, cz).group;
    const grp = new THREE.Group();
    grp.position.set(cx, 0, cz);
    const mCulm = mergeGeometries(culmGeoms, false);
    if (mCulm) {
      const culmMesh = new THREE.Mesh(mCulm, bambooMat);
      culmMesh.castShadow = Math.abs(cx) < 200 && Math.abs(cz) < 180;
      culmMesh.receiveShadow = true;
      grp.add(culmMesh);
    }
    for (const g of culmGeoms) g.dispose();
    const mNode = nodeGeoms.length ? mergeGeometries(nodeGeoms, false) : null;
    if (mNode) grp.add(new THREE.Mesh(mNode, bambooNodeMat));
    for (const g of nodeGeoms) g.dispose();
    const mLeaf = leafGeoms.length ? mergeGeometries(leafGeoms, false) : null;
    if (mLeaf) grp.add(new THREE.Mesh(mLeaf, bambooLeafMat));
    for (const g of leafGeoms) g.dispose();

    grp.traverse((ch) => {
      ch.matrixAutoUpdate = false;
      ch.updateMatrix();
    });
    sec.add(grp);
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
  placeGltfAsset('/models/large_castle_door/large_castle_door_1k.gltf', { x: -2.9, y: 0, z: -57.2, rotY: 1.15, targetHeight: 4.0, collide: 'trimesh' });
  placeGltfAsset('/models/large_castle_door/large_castle_door_1k.gltf', { x: 2.9, y: 0, z: -57.2, rotY: -1.15, targetHeight: 4.0, collide: 'trimesh' });

  // Corner Fortress Watch Towers (x = -19.5 & +19.5, z = -55.0, open deck y = 6.25m + 4 pillars + Kawara Roof at 9.80m!)
  for (const tx of [-19.5, 19.5]) {
    addBoxVisual(tx - 3.0, tx + 3.0, 0, 6.0, -58.0, -52.0, matStoneBlock, { tileSize: 2.8, solid: true });
    addBoxVisual(tx - 3.2, tx + 3.2, 6.0, 6.25, -58.2, -51.8, matDarkWood, { tileSize: 2.4, solid: true });
    for (const [px, pz] of [[tx - 2.6, -57.6], [tx + 2.6, -57.6], [tx - 2.6, -52.4], [tx + 2.6, -52.4]]) {
      addBoxVisual(px - 0.18, px + 0.18, 6.25, 9.55, pz - 0.18, pz + 0.18, matCrimsonWood, { tileSize: 1.5, solid: true });
    }
    addBoxVisual(tx - 3.0, tx + 3.0, 9.55, 9.80, -58.0, -52.0, matDarkWood, { tileSize: 2.2, solid: true });
    addJapaneseKawaraRoof(tx, 9.80, -55.0, 8.0, 7.8, { tiers: 1 });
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
    minZ: -67.20,
    maxZ: -64.0,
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
    const stSec = getTargetChunk(rx, rz);
    noteSectorBounds(stSec, rx, rz, false);
    stSec.group.add(stepStone);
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

  // 2) Southeast River Ford <-> Supply Pavilion Rest Outpost (clear of South River Canal x = 38.5..47.5!)
  for (const [rx, rz, ang] of [[34.5, 34.5, -0.78], [29.5, 39.5, -0.78], [24, 44, -0.78]]) {
    const stepStone = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 4.4), matCobbleRoad);
    stepStone.position.set(rx, 0.03, rz);
    stepStone.rotation.y = ang;
    stepStone.receiveShadow = true;
    stepStone.matrixAutoUpdate = false;
    stepStone.updateMatrix();
    const stSec2 = getTargetChunk(rx, rz);
    noteSectorBounds(stSec2, rx, rz, false);
    stSec2.group.add(stepStone);
  }
  // Arched South River Canal Bridge (x = 35.6..50.4, z = 27.6..30.6, deck y = 2.05m -> full boat clearance!)
  addBoxVisual(37.6, 38.5, -1.65, 2.05, 27.6, 30.6, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(47.5, 48.4, -1.65, 2.05, 27.6, 30.6, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(38.5, 47.5, 1.80, 2.05, 27.6, 30.6, matCrimsonWood, { tileSize: 2.0, solid: true });
  addBoxVisual(35.0, 37.6, 0.0, 0.55, 27.6, 30.6, matDarkWood, { tileSize: 1.8, solid: false });
  addBoxVisual(48.4, 51.0, 0.0, 0.55, 27.6, 30.6, matDarkWood, { tileSize: 1.8, solid: false });
  colliders.push(
    { type: 'ramp', minX: 35.0, maxX: 38.2, minZ: 27.6, maxZ: 30.6, yStart: 0.05, yEnd: 2.05, axis: 'x', dir: 1, thickness: 0.35 },
    { type: 'ramp', minX: 47.8, maxX: 51.0, minZ: 27.6, maxZ: 30.6, yStart: 2.05, yEnd: 0.05, axis: 'x', dir: 1, thickness: 0.35 }
  );
  placeGltfAsset('/models/world/WoodPlatform.glb', { x: 32.5, y: 0, z: 41.0, rotY: 0.65, scale: 1.0, collide: 'box', colliderScale: 0.94 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 32.0, y: 0.17, z: 40.5, rotY: 0.4, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/world/Barrel.glb', { x: 33.4, y: 0.17, z: 41.5, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeStandingLantern(32.0, 0, 34.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.7 });
  placeMossBoulder('rock_moss_set_01_rock04', { x: 50.2, y: -0.30, z: 38.0, rotY: 0.8, targetHeight: 2.6, collide: 'voxel' });
  placeGltfAsset('/models/boulder_01/boulder_01_1k.gltf', { x: 50.8, y: -0.22, z: 49.0, rotY: 1.6, targetHeight: 2.2, collide: 'voxel' });
  placeGltfAsset('/models/fern_02/fern_02.gltf', { x: 35.5, y: 0, z: 36.5, rotY: 0.9, targetHeight: 0.95 });
  placeGltfAsset('/models/world/Tree_02_Art.glb', { x: 52.0, y: 0, z: 48.0, rotY: 2.4, scale: 0.92, collide: 'trunk' });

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
  // East Harbor Bay entry: sleek small sampan near pier (keep tall ships out at main harbors & sea!)
  placeGltfAsset('/models/boats/weathered_sampan.glb', { x: 77.5, y: -0.14, z: -2.0, rotY: -0.35, targetHeight: 1.4, collide: 'none' });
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

  // Emerald Geothermal Onsen Lake (x = -108..-79, z = -27..-5) + South Canal -> West Canyon River
  createWaterPlane(29.0, 22.0, -93.5, 0.04, -16.0);
  createWaterPlane(9.0, 36.4, -102.5, 0.04, 13.2);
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

  // Ninja Tea Market & Weapons Stall (trimmed cleanly east of Onsen South Canal x <= -98)
  addBoxVisual(-97.5, -76.0, 0, 0.06, 4.0, 26.0, matCobbleRoad, { tileSize: 2.4, solid: false });
  placeGltfAsset('/models/palace/chinese_house.glb', { x: -93.5, y: 0.06, z: 14.5, rotY: Math.PI * 0.5, targetHeight: 6.2, collide: 'trimesh' });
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

  // South Canyon Stream, West Ocean River Canal & Elevated Wooden Bridge Crossing (x = -244..-69, z = 31.4..43)
  createWaterPlane(38.0, 11.6, -88.0, 0.04, 37.2);
  createWaterPlane(137.0, 4.2, -175.5, 0.04, 33.5); // West Farmstead River Canal -> Western Ocean!

  placeGltfAsset('/models/world/Bridge01.glb', { x: -86.0, y: 1.55, z: 37.5, rotY: 0, scale: 0.48 });
  addBoxVisual(-87.8, -84.2, -1.55, 1.55, 29.6, 31.4, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(-87.8, -84.2, -1.55, 1.55, 43.4, 45.2, matStoneBlock, { tileSize: 1.8, solid: true });
  const westBridgeRampN = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.18, Math.hypot(3.0, 1.495)), matDarkWood);
  westBridgeRampN.position.set(-86.0, 0.80, 28.3);
  westBridgeRampN.rotation.x = -Math.atan2(1.495, 3.0);
  westBridgeRampN.castShadow = true;
  westBridgeRampN.receiveShadow = true;
  const westBridgeRampS = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.18, Math.hypot(3.0, 1.495)), matDarkWood);
  westBridgeRampS.position.set(-86.0, 0.80, 46.5);
  westBridgeRampS.rotation.x = Math.atan2(1.495, 3.0);
  westBridgeRampS.castShadow = true;
  westBridgeRampS.receiveShadow = true;
  getTargetChunk(-86.0, 37.5).group.add(westBridgeRampN, westBridgeRampS);
  colliders.push(
    { type: 'ramp', minX: -87.8, maxX: -84.2, minZ: 26.8, maxZ: 29.8, yStart: 0.055, yEnd: 1.55, axis: 'z', dir: 1, thickness: 0.36 },
    { type: 'ramp', minX: -87.8, maxX: -84.2, minZ: 45.0, maxZ: 48.0, yStart: 1.55, yEnd: 0.055, axis: 'z', dir: 1, thickness: 0.36 }
  );
  addColliderBox(-86.0, 1.60, 31.3, 3.2, 0.48, 2.2);
  addColliderBox(-86.0, 1.95, 33.4, 3.2, 0.62, 2.4);
  addColliderBox(-86.0, 2.47, 37.5, 3.2, 0.32, 6.2);
  addColliderBox(-86.0, 1.95, 41.6, 3.2, 0.62, 2.4);
  addColliderBox(-86.0, 1.60, 43.7, 3.2, 0.48, 2.2);
  addStoneRoad(-87.8, -84.2, 25.0, 26.9, 'x', 0.055);
  addStoneRoad(-87.8, -84.2, 47.9, 50.5, 'x', 0.055);

  // West Canyon Overlook Terrace & Cliffs
  addBoxVisual(-94.0, -82.0, 0, 2.8, 49.0, 58.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(-82.2, -79.2, 0, 1.48, 51.0, 55.5, matStoneBlock, { tileSize: 2.2, solid: true });
  placeFullCliffOutcrop(-102.0, 53.0, 1.1, 5.8);
  placeGltfAsset('/models/dead_tree_trunk_02/dead_tree_trunk_02_1k.gltf', { x: -73.0, y: 0.0, z: 45.5, rotY: 0.65, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });
  placeStandingLantern(-84.0, 2.8, 50.2, { url: '/models/world/Lamp03.glb', armDir: -1, postH: 2.4 });
  placeGltfAsset('/models/world/Tree_03_Art.glb', { x: -111.0, y: 0, z: 27.5, rotY: 1.1, scale: 2.15, collide: 'trunk' });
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
  addBoxVisual(-18.5, 18.5, 0, 0.06, -130.5, -99.5, matCobbleRoad, { tileSize: 2.8, solid: false });
  // Tier 1 split cleanly around South Central Stairway (-3.2..3.2, -102.5..-100.5) so South Torii climbs straight onto y=0.95!
  addBoxVisual(-13.5, 13.5, 0, 0.95, -127.5, -102.5, matStoneBlock, { tileSize: 3.0, solid: true });
  addBoxVisual(-13.5, -3.2, 0, 0.95, -102.5, -100.5, matStoneBlock, { tileSize: 3.0, solid: true });
  addBoxVisual(3.2, 13.5, 0, 0.95, -102.5, -100.5, matStoneBlock, { tileSize: 3.0, solid: true });
  addBoxVisual(-3.2, 3.2, 0, 0.34, -101.2, -100.2, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-3.2, 3.2, 0, 0.65, -102.5, -101.2, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-9.2, 9.2, 0.95, 2.05, -123.2, -104.8, matObsidian, { tileSize: 2.6, solid: true });
  addBoxVisual(-5.4, 5.4, 2.05, 3.25, -119.4, -108.6, matObsidian, { tileSize: 2.2, solid: true });
  // Smooth <0.34m riser approach staircases up West & East sides
  addBoxVisual(-16.8, -15.2, 0, 0.34, -116.5, -111.5, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-15.2, -13.5, 0, 0.65, -116.5, -111.5, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(15.2, 16.8, 0, 0.34, -116.5, -111.5, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(13.5, 15.2, 0, 0.65, -116.5, -111.5, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-11.2, -9.2, 0.95, 1.32, -116.2, -111.8, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-10.1, -9.2, 1.32, 1.69, -116.2, -111.8, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(9.2, 11.2, 0.95, 1.32, -116.2, -111.8, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(9.2, 10.1, 1.32, 1.69, -116.2, -111.8, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-7.2, -5.4, 2.05, 2.45, -115.8, -112.2, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-6.3, -5.4, 2.45, 2.85, -115.8, -112.2, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(5.4, 7.2, 2.05, 2.45, -115.8, -112.2, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(5.4, 6.3, 2.45, 2.85, -115.8, -112.2, matStoneBlock, { tileSize: 2.0, solid: true });

  // Building Step 9 Perimeter: Observatory Terrace 'parapet' stone balustrade walls + 10 corner/gate piers + South Torii + West Ravine Landing
  addCompoundBoundaryWall(-18.5, 18.5, -130.5, -130.0, 'parapet');   // North rear parapet
  addCompoundBoundaryWall(-18.5, -4.0, -100.0, -99.5, 'parapet');    // South front West wing
  addCompoundBoundaryWall(4.0, 18.5, -100.0, -99.5, 'parapet');      // South front East wing
  addCompoundBoundaryWall(-18.5, -18.0, -130.0, -116.8, 'parapet');  // West North wing
  addCompoundBoundaryWall(-18.5, -18.0, -111.2, -100.0, 'parapet');  // West South wing
  addCompoundBoundaryWall(18.0, 18.5, -130.0, -116.8, 'parapet');    // East North wing
  addCompoundBoundaryWall(18.0, 18.5, -111.2, -100.0, 'parapet');    // East South wing
  for (const [px, pz] of [[-18.25, -130.25], [18.25, -130.25], [-18.25, -99.75], [18.25, -99.75], [-4.0, -99.75], [4.0, -99.75], [-18.25, -116.8], [-18.25, -111.2], [18.25, -116.8], [18.25, -111.2]]) {
    addBoxVisual(px - 0.36, px + 0.36, 0.0, 1.85, pz - 0.36, pz + 0.36, matStoneBlock, { tileSize: 1.5, solid: true });
  }
  placeGltfAsset('/models/south/torii_gate.glb', { x: 0.0, y: 0.0, z: -99.5, rotY: Math.PI * 0.5, targetHeight: 5.0, collide: 'trimesh' });
  placeStandingLantern(-4.8, 0.06, -98.2, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.6 });
  placeStandingLantern(4.8, 0.06, -98.2, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.6 });
  addBoxVisual(-21.2, -18.2, -1.75, 0.14, -116.2, -111.8, matStoneBlock, { tileSize: 2.0, solid: true }); // West Ravine stone landing dock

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

  // Flanking Celestial Sight-Buttress Gate Monoliths (split cleanly around the central z=-116.4..-111.6 stair corridor!)
  addBoxVisual(-12.6, -11.4, 0.95, 5.8, -118.5, -116.4, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(-12.6, -11.4, 0.95, 5.8, -111.6, -109.5, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(-12.6, -11.4, 4.4, 5.8, -116.4, -111.6, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(11.4, 12.6, 0.95, 5.8, -118.5, -116.4, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(11.4, 12.6, 0.95, 5.8, -111.6, -109.5, matObsidian, { tileSize: 2.4, solid: true });
  addBoxVisual(11.4, 12.6, 4.4, 5.8, -116.4, -111.6, matObsidian, { tileSize: 2.4, solid: true });

  // Center Astrolabe Compass Plinth + Twin Horse Statues + Suspended Chandelier
  addBoxVisual(-1.2, 1.2, 3.25, 4.15, -115.2, -112.8, matStoneBlock, { tileSize: 1.8, solid: true });
  placeGltfAsset('/models/seadogs_compass/seadogs_compass_1k.gltf', { x: 0, y: 4.15, z: -114.0, rotY: 0.35, targetHeight: 0.34, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/horse_statue_01/horse_statue_01_1k.gltf', { x: -3.2, y: 3.25, z: -110.8, rotY: 0.55, targetHeight: 0.95, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/horse_statue_01/horse_statue_01_1k.gltf', { x: 3.2, y: 3.25, z: -110.8, rotY: -0.55, targetHeight: 0.95, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/lantern_chandelier_01/lantern_chandelier_01_1k.gltf', { x: 0, y: 5.55, z: -114.0, targetHeight: 1.2 });
  registerLightAnchor(0, 5.4, -114.0, 0x7ae2ff, 5.4, 22, 1.35);

  // West Wing: Sunken Jade Ravine Lake & North Mountain Ocean Canal -> North Ocean
  createWaterPlane(34.0, 30.0, -36.0, 0.04, -109.0);
  createWaterPlane(10.0, 100.0, -53.0, 0.04, -174.0);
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
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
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

  // Imperial Island Seawall Promenade (split cleanly around Palace Water-Gate Canal -10.2..-3.8) + Swim Exit + Marble Courtyard
  addBoxVisual(126.0, 129.0, -1.80, 0.48, -76.0, -10.2, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(126.0, 129.0, -1.80, 0.48, -3.8, 40.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addHighCanalBridge('z', -13.2, -0.8, 126.0, 129.0, 2.05, 3.0); // Palace Water-Gate Seawall Overpass
  addBoxVisual(124.4, 126.0, -0.80, 0.12, -2.0, 4.0, matStoneBlock, { tileSize: 1.8, solid: true }); // Swim climb-out stair shelf!
  // Imperial Marble Courtyard framed cleanly around Water-Gate Canal (129..140, -9.8..-4.2) & Koi Pond (140..152, -12..-2)
  addBoxVisual(129.0, 158.0, 0.0, 0.14, -34.0, -12.0, matMarbleTile, { tileSize: 2.8, solid: true });
  addBoxVisual(129.0, 140.0, 0.0, 0.14, -12.0, -9.8, matMarbleTile, { tileSize: 2.8, solid: true });
  addBoxVisual(152.0, 158.0, 0.0, 0.14, -12.0, -2.0, matMarbleTile, { tileSize: 2.8, solid: true });
  addBoxVisual(129.0, 140.0, 0.0, 0.14, -4.2, -2.0, matMarbleTile, { tileSize: 2.8, solid: true });
  addBoxVisual(129.0, 158.0, 0.0, 0.14, -2.0, 2.0, matMarbleTile, { tileSize: 2.8, solid: true });

  // Helper: Fortified Castle Curtain Wall (stone rampart base + charred cedar body + dark Kawara tile coping)
  function addImperialCurtainWall(x0, x1, z0, z1) {
    addBoxVisual(x0, x1, 0.0, 1.55, z0, z1, matStoneBlock, { tileSize: 2.6, solid: true });
    addBoxVisual(x0 + 0.08, x1 - 0.08, 1.55, 3.85, z0 + 0.08, z1 - 0.08, matPalacePlaster, { tileSize: 2.4, solid: true });
    addBoxVisual(x0 - 0.22, x1 + 0.22, 3.85, 4.28, z0 - 0.22, z1 + 0.22, matPalaceRoofTile, { tileSize: 2.0, solid: true });
  }

  // Helper: Reusable Feudal Compound Boundary Wall (Hei plaster, stone garden wall, or timber palisade stockade)
  function addCompoundBoundaryWall(x0, x1, z0, z1, style = 'temple', baseY = 0) {
    if (style === 'stockade') {
      addBoxVisual(x0, x1, baseY, baseY + 0.55, z0, z1, matStoneBlock, { tileSize: 2.2, solid: true });
      addBoxVisual(x0 + 0.08, x1 - 0.08, baseY + 0.55, baseY + 2.55, z0 + 0.08, z1 - 0.08, matDarkWood, { tileSize: 1.8, solid: true });
      addBoxVisual(x0 - 0.08, x1 + 0.08, baseY + 2.55, baseY + 2.75, z0 - 0.08, z1 + 0.08, matCrimsonWood, { tileSize: 1.8, solid: true });
    } else if (style === 'parapet') {
      addBoxVisual(x0, x1, baseY, baseY + 1.15, z0, z1, matStoneBlock, { tileSize: 2.2, solid: true });
      addBoxVisual(x0 - 0.1, x1 + 0.1, baseY + 1.15, baseY + 1.35, z0 - 0.1, z1 + 0.1, matPalaceRoofTile, { tileSize: 2.0, solid: true });
    } else {
      addBoxVisual(x0, x1, baseY, baseY + 0.95, z0, z1, matStoneBlock, { tileSize: 2.4, solid: true });
      addBoxVisual(x0 + 0.06, x1 - 0.06, baseY + 0.95, baseY + 2.85, z0 + 0.06, z1 - 0.06, matPalacePlaster, { tileSize: 2.2, solid: true });
      addBoxVisual(x0 - 0.18, x1 + 0.18, baseY + 2.85, baseY + 3.18, z0 - 0.18, z1 + 0.18, matPalaceRoofTile, { tileSize: 2.0, solid: true });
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
  placeGltfAsset('/models/large_iron_gate/large_iron_gate_1k.glb', { x: 131.5, y: 0.14, z: -24.5, rotY: Math.PI * 0.5, targetHeight: 4.1, collide: 'trimesh' });
  placeGltfAsset('/models/large_iron_gate/large_iron_gate_1k.glb', { x: 131.5, y: 0.14, z: -13.0, rotY: Math.PI * 0.5, targetHeight: 4.1, collide: 'trimesh' });
  addImperialCurtainWall(130.8, 132.4, -72.5, -27.2);
  addImperialCurtainWall(130.8, 132.4, -3.8, 36.5);
  // Vaulted Imperial Stone Water-Gate Arch linking Koi Pond -> Palace Moat Strait (-10.3..-3.8)
  addBoxVisual(130.5, 132.7, 2.45, 4.4, -10.6, -3.5, matStoneBlock, { tileSize: 1.8, solid: true });
  createWaterPlane(14.0, 5.6, 133.0, 0.04, -7.0);
  for (const pz of [-27.0, -10.5, -3.6]) {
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
  placeGltfAsset('/models/south/bell_tower.glb', { x: 144.0, y: 0.14, z: -27.5, rotY: 0, targetHeight: 7.4, collide: 'trimesh' });
  placeGltfAsset('/models/palace/chinese_house.glb', { x: 135.5, y: 0.0, z: 6.8, rotY: Math.PI * 0.5, targetHeight: 6.2, collide: 'trimesh' });
  placeGltfAsset('/models/palace/feudal_timber_villa.glb', { x: 170.0, y: 0.0, z: 6.8, rotY: Math.PI * 0.5, targetHeight: 6.2, collide: 'trimesh' });
  placeGltfAsset('/models/palace/vermilion_sanctum.glb', { x: 192.0, y: 0.0, z: -38.0, rotY: -Math.PI * 0.5, targetHeight: 10.5, collide: 'trimesh' });
  placeGltfAsset('/models/palace/stone_dragon_pillar.glb', { x: 155.4, y: 0.32, z: -21.4, rotY: -Math.PI * 0.5, targetHeight: 4.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/stone_dragon_pillar.glb', { x: 155.4, y: 0.32, z: -16.6, rotY: -Math.PI * 0.5, targetHeight: 4.2, collide: 'box', colliderScale: 0.85 });

  // Imperial Skyline Keep Citadel Wings (Textured Feudal Castles & Pagodas — zero untextured white buildings!)
  addBoxVisual(136.0, 156.0, 0.0, 3.6, -68.0, -48.0, matStoneBlock, { tileSize: 3.2, solid: true });
  placeGltfAsset('/models/palace/tenshukaku_castle.glb', { x: 146.0, y: 3.6, z: -58.0, rotY: 0, targetHeight: 16.5, collide: 'trimesh' });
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
  placeGltfAsset('/models/palace/pagoda_palace.glb', { x: 145.0, y: 0.0, z: 6.8, rotY: Math.PI, targetHeight: 13.5, collide: 'trimesh' });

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
  placeGltfAsset('/models/palace/citadel_keep.glb', { x: 230.0, y: 0.22, z: -56.0, rotY: -Math.PI * 0.5, targetHeight: 11.5, collide: 'trimesh' });
  addBoxVisual(219.0, 243.0, 0.0, 0.25, -42.0, -24.0, matStoneBlock, { tileSize: 2.6, solid: true });
  placeGltfAsset('/models/palace/feudal_timber_villa.glb', { x: 231.0, y: 0.25, z: -33.0, rotY: -Math.PI * 0.5, targetHeight: 6.4, collide: 'trimesh' });
  placeGltfAsset('/models/palace/rustic_wooden_shelter.glb', { x: 238.0, y: 0.0, z: -11.5, rotY: Math.PI, targetHeight: 5.0, collide: 'trimesh' });
  placeGltfAsset('/models/palace/samurai_townhouse.glb', { x: 229.0, y: 0.0, z: -4.0, rotY: -Math.PI * 0.5, targetHeight: 6.2, collide: 'trimesh' });
  placeGltfAsset('/models/palace/bamboo_retreat_house.glb', { x: 229.0, y: 0.0, z: 18.0, rotY: -Math.PI * 0.5, targetHeight: 6.6, collide: 'trimesh' });
  placeGltfAsset('/models/south/feudal_kura.glb', { x: 202.0, y: 0.0, z: 22.0, rotY: Math.PI, targetHeight: 6.0, collide: 'trimesh' });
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
  placeGltfAsset('/models/south/feudal_kura.glb', { x: 142.0, y: 0.0, z: 24.0, rotY: Math.PI * 0.5, targetHeight: 6.2, collide: 'trimesh' });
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
  addStoneRoad(11.6, 16.8, 112.4, 115.6, 'z', 0.055);
  addStoneRoad(31.2, 54.0, 112.4, 115.6, 'z', 0.055);
  addHighCanalBridge('x', 16.8, 31.2, 112.4, 115.6, 2.15, 3.6); // South Market Canal Bridge #1
  placeGltfAsset('/models/south/stone_passage.glb', { x: 0.0, y: 0.0, z: 75.5, rotY: 0, targetHeight: 4.8, collide: 'trimesh' });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: -3.2, y: 0.0, z: 72.0, rotY: 0, targetHeight: 2.35, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 3.2, y: 0.0, z: 72.0, rotY: 0, targetHeight: 2.35, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/world/Fence_01_Post_Art.glb', { x: -5.4, y: 0.0, z: 72.0, rotY: 0, scale: 1.0, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/world/Fence_01_Art.glb', { x: -7.2, y: 0.0, z: 72.0, rotY: 0, scale: 1.0, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Fence01.glb', { x: 7.2, y: 0.0, z: 72.0, rotY: 0, scale: 0.85, collide: 'box', colliderScale: 0.9 });

  // Southern Jade Market Lake (x = 12..54, z = 74..112) + Ocean Canal South + Buoyant Rafts
  createWaterPlane(42.0, 38.0, 33.0, 0.04, 93.0);
  createWaterPlane(11.0, 46.0, 24.0, 0.04, 135.0); // South Market Ocean Canal -> Far South Harbour
  addBoxVisual(11.6, 38.4, 0, 0.14, 73.6, 74.1, matStoneBlock, { tileSize: 2.2, solid: false });
  addBoxVisual(47.6, 54.4, 0, 0.14, 73.6, 74.1, matStoneBlock, { tileSize: 2.2, solid: false });
  addBoxVisual(11.6, 18.4, 0, 0.14, 111.9, 112.4, matStoneBlock, { tileSize: 2.2, solid: false });
  addBoxVisual(29.6, 54.4, 0, 0.14, 111.9, 112.4, matStoneBlock, { tileSize: 2.2, solid: false });
  addFloatingRaft(32.5, 91.5, 2.2, 3.0, 0.25, true);
  addFloatingRaft(36.5, 96.5, 2.4, 3.2, -0.35, true);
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
  placeGltfAsset('/models/south/timber_stilt_house.glb', { x: 18.0, y: 0.35, z: 92.0, rotY: -Math.PI * 0.5, targetHeight: 5.8, collide: 'trimesh' });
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
  placeGltfAsset('/models/palace/grand_imperial_temple.glb', { x: -24.4, y: 0.35, z: 93.8, rotY: 0, targetHeight: 7.4, collide: 'trimesh' });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: -21.2, y: 0.35, z: 88.8, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: -29.8, y: 0.35, z: 88.8, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  addBoxVisual(-53.0, -39.0, 0.0, 0.55, 81.0, 95.0, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(-39.0, -37.0, 0.0, 0.28, 85.0, 91.0, matStoneBlock, { tileSize: 2.0, solid: true });
  placeGltfAsset('/models/palace/vermilion_sanctum.glb', { x: -46.0, y: 0.55, z: 88.0, rotY: Math.PI * 0.5, targetHeight: 9.2, collide: 'trimesh' });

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
  addStoneRoad(-56.0, -40.0, 102.0, 105.6, 'z', 0.055);
  placeGltfAsset('/models/palace/bamboo_retreat_house.glb', { x: -56.0, y: 0.0, z: 109.0, rotY: Math.PI * 0.5, targetHeight: 6.0, collide: 'trimesh' });
  placeGltfAsset('/models/palace/feudal_timber_villa.glb', { x: -21.0, y: 0.0, z: 114.0, rotY: Math.PI, targetHeight: 6.2, collide: 'trimesh' });
  placeGltfAsset('/models/south/feudal_kura.glb', { x: -38.0, y: 0.0, z: 113.0, rotY: Math.PI * 0.92, targetHeight: 6.2, collide: 'trimesh' });
  placeGltfAsset('/models/south/japanese_set.glb', { x: -16.8, y: 0.0, z: 72.5, rotY: 0.2, targetHeight: 2.5, collide: 'trimesh' });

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
  // Inner Southern Jade Market Lake: small traditional covered cargo boat (no giant ship inside inner city lake!)
  placeGltfAsset('/models/boats/jute_covered_boat.glb', { x: 22.5, y: -0.06, z: 80.5, rotY: Math.PI * 0.48, targetHeight: 1.3, collide: 'none' });
  placeGltfAsset('/models/south/bell_tower.glb', { x: 61.5, y: 0.35, z: 86.5, rotY: -Math.PI * 0.5, targetHeight: 7.4, collide: 'trimesh' });
  placeGltfAsset('/models/south/feudal_kura.glb', { x: 66.5, y: 0.35, z: 112.0, rotY: -Math.PI * 0.5, targetHeight: 6.4, collide: 'trimesh' });
  placeGltfAsset('/models/south/torii_gate.glb', { x: 54.2, y: 0.35, z: 103.5, rotY: Math.PI * 0.5, targetHeight: 4.5, collide: 'voxel' });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 57.5, y: 0.35, z: 97.5, rotY: 0.3, targetHeight: 0.92, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 59.0, y: 0.35, z: 98.5, rotY: -0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 55.2, y: 0.35, z: 93.0, rotY: -Math.PI * 0.5, targetHeight: 1.0, collide: 'box', colliderScale: 0.9 });
  // Natural Southern Coastal Cliff Outcrops (varied solid PBR granite crags, zero repeated rock blocks!)
  placeMossBoulder('rock_moss_set_02_rock08', { x: 5.2, y: -0.25, z: 123.5, rotY: 0.4, targetHeight: 2.3, collide: 'trimesh' });
  placeFullCliffOutcrop(-24.0, 127.5, 0.25, 5.6);
  // Chiseled stone canal curbs along South Market Canal banks
  addBoxVisual(17.9, 18.5, -1.2, 0.16, 115.8, 142.8, matStoneBlock, { tileSize: 2.2, solid: false });
  addBoxVisual(29.5, 30.1, -1.2, 0.16, 115.8, 142.8, matStoneBlock, { tileSize: 2.2, solid: false });
  placeStandingLantern(53.5, 0.35, 96.0, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.6 });

  // -------------------------------------------------------
  // 10.10 SECTION 10 — SOUTH-EAST IMPERIAL NAVAL BAY, SHIPWRIGHT ARSENAL & CLIFF GUARDIAN CITADEL (x = 76..266, z = 46..134)
  // -------------------------------------------------------
  // Deep South-East Naval Cove + North Strait + East Shipyard Ocean Canal
  createWaterPlane(90.0, 52.0, 129.0, 0.04, 92.0);
  createWaterPlane(22.0, 4.0, 115.0, 0.04, 64.0);   // East Harbor <-> SE Naval Cove Strait
  createWaterPlane(12.0, 40.0, 166.0, 0.04, 138.0); // East Shipyard Canal -> Far South Harbour
  // SE Naval Bay: large Junk ship anchored out toward deep outer cove; small river boats along inner shore
  placeSamuraiShip(136.0, 100.0, 0.42, {
    url: '/models/boats/chinese_junk.glb',
    targetHeight: 11.4,
    scale: 1.2,
    keelOffset: -0.22,
    buoyant: true,
  });
  placeGltfAsset('/models/boats/wooden_sampan.glb', { x: 98.0, y: -0.12, z: 102.0, rotY: -0.48, targetHeight: 1.35, collide: 'none' });
  placeGltfAsset('/models/boats/weathered_sampan.glb', { x: 153.0, y: -0.14, z: 86.0, rotY: 0.85, targetHeight: 1.4, collide: 'none' });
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
  addStoneRoad(74.0, 157.8, 122.0, 125.6, 'z', 0.055);
  addStoneRoad(174.2, 246.0, 122.0, 125.6, 'z', 0.055);
  addHighCanalBridge('x', 157.8, 174.2, 122.0, 125.6, 2.15, 3.8); // East Shipyard Ocean Canal Bridge
  addStoneRoad(186.0, 224.0, 82.0, 85.5, 'z', 0.055);

  // Imperial Naval Shipwright Dockyard & Artillery Wharf (x = 138..174, z = 48..79)
  addBoxVisual(138.0, 174.0, 0.0, 0.44, 48.0, 65.5, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(152.0, 158.0, 0.25, 0.45, 65.5, 79.0, matDarkWood, { tileSize: 2.0, solid: true });
  placeGltfAsset('/models/modular_wooden_pier/modular_wooden_pier_1k.gltf', { x: 155.0, y: -3.15, z: 72.5, rotY: 0, targetHeight: 5.2 });
  placeGltfAsset('/models/palace/feudal_timber_villa.glb', { x: 147.0, y: 0.44, z: 55.5, rotY: Math.PI, targetHeight: 5.8, collide: 'trimesh' });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 166.5, y: 0.44, z: 62.5, rotY: Math.PI, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 169.5, y: 0.44, z: 57.5, rotY: -0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 160.5, y: 0.44, z: 55.0, rotY: 0.1, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/seadogs_compass/seadogs_compass_1k.gltf', { x: 160.5, y: 1.22, z: 55.0, rotY: 0.3, targetHeight: 0.24 });
  placeStandingLantern(152.6, 0.45, 69.0, { url: '/models/world/Lamp04.glb', armDir: 1, postH: 2.4 });
  placeStandingLantern(157.4, 0.45, 76.5, { url: '/models/world/Lamp04.glb', armDir: -1, postH: 2.4 });

  // South-East Coastal Hamlet, Fenced Village Yards, Giant Oak Grove & Multi-Tier Emerald Cliff Bull Sanctuary (x = 188..262, z = 54..130)
  // Step 10 North Cottage Compound (196.5..212.5, 54.5..70.0) + West stone spur onto N-S Palace Avenue
  addStoneRoad(186.0, 196.8, 61.2, 64.8, 'z', 0.055);
  addBoxVisual(197.0, 212.0, 0.0, 0.06, 55.0, 69.5, matCobbleRoad, { tileSize: 2.4, solid: false });
  placeGltfAsset('/models/palace/forest_cottage.glb', { x: 204.0, y: 0.06, z: 62.0, rotY: -Math.PI * 0.5, targetHeight: 5.8, collide: 'trimesh' });
  addCompoundBoundaryWall(197.1, 212.5, 54.5, 55.1, 'stockade');  // North fence
  addCompoundBoundaryWall(197.1, 212.5, 69.4, 70.0, 'stockade');  // South fence
  addCompoundBoundaryWall(211.9, 212.5, 55.1, 69.4, 'stockade');  // East fence
  addCompoundBoundaryWall(196.5, 197.1, 55.1, 60.0, 'stockade');  // West North wing
  addCompoundBoundaryWall(196.5, 197.1, 66.0, 69.4, 'stockade');  // West South wing
  for (const [px, pz] of [[196.8, 54.8], [212.2, 54.8], [196.8, 69.7], [212.2, 69.7], [196.8, 60.0], [196.8, 66.0]]) {
    addBoxVisual(px - 0.34, px + 0.34, 0.0, 2.75, pz - 0.34, pz + 0.34, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeStandingLantern(197.8, 0.06, 59.5, { url: '/models/world/Lamp01.glb', armDir: 1, postH: 2.4 });

  // Step 10 South Two-House Hamlet Compound (196.0..233.5, 95.5..117.5) linking Townhouse + Bamboo House + North/South Gates
  addStoneRoad(203.2, 206.8, 85.5, 95.8, 'x', 0.055);
  addStoneRoad(203.2, 206.8, 117.2, 122.0, 'x', 0.055);
  addBoxVisual(196.5, 233.0, 0.0, 0.06, 96.0, 117.0, matCobbleRoad, { tileSize: 2.6, solid: false });
  placeGltfAsset('/models/palace/samurai_townhouse.glb', { x: 204.0, y: 0.06, z: 104.0, rotY: Math.PI, targetHeight: 6.2, collide: 'trimesh' });
  placeGltfAsset('/models/palace/bamboo_retreat_house.glb', { x: 226.0, y: 0.06, z: 110.0, rotY: Math.PI * 0.75, targetHeight: 6.4, collide: 'trimesh' });
  addCompoundBoundaryWall(196.0, 196.6, 95.5, 117.5, 'stockade'); // West fence
  addCompoundBoundaryWall(232.9, 233.5, 95.5, 117.5, 'stockade'); // East fence
  addCompoundBoundaryWall(196.6, 202.0, 95.5, 96.1, 'stockade');  // North West wing
  addCompoundBoundaryWall(208.0, 232.9, 95.5, 96.1, 'stockade');  // North East wing
  addCompoundBoundaryWall(196.6, 202.0, 116.9, 117.5, 'stockade'); // South West wing
  addCompoundBoundaryWall(208.0, 232.9, 116.9, 117.5, 'stockade'); // South East wing
  for (const [px, pz] of [
    [196.3, 95.8], [233.2, 95.8], [196.3, 117.2], [233.2, 117.2],
    [202.0, 95.8], [208.0, 95.8], [202.0, 117.2], [208.0, 117.2],
  ]) {
    addBoxVisual(px - 0.34, px + 0.34, 0.0, 2.75, pz - 0.34, pz + 0.34, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeStandingLantern(201.4, 0.06, 96.8, { url: '/models/world/Lamp01.glb', armDir: 1, postH: 2.4 });
  placeStandingLantern(208.6, 0.06, 116.2, { url: '/models/world/Lamp01.glb', armDir: -1, postH: 2.4 });

  for (const [ox, oz, ry] of [[193.0, 91.0, 0.4], [246.0, 58.0, -0.8], [216.0, 119.5, 1.3]]) {
    placeGltfAsset('/models/palace/ancient_oak_tree.glb', { x: ox, y: 0.0, z: oz, rotY: ry, targetHeight: 11.2, collide: 'trunk' });
  }
  placeGltfAsset('/models/south/maple_tree.glb', { x: 194.0, y: 0.0, z: 74.0, rotY: 0.6, targetHeight: 6.4, collide: 'trunk' });

  // Two-Tier Emerald Cliff Plateau + Dual Stone Parapet Balustrades + Open Crimson Sacred Bull Canopy (x = 224..256, z = 74..98)
  addBoxVisual(224.0, 256.0, 0.0, 1.8, 74.0, 98.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(232.0, 252.0, 1.8, 3.6, 78.0, 94.0, matStoneBlock, { tileSize: 2.6, solid: true });
  // Smooth multi-tread staircases + walk ramps leading cleanly up both cliff terraces
  addBoxVisual(219.6, 224.0, 0.0, 0.48, 81.5, 86.0, matStoneBlock, { tileSize: 2.0, solid: false });
  addBoxVisual(221.0, 224.0, 0.48, 0.95, 81.5, 86.0, matStoneBlock, { tileSize: 2.0, solid: false });
  addBoxVisual(222.5, 224.0, 0.95, 1.40, 81.5, 86.0, matStoneBlock, { tileSize: 2.0, solid: false });
  addBoxVisual(227.6, 232.0, 1.8, 2.25, 81.5, 86.0, matStoneBlock, { tileSize: 2.0, solid: false });
  addBoxVisual(229.0, 232.0, 2.25, 2.75, 81.5, 86.0, matStoneBlock, { tileSize: 2.0, solid: false });
  addBoxVisual(230.5, 232.0, 2.75, 3.20, 81.5, 86.0, matStoneBlock, { tileSize: 2.0, solid: false });
  colliders.push(
    { type: 'ramp', minX: 219.5, maxX: 224.1, minZ: 81.5, maxZ: 86.0, yStart: 0.0, yEnd: 1.8, axis: 'x', dir: 1, thickness: 0.45 },
    { type: 'ramp', minX: 227.5, maxX: 232.1, minZ: 81.5, maxZ: 86.0, yStart: 1.8, yEnd: 3.6, axis: 'x', dir: 1, thickness: 0.45 }
  );
  // Lower Terrace Stone Parapet Rim (baseY = 1.8, top = 3.15m) + Stair Piers & Toro Lanterns
  addCompoundBoundaryWall(224.0, 256.0, 74.0, 74.5, 'parapet', 1.8); // Lower North parapet
  addCompoundBoundaryWall(224.0, 256.0, 97.5, 98.0, 'parapet', 1.8); // Lower South parapet
  addCompoundBoundaryWall(255.5, 256.0, 74.5, 97.5, 'parapet', 1.8); // Lower East rear parapet
  addCompoundBoundaryWall(224.0, 224.5, 74.5, 81.2, 'parapet', 1.8); // Lower West North wing
  addCompoundBoundaryWall(224.0, 224.5, 86.3, 97.5, 'parapet', 1.8); // Lower West South wing
  for (const [px, pz] of [[224.25, 74.25], [255.75, 74.25], [224.25, 97.75], [255.75, 97.75], [224.25, 81.2], [224.25, 86.3]]) {
    addBoxVisual(px - 0.36, px + 0.36, 1.8, 3.35, pz - 0.36, pz + 0.36, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 221.4, y: 0.0, z: 80.2, rotY: 0, targetHeight: 2.3, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 221.4, y: 0.0, z: 87.3, rotY: 0, targetHeight: 2.3, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/torii_gate.glb', { x: 224.6, y: 1.8, z: 83.75, rotY: 0, targetHeight: 4.8, collide: 'trimesh' });
  // Upper Sanctuary Rim Parapet (baseY = 3.6, top = 4.95m) + Corner/Stair Piers
  addCompoundBoundaryWall(232.0, 252.0, 78.0, 78.5, 'parapet', 3.6); // Upper North parapet
  addCompoundBoundaryWall(232.0, 252.0, 93.5, 94.0, 'parapet', 3.6); // Upper South parapet
  addCompoundBoundaryWall(251.5, 252.0, 78.5, 93.5, 'parapet', 3.6); // Upper East rear parapet
  addCompoundBoundaryWall(232.0, 232.5, 78.5, 81.2, 'parapet', 3.6); // Upper West North wing
  addCompoundBoundaryWall(232.0, 232.5, 86.3, 93.5, 'parapet', 3.6); // Upper West South wing
  for (const [px, pz] of [[232.25, 78.25], [251.75, 78.25], [232.25, 93.75], [251.75, 93.75], [232.25, 81.2], [232.25, 86.3]]) {
    addBoxVisual(px - 0.36, px + 0.36, 3.6, 5.15, pz - 0.36, pz + 0.36, matStoneBlock, { tileSize: 1.4, solid: true });
  }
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
  placeGltfAsset('/models/south/wooden_lamp_pagoda.glb', { x: -144.5, y: 0.45, z: 86.0, rotY: Math.PI * 0.5, targetHeight: 6.8, collide: 'trimesh' });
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
  placeGltfAsset('/models/palace/forest_cottage.glb', { x: -134.0, y: 0.0, z: 56.0, rotY: 0.35, targetHeight: 5.8, collide: 'trimesh' });
  placeGltfAsset('/models/palace/bamboo_retreat_house.glb', { x: -148.0, y: 0.0, z: 114.0, rotY: Math.PI * 0.25, targetHeight: 6.4, collide: 'trimesh' });
  placeGltfAsset('/models/palace/rustic_wooden_shelter.glb', { x: -104.0, y: 0.0, z: 114.0, rotY: -0.45, targetHeight: 5.0, collide: 'trimesh' });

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
  placeGltfAsset('/models/palace/samurai_townhouse.glb', { x: -146.0, y: 0.0, z: -64.0, rotY: Math.PI * 0.5, targetHeight: 6.2, collide: 'trimesh' });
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

  // Section 12B — North-East Frontier Ridge Watchpost Stockade & Retainer Plazas (Building Step 8)
  addStoneRoad(44.5, 88.0, -115.8, -112.2, 'z', 0.055);
  addStoneRoad(84.2, 88.0, -115.8, -42.0, 'x', 0.055);
  // Courtyard stone terrace & road threshold aprons
  addBoxVisual(59.0, 82.5, 0.0, 0.14, -110.5, -89.5, matCobbleRoad, { tileSize: 2.6, solid: true });
  addBoxVisual(70.5, 78.5, 0.0, 0.08, -112.2, -110.5, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(82.5, 84.2, 0.0, 0.08, -103.5, -97.5, matStoneBlock, { tileSize: 2.0, solid: true });
  placeGltfAsset('/models/south/bell_tower.glb', { x: 64.0, y: 0.14, z: -102.0, rotY: 0.0, targetHeight: 7.8, collide: 'trimesh' });
  placeGltfAsset('/models/south/war_carriage.glb', { x: 74.5, y: 0.14, z: -94.5, rotY: -0.45, targetHeight: 2.3, collide: 'trimesh' });
  placeStandingLantern(70.5, 0.14, -108.5, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.6 });
  placeStandingLantern(78.5, 0.14, -108.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.6 });
  registerLightAnchor(74.5, 2.8, -102.0, 0xffaa48, 5.2, 22, 1.35);

  // Step 8 Perimeter: Watchpost 'stockade' palisade (57.5..83.2, -111.5..-88.5), stone piers, North Banners & East Torii
  addCompoundBoundaryWall(57.5, 58.1, -111.5, -88.5, 'stockade'); // West rear stockade
  addCompoundBoundaryWall(58.1, 82.6, -89.1, -88.5, 'stockade');  // South stockade
  addCompoundBoundaryWall(58.1, 70.5, -111.5, -110.9, 'stockade'); // North front West wing
  addCompoundBoundaryWall(78.5, 82.6, -111.5, -110.9, 'stockade'); // North front East wing
  addCompoundBoundaryWall(82.6, 83.2, -110.9, -103.5, 'stockade'); // East front North wing
  addCompoundBoundaryWall(82.6, 83.2, -97.5, -89.1, 'stockade');  // East front South wing
  for (const [px, pz] of [[57.8, -111.2], [57.8, -88.8], [82.9, -88.8], [82.9, -111.2], [70.5, -111.2], [78.5, -111.2], [82.9, -103.5], [82.9, -97.5]]) {
    addBoxVisual(px - 0.36, px + 0.36, 0.0, 2.85, pz - 0.36, pz + 0.36, matStoneBlock, { tileSize: 1.5, solid: true });
  }
  placeGltfAsset('/models/world/Banner.glb', { x: 69.8, y: 0.0, z: -112.0, rotY: 0, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: 79.2, y: 0.0, z: -112.0, rotY: 0, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/south/torii_gate.glb', { x: 83.2, y: 0.0, z: -100.5, rotY: 0, targetHeight: 4.8, collide: 'trimesh' });

  // Outer North-East Watchpost Retainer Yards (north of T-junction & east of N-S avenue, zero road overlap!)
  addBoxVisual(89.5, 99.5, 0.0, 0.08, -125.0, -116.5, matCobbleRoad, { tileSize: 2.2, solid: false });
  placeGltfAsset('/models/palace/chinese_house.glb', { x: 94.5, y: 0.08, z: -120.5, rotY: 0.0, targetHeight: 6.4, collide: 'trimesh' });
  addBoxVisual(94.0, 105.0, 0.0, 0.08, -103.0, -89.0, matCobbleRoad, { tileSize: 2.4, solid: false });
  placeGltfAsset('/models/palace/feudal_timber_villa.glb', { x: 100.5, y: 0.08, z: -96.0, rotY: -Math.PI * 0.5, targetHeight: 6.4, collide: 'trimesh' });
  for (const [px, pz, ry, h] of [[96.0, -148.0, -0.7, 7.8], [58.0, -150.0, 0.2, 7.4]]) {
    placeFullCliffOutcrop(px, pz, ry, h);
  }
  for (const [mx, mz, ry] of [[68.0, -126.0, 0.5], [103.5, -80.5, -1.2], [74.0, -72.0, 2.0]]) {
    placeGltfAsset('/models/south/maple_tree.glb', { x: mx, y: 0.0, z: mz, rotY: ry, targetHeight: 6.4, collide: 'trunk' });
  }

  // -------------------------------------------------------
  // 10.13 SECTION 13A — FAR NORTH FRONTIER HIGHWAY & CITADEL GATEHOUSE (Building Step 11, x = -65..+65, z = -220..-136)
  // -------------------------------------------------------
  // East Observatory Bypass & North Frontier Stone Highway leading straight into the Section 13A Parade Yard
  addStoneRoad(20.5, 24.5, -142.0, -115.5, 'x', 0.055);
  addStoneRoad(2.5, 24.5, -145.8, -142.0, 'z', 0.055);
  addBoxVisual(20.22, 24.78, 0.0, 0.058, -145.8, -141.7, matCobbleRoad, { tileSize: 2.3, solid: false });
  addStoneRoad(-2.8, 2.8, -178.0, -142.0, 'x', 0.055);
  addBoxVisual(-3.0, 3.0, 0.0, 0.058, -146.0, -141.7, matCobbleRoad, { tileSize: 2.3, solid: false });
  placeStandingLantern(25.2, 0.0, -142.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.6 });

  // Monumental Citadel Yagura-Mon Gatehouse (5.6m clear highway archway, stone piers, crimson pillars, upper Yagura guardhouse & 2-tier Kawara roof)
  addBoxVisual(-8.2, 8.2, 0.0, 0.07, -162.5, -153.5, matCobbleRoad, { tileSize: 2.4, solid: false });
  addBoxVisual(-14.0, 14.0, 0.0, 0.055, -180.0, -162.5, matCobbleRoad, { tileSize: 2.6, solid: false });
  // Twin Ground-Storey Gate Piers (leaving x = -2.8..+2.8 completely clear!)
  for (const [gx0, gx1] of [[-7.2, -2.8], [2.8, 7.2]]) {
    addBoxVisual(gx0, gx1, 0.0, 4.15, -160.2, -155.8, matStoneBlock, { tileSize: 2.2, solid: true });
    addBoxVisual(gx0 - 0.12, gx1 + 0.12, 4.15, 4.48, -160.4, -155.6, matDarkWood, { tileSize: 2.0, solid: true });
  }
  // Overhead Archway Bridge Slab & Crimson Timber Gate Framing
  addBoxVisual(-7.4, 7.4, 4.15, 4.55, -160.4, -155.6, matDarkWood, { tileSize: 2.2, solid: true });
  for (const sx of [-2.75, 2.75]) {
    addBoxVisual(sx - 0.22, sx + 0.22, 0.07, 4.15, -160.0, -159.45, matCrimsonWood, { tileSize: 1.5, solid: true });
    addBoxVisual(sx - 0.22, sx + 0.22, 0.07, 4.15, -156.55, -156.0, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  // Upper Yagura-Mon Watchhouse Storey (y = 4.55..7.25) + 2-Tier Kawara Roof
  addBoxVisual(-6.8, 6.8, 4.55, 7.05, -159.8, -156.2, matPalacePlaster, { tileSize: 2.2, solid: true });
  addBoxVisual(-5.2, 5.2, 5.15, 6.45, -156.12, -156.22, matShojiScreen, { tileSize: 2.0, solid: false });
  addBoxVisual(-5.2, 5.2, 5.15, 6.45, -159.88, -159.78, matShojiScreen, { tileSize: 2.0, solid: false });
  for (const cx of [-6.8, -2.8, 2.8, 6.8]) {
    for (const cz of [-159.8, -156.2]) {
      addBoxVisual(cx - 0.24, cx + 0.24, 4.55, 7.25, cz - 0.24, cz + 0.24, matCrimsonWood, { tileSize: 1.5, solid: true });
    }
  }
  addBoxVisual(-7.2, 7.2, 7.05, 7.35, -160.2, -155.8, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(0.0, 7.35, -158.0, 16.6, 7.6, { tiers: 2 });

  // Flanking Fortified Wing Walls (x = -17.5..-7.2 & +7.2..+17.5) & Corner Masonry Bastion Piers
  for (const [wx0, wx1] of [[-17.5, -7.2], [7.2, 17.5]]) {
    addBoxVisual(wx0, wx1, 0.0, 2.2, -159.2, -156.8, matStoneBlock, { tileSize: 2.2, solid: true });
    addBoxVisual(wx0 + 0.12, wx1 - 0.12, 2.2, 3.6, -159.05, -156.95, matPalacePlaster, { tileSize: 2.0, solid: true });
    addBoxVisual(wx0 - 0.16, wx1 + 0.16, 3.6, 3.95, -159.35, -156.65, matPalaceRoofTile, { tileSize: 2.0, solid: true });
  }
  for (const px of [-17.5, 17.5]) {
    addBoxVisual(px - 0.55, px + 0.55, 0.0, 4.25, -159.5, -156.5, matStoneBlock, { tileSize: 1.5, solid: true });
  }
  placeGltfAsset('/models/palace/dragon_pillar.glb', { x: -4.8, y: 0.07, z: -154.0, rotY: 0, targetHeight: 4.1, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/dragon_pillar.glb', { x: 4.8, y: 0.07, z: -154.0, rotY: 0, targetHeight: 4.1, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/japan_statue_dragon.glb', { x: -6.2, y: 0.07, z: -154.2, rotY: 0.3, targetHeight: 1.65, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/japan_statue_dragon.glb', { x: 6.2, y: 0.07, z: -154.2, rotY: -0.3, targetHeight: 1.65, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/world/Banner.glb', { x: -3.5, y: 0.07, z: -154.8, rotY: 0, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: 3.5, y: 0.07, z: -154.8, rotY: 0, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });
  placeStandingLantern(-3.6, 0.07, -152.0, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.75 });
  placeStandingLantern(3.6, 0.07, -152.0, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.75 });
  placeStandingLantern(-3.6, 0.07, -163.5, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.75 });
  placeStandingLantern(3.6, 0.07, -163.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.75 });
  registerLightAnchor(0.0, 3.6, -158.0, 0xffaa48, 5.8, 24, 1.35);

  // Full 360-degree Granite & Moss Cliffs + Pass Trees framing the Frontier Gatehouse & Citadel Pass
  for (const [cx, cz, ry, h] of [
    [-24.0, -160.0, 0.6, 7.2],
    [24.0, -160.0, -0.7, 7.2],
    [-34.0, -176.0, 1.1, 7.6],
    [34.0, -176.0, -1.2, 7.6],
    [-64.0, -198.0, 0.3, 6.2],
    [48.0, -198.0, -0.4, 8.0],
  ]) {
    placeFullCliffOutcrop(cx, cz, ry, h);
  }
  placeGltfAsset('/models/south/maple_tree.glb', { x: -16.0, y: 0.0, z: -151.0, rotY: 0.4, targetHeight: 6.4, collide: 'trunk' });
  placeGltfAsset('/models/south/maple_tree.glb', { x: 16.0, y: 0.0, z: -151.0, rotY: -0.9, targetHeight: 6.4, collide: 'trunk' });
  placeGltfAsset('/models/world/Tree_03_Art.glb', { x: -14.0, y: 0.0, z: -168.0, rotY: 1.4, scale: 2.1, collide: 'trunk' });
  placeGltfAsset('/models/world/Tree_03_Art.glb', { x: 14.0, y: 0.0, z: -168.0, rotY: -0.5, scale: 2.1, collide: 'trunk' });

  // Building Step 12: Citadel Tenshukaku Keep, Stepped Stone Bastion Plinth, South Stairs & Perimeter Parapet (z = -212..-180)
  addBoxVisual(-14.0, 14.0, 0.0, 0.055, -188.0, -180.0, matCobbleRoad, { tileSize: 2.6, solid: false });
  addBoxVisual(-12.0, 12.0, 0.0, 1.65, -210.0, -188.0, matStoneBlock, { tileSize: 2.8, solid: true });
  // Smooth 4-tread South Stone Staircase & walk ramp climbing from Parade Yard (y=0.0 -> 1.65)
  addBoxVisual(-3.2, 3.2, 0.0, 0.41, -184.7, -183.6, matStoneBlock, { tileSize: 2.0, solid: false });
  addBoxVisual(-3.2, 3.2, 0.0, 0.82, -185.8, -184.7, matStoneBlock, { tileSize: 2.0, solid: false });
  addBoxVisual(-3.2, 3.2, 0.0, 1.24, -186.9, -185.8, matStoneBlock, { tileSize: 2.0, solid: false });
  addBoxVisual(-3.2, 3.2, 0.0, 1.65, -188.0, -186.9, matStoneBlock, { tileSize: 2.0, solid: false });
  colliders.push({ type: 'ramp', minX: -3.2, maxX: 3.2, minZ: -188.0, maxZ: -183.6, yStart: 0.0, yEnd: 1.65, axis: 'z', dir: -1, thickness: 0.42 });
  // Perimeter Stone 'parapet' Balustrade & Piers enclosing Citadel Bastion Plinth (baseY = 1.65)
  addCompoundBoundaryWall(-12.0, 12.0, -210.0, -209.5, 'parapet', 1.65); // North rear parapet
  addCompoundBoundaryWall(-12.0, -11.5, -209.5, -188.5, 'parapet', 1.65); // West flank parapet
  addCompoundBoundaryWall(11.5, 12.0, -209.5, -188.5, 'parapet', 1.65); // East flank parapet
  addCompoundBoundaryWall(-12.0, -3.6, -188.5, -188.0, 'parapet', 1.65); // South West wing parapet
  addCompoundBoundaryWall(3.6, 12.0, -188.5, -188.0, 'parapet', 1.65); // South East wing parapet
  for (const [px, pz] of [[-11.75, -209.75], [11.75, -209.75], [-11.75, -188.25], [11.75, -188.25], [-3.6, -188.25], [3.6, -188.25]]) {
    addBoxVisual(px - 0.38, px + 0.38, 1.65, 3.25, pz - 0.38, pz + 0.38, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeGltfAsset('/models/south/torii_gate.glb', { x: 0.0, y: 1.65, z: -188.2, rotY: Math.PI * 0.5, targetHeight: 4.8, collide: 'trimesh' });
  placeStandingLantern(-4.2, 0.055, -186.2, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.75 });
  placeStandingLantern(4.2, 0.055, -186.2, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.75 });
  placeGltfAsset('/models/palace/tenshukaku_castle.glb', { x: 0.0, y: 1.65, z: -200.5, rotY: -Math.PI * 0.5, targetHeight: 14.5, collide: 'trimesh' });
  registerLightAnchor(0.0, 4.2, -193.0, 0xffaa48, 5.6, 24, 1.35);

  // Building Step 13: West Shogunate Budokan Training Dojo Yard & Archery Court (x = -33.5..-14.0, z = -205.5..-184.0)
  addStoneRoad(-16.0, -12.0, -190.8, -187.2, 'z', 0.055);
  addBoxVisual(-33.0, -16.0, 0.0, 0.055, -205.0, -184.5, matCobbleRoad, { tileSize: 2.5, solid: false });
  addCompoundBoundaryWall(-33.5, -32.9, -205.5, -184.0, 'stockade'); // West rear stockade
  addCompoundBoundaryWall(-32.9, -15.5, -205.5, -204.9, 'stockade'); // North stockade
  addCompoundBoundaryWall(-32.9, -15.5, -184.6, -184.0, 'stockade'); // South stockade
  addCompoundBoundaryWall(-16.1, -15.5, -204.9, -191.5, 'stockade'); // East gate North wing
  addCompoundBoundaryWall(-16.1, -15.5, -186.5, -184.6, 'stockade'); // East gate South wing
  for (const [px, pz] of [[-33.2, -205.2], [-15.8, -205.2], [-33.2, -184.3], [-15.8, -184.3], [-15.8, -191.5], [-15.8, -186.5]]) {
    addBoxVisual(px - 0.34, px + 0.34, 0.0, 2.85, pz - 0.34, pz + 0.34, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeGltfAsset('/models/world/Banner.glb', { x: -14.9, y: 0.055, z: -192.2, rotY: Math.PI * 0.5, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: -14.9, y: 0.055, z: -185.8, rotY: Math.PI * 0.5, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });
  placeStandingLantern(-16.8, 0.055, -191.8, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.65 });
  placeStandingLantern(-16.8, 0.055, -186.2, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.65 });

  // Open-Air Cedar Budokan Pavilion + 2-Step East Staircase + 1-Tier Kawara Roof
  addBoxVisual(-31.5, -21.5, 0.0, 0.48, -203.5, -193.5, matDarkWood, { tileSize: 2.2, solid: true });
  addBoxVisual(-20.7, -19.9, 0.0, 0.24, -200.5, -196.5, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(-21.5, -20.7, 0.0, 0.48, -200.5, -196.5, matStoneBlock, { tileSize: 1.8, solid: true });
  for (const [cx, cz] of [[-31.1, -203.1], [-21.9, -203.1], [-31.1, -193.9], [-21.9, -193.9]]) {
    addBoxVisual(cx - 0.22, cx + 0.22, 0.48, 4.05, cz - 0.22, cz + 0.22, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  addBoxVisual(-31.7, -21.3, 4.05, 4.35, -203.7, -193.3, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(-26.5, 4.35, -198.5, 12.2, 12.2, { tiers: 1 });
  placeGltfAsset('/models/palace/edo_armor.glb', { x: -29.2, y: 0.48, z: -201.2, rotY: Math.PI * 0.25, targetHeight: 1.95, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/katana_rack.glb', { x: -29.2, y: 0.48, z: -195.8, rotY: Math.PI * 0.5, targetHeight: 1.15, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/world/Drum.glb', { x: -26.5, y: 0.48, z: -201.4, rotY: 0, scale: 0.95, collide: 'box', colliderScale: 0.9 });
  registerLightAnchor(-26.5, 3.2, -198.5, 0xffaa48, 5.2, 22, 1.35);

  // Building Step 14: East Shogunate Garrison Armory & Kura Supply Yard (x = +12.0..+33.5, z = -205.5..-184.0)
  addStoneRoad(12.0, 16.0, -190.8, -187.2, 'z', 0.055);
  addBoxVisual(16.0, 33.0, 0.0, 0.055, -205.0, -184.5, matCobbleRoad, { tileSize: 2.5, solid: false });
  addCompoundBoundaryWall(32.9, 33.5, -205.5, -184.0, 'stockade'); // East rear stockade
  addCompoundBoundaryWall(15.5, 32.9, -205.5, -204.9, 'stockade'); // North stockade
  addCompoundBoundaryWall(15.5, 32.9, -184.6, -184.0, 'stockade'); // South stockade
  addCompoundBoundaryWall(15.5, 16.1, -204.9, -191.5, 'stockade'); // West gate North wing
  addCompoundBoundaryWall(15.5, 16.1, -186.5, -184.6, 'stockade'); // West gate South wing
  for (const [px, pz] of [[33.2, -205.2], [15.8, -205.2], [33.2, -184.3], [15.8, -184.3], [15.8, -191.5], [15.8, -186.5]]) {
    addBoxVisual(px - 0.34, px + 0.34, 0.0, 2.85, pz - 0.34, pz + 0.34, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeGltfAsset('/models/world/Banner.glb', { x: 14.9, y: 0.055, z: -192.2, rotY: -Math.PI * 0.5, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: 14.9, y: 0.055, z: -185.8, rotY: -Math.PI * 0.5, targetHeight: 2.8, collide: 'box', colliderScale: 0.35 });
  placeStandingLantern(16.8, 0.055, -191.8, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.65 });
  placeStandingLantern(16.8, 0.055, -186.2, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.65 });

  // Raised Chiseled Masonry Armory Plinth + Walkable PBR Shogunate Kura Armory Store-Hall
  addBoxVisual(21.0, 32.6, 0.0, 0.32, -203.8, -193.2, matStoneBlock, { tileSize: 2.4, solid: true });
  addBoxVisual(20.2, 21.0, 0.0, 0.16, -200.5, -196.5, matStoneBlock, { tileSize: 1.8, solid: true });
  addBoxVisual(22.2, 31.8, 0.30, 0.34, -202.8, -194.2, matParquet, { tileSize: 2.0, solid: true });
  // East rear wall, North & South flanking walls, and West doorway wing walls (leaving z=-200.3..-196.7 wide open!)
  for (const [wx0, wx1, wz0, wz1] of [
    [31.2, 32.0, -203.0, -194.0],
    [22.0, 31.2, -203.0, -202.2],
    [22.0, 31.2, -194.8, -194.0],
    [22.0, 22.8, -202.2, -200.3],
    [22.0, 22.8, -196.7, -194.8],
  ]) {
    addBoxVisual(wx0, wx1, 0.32, 1.35, wz0, wz1, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(wx0 + 0.04, wx1 - 0.04, 1.35, 3.85, wz0 + 0.04, wz1 - 0.04, matPalacePlaster, { tileSize: 2.0, solid: true });
  }
  addBoxVisual(22.0, 22.8, 3.45, 3.85, -200.3, -196.7, matDarkWood, { tileSize: 1.8, solid: true }); // Front doorway header lintel
  addBoxVisual(24.5, 29.5, 2.05, 3.25, -203.08, -202.98, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(24.5, 29.5, 2.05, 3.25, -194.02, -193.92, matShojiScreen, { tileSize: 1.8, solid: false });
  for (const [cx, cz] of [[22.2, -202.8], [31.8, -202.8], [22.2, -194.2], [31.8, -194.2]]) {
    addBoxVisual(cx - 0.22, cx + 0.22, 0.32, 3.95, cz - 0.22, cz + 0.22, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  addBoxVisual(21.6, 32.4, 3.85, 4.15, -203.4, -193.6, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(27.0, 4.15, -198.5, 12.6, 11.6, { tiers: 1 });
  // Armory Interior Quartermaster Ledger, Treasure Chest & Lantern (all walkable at y = 0.34!)
  addBoxVisual(26.6, 28.0, 0.34, 1.12, -201.6, -200.4, matDarkWood, { tileSize: 1.4, solid: true });
  placeGltfAsset('/models/world/Signbook.glb', { x: 27.3, y: 1.12, z: -201.0, rotY: -Math.PI * 0.5, targetHeight: 0.42 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 29.8, y: 0.34, z: -198.5, rotY: -Math.PI * 0.5, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/kite_shield/kite_shield_1k.gltf', { x: 29.8, y: 0.34, z: -196.0, rotY: -Math.PI * 0.65, targetHeight: 1.45, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 24.2, y: 0.34, z: -195.8, targetHeight: 0.55 });
  // Southern Garrison Ordnance & Supply Staging Bay
  placeGltfAsset('/models/world/feudal_carriage.glb', { x: 25.5, y: 0.055, z: -187.8, rotY: Math.PI * 0.35, targetHeight: 1.95, collide: 'box', colliderScale: 0.84 });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 21.2, y: 0.055, z: -186.6, rotY: -Math.PI * 0.5, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 30.5, y: 0.055, z: -187.0, rotY: 0.25, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: 31.4, y: 0.055, z: -188.4, rotY: -0.35, targetHeight: 0.85, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 29.8, y: 0.055, z: -189.2, rotY: 0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  registerLightAnchor(26.8, 3.4, -198.5, 0xffaa48, 5.2, 22, 1.35);

  // -------------------------------------------------------
  // 10.14 SECTION 13B — FAR WEST FARMSTEAD TERRACES, ARTISAN HAMLET & CLIFF SHRINE (Building Step 15, x = -238..-168)
  // -------------------------------------------------------
  // West Frontier Farmstead Avenue extending cleanly from Onsen Tea Market (-100) through the West valley + Torii Threshold
  addStoneRoad(-206.0, -100.0, 10.2, 13.8, 'z', 0.055);
  placeGltfAsset('/models/south/torii_gate.glb', { x: -168.0, y: 0.0, z: 12.0, rotY: 0, targetHeight: 5.0, collide: 'trimesh' });
  placeStandingLantern(-166.0, 0.0, 9.5, { url: '/models/world/Lamp01.glb', armDir: -1, postH: 2.6 });
  placeStandingLantern(-166.0, 0.0, 14.5, { url: '/models/world/Lamp01.glb', armDir: -1, postH: 2.6 });

  // Fenced Farmstead Cottage Compound (-204.0..-178.0, -10.5..+9.2) with South 5m Gate
  addBoxVisual(-203.5, -178.5, 0.0, 0.06, -10.0, 9.0, matCobbleRoad, { tileSize: 2.5, solid: false });
  addCompoundBoundaryWall(-204.0, -203.4, -10.5, 9.2, 'stockade');  // West fence
  addCompoundBoundaryWall(-178.6, -178.0, -10.5, 9.2, 'stockade');  // East fence
  addCompoundBoundaryWall(-203.4, -178.6, -10.5, -9.9, 'stockade'); // North rear fence
  addCompoundBoundaryWall(-203.4, -193.5, 8.6, 9.2, 'stockade');    // South West wing
  addCompoundBoundaryWall(-188.5, -178.6, 8.6, 9.2, 'stockade');    // South East wing
  for (const [px, pz] of [[-203.7, -10.2], [-178.3, -10.2], [-203.7, 8.9], [-178.3, 8.9], [-193.5, 8.9], [-188.5, 8.9]]) {
    addBoxVisual(px - 0.34, px + 0.34, 0.0, 2.85, pz - 0.34, pz + 0.34, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeStandingLantern(-194.2, 0.06, 7.8, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.6 });
  placeStandingLantern(-187.8, 0.06, 7.8, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.6 });
  // Step 26 Building 1: Walkable PBR Farmstead Minka Residence (replaces low-res warped Tripo forest_cottage.glb)
  addBoxVisual(-198.0, -184.0, 0.06, 0.34, -7.2, 1.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-193.0, -189.0, 0.06, 0.20, 1.8, 2.8, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: -193.0, maxX: -189.0, minZ: 1.8, maxZ: 2.8, yStart: 0.06, yEnd: 0.34, axis: 'z', dir: -1, thickness: 0.3 });
  addBoxVisual(-197.4, -184.6, 0.34, 0.38, -6.6, 1.2, matParquet, { tileSize: 2.0, solid: true });
  for (const [wx0, wx1, wz0, wz1] of [
    [-197.4, -184.6, -6.8, -6.1],   // North wall
    [-197.6, -196.9, -6.1, 1.2],    // West wall
    [-185.1, -184.4, -6.1, 1.2],    // East wall
    [-196.9, -192.6, 0.5, 1.2],     // South-West wing
    [-189.4, -185.1, 0.5, 1.2],     // South-East wing
  ]) {
    addBoxVisual(wx0, wx1, 0.34, 1.25, wz0, wz1, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(wx0 + 0.04, wx1 - 0.04, 1.25, 3.85, wz0 + 0.04, wz1 - 0.04, matPalacePlaster, { tileSize: 2.0, solid: true });
  }
  addBoxVisual(-192.6, -189.4, 3.30, 3.85, 0.5, 1.2, matDarkWood, { tileSize: 1.8, solid: true }); // Front doorway header lintel
  addBoxVisual(-193.5, -188.5, 1.65, 3.05, -6.88, -6.78, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(-197.68, -197.58, 1.65, 3.05, -4.0, -1.0, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(-184.42, -184.32, 1.65, 3.05, -4.0, -1.0, matShojiScreen, { tileSize: 1.8, solid: false });
  for (const [cx, cz] of [[-197.4, -6.6], [-184.6, -6.6], [-197.4, 1.2], [-184.6, 1.2]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.34, z: cz, targetHeight: 0.14, collide: false });
    addBoxVisual(cx - 0.18, cx + 0.18, 0.34, 3.90, cz - 0.18, cz + 0.18, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(-198.2, -183.8, 3.85, 4.10, -7.4, 1.9, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(-191.0, 4.10, -2.7, 15.6, 10.6, { tiers: 1, matRoof: matWarmCedarRoof });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: -191.0, y: 0.38, z: -3.2, rotY: 0, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: -191.0, y: 1.16, z: -3.2, rotY: 0.35, targetHeight: 0.16, collide: false });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01_1k.gltf', { x: -191.0, y: 0.38, z: -1.8, rotY: 0, targetHeight: 0.46, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: -186.2, y: 0.38, z: -0.6, targetHeight: 0.55, collide: false });
  placeGltfAsset('/models/wooden_bucket_01/wooden_bucket_01.gltf', { x: -182.8, y: 0.06, z: 2.5, targetHeight: 0.45, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: -182.8, y: 0.06, z: 1.0, rotY: 0.4, targetHeight: 0.48, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: -199.6, y: 0.06, z: 2.4, rotY: 0.2, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: -200.2, y: 0.06, z: 0.6, rotY: -0.3, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  registerLightAnchor(-191.0, 2.8, 2.0, 0xffaa48, 5.2, 22, 1.35);

  // Two-Tier Stone-Retained Rice-Paddy Farm Terraces South of Road (-206.0..-176.0, +14.8..+32.0)
  // Step 25: Flooded reflective shallow paddy water, smooth terraced ramps, bamboo sluices & emerald rice rows
  const matPaddyMud = new THREE.MeshStandardMaterial({
    color: 0x5c4f3d,
    map: puddledGroundPbr.diff,
    normalMap: puddledGroundPbr.nor,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: mudPbr.rough,
    roughness: 0.72,
    metalness: 0.02,
  });
  const matPaddyWater = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.10,
    metalness: 0.04,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  });
  matPaddyWater.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
    shader.uniforms.uWaterNorm = waterUniforms.uWaterNorm;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPaddyW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvPaddyW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uWaterTime;\nuniform sampler2D uWaterNorm;\nvarying vec3 vPaddyW;')
      .replace(
        '#include <map_fragment>',
        `vec2 pUv1 = vPaddyW.xz * 0.28 + vec2(uWaterTime * 0.018, uWaterTime * 0.026);
        vec2 pUv2 = vPaddyW.xz * 0.42 + vec2(-uWaterTime * 0.022, uWaterTime * 0.015);
        vec3 pn1 = texture2D(uWaterNorm, pUv1).xyz * 2.0 - 1.0;
        vec3 pn2 = texture2D(uWaterNorm, pUv2).xyz * 2.0 - 1.0;
        vec3 pNorm = normalize(vec3((pn1.x + pn2.x) * 0.22, 1.0, (pn1.y + pn2.y) * 0.22));
        vec3 pView = normalize(cameraPosition - vPaddyW);
        float pFresnel = pow(1.0 - clamp(dot(pNorm, pView), 0.0, 1.0), 2.4);
        vec3 pSunDir = normalize(vec3(0.46, 0.72, 0.36));
        float pSpec = pow(max(dot(reflect(-pView, pNorm), pSunDir), 0.0), 80.0);
        vec3 shallowWater = vec3(0.07, 0.29, 0.17);
        vec3 skyTint = vec3(0.40, 0.66, 0.72);
        diffuseColor.rgb *= mix(shallowWater, skyTint, clamp(pFresnel * 0.68 + 0.12, 0.0, 1.0)) + vec3(0.95, 0.94, 0.86) * pSpec * 0.75;
        diffuseColor.a = clamp(0.32 + pFresnel * 0.26, 0.28, 0.58);`
      );
  };
  const matPaddyBamboo = new THREE.MeshStandardMaterial({
    color: 0x6c8c42,
    roughness: 0.58,
    metalness: 0.02,
  });

  function addPaddyWaterSheet(x0, x1, y, z0, z1) {
    const geom = new THREE.PlaneGeometry(x1 - x0, z1 - z0, 4, 4);
    geom.rotateX(-Math.PI * 0.5);
    const mesh = new THREE.Mesh(geom, matPaddyWater);
    mesh.position.set((x0 + x1) * 0.5, y, (z0 + z1) * 0.5);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    getTargetChunk((x0 + x1) * 0.5, (z0 + z1) * 0.5).group.add(mesh);
  }

  addBoxVisual(-206.0, -176.0, 0.0, 0.28, 14.8, 23.4, matPaddyMud, { tileSize: 2.6, solid: true });
  addBoxVisual(-206.0, -176.0, 0.28, 0.38, 14.8, 15.4, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-206.0, -176.0, 0.28, 0.38, 22.8, 23.4, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-206.0, -205.4, 0.28, 0.38, 15.4, 22.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-176.6, -176.0, 0.28, 0.38, 15.4, 22.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-186.0, -182.0, 0.0, 0.38, 14.2, 23.4, matStoneBlock, { tileSize: 2.0, solid: true }); // Tier 1 stone walk dike
  addPaddyWaterSheet(-205.4, -186.0, 0.345, 15.4, 22.8);
  addPaddyWaterSheet(-182.0, -176.6, 0.345, 15.4, 22.8);
  addBoxVisual(-206.0, -176.0, 0.0, 0.64, 23.4, 31.4, matPaddyMud, { tileSize: 2.6, solid: true });
  addBoxVisual(-206.0, -176.0, 0.64, 0.76, 23.4, 24.0, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-206.0, -176.0, 0.64, 0.76, 30.8, 31.4, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-206.0, -205.4, 0.64, 0.76, 24.0, 30.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-176.6, -176.0, 0.64, 0.76, 24.0, 30.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-186.0, -182.0, 0.38, 0.76, 23.4, 31.0, matStoneBlock, { tileSize: 2.0, solid: true }); // Tier 2 stone walk dike
  addPaddyWaterSheet(-205.4, -186.0, 0.715, 24.0, 30.8);
  addPaddyWaterSheet(-182.0, -176.6, 0.715, 24.0, 30.8);
  // Smooth walk ramps between Road -> Tier 1 Dike -> Tier 2 Dike -> South Farmstead Lane
  colliders.push({ type: 'ramp', minX: -186.0, maxX: -182.0, minZ: 13.8, maxZ: 14.8, yStart: 0.055, yEnd: 0.38, axis: 'z', dir: 1, thickness: 0.32 });
  colliders.push({ type: 'ramp', minX: -186.0, maxX: -182.0, minZ: 22.8, maxZ: 24.2, yStart: 0.38, yEnd: 0.76, axis: 'z', dir: 1, thickness: 0.32 });

  // Bamboo Irrigation Flumes & Sluice Troughs feeding Tier 2 -> Tier 1 + grounded cedar drain posts
  for (const fx of [-195.8, -179.4]) {
    addBoxVisual(fx - 0.14, fx + 0.14, 0.68, 0.80, 22.3, 24.2, matPaddyBamboo, { tileSize: 1.5, solid: false });
    addBoxVisual(fx - 0.08, fx + 0.08, 0.34, 0.72, 22.3, 22.5, matPaddyWater, { tileSize: 1.0, solid: false });
    addBoxVisual(fx - 0.14, fx + 0.14, 0.32, 0.42, 14.3, 15.6, matPaddyBamboo, { tileSize: 1.5, solid: false });
    addBoxVisual(fx - 0.08, fx + 0.08, 0.05, 0.36, 14.32, 14.50, matPaddyWater, { tileSize: 1.0, solid: false });
    addBoxVisual(fx - 0.24, fx + 0.24, 0.0, 0.10, 14.1, 14.7, matStoneBlock, { tileSize: 1.2, solid: false });
  }
  placeGltfAsset('/models/wooden_bucket_01/wooden_bucket_01.gltf', { x: -185.2, y: 0.38, z: 16.0, targetHeight: 0.45, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: -182.8, y: 0.76, z: 25.0, rotY: 0.35, targetHeight: 0.46, collide: 'box', colliderScale: 0.88 });

  // Flanking Ancient Oak & Solid Western Ridge Cliff Outcrops
  placeGltfAsset('/models/palace/ancient_oak_tree.glb', { x: -212.0, y: 0.0, z: 2.0, rotY: 0.4, targetHeight: 10.6, collide: 'trunk' });
  placeFullCliffOutcrop(-226.0, 12.0, 1.2, 7.4);
  placeFullCliffOutcrop(-220.0, -24.0, 0.5, 7.0);

  // North Farmstead Seedbed Nursery Paddies & Farmer's Harvest Landing (-204.5..-178.0, z = -23.0..-12.5)
  addBoxVisual(-204.5, -183.0, 0.0, 0.10, -23.0, -12.8, matPaddyMud, { tileSize: 2.4, solid: true });
  addBoxVisual(-204.5, -183.0, 0.10, 0.24, -23.0, -22.4, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-204.5, -183.0, 0.10, 0.24, -13.4, -12.8, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-204.5, -203.9, 0.10, 0.24, -22.4, -13.4, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-183.6, -183.0, 0.10, 0.24, -22.4, -13.4, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(-193.6, -192.4, 0.10, 0.24, -22.4, -13.4, matDarkWood, { tileSize: 1.8, solid: true }); // Timber walk bund
  addPaddyWaterSheet(-203.9, -193.6, 0.18, -22.4, -13.4);
  addPaddyWaterSheet(-192.4, -183.6, 0.18, -22.4, -13.4);
  // Dry Stone Farmer's Landing (-183.0..-178.0) connecting onto West-North Valley Road (-175.8)
  addBoxVisual(-183.0, -178.0, 0.0, 0.20, -21.2, -14.2, matStoneBlock, { tileSize: 2.2, solid: true });
  addStoneRoad(-178.0, -175.8, -19.2, -16.2, 'z', 0.055);
  colliders.push({ type: 'ramp', minX: -178.2, maxX: -177.2, minZ: -19.2, maxZ: -16.2, yStart: 0.055, yEnd: 0.20, axis: 'x', dir: -1, thickness: 0.3 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: -181.4, y: 0.20, z: -15.4, rotY: 0.4, targetHeight: 0.48, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: -180.5, y: 0.20, z: -15.2, rotY: -0.2, targetHeight: 0.44, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_bucket_01/wooden_bucket_01.gltf', { x: -181.6, y: 0.20, z: -20.0, targetHeight: 0.45, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: -179.4, y: 0.20, z: -19.8, rotY: 0.15, targetHeight: 0.84, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: -176.8, y: 0.00, z: -13.4, rotY: Math.PI * 0.5, targetHeight: 2.1, collide: 'box', colliderScale: 0.85 });
  registerLightAnchor(-179.5, 2.2, -16.5, 0xffaa48, 4.8, 20, 1.35);

  // Building Step 16: West Artisan Village Compound & Granary Lane (arched bridge across West Ocean Canal z = 31.4..35.6!)
  addHighCanalBridge('z', 29.8, 37.2, -186.0, -182.0, 2.05, 1.8);
  addStoneRoad(-186.0, -182.0, 37.2, 76.0, 'x', 0.055);
  addStoneRoad(-188.5, -185.8, 48.5, 52.5, 'z', 0.055);
  addBoxVisual(-221.5, -188.5, 0.0, 0.06, 36.5, 65.5, matCobbleRoad, { tileSize: 2.6, solid: false });
  addCompoundBoundaryWall(-222.0, -221.4, 36.0, 66.0, 'stockade');  // West rear stockade
  addCompoundBoundaryWall(-221.4, -188.0, 36.0, 36.6, 'stockade');  // North stockade
  addCompoundBoundaryWall(-221.4, -188.0, 65.4, 66.0, 'stockade');  // South stockade
  addCompoundBoundaryWall(-188.6, -188.0, 36.6, 48.0, 'stockade');  // East North wing
  addCompoundBoundaryWall(-188.6, -188.0, 53.0, 65.4, 'stockade');  // East South wing
  for (const [px, pz] of [[-221.7, 36.3], [-188.3, 36.3], [-221.7, 65.7], [-188.3, 65.7], [-188.3, 48.0], [-188.3, 53.0]]) {
    addBoxVisual(px - 0.34, px + 0.34, 0.0, 2.85, pz - 0.34, pz + 0.34, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeStandingLantern(-189.2, 0.06, 47.2, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.6 });
  placeStandingLantern(-189.2, 0.06, 53.8, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.6 });
  // Step 26 Building 2: Walkable PBR Open-Bay Rice-Mill Shed (-218..-204, 38..49, oxidized copper roof)
  addBoxVisual(-218.0, -204.0, 0.0, 0.32, 38.0, 49.0, matStoneBlock, { tileSize: 2.4, solid: true });
  addBoxVisual(-204.0, -203.0, 0.06, 0.20, 41.5, 45.5, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: -204.0, maxX: -203.0, minZ: 41.5, maxZ: 45.5, yStart: 0.06, yEnd: 0.32, axis: 'x', dir: -1, thickness: 0.3 });
  for (const [mx, mz] of [[-217.0, 39.0], [-205.0, 39.0], [-217.0, 48.0], [-205.0, 48.0]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: mx, y: 0.32, z: mz, targetHeight: 0.14, collide: false });
    addBoxVisual(mx - 0.18, mx + 0.18, 0.32, 3.65, mz - 0.18, mz + 0.18, matDarkWood, { tileSize: 1.5, solid: true });
  }
  addBoxVisual(-217.6, -204.4, 3.50, 3.78, 38.4, 48.6, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(-211.0, 3.78, 43.5, 15.2, 12.2, { tiers: 1, matRoof: matCopperPatinaRoof });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: -211.2, y: 0.32, z: 43.5, rotY: Math.PI * 0.5, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: -211.2, y: 1.10, z: 43.5, rotY: 0.25, targetHeight: 0.38, collide: false });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: -215.0, y: 0.32, z: 40.8, rotY: 0.2, targetHeight: 0.85, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: -215.0, y: 0.32, z: 46.2, rotY: -0.3, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });

  // Step 26 Building 3: Walkable PBR Granary Kura Storehouse (-217.5..-204.5, 53..63, facing East)
  addBoxVisual(-217.5, -204.5, 0.06, 0.36, 53.0, 63.0, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(-204.5, -203.5, 0.06, 0.20, 56.2, 59.8, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: -204.5, maxX: -203.5, minZ: 56.2, maxZ: 59.8, yStart: 0.06, yEnd: 0.36, axis: 'x', dir: -1, thickness: 0.3 });
  addBoxVisual(-216.9, -205.1, 0.36, 0.40, 53.6, 62.4, matParquet, { tileSize: 2.0, solid: true });
  for (const [wx0, wx1, wz0, wz1] of [
    [-217.1, -216.4, 53.4, 62.6], // West rear wall
    [-216.4, -204.9, 53.4, 54.1], // North wall
    [-216.4, -204.9, 61.9, 62.6], // South wall
    [-205.6, -204.9, 54.1, 56.4], // East North wing
    [-205.6, -204.9, 59.6, 61.9], // East South wing
  ]) {
    addBoxVisual(wx0, wx1, 0.36, 1.32, wz0, wz1, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(wx0 + 0.04, wx1 - 0.04, 1.32, 3.85, wz0 + 0.04, wz1 - 0.04, matPalacePlaster, { tileSize: 2.0, solid: true });
  }
  addBoxVisual(-205.6, -204.9, 3.30, 3.85, 56.4, 59.6, matDarkWood, { tileSize: 1.8, solid: true }); // East doorway header
  addBoxVisual(-212.5, -209.0, 1.75, 3.05, 53.32, 53.42, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(-212.5, -209.0, 1.75, 3.05, 62.58, 62.68, matShojiScreen, { tileSize: 1.8, solid: false });
  for (const [kx, kz] of [[-216.9, 53.6], [-205.1, 53.6], [-216.9, 62.4], [-205.1, 62.4]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: kx, y: 0.36, z: kz, targetHeight: 0.14, collide: false });
    addBoxVisual(kx - 0.18, kx + 0.18, 0.36, 3.90, kz - 0.18, kz + 0.18, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(-217.5, -204.5, 3.85, 4.10, 53.0, 63.0, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(-211.0, 4.10, 58.0, 14.4, 11.4, { tiers: 1 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: -214.4, y: 0.40, z: 58.0, rotY: Math.PI * 0.5, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: -214.2, y: 0.40, z: 55.6, rotY: 0.25, targetHeight: 0.85, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: -214.2, y: 0.40, z: 60.4, rotY: -0.3, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: -196.5, y: 0.06, z: 42.0, rotY: 0.2, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: -196.5, y: 0.84, z: 42.0, rotY: 0.5, targetHeight: 0.16 });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01_1k.gltf', { x: -195.2, y: 0.06, z: 42.0, rotY: -0.3, targetHeight: 0.46, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: -198.0, y: 0.06, z: 60.5, rotY: 0.15, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: -196.5, y: 0.06, z: 61.5, rotY: -0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/south/crimson_maple.glb', { x: -196.0, y: 0.0, z: 72.0, rotY: 0.8, targetHeight: 6.8, collide: 'trunk' });
  placeFullCliffOutcrop(-232.0, 48.0, 1.3, 7.2);
  placeFullCliffOutcrop(-228.0, 74.0, 0.7, 6.8);
  registerLightAnchor(-204.0, 3.0, 50.5, 0xffaa48, 5.2, 22, 1.35);

  // Building Step 17: Secluded Western Cliff Torii Shrine & Sanctum Terrace (x = -230..-178, z = +76..+114)
  addStoneRoad(-186.0, -182.0, 76.0, 93.8, 'x', 0.055);
  addStoneRoad(-201.4, -182.0, 90.2, 93.8, 'z', 0.055);
  addBoxVisual(-186.28, -181.72, 0.0, 0.058, 90.0, 94.08, matCobbleRoad, { tileSize: 2.3, solid: false });
  placeGltfAsset('/models/south/torii_gate.glb', { x: -198.5, y: 0.0, z: 92.0, rotY: 0, targetHeight: 4.8, collide: 'trimesh' });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: -196.5, y: 0.0, z: 88.7, rotY: Math.PI * 0.5, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: -196.5, y: 0.0, z: 95.3, rotY: Math.PI * 0.5, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });

  // Raised Cliff Shrine Terrace (-220.0..-204.0, y=0.95, z=84.0..100.0) + Smooth 3-Step East Staircase + 'temple' Hei Enclosure
  addBoxVisual(-220.0, -204.0, 0.0, 0.95, 84.0, 100.0, matStoneBlock, { tileSize: 2.8, solid: true });
  addBoxVisual(-202.2, -201.4, 0.0, 0.32, 89.5, 94.5, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(-203.1, -202.2, 0.0, 0.64, 89.5, 94.5, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(-204.0, -203.1, 0.0, 0.95, 89.5, 94.5, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: -204.0, maxX: -201.4, minZ: 89.5, maxZ: 94.5, yStart: 0.0, yEnd: 0.95, axis: 'x', dir: -1, thickness: 0.34 });
  addCompoundBoundaryWall(-220.0, -219.4, 84.0, 100.0, 'temple', 0.95); // West rear Hei wall
  addCompoundBoundaryWall(-219.4, -204.0, 84.0, 84.6, 'temple', 0.95);  // North Hei wall
  addCompoundBoundaryWall(-219.4, -204.0, 99.4, 100.0, 'temple', 0.95); // South Hei wall
  addCompoundBoundaryWall(-204.6, -204.0, 84.6, 89.5, 'temple', 0.95);  // East North wing
  addCompoundBoundaryWall(-204.6, -204.0, 94.5, 99.4, 'temple', 0.95);  // East South wing
  for (const [px, pz] of [[-219.7, 84.3], [-204.3, 84.3], [-219.7, 99.7], [-204.3, 99.7], [-204.3, 89.5], [-204.3, 94.5]]) {
    addBoxVisual(px - 0.38, px + 0.38, 0.95, 4.35, pz - 0.38, pz + 0.38, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  // Open-Air Crimson 4-Column Kawara Shrine Sanctuary + Altar + Stone Dragon Pillars
  for (const [cx, cz] of [[-215.6, 88.4], [-208.4, 88.4], [-215.6, 95.6], [-208.4, 95.6]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.95, z: cz, targetHeight: 0.18 });
    addBoxVisual(cx - 0.24, cx + 0.24, 0.95, 5.15, cz - 0.24, cz + 0.24, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  addBoxVisual(-216.0, -208.0, 5.15, 5.45, 88.0, 96.0, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(-212.0, 5.45, 92.0, 10.6, 10.6, { tiers: 2 });
  placeGltfAsset('/models/world/MainAltar.glb', { x: -213.2, y: 0.95, z: 92.0, rotY: Math.PI * 0.5, targetHeight: 1.55, collide: 'box', colliderScale: 0.9 });
  addBoxVisual(-208.45, -207.15, 0.95, 1.13, 88.55, 89.85, matStoneBlock, { tileSize: 1.2, solid: false });
  addBoxVisual(-208.45, -207.15, 0.95, 1.13, 94.15, 95.45, matStoneBlock, { tileSize: 1.2, solid: false });
  placeGltfAsset('/models/palace/stone_dragon_pillar.glb', { x: -207.8, y: 1.00, z: 89.2, rotY: Math.PI * 0.5, targetHeight: 3.8, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/palace/stone_dragon_pillar.glb', { x: -207.8, y: 1.00, z: 94.8, rotY: Math.PI * 0.5, targetHeight: 3.8, collide: 'box', colliderScale: 0.85 });
  registerLightAnchor(-211.0, 3.6, 92.0, 0xffaa48, 5.6, 22, 1.35);

  placeGltfAsset('/models/south/gnarled_ancient_tree.glb', { x: -195.0, y: 0.0, z: 106.0, rotY: 0.5, targetHeight: 8.6, collide: 'trunk' });
  placeGltfAsset('/models/south/crimson_maple.glb', { x: -200.0, y: 0.0, z: 80.5, rotY: -0.6, targetHeight: 6.6, collide: 'trunk' });
  placeFullCliffOutcrop(-230.0, 96.0, 1.1, 7.6);
  placeFullCliffOutcrop(-212.0, 114.0, 0.2, 7.2);

  // -------------------------------------------------------
  // 10.15 SECTION 14A — FAR EAST NOBLE DAIMYO YASHIKI ESTATES (Building Step 18, x = +260..+318, z = -90..+55)
  // -------------------------------------------------------
  // Imperial East Daimyo Boulevard (extending East from x=260 outside imperial_portal_gate) + North-South Buke-chi Manor Spur
  addStoneRoad(260.0, 310.0, -20.5, -17.0, 'z', 0.055);
  addStoneRoad(262.0, 265.5, -56.0, 26.0, 'x', 0.055);
  addBoxVisual(261.7, 265.8, 0.0, 0.058, -20.8, -16.7, matCobbleRoad, { tileSize: 2.3, solid: false });
  placeStandingLantern(270.0, 0.055, -21.2, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.75 });
  placeStandingLantern(296.0, 0.055, -21.2, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.75 });
  placeStandingLantern(276.0, 0.055, -16.3, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.75 });
  placeStandingLantern(302.0, 0.055, -16.3, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.75 });
  placeGltfAsset('/models/world/Tree_03_Art.glb', { x: 270.0, y: 0.0, z: -26.0, rotY: 0.5, scale: 2.1, collide: 'trunk' });
  placeGltfAsset('/models/world/Tree_03_Art.glb', { x: 298.0, y: 0.0, z: -26.0, rotY: -0.7, scale: 2.1, collide: 'trunk' });

  // South Daimyo Yashiki Courtyard Estate (x = 268.0..302.0, z = -10.0..+24.0) + Kabukimon Gate & Stone Forecourt
  addStoneRoad(283.0, 287.0, -17.0, -10.0, 'x', 0.055);
  addBoxVisual(282.7, 287.3, 0.0, 0.058, -20.8, -16.7, matCobbleRoad, { tileSize: 2.3, solid: false });
  addBoxVisual(268.5, 301.5, 0.0, 0.055, -9.5, 23.5, matCobbleRoad, { tileSize: 2.5, solid: false });
  addCompoundBoundaryWall(268.0, 268.6, -10.0, 24.0, 'temple');  // West Hei wall
  addCompoundBoundaryWall(301.4, 302.0, -10.0, 24.0, 'temple');  // East Hei wall
  addCompoundBoundaryWall(268.6, 301.4, 23.4, 24.0, 'temple');   // South rear Hei wall
  addCompoundBoundaryWall(268.6, 282.8, -10.0, -9.4, 'temple');  // North West Hei wing
  addCompoundBoundaryWall(287.2, 301.4, -10.0, -9.4, 'temple');  // North East Hei wing
  for (const [px, pz] of [[268.3, -9.7], [301.7, -9.7], [268.3, 23.7], [301.7, 23.7], [282.8, -9.7], [287.2, -9.7]]) {
    addBoxVisual(px - 0.38, px + 0.38, 0.0, 3.45, pz - 0.38, pz + 0.38, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(282.4, 287.6, 3.25, 3.55, -10.3, -9.1, matDarkWood, { tileSize: 2.0, solid: true }); // Kabukimon gatehouse lintel
  addJapaneseKawaraRoof(285.0, 3.55, -9.7, 6.8, 3.2, { tiers: 1 });
  placeGltfAsset('/models/world/Banner.glb', { x: 281.8, y: 0.055, z: -10.8, rotY: 0, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: 288.2, y: 0.055, z: -10.8, rotY: 0, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });
  placeStandingLantern(281.5, 0.055, -7.8, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.65 });
  placeStandingLantern(288.5, 0.055, -7.8, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.65 });

  // Dressed Stone Plinth + 2-Step Ceremonial Stair + Walkable Aristocratic Shoin-zukuri Manor Residence
  addBoxVisual(275.0, 295.0, 0.0, 0.42, 2.0, 18.5, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(282.5, 287.5, 0.0, 0.21, 0.2, 1.1, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(282.5, 287.5, 0.0, 0.42, 1.1, 2.0, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 282.5, maxX: 287.5, minZ: 0.2, maxZ: 2.0, yStart: 0.0, yEnd: 0.42, axis: 'z', dir: 1, thickness: 0.3 });
  addBoxVisual(276.6, 293.4, 0.40, 0.46, 2.6, 17.0, matParquet, { tileSize: 2.0, solid: true }); // Engawa veranda + interior floor
  for (const [wx0, wx1, wz0, wz1] of [
    [276.6, 293.4, 16.4, 17.0], // South rear wall
    [276.6, 277.2, 5.6, 16.4],  // West wall
    [292.8, 293.4, 5.6, 16.4],  // East wall
    [276.6, 283.0, 5.6, 6.2],   // North West wing
    [287.0, 293.4, 5.6, 6.2],   // North East wing
  ]) {
    addBoxVisual(wx0, wx1, 0.46, 1.35, wz0, wz1, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(wx0 + 0.04, wx1 - 0.04, 1.35, 4.15, wz0 + 0.04, wz1 - 0.04, matPalacePlaster, { tileSize: 2.0, solid: true });
  }
  addBoxVisual(283.0, 287.0, 3.55, 4.15, 5.6, 6.2, matDarkWood, { tileSize: 1.8, solid: true }); // Shoin entry lintel
  addBoxVisual(278.4, 282.2, 1.65, 3.25, 5.52, 5.62, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(287.8, 291.6, 1.65, 3.25, 5.52, 5.62, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(276.52, 276.62, 1.65, 3.25, 8.2, 14.0, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(293.38, 293.48, 1.65, 3.25, 8.2, 14.0, matShojiScreen, { tileSize: 1.8, solid: false });
  for (const [cx, cz] of [[276.8, 2.8], [293.2, 2.8], [276.8, 5.9], [293.2, 5.9], [276.8, 16.7], [293.2, 16.7]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.46, z: cz, targetHeight: 0.16 });
    addBoxVisual(cx - 0.22, cx + 0.22, 0.46, 4.2, cz - 0.22, cz + 0.22, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  addBoxVisual(275.4, 294.6, 4.15, 4.45, 2.2, 17.6, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(285.0, 4.45, 9.9, 21.8, 17.8, { tiers: 2 });

  // Interior Daimyo Reception Furnishings (y=0.46) & Courtyard Zen Garden Props (y=0.055)
  addBoxVisual(283.2, 286.8, 0.46, 0.68, 13.0, 15.6, matCrimsonWood, { tileSize: 1.6, solid: true });
  addBoxVisual(284.2, 285.8, 0.46, 1.24, 11.4, 12.2, matDarkWood, { tileSize: 1.4, solid: true });
  placeGltfAsset('/models/world/Signbook.glb', { x: 285.0, y: 1.24, z: 11.8, rotY: Math.PI, targetHeight: 0.42 });
  placeGltfAsset('/models/palace/edo_armor.glb', { x: 279.5, y: 0.46, z: 14.5, rotY: Math.PI * 0.2, targetHeight: 1.85, collide: 'box', colliderScale: 0.72 });
  placeGltfAsset('/models/palace/katana_rack.glb', { x: 290.5, y: 0.46, z: 14.5, rotY: -Math.PI * 0.2, targetHeight: 1.15, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 279.5, y: 0.46, z: 9.5, rotY: 0.2, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: 279.5, y: 1.24, z: 9.5, rotY: 0.5, targetHeight: 0.16 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 282.4, y: 0.46, z: 6.8, targetHeight: 0.55 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 290.5, y: 0.46, z: 8.8, rotY: -Math.PI * 0.5, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 297.5, y: 0.055, z: -3.5, rotY: -Math.PI * 0.25, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 272.5, y: 0.055, z: -3.5, rotY: Math.PI * 0.25, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/crimson_maple.glb', { x: 298.0, y: 0.055, z: 19.0, rotY: 0.6, targetHeight: 6.6, collide: 'trunk' });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 271.5, y: 0.055, z: 18.0, rotY: 0.2, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 271.5, y: 0.055, z: 19.8, rotY: -0.35, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeFullCliffOutcrop(314.0, -34.0, -1.1, 7.6);
  placeFullCliffOutcrop(316.0, 10.0, -0.5, 7.8);
  placeFullCliffOutcrop(308.0, 38.0, -0.8, 7.2);
  registerLightAnchor(285.0, 3.6, 10.0, 0xffaa48, 5.8, 24, 1.35);
  registerLightAnchor(285.0, 3.2, -3.0, 0xffaa48, 5.2, 22, 1.35);

  // Building Step 19: North Aristocratic Garden Villa, Guard Carriage Stables & Zen Tea Gazebo (x = +268..+312, z = -76..-20.5)
  addStoneRoad(283.0, 287.0, -30.5, -20.5, 'x', 0.055);
  addBoxVisual(282.7, 287.3, 0.0, 0.058, -20.8, -16.7, matCobbleRoad, { tileSize: 2.3, solid: false });
  addStoneRoad(265.5, 269.0, -48.0, -44.0, 'z', 0.055);
  addBoxVisual(261.7, 265.8, 0.0, 0.058, -48.3, -43.7, matCobbleRoad, { tileSize: 2.3, solid: false });

  addBoxVisual(269.5, 303.5, 0.0, 0.055, -65.5, -31.0, matCobbleRoad, { tileSize: 2.6, solid: false });
  addCompoundBoundaryWall(269.0, 304.0, -66.0, -65.4, 'temple'); // North rear Hei wall
  addCompoundBoundaryWall(303.4, 304.0, -65.4, -31.0, 'temple'); // East flank Hei wall
  addCompoundBoundaryWall(269.0, 282.8, -31.0, -30.4, 'temple'); // South West Hei wing
  addCompoundBoundaryWall(287.2, 304.0, -31.0, -30.4, 'temple'); // South East Hei wing
  addCompoundBoundaryWall(269.0, 269.6, -65.4, -48.2, 'temple'); // West North Hei wing
  addCompoundBoundaryWall(269.0, 269.6, -43.8, -31.0, 'temple'); // West South Hei wing
  for (const [px, pz] of [
    [269.3, -65.7], [303.7, -65.7], [269.3, -30.7], [303.7, -30.7],
    [282.8, -30.7], [287.2, -30.7], [269.3, -48.2], [269.3, -43.8],
  ]) {
    addBoxVisual(px - 0.38, px + 0.38, 0.0, 3.45, pz - 0.38, pz + 0.38, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(282.4, 287.6, 3.25, 3.55, -31.3, -30.1, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(285.0, 3.55, -30.7, 6.8, 3.2, { tiers: 1 });
  placeStandingLantern(281.5, 0.055, -32.6, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.65 });
  placeStandingLantern(288.5, 0.055, -32.6, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.65 });

  // Elevated Aristocratic Kagura Villa Pavilion (x=276..294, z=-61..-47, y=0.56)
  addBoxVisual(276.0, 294.0, 0.0, 0.52, -61.0, -47.0, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(283.0, 287.0, 0.0, 0.19, -45.1, -44.2, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(283.0, 287.0, 0.0, 0.38, -46.0, -45.1, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(283.0, 287.0, 0.0, 0.56, -47.0, -46.0, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 283.0, maxX: 287.0, minZ: -47.0, maxZ: -44.2, yStart: 0.0, yEnd: 0.56, axis: 'z', dir: -1, thickness: 0.3 });
  addBoxVisual(277.4, 292.6, 0.50, 0.56, -60.0, -48.0, matParquet, { tileSize: 2.0, solid: true });
  for (const [wx0, wx1, wz0, wz1] of [
    [277.4, 292.6, -60.0, -59.4], // North rear wall
    [277.4, 278.0, -59.4, -51.6], // West wall
    [292.0, 292.6, -59.4, -51.6], // East wall
    [277.4, 283.0, -51.6, -51.0], // South West wing
    [287.0, 292.6, -51.6, -51.0], // South East wing
  ]) {
    addBoxVisual(wx0, wx1, 0.56, 1.45, wz0, wz1, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(wx0 + 0.04, wx1 - 0.04, 1.45, 4.15, wz0 + 0.04, wz1 - 0.04, matPalacePlaster, { tileSize: 2.0, solid: true });
  }
  addBoxVisual(283.0, 287.0, 3.55, 4.15, -51.6, -51.0, matDarkWood, { tileSize: 1.8, solid: true });
  addBoxVisual(279.0, 282.4, 1.75, 3.35, -51.08, -50.98, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(287.6, 291.0, 1.75, 3.35, -51.08, -50.98, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(277.32, 277.42, 1.75, 3.35, -58.0, -53.0, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(292.58, 292.68, 1.75, 3.35, -58.0, -53.0, matShojiScreen, { tileSize: 1.8, solid: false });
  for (const [cx, cz] of [[277.6, -48.2], [292.4, -48.2], [277.6, -51.3], [292.4, -51.3], [277.6, -59.7], [292.4, -59.7]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.56, z: cz, targetHeight: 0.16 });
    addBoxVisual(cx - 0.22, cx + 0.22, 0.56, 4.2, cz - 0.22, cz + 0.22, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  addBoxVisual(276.2, 293.8, 4.15, 4.45, -60.6, -47.6, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(285.0, 4.45, -54.1, 20.6, 15.8, { tiers: 2 });

  // Villa Interior Tea Hall Furnishings (y=0.56)
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 285.0, y: 0.56, z: -55.8, rotY: 0, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: 285.0, y: 1.34, z: -55.8, rotY: 0.4, targetHeight: 0.16 });
  placeGltfAsset('/models/wooden_stool_01/wooden_stool_01_1k.gltf', { x: 285.0, y: 0.56, z: -57.2, rotY: 0, targetHeight: 0.46, collide: 'box', colliderScale: 0.85 });
  addBoxVisual(279.6, 281.2, 0.56, 1.24, -58.2, -57.2, matDarkWood, { tileSize: 1.4, solid: true });
  placeGltfAsset('/models/world/Signbook.glb', { x: 280.4, y: 1.24, z: -57.7, rotY: 0, targetHeight: 0.42 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 290.0, y: 0.56, z: -57.5, rotY: -Math.PI * 0.5, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 280.0, y: 0.56, z: -53.2, targetHeight: 0.55 });

  // West Open-Bay Guard Carriage Stables (x=270.6..276.6, z=-41.8..-32.8)
  for (const [sx, sz] of [[271.0, -41.4], [276.2, -41.4], [271.0, -33.2], [276.2, -33.2]]) {
    addBoxVisual(sx - 0.2, sx + 0.2, 0.055, 3.35, sz - 0.2, sz + 0.2, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  addBoxVisual(270.5, 276.7, 3.35, 3.60, -41.9, -32.7, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(273.6, 3.60, -37.3, 7.6, 10.6, { tiers: 1 });
  placeGltfAsset('/models/world/feudal_carriage.glb', { x: 273.6, y: 0.055, z: -37.3, rotY: Math.PI * 0.5, targetHeight: 1.95, collide: 'box', colliderScale: 0.84 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: 272.2, y: 0.055, z: -40.2, rotY: 0.2, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: 275.0, y: 0.055, z: -40.2, rotY: -0.35, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_bucket_01/wooden_bucket_01.gltf', { x: 272.2, y: 0.055, z: -34.2, targetHeight: 0.45, collide: 'box', colliderScale: 0.88 });

  // East Contemplation Zen Tea Gazebo + Lantern & Framing Foliage/Cliffs
  addBoxVisual(294.8, 301.8, 0.0, 0.30, -42.5, -34.5, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(293.8, 294.8, 0.0, 0.15, -40.2, -36.8, matStoneBlock, { tileSize: 1.6, solid: true });
  for (const [gx, gz] of [[295.4, -41.9], [301.2, -41.9], [295.4, -35.1], [301.2, -35.1]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: gx, y: 0.30, z: gz, targetHeight: 0.14 });
    addBoxVisual(gx - 0.18, gx + 0.18, 0.30, 3.35, gz - 0.18, gz + 0.18, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(295.0, 301.6, 3.35, 3.58, -42.3, -34.7, matDarkWood, { tileSize: 1.8, solid: true });
  addJapaneseKawaraRoof(298.3, 3.58, -38.5, 8.4, 9.2, { tiers: 1 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 298.3, y: 0.30, z: -38.5, rotY: 0, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: 298.3, y: 1.08, z: -38.5, rotY: 0.5, targetHeight: 0.16 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 297.5, y: 0.055, z: -46.0, rotY: -Math.PI * 0.25, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/maple_tree.glb', { x: 299.0, y: 0.055, z: -58.0, rotY: 0.4, targetHeight: 6.6, collide: 'trunk' });
  placeFullCliffOutcrop(285.0, -76.0, 0.3, 7.6);
  placeFullCliffOutcrop(312.0, -58.0, -0.9, 7.4);
  registerLightAnchor(285.0, 3.6, -54.0, 0xffaa48, 5.8, 24, 1.35);
  registerLightAnchor(285.0, 3.2, -37.0, 0xffaa48, 5.2, 22, 1.35);

  // Building Step 20: South-East Three-Storey Daimyo Yagura Watch-Pagoda Sanctuary & Parapet Garden (x = +262..+298, z = +26..+56)
  addStoneRoad(262.0, 265.5, 26.0, 41.0, 'x', 0.055);
  addStoneRoad(265.5, 272.0, 37.2, 40.8, 'z', 0.055);
  addBoxVisual(261.7, 265.8, 0.0, 0.058, 36.9, 41.1, matCobbleRoad, { tileSize: 2.3, solid: false });

  addBoxVisual(272.5, 295.5, 0.0, 0.055, 28.5, 49.5, matCobbleRoad, { tileSize: 2.5, solid: false });
  addCompoundBoundaryWall(272.0, 296.0, 28.0, 28.6, 'parapet'); // North garden parapet
  addCompoundBoundaryWall(272.0, 296.0, 49.4, 50.0, 'parapet'); // South garden parapet
  addCompoundBoundaryWall(295.4, 296.0, 28.6, 49.4, 'parapet'); // East rear parapet
  addCompoundBoundaryWall(272.0, 272.6, 28.6, 36.8, 'parapet'); // West gate North wing
  addCompoundBoundaryWall(272.0, 272.6, 41.2, 49.4, 'parapet'); // West gate South wing
  for (const [px, pz] of [[272.3, 28.3], [295.7, 28.3], [272.3, 49.7], [295.7, 49.7], [272.3, 36.8], [272.3, 41.2]]) {
    addBoxVisual(px - 0.38, px + 0.38, 0.0, 1.85, pz - 0.38, pz + 0.38, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeStandingLantern(273.6, 0.055, 36.0, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.65 });
  placeStandingLantern(273.6, 0.055, 42.0, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.65 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 293.0, y: 0.055, z: 31.5, rotY: -Math.PI * 0.25, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 293.0, y: 0.055, z: 46.5, rotY: -Math.PI * 0.75, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 274.2, y: 0.055, z: 47.2, rotY: 0.25, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });

  // Raised Chiseled Stone Bastion Plinth + 3-Step West Stair + Three-Storey Walkable Yagura Watch-Pagoda
  addBoxVisual(279.0, 291.0, 0.0, 1.05, 33.0, 45.0, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(275.8, 276.9, 0.0, 0.35, 37.0, 41.0, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(276.9, 277.95, 0.0, 0.70, 37.0, 41.0, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(277.95, 279.0, 0.0, 1.05, 37.0, 41.0, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 275.8, maxX: 279.0, minZ: 37.0, maxZ: 41.0, yStart: 0.0, yEnd: 1.05, axis: 'x', dir: 1, thickness: 0.36 });
  addBoxVisual(280.2, 289.8, 1.01, 1.05, 34.2, 43.8, matParquet, { tileSize: 2.0, solid: true });

  for (const [wx0, wx1, wz0, wz1] of [
    [289.2, 289.8, 34.2, 43.8], // East rear wall
    [280.2, 289.2, 34.2, 34.8], // North wall
    [280.2, 289.2, 43.2, 43.8], // South wall
    [280.2, 280.8, 34.8, 37.2], // West North wing
    [280.2, 280.8, 40.8, 43.2], // West South wing
  ]) {
    addBoxVisual(wx0, wx1, 1.05, 1.95, wz0, wz1, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(wx0 + 0.04, wx1 - 0.04, 1.95, 4.35, wz0 + 0.04, wz1 - 0.04, matPalacePlaster, { tileSize: 2.0, solid: true });
  }
  addBoxVisual(280.2, 280.8, 3.65, 4.35, 37.2, 40.8, matDarkWood, { tileSize: 1.8, solid: true });
  addBoxVisual(282.6, 287.4, 2.05, 3.45, 34.12, 34.22, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(282.6, 287.4, 2.05, 3.45, 43.78, 43.88, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(289.78, 289.88, 2.05, 3.45, 36.6, 41.4, matShojiScreen, { tileSize: 1.8, solid: false });
  for (const [cx, cz] of [[280.4, 34.4], [289.6, 34.4], [280.4, 43.6], [289.6, 43.6]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 1.05, z: cz, targetHeight: 0.16 });
    addBoxVisual(cx - 0.22, cx + 0.22, 1.05, 4.40, cz - 0.22, cz + 0.22, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  placeGltfAsset('/models/palace/edo_armor.glb', { x: 287.6, y: 1.05, z: 36.2, rotY: -Math.PI * 0.35, targetHeight: 1.85, collide: 'box', colliderScale: 0.72 });
  placeGltfAsset('/models/palace/katana_rack.glb', { x: 287.6, y: 1.05, z: 41.8, rotY: -Math.PI * 0.65, targetHeight: 1.15, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 282.2, y: 1.05, z: 36.2, targetHeight: 0.55 });

  // Story 1 Eave -> Story 2 Shoji Watch-Gallery -> Story 3 Open Crimson Belfry & Gold Spire
  addBoxVisual(279.4, 290.6, 4.35, 4.60, 33.4, 44.6, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(285.0, 4.60, 39.0, 14.4, 14.4, { tiers: 1 });
  addBoxVisual(281.8, 288.2, 6.60, 9.60, 35.8, 42.2, matPalacePlaster, { tileSize: 2.0, solid: true });
  for (const [cx, cz] of [[281.9, 35.9], [288.1, 35.9], [281.9, 42.1], [288.1, 42.1]]) {
    addBoxVisual(cx - 0.18, cx + 0.18, 6.60, 9.60, cz - 0.18, cz + 0.18, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  addBoxVisual(283.0, 287.0, 7.20, 8.80, 35.72, 35.82, matShojiScreen, { tileSize: 1.6, solid: false });
  addBoxVisual(283.0, 287.0, 7.20, 8.80, 42.18, 42.28, matShojiScreen, { tileSize: 1.6, solid: false });
  addBoxVisual(281.72, 281.82, 7.20, 8.80, 37.0, 41.0, matShojiScreen, { tileSize: 1.6, solid: false });
  addBoxVisual(288.18, 288.28, 7.20, 8.80, 37.0, 41.0, matShojiScreen, { tileSize: 1.6, solid: false });
  addBoxVisual(281.3, 288.7, 9.35, 9.60, 35.3, 42.7, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(285.0, 9.60, 39.0, 10.6, 10.6, { tiers: 2, openUpperGallery: true });

  placeGltfAsset('/models/palace/ancient_oak_tree.glb', { x: 295.0, y: 0.0, z: 56.0, rotY: 0.6, targetHeight: 10.2, collide: 'trunk' });
  registerLightAnchor(285.0, 3.6, 39.0, 0xffaa48, 5.8, 24, 1.35);

  // -------------------------------------------------------
  // 10.16 SECTION 14B — FAR SOUTH GRAND COMMERCIAL PORT TOWN & SEA WALL (Building Step 21, x = -72..+168, z = +126..+200)
  // -------------------------------------------------------
  // Harbour Approach Highway linking cleanly off South Bay Coastal Road (z=122..125.6) -> Port Customs Gatehouse & Quay Promenade
  addStoneRoad(74.0, 78.0, 125.6, 146.6, 'x', 0.055);
  addBoxVisual(73.7, 78.3, 0.0, 0.058, 121.8, 125.9, matCobbleRoad, { tileSize: 2.3, solid: false });
  addStoneRoad(-68.0, 16.6, 143.0, 146.6, 'z', 0.055);
  addStoneRoad(31.4, 157.4, 143.0, 146.6, 'z', 0.055);
  addHighCanalBridge('x', 157.4, 174.6, 143.0, 146.6, 2.15, 2.4); // East Shipyard Canal Bridge #4
  addStoneRoad(174.6, 184.0, 143.0, 146.6, 'z', 0.055);
  addHighCanalBridge('x', 16.6, 31.4, 143.0, 146.6, 2.15, 3.6); // South Market Canal Bridge #2
  addBoxVisual(73.7, 78.3, 0.0, 0.058, 142.8, 146.9, matCobbleRoad, { tileSize: 2.3, solid: false });

  // Stepped Grand Coastal Wharf Promenade (split cleanly around South Market Canal 18.5..29.5 & East Shipyard Canal 160..172!)
  addBoxVisual(-68.0, 18.4, -1.85, 0.48, 148.0, 158.0, matStoneBlock, { tileSize: 3.0, solid: true });
  addBoxVisual(29.6, 159.5, -1.85, 0.48, 148.0, 158.0, matStoneBlock, { tileSize: 3.0, solid: true });
  addHighCanalBridge('x', 16.6, 31.4, 150.5, 154.5, 2.15, 3.6); // Wharf Promenade Harbour Bridge #3
  addBoxVisual(73.5, 78.5, 0.0, 0.24, 146.6, 147.3, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(73.5, 78.5, 0.0, 0.48, 147.3, 148.0, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 73.5, maxX: 78.5, minZ: 146.6, maxZ: 148.0, yStart: 0.0, yEnd: 0.48, axis: 'z', dir: 1, thickness: 0.3 });
  addBoxVisual(73.5, 78.5, -0.80, 0.24, 158.0, 159.2, matStoneBlock, { tileSize: 1.8, solid: true });

  // Arched Harbour Customs Gatehouse (x = 71..81, z = 136..140, 4.4m clear archway) & Curtain Town Wall Wings
  addBoxVisual(71.0, 73.8, 0.0, 3.65, 136.0, 140.0, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(78.2, 81.0, 0.0, 3.65, 136.0, 140.0, matStoneBlock, { tileSize: 2.0, solid: true });
  addBoxVisual(71.0, 81.0, 3.40, 4.00, 136.0, 140.0, matDarkWood, { tileSize: 2.2, solid: true });
  addJapaneseKawaraRoof(76.0, 4.00, 138.0, 12.2, 6.2, { tiers: 1 });
  addCompoundBoundaryWall(56.0, 71.0, 137.4, 138.0, 'temple');
  addCompoundBoundaryWall(81.0, 96.0, 137.4, 138.0, 'temple');
  for (const [px, pz] of [[56.3, 137.7], [95.7, 137.7]]) {
    addBoxVisual(px - 0.38, px + 0.38, 0.0, 3.45, pz - 0.38, pz + 0.38, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeGltfAsset('/models/world/Banner.glb', { x: 72.4, y: 0.055, z: 135.2, rotY: 0, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });
  placeGltfAsset('/models/world/Banner.glb', { x: 79.6, y: 0.055, z: 135.2, rotY: 0, targetHeight: 2.9, collide: 'box', colliderScale: 0.35 });
  placeStandingLantern(72.4, 0.055, 141.6, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.75 });
  placeStandingLantern(79.6, 0.055, 141.6, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.75 });
  placeGltfAsset('/models/south/crimson_maple.glb', { x: 60.0, y: 0.0, z: 132.5, rotY: 0.4, targetHeight: 6.6, collide: 'trunk' });
  placeGltfAsset('/models/south/crimson_maple.glb', { x: 92.0, y: 0.0, z: 132.5, rotY: -0.5, targetHeight: 6.6, collide: 'trunk' });

  // Central Wharf Mooring Props, Offshore Buoyant Merchant Galleon & Grand Harbour Water Plane (joins East Shipyard Canal 160..172 cleanly to Z = 204 Ocean!)
  createWaterPlane(244.0, 46.0, 50.0, 0.04, 181.0);
  // Chiseled stone quay curbs lining East Shipyard Canal (160..172) & West/East seawall ends
  addBoxVisual(159.1, 160.0, -1.75, 0.28, 125.8, 142.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(172.0, 172.9, -1.75, 0.28, 125.8, 142.8, matStoneBlock, { tileSize: 2.2, solid: true });
  addBoxVisual(172.0, 172.9, -1.75, 0.28, 146.8, 158.2, matStoneBlock, { tileSize: 2.2, solid: true });
  placeSamuraiShip(98.0, 173.0, Math.PI * 0.42, {
    url: '/models/boats/chinese_junk.glb',
    targetHeight: 10.6,
    scale: 1.15,
    keelOffset: -0.22,
    buoyant: true,
  });
  placeGltfAsset('/models/boats/jute_covered_boat.glb', { x: 82.0, y: -0.06, z: 165.0, rotY: Math.PI * 0.55, targetHeight: 1.25, collide: 'none' });
  placeStandingLantern(72.5, 0.48, 155.8, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.65 });
  placeStandingLantern(79.5, 0.48, 155.8, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.65 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 84.0, y: 0.48, z: 151.0, rotY: 0.25, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 85.8, y: 0.48, z: 152.2, rotY: -0.4, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: 84.2, y: 0.48, z: 153.5, rotY: 0.3, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 66.5, y: 0.48, z: 154.5, rotY: Math.PI, targetHeight: 1.05, collide: 'box', colliderScale: 0.9 });
  registerLightAnchor(76.0, 3.6, 152.0, 0xffaa48, 5.8, 24, 1.35);
  registerLightAnchor(76.0, 3.2, 139.0, 0xffaa48, 5.2, 22, 1.35);

  // Building Step 22: East Port Merchant Market Square, Guild Counting House & Ship Pier Jetty (x = +102..+162, z = +128..+180)
  addBoxVisual(102.0, 155.5, 0.0, 0.055, 128.5, 143.0, matCobbleRoad, { tileSize: 2.5, solid: false });
  addCompoundBoundaryWall(102.0, 156.0, 128.0, 128.6, 'parapet'); // North Market parapet
  addCompoundBoundaryWall(155.4, 156.0, 128.6, 143.0, 'parapet'); // East Market parapet
  for (const [px, pz] of [[102.3, 128.3], [155.7, 128.3], [155.7, 142.7]]) {
    addBoxVisual(px - 0.38, px + 0.38, 0.0, 1.85, pz - 0.38, pz + 0.38, matStoneBlock, { tileSize: 1.4, solid: true });
  }

  // Walkable Harbour Guild Counting House (x = 105..119, z = 130..141, y = 0.36)
  addBoxVisual(105.0, 119.0, 0.0, 0.32, 130.0, 141.0, matStoneBlock, { tileSize: 2.4, solid: true });
  addBoxVisual(106.0, 118.0, 0.30, 0.36, 131.0, 140.0, matParquet, { tileSize: 2.0, solid: true });
  addBoxVisual(110.5, 113.5, 0.0, 0.18, 141.8, 142.6, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(110.5, 113.5, 0.0, 0.36, 141.0, 141.8, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 110.5, maxX: 113.5, minZ: 141.0, maxZ: 142.6, yStart: 0.0, yEnd: 0.36, axis: 'z', dir: -1, thickness: 0.28 });
  for (const [wx0, wx1, wz0, wz1] of [
    [106.0, 118.0, 131.0, 131.6], // North rear wall
    [106.0, 106.6, 131.6, 139.4], // West wall
    [117.4, 118.0, 131.6, 139.4], // East wall
    [106.0, 110.5, 139.4, 140.0], // South West wing
    [113.5, 118.0, 139.4, 140.0], // South East wing
  ]) {
    addBoxVisual(wx0, wx1, 0.36, 1.25, wz0, wz1, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(wx0 + 0.04, wx1 - 0.04, 1.25, 3.95, wz0 + 0.04, wz1 - 0.04, matPalacePlaster, { tileSize: 2.0, solid: true });
  }
  addBoxVisual(110.5, 113.5, 3.35, 3.95, 139.4, 140.0, matDarkWood, { tileSize: 1.8, solid: true });
  addBoxVisual(109.0, 115.0, 1.65, 3.15, 130.92, 131.02, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(105.92, 106.02, 1.65, 3.15, 133.5, 137.5, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(117.98, 118.08, 1.65, 3.15, 133.5, 137.5, matShojiScreen, { tileSize: 1.8, solid: false });
  for (const [cx, cz] of [[106.2, 131.2], [117.8, 131.2], [106.2, 139.8], [117.8, 139.8]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.36, z: cz, targetHeight: 0.16 });
    addBoxVisual(cx - 0.20, cx + 0.20, 0.36, 4.0, cz - 0.20, cz + 0.20, matCrimsonWood, { tileSize: 1.5, solid: true });
  }
  addBoxVisual(105.2, 118.8, 3.95, 4.20, 130.4, 140.6, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(112.0, 4.20, 135.5, 15.0, 11.8, { tiers: 1 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 112.0, y: 0.36, z: 134.5, rotY: 0, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/seadogs_compass/seadogs_compass_1k.gltf', { x: 112.4, y: 1.14, z: 134.5, rotY: 0.4, targetHeight: 0.22 });
  placeGltfAsset('/models/world/Signbook.glb', { x: 111.6, y: 1.14, z: 134.5, rotY: 0, targetHeight: 0.38 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: 116.0, y: 0.36, z: 133.0, rotY: -Math.PI * 0.5, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/Lantern_01/Lantern_01_1k.gltf', { x: 108.0, y: 0.36, z: 137.8, targetHeight: 0.55 });

  // Open 4-Pillar Coastal Market Canopy Stall & Dockside Bamboo Chandlery House
  for (const [mx, mz] of [[124.0, 132.0], [135.0, 132.0], [124.0, 138.0], [135.0, 138.0]]) {
    addBoxVisual(mx - 0.18, mx + 0.18, 0.055, 3.35, mz - 0.18, mz + 0.18, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(123.5, 135.5, 3.35, 3.60, 131.5, 138.5, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(129.5, 3.60, 135.0, 13.4, 8.6, { tiers: 1 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 128.5, y: 0.055, z: 134.8, rotY: 0, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: 127.9, y: 0.835, z: 134.8, rotY: 0.3, targetHeight: 0.38 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: 129.0, y: 0.835, z: 134.8, rotY: -0.4, targetHeight: 0.16 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: 132.6, y: 0.055, z: 133.4, rotY: -0.3, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_bucket_01/wooden_bucket_01.gltf', { x: 132.6, y: 0.055, z: 135.4, targetHeight: 0.45, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: 125.8, y: 0.055, z: 136.6, rotY: 0.2, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/palace/bamboo_retreat_house.glb', { x: 146.5, y: 0.055, z: 135.5, rotY: Math.PI, targetHeight: 6.4, collide: 'trimesh' });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 138.8, y: 0.055, z: 139.2, rotY: 0, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeStandingLantern(141.5, 0.055, 141.5, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.65 });
  placeStandingLantern(151.5, 0.055, 141.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.65 });
  placeGltfAsset('/models/palace/ancient_oak_tree.glb', { x: 176.5, y: 0.0, z: 134.0, rotY: 0.3, targetHeight: 9.8, collide: 'trunk' });

  // East Timber Merchant Pier Jetty (x = 126..132, z = 158..172) + Buoyant Schooner Mooring
  addBoxVisual(126.5, 131.5, 0.0, 0.24, 146.6, 147.3, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(126.5, 131.5, 0.0, 0.48, 147.3, 148.0, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 126.5, maxX: 131.5, minZ: 146.6, maxZ: 148.0, yStart: 0.0, yEnd: 0.48, axis: 'z', dir: 1, thickness: 0.3 });
  addBoxVisual(126.0, 132.0, 0.36, 0.48, 158.0, 172.0, matDarkWood, { tileSize: 2.0, solid: true });
  for (const px of [126.35, 131.65]) {
    for (const pz of [160.5, 165.5, 171.2]) {
      addBoxVisual(px - 0.22, px + 0.22, -1.85, 0.38, pz - 0.22, pz + 0.22, matDarkWood, { tileSize: 1.4, solid: true });
    }
  }
  placeStandingLantern(126.5, 0.48, 159.2, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.6 });
  placeStandingLantern(131.5, 0.48, 159.2, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.6 });
  placeStandingLantern(126.5, 0.48, 171.0, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.6 });
  placeStandingLantern(131.5, 0.48, 171.0, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.6 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 127.0, y: 0.48, z: 166.8, rotY: 0.15, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 131.0, y: 0.48, z: 164.0, rotY: -0.35, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeSamuraiShip(150.0, 180.0, Math.PI * 0.42, {
    url: '/models/boats/samurai_dragon_boat.glb',
    scale: 0.50,
    keelOffset: -0.25,
    buoyant: true,
  });
  registerLightAnchor(129.0, 3.4, 137.0, 0xffaa48, 5.8, 24, 1.35);
  registerLightAnchor(129.0, 3.2, 166.0, 0xffaa48, 5.4, 22, 1.35);

  // Building Step 23: West Port Fish Market Square, Ryokan Inn & Harbour Lighthouse Pier (x = -68..+54, z = +115.6..+186)
  addStoneRoad(30.5, 34.5, 115.6, 143.0, 'x', 0.055);
  addBoxVisual(-55.5, 18.3, 0.0, 0.055, 130.0, 143.0, matCobbleRoad, { tileSize: 2.5, solid: false });
  addBoxVisual(29.7, 53.5, 0.0, 0.055, 130.0, 143.0, matCobbleRoad, { tileSize: 2.5, solid: false });
  addCompoundBoundaryWall(-56.0, 17.6, 129.5, 130.1, 'parapet'); // North West parapet (stops clear of South Market Canal 18.5..29.5!)
  addCompoundBoundaryWall(34.8, 54.0, 129.5, 130.1, 'parapet');  // North East parapet wing
  addCompoundBoundaryWall(-56.0, -55.4, 130.1, 143.0, 'parapet'); // West rear parapet
  for (const [px, pz] of [[-55.7, 129.8], [-55.7, 142.7], [17.6, 129.8], [34.8, 129.8], [53.7, 129.8]]) {
    addBoxVisual(px - 0.38, px + 0.38, 0.0, 1.85, pz - 0.38, pz + 0.38, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  placeGltfAsset('/models/south/ryokan_inn.glb', { x: -42.0, y: 0.055, z: 135.2, rotY: Math.PI, targetHeight: 6.4, collide: 'trimesh' });
  placeStandingLantern(-49.0, 0.055, 141.5, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.65 });
  placeStandingLantern(-35.0, 0.055, 141.5, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.65 });

  // Walkable PBR Coastal Merchant Shop & Tea Store (x = -19..-5, z = 131..140, y = 0.36)
  addBoxVisual(-19.0, -5.0, 0.0, 0.32, 131.0, 140.0, matStoneBlock, { tileSize: 2.4, solid: true });
  addBoxVisual(-18.2, -5.8, 0.30, 0.36, 131.8, 139.2, matParquet, { tileSize: 2.0, solid: true });
  addBoxVisual(-13.6, -10.4, 0.0, 0.18, 140.8, 141.6, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(-13.6, -10.4, 0.0, 0.36, 140.0, 140.8, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: -13.6, maxX: -10.4, minZ: 140.0, maxZ: 141.6, yStart: 0.0, yEnd: 0.36, axis: 'z', dir: -1, thickness: 0.28 });
  for (const [wx0, wx1, wz0, wz1] of [
    [-18.2, -5.8, 131.8, 132.4], // North rear wall
    [-18.2, -17.6, 132.4, 138.6], // West wall
    [-6.4, -5.8, 132.4, 138.6], // East wall
    [-18.2, -13.6, 138.6, 139.2], // South West wing
    [-10.4, -5.8, 138.6, 139.2], // South East wing
  ]) {
    addBoxVisual(wx0, wx1, 0.36, 1.25, wz0, wz1, matStoneBlock, { tileSize: 2.0, solid: true });
    addBoxVisual(wx0 + 0.04, wx1 - 0.04, 1.25, 3.85, wz0 + 0.04, wz1 - 0.04, matPalacePlaster, { tileSize: 2.0, solid: true });
  }
  addBoxVisual(-13.6, -10.4, 3.30, 3.85, 138.6, 139.2, matDarkWood, { tileSize: 1.8, solid: true });
  addBoxVisual(-15.0, -9.0, 1.65, 3.05, 131.72, 131.82, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(-18.28, -18.18, 1.65, 3.05, 134.0, 137.0, matShojiScreen, { tileSize: 1.8, solid: false });
  addBoxVisual(-5.82, -5.72, 1.65, 3.05, 134.0, 137.0, matShojiScreen, { tileSize: 1.8, solid: false });
  for (const [cx, cz] of [[-18.0, 132.0], [-6.0, 132.0], [-18.0, 139.0], [-6.0, 139.0]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: cx, y: 0.36, z: cz, targetHeight: 0.14 });
    addBoxVisual(cx - 0.18, cx + 0.18, 0.36, 3.90, cz - 0.18, cz + 0.18, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(-18.8, -5.2, 3.85, 4.10, 131.2, 139.8, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(-12.0, 4.10, 135.5, 15.2, 10.6, { tiers: 1 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: -12.0, y: 0.36, z: 134.6, rotY: 0, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/world/Signbook.glb', { x: -12.32, y: 1.14, z: 134.6, rotY: 0, targetHeight: 0.38 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: -11.82, y: 1.14, z: 134.6, rotY: -0.3, targetHeight: 0.16 });
  placeGltfAsset('/models/treasure_chest/treasure_chest.gltf', { x: -8.0, y: 0.36, z: 133.5, rotY: -Math.PI * 0.5, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });

  placeGltfAsset('/models/palace/house_traditional.glb', { x: 42.5, y: 0.055, z: 135.2, rotY: Math.PI, targetHeight: 6.0, collide: 'trimesh' });

  // Open-Bay Timber Fish & Produce Market Stall (x = 2..18, z = 131.5..138.5)
  for (const [mx, mz] of [[2.5, 132.0], [17.5, 132.0], [2.5, 138.0], [17.5, 138.0]]) {
    addBoxVisual(mx - 0.18, mx + 0.18, 0.055, 3.35, mz - 0.18, mz + 0.18, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(2.0, 18.0, 3.35, 3.60, 131.5, 138.5, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(10.0, 3.60, 135.0, 17.6, 8.6, { tiers: 1 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: 8.5, y: 0.055, z: 135.0, rotY: 0, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wicker_basket_01/wicker_basket_01_1k.gltf', { x: 7.9, y: 0.835, z: 135.0, rotY: 0.25, targetHeight: 0.38 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: 9.0, y: 0.835, z: 135.0, rotY: -0.35, targetHeight: 0.16 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 13.8, y: 0.055, z: 134.2, rotY: 0.2, targetHeight: 0.9, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wooden_barrels_01/wooden_barrels_01_1k.gltf', { x: 15.2, y: 0.055, z: 136.0, rotY: -0.3, targetHeight: 0.95, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_bucket_01/wooden_bucket_01.gltf', { x: 5.2, y: 0.055, z: 136.4, targetHeight: 0.45, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 35.2, y: 0.055, z: 138.8, rotY: 0, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/gnarled_ancient_tree.glb', { x: -63.0, y: 0.0, z: 134.0, rotY: 0.4, targetHeight: 8.6, collide: 'trunk' });

  // West Harbour Timber Lighthouse Jetty (x = -32..-24, z = 158..178) & Buoyant West Corsair Merchant Ship
  addBoxVisual(-30.5, -25.5, 0.0, 0.24, 146.6, 147.3, matStoneBlock, { tileSize: 1.8, solid: false });
  addBoxVisual(-30.5, -25.5, 0.0, 0.48, 147.3, 148.0, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: -30.5, maxX: -25.5, minZ: 146.6, maxZ: 148.0, yStart: 0.0, yEnd: 0.48, axis: 'z', dir: 1, thickness: 0.3 });
  addBoxVisual(-32.0, -24.0, 0.36, 0.48, 158.0, 178.0, matDarkWood, { tileSize: 2.0, solid: true });
  for (const px of [-31.65, -24.35]) {
    for (const pz of [160.5, 166.5, 172.0, 177.2]) {
      addBoxVisual(px - 0.22, px + 0.22, -1.85, 0.38, pz - 0.22, pz + 0.22, matDarkWood, { tileSize: 1.4, solid: true });
    }
  }
  placeStandingLantern(-31.5, 0.48, 159.2, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.6 });
  placeStandingLantern(-24.5, 0.48, 159.2, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.6 });
  placeGltfAsset('/models/wooden_crate_02/wooden_crate_02.gltf', { x: -30.6, y: 0.48, z: 164.0, rotY: 0.2, targetHeight: 0.88, collide: 'box', colliderScale: 0.92 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: -25.4, y: 0.48, z: 164.2, rotY: -0.3, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  // 2-Tier Harbour Lighthouse Watch-Beacon Pavilion at South Jetty Tip (z = 171..177.5)
  for (const [lx, lz] of [[-31.2, 171.2], [-24.8, 171.2], [-31.2, 177.2], [-24.8, 177.2]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: lx, y: 0.48, z: lz, targetHeight: 0.14 });
    addBoxVisual(lx - 0.20, lx + 0.20, 0.48, 4.45, lz - 0.20, lz + 0.20, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(-31.5, -24.5, 4.45, 4.70, 170.9, 177.5, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(-28.0, 4.70, 174.2, 8.8, 8.8, { tiers: 2, openUpperGallery: true });
  placeSamuraiShip(-54.0, 178.0, -Math.PI * 0.52, {
    url: '/models/ph_ship_pinnace/ship_pinnace_2k.gltf',
    scale: 0.36,
    keelOffset: -0.55,
    buoyant: true,
  });
  placeGltfAsset('/models/boats/weathered_sampan.glb', { x: -34.5, y: -0.14, z: 165.0, rotY: 0.25, targetHeight: 1.35, collide: 'none' });
  registerLightAnchor(10.0, 3.4, 136.0, 0xffaa48, 5.8, 24, 1.35);
  registerLightAnchor(-28.0, 4.2, 174.2, 0xffaa48, 6.2, 26, 1.45);

  // -------------------------------------------------------
  // Building Step 24: NW, NE & West-North Outer Ring Connecting Trails, Forest Belts & Lookout Rests
  // (Links Section 13A Citadel <-> NW Highlands <-> Section 13B West Farmstead & Citadel <-> NE Ridge Pass
  //  strictly inside existing unsealed outer borders with dense pine/oak/maple groves & trail pavilions)
  // -------------------------------------------------------
  // A. Cobblestone connecting highways + junction aprons
  // 1) Citadel South-West (-14) <-> NW Highland North Avenue (x = -90) <-> West-North Ridge Corner (arched across North Ocean Canal!)
  addStoneRoad(-175.8, -60.0, -183.6, -180.0, 'z', 0.055);
  addStoneRoad(-46.0, -14.0, -183.6, -180.0, 'z', 0.055);
  addHighCanalBridge('x', -60.0, -46.0, -183.6, -180.0, 2.15, 3.6); // NW Mountain Ocean Canal Bridge
  addStoneRoad(-91.8, -88.2, -180.0, -112.0, 'x', 0.055);
  addBoxVisual(-92.1, -87.9, 0.00, 0.055, -183.8, -179.8, matCobbleRoad, { tileSize: 2.3, solid: false });
  addBoxVisual(-92.1, -87.9, 0.00, 0.055, -114.2, -110.0, matCobbleRoad, { tileSize: 2.3, solid: false });

  // 2) West-North Valley Trail (x = -174) connecting NW Rim Trail (-180) -> West 13B Farmstead Avenue (z = 10.2..13.8)
  addStoneRoad(-175.8, -172.2, -180.0, 10.2, 'x', 0.055);
  addBoxVisual(-176.0, -172.0, 0.00, 0.055, -183.8, -179.8, matCobbleRoad, { tileSize: 2.3, solid: false });
  addBoxVisual(-176.0, -172.0, 0.00, 0.055, 10.0, 14.0, matCobbleRoad, { tileSize: 2.3, solid: false });

  // 3) Citadel South-East (+14) <-> NE Ridge Trail (x = 82) -> NE Highland Avenue (z = -115.8)
  addStoneRoad(14.0, 83.8, -183.6, -180.0, 'z', 0.055);
  addStoneRoad(80.2, 83.8, -180.0, -115.8, 'x', 0.055);
  addBoxVisual(80.0, 84.0, 0.00, 0.055, -183.8, -179.8, matCobbleRoad, { tileSize: 2.3, solid: false });
  addBoxVisual(80.0, 88.2, 0.00, 0.055, -116.0, -112.0, matCobbleRoad, { tileSize: 2.3, solid: false });

  // B. Open Roadside Rest Pavilions & Trail Waystations
  // 1) NW Mountain Ring Rest Pavilion (-113, -189, open south facing z = -183.6..-180.0 trail)
  addBoxVisual(-118.0, -108.0, 0.00, 0.30, -193.0, -185.0, matStoneBlock, { tileSize: 2.2 });
  addBoxVisual(-115.0, -111.0, 0.00, 0.16, -185.0, -183.8, matStoneBlock, { tileSize: 2.0, solid: false });
  colliders.push({ type: 'ramp', minX: -115.0, maxX: -111.0, minZ: -185.0, maxZ: -183.8, yStart: 0.0, yEnd: 0.30, axis: 'z', dir: -1, thickness: 0.3 });
  for (const [px, pz] of [[-117.1, -192.1], [-108.9, -192.1], [-117.1, -185.9], [-108.9, -185.9]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: px, y: 0.30, z: pz, rotY: 0, targetHeight: 0.14, collide: false });
    addBoxVisual(px - 0.19, px + 0.19, 0.30, 3.60, pz - 0.19, pz + 0.19, matCrimsonWood, { tileSize: 1.5 });
  }
  addBoxVisual(-117.3, -108.7, 3.35, 3.62, -192.3, -191.9, matDarkWood, { tileSize: 2.0, solid: false });
  addBoxVisual(-117.3, -108.7, 3.35, 3.62, -186.1, -185.7, matDarkWood, { tileSize: 2.0, solid: false });
  addBoxVisual(-117.3, -116.9, 3.35, 3.62, -192.3, -185.7, matDarkWood, { tileSize: 2.0, solid: false });
  addBoxVisual(-109.1, -108.7, 3.35, 3.62, -192.3, -185.7, matDarkWood, { tileSize: 2.0, solid: false });
  addJapaneseKawaraRoof(-113.0, 3.60, -189.0, 10.6, 8.6, { tiers: 1 });
  placeGltfAsset('/models/wooden_table_02/wooden_table_02.gltf', { x: -113.0, y: 0.30, z: -189.5, rotY: 0, targetHeight: 0.78, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/tea_set_01/tea_set_01_1k.gltf', { x: -113.0, y: 1.08, z: -189.5, rotY: 0.4, targetHeight: 0.16, collide: false });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: -116.2, y: 0.30, z: -191.0, rotY: 0.2, targetHeight: 0.85, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: -109.9, y: 0.30, z: -191.0, rotY: -0.3, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  placeStandingLantern(-118.4, 0.00, -184.4, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.75 });
  placeStandingLantern(-107.6, 0.00, -184.4, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.75 });
  registerLightAnchor(-113.0, 2.8, -188.5, 0xffaa48, 5.6, 24, 1.35);

  // 2) NE Ridge Trail Watchpost Shelter (90, -164, open west facing x = 80.2..83.8 trail, well north of (96,-148) boulders)
  addBoxVisual(85.5, 94.5, 0.00, 0.28, -168.5, -159.5, matStoneBlock, { tileSize: 2.2 });
  addBoxVisual(83.9, 85.5, 0.00, 0.15, -165.8, -162.2, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 83.9, maxX: 85.5, minZ: -165.8, maxZ: -162.2, yStart: 0.0, yEnd: 0.28, axis: 'x', dir: 1, thickness: 0.3 });
  for (const [px, pz] of [[86.4, -167.6], [93.6, -167.6], [86.4, -160.4], [93.6, -160.4]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: px, y: 0.28, z: pz, rotY: 0, targetHeight: 0.14, collide: false });
    addBoxVisual(px - 0.18, px + 0.18, 0.28, 3.45, pz - 0.18, pz + 0.18, matDarkWood, { tileSize: 1.5 });
  }
  addBoxVisual(86.2, 93.8, 3.22, 3.48, -167.8, -167.4, matDarkWood, { tileSize: 2.0, solid: false });
  addBoxVisual(86.2, 93.8, 3.22, 3.48, -160.6, -160.2, matDarkWood, { tileSize: 2.0, solid: false });
  addBoxVisual(86.2, 86.6, 3.22, 3.48, -167.8, -160.2, matDarkWood, { tileSize: 2.0, solid: false });
  addBoxVisual(93.4, 93.8, 3.22, 3.48, -167.8, -160.2, matDarkWood, { tileSize: 2.0, solid: false });
  addJapaneseKawaraRoof(90.0, 3.45, -164.0, 9.2, 9.2, { tiers: 1 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: 92.4, y: 0.28, z: -166.4, rotY: 0.4, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 92.4, y: 0.28, z: -161.6, rotY: -0.25, targetHeight: 0.85, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 84.9, y: 0.00, z: -169.0, rotY: Math.PI * 0.5, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 84.9, y: 0.00, z: -159.0, rotY: Math.PI * 0.5, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
  registerLightAnchor(89.5, 2.7, -164.0, 0xffaa48, 5.4, 22, 1.35);

  // Roadside guiding cedar-post lanterns along new inner ring trails
  for (const [lx, lz, armDir] of [
    [-92.6, -148.0, 1],
    [-176.6, -110.0, 1],
    [-176.6, -48.0, 1],
    [79.4, -144.0, 1],
    [79.4, -174.0, 1],
  ]) {
    placeStandingLantern(lx, 0.00, lz, { url: '/models/world/OutterLamp.glb', armDir, postH: 2.75 });
    registerLightAnchor(lx + armDir * 0.5, 2.4, lz, 0xffaa48, 4.4, 18, 1.35);
  }

  // C. NW, West-North & NE Dense Mountain Groves, Bamboo Thickets & Granite Crags (clear of all roads)
  const step24Trees = [
    // NW Corridor groves
    ['/models/palace/ancient_oak_tree.glb', -158.0, -196.0, 0.3, 11.2],
    ['/models/south/crimson_maple.glb', -134.0, -198.0, 1.1, 10.2],
    ['/models/south/gnarled_ancient_tree.glb', -102.0, -198.0, -0.6, 11.5],
    ['/models/south/maple_tree.glb', -66.0, -197.0, 2.0, 10.0],
    ['/models/palace/ancient_oak_tree.glb', -74.0, -164.0, 0.8, 11.8],
    ['/models/world/Tree_03_Art.glb', -104.0, -166.0, -1.2, 9.6],
    ['/models/south/crimson_maple.glb', -136.0, -164.0, 0.5, 10.4],
    ['/models/south/gnarled_ancient_tree.glb', -154.0, -168.0, 1.7, 11.0],
    ['/models/world/Tree_03_Art.glb', -68.0, -138.0, -0.4, 9.8],
    ['/models/palace/ancient_oak_tree.glb', -104.0, -136.0, 2.2, 10.8],
    // West-North Valley groves flanking x = -174 trail
    ['/models/palace/ancient_oak_tree.glb', -196.0, -164.0, 0.9, 11.5],
    ['/models/south/crimson_maple.glb', -188.0, -130.0, -0.7, 10.2],
    ['/models/south/gnarled_ancient_tree.glb', -198.0, -96.0, 1.4, 11.2],
    ['/models/south/maple_tree.glb', -188.0, -64.0, 0.2, 9.8],
    ['/models/world/Tree_03_Art.glb', -198.0, -34.0, -1.5, 9.4],
    ['/models/south/maple_tree.glb', -161.0, -124.0, 1.9, 10.0],
    ['/models/palace/ancient_oak_tree.glb', -154.0, -54.0, -0.3, 11.4],
    ['/models/south/crimson_maple.glb', -160.0, -22.0, 0.7, 9.6],
    // NE Ridge groves & outer slopes (inside outer unsealed perimeter)
    ['/models/palace/ancient_oak_tree.glb', 66.0, -197.0, 0.4, 11.4],
    ['/models/south/crimson_maple.glb', 102.0, -196.0, -1.1, 10.5],
    ['/models/south/gnarled_ancient_tree.glb', 136.0, -192.0, 1.6, 11.8],
    ['/models/south/maple_tree.glb', 172.0, -184.0, -0.5, 10.2],
    ['/models/world/Tree_03_Art.glb', 70.0, -166.0, 0.8, 9.8],
    ['/models/palace/ancient_oak_tree.glb', 112.0, -164.0, 2.3, 11.2],
    ['/models/south/crimson_maple.glb', 148.0, -158.0, -1.4, 10.4],
    ['/models/south/gnarled_ancient_tree.glb', 184.0, -148.0, 0.2, 11.6],
    ['/models/south/maple_tree.glb', 122.0, -134.0, 1.1, 10.0],
    ['/models/world/Tree_03_Art.glb', 162.0, -128.0, -0.9, 9.6],
  ];
  for (const [url, tx, tz, ry, th] of step24Trees) {
    placeGltfAsset(url, { x: tx, y: 0.00, z: tz, rotY: ry, targetHeight: th, collide: 'trunk' });
  }

  for (const [bx, bz, cnt, rad, bh] of [
    [-81.5, -192.0, 6, 0.90, 6.8],
    [-81.5, -142.0, 6, 0.95, 7.2],
    [-124.0, -172.0, 6, 0.90, 6.6],
    [-98.0, -124.0, 5, 0.85, 6.5],
    [-183.5, -148.0, 6, 0.90, 6.8],
    [-183.5, -80.0, 6, 0.90, 7.0],
    [-164.0, -110.0, 5, 0.85, 6.4],
    [-164.5, -36.0, 6, 0.90, 6.8],
    [73.0, -140.0, 6, 0.90, 6.8],
    [94.0, -172.0, 6, 0.90, 7.0],
    [132.0, -176.0, 5, 0.85, 6.5],
    [72.0, -190.0, 6, 0.90, 6.9],
  ]) {
    addBambooCluster(bx, bz, cnt, rad, bh);
  }

  for (const [cx, cz, ry, th] of [
    [-72.0, -204.0, 0.4, 7.5],
    [-124.0, -205.0, -0.5, 8.2],
    [-158.0, -184.0, 0.9, 7.0],
    [-72.0, -148.0, 1.1, 6.8],
    [-208.0, -142.0, 0.6, 8.4],
    [-206.0, -76.0, -0.4, 7.8],
    [-152.0, -104.0, 1.2, 6.8],
    [116.0, -202.0, 0.5, 8.2],
    [156.0, -196.0, -0.8, 7.6],
    [136.0, -146.0, 1.0, 7.2],
    [194.0, -168.0, -0.3, 8.0],
  ]) {
    placeFullCliffOutcrop(cx, cz, ry, th);
  }

  // -------------------------------------------------------
  // Building Step 26B: Softened Pond/Lagoon Shoreline Boulders & Carved Junction Signposts
  // -------------------------------------------------------
  // 1) Organic mossy boulder clusters breaking sharp corners of West Onsen, South Lagoon & North Jade Ravine
  for (const [rx, rz, rry, rth] of [
    [-102.2, -28.0, 0.3, 2.3],   // West Onsen NW corner
    [-77.8, -28.0, 1.7, 2.2],    // West Onsen NE corner
    [-102.2, -4.0, -0.8, 2.4],   // West Onsen SW corner
    [-77.8, -4.0, 2.4, 2.1],     // West Onsen SE corner
    [13.8, 72.2, 0.5, 2.5],      // South Lagoon N-shore west corner (clear of Fence01 & road)
    [55.2, 73.0, 1.9, 2.9],      // South Lagoon NE corner
    [13.6, 117.2, -0.6, 2.4],    // South Lagoon S-shore west corner (clear of promenade)
    [55.2, 113.2, 2.2, 2.8],     // South Lagoon SE corner
    [-54.2, -125.0, 0.8, 2.7],   // North Jade Ravine NW corner
    [-54.2, -93.0, -1.1, 2.6],   // North Jade Ravine SW corner
    [-18.0, -125.0, 1.4, 2.5],   // North Jade Ravine NE corner
  ]) {
    placeGltfAsset('/models/rocks/boulder_moss_07.glb', { x: rx, y: -0.18, z: rz, rotY: rry, targetHeight: rth, collide: 'trimesh' });
  }

  // 2) Carved Cedar Directional Crossroads Signposts (strictly clear outside road curbs)
  function addDirectionalSignpost(x, z, rotY = 0) {
    addBoxVisual(x - 0.14, x + 0.14, 0.0, 2.55, z - 0.14, z + 0.14, matDarkWood, { tileSize: 1.2, solid: true });
    addBoxVisual(x - 0.28, x + 0.28, 0.0, 0.26, z - 0.28, z + 0.28, matStoneBlock, { tileSize: 1.2, solid: true });
    const g = new THREE.Group();
    g.position.set(x, 2.05, z);
    g.rotation.y = rotY;
    const arm1 = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.24, 0.08), matCrimsonWood);
    arm1.position.set(0.32, 0.22, 0);
    const arm2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 1.12), matDarkWood);
    arm2.position.set(0, -0.14, -0.28);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.46), matPalaceRoofTile);
    cap.position.set(0, 0.54, 0);
    g.add(arm1, arm2, cap);
    getTargetChunk(x, z).group.add(g);
  }
  addDirectionalSignpost(-170.5, 8.6, 0.15);   // West Farmstead & NW Trail Junction
  addDirectionalSignpost(-86.5, -178.4, -0.2); // NW Ring & Citadel Junction
  addDirectionalSignpost(78.6, -178.4, 0.2);   // NE Ridge & Citadel Junction

  // -------------------------------------------------------
  // Building Step 27: Sealed Kingdom Outer Borders — Mountain Ridges, Coastal Cliffs, Forest Belts & South Harbour Breakwater Seawall
  // -------------------------------------------------------
  // A. Continuous Northern Mountain Ridge Crags & Foothills (clear around North Sea-Mouth X = -62..-44)
  for (let i = 0, nx = -228.0; nx <= 306.0; nx += 16.5, i++) {
    if (nx > -64.0 && nx < -42.0) continue;
    const zOff = (i % 2 === 0) ? -216.5 : -214.8;
    const th = (i % 2 === 0) ? 9.4 : 6.8;
    const ry = ((i * 1.37) % 3.14) - 1.5;
    placeFullCliffOutcrop(nx, zOff, ry, th);
  }

  // B. Continuous Western & Eastern Mountain Frontier Cliff Chains (clear around West River Mouth Z = 26..42)
  for (let i = 0, cz = -196.0; cz <= 186.0; cz += 17.5, i++) {
    if (!(cz > 26.0 && cz < 42.0)) {
      const wx = (i % 2 === 0) ? -235.0 : -232.5;
      const wth = (i % 2 === 0) ? 9.2 : 6.6;
      placeFullCliffOutcrop(wx, cz, ((i * 1.19) % 3.1) - 1.4, wth);
    }
    const ex = (i % 2 === 0) ? 317.0 : 314.5;
    const eth = (i % 2 === 0) ? 9.3 : 6.7;
    placeFullCliffOutcrop(ex, cz, ((i * 1.73) % 3.1) - 1.5, eth);
  }

  // C. SW & SE Coastal Sea-Cliff Promontories flanking Grand South Harbour + Forest Curtain
  for (const [cx, cz, ry, th] of [
    [-220.0, 195.0, 0.7, 9.0], [-203.0, 195.5, 0.3, 6.8], [-186.0, 195.0, -0.8, 8.9], [-169.0, 195.5, 1.1, 6.6],
    [-152.0, 195.0, -0.5, 8.8], [-135.0, 195.5, 1.4, 6.5], [-118.0, 195.0, -0.3, 9.0], [-102.0, 195.5, 0.9, 6.8], [-86.5, 195.0, -0.6, 8.2],
    [181.5, 195.0, 0.4, 8.2],  [196.0, 195.5, -0.9, 6.8], [213.0, 195.0, 1.1, 8.9],  [230.0, 195.5, -0.4, 6.5],
    [247.0, 195.0, 1.2, 8.8],  [264.0, 195.5, -1.1, 6.6], [281.0, 195.0, 0.5, 9.0],  [298.0, 195.5, -0.7, 7.2],
  ]) {
    placeFullCliffOutcrop(cx, cz, ry, th);
  }

  const borderSpecies = [
    '/models/palace/ancient_oak_tree.glb',
    '/models/south/crimson_maple.glb',
    '/models/south/maple_tree.glb',
    '/models/south/gnarled_ancient_tree.glb',
    '/models/world/Tree_03_Art.glb',
  ];
  for (let i = 0, tx = -212.0; tx <= 292.0; tx += 36.0, i++) {
    if (tx > -38 && tx < 38) continue; // Keep North Citadel gate rear cleanly ventilated
    placeGltfAsset(borderSpecies[i % borderSpecies.length], { x: tx, y: 0.00, z: -209.5, rotY: i * 0.9, targetHeight: 10.2 + (i % 3) * 0.8, collide: 'trunk' });
  }
  for (let i = 0, tz = -176.0; tz <= 172.0; tz += 38.0, i++) {
    placeGltfAsset(borderSpecies[(i + 1) % borderSpecies.length], { x: -225.5, y: 0.00, z: tz, rotY: i * 1.1, targetHeight: 10.2 + (i % 3) * 0.7, collide: 'trunk' });
    placeGltfAsset(borderSpecies[(i + 2) % borderSpecies.length], { x: 308.5, y: 0.00, z: tz + 8.0, rotY: i * 0.7, targetHeight: 10.0 + (i % 3) * 0.8, collide: 'trunk' });
  }
  for (const [url, tx, tz, ry, th] of [
    ['/models/south/crimson_maple.glb', -194.0, 187.5, 0.3, 10.2],
    ['/models/palace/ancient_oak_tree.glb', -160.0, 188.0, 1.1, 10.8],
    ['/models/south/gnarled_ancient_tree.glb', -124.0, 187.5, -0.9, 11.0],
    ['/models/south/maple_tree.glb', -94.0, 188.0, 0.5, 9.8],
    ['/models/south/maple_tree.glb', 194.0, 187.5, 1.5, 10.2],
    ['/models/palace/ancient_oak_tree.glb', 230.0, 188.0, -0.7, 11.2],
    ['/models/south/gnarled_ancient_tree.glb', 266.0, 187.5, -0.4, 11.4],
  ]) {
    placeGltfAsset(url, { x: tx, y: 0.00, z: tz, rotY: ry, targetHeight: th, collide: 'trunk' });
  }

  // D. Southern Imperial Harbour Stone Breakwater Sea-Wall with Twin Open Ocean Mouths (X=10..28 & X=116..136)
  for (const [sx0, sx1] of [
    [-74.0, -34.0], [-34.0, 10.0], [28.0, 44.0],
    [56.0, 96.0], [96.0, 116.0], [136.0, 172.0],
  ]) {
    addBoxVisual(sx0, sx1, -2.00, 1.05, 196.0, 200.4, matStoneBlock, { tileSize: 2.8, solid: true });
    addBoxVisual(sx0, sx1, 1.05, 1.65, 199.4, 200.4, matStoneBlock, { tileSize: 2.2, solid: true });
  }
  addBoxVisual(-76.5, -74.0, 0.0, 0.55, 196.0, 199.4, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: -76.5, maxX: -74.0, minZ: 196.0, maxZ: 199.4, yStart: 0.0, yEnd: 1.05, axis: 'x', dir: 1, thickness: 0.35 });
  addBoxVisual(172.0, 174.5, 0.0, 0.55, 196.0, 199.4, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 172.0, maxX: 174.5, minZ: 196.0, maxZ: 199.4, yStart: 0.0, yEnd: 1.05, axis: 'x', dir: -1, thickness: 0.35 });
  // Twin Harbour Ocean Channel Beacon Piers framing West Mouth (10..28) & East Mouth (116..136)
  for (const gx of [9.0, 29.0, 115.0, 137.0]) {
    addBoxVisual(gx - 1.1, gx + 1.1, -2.00, 2.85, 195.8, 200.8, matStoneBlock, { tileSize: 2.0, solid: true });
    placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: gx, y: 2.85, z: 198.3, rotY: Math.PI, targetHeight: 2.1, collide: 'box', colliderScale: 0.85 });
    registerLightAnchor(gx, 4.4, 198.3, 0xffaa48, 5.2, 24, 1.35);
  }
  // Crenellated stone merlon posts & harbour breakwater lanterns along the sea-wall walk
  for (let mx = -70.0; mx <= 166.0; mx += 12.0) {
    if ((mx >= 7.0 && mx <= 31.0) || (mx >= 43.0 && mx <= 57.0) || (mx >= 113.0 && mx <= 139.0)) continue;
    addBoxVisual(mx - 0.55, mx + 0.55, 1.05, 2.05, 199.2, 200.5, matStoneBlock, { tileSize: 1.4, solid: true });
  }
  for (const [lx, lz] of [[-70.0, 196.8], [-22.0, 196.8], [74.0, 196.8], [166.0, 196.8]]) {
    placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: lx, y: 1.05, z: lz, rotY: Math.PI, targetHeight: 2.2, collide: 'box', colliderScale: 0.85 });
    registerLightAnchor(lx, 2.8, lz, 0xffaa48, 4.6, 20, 1.35);
  }

  // Central Maritime Daiba Watch-Battery Bastion (X = 44..56, Z = 194..201, y = 1.65m) + Open Watch Pavilion & Beacon #36
  addBoxVisual(44.0, 56.0, -2.00, 1.65, 194.0, 201.0, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(42.5, 44.0, 1.05, 1.35, 196.5, 199.5, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 42.5, maxX: 44.0, minZ: 196.5, maxZ: 199.5, yStart: 1.05, yEnd: 1.65, axis: 'x', dir: 1, thickness: 0.32 });
  addBoxVisual(56.0, 57.5, 1.05, 1.35, 196.5, 199.5, matStoneBlock, { tileSize: 1.8, solid: false });
  colliders.push({ type: 'ramp', minX: 56.0, maxX: 57.5, minZ: 196.5, maxZ: 199.5, yStart: 1.05, yEnd: 1.65, axis: 'x', dir: -1, thickness: 0.32 });
  for (const [bx, bz] of [[45.4, 195.0], [54.6, 195.0], [45.4, 200.0], [54.6, 200.0]]) {
    placeGltfAsset('/models/world/ColumnBase.glb', { x: bx, y: 1.65, z: bz, targetHeight: 0.14, collide: false });
    addBoxVisual(bx - 0.20, bx + 0.20, 1.65, 5.15, bz - 0.20, bz + 0.20, matCrimsonWood, { tileSize: 1.4, solid: true });
  }
  addBoxVisual(45.0, 55.0, 5.05, 5.30, 194.6, 200.4, matDarkWood, { tileSize: 2.0, solid: true });
  addJapaneseKawaraRoof(50.0, 5.30, 197.5, 11.6, 7.6, { tiers: 1, matRoof: matCopperPatinaRoof });
  placeGltfAsset('/models/cannon_01/cannon_01_1k.gltf', { x: 47.0, y: 1.65, z: 195.2, rotY: Math.PI, targetHeight: 1.02, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wooden_crate_01/wooden_crate_01.gltf', { x: 53.2, y: 1.65, z: 198.8, rotY: 0.2, targetHeight: 0.85, collide: 'box', colliderScale: 0.9 });
  placeGltfAsset('/models/wine_barrel_01/wine_barrel_01_1k.gltf', { x: 52.0, y: 1.65, z: 199.0, rotY: -0.35, targetHeight: 0.92, collide: 'box', colliderScale: 0.88 });
  registerLightAnchor(50.0, 4.4, 197.5, 0xffaa48, 5.8, 24, 1.35);

  // -------------------------------------------------------
  // Building Step 28: 360° Coastal Cliff Bluffs, Tidal Rocks, Offshore Archipelago, Ships & 2-Person Boats
  // -------------------------------------------------------
  // A. Solid 360-degree Enclosed PBR Coastal Rock Bluffs & Tidal Sand Rocks framing all 4 coastlines (ZERO hollow 1-sided cliff walls!)
  function placeCoastalRockBluff(x, z, axis = 'z', span = 18.0, baseH = 6.2) {
    const offsets = [-span * 0.36, 0, span * 0.36];
    for (let i = 0; i < offsets.length; i++) {
      const o = offsets[i];
      const rx = axis === 'x' ? x + o : x + (i % 2 === 0 ? -1.4 : 1.4);
      const rz = axis === 'z' ? z + o : z + (i % 2 === 0 ? -1.4 : 1.4);
      placeFullCliffOutcrop(rx, rz, (i - 1) * 0.95 + x * 0.03, baseH + (i === 1 ? 1.1 : -0.4));
    }
  }
  for (const [bx, bz, axis, span, bh] of [
    [-254.0, -140.0, 'z', 18.0, 6.4], [-254.0, -24.0, 'z', 16.0, 6.0], [-254.0, 62.0, 'z', 16.0, 6.0], [-254.0, 118.0, 'z', 18.0, 6.4],
    [336.0, -125.0, 'z', 18.0, 6.4], [336.0, -52.0, 'z', 16.0, 6.0], [334.0, -4.0, 'z', 16.0, 6.0], [336.0, 130.0, 'z', 18.0, 6.2],
    [-145.0, -234.0, 'x', 18.0, 6.4], [65.0, -234.0, 'x', 18.0, 6.4], [142.0, -234.0, 'x', 16.0, 6.0], [215.0, -234.0, 'x', 18.0, 6.4],
    [-168.0, 214.0, 'x', 18.0, 6.4], [-102.0, 212.0, 'x', 14.0, 5.8], [248.0, 214.0, 'x', 18.0, 6.4],
  ]) {
    placeCoastalRockBluff(bx, bz, axis, span, bh);
  }
  // Organic rocky coastal headlands along sandy beaches breaking up straight shorelines
  for (const [hx, hz, hry, hth] of [
    [-254.0, 92.0, 0.4, 6.2], [-254.0, 178.0, -0.8, 6.4], [-255.0, -96.0, 1.1, 6.4],
    [336.0, 78.0, -0.7, 6.4], [336.0, 186.0, 0.9, 6.4], [336.0, -168.0, -0.4, 6.2],
    [-12.0, -234.0, 1.2, 6.0], [186.0, -234.0, -0.6, 6.4],
    [-228.0, 212.0, 0.5, 6.2], [-142.0, 212.0, -0.4, 5.8], [202.0, 212.0, 0.6, 6.0], [298.0, 212.0, -0.8, 6.4],
  ]) {
    placeFullCliffOutcrop(hx, hz, hry, hth);
  }
  // Scattered closed PBR beach boulders firmly grounded in the sloping coastal sand (zero floating shadows!)
  for (const [rx, rz, ry, h] of [
    [-256.0, -82.0, 0.4, 2.2], [-256.0, -18.0, 1.2, 2.1], [-256.0, 162.0, -0.6, 2.3],
    [338.0, -82.0, 0.9, 2.2], [338.0, 52.0, -1.1, 2.4], [336.0, 168.0, 0.2, 2.1],
    [-198.0, -237.0, 0.6, 2.3], [16.0, -236.0, -0.4, 2.2], [270.0, -236.0, 1.5, 2.3],
    [-138.0, 214.0, 0.3, 2.2], [-94.0, 213.0, -0.9, 2.1], [192.0, 214.0, 0.8, 2.3], [292.0, 214.0, -0.5, 2.2],
  ]) {
    placeGltfAsset('/models/rocks/boulder_granite_04.glb', { x: rx, y: getCoastGroundSink(rx, rz, -0.25), z: rz, rotY: ry, targetHeight: h, collide: 'trimesh' });
  }
  // Solid Walkable Dark-Wood Coastal Fishing Jetties & Lanterns (SW/SE/W/E beaches — zero sunken pier sticks!)
  for (const [jx, jz, axis, dir] of [[-122.0, 204.0, 'z', 1], [218.0, 204.0, 'z', 1], [-244.0, -56.0, 'x', -1], [326.0, 22.0, 'x', 1]]) {
    if (axis === 'z') {
      addBoxVisual(jx - 2.0, jx + 2.0, 0.34, 0.50, jz, jz + 15.0 * dir, matDarkWood, { tileSize: 1.8, solid: true });
      addBoxVisual(jx - 1.6, jx + 1.6, 0.04, 0.36, jz - 1.4 * dir, jz + 0.4 * dir, matStoneBlock, { tileSize: 1.6, solid: true });
      for (const px of [jx - 1.75, jx + 1.75]) {
        for (const pz of [jz + 2.0 * dir, jz + 8.0 * dir, jz + 14.4 * dir]) {
          addBoxVisual(px - 0.16, px + 0.16, -1.80, 0.95, pz - 0.16, pz + 0.16, matDarkWood, { tileSize: 1.2, solid: true });
        }
      }
      placeStandingLantern(jx - 1.6, 0.50, jz + 14.0 * dir, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.5 });
      placeGltfAsset('/models/world/Barrel.glb', { x: jx + 1.1, y: 0.36, z: jz - 0.6 * dir, scale: 0.9, collide: 'box', colliderScale: 0.9 });
    } else {
      const x0 = Math.min(jx, jx + 15.0 * dir);
      const x1 = Math.max(jx, jx + 15.0 * dir);
      addBoxVisual(x0, x1, 0.34, 0.50, jz - 2.0, jz + 2.0, matDarkWood, { tileSize: 1.8, solid: true });
      addBoxVisual(Math.min(jx - 1.4 * dir, jx + 0.4 * dir), Math.max(jx - 1.4 * dir, jx + 0.4 * dir), 0.04, 0.36, jz - 1.6, jz + 1.6, matStoneBlock, { tileSize: 1.6, solid: true });
      for (const pz of [jz - 1.75, jz + 1.75]) {
        for (const px of [jx + 2.0 * dir, jx + 8.0 * dir, jx + 14.4 * dir]) {
          addBoxVisual(px - 0.16, px + 0.16, -1.80, 0.95, pz - 0.16, pz + 0.16, matDarkWood, { tileSize: 1.2, solid: true });
        }
      }
      placeStandingLantern(jx + 14.0 * dir, 0.50, jz - 1.6, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.5 });
      placeGltfAsset('/models/world/Barrel.glb', { x: jx - 0.6 * dir, y: 0.36, z: jz + 1.1, scale: 0.9, collide: 'box', colliderScale: 0.9 });
    }
  }
  spawnBird({ mode: 'fly', cx: -248.0, cy: 13.0, cz: 34.0, radiusX: 18.0, radiusZ: 14.0, speed: 0.45, phase: 0.9, targetHeight: 0.46 });
  spawnBird({ mode: 'fly', cx: 332.0, cy: 14.0, cz: 18.0, radiusX: 18.0, radiusZ: 15.0, speed: 0.42, phase: 2.4, targetHeight: 0.46 });

  // B. Offshore Archipelago Sea-Stack Islets & South Open-Ocean Torii Reef Shrine Island
  for (const [ix, iz, ry, th, addTree] of [
    [-345.0, -165.0, 0.5, 14.0, true], [-355.0, 95.0, 1.4, 12.5, true],
    [435.0, -145.0, -0.7, 13.5, true], [445.0, 115.0, 0.9, 14.5, true],
    [-175.0, -335.0, 1.1, 13.0, true], [145.0, -340.0, -0.5, 14.0, true],
    [-165.0, 315.0, 0.8, 12.5, true], [235.0, 325.0, -1.0, 13.5, true],
  ]) {
    placeFullCliffOutcrop(ix, iz, ry, th);
    if (addTree) placeGltfAsset('/models/south/gnarled_ancient_tree.glb', { x: ix + 2.5, y: 1.8, z: iz - 1.5, rotY: ry, targetHeight: 8.5, collide: 'none' });
  }
  // Walkable South Sea-Gate Torii Reef Island (X = 68, Z = 285 -> sculpted rocky islet & solid landing pier for 2-person boats!)
  addBoxVisual(61.0, 75.0, -2.0, 0.45, 279.0, 291.0, matStoneBlock, { tileSize: 2.6, solid: true });
  addBoxVisual(63.5, 72.5, 0.45, 0.68, 281.5, 288.5, matStoneBlock, { tileSize: 2.2, solid: true });
  for (const [rx, rz, rry, rth] of [
    [59.2, 278.5, 0.4, 5.8], [76.8, 278.5, -0.5, 5.6],
    [58.8, 285.0, 0.9, 6.4], [77.2, 285.0, -0.8, 6.2],
    [59.5, 291.5, 1.4, 6.0], [76.5, 291.5, -1.2, 6.0],
    [68.0, 293.0, 0.2, 7.0], [63.2, 292.2, -0.6, 5.6], [72.8, 292.2, 0.7, 5.6],
  ]) {
    placeFullCliffOutcrop(rx, rz, rry, rth);
  }
  placeGltfAsset('/models/rocks/boulder_granite_05.glb', { x: 64.5, y: 0.32, z: 280.2, rotY: 0.5, targetHeight: 1.45, collide: 'trimesh' });
  placeGltfAsset('/models/rocks/boulder_granite_03.glb', { x: 71.5, y: 0.32, z: 280.2, rotY: -0.7, targetHeight: 1.4, collide: 'trimesh' });
  placeGltfAsset('/models/south/gnarled_ancient_tree.glb', { x: 74.2, y: 0.45, z: 288.0, rotY: -0.4, targetHeight: 7.4, collide: 'trunk' });
  placeGltfAsset('/models/south/torii_gate.glb', { x: 68.0, y: 0.68, z: 285.0, rotY: 0, targetHeight: 5.4, collide: 'trimesh' });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 64.0, y: 0.68, z: 282.0, rotY: 0, targetHeight: 2.3, collide: 'box', colliderScale: 0.85 });
  placeGltfAsset('/models/south/stone_toro_lantern.glb', { x: 72.0, y: 0.68, z: 282.0, rotY: 0, targetHeight: 2.3, collide: 'box', colliderScale: 0.85 });
  // Walkable Dark-Wood Reef Landing Jetty (66..70, z = 272..279.2) + Cedar Mooring Pilings + Entry Step
  addBoxVisual(66.0, 70.0, 0.34, 0.50, 272.0, 279.2, matDarkWood, { tileSize: 1.8, solid: true });
  addBoxVisual(66.4, 69.6, 0.08, 0.68, 279.2, 281.5, matStoneBlock, { tileSize: 1.6, solid: true });
  for (const px of [66.25, 69.75]) {
    for (const pz of [272.3, 275.6, 278.8]) {
      addBoxVisual(px - 0.18, px + 0.18, -2.20, 0.95, pz - 0.18, pz + 0.18, matDarkWood, { tileSize: 1.2, solid: true });
    }
  }
  placeStandingLantern(66.4, 0.50, 273.0, { url: '/models/world/OutterLamp.glb', armDir: 1, postH: 2.5 });
  placeStandingLantern(69.6, 0.50, 273.0, { url: '/models/world/OutterLamp.glb', armDir: -1, postH: 2.5 });
  registerLightAnchor(68.0, 3.6, 283.0, 0xffaa48, 6.2, 28, 1.35);

  // C. Offshore Sailing Fleet (East Asian Junks, Royal Dragon Barges, 2K Ship Pinnace & 2K Dutch Galleons + Seabirds!)
  placeSamuraiShip(-28.0, 268.0, 0.35, { url: '/models/boats/chinese_junk.glb', targetHeight: 13.5, scale: 1.4, buoyant: false });
  placeSamuraiShip(162.0, 272.0, -0.45, { scale: 1.45, buoyant: false });
  placeGltfAsset('/models/ph_dutch_ship_large_01/dutch_ship_large_01_2k.gltf', { x: 18.0, y: -0.25, z: 335.0, rotY: 0.55, scale: 0.85, collide: 'none' });
  placeGltfAsset('/models/ph_ship_pinnace/ship_pinnace_2k.gltf', { x: 405.0, y: -0.20, z: 12.0, rotY: -0.35, scale: 0.88, collide: 'none' });
  placeGltfAsset('/models/ph_dutch_ship_medium/dutch_ship_medium_2k.gltf', { x: -325.0, y: -0.15, z: 48.0, rotY: 0.85, scale: 1.08, collide: 'none' });
  spawnBird({ mode: 'fly', cx: 20.0, cy: 14.0, cz: 230.0, radiusX: 24.0, radiusZ: 16.0, speed: 0.42, phase: 0.4, targetHeight: 0.48 });
  spawnBird({ mode: 'fly', cx: 124.0, cy: 15.0, cz: 235.0, radiusX: 22.0, radiusZ: 16.0, speed: 0.46, phase: 2.1, targetHeight: 0.48 });

  // D. Drivable 2-Person High-Detail Boats (`boats` array — boardable with [E] & navigable to the Ocean!)
  const boats = [];
  const boatModelCache = new Map();
  function loadNormalizedBoatHull(url, sx, sy, sz, rotY = 0, keelBaseY = -0.14) {
    let p = boatModelCache.get(url);
    if (!p) {
      p = new Promise((resolve) => {
        loader.load(
          url,
          (gltf) => {
            try {
              sanitizeGltfOnce(gltf, url);
              resolve(gltf.scene);
            } catch {
              resolve(null);
            }
          },
          undefined,
          () => resolve(null)
        );
      });
      boatModelCache.set(url, p);
    }
    return p.then((proto) => {
      if (!proto) return null;
      const clone = proto.clone(true);
      const wrap = new THREE.Group();
      const inner = new THREE.Group();
      inner.add(clone);
      inner.scale.set(sx, sy, sz);
      inner.rotation.y = rotY;
      inner.updateMatrixWorld(true);
      const box = computeExactVertexBox3(inner);
      const cxM = (box.min.x + box.max.x) * 0.5;
      const czM = (box.min.z + box.max.z) * 0.5;
      inner.position.set(-cxM, keelBaseY - box.min.y, -czM);
      let castAssigned = false;
      inner.traverse((ch) => {
        if (ch.isMesh) {
          ch.castShadow = !castAssigned;
          castAssigned = true;
          ch.receiveShadow = true;
        }
      });
      wrap.add(inner);
      return wrap;
    });
  }

  const BOAT_PROFILES = {
    rowboat: {
      url: '/models/boats/wooden_rowboat.glb',
      scale: [1.40, 1.04, 2.10],
      rotY: 0,
      keelBaseY: -0.14,
      seatLocalZ: -0.76,
      seatLocalY: 0.34,
      compLocalZ: 0.58,
      compLocalY: 0.34,
      oarX: 0.74,
      oarY: 0.44,
      oarZ: -0.06,
      lanternZ: 1.76,
      lanternY: 0.52,
      halfW: 0.82,
      halfL: 1.98,
    },
    skiff: {
      url: '/models/boats/river_skiff_boat.glb',
      scale: [0.22, 0.19, 0.125],
      rotY: 0,
      keelBaseY: -0.15,
      seatLocalZ: -1.36,
      seatLocalY: 0.24,
      compLocalZ: 1.32,
      compLocalY: 0.24,
      oarX: 0.72,
      oarY: 0.36,
      oarZ: -0.62,
      lanternZ: 2.15,
      lanternY: 0.44,
      halfW: 0.78,
      halfL: 2.35,
    },
    dragon: {
      url: '/models/boats/samurai_dragon_boat.glb',
      scale: [0.29, 0.26, 0.23],
      rotY: 0,
      keelBaseY: -0.15,
      seatLocalZ: -1.42,
      seatLocalY: 0.34,
      compLocalZ: 1.12,
      compLocalY: 0.34,
      oarX: 0.82,
      oarY: 0.44,
      oarZ: -0.52,
      lanternZ: 0,
      lanternY: 0,
      halfW: 0.88,
      halfL: 2.55,
    },
  };

  function createTwoPersonSamuraiBoat(cx, cz, yaw = 0, label = 'Samurai 2-Person Boat', withCompanion = false, style = 'rowboat') {
    const prof = BOAT_PROFILES[style] || BOAT_PROFILES.rowboat;
    const g = new THREE.Group();
    g.name = `two-person-boat-${boats.length + 1}`;

    // Twin Animated Wooden Oars mounted on port & starboard oarlocks
    const makeOar = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * prof.oarX, prof.oarY, prof.oarZ);
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 8), matBronzeGold);
      pivot.add(pin);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 1.85, 8), matBoatWood);
      shaft.rotation.z = side * 1.15;
      shaft.position.set(side * 0.62, -0.24, 0);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.52, 0.03), matCrimsonWood);
      blade.rotation.z = side * 1.15;
      blade.position.set(side * 1.28, -0.52, 0);
      pivot.add(shaft, blade);
      return pivot;
    };
    const oarL = makeOar(-1);
    const oarR = makeOar(1);
    g.add(oarL, oarR);

    if (prof.lanternZ > 0) {
      const lanternPost = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.48, 8), matDarkWood);
      lanternPost.position.set(0, prof.lanternY, prof.lanternZ);
      const lanternGlow = new THREE.Mesh(new THREE.SphereGeometry(0.10, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffb84d }));
      lanternGlow.position.set(0, prof.lanternY + 0.26, prof.lanternZ);
      boatLanternMats.push(lanternGlow.material);
      g.add(lanternPost, lanternGlow);
    }

    if (withCompanion) {
      const comp = new THREE.Group();
      comp.position.set(0, prof.compLocalY, prof.compLocalZ);
      comp.rotation.y = Math.PI;
      const robe = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.58, 10), matCrimsonWood);
      robe.position.y = 0.28;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 10), new THREE.MeshStandardMaterial({ color: 0xdab898, roughness: 0.7 }));
      head.position.y = 0.66;
      const kasaHat = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.16, 14), matTatami);
      kasaHat.position.y = 0.78;
      comp.add(robe, head, kasaHat);
      g.add(comp);
    }

    // Async mount high-detail 3D PBR Boat Hull GLB cleanly into boat group
    loadNormalizedBoatHull(prof.url, prof.scale[0], prof.scale[1], prof.scale[2], prof.rotY, prof.keelBaseY).then((hullObj) => {
      if (hullObj) g.add(hullObj);
    });

    mapGroup.add(g);
    const body = floatingBodies.registerBody({
      mesh: g,
      baseY: 0.04,
      x: cx,
      z: cz,
      yaw,
      halfW: prof.halfW,
      halfL: prof.halfL,
      probeRadius: 0.24,
      buoyancyStrength: 34.0,
      linearDamp: 0.90,
      angularDamp: 0.92,
    });
    const rec = {
      id: boats.length + 1,
      label,
      group: g,
      body,
      oarL,
      oarR,
      seatLocalZ: prof.seatLocalZ,
      seatLocalY: prof.seatLocalY,
      rowPhase: 0,
      vx: 0,
      vz: 0,
      occupied: false,
      halfW: prof.halfW,
      halfL: prof.halfL,
      homeX: cx,
      homeZ: cz,
      homeYaw: yaw,
    };
    boats.push(rec);
    return rec;
  }

  // Moor 10 Drivable 2-Person High-Detail Boats across connected Lakes, Canals & Harbors (ready to sail out to Sea!)
  createTwoPersonSamuraiBoat(18.6, 4.0, Math.PI * 0.5, 'Lotus Lake 2-Person Rowboat', true, 'rowboat');
  createTwoPersonSamuraiBoat(41.2, 16.5, Math.PI, 'East River Pier 2-Person Skiff', false, 'skiff');
  createTwoPersonSamuraiBoat(71.5, 22.5, Math.PI * 0.32, 'East Harbor Wharf 2-Person Rowboat', false, 'rowboat');
  createTwoPersonSamuraiBoat(135.5, -7.0, -Math.PI * 0.5, 'Palace Koi Canal 2-Person Rowboat', false, 'rowboat');
  createTwoPersonSamuraiBoat(24.0, 95.0, Math.PI, 'Southern Jade Lake 2-Person Skiff', true, 'skiff');
  createTwoPersonSamuraiBoat(46.0, 96.0, Math.PI * 0.85, 'Jade Market Quay 2-Person Rowboat', false, 'rowboat');
  createTwoPersonSamuraiBoat(158.0, 84.0, Math.PI, 'SE Naval Cove 2-Person Rowboat', false, 'rowboat');
  createTwoPersonSamuraiBoat(64.0, 163.5, Math.PI * 0.12, 'Grand Harbour 2-Person Dragon Ferry', true, 'dragon');
  createTwoPersonSamuraiBoat(-21.5, 166.5, -Math.PI * 0.18, 'West Lighthouse 2-Person Rowboat', false, 'rowboat');
  createTwoPersonSamuraiBoat(-93.5, -11.0, Math.PI, 'West Onsen Lake 2-Person Rowboat', false, 'rowboat');
  // Scenic moored riverboat props along canals/piers
  placeGltfAsset('/models/boats/weathered_sampan.glb', { x: 44.5, y: -0.14, z: 19.5, rotY: 0.25, targetHeight: 1.35, collide: 'none' });
  placeGltfAsset('/models/boats/wooden_sampan.glb', { x: -84.0, y: -0.12, z: -18.5, rotY: -0.6, targetHeight: 1.35, collide: 'none' });

  // -------------------------------------------------------
  // 11. 36 SHRINE VALLEY BEACONS & 29 PRACTICE TARGETS
  // -------------------------------------------------------
  const beaconSpecs = [
    { id: 1, x: 0.0, y: 1.82, z: -18.5, label: 'Shogun Dragon Altar' },
    { id: 2, x: -21.0, y: 4.05, z: -13.6, label: 'Dojo Wall-Run Loft' },
    { id: 3, x: 21.0, y: 2.05, z: 6.5, label: 'Crimson Lotus Bridge' },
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
    { id: 25, x: 74.5, y: 0.14, z: -106.5, label: 'North-East Ridge Watchpost' },
    { id: 26, x: 0.0, y: 1.65, z: -191.5, label: 'Citadel Tenshukaku Bastion' },
    { id: 27, x: -191.0, y: 0.06, z: 5.2, label: 'West Valley Farmstead Terrace' },
    { id: 28, x: -207.5, y: 0.95, z: 92.0, label: 'West Cliff Forest Shrine' },
    { id: 29, x: 285.0, y: 0.46, z: 3.8, label: 'South Daimyo Yashiki Veranda' },
    { id: 30, x: 285.0, y: 0.56, z: -49.5, label: 'North Daimyo Garden Villa' },
    { id: 31, x: 285.0, y: 1.05, z: 39.0, label: 'East Yagura Watch-Pagoda' },
    { id: 32, x: 76.0, y: 0.48, z: 151.5, label: 'Grand South Port Harbor Quay' },
    { id: 33, x: 129.0, y: 0.48, z: 170.5, label: 'East Harbor Merchant Jetty' },
    { id: 34, x: -28.0, y: 0.48, z: 174.2, label: 'West Harbor Lighthouse Pier' },
    { id: 35, x: -113.0, y: 0.30, z: -186.2, label: 'NW Mountain Ring Watchpost' },
    { id: 36, x: 50.0, y: 1.65, z: 197.5, label: 'South Harbour Daiba Sea-Bastion' },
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
    pole.castShadow = false;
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
    { x: 19.6, y: 0.42, z: -11.8 },
    { x: -20.8, y: 1.9, z: 20.4 },
    { x: -12.2, y: 1.17, z: 46.0 },
    { x: 0.0, y: 0.22, z: 66.2 },
    { x: 45.6, y: 0.44, z: 17.6 },
    { x: 56.2, y: 5.2, z: -9.5 },
    { x: -52.5, y: 0.46, z: 13.0 },
    { x: -53.8, y: 1.82, z: -19.5 },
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
    { x: 226.8, y: 1.8, z: 92.0 },
    { x: -130.0, y: 0.0, z: 64.0 },
    { x: -118.5, y: 0.0, z: -99.5 },
    { x: 70.5, y: 0.14, z: -94.0 },
    { x: -29.5, y: 0.055, z: -188.0 },
  ];
  const standGeom = new THREE.CylinderGeometry(0.12, 0.18, 0.85, 10);
  const coreGeom = new THREE.OctahedronGeometry(0.42, 0);

  for (const spec of targetSpecs) {
    const group = new THREE.Group();
    group.position.set(spec.x, spec.y, spec.z);

    const stand = new THREE.Mesh(standGeom, matStoneBlock);
    stand.position.y = 0.425;
    stand.castShadow = false;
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
    core.castShadow = false;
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
    { minX: 15.0, maxX: 34.8, minZ: 1.8, maxZ: 12.8, surfaceY: 0.04, currentX: 0, currentZ: 0 },
    { minX: 45.2, maxX: 48.0, minZ: -12.0, maxZ: -6.4, surfaceY: 0.18, currentX: -2.4, currentZ: 0.6 },
    { minX: 34.8, maxX: 47.4, minZ: -17.0, maxZ: 26.0, surfaceY: 0.04, currentX: 0, currentZ: 1.05 },
    { minX: 38.5, maxX: 47.5, minZ: 26.0, maxZ: 74.0, surfaceY: 0.04, currentX: 0, currentZ: 0.65 },
    { minX: 47.4, maxX: 67.5, minZ: 4.8, maxZ: 11.2, surfaceY: 0.04, currentX: 0.45, currentZ: 0 },
    { minX: 67.5, maxX: 126.0, minZ: -16.0, maxZ: 62.0, surfaceY: 0.04, currentX: 0.35, currentZ: 0.45 },
    { minX: 106.0, maxX: 126.0, minZ: -74.0, maxZ: -16.0, surfaceY: 0.04, currentX: 0.25, currentZ: 0.35 },
    { minX: 126.0, maxX: 140.0, minZ: -9.8, maxZ: -4.2, surfaceY: 0.04, currentX: -0.20, currentZ: 0 },
    { minX: 140.0, maxX: 152.0, minZ: -12.0, maxZ: -2.0, surfaceY: 0.04, currentX: 0, currentZ: 0 },
    { minX: 104.0, maxX: 126.0, minZ: 62.0, maxZ: 66.0, surfaceY: 0.04, currentX: 0, currentZ: 0.35 },
    { minX: -108.0, maxX: -79.0, minZ: -27.0, maxZ: -5.0, surfaceY: 0.04, currentX: 0.18, currentZ: -0.15 },
    { minX: -107.0, maxX: -98.0, minZ: -5.0, maxZ: 31.8, surfaceY: 0.04, currentX: 0, currentZ: 0.35 },
    { minX: -244.0, maxX: -107.0, minZ: 31.4, maxZ: 35.6, surfaceY: 0.04, currentX: -0.65, currentZ: 0 },
    { minX: -107.0, maxX: -69.0, minZ: 31.4, maxZ: 43.0, surfaceY: 0.04, currentX: -0.95, currentZ: 0 },
    { minX: -58.0, maxX: -48.0, minZ: -224.0, maxZ: -124.0, surfaceY: 0.04, currentX: 0, currentZ: -0.45 },
    { minX: -53.0, maxX: -19.0, minZ: -124.0, maxZ: -94.0, surfaceY: 0.04, currentX: 0.25, currentZ: -0.35 },
    { minX: 12.0, maxX: 54.0, minZ: 74.0, maxZ: 112.0, surfaceY: 0.04, currentX: 0.18, currentZ: -0.15 },
    { minX: 18.5, maxX: 29.5, minZ: 112.0, maxZ: 158.0, surfaceY: 0.04, currentX: 0, currentZ: 0.45 },
    { minX: 84.0, maxX: 174.0, minZ: 66.0, maxZ: 118.0, surfaceY: 0.04, currentX: -0.22, currentZ: 0.16 },
    { minX: 160.0, maxX: 172.0, minZ: 118.0, maxZ: 158.0, surfaceY: 0.04, currentX: 0, currentZ: 0.45 },
    { minX: -72.0, maxX: 172.0, minZ: 158.0, maxZ: 204.0, surfaceY: 0.04, currentX: 0.25, currentZ: 0.10 },
    // Surrounding Open Pelagic Ocean Belts (swimming & 2-person boat sailing!)
    { minX: -680.0, maxX: 760.0, minZ: -680.0, maxZ: -224.0, surfaceY: 0.02, currentX: 0.15, currentZ: 0.05 },
    { minX: -680.0, maxX: 760.0, minZ: 204.0, maxZ: 680.0, surfaceY: 0.02, currentX: 0.15, currentZ: 0.05 },
    { minX: -680.0, maxX: -244.0, minZ: -224.0, maxZ: 204.0, surfaceY: 0.02, currentX: 0.08, currentZ: 0.12 },
    { minX: 326.0, maxX: 760.0, minZ: -224.0, maxZ: 204.0, surfaceY: 0.02, currentX: -0.08, currentZ: 0.12 },
  ];

  // Recompute per-vertex shore foam distance against the union of ALL water zones so adjacent river/lake/harbor/ocean planes have zero internal foam dividers!
  {
    const isInWaterUnion = (wx, wz) => {
      for (let i = 0; i < waterZones.length; i++) {
        const w = waterZones[i];
        if (wx >= w.minX - 0.04 && wx <= w.maxX + 0.04 && wz >= w.minZ - 0.04 && wz <= w.maxZ + 0.04) return true;
      }
      return false;
    };
    const dirs = 8;
    const dirCos = new Float32Array(dirs);
    const dirSin = new Float32Array(dirs);
    for (let d = 0; d < dirs; d++) {
      const ang = (d / dirs) * Math.PI * 2;
      dirCos[d] = Math.cos(ang);
      dirSin[d] = Math.sin(ang);
    }
    const probeRadii = [0.18, 0.45, 0.85, 1.35];
    for (let ri = 0; ri < waterPlaneRecs.length; ri++) {
      const rec = waterPlaneRecs[ri];
      const posAttr = rec.geom.attributes.position;
      const shoreAttr = rec.geom.attributes.aShoreDist;
      const count = posAttr.count;
      for (let i = 0; i < count; i++) {
        const wx = posAttr.getX(i) + rec.cx;
        const wz = posAttr.getZ(i) + rec.cz;
        let minShore = 2.4;
        for (let rIdx = 0; rIdx < probeRadii.length; rIdx++) {
          const rad = probeRadii[rIdx];
          let hitDry = false;
          for (let d = 0; d < dirs; d++) {
            if (!isInWaterUnion(wx + dirCos[d] * rad, wz + dirSin[d] * rad)) {
              hitDry = true;
              break;
            }
          }
          if (hitDry) {
            minShore = rad;
            break;
          }
        }
        shoreAttr.setX(i, minShore);
      }
      shoreAttr.needsUpdate = true;
    }
  }

  // Populate warm glowing street lamps along any dark road curbs, bridges & unlit houses (strictly dry, clear of roads/doors/water)
  {
    const isNearWaterSpot = (px, pz, margin = 1.25) => {
      for (let i = 0; i < waterZones.length; i++) {
        const w = waterZones[i];
        if (px >= w.minX - margin && px <= w.maxX + margin && pz >= w.minZ - margin && pz <= w.maxZ + margin) return true;
      }
      return false;
    };
    const isOnRoadDeck = (px, pz, margin = 0.35) => {
      for (let i = 0; i < roadRects.length; i++) {
        const r = roadRects[i];
        if (px >= r.minX - margin && px <= r.maxX + margin && pz >= r.minZ - margin && pz <= r.maxZ + margin) return true;
      }
      return false;
    };
    const isBlockedByCollider = (px, pz, margin = 0.72) => {
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        if (c.type === 'box') {
          if (c.maxY <= 0.65 && (c.maxX - c.minX) > 4.0) continue; // walkable plinth/ground terrace is ok!
          if (c.minY > 3.2) continue;
          if (px >= c.minX - margin && px <= c.maxX + margin && pz >= c.minZ - margin && pz <= c.maxZ + margin) return true;
        } else if (c.type === 'cylinder') {
          const rr = (c.radius || 0.7) + margin;
          if ((px - c.cx) * (px - c.cx) + (pz - c.cz) * (pz - c.cz) <= rr * rr) return true;
        } else if (c.type === 'ramp') {
          if (px >= c.minX - 0.8 && px <= c.maxX + 0.8 && pz >= c.minZ - 0.8 && pz <= c.maxZ + 0.8) return true;
        }
      }
      return false;
    };
    const isNearLampSpot = (px, pz, minSep = 12.0) => {
      const m2 = minSep * minSep;
      for (let i = 0; i < lampGlows.length; i++) {
        const g = lampGlows[i];
        if ((px - g.x) * (px - g.x) + (pz - g.z) * (pz - g.z) < m2) return true;
      }
      return false;
    };
    const getDryGroundY = (px, pz) => {
      let bestY = 0;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        if (c.type === 'box' && c.minY <= 0.12 && c.maxY > 0.01 && c.maxY <= 0.65) {
          if (px >= c.minX && px <= c.maxX && pz >= c.minZ && pz <= c.maxZ && c.maxY > bestY) {
            bestY = c.maxY;
          }
        }
      }
      return bestY;
    };
    const tryPlaceCuratedLamp = (px, pz, armDir, _url = '', minSep = 12.0, postH = 2.68) => {
      if (px < -242 || px > 322 || pz < -222 || pz > 200) return false;
      if (isNearWaterSpot(px, pz, 1.35)) return false;
      if (isOnRoadDeck(px, pz, 0.38)) return false;
      if (isBlockedByCollider(px, pz, 0.78)) return false;
      if (isNearLampSpot(px, pz, minSep)) return false;
      const gy = getDryGroundY(px, pz);
      placeInstancedStandingLantern(px, gy, pz, { armDir, postH });
      return true;
    };

    // 1) Guarantee warm porch lanterns outside every unlit GLB house & estate
    const houseLamps = ['/models/world/Lamp01.glb', '/models/world/Lamp02.glb', '/models/world/Lamp04.glb', '/models/world/OutterLamp.glb'];
    for (let i = 0; i < houseAnchors.length; i++) {
      const h = houseAnchors[i];
      if (!isNearLampSpot(h.x, h.z, 9.5)) {
        const fwdX = Math.sin(h.rotY || 0);
        const fwdZ = Math.cos(h.rotY || 0);
        const sideX = fwdZ;
        const sideZ = -fwdX;
        const candidates = [
          [h.x + fwdX * 6.4 + sideX * 2.8, h.z + fwdZ * 6.4 + sideZ * 2.8],
          [h.x + fwdX * 6.4 - sideX * 2.8, h.z + fwdZ * 6.4 - sideZ * 2.8],
          [h.x - fwdX * 6.4 + sideX * 2.4, h.z - fwdZ * 6.4 + sideZ * 2.4],
          [h.x + sideX * 6.6, h.z + sideZ * 6.6],
          [h.x - sideX * 6.6, h.z - sideZ * 6.6],
          [h.x + fwdX * 7.8, h.z + fwdZ * 7.8],
        ];
        const lUrl = houseLamps[i % houseLamps.length];
        for (const [cx, cz] of candidates) {
          const aDir = cx < h.x ? 1 : -1;
          if (tryPlaceCuratedLamp(cx, cz, aDir, lUrl, 7.5, 2.55)) break;
        }
      }
    }

    // 2) Light all canal bridge approaches cleanly just outside ramps
    for (const b of bridgeAnchors) {
      if (b.axis === 'x') {
        const zMid = (b.cross0 + b.cross1) * 0.5;
        const halfW = (b.cross1 - b.cross0) * 0.5;
        tryPlaceCuratedLamp(b.c0 - 0.9, zMid - halfW - 0.85, 1, '/models/world/OutterLamp.glb', 10.0, 2.7);
        tryPlaceCuratedLamp(b.c1 + 0.9, zMid + halfW + 0.85, -1, '/models/world/OutterLamp.glb', 10.0, 2.7);
      } else {
        const xMid = (b.cross0 + b.cross1) * 0.5;
        const halfW = (b.cross1 - b.cross0) * 0.5;
        tryPlaceCuratedLamp(xMid - halfW - 0.85, b.c0 - 0.9, 1, '/models/world/OutterLamp.glb', 10.0, 2.7);
        tryPlaceCuratedLamp(xMid + halfW + 0.85, b.c1 + 0.9, -1, '/models/world/OutterLamp.glb', 10.0, 2.7);
      }
    }

    // 3) Space warm street lanterns every ~18m along all dark stone street curbs
    const roadLampVariants = ['/models/world/OutterLamp.glb', '/models/world/Lamp01.glb', '/models/world/Lamp02.glb', '/models/world/Lamp04.glb'];
    let roadIdx = 0;
    for (const r of roadRects) {
      const spanX = r.maxX - r.minX;
      const spanZ = r.maxZ - r.minZ;
      if (Math.max(spanX, spanZ) < 12) continue;
      const alongX = spanX >= spanZ;
      const len = alongX ? spanX : spanZ;
      if (alongX && spanZ > 12) continue; // skip broad plaza pads
      if (!alongX && spanX > 12) continue;
      const count = Math.max(1, Math.floor(len / 17.5));
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) / count;
        const lUrl = roadLampVariants[(roadIdx++) % roadLampVariants.length];
        if (alongX) {
          const px = r.minX + spanX * t;
          const side = k % 2 === 0 ? -1 : 1;
          const pz = side < 0 ? r.minZ - 0.72 : r.maxZ + 0.72;
          if (!tryPlaceCuratedLamp(px, pz, side < 0 ? 1 : -1, lUrl, 13.5, 2.65)) {
            const altZ = side < 0 ? r.maxZ + 0.72 : r.minZ - 0.72;
            tryPlaceCuratedLamp(px, altZ, side < 0 ? -1 : 1, lUrl, 13.5, 2.65);
          }
        } else {
          const pz = r.minZ + spanZ * t;
          const side = k % 2 === 0 ? -1 : 1;
          const px = side < 0 ? r.minX - 0.72 : r.maxX + 0.72;
          if (!tryPlaceCuratedLamp(px, pz, side < 0 ? 1 : -1, lUrl, 13.5, 2.65)) {
            const altX = side < 0 ? r.maxX + 0.72 : r.minX - 0.72;
            tryPlaceCuratedLamp(altX, pz, side < 0 ? -1 : 1, lUrl, 13.5, 2.65);
          }
        }
      }
    }
  }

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
    if (instLanternPaperMats.length > 0) addBatch(instLanternPaperMats, matLanternPaper, false);
    if (instLanternCapMats.length > 0) addBatch(instLanternCapMats, matDarkWood, false);
  }

  // Finalize instanced glowing lantern bulbs & additive night halos into 2 draw calls total
  let lampBulbMesh = null;
  let lampHaloMesh = null;
  if (lampBulbMats.length > 0) {
    lampBulbMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 8, 6), matLampBulb, lampBulbMats.length);
    for (let i = 0; i < lampBulbMats.length; i++) lampBulbMesh.setMatrixAt(i, lampBulbMats[i]);
    lampBulbMesh.instanceMatrix.needsUpdate = true;
    lampBulbMesh.matrixAutoUpdate = false;
    lampBulbMesh.updateMatrix();
    lampBulbMesh.frustumCulled = false;
    mapGroup.add(lampBulbMesh);

    lampHaloMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.76, 8, 6), matLampHalo, lampHaloMats.length);
    for (let i = 0; i < lampHaloMats.length; i++) lampHaloMesh.setMatrixAt(i, lampHaloMats[i]);
    lampHaloMesh.instanceMatrix.needsUpdate = true;
    lampHaloMesh.matrixAutoUpdate = false;
    lampHaloMesh.updateMatrix();
    lampHaloMesh.frustumCulled = false;
    lampHaloMesh.visible = false;
    mapGroup.add(lampHaloMesh);
  }

  // Scatter per-sector InstancedMesh 3D grass & moss tufts from grass_bermuda_01, grass_medium_01,
  // grass_medium_02, and moss_01 (strictly outside water basins, roads, buildings & paved compounds)
  {
    const grassBlocks = groundBlockedFootprints.slice();
    for (const b of waterBasins) {
      grassBlocks.push([b.minX - 1.4, b.maxX + 1.4, b.minZ - 1.4, b.maxZ + 1.4]);
    }
    for (const c of colliders) {
      if (c.type === 'box' && c.maxY > 0.02 && c.minY < 1.5 && (c.maxX - c.minX < 90)) {
        grassBlocks.push([c.minX - 0.65, c.maxX + 0.65, c.minZ - 0.65, c.maxZ + 0.65]);
      } else if (c.type === 'cylinder') {
        const r = (c.radius || 0.7) + 0.65;
        grassBlocks.push([c.cx - r, c.cx + r, c.cz - r, c.cz + r]);
      }
    }
    // Keep paved courtyards, Imperial Palace gardens, harbor markets & center war-camp clear of wild grass
    for (const pad of [
      [-26, 26, -26, 28],       // Center Arena & Courtyard
      [130, 250, -68, 32],      // Imperial Palace Compound
      [260, 322, -78, 58],      // Daimyo Yashiki Estates (gardens keep trees/lanterns, avoid tile overlap)
      [-74, 174, 122, 202],     // South Port Town & Harbor Market Quays
      [-40, 40, -214, -182],    // North Citadel Courtyard & Wings
      [-206, -176, -24, -8],    // West Cottage Compound & Step 25 North Nursery Paddy
      [-207, -175, 14, 33],     // West Tier 1 & Tier 2 Terraced Rice Paddies
      [-148, -120, -118, -90],  // NW Highland Pagoda Compound
    ]) {
      grassBlocks.push(pad);
    }

    const isOpenGrass = (x, z) => {
      for (let i = 0; i < grassBlocks.length; i++) {
        const g = grassBlocks[i];
        if (x >= g[0] && x <= g[1] && z >= g[2] && z <= g[3]) return false;
      }
      return true;
    };

    const gHash = (n) => {
      const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return s - Math.floor(s);
    };

    // Build deterministic scatter coordinates grouped by (speciesIdx, sectorObj)
    const sectorFoliageBuckets = new Map();
    for (let i = 0; i < 4200; i++) {
      const rx = gHash(i * 3 + 1);
      const rz = gHash(i * 3 + 2);
      const rk = gHash(i * 3 + 3);
      const x = -232 + rx * 546;
      const z = -216 + rz * 336;
      if (!isOpenGrass(x, z)) continue;
      // Natural cluster density via low-frequency organic patch wave
      const patch = Math.sin(x * 0.085) * Math.cos(z * 0.085) + Math.sin((x + z) * 0.052) * 0.6;
      if (patch < -0.25 && rk < 0.72) continue;
      const species = Math.min(3, Math.floor(rk * 4));
      const secObj = getTargetChunk(x, z);
      noteSectorBounds(secObj, x, z, true);
      const key = `${species}|${secObj.name}`;
      let list = sectorFoliageBuckets.get(key);
      if (!list) {
        list = { species, secObj, pts: [] };
        sectorFoliageBuckets.set(key, list);
      }
      const rotY = gHash(i * 7 + 5) * Math.PI * 2;
      const scaleJitter = 0.85 + gHash(i * 11 + 9) * 0.65;
      list.pts.push([x, z, rotY, scaleJitter, gHash(i * 13 + 7)]);
    }

    const grassModelSpecs = [
      { url: '/models/grass_medium_01/grass_medium_01.gltf', nodeName: 'grass_medium_01_large_a_LOD0', baseScale: 3.1 },
      { url: '/models/grass_medium_02/grass_medium_02.gltf', nodeName: 'grass_medium_02_d', baseScale: 2.35 },
      { url: '/models/grass_bermuda_01/grass_bermuda_01.gltf', nodeName: 'grass_bermuda_01_seedling_d', baseScale: 4.0 },
      { url: '/models/moss_01/moss_01.gltf', nodeName: 'moss_01_tall_a_LOD0', baseScale: 10.5 },
    ];

    grassModelSpecs.forEach((spec, spIdx) => {
      loader.loadAsync(spec.url).then((gltf) => {
        let srcMesh = null;
        gltf.scene.traverse((o) => {
          if (!srcMesh && o.isMesh && (!spec.nodeName || o.name.includes(spec.nodeName) || o.parent?.name?.includes(spec.nodeName))) {
            srcMesh = o;
          }
        });
        if (!srcMesh) {
          gltf.scene.traverse((o) => { if (!srcMesh && o.isMesh) srcMesh = o; });
        }
        if (!srcMesh || !srcMesh.geometry) return;
        const geom = srcMesh.geometry.clone();
        geom.computeBoundingBox();
        const b = geom.boundingBox;
        const cx = (b.min.x + b.max.x) * 0.5;
        const cz = (b.min.z + b.max.z) * 0.5;
        geom.translate(-cx, -b.min.y - 0.008, -cz);
        const mat = srcMesh.material.clone();
        mat.transparent = false;
        mat.alphaTest = 0.0;
        mat.side = THREE.DoubleSide;
        mat.roughness = 0.84;
        mat.metalness = 0.0;
        mat.envMapIntensity = 0.35;
        // Strip black JPG background margins & lift foliage chlorophyll green brightness cleanly
        mat.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            if (max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) < 0.075) discard;
            diffuseColor.rgb = diffuseColor.rgb * vec3(1.18, 1.52, 0.96) + vec3(0.02, 0.05, 0.01);`
          );
        };
        mat.needsUpdate = true;

        const dummy = new THREE.Object3D();
        const tint = new THREE.Color();
        for (const bucket of sectorFoliageBuckets.values()) {
          if (bucket.species !== spIdx || bucket.pts.length === 0) continue;
          const im = new THREE.InstancedMesh(geom, mat, bucket.pts.length);
          im.castShadow = false;
          im.receiveShadow = true;
          for (let i = 0; i < bucket.pts.length; i++) {
            const [px, pz, ry, sj, colMix] = bucket.pts[i];
            const sc = spec.baseScale * sj;
            dummy.position.set(px, 0, pz);
            dummy.rotation.set(0, ry, 0);
            dummy.scale.set(sc, sc * (0.9 + colMix * 0.3), sc);
            dummy.updateMatrix();
            im.setMatrixAt(i, dummy.matrix);
            tint.setRGB(0.84 + colMix * 0.24, 0.92 + colMix * 0.16, 0.72 + colMix * 0.18);
            im.setColorAt(i, tint);
          }
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
          im.computeBoundingSphere();
          im.matrixAutoUpdate = false;
          im.updateMatrix();
          bucket.secObj.detailGroup.add(im);
        }
      }).catch(() => {});
    });

    // Step 25: Plant dense flooded agrarian emerald rice-stalk rows inside all 6 West Farmstead Paddy plots
    const paddyZones = [
      { x0: -204.5, x1: -186.8, z0: 16.0, z1: 22.2, y: 0.33 },  // Tier 1 West
      { x0: -181.4, x1: -177.2, z0: 16.0, z1: 22.2, y: 0.33 },  // Tier 1 East
      { x0: -204.5, x1: -186.8, z0: 24.6, z1: 30.8, y: 0.70 },  // Tier 2 West
      { x0: -181.4, x1: -177.2, z0: 24.6, z1: 30.8, y: 0.70 },  // Tier 2 East
      { x0: -203.2, x1: -194.2, z0: -21.8, z1: -14.0, y: 0.16 }, // North Nursery West
      { x0: -191.8, x1: -184.2, z0: -21.8, z1: -14.0, y: 0.16 }, // North Nursery East
    ];
    const ricePts = [];
    let rSeed = 1;
    for (const pz of paddyZones) {
      for (let gx = pz.x0 + 0.35; gx <= pz.x1 - 0.30; gx += 0.66) {
        for (let gz = pz.z0 + 0.35; gz <= pz.z1 - 0.30; gz += 0.64) {
          rSeed++;
          const jx = (gHash(rSeed * 5 + 1) - 0.5) * 0.12;
          const jz = (gHash(rSeed * 5 + 2) - 0.5) * 0.12;
          const ry = gHash(rSeed * 5 + 3) * Math.PI * 2;
          const sj = 0.92 + gHash(rSeed * 5 + 4) * 0.28;
          ricePts.push([gx + jx, pz.y, gz + jz, ry, sj, gHash(rSeed * 5 + 5)]);
        }
      }
    }
    const buildRiceLayer = (url, nodeName, baseScale, colMul, filterMod) => {
      loader.loadAsync(url).then((gltf) => {
        let srcMesh = null;
        gltf.scene.traverse((o) => {
          if (!srcMesh && o.isMesh && (o.name.includes(nodeName) || o.parent?.name?.includes(nodeName))) srcMesh = o;
        });
        if (!srcMesh) gltf.scene.traverse((o) => { if (!srcMesh && o.isMesh) srcMesh = o; });
        if (!srcMesh || !srcMesh.geometry) return;
        const rGeom = srcMesh.geometry.clone();
        rGeom.computeBoundingBox();
        const rb = rGeom.boundingBox;
        rGeom.translate(-(rb.min.x + rb.max.x) * 0.5, -rb.min.y - 0.01, -(rb.min.z + rb.max.z) * 0.5);
        const rMat = srcMesh.material.clone();
        rMat.transparent = false;
        rMat.alphaTest = 0.0;
        rMat.side = THREE.DoubleSide;
        rMat.roughness = 0.76;
        rMat.metalness = 0.0;
        rMat.envMapIntensity = 0.42;
        rMat.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            if (max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) < 0.075) discard;
            diffuseColor.rgb = diffuseColor.rgb * vec3(${colMul[0]}, ${colMul[1]}, ${colMul[2]}) + vec3(0.03, 0.08, 0.01);`
          );
        };
        rMat.needsUpdate = true;

        const filtered = ricePts.filter((_, idx) => filterMod(idx));
        const westSec = sectors.find((s) => s.name === 'west_farmstead') || getTargetChunk(-190, 18);
        const rIm = new THREE.InstancedMesh(rGeom, rMat, filtered.length);
        rIm.castShadow = false;
        rIm.receiveShadow = true;
        const rDummy = new THREE.Object3D();
        const rTint = new THREE.Color();
        for (let i = 0; i < filtered.length; i++) {
          const [px, py, pz, ry, sj, cm] = filtered[i];
          noteSectorBounds(westSec, px, pz, true);
          const sc = baseScale * sj;
          rDummy.position.set(px, py, pz);
          rDummy.rotation.set(0, ry, 0);
          rDummy.scale.set(sc, sc * (1.28 + cm * 0.32), sc);
          rDummy.updateMatrix();
          rIm.setMatrixAt(i, rDummy.matrix);
          rTint.setRGB(0.74 + cm * 0.24, 0.98 + cm * 0.14, 0.56 + cm * 0.18);
          rIm.setColorAt(i, rTint);
        }
        rIm.instanceMatrix.needsUpdate = true;
        if (rIm.instanceColor) rIm.instanceColor.needsUpdate = true;
        rIm.computeBoundingSphere();
        rIm.matrixAutoUpdate = false;
        rIm.updateMatrix();
        westSec.detailGroup.add(rIm);
      }).catch(() => {});
    };
    // Dense bushy emerald base tufts + tall emerald rice shoots rising cleanly out of all 6 water beds
    buildRiceLayer('/models/grass_medium_01/grass_medium_01.gltf', 'grass_medium_01_large_a_LOD0', 3.45, [1.05, 1.76, 0.85], () => true);
    buildRiceLayer('/models/grass_medium_02/grass_medium_02.gltf', 'grass_medium_02_e', 2.65, [1.12, 1.85, 0.88], (idx) => idx % 2 === 0);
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

  // Second pass: recursively merge static meshes inside nested architecture/prop Groups per sector container
  {
    const matIds = new WeakMap();
    let nextMatId = 1;
    const dynamicSkip = new Set();
    for (let i = 0; i < beacons.length; i++) dynamicSkip.add(beacons[i].group || beacons[i]);
    for (let i = 0; i < targets.length; i++) dynamicSkip.add(targets[i].group || targets[i]);
    for (let i = 0; i < boats.length; i++) dynamicSkip.add(boats[i].group);
    for (let i = 0; i < canopyOccluders.length; i++) dynamicSkip.add(canopyOccluders[i]);

    const invContainer = new THREE.Matrix4();
    const relMatrix = new THREE.Matrix4();
    const mergeStaticContainer = (container, skipChildGroup = null) => {
      if (!container) return;
      container.updateMatrixWorld(true);
      invContainer.copy(container.matrixWorld).invert();
      const buckets = new Map();
      const walk = (node) => {
        if (!node || node === skipChildGroup || dynamicSkip.has(node)) return;
        if (node.userData?.noMerge || node.userData?.dynamic) return;
        if (node.isMesh) {
          if (node.isInstancedMesh || node.isSkinnedMesh) return;
          const g = node.geometry;
          if (!g || !g.attributes?.position || !g.attributes?.normal || !g.attributes?.uv || Array.isArray(node.material)) return;
          if (/water|beacon|target|mist|petal|lamp|glow|flame|fire|boat|oar/i.test(node.name || '')) return;
          let mid = matIds.get(node.material);
          if (!mid) {
            mid = nextMatId++;
            matIds.set(node.material, mid);
          }
          const key = `${mid}|${node.castShadow ? 1 : 0}|${node.receiveShadow ? 1 : 0}`;
          let list = buckets.get(key);
          if (!list) {
            list = { material: node.material, castSh: node.castShadow, recSh: node.receiveShadow, items: [] };
            buckets.set(key, list);
          }
          list.items.push(node);
        }
        const ch = node.children;
        for (let i = 0; i < ch.length; i++) walk(ch[i]);
      };
      for (let i = 0; i < container.children.length; i++) walk(container.children[i]);

      for (const b of buckets.values()) {
        if (b.items.length < 2) continue;
        const geoms = [];
        for (let i = 0; i < b.items.length; i++) {
          const item = b.items[i];
          relMatrix.multiplyMatrices(invContainer, item.matrixWorld);
          const norm = deinterleaveAndNormalizeGeom(item.geometry, relMatrix, ['position', 'normal', 'uv']);
          if (norm) geoms.push(norm);
        }
        if (geoms.length === b.items.length) {
          const merged = mergeGeometries(geoms, false);
          if (merged) {
            for (let i = 0; i < b.items.length; i++) {
              const it = b.items[i];
              const p = it.parent;
              p?.remove(it);
              if (p && p !== container && p !== skipChildGroup && p.children.length === 0 && !dynamicSkip.has(p)) {
                p.parent?.remove(p);
              }
              it.geometry?.dispose();
            }
            const outMesh = new THREE.Mesh(merged, b.material);
            outMesh.castShadow = b.castSh;
            outMesh.receiveShadow = b.recSh;
            outMesh.matrixAutoUpdate = false;
            outMesh.updateMatrix();
            container.add(outMesh);
          }
        }
        for (let i = 0; i < geoms.length; i++) geoms[i].dispose();
      }
    };
    for (let i = 0; i < sectors.length; i++) {
      mergeStaticContainer(sectors[i].group, sectors[i].detailGroup);
      mergeStaticContainer(sectors[i].detailGroup, null);
    }
  }

  // Atmospheric Drifting Cherry Blossom (Sakura) Petals around active focus (1 single InstancedMesh draw call!)
  const PETAL_COUNT = 44;
  const petalMesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.11, 0.075),
    new THREE.MeshBasicMaterial({ color: 0xffb8d4, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
    PETAL_COUNT
  );
  petalMesh.frustumCulled = false;
  petalMesh.castShadow = false;
  petalMesh.receiveShadow = false;
  mapGroup.add(petalMesh);
  const petalDummy = new THREE.Object3D();
  const petalSeeds = Array.from({ length: PETAL_COUNT }, (_, idx) => ({
    ox: ((Math.sin(idx * 17.3) * 0.5 + 0.5) - 0.5) * 44,
    oy: (idx % 12) * 0.68 + 0.8,
    oz: ((Math.cos(idx * 23.7) * 0.5 + 0.5) - 0.5) * 44,
    spd: 0.55 + (idx % 5) * 0.14,
    ph: idx * 0.71,
  }));

  let cullTimer = 0;
  let wildlifeLodTick = 0;
  let petalTick = 0;
  let pumpSortTick = 0;

  function update(dt, focusX = 0, focusZ = 22, isGameplay = false, freeCamActive = false, isMoving = false) {
    isGameplayStream = isGameplay;
    const budget = inQueueBudgetMs(isGameplay, dt);
    const tFrame = performance.now();
    const skipStreamWork = isGameplay && (isMoving || dt > 0.0175);
    const didTex = skipStreamWork ? false : flushTexUpload(isGameplay ? 1 : 6);
    const remainBudget = Math.max(0.4, budget - (performance.now() - tFrame));
    const didMount = skipStreamWork ? false : flushMountQueue(remainBudget, isGameplay);
    pumpSortTick = (pumpSortTick + 1) & 3;
    if (!skipStreamWork && pumpSortTick === 0) {
      pumpDeferredQueue(focusX, focusZ, isGameplay, isMoving);
    }
    waterUniforms.uWaterTime.value += dt;
    floatingBodies.step(dt, waterUniforms.uWaterTime.value);
    const wt = waterUniforms.uWaterTime.value;
    petalTick = (petalTick + 1) & 1;
    if (petalTick === 0) {
      for (let i = 0; i < PETAL_COUNT; i++) {
        const p = petalSeeds[i];
        const px = focusX + p.ox + Math.sin(wt * p.spd + p.ph) * 2.4;
        const pz = focusZ + p.oz + Math.cos(wt * p.spd * 0.8 + p.ph) * 2.4;
        const py = 0.5 + ((p.oy - wt * 0.55) % 8.0 + 8.0) % 8.0;
        petalDummy.position.set(px, py, pz);
        petalDummy.rotation.set(wt * 1.4 + p.ph, wt * 0.9 + i, wt * 1.1);
        petalDummy.updateMatrix();
        petalMesh.setMatrixAt(i, petalDummy.matrix);
      }
      petalMesh.instanceMatrix.needsUpdate = true;
    }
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
      if (!m.visCached) continue;
      const mdx = focusX - m.obj.position.x;
      const mdz = focusZ - m.obj.position.z;
      const mDistSq = mdx * mdx + mdz * mdz;
      if (mDistSq > 44 * 44) continue;
      if (mDistSq > 26 * 26) {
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
        const gdx = focusX < s.minX ? s.minX - focusX : focusX > s.maxX ? focusX - s.maxX : 0;
        const gdz = focusZ < s.minZ ? s.minZ - focusZ : focusZ > s.maxZ ? focusZ - s.maxZ : 0;
        const gLimit = freeCamActive ? 220 : 52;
        s.group.visible = gdx * gdx + gdz * gdz <= gLimit * gLimit;
        if (s.group.visible && s.detailGroup) {
          const ddx = focusX < s.detMinX ? s.detMinX - focusX : focusX > s.detMaxX ? focusX - s.detMaxX : 0;
          const ddz = focusZ < s.detMinZ ? s.detMinZ - focusZ : focusZ > s.detMaxZ ? focusZ - s.detMaxZ : 0;
          const dLimit = freeCamActive ? 85 : 22;
          s.detailGroup.visible = ddx * ddx + ddz * ddz <= dLimit * dLimit;
        }
      }
      for (let i = 0; i < activeMixers.length; i++) {
        const m = activeMixers[i];
        let vis = m.obj.visible;
        let p = m.obj.parent;
        while (vis && p && p !== mapGroup) {
          vis = p.visible;
          p = p.parent;
        }
        m.visCached = vis;
      }
      const boatVisR2 = freeCamActive ? 260 * 260 : 72 * 72;
      for (let i = 0; i < boats.length; i++) {
        const bt = boats[i];
        const dx = focusX - bt.body.x;
        const dz = focusZ - bt.body.z;
        bt.group.visible = dx * dx + dz * dz <= boatVisR2;
      }
      // Assign 6 pooled PointLights to closest active light anchors (bright warm pools at dusk/night!)
      const best = [];
      for (let i = 0; i < lightAnchors.length; i++) {
        const a = lightAnchors[i];
        const d = (focusX - a.x) * (focusX - a.x) + (focusZ - a.z) * (focusZ - a.z);
        if (d > 70 * 70) continue;
        if (best.length < POOL_LIGHT_COUNT) {
          best.push({ a, d });
          best.sort((u, v) => u.d - v.d);
        } else if (d < best[best.length - 1].d) {
          best[best.length - 1] = { a, d };
          best.sort((u, v) => u.d - v.d);
        }
      }
      for (let i = 0; i < POOL_LIGHT_COUNT; i++) {
        const L = pooledLights[i];
        const item = best[i];
        if (item) {
          const A = item.a;
          const mul = A.nightBoost ? (0.05 + 1.95 * nightGlowFactor) : (0.65 + 0.55 * nightGlowFactor);
          L.position.set(A.x, A.y, A.z);
          L.color.setHex(A.color);
          L.intensity = A.intensity * mul;
          L.distance = A.distance * (0.9 + 0.35 * nightGlowFactor);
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
    canopyOccluders,
    waterZones,
    boats,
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
      const prev = sectors.map((s) => ({ g: s.group.visible, d: s.detailGroup ? s.detailGroup.visible : true }));
      for (let i = 0; i < sectors.length; i++) {
        sectors[i].group.visible = vis;
        if (sectors[i].detailGroup) sectors[i].detailGroup.visible = vis;
      }
      return prev;
    },
    restoreChunksVisible: (prev) => {
      for (let i = 0; i < sectors.length; i++) {
        if (prev && i < prev.length) {
          sectors[i].group.visible = prev[i].g;
          if (sectors[i].detailGroup) sectors[i].detailGroup.visible = prev[i].d;
        }
      }
    },
    setWaterExportTint: (enabled) => {
      matWater.color.setHex(enabled ? 0x257488 : 0xffffff);
      matWater.needsUpdate = true;
    },
    setTimeLighting: (() => {
      const cWaterDeepDay = new THREE.Color(0x115262);
      const cWaterDeepDusk = new THREE.Color(0x1f2b3a);
      const cWaterDeepNight = new THREE.Color(0x061222);
      const cWaterReflDay = new THREE.Color(0x6da6c5);
      const cWaterReflDusk = new THREE.Color(0xd6743f);
      const cWaterReflNight = new THREE.Color(0x0e1d36);
      const cOceanDeepDay = new THREE.Color(0x09354b);
      const cOceanDeepNight = new THREE.Color(0x040e1c);
      const cOceanShallowDay = new THREE.Color(0x115262);
      const cOceanShallowNight = new THREE.Color(0x061222);
      const cOceanReflDay = new THREE.Color(0x6da6c5);
      const cOceanReflDusk = new THREE.Color(0xd6743f);
      const cOceanReflNight = new THREE.Color(0x0e1d36);
      const cSpecDay = new THREE.Color(0xf2ebd1);
      const cSpecDusk = new THREE.Color(0xff9b4a);
      const cSpecNight = new THREE.Color(0x88b4f8);
      let lastNightGlow = -1;
      let lastDuskFactor = -1;
      return ({ nightGlow = 0, duskFactor = 0, sunDir = null } = {}) => {
        const clampedGlow = THREE.MathUtils.clamp(nightGlow, 0, 1);
        const sunChanged = sunDir && (
          Math.abs(sunDir.x - waterUniforms.uWaterSunDir.value.x) > 0.002 ||
          Math.abs(sunDir.y - waterUniforms.uWaterSunDir.value.y) > 0.002 ||
          Math.abs(sunDir.z - waterUniforms.uWaterSunDir.value.z) > 0.002
        );
        if (
          Math.abs(clampedGlow - lastNightGlow) < 0.0025 &&
          Math.abs(duskFactor - lastDuskFactor) < 0.0025 &&
          !sunChanged
        ) {
          return;
        }
        lastNightGlow = clampedGlow;
        lastDuskFactor = duskFactor;
        nightGlowFactor = clampedGlow;
        matLampBulb.emissiveIntensity = 0.16 + 3.6 * nightGlowFactor;
        matLanternPaper.emissiveIntensity = 0.10 + 2.35 * nightGlowFactor;
        matLampHalo.opacity = 0.34 * nightGlowFactor;
        if (lampHaloMesh) lampHaloMesh.visible = nightGlowFactor >= 0.03;
        matShojiScreen.emissive.setHex(nightGlowFactor > 0.35 ? 0xff9f3c : 0xd99038);
        matShojiScreen.emissiveIntensity = 0.12 + 2.15 * nightGlowFactor;
        nightGlowMats.forEach((rec, mat) => {
          mat.emissiveIntensity = THREE.MathUtils.lerp(rec.baseIntensity, rec.maxIntensity, nightGlowFactor);
        });
        for (let i = 0; i < beaconGlowMats.length; i++) {
          beaconGlowMats[i].color.setHex(nightGlowFactor > 0.3 ? 0xffc65e : 0xffb347);
        }
        for (let i = 0; i < boatLanternMats.length; i++) {
          boatLanternMats[i].color.setHex(nightGlowFactor > 0.3 ? 0xffcf70 : 0xffb84d);
        }
        if (sunDir) waterUniforms.uWaterSunDir.value.copy(sunDir).normalize();
        waterUniforms.uWaterNight.value = nightGlowFactor;
        waterUniforms.uWaterDeep.value.copy(cWaterDeepDay).lerp(cWaterDeepDusk, duskFactor * 0.85).lerp(cWaterDeepNight, nightGlowFactor);
        waterUniforms.uWaterSkyRefl.value.copy(cWaterReflDay).lerp(cWaterReflDusk, duskFactor * 0.9).lerp(cWaterReflNight, nightGlowFactor);
        waterUniforms.uOceanDeep.value.copy(cOceanDeepDay).lerp(cOceanDeepNight, nightGlowFactor);
        waterUniforms.uOceanShallow.value.copy(cOceanShallowDay).lerp(cOceanShallowNight, nightGlowFactor);
        waterUniforms.uOceanSkyRefl.value.copy(cOceanReflDay).lerp(cOceanReflDusk, duskFactor * 0.88).lerp(cOceanReflNight, nightGlowFactor);
        waterUniforms.uWaterSpecColor.value.copy(cSpecDay).lerp(cSpecDusk, duskFactor).lerp(cSpecNight, nightGlowFactor);
      };
    })(),
    getLampCount: () => lampGlows.length,
    spawn: { x: 0, y: 0, z: 22, yaw: Math.PI },
    skyHex: 0x7ea3b8,
    fogHex: 0x7ea3b8,
  };
}
