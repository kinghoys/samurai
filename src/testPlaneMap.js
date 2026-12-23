import * as THREE from 'three';

/**
 * Clean, lightweight 60-FPS flat test plane arena built specifically for inspecting
 * player movement, character bone rigs, animations, weapon combos, and enemy AI behaviors.
 */
export function buildTestPlaneMap(scene, maxAnisotropy = 4) {
  const mapGroup = new THREE.Group();
  mapGroup.name = 'test-plane-sandbox';
  scene.add(mapGroup);

  const colliders = [];
  const beacons = [];
  const targets = [];

  // Crisp 1m / 5m calibration grid canvas texture
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#333b48';
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  const sub = 512 / 5;
  for (let i = 1; i < 5; i++) {
    const p = i * sub;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, 512); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(512, p); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(116, 206, 255, 0.28)';
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 0, 512, 512);

  const gridTex = new THREE.CanvasTexture(canvas);
  gridTex.colorSpace = THREE.SRGBColorSpace;
  gridTex.wrapS = THREE.RepeatWrapping;
  gridTex.wrapT = THREE.RepeatWrapping;
  gridTex.repeat.set(40, 40); // 200m / 5m = 40 major 5m tiles
  gridTex.anisotropy = maxAnisotropy;

  const floorMat = new THREE.MeshStandardMaterial({
    map: gridTex,
    roughness: 0.85,
    metalness: 0.08,
  });

  // Main 200m x 200m flat ground slab (top strictly at y = 0)
  const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(200, 1.0, 200), floorMat);
  floorMesh.position.set(0, -0.5, 0);
  floorMesh.receiveShadow = true;
  floorMesh.matrixAutoUpdate = false;
  floorMesh.updateMatrix();
  mapGroup.add(floorMesh);
  colliders.push({ type: 'box', minX: -100, maxX: 100, minY: -1.0, maxY: 0, minZ: -100, maxZ: 100 });

  const blockMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.72, metalness: 0.14 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.2 });
  const climbMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.55, metalness: 0.18 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.65 });

  function addBox(minX, maxX, minY, maxY, minZ, maxZ, mat = blockMat) {
    const w = maxX - minX;
    const h = maxY - minY;
    const d = maxZ - minZ;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
    m.castShadow = true;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    mapGroup.add(m);
    colliders.push({ type: 'box', minX, maxX, minY, maxY, minZ, maxZ });
    return m;
  }

  // Parkour & Climbing Test Course off to the West (-18..-30) so central duel plane stays wide open
  addBox(-24, -18, 0, 0.75, 4, 10, blockMat); // 0.75m step-up / jump test
  addBox(-24, -18, 0, 1.5, -4, 2, blockMat);  // 1.5m vault block
  addBox(-24, -18, 0, 2.6, -13, -7, climbMat); // 2.6m Hang / Pull-up ledge wall
  addBox(-24, -18, 0, 4.2, -23, -17, climbMat); // 4.2m Double-Jump / Wall-Run tower

  // Staircase Ramp (-30..-26) for slope/run inclination test
  for (let i = 0; i < 8; i++) {
    addBox(-31, -26, 0, (i + 1) * 0.32, 10 - i * 1.4, 11.4 - i * 1.4, railMat);
  }

  // Perimeter Wall-Run Board to test wall-run & wall-splat physics cleanly!
  addBox(24, 25.5, 0, 4.5, -18, 12, climbMat);

  // Subtle metric runway strips along central Z lane (visual reference only, flush at y = 0.01)
  for (const rz of [-30, -20, -10, 0, 10, 20]) {
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 0.16),
      new THREE.MeshBasicMaterial({ color: rz === 0 ? 0xfbbf24 : 0x60a5fa, transparent: true, opacity: 0.48 })
    );
    strip.rotation.x = -Math.PI * 0.5;
    strip.position.set(0, 0.012, rz);
    mapGroup.add(strip);
  }

  // Subtle Shallow Swim & Splash Test Pool on East side (x: 14..22, z: 14..22)
  const poolFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.7 })
  );
  poolFloor.rotation.x = -Math.PI * 0.5;
  poolFloor.position.set(18, 0.01, 18);
  const waterSurface = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.55,
      roughness: 0.12,
      metalness: 0.2,
    })
  );
  waterSurface.rotation.x = -Math.PI * 0.5;
  waterSurface.position.set(18, 0.92, 18);
  mapGroup.add(poolFloor, waterSurface);
  // Curb rim around test pool
  addBox(13.4, 22.6, 0, 1.05, 13.4, 14.0, accentMat);
  addBox(13.4, 22.6, 0, 1.05, 22.0, 22.6, accentMat);
  addBox(13.4, 14.0, 0, 1.05, 14.0, 22.0, accentMat);
  addBox(22.0, 22.6, 0, 1.05, 14.0, 22.0, accentMat);

  const waterZones = [
    {
      name: 'Test Swim Basin',
      minX: 14.0,
      maxX: 22.0,
      minZ: 14.0,
      maxZ: 22.0,
      surfaceY: 0.92,
      floorY: -0.65, // Deep enough for swimming animation!
    },
  ];

  // 4 Practice Beacons + 3 Bow Targets around perimeter
  function addBeacon(x, y, z) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.055, 8, 24),
      ringMat
    );
    ring.rotation.x = Math.PI * 0.5;
    ring.position.y = 0.06;
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 2.5, 8),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.6, roughness: 0.25 })
    );
    pole.position.y = 1.25;
    const tipMat = new THREE.MeshStandardMaterial({ color: 0xff9f1c, emissive: 0xff8a2b, emissiveIntensity: 0.9 });
    const tip = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), tipMat);
    tip.position.y = 2.58;
    g.add(ring, pole, tip);
    mapGroup.add(g);
    beacons.push({ id: beacons.length + 1, x, y, z, group: g, ring, ringMat, tip, tipMat, collected: false });
  }

  addBeacon(-21, 0.75, 7);
  addBeacon(-21, 2.6, -10);
  addBeacon(-21, 4.2, -20);
  addBeacon(0, 0, -28);

  function addTarget(x, y, z) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.42, 0),
      new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xe11d48, emissiveIntensity: 0.65 })
    );
    core.position.y = 1.28;
    g.add(core);
    mapGroup.add(g);
    targets.push({ x, y, z, radius: 0.65, core, cooldown: 0 });
  }
  addTarget(21.5, 0, -6);
  addTarget(21.5, 0, -14);
  addTarget(-14, 0, -26);

  return {
    mapGroup,
    colliders,
    beacons,
    targets,
    waterZones,
    spawn: { x: 0, y: 0, z: 12, yaw: 0 },
    skyHex: 0x6b93b8,
  };
}
