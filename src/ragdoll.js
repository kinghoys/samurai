import * as THREE from 'three';
import * as CANNON from 'cannon-es';

/**
 * Articulated cannon-es physics ragdoll pool with 11 sculpted humanoid segments
 * (pelvis, chest, head, upper/lower arms, thighs/shins) + dropped sword prop,
 * supporting concurrent multiplayer KOs colliding accurately against boxes & stairs.
 */
export function createRagdollSystem(scene, colliders) {
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -28, 0),
    allowSleep: true,
  });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.solver.iterations = 12;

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
  const worldBodies = [];

  function rebuildWorldColliders(nextColliders) {
    while (worldBodies.length) {
      world.removeBody(worldBodies.pop());
    }
    for (const c of nextColliders) {
      if (c.type === 'box') {
        const hx = (c.maxX - c.minX) * 0.5;
        const hy = (c.maxY - c.minY) * 0.5;
        const hz = (c.maxZ - c.minZ) * 0.5;
        const body = new CANNON.Body({
          mass: 0,
          material: worldMat,
          collisionFilterGroup: WORLD_GROUP,
          collisionFilterMask: RAGDOLL_GROUP,
        });
        body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
        body.position.set(
          (c.minX + c.maxX) * 0.5,
          (c.minY + c.maxY) * 0.5,
          (c.minZ + c.maxZ) * 0.5
        );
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
        body.position.set(
          (c.minX + c.maxX) * 0.5,
          midY,
          (c.minZ + c.maxZ) * 0.5
        );
        if (c.axis === 'z') {
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -angle);
        } else {
          body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), angle);
        }
        world.addBody(body);
        worldBodies.push(body);
      }
    }
  }

  rebuildWorldColliders(colliders);

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.38, metalness: 0.55 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xc9d2dc, roughness: 0.28, metalness: 0.65 });
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.52, metalness: 0.4 });

  const instances = [];

  function makeMesh(geom, mat) {
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  function destroyInstance(inst) {
    for (const c of inst.constraints) world.removeConstraint(c);
    for (const p of inst.parts) {
      world.removeBody(p.body);
    }
    scene.remove(inst.group);
    inst.visorMat.dispose();
  }

  function spawn(playerState, { showSword = true, visorColor = 0xff8c2b, duration = 2.4 } = {}) {
    if (instances.length >= 4) {
      const oldest = instances.shift();
      destroyInstance(oldest);
    }

    const group = new THREE.Group();
    scene.add(group);
    const visorMat = new THREE.MeshStandardMaterial({
      color: visorColor,
      emissive: visorColor,
      emissiveIntensity: 0.75,
      roughness: 0.2,
    });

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

    const toWorld = (lx, ly, lz) => {
      const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(yawQuat).add(pos);
      return new CANNON.Vec3(v.x, v.y, v.z);
    };

    const pelvisMesh = new THREE.Group();
    const pelCap = makeMesh(new THREE.CapsuleGeometry(0.11, 0.14, 6, 10), jointMat);
    pelCap.rotation.z = Math.PI * 0.5;
    pelvisMesh.add(pelCap);

    const chestMesh = new THREE.Group();
    const chestCap = makeMesh(new THREE.CapsuleGeometry(0.15, 0.15, 8, 12), bodyMat);
    chestCap.scale.set(1.18, 1.0, 0.78);
    chestMesh.add(chestCap);
    const plate = makeMesh(new THREE.CapsuleGeometry(0.11, 0.10, 6, 10), trimMat);
    plate.scale.set(1.1, 0.9, 0.55);
    plate.position.set(0, 0.04, 0.06);
    chestMesh.add(plate);

    const headMesh = new THREE.Group();
    const cranium = makeMesh(new THREE.SphereGeometry(0.125, 14, 10), trimMat);
    cranium.scale.set(0.92, 1.12, 1.0);
    headMesh.add(cranium);
    const visor = makeMesh(new THREE.BoxGeometry(0.17, 0.055, 0.06), visorMat);
    visor.position.set(0, 0.01, 0.105);
    headMesh.add(visor);

    const makeLimbMesh = (r, len, mat, foot = false) => {
      const g = new THREE.Group();
      const cap = makeMesh(new THREE.CapsuleGeometry(r, len, 6, 10), mat);
      g.add(cap);
      const j = makeMesh(new THREE.SphereGeometry(r * 1.15, 8, 8), jointMat);
      j.position.y = len * 0.5 + r * 0.4;
      g.add(j);
      if (foot) {
        const boot = makeMesh(new THREE.CapsuleGeometry(0.055, 0.10, 5, 8), jointMat);
        boot.rotation.x = Math.PI * 0.5;
        boot.position.set(0, -len * 0.5 - r * 0.7, 0.045);
        g.add(boot);
      }
      return g;
    };

    const pelvis = addSegment('pelvis', 12, new CANNON.Sphere(0.15), pelvisMesh);
    const chest = addSegment('chest', 16, new CANNON.Box(new CANNON.Vec3(0.18, 0.19, 0.12)), chestMesh);
    const head = addSegment('head', 5, new CANNON.Sphere(0.13), headMesh);

    const lUpperArm = addSegment('lUpperArm', 3, new CANNON.Sphere(0.065), makeLimbMesh(0.048, 0.19, bodyMat));
    const lForearm = addSegment('lForearm', 2.2, new CANNON.Sphere(0.055), makeLimbMesh(0.040, 0.18, trimMat));
    const rUpperArm = addSegment('rUpperArm', 3, new CANNON.Sphere(0.065), makeLimbMesh(0.048, 0.19, bodyMat));
    const rForearm = addSegment('rForearm', 2.2, new CANNON.Sphere(0.055), makeLimbMesh(0.040, 0.18, trimMat));

    const lThigh = addSegment('lThigh', 5, new CANNON.Sphere(0.08), makeLimbMesh(0.068, 0.26, bodyMat));
    const lShin = addSegment('lShin', 4, new CANNON.Sphere(0.07), makeLimbMesh(0.052, 0.26, trimMat, true));
    const rThigh = addSegment('rThigh', 5, new CANNON.Sphere(0.08), makeLimbMesh(0.068, 0.26, bodyMat));
    const rShin = addSegment('rShin', 4, new CANNON.Sphere(0.07), makeLimbMesh(0.052, 0.26, trimMat, true));

    pelvis.position.copy(toWorld(0, 0.88, 0));
    chest.position.copy(toWorld(0, 1.20, 0));
    head.position.copy(toWorld(0, 1.56, 0));

    // Character faces +Z: +X is left, -X is right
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
      const hilt = makeMesh(new THREE.CylinderGeometry(0.02, 0.022, 0.24, 8), jointMat);
      hilt.rotation.x = Math.PI * 0.5;
      sword.add(hilt);
      const blade = makeMesh(new THREE.BoxGeometry(0.02, 0.048, 0.84), trimMat);
      blade.position.z = 0.52;
      sword.add(blade);
      const edge = makeMesh(new THREE.BoxGeometry(0.012, 0.016, 0.82), visorMat);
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

    const inst = { group, parts, constraints, visorMat, life: duration, maxLife: duration };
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
    world.step(1 / 60, dt, 4);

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

  return {
    spawn,
    step,
    rebuildWorldColliders,
    get hasActive() {
      return instances.length > 0;
    },
  };
}
