import * as THREE from 'three';
import {
  buildDownloadedWeaponMesh,
  buildMythicalBow,
  onWeaponModelReady,
  preloadWeaponModels,
} from './weaponModels.js';
import { buildFbxRigInstance, getCharacterVariantInfo, preloadFbxCharacter } from './fbxCharacters.js';

/**
 * Procedural articulated robotic mannequin runner (~1.75 units tall)
 * with smooth idle, run, jump/fall, Dead Hang / Cat Hang, Shimmy,
 * One-Hand Hang, 2-phase Pull-Up Climb, landing squash-stretch,
 * and CC0 3D weapons with weapon-specific stances and multi-hit combo animations.
 */
export function createCharacter() {
  preloadWeaponModels();
  const root = new THREE.Group();
  root.name = 'runner';

  const scaleGroup = new THREE.Group();
  root.add(scaleGroup);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x3b424c,
    roughness: 0.42,
    metalness: 0.55,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xc9d2dc,
    roughness: 0.3,
    metalness: 0.65,
  });

  const jointMat = new THREE.MeshStandardMaterial({
    color: 0x1e242b,
    roughness: 0.55,
    metalness: 0.4,
  });

  const visorMat = new THREE.MeshStandardMaterial({
    color: 0xff8c2b,
    emissive: 0xff6d00,
    emissiveIntensity: 0.65,
    roughness: 0.2,
  });

  function makePart(geom, mat) {
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  // Pelvis pivot sits at hip height (~0.88 above feet)
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.88;
  scaleGroup.add(pelvis);

  const pelvisMesh = makePart(new THREE.CapsuleGeometry(0.11, 0.14, 6, 10), jointMat);
  pelvisMesh.rotation.z = Math.PI * 0.5;
  pelvis.add(pelvisMesh);

  // Torso pivot
  const torso = new THREE.Group();
  torso.position.y = 0.08;
  pelvis.add(torso);

  const chestMesh = makePart(new THREE.CapsuleGeometry(0.15, 0.15, 8, 12), bodyMat);
  chestMesh.scale.set(1.18, 1.0, 0.78);
  chestMesh.position.y = 0.25;
  torso.add(chestMesh);

  const waistMesh = makePart(new THREE.CylinderGeometry(0.11, 0.095, 0.14, 12), jointMat);
  waistMesh.position.y = 0.08;
  chestMesh.add(waistMesh);

  const chestPlate = makePart(new THREE.CapsuleGeometry(0.11, 0.10, 6, 10), trimMat);
  chestPlate.scale.set(1.1, 0.9, 0.55);
  chestPlate.position.set(0, 0.30, 0.06);
  torso.add(chestPlate);

  // Head pivot
  const headGroup = new THREE.Group();
  headGroup.position.y = 0.5;
  torso.add(headGroup);

  const neck = makePart(new THREE.CylinderGeometry(0.055, 0.065, 0.09, 10), jointMat);
  neck.position.y = 0.03;
  headGroup.add(neck);

  const headMesh = makePart(new THREE.SphereGeometry(0.125, 14, 10), trimMat);
  headMesh.scale.set(0.92, 1.12, 1.0);
  headMesh.position.y = 0.18;
  headGroup.add(headMesh);

  const visor = makePart(new THREE.BoxGeometry(0.17, 0.055, 0.06), visorMat);
  visor.position.set(0, 0.19, 0.105);
  headGroup.add(visor);

  function buildArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.25, 0.42, 0);
    torso.add(shoulder);

    const shoulderBall = makePart(new THREE.SphereGeometry(0.062, 10, 8), jointMat);
    shoulder.add(shoulderBall);

    const upperArm = makePart(new THREE.CapsuleGeometry(0.048, 0.19, 6, 10), bodyMat);
    upperArm.position.y = -0.14;
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.y = -0.28;
    shoulder.add(elbow);

    const elbowBall = makePart(new THREE.SphereGeometry(0.05, 8, 8), jointMat);
    elbow.add(elbowBall);

    const forearm = makePart(new THREE.CapsuleGeometry(0.04, 0.18, 6, 10), trimMat);
    forearm.position.y = -0.14;
    elbow.add(forearm);

    const handBall = makePart(new THREE.SphereGeometry(0.042, 8, 8), jointMat);
    handBall.position.y = -0.26;
    elbow.add(handBall);

    return { shoulder, elbow };
  }

  function buildLeg(side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.11, -0.04, 0);
    pelvis.add(hip);

    const hipBall = makePart(new THREE.SphereGeometry(0.072, 10, 8), jointMat);
    hip.add(hipBall);

    const thigh = makePart(new THREE.CapsuleGeometry(0.068, 0.26, 6, 10), bodyMat);
    thigh.position.y = -0.2;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.4;
    hip.add(knee);

    const kneeBall = makePart(new THREE.SphereGeometry(0.058, 8, 8), jointMat);
    knee.add(kneeBall);

    const shin = makePart(new THREE.CapsuleGeometry(0.052, 0.26, 6, 10), trimMat);
    shin.position.y = -0.19;
    knee.add(shin);

    const foot = makePart(new THREE.CapsuleGeometry(0.055, 0.10, 5, 8), jointMat);
    foot.rotation.x = Math.PI * 0.5;
    foot.position.set(0, -0.40, 0.045);
    knee.add(foot);

    return { hip, knee };
  }

  // Character faces +Z with +Y up: +X is character's LEFT side, -X is character's RIGHT side
  const leftArm = buildArm(1);
  const rightArm = buildArm(-1);
  const leftLeg = buildLeg(1);
  const rightLeg = buildLeg(-1);

  // ------------------------------------------------------------------
  // SWORD MODEL + HAND SOCKET + BACK HOLSTER + SLASH ARC TRAIL
  // ------------------------------------------------------------------
  const handSocket = new THREE.Group();
  handSocket.position.set(0, -0.27, 0.03);
  rightArm.elbow.add(handSocket);

  const backSocket = new THREE.Group();
  backSocket.position.set(0.02, 0.28, -0.15);
  backSocket.rotation.set(Math.PI * 0.5, 0.65, 0.2);
  torso.add(backSocket);

  const swordGroup = new THREE.Group();
  const fallbackSwordGroup = new THREE.Group();
  const hilt = makePart(new THREE.CylinderGeometry(0.022, 0.024, 0.24, 8), jointMat);
  hilt.rotation.x = Math.PI * 0.5;
  hilt.position.z = -0.02;
  fallbackSwordGroup.add(hilt);

  const guard = makePart(new THREE.BoxGeometry(0.11, 0.07, 0.025), trimMat);
  guard.position.z = 0.10;
  fallbackSwordGroup.add(guard);

  const bladeMat = new THREE.MeshStandardMaterial({
    color: 0xe3ebf4,
    roughness: 0.18,
    metalness: 0.88,
  });
  const blade = makePart(new THREE.BoxGeometry(0.022, 0.052, 0.84), bladeMat);
  blade.position.z = 0.53;
  fallbackSwordGroup.add(blade);

  const bladeEdgeMat = new THREE.MeshStandardMaterial({
    color: 0xffa64d,
    emissive: 0xff7008,
    emissiveIntensity: 0.95,
    roughness: 0.2,
  });
  const bladeEdge = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.016, 0.82), bladeEdgeMat);
  bladeEdge.position.set(0, -0.026, 0.53);
  fallbackSwordGroup.add(bladeEdge);
  swordGroup.add(fallbackSwordGroup);

  const cc0MainSlot = new THREE.Group();
  swordGroup.add(cc0MainSlot);

  const bladeBaseMarker = new THREE.Object3D();
  bladeBaseMarker.position.set(0, 0, 0.14);
  swordGroup.add(bladeBaseMarker);

  const bladeTipMarker = new THREE.Object3D();
  bladeTipMarker.position.set(0, 0, 0.94);
  swordGroup.add(bladeTipMarker);

  // Variant FBX Rig Cache (Shadow Ninja default + Lion Dance, Hellfire Power Armor, Warhammer Titan)
  let activeVariantId = 'ninja';
  let activeFbxRig = null;
  const fbxRigs = new Map();

  function applyVariantVisibility() {
    const isNinja = activeVariantId === 'ninja';
    let mounted = null;
    for (const [id, rigInst] of fbxRigs.entries()) {
      const show = !isNinja && id === activeVariantId;
      rigInst.root.visible = show;
      if (show) mounted = rigInst;
    }
    activeFbxRig = mounted;
    scaleGroup.visible = !activeFbxRig;
    if (activeFbxRig) {
      slashArc.visible = false;
      activeFbxRig.setWeapon(currentWeapon);
    }
  }

  function setVariant(variantId = 'ninja') {
    const info = getCharacterVariantInfo(variantId);
    activeVariantId = info.id;
    applyVariantVisibility();
    if (activeVariantId === 'ninja' || fbxRigs.has(activeVariantId)) {
      return Promise.resolve(info);
    }
    const targetId = activeVariantId;
    return preloadFbxCharacter(targetId).then((proto) => {
      if (!proto || fbxRigs.has(targetId)) {
        applyVariantVisibility();
        return info;
      }
      const inst = buildFbxRigInstance(targetId, proto, { targetHeight: info.playerHeight, isEnemy: false });
      inst.root.visible = false;
      root.add(inst.root);
      fbxRigs.set(targetId, inst);
      applyVariantVisibility();
      return info;
    });
  }

  handSocket.add(swordGroup);

  // Off-hand left dagger for Twin Daggers weapon profile
  const leftHandSocket = new THREE.Group();
  leftHandSocket.position.set(0, -0.27, 0.03);
  leftArm.elbow.add(leftHandSocket);
  const offhandSwordGroup = new THREE.Group();
  const fallbackOffGroup = new THREE.Group();
  const offHilt = makePart(new THREE.CylinderGeometry(0.02, 0.022, 0.2, 8), jointMat);
  offHilt.rotation.x = Math.PI * 0.5;
  fallbackOffGroup.add(offHilt);
  const offBlade = makePart(new THREE.BoxGeometry(0.02, 0.044, 0.56), bladeMat);
  offBlade.position.z = 0.38;
  fallbackOffGroup.add(offBlade);
  const offEdge = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.014, 0.54), bladeEdgeMat);
  offEdge.position.set(0, -0.022, 0.38);
  fallbackOffGroup.add(offEdge);
  offhandSwordGroup.add(fallbackOffGroup);
  const cc0OffSlot = new THREE.Group();
  offhandSwordGroup.add(cc0OffSlot);
  offhandSwordGroup.visible = false;
  leftHandSocket.add(offhandSwordGroup);

  let swordHolstered = false;
  let manualSheathed = false;
  let currentTrailColor = 0xffa042;
  let currentDashTrailColor = 0x6ef6ff;
  let currentSwingSpeedMult = 1.0;
  let currentWeapon = null;
  let currentStyle = 'katana';
  let leftBowInstance = null;

  function refreshWeaponVisuals() {
    if (!currentWeapon) return;
    cc0MainSlot.clear();
    cc0OffSlot.clear();
    leftBowInstance = null;

    if (currentWeapon.style === 'bow') {
      swordGroup.visible = false;
      fallbackOffGroup.visible = false;
      leftBowInstance = buildMythicalBow(1);
      cc0OffSlot.add(leftBowInstance);
      return;
    }

    swordGroup.visible = true;
    const mainMesh = buildDownloadedWeaponMesh(currentWeapon, 1);
    if (mainMesh) {
      cc0MainSlot.add(mainMesh);
      fallbackSwordGroup.visible = false;
    } else {
      fallbackSwordGroup.visible = true;
    }
    if (currentWeapon.dualWield) {
      const offMesh = buildDownloadedWeaponMesh(currentWeapon, 1);
      if (offMesh) {
        cc0OffSlot.add(offMesh);
        fallbackOffGroup.visible = false;
      } else {
        fallbackOffGroup.visible = true;
      }
    }
  }

  onWeaponModelReady(() => refreshWeaponVisuals());

  function setWeapon(weapon) {
    if (!weapon) return;
    currentWeapon = weapon;
    currentStyle = weapon.style || 'katana';
    const reachLen = (weapon.targetLength || 1.0) * (1 - (weapon.gripRatio || 0.22));
    const scaleLen = Math.max(0.45, reachLen / 0.84);
    const scaleWid = weapon.style === 'hammer' || weapon.style === 'axe' ? 1.45 : weapon.style === 'heavy_sword' ? 1.35 : 1.0;
    blade.scale.set(1, scaleWid, scaleLen);
    blade.position.z = 0.11 + (reachLen * 0.5);
    bladeEdge.scale.set(1, scaleWid, scaleLen);
    bladeEdge.position.set(0, -0.026 * scaleWid, 0.11 + (reachLen * 0.5));
    bladeTipMarker.position.set(0, 0, Math.max(0.45, reachLen));
    bladeEdgeMat.color.setHex(weapon.edgeColor);
    bladeEdgeMat.emissive.setHex(weapon.edgeColor);
    visorMat.color.setHex(weapon.edgeColor);
    visorMat.emissive.setHex(weapon.edgeColor);
    offhandSwordGroup.visible = !!weapon.dualWield || weapon.style === 'bow';
    currentTrailColor = weapon.trailColor;
    currentDashTrailColor = weapon.dashTrailColor;
    currentSwingSpeedMult = weapon.swingSpeedMult || 1.0;
    refreshWeaponVisuals();
    activeFbxRig?.setWeapon(weapon);
  }

  function toggleSheathe() {
    manualSheathed = !manualSheathed;
    return manualSheathed;
  }

  // Crescent slash arc trail
  const slashGeom = new THREE.RingGeometry(0.62, 1.24, 28, 1, -Math.PI * 0.48, Math.PI * 0.96);
  slashGeom.rotateX(-Math.PI * 0.5);
  const slashMat = new THREE.MeshBasicMaterial({
    color: 0xffa042,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const slashArc = new THREE.Mesh(slashGeom, slashMat);
  slashArc.position.set(0, 1.05, 0.26);
  slashArc.visible = false;
  root.add(slashArc);

  // Swing combo state
  const swing = {
    active: false,
    combo: 0, // 1: forehand, 2: backhand, 3: overhead cleave, 4: air spin, 5: dash slash, 6: wallrun slash
    time: 0,
    duration: 0.26,
    comboResetTimer: 0,
    queued: false,
    hitTriggered: false,
    wallSide: 1,
  };

  function startSwing(mode, grounded, wallSide, onSwingStart, isDashSlash = false) {
    swing.active = true;
    swing.time = 0;
    swing.hitTriggered = false;
    swing.queued = false;
    swing.wallSide = wallSide || 1;

    if (isDashSlash) {
      swing.combo = 5;
      swing.duration = 0.28 / currentSwingSpeedMult;
      slashMat.color.setHex(currentDashTrailColor);
    } else if (mode === 'wallrun') {
      swing.combo = 6;
      swing.duration = 0.24 / currentSwingSpeedMult;
      slashMat.color.setHex(currentTrailColor);
    } else if (!grounded) {
      swing.combo = 4;
      swing.duration = 0.30 / currentSwingSpeedMult;
      slashMat.color.setHex(currentTrailColor);
    } else {
      swing.combo = (swing.combo % 3) + 1;
      swing.duration = (swing.combo === 3 ? 0.34 : 0.26) / currentSwingSpeedMult;
      slashMat.color.setHex(currentTrailColor);
    }
    swing.comboResetTimer = 0.52;
    activeFbxRig?.triggerSwing(currentStyle, swing.combo, swing.duration, currentSwingSpeedMult);

    if (onSwingStart) onSwingStart(swing.combo);
  }

  function triggerSwing(mode, grounded, wallSide, onSwingStart, isDashSlash = false) {
    if (mode === 'hang' || mode === 'climb') return false;
    if (manualSheathed) {
      manualSheathed = false;
    }
    if (swing.active && !isDashSlash) {
      if (swing.time / swing.duration > 0.35) {
        swing.queued = true;
      }
      return false;
    }
    startSwing(mode, grounded, wallSide, onSwingStart, isDashSlash);
    return true;
  }

  let runPhase = 0;
  let shimmyPhase = 0;
  let lastStepHalf = -1;
  let squash = 0;
  let squashVel = 0;

  function triggerLandSquash(impact = 1.0) {
    squash = Math.min(0.24, 0.12 + impact * 0.08);
    squashVel = 0;
    activeFbxRig?.triggerLandSquash(impact);
  }

  function triggerJumpStretch() {
    squash = -0.16;
    squashVel = 0;
    activeFbxRig?.triggerJumpStretch();
  }

  function getBladeBaseWorldPos(target = new THREE.Vector3()) {
    if (activeFbxRig) return activeFbxRig.getBladeBaseWorldPos(target);
    return bladeBaseMarker.getWorldPosition(target);
  }

  function getBladeTipWorldPos(target = new THREE.Vector3()) {
    if (activeFbxRig) return activeFbxRig.getBladeTipWorldPos(target);
    return bladeTipMarker.getWorldPosition(target);
  }

  function update(dt, state, callbacks = {}) {
    const { onFootstep, onSwingStart, onSwingHitFrame } =
      typeof callbacks === 'function' ? { onFootstep: callbacks } : callbacks;

    const {
      horizSpeed,
      velY,
      grounded,
      dashing,
      stance,
      hidden,
      mode,
      hang,
      climb,
      wallrun,
      yaw,
      maxRunSpeed,
      bowDraw,
      swimming = false,
      inWater = false,
      inBoat = false,
      boatRowSpeed = 0,
      guarding = false,
      parryActive = false,
    } = state;

    // Subtle shadow-stealth dimming when hidden inside tall/low grass
    const targetVisorGlow = hidden ? 0.12 : parryActive ? 1.45 : guarding ? 0.95 : 0.65;
    visorMat.emissiveIntensity += (targetVisorGlow - visorMat.emissiveIntensity) * (1 - Math.exp(-10 * dt));
    bodyMat.color.setHex(hidden ? 0x1c2728 : 0x3b424c);
    trimMat.color.setHex(hidden ? 0x5c7678 : 0xc9d2dc);

    // Sword stays in right hand during stylish one-hand hang unless manually sheathed (G)
    const shouldHolster = manualSheathed;
    if (shouldHolster && !swordHolstered) {
      backSocket.add(swordGroup);
      swordHolstered = true;
      swing.active = false;
      swing.queued = false;
      slashArc.visible = false;
    } else if (!shouldHolster && swordHolstered) {
      handSocket.add(swordGroup);
      swordHolstered = false;
    }

    // Advance sword combo timers
    if (!swing.active && swing.comboResetTimer > 0) {
      swing.comboResetTimer -= dt;
      if (swing.comboResetTimer <= 0) {
        swing.combo = 0;
      }
    }

    if (swing.active) {
      swing.time += dt;
      const p = swing.time / swing.duration;
      if (!swing.hitTriggered && p >= 0.34) {
        swing.hitTriggered = true;
        if (onSwingHitFrame) onSwingHitFrame(swing.combo);
      }
      if (p >= 1) {
        swing.active = false;
        slashArc.visible = false;
        scaleGroup.rotation.y = 0;
        if (swing.queued && !shouldHolster) {
          startSwing(mode, grounded, wallrun?.wallSide, onSwingStart);
        }
      }
    }

    // Facing rotation
    let diff = yaw - root.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const rotRate = mode === 'hang' || mode === 'climb' ? 28 : 18;
    root.rotation.y += diff * (1 - Math.exp(-rotRate * dt));

    if (activeFbxRig) {
      activeFbxRig.update(dt, state, callbacks);
      return;
    }

    // Squash & stretch spring
    const k = 190;
    const damp = 18;
    const force = -k * squash - damp * squashVel;
    squashVel += force * dt;
    squash += squashVel * dt;
    const sy = 1 - squash;
    const sxz = 1 / Math.sqrt(Math.max(0.65, sy));
    scaleGroup.scale.set(sxz, sy, sxz);

    const speedRatio = Math.min(1.25, horizSpeed / Math.max(0.01, maxRunSpeed));
    const bowActive = currentStyle === 'bow' && (bowDraw?.drawing || (bowDraw?.releaseTimer || 0) > 0);
    const lerpRate = 1 - Math.exp(-(swing.active || bowActive || dashing ? 30 : mode === 'climb' ? 26 : 17) * dt);

    // Default target joint angles
    let pelvisY = 0.88;
    let pelvisZ = 0;
    let pelvisPitch = 0;
    let pelvisRoll = 0;
    let torsoPitch = 0;
    let torsoYaw = 0;
    let headPitch = 0;
    let headYaw = 0;
    let lHipX = 0, rHipX = 0, lKneeX = 0, rKneeX = 0;
    let lShoX = 0, rShoX = 0, lShoY = 0, rShoY = 0, lShoZ = 0.1, rShoZ = -0.1;
    let lElbX = -0.25, rElbX = -0.25;
    let handRotX = 0.15, handRotY = 0, handRotZ = 0;
    let lHandRotX = 0.2, lHandRotY = 0, lHandRotZ = 0.1;
    let spinY = 0;

    if (inBoat) {
      const rowPhase = performance.now() * 0.006 * (0.4 + Math.min(1.8, Math.abs(boatRowSpeed)));
      const stroke = Math.abs(boatRowSpeed) > 0.25 ? Math.sin(rowPhase) : 0;
      const lift = Math.abs(boatRowSpeed) > 0.25 ? Math.cos(rowPhase) : 0;
      pelvisY = 0.56;
      pelvisZ = 0.04;
      torsoPitch = 0.14 + stroke * 0.14;
      headPitch = -0.06;
      lHipX = -1.28;
      rHipX = -1.28;
      lKneeX = 1.24;
      rKneeX = 1.24;
      lShoX = -0.82 + stroke * 0.34;
      rShoX = -0.82 + stroke * 0.34;
      lShoZ = 0.24;
      rShoZ = -0.24;
      lElbX = -0.58 - lift * 0.24;
      rElbX = -0.58 - lift * 0.24;
    } else if (mode === 'climb' && climb) {
      const t = climb.progress;
      const swordInHand = !swordHolstered;
      if (t < 0.52) {
        const p = t / 0.52;
        pelvisY = 0.82 + p * 0.06;
        pelvisRoll = swordInHand ? -0.20 * (1 - p) : 0;
        torsoPitch = 0.14 + p * 0.38;
        torsoYaw = swordInHand ? 0.42 * (1 - p) : 0;
        headPitch = -0.24 * (1 - p);
        lShoX = THREE.MathUtils.lerp(-2.84, -0.55, p);
        lElbX = THREE.MathUtils.lerp(-0.34, -1.55, p);
        if (swordInHand) {
          // Keep sword arm sweeping cleanly back-outward while left arm pulls up
          rShoX = THREE.MathUtils.lerp(0.48, -0.25, p);
          rShoZ = THREE.MathUtils.lerp(-0.88, -0.45, p);
          rElbX = THREE.MathUtils.lerp(-0.36, -0.85, p);
          handRotX = THREE.MathUtils.lerp(0.35, 0.35, p);
          handRotY = THREE.MathUtils.lerp(2.55, 0, p);
          handRotZ = -0.35;
        } else {
          rShoX = THREE.MathUtils.lerp(-2.84, -0.55, p);
          rElbX = THREE.MathUtils.lerp(-0.34, -1.55, p);
        }
        rHipX = THREE.MathUtils.lerp(-0.25, -1.38, p);
        rKneeX = THREE.MathUtils.lerp(0.45, 1.75, p);
        lHipX = THREE.MathUtils.lerp(-0.2, 0.15, p);
        lKneeX = THREE.MathUtils.lerp(0.4, 0.6, p);
      } else {
        const p = (t - 0.52) / 0.48;
        pelvisY = 0.88;
        torsoPitch = THREE.MathUtils.lerp(0.52, 0.12, p);
        lShoX = THREE.MathUtils.lerp(-0.55, 0.35, p);
        lElbX = THREE.MathUtils.lerp(-1.55, -0.28, p);
        if (swordInHand) {
          rShoX = THREE.MathUtils.lerp(-0.25, 0.18, p);
          rShoZ = THREE.MathUtils.lerp(-0.45, -0.26, p);
          rElbX = THREE.MathUtils.lerp(-0.85, -0.58, p);
          handRotX = 0.32;
          handRotZ = -0.22;
        } else {
          rShoX = THREE.MathUtils.lerp(-0.55, 0.35, p);
          rElbX = THREE.MathUtils.lerp(-1.55, -0.28, p);
        }
        rHipX = THREE.MathUtils.lerp(-1.38, -0.1, p);
        rKneeX = THREE.MathUtils.lerp(1.75, 0.15, p);
        lHipX = THREE.MathUtils.lerp(0.15, -0.25, p);
        lKneeX = THREE.MathUtils.lerp(0.6, 0.25, p);
      }
    } else if (mode === 'hang' && hang) {
      if (!swordHolstered) {
        // Stylish One-Hand Sword Hang: Left hand grips the ledge, right hand holds katana poised,
        // body tilted at an athletic angle with asymmetric braced legs
        const catchCompress = Math.max(0, 1 - hang.time / 0.24);
        const isShimmy = Math.abs(hang.shimmyVel) > 0.2;
        if (isShimmy) {
          shimmyPhase += dt * 11.5 * Math.sign(hang.shimmyVel);
        }
        const shimmySin = isShimmy ? Math.sin(shimmyPhase) : 0;
        const sway = Math.sin(hang.time * 2.6) * 0.035;
        const cornerLean = hang.oneHand ? (hang.oneHandSide || 1) * 0.12 : 0;

        pelvisY = 0.80 - catchCompress * 0.05;
        pelvisZ = 0.02;
        pelvisRoll = -0.20 - cornerLean + (isShimmy ? shimmySin * 0.08 : sway);
        torsoPitch = 0.14 + catchCompress * 0.06;
        torsoYaw = -0.42 - cornerLean * 1.2 + (isShimmy ? shimmySin * 0.12 : 0);
        headPitch = -0.24;
        headYaw = 0.28 + cornerLean;

        // Left arm reaches high over head and hooks the top lip of the wall
        lShoX = -2.84 + (isShimmy ? shimmySin * 0.22 : 0);
        lShoZ = 0.12;
        lElbX = -0.34 - catchCompress * 0.20 - (isShimmy ? Math.max(0, shimmySin) * 0.28 : 0);

        // Right arm holds katana swept back & outward away from the wall
        rShoX = 0.55 + sway * 1.4 - (hang.oneHand ? 0.35 : 0);
        rShoY = 0.20;
        rShoZ = -0.68 - Math.abs(cornerLean) * 0.7 + (isShimmy ? shimmySin * 0.14 : 0);
        rElbX = -0.22;
        handRotX = -0.20;
        handRotY = -2.35;
        handRotZ = 0.20;

        // Stylish asymmetrical legs: left knee braced against wall, right leg trailing
        lHipX = -0.46 - catchCompress * 0.40 + (isShimmy ? shimmySin * 0.16 : 0);
        lKneeX = 0.86 + catchCompress * 0.50;
        rHipX = 0.24 - catchCompress * 0.22 - (isShimmy ? shimmySin * 0.12 : 0);
        rKneeX = 0.36 + catchCompress * 0.40;
      } else if (hang.oneHand) {
        const s = hang.oneHandSide || 1;
        const sw = Math.sin(hang.time * 4.5) * 0.06;
        pelvisY = 0.80;
        pelvisZ = 0.02;
        pelvisRoll = s * 0.12 + sw * 0.4;
        torsoYaw = -s * 0.56;
        torsoPitch = 0.12;
        headPitch = -0.18;
        headYaw = s * 0.48;

        if (s > 0) {
          lShoX = -2.50;
          lShoZ = 0.12;
          lElbX = -0.52;
          rShoX = -1.28 + sw;
          rShoZ = -0.95;
          rElbX = -0.38;
        } else {
          rShoX = -2.50;
          rShoZ = -0.12;
          rElbX = -0.52;
          lShoX = -1.28 + sw;
          lShoZ = 0.95;
          lElbX = -0.38;
        }

        lHipX = (s > 0 ? -0.45 : -0.15) + sw;
        rHipX = (s > 0 ? -0.15 : -0.45) - sw;
        lKneeX = 0.72;
        rKneeX = 0.55;
      } else {
        const catchCompress = Math.max(0, 1 - hang.time / 0.24);
        const isShimmy = Math.abs(hang.shimmyVel) > 0.2;
        if (isShimmy) {
          shimmyPhase += dt * 11.5 * Math.sign(hang.shimmyVel);
        }
        const shimmySin = isShimmy ? Math.sin(shimmyPhase) : 0;
        const idleSway = Math.sin(hang.time * 2.2) * 0.025;

        pelvisY = 0.80 - catchCompress * 0.05;
        pelvisZ = 0.02;
        pelvisRoll = isShimmy ? shimmySin * 0.08 : idleSway;
        torsoPitch = 0.14 + catchCompress * 0.08;
        torsoYaw = isShimmy ? shimmySin * 0.14 : 0;
        headPitch = -0.28;

        lShoX = -2.48 + (isShimmy ? shimmySin * 0.28 : 0);
        rShoX = -2.48 - (isShimmy ? shimmySin * 0.28 : 0);
        lShoZ = 0.10;
        rShoZ = -0.10;
        lElbX = -0.58 - catchCompress * 0.28 - (isShimmy ? Math.max(0, shimmySin) * 0.42 : 0);
        rElbX = -0.58 - catchCompress * 0.28 - (isShimmy ? Math.max(0, -shimmySin) * 0.42 : 0);

        lHipX = -0.42 - catchCompress * 0.48 + (isShimmy ? shimmySin * 0.16 : 0);
        rHipX = -0.34 - catchCompress * 0.34 - (isShimmy ? shimmySin * 0.16 : 0);
        lKneeX = 0.76 + catchCompress * 0.72;
        rKneeX = 0.64 + catchCompress * 0.62;
      }
    } else if (mode === 'wallrun' && wallrun) {
      // Dynamic wall-run pose: tilted away from wall, wall-side arm brushing surface
      const ws = wallrun.wallSide || 1;
      runPhase += dt * 15.5;
      const half = Math.floor(runPhase / Math.PI);
      if (half !== lastStepHalf) {
        lastStepHalf = half;
        if (onFootstep) onFootstep(true);
      }
      const s = Math.sin(runPhase);
      const c = Math.cos(runPhase);

      pelvisY = 0.85 + Math.abs(c) * 0.06;
      // Tilt body away from the wall (+X is left, -X is right in character local space)
      pelvisRoll = ws * 0.42;
      torsoPitch = 0.24;
      torsoYaw = -ws * 0.18;
      headYaw = ws * 0.14;

      lHipX = s * 0.95;
      rHipX = -s * 0.95;
      lKneeX = Math.max(0.12, -c * 1.15 + 0.38);
      rKneeX = Math.max(0.12, c * 1.15 + 0.38);

      if (ws > 0) {
        // Wall on left (+X side): left arm skims wall, right arm holds sword swept back-outward
        lShoX = -0.85;
        lShoZ = 0.55;
        lElbX = -0.45;
        rShoX = 0.42;
        rShoZ = -0.48;
        rElbX = -0.52;
      } else {
        // Wall on right (-X side): right arm balances near wall, left arm pumps
        rShoX = -0.55;
        rShoZ = -0.58;
        rElbX = -0.48;
        lShoX = -0.45 + s * 0.5;
        lShoZ = 0.32;
        lElbX = -0.85;
      }
      handRotX = 0.12;
      handRotY = -2.25;
    } else if (dashing) {
      // Aerodynamic forward dash lunge with katana swept sleekly behind
      pelvisY = 0.78;
      torsoPitch = 0.54;
      torsoYaw = 0.22;
      headPitch = -0.35;
      lShoX = 0.68;
      lShoZ = 0.25;
      lElbX = -0.35;
      rShoX = 0.76;
      rShoZ = -0.38;
      rElbX = -0.25;
      handRotX = 0.35;
      handRotY = 2.55;
      handRotZ = -0.20;
      lHipX = -0.68;
      lKneeX = 0.96;
      rHipX = 0.54;
      rKneeX = 0.52;
    } else if (swimming) {
      const moving = horizSpeed > 0.35;
      runPhase += dt * (moving ? 8.8 : 3.2);
      const sw = Math.sin(runPhase);
      const cw = Math.cos(runPhase);
      if (moving) {
        pelvisY = 0.88 + cw * 0.04;
        pelvisPitch = 0.88;
        torsoPitch = -0.15;
        torsoYaw = sw * 0.22;
        headPitch = -0.68;
        lHipX = 0.22 + sw * 0.42;
        rHipX = 0.22 - sw * 0.42;
        lKneeX = 0.38 + Math.max(0, -sw) * 0.45;
        rKneeX = 0.38 + Math.max(0, sw) * 0.45;
        lShoX = -1.65 - sw * 0.95;
        lShoZ = 0.34;
        lElbX = -0.55;
        rShoX = -1.65 + sw * 0.95;
        rShoZ = -0.34;
        rElbX = -0.55;
      } else {
        pelvisY = 0.86 + sw * 0.05;
        torsoPitch = 0.14;
        headPitch = -0.12;
        lHipX = -0.25 + sw * 0.32;
        rHipX = -0.25 - sw * 0.32;
        lKneeX = 0.55;
        rKneeX = 0.55;
        lShoX = -0.55 + cw * 0.35;
        lShoZ = 0.52 + sw * 0.28;
        lElbX = -0.65;
        rShoX = -0.55 - cw * 0.35;
        rShoZ = -0.52 - sw * 0.28;
        rElbX = -0.65;
      }
    } else if (!grounded) {
      const rising = velY > 0;
      const airBlend = THREE.MathUtils.clamp(velY / 14, -1, 1);
      pelvisY = 0.9;
      torsoPitch = rising ? 0.18 : 0.28;
      lHipX = rising ? -0.78 : -0.45;
      lKneeX = rising ? 1.15 : 0.72;
      rHipX = rising ? 0.52 : 0.35;
      rKneeX = rising ? 0.42 : 0.55;
      lShoX = -1.35 + airBlend * 0.25;
      rShoX = 0.32 - airBlend * 0.25;
      lShoZ = 0.42;
      rShoZ = -0.38;
      lElbX = -0.75;
      rElbX = -0.55;
      handRotX = -0.2;
    } else if (stance === 'prone') {
      // Ninja lie-flat / sleep stealth posture for low grass concealment
      const moving = horizSpeed > 0.2;
      if (moving) runPhase += dt * 6.5;
      else runPhase += dt * 1.8;
      const crawl = moving ? Math.sin(runPhase) : 0;

      pelvisY = 0.16;
      pelvisPitch = 1.42; // body lies flat horizontally along +Z
      torsoPitch = -0.10;
      torsoYaw = crawl * 0.18;
      headPitch = -0.82; // chin lifted slightly peering forward over grass
      lHipX = -0.15 + crawl * 0.35;
      rHipX = -0.15 - crawl * 0.35;
      lKneeX = 0.32 + Math.max(0, crawl) * 0.55;
      rKneeX = 0.32 + Math.max(0, -crawl) * 0.55;
      lShoX = -1.65 - crawl * 0.45;
      lShoZ = 0.38;
      lElbX = -0.85;
      rShoX = -1.25 + crawl * 0.35;
      rShoZ = -0.45;
      rElbX = -0.85;
      handRotX = 0.55;
      handRotY = -1.35;
      handRotZ = -0.25;
    } else if (stance === 'crouch') {
      // Ninja crouch-sneak posture for tall grass stealth
      const moving = horizSpeed > 0.25;
      if (moving) {
        runPhase += dt * 8.2;
        const half = Math.floor(runPhase / Math.PI);
        if (half !== lastStepHalf) {
          lastStepHalf = half;
          if (onFootstep) onFootstep(false);
        }
      } else {
        runPhase += dt * 2.0;
      }
      const s = moving ? Math.sin(runPhase) : 0;
      const c = moving ? Math.cos(runPhase) : 0;

      pelvisY = 0.54 + Math.abs(c) * 0.03;
      torsoPitch = 0.38;
      torsoYaw = moving ? -s * 0.12 : 0.16;
      headPitch = -0.30;
      lHipX = -0.86 + s * 0.48;
      rHipX = -0.86 - s * 0.48;
      lKneeX = 1.46 - Math.max(0, s) * 0.25;
      rKneeX = 1.46 - Math.max(0, -s) * 0.25;
      lShoX = -0.35 - s * 0.3;
      lShoZ = 0.26;
      lElbX = -0.85;
      rShoX = -0.26 + s * 0.18;
      rShoZ = -0.36;
      rElbX = -0.82;
      handRotX = 0.18;
      handRotY = -0.45;
      handRotZ = -0.25;
    } else if (horizSpeed > 0.35) {
      const freq = 9.5 + speedRatio * 4.2;
      runPhase += dt * freq;

      const half = Math.floor(runPhase / Math.PI);
      if (half !== lastStepHalf) {
        lastStepHalf = half;
        if (onFootstep) onFootstep(speedRatio > 0.92);
      }

      const s = Math.sin(runPhase);
      const c = Math.cos(runPhase);

      pelvisY = 0.86 + Math.abs(c) * 0.075 * speedRatio;
      torsoPitch = 0.14 + 0.14 * speedRatio;
      torsoYaw = -s * 0.16 * speedRatio;

      const stride = 0.95 * Math.min(1.15, 0.55 + 0.55 * speedRatio);
      lHipX = s * stride;
      rHipX = -s * stride;

      lKneeX = Math.max(0.08, -c * 1.15 * speedRatio + 0.35);
      rKneeX = Math.max(0.08, c * 1.15 * speedRatio + 0.35);

      lShoX = currentStyle === 'bow' ? -0.45 + s * 0.14 : -s * stride * 0.95;
      // Right sword arm holds blade angled cleanly forward/outward above ground while running
      rShoX = 0.18 + s * stride * 0.32;
      lShoZ = currentStyle === 'bow' ? 0.24 : 0.14;
      rShoZ = -0.30;
      lElbX = currentStyle === 'bow' ? -0.88 : -1.15 - Math.max(0, -s) * 0.35;
      if (currentStyle === 'bow') {
        lHandRotX = 1.05;
        lHandRotZ = -0.22;
      }
      rElbX = -0.86 - Math.max(0, s) * 0.18;
      handRotX = 0.12;
      handRotY = -0.35;
      handRotZ = -0.22;
    } else {
      // Weapon-specific Idle Stances!
      runPhase += dt * 2.4;
      pelvisY = 0.88 + Math.sin(runPhase) * 0.015;
      torsoPitch = 0.05;
      if (currentStyle === 'dual') {
        // Dual Daggers assassin low crouch-ready guard
        torsoPitch = 0.14;
        torsoYaw = 0;
        lShoX = -0.45;
        lShoZ = 0.34;
        lElbX = -1.05;
        lHandRotX = 0.35;
        rShoX = -0.45;
        rShoZ = -0.34;
        rElbX = -1.05;
        handRotX = 0.35;
      } else if (currentStyle === 'thrust') {
        // Estoc Fencer side-on guard aiming forward
        torsoYaw = 0.48;
        headYaw = -0.38;
        lShoX = 0.32;
        lShoZ = 0.56;
        lElbX = -0.72;
        rShoX = -0.92;
        rShoZ = -0.18;
        rElbX = -0.52;
        handRotX = 0.45;
        handRotY = -0.12;
      } else if (currentStyle === 'heavy_sword') {
        // Odachi greatsword rested up/back over right shoulder
        torsoYaw = -0.18;
        lShoZ = 0.18;
        lElbX = -0.36;
        rShoX = -0.42;
        rShoZ = -0.42;
        rElbX = -1.48;
        handRotX = 0.72;
        handRotY = 0.35;
        handRotZ = -0.22;
      } else if (currentStyle === 'hammer') {
        // War Hammer weighty low grip
        torsoPitch = 0.10;
        torsoYaw = -0.24;
        lShoX = -0.18;
        lShoZ = 0.24;
        rShoX = 0.22;
        rShoZ = -0.42;
        rElbX = -0.78;
        handRotX = -0.10;
        handRotZ = -0.35;
      } else if (currentStyle === 'axe' || currentStyle === 'mace') {
        // Battle Axe / Mace chest-high brawler guard
        torsoPitch = 0.08;
        torsoYaw = -0.16;
        lShoX = -0.25;
        lShoZ = 0.26;
        lElbX = -0.65;
        rShoX = -0.46;
        rShoZ = -0.32;
        rElbX = -1.04;
        handRotX = 0.36;
        handRotZ = -0.20;
      } else if (currentStyle === 'bow') {
        // Mythical Bow held cleanly in left hand, right hand poised near chest
        torsoYaw = -0.25;
        headYaw = 0.22;
        lShoX = -0.35;
        lShoZ = 0.26;
        lElbX = -0.82;
        lHandRotX = 0.98;
        lHandRotZ = -0.24;
        rShoX = -0.15;
        rShoZ = -0.22;
        rElbX = -0.88;
      } else if (currentStyle === 'saber') {
        // Corsair Saber swashbuckler raised flourish
        torsoYaw = 0.20;
        lShoX = 0.16;
        lShoZ = 0.38;
        rShoX = -0.52;
        rShoZ = -0.36;
        rElbX = -0.92;
        handRotX = 0.45;
        handRotZ = -0.36;
      } else {
        // Katana sleek low-right ready stance
        torsoYaw = -0.10;
        lShoZ = 0.16;
        rShoZ = -0.24;
        lElbX = -0.32;
        rShoX = -0.22;
        rElbX = -0.82;
        handRotX = 0.42;
        handRotY = 0.18;
        handRotZ = -0.18;
      }
    }

    // ------------------------------------------------------------------
    // GUARD / PERFECT PARRY POSTURE (Overlays cleanly over move/crouch/stand)
    // ------------------------------------------------------------------
    if (guarding && !swing.active && !shouldHolster && currentStyle !== 'bow' && mode !== 'hang' && mode !== 'climb') {
      torsoYaw = -0.34;
      headYaw = 0.28;
      headPitch = -0.08;
      rShoX = parryActive ? -1.24 : -1.08;
      rShoZ = 0.34;
      rShoY = 0.44;
      rElbX = -1.28;
      handRotX = -0.42;
      handRotY = 0.35;
      handRotZ = 0.96;
      lShoX = -0.94;
      lShoZ = 0.16;
      lElbX = -1.36;
      if (currentStyle === 'dual') {
        lShoZ = -0.18;
        lHandRotZ = -0.88;
      }
    }

    // ------------------------------------------------------------------
    // MYTHICAL BOW: Synchronized Hold-to-Draw, Aim & Follow-Through Overlay
    // ------------------------------------------------------------------
    if (currentStyle === 'bow' && leftBowInstance?.userData?.setDraw) {
      const drawing = !!bowDraw?.drawing && mode !== 'hang' && mode !== 'climb';
      const rel = bowDraw?.releaseTimer || 0;
      const charge = THREE.MathUtils.clamp(bowDraw?.charge || 0, 0, 1);

      if (drawing) {
        leftBowInstance.userData.setDraw(charge, true);
        // Side-on balanced archer stance: left shoulder aims straight along world +Z target line
        torsoYaw = -0.68;
        headYaw = 0.64;
        headPitch = -0.04;

        // Bow arm extends straight forward aiming at target (Rz=+0.68 compensates torsoYaw=-0.68 in XYZ Euler!)
        lShoX = -1.52;
        lShoZ = 0.68;
        lShoY = 0.0;
        lElbX = -0.06;
        lHandRotX = 1.54;
        lHandRotY = 0.12;
        lHandRotZ = 0.0;

        // Draw arm starts forward near string nock (charge=0) and pulls cleanly straight back to cheek/jaw (charge=1)
        rShoX = THREE.MathUtils.lerp(-1.46, -1.48, charge);
        rShoZ = THREE.MathUtils.lerp(0.84, 0.06, charge);
        rShoY = 0.0;
        rElbX = THREE.MathUtils.lerp(-0.24, -2.06, charge);
        slashArc.visible = false;
      } else if (rel > 0) {
        const rp = 1 - Math.min(1, rel / 0.28);
        leftBowInstance.userData.setDraw(0, rp > 0.72);
        torsoYaw = THREE.MathUtils.lerp(-0.68, -0.28, rp);
        headYaw = THREE.MathUtils.lerp(0.64, 0.26, rp);

        // Bow arm holds steady with subtle upward recoil at shot
        const kick = Math.sin(Math.min(1, rp * 2.2) * Math.PI) * 0.12;
        lShoX = -1.52 - kick;
        lShoZ = THREE.MathUtils.lerp(0.68, 0.28, rp);
        lShoY = 0.0;
        lElbX = -0.06;
        lHandRotX = 1.54;
        lHandRotY = 0.12;
        lHandRotZ = 0.0;

        // Release hand snaps cleanly back-outward in archery follow-through
        rShoX = -1.32;
        rShoZ = THREE.MathUtils.lerp(0.06, -0.32, Math.min(1, rp * 2));
        rShoY = 0.0;
        rElbX = THREE.MathUtils.lerp(-2.06, -1.35, Math.min(1, rp * 2));

        slashArc.visible = rp < 0.55;
        slashArc.position.set(0, 1.32, 0.74);
        slashArc.rotation.set(Math.PI * 0.5, 0, 0);
        slashArc.scale.setScalar((bowDraw?.lastShotCharge >= 0.85 ? 0.92 : 0.48) + rp * 0.25);
        slashMat.opacity = rp < 0.55 ? (1 - rp / 0.55) * 0.85 : 0;
      } else {
        leftBowInstance.userData.setDraw(0, mode !== 'hang' && mode !== 'climb');
        if (stance === 'crouch') {
          lHandRotX = 1.05;
          lHandRotZ = -0.24;
        }
        slashArc.visible = false;
      }
    }

    // ------------------------------------------------------------------
    // WEAPON-SPECIFIC COMBO ANIMATIONS
    // ------------------------------------------------------------------
    if (swing.active && !shouldHolster && currentStyle !== 'bow') {
      const p = Math.min(1, swing.time / swing.duration);
      const slashAlpha = p > 0.18 && p < 0.78 ? Math.sin(((p - 0.18) / 0.6) * Math.PI) : 0;

      if (currentStyle === 'bow') {
        // MYTHICAL BOW: Archer sideways aim, full draw (0 -> 0.34), snap release & Starfall leap!
        const drawAmt = p < 0.34 ? Math.min(1, p / 0.32) : 0;
        const showArrow = p < 0.35 || p > 0.78;
        leftBowInstance?.userData?.setDraw?.(drawAmt, showArrow);

        if (swing.combo === 3) {
          // Starfall Nova leap
          const jump = p < 0.45 ? Math.sin((p / 0.45) * Math.PI) : 0;
          pelvisY = 0.88 + jump * 0.34;
        }
        torsoPitch = swing.combo === 5 ? 0.38 : 0.08;
        torsoYaw = -0.78;
        headYaw = 0.72;
        lShoX = -1.48;
        lShoZ = 0.14;
        lShoY = 0.22;
        lElbX = -0.08;
        lHandRotX = 1.54;
        lHandRotZ = -0.22;

        // Right arm pulls string smoothly back to jaw then snaps outward on release
        const pull = p < 0.34 ? p / 0.34 : Math.max(0, 1 - (p - 0.34) / 0.22);
        rShoX = THREE.MathUtils.lerp(-1.25, -1.42, pull);
        rShoZ = THREE.MathUtils.lerp(-0.35, -0.78, pull);
        rElbX = THREE.MathUtils.lerp(-0.45, -1.78, pull);
        slashArc.visible = p >= 0.33 && p <= 0.62;
        slashArc.position.set(0, 1.28, 0.72);
        slashArc.rotation.set(Math.PI * 0.5, 0, 0);
        slashArc.scale.setScalar(swing.combo === 3 ? 0.95 : 0.48);
        slashMat.opacity = p >= 0.33 && p <= 0.62 ? (1 - (p - 0.33) / 0.29) * 0.85 : 0;
      } else if (swing.combo === 5) {
        // Combo 5: Dash Attack (Thrust lunge for Estoc, Twin Spin for Daggers, Iai Dash for others)
        const s = p < 0.14 ? 0 : Math.min(1, (p - 0.14) / 0.56);
        const ease = 1 - Math.pow(1 - s, 3);
        pelvisY = 0.72;
        torsoPitch = 0.48;
        if (currentStyle === 'thrust') {
          torsoYaw = 0.55;
          rShoX = -1.55;
          rShoZ = -0.08;
          rElbX = -0.04;
          handRotX = 0.12;
          lShoX = 0.85;
          lShoZ = 0.5;
          slashArc.visible = slashAlpha > 0.02;
          slashArc.position.set(0, 1.0, 0.95);
          slashArc.rotation.set(Math.PI * 0.5, 0, 0);
          slashArc.scale.setScalar(0.55 + ease * 0.55);
          slashMat.opacity = slashAlpha * 0.95;
        } else {
          torsoYaw = THREE.MathUtils.lerp(-0.85, 1.05, ease);
          headYaw = -torsoYaw * 0.55;
          headPitch = -0.25;
          rShoX = THREE.MathUtils.lerp(-1.15, -1.52, ease);
          rShoZ = THREE.MathUtils.lerp(-1.35, 1.05, ease);
          rShoY = THREE.MathUtils.lerp(-0.95, 1.35, ease);
          rElbX = -0.18;
          lShoX = currentStyle === 'dual' ? THREE.MathUtils.lerp(-1.15, -1.52, ease) : 0.72;
          lShoZ = currentStyle === 'dual' ? THREE.MathUtils.lerp(1.35, -1.05, ease) : 0.45;
          lElbX = -0.35;
          handRotX = -0.15;
          handRotZ = -1.45;
          slashArc.visible = slashAlpha > 0.02;
          slashArc.position.set(0, 0.96, 0.36);
          slashArc.rotation.set(0.06, THREE.MathUtils.lerp(-1.1, 1.1, ease), 0.12);
          slashArc.scale.setScalar(1.32 + ease * 0.25);
          slashMat.opacity = slashAlpha * 0.95;
        }
        lHipX = -0.72;
        lKneeX = 1.05;
        rHipX = 0.52;
        rKneeX = 0.45;
      } else if (swing.combo === 6) {
        // Combo 6: Wall-Run Drive-By Outward Strike
        const ws = swing.wallSide || 1;
        const s = p < 0.15 ? 0 : Math.min(1, (p - 0.15) / 0.55);
        const ease = 1 - Math.pow(1 - s, 3);
        torsoYaw = THREE.MathUtils.lerp(-0.45 * ws, 0.78 * ws, ease);
        rShoX = -1.42;
        rShoZ = THREE.MathUtils.lerp(-1.25, 0.72, ease);
        rShoY = THREE.MathUtils.lerp(-0.65, 1.05, ease);
        rElbX = -0.22;
        handRotX = -0.15;
        handRotZ = -1.35;

        slashArc.visible = slashAlpha > 0.02;
        slashArc.position.set(-ws * 0.35, 1.05, 0.25);
        slashArc.rotation.set(0.12, THREE.MathUtils.lerp(-0.9, 0.9, ease), ws * 0.35);
        slashArc.scale.setScalar(1.18);
        slashMat.opacity = slashAlpha * 0.92;
      } else if (swing.combo === 4) {
        // Combo 4: Aerial 360 Spin (or plunging hammer/axe aerial slam!)
        const ease = 1 - Math.pow(1 - p, 2);
        spinY = ease * Math.PI * 2;
        torsoPitch = 0.26;
        rShoX = -1.45;
        rShoZ = -1.08;
        rElbX = -0.18;
        lShoX = -1.25;
        lShoZ = 0.85;
        handRotX = -0.15;
        handRotZ = -1.42;

        slashArc.visible = slashAlpha > 0.02;
        slashArc.position.set(0, 1.05, 0.15);
        slashArc.rotation.set(0.1, spinY, 0);
        slashArc.scale.setScalar(1.12);
        slashMat.opacity = slashAlpha * 0.9;
      } else if (currentStyle === 'thrust') {
        // ESTOC RAPIER COMBOS: Linear Thrusts & Spiral Skewer!
        if (swing.combo === 1) {
          const s = p < 0.16 ? 0 : Math.min(1, (p - 0.16) / 0.45);
          const punch = Math.sin(s * Math.PI);
          torsoPitch = 0.18 + punch * 0.22;
          torsoYaw = THREE.MathUtils.lerp(0.65, 0.32, s);
          headYaw = -torsoYaw * 0.7;
          rShoX = THREE.MathUtils.lerp(-0.35, -1.55, punch);
          rElbX = THREE.MathUtils.lerp(-1.45, -0.05, punch);
          handRotX = THREE.MathUtils.lerp(0.55, 0.06, punch);
          lShoX = 0.45;
          lShoZ = 0.62;
          slashArc.visible = slashAlpha > 0.02;
          slashArc.position.set(0, 1.05, 0.55 + punch * 0.6);
          slashArc.rotation.set(Math.PI * 0.5, 0, 0);
          slashArc.scale.setScalar(0.4 + punch * 0.45);
          slashMat.opacity = slashAlpha * 0.9;
        } else if (swing.combo === 2) {
          const pulse = Math.abs(Math.sin(p * Math.PI * 2.2));
          torsoPitch = 0.22;
          torsoYaw = 0.42;
          headYaw = -0.35;
          rShoX = -0.95 - pulse * 0.58;
          rElbX = -1.1 + pulse * 1.02;
          handRotX = 0.12;
          lShoX = 0.52;
          lShoZ = 0.58;
          slashArc.visible = pulse > 0.35;
          slashArc.position.set(0, 1.08, 0.5 + pulse * 0.65);
          slashArc.rotation.set(Math.PI * 0.5, 0, 0);
          slashArc.scale.setScalar(0.35 + pulse * 0.4);
          slashMat.opacity = pulse * 0.85;
        } else {
          // Spiral Skewer 360 thrust
          const ease = 1 - Math.pow(1 - p, 2);
          spinY = ease * Math.PI * 2;
          torsoPitch = 0.36;
          rShoX = -1.52;
          rElbX = -0.06;
          handRotX = 0.05;
          slashArc.visible = slashAlpha > 0.02;
          slashArc.position.set(0, 1.06, 0.95);
          slashArc.rotation.set(Math.PI * 0.5, 0, spinY);
          slashArc.scale.setScalar(0.65 + ease * 0.45);
          slashMat.opacity = slashAlpha * 0.95;
        }
      } else if (currentStyle === 'dual') {
        // TWIN DAGGERS COMBOS: Alternating Left Fang -> Right Rip -> Twin X-Cross!
        const s = p < 0.15 ? 0 : Math.min(1, (p - 0.15) / 0.55);
        const ease = 1 - Math.pow(1 - s, 3);
        if (swing.combo === 1) {
          // Left hand whips across
          torsoPitch = 0.22;
          torsoYaw = THREE.MathUtils.lerp(0.55, -0.72, ease);
          lShoX = THREE.MathUtils.lerp(-1.25, -1.48, ease);
          lShoZ = THREE.MathUtils.lerp(1.18, -0.82, ease);
          lShoY = THREE.MathUtils.lerp(0.75, -1.05, ease);
          lElbX = -0.25;
          lHandRotX = -0.15;
          lHandRotZ = 1.32;
          rShoX = -0.35;
          rElbX = -1.15;
          slashArc.visible = slashAlpha > 0.02;
          slashArc.position.set(0, 1.05, 0.28);
          slashArc.rotation.set(0.15, THREE.MathUtils.lerp(0.85, -0.85, ease), -0.2);
          slashArc.scale.setScalar(0.78);
          slashMat.opacity = slashAlpha * 0.9;
        } else if (swing.combo === 2) {
          // Right hand whips across
          torsoPitch = 0.22;
          torsoYaw = THREE.MathUtils.lerp(-0.55, 0.72, ease);
          rShoX = THREE.MathUtils.lerp(-1.25, -1.48, ease);
          rShoZ = THREE.MathUtils.lerp(-1.18, 0.82, ease);
          rShoY = THREE.MathUtils.lerp(-0.75, 1.05, ease);
          rElbX = -0.25;
          handRotX = -0.15;
          handRotZ = -1.32;
          lShoX = -0.35;
          lElbX = -1.15;
          slashArc.visible = slashAlpha > 0.02;
          slashArc.position.set(0, 1.08, 0.28);
          slashArc.rotation.set(-0.15, THREE.MathUtils.lerp(-0.85, 0.85, ease), 0.2);
          slashArc.scale.setScalar(0.82);
          slashMat.opacity = slashAlpha * 0.9;
        } else {
          // Twin X-Cross scissor cut!
          torsoPitch = 0.36;
          pelvisY = 0.82;
          rShoX = -1.42;
          rShoZ = THREE.MathUtils.lerp(-1.28, 0.55, ease);
          rElbX = -0.22;
          handRotZ = -1.25;
          lShoX = -1.42;
          lShoZ = THREE.MathUtils.lerp(1.28, -0.55, ease);
          lElbX = -0.22;
          lHandRotZ = 1.25;
          slashArc.visible = slashAlpha > 0.02;
          slashArc.position.set(0, 1.05, 0.35);
          slashArc.rotation.set(0.1, 0, 0.4);
          slashArc.scale.setScalar(0.95 + ease * 0.25);
          slashMat.opacity = slashAlpha * 0.95;
        }
      } else if ((currentStyle === 'hammer' || currentStyle === 'mace') && swing.combo === 3) {
        // WAR HAMMER / MACE FINISHER: Meteor Jump Ground Slam!
        const jump = p < 0.38 ? Math.sin((p / 0.38) * Math.PI * 0.5) : Math.max(0, 1 - (p - 0.38) / 0.28);
        const s = p < 0.26 ? 0 : Math.min(1, (p - 0.26) / 0.42);
        const ease = 1 - Math.pow(1 - s, 3);
        pelvisY = 0.84 + jump * 0.55 - ease * 0.20;
        torsoPitch = THREE.MathUtils.lerp(-0.28, 0.65, ease);
        rShoX = THREE.MathUtils.lerp(-2.95, -0.35, ease);
        rShoZ = -0.15;
        rElbX = THREE.MathUtils.lerp(-0.45, -0.18, ease);
        lShoX = THREE.MathUtils.lerp(-2.65, -0.25, ease);
        lShoZ = 0.28;
        handRotX = -0.15;
        slashArc.visible = slashAlpha > 0.02;
        slashArc.position.set(0, 0.32, 0.72);
        slashArc.rotation.set(0, 0, 0);
        slashArc.scale.setScalar(0.75 + ease * 1.15);
        slashMat.opacity = slashAlpha * 0.95;
      } else if ((currentStyle === 'axe' || currentStyle === 'saber') && swing.combo === 3) {
        // BATTLE AXE / SABER FINISHER: 360 Whirlwind Cleave!
        const ease = 1 - Math.pow(1 - p, 2);
        spinY = ease * Math.PI * 2;
        torsoPitch = 0.28;
        rShoX = -1.48;
        rShoZ = -1.05;
        rElbX = -0.15;
        lShoX = 0.45;
        lShoZ = 0.65;
        handRotX = -0.18;
        handRotZ = -1.42;
        slashArc.visible = slashAlpha > 0.02;
        slashArc.position.set(0, 1.05, 0.15);
        slashArc.rotation.set(0.05, spinY, 0);
        slashArc.scale.setScalar(1.22);
        slashMat.opacity = slashAlpha * 0.95;
      } else if (swing.combo === 1) {
        // Standard Combo 1 (forehand / chop / smash)
        const s = p < 0.22 ? 0 : Math.min(1, (p - 0.22) / 0.52);
        const ease = 1 - Math.pow(1 - s, 3);
        const isChop = currentStyle === 'axe';
        torsoPitch = isChop ? THREE.MathUtils.lerp(-0.1, 0.34, ease) : 0.24;
        torsoYaw = THREE.MathUtils.lerp(-0.58, 0.78, ease);
        headYaw = -torsoYaw * 0.6;
        rShoX = isChop ? THREE.MathUtils.lerp(-2.35, -0.45, ease) : THREE.MathUtils.lerp(-1.25, -1.48, ease);
        rShoZ = THREE.MathUtils.lerp(-1.22, 0.85, ease);
        rShoY = THREE.MathUtils.lerp(-0.75, 1.15, ease);
        rElbX = -0.28;
        lShoX = -0.45;
        lShoZ = 0.48;
        lElbX = -0.95;
        handRotX = -0.15;
        handRotZ = isChop ? -0.65 : -1.38;

        slashArc.visible = slashAlpha > 0.02;
        slashArc.position.set(0, 1.08, 0.28);
        slashArc.rotation.set(isChop ? 0.45 : 0.08, THREE.MathUtils.lerp(-0.7, 0.9, ease), isChop ? 0.65 : 0.05);
        slashArc.scale.setScalar((currentStyle === 'heavy_sword' ? 1.25 : 0.95) + ease * 0.22);
        slashMat.opacity = slashAlpha * 0.85;
      } else if (swing.combo === 2) {
        // Combo 2: Rising Uppercut / Backhand Slash
        const s = p < 0.2 ? 0 : Math.min(1, (p - 0.2) / 0.54);
        const ease = 1 - Math.pow(1 - s, 3);
        torsoPitch = 0.20;
        torsoYaw = THREE.MathUtils.lerp(0.68, -0.68, ease);
        headYaw = -torsoYaw * 0.6;
        rShoX = THREE.MathUtils.lerp(-0.62, -2.02, ease);
        rShoZ = THREE.MathUtils.lerp(0.72, -1.18, ease);
        rShoY = THREE.MathUtils.lerp(0.95, -0.82, ease);
        rElbX = -0.22;
        lShoX = 0.35;
        lShoZ = 0.42;
        lElbX = -0.85;
        handRotX = -0.12;
        handRotZ = 0.88;

        slashArc.visible = slashAlpha > 0.02;
        slashArc.position.set(0, 1.12, 0.3);
        slashArc.rotation.set(-0.22, THREE.MathUtils.lerp(0.85, -0.85, ease), -0.62);
        slashArc.scale.setScalar((currentStyle === 'heavy_sword' ? 1.28 : 0.95) + ease * 0.24);
        slashMat.opacity = slashAlpha * 0.88;
      } else {
        // Combo 3: Heavy Overhead Cleave / Guillotine (Katana & Odachi)
        const wind = p < 0.28 ? p / 0.28 : 1;
        const s = p < 0.28 ? 0 : Math.min(1, (p - 0.28) / 0.46);
        const ease = 1 - Math.pow(1 - s, 3);
        pelvisY = p < 0.28 ? 0.94 : 0.88 - ease * 0.14;
        torsoPitch = THREE.MathUtils.lerp(-0.22 * wind, 0.52, ease);
        torsoYaw = THREE.MathUtils.lerp(-0.35, 0.38, ease);
        rShoX = THREE.MathUtils.lerp(-2.82 * wind, -0.32, ease);
        rShoZ = -0.22;
        rShoY = THREE.MathUtils.lerp(-0.15, 0.25, ease);
        rElbX = THREE.MathUtils.lerp(-0.62, -0.18, ease);
        lShoX = THREE.MathUtils.lerp(-1.4 * wind, 0.45, ease);
        lShoZ = 0.35;
        handRotX = -0.22;
        handRotZ = 0.05;

        slashArc.visible = slashAlpha > 0.02;
        slashArc.position.set(0.05, 1.16, 0.34);
        slashArc.rotation.set(THREE.MathUtils.lerp(-0.75, 0.65, ease), 0, Math.PI * 0.5);
        slashArc.scale.setScalar((currentStyle === 'heavy_sword' ? 1.35 : 1.02) + ease * 0.25);
        slashMat.opacity = slashAlpha * 0.95;
      }
    } else if (currentStyle !== 'bow') {
      slashArc.visible = false;
    }

    scaleGroup.rotation.y = spinY;

    pelvis.position.y += (pelvisY - pelvis.position.y) * lerpRate;
    pelvis.position.z += (pelvisZ - pelvis.position.z) * lerpRate;
    pelvis.rotation.x += (pelvisPitch - pelvis.rotation.x) * lerpRate;
    pelvis.rotation.z += (pelvisRoll - pelvis.rotation.z) * lerpRate;

    torso.rotation.x += (torsoPitch - torso.rotation.x) * lerpRate;
    torso.rotation.y += (torsoYaw - torso.rotation.y) * lerpRate;
    headGroup.rotation.x += (headPitch - headGroup.rotation.x) * lerpRate;
    headGroup.rotation.y += (headYaw - headGroup.rotation.y) * lerpRate;

    leftLeg.hip.rotation.x += (lHipX - leftLeg.hip.rotation.x) * lerpRate;
    rightLeg.hip.rotation.x += (rHipX - rightLeg.hip.rotation.x) * lerpRate;
    leftLeg.knee.rotation.x += (lKneeX - leftLeg.knee.rotation.x) * lerpRate;
    rightLeg.knee.rotation.x += (rKneeX - rightLeg.knee.rotation.x) * lerpRate;

    leftArm.shoulder.rotation.x += (lShoX - leftArm.shoulder.rotation.x) * lerpRate;
    leftArm.shoulder.rotation.y += (lShoY - leftArm.shoulder.rotation.y) * lerpRate;
    leftArm.shoulder.rotation.z += (lShoZ - leftArm.shoulder.rotation.z) * lerpRate;
    leftArm.elbow.rotation.x += (lElbX - leftArm.elbow.rotation.x) * lerpRate;

    rightArm.shoulder.rotation.x += (rShoX - rightArm.shoulder.rotation.x) * lerpRate;
    rightArm.shoulder.rotation.y += (rShoY - rightArm.shoulder.rotation.y) * lerpRate;
    rightArm.shoulder.rotation.z += (rShoZ - rightArm.shoulder.rotation.z) * lerpRate;
    rightArm.elbow.rotation.x += (rElbX - rightArm.elbow.rotation.x) * lerpRate;

    handSocket.rotation.x += (handRotX - handSocket.rotation.x) * lerpRate;
    handSocket.rotation.y += (handRotY - handSocket.rotation.y) * lerpRate;
    handSocket.rotation.z += (handRotZ - handSocket.rotation.z) * lerpRate;

    leftHandSocket.rotation.x += (lHandRotX - leftHandSocket.rotation.x) * lerpRate;
    leftHandSocket.rotation.y += (lHandRotY - leftHandSocket.rotation.y) * lerpRate;
    leftHandSocket.rotation.z += (lHandRotZ - leftHandSocket.rotation.z) * lerpRate;
  }

  function getBowMuzzleWorldPos(target = new THREE.Vector3()) {
    if (activeFbxRig) return activeFbxRig.getBowMuzzleWorldPos(target);
    return leftHandSocket.getWorldPosition(target);
  }

  return {
    root,
    update,
    setVariant,
    getVariant: () => activeVariantId,
    getCamLift: () => getCharacterVariantInfo(activeVariantId).camLift || 0,
    triggerLandSquash,
    triggerJumpStretch,
    triggerSwing,
    toggleSheathe,
    setWeapon,
    getBladeBaseWorldPos,
    getBladeTipWorldPos,
    getBowMuzzleWorldPos,
    get isSwinging() {
      return swing.active;
    },
    get comboStep() {
      return swing.combo;
    },
    get isSwordDrawn() {
      return !swordHolstered;
    },
  };
}
