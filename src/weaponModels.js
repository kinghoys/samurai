import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MODEL_PATHS = {
  antique_katana_01: '/models/weapons/antique_katana_01/antique_katana_01.gltf',
  ornate_medieval_dagger: '/models/weapons/ornate_medieval_dagger/ornate_medieval_dagger.gltf',
  antique_estoc: '/models/weapons/antique_estoc/antique_estoc.gltf',
  wooden_handle_saber: '/models/weapons/wooden_handle_saber/wooden_handle_saber.gltf',
  wooden_axe_03: '/models/weapons/wooden_axe_03/wooden_axe_03.gltf',
  ornate_war_hammer: '/models/weapons/ornate_war_hammer/ornate_war_hammer.gltf',
  ornate_medieval_mace: '/models/weapons/ornate_medieval_mace/ornate_medieval_mace.gltf',
  bow_golden: '/models/weapons/bow/Bow_Golden.glb',
  arrow_glb: '/models/weapons/bow/Arrow.glb',
};

const templateCache = new Map();
const listeners = new Set();
let loadStarted = false;

/**
 * Normalizes a loaded glTF weapon scene so its longest axis lies along +Z,
 * its grip sits at (0,0,0), and its overall length equals 1.0 unit.
 */
function normalizeWeaponTemplate(sceneRoot) {
  const container = new THREE.Group();
  const root = sceneRoot.clone(true);

  const toRemove = [];
  root.traverse((obj) => {
    if (obj.name && /scabbard/i.test(obj.name)) {
      toRemove.push(obj);
      return;
    }
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (obj.material) {
        obj.material = obj.material.clone();
        if (obj.material.map) obj.material.map.anisotropy = 8;
        obj.material.needsUpdate = true;
      }
    }
  });
  for (const r of toRemove) r.parent?.remove(r);

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());

  const alignGroup = new THREE.Group();
  alignGroup.add(root);
  if (size.y >= size.x && size.y >= size.z) {
    alignGroup.rotation.x = Math.PI * 0.5;
  } else if (size.x >= size.y && size.x >= size.z) {
    alignGroup.rotation.y = -Math.PI * 0.5;
  }
  alignGroup.updateMatrixWorld(true);

  const alignedBox = new THREE.Box3().setFromObject(alignGroup);
  const alignedSize = alignedBox.getSize(new THREE.Vector3());
  const maxLen = Math.max(alignedSize.z, 0.01);
  const alignedCenter = alignedBox.getCenter(new THREE.Vector3());

  const holder = new THREE.Group();
  holder.add(alignGroup);
  alignGroup.position.set(-alignedCenter.x, -alignedCenter.y, -alignedBox.min.z);
  holder.scale.setScalar(1 / maxLen);

  container.add(holder);
  return container;
}

/**
 * Normalizes the downloaded Quaternius CC0 Bow_Golden.glb so it stands along Y (~1.34m),
 * curves forward toward +Z with grip at (0,0,0), hides the rigid static white string mesh,
 * and records exact top/bottom tip positions for our animated flexing string.
 */
