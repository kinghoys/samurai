import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { trimeshContainsPoint } from './meshCollider.js';

const ENEMY_MODELS = {
  samurai: { url: '/models/character/samurai_warrior_anim.glb', targetHeight: 1.90, rotY: 0 },
  archer: { url: '/models/character/samurai_archer_anim.glb', targetHeight: 1.88, rotY: 0 },
  monk: { url: '/models/character/undead_monk_anim.glb', targetHeight: 1.88, rotY: 0 },
  suturwraith: { url: '/models/character/suturwraith_anim.glb', targetHeight: 2.18, rotY: 0 },
  fallen: { url: '/models/character/fallen_warrior_anim.glb', targetHeight: 2.02, rotY: 0 },
};

const enemyLoader = new GLTFLoader();
const enemyDraco = new DRACOLoader();
enemyDraco.setDecoderPath('/draco/');
enemyLoader.setDRACOLoader(enemyDraco);
const cachedEnemyAssets = new Map();

const ENEMY_TEX_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap',
  'alphaMap', 'bumpMap', 'specularIntensityMap', 'specularColorMap',
  'clearcoatMap', 'clearcoatRoughnessMap',
];
const enemyAssetTextures = [];
const seenEnemyTex = new Set();
let enemyModelsSettled = 0;
const ENEMY_MODEL_COUNT = Object.keys(ENEMY_MODELS).length;

function loadEnemyModelAsset(modelType) {
  const cfg = ENEMY_MODELS[modelType] || ENEMY_MODELS.samurai;
  if (cachedEnemyAssets.has(cfg.url)) return cachedEnemyAssets.get(cfg.url);
  const p = new Promise((resolve) => {
    enemyLoader.load(
      cfg.url,
      (gltf) => {
        let hasSkin = false;
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((ch) => {
          if (ch.isSkinnedMesh) hasSkin = true;
          if (!ch.isMesh) return;
          ch.castShadow = true;
          ch.receiveShadow = true;
          const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
          for (const m of mats) {
            if (!m) continue;
            if (typeof m.ior === 'number' && m.ior > 1.6) m.ior = 1.45;
            if (m.metalness > 0.28 && !/blade|visor|armor|metal|gold|steel|weapon|sword/i.test(m.name || '')) {
              m.metalness = 0.10;
            }
            for (const tk of ENEMY_TEX_KEYS) {
              const t = m[tk];
              if (t && t.isTexture && !seenEnemyTex.has(t)) {
                seenEnemyTex.add(t);
                enemyAssetTextures.push(t);
              }
            }
          }
        });
        const rawBox = new THREE.Box3().setFromObject(gltf.scene);
        const rawH = Math.max(0.1, rawBox.max.y - rawBox.min.y);
        const rawCx = (rawBox.min.x + rawBox.max.x) * 0.5;
        const rawCz = (rawBox.min.z + rawBox.max.z) * 0.5;
        enemyModelsSettled++;
        resolve({ scene: gltf.scene, animations: gltf.animations || [], hasSkin, rawH, rawMinY: rawBox.min.y, rawCx, rawCz, cfg });
      },
      undefined,
      () => {
        enemyModelsSettled++;
        resolve(null);
      }
    );
  });
  cachedEnemyAssets.set(cfg.url, p);
  return p;
}

for (const key of Object.keys(ENEMY_MODELS)) {
  loadEnemyModelAsset(key);
}

/**
 * Reactive Samurai & Greybox Sentinel Combat Bots:
 * - 'sword': Katana Ronin that closes distance, telegraphs overhead strikes, and slashes.
 * - 'bow': Yumi Archer that keeps ranged spacing, draws a luminous arrow with LOS check, and fires.
 * - 'hybrid': Dojo/Fortress/Corsair Captain carrying BOTH Katana & Bow, swapping dynamically by range!
 *
 * Integrates with stealth grass (`isPlayerHidden`), Wall-Splat stun, Player Guard/Parry, and Arrow Deflect.
 */
