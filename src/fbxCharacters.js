import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { WEAPONS } from './weapons.js';
import { buildDownloadedWeaponMesh, buildMythicalBow, ensureWeaponModel } from './weaponModels.js';

export const CHARACTER_VARIANTS = [
  { id: 'ninja', label: 'Shadow Ninja', shortLabel: 'NINJA', playerHeight: 1.75, enemyHeight: 1.78, camLift: 0.0 },
  { id: 'lion_dance', label: 'Lion Dance Grandmaster', shortLabel: 'LION', playerHeight: 1.94, enemyHeight: 2.05, camLift: 0.14 },
  { id: 'hellfire', label: 'Hellfire Power Armor', shortLabel: 'HELLFIRE', playerHeight: 2.06, enemyHeight: 2.15, camLift: 0.22 },
  { id: 'warhammer_titan', label: 'Warhammer Titan', shortLabel: 'TITAN', playerHeight: 2.95, enemyHeight: 4.8, camLift: 0.65 },
  { id: 'mannequin', label: 'Pre-Rigged Mannequin', shortLabel: 'MANNEQ', playerHeight: 1.80, enemyHeight: 1.82, camLift: 0.02 },
];

export function getCharacterVariantInfo(id) {
  return CHARACTER_VARIANTS.find((v) => v.id === id) || CHARACTER_VARIANTS[0];
}

let globalAnimMode = 'mocap'; // 'mocap' (KayKit Rig_Medium clips) | 'procedural'
export function setGlobalAnimMode(mode) {
  globalAnimMode = mode === 'procedural' ? 'procedural' : 'mocap';
  return globalAnimMode;
}
export function getGlobalAnimMode() {
  return globalAnimMode;
}

const gltfLoader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();
const textureCache = new Map();
const protoCache = new Map();
let _prewarmRenderer = null;
let _prewarmScene = null;
let _prewarmCamera = null;

export function setFbxCompileContext(renderer, scene, camera) {
  _prewarmRenderer = renderer || null;
  _prewarmScene = scene || null;
  _prewarmCamera = camera || null;
}

function loadTex(url, isSrgb = true) {
  const key = `${url}|${isSrgb ? 1 : 0}`;
  if (textureCache.has(key)) return textureCache.get(key);
  const t = texLoader.load(url, (loaded) => {
    if (_prewarmRenderer?.initTexture && !loaded.__gpuReady) {
      try {
        _prewarmRenderer.initTexture(loaded);
        loaded.__gpuReady = true;
      } catch {}
    }
  });
  t.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  textureCache.set(key, t);
  return t;
}

// =========================================================================
// Shared Pre-Made Motion-Captured Animation Library (KayKit Rig_Medium_*.glb)
// Samples clips relative to KayKit's T-Pose bind quaternions so ANY character
// rig (regardless of A-pose or bone roll) receives exact world-space motion!
// =========================================================================
const KAYKIT_BONE_MAP = {
  hips: 'hips',
  spine: 'spine',
  chest: 'chest',
  head: 'head',
  upperArmL: 'upperarml',
  forearmL: 'lowerarml',
  wristL: 'wristl',
  upperArmR: 'upperarmr',
  forearmR: 'lowerarmr',
  wristR: 'wristr',
  thighL: 'upperlegl',
  kneeL: 'lowerlegl',
  ankleL: 'footl',
  thighR: 'upperlegr',
  kneeR: 'lowerlegr',
  ankleR: 'footr',
};
const KAYKIT_SLOTS = Object.keys(KAYKIT_BONE_MAP);
const WANTED_KAYKIT_CLIPS = new Set([
  'Idle_A',
  'Walking_A',
  'Running_A',
  'Running_B',
  'Jump_Idle',
  'Crouching',
  'Dodge_Backward',
  'Dodge_Left',
  'Dodge_Right',
  'Melee_1H_Attack_Slice_Diagonal',
  'Melee_1H_Attack_Slice_Horizontal',
  'Melee_1H_Attack_Chop',
  'Melee_1H_Attack_Jump_Chop',
  'Melee_1H_Attack_Stab',
  'Melee_2H_Idle',
  'Melee_2H_Attack_Chop',
  'Melee_2H_Attack_Slice',
  'Melee_2H_Attack_Spin',
  'Melee_2H_Attack_Spinning',
  'Melee_2H_Attack_Stab',
  'Melee_Dualwield_Attack_Chop',
  'Melee_Dualwield_Attack_Slice',
  'Melee_Dualwield_Attack_Stab',
  'Melee_Unarmed_Idle',
  'Melee_Unarmed_Attack_Kick',
  'Melee_Unarmed_Attack_Punch_A',
  'Melee_Block',
  'Melee_Block_Attack',
  'Melee_Block_Hit',
  'Melee_Blocking',
  'Ranged_Bow_Idle',
  'Ranged_Bow_Aiming_Idle',
  'Ranged_Bow_Release',
  'Hit_A',
]);

// Quaternius Universal Animation Library 1 & 2 (Unreal-Godot Mannequin standard rig)
const UAL_BONE_MAP = {
  hips: 'pelvis',
  spine: 'spine_01',
  chest: 'spine_03',
  neck: 'neck_01',
  head: 'Head',
  upperArmL: 'upperarm_l',
  forearmL: 'lowerarm_l',
  wristL: 'hand_l',
  upperArmR: 'upperarm_r',
  forearmR: 'lowerarm_r',
  wristR: 'hand_r',
  thighL: 'thigh_l',
  kneeL: 'calf_l',
  ankleL: 'foot_l',
  thighR: 'thigh_r',
  kneeR: 'calf_r',
  ankleR: 'foot_r',
};
const WANTED_UAL_CLIPS = new Set([
  'Idle_Loop',
  'Idle_FoldArms_Loop',
  'Idle_Shield_Loop',
  'Idle_Shield_Break',
  'Walk_Formal_Loop',
  'Jog_Fwd_Loop',
  'Sprint_Loop',
  'Sword_Idle',
  'Sword_Attack',
  'Sword_Block',
  'Sword_Dash',
  'Sword_Heavy_Combo',
  'Sword_Regular_A',
  'Sword_Regular_B',
  'Sword_Regular_C',
  'Sword_Regular_Combo',
  'Shield_Dash',
  'Shield_OneShot',
  'Melee_Hook',
  'TreeChopping_Loop',
  'Punch_Jab',
  'Punch_Cross',
  'Roll',
  'OverhandThrow',
  'Hit_Chest',
  'Hit_Head',
  'Hit_Knockback',
  'NinjaJump_Idle_Loop',
  'Zombie_Idle_Loop',
  'Zombie_Walk_Fwd_Loop',
  'Zombie_Scratch',
]);

/**
 * Exclusive acting (attack/movement) & defending (parry/shield/dodge) styles
 * assigned per enemy archetype so no two character types fight or guard alike.
 */