function normalizeBowTemplate(sceneRoot) {
  const root = sceneRoot.clone(true);
  root.traverse((obj) => {
    if (obj.isMesh) {
      if (obj.material?.name === 'White') {
        obj.visible = false;
        return;
      }
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (obj.material) {
        obj.material = obj.material.clone();
        if (obj.material.name === 'Gold') {
          obj.material.metalness = 0.85;
          obj.material.roughness = 0.22;
          obj.material.emissive = new THREE.Color(0x3a2600);
          obj.material.emissiveIntensity = 0.3;
        }
      }
    }
  });

  // Measure visible limbs/grip only (excluding hidden White string)
  const limbBox = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (obj.isMesh && obj.visible) {
      limbBox.expandByObject(obj);
    }
  });
  const size = limbBox.getSize(new THREE.Vector3());
  const center = limbBox.getCenter(new THREE.Vector3());

  // Quaternius Bow_Golden belly faces -X and recurve tips face +X;
  // rotating +90 deg around Y maps -X -> +Z (belly forward) and +X -> -Z (tips/string back toward archer)
  const orient = new THREE.Group();
  orient.add(root);
  if (size.x > size.z) {
    orient.rotation.y = Math.PI * 0.5;
  }
  orient.updateMatrixWorld(true);

  const orientedBox = new THREE.Box3();
  orient.traverse((obj) => {
    if (obj.isMesh && obj.visible) orientedBox.expandByObject(obj);
  });
  const oSize = orientedBox.getSize(new THREE.Vector3());
  const oCenter = orientedBox.getCenter(new THREE.Vector3());

  const targetH = 1.36;
  const sc = targetH / Math.max(oSize.y, 0.01);

  const container = new THREE.Group();
  container.add(orient);
  // Center grip cleanly at (0, 0, 0) with bow front belly curving forward (+Z) and tips backward (-Z)
  orient.scale.setScalar(sc);
  orient.position.set(-oCenter.x * sc, -oCenter.y * sc, -(orientedBox.max.z - oSize.z * 0.28) * sc);
  container.updateMatrixWorld(true);

  const finalBox = new THREE.Box3();
  container.traverse((obj) => {
    if (obj.isMesh && obj.visible) finalBox.expandByObject(obj);
  });

  container.userData.tipY = Math.min(0.64, finalBox.max.y * 0.94);
  container.userData.tipZ = finalBox.min.z + 0.025;
  return container;
}

const weaponLoader = new GLTFLoader();
const loadingWeapons = new Set();

export function ensureWeaponModel(key) {
  if (!key || templateCache.has(key) || loadingWeapons.has(key)) return;
  const url = MODEL_PATHS[key];
  if (!url) return;
  loadingWeapons.add(key);
  weaponLoader
    .loadAsync(url)
    .then((gltf) => {
      const normalized =
        key === 'bow_golden'
          ? normalizeBowTemplate(gltf.scene)
          : normalizeWeaponTemplate(gltf.scene);
      templateCache.set(key, normalized);
      for (const fn of listeners) fn(key);
    })
    .catch((err) => {
      console.warn(`Weapon model load failed (${key}):`, err);
    })
    .finally(() => {
      loadingWeapons.delete(key);
    });
}

export function preloadWeaponModels() {
  if (loadStarted) return;
  loadStarted = true;
  // Only preload starter Katana at boot so Vercel initial page load saves ~12 MB; other weapons stream on equip!
  ensureWeaponModel('antique_katana_01');
}

