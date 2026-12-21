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

  // 5. 3D Sound Ripple Echo Rings (visible through cover/around corners when sprinting/clashing)
  const ripples = [];
  const rippleGeom = new THREE.RingGeometry(0.84, 0.98, 36);
  rippleGeom.rotateX(-Math.PI * 0.5);
  for (let i = 0; i < 18; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xe8f6ff,
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(rippleGeom, mat);
    mesh.visible = false;
    mesh.renderOrder = 10;
    scene.add(mesh);
    ripples.push({ mesh, mat, life: 0, maxLife: 0.65, endRadius: 4.5, maxOp: 0.55 });
  }

  function spawnSoundRipple(x, y, z, { radius = 4.6, color = 0xe8f6ff, opacity = 0.52, life = 0.65 } = {}) {
    for (const rp of ripples) {
      if (rp.life > 0) continue;
      rp.life = life;
      rp.maxLife = life;
      rp.endRadius = radius;
      rp.maxOp = opacity;
      rp.mat.color.setHex(color);
      rp.mat.opacity = opacity;
      rp.mesh.position.set(x, y + 0.05, z);
      rp.mesh.scale.setScalar(0.25);
      rp.mesh.visible = true;
      break;
    }
  }

  // 6. Sumi-e Ink Splatter Bursts (crisp non-additive ink drops for Samurai hits & parries)
  const inkDrops = [];
  const inkGeom = new THREE.BoxGeometry(0.13, 0.13, 0.13);
  const inkMat = new THREE.MeshBasicMaterial({ color: 0x0b0d12, transparent: true, opacity: 0.9 });
  for (let i = 0; i < 36; i++) {
    const m = new THREE.Mesh(inkGeom, inkMat.clone());
    m.visible = false;
    scene.add(m);
    inkDrops.push({ mesh: m, mat: m.material, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.45 });
  }

  function spawnInkSplash(x, y, z, count = 10, color = 0x0b0d12) {
    let spawned = 0;
    for (const d of inkDrops) {
      if (d.life > 0) continue;
      d.life = 0.34 + Math.random() * 0.22;
      d.maxLife = d.life;
      const a = Math.random() * Math.PI * 2;
      const spd = 2.6 + Math.random() * 5.2;
      d.vx = Math.cos(a) * spd;
      d.vy = 2.0 + Math.random() * 3.8;
      d.vz = Math.sin(a) * spd;
      d.mat.color.setHex(color);
      d.mat.opacity = 0.92;
      d.mesh.position.set(x, y, z);
      d.mesh.scale.setScalar(0.8 + Math.random() * 0.8);
      d.mesh.visible = true;
      spawned++;
      if (spawned >= count) break;
    }
  }

  // 7. Ambient Wind Cherry Blossoms (physically react/swirl to dashes, slashes & clashes!)
  const PETAL_COUNT = 72;
  const petalGeom = new THREE.PlaneGeometry(0.11, 0.07);
  const petalMat = new THREE.MeshBasicMaterial({
    color: 0xffb3cf,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.86,
  });
  const petalMesh = new THREE.InstancedMesh(petalGeom, petalMat, PETAL_COUNT);
  petalMesh.frustumCulled = false;
  scene.add(petalMesh);

  const petals = [];
  const pDummy = new THREE.Object3D();
  const pCol = new THREE.Color();
  for (let i = 0; i < PETAL_COUNT; i++) {
    petals.push({
      x: (Math.random() - 0.5) * 34,
      y: 0.4 + Math.random() * 9.5,
      z: (Math.random() - 0.5) * 34,
      vx: 1.2 + Math.random() * 0.9,
      vy: -0.55 - Math.random() * 0.45,
      vz: 0.7 + Math.random() * 0.7,
      rx: Math.random() * 6,
      ry: Math.random() * 6,
      rz: Math.random() * 6,
      spin: 1.8 + Math.random() * 3.0,
    });
    pCol.setHex(i % 4 === 0 ? 0xff6b8b : i % 3 === 0 ? 0xffd1e3 : 0xff9ec2);
    petalMesh.setColorAt(i, pCol);
  }
  if (petalMesh.instanceColor) petalMesh.instanceColor.needsUpdate = true;

  function swirlBlossoms(cx, cy, cz, force = 1.0, radius = 6.5) {
    for (const pt of petals) {
      const dx = pt.x - cx;
      const dy = pt.y - (cy + 0.9);
      const dz = pt.z - cz;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius) continue;
      const falloff = 1 - dist / radius;
      const inv = dist > 0.05 ? 1 / dist : 0;
      pt.vx += (dx * inv * 6.5 - dz * inv * 4.5) * force * falloff;
      pt.vy += (3.8 + Math.random() * 2.2) * force * falloff;
      pt.vz += (dz * inv * 6.5 + dx * inv * 4.5) * force * falloff;
    }
  }

  function update(dt, centerX = 0, centerZ = 0) {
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

    for (const rp of ripples) {
      if (rp.life <= 0) continue;
      rp.life -= dt;
      if (rp.life <= 0) {
        rp.mesh.visible = false;
        continue;
      }
      const p = 1 - rp.life / rp.maxLife;
      const ease = 1 - Math.pow(1 - p, 2);
      rp.mesh.scale.setScalar(0.25 + (rp.endRadius - 0.25) * ease);
      rp.mat.opacity = (1 - p) * rp.maxOp;
    }

    for (const d of inkDrops) {
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.mesh.visible = false;
        continue;
      }
      d.vy -= 14 * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      const k = d.life / d.maxLife;
      d.mat.opacity = k * 0.92;
      d.mesh.scale.setScalar(0.4 + k * 0.8);
    }

    // Drift & wrap wind-driven cherry blossoms smoothly around active player focus
    const halfSpan = 18;
    for (let i = 0; i < PETAL_COUNT; i++) {
      const pt = petals[i];
      pt.vx += (1.35 - pt.vx) * Math.min(1, dt * 1.4);
      pt.vy += (-0.65 - pt.vy) * Math.min(1, dt * 1.6);
      pt.vz += (0.85 - pt.vz) * Math.min(1, dt * 1.4);
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.z += pt.vz * dt;
      pt.rx += pt.spin * dt;
      pt.ry += pt.spin * 0.8 * dt;

      if (pt.y < 0.08) {
        pt.y = 8.5 + Math.random() * 2.5;
        pt.x = centerX + (Math.random() - 0.5) * halfSpan * 2;
        pt.z = centerZ + (Math.random() - 0.5) * halfSpan * 2;
      }
      if (pt.x - centerX > halfSpan) pt.x -= halfSpan * 2;
      else if (pt.x - centerX < -halfSpan) pt.x += halfSpan * 2;
      if (pt.z - centerZ > halfSpan) pt.z -= halfSpan * 2;
      else if (pt.z - centerZ < -halfSpan) pt.z += halfSpan * 2;

      pDummy.position.set(pt.x, pt.y, pt.z);
      pDummy.rotation.set(pt.rx, pt.ry, pt.rz);
      pDummy.updateMatrix();
      petalMesh.setMatrixAt(i, pDummy.matrix);
    }
    petalMesh.instanceMatrix.needsUpdate = true;
  }

  function setPrewarmVisible(active) {
    const v = !!active;
    if (sparks[0]) sparks[0].mesh.visible = v || sparks[0].life > 0;
    if (rings[0]) rings[0].mesh.visible = v || rings[0].life > 0;
    if (shards[0]) shards[0].mesh.visible = v || shards[0].life > 0;
    if (afterimages[0]) afterimages[0].group.visible = v || afterimages[0].life > 0;
    if (ripples[0]) ripples[0].mesh.visible = v || ripples[0].life > 0;
    if (inkDrops[0]) inkDrops[0].mesh.visible = v || inkDrops[0].life > 0;
    ribbonMesh.visible = v || ribbonHistory.length >= 2;
  }

  return {
    spawnSparks,
    spawnRing,
    spawnShatter,
    spawnAfterimage,
    spawnSoundRipple,
    spawnInkSplash,
    swirlBlossoms,
    pushRibbonSample,
    fadeRibbonSample,
    setPrewarmVisible,
    update,
  };
}