export function createEnemySystem(scene, colliders) {
  const MAP_SPECS = {
    greybox: [
      { id: 'gb-1', name: 'Ronin Guard', style: 'sword', x: -3.8, y: 0.0, z: 7.5, patrolAxis: 'x', patrolSpan: 2.2 },
      { id: 'gb-2', name: 'Sentinel Archer', style: 'bow', x: 2.2, y: 0.0, z: -3.5, patrolAxis: 'z', patrolSpan: 2.0 },
      { id: 'gb-3', name: 'Rooftop Archer', style: 'bow', x: 5.5, y: 5.0, z: -3.0, patrolAxis: 'x', patrolSpan: 2.2 },
      { id: 'gb-4', name: 'East Ronin', style: 'sword', x: 17.5, y: 0.0, z: 10.5, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'gb-5', name: 'Shadow Captain', style: 'hybrid', x: -4.2, y: 0.0, z: -14.2, patrolAxis: 'x', patrolSpan: 2.6 },
    ],
    samurai: [
      { id: 'sam-1', name: 'War-Camp Samurai', style: 'sword', modelType: 'samurai', x: 2.5, y: 0.0, z: 45.0, patrolAxis: 'x', patrolSpan: 3.0 },
      { id: 'sam-2', name: 'Briar Archer', style: 'bow', modelType: 'archer', x: -12.5, y: 0.0, z: 50.0, patrolAxis: 'z', patrolSpan: 2.4 },
      { id: 'sam-3', name: 'Pier Archer', style: 'bow', modelType: 'archer', x: 49.8, y: 0.44, z: 17.5, patrolAxis: 'z', patrolSpan: 1.6 },
      { id: 'sam-4', name: 'Grotto Samurai', style: 'sword', modelType: 'samurai', x: 49.5, y: 0.0, z: -2.5, patrolAxis: 'z', patrolSpan: 2.4 },
      { id: 'sam-5', name: 'Dojo Archer', style: 'bow', modelType: 'archer', x: -39.5, y: 0.0, z: 8.5, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-6', name: 'Dojo Undead Monk', style: 'hybrid', modelType: 'monk', x: -50.5, y: 0.46, z: 13.0, patrolAxis: 'z', patrolSpan: 2.4 },
      { id: 'sam-7', name: 'Gate Fallen Warrior', style: 'sword', modelType: 'fallen', x: 0.0, y: 0.0, z: -48.5, patrolAxis: 'x', patrolSpan: 1.4 },
      { id: 'sam-8', name: 'Fortress Suturwraith', style: 'hybrid', modelType: 'suturwraith', x: 3.5, y: 0.0, z: -61.0, patrolAxis: 'x', patrolSpan: 3.8 },
      { id: 'sam-9', name: 'Harbor Samurai', style: 'sword', modelType: 'samurai', x: 66.0, y: 0.48, z: 28.0, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-10', name: 'Corsair Fallen Warrior', style: 'hybrid', modelType: 'fallen', x: 89.0, y: 1.15, z: 27.5, patrolAxis: 'z', patrolSpan: 3.2 },
      { id: 'sam-11', name: 'Onsen Archer', style: 'bow', modelType: 'archer', x: -97.5, y: 0.06, z: 23.0, patrolAxis: 'x', patrolSpan: 2.8 },
      { id: 'sam-12', name: 'Westgate Samurai', style: 'hybrid', modelType: 'samurai', x: -78.5, y: 0.06, z: 6.5, patrolAxis: 'z', patrolSpan: 3.2 },
      { id: 'sam-13', name: 'Observatory Sniper', style: 'bow', modelType: 'archer', x: 0.0, y: 3.25, z: -120.5, patrolAxis: 'x', patrolSpan: 2.6 },
      { id: 'sam-14', name: 'Archive Undead Monk', style: 'hybrid', modelType: 'monk', x: -34.0, y: 0.06, z: -95.0, patrolAxis: 'x', patrolSpan: 3.4 },
      { id: 'sam-15', name: 'Imperial Gate Samurai', style: 'sword', modelType: 'samurai', x: 138.0, y: 0.14, z: -19.0, patrolAxis: 'z', patrolSpan: 3.5 },
      { id: 'sam-16', name: 'Shogunate Suturwraith', style: 'hybrid', modelType: 'suturwraith', x: 171.0, y: 0.34, z: -19.0, patrolAxis: 'z', patrolSpan: 3.2 },
      { id: 'sam-17', name: 'Maple Samurai', style: 'sword', modelType: 'samurai', x: -29.0, y: 0.0, z: 82.0, patrolAxis: 'x', patrolSpan: 3.6 },
      { id: 'sam-18', name: 'Port Fallen Captain', style: 'hybrid', modelType: 'fallen', x: 56.5, y: 0.35, z: 103.5, patrolAxis: 'z', patrolSpan: 3.4 },
      { id: 'sam-19', name: 'SE Dock Fallen Captain', style: 'hybrid', modelType: 'fallen', x: 152.0, y: 0.44, z: 58.0, patrolAxis: 'x', patrolSpan: 3.4 },
      { id: 'sam-20', name: 'Cliff Suturwraith', style: 'hybrid', modelType: 'suturwraith', x: 235.5, y: 3.6, z: 86.0, patrolAxis: 'z', patrolSpan: 3.2 },
      { id: 'sam-21', name: 'West Woodland Monk', style: 'sword', modelType: 'monk', x: -131.0, y: 0.0, z: 86.0, patrolAxis: 'z', patrolSpan: 3.2 },
      { id: 'sam-22', name: 'West Meadow Archer', style: 'bow', modelType: 'archer', x: -119.0, y: 0.0, z: 96.0, patrolAxis: 'x', patrolSpan: 2.8 },
      { id: 'sam-23', name: 'Highland Suturwraith', style: 'hybrid', modelType: 'suturwraith', x: -126.0, y: 0.35, z: -104.0, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-24', name: 'Overgrown Shrine Archer', style: 'bow', modelType: 'archer', x: -90.0, y: 0.0, z: -78.0, patrolAxis: 'x', patrolSpan: 2.8 },
      { id: 'sam-25', name: 'North-East Ridge Samurai', style: 'sword', modelType: 'samurai', x: 80.0, y: 0.0, z: -104.0, patrolAxis: 'x', patrolSpan: 3.2 },
    ],
  };

  const MAP_BOUNDS = {
    greybox: { minX: -28, maxX: 28, minZ: -28, maxZ: 28 },
    samurai: { minX: -172, maxX: 264, minZ: -162, maxZ: 132 },
  };
  let activeMapId = 'samurai';

  // Shared PBR bot armor & weapon materials/geometries
  const armorMat = new THREE.MeshStandardMaterial({ color: 0x242a34, roughness: 0.42, metalness: 0.52 });
  const archerArmorMat = new THREE.MeshStandardMaterial({ color: 0x1f3338, roughness: 0.48, metalness: 0.35 });
  const masterArmorMat = new THREE.MeshStandardMaterial({ color: 0x451a1d, roughness: 0.38, metalness: 0.55 });
  const coreMat = new THREE.MeshStandardMaterial({ color: 0xff4a2b, emissive: 0xff3314, emissiveIntensity: 0.7, roughness: 0.25 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xd8dfe8, roughness: 0.3, metalness: 0.65 });
  const hiltMat = new THREE.MeshStandardMaterial({ color: 0x2b1d14, roughness: 0.65, metalness: 0.15 });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xdde5ef, emissive: 0xff4020, emissiveIntensity: 0.18, roughness: 0.2, metalness: 0.85 });
  const bowWoodMat = new THREE.MeshStandardMaterial({ color: 0x7c4820, roughness: 0.45, metalness: 0.12 });
  const arrowGlowMat = new THREE.MeshBasicMaterial({ color: 0xff8a30 });

  const enemyGroup = new THREE.Group();
  enemyGroup.name = 'samurai-combat-bots';
  scene.add(enemyGroup);
  let enabled = true;

  const enemies = [];
  const torsoGeom = new THREE.CapsuleGeometry(0.21, 0.38, 6, 10);
  const headGeom = new THREE.SphereGeometry(0.15, 10, 8);
  const visorGeom = new THREE.BoxGeometry(0.23, 0.06, 0.08);
  const shoulderGeom = new THREE.BoxGeometry(0.14, 0.2, 0.16);
  const legGeom = new THREE.BoxGeometry(0.13, 0.54, 0.14);
  const armGeom = new THREE.BoxGeometry(0.11, 0.44, 0.11);
  const bladeGeom = new THREE.BoxGeometry(0.032, 0.045, 0.96);
  const tsubaGeom = new THREE.CylinderGeometry(0.075, 0.075, 0.02, 8);
  const bowLimbGeom = new THREE.TorusGeometry(0.46, 0.022, 6, 12, Math.PI * 1.12);
  const arrowShaftGeom = new THREE.CylinderGeometry(0.012, 0.012, 0.68, 5);
  arrowShaftGeom.rotateX(Math.PI * 0.5);
  const ringGeom = new THREE.RingGeometry(0.44, 0.58, 20);
  ringGeom.rotateX(-Math.PI / 2);

  function buildBotMesh(s) {
    const group = new THREE.Group();
    group.position.set(s.x, s.y, s.z);

    const bodyMat = s.style === 'hybrid' ? masterArmorMat : s.style === 'bow' ? archerArmorMat : armorMat;
    const torso = new THREE.Mesh(torsoGeom, bodyMat);
    torso.position.y = 0.96;
    torso.castShadow = true;
    group.add(torso);

    const head = new THREE.Mesh(headGeom, trimMat);
    head.position.y = 1.46;
    head.castShadow = true;
    group.add(head);

    const eCoreMat = coreMat.clone();
    if (s.style === 'bow') eCoreMat.emissive.setHex(0x22d3ee);
    else if (s.style === 'hybrid') eCoreMat.emissive.setHex(0xff9f1c);
    const visor = new THREE.Mesh(visorGeom, eCoreMat);
    visor.position.set(0, 1.46, 0.12);
    group.add(visor);

    const shL = new THREE.Mesh(shoulderGeom, trimMat);
    shL.position.set(-0.27, 1.18, 0);
    shL.castShadow = true;
    const shR = new THREE.Mesh(shoulderGeom, trimMat);
    shR.position.set(0.27, 1.18, 0);
    shR.castShadow = true;
    group.add(shL, shR);

    const legL = new THREE.Mesh(legGeom, bodyMat);
    legL.position.set(-0.11, 0.34, 0);
    legL.castShadow = true;
    const legR = new THREE.Mesh(legGeom, bodyMat);
    legR.position.set(0.11, 0.34, 0);
    legR.castShadow = true;
    group.add(legL, legR);

    // Right Arm + Curved Katana Sword
    const rArmPivot = new THREE.Group();
    rArmPivot.position.set(-0.27, 1.15, 0);
    const rArmMesh = new THREE.Mesh(armGeom, bodyMat);
    rArmMesh.position.y = -0.2;
    rArmPivot.add(rArmMesh);

    const swordGroup = new THREE.Group();
    swordGroup.position.set(0, -0.4, 0.08);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 6), hiltMat);
    grip.rotation.x = Math.PI * 0.5;
    grip.position.z = -0.06;
    const tsuba = new THREE.Mesh(tsubaGeom, trimMat);
    tsuba.rotation.x = Math.PI * 0.5;
    tsuba.position.z = 0.05;
    const katanaBladeMat = bladeMat.clone();
    const blade = new THREE.Mesh(bladeGeom, katanaBladeMat);
    blade.position.set(0, 0.02, 0.52);
    swordGroup.add(grip, tsuba, blade);
    swordGroup.visible = s.style === 'sword' || s.style === 'hybrid';
    rArmPivot.add(swordGroup);
    group.add(rArmPivot);

    // Left Arm + Ornate Yumi Bow + Nocked Arrow
    const lArmPivot = new THREE.Group();
    lArmPivot.position.set(0.27, 1.15, 0);
    const lArmMesh = new THREE.Mesh(armGeom, bodyMat);
    lArmMesh.position.y = -0.2;
    lArmPivot.add(lArmMesh);

    const bowGroup = new THREE.Group();
    bowGroup.position.set(0, -0.38, 0.14);
    const bowArc = new THREE.Mesh(bowLimbGeom, bowWoodMat);
    bowArc.rotation.y = Math.PI * 0.5;
    bowArc.rotation.z = -Math.PI * 0.56;
    const bowArrow = new THREE.Mesh(arrowShaftGeom, arrowGlowMat);
    bowArrow.position.z = 0.22;
    bowArrow.visible = false;
    bowGroup.add(bowArc, bowArrow);
    bowGroup.visible = s.style === 'bow' || s.style === 'hybrid';
    lArmPivot.add(bowGroup);
    group.add(lArmPivot);

    const splatRingMat = new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
    const splatRing = new THREE.Mesh(ringGeom, splatRingMat);
    splatRing.position.y = 1.6;
    splatRing.visible = false;
    group.add(splatRing);

    const resolvedModelType = s.modelType || (s.style === 'bow' ? 'archer' : s.style === 'hybrid' ? 'fallen' : 'samurai');
    const modelWrap = new THREE.Group();
    group.add(modelWrap);

    const placeholderParts = [torso, head, shL, shR, legL, legR, rArmPivot, lArmPivot];
    const handle = {
      group,
      torso,
      legL,
      legR,
      rArmPivot,
      lArmPivot,
      swordGroup,
      bowGroup,
      bowArrow,
      katanaBladeMat,
      eCoreMat,
      splatRing,
      modelVisual: modelWrap,
      hasGlbVisual: false,
      mixer: null,
      actions: {},
      activeAnim: '',
      deathTimer: 0,
    };

    loadEnemyModelAsset(resolvedModelType).then((asset) => {
      if (!asset || !group.parent) return;
      const obj = asset.hasSkin ? cloneSkinned(asset.scene) : asset.scene.clone(true);
      const scale = asset.cfg.targetHeight / asset.rawH;
      obj.scale.setScalar(scale);
      obj.rotation.y = asset.cfg.rotY || 0;
      const rotY = obj.rotation.y;
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const cx = (asset.rawCx * cosR + asset.rawCz * sinR) * scale;
      const cz = (-asset.rawCx * sinR + asset.rawCz * cosR) * scale;
      obj.position.set(-cx, -asset.rawMinY * scale, -cz);
      obj.updateMatrixWorld(true);
      modelWrap.add(obj);
      handle.hasGlbVisual = true;
      for (const p of placeholderParts) p.visible = false;

      // Setup skeletal AnimationMixer & actions (Idle, Walk, Run, Slash/Draw/Aim/Release, Hit, Death)
      if (asset.animations && asset.animations.length > 0) {
        const mixer = new THREE.AnimationMixer(obj);
        const actions = {};
        for (const clip of asset.animations) {
          const act = mixer.clipAction(clip);
          if (/death/i.test(clip.name)) {
            act.setLoop(THREE.LoopOnce, 1);
            act.clampWhenFinished = true;
          } else if (/slash|kick|release|hit/i.test(clip.name)) {
            act.setLoop(THREE.LoopOnce, 1);
            act.clampWhenFinished = true;
          }
          actions[clip.name.toLowerCase()] = act;
        }
        handle.mixer = mixer;
        handle.actions = actions;
        const initAct = actions.idle || Object.values(actions)[0];
        if (initAct) {
          initAct.play();
          handle.activeAnim = 'idle';
          mixer.update(Math.random() * 0.8);
        }
      }

      // Small hovering status crest above enemy crown (clean telegraph without floating sticks!)
      visor.visible = true;
      visor.position.set(0, asset.cfg.targetHeight + 0.16, 0.0);
      visor.scale.set(0.46, 0.46, 0.46);
    });

    enemyGroup.add(group);
    return handle;
  }

  function playEnemyAnim(e, stateName, speed = 1.0, fade = 0.14) {
    if (!e.mixer || !e.actions) return;
    const key = stateName.toLowerCase();
    const next =
      e.actions[key] ||
      (key === 'slash' ? e.actions.kick : null) ||
      (key === 'draw' ? e.actions.aim : null) ||
      (key === 'run' ? e.actions.walk : null) ||
      e.actions.idle;
    if (!next) return;
    if (e.activeAnim === key) {
      next.timeScale = speed;
      return;
    }
    const prev = e.actions[e.activeAnim];
    e.activeAnim = key;
    next.reset();
    next.timeScale = speed;
    next.play();
    if (prev && prev !== next) {
      prev.crossFadeTo(next, fade, true);
    }
  }

  function rebuildEnemiesForMap(mapId) {
    while (enemyGroup.children.length) {
      enemyGroup.remove(enemyGroup.children[0]);
    }
    enemies.length = 0;
    const list = MAP_SPECS[mapId] || MAP_SPECS.greybox;
    for (const s of list) {
      const visuals = buildBotMesh(s);
      enemies.push({
        id: s.id,
        name: s.name,
        style: s.style,
        spawn: { ...s },
        x: s.x,
        y: s.y,
        z: s.z,
        vx: 0,
        vz: 0,
        yaw: 0,
        hp: s.style === 'hybrid' ? 4 : 3,
        maxHp: s.style === 'hybrid' ? 4 : 3,
        radius: 0.42,
        staggerTimer: 0,
        splatted: false,
        alerted: false,
        flashTimer: 0,
        respawnTimer: 0,
        attackCooldown: 0.6 + Math.random() * 0.6,
        meleeWindup: 0,
        meleeSwing: 0,
        meleeHitDealt: false,
        bowDraw: 0,
        activeWeapon: s.style === 'bow' ? 'bow' : 'sword',
        patrolPhase: Math.random() * Math.PI * 2,
        ...visuals,
      });
    }
  }
  rebuildEnemiesForMap(activeMapId);

  const nearbyBotColliders = [];

  function blockedAt(x, y, z, radius) {
    const list = colliders.spatialGrid
      ? colliders.spatialGrid.query(x - radius - 0.5, z - radius - 0.5, x + radius + 0.5, z + radius + 0.5, nearbyBotColliders)
      : colliders;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.maxY <= y + 0.38 || c.minY >= y + 1.55) continue;
      if (c.type === 'box') {
        if (x + radius > c.minX && x - radius < c.maxX && z + radius > c.minZ && z - radius < c.maxZ) {
          return c;
        }
      } else if (c.type === 'cylinder') {
        const dx = x - c.cx;
        const dz = z - c.cz;
        const sr = c.radius + radius;
        if (dx * dx + dz * dz < sr * sr) return c;
      } else if (c.type === 'trimesh') {
        if (
          x + radius > c.minX &&
          x - radius < c.maxX &&
          z + radius > c.minZ &&
          z - radius < c.maxZ &&
          trimeshContainsPoint(x, y + 0.92, z, radius, c)
        ) {
          return c;
        }
      }
    }
    return null;
  }

  function hasClearShot(x0, y0, z0, x1, y1, z1) {
    const minQx = Math.min(x0, x1) - 0.5;
    const maxQx = Math.max(x0, x1) + 0.5;
    const minQz = Math.min(z0, z1) - 0.5;
    const maxQz = Math.max(z0, z1) + 0.5;
    const list = colliders.spatialGrid
      ? colliders.spatialGrid.query(minQx, minQz, maxQx, maxQz, nearbyBotColliders)
      : colliders;
    for (let s = 1; s <= 5; s++) {
      const t = s / 6;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      const pz = z0 + (z1 - z0) * t;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.type === 'box') {
          if (px >= c.minX && px <= c.maxX && py >= c.minY && py <= c.maxY && pz >= c.minZ && pz <= c.maxZ) {
            return false;
          }
        } else if (c.type === 'cylinder') {
          if (py >= c.minY && py <= c.maxY && (px - c.cx) ** 2 + (pz - c.cz) ** 2 <= c.radius * c.radius) {
            return false;
          }
        } else if (c.type === 'trimesh') {
          if (trimeshContainsPoint(px, py, pz, 0.14, c)) {
            return false;
          }
        }
      }
    }
    return true;
  }

  function defaultVisorHex(style) {
    return style === 'bow' ? 0x22d3ee : style === 'hybrid' ? 0xff9f1c : 0xff3314;
  }

  function step(dt, player, isPlayerHidden = false, combatCallbacks = null, focusX = player.x, focusZ = player.z) {
    if (!enabled) return;
    const now = performance.now() * 0.001;
    const canAttack = !!(combatCallbacks && combatCallbacks.active);

    for (const e of enemies) {
      if (e.deathTimer > 0) {
        e.deathTimer = Math.max(0, e.deathTimer - dt);
        if (e.mixer) e.mixer.update(dt);
        if (e.deathTimer === 0) {
          e.group.visible = false;
        }
        continue;
      }
      if (e.respawnTimer > 0) {
        e.respawnTimer = Math.max(0, e.respawnTimer - dt);
        if (e.respawnTimer === 0) {
          e.x = e.spawn.x;
          e.y = e.spawn.y;
          e.z = e.spawn.z;
          e.vx = 0;
          e.vz = 0;
          e.hp = e.maxHp;
          e.splatted = false;
          e.staggerTimer = 0;
          e.meleeWindup = 0;
          e.meleeSwing = 0;
          e.bowDraw = 0;
          e.attackCooldown = 0.8;
          e.group.visible = true;
          e.splatRing.visible = false;
          e.bowArrow.visible = false;
          if (e.mixer) playEnemyAnim(e, 'idle', 1.0, 0.05);
        }
        continue;
      }

      // GTA-style distance AI sleep & focus-aware mesh culling beyond 68m
      const fdx = focusX - e.x;
      const fdz = focusZ - e.z;
      const fDistSq = fdx * fdx + fdz * fdz;
      const pdx = player.x - e.x;
      const pdz = player.z - e.z;
      const pDistSq = pdx * pdx + pdz * pdz;
      if (fDistSq > 68 * 68) {
        e.group.visible = false;
        continue;
      }
      e.group.visible = true;
      if (pDistSq > 80 * 80) {
        // Distant idle enemies visible to FreeCam still keep clean idle pose without full AI/physics
        if (e.mixer && e.hasGlbVisual) {
          e._animAccum = (e._animAccum || 0) + dt;
          e._lodTick = ((e._lodTick || 0) + 1) % 4;
          if (e._lodTick === 0) {
            e.mixer.update(Math.min(e._animAccum, 0.1));
            e._animAccum = 0;
          }
        }
        continue;
      }

      if (e.flashTimer > 0) {
        e.flashTimer = Math.max(0, e.flashTimer - dt);
        e.eCoreMat.emissive.setHex(e.flashTimer > 0 ? 0xffffff : e.splatted ? 0xffd166 : defaultVisorHex(e.style));
      }

      if (e.staggerTimer > 0) {
        e.staggerTimer = Math.max(0, e.staggerTimer - dt);
        e.meleeWindup = 0;
        e.meleeSwing = 0;
        e.bowDraw = 0;
        e.bowArrow.visible = false;
        if (e.staggerTimer === 0) {
          e.splatted = false;
          e.splatRing.visible = false;
          e.eCoreMat.emissive.setHex(defaultVisorHex(e.style));
        }
      }

      if (e.attackCooldown > 0) {
        e.attackCooldown = Math.max(0, e.attackCooldown - dt);
      }

      let moveSpeedVisual = 0;
      const knockSpeed = Math.hypot(e.vx, e.vz);
      if (knockSpeed > 0.2) {
        const nx = e.x + e.vx * dt;
        const nz = e.z + e.vz * dt;
        const hitWall = blockedAt(nx, e.y, nz, e.radius);

        if (hitWall) {
          if (!e.splatted && knockSpeed > 4.5) {
            e.splatted = true;
            e.staggerTimer = 1.9;
            e.splatRing.visible = true;
            e.eCoreMat.emissive.setHex(0xffd166);
            e.hp = Math.max(1, e.hp - 1);
            e.onWallSplatCallback?.(e.x, e.y + 1.0, e.z);
          }
          e.vx *= -0.2;
          e.vz *= -0.2;
        } else {
          const bounds = MAP_BOUNDS[activeMapId] || MAP_BOUNDS.greybox;
          if (nx > bounds.minX && nx < bounds.maxX && nz > bounds.minZ && nz < bounds.maxZ) {
            e.x = nx;
            e.z = nz;
          }
          const drag = Math.exp(-7.5 * dt);
          e.vx *= drag;
          e.vz *= drag;
        }
      } else if (e.staggerTimer <= 0) {
        const dx = player.x - e.x;
        const dz = player.z - e.z;
        const dy = (player.y + 0.95) - (e.y + 1.25);
        const dist = Math.hypot(dx, dz) || 0.001;
        const sightRange = e.style === 'sword' ? 14.0 : 21.0;
        const canSee = !isPlayerHidden && dist < sightRange && Math.abs(player.y - e.y) < 5.5;
        e.alerted = canSee;

        if (canSee) {
          e.yaw = Math.atan2(dx, dz);
          if (e.flashTimer <= 0) e.eCoreMat.emissive.setHex(0xff1e00);

          if (e.style === 'hybrid') {
            e.activeWeapon = dist <= 5.2 ? 'sword' : 'bow';
          } else {
            e.activeWeapon = e.style;
          }
          e.swordGroup.visible = e.style === 'sword' || (e.style === 'hybrid' && e.activeWeapon === 'sword');
          e.bowGroup.visible = e.style === 'bow' || (e.style === 'hybrid' && e.activeWeapon === 'bow');

          if (!canAttack) {
            e.meleeWindup = 0;
            e.meleeSwing = 0;
            e.bowDraw = 0;
            e.bowArrow.visible = false;
          } else if (e.activeWeapon === 'sword') {
            e.bowDraw = 0;
            e.bowArrow.visible = false;

            if (e.meleeWindup > 0) {
              e.meleeWindup = Math.max(0, e.meleeWindup - dt);
              e.katanaBladeMat.emissive.setHex(0xffaa22);
              e.katanaBladeMat.emissiveIntensity = 0.85;
              if (e.meleeWindup === 0) {
                e.meleeSwing = 0.24;
                e.meleeHitDealt = false;
              }
            } else if (e.meleeSwing > 0) {
              e.meleeSwing = Math.max(0, e.meleeSwing - dt);
              if (!e.meleeHitDealt && e.meleeSwing <= 0.16) {
                e.meleeHitDealt = true;
                if (dist <= 2.75 && Math.abs(player.y - e.y) < 2.2) {
                  combatCallbacks.onBotSwordStrike?.(e);
                }
              }
              if (e.meleeSwing === 0) {
                e.katanaBladeMat.emissive.setHex(0xff4020);
                e.katanaBladeMat.emissiveIntensity = 0.18;
              }
            } else {
              // Advance toward player while honoring tether and obstacles
              const tether = Math.hypot(e.x - e.spawn.x, e.z - e.spawn.z);
              if (dist > 1.85 && tether < 10.5) {
                const stepDist = Math.min(3.15 * dt, dist - 1.65);
                const nx = e.x + (dx / dist) * stepDist;
                const nz = e.z + (dz / dist) * stepDist;
                if (!blockedAt(nx, e.y, nz, e.radius)) {
                  e.x = nx;
                  e.z = nz;
                  moveSpeedVisual = 1.0;
                }
              }
              if (dist <= 2.4 && e.attackCooldown <= 0 && Math.abs(player.y - e.y) < 2.2) {
                e.meleeWindup = 0.38;
                e.attackCooldown = 1.45;
              }
            }
          } else {
            // Bow Combat AI: keep spacing & fire arrow with clear LOS
            e.meleeWindup = 0;
            e.meleeSwing = 0;
            if (e.bowDraw > 0) {
              e.bowDraw = Math.max(0, e.bowDraw - dt);
              e.bowArrow.visible = true;
              if (e.bowDraw === 0) {
                e.bowArrow.visible = false;
                if (hasClearShot(e.x, e.y + 1.32, e.z, player.x, player.y + 1.0, player.z)) {
                  const flightLead = Math.min(0.45, dist / 32);
                  const aimDx = player.x + (player.vx || 0) * flightLead * 0.55 - e.x;
                  const aimDz = player.z + (player.vz || 0) * flightLead * 0.55 - e.z;
                  const aimDy = dy + 0.09 * dist * 0.35; // gentle gravity arc lift
                  combatCallbacks.onBotShootArrow?.(e, aimDx, aimDy, aimDz);
                }
                e.attackCooldown = 1.9;
              }
            } else {
              const tether = Math.hypot(e.x - e.spawn.x, e.z - e.spawn.z);
              if (e.style === 'bow' && dist < 5.5 && tether < 8.5) {
                const stepDist = 2.1 * dt;
                const nx = e.x - (dx / dist) * stepDist;
                const nz = e.z - (dz / dist) * stepDist;
                if (!blockedAt(nx, e.y, nz, e.radius)) {
                  e.x = nx;
                  e.z = nz;
                  moveSpeedVisual = 0.7;
                }
              }
              if (e.attackCooldown <= 0 && hasClearShot(e.x, e.y + 1.32, e.z, player.x, player.y + 1.0, player.z)) {
                e.bowDraw = 0.72;
              }
            }
          }
        } else {
          e.meleeWindup = 0;
          e.meleeSwing = 0;
          e.bowDraw = 0;
          e.bowArrow.visible = false;
          e.katanaBladeMat.emissive.setHex(0xff4020);
          e.katanaBladeMat.emissiveIntensity = 0.18;
          if (e.style === 'hybrid') {
            e.swordGroup.visible = true;
            e.bowGroup.visible = true;
          }
          if (e.flashTimer <= 0) e.eCoreMat.emissive.setHex(defaultVisorHex(e.style));

          e.patrolPhase += dt * 1.1;
          const off = Math.sin(e.patrolPhase) * e.spawn.patrolSpan;
          const targetX = e.spawn.patrolAxis === 'x' ? e.spawn.x + off : e.spawn.x;
          const targetZ = e.spawn.patrolAxis === 'z' ? e.spawn.z + off : e.spawn.z;
          const tx = targetX - e.x;
          const tz = targetZ - e.z;
          if (Math.hypot(tx, tz) > 0.05) {
            e.x += tx * Math.min(1, dt * 1.8);
            e.z += tz * Math.min(1, dt * 1.8);
            e.yaw = Math.atan2(tx, tz);
            moveSpeedVisual = 0.55;
          }
        }
      }

      // Limb & skeletal animation update
      e.group.position.set(e.x, e.y, e.z);
      e.group.rotation.y = e.yaw;
      const walkSwing = moveSpeedVisual > 0.05 ? Math.sin(now * 9.5 + e.spawn.x) * 0.45 * moveSpeedVisual : 0;
      if (e.mixer && e.hasGlbVisual) {
        let nextClip = 'idle';
        let clipSpeed = 1.0;
        if (e.staggerTimer > 0) {
          nextClip = 'hit';
          clipSpeed = 1.15;
        } else if (e.meleeWindup > 0 || e.meleeSwing > 0) {
          nextClip = 'slash';
          clipSpeed = 1.65;
        } else if (e.bowDraw > 0) {
          nextClip = e.bowDraw > 0.25 ? 'draw' : 'aim';
          clipSpeed = 1.3;
        } else if (moveSpeedVisual > 0.75) {
          nextClip = 'run';
          clipSpeed = 1.1;
        } else if (moveSpeedVisual > 0.05) {
          nextClip = 'walk';
          clipSpeed = 1.05;
        }
        playEnemyAnim(e, nextClip, clipSpeed, 0.14);
        if (fDistSq > 42 * 42) {
          e._animAccum = (e._animAccum || 0) + dt;
          e._lodTick = ((e._lodTick || 0) + 1) % 3;
          if (e._lodTick === 0) {
            e.mixer.update(Math.min(e._animAccum, 0.08));
            e._animAccum = 0;
          }
        } else {
          e.mixer.update(Math.min(dt, 0.05));
          e._animAccum = 0;
        }
      } else {
        e.torso.rotation.x = e.splatted ? -0.32 : moveSpeedVisual * 0.12;
        e.legL.rotation.x = walkSwing;
        e.legR.rotation.x = -walkSwing;

        if (e.meleeWindup > 0) {
          const wProg = 1 - e.meleeWindup / 0.38;
          e.rArmPivot.rotation.set(-2.25 * wProg - 0.3, 0, -0.35);
        } else if (e.meleeSwing > 0) {
          const sProg = 1 - e.meleeSwing / 0.24;
          e.rArmPivot.rotation.set(-2.35 + sProg * 3.15, 0.35 * sProg, -0.2);
        } else {
          e.rArmPivot.rotation.set(-0.35 - walkSwing * 0.4, 0, -0.15);
        }
        if (e.bowDraw > 0) {
          e.lArmPivot.rotation.set(-1.42, -0.2, 0.12);
        } else {
          e.lArmPivot.rotation.set(-0.2 + walkSwing * 0.4, 0, 0.15);
        }
      }

      if (e.splatted) {
        e.splatRing.rotation.z += dt * 5;
      }
    }
  }

  /**
   * Resolves a player sword slash or arrow hit against active bots within radius.
   */
  function resolveSlash(
    playerX,
    playerY,
    playerZ,
    aimX,
    aimZ,
    radius,
    knockback,
    damage,
    isFinisherMove,
    onWallSplat,
    isStealthStrike = false
  ) {
    if (!enabled) return [];
    const hits = [];
    for (const e of enemies) {
      if (e.deathTimer > 0 || e.respawnTimer > 0) continue;
      const dist = Math.hypot(e.x - playerX, e.z - playerZ);
      if (dist > radius || Math.abs(e.y - playerY) > 2.2) continue;

      e.onWallSplatCallback = onWallSplat;
      e.flashTimer = 0.14;

      let kx = e.x - playerX;
      let kz = e.z - playerZ;
      const kl = Math.hypot(kx, kz) || 1;
      kx = (kx / kl) * 0.65 + aimX * 0.35;
      kz = (kz / kl) * 0.65 + aimZ * 0.35;
      const kLen = Math.hypot(kx, kz) || 1;
      e.vx = (kx / kLen) * knockback;
      e.vz = (kz / kLen) * knockback;

      const stealthKill = isStealthStrike && !e.alerted;
      const finisher =
        stealthKill ||
        e.splatted ||
        e.hp - damage <= 0 ||
        (isFinisherMove && e.hp <= damage + 1);
      e.hp -= damage;

      if (finisher || e.hp <= 0) {
        e.deathTimer = e.mixer && e.actions?.death ? 1.4 : 0.0;
        e.respawnTimer = 8.0;
        if (e.deathTimer > 0) {
          playEnemyAnim(e, 'death', 1.1, 0.08);
        } else {
          e.group.visible = false;
        }
        e.splatRing.visible = false;
        e.bowArrow.visible = false;
        hits.push({ enemy: e, finisher: true, stealthKill, x: e.x, y: e.y + 1.0, z: e.z });
      } else {
        e.staggerTimer = Math.max(e.staggerTimer, 0.45);
        hits.push({ enemy: e, finisher: false, stealthKill: false, x: e.x, y: e.y + 1.0, z: e.z });
      }
    }
    return hits;
  }

  function setEnabled(v) {
    enabled = !!v;
    enemyGroup.visible = enabled;
  }

  function setActiveMap(mapId) {
    activeMapId = mapId === 'samurai' ? 'samurai' : 'greybox';
    rebuildEnemiesForMap(activeMapId);
  }

  function setPrewarmVisible(active) {
    for (const e of enemies) {
      if (active) {
        e._pwVis = e.group.visible;
        e.group.visible = true;
      } else if (e._pwVis !== undefined) {
        e.group.visible = e._pwVis;
        delete e._pwVis;
      }
    }
  }

  return {
    enemies,
    step,
    resolveSlash,
    setEnabled,
    setActiveMap,
    setPrewarmVisible,
    isReady: () => enemyModelsSettled >= ENEMY_MODEL_COUNT && enemies.every((e) => e.hasGlbVisual),
    getTextures: () => enemyAssetTextures,
  };
}