export const ENEMY_COMBAT_PROFILES = {
  lion_dance: {
    label: 'Acrobatic Sword Master',
    defendLabel: 'Katana Cross-Parry & Roll',
    defendStyle: 'parry_dodge',
    idleClip: 'Sword_Idle',
    walkClip: 'Walk_Formal_Loop',
    runClip: 'Sprint_Loop',
    attackClips: ['Sword_Regular_Combo', 'Sword_Regular_A', 'Sword_Regular_B', 'Sword_Regular_C', 'Sword_Dash', 'Melee_2H_Attack_Spin'],
    defendClip: 'Sword_Block',
    counterClip: 'Melee_Block_Attack',
    dodgeClip: 'Roll',
    hitClip: 'Hit_Head',
    guardBreakClip: 'Hit_Head',
    attackDuration: 0.62,
    defendDuration: 0.72,
    defendCooldown: 2.3,
    chipScale: 0.25,
  },
  hellfire: {
    label: 'Armored Juggernaut',
    defendLabel: 'Fortress Shield-Wall & Bash',
    defendStyle: 'fortress_guard',
    idleClip: 'Idle_Shield_Loop',
    walkClip: 'Walking_A',
    runClip: 'Jog_Fwd_Loop',
    attackClips: ['Sword_Heavy_Combo', 'TreeChopping_Loop', 'Shield_Dash', 'OverhandThrow'],
    defendClip: 'Melee_Blocking',
    counterClip: 'Shield_OneShot',
    dodgeClip: 'Melee_Block_Hit',
    hitClip: 'Melee_Block_Hit',
    guardBreakClip: 'Idle_Shield_Break',
    attackDuration: 0.74,
    defendDuration: 1.05,
    defendCooldown: 2.1,
    chipScale: 0.0,
  },
  warhammer_titan: {
    label: 'Colossal Titan Berserker',
    defendLabel: 'Titan Braced Poise & Hook',
    defendStyle: 'titan_brace',
    idleClip: 'Zombie_Idle_Loop',
    walkClip: 'Zombie_Walk_Fwd_Loop',
    runClip: 'Running_B',
    attackClips: ['Melee_Hook', 'Sword_Heavy_Combo', 'Melee_2H_Attack_Chop', 'Melee_2H_Attack_Spinning', 'Zombie_Scratch'],
    defendClip: 'Melee_2H_Idle',
    counterClip: 'Melee_Hook',
    dodgeClip: 'Hit_Knockback',
    hitClip: 'Hit_Knockback',
    guardBreakClip: 'Hit_Knockback',
    attackDuration: 0.78,
    defendDuration: 0.85,
    defendCooldown: 2.8,
    chipScale: 0.5,
  },
  mannequin: {
    label: 'Disciplined Duelist & Brawler',
    defendLabel: 'Tactical Guard & Backstep',
    defendStyle: 'tactical_dodge',
    idleClip: 'Idle_FoldArms_Loop',
    walkClip: 'Walking_A',
    runClip: 'Running_A',
    attackClips: ['Punch_Jab', 'Punch_Cross', 'Melee_Unarmed_Attack_Kick', 'Sword_Attack', 'Melee_1H_Attack_Stab', 'Melee_Dualwield_Attack_Slice'],
    defendClip: 'Melee_Block',
    counterClip: 'Sword_Dash',
    dodgeClip: 'Dodge_Backward',
    hitClip: 'Hit_Chest',
    guardBreakClip: 'Hit_Chest',
    attackDuration: 0.56,
    defendDuration: 0.65,
    defendCooldown: 2.2,
    chipScale: 0.35,
  },
};

const LIMB_CHILD_MAP = {
  upperArmL: 'forearmL',
  forearmL: 'wristL',
  upperArmR: 'forearmR',
  forearmR: 'wristR',
};
const PARENT_SLOT = {
  spine: 'hips',
  chest: 'spine',
  head: 'chest',
  upperArmL: 'chest',
  forearmL: 'upperArmL',
  wristL: 'forearmL',
  upperArmR: 'chest',
  forearmR: 'upperArmR',
  wristR: 'forearmR',
  thighL: 'hips',
  kneeL: 'thighL',
  ankleL: 'kneeL',
  thighR: 'hips',
  kneeR: 'thighR',
  ankleR: 'kneeR',
};

let kaykitAnimsPromise = null;
let kaykitClipBank = null;

const PRIORITY_CLIPS = new Set([
  'Idle_A', 'Walking_A', 'Running_A', 'Running_B', 'Melee_Blocking', 'Ranged_Bow_Idle', 'Ranged_Bow_Aiming_Idle',
  'Sword_Idle', 'Idle_Shield_Loop', 'Zombie_Idle_Loop', 'Idle_FoldArms_Loop', 'Walk_Formal_Loop', 'Sprint_Loop', 'Jog_Fwd_Loop',
]);

async function bakeSourceClipGroup({ gltfs, boneMap, poseName, wantedSet, fps = 24, bank, targetDirs = null }) {
  const refGltf = gltfs.find(Boolean);
  if (!refGltf) return null;
  const srcRoot = refGltf.scene;
  srcRoot.updateMatrixWorld(true);

  const srcBones = {};
  srcRoot.traverse((o) => {
    if (o.isBone && !srcBones[o.name]) srcBones[o.name] = o;
  });
  const mixer = new THREE.AnimationMixer(srcRoot);

  const poseClip = refGltf.animations.find((a) => a.name === poseName);
  if (poseClip) {
    const act = mixer.clipAction(poseClip);
    act.play();
    mixer.update(0);
    act.stop();
  }
  srcRoot.updateMatrixWorld(true);

  const rootInvQ = new THREE.Quaternion();
  srcRoot.getWorldQuaternion(rootInvQ);
  rootInvQ.invert();

  const bindWorldInv = {};
  const srcDirs = {};
  const _qW = new THREE.Quaternion();
  const _vW = new THREE.Vector3();
  const _vC = new THREE.Vector3();
  for (const slot of KAYKIT_SLOTS) {
    const b = srcBones[boneMap[slot]];
    if (!b) continue;
    b.getWorldQuaternion(_qW);
    bindWorldInv[slot] = rootInvQ.clone().multiply(_qW).invert();
  }
  for (const [slot, childSlot] of Object.entries(LIMB_CHILD_MAP)) {
    const bA = srcBones[boneMap[slot]];
    const bB = srcBones[boneMap[childSlot]];
    if (!bA || !bB) continue;
    bA.getWorldPosition(_vW);
    bB.getWorldPosition(_vC);
    _vC.sub(_vW).applyQuaternion(rootInvQ);
    if (_vC.lengthSq() > 1e-6) srcDirs[slot] = _vC.normalize().clone();
  }

  // If aligning a secondary clip pack (e.g. Quaternius UAL1/UAL2) into KayKit T-pose space,
  // bake the tiny rest-pose limb angle difference once into each bone's track.
  const qToTarget = {};
  if (targetDirs) {
    for (const slot of Object.keys(LIMB_CHILD_MAP)) {
      if (targetDirs[slot] && srcDirs[slot]) {
        qToTarget[slot] = new THREE.Quaternion().setFromUnitVectors(targetDirs[slot], srcDirs[slot]);
      }
    }
    if (qToTarget.forearmL) qToTarget.wristL = qToTarget.forearmL;
    if (qToTarget.forearmR) qToTarget.wristR = qToTarget.forearmR;
  }

  const hipsRestY = srcBones[boneMap.hips] ? (srcBones[boneMap.hips].getWorldPosition(_vW).y || 0.41) : 0.41;
  const _qAnim = new THREE.Quaternion();

  const clipList = [];
  for (const g of gltfs) {
    if (!g || !g.animations) continue;
    for (const clip of g.animations) {
      if (wantedSet.has(clip.name) && !bank[clip.name]) clipList.push(clip);
    }
  }
  // Bake core idle/locomotion clips first, then yield <= 4ms slices so main thread never hitches!
  clipList.sort((a, b) => (PRIORITY_CLIPS.has(b.name) ? 1 : 0) - (PRIORITY_CLIPS.has(a.name) ? 1 : 0));

  let sliceT0 = performance.now();
  for (const clip of clipList) {
    if (bank[clip.name]) continue;
    const dur = Math.max(0.08, clip.duration);
    const frameCount = Math.max(2, Math.round(dur * fps) + 1);
    const tracks = {};
    for (const slot of KAYKIT_SLOTS) {
      if (bindWorldInv[slot]) tracks[slot] = new Float32Array(frameCount * 4);
    }
    const hipYDelta = new Float32Array(frameCount);

    const action = mixer.clipAction(clip);
    action.reset().play();
    for (let fi = 0; fi < frameCount; fi++) {
      const t = (fi / (frameCount - 1)) * dur;
      mixer.setTime(t);
      srcRoot.updateMatrixWorld(true);
      for (const slot of KAYKIT_SLOTS) {
        const b = srcBones[boneMap[slot]];
        const inv = bindWorldInv[slot];
        if (!b || !inv) continue;
        b.getWorldQuaternion(_qW);
        _qAnim.copy(rootInvQ).multiply(_qW).multiply(inv);
        if (qToTarget[slot]) _qAnim.multiply(qToTarget[slot]);
        const off = fi * 4;
        tracks[slot][off] = _qAnim.x;
        tracks[slot][off + 1] = _qAnim.y;
        tracks[slot][off + 2] = _qAnim.z;
        tracks[slot][off + 3] = _qAnim.w;
      }
      const hb = srcBones[boneMap.hips];
      if (hb) {
        hb.getWorldPosition(_vW);
        hipYDelta[fi] = ((_vW.y - hipsRestY) / Math.max(0.1, hipsRestY)) * 0.38;
      }
    }
    action.stop();
    bank[clip.name] = { duration: dur, frameCount, tracks, hipYDelta };
    if (performance.now() - sliceT0 > 3.5) {
      await new Promise((r) => setTimeout(r, 0));
      sliceT0 = performance.now();
    }
  }
  return srcDirs;
}

