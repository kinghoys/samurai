import * as THREE from 'three';

/**
 * Reactive greybox Sentinel enemies positioned near walls, corridors, and corners
 * so players can knock them into walls (Wall-Splat) and chain Stylish Finishers.
 */
export function createEnemySystem(scene, colliders) {
  const specs = [
    { x: -3.8, y: 0.0, z: 7.5, patrolAxis: 'x', patrolSpan: 2.2 },
    { x: 2.2, y: 0.0, z: -3.5, patrolAxis: 'z', patrolSpan: 2.0 },
    { x: 5.5, y: 5.0, z: -3.0, patrolAxis: 'x', patrolSpan: 2.2 },
    { x: 17.5, y: 0.0, z: 10.5, patrolAxis: 'z', patrolSpan: 3.0 },
    { x: -4.2, y: 0.0, z: -14.2, patrolAxis: 'x', patrolSpan: 2.6 },
  ];

  const armorMat = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    roughness: 0.38,
    metalness: 0.6,
  });
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0xff4a2b,
    emissive: 0xff3314,
    emissiveIntensity: 0.7,
    roughness: 0.25,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xd8dfe8,
    roughness: 0.3,
    metalness: 0.65,
  });

  const enemyGroup = new THREE.Group();
  enemyGroup.name = 'greybox-enemies';
  scene.add(enemyGroup);
  let enabled = true;

  const enemies = [];
  const torsoGeom = new THREE.CapsuleGeometry(0.22, 0.34, 6, 10);
  const headGeom = new THREE.SphereGeometry(0.15, 10, 8);
  const visorGeom = new THREE.BoxGeometry(0.22, 0.06, 0.08);
  const shoulderGeom = new THREE.BoxGeometry(0.14, 0.22, 0.16);
  const ringGeom = new THREE.RingGeometry(0.42, 0.56, 20);
  ringGeom.rotateX(-Math.PI / 2);

  for (const s of specs) {
    const group = new THREE.Group();
    group.position.set(s.x, s.y, s.z);

    const torso = new THREE.Mesh(torsoGeom, armorMat);
    torso.position.y = 0.96;
    torso.castShadow = true;
    group.add(torso);

    const head = new THREE.Mesh(headGeom, trimMat);
    head.position.y = 1.46;
    head.castShadow = true;
    group.add(head);

    const eCoreMat = coreMat.clone();
    const visor = new THREE.Mesh(visorGeom, eCoreMat);
    visor.position.set(0, 1.46, 0.12);
    group.add(visor);

    const shL = new THREE.Mesh(shoulderGeom, trimMat);
    shL.position.set(-0.28, 1.16, 0);
    shL.castShadow = true;
    group.add(shL);

    const shR = new THREE.Mesh(shoulderGeom, trimMat);
    shR.position.set(0.28, 1.16, 0);
    shR.castShadow = true;
    group.add(shR);

    const splatRingMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const splatRing = new THREE.Mesh(ringGeom, splatRingMat);
    splatRing.position.y = 1.55;
    splatRing.visible = false;
    group.add(splatRing);

    enemyGroup.add(group);
    enemies.push({
      spawn: { ...s },
      x: s.x,
      y: s.y,
      z: s.z,
      vx: 0,
      vz: 0,
      yaw: 0,
      hp: 3,
      maxHp: 3,
      radius: 0.42,
      staggerTimer: 0,
      splatted: false,
      alerted: false,
      flashTimer: 0,
      respawnTimer: 0,
      patrolPhase: Math.random() * Math.PI * 2,
      group,
      torso,
      eCoreMat,
      splatRing,
    });
  }

  function step(dt, player, isPlayerHidden = false) {
    if (!enabled) return;
    const now = performance.now() * 0.001;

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
          e.group.visible = true;
          e.splatRing.visible = false;
        }
        continue;
      }

      if (e.flashTimer > 0) {
        e.flashTimer = Math.max(0, e.flashTimer - dt);
        e.eCoreMat.emissive.setHex(e.flashTimer > 0 ? 0xffffff : e.splatted ? 0xffd166 : 0xff3314);
      }

      if (e.staggerTimer > 0) {
        e.staggerTimer = Math.max(0, e.staggerTimer - dt);
        if (e.staggerTimer === 0) {
          e.splatted = false;
          e.splatRing.visible = false;
          e.eCoreMat.emissive.setHex(0xff3314);
        }
      }

      // Knockback velocity + Wall-Splat check
      const speed = Math.hypot(e.vx, e.vz);
      if (speed > 0.2) {
        const nx = e.x + e.vx * dt;
        const nz = e.z + e.vz * dt;
        let hitWall = null;

        for (const c of colliders) {
          if (c.type !== 'box') continue;
          if (c.maxY <= e.y + 0.35 || c.minY >= e.y + 1.5) continue;
          if (
            nx + e.radius > c.minX &&
            nx - e.radius < c.maxX &&
            nz + e.radius > c.minZ &&
            nz - e.radius < c.maxZ
          ) {
            hitWall = c;
            break;
          }
        }

        if (hitWall) {
          // WALL-SPLAT! Bounce slightly off wall & stun
          if (!e.splatted && speed > 4.5) {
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
          // Keep enemy on arena slab
          if (Math.abs(nx) < 28 && Math.abs(nz) < 28) {
            e.x = nx;
            e.z = nz;
          }
          const drag = Math.exp(-7.5 * dt);
          e.vx *= drag;
          e.vz *= drag;
        }
      } else if (e.staggerTimer <= 0) {
        // Patrol or spot exposed player (ignores player when hidden in tall/low grass!)
        const dx = player.x - e.x;
        const dz = player.z - e.z;
        const dist = Math.hypot(dx, dz);
        const canSee = !isPlayerHidden && dist < 8.5 && Math.abs(player.y - e.y) < 3.0;
        e.alerted = canSee;
        if (canSee) {
          e.yaw = Math.atan2(dx, dz);
          if (e.flashTimer <= 0) e.eCoreMat.emissive.setHex(0xff1e00);
        } else {
          if (e.flashTimer <= 0) e.eCoreMat.emissive.setHex(0x8a2818);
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
          }
        }
      }

      // Visual hover & stagger tilt
      e.group.position.set(e.x, e.y + Math.sin(now * 3.5 + e.spawn.x) * 0.06, e.z);
      e.group.rotation.y = e.yaw;
      e.torso.rotation.x = e.splatted ? -0.28 : 0;
      if (e.splatted) {
        e.splatRing.rotation.z += dt * 5;
      }
    }
  }

  /**
   * Resolves a player sword slash against active enemies within radius.
   * Returns an array of hit events: { enemy, wallSplat, finisher, x, y, z }.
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
        e.respawnTimer = 6.0;
        e.group.visible = false;
        e.splatRing.visible = false;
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

  return {
    enemies,
    step,
    resolveSlash,
    setEnabled,
  };
}