export function onWeaponModelReady(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Returns a ready-to-mount weapon Group scaled for the given weapon profile,
 * or null if still streaming in.
 */
export function buildDownloadedWeaponMesh(weapon, dir = 1) {
  const tmpl = templateCache.get(weapon.modelKey);
  if (!tmpl) {
    ensureWeaponModel(weapon.modelKey);
    return null;
  }

  const wrapper = new THREE.Group();
  const model = tmpl.clone(true);
  const len = weapon.targetLength || 1.0;
  const gripZ = -(weapon.gripRatio ?? 0.22) * len;

  model.scale.setScalar(len);
  model.position.z = gripZ;
  if (weapon.rollFix) {
    model.rotation.z = weapon.rollFix;
  }

  if (dir < 0) {
    wrapper.rotation.y = Math.PI;
  }
  wrapper.add(model);
  return wrapper;
}

/**
 * Builds the Mythical Astral Bow using the downloaded CC0 Quaternius Bow_Golden.glb
 * (upgraded with astral glow crystals, a live flexing glowing bowstring attached to
 * the downloaded bow's tips, and a nocked CC0/astral arrow).
 */
export function buildMythicalBow(dir = 1) {
  const wrapper = new THREE.Group();
  const bow = new THREE.Group();
  if (dir < 0) {
    bow.rotation.y = Math.PI;
  }
  wrapper.add(bow);

  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xf4c652,
    emissive: 0x5c3c00,
    emissiveIntensity: 0.35,
    roughness: 0.24,
    metalness: 0.88,
  });
  const astralMat = new THREE.MeshStandardMaterial({
    color: 0x62f2ff,
    emissive: 0x25d8ff,
    emissiveIntensity: 1.35,
    roughness: 0.15,
    metalness: 0.2,
  });

  const downloadedBow = templateCache.get('bow_golden');
  if (!downloadedBow) ensureWeaponModel('bow_golden');
  let tipY = 0.62;
  let tipZ = -0.14;

  if (downloadedBow) {
    const meshClone = downloadedBow.clone(true);
    bow.add(meshClone);
    tipY = downloadedBow.userData.tipY ?? 0.62;
    tipZ = downloadedBow.userData.tipZ ?? -0.14;
  } else {
    // Immediate frame-0 sculpted fallback before Bow_Golden.glb finishes streaming
    const obsidianMat = new THREE.MeshStandardMaterial({
      color: 0x1a2230,
      roughness: 0.3,
      metalness: 0.72,
    });
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.24, 10), goldMat);
    bow.add(grip);
    const upperCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.08, 0.01),
      new THREE.Vector3(0, 0.28, 0.12),
      new THREE.Vector3(0, 0.50, 0.05),
      new THREE.Vector3(0, 0.64, -0.10),
    ]);
    const lowerCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.08, 0.01),
      new THREE.Vector3(0, -0.28, 0.12),
      new THREE.Vector3(0, -0.50, 0.05),
      new THREE.Vector3(0, -0.64, -0.10),
    ]);
    bow.add(
      new THREE.Mesh(new THREE.TubeGeometry(upperCurve, 12, 0.018, 8, false), obsidianMat),
      new THREE.Mesh(new THREE.TubeGeometry(lowerCurve, 12, 0.018, 8, false), obsidianMat)
    );
    tipY = 0.63;
    tipZ = -0.10;
  }

  // Mythical glowing astral crystal accent mounted neatly at riser front
  const riserCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.036, 0), astralMat);
  riserCrystal.scale.set(0.65, 1.4, 0.65);
  riserCrystal.position.set(0, 0.08, 0.055);
  bow.add(riserCrystal);

  // Dynamic flexing bowstring (top limb tip -> nock point -> bottom limb tip)
  const strPositions = new Float32Array([
    0, tipY, tipZ,
    0, 0.0, tipZ,
    0, -tipY, tipZ,
  ]);
  const strGeom = new THREE.BufferGeometry();
  strGeom.setAttribute('position', new THREE.BufferAttribute(strPositions, 3));
  const strMat = new THREE.LineBasicMaterial({ color: 0xa6f9ff });
  const bowString = new THREE.Line(strGeom, strMat);
  bow.add(bowString);

  // Nocked arrow (uses downloaded Arrow.glb if loaded, accented with astral energy tip)
  const nockedArrow = new THREE.Group();
  const arrowTmpl = templateCache.get('arrow_glb');
  if (!arrowTmpl) ensureWeaponModel('arrow_glb');
  if (arrowTmpl) {
    const aClone = arrowTmpl.clone(true);
    aClone.scale.setScalar(0.76);
    nockedArrow.add(aClone);
  } else {
    const arrowShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.008, 0.72, 6), goldMat);
    arrowShaft.rotation.x = Math.PI * 0.5;
    arrowShaft.position.z = 0.34;
    nockedArrow.add(arrowShaft);
  }
  const astralTip = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.10, 5), astralMat);
  astralTip.rotation.x = Math.PI * 0.5;
  astralTip.position.z = 0.74;
  nockedArrow.add(astralTip);
  bow.add(nockedArrow);

  wrapper.userData.setDraw = (amount = 0, showArrow = true) => {
    const pull = Math.max(0, Math.min(1, amount));
    const nockZ = tipZ - pull * 0.38;
    strPositions[0] = 0;
    strPositions[1] = tipY - pull * 0.025;
    strPositions[2] = tipZ - pull * 0.035;
    strPositions[3] = 0;
    strPositions[4] = 0.01;
    strPositions[5] = nockZ;
    strPositions[6] = 0;
    strPositions[7] = -tipY + pull * 0.025;
    strPositions[8] = tipZ - pull * 0.035;
    strGeom.attributes.position.needsUpdate = true;
    nockedArrow.visible = !!showArrow;
    nockedArrow.position.set(0, 0.02, nockZ);
    astralMat.emissiveIntensity = 1.15 + pull * 1.45;
  };

  wrapper.userData.setDraw(0, true);
  return wrapper;
}