export function preloadKayKitAnims() {
  if (kaykitAnimsPromise) return kaykitAnimsPromise;
  const kaykitFiles = [
    '/models/character/Rig_Medium_General.glb',
    '/models/character/Rig_Medium_MovementBasic.glb',
    '/models/character/Rig_Medium_MovementAdvanced.glb',
    '/models/character/Rig_Medium_CombatMelee.glb',
    '/models/character/Rig_Medium_CombatRanged.glb',
  ];
  const ualFiles = [
    '/models/character/UAL1_Standard.glb',
    '/models/character/UAL2_Standard.glb',
  ];
  const bank = {};
  const kkProm = Promise.all(kaykitFiles.map((u) => gltfLoader.loadAsync(u).catch(() => null)))
    .then(async (kkGltfs) => {
      const srcDirs = await bakeSourceClipGroup({
        gltfs: kkGltfs,
        boneMap: KAYKIT_BONE_MAP,
        poseName: 'T-Pose',
        wantedSet: WANTED_KAYKIT_CLIPS,
        fps: 24,
        bank,
      });
      if (!srcDirs) return null;
      bank._srcDirs = srcDirs;
      kaykitClipBank = bank;
      return srcDirs;
    });

  kaykitAnimsPromise = Promise.all([
    kkProm,
    Promise.all(ualFiles.map((u) => gltfLoader.loadAsync(u).catch(() => null))),
  ])
    .then(async ([srcDirs, ualGltfs]) => {
      if (!srcDirs) return null;
      await bakeSourceClipGroup({
        gltfs: ualGltfs,
        boneMap: UAL_BONE_MAP,
        poseName: 'A_TPose',
        wantedSet: WANTED_UAL_CLIPS,
        fps: 24,
        bank,
        targetDirs: srcDirs,
      });
      return bank;
    })
    .catch(() => null);
  return kaykitAnimsPromise;
}

const MODEL_SPECS = {
  hellfire: {
    url: '/models/characters/hellfire/Hellfire Power Armor.fbx',
    texDir: '/models/characters/hellfire/',
    boneMap: {
      hips: ['root_hips', 'pelvis'],
      spine: ['spine_lower', 'spine_middle'],
      chest: ['spine_upper'],
      neck: ['head_neck_lower'],
      head: ['head_helmet', 'head_neck_upper'],
      shoulderL: ['adj_clavicle_left'],
      upperArmL: ['arm_left_shoulder'],
      forearmL: ['arm_left_elbow'],
      wristL: ['arm_left_wrist'],
      shoulderR: ['adj_clavicle_right'],
      upperArmR: ['arm_right_shoulder'],
      forearmR: ['arm_right_elbow'],
      wristR: ['arm_right_wrist'],
      thighL: ['leg_left_thigh'],
      kneeL: ['leg_left_knee'],
      ankleL: ['leg_left_ankle'],
      thighR: ['leg_right_thigh'],
      kneeR: ['leg_right_knee'],
      ankleR: ['leg_right_ankle'],
    },
    fixMaterial(mat) {
      const n = mat.name || '';
      const stem = n.includes('Helmet')
        ? 'HellfirePAHelmet_Enclave'
        : n.includes('Neck')
          ? 'HellfirePANeck_Enclave'
          : n.includes('Leg')
            ? 'HellfirePALeg_Enclave'
            : n.includes('Torso')
              ? 'HellfirePATorso_Enclave'
              : n.includes('Arm')
                ? 'HellfirePAArm_Enclave'
                : 'PAFrame01';
      const dir = '/models/characters/hellfire/';
      mat.map = loadTex(`${dir}${stem}_D.png`, true);
      if (stem !== 'HellfirePANeck_Enclave') {
        mat.normalMap = loadTex(`${dir}${stem}_N.png`, false);
        mat.roughnessMap = loadTex(`${dir}${stem}_S.png`, false);
      }
      mat.color.setHex(0xffffff);
      mat.metalness = 0.62;
      mat.roughness = 0.48;
      mat.envMapIntensity = 0.85;
      mat.needsUpdate = true;
    },
  },
  lion_dance: {
    url: '/models/characters/lion_dance/Lion Dance Grandmaster.fbx',
    texDir: '/models/characters/lion_dance/',
    boneMap: {
      hips: ['root_hips', 'pelvis'],
      spine: ['spine_lower', 'spine_middle'],
      chest: ['chest', 'spine_upper'],
      neck: ['head_neck_lower'],
      head: ['lion-head_root', 'head_neck_upper'],
      jaw: ['lion-head_jaw'],
      shoulderL: ['arm_left_shoulder_1'],
      upperArmL: ['arm_left_shoulder_2'],
      forearmL: ['arm_left_elbow'],
      wristL: ['arm_left_wrist'],
      shoulderR: ['arm_right_shoulder_1'],
      upperArmR: ['arm_right_shoulder_2'],
      forearmR: ['arm_right_elbow'],
      wristR: ['arm_right_wrist'],
      thighL: ['leg_left_thigh'],
      kneeL: ['leg_left_knee'],
      ankleL: ['leg_left_ankle'],
      thighR: ['leg_right_thigh'],
      kneeR: ['leg_right_knee'],
      ankleR: ['leg_right_ankle'],
    },
    fixMaterial(mat) {
      const n = mat.name || '';
      const stem = n.includes('Fur')
        ? 'T_EliteBoss_Lionman_Fur'
        : n.includes('head')
          ? 'T_EliteBoss_Lionman_Variants_head'
          : n.includes('Body02')
            ? 'T_EliteBoss_Lionman_Variants_Body02'
            : 'T_EliteBoss_Lionman_Variants_Body01';
      const dir = '/models/characters/lion_dance/';
      mat.map = loadTex(`${dir}${stem}_D.png`, true);
      mat.normalMap = loadTex(`${dir}${stem}_N.png`, false);
      mat.metalnessMap = loadTex(`${dir}${stem}_M.png`, false);
      mat.roughnessMap = loadTex(`${dir}${stem}_R.png`, false);
      mat.aoMap = loadTex(`${dir}${stem}_L.png`, false);
      mat.aoMapIntensity = 0.75;
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0.0;
      mat.color.setHex(0xffffff);
      mat.metalness = n.includes('Fur') ? 0.04 : 0.48;
      mat.roughness = n.includes('Fur') ? 0.82 : 0.56;
      if (n.includes('Fur')) mat.side = THREE.DoubleSide;
      mat.needsUpdate = true;
    },
  },
  warhammer_titan: {
    url: '/models/characters/warhammer_titan/warhammer_titan.fbx',
    weaponUrl: '/models/characters/warhammer_titan/warhammer_weapon.fbx',
    texDir: '/models/characters/warhammer_titan/',
    boneMap: {
      hips: ['Hips'],
      spine: ['Spine'],
      chest: ['UpperChest', 'Chest'],
      neck: ['Neck'],
      head: ['Head'],
      shoulderL: ['Left_shoulder'],
      upperArmL: ['LeftUpperArm'],
      forearmL: ['LeftLowerArm'],
      wristL: ['LowerArm_Aux_001_L'],
      shoulderR: ['Right_shoulder'],
      upperArmR: ['RightUpperArm'],
      forearmR: ['RightLowerArm'],
      wristR: ['LowerArm_Aux_001_R'],
      thighL: ['LeftUpperLeg'],
      kneeL: ['LeftLowerLeg'],
      ankleL: ['Left_ankle'],
      thighR: ['RightUpperLeg'],
      kneeR: ['RightLowerLeg'],
      ankleR: ['Right_ankle'],
    },
    fixMaterial(mat) {
      const n = (mat.name || '').toLowerCase();
      const dir = '/models/characters/warhammer_titan/';
      let tex = 'Body_Tex.png';
      if (n.includes('mask')) {
        tex = 'Mask_Face.png';
      } else if (n.includes('eyebrow')) {
        tex = 'Eyebrows_Tex.png';
      } else if (n.includes('eye')) {
        tex = 'Eyes_Tex.png';
      } else if (n.includes('face')) {
        tex = 'Face_Tex.png';
      } else if (n.includes('weapon')) {
        tex = 'Weapon_Tex.png';
      }
      mat.map = loadTex(`${dir}${tex}`, true);
      mat.bumpMap = null;
      mat.roughnessMap = null;
      mat.color.setHex(0xffffff);
      mat.metalness = n.includes('weapon') ? 0.42 : 0.10;
      mat.roughness = n.includes('eye') ? 0.14 : 0.52;
      mat.needsUpdate = true;
    },
  },
  mannequin: {
    url: '/models/character/Mannequin_Medium.glb',
    isGlb: true,
    texDir: '/models/character/',
    boneMap: {
      hips: ['hips'],
      spine: ['spine'],
      chest: ['chest'],
      head: ['head'],
      upperArmL: ['upperarml'],
      forearmL: ['lowerarml'],
      wristL: ['wristl'],
      upperArmR: ['upperarmr'],
      forearmR: ['lowerarmr'],
      wristR: ['wristr'],
      thighL: ['upperlegl'],
      kneeL: ['lowerlegl'],
      ankleL: ['footl'],
      thighR: ['upperlegr'],
      kneeR: ['lowerlegr'],
      ankleR: ['footr'],
    },
    fixMaterial(mat) {
      mat.roughness = 0.55;
      mat.metalness = 0.25;
      mat.needsUpdate = true;
    },
  },
};

