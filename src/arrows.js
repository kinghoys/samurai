import * as THREE from 'three';
import { trimeshContainsPoint } from './meshCollider.js';

/**
 * Manages luminous Mythical Bow arrows & range collision against walls, targets,
 * sentinel enemies, and remote multiplayer players.
 */
export function createArrowSystem(scene) {
  const arrows = [];
  const shaftGeom = new THREE.CylinderGeometry(0.014, 0.01, 0.62, 6);
  shaftGeom.rotateX(Math.PI * 0.5);
  const tipGeom = new THREE.ConeGeometry(0.042, 0.14, 6);
  tipGeom.rotateX(Math.PI * 0.5);
  const fletchGeom = new THREE.BoxGeometry(0.09, 0.015, 0.14);

  function spawnArrow({
    x,
    y,
    z,
    dirX,
    dirY,
    dirZ,
    speed = 44,
    damage = 2,
    knockback = 11,
    color = 0x45e8ff,
    accentColor = 0xffe066,
    isNova = false,
    authoritativePvp = false,
    cosmeticPvp = false,
    shooterId = null,
    shooterName = 'Samurai Archer',
    enemyArrow = false,
    rewindMs = 0,
    ignoreLocalWorld = false,
    reflected = false,
  }) {
    const group = new THREE.Group();
    const shaftMat = new THREE.MeshBasicMaterial({ color: accentColor });
    const glowMat = new THREE.MeshBasicMaterial({ color });

    const shaft = new THREE.Mesh(shaftGeom, shaftMat);
    const tip = new THREE.Mesh(tipGeom, glowMat);
    tip.position.z = 0.34;
    const fletch = new THREE.Mesh(fletchGeom, glowMat);
    fletch.position.z = -0.25;
    const fletch2 = fletch.clone();
    fletch2.rotation.z = Math.PI * 0.5;

    group.add(shaft, tip, fletch, fletch2);
    if (isNova) {
      group.scale.setScalar(1.3);
    }

    group.position.set(x, y, z);
    const len = Math.hypot(dirX, dirY, dirZ) || 1;
    const vx = (dirX / len) * speed;
    const vy = (dirY / len) * speed;
    const vz = (dirZ / len) * speed;

    group.lookAt(x + vx, y + vy, z + vz);
    scene.add(group);

    arrows.push({
      mesh: group,
      shaftMat,
      glowMat,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      damage,
      knockback,
      color,
      isNova,
      authoritativePvp,
      cosmeticPvp,
      shooterId,
      shooterName,
      enemyArrow,
      rewindMs,
      ignoreLocalWorld,
      reflected,
      life: 2.2,
      stuck: false,
    });
  }

  const nearbyArrowColliders = [];

  function step(dt, { colliders, targets, vfx, enemySystem, multiplayer, sound, player, onTargetHit, onEnemyHit, onWallHit, onPlayerArrowHit }) {
    for (let i = arrows.length - 1; i >= 0; i--) {
      const a = arrows[i];
      a.life -= dt;
      if (a.life <= 0) {
        scene.remove(a.mesh);
        a.shaftMat.dispose();
        a.glowMat.dispose();
        arrows.splice(i, 1);
        continue;
      }

      if (a.stuck) continue;

      const prevX = a.x;
      const prevY = a.y;
      const prevZ = a.z;

      a.vy -= 4.8 * dt;
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.z += a.vz * dt;
      a.mesh.position.set(a.x, a.y, a.z);
      a.mesh.lookAt(a.x + a.vx, a.y + a.vy, a.z + a.vz);

      if (Math.random() < 0.7) {
        vfx.spawnSparks(a.x, a.y, a.z, {
          count: 1,
          color: a.color,
          speed: 1.2,
          up: 0.3,
          life: 0.14,
          scale: a.isNova ? 1.15 : 0.75,
        });
      }

      const speed = Math.hypot(a.vx, a.vy, a.vz) || 1;
      const aimX = a.vx / speed;
      const aimZ = a.vz / speed;

      // 1. Check practice targets (skipped for remote observer & enemy bot arrows)
      let hitSomething = false;
      if (!a.ignoreLocalWorld && !a.enemyArrow) {
        for (const t of targets) {
          if (t.cooldown > 0) continue;
          const dx = t.x - a.x;
          const dz = t.z - a.z;
          const dy = t.y - a.y;
          if (dx * dx + dz * dz < 1.15 * 1.15 && Math.abs(dy) < 1.3) {
            onTargetHit?.(t, a);
            hitSomething = true;
            break;
          }
        }
      }
      if (hitSomething) {
        a.life = 0;
        continue;
      }

      // 1b. Check Bot-fired Arrows hitting or being deflected by the Local Player
      if (a.enemyArrow && player && onPlayerArrowHit) {
        const pdx = player.x - a.x;
        const pdz = player.z - a.z;
        const pdy = (player.y + 0.95) - a.y;
        if (pdx * pdx + pdz * pdz < 0.95 * 0.95 && Math.abs(pdy) < 1.15) {
          const outcome = onPlayerArrowHit(a);
          if (outcome === 'parried') {
            a.enemyArrow = false;
            a.reflected = true;
            a.vx = -a.vx * 1.3;
            a.vy = Math.max(1.2, Math.abs(a.vy) + 1.1);
            a.vz = -a.vz * 1.3;
            a.color = 0xffe066;
            a.glowMat.color.setHex(0xffe066);
            a.damage = 3;
            a.isNova = true;
            a.life = 2.0;
            continue;
          }
          a.life = 0;
          continue;
        }
      }

      // 2. Check Sentinels (skipped for remote observer & enemy bot arrows)
      if (enemySystem && !a.ignoreLocalWorld && !a.enemyArrow) {
        const hits = enemySystem.resolveSlash(
          a.x,
          a.y - 0.85,
          a.z,
          aimX,
          aimZ,
          1.25,
          a.knockback,
          a.damage,
          a.isNova,
          onWallHit,
          false
        );
        if (hits.length > 0) {
          onEnemyHit?.(hits, a);
          a.life = 0;
          continue;
        }
      }

      // 3. Check Multiplayer remote players (Host-Authoritative Lag-Compensated Rewind when active!)
      if (multiplayer && !a.cosmeticPvp) {
        if (a.authoritativePvp && multiplayer.resolveLagCompensatedArrow) {
          const curSpeed = Math.hypot(a.vx, a.vy, a.vz) || 1;
          const pvpRes = multiplayer.resolveLagCompensatedArrow({
            x: a.x,
            y: a.y,
            z: a.z,
            aimX,
            aimY: a.vy / curSpeed,
            aimZ,
            speed: curSpeed,
            hitRadius: 1.15,
            knockback: a.knockback,
            damage: a.damage,
            isHeavy: a.isNova,
            shooterId: a.shooterId,
            rewindMs: a.rewindMs,
            reflected: !!a.reflected,
          });
          if (pvpRes?.hits?.length > 0 || pvpRes?.parried) {
            if (pvpRes.hits?.length > 0) onEnemyHit?.(pvpRes.hits, a);
            a.life = 0;
            continue;
          }
        } else {
          const pvpHits = multiplayer.resolvePlayerSlash(
            a.x,
            a.y - 0.85,
            a.z,
            aimX,
            aimZ,
            1.15,
            a.knockback,
            a.damage,
            a.isNova,
            false
          );
          if (pvpHits.length > 0) {
            onEnemyHit?.(pvpHits, a);
            a.life = 0;
            continue;
          }
        }
      }

      // 4. Check floor / colliders (embed arrow briefly!)
      if (a.y <= 0.04) {
        a.y = 0.04;
        a.mesh.position.y = 0.04;
        a.stuck = true;
        a.life = Math.min(a.life, 0.55);
        vfx.spawnRing(a.x, 0.06, a.z, { color: a.color, startScale: 0.2, endScale: a.isNova ? 2.8 : 1.4, life: 0.24 });
        vfx.spawnSparks(a.x, 0.12, a.z, { count: a.isNova ? 12 : 6, color: a.color, speed: 4.5, up: 2.4, life: 0.26 });
        if (a.isNova) sound?.playSwordHit?.();
        continue;
      }

      const arrowHitList = colliders.spatialGrid
        ? colliders.spatialGrid.query(a.x - 1.2, a.z - 1.2, a.x + 1.2, a.z + 1.2, nearbyArrowColliders)
        : colliders;
      for (const c of arrowHitList) {
        let hitWorld = false;
        if (c.type === 'cylinder') {
          if (a.y >= c.minY && a.y <= c.maxY) {
            const dx = a.x - c.cx;
            const dz = a.z - c.cz;
            hitWorld = dx * dx + dz * dz <= c.radius * c.radius;
          }
        } else if (c.type === 'trimesh') {
          hitWorld = trimeshContainsPoint(a.x, a.y, a.z, 0.08, c);
        } else if (
          a.x >= c.minX &&
          a.x <= c.maxX &&
          a.y >= c.minY &&
          a.y <= c.maxY &&
          a.z >= c.minZ &&
          a.z <= c.maxZ
        ) {
          hitWorld = true;
        }
        if (hitWorld) {
          // Step back slightly so fletch sticks out cleanly
          a.x = prevX;
          a.y = prevY;
          a.z = prevZ;
          a.mesh.position.set(a.x, a.y, a.z);
          a.stuck = true;
          a.life = Math.min(a.life, 0.65);
          vfx.spawnSparks(a.x, a.y, a.z, { count: a.isNova ? 14 : 6, color: a.color, speed: 4.2, up: 1.8, life: 0.25 });
          if (a.isNova) {
            vfx.spawnRing(a.x, a.y, a.z, { color: a.color, startScale: 0.25, endScale: 2.5, life: 0.25 });
            sound?.playSwordHit?.();
          }
          break;
        }
      }
    }
  }

  return {
    spawnArrow,
    step,
  };
}
