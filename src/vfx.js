import * as THREE from 'three';

/**
 * Zero-GC pooled 3D VFX manager:
 * - Glowing additive sparks (blade tips, dash, ledge grabs)
 * - Expanding shockwave rings (landings, dashes, beacons, target hits)
 * - Tumbling target shatter shards
 * - Translucent cyan dash afterimage echoes
 */
export function createVFXSystem(scene) {
  // 1. Additive glowing sparks
  const sparks = [];
  const sparkGeom = new THREE.BoxGeometry(0.11, 0.11, 0.11);
  for (let i = 0; i < 64; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffa642,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(sparkGeom, mat);
    mesh.visible = false;
    scene.add(mesh);
    sparks.push({ mesh, mat, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.3, gravity: 9 });
  }

  function spawnSparks(x, y, z, { count = 8, color = 0xffa642, speed = 4.5, up = 2.6, life = 0.32, scale = 1 } = {}) {
    let spawned = 0;
    for (const s of sparks) {
      if (s.life > 0) continue;
      s.life = life * (0.75 + Math.random() * 0.5);
      s.maxLife = s.life;
      s.gravity = 10;
      const a = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.85) * speed;
      s.vx = Math.cos(a) * spd;
      s.vy = (0.4 + Math.random() * 0.9) * up;
      s.vz = Math.sin(a) * spd;
      s.mat.color.setHex(color);
      s.mat.opacity = 0.95;
      s.mesh.position.set(
        x + (Math.random() - 0.5) * 0.25,
        y + (Math.random() - 0.5) * 0.2,
        z + (Math.random() - 0.5) * 0.25
      );
      s.mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      s.mesh.scale.setScalar(scale);
      s.mesh.visible = true;
      spawned++;
      if (spawned >= count) break;
    }
  }

  // 2. Expanding shockwave rings
  const rings = [];
  const ringGeom = new THREE.RingGeometry(0.45, 0.62, 28);
  ringGeom.rotateX(-Math.PI * 0.5);
  for (let i = 0; i < 16; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(ringGeom, mat);
    mesh.visible = false;
    scene.add(mesh);
    rings.push({ mesh, mat, life: 0, maxLife: 0.28, startScale: 0.4, endScale: 2.8 });
  }

  function spawnRing(x, y, z, { color = 0x74f2ff, startScale = 0.4, endScale = 2.6, life = 0.28, tiltX = 0, tiltZ = 0 } = {}) {
    for (const r of rings) {
      if (r.life > 0) continue;
      r.life = life;
      r.maxLife = life;
      r.startScale = startScale;
      r.endScale = endScale;
      r.mat.color.setHex(color);
      r.mat.opacity = 0.85;
      r.mesh.position.set(x, y + 0.05, z);
      r.mesh.rotation.set(tiltX, 0, tiltZ);
      r.mesh.scale.setScalar(startScale);
      r.mesh.visible = true;
      break;
    }
  }

  // 3. Tumbling orange crystal shatter shards
  const shards = [];
  const shardGeom = new THREE.OctahedronGeometry(0.16, 0);
  for (let i = 0; i < 24; i++) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xff7b1a,
      emissive: 0xff5500,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      transparent: true,
      opacity: 1,
    });
    const mesh = new THREE.Mesh(shardGeom, mat);
    mesh.visible = false;
    scene.add(mesh);
    shards.push({ mesh, mat, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, life: 0, maxLife: 0.55 });
  }

  function spawnShatter(x, y, z, count = 8, color = 0xff7b1a) {
    let spawned = 0;
    for (const sh of shards) {
      if (sh.life > 0) continue;
      sh.life = 0.45 + Math.random() * 0.25;
      sh.maxLife = sh.life;
      const a = Math.random() * Math.PI * 2;
      const spd = 2.2 + Math.random() * 3.8;
      sh.vx = Math.cos(a) * spd;
      sh.vy = 3.2 + Math.random() * 3.5;
      sh.vz = Math.sin(a) * spd;
      sh.rx = (Math.random() - 0.5) * 14;
      sh.ry = (Math.random() - 0.5) * 14;
      sh.mat.color.setHex(color);
      sh.mat.emissive.setHex(color);
      sh.mat.opacity = 1;
      sh.mesh.position.set(x, y, z);
      sh.mesh.scale.setScalar(0.8 + Math.random() * 0.5);
      sh.mesh.visible = true;
      spawned++;
      if (spawned >= count) break;
    }
  }

  // 3B. True 3D Anime Sword Ribbon Trail (rolling triangle strip)
  const RIBBON_SEGMENTS = 14;
  const ribbonPositions = new Float32Array(RIBBON_SEGMENTS * 2 * 3);
  const ribbonColors = new Float32Array(RIBBON_SEGMENTS * 2 * 3);
  const ribbonIndices = [];
  for (let i = 0; i < RIBBON_SEGMENTS - 1; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    ribbonIndices.push(a, b, c, b, d, c);
  }
  const ribbonGeom = new THREE.BufferGeometry();
  ribbonGeom.setAttribute('position', new THREE.BufferAttribute(ribbonPositions, 3));
  ribbonGeom.setAttribute('color', new THREE.BufferAttribute(ribbonColors, 3));
  ribbonGeom.setIndex(ribbonIndices);

  const ribbonMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const ribbonMesh = new THREE.Mesh(ribbonGeom, ribbonMat);
  ribbonMesh.frustumCulled = false;
  ribbonMesh.visible = false;
  scene.add(ribbonMesh);

  const ribbonHistory = [];
  const ribbonColorObj = new THREE.Color(0xffa042);

  function pushRibbonSample(baseVec, tipVec, colorHex = 0xffa042) {
    ribbonColorObj.setHex(colorHex);
    ribbonHistory.unshift({
      bx: baseVec.x,
      by: baseVec.y,
      bz: baseVec.z,
      tx: tipVec.x,
      ty: tipVec.y,
      tz: tipVec.z,
    });
    if (ribbonHistory.length > RIBBON_SEGMENTS) {
      ribbonHistory.length = RIBBON_SEGMENTS;
    }
    updateRibbonGeometry();
  }

  function fadeRibbonSample() {
    if (ribbonHistory.length === 0) {
      ribbonMesh.visible = false;
      return;
    }
    ribbonHistory.pop();
    if (ribbonHistory.length < 2) {
      ribbonHistory.length = 0;
      ribbonMesh.visible = false;
      return;
    }
    updateRibbonGeometry();
  }

  function updateRibbonGeometry() {
    if (ribbonHistory.length < 2) {
      ribbonMesh.visible = false;
      return;
    }
    ribbonMesh.visible = true;
    const count = ribbonHistory.length;
    for (let i = 0; i < RIBBON_SEGMENTS; i++) {
      const sample = ribbonHistory[Math.min(i, count - 1)];
      const fade = i < count ? Math.pow(1 - i / count, 1.4) : 0;
      const baseIdx = i * 6;
      ribbonPositions[baseIdx] = sample.bx;
      ribbonPositions[baseIdx + 1] = sample.by;
      ribbonPositions[baseIdx + 2] = sample.bz;
      ribbonPositions[baseIdx + 3] = sample.tx;
      ribbonPositions[baseIdx + 4] = sample.ty;
      ribbonPositions[baseIdx + 5] = sample.tz;

      ribbonColors[baseIdx] = ribbonColorObj.r * fade * 0.35;
      ribbonColors[baseIdx + 1] = ribbonColorObj.g * fade * 0.35;
      ribbonColors[baseIdx + 2] = ribbonColorObj.b * fade * 0.35;
      ribbonColors[baseIdx + 3] = ribbonColorObj.r * fade;
      ribbonColors[baseIdx + 4] = ribbonColorObj.g * fade;
      ribbonColors[baseIdx + 5] = ribbonColorObj.b * fade;
    }
    ribbonGeom.attributes.position.needsUpdate = true;
    ribbonGeom.attributes.color.needsUpdate = true;
  }

  // 4. Translucent dash afterimage silhouettes
  const afterimages = [];
  const torsoGhostGeom = new THREE.CapsuleGeometry(0.16, 0.22, 4, 8);
  const headGhostGeom = new THREE.SphereGeometry(0.125, 8, 8);
  const legGhostGeom = new THREE.CapsuleGeometry(0.06, 0.48, 4, 6);

  for (let i = 0; i < 12; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x52ebff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const group = new THREE.Group();
    const torso = new THREE.Mesh(torsoGhostGeom, mat);
    torso.position.set(0, 1.10, 0.08);
    torso.rotation.x = 0.45;
    group.add(torso);

    const head = new THREE.Mesh(headGhostGeom, mat);
    head.position.set(0, 1.46, 0.22);
    group.add(head);

    const legL = new THREE.Mesh(legGhostGeom, mat);
    legL.position.set(-0.11, 0.55, -0.05);
    legL.rotation.x = 0.4;
    group.add(legL);

    const legR = new THREE.Mesh(legGhostGeom, mat);
    legR.position.set(0.11, 0.55, 0.14);
    legR.rotation.x = -0.35;
    group.add(legR);

    group.visible = false;
    scene.add(group);
    afterimages.push({ group, mat, life: 0, maxLife: 0.24 });
  }

  function spawnAfterimage(x, y, z, yaw, color = 0x52ebff) {
    for (const a of afterimages) {
      if (a.life > 0) continue;
      a.life = 0.24;
      a.maxLife = 0.24;
      a.mat.color.setHex(color);
      a.mat.opacity = 0.42;
      a.group.position.set(x, y, z);
      a.group.rotation.y = yaw;
      a.group.scale.setScalar(1);
      a.group.visible = true;
      break;
    }
  }

  function update(dt) {
    for (const s of sparks) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.mesh.visible = false;
        continue;
      }
      s.vy -= s.gravity * dt;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      s.mesh.rotation.x += 8 * dt;
      s.mesh.rotation.y += 10 * dt;
      const k = s.life / s.maxLife;
      s.mesh.scale.setScalar(Math.max(0.05, k));
      s.mat.opacity = k;
    }

    for (const r of rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      if (r.life <= 0) {
        r.mesh.visible = false;
        continue;
      }
      const p = 1 - r.life / r.maxLife;
      const ease = 1 - Math.pow(1 - p, 2);
      const sc = r.startScale + (r.endScale - r.startScale) * ease;
      r.mesh.scale.setScalar(sc);
      r.mat.opacity = (1 - p) * 0.85;
    }

    for (const sh of shards) {
      if (sh.life <= 0) continue;
      sh.life -= dt;
      if (sh.life <= 0) {
        sh.mesh.visible = false;
        continue;
      }
      sh.vy -= 18 * dt;
      sh.mesh.position.x += sh.vx * dt;
      sh.mesh.position.y += sh.vy * dt;
      sh.mesh.position.z += sh.vz * dt;
      sh.mesh.rotation.x += sh.rx * dt;
      sh.mesh.rotation.y += sh.ry * dt;
      const k = sh.life / sh.maxLife;
      sh.mat.opacity = k;
      sh.mesh.scale.setScalar(0.5 + 0.5 * k);
    }

    for (const a of afterimages) {
      if (a.life <= 0) continue;
      a.life -= dt;
      if (a.life <= 0) {
        a.group.visible = false;
        continue;
      }
      const k = a.life / a.maxLife;
      a.mat.opacity = k * 0.42;
      a.group.scale.setScalar(0.95 + (1 - k) * 0.12);
    }
  }

  return {
    spawnSparks,
    spawnRing,
    spawnShatter,
    spawnAfterimage,
    pushRibbonSample,
    fadeRibbonSample,
    update,
  };
}
