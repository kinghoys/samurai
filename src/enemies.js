import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WEAPONS } from './weapons.js';
import { buildDownloadedWeaponMesh, buildMythicalBow, ensureWeaponModel, onWeaponModelReady } from './weaponModels.js';
import { trimeshContainsPoint } from './meshCollider.js';
import { buildFbxRigInstance, ENEMY_COMBAT_PROFILES, preloadFbxCharacter } from './fbxCharacters.js';

const ENEMY_MELEE_POOL = ['katana', 'twin', 'odachi', 'estoc', 'axe', 'hammer', 'saber', 'mace'];

/**
 * Default Armored Samurai & Greybox Sentinel Combat Bots:
 * - 'sword': Melee Sentinel holding a randomly rolled 3D weapon (Katana, Twin Daggers, Odachi, Estoc, Battle Axe, War Hammer, Saber, or Mace).
 * - 'bow': Yumi / Golden-Bow Archer keeping ranged spacing with clear-LOS arrow volleys.
 * - 'hybrid': Sentinel Captain carrying BOTH a randomized melee weapon & Bow, swapping dynamically by range.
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
      { id: 'sam-1', name: 'War-Camp Ronin', style: 'sword', x: 2.5, y: 0.0, z: 45.0, patrolAxis: 'x', patrolSpan: 3.0 },
      { id: 'sam-2', name: 'Briar Archer', style: 'bow', x: -12.5, y: 0.0, z: 50.0, patrolAxis: 'z', patrolSpan: 2.4 },
      { id: 'sam-3', name: 'Pier Archer', style: 'bow', x: 50.0, y: 0.44, z: 17.4, patrolAxis: 'x', patrolSpan: 1.0 },
      { id: 'sam-4', name: 'Grotto Ronin', style: 'sword', x: 49.5, y: 0.0, z: -2.5, patrolAxis: 'z', patrolSpan: 2.4 },
      { id: 'sam-5', name: 'Dojo Archer', style: 'bow', x: -39.5, y: 0.0, z: 8.5, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-6', name: 'Dojo Sentinel Master', style: 'hybrid', x: -50.5, y: 0.46, z: 13.0, patrolAxis: 'z', patrolSpan: 2.4 },
      { id: 'sam-7', name: 'Gate Vanguard', style: 'sword', x: 0.0, y: 0.0, z: -48.5, patrolAxis: 'x', patrolSpan: 1.4 },
      { id: 'sam-8', name: 'Fortress Captain', style: 'hybrid', x: 3.5, y: 0.0, z: -61.0, patrolAxis: 'x', patrolSpan: 3.8 },
      { id: 'sam-9', name: 'Harbor Ronin', style: 'sword', x: 66.0, y: 0.48, z: 28.0, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-10', name: 'Corsair Captain', style: 'hybrid', x: 88.0, y: 1.61, z: 27.8, patrolAxis: 'z', patrolSpan: 2.0 },
      { id: 'sam-11', name: 'Onsen Archer', style: 'bow', x: -91.5, y: 0.06, z: 23.0, patrolAxis: 'z', patrolSpan: 2.4 },
      { id: 'sam-12', name: 'Westgate Warden', style: 'hybrid', x: -78.5, y: 0.06, z: 6.5, patrolAxis: 'z', patrolSpan: 3.2 },
      { id: 'sam-13', name: 'Observatory Sniper', style: 'bow', x: 0.0, y: 3.25, z: -116.5, patrolAxis: 'x', patrolSpan: 2.8 },
      { id: 'sam-14', name: 'Archive Temple Sentinel', style: 'hybrid', x: -34.0, y: 0.0, z: -87.5, patrolAxis: 'x', patrolSpan: 3.2 },
      { id: 'sam-15', name: 'Imperial Gate Ronin', style: 'sword', x: 138.0, y: 0.14, z: -19.0, patrolAxis: 'z', patrolSpan: 3.5 },
      { id: 'sam-16', name: 'Shogunate Captain', style: 'hybrid', x: 171.0, y: 0.34, z: -19.0, patrolAxis: 'z', patrolSpan: 2.2 },
      { id: 'sam-17', name: 'Maple Temple Guard', style: 'sword', x: -29.0, y: 0.0, z: 82.0, patrolAxis: 'x', patrolSpan: 3.6 },
      { id: 'sam-18', name: 'Port Guard Captain', style: 'hybrid', x: 56.5, y: 0.35, z: 103.5, patrolAxis: 'z', patrolSpan: 3.4 },
      { id: 'sam-19', name: 'SE Dock Captain', style: 'hybrid', x: 156.5, y: 0.44, z: 58.0, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-20', name: 'Cliff Sanctuary Warden', style: 'hybrid', x: 235.5, y: 3.6, z: 86.0, patrolAxis: 'z', patrolSpan: 3.2 },
      { id: 'sam-21', name: 'West Woodland Ronin', style: 'sword', x: -131.0, y: 0.0, z: 86.0, patrolAxis: 'z', patrolSpan: 3.2 },
      { id: 'sam-22', name: 'West Meadow Archer', style: 'bow', x: -119.0, y: 0.0, z: 96.0, patrolAxis: 'x', patrolSpan: 2.8 },
      { id: 'sam-23', name: 'Highland Chapel Captain', style: 'hybrid', x: -126.0, y: 0.35, z: -104.0, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-24', name: 'Overgrown Shrine Archer', style: 'bow', x: -90.0, y: 0.0, z: -78.0, patrolAxis: 'x', patrolSpan: 2.8 },
      { id: 'sam-25', name: 'North-East Ridge Ronin', style: 'sword', x: 77.5, y: 0.14, z: -101.0, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-26', name: 'Citadel Tenshukaku Captain', style: 'hybrid', x: 0.0, y: 0.055, z: -174.0, patrolAxis: 'x', patrolSpan: 3.6 },
      { id: 'sam-27', name: 'Citadel Budokan Archer', style: 'bow', x: -21.5, y: 0.055, z: -189.0, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-28', name: 'Citadel Armory Captain', style: 'hybrid', x: 19.0, y: 0.055, z: -189.0, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'sam-29', name: 'West Artisan Ronin', style: 'sword', x: -198.0, y: 0.06, z: 50.5, patrolAxis: 'z', patrolSpan: 3.2 },
      { id: 'sam-30', name: 'Daimyo Yashiki Captain', style: 'sword', x: 285.0, y: 0.055, z: -3.5, patrolAxis: 'x', patrolSpan: 3.4 },
      { id: 'sam-31', name: 'North Villa Bow Retainer', style: 'bow', x: 290.0, y: 0.055, z: -38.0, patrolAxis: 'z', patrolSpan: 2.8 },
      { id: 'sam-32', name: 'East Yagura Warden', style: 'hybrid', x: 274.8, y: 0.055, z: 34.5, patrolAxis: 'z', patrolSpan: 2.0 },
      { id: 'sam-33', name: 'Harbor Customs Quartermaster', style: 'sword', x: 70.0, y: 0.48, z: 152.5, patrolAxis: 'x', patrolSpan: 3.2 },
      { id: 'sam-34', name: 'Port Market Harbor Watch', style: 'bow', x: 121.0, y: 0.055, z: 141.5, patrolAxis: 'x', patrolSpan: 2.6 },
      { id: 'sam-35', name: 'West Harbour Warden', style: 'sword', x: -28.0, y: 0.055, z: 141.0, patrolAxis: 'x', patrolSpan: 3.2 },
      { id: 'sam-36', name: 'NW Mountain Captain', style: 'sword', x: -90.0, y: 0.055, z: -148.0, patrolAxis: 'z', patrolSpan: 3.4 },
      { id: 'sam-37', name: 'NE Ridge Bow Sentinel', style: 'bow', x: 82.0, y: 0.055, z: -148.0, patrolAxis: 'z', patrolSpan: 3.0 },
    ],
    test_plane: [
      { id: 'tp-ronin', name: 'Ronin Guard (Default)', style: 'sword', modelVariant: 'ninja', x: -6.5, y: 0.0, z: 0.0, patrolAxis: 'z', patrolSpan: 2.6 },
      { id: 'tp-manneq', name: 'Pre-Rigged Mannequin (Mocap)', style: 'sword', modelVariant: 'mannequin', x: 3.5, y: 0.0, z: -1.5, patrolAxis: 'z', patrolSpan: 2.4 },
      { id: 'tp-archer', name: 'Sentinel Archer (Default)', style: 'bow', modelVariant: 'ninja', x: 8.5, y: 0.0, z: -4.0, patrolAxis: 'x', patrolSpan: 2.4 },
      { id: 'tp-lion', name: 'Lion Dance Grandmaster', style: 'sword', modelVariant: 'lion_dance', x: -1.5, y: 0.0, z: -10.5, patrolAxis: 'x', patrolSpan: 3.2 },
      { id: 'tp-hellfire', name: 'Hellfire Power Armor', style: 'hybrid', modelVariant: 'hellfire', x: -9.5, y: 0.0, z: -15.5, patrolAxis: 'z', patrolSpan: 3.0 },
      { id: 'tp-titan', name: 'Warhammer Titan Boss', style: 'sword', forceWeaponId: 'hammer', modelVariant: 'warhammer_titan', x: 11.5, y: 0.0, z: -19.5, patrolAxis: 'x', patrolSpan: 3.6, hp: 14 },
    ],
  };

  const MAP_BOUNDS = {
    greybox: { minX: -28, maxX: 28, minZ: -28, maxZ: 28 },
    samurai: { minX: -238, maxX: 320, minZ: -220, maxZ: 198 },
    test_plane: { minX: -96, maxX: 96, minZ: -96, maxZ: 96 },
  };
  let activeMapId = 'samurai';
  let testAggroEnabled = false;

  // Shared PBR bot armor & weapon materials/geometries (fast instanced-friendly low draw-call footprint)
  const armorMat = new THREE.MeshStandardMaterial({ color: 0x242a34, roughness: 0.42, metalness: 0.52 });
  const archerArmorMat = new THREE.MeshStandardMaterial({ color: 0x1f3338, roughness: 0.48, metalness: 0.35 });
  const masterArmorMat = new THREE.MeshStandardMaterial({ color: 0x451a1d, roughness: 0.38, metalness: 0.55 });
  const coreMat = new THREE.MeshStandardMaterial({ color: 0xff4a2b, emissive: 0xff3314, emissiveIntensity: 0.7, roughness: 0.25 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xd8dfe8, roughness: 0.3, metalness: 0.65 });
  const hiltMat = new THREE.MeshStandardMaterial({ color: 0x2b1d14, roughness: 0.65, metalness: 0.15 });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xdde5ef, emissive: 0xff4020, emissiveIntensity: 0.18, roughness: 0.2, metalness: 0.85 });
  const bowWoodMat = new THREE.MeshStandardMaterial({ color: 0x7c4820, roughness: 0.45, metalness: 0.12 });
  const arrowGlowMat = new THREE.MeshBasicMaterial({ color: 0xff8a30 });
  const kabutoGoldMat = new THREE.MeshStandardMaterial({ color: 0xd4a437, roughness: 0.28, metalness: 0.78 });
  const jimgasaMat = new THREE.MeshStandardMaterial({ color: 0x3b2d20, roughness: 0.72, metalness: 0.08 });
  const hpBgMat = new THREE.MeshBasicMaterial({ color: 0x101419, side: THREE.DoubleSide });
  const hpFillMat = new THREE.MeshBasicMaterial({ color: 0xff4b3e, side: THREE.DoubleSide });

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
  const kabutoBrimGeom = new THREE.CylinderGeometry(0.16, 0.22, 0.07, 10, 1, true);
  const kabutoCrestGeom = new THREE.BoxGeometry(0.028, 0.13, 0.04);
  const jimgasaGeom = new THREE.ConeGeometry(0.28, 0.11, 12);
  const beltGeom = new THREE.CylinderGeometry(0.215, 0.235, 0.12, 10);
  const quiverGeom = new THREE.CylinderGeometry(0.055, 0.045, 0.46, 7);
  const sayaGeom = new THREE.CylinderGeometry(0.02, 0.02, 0.76, 6);

  // Merge static bot armor silhouettes into shared multi-material templates (cuts ~9 draw calls per bot!)
  function bakeBotTemplate(parts) {
    const geoms = [];
    const mats = [];
    const m4 = new THREE.Matrix4();
    const eul = new THREE.Euler();
    const quat = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3(1, 1, 1);
    for (const p of parts) {
      const g = p.geom.index ? p.geom.toNonIndexed() : p.geom.clone();
      pos.set(p.x || 0, p.y || 0, p.z || 0);
      eul.set(p.rx || 0, p.ry || 0, p.rz || 0);
      quat.setFromEuler(eul);
      m4.compose(pos, quat, scl);
      g.applyMatrix4(m4);
      geoms.push(g);
      mats.push(p.mat);
    }
    const merged = mergeGeometries(geoms, true);
    for (const g of geoms) g.dispose();
    return { geom: merged, mats };
  }
  const botTorsoCache = {};
  const botHeadCache = {};
  function getBotTemplates(style) {
    if (!botTorsoCache[style]) {
      const bodyMat = style === 'hybrid' ? masterArmorMat : style === 'bow' ? archerArmorMat : armorMat;
      const crestMat = style === 'hybrid' ? kabutoGoldMat : trimMat;
      const torsoParts = [
        { geom: torsoGeom, y: 0.96, mat: bodyMat },
        { geom: shoulderGeom, x: -0.27, y: 1.18, mat: trimMat },
        { geom: shoulderGeom, x: 0.27, y: 1.18, mat: trimMat },
        { geom: beltGeom, y: 0.68, mat: style === 'hybrid' ? kabutoGoldMat : trimMat },
      ];
      if (style === 'bow') {
        torsoParts.push({ geom: quiverGeom, x: -0.12, y: 1.02, z: -0.18, rz: 0.38, mat: bowWoodMat });
      } else {
        torsoParts.push({ geom: sayaGeom, x: 0.22, y: 0.72, z: -0.04, rx: 1.15, rz: -0.12, mat: hiltMat });
      }
      botTorsoCache[style] = bakeBotTemplate(torsoParts);

      const headParts = [{ geom: headGeom, y: 1.46, mat: trimMat }];
      if (style === 'bow') {
        headParts.push({ geom: jimgasaGeom, y: 1.62, mat: jimgasaMat });
      } else {
        headParts.push(
          { geom: kabutoBrimGeom, y: 1.49, z: -0.02, mat: bodyMat },
          { geom: kabutoCrestGeom, x: -0.07, y: 1.62, z: 0.11, rz: 0.45, mat: crestMat },
          { geom: kabutoCrestGeom, x: 0.07, y: 1.62, z: 0.11, rz: -0.45, mat: crestMat }
        );
      }
      botHeadCache[style] = bakeBotTemplate(headParts);
    }
    return { t: botTorsoCache[style], h: botHeadCache[style] };
  }
  const hpBarGeom = new THREE.PlaneGeometry(0.56, 0.065);
  const bladeGeom = new THREE.BoxGeometry(0.032, 0.045, 0.96);
  const tsubaGeom = new THREE.CylinderGeometry(0.075, 0.075, 0.02, 8);
  const bowLimbGeom = new THREE.TorusGeometry(0.46, 0.022, 6, 12, Math.PI * 1.12);
  const arrowShaftGeom = new THREE.CylinderGeometry(0.012, 0.012, 0.68, 5);
  arrowShaftGeom.rotateX(Math.PI * 0.5);
  const ringGeom = new THREE.RingGeometry(0.44, 0.58, 20);
  ringGeom.rotateX(-Math.PI / 2);

  function pickRandomWeaponId(style) {
    if (style === 'bow') return 'bow';
    return ENEMY_MELEE_POOL[Math.floor(Math.random() * ENEMY_MELEE_POOL.length)];
  }

  function buildProceduralWeaponFallback(wId, wMat) {
    const g = new THREE.Group();
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 6), hiltMat);
    grip.rotation.x = Math.PI * 0.5;
    grip.position.z = -0.04;
    g.add(grip);

    if (wId === 'axe') {
      const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.85, 6), bowWoodMat);
      haft.rotation.x = Math.PI * 0.5;
      haft.position.z = 0.36;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.24, 0.22), wMat);
      head.position.set(0, 0.06, 0.68);
      g.add(haft, head);
    } else if (wId === 'hammer' || wId === 'mace') {
      const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.96, 6), bowWoodMat);
      haft.rotation.x = Math.PI * 0.5;
      haft.position.z = 0.42;
      const head = new THREE.Mesh(
        wId === 'hammer' ? new THREE.BoxGeometry(0.24, 0.16, 0.16) : new THREE.OctahedronGeometry(0.11, 0),
        wMat
      );
      head.position.set(0, 0, 0.86);
      g.add(haft, head);
    } else if (wId === 'twin') {
      const guard = new THREE.Mesh(tsubaGeom, trimMat);
      guard.rotation.x = Math.PI * 0.5;
      guard.position.z = 0.05;
      const dagger = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.036, 0.46), wMat);
      dagger.position.set(0, 0.01, 0.28);
      g.add(guard, dagger);
    } else if (wId === 'odachi') {
      const guard = new THREE.Mesh(tsubaGeom, trimMat);
      guard.rotation.x = Math.PI * 0.5;
      guard.position.z = 0.06;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.055, 1.32), wMat);
      blade.position.set(0, 0.02, 0.72);
      g.add(guard, blade);
    } else {
      const guard = new THREE.Mesh(tsubaGeom, trimMat);
      guard.rotation.x = Math.PI * 0.5;
      guard.position.z = 0.05;
      const blade = new THREE.Mesh(bladeGeom, wMat);
      blade.position.set(0, 0.02, 0.52);
      g.add(guard, blade);
    }
    return g;
  }

  function attachEnemyWeaponVisuals(handle, wSpec, readyKey = null) {
    const wId = wSpec.id;
    const isMelee = handle.style !== 'bow';
    if (isMelee && wSpec.modelKey && wSpec.modelKey !== 'mythical_bow' && !handle._meleeMounted) {
      if (!readyKey || readyKey === wSpec.modelKey) {
        ensureWeaponModel(wSpec.modelKey);
        const gltfMesh = buildDownloadedWeaponMesh({ ...wSpec, targetLength: (wSpec.targetLength || 1.0) * 1.05 }, 1);
        if (gltfMesh) {
          while (handle.swordGroup.children.length) handle.swordGroup.remove(handle.swordGroup.children[0]);
          handle.swordGroup.add(gltfMesh);
          if (wId === 'twin') {
            while (handle.offhandWeaponGroup.children.length) handle.offhandWeaponGroup.remove(handle.offhandWeaponGroup.children[0]);
            handle.offhandWeaponGroup.add(gltfMesh.clone(true));
          }
          handle._meleeMounted = true;
        }
      }
    }
    if ((handle.style === 'bow' || handle.style === 'hybrid') && !handle._bowMounted) {
      if (!readyKey || readyKey === 'bow_golden') {
        ensureWeaponModel('bow_golden');
        const gltfBow = buildMythicalBow(1);
        if (gltfBow) {
          gltfBow.scale.setScalar(0.76);
          while (handle.bowGroup.children.length) handle.bowGroup.remove(handle.bowGroup.children[0]);
          handle.bowGroup.add(gltfBow);
          handle.bowGroup.add(handle.bowArrow);
          if (readyKey === 'bow_golden') handle._bowMounted = true;
        }
      }
    }
  }

  onWeaponModelReady((readyKey) => {
    for (const e of enemies) {
      if (e.weaponSpec) {
        attachEnemyWeaponVisuals(e, e.weaponSpec, readyKey);
      }
    }
  });

  function buildBotMesh(s) {
    const group = new THREE.Group();
    group.position.set(s.x, s.y, s.z);
    const capsuleGroup = new THREE.Group();
    group.add(capsuleGroup);

    const wId = s.forceWeaponId || pickRandomWeaponId(s.style);
    const wSpec = WEAPONS[wId] || WEAPONS.katana;

    const bodyMat = s.style === 'hybrid' ? masterArmorMat : s.style === 'bow' ? archerArmorMat : armorMat;
    const { t: tTmpl, h: hTmpl } = getBotTemplates(s.style);
    const torso = new THREE.Mesh(tTmpl.geom, tTmpl.mats);
    torso.castShadow = true;
    capsuleGroup.add(torso);

    const head = new THREE.Mesh(hTmpl.geom, hTmpl.mats);
    head.castShadow = false;
    capsuleGroup.add(head);

    const eCoreMat = coreMat.clone();
    if (s.style === 'bow') eCoreMat.emissive.setHex(0x22d3ee);
    else if (s.style === 'hybrid') eCoreMat.emissive.setHex(0xff9f1c);
    else eCoreMat.emissive.setHex(wSpec.edgeColor || 0xff3314);
    const visor = new THREE.Mesh(visorGeom, eCoreMat);
    visor.position.set(0, 1.46, 0.12);
    capsuleGroup.add(visor);

    const legL = new THREE.Mesh(legGeom, bodyMat);
    legL.position.set(-0.11, 0.34, 0);
    const legR = new THREE.Mesh(legGeom, bodyMat);
    legR.position.set(0.11, 0.34, 0);
    capsuleGroup.add(legL, legR);

    // Diegetic overhead HP bar (hidden cleanly at full HP, shown when damaged)
    const hpBarGroup = new THREE.Group();
    hpBarGroup.position.set(0, 1.86, 0);
    hpBarGroup.visible = false;
    const hpBg = new THREE.Mesh(hpBarGeom, hpBgMat);
    const hpFill = new THREE.Mesh(hpBarGeom, hpFillMat);
    hpFill.position.z = 0.004;
    hpBarGroup.add(hpBg, hpFill);
    group.add(hpBarGroup);

    // Right Arm + Randomized 3D Weapon (Katana, Twin Daggers, Odachi, Estoc, Battle Axe, War Hammer, Saber, or Mace)
    const rArmPivot = new THREE.Group();
    rArmPivot.position.set(-0.27, 1.15, 0);
    const rArmMesh = new THREE.Mesh(armGeom, bodyMat);
    rArmMesh.position.y = -0.2;
    rArmPivot.add(rArmMesh);

    const katanaBladeMat = bladeMat.clone();
    katanaBladeMat.emissive.setHex(wSpec.edgeColor || 0xff4020);
    const swordGroup = buildProceduralWeaponFallback(wId, katanaBladeMat);
    swordGroup.position.set(0, -0.4, 0.08);
    swordGroup.visible = s.style === 'sword' || s.style === 'hybrid';
    rArmPivot.add(swordGroup);
    capsuleGroup.add(rArmPivot);

    // Left Arm + Yumi/Golden Bow (+ optional offhand Twin Dagger!)
    const lArmPivot = new THREE.Group();
    lArmPivot.position.set(0.27, 1.15, 0);
    const lArmMesh = new THREE.Mesh(armGeom, bodyMat);
    lArmMesh.position.y = -0.2;
    lArmPivot.add(lArmMesh);

    const offhandWeaponGroup = wId === 'twin' ? buildProceduralWeaponFallback('twin', katanaBladeMat) : new THREE.Group();
    offhandWeaponGroup.position.set(0, -0.4, 0.08);
    offhandWeaponGroup.visible = wId === 'twin' && s.style === 'sword';
    lArmPivot.add(offhandWeaponGroup);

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
    capsuleGroup.add(lArmPivot);

    const splatRingMat = new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
    const splatRing = new THREE.Mesh(ringGeom, splatRingMat);
    splatRing.position.y = 1.6;
    splatRing.visible = false;
    group.add(splatRing);

    const handle = {
      group,
      capsuleGroup,
      fbxRig: null,
      _disposed: false,
      torso,
      legL,
      legR,
      rArmPivot,
      lArmPivot,
      swordGroup,
      offhandWeaponGroup,
      bowGroup,
      bowArrow,
      katanaBladeMat,
      eCoreMat,
      splatRing,
      hpBarGroup,
      hpFill,
      style: s.style,
      weaponId: wId,
      weaponName: wSpec.name,
      weaponSpec: wSpec,
      _weaponMeshMounted: false,
      deathTimer: 0,
    };

    if (attachEnemyWeaponVisuals(handle, wSpec)) {
      handle._weaponMeshMounted = true;
    }

    if (s.modelVariant && s.modelVariant !== 'ninja') {
      preloadFbxCharacter(s.modelVariant).then((proto) => {
        if (!proto || handle._disposed) return;
        const rig = buildFbxRigInstance(s.modelVariant, proto, { isEnemy: true });
        rig.setWeapon(wSpec);
        group.add(rig.root);
        capsuleGroup.visible = false;
        hpBarGroup.position.y = rig.desiredH + 0.36;
        splatRing.position.y = rig.desiredH * 0.85;
        handle.fbxRig = rig;
      }).catch(() => {});
    }

    enemyGroup.add(group);
    return handle;
  }

  function spawnEnemyRecord(s) {
    const visuals = buildBotMesh(s);
    const maxHp = s.hp || (s.style === 'hybrid' ? 4 : 3);
    const combatProfile = ENEMY_COMBAT_PROFILES[s.modelVariant] || null;
    Object.assign(visuals, {
      id: s.id,
      name: s.name,
      style: s.style,
      spawn: { ...s },
      combatProfile,
      x: s.x,
      y: s.y,
      z: s.z,
      vx: 0,
      vz: 0,
      yaw: 0,
      hp: maxHp,
      maxHp,
      radius: s.modelVariant === 'warhammer_titan' ? 0.95 : 0.42,
      staggerTimer: 0,
      splatted: false,
      alerted: false,
      flashTimer: 0,
      respawnTimer: 0,
      attackCooldown: 0.6 + Math.random() * 0.6,
      meleeWindup: 0,
      meleeSwing: 0,
      meleeHitDealt: false,
      defendTimer: 0,
      defendCooldown: 0.9 + Math.random() * 0.7,
      evadeTimer: 0,
      comboIndex: 0,
      activeAttackClip: null,
      bowDraw: 0,
      activeWeapon: s.style === 'bow' ? 'bow' : 'sword',
      patrolPhase: Math.random() * Math.PI * 2,
    });
    enemies.push(visuals);
    return visuals;
  }

  function rebuildEnemiesForMap(mapId) {
    for (const e of enemies) e._disposed = true;
    while (enemyGroup.children.length) {
      enemyGroup.remove(enemyGroup.children[0]);
    }
    enemies.length = 0;
    const list = MAP_SPECS[mapId] || MAP_SPECS.greybox;
    for (const s of list) {
      spawnEnemyRecord(s);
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

  function defaultVisorHex(e) {
    if (e.style === 'bow') return 0x22d3ee;
    if (e.style === 'hybrid') return 0xff9f1c;
    return e.weaponSpec?.edgeColor || 0xff3314;
  }

  function step(dt, player, isPlayerHidden = false, combatCallbacks = null, focusX = player.x, focusZ = player.z) {
    if (!enabled) return;
    const now = performance.now() * 0.001;
    const canAttack = !!(combatCallbacks && combatCallbacks.active);

    for (const e of enemies) {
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
          e.defendTimer = 0;
          e.defendCooldown = 1.0;
          e.evadeTimer = 0;
          e.activeAttackClip = null;
          e.bowDraw = 0;
          e.attackCooldown = 0.8;
          e.group.visible = true;
          e.splatRing.visible = false;
          e.bowArrow.visible = false;
          e.hpBarGroup.visible = false;
          e.hpFill.scale.x = 1;
          e.hpFill.position.x = 0;
        }
        continue;
      }

      // GTA-style distance AI sleep & focus-aware mesh culling beyond 70m
      const fdx = focusX - e.x;
      const fdz = focusZ - e.z;
      const fDistSq = fdx * fdx + fdz * fdz;
      const pdx = player.x - e.x;
      const pdz = player.z - e.z;
      const pDistSq = pdx * pdx + pdz * pdz;
      if (fDistSq > 58 * 58) {
        e.group.visible = false;
        continue;
      }
      e.group.visible = true;
      if (pDistSq > 68 * 68) continue;

      if (e.flashTimer > 0) {
        e.flashTimer = Math.max(0, e.flashTimer - dt);
        e.eCoreMat.emissive.setHex(e.flashTimer > 0 ? 0xffffff : e.splatted ? 0xffd166 : defaultVisorHex(e));
      }

      if (e.staggerTimer > 0) {
        e.staggerTimer = Math.max(0, e.staggerTimer - dt);
        e.meleeWindup = 0;
        e.meleeSwing = 0;
        e.defendTimer = 0;
        e.evadeTimer = 0;
        e.bowDraw = 0;
        e.bowArrow.visible = false;
        if (e.staggerTimer === 0) {
          e.splatted = false;
          e.splatRing.visible = false;
          e.eCoreMat.emissive.setHex(defaultVisorHex(e));
        }
      }

      if (e.attackCooldown > 0) {
        e.attackCooldown = Math.max(0, e.attackCooldown - dt);
      }
      if (e.defendCooldown > 0) {
        e.defendCooldown = Math.max(0, e.defendCooldown - dt);
      }
      if (e.evadeTimer > 0) {
        e.evadeTimer = Math.max(0, e.evadeTimer - dt);
      }

      let moveSpeedVisual = 0;
      const wSpec = e.weaponSpec || WEAPONS.katana;
      const reachMult = Math.max(0.88, Math.min(1.22, (wSpec.hitRadius || 2.6) / 2.6));
      const spdMult = wSpec.swingSpeedMult || 1.0;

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
        const allowAggro = activeMapId !== 'test_plane' || testAggroEnabled;
        const canSee = allowAggro && !isPlayerHidden && dist < sightRange && Math.abs(player.y - e.y) < 5.5;
        e.alerted = canSee;

        if (canSee) {
          e.yaw = Math.atan2(dx, dz);
          if (e.flashTimer <= 0) e.eCoreMat.emissive.setHex(0xff1e00);

          if (e.style === 'hybrid') {
            e.activeWeapon = dist <= 5.2 ? 'sword' : 'bow';
          } else {
            e.activeWeapon = e.style;
          }
          const usingMelee = e.activeWeapon === 'sword';
          e.swordGroup.visible = usingMelee;
          e.offhandWeaponGroup.visible = usingMelee && e.weaponId === 'twin';
          e.bowGroup.visible = e.style === 'bow' || (e.style === 'hybrid' && e.activeWeapon === 'bow');

          if (!canAttack) {
            e.meleeWindup = 0;
            e.meleeSwing = 0;
            e.defendTimer = 0;
            e.bowDraw = 0;
            e.bowArrow.visible = false;
          } else if (usingMelee) {
            e.bowDraw = 0;
            e.bowArrow.visible = false;
            const prof = e.combatProfile;

            if (e.defendTimer > 0) {
              e.defendTimer = Math.max(0, e.defendTimer - dt);
              e.eCoreMat.emissive.setHex(0x38bdf8);
              e.katanaBladeMat.emissive.setHex(0x38bdf8);
              e.katanaBladeMat.emissiveIntensity = 0.72;
              if (e.defendTimer === 0) {
                e.katanaBladeMat.emissive.setHex(wSpec.edgeColor || 0xff4020);
                e.katanaBladeMat.emissiveIntensity = 0.18;
              }
            } else if (e.meleeWindup > 0) {
              e.meleeWindup = Math.max(0, e.meleeWindup - dt);
              e.katanaBladeMat.emissive.setHex(0xffaa22);
              e.katanaBladeMat.emissiveIntensity = 0.85;
              if (e.meleeWindup === 0) {
                const swingDur = prof ? prof.attackDuration / Math.min(1.25, spdMult) : 0.24 / Math.min(1.25, spdMult);
                e.meleeSwing = swingDur;
                e.meleeHitDealt = false;
                if (!e.activeAttackClip && prof?.attackClips?.length) {
                  e.activeAttackClip = prof.attackClips[e.comboIndex % prof.attackClips.length];
                }
                e.comboIndex += 1;
              }
            } else if (e.meleeSwing > 0) {
              e.meleeSwing = Math.max(0, e.meleeSwing - dt);
              const hitTriggerAt = prof ? (prof.attackDuration * 0.55) / Math.min(1.25, spdMult) : 0.16;
              if (!e.meleeHitDealt && e.meleeSwing <= hitTriggerAt) {
                e.meleeHitDealt = true;
                if (dist <= 2.75 * reachMult && Math.abs(player.y - e.y) < 2.2) {
                  combatCallbacks.onBotSwordStrike?.(e);
                }
              }
              if (e.meleeSwing === 0) {
                e.activeAttackClip = null;
                e.katanaBladeMat.emissive.setHex(wSpec.edgeColor || 0xff4020);
                e.katanaBladeMat.emissiveIntensity = 0.18;
              }
            } else {
              const tether = Math.hypot(e.x - e.spawn.x, e.z - e.spawn.z);
              if (dist > 1.85 && tether < 10.5) {
                const stepDist = Math.min((2.8 + 0.35 * spdMult) * dt, dist - 1.65);
                const nx = e.x + (dx / dist) * stepDist;
                const nz = e.z + (dz / dist) * stepDist;
                if (!blockedAt(nx, e.y, nz, e.radius)) {
                  e.x = nx;
                  e.z = nz;
                  moveSpeedVisual = 1.0;
                }
              }
              if (dist <= 3.7 && e.defendCooldown <= 0 && e.attackCooldown > 0.2 && Math.abs(player.y - e.y) < 2.2) {
                e.defendTimer = prof?.defendDuration || 0.62;
                e.defendCooldown = prof?.defendCooldown || 2.6;
                if (prof?.defendStyle === 'tactical_dodge') {
                  e.vx = -(dx / dist) * 4.4;
                  e.vz = -(dz / dist) * 4.4;
                  e.evadeTimer = 0.36;
                } else if (prof?.defendStyle === 'parry_dodge' && e.comboIndex % 2 === 1) {
                  const sideSign = e.comboIndex % 4 === 1 ? 1 : -1;
                  e.vx = -(dz / dist) * 4.6 * sideSign;
                  e.vz = (dx / dist) * 4.6 * sideSign;
                  e.evadeTimer = 0.42;
                }
              } else if (dist <= 2.4 * reachMult && e.attackCooldown <= 0 && Math.abs(player.y - e.y) < 2.2) {
                e.activeAttackClip = prof?.attackClips?.length ? prof.attackClips[e.comboIndex % prof.attackClips.length] : null;
                e.meleeWindup = 0.38 / Math.max(0.75, spdMult);
                e.attackCooldown = 1.45 / Math.max(0.75, spdMult);
              }
            }
          } else {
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
                  const aimDy = dy + 0.09 * dist * 0.35;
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
          e.katanaBladeMat.emissive.setHex(wSpec.edgeColor || 0xff4020);
          e.katanaBladeMat.emissiveIntensity = 0.18;
          if (e.style === 'hybrid') {
            e.swordGroup.visible = true;
            e.offhandWeaponGroup.visible = e.weaponId === 'twin';
            e.bowGroup.visible = true;
          }
          if (e.flashTimer <= 0) e.eCoreMat.emissive.setHex(defaultVisorHex(e));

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

      // Crisp articulated Sentinel mannequin or rigged FBX animation
      e.group.position.set(e.x, e.y, e.z);
      e.group.rotation.y = e.yaw;
      if (e.fbxRig) {
        const prof = e.combatProfile;
        if (e.meleeSwing > 0 && !e._fbxSwung) {
          e._fbxSwung = true;
          const dur = prof ? prof.attackDuration / Math.min(1.25, spdMult) : 0.28 / Math.min(1.25, spdMult);
          e.fbxRig.triggerSwing(e.weaponSpec?.style || 'sword', (e.comboIndex % 3) + 1, dur, spdMult, e.activeAttackClip);
        } else if (e.meleeSwing <= 0) {
          e._fbxSwung = false;
        }
        e.fbxRig.update(dt, {
          horizSpeed: moveSpeedVisual * 5.2,
          maxRunSpeed: 5.5,
          grounded: true,
          dashing: moveSpeedVisual > 0.85,
          stance: 'stand',
          mode: 'ground',
          bowDraw: e.bowDraw > 0 ? { drawing: true, charge: Math.min(1, 1 - e.bowDraw / 0.72) } : null,
          defending: e.defendTimer > 0,
          dodging: e.evadeTimer > 0,
          hitStagger: e.staggerTimer > 0,
          guarding: e.defendTimer > 0 || e.meleeWindup > 0,
          idleClip: prof?.idleClip,
          walkClip: prof?.walkClip,
          runClip: prof?.runClip,
          defendClip: prof?.defendClip,
          dodgeClip: prof?.dodgeClip,
          hitClip: prof?.hitClip,
        });
      } else {
        const walkSwing = moveSpeedVisual > 0.05 ? Math.sin(now * 9.5 + e.spawn.x) * 0.45 * moveSpeedVisual : 0;
        e.torso.rotation.x = e.splatted ? -0.32 : moveSpeedVisual * 0.12;
        e.legL.rotation.x = walkSwing;
        e.legR.rotation.x = -walkSwing;

        if (e.defendTimer > 0) {
          if (e.weaponId === 'hammer' || e.weaponId === 'axe' || e.weaponId === 'mace') {
            e.rArmPivot.rotation.set(-1.75, 0.42, -0.55);
            e.lArmPivot.rotation.set(-1.55, -0.45, 0.42);
          } else if (e.weaponId === 'twin') {
            e.rArmPivot.rotation.set(-1.2, 0.72, -0.35);
            e.lArmPivot.rotation.set(-1.2, -0.72, 0.35);
          } else {
            e.rArmPivot.rotation.set(-1.15, 0.58, -0.22);
            e.lArmPivot.rotation.set(-0.85, -0.35, 0.2);
          }
        } else if (e.meleeWindup > 0) {
          const wProg = 1 - e.meleeWindup / (0.38 / Math.max(0.75, spdMult));
          e.rArmPivot.rotation.set(-2.25 * wProg - 0.3, 0, -0.35);
          if (e.weaponId === 'twin') e.lArmPivot.rotation.set(-1.8 * wProg - 0.25, 0, 0.32);
        } else if (e.meleeSwing > 0) {
          const sProg = 1 - e.meleeSwing / (0.24 / Math.min(1.25, spdMult));
          e.rArmPivot.rotation.set(-2.35 + sProg * 3.15, 0.35 * sProg, -0.2);
          if (e.weaponId === 'twin') e.lArmPivot.rotation.set(-1.95 + sProg * 2.8, -0.3 * sProg, 0.2);
        } else {
          e.rArmPivot.rotation.set(-0.58 - walkSwing * 0.35, 0.14, -0.20);
          if (e.bowDraw > 0) {
            e.lArmPivot.rotation.set(-1.42, -0.2, 0.12);
          } else {
            e.lArmPivot.rotation.set(-0.2 + walkSwing * 0.4, 0, 0.15);
          }
        }
      }

      if (e.hp < e.maxHp) {
        e.hpBarGroup.visible = true;
        const pct = Math.max(0.05, e.hp / e.maxHp);
        e.hpFill.scale.x = pct;
        e.hpFill.position.x = -(1 - pct) * 0.28;
      } else {
        e.hpBarGroup.visible = false;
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
      if (e.respawnTimer > 0) continue;
      const dist = Math.hypot(e.x - playerX, e.z - playerZ);
      if (dist > radius || Math.abs(e.y - playerY) > 2.2) continue;

      e.onWallSplatCallback = onWallSplat;
      e.flashTimer = 0.14;

      let kx = e.x - playerX;
      let kz = e.z - playerZ;
      const kl = Math.hypot(kx, kz) || 1;
      const toPlayerDot = ((-kx / kl) * Math.sin(e.yaw) + (-kz / kl) * Math.cos(e.yaw));
      const isFrontal = toPlayerDot > -0.25;

      if (e.defendTimer > 0 && !isStealthStrike && !isFinisherMove && isFrontal) {
        const chipDmg = Math.round(damage * (e.combatProfile?.chipScale ?? 0.25));
        e.hp = Math.max(1, e.hp - chipDmg);
        e.vx = (kx / kl) * knockback * 0.35;
        e.vz = (kz / kl) * knockback * 0.35;
        e.defendTimer = 0;
        e.activeAttackClip = e.combatProfile?.counterClip || null;
        e.meleeWindup = 0.14;
        e.attackCooldown = 0.65;
        e.eCoreMat.emissive.setHex(0x38bdf8);
        hits.push({
          enemy: e,
          blocked: true,
          counterStyle: e.combatProfile?.defendStyle || 'ronin_parry',
          finisher: false,
          stealthKill: false,
          x: e.x,
          y: e.y + 1.0,
          z: e.z,
        });
        continue;
      }

      const guardBroken = e.defendTimer > 0 && isFinisherMove;
      if (guardBroken) e.defendTimer = 0;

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
        e.respawnTimer = 8.0;
        e.group.visible = false;
        e.splatRing.visible = false;
        e.bowArrow.visible = false;
        hits.push({ enemy: e, finisher: true, guardBroken, stealthKill, x: e.x, y: e.y + 1.0, z: e.z });
      } else {
        e.staggerTimer = Math.max(e.staggerTimer, guardBroken ? 1.05 : 0.45);
        hits.push({ enemy: e, finisher: false, guardBroken, stealthKill: false, x: e.x, y: e.y + 1.0, z: e.z });
      }
    }
    return hits;
  }

  function setEnabled(v) {
    enabled = !!v;
    enemyGroup.visible = enabled;
  }

  function setActiveMap(mapId) {
    activeMapId = mapId === 'samurai' ? 'samurai' : mapId === 'test_plane' ? 'test_plane' : 'greybox';
    rebuildEnemiesForMap(activeMapId);
  }

  function setTestAggro(v) {
    testAggroEnabled = !!v;
  }

  function spawnTestEnemy(modelVariant = 'ninja', style = 'sword', x = 0, z = -4) {
    const id = `tp-custom-${Date.now()}-${Math.floor(Math.random() * 999)}`;
    return spawnEnemyRecord({
      id,
      name: `${modelVariant} Bot`,
      style,
      modelVariant,
      forceWeaponId: modelVariant === 'warhammer_titan' ? 'hammer' : undefined,
      x,
      y: 0,
      z,
      patrolAxis: 'x',
      patrolSpan: 2.8,
      hp: modelVariant === 'warhammer_titan' ? 12 : 4,
    });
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
    setTestAggro,
    getTestAggro: () => testAggroEnabled,
    spawnTestEnemy,
    isReady: () => true,
    getDiag: () => ({
      settled: 1,
      totalModels: 1,
      withVisual: enemies.length,
      totalEnemies: enemies.length,
      weapons: enemies.map((e) => `${e.id}:${e.weaponId}`).slice(0, 12),
      styles: enemies.map((e) => ({
        id: e.id,
        model: e.spawn.modelVariant || 'ninja',
        acting: e.combatProfile?.label || `${e.style}:${e.weaponId}`,
        defend: e.combatProfile?.defendLabel || 'Chudan Guard',
        activeClip: e.fbxRig?.activeClipName || null,
        defending: e.defendTimer > 0,
      })),
      missing: [],
    }),
    getTextures: () => [],
  };
}
