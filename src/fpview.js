import * as THREE from 'three';
import {
  buildDownloadedWeaponMesh,
  buildMythicalBow,
  onWeaponModelReady,
  preloadWeaponModels,
} from './weaponModels.js';

/**
 * First-person viewmodel attached to the camera:
 * displays CC0 3D weapons (Katana, Twin Daggers, Odachi, Estoc, Battle Axe, War Hammer, Saber, Mace)
 * with weapon-specific guard poses, left-hand ledge grip, and unique combo animations.
 */
export function createFirstPersonViewmodel(camera) {
  preloadWeaponModels();

  const root = new THREE.Group();
  root.visible = false;
  camera.add(root);

  const armMat = new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.4, metalness: 0.55 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xc9d2dc, roughness: 0.28, metalness: 0.65 });
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.5, metalness: 0.4 });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xe6eef6, roughness: 0.16, metalness: 0.88 });
  const edgeMat = new THREE.MeshStandardMaterial({
    color: 0xff8c2b,
    emissive: 0xff6d00,
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });

  // Right arm + main weapon pivot
  const rightPivot = new THREE.Group();
  rightPivot.position.set(0.28, -0.22, -0.44);
  root.add(rightPivot);

  const rForearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.22, 6, 8), trimMat);
  rForearm.rotation.x = Math.PI * 0.42;
  rForearm.position.set(0.02, -0.06, 0.14);
  rightPivot.add(rForearm);

  const rGlove = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), jointMat);
  rightPivot.add(rGlove);

  const weaponGroup = new THREE.Group();
  // Positive rotation.x tilts the -Z weapon UPWARD at a crisp ready guard angle above the ground
  weaponGroup.rotation.set(0.66, 0.24, 0.22);
  rightPivot.add(weaponGroup);

  const fallbackMain = new THREE.Group();
  const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.22, 8), jointMat);
  hilt.rotation.x = Math.PI * 0.5;
  fallbackMain.add(hilt);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.055, 0.02), trimMat);
  guard.position.z = -0.10;
  fallbackMain.add(guard);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.045, 0.84), bladeMat);
  blade.position.z = -0.52;
  fallbackMain.add(blade);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.014, 0.82), edgeMat);
  edge.position.set(0, -0.022, -0.52);
  fallbackMain.add(edge);
  weaponGroup.add(fallbackMain);

  const cc0MainSlot = new THREE.Group();
  weaponGroup.add(cc0MainSlot);

  // Left arm (for Twin Daggers off-hand OR Dead Hang ledge grip)
  const leftPivot = new THREE.Group();
  leftPivot.position.set(-0.30, -0.22, -0.42);
  root.add(leftPivot);

  const lForearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.22, 6, 8), armMat);
  lForearm.rotation.x = Math.PI * 0.42;
  lForearm.position.set(-0.02, -0.06, 0.14);
  leftPivot.add(lForearm);

  const lGlove = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), trimMat);
  leftPivot.add(lGlove);

  const offWeapon = new THREE.Group();
  offWeapon.rotation.set(0.62, -0.24, -0.22);
  const fallbackOff = new THREE.Group();
  const offHilt = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.18, 8), jointMat);
  offHilt.rotation.x = Math.PI * 0.5;
  fallbackOff.add(offHilt);
  const offBlade = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.04, 0.52), bladeMat);
  offBlade.position.z = -0.36;
  fallbackOff.add(offBlade);
  const offEdge = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.012, 0.50), edgeMat);
  offEdge.position.set(0, -0.02, -0.36);
  fallbackOff.add(offEdge);
  offWeapon.add(fallbackOff);
  const cc0OffSlot = new THREE.Group();
  offWeapon.add(cc0OffSlot);
  offWeapon.visible = false;
  leftPivot.add(offWeapon);

  let dualWield = false;
  let currentWeapon = null;
  let currentStyle = 'katana';
  let fpBowInstance = null;
  let bobPhase = 0;
  let swingTimer = 0;
  let swingDuration = 0.26;
  let swingCombo = 1;

  function refreshWeaponVisuals() {
    if (!currentWeapon) return;
    cc0MainSlot.clear();
    cc0OffSlot.clear();
    fpBowInstance = null;

    if (currentWeapon.style === 'bow') {
      weaponGroup.visible = false;
      fallbackOff.visible = false;
      offWeapon.rotation.set(0, 0.08, -0.26);
      fpBowInstance = buildMythicalBow(-1);
      fpBowInstance.scale.setScalar(0.50);
      cc0OffSlot.add(fpBowInstance);
      return;
    }

    weaponGroup.visible = true;
    offWeapon.rotation.set(0.62, -0.24, -0.22);
    const mainMesh = buildDownloadedWeaponMesh(currentWeapon, -1);
    if (mainMesh) {
      cc0MainSlot.add(mainMesh);
      fallbackMain.visible = false;
    } else {
      fallbackMain.visible = true;
    }
    if (currentWeapon.dualWield) {
      const offMesh = buildDownloadedWeaponMesh(currentWeapon, -1);
      if (offMesh) {
        cc0OffSlot.add(offMesh);
        fallbackOff.visible = false;
      } else {
        fallbackOff.visible = true;
      }
    }
  }

  onWeaponModelReady(() => refreshWeaponVisuals());

  function setWeapon(weapon) {
    if (!weapon) return;
    currentWeapon = weapon;
    currentStyle = weapon.style || 'katana';
    const reachLen = (weapon.targetLength || 1.0) * (1 - (weapon.gripRatio || 0.22));
    const scLen = Math.max(0.45, reachLen / 0.84);
    const scWid = weapon.style === 'hammer' || weapon.style === 'axe' ? 1.45 : weapon.style === 'heavy_sword' ? 1.35 : 1.0;
    blade.scale.set(1, scWid, scLen);
    blade.position.z = -0.11 - reachLen * 0.5;
    edge.scale.set(1, scWid, scLen);
    edge.position.set(0, -0.022 * scWid, -0.11 - reachLen * 0.5);
    edgeMat.color.setHex(weapon.edgeColor);
    edgeMat.emissive.setHex(weapon.edgeColor);
    dualWield = !!weapon.dualWield;
    offWeapon.visible = dualWield || currentStyle === 'bow';
    refreshWeaponVisuals();
  }

  function triggerSwing(combo, duration = 0.26) {
    swingCombo = combo;
    swingDuration = duration;
    swingTimer = duration;
  }

  function setVisible(v) {
    root.visible = v;
  }

  function update(dt, { horizSpeed, mode, stance, hidden, dashing, bowDraw, guarding = false, parryActive = false }) {
    if (!root.visible) return;

    const activeSnappy = swingTimer > 0 || guarding || (currentStyle === 'bow' && (bowDraw?.drawing || (bowDraw?.releaseTimer || 0) > 0));
    const rate = 1 - Math.exp(-(swingTimer > 0 ? 32 : activeSnappy ? 26 : 18) * dt);
    bobPhase += dt * (horizSpeed > 0.35 ? 8.5 + horizSpeed * 0.45 : 2.2);
    const bobX = Math.cos(bobPhase * 0.5) * (horizSpeed > 0.35 ? 0.018 : 0.004);
    const bobY = Math.abs(Math.sin(bobPhase)) * (horizSpeed > 0.35 ? 0.022 : 0.005);

    edgeMat.emissiveIntensity = hidden ? 0.22 : parryActive ? 1.85 : guarding ? 1.2 : 0.9;

    // Weapon-specific idle ready stance
    let rx = 0.28 + bobX;
    let ry = -0.22 - bobY;
    let rz = -0.44;
    let rRotX = 0;
    let rRotY = 0;
    let rRotZ = 0;

    if (currentStyle === 'thrust') {
      // Estoc Fencer: blade pointed closer to center crosshair horizontally
      rx = 0.22 + bobX * 0.7;
      ry = -0.19 - bobY * 0.7;
      rz = -0.46;
      rRotX = -0.52;
      rRotY = -0.18;
      rRotZ = -0.12;
    } else if (currentStyle === 'heavy_sword') {
      // Odachi: broad heavy blade angled diagonal-high
      rx = 0.32 + bobX;
      ry = -0.24 - bobY;
      rz = -0.40;
      rRotX = 0.14;
      rRotZ = -0.32;
    } else if (currentStyle === 'hammer' || currentStyle === 'axe' || currentStyle === 'mace') {
      // Heavy basher/chopper ready grip
      rx = 0.30 + bobX;
      ry = -0.24 - bobY;
      rz = -0.42;
      rRotX = 0.08;
      rRotZ = 0.18;
    } else if (currentStyle === 'saber') {
      // Corsair Saber stylish angled guard
      rx = 0.28 + bobX;
      ry = -0.20 - bobY;
      rz = -0.44;
      rRotX = 0.10;
      rRotZ = 0.32;
    }

    // Left arm visible when dual-wielding, wielding the bow, or gripping a wall ledge
    const bowDrawing = currentStyle === 'bow' && !!bowDraw?.drawing;
    const bowReleasing = currentStyle === 'bow' && (bowDraw?.releaseTimer || 0) > 0;
    leftPivot.visible = dualWield || currentStyle === 'bow' || mode === 'hang' || mode === 'climb';
    rightPivot.visible = currentStyle !== 'bow' || bowDrawing || bowReleasing;
    if (lGlove) lGlove.visible = currentStyle !== 'bow';
    if (lForearm) lForearm.visible = currentStyle !== 'bow';
    if (rGlove) rGlove.visible = currentStyle !== 'bow';
    if (rForearm) rForearm.visible = currentStyle !== 'bow';
    let lx = currentStyle === 'bow' ? -0.27 - bobX * 0.5 : -0.30 - bobX;
    let ly = currentStyle === 'bow' ? -0.11 - bobY * 0.5 : dualWield ? -0.22 - bobY : -0.48;
    let lz = currentStyle === 'bow' ? -0.56 : -0.42;
    let lRotX = 0;
    let lRotY = 0;
    let lRotZ = 0;

    if (mode === 'hang' || mode === 'climb') {
      lx = -0.18;
      ly = mode === 'climb' ? -0.14 : -0.04;
      lz = -0.48;
      lRotX = 0.45;
      lRotZ = -0.25;
      rx = 0.36;
      ry = -0.24;
      rz = -0.42;
      rRotX = -0.10;
      rRotY = -0.42;
    } else if (dashing) {
      rx = 0.34;
      ry = -0.18;
      rz = -0.34;
      rRotX = -0.22;
      rRotZ = -0.32;
      lx = -0.36;
      ly = dualWield ? -0.20 : -0.46;
      lz = -0.36;
    } else if (currentStyle === 'bow') {
      if (bowDrawing) {
        const c = THREE.MathUtils.clamp(bowDraw?.charge || 0, 0, 1);
        fpBowInstance?.userData?.setDraw?.(c, true);
        // Clean archer sight picture: bow angled left of crosshair with clear upper & lower limbs & drawn arrow
        lx = THREE.MathUtils.lerp(-0.27, -0.20, c);
        ly = THREE.MathUtils.lerp(-0.11, -0.08, c);
        lz = THREE.MathUtils.lerp(-0.56, -0.60, c);
        lRotZ = THREE.MathUtils.lerp(-0.14, -0.20, c);
        rx = THREE.MathUtils.lerp(-0.16, 0.08, c);
        ry = THREE.MathUtils.lerp(-0.10, -0.14, c);
        rz = THREE.MathUtils.lerp(-0.48, -0.26, c);
        rRotY = 0.52;
      } else if (bowReleasing) {
        const rp = 1 - Math.min(1, (bowDraw?.releaseTimer || 0) / 0.28);
        fpBowInstance?.userData?.setDraw?.(0, rp > 0.72);
        const kick = Math.sin(Math.min(1, rp * 2.5) * Math.PI) * 0.03;
        lx = -0.20;
        ly = -0.08 + kick;
        lz = -0.58;
        lRotZ = -0.18;
        rx = 0.12;
        ry = -0.16;
        rz = -0.22;
        rRotY = 0.45;
      } else {
        fpBowInstance?.userData?.setDraw?.(0, true);
      }
    } else if (guarding && swingTimer <= 0 && currentStyle !== 'bow') {
      // Diagonal across-chest samurai parry / guard stance in 1st person
      rx = parryActive ? 0.05 : 0.10;
      ry = parryActive ? -0.04 : -0.08;
      rz = -0.40;
      rRotX = -0.32;
      rRotY = 0.52;
      rRotZ = 1.06;
      if (dualWield) {
        lx = -0.10;
        ly = -0.09;
        lz = -0.44;
        lRotX = -0.28;
        lRotY = -0.52;
        lRotZ = -1.04;
      }
    } else if (stance === 'prone') {
      rx = 0.26;
      ry = -0.14;
      rz = -0.44;
      rRotX = -0.42;
      rRotZ = 0.85;
      lx = -0.26;
      ly = -0.18;
      lz = -0.46;
      lRotX = -0.40;
      lRotZ = -0.82;
    } else if (stance === 'crouch') {
      rx = 0.26;
      ry = -0.18;
      rz = -0.42;
      rRotX = -0.05;
      rRotZ = 0.28;
      lx = -0.28;
      ly = -0.20;
      lz = -0.42;
      lRotX = -0.05;
      lRotZ = -0.26;
    }

    if (swingTimer > 0 && currentStyle !== 'bow') {
      swingTimer = Math.max(0, swingTimer - dt);
      const p = 1 - swingTimer / swingDuration;
      const s = p < 0.16 ? 0 : Math.min(1, (p - 0.16) / 0.56);
      const ease = 1 - Math.pow(1 - s, 3);

      if (currentStyle === 'bow') {
        const drawAmt = p < 0.34 ? Math.min(1, p / 0.32) : 0;
        const showArrow = p < 0.35 || p > 0.78;
        fpBowInstance?.userData?.setDraw?.(drawAmt, showArrow);

        // Aim bow cleanly left of crosshair; pull draw fist back & release with snap recoil
        lx = -0.22;
        ly = -0.03;
        lz = THREE.MathUtils.lerp(-0.50, -0.54, drawAmt);
        lRotZ = swingCombo === 3 ? -0.55 : -0.18;

        const pull = p < 0.34 ? p / 0.34 : Math.max(0, 1 - (p - 0.34) / 0.22);
        rx = THREE.MathUtils.lerp(0.24, 0.04, pull);
        ry = THREE.MathUtils.lerp(-0.18, -0.08, pull);
        rz = THREE.MathUtils.lerp(-0.46, -0.22, pull);
      } else if (currentStyle === 'thrust') {
        // Estoc Rapier: sharp straight-forward Z lunges!
        if (swingCombo === 2) {
          const pulse = Math.abs(Math.sin(p * Math.PI * 2.2));
          rx = 0.14;
          ry = -0.14;
          rz = -0.36 - pulse * 0.42;
          rRotX = -0.58;
          rRotY = -0.22;
        } else {
          const thrust = Math.sin(s * Math.PI);
          rx = THREE.MathUtils.lerp(0.24, 0.08, thrust);
          ry = -0.15;
          rz = THREE.MathUtils.lerp(-0.32, -0.88, thrust);
          rRotX = -0.62;
          rRotY = -0.22;
          rRotZ = swingCombo === 3 ? ease * Math.PI * 2 : 0;
        }
      } else if (currentStyle === 'dual') {
        // Twin Daggers: Left Fang -> Right Rip -> Twin X-Cross!
        if (swingCombo === 1) {
          lx = THREE.MathUtils.lerp(-0.38, 0.28, ease);
          ly = -0.16;
          lz = -0.52;
          lRotX = -0.55;
          lRotY = THREE.MathUtils.lerp(0.8, -1.05, ease);
          lRotZ = -1.1;
        } else if (swingCombo === 2) {
          rx = THREE.MathUtils.lerp(0.38, -0.28, ease);
          ry = -0.16;
          rz = -0.52;
          rRotX = -0.55;
          rRotY = THREE.MathUtils.lerp(-0.8, 1.05, ease);
          rRotZ = 1.1;
        } else {
          // Twin X-Cross!
          rx = THREE.MathUtils.lerp(0.42, -0.06, ease);
          lx = THREE.MathUtils.lerp(-0.42, 0.06, ease);
          ry = -0.15;
          ly = -0.15;
          rz = -0.54;
          lz = -0.54;
          rRotX = -0.62;
          lRotX = -0.62;
          rRotY = THREE.MathUtils.lerp(-0.85, 0.85, ease);
          lRotY = THREE.MathUtils.lerp(0.85, -0.85, ease);
          rRotZ = 0.85;
          lRotZ = -0.85;
        }
      } else if ((currentStyle === 'hammer' || currentStyle === 'mace') && swingCombo === 3) {
        // Meteor Ground Slam
        rx = 0.16;
        ry = THREE.MathUtils.lerp(0.28, -0.34, ease);
        rz = -0.52;
        rRotX = THREE.MathUtils.lerp(0.65, -1.35, ease);
      } else if (swingCombo === 2) {
        rx = THREE.MathUtils.lerp(-0.22, 0.38, ease);
        ry = THREE.MathUtils.lerp(-0.28, -0.06, ease);
        rz = -0.52;
        rRotX = THREE.MathUtils.lerp(-0.42, 0.20, ease);
        rRotY = THREE.MathUtils.lerp(0.9, -0.95, ease);
        rRotZ = -0.65;
      } else if (swingCombo === 3) {
        rx = 0.14;
        ry = THREE.MathUtils.lerp(0.20, -0.30, ease);
        rz = -0.50;
        rRotX = THREE.MathUtils.lerp(0.55, -1.15, ease);
      } else {
        rx = THREE.MathUtils.lerp(0.42, -0.34, ease);
        ry = -0.16;
        rz = -0.54;
        rRotX = -0.62;
        rRotY = THREE.MathUtils.lerp(-0.85, 1.15, ease);
        rRotZ = currentStyle === 'axe' ? 0.55 : 1.15;
      }
    }

    rightPivot.position.x += (rx - rightPivot.position.x) * rate;
    rightPivot.position.y += (ry - rightPivot.position.y) * rate;
    rightPivot.position.z += (rz - rightPivot.position.z) * rate;
    rightPivot.rotation.x += (rRotX - rightPivot.rotation.x) * rate;
    rightPivot.rotation.y += (rRotY - rightPivot.rotation.y) * rate;
    rightPivot.rotation.z += (rRotZ - rightPivot.rotation.z) * rate;

    leftPivot.position.x += (lx - leftPivot.position.x) * rate;
    leftPivot.position.y += (ly - leftPivot.position.y) * rate;
    leftPivot.position.z += (lz - leftPivot.position.z) * rate;
    leftPivot.rotation.x += (lRotX - leftPivot.rotation.x) * rate;
    leftPivot.rotation.y += (lRotY - leftPivot.rotation.y) * rate;
    leftPivot.rotation.z += (lRotZ - leftPivot.rotation.z) * rate;
  }

  return {
    root,
    setWeapon,
    triggerSwing,
    setVisible,
    update,
  };
}
