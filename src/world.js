import * as THREE from 'three';
import { createGridTexture, createWorldBoxGeometry } from './textures.js';

/**
 * Builds the greybox parkour arena (blue grid slab, white architectural structures,
 * staircases, archways, orange blocks & hollow container tunnel, and 6 beacon poles)
 * while registering exact physics colliders.
 */
export function buildWorld(scene, maxAnisotropy = 8) {
  const colliders = [];
  const beacons = [];
  const worldGroup = new THREE.Group();
  worldGroup.name = 'greybox-world';
  scene.add(worldGroup);

  // Materials
  const blueTex = createGridTexture({
    bg: '#0e4d78',
    minorLine: 'rgba(135, 210, 255, 0.19)',
    majorLine: 'rgba(180, 230, 255, 0.36)',
    cells: 4,
    anisotropy: maxAnisotropy,
  });

  const whiteTex = createGridTexture({
    bg: '#eaedf0',
    minorLine: 'rgba(155, 168, 182, 0.22)',
    majorLine: 'rgba(130, 145, 162, 0.36)',
    cells: 2,
    anisotropy: maxAnisotropy,
  });

  const orangeTex = createGridTexture({
    bg: '#e56c16',
    minorLine: 'rgba(120, 42, 0, 0.16)',
    majorLine: 'rgba(95, 30, 0, 0.28)',
    cells: 2,
    anisotropy: maxAnisotropy,
  });

  const matBlueFloor = new THREE.MeshStandardMaterial({
    map: blueTex,
    roughness: 0.78,
    metalness: 0.04,
  });

  const matBlueTrim = new THREE.MeshStandardMaterial({
    color: 0x0a3858,
    roughness: 0.85,
    metalness: 0.05,
  });

  const matWhite = new THREE.MeshStandardMaterial({
    map: whiteTex,
    roughness: 0.65,
    metalness: 0.02,
  });

  const matOrange = new THREE.MeshStandardMaterial({
    map: orangeTex,
    roughness: 0.56,
    metalness: 0.04,
  });

  // Helper to add a box mesh AND register its AABB collider
  function addBox(minX, maxX, minY, maxY, minZ, maxZ, material, { tileSize = 2, castShadow = true, receiveShadow = true, solid = true } = {}) {
    const w = maxX - minX;
    const h = maxY - minY;
    const d = maxZ - minZ;
    const geom = createWorldBoxGeometry(w, h, d, tileSize);
    const mesh = new THREE.Mesh(geom, material);
    mesh.position.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    worldGroup.add(mesh);

    if (solid) {
      colliders.push({
        type: 'box',
        minX,
        maxX,
        minY,
        maxY,
        minZ,
        maxZ,
      });
    }
    return mesh;
  }

  /**
   * Builds visual stair treads plus a smooth ramp collider so running up/down
   * stairs feels silky smooth with zero snagging.
   */
  function addStairs({
    minX,
    maxX,
    minZ,
    maxZ,
    yStart,
    yEnd,
    axis, // 'x' or 'z'
    dir, // 1: increases along axis, -1: decreases along axis
    steps = 12,
    material = matWhite,
  }) {
    const span = axis === 'x' ? maxX - minX : maxZ - minZ;
    const rise = yEnd - yStart;
    const stepSpan = span / steps;
    const stepRise = rise / steps;

    for (let i = 0; i < steps; i++) {
      const t0 = i / steps;
      const t1 = (i + 1) / steps;
      const stepTop = yStart + (i + 1) * stepRise;
      const stepBottom = Math.max(yStart - 0.15, yStart + i * stepRise - stepRise * 0.5);

      if (axis === 'z') {
        const z0 = dir > 0 ? minZ + t0 * span : maxZ - t1 * span;
        const z1 = dir > 0 ? minZ + t1 * span : maxZ - t0 * span;
        addBox(minX, maxX, stepBottom, stepTop, z0, z1, material, { solid: false, tileSize: 2 });
      } else {
        const x0 = dir > 0 ? minX + t0 * span : maxX - t1 * span;
        const x1 = dir > 0 ? minX + t1 * span : maxX - t0 * span;
        addBox(x0, x1, stepBottom, stepTop, minZ, maxZ, material, { solid: false, tileSize: 2 });
      }
    }

    // Smooth ramp collider matching the stair slope
    colliders.push({
      type: 'ramp',
      minX,
      maxX,
      minZ,
      maxZ,
      yStart,
      yEnd,
      axis,
      dir,
      thickness: 0.8,
    });
  }

  // -------------------------------------------------------
  // 1. BLUE GRID ARENA FLOOR SLAB
  // -------------------------------------------------------
  addBox(-30, 30, -0.4, 0, -30, 30, matBlueFloor, {
    tileSize: 4,
    castShadow: false,
    receiveShadow: true,
    solid: true,
  });
  // Thick under-slab edge for the floating diorama look
  addBox(-30.3, 30.3, -3.2, -0.4, -30.3, 30.3, matBlueTrim, {
    tileSize: 4,
    castShadow: false,
    receiveShadow: false,
    solid: false,
  });

  // -------------------------------------------------------
  // 2. SOUTH-WEST ORANGE STEPPING STONES (Video 00:03 - 00:08)
  // -------------------------------------------------------
  // Block O1
  addBox(-9.8, -6.2, 0, 1.4, 14.2, 17.8, matOrange, { tileSize: 2 });
  // Block O2
  addBox(-4.1, 0.1, 0, 2.7, 13.9, 18.1, matOrange, { tileSize: 2 });
  // Block O3 (Tall orange block with Beacon #1 pole)
  addBox(2.4, 7.2, 0, 4.0, 13.1, 17.9, matOrange, { tileSize: 2 });
  // Step-down orange block toward white building doorway
  addBox(9.0, 12.2, 0, 2.2, 10.6, 13.8, matOrange, { tileSize: 2 });
  // Small orange accent cube near SW corner
  addBox(-18.5, -15.5, 0, 1.8, 17.5, 20.5, matOrange, { tileSize: 2 });

  // -------------------------------------------------------
  // 3. MULTI-LEVEL WHITE BUILDING (Video 00:11 - 00:22)
  // -------------------------------------------------------
  // Ground floor archway hall: x: -4..10, z: -8..2, mid-terrace y = 5.0
  // South wall piers (archway opening at x: -0.5..4.5, height 4.2)
  addBox(-4.0, -0.5, 0, 4.2, 0.8, 2.0, matWhite);
  addBox(4.5, 10.0, 0, 4.2, 0.8, 2.0, matWhite);

  // North wall piers (archway opening at x: -0.5..4.5, height 4.2)
  addBox(-4.0, -0.5, 0, 4.2, -8.0, -6.8, matWhite);
  addBox(4.5, 10.0, 0, 4.2, -8.0, -6.8, matWhite);

  // West wall (leaves a side doorway at z: -4.2..-1.6)
  addBox(-4.0, -2.8, 0, 4.2, -1.6, 0.8, matWhite);
  addBox(-4.0, -2.8, 0, 4.2, -6.8, -4.2, matWhite);

  // East colonnade pillars (open arches on east side)
  addBox(8.6, 10.0, 0, 4.2, -3.5, -2.1, matWhite);
  addBox(8.6, 10.0, 0, 4.2, -6.8, -5.4, matWhite);

  // Mid-terrace deck (y: 4.2..5.0) covering x: -4..10, z: -8..2
  addBox(-4.0, 10.0, 4.2, 5.0, -8.0, 2.0, matWhite);

  // Exterior West Staircase (climbs North along z: 2.0 -> -8.0 from y=0 to y=5.0)
  addStairs({
    minX: -7.5,
    maxX: -4.0,
    minZ: -8.0,
    maxZ: 2.0,
    yStart: 0.0,
    yEnd: 5.0,
    axis: 'z',
    dir: -1,
    steps: 14,
  });
  // Solid side skirt under West stairs & generous North-West upper landing at y=5.0
  addBox(-7.5, -4.0, 0, 5.0, -13.0, -8.0, matWhite);
  // Connect landing to mid-terrace and second staircase
  addBox(-4.0, 1.0, 4.2, 5.0, -13.0, -8.0, matWhite);

  // Mid-terrace South-East low parapet wall (with parkour gap)
  addBox(-4.0, 2.5, 5.0, 5.85, 1.45, 2.0, matWhite);
  addBox(5.5, 10.0, 5.0, 5.85, 1.45, 2.0, matWhite);

  // Second Staircase: climbs East along x: -4.0 -> 1.0 from y=5.0 to y=8.4 (leaves z: -9.8..-8.0 open to Mid-Terrace!)
  addStairs({
    minX: -4.0,
    maxX: 1.0,
    minZ: -13.0,
    maxZ: -9.8,
    yStart: 5.0,
    yEnd: 8.4,
    axis: 'x',
    dir: 1,
    steps: 10,
  });

  // Upper Rooftop Deck (y: 7.6..8.4, x: 1.0..10.0, z: -13.0..-1.8)
  addBox(1.0, 10.0, 7.6, 8.4, -13.0, -1.8, matWhite);
  // Rooftop support pillars standing on mid-terrace (y: 5.0..7.6)
  addBox(1.2, 2.4, 5.0, 7.6, -3.0, -1.8, matWhite);
  addBox(8.6, 9.8, 5.0, 7.6, -3.0, -1.8, matWhite);
  // Rooftop North parapet wall & West guard
  addBox(1.0, 10.0, 8.4, 9.25, -13.0, -12.45, matWhite);
  addBox(1.0, 1.55, 8.4, 9.25, -9.8, -1.8, matWhite);
  // Rooftop South-West low lip
  addBox(1.0, 5.5, 8.4, 9.25, -2.35, -1.8, matWhite);

  // Orange Rooftop Launch Block (Video 00:22)
  addBox(7.2, 9.8, 8.4, 9.6, -4.4, -1.8, matOrange, { tileSize: 2 });

  // -------------------------------------------------------
  // 4. EAST ORANGE PILLAR & SHIPPING CONTAINER TUNNEL (Video 00:24)
  // -------------------------------------------------------
  // Tall Orange Pillar East of roof
  addBox(14.3, 18.7, 0, 5.2, -3.7, 0.7, matOrange, { tileSize: 2 });

  // Hollow Orange Container Tunnel (run through it OR jump on its roof y=4.3)
  // Left wall
  addBox(14.8, 15.6, 0, 3.6, 5.5, 15.5, matOrange, { tileSize: 2 });
  // Right wall
  addBox(19.4, 20.2, 0, 3.6, 5.5, 15.5, matOrange, { tileSize: 2 });
  // Container roof
  addBox(14.8, 20.2, 3.6, 4.3, 5.5, 15.5, matOrange, { tileSize: 2 });

  // -------------------------------------------------------
  // 5. WEST WHITE OVERPASS & RETURN LOOP
  // -------------------------------------------------------
  // Elevated White Overpass Deck (x: -18.5..-13.5, z: -10..4, y: 3.4..4.2)
  addBox(-18.5, -13.5, 3.4, 4.2, -10.0, 4.0, matWhite);
  // Support pillars
  addBox(-18.2, -17.0, 0, 3.4, -9.8, -8.6, matWhite);
  addBox(-14.8, -13.6, 0, 3.4, -9.8, -8.6, matWhite);
  addBox(-18.2, -17.0, 0, 3.4, 2.6, 3.8, matWhite);
  addBox(-14.8, -13.6, 0, 3.4, 2.6, 3.8, matWhite);

  // Bridge Orange Block connecting Mid-Terrace NW landing (-7.5, y=5.0) to West Overpass (-13.5, y=4.2)
  addBox(-12.2, -8.8, 0, 4.6, -9.5, -6.1, matOrange, { tileSize: 2 });

  // West South step-down orange block leading back toward start
  addBox(-18.0, -14.2, 0, 2.3, 6.2, 10.0, matOrange, { tileSize: 2 });

  // -------------------------------------------------------
  // 5B. NORTH ADJACENT-BLOCK LEDGE-JUMP WALLS (Dead Hang -> One-Hand Hang -> Ledge Leap)
  // -------------------------------------------------------
  // Wall Block A (3.6u tall)
  addBox(-10.0, -5.8, 0, 3.6, -19.2, -16.4, matOrange, { tileSize: 2 });
  // Wall Block B (4.0u tall, 3.0u gap from A)
  addBox(-2.8, 1.4, 0, 4.0, -19.2, -16.4, matOrange, { tileSize: 2 });
  // Wall Block C (4.4u tall, 3.0u gap from B, near White Rooftop)
  addBox(4.4, 8.8, 0, 4.4, -19.2, -16.4, matOrange, { tileSize: 2 });
  // Low starter block to easily hop onto Wall Block A's face or top
  addBox(-13.6, -11.2, 0, 1.6, -19.0, -16.6, matOrange, { tileSize: 2 });

  // -------------------------------------------------------
  // 6. WHITE POLE BEACONS / CHECKPOINTS (Video 00:07)
  // -------------------------------------------------------
  const beaconSpecs = [
    { id: 1, x: 4.8, y: 4.0, z: 15.5, label: 'Orange Summit' },
    { id: 2, x: 2.5, y: 5.0, z: -3.5, label: 'White Mid-Terrace' },
    { id: 3, x: 8.5, y: 9.6, z: -3.1, label: 'Rooftop Peak' },
    { id: 4, x: 16.5, y: 5.2, z: -1.5, label: 'East Orange Tower' },
    { id: 5, x: 17.5, y: 4.3, z: 10.5, label: 'Container Roof' },
    { id: 6, x: -16.0, y: 4.2, z: 1.0, label: 'West Overpass' },
  ];

  const poleGeom = new THREE.CylinderGeometry(0.08, 0.09, 2.5, 14);
  const tipGeom = new THREE.SphereGeometry(0.2, 16, 12);
  const ringGeom = new THREE.RingGeometry(0.68, 0.92, 32);
  ringGeom.rotateX(-Math.PI / 2);

  for (const spec of beaconSpecs) {
    const group = new THREE.Group();
    group.position.set(spec.x, spec.y, spec.z);

    const poleMat = new THREE.MeshStandardMaterial({
      color: 0xf4f6f8,
      roughness: 0.35,
      metalness: 0.15,
    });
    const pole = new THREE.Mesh(poleGeom, poleMat);
    pole.position.y = 1.25;
    pole.castShadow = true;
    group.add(pole);

    const tipMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xff8a2b,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });
    const tip = new THREE.Mesh(tipGeom, tipMat);
    tip.position.y = 2.58;
    group.add(tip);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffa042,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const ring = new THREE.Mesh(ringGeom, ringMat);
    ring.position.y = 0.04;
    group.add(ring);

    worldGroup.add(group);
    beacons.push({
      ...spec,
      group,
      tip,
      tipMat,
      ring,
      ringMat,
      collected: false,
    });
  }

  // -------------------------------------------------------
  // 7. SLASHABLE ORANGE PRACTICE TARGETS (Respawn after 5s)
  // -------------------------------------------------------
  const targets = [];
  const targetSpecs = [
    { x: -11.5, y: 0, z: 12.2 },
    { x: 1.5, y: 0, z: -2.5 },
    { x: 5.5, y: 5.0, z: -0.5 },
    { x: 17.5, y: 0, z: 10.5 },
  ];
  const standGeom = new THREE.CylinderGeometry(0.12, 0.18, 0.85, 10);
  const coreGeom = new THREE.OctahedronGeometry(0.42, 0);

  for (const spec of targetSpecs) {
    const group = new THREE.Group();
    group.position.set(spec.x, spec.y, spec.z);

    const stand = new THREE.Mesh(standGeom, matWhite);
    stand.position.y = 0.425;
    stand.castShadow = true;
    group.add(stand);

    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xff7b1a,
      emissive: 0xff5500,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.15,
    });
    const core = new THREE.Mesh(coreGeom, coreMat);
    core.position.y = 1.28;
    core.castShadow = true;
    group.add(core);

    worldGroup.add(group);
    targets.push({
      x: spec.x,
      y: spec.y + 1.2,
      z: spec.z,
      core,
      coreMat,
      cooldown: 0,
    });
  }

  return { worldGroup, colliders, beacons, targets };
}