export function preloadFbxCharacter(id) {
  const spec = MODEL_SPECS[id];
  if (!spec) return Promise.resolve(null);
  if (protoCache.has(id)) return protoCache.get(id);

  preloadKayKitAnims();

  const mgr = new THREE.LoadingManager();
  mgr.setURLModifier((reqUrl) => {
    if (/\.tga$/i.test(reqUrl)) {
      const base = reqUrl.split('/').pop().replace(/\.tga$/i, '.png');
      if (/^(Body_Tex|Eyebrows_Tex|Eyes_Tex|Face_Tex|Mask_Face|Weapon_Tex)\.png$/i.test(base)) {
        return `${spec.texDir}${base}`;
      }
      return `${spec.texDir}Body_Tex.png`;
    }
    return reqUrl;
  });

  const loadMain = (spec.isGlb ? new GLTFLoader(mgr).loadAsync(spec.url).then((g) => g.scene) : new FBXLoader(mgr).loadAsync(spec.url))
    .then((rootModel) => {
      rootModel.updateMatrixWorld(true);
      let meshIdx = 0;
      rootModel.traverse((o) => {
        if (!o.isMesh) return;
        const posCount = o.geometry?.attributes?.position?.count || 0;
        const nm = (o.name || '').toLowerCase();
        // Cast shadow only from primary body silhouettes (avoids 5x-14x duplicate skinned shadow passes)
        const skipShadow = /eye|eyebrow|face|mask|fur/i.test(nm) || posCount < 450 || (id === 'hellfire' && meshIdx > 3);
        o.castShadow = !skipShadow;
        o.receiveShadow = false;
        meshIdx++;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const cloned = mats.map((m) => {
          if (!m) return m;
          const std = spec.isGlb
            ? m.clone()
            : new THREE.MeshStandardMaterial({
                name: m.name,
                color: 0xffffff,
                roughness: 0.58,
                metalness: 0.15,
              });
          spec.fixMaterial(std);
          return std;
        });
        o.material = Array.isArray(o.material) ? cloned : cloned[0];
      });
      return rootModel;
    });

  const loadExtra = spec.weaponUrl
    ? new FBXLoader(mgr).loadAsync(spec.weaponUrl).then((wFbx) => {
        // Bake SkinnedMesh into a static non-skinned Mesh normalized along +Z (grip at 0,0,0, length 1.0)
        // so cloning never keeps a detached Armature pointing at raw 4,215-unit unscaled bones!
        wFbx.updateMatrixWorld(true);
        const bakedGroup = new THREE.Group();
        const vTmp = new THREE.Vector3();
        wFbx.traverse((o) => {
          if (!o.isMesh || !o.geometry?.attributes?.position) return;
          if (o.isSkinnedMesh && o.skeleton) o.skeleton.update();
          const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
          const pos = g.attributes.position;
          for (let i = 0; i < pos.count; i++) {
            vTmp.fromBufferAttribute(pos, i);
            if (o.isSkinnedMesh) o.applyBoneTransform(i, vTmp);
            vTmp.applyMatrix4(o.matrixWorld);
            pos.setXYZ(i, vTmp.x, vTmp.y, vTmp.z);
          }
          pos.needsUpdate = true;
          g.computeVertexNormals();
          g.computeBoundingBox();
          const std = new THREE.MeshStandardMaterial({
            name: 'Weapon',
            color: 0xffffff,
            roughness: 0.36,
            metalness: 0.42,
          });
          spec.fixMaterial(std);
          const m = new THREE.Mesh(g, std);
          m.castShadow = true;
          m.receiveShadow = true;
          bakedGroup.add(m);
        });
        bakedGroup.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(bakedGroup);
        const size = box.getSize(new THREE.Vector3());
        const align = new THREE.Group();
        align.add(bakedGroup);
        if (size.y >= size.x && size.y >= size.z) align.rotation.x = Math.PI * 0.5;
        else if (size.x >= size.y && size.x >= size.z) align.rotation.y = -Math.PI * 0.5;
        align.updateMatrixWorld(true);
        const ab = new THREE.Box3().setFromObject(align);
        const asz = ab.getSize(new THREE.Vector3());
        const ac = ab.getCenter(new THREE.Vector3());
        const maxLen = Math.max(asz.z, 0.01);
        const holder = new THREE.Group();
        holder.add(align);
        align.position.set(-ac.x, -ac.y, -ab.min.z - maxLen * 0.14);
        holder.scale.setScalar(1 / maxLen);
        const wrap = new THREE.Group();
        wrap.add(holder);
        return wrap;
      }).catch(() => null)
    : Promise.resolve(null);

  const p = Promise.all([loadMain, loadExtra]).then(async ([model, titanWeapon]) => {
    const rawBox = model ? computeSkinnedBoundsY(model) : null;
    if (_prewarmRenderer?.compileAsync && _prewarmScene && _prewarmCamera && model) {
      try {
        await _prewarmRenderer.compileAsync(model, _prewarmCamera, _prewarmScene);
      } catch {}
    }
    return { spec, model, titanWeapon, rawBox };
  });
  protoCache.set(id, p);
  return p;
}

const _qChar = new THREE.Quaternion();
const _qBlend = new THREE.Quaternion();
const _qS0 = new THREE.Quaternion();
const _qS1 = new THREE.Quaternion();
const _eulerChar = new THREE.Euler(0, 0, 0, 'YXZ');
const _qLocal = new THREE.Quaternion();
const _vTmp = new THREE.Vector3();
const _qBowRoot = new THREE.Quaternion();
const _qBowParentInv = new THREE.Quaternion();
const _mBowBasis = new THREE.Matrix4();
const _vBowFwd = new THREE.Vector3();
const _vBowUp = new THREE.Vector3();
const _vBowRight = new THREE.Vector3();

function computeSkinnedBoundsY(rootObj) {
  rootObj.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  rootObj.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    if (o.isSkinnedMesh && o.skeleton) o.skeleton.update();
    const pos = o.geometry.attributes.position;
    const step = Math.max(1, Math.floor(pos.count / 2500));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i);
      if (o.isSkinnedMesh) o.applyBoneTransform(i, v);
      v.applyMatrix4(o.matrixWorld);
      box.expandByPoint(v);
    }
  });
  return box;
}

/**
 * Wraps an arbitrary rigged FBX / GLB character with both:
 *  - Multi-skeleton sync (deforms ALL cloned sub-skeleton bones per limb cleanly!)
 *  - Pre-made KayKit motion-captured clip retargeting ('mocap') + Procedural bone fallback ('procedural')
 */
