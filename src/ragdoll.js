import * as THREE from 'three';
import * as CANNON from 'cannon-es';

/**
 * Zero-lag articulated cannon-es physics ragdoll pool with 11 sculpted humanoid segments
 * (pelvis, chest, head, upper/lower arms, thighs/shins) + dropped sword prop.
 *
 * Optimizations:
 * - Pre-allocated shared geometries & cached visor materials (zero allocations/shader compiles on death)
 * - Spatial local collider window (±7m around active ragdolls) instead of 2,000+ global Cannon bodies
 * - O(1) rebuildWorldColliders reference swap during map streaming
 * - Lean shadow casters (torso + head only) and shader prewarm support
 */
export function createRagdollSystem(scene, initialColliders = []) {
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -28, 0),
    allowSleep: true,
  });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.solver.iterations = 6;

  const worldMat = new CANNON.Material('world');
  const limbMat = new CANNON.Material('limb');
  world.addContactMaterial(
    new CANNON.ContactMaterial(worldMat, limbMat, {
      friction: 0.45,
      restitution: 0.22,
    })
  );

  const WORLD_GROUP = 1;
  const RAGDOLL_GROUP = 2;

  let collidersRef = initialColliders;
  const worldBodies = [];
  let localWindowBounds = null;

  function syncLocalColliders(centerX, centerZ) {
    // Reuse existing spatial window if a ragdoll is already near this area
    if (
      localWindowBounds &&
      worldBodies.length > 0 &&
      centerX >= localWindowBounds.minX + 2.5 &&
      centerX <= localWindowBounds.maxX - 2.5 &&
      centerZ >= localWindowBounds.minZ + 2.5 &&
      centerZ <= localWindowBounds.maxZ - 2.5
    ) {
      return;
    }

    while (worldBodies.length) {
      world.removeBody(worldBodies.pop());
    }

    const pad = 8.5;
    let minWinX = centerX - pad;
    let maxWinX = centerX + pad;
    let minWinZ = centerZ - pad;
    let maxWinZ = centerZ + pad;

    // Include any currently active ragdolls so multi-KO battles collide cleanly
    for (const inst of instances) {
      const p = inst.parts[0]?.body.position;
      if (!p) continue;
      minWinX = Math.min(minWinX, p.x - pad);
      maxWinX = Math.max(maxWinX, p.x + pad);
      minWinZ = Math.min(minWinZ, p.z - pad);
      maxWinZ = Math.max(maxWinZ, p.z + pad);
    }
    localWindowBounds = { minX: minWinX, maxX: maxWinX, minZ: minWinZ, maxZ: maxWinZ };

    // Always include a sturdy floor fallback under active ragdolls
    const floorBody = new CANNON.Body({
      mass: 0,
      material: worldMat,
      collisionFilterGroup: WORLD_GROUP,
      collisionFilterMask: RAGDOLL_GROUP,
    });
    floorBody.addShape(new CANNON.Box(new CANNON.Vec3(pad * 2, 1.0, pad * 2)));
    floorBody.position.set(centerX, -1.0, centerZ);
    world.addBody(floorBody);
    worldBodies.push(floorBody);

    const ragQueryOut = [];
    const list = collidersRef.spatialGrid
      ? collidersRef.spatialGrid.query(minWinX, minWinZ, maxWinX, maxWinZ, ragQueryOut)
      : collidersRef;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.maxX < minWinX || c.minX > maxWinX || c.maxZ < minWinZ || c.minZ > maxWinZ) continue;
      // Skip huge slabs like main ground slab if y<=0, since floorBody handles y=0 plane
      if (c.type === 'box' && c.maxY <= 0.01 && c.maxX - c.minX > 40 && c.maxZ - c.minZ > 40) continue;

      if (c.type === 'box') {
        const hx = Math.max(0.05, (c.maxX - c.minX) * 0.5);
        const hy = Math.max(0.05, (c.maxY - c.minY) * 0.5);
        const hz = Math.max(0.05, (c.maxZ - c.minZ) * 0.5);
        const body = new CANNON.Body({
          mass: 0,
          material: worldMat,
          collisionFilterGroup: WORLD_GROUP,
          collisionFilterMask: RAGDOLL_GROUP,
        });
        body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
        body.position.set((c.minX + c.maxX) * 0.5, (c.minY + c.maxY) * 0.5, (c.minZ + c.maxZ) * 0.5);
        world.addBody(body);
        worldBodies.push(body);
      } else if (c.type === 'cylinder') {
        const hy = Math.max(0.1, (c.maxY - c.minY) * 0.5);
        const body = new CANNON.Body({
          mass: 0,
          material: worldMat,
          collisionFilterGroup: WORLD_GROUP,
          collisionFilterMask: RAGDOLL_GROUP,
        });
        body.addShape(new CANNON.Cylinder(c.radius, c.radius, hy * 2, 8));
        body.position.set(c.cx, (c.minY + c.maxY) * 0.5, c.cz);
        world.addBody(body);
        worldBodies.push(body);
      } else if (c.type === 'ramp') {
        const span = c.axis === 'x' ? c.maxX - c.minX : c.maxZ - c.minZ;
        const rise = c.yEnd - c.yStart;
        const slopeLen = Math.hypot(span, rise);
        const angle = Math.atan2(rise, span) * c.dir;
        const thick = c.thickness * 0.5;
        const hx = c.axis === 'x' ? slopeLen * 0.5 : (c.maxX - c.minX) * 0.5;
        const hz = c.axis === 'z' ? slopeLen * 0.5 : (c.maxZ - c.minZ) * 0.5;
        const body = new CANNON.Body({
          mass: 0,
          material: worldMat,
          collisionFilterGroup: WORLD_GROUP,
          collisionFilterMask: RAGDOLL_GROUP,
        });
        body.addShape(new CANNON.Box(new CANNON.Vec3(hx, thick, hz)));
        const midY = (c.yStart + c.yEnd) * 0.5 - thick;
        body.position.set((c.minX + c.maxX) * 0.5, midY, (c.minZ + c.maxZ) * 0.5);
        if (c.axis === 'z') {
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -angle);
        } else {
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), angle);
        }
        world.addBody(body);
        worldBodies.push(body);
      } else if (c.type === 'trimesh') {
        const hx = Math.max(0.12, (c.maxX - c.minX) * 0.36);
        const hy = Math.max(0.12, (c.maxY - c.minY) * 0.42);
        const hz = Math.max(0.12, (c.maxZ - c.minZ) * 0.36);
        const body = new CANNON.Body({
          mass: 0,
          material: worldMat,
          collisionFilterGroup: WORLD_GROUP,
          collisionFilterMask: RAGDOLL_GROUP,
        });
        body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
        body.position.set((c.minX + c.maxX) * 0.5, c.minY + hy, (c.minZ + c.maxZ) * 0.5);
        world.addBody(body);
        worldBodies.push(body);
      }
    }
  }

  function rebuildWorldColliders(nextColliders) {
    collidersRef = nextColliders || [];
    localWindowBounds = null;
  }

  // Pre-allocated shared geometries & cached PBR materials (zero per-death allocations or shader compiles)
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.38, metalness: 0.55 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xc9d2dc, roughness: 0.28, metalness: 0.65 });
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.52, metalness: 0.4 });

  const visorMatPool = new Map();
  function getVisorMat(visorColor) {
    const key = typeof visorColor === 'number' ? visorColor : new THREE.Color(visorColor || 0xff8c2b).getHex();
    let mat = visorMatPool.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color: key,
        emissive: key,
        emissiveIntensity: 0.75,
        roughness: 0.2,
      });
      visorMatPool.set(key, mat);
    }
    return mat;
  }
  // Seed standard weapon edge visor materials upfront
  for (const hex of [0xff8c2b, 0xff5a5f, 0x5cf0ff, 0xff4a2b]) {
    getVisorMat(hex);
  }

  const GEO = {
    pelvis: new THREE.CapsuleGeometry(0.11, 0.14, 5, 8),
    chest: new THREE.CapsuleGeometry(0.15, 0.15, 6, 10),
    plate: new THREE.CapsuleGeometry(0.11, 0.1, 5, 8),
    cranium: new THREE.SphereGeometry(0.125, 10, 8),
    visor: new THREE.BoxGeometry(0.17, 0.055, 0.06),
    uArm: new THREE.CapsuleGeometry(0.048, 0.19, 4, 8),
    fArm: new THREE.CapsuleGeometry(0.04, 0.18, 4, 8),
    thigh: new THREE.CapsuleGeometry(0.068, 0.26, 4, 8),
    shin: new THREE.CapsuleGeometry(0.052, 0.26, 4, 8),
    armJoint: new THREE.SphereGeometry(0.055, 6, 6),
    legJoint: new THREE.SphereGeometry(0.075, 6, 6),
    boot: new THREE.CapsuleGeometry(0.055, 0.1, 4, 6),
    hilt: new THREE.CylinderGeometry(0.02, 0.022, 0.24, 6),
    blade: new THREE.BoxGeometry(0.02, 0.048, 0.84),
    edge: new THREE.BoxGeometry(0.012, 0.016, 0.82),
  };

  // Hidden shader-prewarm anchor so death ragdoll materials compile ahead of gameplay
  const prewarmGroup = new THREE.Group();
  prewarmGroup.position.set(0, -400, 0);
  prewarmGroup.visible = false;
  const pwBody = new THREE.Mesh(GEO.chest, bodyMat);
  pwBody.castShadow = true;
  const pwTrim = new THREE.Mesh(GEO.cranium, trimMat);
  pwTrim.castShadow = true;
  const pwJoint = new THREE.Mesh(GEO.pelvis, jointMat);
  const pwVisor = new THREE.Mesh(GEO.visor, getVisorMat(0xff8c2b));
  prewarmGroup.add(pwBody, pwTrim, pwJoint, pwVisor);
  scene.add(prewarmGroup);

  const instances = [];

  function makeMesh(geom, mat, castShadow = false) {
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = castShadow;
    m.receiveShadow = castShadow;
    return m;
  }

  function destroyInstance(inst) {
    for (const c of inst.constraints) world.removeConstraint(c);
    for (const p of inst.parts) world.removeBody(p.body);
    scene.remove(inst.group);
  }

  function spawn(playerState, { showSword = true, visorColor = 0xff8c2b, duration = 2.4 } = {}) {
    if (instances.length >= 4) {
      const oldest = instances.shift();
      destroyInstance(oldest);
    }

    syncLocalColliders(playerState.x || 0, playerState.z || 0);

    const group = new THREE.Group();
    scene.add(group);
    const visorMat = getVisorMat(visorColor);

    const parts = [];
    const constraints = [];

    function addSegment(name, mass, shape, mesh) {
      const body = new CANNON.Body({
        mass,
        material: limbMat,
        linearDamping: 0.14,
        angularDamping: 0.42,
        collisionFilterGroup: RAGDOLL_GROUP,
        collisionFilterMask: WORLD_GROUP,
      });
      body.addShape(shape);
      group.add(mesh);
      parts.push({ name, body, mesh });
      return body;
    }

    function linkCone(bodyA, pivotA, axisA, bodyB, pivotB, axisB, angle = 0.9, twist = 0.45) {
      const c = new CANNON.ConeTwistConstraint(bodyA, bodyB, {
        pivotA: new CANNON.Vec3(...pivotA),
        axisA: new CANNON.Vec3(...axisA),
        pivotB: new CANNON.Vec3(...pivotB),
        axisB: new CANNON.Vec3(...axisB),
        angle,
        twistAngle: twist,
      });
      world.addConstraint(c);
      constraints.push(c);
    }

    const pos = new THREE.Vector3(playerState.x, playerState.y, playerState.z);
    const yawQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), playerState.yaw || 0);
    const vel = new CANNON.Vec3(playerState.vx || 0, playerState.vy || 0, playerState.vz || 0);

    const tmpVec = new THREE.Vector3();
    const toWorld = (lx, ly, lz) => {
      tmpVec.set(lx, ly, lz).applyQuaternion(yawQuat).add(pos);
      return new CANNON.Vec3(tmpVec.x, tmpVec.y, tmpVec.z);
    };

    const pelvisMesh = new THREE.Group();
    const pelCap = makeMesh(GEO.pelvis, jointMat, false);
    pelCap.rotation.z = Math.PI * 0.5;
    pelvisMesh.add(pelCap);

    const chestMesh = new THREE.Group();
    const chestCap = makeMesh(GEO.chest, bodyMat, true);
    chestCap.scale.set(1.18, 1.0, 0.78);
    chestMesh.add(chestCap);
    const plate = makeMesh(GEO.plate, trimMat, false);
    plate.scale.set(1.1, 0.9, 0.55);
    plate.position.set(0, 0.04, 0.06);
    chestMesh.add(plate);

    const headMesh = new THREE.Group();
    const cranium = makeMesh(GEO.cranium, trimMat, true);
    cranium.scale.set(0.92, 1.12, 1.0);
    headMesh.add(cranium);
    const visor = makeMesh(GEO.visor, visorMat, false);
    visor.position.set(0, 0.01, 0.105);
    headMesh.add(visor);

    const makeLimbMesh = (segGeo, jointGeo, len, r, mat, foot = false) => {
      const g = new THREE.Group();
      g.add(makeMesh(segGeo, mat, false));
      const j = makeMesh(jointGeo, jointMat, false);
      j.position.y = len * 0.5 + r * 0.4;
      g.add(j);
      if (foot) {
        const boot = makeMesh(GEO.boot, jointMat, false);
        boot.rotation.x = Math.PI * 0.5;
        boot.position.set(0, -len * 0.5 - r * 0.7, 0.045);
        g.add(boot);
      }
      return g;
    };

    const pelvis = addSegment('pelvis', 12, new CANNON.Sphere(0.15), pelvisMesh);
    const chest = addSegment('chest', 16, new CANNON.Box(new CANNON.Vec3(0.18, 0.19, 0.12)), chestMesh);
    const head = addSegment('head', 5, new CANNON.Sphere(0.13), headMesh);

    const lUpperArm = addSegment('lUpperArm', 3, new CANNON.Sphere(0.065), makeLimbMesh(GEO.uArm, GEO.armJoint, 0.19, 0.048, bodyMat));
    const lForearm = addSegment('lForearm', 2.2, new CANNON.Sphere(0.055), makeLimbMesh(GEO.fArm, GEO.armJoint, 0.18, 0.04, trimMat));
    const rUpperArm = addSegment('rUpperArm', 3, new CANNON.Sphere(0.065), makeLimbMesh(GEO.uArm, GEO.armJoint, 0.19, 0.048, bodyMat));
    const rForearm = addSegment('rForearm', 2.2, new CANNON.Sphere(0.055), makeLimbMesh(GEO.fArm, GEO.armJoint, 0.18, 0.04, trimMat));

    const lThigh = addSegment('lThigh', 5, new CANNON.Sphere(0.08), makeLimbMesh(GEO.thigh, GEO.legJoint, 0.26, 0.068, bodyMat));
    const lShin = addSegment('lShin', 4, new CANNON.Sphere(0.07), makeLimbMesh(GEO.shin, GEO.legJoint, 0.26, 0.052, trimMat, true));
    const rThigh = addSegment('rThigh', 5, new CANNON.Sphere(0.08), makeLimbMesh(GEO.thigh, GEO.legJoint, 0.26, 0.068, bodyMat));
    const rShin = addSegment('rShin', 4, new CANNON.Sphere(0.07), makeLimbMesh(GEO.shin, GEO.legJoint, 0.26, 0.052, trimMat, true));

    pelvis.position.copy(toWorld(0, 0.88, 0));
    chest.position.copy(toWorld(0, 1.2, 0));
    head.position.copy(toWorld(0, 1.56, 0));

    lUpperArm.position.copy(toWorld(0.26, 1.24, 0));
    lForearm.position.copy(toWorld(0.28, 0.96, 0));
    rUpperArm.position.copy(toWorld(-0.26, 1.24, 0));
    rForearm.position.copy(toWorld(-0.28, 0.96, 0));

    lThigh.position.copy(toWorld(0.11, 0.64, 0));
    lShin.position.copy(toWorld(0.11, 0.24, 0));
    rThigh.position.copy(toWorld(-0.11, 0.64, 0));
    rShin.position.copy(toWorld(-0.11, 0.24, 0));

    if (showSword) {
      const sword = new THREE.Group();
      const hilt = makeMesh(GEO.hilt, jointMat, false);
      hilt.rotation.x = Math.PI * 0.5;
      sword.add(hilt);
      const blade = makeMesh(GEO.blade, trimMat, false);
      blade.position.z = 0.52;
      sword.add(blade);
      const edge = makeMesh(GEO.edge, visorMat, false);
      edge.position.set(0, -0.024, 0.52);
      sword.add(edge);

      const swordBody = addSegment('sword', 1.5, new CANNON.Box(new CANNON.Vec3(0.04, 0.04, 0.45)), sword);
      swordBody.position.copy(toWorld(-0.32, 0.88, 0.35));
      swordBody.quaternion.set(yawQuat.x, yawQuat.y, yawQuat.z, yawQuat.w);
      swordBody.velocity.set(vel.x * 1.1 - 1.4, vel.y + 3.4, vel.z * 1.1);
      swordBody.angularVelocity.set(6, 4, -5);
    }

    const q = new CANNON.Quaternion(yawQuat.x, yawQuat.y, yawQuat.z, yawQuat.w);
    for (const p of parts) {
      if (p.name === 'sword') continue;
      p.body.quaternion.copy(q);
      p.body.velocity.copy(vel);
      p.body.angularVelocity.set(
        (Math.random() - 0.5) * 4.5,
        (Math.random() - 0.5) * 3.0,
        (Math.random() - 0.5) * 4.5
      );
      world.addBody(p.body);
    }
    const swordPart = parts.find((p) => p.name === 'sword');
    if (swordPart) world.addBody(swordPart.body);

    linkCone(pelvis, [0, 0.16, 0], [0, 1, 0], chest, [0, -0.17, 0], [0, 1, 0], 0.55, 0.35);
    linkCone(chest, [0, 0.21, 0], [0, 1, 0], head, [0, -0.14, 0], [0, 1, 0], 0.65, 0.45);

    linkCone(chest, [0.21, 0.14, 0], [1, 0, 0], lUpperArm, [0, 0.13, 0], [0, 1, 0], 1.4, 0.6);
    linkCone(lUpperArm, [0, -0.14, 0], [0, -1, 0], lForearm, [0, 0.13, 0], [0, -1, 0], 1.15, 0.25);

    linkCone(chest, [-0.21, 0.14, 0], [-1, 0, 0], rUpperArm, [0, 0.13, 0], [0, 1, 0], 1.4, 0.6);
    linkCone(rUpperArm, [0, -0.14, 0], [0, -1, 0], rForearm, [0, 0.13, 0], [0, -1, 0], 1.15, 0.25);

    linkCone(pelvis, [0.11, -0.08, 0], [0, -1, 0], lThigh, [0, 0.16, 0], [0, -1, 0], 1.1, 0.35);
    linkCone(lThigh, [0, -0.18, 0], [0, -1, 0], lShin, [0, 0.16, 0], [0, -1, 0], 1.25, 0.15);

    linkCone(pelvis, [-0.11, -0.08, 0], [0, -1, 0], rThigh, [0, 0.16, 0], [0, -1, 0], 1.1, 0.35);
    linkCone(rThigh, [0, -0.18, 0], [0, -1, 0], rShin, [0, 0.16, 0], [0, -1, 0], 1.25, 0.15);

    const inst = { group, parts, constraints, life: duration, maxLife: duration };
    for (const p of parts) {
      p.mesh.position.set(p.body.position.x, p.body.position.y, p.body.position.z);
      p.mesh.quaternion.set(p.body.quaternion.x, p.body.quaternion.y, p.body.quaternion.z, p.body.quaternion.w);
    }
    instances.push(inst);

    return {
      getPelvisPos() {
        return {
          x: pelvis.position.x,
          y: pelvis.position.y,
          z: pelvis.position.z,
        };
      },
    };
  }

  function step(dt) {
    if (instances.length === 0) return;
    world.step(1 / 60, Math.min(dt, 0.05), 2);

    for (let i = instances.length - 1; i >= 0; i--) {
      const inst = instances[i];
      inst.life -= dt;
      if (inst.life <= 0) {
        instances.splice(i, 1);
        destroyInstance(inst);
        continue;
      }
      if (inst.life < 0.45) {
        const s = Math.max(0.01, inst.life / 0.45);
        inst.group.scale.setScalar(s);
      }
      for (const p of inst.parts) {
        p.mesh.position.set(p.body.position.x, p.body.position.y, p.body.position.z);
        p.mesh.quaternion.set(
          p.body.quaternion.x,
          p.body.quaternion.y,
          p.body.quaternion.z,
          p.body.quaternion.w
        );
      }
    }
  }

  function setPrewarmVisible(active) {
    prewarmGroup.visible = !!active;
  }

  return {
    spawn,
    step,
    rebuildWorldColliders,
    setPrewarmVisible,
    get hasActive() {
      return instances.length > 0;
    },
  };
}