export function buildFbxRigInstance(id, protoBundle, { targetHeight, isEnemy = false } = {}) {
  const { spec, model, titanWeapon, rawBox: cachedBox } = protoBundle;
  const variant = getCharacterVariantInfo(id);
  const desiredH = targetHeight || (isEnemy ? variant.enemyHeight : variant.playerHeight);

  const root = new THREE.Group();
  root.name = `fbx-char-${id}`;

  const scaleGroup = new THREE.Group();
  root.add(scaleGroup);

  const visual = SkeletonUtils.clone(model);
  scaleGroup.add(visual);

  let rawBox = cachedBox;
  if (!rawBox) {
    visual.updateMatrixWorld(true);
    rawBox = computeSkinnedBoundsY(visual);
  }
  const rawH = Math.max(0.01, rawBox.max.y - rawBox.min.y);
  const fitScale = desiredH / rawH;
  const centerX = (rawBox.min.x + rawBox.max.x) * 0.5;
  const centerZ = (rawBox.min.z + rawBox.max.z) * 0.5;
  visual.scale.setScalar(fitScale);
  visual.position.set(-centerX * fitScale, -rawBox.min.y * fitScale, -centerZ * fitScale);
  root.updateMatrixWorld(true);

  const bonesByName = new Map();
  visual.traverse((o) => {
    if (!o.isBone) return;
    if (!bonesByName.has(o.name)) bonesByName.set(o.name, []);
    bonesByName.get(o.name).push(o);
  });

  const rig = {};
  const rootWorldQuat = new THREE.Quaternion();
  root.getWorldQuaternion(rootWorldQuat);
  const rootWorldQuatInv = rootWorldQuat.clone().invert();

  for (const [slot, candidates] of Object.entries(spec.boneMap)) {
    let matched = null;
    for (const c of candidates) {
      if (bonesByName.has(c)) {
        matched = bonesByName.get(c);
        break;
      }
    }
    if (!matched || matched.length === 0) continue;
    // Multi-mesh FBXs often nest duplicate bones inside each other (e.g. Thigh -> Thigh -> Thigh).
    // Only animate rootmost bones in `matched`; nested children stay at bindQuat and inherit 1x motion.
    const matchedSet = new Set(matched);
    const rootMatched = matched.filter((b) => {
      let p = b.parent;
      while (p) {
        if (matchedSet.has(p)) return false;
        p = p.parent;
      }
      return true;
    });
    const _pScale = new THREE.Vector3();
    const items = rootMatched.map((bone) => {
      const pWorld = new THREE.Quaternion();
      if (bone.parent) {
        bone.parent.getWorldQuaternion(pWorld);
        bone.parent.getWorldScale(_pScale);
      } else {
        pWorld.copy(rootWorldQuat);
        _pScale.set(1, 1, 1);
      }
      const pChar = rootWorldQuatInv.clone().multiply(pWorld);
      return {
        bone,
        bindPos: bone.position.clone(),
        bindQuat: bone.quaternion.clone(),
        pChar,
        pCharInv: pChar.clone().invert(),
        parentScale: Math.max(0.0001, Math.abs(_pScale.y)),
      };
    });
    rig[slot] = {
      items,
      primary: items[0].bone,
      alignQuat: new THREE.Quaternion(),
      frameDelta: new THREE.Quaternion(),
      curQuat: new THREE.Quaternion(),
      curRx: 0,
      curRy: 0,
      curRz: 0,
    };
  }
  // Cache target rest limb vectors relative to root so we align any A-pose to KayKit T-pose cleanly
  const dstDirs = {};
  const _pA = new THREE.Vector3();
  const _pB = new THREE.Vector3();
  for (const [slot, childSlot] of Object.entries(LIMB_CHILD_MAP)) {
    if (!rig[slot] || !rig[childSlot]) continue;
    rig[slot].primary.getWorldPosition(_pA);
    rig[childSlot].primary.getWorldPosition(_pB);
    _pB.sub(_pA).applyQuaternion(rootWorldQuatInv);
    if (_pB.lengthSq() > 1e-6) dstDirs[slot] = _pB.normalize().clone();
  }
  let alignComputed = false;
  function ensureLimbAlignments() {
    if (alignComputed || !kaykitClipBank?._srcDirs) return;
    alignComputed = true;
    const sDirs = kaykitClipBank._srcDirs;
    for (const slot of Object.keys(LIMB_CHILD_MAP)) {
      if (rig[slot] && sDirs[slot] && dstDirs[slot]) {
        rig[slot].alignQuat.setFromUnitVectors(dstDirs[slot], sDirs[slot]);
      }
    }
    if (rig.wristL && rig.forearmL) rig.wristL.alignQuat.copy(rig.forearmL.alignQuat);
    if (rig.wristR && rig.forearmR) rig.wristR.alignQuat.copy(rig.forearmR.alignQuat);
  }

  const weaponSocket = new THREE.Group();
  weaponSocket.name = 'fbx-weapon-socket';
  const leftWeaponSocket = new THREE.Group();
  leftWeaponSocket.name = 'fbx-left-weapon-socket';
  const wristRef = rig.wristR || rig.forearmR;
  const bowSocketRef = rig.wristL || rig.forearmL;
  let heldWeaponVisual = null;
  let heldBowVisual = null;
  let heldOffhandVisual = null;
  let titanWeaponVisual = null;
  const bladeBaseLocal = new THREE.Object3D();
  const bladeTipLocal = new THREE.Object3D();
  const bowMuzzleLocal = new THREE.Object3D();
  const arcScale = Math.max(1.0, desiredH / 1.75);

  function mountHandSocket(boneRec, socketObj, sideSign) {
    if (!boneRec) return;
    const socketWrapper = new THREE.Group();
    boneRec.primary.add(socketWrapper);
    const invBoneWorld = new THREE.Quaternion();
    boneRec.primary.getWorldQuaternion(invBoneWorld);
    invBoneWorld.invert().multiply(rootWorldQuat);
    socketWrapper.quaternion.copy(invBoneWorld);
    const boneWorldScale = new THREE.Vector3();
    boneRec.primary.getWorldScale(boneWorldScale);
    const sInv = 1 / Math.max(0.0001, boneWorldScale.x);
    socketWrapper.scale.setScalar(sInv);
    if (id === 'warhammer_titan') {
      socketObj.position.set(sideSign * -0.02 * arcScale, -0.04 * arcScale, 0.04 * arcScale);
    } else if (id === 'hellfire') {
      socketObj.position.set(0, -0.07, 0.03);
    } else if (id === 'lion_dance') {
      socketObj.position.set(sideSign * -0.01, -0.03, 0.03);
    } else {
      socketObj.position.set(0, -0.02, 0.02);
    }
    socketWrapper.add(socketObj);
  }

  mountHandSocket(wristRef, weaponSocket, 1);
  mountHandSocket(bowSocketRef, leftWeaponSocket, -1);
  if (wristRef) {
    weaponSocket.add(bladeBaseLocal);
    bladeTipLocal.position.set(0, 0.04, desiredH * 0.62);
    weaponSocket.add(bladeTipLocal);
  }
  if (bowSocketRef) {
    bowMuzzleLocal.position.set(0, 0, 0.25);
    leftWeaponSocket.add(bowMuzzleLocal);
  }

  const slashMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const slashArc = new THREE.Mesh(new THREE.RingGeometry(0.62, 1.38, 22, 1, -0.45, Math.PI * 1.15), slashMat);
  slashArc.rotation.x = Math.PI * 0.5;
  slashArc.visible = false;
  scaleGroup.add(slashArc);

  let currentWeapon = WEAPONS.katana;
  const _anim = {
    spinY: 0,
    runPhase: 0,
    idlePhase: 0,
    jawPhase: 0,
    clipTime: Math.random() * 1.5,
    lastClipName: 'Idle_A',
    swing: { active: false, elapsed: 0, duration: 0.28, combo: 1, style: 'sword', speedMult: 1 },
    squashY: 1,
    squashXZ: 1,
  };

  function rebuildHeldWeapon() {
    if (wristRef) {
      while (weaponSocket.children.length) weaponSocket.remove(weaponSocket.children[0]);
      weaponSocket.add(bladeBaseLocal);
      weaponSocket.add(bladeTipLocal);
    }
    if (bowSocketRef) {
      while (leftWeaponSocket.children.length) leftWeaponSocket.remove(leftWeaponSocket.children[0]);
      leftWeaponSocket.add(bowMuzzleLocal);
    }
    heldWeaponVisual = null;
    heldBowVisual = null;
    heldOffhandVisual = null;
    titanWeaponVisual = null;

    if (currentWeapon.isRanged) {
      if (!bowSocketRef) return;
      ensureWeaponModel('bow_golden');
      const bow = buildMythicalBow(1);
      if (bow) {
        // Same upright +Y belly +Z grip orientation as main-map Ninja leftHandSocket!
        bow.scale.setScalar(0.72 * Math.max(1.0, desiredH / 1.85));
        bow.rotation.set(0, 0, 0);
        leftWeaponSocket.add(bow);
        heldBowVisual = bow;
        heldWeaponVisual = bow;
      }
      return;
    }

    if (!wristRef) return;
    const meleePitchX = id === 'lion_dance' ? -0.92 : id === 'warhammer_titan' ? -0.68 : -0.78;
    if (id === 'warhammer_titan' && titanWeapon && currentWeapon.id === 'hammer') {
      const tw = titanWeapon.clone(true);
      const targetLen = desiredH * 1.05;
      tw.scale.setScalar(targetLen);
      tw.rotation.set(meleePitchX, 0, 0);
      weaponSocket.add(tw);
      titanWeaponVisual = tw;
      heldWeaponVisual = tw;
      const tipLen = targetLen * 0.86;
      bladeTipLocal.position.set(0, -Math.sin(meleePitchX) * tipLen, Math.cos(meleePitchX) * tipLen);
      return;
    }

    if (currentWeapon.modelKey) {
      ensureWeaponModel(currentWeapon.modelKey);
      const len = (currentWeapon.targetLength || 1.05) * Math.max(1.0, desiredH / 1.85);
      const wMesh = buildDownloadedWeaponMesh({ ...currentWeapon, targetLength: len }, 1);
      if (wMesh) {
        // Angle forward & up from wrist so blades hold high matching Ninja ready guard
        wMesh.rotation.set(meleePitchX, 0, 0);
        weaponSocket.add(wMesh);
        heldWeaponVisual = wMesh;
      }
      if (currentWeapon.dualWield && bowSocketRef) {
        const offMesh = buildDownloadedWeaponMesh({ ...currentWeapon, targetLength: len }, 1);
        if (offMesh) {
          offMesh.rotation.set(meleePitchX, 0, 0);
          leftWeaponSocket.add(offMesh);
          heldOffhandVisual = offMesh;
        }
      }
      bladeTipLocal.position.set(0, -Math.sin(meleePitchX) * len, Math.cos(meleePitchX) * len);
    }
  }

  function setWeapon(wSpec) {
    if (!wSpec) return;
    currentWeapon = wSpec;
    const cHex = wSpec.trailColor || wSpec.edgeColor || 0xffd166;
    slashMat.color.setHex(cHex);
    rebuildHeldWeapon();
  }

  function applyCharQuatToSlot(slotName, qCharDelta, slerpRate) {
    const rec = rig[slotName];
    if (!rec) return;
    rec.curQuat.slerp(qCharDelta, slerpRate);
    for (let i = 0; i < rec.items.length; i++) {
      const it = rec.items[i];
      _qLocal.copy(it.pCharInv).multiply(rec.curQuat).multiply(it.pChar).multiply(it.bindQuat);
      it.bone.quaternion.copy(_qLocal);
    }
  }

  function applyCharBone(slotName, tx, ty, tz, lerpRate) {
    const rec = rig[slotName];
    if (!rec) return;
    rec.curRx += (tx - rec.curRx) * lerpRate;
    rec.curRy += (ty - rec.curRy) * lerpRate;
    rec.curRz += (tz - rec.curRz) * lerpRate;
    _eulerChar.set(rec.curRx, rec.curRy, rec.curRz, 'YXZ');
    _qChar.setFromEuler(_eulerChar);
    rec.curQuat.copy(_qChar);
    for (let i = 0; i < rec.items.length; i++) {
      const it = rec.items[i];
      _qLocal.copy(it.pCharInv).multiply(_qChar).multiply(it.pChar).multiply(it.bindQuat);
      it.bone.quaternion.copy(_qLocal);
    }
  }

  function triggerSwing(style = 'sword', combo = 1, duration = 0.28, speedMult = 1.0, customClipName = null) {
    _anim.swing.active = true;
    _anim.swing.elapsed = 0;
    _anim.swing.duration = duration;
    _anim.swing.combo = combo;
    _anim.swing.style = style;
    _anim.swing.speedMult = speedMult;
    _anim.swing.clipName = customClipName;
  }

  function triggerLandSquash(s = 0.5) {
    _anim.squashY = 1 - Math.min(0.18, s * 0.14);
    _anim.squashXZ = 1 + Math.min(0.12, s * 0.09);
  }

  function triggerJumpStretch() {
    _anim.squashY = 1.08;
    _anim.squashXZ = 0.94;
  }

  function stepKayKitMocap(cDt, state, speed, runRatio, callbacks) {
    let clipName = 'Idle_A';
    let loop = true;
    let fixedProgress = -1;

    if (_anim.swing.active) {
      _anim.swing.elapsed += cDt * (_anim.swing.speedMult || 1);
      const p = _anim.swing.elapsed / Math.max(0.08, _anim.swing.duration);
      if (p >= 1) {
        _anim.swing.active = false;
        slashArc.visible = false;
        _anim.spinY = 0;
      } else {
        loop = false;
        fixedProgress = p;
        const custom = _anim.swing.clipName;
        if (custom && kaykitClipBank?.[custom]) {
          clipName = custom;
        } else {
          clipName = _anim.swing.combo === 5
            ? 'Melee_2H_Attack_Spin'
            : _anim.swing.combo === 3
              ? 'Melee_2H_Attack_Chop'
              : _anim.swing.combo === 2
                ? 'Melee_1H_Attack_Chop'
                : 'Melee_1H_Attack_Slice_Diagonal';
        }
        const alpha = p > 0.16 && p < 0.85 ? Math.sin(((p - 0.16) / 0.69) * Math.PI) : 0;
        slashArc.visible = alpha > 0.03;
        slashArc.position.set(0, desiredH * 0.58, desiredH * 0.2);
        slashArc.rotation.set(0.1, THREE.MathUtils.lerp(-0.8, 0.9, p), _anim.swing.combo === 3 ? Math.PI * 0.5 : 0.08);
        slashArc.scale.setScalar(arcScale * (0.95 + p * 0.22));
        slashMat.opacity = alpha * 0.85;
      }
    } else {
      slashArc.visible = false;
      _anim.spinY *= 0.8;
    }

    if (fixedProgress < 0) {
      if (state.hitStagger) {
        clipName = state.hitClip || 'Hit_A';
        loop = false;
      } else if (state.dodging) {
        clipName = state.dodgeClip || 'Dodge_Backward';
        loop = false;
      } else if (state.bowDraw?.drawing) {
        clipName = 'Ranged_Bow_Aiming_Idle';
      } else if ((state.bowDraw?.releaseTimer || 0) > 0) {
        clipName = 'Ranged_Bow_Release';
      } else if (state.defending || state.guarding) {
        clipName = state.defendClip || 'Melee_Blocking';
      } else if (!state.grounded) {
        clipName = 'Jump_Idle';
      } else if (state.stance === 'crouch' || state.stance === 'prone') {
        clipName = 'Crouching';
      } else if (runRatio > 0.72 || state.dashing) {
        clipName = state.runClip || 'Running_B';
      } else if (runRatio > 0.32) {
        clipName = state.runClip || 'Running_A';
      } else if (speed > 0.25) {
        clipName = state.walkClip || 'Walking_A';
      } else if (currentWeapon.isRanged) {
        clipName = 'Ranged_Bow_Idle';
      } else {
        clipName = state.idleClip || 'Idle_A';
      }
      if (!kaykitClipBank[clipName]) clipName = 'Idle_A';
    }

    const clip = kaykitClipBank[clipName] || kaykitClipBank.Idle_A;
    if (!clip) return false;

    if (clipName !== _anim.lastClipName) {
      _anim.lastClipName = clipName;
      if (!loop) _anim.clipTime = 0;
    }

    let u;
    if (fixedProgress >= 0) {
      u = THREE.MathUtils.clamp(fixedProgress, 0, 1);
    } else {
      const rate = clipName === 'Running_B' ? 1.25 : clipName === 'Walking_A' ? Math.max(0.85, runRatio * 2.2) : 1.0;
      const prevT = _anim.clipTime;
      _anim.clipTime += cDt * rate;
      if ((clipName === 'Walking_A' || clipName === 'Running_A' || clipName === 'Running_B') &&
          Math.floor((prevT * 2) / clip.duration) !== Math.floor((_anim.clipTime * 2) / clip.duration)) {
        callbacks.onFootstep?.(!!state.dashing || runRatio > 0.85);
      }
      u = ((_anim.clipTime % clip.duration) + clip.duration) % clip.duration / clip.duration;
    }

    const fPos = u * (clip.frameCount - 1);
    const f0 = Math.min(clip.frameCount - 1, Math.floor(fPos));
    const f1 = Math.min(clip.frameCount - 1, f0 + 1);
    const frac = fPos - f0;
    const blendRate = 1 - Math.exp(-(fixedProgress >= 0 ? 28 : 16) * cDt);

    ensureLimbAlignments();
    const _qParentInv = new THREE.Quaternion();
    const _qWorldTarget = new THREE.Quaternion();
    for (const slot of KAYKIT_SLOTS) {
      const tr = clip.tracks[slot];
      const rec = rig[slot];
      if (!tr || !rec) continue;
      const o0 = f0 * 4;
      const o1 = f1 * 4;
      _qS0.set(tr[o0], tr[o0 + 1], tr[o0 + 2], tr[o0 + 3]);
      _qS1.set(tr[o1], tr[o1 + 1], tr[o1 + 2], tr[o1 + 3]);
      _qBlend.copy(_qS0).slerp(_qS1, frac);
      _qWorldTarget.copy(_qBlend).multiply(rec.alignQuat);
      rec.frameDelta.copy(_qWorldTarget);

      let pSlot = PARENT_SLOT[slot];
      while (pSlot && (!rig[pSlot] || !clip.tracks[pSlot])) {
        pSlot = PARENT_SLOT[pSlot];
      }
      if (pSlot && rig[pSlot]) {
        _qParentInv.copy(rig[pSlot].frameDelta).invert();
        _qBlend.copy(_qParentInv).multiply(_qWorldTarget);
      } else {
        _qBlend.copy(_qWorldTarget);
      }
      applyCharQuatToSlot(slot, _qBlend, blendRate);
    }
    if (rig.hips && clip.hipYDelta) {
      const hy = THREE.MathUtils.lerp(clip.hipYDelta[f0], clip.hipYDelta[f1], frac);
      const crouchOffset = state.stance === 'prone' ? 0.42 : state.stance === 'crouch' ? 0.18 : 0;
      const worldDeltaY = ((hy - crouchOffset) / 1.8) * desiredH * 0.55;
      for (const it of rig.hips.items) {
        _vTmp.set(0, worldDeltaY / it.parentScale, 0).applyQuaternion(it.pCharInv);
        it.bone.position.copy(it.bindPos).add(_vTmp);
      }
    }
    if (rig.jaw) {
      const jawOpen = _anim.swing.active ? 0.45 : 0.05 + Math.sin(_anim.jawPhase) * 0.06;
      applyCharBone('jaw', jawOpen, 0, 0, blendRate);
    }
    return true;
  }

  function update(dt, state, callbacks = {}) {
    const cDt = Math.min(dt, 0.05);
    const speed = state.horizSpeed || 0;
    const maxRun = state.maxRunSpeed || 9.0;
    const runRatio = THREE.MathUtils.clamp(speed / maxRun, 0, 1.45);
    const lerpRate = 1 - Math.exp(-15 * cDt);

    _anim.squashY += (1 - _anim.squashY) * (1 - Math.exp(-12 * cDt));
    _anim.squashXZ += (1 - _anim.squashXZ) * (1 - Math.exp(-12 * cDt));
    scaleGroup.scale.set(_anim.squashXZ, _anim.squashY, _anim.squashXZ);

    _anim.idlePhase += cDt * 2.3;
    _anim.jawPhase += cDt * 3.1;

    if (!heldWeaponVisual && currentWeapon.modelKey && wristRef) {
      rebuildHeldWeapon();
    }
    if (heldBowVisual?.userData?.setDraw) {
      const drawing = !!state.bowDraw?.drawing && state.mode !== 'hang' && state.mode !== 'climb';
      const rel = state.bowDraw?.releaseTimer || 0;
      const charge = THREE.MathUtils.clamp(state.bowDraw?.charge || 0, 0, 1);
      heldBowVisual.userData.setDraw(drawing ? charge : 0, drawing || rel === 0);
    }

    const useMocap = globalAnimMode === 'mocap' && kaykitClipBank && !state.swimming && state.mode !== 'hang' && state.mode !== 'climb';
    if (useMocap && stepKayKitMocap(cDt, state, speed, runRatio, callbacks)) {
      scaleGroup.rotation.y = _anim.spinY;
      alignBowForward(state);
      return;
    }

    let pelvisDrop = 0;
    let torsoRx = 0, torsoRy = 0, torsoRz = 0;
    let chestRx = 0, chestRy = 0;
    let headRx = 0, headRy = 0;
    let jawRx = 0.04 + Math.sin(_anim.jawPhase) * 0.05;

    let lThighRx = 0, lThighRz = 0.05, lKneeRx = 0.08, lAnkleRx = -0.05;
    let rThighRx = 0, rThighRz = -0.05, rKneeRx = 0.08, rAnkleRx = -0.05;
    let lArmRx = 0.06, lArmRy = 0, lArmRz = 0.14, lElbRx = -0.35;
    let rArmRx = 0.06, rArmRy = 0, rArmRz = -0.14, rElbRx = -0.45;

    if (state.mode === 'hang' || state.mode === 'climb') {
      torsoRx = 0.18;
      lArmRx = -2.45; rArmRx = -2.45;
      lElbRx = -0.45; rElbRx = -0.45;
      lThighRx = -0.35 + Math.sin(_anim.idlePhase * 2) * 0.15;
      rThighRx = -0.55 - Math.sin(_anim.idlePhase * 2) * 0.15;
      lKneeRx = 0.65; rKneeRx = 0.75;
    } else if (state.swimming) {
      const sp = _anim.idlePhase * (1.2 + runRatio * 1.4);
      torsoRx = 0.85;
      lArmRx = -1.6 + Math.sin(sp) * 0.9;
      rArmRx = -1.6 - Math.sin(sp) * 0.9;
      lThighRx = Math.sin(sp * 1.6) * 0.55;
      rThighRx = -Math.sin(sp * 1.6) * 0.55;
      lKneeRx = 0.45; rKneeRx = 0.45;
    } else if (!state.grounded) {
      const vy = state.velY || 0;
      torsoRx = vy > 1 ? -0.12 : 0.16;
      lThighRx = vy > 0 ? -0.78 : -0.32;
      lKneeRx = vy > 0 ? 1.05 : 0.45;
      rThighRx = vy > 0 ? 0.25 : -0.52;
      rKneeRx = 0.55;
      lArmRx = -0.75; lArmRz = 0.45; lElbRx = -0.55;
      rArmRx = -0.55; rArmRz = -0.38; rElbRx = -0.65;
    } else if (runRatio > 0.08) {
      const prevPhase = _anim.runPhase;
      const strideSpeed = (state.dashing ? 11.2 : 8.2) * (0.65 + runRatio * 0.65);
      _anim.runPhase += cDt * strideSpeed;
      if (Math.floor(prevPhase / Math.PI) !== Math.floor(_anim.runPhase / Math.PI)) {
        callbacks.onFootstep?.(!!state.dashing || runRatio > 0.85);
      }
      const p = _anim.runPhase;
      const legAmp = (0.52 + runRatio * 0.42) * (state.stance === 'crouch' ? 0.65 : 1.0);
      const bob = Math.abs(Math.sin(p)) * 0.08 * runRatio;
      pelvisDrop = (state.stance === 'crouch' ? 0.24 : 0) + bob * 0.4;

      const sL = Math.sin(p);
      const sR = Math.sin(p + Math.PI);
      lThighRx = -sL * legAmp;
      rThighRx = -sR * legAmp;
      lKneeRx = Math.max(0.08, Math.sin(p + 0.85) * 0.95 * runRatio + 0.25);
      rKneeRx = Math.max(0.08, Math.sin(p + Math.PI + 0.85) * 0.95 * runRatio + 0.25);
      lAnkleRx = -lKneeRx * 0.35;
      rAnkleRx = -rKneeRx * 0.35;

      const armAmp = 0.52 + runRatio * 0.36;
      lArmRx = sL * armAmp - 0.12;
      rArmRx = sR * armAmp - 0.12;
      lElbRx = -0.55 - Math.max(0, -sL) * 0.55;
      rElbRx = -0.55 - Math.max(0, -sR) * 0.55;
      lArmRz = 0.16; rArmRz = -0.16;

      torsoRx = (state.dashing ? 0.28 : 0.16) * runRatio + (state.stance === 'crouch' ? 0.26 : 0);
      torsoRy = sL * 0.16 * runRatio;
      chestRy = sL * 0.12 * runRatio;
      headRx = -torsoRx * 0.55;
      jawRx = 0.08 + Math.abs(Math.sin(p)) * 0.14;
    } else {
      const b = Math.sin(_anim.idlePhase);
      pelvisDrop = state.stance === 'prone' ? 0.55 : state.stance === 'crouch' ? 0.28 : 0.02 + b * 0.015;
      torsoRx = (state.stance === 'crouch' ? 0.26 : 0.04) + b * 0.02;
      torsoRy = 0.14;
      chestRy = -0.06;
      headRy = -0.08;
      lThighRx = -0.08; rThighRx = 0.12;
      lKneeRx = 0.18; rKneeRx = 0.16;
      lThighRz = 0.08; rThighRz = -0.08;
      lArmRx = -0.14 + b * 0.03; lArmRz = 0.20; lElbRx = -0.48;
      rArmRx = -0.22 - b * 0.03; rArmRz = -0.18; rElbRx = -0.62;
    }

    if (state.guarding) {
      torsoRy = -0.25;
      rArmRx = -1.15; rArmRy = 0.55; rArmRz = -0.25; rElbRx = -1.1;
      lArmRx = -0.95; lArmRy = -0.45; lArmRz = 0.25; lElbRx = -1.1;
      jawRx = 0.22;
    } else if (state.bowDraw?.drawing) {
      const pull = THREE.MathUtils.clamp((state.bowDraw.charge || 0), 0, 1);
      torsoRy = -0.62;
      headRy = 0.56;
      lArmRx = -1.48; lArmRy = 0.35; lElbRx = -0.15;
      rArmRx = -1.42; rArmRy = -0.45; rArmRz = -0.35; rElbRx = -0.45 - pull * 1.15;
    }

    if (_anim.swing.active) {
      _anim.swing.elapsed += cDt * (_anim.swing.speedMult || 1);
      const p = _anim.swing.elapsed / Math.max(0.08, _anim.swing.duration);
      if (p >= 1) {
        _anim.swing.active = false;
        slashArc.visible = false;
        _anim.spinY = 0;
      } else {
        const s = p < 0.2 ? 0 : Math.min(1, (p - 0.2) / 0.55);
        const ease = 1 - Math.pow(1 - s, 3);
        const alpha = p > 0.16 && p < 0.85 ? Math.sin(((p - 0.16) / 0.69) * Math.PI) : 0;
        jawRx = 0.48 * alpha;
        if (_anim.swing.combo === 5) {
          _anim.spinY = -ease * Math.PI * 2;
          torsoRx = 0.24;
          rArmRx = -1.45; rArmRz = -0.35; rElbRx = -0.22;
        } else if (_anim.swing.combo === 3) {
          const wind = p < 0.26 ? p / 0.26 : 1;
          torsoRx = THREE.MathUtils.lerp(-0.22 * wind, 0.48, ease);
          rArmRx = THREE.MathUtils.lerp(-2.65 * wind, -0.35, ease);
          rArmRz = -0.18;
          rElbRx = THREE.MathUtils.lerp(-0.6, -0.2, ease);
          lArmRx = THREE.MathUtils.lerp(-1.2 * wind, 0.25, ease);
        } else if (_anim.swing.combo === 2) {
          torsoRy = THREE.MathUtils.lerp(0.65, -0.65, ease);
          rArmRx = THREE.MathUtils.lerp(-0.6, -1.95, ease);
          rArmRz = THREE.MathUtils.lerp(-0.85, 0.45, ease);
          rArmRy = THREE.MathUtils.lerp(0.8, -0.7, ease);
          rElbRx = -0.28;
        } else {
          torsoRy = THREE.MathUtils.lerp(-0.55, 0.72, ease);
          torsoRx = 0.22;
          rArmRx = THREE.MathUtils.lerp(-1.25, -1.45, ease);
          rArmRz = THREE.MathUtils.lerp(-1.1, 0.55, ease);
          rArmRy = THREE.MathUtils.lerp(-0.7, 1.0, ease);
          rElbRx = -0.28;
        }
        slashArc.visible = alpha > 0.03;
        slashArc.position.set(0, desiredH * 0.58, desiredH * 0.2);
        slashArc.rotation.set(0.1, THREE.MathUtils.lerp(-0.8, 0.9, ease), _anim.swing.combo === 3 ? Math.PI * 0.5 : 0.08);
        slashArc.scale.setScalar(arcScale * (0.95 + ease * 0.22));
        slashMat.opacity = alpha * 0.85;
      }
    } else {
      slashArc.visible = false;
      _anim.spinY *= 0.8;
    }

    scaleGroup.rotation.y = _anim.spinY;
    if (rig.hips) {
      const worldDeltaY = -pelvisDrop * desiredH * 0.22;
      for (const it of rig.hips.items) {
        _vTmp.set(0, worldDeltaY / it.parentScale, 0).applyQuaternion(it.pCharInv);
        it.bone.position.copy(it.bindPos).add(_vTmp);
      }
      applyCharBone('hips', 0, 0, 0, lerpRate);
    }
    applyCharBone('spine', torsoRx * 0.55, torsoRy * 0.5, torsoRz, lerpRate);
    applyCharBone('chest', torsoRx * 0.45 + chestRx, torsoRy * 0.5 + chestRy, 0, lerpRate);
    applyCharBone('neck', headRx * 0.35, headRy * 0.35, 0, lerpRate);
    applyCharBone('head', headRx * 0.65, headRy * 0.65, 0, lerpRate);
    applyCharBone('jaw', jawRx, 0, 0, lerpRate);

    applyCharBone('thighL', lThighRx, 0, lThighRz, lerpRate);
    applyCharBone('kneeL', lKneeRx, 0, 0, lerpRate);
    applyCharBone('ankleL', lAnkleRx, 0, 0, lerpRate);
    applyCharBone('thighR', rThighRx, 0, rThighRz, lerpRate);
    applyCharBone('kneeR', rKneeRx, 0, 0, lerpRate);
    applyCharBone('ankleR', rAnkleRx, 0, 0, lerpRate);

    applyCharBone('upperArmL', lArmRx, lArmRy, lArmRz, lerpRate);
    applyCharBone('forearmL', lElbRx, 0, 0, lerpRate);
    applyCharBone('upperArmR', rArmRx, rArmRy, rArmRz, lerpRate);
    applyCharBone('forearmR', rElbRx, 0, 0, lerpRate);
    alignBowForward(state);
  }

  function alignBowForward(state) {
    if (!bowSocketRef) return;
    if (!currentWeapon.isRanged) {
      leftWeaponSocket.quaternion.identity();
      return;
    }
    leftWeaponSocket.parent.updateWorldMatrix(true, false);
    leftWeaponSocket.parent.getWorldQuaternion(_qBowParentInv).invert();
    root.getWorldQuaternion(_qBowRoot);
    const aimLift = state.bowDraw?.drawing ? 0.05 : 0.02;
    _vBowFwd.set(0, aimLift, 1).normalize().applyQuaternion(_qBowRoot);
    _vBowUp.set(0.14, 0.99, 0).normalize().applyQuaternion(_qBowRoot);
    _vBowRight.crossVectors(_vBowUp, _vBowFwd).normalize();
    _vBowUp.crossVectors(_vBowFwd, _vBowRight).normalize();
    _mBowBasis.makeBasis(_vBowRight, _vBowUp, _vBowFwd);
    _qChar.setFromRotationMatrix(_mBowBasis);
    leftWeaponSocket.quaternion.copy(_qBowParentInv).multiply(_qChar);
  }

  function getBladeBaseWorldPos(out = new THREE.Vector3()) {
    return bladeBaseLocal.getWorldPosition(out);
  }
  function getBladeTipWorldPos(out = new THREE.Vector3()) {
    return bladeTipLocal.getWorldPosition(out);
  }
  function getBowMuzzleWorldPos(out = new THREE.Vector3()) {
    if (bowSocketRef) return bowMuzzleLocal.getWorldPosition(out);
    return root.getWorldPosition(_vTmp.copy(out)).add(new THREE.Vector3(0, desiredH * 0.65, 0.4));
  }

  return {
    id,
    root,
    desiredH,
    update,
    setWeapon,
    triggerSwing,
    triggerLandSquash,
    triggerJumpStretch,
    getBladeBaseWorldPos,
    getBladeTipWorldPos,
    getBowMuzzleWorldPos,
    get isSwinging() {
      return _anim.swing.active;
    },
    get comboStep() {
      return _anim.swing.combo;
    },
    get activeClipName() {
      return _anim.lastClipName;
    },
  };
}
