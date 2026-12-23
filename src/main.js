import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { buildWorld } from './world.js';
import { buildSamuraiMap } from './samuraiMap.js';
import { buildTestPlaneMap } from './testPlaneMap.js';
import { CHARACTER_VARIANTS, getCharacterVariantInfo, getGlobalAnimMode, setFbxCompileContext, setGlobalAnimMode } from './fbxCharacters.js';
import { createCharacter } from './character.js';
import {
  FIXED_DT,
  PHYSICS_CONFIG,
  applyAirSlashStall,
  createPlayerState,
  rampHeightAt,
  refreshAirCombat,
  stepPlayer,
} from './physics.js';
import { SoundEngine } from './audio.js';
import { createTiltShiftPipeline } from './tiltshift.js';
import { createVFXSystem } from './vfx.js';
import { WEAPONS, WEAPON_ORDER } from './weapons.js';
import { createEnemySystem } from './enemies.js';
import { createGrassSystem } from './grass.js';
import { createFirstPersonViewmodel } from './fpview.js';
import { createMultiplayerSystem, generateRoomCode } from './multiplayer.js';
import { createRoomDirectory } from './roomDirectory.js';
import { createArrowSystem } from './arrows.js';
import { createRagdollSystem } from './ragdoll.js';
import { createSpatialGrid } from './spatialGrid.js';
import { trimeshContainsPoint } from './meshCollider.js';

const canvas = document.querySelector('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
let currentPixelRatio = Math.min(window.devicePixelRatio || 1, 1.0);
renderer.setPixelRatio(currentPixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.96;

const pmrem = new THREE.PMREMGenerator(renderer);
const roomEnv = new RoomEnvironment();
const scene = new THREE.Scene();
scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
scene.environmentIntensity = 0.48;
roomEnv.dispose();
pmrem.dispose();

scene.background = new THREE.Color(0x3b5e73);
scene.fog = new THREE.Fog(0x3b5e73, 95, 340);

// Atmospheric Gradient Sky Dome + Layered Procedural Clouds, Golden Sun, Sculpted Moon & Stars (1 draw call!)
const skyUniforms = {
  uTime: { value: 0.0 },
  uHorizonColor: { value: new THREE.Color(0x7ea3b8) },
  uMidColor: { value: new THREE.Color(0x528db8) },
  uZenithColor: { value: new THREE.Color(0x2c608f) },
  uSunGlowColor: { value: new THREE.Color(0xffe0a6) },
  uSunDir: { value: new THREE.Vector3(18, 28, -22).normalize() },
  uMoonDir: { value: new THREE.Vector3(-18, -28, 22).normalize() },
  uDaylight: { value: 1.0 },
  uDuskFactor: { value: 0.0 },
  uNightFactor: { value: 0.0 },
};
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(380, 28, 18),
  new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uHorizonColor;
      uniform vec3 uMidColor;
      uniform vec3 uZenithColor;
      uniform vec3 uSunGlowColor;
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform float uDaylight;
      uniform float uDuskFactor;
      uniform float uNightFactor;
      varying vec3 vWorldDir;

      float skyHash3(vec3 p) {
        p = fract(p * vec3(443.8975, 397.2973, 491.1871));
        p += dot(p, p.yxz + 19.19);
        return fract((p.x + p.y) * p.z);
      }

      float hash2(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash2(i);
        float b = hash2(i + vec2(1.0, 0.0));
        float c = hash2(i + vec2(0.0, 1.0));
        float d = hash2(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      const mat2 CLOUD_ROT = mat2(0.80, -0.60, 0.60, 0.80);
      float fbm3(vec2 p) {
        float sum = 0.0;
        float amp = 0.52;
        for (int i = 0; i < 3; i++) {
          sum += amp * noise2(p);
          p = CLOUD_ROT * p * 2.08 + vec2(13.1, 7.7);
          amp *= 0.48;
        }
        return sum;
      }

      float fbm2(vec2 p) {
        float sum = 0.55 * noise2(p);
        p = CLOUD_ROT * p * 2.08 + vec2(13.1, 7.7);
        return sum + 0.30 * noise2(p);
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        vec3 sDir = normalize(uSunDir);
        vec3 mDir = normalize(uMoonDir);
        float h = clamp(d.y, 0.0, 1.0);

        // 1. Atmospheric Gradient + Sun/Horizon Scattering
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.32, h));
        col = mix(col, uZenithColor, smoothstep(0.28, 0.90, h));

        float sunAmt = max(0.0, dot(d, sDir));
        float sunVis = smoothstep(-0.14, 0.08, sDir.y);
        float horizSunScatter = pow(sunAmt, 4.0) * (1.0 - smoothstep(0.0, 0.48, h)) * (0.28 + 0.52 * uDuskFactor);
        col += uSunGlowColor * horizSunScatter * sunVis;

        // Crisp glowing Sun disc + atmospheric corona
        float sunCorona = pow(sunAmt, 12.0) * 0.24 + pow(sunAmt, 96.0) * 0.52;
        float sunDisc = smoothstep(0.9985, 0.99935, sunAmt);
        vec3 sunCoreCol = mix(vec3(1.0, 0.58, 0.22), vec3(1.38, 1.28, 1.02), smoothstep(0.02, 0.32, sDir.y));
        col += (uSunGlowColor * sunCorona + sunCoreCol * sunDisc) * sunVis;

        // 2. Sculpted Lunar Disc (with crater maria shading) + Moon Corona
        float moonAmt = max(0.0, dot(d, mDir));
        float moonVis = (0.30 + 0.70 * uNightFactor) * smoothstep(-0.08, 0.14, mDir.y);
        float moonGlow = pow(moonAmt, 32.0) * 0.22 * uNightFactor;
        float moonDisc = smoothstep(0.9964, 0.9974, moonAmt);
        if (moonDisc > 0.001 && moonVis > 0.001) {
          vec3 upRef = abs(mDir.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
          vec3 mRight = normalize(cross(upRef, mDir));
          vec3 mUp = cross(mDir, mRight);
          vec2 mUv = vec2(dot(d, mRight), dot(d, mUp)) * 16.5;
          float maria = fbm2(mUv * 1.45 + vec2(2.3, 5.1));
          float limb = smoothstep(0.9964, 0.9984, moonAmt);
          vec3 moonSurf = mix(vec3(0.60, 0.67, 0.78), vec3(0.98, 0.98, 1.02), smoothstep(0.32, 0.68, maria));
          col = mix(col, moonSurf * (0.72 + 0.28 * limb), moonDisc * moonVis);
        }
        col += vec3(0.62, 0.76, 1.0) * moonGlow * moonVis;

        // 3. Procedural Two-Layer Cumulus & Cirrus Clouds (fast 7-tap fbm above horizon)
        float cloudAlpha = 0.0;
        vec3 cloudFinal = vec3(0.0);
        if (d.y > 0.0) {
          float cloudAlt = d.y + 0.16;
          vec2 cUv = d.xz / cloudAlt;

          vec2 warp = vec2(
            noise2(cUv * 0.55 + vec2(uTime * 0.007, 1.4)),
            noise2(cUv * 0.55 + vec2(4.7, -uTime * 0.006))
          ) * 0.36;
          vec2 cumUv = cUv * 0.82 + warp + vec2(uTime * 0.011, uTime * 0.004);
          float cDensity = fbm3(cumUv);
          float cumCov = smoothstep(0.41, 0.78, cDensity);

          vec2 lightOff = (uNightFactor > 0.5 ? mDir.xz : sDir.xz) * 0.18;
          float cLitSample = fbm2(cumUv + lightOff);
          float cloudShade = clamp((cDensity - cLitSample) * 2.4 + 0.58, 0.15, 1.0);

          vec2 cirUv = cUv * vec2(1.85, 0.92) + vec2(uTime * 0.017, -uTime * 0.006);
          float cirCov = smoothstep(0.50, 0.80, fbm2(cirUv)) * 0.40;

          float horizonFade = smoothstep(0.0, 0.14, d.y);
          cloudAlpha = clamp((cumCov + cirCov * (1.0 - cumCov * 0.70)) * horizonFade, 0.0, 0.92);

          // Cloud palette synced with Day -> Dusk/Dawn -> Night
          vec3 dayTop = vec3(0.99, 0.99, 0.98);
          vec3 dayBase = vec3(0.62, 0.71, 0.82);
          vec3 duskTop = vec3(1.00, 0.65, 0.36);
          vec3 duskBase = vec3(0.40, 0.28, 0.44);
          vec3 nightTop = vec3(0.24, 0.33, 0.48);
          vec3 nightBase = vec3(0.06, 0.09, 0.17);

          vec3 cTop = mix(dayTop, duskTop, uDuskFactor);
          cTop = mix(cTop, nightTop, uNightFactor);
          vec3 cBase = mix(dayBase, duskBase, uDuskFactor);
          cBase = mix(cBase, nightBase, uNightFactor);

          cloudFinal = mix(cBase, cTop, mix(0.45, cloudShade, cumCov));
          // Silver/golden Mie forward-scattering halo when clouds pass near Sun or Moon
          float sunEdge = pow(sunAmt, 7.0) * (1.0 - cumCov * 0.55) * sunVis;
          float moonEdge = pow(moonAmt, 12.0) * (1.0 - cumCov * 0.55) * moonVis;
          cloudFinal += uSunGlowColor * sunEdge * (0.45 + 0.55 * uDuskFactor);
          cloudFinal += vec3(0.55, 0.72, 0.98) * moonEdge * 0.38;
        }

        // 4. Twinkling Multi-Scale Stars (occluded smoothly by night clouds!)
        if (uNightFactor > 0.06 && d.y > 0.04) {
          vec3 sp1 = d * 185.0;
          vec3 cell1 = floor(sp1);
          vec3 f1 = fract(sp1) - 0.5;
          vec3 jit1 = (vec3(skyHash3(cell1), skyHash3(cell1 + 19.3), skyHash3(cell1 + 47.7)) - 0.5) * 0.42;
          float sr1 = length(f1 - jit1);
          float h1 = skyHash3(cell1 + 7.13);
          float tw1 = 0.72 + 0.28 * sin(uTime * (1.8 + h1 * 2.4) + h1 * 50.0);
          float star1 = smoothstep(0.18, 0.03, sr1) * step(0.974, h1) * smoothstep(0.04, 0.24, d.y);

          vec3 sp2 = d * 310.0;
          vec3 cell2 = floor(sp2);
          vec3 f2 = fract(sp2) - 0.5;
          float sr2 = length(f2);
          float h2 = skyHash3(cell2 + 31.7);
          float star2 = smoothstep(0.22, 0.05, sr2) * step(0.986, h2) * smoothstep(0.08, 0.35, d.y) * 0.55;

          float starClear = (1.0 - cloudAlpha * 0.92) * (1.0 - moonDisc);
          vec3 starCol = mix(vec3(0.84, 0.92, 1.0), vec3(1.0, 0.93, 0.80), fract(h1 * 17.0));
          col += starCol * (star1 * tw1 + star2) * uNightFactor * starClear;
        }

        // Composite clouds seamlessly over sky, stars, Sun & Moon (distant clouds fade into horizon fog!)
        col = mix(col, cloudFinal, cloudAlpha);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
);
skyDome.frustumCulled = false;
scene.add(skyDome);

// Telephoto-style FOV for crisp tilt-shift miniature look
const camera = new THREE.PerspectiveCamera(
  36,
  window.innerWidth / window.innerHeight,
  0.08,
  420
);
camera.rotation.order = 'YXZ';
scene.add(camera);
setFbxCompileContext(renderer, scene, camera);

// Balanced natural afternoon sunlight + sky/ground fill
const hemiLight = new THREE.HemisphereLight(0xd6ecff, 0x4f4638, 0.78);
scene.add(hemiLight);

const sun = new THREE.DirectionalLight(0xffe9ca, 2.45);
sun.castShadow = true;
sun.shadow.mapSize.set(768, 768);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.025;
const sunCam = sun.shadow.camera;
sunCam.near = 1;
sunCam.far = 90;
sunCam.left = -20;
sunCam.right = 20;
sunCam.top = 20;
sunCam.bottom = -20;
const sunOffset = new THREE.Vector3(18, 28, 14);
scene.add(sun);
scene.add(sun.target);

const rimLight = new THREE.DirectionalLight(0x9bd2ff, 0.35);
rimLight.position.set(-22, 16, -20);
scene.add(rimLight);

// Build arenas & runner
let activeMapId = 'samurai';
let mapReady = false;
let ragdollCollidersDirty = false;
const colliders = [];
const colliderGrid = createSpatialGrid(16);
colliders.spatialGrid = colliderGrid;
const beacons = [];
const targets = [];
const GREYBOX_SPAWN = { x: -14, y: 0, z: 16, yaw: Math.PI * 0.5 };
const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
const greyboxMap = buildWorld(scene, maxAniso);
const testPlaneMap = buildTestPlaneMap(scene, maxAniso);
testPlaneMap.mapGroup.visible = false;
const samuraiMap = buildSamuraiMap(scene, maxAniso, {
  renderer,
  camera,
  onWaterSplash(wx, wy, wz, strength) {
    physicsEvents.onWaterSplash(wx, wy, wz, strength);
  },
  onColliderAdded(box) {
    if (mapReady && activeMapId === 'samurai') {
      colliders.push(box);
      colliderGrid.insert(box);
      ragdollCollidersDirty = true;
    }
  },
});
colliders.push(...greyboxMap.colliders);
colliderGrid.rebuild(colliders);
beacons.push(...greyboxMap.beacons);
targets.push(...greyboxMap.targets);
mapReady = true;
const character = createCharacter();
scene.add(character.root);
const fpView = createFirstPersonViewmodel(camera);
const vfx = createVFXSystem(scene);
const arrowSystem = createArrowSystem(scene);
const ragdollSystem = createRagdollSystem(scene, colliders);
const grassSystem = createGrassSystem(scene);
const enemySystem = createEnemySystem(scene, colliders);
const bladeBasePos = new THREE.Vector3();
const bladeTipPos = new THREE.Vector3();
const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpVecC = new THREE.Vector3();
let currentWeapon = WEAPONS.katana;
character.setWeapon(currentWeapon);
fpView.setWeapon(currentWeapon);

// Tilt-shift post-processing pipeline
const pipeline = createTiltShiftPipeline(renderer, scene, camera);
pipeline.setSize(window.innerWidth, window.innerHeight, currentPixelRatio);

// Sound engine
const sound = new SoundEngine();

// Pooled dust puffs & shockwave rings (zero per-frame allocations)
const dustPool = [];
const dustGeom = new THREE.BoxGeometry(0.16, 0.16, 0.16);
const dustMat = new THREE.MeshBasicMaterial({ color: 0xeaf4fc, transparent: true, opacity: 0.7 });
for (let i = 0; i < 28; i++) {
  const m = new THREE.Mesh(dustGeom, dustMat.clone());
  m.visible = false;
  scene.add(m);
  dustPool.push({ mesh: m, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.35 });
}

function spawnDust(x, y, z, count = 6, spread = 2.4) {
  let spawned = 0;
  for (const p of dustPool) {
    if (p.life > 0) continue;
    p.life = 0.28 + Math.random() * 0.16;
    p.maxLife = p.life;
    const angle = Math.random() * Math.PI * 2;
    const spd = 0.8 + Math.random() * spread;
    p.vx = Math.cos(angle) * spd;
    p.vy = 0.9 + Math.random() * 1.6;
    p.vz = Math.sin(angle) * spd;
    p.mesh.position.set(
      x + (Math.random() - 0.5) * 0.3,
      y + 0.08,
      z + (Math.random() - 0.5) * 0.3
    );
    p.mesh.scale.setScalar(1);
    p.mesh.material.opacity = 0.75;
    p.mesh.visible = true;
    spawned++;
    if (spawned >= count) break;
  }
}

// HUD elements
const btnWeapon = document.querySelector('#btn-weapon');
const btnHero = document.querySelector('#btn-hero');
const elSandboxBar = document.querySelector('#sandbox-bar');
const btnSandboxAnim = document.querySelector('#btn-sandbox-anim');
const btnSandboxAggro = document.querySelector('#btn-sandbox-aggro');
const elHudHpText = document.querySelector('#hud-hp-text');
const elHudHpFill = document.querySelector('#hud-hp-fill');
const elState = document.querySelector('#state-value');
const elBeaconCount = document.querySelector('#beacon-count');
const elTimer = document.querySelector('#timer-value');
const elToast = document.querySelector('#toast');
const elKoBanner = document.querySelector('#ko-banner');
const elKoTitle = document.querySelector('#ko-title');
const elKoTimer = document.querySelector('#ko-timer');
const elVictory = document.querySelector('#victory-banner');
const elVictoryTime = document.querySelector('#victory-time');
const elVictoryBest = document.querySelector('#victory-best');
const btnView = document.querySelector('#btn-view');
const btnMulti = document.querySelector('#btn-multi');
const elMultiPanel = document.querySelector('#multi-panel');
const elMultiDot = document.querySelector('#multi-dot');
const elMultiStatus = document.querySelector('#multi-status');
const elMultiPing = document.querySelector('#multi-ping');
const inputName = document.querySelector('#input-name');
const inputRoom = document.querySelector('#input-room');
const btnMultiJoin = document.querySelector('#btn-multi-join');
const btnMultiHost = document.querySelector('#btn-multi-host');
const btnMultiServers = document.querySelector('#btn-multi-servers');
const btnMultiCopy = document.querySelector('#btn-multi-copy');
const btnMultiLeave = document.querySelector('#btn-multi-leave');
const elMultiHpText = document.querySelector('#multi-hp-text');
const elMultiHpFill = document.querySelector('#multi-hp-fill');
const elMultiRoster = document.querySelector('#multi-roster');
const elCrosshair = document.querySelector('#crosshair');
const elBowVignette = document.querySelector('#bow-focus-vignette');
const btnInk = document.querySelector('#btn-ink');
const btnTime = document.querySelector('#btn-time');
const btnFreeCam = document.querySelector('#btn-freecam');
const btnTilt = document.querySelector('#btn-tilt');
const btnSound = document.querySelector('#btn-sound');
const btnSettings = document.querySelector('#btn-settings');
const btnHome = document.querySelector('#btn-home');
const btnReset = document.querySelector('#btn-reset');
const btnPlayAgain = document.querySelector('#btn-play-again');
const elHud = document.querySelector('#hud');
const elHudBottom = document.querySelector('#hud-bottom');

function syncHpHUD(hpVal) {
  const hp = Math.max(0, Math.min(100, Math.round(hpVal ?? 100)));
  if (elHudHpText) {
    elHudHpText.textContent = `${hp}`;
    elHudHpText.style.color = hp <= 30 ? '#ff6b6b' : hp <= 60 ? '#ffd166' : '#5cf2b8';
  }
  if (elHudHpFill) {
    elHudHpFill.style.width = `${hp}%`;
    elHudHpFill.classList.toggle('hp-low', hp <= 30);
    elHudHpFill.classList.toggle('hp-mid', hp > 30 && hp <= 60);
  }
  if (elMultiHpText) elMultiHpText.textContent = `${hp} / 100`;
  if (elMultiHpFill) elMultiHpFill.style.width = `${hp}%`;
}

// Home Screen & Settings elements
const elHomeScreen = document.querySelector('#home-screen');
const elHomeBestTime = document.querySelector('#home-best-time');
const btnHomePlay = document.querySelector('#btn-home-play');
const btnHomeSettings = document.querySelector('#btn-home-settings');
const elHomeStreamBar = document.querySelector('#home-stream-bar');
const elHomeStreamLabel = document.querySelector('#home-stream-label');
const elHomeStreamPct = document.querySelector('#home-stream-pct');
const elHomeStreamFill = document.querySelector('#home-stream-fill');
const elHomeWeaponPicks = document.querySelector('#home-weapon-picks');
const elHomeMapPicks = document.querySelector('#home-map-picks');
const elHomeViewPicks = document.querySelector('#home-view-picks');
const inputHomeName = document.querySelector('#home-name');
const btnHomeServers = document.querySelector('#btn-home-servers');
const btnHomeHost = document.querySelector('#btn-home-host');
const btnHomeJoin = document.querySelector('#btn-home-join');
const elHomeLiveBadge = document.querySelector('#home-live-badge');
const elHomeHostingBar = document.querySelector('#home-hosting-bar');
const elHomeHostingText = document.querySelector('#home-hosting-text');
const btnHomeLeave = document.querySelector('#btn-home-leave');

const elJoinModal = document.querySelector('#join-modal');
const inputJoinCode = document.querySelector('#input-join-code');
const inputJoinName = document.querySelector('#input-join-name');
const elJoinError = document.querySelector('#join-error');
const btnJoinClose = document.querySelector('#btn-join-close');
const btnJoinCancel = document.querySelector('#btn-join-cancel');
const btnJoinConfirm = document.querySelector('#btn-join-confirm');
const btnJoinBrowse = document.querySelector('#btn-join-browse');

const elServersModal = document.querySelector('#servers-modal');
const elSrvCountPill = document.querySelector('#srv-count-pill');
const btnSrvRefresh = document.querySelector('#btn-srv-refresh');
const btnSrvClose = document.querySelector('#btn-srv-close');
const inputSrvName = document.querySelector('#srv-name');
const inputSrvRoomTitle = document.querySelector('#srv-room-title');
const selectSrvMap = document.querySelector('#srv-map');
const btnSrvCreate = document.querySelector('#btn-srv-create');
const inputSrvFilter = document.querySelector('#srv-filter');
const elSrvList = document.querySelector('#srv-list');
const elSrvEmpty = document.querySelector('#srv-empty');
const btnSrvCode = document.querySelector('#btn-srv-code');

const elSettingsModal = document.querySelector('#settings-modal');
const btnSettingsClose = document.querySelector('#btn-settings-close');
const btnSettingsApply = document.querySelector('#btn-settings-apply');
const btnSettingsDefaults = document.querySelector('#btn-settings-defaults');
const elSetSens = document.querySelector('#set-sens');
const elValSens = document.querySelector('#val-sens');
const elSetFov = document.querySelector('#set-fov');
const elValFov = document.querySelector('#val-fov');
const btnSetInvertY = document.querySelector('#set-invert-y');
const btnSetDefaultView = document.querySelector('#set-default-view');
const btnSetInk = document.querySelector('#set-ink');
const btnSetTime = document.querySelector('#set-time');
const btnSetTilt = document.querySelector('#set-tilt');
const btnSetShadows = document.querySelector('#set-shadows');
const btnSetQuality = document.querySelector('#set-quality');
const btnSetSound = document.querySelector('#set-sound');
const elSetVol = document.querySelector('#set-vol');
const elValVol = document.querySelector('#val-vol');
const btnSetHints = document.querySelector('#set-hints');

let toastTimer = 0;
function showToast(msg) {
  elToast.textContent = msg;
  elToast.classList.remove('hidden');
  toastTimer = 2.3;
}

function formatTime(sec) {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

// Game & camera state
let DEFAULT_SPAWN = { ...samuraiMap.spawn };
let currentCheckpoint = { ...DEFAULT_SPAWN };
let player = createPlayerState(DEFAULT_SPAWN);
let collectedCount = 0;
let elapsedTime = 0;
let runStarted = false;
let runFinished = false;
let bestTime = Number(localStorage.getItem('greybox_parkour_best') || 0);
let tiltEnabled = true;
let fpMode = false;
let inHomeScreen = true;
let settingsOpen = false;
let joinModalOpen = false;
let serversOpen = false;
let homeOrbitYaw = -0.58;
let koTimer = 0;
let localRagdollHandle = null;
let fpYaw = player.yaw + Math.PI;
let fpPitch = -0.05;
let fpRoll = 0;
let fpEyeHeight = 1.56;
let fpBobPhase = 0;
let hangCamBlend = 0;
let hangCamNx = 0;
let hangCamNz = 1;
let wasHangingCam = false;
let bowZoomBlend = 0;
let camDistFrac = 1.0;
const _camRayQueryTmp = [];
const _boatQueryTmp = [];

function resolveFpWallClearance(pos, pad = 0.24) {
  for (const c of colliders) {
    if (c.type !== 'box') continue;
    if (pos.y < c.minY + 0.04 || pos.y > c.maxY + 0.08) continue;
    const minX = c.minX - pad;
    const maxX = c.maxX + pad;
    const minZ = c.minZ - pad;
    const maxZ = c.maxZ + pad;
    if (pos.x > minX && pos.x < maxX && pos.z > minZ && pos.z < maxZ) {
      const dxMin = pos.x - minX;
      const dxMax = maxX - pos.x;
      const dzMin = pos.z - minZ;
      const dzMax = maxZ - pos.z;
      const m = Math.min(dxMin, dxMax, dzMin, dzMax);
      if (m === dxMin) pos.x = minX;
      else if (m === dxMax) pos.x = maxX;
      else if (m === dzMin) pos.z = minZ;
      else pos.z = maxZ;
    }
  }
}

// Persistent User Settings
const SETTINGS_KEY = 'greybox_settings_v1';
const DEFAULT_SETTINGS = {
  sensitivity: 1.0,
  fov: 78,
  invertY: false,
  defaultView: '3rd',
  map: 'samurai',
  inkStyle: false,
  timeMode: 'auto', // 'auto' | 'day' | 'dusk' | 'night'
  tiltShift: false,
  shadows: true,
  quality: 'medium', // 'high' | 'medium' | 'fast'
  sound: true,
  volume: 85,
  hints: true,
};

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const merged = { ...DEFAULT_SETTINGS, ...raw };
    if (!raw.inkStyleMigratedV2) {
      merged.inkStyle = false;
      merged.inkStyleMigratedV2 = true;
    }
    if (!raw.perfMigratedV4) {
      merged.inkStyle = false;
      merged.tiltShift = false;
      merged.quality = 'medium';
      merged.perfMigratedV4 = true;
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS, inkStyleMigratedV2: true, perfMigratedV4: true };
  }
}

let settings = loadSettings();

// Camera orbit / follow state (scenic elevated 3rd-person angle framing both ground footing & horizon/sky)
const camState = {
  yaw: -0.58,
  pitch: 0.46, // ~26 deg down (RMB vertical drag tilts freely between sky & overhead!)
  distance: 19.5,
  focus: new THREE.Vector3(player.x, player.y + 1.1, player.z),
  trauma: 0,
  shakeTime: 0,
};

// Dev Cheat Free-Cam (F9 / 0) for flying freely across the map & through walls
const freeCam = {
  enabled: false,
  x: 0,
  y: 12,
  z: 22,
  yaw: 0,
  pitch: -0.25,
  speed: 24,
  lmbDown: false,
};

function resetCourse(silent = false) {
  if (typeof activeBoat !== 'undefined' && activeBoat) {
    activeBoat.occupied = false;
    activeBoat = null;
  }
  if (typeof samuraiMap !== 'undefined' && samuraiMap?.boats) {
    for (const bt of samuraiMap.boats) {
      bt.occupied = false;
      bt.vx = 0;
      bt.vz = 0;
      bt.body.x = bt.homeX;
      bt.body.z = bt.homeZ;
      bt.body.yaw = bt.homeYaw;
      bt.group.position.set(bt.homeX, bt.body.y, bt.homeZ);
      bt.group.rotation.y = bt.homeYaw;
    }
  }
  koTimer = 0;
  localRagdollHandle = null;
  elKoBanner?.classList.add('hidden');
  character.root.visible = !fpMode;
  fpView.setVisible(fpMode);
  currentCheckpoint = { ...DEFAULT_SPAWN };
  player = createPlayerState(DEFAULT_SPAWN);
  multiplayer?.resetHp?.();
  collectedCount = 0;
  elapsedTime = 0;
  runStarted = false;
  runFinished = false;
  elBeaconCount.textContent = beacons.length > 0 ? `0 / ${beacons.length}` : 'SANDBOX';
  elTimer.textContent = formatTime(0);
  elVictory.classList.add('hidden');

  for (const b of beacons) {
    b.collected = false;
    b.tipMat.emissive.setHex(0xff8a2b);
    b.tipMat.emissiveIntensity = 0.9;
    b.ringMat.color.setHex(0xffa042);
    b.ringMat.opacity = 0.85;
  }

  camState.focus.set(player.x, player.y + 1.1, player.z);
  if (fpMode) {
    fpYaw = player.yaw + Math.PI;
    fpPitch = -0.05;
    fpRoll = 0;
  }
  if (!silent) {
    showToast(beacons.length > 0 ? `Course Reset — Tag all ${beacons.length} beacons!` : 'Returned to Spawn — Samurai Plane');
  }
  syncHpHUD(100);
}

function selectHeroVariant(id, silent = false) {
  const info = getCharacterVariantInfo(id);
  if (btnHero) btnHero.textContent = `Hero: ${info.shortLabel} [X]`;
  elSandboxBar?.querySelectorAll('[data-hero]').forEach((b) => {
    b.classList.toggle('active', b.dataset.hero === info.id);
  });
  character.setVariant(info.id).then(() => {
    if (!silent) showToast(`Shifted Character -> ${info.label}`);
  });
  return info;
}

function cycleHeroVariant() {
  const cur = character.getVariant();
  const idx = CHARACTER_VARIANTS.findIndex((v) => v.id === cur);
  const next = CHARACTER_VARIANTS[(idx + 1) % CHARACTER_VARIANTS.length];
  return selectHeroVariant(next.id, false);
}

btnHero?.addEventListener('click', () => cycleHeroVariant());
elSandboxBar?.addEventListener('click', (e) => {
  const heroBtn = e.target.closest('[data-hero]');
  if (heroBtn) {
    selectHeroVariant(heroBtn.dataset.hero);
    return;
  }
  const spawnBtn = e.target.closest('[data-spawn-bot]');
  if (spawnBtn) {
    const mv = spawnBtn.dataset.spawnBot;
    const style = mv === 'hellfire' ? 'hybrid' : 'sword';
    const sx = player.x + Math.sin(player.yaw) * 6.0;
    const sz = player.z + Math.cos(player.yaw) * 6.0;
    enemySystem.spawnTestEnemy(mv, style, sx, sz);
    showToast(`Spawned ${getCharacterVariantInfo(mv).label} Bot`);
  }
});
btnSandboxAnim?.addEventListener('click', () => {
  const next = setGlobalAnimMode(getGlobalAnimMode() === 'mocap' ? 'procedural' : 'mocap');
  btnSandboxAnim.textContent = next === 'mocap' ? 'Anim: MOCAP [U]' : 'Anim: PROCEDURAL [U]';
  btnSandboxAnim.classList.toggle('active', next === 'mocap');
  showToast(next === 'mocap' ? 'Animation Mode: Pre-Made KayKit Mocap Clips' : 'Animation Mode: Procedural Bone Rig');
});
btnSandboxAggro?.addEventListener('click', () => {
  const next = !enemySystem.getTestAggro();
  enemySystem.setTestAggro(next);
  btnSandboxAggro.textContent = next ? 'Bots: FIGHT [Z]' : 'Bots: PATROL [Z]';
  btnSandboxAggro.classList.toggle('active', next);
  showToast(next ? 'Test Bots AI: ACTIVE COMBAT!' : 'Test Bots AI: SAFE PATROL');
});

function setActiveMap(nextMapId, silent = false) {
  activeMapId = nextMapId === 'greybox' ? 'greybox' : nextMapId === 'test_plane' ? 'test_plane' : 'samurai';
  const isGreybox = activeMapId === 'greybox';
  const isTestPlane = activeMapId === 'test_plane';
  const mapData = isGreybox ? greyboxMap : isTestPlane ? testPlaneMap : samuraiMap;

  greyboxMap.worldGroup.visible = isGreybox;
  testPlaneMap.mapGroup.visible = isTestPlane;
  samuraiMap.mapGroup.visible = !isGreybox && !isTestPlane;
  grassSystem.setEnabled(!isTestPlane);
  if (!isTestPlane) grassSystem.setActiveMap(activeMapId);
  enemySystem.setActiveMap(activeMapId);
  enemySystem.setEnabled(true);
  elSandboxBar?.classList.toggle('hidden', !isTestPlane);

  colliders.length = 0;
  colliders.push(...mapData.colliders);
  colliderGrid.rebuild(colliders);
  beacons.length = 0;
  beacons.push(...mapData.beacons);
  targets.length = 0;
  targets.push(...mapData.targets);
  ragdollSystem.rebuildWorldColliders(colliders);
  shadersPrewarmed = false;

  const bgHex = isGreybox ? 0x3b5e73 : isTestPlane ? testPlaneMap.skyHex : samuraiMap.skyHex;
  scene.background.setHex(bgHex);
  scene.fog.color.setHex(bgHex);
  skyDome.visible = !isGreybox;

  DEFAULT_SPAWN = isGreybox ? { ...GREYBOX_SPAWN } : isTestPlane ? { ...testPlaneMap.spawn } : { ...samuraiMap.spawn };
  settings.map = activeMapId;
  saveSettings();
  resetCourse(true);
  if (!silent) {
    showToast(
      isGreybox
        ? 'Switched to Greybox Course'
        : isTestPlane
          ? 'Switched to Test Plane (Anim Sandbox) — Press [X] to Shift Heroes!'
          : 'Switched to Samurai Plane (New Map)'
    );
  }
}

function respawnAtCheckpoint() {
  if (activeBoat) {
    activeBoat.occupied = false;
    activeBoat = null;
  }
  player = createPlayerState(currentCheckpoint);
  camState.focus.set(player.x, player.y + 1.1, player.z);
  if (fpMode) {
    fpYaw = player.yaw + Math.PI;
    fpPitch = -0.05;
    fpRoll = 0;
  }
  spawnDust(player.x, player.y, player.z, 10, 3.0);
  showToast('Respawned at checkpoint');
}

// Input tracking (one clean binding per action)
const keys = new Set();
let jumpQueuedPress = false;
let jumpQueuedRelease = false;
let crouchQueuedPress = false;
let dashQueuedPress = false;
let boatToggleQueued = false;
let activeBoat = null;
let rmbDown = false;
let lastMouseX = 0;

function getBoatsList() {
  return activeMapId === 'samurai' ? samuraiMap.boats || [] : [];
}

function findNearestBoat(px, pz, maxDist = 4.4) {
  const list = getBoatsList();
  let best = null;
  let bestD = maxDist * maxDist;
  for (let i = 0; i < list.length; i++) {
    const bt = list[i];
    if (bt.occupied) continue;
    const dx = px - bt.body.x;
    const dz = pz - bt.body.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = bt;
    }
  }
  return best;
}

function isWaterForBoat(bx, bz) {
  if (activeMapId !== 'samurai') return false;
  const zones = samuraiMap.waterZones || [];
  let inWaterArea = bx < -244.0 || bx > 326.0 || bz < -224.0 || bz > 204.0;
  if (!inWaterArea) {
    for (let i = 0; i < zones.length; i++) {
      const w = zones[i];
      if (bx >= w.minX && bx <= w.maxX && bz >= w.minZ && bz <= w.maxZ && w.surfaceY <= 0.08) {
        inWaterArea = true;
        break;
      }
    }
  }
  if (!inWaterArea) return false;
  const r = 0.92;
  const near = colliders.spatialGrid ? colliders.spatialGrid.query(bx - r - 1.2, bz - r - 1.2, bx + r + 1.2, bz + r + 1.2, _boatQueryTmp) : colliders;
  for (let i = 0; i < near.length; i++) {
    const c = near[i];
    if (c.type === 'box') {
      if (c.maxY <= 0.15 || c.minY >= 1.88) continue;
      if (bx + r > c.minX && bx - r < c.maxX && bz + r > c.minZ && bz - r < c.maxZ) return false;
    } else if (c.type === 'cylinder') {
      if (c.maxY <= 0.15 || c.minY >= 1.88) continue;
      const sr = (c.radius || 0.5) + r;
      const dx = bx - c.cx;
      const dz = bz - c.cz;
      if (dx * dx + dz * dz < sr * sr) return false;
    } else if (c.type === 'ramp') {
      if (bx + r <= c.minX || bx - r >= c.maxX || bz + r <= c.minZ || bz - r >= c.maxZ) continue;
      const ry = rampHeightAt(c, bx, bz);
      if (ry > 0.15 && ry < 1.92) return false;
    } else if (c.type === 'trimesh') {
      if (c.maxY <= 0.15 || c.minY >= 1.88) continue;
      if (bx + r <= c.minX || bx - r >= c.maxX || bz + r <= c.minZ || bz - r >= c.maxZ) continue;
      if (
        trimeshContainsPoint(bx, 0.55, bz, r, c) ||
        trimeshContainsPoint(bx, 1.35, bz, r, c)
      ) {
        return false;
      }
    }
  }
  return true;
}

function boardBoat(bt) {
  if (!bt || bt.occupied) return false;
  activeBoat = bt;
  bt.occupied = true;
  bt.vx = 0;
  bt.vz = 0;
  const sy = Math.sin(bt.body.yaw);
  const cy = Math.cos(bt.body.yaw);
  player.x = bt.body.x - sy * Math.abs(bt.seatLocalZ);
  player.y = bt.body.y + bt.seatLocalY;
  player.z = bt.body.z - cy * Math.abs(bt.seatLocalZ);
  player.prevX = player.x;
  player.prevY = player.y;
  player.prevZ = player.z;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  player.yaw = bt.body.yaw;
  player.mode = 'normal';
  player.grounded = true;
  player.inWater = false;
  player.swimming = false;
  showToast(`Boarded ${bt.label} · WASD Sail · Shift Boost · [E/Space] Disembark`, 3.5);
  return true;
}

function disembarkBoat() {
  if (!activeBoat) return false;
  const bt = activeBoat;
  bt.occupied = false;
  bt.vx *= 0.25;
  bt.vz *= 0.25;
  activeBoat = null;
  const yaw = bt.body.yaw;
  // Probe radial dry dock/beach landing spots around the boat before defaulting to shallow water side
  let landSpot = null;
  for (let a = 0; a < 8 && !landSpot; a++) {
    const ang = yaw + (a * Math.PI) / 4;
    for (const dist of [2.1, 2.9, 3.6]) {
      const tx = bt.body.x + Math.cos(ang) * dist;
      const tz = bt.body.z + Math.sin(ang) * dist;
      const near = colliders.spatialGrid ? colliders.spatialGrid.query(tx - 0.6, tz - 0.6, tx + 0.6, tz + 0.6, _boatQueryTmp) : colliders;
      let groundY = null;
      let blocked = false;
      for (let i = 0; i < near.length; i++) {
        const c = near[i];
        if (c.type === 'box') {
          if (tx > c.minX - 0.2 && tx < c.maxX + 0.2 && tz > c.minZ - 0.2 && tz < c.maxZ + 0.2) {
            if (c.maxY > 1.35 && c.minY < 1.8) { blocked = true; break; }
            if (tx > c.minX && tx < c.maxX && tz > c.minZ && tz < c.maxZ && c.maxY >= -0.02 && c.maxY <= 1.25) {
              groundY = Math.max(groundY ?? -1, c.maxY);
            }
          }
        } else if (c.type === 'cylinder') {
          const sr = (c.radius || 0.5) + 0.45;
          if ((tx - c.cx) * (tx - c.cx) + (tz - c.cz) * (tz - c.cz) < sr * sr && c.maxY > 0.2 && c.minY < 1.8) {
            blocked = true;
            break;
          }
        } else if (c.type === 'trimesh') {
          if (c.maxY > 0.2 && c.minY < 1.8 && trimeshContainsPoint(tx, 0.9, tz, 0.5, c)) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked && groundY !== null) {
        landSpot = { x: tx, y: groundY + 0.04, z: tz };
        break;
      }
    }
  }
  if (landSpot) {
    player.x = landSpot.x;
    player.y = landSpot.y;
    player.z = landSpot.z;
    player.grounded = true;
  } else {
    player.x = bt.body.x + Math.cos(yaw) * 1.45;
    player.y = 0.25;
    player.z = bt.body.z - Math.sin(yaw) * 1.45;
    player.grounded = false;
  }
  player.prevX = player.x;
  player.prevY = player.y;
  player.prevZ = player.z;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  showToast('Disembarked 2-Person Boat');
  return true;
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !e.repeat) {
    if (serversOpen) {
      closeServersModal();
      return;
    }
    if (joinModalOpen) {
      closeJoinModal();
      return;
    }
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (settingsOpen) {
      closeSettings();
    } else if (inHomeScreen) {
      enterGame();
    } else {
      openHomeScreen();
    }
    return;
  }
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
  if (inHomeScreen || settingsOpen || joinModalOpen || serversOpen || koTimer > 0) return;
  sound.unlock();
  if (e.code === 'Space' && !e.repeat) {
    jumpQueuedPress = true;
    e.preventDefault();
  }
  if (e.code === 'KeyC' && !e.repeat) {
    if (bowState.drawing) {
      cancelBowDraw();
      return;
    }
    crouchQueuedPress = true;
  }
  if (e.code === 'ShiftLeft' && !e.repeat) {
    dashQueuedPress = true;
  }
  if (e.code === 'Digit1' && !e.repeat) selectWeapon('katana');
  if (e.code === 'Digit2' && !e.repeat) selectWeapon('twin');
  if (e.code === 'Digit3' && !e.repeat) selectWeapon('odachi');
  if (e.code === 'Digit4' && !e.repeat) selectWeapon('estoc');
  if (e.code === 'Digit5' && !e.repeat) selectWeapon('axe');
  if (e.code === 'Digit6' && !e.repeat) selectWeapon('hammer');
  if (e.code === 'Digit7' && !e.repeat) selectWeapon('saber');
  if (e.code === 'Digit8' && !e.repeat) selectWeapon('mace');
  if (e.code === 'Digit9' && !e.repeat) selectWeapon('bow');
  if ((e.code === 'F9' || e.code === 'Digit0') && !e.repeat) {
    e.preventDefault();
    toggleFreeCam();
    return;
  }
  if (e.code === 'KeyG' && !e.repeat && freeCam.enabled) {
    teleportPlayerToFreeCam();
    return;
  }
  if (e.code === 'KeyV' && !e.repeat) {
    if (freeCam.enabled) {
      toggleFreeCam(false);
    } else {
      toggleFirstPerson();
    }
  }
  if (e.code === 'KeyP' && !e.repeat) {
    toggleMultiplayerPanel();
  }
  if (e.code === 'KeyR' && !e.repeat) {
    resetCourse();
  }
  if (e.code === 'KeyE' && !e.repeat && !freeCam.enabled) {
    boatToggleQueued = true;
  }
  if (e.code === 'KeyF' && !e.repeat) {
    if (!currentWeapon.isRanged && player.mode !== 'hang' && player.mode !== 'climb') {
      guardHeld = true;
      parryStartMs = performance.now();
      multiplayer.setGuardState(true, parryStartMs);
    }
  }
  if (e.code === 'KeyK' && !e.repeat) {
    toggleInkStyle();
  }
  if (e.code === 'KeyN' && !e.repeat) {
    cycleTimeMode();
  }
  if (e.code === 'KeyX' && !e.repeat) {
    cycleHeroVariant();
  }
  if (e.code === 'KeyZ' && !e.repeat && activeMapId === 'test_plane') {
    btnSandboxAggro?.click();
  }
  if (e.code === 'KeyU' && !e.repeat && activeMapId === 'test_plane') {
    btnSandboxAnim?.click();
  }
  if (e.code === 'KeyT' && !e.repeat) {
    toggleTiltShift();
  }
  if (e.code === 'KeyM' && !e.repeat) {
    toggleSound();
  }
  keys.add(e.code);
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
  if (e.code === 'Space') {
    jumpQueuedRelease = true;
  }
  if (e.code === 'KeyF') {
    guardHeld = false;
    multiplayer.setGuardState(false, 0);
  }
});

function selectWeapon(id) {
  const next = WEAPONS[id];
  if (!next) return;
  if (bowState.drawing) {
    cancelBowDraw(true);
  }
  guardHeld = false;
  parryStartMs = 0;
  multiplayer?.setGuardState?.(false, 0);
  currentWeapon = next;
  character.setWeapon(next);
  fpView.setWeapon(next);
  btnWeapon.textContent = `[${next.key}] ${next.name.toUpperCase()}`;
  const hex = `#${next.edgeColor.toString(16).padStart(6, '0')}`;
  btnWeapon.style.color = hex;
  btnWeapon.style.borderColor = hex;
  vfx.spawnSparks(player.x, player.y + 1.0, player.z, { count: 8, color: next.edgeColor, speed: 3.8, up: 2.0, life: 0.24 });
}

btnWeapon.addEventListener('click', () => {
  const idx = (WEAPON_ORDER.indexOf(currentWeapon.id) + 1) % WEAPON_ORDER.length;
  selectWeapon(WEAPON_ORDER[idx]);
});

let dashSlashGrace = 0;
let hitStopTimer = 0;
let afterimageTimer = 0;
let wallSplatToastTimer = 0;
let parryToastTimer = 0;
let arrowDeflectToastTimer = 0;
let parryBowTimer = 0;
let guardHeld = false;
let parryStartMs = 0;

// Hold-LMB Bow Draw / Release / RMB-Cancel State
const bowState = {
  drawing: false,
  charge: 0,
  cancelled: false,
  releaseTimer: 0,
  lastShotCharge: 0,
};

function cancelBowDraw(silent = false) {
  if (!bowState.drawing) return;
  bowState.drawing = false;
  bowState.charge = 0;
  bowState.cancelled = true;
  if (!silent) {
    sound.playBowCancel();
    showToast('Shot cancelled');
  }
}

function releaseBowShot() {
  if (!bowState.drawing) return;
  const charge = bowState.charge;
  const isFull = charge >= 0.85;
  const isCharged = charge >= 0.35;
  const isDashShot = player.dashTimer > 0 || dashSlashGrace > 0;

  bowState.drawing = false;
  bowState.charge = 0;
  bowState.lastShotCharge = charge;
  bowState.releaseTimer = 0.28;

  if (fpMode && player.mode === 'normal') {
    player.yaw = fpYaw + Math.PI;
  }

  sound.playBowRelease(isFull ? 3 : 1);
  multiplayer.sendEvent('bow-release', { charge });

  const aimVec = new THREE.Vector3();
  if (fpMode) {
    camera.getWorldDirection(aimVec);
  } else {
    aimVec.set(Math.sin(player.yaw), 0.04, Math.cos(player.yaw)).normalize();
  }

  const ox = fpMode ? camera.position.x + aimVec.x * 0.55 : player.x + aimVec.x * 0.65;
  const oy = fpMode ? camera.position.y - 0.06 + aimVec.y * 0.55 : player.y + 1.30 + aimVec.y * 0.65;
  const oz = fpMode ? camera.position.z + aimVec.z * 0.55 : player.z + aimVec.z * 0.65;

  const col = isFull || isDashShot ? currentWeapon.dashTrailColor : currentWeapon.edgeColor;
  vfx.spawnSparks(ox, oy, oz, { count: isFull ? 16 : 7, color: col, speed: 4.5, up: 1.5, life: 0.22 });
  vfx.swirlBlossoms(ox, oy, oz, isFull ? 1.85 : 0.95);
  if (isFull || isDashShot) {
    vfx.spawnRing(ox, oy, oz, { color: col, startScale: 0.2, endScale: 1.9, life: 0.24 });
  }

  const spreads = isFull ? [-0.095, 0, 0.095] : [0];
  const speed = isDashShot ? 64 : isFull ? 58 : isCharged ? 50 : 38;
  const dmg = isFull || isDashShot ? 3 : isCharged ? 2 : 1;

  for (const ang of spreads) {
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const dirX = aimVec.x * cosA - aimVec.z * sinA;
    const dirY = aimVec.y + 0.02;
    const dirZ = aimVec.x * sinA + aimVec.z * cosA;
    const arrowData = {
      x: ox,
      y: oy,
      z: oz,
      dirX,
      dirY,
      dirZ,
      speed,
      damage: dmg,
      knockback: currentWeapon.knockback * (isFull ? 1.25 : isCharged ? 1.0 : 0.65),
      color: col,
      accentColor: 0xffe066,
      isNova: isFull || isDashShot,
    };
    arrowSystem.spawnArrow({
      ...arrowData,
      authoritativePvp: multiplayer.isConnected && multiplayer.isHost,
      cosmeticPvp: multiplayer.isConnected && !multiplayer.isHost,
      shooterId: multiplayer.localId,
      rewindMs: 0,
    });
    if (multiplayer.isConnected) {
      multiplayer.fireArrow(arrowData);
    }
  }

  camState.trauma = Math.min(0.26, camState.trauma + (isFull ? 0.14 : 0.06));
}

function handleSwingStart(combo) {
  if (!currentWeapon.isRanged) {
    sound.playSwordSwing(combo);
    vfx.swirlBlossoms(player.x, player.y + 0.9, player.z, combo === 5 ? 2.1 : 1.15);
  }
  multiplayer.sendSwing(combo === 5);
  const dur = (combo === 3 ? 0.34 : combo === 5 ? 0.28 : 0.26) / currentWeapon.swingSpeedMult;
  fpView.triggerSwing(combo, dur);
  if (fpMode && player.mode === 'normal') {
    player.yaw = fpYaw + Math.PI;
  }
  if (combo === 5) {
    const dashFwd = currentWeapon.style === 'thrust' ? 8.8 : 6.5;
    player.vx += Math.sin(player.yaw) * dashFwd;
    player.vz += Math.cos(player.yaw) * dashFwd;
    camState.trauma = Math.min(0.38, camState.trauma + 0.18);
    vfx.spawnRing(player.x, player.y + 0.2, player.z, { color: currentWeapon.dashTrailColor, startScale: 0.45, endScale: 3.2, life: 0.24 });
    vfx.spawnSparks(player.x, player.y + 0.9, player.z, { count: 12, color: currentWeapon.dashTrailColor, speed: 6.5, up: 2.0, life: 0.28 });
  } else if (combo === 4) {
    applyAirSlashStall(player);
  } else if (player.grounded && !currentWeapon.isRanged) {
    const lunge =
      currentWeapon.style === 'thrust'
        ? 4.8
        : combo === 3 && (currentWeapon.style === 'hammer' || currentWeapon.style === 'mace')
          ? 3.8
          : 2.8;
    player.vx += Math.sin(player.yaw) * lunge;
    player.vz += Math.cos(player.yaw) * lunge;
  }
}

function requestSwordSwing() {
  guardHeld = false;
  parryStartMs = 0;
  multiplayer?.setGuardState?.(false, 0);
  const isDashSlash = player.dashTimer > 0 || dashSlashGrace > 0;
  character.triggerSwing(
    player.mode,
    player.grounded,
    player.wallrun?.wallSide,
    handleSwingStart,
    isDashSlash
  );
}

window.addEventListener('contextmenu', (e) => e.preventDefault());
let lastMouseY = 0;

function requestPointerLockSafe() {
  try {
    const res = canvas.requestPointerLock?.();
    if (res && typeof res.catch === 'function') res.catch(() => {});
  } catch {}
}

canvas.addEventListener('mousedown', (e) => {
  if (inHomeScreen || settingsOpen || joinModalOpen || serversOpen || koTimer > 0) return;
  sound.unlock();
  if (freeCam.enabled) {
    if (e.button === 0) {
      freeCam.lmbDown = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      if (document.pointerLockElement !== canvas) requestPointerLockSafe();
    } else if (e.button === 2) {
      rmbDown = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    }
    return;
  }
  if (e.button === 0) {
    if (fpMode && document.pointerLockElement !== canvas) {
      requestPointerLockSafe();
    }
    if (currentWeapon.isRanged) {
      if (player.mode !== 'hang' && player.mode !== 'climb') {
        if (parryBowTimer > 0) {
          // Parry-Loaded Counter: instant full-charge 3-arrow Astral Nova shot!
          parryBowTimer = 0;
          bowState.drawing = true;
          bowState.cancelled = false;
          bowState.charge = 1.0;
          releaseBowShot();
          showToast('PARRY NOVA COUNTER!');
          return;
        }
        bowState.drawing = true;
        bowState.cancelled = false;
        bowState.charge = 0;
        sound.playBowDraw();
      }
    } else {
      requestSwordSwing();
    }
  } else if (e.button === 2) {
    if (bowState.drawing) {
      cancelBowDraw();
      return;
    }
    rmbDown = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  }
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) {
    freeCam.lmbDown = false;
    if (bowState.cancelled) {
      bowState.cancelled = false;
    } else if (bowState.drawing) {
      releaseBowShot();
    }
  }
  if (e.button === 2) {
    rmbDown = false;
  }
});
function clearAllMovementInputs() {
  keys.clear();
  jumpQueuedPress = false;
  jumpQueuedRelease = false;
  crouchQueuedPress = false;
  dashQueuedPress = false;
  rmbDown = false;
  guardHeld = false;
  parryStartMs = 0;
  multiplayer?.setGuardState?.(false, 0);
  if (bowState.drawing) cancelBowDraw(true);
}
window.addEventListener('blur', clearAllMovementInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearAllMovementInputs();
});
window.addEventListener('mousemove', (e) => {
  if (inHomeScreen || settingsOpen || joinModalOpen || serversOpen || koTimer > 0) return;
  const baseSens = settings.sensitivity || 1.0;
  const sens = baseSens * (1 - bowZoomBlend * 0.42);
  const ySign = settings.invertY ? -1 : 1;
  if (freeCam.enabled) {
    if (document.pointerLockElement === canvas) {
      freeCam.yaw -= e.movementX * 0.0024 * baseSens;
      freeCam.pitch = THREE.MathUtils.clamp(freeCam.pitch - e.movementY * 0.0024 * baseSens * ySign, -1.52, 1.52);
    } else if (rmbDown || freeCam.lmbDown) {
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      freeCam.yaw -= dx * 0.0045 * baseSens;
      freeCam.pitch = THREE.MathUtils.clamp(freeCam.pitch - dy * 0.0045 * baseSens * ySign, -1.52, 1.52);
    }
    return;
  }
  if (fpMode) {
    if (document.pointerLockElement === canvas) {
      fpYaw -= e.movementX * 0.0024 * sens;
      fpPitch = THREE.MathUtils.clamp(fpPitch - e.movementY * 0.0024 * sens * ySign, -1.38, 1.38);
    } else if (rmbDown) {
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      fpYaw -= dx * 0.0045 * sens;
      fpPitch = THREE.MathUtils.clamp(fpPitch - dy * 0.0045 * sens * ySign, -1.38, 1.38);
    }
    return;
  }
  if (!rmbDown) return;
  const dx = e.clientX - lastMouseX;
  const dy = e.clientY - lastMouseY;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  camState.yaw -= dx * 0.006 * sens;
  camState.pitch = THREE.MathUtils.clamp(camState.pitch + dy * 0.005 * sens * ySign, -0.22, 1.10);
});
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (freeCam.enabled) {
      freeCam.speed = Math.round(THREE.MathUtils.clamp(freeCam.speed * (e.deltaY < 0 ? 1.15 : 0.87), 4, 140));
      showToast(`Free-Cam Speed: ${freeCam.speed} m/s`);
      return;
    }
    camState.distance = THREE.MathUtils.clamp(camState.distance + e.deltaY * 0.012, 13, 34);
  },
  { passive: false }
);

function toggleFreeCam(force = null) {
  const next = typeof force === 'boolean' ? force : !freeCam.enabled;
  if (next === freeCam.enabled) return;
  freeCam.enabled = next;
  btnFreeCam?.classList.toggle('active', next);
  if (btnFreeCam) btnFreeCam.textContent = next ? 'FreeCam: ON [F9]' : 'FreeCam [F9]';

  if (next) {
    clearAllMovementInputs();
    freeCam.x = camera.position.x;
    freeCam.y = camera.position.y;
    freeCam.z = camera.position.z;
    const euler = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    freeCam.yaw = euler.y;
    freeCam.pitch = THREE.MathUtils.clamp(euler.x, -1.52, 1.52);
    camera.far = 1600;
    camera.updateProjectionMatrix();
    skyDome.scale.setScalar(3.3);
    if (scene.fog) {
      scene.fog.near = 240;
      scene.fog.far = 1280;
    }
    pipeline.setEnabled(false);
    character.root.visible = true;
    fpView.setVisible(false);
    elCrosshair.classList.add('hidden');
    if (!inHomeScreen && !settingsOpen) requestPointerLockSafe();
    showToast('DEV FREE-CAM ON · WASD Fly · Space/E Up · C/Q Down · Shift Fast · G Teleport · F9/0 Exit', 4.5);
  } else {
    freeCam.lmbDown = false;
    player.dashTimer = 0;
    dashSlashGrace = 0;
    camera.far = 420;
    camera.updateProjectionMatrix();
    skyDome.scale.setScalar(1.0);
    if (scene.fog) {
      scene.fog.near = 95;
      scene.fog.far = 340;
    }
    pipeline.setEnabled(!fpMode && tiltEnabled);
    character.root.visible = inHomeScreen ? true : !fpMode && koTimer <= 0;
    fpView.setVisible(fpMode && !inHomeScreen && koTimer <= 0);
    elCrosshair.classList.toggle('hidden', !fpMode || inHomeScreen);
    if (!fpMode && document.pointerLockElement === canvas) {
      document.exitPointerLock?.();
    }
    showToast('DEV FREE-CAM OFF — Back to Ninja Control');
  }
}

function teleportPlayerToFreeCam() {
  player.x = freeCam.x;
  player.y = Math.max(0.15, freeCam.y);
  player.z = freeCam.z;
  player.prevX = player.x;
  player.prevY = player.y;
  player.prevZ = player.z;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  player.mode = 'normal';
  player.grounded = false;
  vfx.spawnRing(player.x, player.y + 0.1, player.z, { color: 0x38e8ff, startScale: 0.4, endScale: 2.8, life: 0.34 });
  spawnDust(player.x, player.y, player.z, 10, 3.0);
  showToast(`Teleported Ninja to (${Math.round(player.x)}, ${Math.round(player.y)}, ${Math.round(player.z)})`);
}

btnFreeCam?.addEventListener('click', () => {
  if (inHomeScreen) enterGame();
  toggleFreeCam();
});

function toggleFirstPerson(forceMode = null) {
  const next = typeof forceMode === 'boolean' ? forceMode : !fpMode;
  if (next === fpMode) return;
  fpMode = next;
  btnView.textContent = fpMode ? 'View: 1ST [V]' : 'View: 3RD [V]';
  elCrosshair.classList.toggle('hidden', !fpMode);
  character.root.visible = !fpMode;
  fpView.setVisible(fpMode);

  if (fpMode) {
    fpYaw = player.yaw + Math.PI;
    fpPitch = -0.05;
    fpRoll = 0;
    pipeline.setEnabled(false);
    if (!inHomeScreen && !settingsOpen) requestPointerLockSafe();
  } else {
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock?.();
    }
    camera.rotation.z = 0;
    pipeline.setEnabled(tiltEnabled);
    camState.focus.set(player.x, player.y + 1.1, player.z);
  }
}

function toggleInkStyle() {
  settings.inkStyle = !settings.inkStyle;
  pipeline.setInkAmount(settings.inkStyle ? 0.85 : 0);
  btnInk.textContent = `Ink: ${settings.inkStyle ? 'ON' : 'OFF'} [K]`;
  btnInk.classList.toggle('active', settings.inkStyle);
  saveSettings();
  syncSettingsUI();
  showToast(settings.inkStyle ? 'Sumi-e Living Ink Style: ON' : 'Classic Arena Color Style: ON');
}

function toggleTiltShift() {
  tiltEnabled = !tiltEnabled;
  settings.tiltShift = tiltEnabled;
  saveSettings();
  if (!fpMode) pipeline.setEnabled(tiltEnabled);
  btnTilt.textContent = `Tilt-Shift: ${tiltEnabled ? 'ON' : 'OFF'}`;
  btnTilt.classList.toggle('active', tiltEnabled);
  syncSettingsUI();
}

// Dynamic Day ↔ Dusk ↔ Night Time-of-Day Cycle (smooth sky dome, sun/moon shadow, fog, water & warm glowing street lamps!)
const TIME_MODES = ['auto', 'day', 'dusk', 'night'];
const TIME_MODE_CLOCKS = { day: 0.42, dusk: 0.745, night: 0.02 };
const TIME_CYCLE_SECONDS = 160;
let todClock = 0.38; // 0.00 midnight -> 0.25 dawn -> 0.50 noon -> 0.75 sunset
let lastTodSnapshot = { clock: 0.38, daylight: 1, duskFactor: 0, nightGlow: 0 };

const _cDayHoriz = new THREE.Color(0x7ea3b8);
const _cDayMid = new THREE.Color(0x528db8);
const _cDayZen = new THREE.Color(0x2c608f);
const _cDuskHoriz = new THREE.Color(0xd87b48);
const _cDuskMid = new THREE.Color(0x6e4e73);
const _cDuskZen = new THREE.Color(0x1f284a);
const _cNightHoriz = new THREE.Color(0x101c33);
const _cNightMid = new THREE.Color(0x0b152a);
const _cNightZen = new THREE.Color(0x050a18);
const _cGreyDay = new THREE.Color(0x3b5e73);
const _cGreyDusk = new THREE.Color(0x593d4a);
const _cGreyNight = new THREE.Color(0x0c1526);

const _cSunDay = new THREE.Color(0xffe9ca);
const _cSunDusk = new THREE.Color(0xff9248);
const _cMoonLight = new THREE.Color(0x8cb4f8);
const _cSunGlowDay = new THREE.Color(0xffe0a6);
const _cSunGlowDusk = new THREE.Color(0xff8432);
const _cHemiSkyDay = new THREE.Color(0xd6ecff);
const _cHemiSkyDusk = new THREE.Color(0xf09f74);
const _cHemiSkyNight = new THREE.Color(0x344c7a);
const _cHemiGndDay = new THREE.Color(0x4f4638);
const _cHemiGndDusk = new THREE.Color(0x3c2b26);
const _cHemiGndNight = new THREE.Color(0x181b26);
const _cRimDay = new THREE.Color(0x9bd2ff);
const _cRimNight = new THREE.Color(0x496ea8);
const _vSunDir = new THREE.Vector3();
const _vMoonDir = new THREE.Vector3();

function getTimeModeLabel(mode) {
  if (mode === 'day') return 'DAY';
  if (mode === 'dusk') return 'DUSK';
  if (mode === 'night') return 'NIGHT';
  return 'AUTO';
}

function updateTimeButtonsUI() {
  const lbl = getTimeModeLabel(settings.timeMode || 'auto');
  if (btnTime) {
    btnTime.textContent = `Time: ${lbl} [N]`;
    btnTime.classList.toggle('active', settings.timeMode !== 'day');
  }
  if (btnSetTime) {
    btnSetTime.textContent = settings.timeMode === 'auto' ? 'AUTO CYCLE' : lbl;
    btnSetTime.classList.toggle('active', settings.timeMode !== 'day');
  }
}

function setTimeOfDay(val, instant = true) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    const norm = val > 1.0 ? (val % 24) / 24 : ((val % 1) + 1) % 1;
    settings.timeMode = norm < 0.19 || norm > 0.81 ? 'night' : (Math.abs(norm - 0.75) < 0.08 || Math.abs(norm - 0.25) < 0.08 ? 'dusk' : 'day');
    todClock = norm;
  } else {
    const mode = TIME_MODES.includes(val) ? val : 'auto';
    settings.timeMode = mode;
    if (instant && mode !== 'auto') {
      todClock = TIME_MODE_CLOCKS[mode];
    }
  }
  saveSettings();
  updateTimeButtonsUI();
  updateTimeOfDay(0);
}

function cycleTimeMode() {
  const cur = settings.timeMode || 'auto';
  const next = TIME_MODES[(TIME_MODES.indexOf(cur) + 1) % TIME_MODES.length];
  setTimeOfDay(next, false);
  const label = next === 'auto' ? 'Auto Day/Night Cycle' : `${getTimeModeLabel(next)} Lighting`;
  showToast(`Time of Day: ${label}`);
}

let _lastRenderedTod = -1;
let _lastRenderedTodMode = '';
function updateTimeOfDay(dt) {
  const mode = settings.timeMode || 'auto';
  if (mode === 'auto') {
    todClock = (todClock + dt / TIME_CYCLE_SECONDS) % 1;
  } else {
    const target = TIME_MODE_CLOCKS[mode] ?? 0.42;
    let diff = target - todClock;
    if (diff > 0.5) diff -= 1;
    if (diff < -0.5) diff += 1;
    if (Math.abs(diff) < 0.002 || dt === 0) {
      todClock = target;
    } else {
      todClock = ((todClock + diff * (1 - Math.exp(-3.5 * dt))) % 1 + 1) % 1;
    }
  }
  if (dt > 0 && _lastRenderedTodMode === mode && Math.abs(todClock - _lastRenderedTod) < 0.00018) {
    return;
  }
  _lastRenderedTodMode = mode;
  _lastRenderedTod = todClock;

  const theta = (todClock - 0.25) * Math.PI * 2;
  const sunElev = Math.sin(theta);
  const sunCos = Math.cos(theta);
  const smoothstep = (e0, e1, x) => {
    const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  const daylight = smoothstep(-0.12, 0.26, sunElev);
  const duskFactor = Math.exp(-Math.pow((sunElev - 0.02) / 0.20, 2.0)) * 0.96;
  const nightGlow = smoothstep(0.16, -0.18, sunElev);

  // Tilted scenic East->North->West solar arc & counter-arc Moon peaking at ~42 deg so Sun, Moon & clouds frame visibly in horizon views!
  _vSunDir.set(sunCos, sunElev * 0.67, -0.74 * Math.abs(sunElev) - 0.26 * (1.0 - Math.abs(sunElev))).normalize();
  _vMoonDir.set(-sunCos, -sunElev * 0.67, -0.74 * Math.abs(sunElev) - 0.26 * (1.0 - Math.abs(sunElev))).normalize();

  skyUniforms.uSunDir.value.copy(_vSunDir);
  skyUniforms.uMoonDir.value.copy(_vMoonDir);
  skyUniforms.uDaylight.value = daylight;
  skyUniforms.uDuskFactor.value = duskFactor;
  skyUniforms.uNightFactor.value = nightGlow;

  skyUniforms.uHorizonColor.value.copy(_cDayHoriz).lerp(_cDuskHoriz, duskFactor).lerp(_cNightHoriz, nightGlow);
  skyUniforms.uMidColor.value.copy(_cDayMid).lerp(_cDuskMid, duskFactor).lerp(_cNightMid, nightGlow);
  skyUniforms.uZenithColor.value.copy(_cDayZen).lerp(_cDuskZen, duskFactor).lerp(_cNightZen, nightGlow);
  skyUniforms.uSunGlowColor.value.copy(_cSunGlowDay).lerp(_cSunGlowDusk, duskFactor);

  const isGreybox = activeMapId === 'greybox';
  if (isGreybox) {
    scene.background.copy(_cGreyDay).lerp(_cGreyDusk, duskFactor).lerp(_cGreyNight, nightGlow);
    scene.fog.color.copy(scene.background);
  } else {
    scene.background.copy(skyUniforms.uHorizonColor.value);
    scene.fog.color.copy(skyUniforms.uHorizonColor.value);
  }

  // Sun casts golden shadows by day/dusk; cool silver Moon takes over cleanly at night
  const useMoonShadow = sunElev < -0.02;
  const activeLightDir = useMoonShadow ? _vMoonDir : _vSunDir;
  const clampedY = Math.max(0.28, Math.abs(activeLightDir.y));
  sunOffset.set(activeLightDir.x * 32, clampedY * 32, activeLightDir.z * 32);

  if (useMoonShadow) {
    sun.color.copy(_cSunDusk).lerp(_cMoonLight, smoothstep(-0.02, -0.22, sunElev));
    sun.intensity = THREE.MathUtils.lerp(0.28, 0.72, nightGlow);
  } else {
    sun.color.copy(_cSunDay).lerp(_cSunDusk, duskFactor);
    sun.intensity = THREE.MathUtils.lerp(1.15, 2.45, daylight);
  }

  hemiLight.color.copy(_cHemiSkyDay).lerp(_cHemiSkyDusk, duskFactor).lerp(_cHemiSkyNight, nightGlow);
  hemiLight.groundColor.copy(_cHemiGndDay).lerp(_cHemiGndDusk, duskFactor).lerp(_cHemiGndNight, nightGlow);
  hemiLight.intensity = THREE.MathUtils.lerp(0.78, 0.34, nightGlow);

  rimLight.color.copy(_cRimDay).lerp(_cRimNight, nightGlow);
  rimLight.intensity = THREE.MathUtils.lerp(0.35, 0.18, nightGlow);

  scene.environmentIntensity = THREE.MathUtils.lerp(0.48, 0.12, nightGlow);
  renderer.toneMappingExposure = THREE.MathUtils.lerp(0.96, 0.80, nightGlow);

  if (!freeCam.enabled) {
    scene.fog.near = THREE.MathUtils.lerp(95, 58, nightGlow);
    scene.fog.far = THREE.MathUtils.lerp(340, 235, nightGlow);
  }

  if (activeMapId === 'samurai' && samuraiMap.setTimeLighting) {
    samuraiMap.setTimeLighting({ nightGlow, duskFactor, sunDir: activeLightDir });
  }
  lastTodSnapshot = { clock: todClock, daylight, duskFactor, nightGlow, mode };
}

btnInk.addEventListener('click', toggleInkStyle);
btnTime?.addEventListener('click', cycleTimeMode);
btnView.addEventListener('click', () => toggleFirstPerson());

// Multiplayer setup (WebRTC P2P across states on Vercel + optional local WS fallback)
const urlParams = new URLSearchParams(window.location.search);
const initialRoom = (urlParams.get('room') || 'ARENA1').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'ARENA1';
const roomDirectory = createRoomDirectory();

const multiplayer = createMultiplayerSystem(scene, vfx, {
  roomDirectory,
  getLocalMap: () => activeMapId,
  onRoomMap: (mapId) => {
    if (mapId && mapId !== activeMapId) {
      setActiveMap(mapId, true);
      syncHomeUI();
    }
  },
  getLocalBeacons: () => collectedCount,
  getLocalWeaponId: () => currentWeapon.id,
  getLocalSnapshot: () => ({
    x: player.x,
    y: player.y,
    z: player.z,
    vx: player.vx,
    vy: player.vy,
    vz: player.vz,
    yaw: player.yaw,
    grounded: player.grounded,
    dashing: player.dashTimer > 0,
    stance: player.stance,
    hidden: false,
    mode: player.mode,
    hang: player.hang,
    climb: player.climb,
    wallrun: player.wallrun,
    weaponId: currentWeapon.id,
    beacons: collectedCount,
  }),
  onStatus: (msg) => showToast(msg),
  onRemoteArrow: (info) => {
    arrowSystem.spawnArrow({
      x: info.x,
      y: info.y,
      z: info.z,
      dirX: info.dirX,
      dirY: info.dirY,
      dirZ: info.dirZ,
      speed: info.speed || 48,
      damage: info.damage || 2,
      knockback: info.knockback || 11,
      color: info.color || 0x45e8ff,
      accentColor: info.accentColor || 0xffe066,
      isNova: !!info.isNova,
      authoritativePvp: !!info.isAuthoritative,
      cosmeticPvp: !info.isAuthoritative,
      shooterId: info.shooterId,
      rewindMs: info.rewindMs || 0,
      ignoreLocalWorld: true,
    });
  },
  onHitConfirmed: (conf) => {
    sound.playSwordHit();
    refreshAirCombat(player, currentWeapon);
    vfx.spawnRing(conf.x, conf.y - 0.5, conf.z, { color: 0x6ef6ff, startScale: 0.35, endScale: conf.isHeavy ? 3.8 : 2.3, life: 0.28 });
    vfx.spawnSparks(conf.x, conf.y, conf.z, { count: conf.isHeavy ? 18 : 11, color: 0x6ef6ff, speed: 7.0, up: 3.0, life: 0.32 });
    camState.trauma = Math.min(0.45, camState.trauma + (conf.isHeavy ? 0.26 : 0.14));
  },
  onParryClash: (clash) => {
    sound.playParryClash(!!clash.perfect);
    hitStopTimer = clash.perfect ? 0.068 : 0.04;
    const col = clash.perfect ? 0xffe066 : 0x52ebff;
    vfx.spawnSparks(clash.x, clash.y, clash.z, { count: clash.perfect ? 24 : 12, color: col, speed: 8.5, up: 3.4, life: 0.34 });
    vfx.spawnInkSplash(clash.x, clash.y, clash.z, clash.perfect ? 16 : 8, 0x0b0e14);
    vfx.swirlBlossoms(clash.x, clash.y, clash.z, clash.perfect ? 2.2 : 1.15);
    vfx.spawnRing(clash.x, clash.y - 0.1, clash.z, { color: col, startScale: 0.3, endScale: clash.perfect ? 3.8 : 2.2, life: 0.28 });
    camState.trauma = Math.min(0.55, camState.trauma + (clash.perfect ? 0.36 : 0.18));
    if (clash.attackerId === multiplayer.localId) {
      player.vx -= Math.sin(player.yaw) * 4.8;
      player.vz -= Math.cos(player.yaw) * 4.8;
      if (clash.arrowDeflect) {
        arrowDeflectToastTimer = 0.9;
        showToast('ARROW DEFLECTED BACK AT YOU!');
      } else if (clash.perfect) {
        parryToastTimer = 0.7;
        showToast(`PARRIED by ${clash.defenderName || 'Ninja'}!`);
      }
    } else if (clash.defenderId === multiplayer.localId) {
      if (clash.perfect) {
        parryBowTimer = 10.0;
      }
      if (clash.arrowDeflect) {
        arrowDeflectToastTimer = 1.0;
        showToast('ARROW DEFLECT! Parry Nova Ready [9]');
      } else {
        parryToastTimer = 0.75;
        showToast(clash.perfect ? 'PERFECT PARRY! Bow Counter Ready [9]' : 'BLOCKED!');
      }
    }
  },
  onRemoteKO: (info) => {
    sound.playSwordHit();
    vfx.spawnShatter(info.x, info.y + 0.9, info.z, 14, 0xff4a2b);
    ragdollSystem.spawn(
      {
        x: info.x,
        y: info.y,
        z: info.z,
        yaw: info.yaw,
        vx: info.vx,
        vy: info.vy,
        vz: info.vz,
      },
      {
        visorColor: info.color || '#ff5a5f',
        showSword: info.showSword !== false,
        duration: 2.15,
      }
    );
  },
  onLocalDamaged: (hit) => {
    if (!hit.blocked) {
      sound.playSwordHit();
      vfx.spawnSparks(player.x, player.y + 1.0, player.z, { count: 14, color: 0xff5a5f, speed: 6.5, up: 3.0, life: 0.3 });
      vfx.spawnRing(player.x, player.y + 0.15, player.z, { color: 0xff5a5f, startScale: 0.35, endScale: 2.8, life: 0.28 });
      camState.trauma = Math.min(0.65, camState.trauma + 0.45);
    }
    player.vx += hit.knockbackX;
    player.vy = Math.max(player.vy, hit.knockbackY);
    player.vz += hit.knockbackZ;
    if (hit.ko) {
      if (bowState.drawing) cancelBowDraw(true);
      guardHeld = false;
      parryStartMs = 0;
      multiplayer.setGuardState(false, 0);
      koTimer = 2.2;
      character.root.visible = false;
      fpView.setVisible(false);
      elCrosshair.classList.add('hidden');
      vfx.spawnShatter(player.x, player.y + 0.9, player.z, 14, 0xff4a2b);
      localRagdollHandle = ragdollSystem.spawn(
        {
          x: player.x,
          y: player.y,
          z: player.z,
          yaw: player.yaw,
          vx: player.vx * 0.85,
          vy: Math.max(4.5, hit.knockbackY + 2.5),
          vz: player.vz * 0.85,
        },
        {
          visorColor: currentWeapon.edgeColor,
          showSword: !currentWeapon.isRanged,
          duration: 2.15,
        }
      );
      elKoTitle.textContent = `ELIMINATED BY ${hit.fromName.toUpperCase()}${hit.stealthStrike ? ' [AMBUSH]' : ''}`;
      elKoTimer.textContent = `Respawning in ${koTimer.toFixed(1)}s...`;
      elKoBanner.classList.remove('hidden');
      showToast(`KO by ${hit.fromName}!`);
    } else {
      showToast(hit.blocked ? `Blocked ${hit.fromName} (-${Math.round(hit.damage)} HP)` : `Hit by ${hit.fromName} (-${Math.round(hit.damage)} HP)`);
    }
  },
  onChange: (st) => {
    btnMulti.textContent = st.active ? `Multi: ON (${st.roster.length}) [P]` : 'Multi: OFF [P]';
    btnMulti.classList.toggle('active', st.active);
    elMultiDot.classList.toggle('online', st.connected);
    elMultiStatus.textContent = !st.active
      ? 'OFFLINE'
      : st.connected
        ? `${st.role === 'host' ? 'HOST' : 'ONLINE'} • ${st.roomCode}`
        : `CONNECTING • ${st.roomCode}`;
    elMultiPing.textContent = st.connected
      ? st.rttMs > 0
        ? `${st.rttMs}ms • ${st.transportLabel}`
        : st.transportLabel
      : 'P2P';

    if (elHomeHostingBar) {
      const showHosting = st.active;
      elHomeHostingBar.classList.toggle('hidden', !showHosting);
      if (showHosting) {
        elHomeHostingText.textContent = `${st.role === 'host' ? 'Hosting' : 'In'} Room ${st.roomCode} (${st.roster.length} online)`;
      }
    }

    syncHpHUD(st.localHp);

    elMultiRoster.innerHTML = '';
    for (const r of st.roster) {
      const row = document.createElement('div');
      row.className = 'roster-row';
      row.innerHTML = `
        <span class="roster-left">
          <span class="roster-dot" style="background:${r.color};box-shadow:0 0 6px ${r.color}"></span>
          <span>${r.name}${r.isSelf ? ' (You)' : ''}</span>
        </span>
        <span class="roster-stats">B:${r.beacons}/${beacons.length || 36} • KO:${r.kills} • ${Math.round(r.hp)}HP</span>
      `;
      elMultiRoster.appendChild(row);
    }
  },
});

syncHpHUD(multiplayer.getPublicState().localHp);

inputName.value = multiplayer.getPublicState().localName;
inputRoom.value = initialRoom;
Object.assign(window, { __gbp: { multiplayer, getPlayer: () => player } });

function toggleMultiplayerPanel() {
  if (!multiplayer.isActive) {
    elMultiPanel.classList.remove('hidden');
    multiplayer.connect(inputRoom.value || initialRoom, inputName.value);
  } else {
    elMultiPanel.classList.toggle('hidden');
  }
}

btnMulti.addEventListener('click', toggleMultiplayerPanel);
btnMultiJoin.addEventListener('click', () => {
  multiplayer.connect(inputRoom.value || initialRoom, inputName.value);
  inputRoom.value = multiplayer.getPublicState().roomCode;
});
btnMultiHost.addEventListener('click', () => {
  const code = generateRoomCode(5);
  inputRoom.value = code;
  multiplayer.connect(code, inputName.value);
});
btnMultiCopy.addEventListener('click', async () => {
  if (!multiplayer.isActive) {
    multiplayer.connect(inputRoom.value || initialRoom, inputName.value);
  }
  const shareUrl = window.location.href;
  try {
    await navigator.clipboard.writeText(shareUrl);
    showToast(`Copied invite link for Room ${multiplayer.getPublicState().roomCode}!`);
  } catch {
    showToast(`Room code: ${multiplayer.getPublicState().roomCode}`);
  }
});
btnMultiLeave.addEventListener('click', () => {
  multiplayer.disconnect();
  elMultiPanel.classList.add('hidden');
});
inputName.addEventListener('change', () => {
  multiplayer.setLocalName(inputName.value);
});

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {}
}

function applyPixelQuality() {
  const dpr = window.devicePixelRatio || 1;
  currentPixelRatio =
    settings.quality === 'fast'
      ? 0.75
      : settings.quality === 'medium'
        ? 1.0
        : Math.min(dpr, 1.3);
  renderer.setPixelRatio(currentPixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  pipeline.setSize(window.innerWidth, window.innerHeight, currentPixelRatio);
}

function syncSettingsUI() {
  elSetSens.value = String(settings.sensitivity);
  elValSens.textContent = `${Number(settings.sensitivity).toFixed(1)}x`;
  elSetFov.value = String(settings.fov);
  elValFov.textContent = `${settings.fov}°`;

  btnSetInvertY.textContent = settings.invertY ? 'ON' : 'OFF';
  btnSetInvertY.classList.toggle('active', settings.invertY);

  btnSetDefaultView.textContent = settings.defaultView === '1st' ? '1ST PERSON' : '3RD PERSON';
  btnSetDefaultView.classList.toggle('active', true);

  btnSetInk.textContent = settings.inkStyle ? 'ON' : 'OFF';
  btnSetInk.classList.toggle('active', !!settings.inkStyle);

  updateTimeButtonsUI();

  btnSetTilt.textContent = settings.tiltShift ? 'ON' : 'OFF';
  btnSetTilt.classList.toggle('active', settings.tiltShift);

  btnSetShadows.textContent = settings.shadows ? 'ON' : 'OFF';
  btnSetShadows.classList.toggle('active', settings.shadows);

  btnSetQuality.textContent =
    settings.quality === 'fast' ? 'FAST' : settings.quality === 'medium' ? 'BALANCED' : 'HIGH';

  btnSetSound.textContent = settings.sound ? 'ON' : 'OFF';
  btnSetSound.classList.toggle('active', settings.sound);

  elSetVol.value = String(settings.volume);
  elValVol.textContent = `${settings.volume}%`;

  btnSetHints.textContent = settings.hints ? 'ON' : 'OFF';
  btnSetHints.classList.toggle('active', settings.hints);
}

function applySettings() {
  pipeline.setInkAmount(settings.inkStyle ? 0.85 : 0);
  btnInk.textContent = `Ink: ${settings.inkStyle ? 'ON' : 'OFF'} [K]`;
  btnInk.classList.toggle('active', !!settings.inkStyle);

  tiltEnabled = !!settings.tiltShift;
  if (!fpMode) pipeline.setEnabled(tiltEnabled);
  btnTilt.textContent = `Tilt-Shift: ${tiltEnabled ? 'ON' : 'OFF'}`;
  btnTilt.classList.toggle('active', tiltEnabled);

  sound.enabled = !!settings.sound;
  sound.setVolume((settings.volume ?? 85) / 100);
  btnSound.textContent = `Sound: ${sound.enabled ? 'ON' : 'OFF'}`;
  btnSound.classList.toggle('active', sound.enabled);

  renderer.shadowMap.enabled = !!settings.shadows;
  sun.castShadow = !!settings.shadows;
  if (settings.shadows) renderer.shadowMap.needsUpdate = true;

  elHudBottom.classList.toggle('hidden', !settings.hints);
  applyPixelQuality();
  syncSettingsUI();
  saveSettings();
}

function syncHomeUI() {
  elHomeBestTime.textContent = bestTime > 0 ? `BEST: ${formatTime(bestTime)}` : 'BEST: --:--.-';
  inputHomeName.value = multiplayer.getPublicState().localName;
  elHomeWeaponPicks?.querySelectorAll('[data-weapon]').forEach((b) => {
    b.classList.toggle('active', b.dataset.weapon === currentWeapon.id);
  });
  elHomeMapPicks?.querySelectorAll('[data-map]').forEach((b) => {
    b.classList.toggle('active', b.dataset.map === activeMapId);
  });
  elHomeViewPicks?.querySelectorAll('[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === settings.defaultView);
  });
  refreshHomeRoomCount();
}

let cachedLiveRooms = [];
let serversPollTimer = null;

async function refreshHomeRoomCount() {
  try {
    const rooms = await roomDirectory.fetchRooms();
    cachedLiveRooms = rooms;
    if (elHomeLiveBadge) {
      elHomeLiveBadge.textContent =
        rooms.length > 0 ? `${rooms.length} live server${rooms.length === 1 ? '' : 's'} now` : 'Cross-state room codes';
    }
    if (btnHomeServers) {
      btnHomeServers.textContent = rooms.length > 0 ? `Server Rooms (${rooms.length})` : 'Server Rooms';
    }
    if (serversOpen) {
      renderServerRooms(rooms);
    }
  } catch {}
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderServerRooms(rooms = cachedLiveRooms) {
  if (!elSrvList) return;
  const query = (inputSrvFilter?.value || '').trim().toLowerCase();
  const filtered = rooms.filter((r) => {
    if (!query) return true;
    return (
      (r.code || '').toLowerCase().includes(query) ||
      (r.roomName || '').toLowerCase().includes(query) ||
      (r.hostName || '').toLowerCase().includes(query) ||
      (r.map || '').toLowerCase().includes(query)
    );
  });

  if (elSrvCountPill) {
    elSrvCountPill.textContent = `${rooms.length} LIVE`;
  }
  elSrvList.innerHTML = '';
  elSrvEmpty?.classList.toggle('hidden', filtered.length > 0);

  const st = multiplayer.getPublicState();
  for (const r of filtered) {
    const isCurrent = st.active && st.roomCode === r.code;
    const isCurrentHost = isCurrent && st.role === 'host';
    const row = document.createElement('div');
    row.className = `srv-row${isCurrent ? ' is-self' : ''}`;
    const mapLabel = r.map === 'greybox' ? 'Greybox Course' : 'Samurai Shrine';
    row.innerHTML = `
      <div class="srv-row-main">
        <div class="srv-row-title">
          <span class="srv-live-dot"></span>
          <span>${escapeHtml(r.roomName || `${r.hostName}'s Arena`)}</span>
          <span class="srv-code-badge">${escapeHtml(r.code)}</span>
        </div>
        <div class="srv-row-meta">
          <span>Host: <strong>${escapeHtml(r.hostName)}</strong></span>
          <span>Map: <strong>${mapLabel}</strong></span>
          <span>${escapeHtml(r.transport || 'WebRTC P2P')}</span>
        </div>
      </div>
      <div class="srv-row-actions">
        <span class="srv-players-pill">${r.players || 1} / ${r.maxPlayers || 6}</span>
        ${
          isCurrentHost
            ? `<button class="btn danger-btn small-btn" data-srv-leave="${escapeHtml(r.code)}">Leave Room</button>`
            : isCurrent
              ? `<button class="btn small-btn" data-srv-enter="${escapeHtml(r.code)}">Resume</button>`
              : `<button class="btn cyan-btn small-btn" data-srv-join="${escapeHtml(r.code)}" data-srv-map="${escapeHtml(r.map || 'samurai')}">Join</button>`
        }
      </div>
    `;
    elSrvList.appendChild(row);
  }
}

async function refreshServerRooms() {
  const rooms = await roomDirectory.fetchRooms();
  cachedLiveRooms = rooms;
  renderServerRooms(rooms);
  if (btnHomeServers) {
    btnHomeServers.textContent = rooms.length > 0 ? `Server Rooms (${rooms.length})` : 'Server Rooms';
  }
}

function openServersModal() {
  serversOpen = true;
  if (document.pointerLockElement === canvas) {
    document.exitPointerLock?.();
  }
  keys.clear();
  if (inputSrvName) {
    inputSrvName.value = inputHomeName.value || inputName.value || multiplayer.getPublicState().localName;
  }
  if (selectSrvMap) {
    selectSrvMap.value = activeMapId;
  }
  elServersModal?.classList.remove('hidden');
  refreshServerRooms();
  if (!serversPollTimer) {
    serversPollTimer = setInterval(refreshServerRooms, 2500);
  }
}

function closeServersModal() {
  serversOpen = false;
  elServersModal?.classList.add('hidden');
  if (serversPollTimer) {
    clearInterval(serversPollTimer);
    serversPollTimer = null;
  }
  if (!inHomeScreen && fpMode) {
    requestPointerLockSafe();
  }
}

function openHomeScreen() {
  if (freeCam.enabled) toggleFreeCam(false);
  inHomeScreen = true;
  koTimer = 0;
  localRagdollHandle = null;
  elKoBanner?.classList.add('hidden');
  character.root.visible = true;
  fpView.setVisible(false);
  if (document.pointerLockElement === canvas) {
    document.exitPointerLock?.();
  }
  keys.clear();
  syncHomeUI();
  elHud.classList.add('hud-hidden');
  elHomeScreen.classList.remove('hidden');
}

const perfStats = { fps: 60, frameMs: 16.6, maxFrameMs: 16.6, drawCalls: 0, triangles: 0, colliders: 0, pixelRatio: 1 };
let perfAccumMs = 0;
let perfFrames = 0;
let perfMaxMs = 0;
let shadowTick = 0;
let shadowMinCooldown = 0;
let lastShadowSnapX = Infinity;
let lastShadowSnapZ = Infinity;

let shadersPrewarmed = false;
let shadersPrewarming = false;
let pendingEnterGame = false;
let pendingEnterDeadline = 0;

async function prewarmShaders() {
  if (shadersPrewarmed || shadersPrewarming) return;
  shadersPrewarming = true;
  const prevCharVis = character.root.visible;
  const prevChunksVis = activeMapId === 'samurai' ? samuraiMap.setAllChunksVisible(true) : null;
  character.root.visible = true;
  fpView.setVisible(true);
  vfx.setPrewarmVisible(true);
  ragdollSystem.setPrewarmVisible(true);
  enemySystem.setPrewarmVisible(true);
  grassSystem.setPrewarmVisible?.(true);
  if (dustPool[0]) dustPool[0].mesh.visible = true;
  try {
    // Initialize every active scene, enemy & grass texture onto the GPU upfront so movement never triggers genMip hitches
    const initMatTextures = (tex) => {
      if (tex && tex.isTexture && !tex.__gpuReady && renderer?.initTexture) {
        try {
          renderer.initTexture(tex);
          tex.__gpuReady = true;
        } catch {}
      }
    };
    scene.traverse((obj) => {
      if (!obj.isMesh || !obj.visible) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        for (const k of Object.keys(m)) initMatTextures(m[k]);
        if (m.uniforms) {
          for (const u of Object.values(m.uniforms)) initMatTextures(u?.value);
        }
      }
    });
    for (const tex of enemySystem.getTextures?.() || []) initMatTextures(tex);
    for (const tex of grassSystem.getTextures?.() || []) initMatTextures(tex);

    if (typeof renderer.compileAsync === 'function') {
      await renderer.compileAsync(scene, camera);
    } else {
      renderer.compile(scene, camera);
    }
    // Warm 360-degree camera & shadow driver passes before gameplay so turning toward War-Camp/East never stalls
    const savedPos = camera.position.clone();
    const savedRot = camera.rotation.clone();
    camera.position.set(0, 14, 16);
    for (const wy of [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5]) {
      camera.rotation.set(-0.35, wy, 0, 'YXZ');
      camera.updateMatrixWorld();
      if (settings.shadows && wy === Math.PI) renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
    }
    // Prewarm EffectComposer passes (Ink + Tilt-Shift) so toggling [K] or Tilt-Shift never stalls mid-game
    pipeline.setEnabled(true);
    pipeline.setInkAmount(0.95);
    pipeline.render();
    pipeline.setEnabled(!fpMode && tiltEnabled);
    pipeline.setInkAmount(settings.inkStyle ? 0.95 : 0.0);
    camera.position.copy(savedPos);
    camera.rotation.copy(savedRot);
    camera.updateMatrixWorld();
    shadersPrewarmed = true;
  } catch (err) {
    console.warn('Shader prewarm warning:', err);
  } finally {
    if (prevChunksVis) samuraiMap.restoreChunksVisible(prevChunksVis);
    character.root.visible = inHomeScreen ? true : !fpMode && koTimer <= 0;
    fpView.setVisible(fpMode && !inHomeScreen && koTimer <= 0);
    vfx.setPrewarmVisible(false);
    ragdollSystem.setPrewarmVisible(false);
    enemySystem.setPrewarmVisible(false);
    grassSystem.setPrewarmVisible?.(false);
    if (dustPool[0]) dustPool[0].mesh.visible = dustPool[0].life > 0;
    shadersPrewarming = false;
    if (pendingEnterGame && inHomeScreen) {
      pendingEnterGame = false;
      btnHomePlay.textContent = 'PLAY SOLO';
      enterGame();
    }
  }
}

function updateHomeStreamUI() {
  if (!elHomeStreamBar) return;
  if (activeMapId !== 'samurai') {
    elHomeStreamBar.classList.add('ready');
    elHomeStreamLabel.textContent = activeMapId === 'test_plane' ? 'TEST PLANE SANDBOX READY' : 'GREYBOX COURSE READY';
    elHomeStreamPct.textContent = '100%';
    elHomeStreamFill.style.width = '100%';
    return;
  }
  const st = samuraiMap.getStreamProgress();
  if (st.corePending > 0) {
    elHomeStreamBar.classList.remove('ready');
    elHomeStreamLabel.textContent = `STREAMING CORE ARENA (${st.mounted}/${st.total})...`;
    elHomeStreamPct.textContent = `${st.pct}%`;
    elHomeStreamFill.style.width = `${st.pct}%`;
  } else if (!shadersPrewarmed) {
    elHomeStreamBar.classList.remove('ready');
    elHomeStreamLabel.textContent = 'PRE-COMPILING GPU SHADERS...';
    elHomeStreamPct.textContent = `${Math.max(85, st.pct)}%`;
    elHomeStreamFill.style.width = `${Math.max(85, st.pct)}%`;
  } else if (st.pending > 0) {
    elHomeStreamBar.classList.add('ready');
    elHomeStreamLabel.textContent = `READY · CHUNKS ${st.loadedChunks}/${st.totalChunks} (${st.pct}%)`;
    elHomeStreamPct.textContent = `${st.pct}%`;
    elHomeStreamFill.style.width = `${st.pct}%`;
  } else {
    elHomeStreamBar.classList.add('ready');
    elHomeStreamLabel.textContent = `VALLEY READY · ${perfStats.fps || 60} FPS · ${st.loadedChunks}/${st.totalChunks} CHUNKS`;
    elHomeStreamPct.textContent = '100%';
    elHomeStreamFill.style.width = '100%';
  }
}

function requestEnterSolo() {
  if (activeMapId === 'samurai' && !shadersPrewarmed) {
    const st = samuraiMap.getStreamProgress();
    if (st.corePending > 0 || !enemySystem.isReady?.() || !grassSystem.isReady?.() || shadersPrewarming) {
      pendingEnterGame = true;
      pendingEnterDeadline = performance.now() + 3000;
      btnHomePlay.textContent = 'LOADING VALLEY...';
      if (st.corePending === 0 && enemySystem.isReady?.() && grassSystem.isReady?.() && !shadersPrewarming) prewarmShaders();
      return;
    }
  }
  enterGame();
}

function enterGame() {
  pendingEnterGame = false;
  btnHomePlay.textContent = 'PLAY SOLO';
  inHomeScreen = false;
  elHomeScreen.classList.add('hidden');
  elHud.classList.remove('hud-hidden');
  if (settings.shadows) renderer.shadowMap.needsUpdate = true;
  toggleFirstPerson(settings.defaultView === '1st');
  if (!shadersPrewarmed && !shadersPrewarming && enemySystem.isReady?.() && grassSystem.isReady?.()) {
    prewarmShaders();
  }
  if (!multiplayer.isActive) {
    showToast(
      activeMapId === 'samurai'
        ? 'Samurai Shrine Arena loaded — explore & duel!'
        : activeMapId === 'test_plane'
          ? 'Test Plane loaded — Press [X] to shift characters, [Z] to toggle Bot AI!'
          : 'Run & jump onto the orange blocks — tag all 6 beacons!'
    );
  }
}

function openSettings() {
  settingsOpen = true;
  if (document.pointerLockElement === canvas) {
    document.exitPointerLock?.();
  }
  keys.clear();
  syncSettingsUI();
  elSettingsModal.classList.remove('hidden');
}

function closeSettings() {
  settingsOpen = false;
  elSettingsModal.classList.add('hidden');
  if (!inHomeScreen && fpMode) {
    requestPointerLockSafe();
  }
}

// Home Screen bindings
btnHomePlay.addEventListener('click', requestEnterSolo);
btnHomeSettings.addEventListener('click', openSettings);
btnHome.addEventListener('click', openHomeScreen);
btnSettings.addEventListener('click', openSettings);
btnSettingsClose.addEventListener('click', closeSettings);
btnSettingsApply.addEventListener('click', () => {
  applySettings();
  closeSettings();
  showToast('Settings saved');
});
btnSettingsDefaults.addEventListener('click', () => {
  settings = { ...DEFAULT_SETTINGS };
  applySettings();
  showToast('Settings reset to defaults');
});

elHomeWeaponPicks?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-weapon]');
  if (!btn) return;
  selectWeapon(btn.dataset.weapon);
  syncHomeUI();
});
elHomeMapPicks?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-map]');
  if (!btn) return;
  setActiveMap(btn.dataset.map);
  syncHomeUI();
});
elHomeViewPicks?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-view]');
  if (!btn) return;
  settings.defaultView = btn.dataset.view === '1st' ? '1st' : '3rd';
  applySettings();
  syncHomeUI();
});

function extractRoomCode(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    if (s.includes('room=')) {
      const u = new URL(s.startsWith('http') ? s : `https://x/${s.replace(/^\?/, '?')}`);
      const q = u.searchParams.get('room');
      if (q) return q.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    }
  } catch {}
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

function openJoinModal() {
  joinModalOpen = true;
  elJoinError?.classList.add('hidden');
  inputJoinName.value = inputHomeName.value || multiplayer.getPublicState().localName;
  inputJoinCode.value = urlParams.has('room') ? initialRoom : '';
  elJoinModal.classList.remove('hidden');
  setTimeout(() => inputJoinCode?.focus(), 30);
}

function closeJoinModal() {
  joinModalOpen = false;
  elJoinError?.classList.add('hidden');
  elJoinModal.classList.add('hidden');
}

function submitJoinModal() {
  const code = extractRoomCode(inputJoinCode.value);
  if (!code) {
    elJoinError.textContent = 'Please enter a room code or paste your friend\'s invite link.';
    elJoinError.classList.remove('hidden');
    inputJoinCode.focus();
    return;
  }
  const name = (inputJoinName.value || inputHomeName.value || inputName.value || '').trim();
  if (name) {
    inputHomeName.value = name;
    inputName.value = name;
  }
  inputRoom.value = code;
  closeJoinModal();
  enterGame();
  elMultiPanel.classList.remove('hidden');
  multiplayer.connect(code, inputName.value, 'guest');
}

btnHomeHost.addEventListener('click', () => {
  const code = generateRoomCode(5);
  const name = (inputHomeName.value || multiplayer.getPublicState().localName || 'Ninja').trim();
  inputHomeName.value = name;
  inputName.value = name;
  inputRoom.value = code;
  enterGame();
  elMultiPanel.classList.remove('hidden');
  multiplayer.connect(code, name, 'auto', {
    roomName: `${name}'s Arena`,
    isPublic: true,
    maxPlayers: 6,
  });
});

btnHomeServers?.addEventListener('click', openServersModal);
btnMultiServers?.addEventListener('click', openServersModal);
btnHomeLeave?.addEventListener('click', () => {
  multiplayer.disconnect();
  elMultiPanel.classList.add('hidden');
  syncHomeUI();
  showToast('Room closed and removed from server list');
});
btnJoinBrowse?.addEventListener('click', () => {
  closeJoinModal();
  openServersModal();
});
btnSrvRefresh?.addEventListener('click', refreshServerRooms);
btnSrvClose?.addEventListener('click', closeServersModal);
btnSrvCode?.addEventListener('click', () => {
  closeServersModal();
  openJoinModal();
});
inputSrvFilter?.addEventListener('input', () => renderServerRooms(cachedLiveRooms));
elServersModal?.addEventListener('click', (e) => {
  if (e.target === elServersModal) closeServersModal();
});

btnSrvCreate?.addEventListener('click', () => {
  const code = generateRoomCode(5);
  const name = (inputSrvName.value || inputHomeName.value || multiplayer.getPublicState().localName || 'Ninja').trim();
  const title = (inputSrvRoomTitle?.value || `${name}'s Arena`).trim();
  const chosenMap = selectSrvMap?.value === 'greybox' ? 'greybox' : selectSrvMap?.value === 'test_plane' ? 'test_plane' : 'samurai';
  if (chosenMap !== activeMapId) {
    setActiveMap(chosenMap, true);
  }
  inputHomeName.value = name;
  inputName.value = name;
  inputRoom.value = code;
  closeServersModal();
  enterGame();
  elMultiPanel.classList.remove('hidden');
  multiplayer.connect(code, name, 'auto', {
    roomName: title,
    isPublic: true,
    maxPlayers: 6,
  });
});

elSrvList?.addEventListener('click', (e) => {
  const joinBtn = e.target.closest('[data-srv-join]');
  if (joinBtn) {
    const code = joinBtn.dataset.srvJoin;
    const targetMap = joinBtn.dataset.srvMap;
    const name = (inputSrvName?.value || inputHomeName.value || multiplayer.getPublicState().localName || 'Ninja').trim();
    if (targetMap && targetMap !== activeMapId) {
      setActiveMap(targetMap, true);
    }
    inputHomeName.value = name;
    inputName.value = name;
    inputRoom.value = code;
    closeServersModal();
    enterGame();
    elMultiPanel.classList.remove('hidden');
    multiplayer.connect(code, name, 'guest');
    return;
  }
  const enterBtn = e.target.closest('[data-srv-enter]');
  if (enterBtn) {
    closeServersModal();
    enterGame();
    return;
  }
  const leaveBtn = e.target.closest('[data-srv-leave]');
  if (leaveBtn) {
    multiplayer.disconnect();
    elMultiPanel.classList.add('hidden');
    refreshServerRooms();
    showToast('Room closed and removed from Server Rooms');
  }
});

roomDirectory.setUpdateListener(() => {
  if (serversOpen) refreshServerRooms();
});

window.addEventListener('pagehide', () => multiplayer.unregisterRoomNow(true));
window.addEventListener('beforeunload', () => multiplayer.unregisterRoomNow(true));
window.addEventListener('unload', () => multiplayer.unregisterRoomNow(true));

btnHomeJoin.addEventListener('click', openJoinModal);
btnJoinClose.addEventListener('click', closeJoinModal);
btnJoinCancel.addEventListener('click', closeJoinModal);
btnJoinConfirm.addEventListener('click', submitJoinModal);
inputJoinCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitJoinModal();
});
inputJoinName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitJoinModal();
});
elJoinModal.addEventListener('click', (e) => {
  if (e.target === elJoinModal) closeJoinModal();
});

// Settings Controls live handlers
elSetSens.addEventListener('input', () => {
  settings.sensitivity = Number(elSetSens.value);
  applySettings();
});
elSetFov.addEventListener('input', () => {
  settings.fov = Number(elSetFov.value);
  applySettings();
});
btnSetInvertY.addEventListener('click', () => {
  settings.invertY = !settings.invertY;
  applySettings();
});
btnSetDefaultView.addEventListener('click', () => {
  settings.defaultView = settings.defaultView === '3rd' ? '1st' : '3rd';
  applySettings();
  if (!inHomeScreen) toggleFirstPerson(settings.defaultView === '1st');
});
btnSetInk.addEventListener('click', () => {
  settings.inkStyle = !settings.inkStyle;
  applySettings();
});
btnSetTime?.addEventListener('click', () => {
  cycleTimeMode();
});
btnSetTilt.addEventListener('click', () => {
  settings.tiltShift = !settings.tiltShift;
  applySettings();
});
btnSetShadows.addEventListener('click', () => {
  settings.shadows = !settings.shadows;
  applySettings();
});
btnSetQuality.addEventListener('click', () => {
  const order = ['high', 'medium', 'fast'];
  settings.quality = order[(order.indexOf(settings.quality) + 1) % order.length];
  applySettings();
});
btnSetSound.addEventListener('click', () => {
  settings.sound = !settings.sound;
  applySettings();
});
elSetVol.addEventListener('input', () => {
  settings.volume = Number(elSetVol.value);
  applySettings();
});
btnSetHints.addEventListener('click', () => {
  settings.hints = !settings.hints;
  applySettings();
});

setActiveMap(settings.map || 'samurai', true);
applySettings();

if (urlParams.has('room')) {
  enterGame();
  elMultiPanel.classList.remove('hidden');
  multiplayer.connect(initialRoom, inputName.value);
} else {
  openHomeScreen();
}

function toggleSound() {
  sound.enabled = !sound.enabled;
  settings.sound = sound.enabled;
  saveSettings();
  btnSound.textContent = `Sound: ${sound.enabled ? 'ON' : 'OFF'}`;
  btnSound.classList.toggle('active', sound.enabled);
  syncSettingsUI();
}

btnTilt.addEventListener('click', toggleTiltShift);
btnSound.addEventListener('click', toggleSound);
btnReset.addEventListener('click', () => resetCourse(false));
btnPlayAgain.addEventListener('click', () => resetCourse(false));

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  applyPixelQuality();
});

// Physics events bridge
const physicsEvents = {
  onJump() {
    character.triggerJumpStretch();
    sound.playJump();
    spawnDust(player.x, player.y, player.z, 6, 2.0);
    multiplayer.sendEvent('jump');
  },
  onLand(impactSpeed) {
    const strength = THREE.MathUtils.clamp(impactSpeed / 16, 0.3, 1.4);
    character.triggerLandSquash(strength);
    sound.playLand(impactSpeed);
    multiplayer.sendEvent('land', { strength });
    spawnDust(player.x, player.y, player.z, Math.round(5 + strength * 5), 2.8);
    if (impactSpeed > 7) {
      vfx.swirlBlossoms(player.x, player.y + 0.6, player.z, 1.0 + strength * 0.55);
    }
    if (impactSpeed > 14) {
      camState.trauma = Math.min(0.45, camState.trauma + 0.22);
    }
  },
  onDash() {
    character.triggerJumpStretch();
    sound.playDash();
    multiplayer.sendEvent('dash');
    spawnDust(player.x, player.y + 0.6, player.z, 9, 3.2);
    vfx.spawnSparks(player.x, player.y + 0.8, player.z, { count: 10, color: 0x52ebff, speed: 5.5, up: 1.8, life: 0.26 });
    vfx.spawnInkSplash(player.x, player.y + 0.8, player.z, 8, 0x0b0e14);
    vfx.swirlBlossoms(player.x, player.y + 0.8, player.z, 1.75);
    vfx.spawnAfterimage(player.x, player.y, player.z, player.yaw, 0x52ebff);
    afterimageTimer = 0.032;
    camState.trauma = Math.min(0.28, camState.trauma + 0.14);
  },
  onLedgeGrab(oneHand) {
    sound.playLedgeGrab(oneHand);
    spawnDust(player.x, player.y + 1.6, player.z, 5, 1.5);
    vfx.spawnSparks(player.x, player.y + 1.65, player.z, { count: 7, color: 0xffa642, speed: 3.4, up: 1.8, life: 0.22 });
    camState.trauma = Math.min(0.28, camState.trauma + 0.14);
  },
  onLedgeJump() {
    character.triggerJumpStretch();
    sound.playLedgeJump();
    spawnDust(player.x, player.y + 0.8, player.z, 7, 2.4);
  },
  onClimbStart() {
    sound.playMantle();
    spawnDust(player.x, player.y + 1.7, player.z, 4, 1.4);
  },
  onWallRunStart() {
    sound.playFootstep(true);
    vfx.spawnSparks(player.x, player.y + 0.9, player.z, { count: 6, color: currentWeapon.trailColor, speed: 3.2, up: 1.5, life: 0.22 });
  },
  onCornerWrap(x, y, z) {
    sound.playDash();
    vfx.spawnRing(x, y, z, { color: currentWeapon.dashTrailColor, startScale: 0.4, endScale: 2.6, life: 0.24 });
    vfx.spawnAfterimage(player.x, player.y, player.z, player.yaw, currentWeapon.dashTrailColor);
    vfx.spawnSparks(x, y, z, { count: 12, color: currentWeapon.dashTrailColor, speed: 5.5, up: 2.2, life: 0.28 });
  },
  onWaterSplash(wx, wy, wz, strength = 0.7) {
    vfx.spawnRing(wx, wy + 0.03, wz, { color: 0x9ceaff, startScale: 0.35, endScale: 2.1 + strength * 1.6, life: 0.48 });
    vfx.spawnSparks(wx, wy + 0.08, wz, {
      count: Math.round(6 + strength * 10),
      color: 0xe6f8ff,
      speed: 2.8 + strength * 2.8,
      up: 2.9 + strength * 2.6,
      life: 0.38,
      scale: 0.8,
    });
    if (strength > 0.6) {
      sound.playLand(strength * 9);
    } else {
      sound.playFootstep(false);
    }
  },
  onWallKick() {
    character.triggerJumpStretch();
    sound.playLedgeJump();
    spawnDust(player.x, player.y + 0.5, player.z, 7, 2.4);
    vfx.spawnRing(player.x, player.y + 0.6, player.z, { color: 0xdff4ff, startScale: 0.35, endScale: 2.2, life: 0.22 });
  },
  onWallStep() {
    character.triggerJumpStretch();
    sound.playJump();
    spawnDust(player.x, player.y + 0.3, player.z, 5, 1.8);
  },
};

function readMoveInput() {
  let rawX = 0;
  let rawZ = 0;
  if (keys.has('KeyW')) rawZ -= 1;
  if (keys.has('KeyS')) rawZ += 1;
  if (keys.has('KeyA')) rawX -= 1;
  if (keys.has('KeyD')) rawX += 1;

  // Rotate input vector by active camera yaw (fpYaw in 1st person, camState.yaw in 3rd)
  let moveX = 0;
  let moveZ = 0;
  const len = Math.hypot(rawX, rawZ);
  if (len > 0) {
    const activeYaw = fpMode ? fpYaw : camState.yaw;
    const nx = rawX / len;
    const nz = rawZ / len;
    const cos = Math.cos(activeYaw);
    const sin = Math.sin(activeYaw);
    moveX = nx * cos + nz * sin;
    moveZ = -nx * sin + nz * cos;
  }

  const jumpPressed = jumpQueuedPress;
  const jumpReleased = jumpQueuedRelease;
  const crouchPressed = crouchQueuedPress;
  const dashPressed = dashQueuedPress;
  jumpQueuedPress = false;
  jumpQueuedRelease = false;
  crouchQueuedPress = false;
  dashQueuedPress = false;

  return {
    moveX,
    moveZ,
    jumpPressed,
    jumpReleased,
    crouchPressed,
    dropPressed: crouchPressed,
    dashPressed,
    jumpHeld: keys.has('Space'),
    sprint: keys.has('ShiftLeft'),
  };
}

// Main fixed-step + interpolated render loop using THREE.Timer
const timer = new THREE.Timer();
timer.connect(document);
let accumulator = 0;
const frameProf = { rafMs: 0, physMs: 0, enemyMs: 0, mapMs: 0, renderMs: 0, lastEnd: performance.now(), gapMs: 0 };

renderer.setAnimationLoop(() => {
  const _tRaf0 = performance.now();
  frameProf.gapMs = _tRaf0 - frameProf.lastEnd;
  let _tPhys = 0, _tEnemy = 0, _tMap = 0, _tRen = 0;
  timer.update();
  const realDt = Math.min(Math.max(timer.getDelta(), 0), 0.05);
  if (hitStopTimer > 0) {
    hitStopTimer = Math.max(0, hitStopTimer - realDt);
  }
  const dt = hitStopTimer > 0 ? realDt * 0.06 : realDt;

  // Fixed 60 Hz physics step (paused while Home Screen, Settings modal, KO ragdoll, or Dev Free-Cam is active)
  if (!inHomeScreen && !settingsOpen && koTimer <= 0 && !freeCam.enabled) {
    const _tp0 = performance.now();
    accumulator += dt;
    while (accumulator >= FIXED_DT) {
      const inp = readMoveInput();
      if (!runStarted && (Math.hypot(inp.moveX, inp.moveZ) > 0.1 || inp.jumpPressed || inp.dashPressed)) {
        runStarted = true;
      }
      if (boatToggleQueued) {
        boatToggleQueued = false;
        if (activeBoat) {
          disembarkBoat();
        } else {
          const nearB = findNearestBoat(player.x, player.z, 3.0);
          if (nearB) boardBoat(nearB);
        }
      }
      if (activeBoat && (inp.jumpPressed || koTimer > 0)) {
        disembarkBoat();
      }
      if (activeBoat) {
        const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
        const turn = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
        const boost = keys.has('ShiftLeft') ? 1.48 : 1.0;
        const turnSign = fwd < 0 ? -1 : 1;
        activeBoat.body.yaw += turn * 2.0 * FIXED_DT * turnSign;
        const bYaw = activeBoat.body.yaw;
        const dirX = Math.sin(bYaw);
        const dirZ = Math.cos(bYaw);
        const thrust = fwd * 26.5 * boost;
        activeBoat.vx += dirX * thrust * FIXED_DT;
        activeBoat.vz += dirZ * thrust * FIXED_DT;
        const drag = Math.pow(0.968, FIXED_DT * 60);
        activeBoat.vx *= drag;
        activeBoat.vz *= drag;
        const maxSpd = 14.0 * boost;
        const spd = Math.hypot(activeBoat.vx, activeBoat.vz);
        if (spd > maxSpd) {
          activeBoat.vx = (activeBoat.vx / spd) * maxSpd;
          activeBoat.vz = (activeBoat.vz / spd) * maxSpd;
        }
        const nextX = activeBoat.body.x + activeBoat.vx * FIXED_DT;
        const nextZ = activeBoat.body.z + activeBoat.vz * FIXED_DT;
        if (isWaterForBoat(nextX, activeBoat.body.z)) {
          activeBoat.body.x = nextX;
        } else {
          activeBoat.vx *= -0.25;
        }
        if (isWaterForBoat(activeBoat.body.x, nextZ)) {
          activeBoat.body.z = nextZ;
        } else {
          activeBoat.vz *= -0.25;
        }
        activeBoat.rowPhase += (Math.abs(fwd) * 6.5 + Math.abs(turn) * 3.0) * boost * FIXED_DT;
        const swingAng = (Math.abs(fwd) > 0 || Math.abs(turn) > 0) ? Math.sin(activeBoat.rowPhase) * 0.42 : 0;
        if (activeBoat.oarL) activeBoat.oarL.rotation.y = swingAng;
        if (activeBoat.oarR) activeBoat.oarR.rotation.y = -swingAng;

        player.prevX = player.x;
        player.prevY = player.y;
        player.prevZ = player.z;
        player.x = activeBoat.body.x - Math.sin(bYaw) * Math.abs(activeBoat.seatLocalZ);
        player.y = activeBoat.body.y + activeBoat.seatLocalY;
        player.z = activeBoat.body.z - Math.cos(bYaw) * Math.abs(activeBoat.seatLocalZ);
        player.vx = activeBoat.vx;
        player.vz = activeBoat.vz;
        player.vy = 0;
        player.yaw = bYaw;
        player.grounded = true;
        player.inWater = false;
        player.swimming = false;
        player.mode = 'normal';
        physicsEvents.onWaterSplash && spd > 2.8 && Math.random() < 0.08 && physicsEvents.onWaterSplash(activeBoat.body.x, 0.04, activeBoat.body.z, 0.42);
      } else {
        stepPlayer(
          player,
          inp,
          colliders,
          physicsEvents,
          currentWeapon,
          activeMapId === 'samurai' ? samuraiMap.waterZones : activeMapId === 'test_plane' ? testPlaneMap.waterZones : [],
          activeMapId === 'samurai' ? samuraiMap.getWaterTime() : 0
        );
      }

      // Respawn if fallen off the floating greybox slab
      if (player.y < -14) {
        respawnAtCheckpoint();
      }

      // Check beacon pickups
      for (const b of beacons) {
        if (b.collected) continue;
        const dx = player.x - b.x;
        const dz = player.z - b.z;
        const dy = player.y - b.y;
        if (dx * dx + dz * dz < 2.15 * 2.15 && dy > -1.0 && dy < 3.2) {
          b.collected = true;
          collectedCount++;
          currentCheckpoint = { x: b.x, y: b.y, z: b.z, yaw: player.yaw };
          b.tipMat.emissive.setHex(0x2cf5a8);
          b.tipMat.emissiveIntensity = 1.4;
          b.ringMat.color.setHex(0x36f5b2);
          elBeaconCount.textContent = `${collectedCount} / ${beacons.length}`;
          sound.playBeacon(collectedCount);
          multiplayer.sendEvent('beacon', { count: collectedCount });
          spawnDust(b.x, b.y + 0.3, b.z, 12, 3.6);
          vfx.spawnRing(b.x, b.y + 0.05, b.z, { color: 0x36f5b2, startScale: 0.5, endScale: 4.2, life: 0.4 });
          vfx.spawnSparks(b.x, b.y + 1.2, b.z, { count: 16, color: 0x36f5b2, speed: 6.0, up: 3.8, life: 0.45 });
          showToast(`Beacon ${collectedCount}/${beacons.length} — ${b.label}`);

          if (collectedCount === beacons.length && !runFinished) {
            runFinished = true;
            sound.playVictory();
            if (bestTime === 0 || elapsedTime < bestTime) {
              bestTime = elapsedTime;
              localStorage.setItem('greybox_parkour_best', String(bestTime));
            }
            elVictoryTime.textContent = formatTime(elapsedTime);
            elVictoryBest.textContent = `Best: ${formatTime(bestTime)}`;
            elVictory.classList.remove('hidden');
          }
        }
      }

      accumulator -= FIXED_DT;
    }

    // Course timer
    if (runStarted && !runFinished && koTimer <= 0) {
      elapsedTime += dt;
      elTimer.textContent = formatTime(elapsedTime);
    }
  } else {
    accumulator = 0;
  }

  // Interpolate render position between previous & current physics tick
  const alpha = accumulator / FIXED_DT;
  const rx = player.prevX + (player.x - player.prevX) * alpha;
  const ry = player.prevY + (player.y - player.prevY) * alpha;
  const rz = player.prevZ + (player.z - player.prevZ) * alpha;

  character.root.position.set(rx, ry, rz);
  const horizSpeed = Math.hypot(player.vx, player.vz);
  const isDashing = player.dashTimer > 0;
  const isDashSlashing = character.isSwinging && character.comboStep === 5;
  const isWallRunning = player.mode === 'wallrun';

  const grassCover = grassSystem.getCoverAt(player.x, player.y, player.z);
  const isHidden =
    player.mode === 'normal' &&
    player.grounded &&
    !isDashing &&
    !character.isSwinging &&
    ((grassCover === 'tall' && (player.stance === 'crouch' || player.stance === 'prone')) ||
      (grassCover === 'low' && player.stance === 'prone'));

  if (isDashing) {
    dashSlashGrace = 0.14;
    if (Math.random() < 0.65) spawnDust(rx, ry + 0.6, rz, 2, 1.4);
  } else if (dashSlashGrace > 0) {
    dashSlashGrace = Math.max(0, dashSlashGrace - dt);
  }

  if (isWallRunning && Math.random() < 0.45) {
    vfx.spawnSparks(rx, ry + 0.35, rz, {
      count: currentWeapon.id === 'odachi' ? 2 : 1,
      color: currentWeapon.trailColor,
      speed: 2.6,
      up: 1.4,
      life: 0.2,
      scale: currentWeapon.id === 'odachi' ? 1.1 : 0.75,
    });
  }

  if (isDashing || isDashSlashing) {
    afterimageTimer -= dt;
    if (afterimageTimer <= 0) {
      afterimageTimer = 0.032;
      vfx.spawnAfterimage(rx, ry, rz, player.yaw, currentWeapon.dashTrailColor);
      vfx.spawnSparks(rx, ry + 0.85, rz, { count: 2, color: currentWeapon.dashTrailColor, speed: 2.5, up: 1.0, life: 0.22, scale: 0.85 });
    }
  }

  // Advance Mythical Bow draw & release timers
  if (bowState.drawing) {
    if (player.mode === 'hang' || player.mode === 'climb' || inHomeScreen || settingsOpen) {
      cancelBowDraw(true);
    } else {
      bowState.charge = Math.min(1, bowState.charge + realDt / 0.48);
      if (fpMode && player.mode === 'normal') {
        player.yaw = fpYaw + Math.PI;
      }
    }
  }
  if (bowState.releaseTimer > 0) {
    bowState.releaseTimer = Math.max(0, bowState.releaseTimer - realDt);
  }
  if (parryToastTimer > 0) {
    parryToastTimer = Math.max(0, parryToastTimer - realDt);
  }
  if (arrowDeflectToastTimer > 0) {
    arrowDeflectToastTimer = Math.max(0, arrowDeflectToastTimer - realDt);
  }
  if (parryBowTimer > 0) {
    parryBowTimer = Math.max(0, parryBowTimer - realDt);
  }

  const isGuarding =
    guardHeld &&
    !currentWeapon.isRanged &&
    !character.isSwinging &&
    player.mode !== 'hang' &&
    player.mode !== 'climb' &&
    koTimer <= 0;
  const isParryActive = isGuarding && performance.now() - parryStartMs <= 260;

  character.update(
    dt,
    {
      horizSpeed,
      velY: player.vy,
      grounded: player.grounded,
      dashing: isDashing,
      stance: player.stance,
      hidden: isHidden,
      mode: player.mode,
      hang: player.hang,
      climb: player.climb,
      wallrun: player.wallrun,
      yaw: player.yaw,
      maxRunSpeed: PHYSICS_CONFIG.walkSpeed,
      bowDraw: bowState,
      swimming: !!player.swimming,
      inWater: !!player.inWater,
      inBoat: !!activeBoat,
      boatRowSpeed: activeBoat ? Math.hypot(activeBoat.vx, activeBoat.vz) : 0,
      guarding: isGuarding,
      parryActive: isParryActive,
    },
    {
      onFootstep(sprint) {
        sound.playFootstep(sprint);
        if (sprint) spawnDust(rx, ry, rz, 2, 1.1);
      },
      onSwingStart: handleSwingStart,
      onSwingHitFrame(combo) {
        if (currentWeapon.isRanged) {
          // Mythical Astral Bow arrow volley firing at exact release frame!
          sound.playBowRelease(combo);
          const aimVec = _tmpVecA;
          if (fpMode) {
            camera.getWorldDirection(aimVec);
          } else {
            aimVec.set(Math.sin(player.yaw), 0.04, Math.cos(player.yaw)).normalize();
          }

          const ox = fpMode ? camera.position.x + aimVec.x * 0.55 : player.x + aimVec.x * 0.65;
          const oy = fpMode ? camera.position.y - 0.08 + aimVec.y * 0.55 : player.y + 1.28 + aimVec.y * 0.65;
          const oz = fpMode ? camera.position.z + aimVec.z * 0.55 : player.z + aimVec.z * 0.65;

          const col = combo === 3 || combo === 5 ? currentWeapon.dashTrailColor : currentWeapon.edgeColor;
          vfx.spawnSparks(ox, oy, oz, { count: combo === 3 ? 14 : 7, color: col, speed: 4.5, up: 1.5, life: 0.22 });
          if (combo === 3 || combo === 5) {
            vfx.spawnRing(ox, oy, oz, { color: col, startScale: 0.2, endScale: 1.8, life: 0.22 });
          }

          const spreads = combo === 3 ? [-0.11, 0, 0.11] : combo === 2 ? [-0.045, 0.045] : [0];
          const arrowSpeed = combo === 5 ? 60 : combo === 3 ? 48 : 44;
          for (const ang of spreads) {
            const cosA = Math.cos(ang);
            const sinA = Math.sin(ang);
            arrowSystem.spawnArrow({
              x: ox,
              y: oy,
              z: oz,
              dirX: aimVec.x * cosA - aimVec.z * sinA,
              dirY: aimVec.y + 0.025,
              dirZ: aimVec.x * sinA + aimVec.z * cosA,
              speed: arrowSpeed,
              damage: combo === 3 || combo === 5 ? 3 : currentWeapon.damage,
              knockback: currentWeapon.knockback,
              color: col,
              accentColor: 0xffe066,
              isNova: combo === 3 || combo === 5,
            });
          }
          camState.trauma = Math.min(0.24, camState.trauma + (combo === 3 ? 0.14 : 0.06));
          return;
        }

        character.getBladeTipWorldPos(bladeTipPos);
        const sparkColor = combo === 5 ? currentWeapon.dashTrailColor : currentWeapon.trailColor;
        vfx.spawnSparks(bladeTipPos.x, bladeTipPos.y, bladeTipPos.z, {
          count: combo === 5 ? 12 : combo === 3 ? 9 : 4,
          color: sparkColor,
          speed: combo === 5 ? 5.5 : 3.5,
          up: 2.2,
          life: 0.26,
        });
        if (combo === 3 && (currentWeapon.style === 'hammer' || currentWeapon.style === 'mace')) {
          // Ground-slam crater shockwave!
          const gx = player.x + Math.sin(player.yaw) * 1.1;
          const gz = player.z + Math.cos(player.yaw) * 1.1;
          spawnDust(gx, player.y + 0.1, gz, 12, 4.2);
          vfx.spawnRing(gx, player.y + 0.08, gz, { color: sparkColor, startScale: 0.4, endScale: 4.0, life: 0.34 });
          camState.trauma = Math.min(0.42, camState.trauma + 0.22);
        }

        const hitRadius = combo === 5 ? currentWeapon.dashHitRadius : currentWeapon.hitRadius;

        // 1. Check slashable orange practice targets
        for (const t of targets) {
          if (t.cooldown > 0) continue;
          const dist = Math.hypot(t.x - player.x, t.z - player.z);
          if (dist < hitRadius && Math.abs(t.y - (player.y + 1.0)) < 2.0) {
            t.cooldown = 4.5;
            t.core.visible = false;
            sound.playSwordHit();
            vfx.spawnShatter(t.x, t.y, t.z, 10, 0xff7b1a);
            vfx.spawnRing(t.x, t.y - 0.8, t.z, { color: sparkColor, startScale: 0.4, endScale: 3.4, life: 0.3 });
            vfx.spawnSparks(t.x, t.y, t.z, { count: 16, color: sparkColor, speed: 7.0, up: 3.5, life: 0.36 });
            hitStopTimer = combo === 5 ? 0.065 : 0.045;
            camState.trauma = Math.min(0.48, camState.trauma + (combo === 5 ? 0.32 : 0.24));
            refreshAirCombat(player, currentWeapon);
          }
        }

        // 2. Check reactive Sentinel enemies (Knockback, Wall-Splat, Stylish Finishers)
        const aimX = Math.sin(player.yaw);
        const aimZ = Math.cos(player.yaw);
        const isHeavy = combo === 3 || combo === 5;
        const wasStealth =
          grassCover !== null &&
          ((grassCover === 'tall' && (player.stance === 'crouch' || player.stance === 'prone')) ||
            (grassCover === 'low' && player.stance === 'prone'));
        const hits = enemySystem.resolveSlash(
          player.x,
          player.y,
          player.z,
          aimX,
          aimZ,
          hitRadius,
          currentWeapon.knockback * (isHeavy ? 1.3 : 1.0),
          currentWeapon.damage,
          isHeavy,
          (wx, wy, wz) => {
            // Wall-Splat impact callback!
            sound.playSwordHit();
            vfx.spawnRing(wx, wy, wz, { color: 0xffd166, startScale: 0.4, endScale: 3.0, life: 0.32 });
            vfx.spawnSparks(wx, wy, wz, { count: 16, color: 0xffd166, speed: 6.5, up: 3.0, life: 0.35 });
            wallSplatToastTimer = 0.7;
            hitStopTimer = 0.05;
            camState.trauma = Math.min(0.5, camState.trauma + 0.28);
          },
          wasStealth
        );

        const pvpHits = multiplayer.resolvePlayerSlash(
          player.x,
          player.y,
          player.z,
          aimX,
          aimZ,
          hitRadius,
          currentWeapon.knockback * (isHeavy ? 1.3 : 1.0),
          currentWeapon.damage,
          isHeavy,
          wasStealth
        );

        const applyMeleeHit = (h) => {
          sound.playSwordHit();
          refreshAirCombat(player, currentWeapon);
          if (h.blocked) {
            vfx.spawnRing(h.x, h.y - 0.5, h.z, { color: 0x38bdf8, startScale: 0.35, endScale: 2.6, life: 0.24 });
            vfx.spawnSparks(h.x, h.y, h.z, { count: 16, color: 0x38bdf8, speed: 6.5, up: 3.0, life: 0.3 });
            hitStopTimer = 0.035;
            camState.trauma = Math.min(0.32, camState.trauma + 0.14);
            return;
          }
          vfx.spawnInkSplash(h.x, h.y, h.z, h.finisher ? 18 : 10, 0x0b0e14);
          vfx.swirlBlossoms(h.x, h.y, h.z, h.finisher ? 2.2 : 1.1);
          if (h.finisher) {
            vfx.spawnShatter(h.x, h.y, h.z, 14, 0xff4a2b);
            vfx.spawnRing(h.x, h.y - 0.6, h.z, { color: sparkColor, startScale: 0.5, endScale: 4.2, life: 0.35 });
            vfx.spawnSparks(h.x, h.y, h.z, { count: 22, color: sparkColor, speed: 8.2, up: 4.0, life: 0.4 });
            hitStopTimer = 0.075;
            camState.trauma = Math.min(0.55, camState.trauma + 0.36);
          } else {
            vfx.spawnRing(h.x, h.y - 0.6, h.z, { color: sparkColor, startScale: 0.35, endScale: 2.2, life: 0.24 });
            vfx.spawnSparks(h.x, h.y, h.z, { count: 12, color: sparkColor, speed: 5.5, up: 2.5, life: 0.28 });
            hitStopTimer = 0.04;
            camState.trauma = Math.min(0.4, camState.trauma + 0.2);
          }
        };
        for (let i = 0; i < hits.length; i++) applyMeleeHit(hits[i]);
        for (let i = 0; i < pvpHits.length; i++) applyMeleeHit(pvpHits[i]);
      },
    }
  );

  // Step multiplayer state & remote players
  multiplayer.step(realDt, {
    x: rx,
    y: ry,
    z: rz,
    vx: player.vx,
    vy: player.vy,
    vz: player.vz,
    yaw: player.yaw,
    grounded: player.grounded,
    dashing: isDashing,
    stance: player.stance,
    hidden: isHidden,
    mode: player.mode,
    hang: player.hang,
    climb: player.climb,
    wallrun: player.wallrun,
    weaponId: currentWeapon.id,
    beacons: collectedCount,
    guarding: isGuarding,
    parryActive: isParryActive,
    bowDraw: currentWeapon.isRanged
      ? {
          drawing: bowState.drawing,
          charge: bowState.charge,
          releaseTimer: bowState.releaseTimer,
          lastShotCharge: bowState.lastShotCharge,
        }
      : null,
  });

  // Sample true 3D anime ribbon trail during active melee swings
  if (character.isSwinging && !currentWeapon.isRanged) {
    character.getBladeBaseWorldPos(bladeBasePos);
    character.getBladeTipWorldPos(bladeTipPos);
    const trailCol = isDashSlashing ? currentWeapon.dashTrailColor : currentWeapon.trailColor;
    vfx.pushRibbonSample(bladeBasePos, bladeTipPos, trailCol);
    vfx.spawnSparks(bladeTipPos.x, bladeTipPos.y, bladeTipPos.z, {
      count: 1,
      color: trailCol,
      speed: 2.2,
      up: 1.2,
      life: 0.18,
      scale: 0.8,
    });
  } else {
    vfx.fadeRibbonSample();
  }

  // Step ranged Mythical Astral Arrows against targets, sentinels, walls & peers
  arrowSystem.step(realDt, {
    colliders,
    targets,
    vfx,
    enemySystem,
    multiplayer,
    sound,
    player,
    onTargetHit(t, a) {
      t.cooldown = 4.5;
      t.core.visible = false;
      sound.playSwordHit();
      vfx.spawnShatter(t.x, t.y, t.z, 10, 0xff7b1a);
      vfx.spawnRing(t.x, t.y - 0.8, t.z, { color: a.color, startScale: 0.4, endScale: 3.4, life: 0.3 });
      vfx.spawnSparks(t.x, t.y, t.z, { count: 16, color: a.color, speed: 7.0, up: 3.5, life: 0.36 });
      refreshAirCombat(player, currentWeapon);
    },
    onEnemyHit(hits, a) {
      for (const h of hits) {
        sound.playSwordHit();
        refreshAirCombat(player, currentWeapon);
        vfx.spawnInkSplash(h.x, h.y, h.z, a.isNova ? 16 : 9, 0x0b0e14);
        vfx.swirlBlossoms(h.x, h.y, h.z, a.isNova ? 1.9 : 1.0);
        vfx.spawnRing(h.x, h.y - 0.6, h.z, { color: a.color, startScale: 0.4, endScale: a.isNova ? 3.8 : 2.2, life: 0.28 });
        vfx.spawnSparks(h.x, h.y, h.z, { count: a.isNova ? 20 : 12, color: a.color, speed: 7.0, up: 3.2, life: 0.34 });
        if (h.finisher) vfx.spawnShatter(h.x, h.y, h.z, 14, 0xff4a2b);
      }
    },
    onPlayerArrowHit(a) {
      if (inHomeScreen || settingsOpen || koTimer > 0) return 'ignore';
      const sp = Math.hypot(a.vx, a.vz) || 1;
      const parried = multiplayer.applyBotHit({
        fromId: a.shooterId,
        fromName: a.shooterName || 'Samurai Archer',
        damage: a.damage || 1.0,
        knockbackX: (a.vx / sp) * (a.knockback || 8),
        knockbackY: 3.0,
        knockbackZ: (a.vz / sp) * (a.knockback || 8),
        arrowDeflect: true,
      });
      return parried ? 'parried' : 'hit';
    },
    onWallHit(wx, wy, wz) {
      sound.playSwordHit();
      vfx.spawnRing(wx, wy, wz, { color: 0xffd166, startScale: 0.4, endScale: 3.0, life: 0.32 });
      vfx.spawnSparks(wx, wy, wz, { count: 14, color: 0xffd166, speed: 6.0, up: 2.8, life: 0.32 });
      wallSplatToastTimer = 0.7;
    },
  });

  // Dev Free-Cam ghost flight step (realDt, unclipped!)
  if (freeCam.enabled && !inHomeScreen && !settingsOpen) {
    let fMove = 0;
    let rMove = 0;
    let uMove = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) fMove += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) fMove -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) rMove += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) rMove -= 1;
    if (keys.has('Space') || keys.has('KeyE')) uMove += 1;
    if (keys.has('KeyC') || keys.has('KeyQ')) uMove -= 1;

    const cp = Math.cos(freeCam.pitch);
    const sp = Math.sin(freeCam.pitch);
    const sy = Math.sin(freeCam.yaw);
    const cy = Math.cos(freeCam.yaw);
    const fwdX = -sy * cp;
    const fwdY = sp;
    const fwdZ = -cy * cp;
    const rightX = cy;
    const rightZ = -sy;

    let vx = fwdX * fMove + rightX * rMove;
    let vy = fwdY * fMove + uMove;
    let vz = fwdZ * fMove + rightZ * rMove;
    const vLen = Math.hypot(vx, vy, vz);
    if (vLen > 0.001) {
      const mult = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.6 : keys.has('AltLeft') ? 0.3 : 1.0;
      const stepDist = ((freeCam.speed * mult) / vLen) * realDt;
      freeCam.x += vx * stepDist;
      freeCam.y = THREE.MathUtils.clamp(freeCam.y + vy * stepDist, 0.35, 220);
      freeCam.z += vz * stepDist;
    }
  }

  // Step Sentinel bots (sword + bow combat), animated water/waterfall & GTA sector streaming
  const focusX = freeCam.enabled ? freeCam.x : rx;
  const focusZ = freeCam.enabled ? freeCam.z : rz;
  let chunkBusy = false;
  const _tm0 = performance.now();
  const isMovingPlayer = !inHomeScreen && !freeCam.enabled && Math.hypot(player.vx, player.vz) > 0.35;
  skyUniforms.uTime.value += realDt;
  updateTimeOfDay(realDt);
  if (activeMapId === 'samurai') {
    chunkBusy = samuraiMap.update(realDt, focusX, focusZ, !inHomeScreen && !freeCam.enabled, freeCam.enabled, isMovingPlayer);
    const st = samuraiMap.getStreamProgress();
    if (!shadersPrewarmed && !shadersPrewarming && st.corePending === 0 && enemySystem.isReady?.() && grassSystem.isReady?.()) {
      prewarmShaders();
    }
    if (pendingEnterGame && (shadersPrewarmed || performance.now() >= pendingEnterDeadline)) {
      pendingEnterGame = false;
      enterGame();
    }
  } else if (!shadersPrewarmed && !shadersPrewarming) {
    prewarmShaders();
  }
  if (inHomeScreen) {
    updateHomeStreamUI();
  } else {
    grassSystem.update(realDt, focusX, ry, focusZ);
  }
  _tMap = performance.now() - _tm0;
  const _te0 = performance.now();
  enemySystem.step(
    dt,
    player,
    isHidden,
    {
      active: !inHomeScreen && !settingsOpen && koTimer <= 0,
      onBotSwordStrike(bot) {
        sound.playSwordSwing(1);
        const dx = player.x - bot.x;
        const dz = player.z - bot.z;
        const dl = Math.hypot(dx, dz) || 1;
        vfx.spawnSparks(bot.x + (dx / dl) * 0.9, bot.y + 1.05, bot.z + (dz / dl) * 0.9, {
          count: 8,
          color: bot.weaponSpec?.edgeColor || 0xff5a36,
          speed: 4.5,
          up: 2.0,
          life: 0.24,
        });
        multiplayer.applyBotHit({
          fromId: bot.id,
          fromName: bot.name,
          damage: 1.0,
          knockbackX: (dx / dl) * 9.5,
          knockbackY: 2.6,
          knockbackZ: (dz / dl) * 9.5,
          isHeavy: bot.style === 'hybrid' || (bot.weaponSpec?.damage || 2) >= 3,
        });
      },
      onBotShootArrow(bot, dx, dy, dz) {
        sound.playBowRelease(1);
        const hl = Math.hypot(dx, dz) || 1;
        arrowSystem.spawnArrow({
          x: bot.x + (dx / hl) * 0.65,
          y: bot.y + 1.32,
          z: bot.z + (dz / hl) * 0.65,
          dirX: dx,
          dirY: dy,
          dirZ: dz,
          speed: 32,
          damage: 1.0,
          knockback: 8.5,
          color: 0xff6b35,
          accentColor: 0xffe066,
          enemyArrow: true,
          shooterId: bot.id,
          shooterName: bot.name,
        });
      },
    },
    focusX,
    focusZ
  );
  _tEnemy = performance.now() - _te0;
  if (wallSplatToastTimer > 0) {
    wallSplatToastTimer = Math.max(0, wallSplatToastTimer - realDt);
  }

  // Smooth Bow Draw Zoom + Optical Clarity Focus (sharpening Tilt-Shift & narrowing FOV)
  const targetBowZoom =
    currentWeapon.isRanged && bowState.drawing && !inHomeScreen && koTimer <= 0
      ? THREE.MathUtils.clamp(bowState.charge * 1.15, 0.15, 1)
      : currentWeapon.isRanged && bowState.releaseTimer > 0.18
        ? bowZoomBlend * 0.85
        : 0;
  bowZoomBlend += (targetBowZoom - bowZoomBlend) * (1 - Math.exp(-(targetBowZoom > bowZoomBlend ? 14 : 11) * realDt));
  pipeline.setFocusClarity(bowZoomBlend);
  if (elBowVignette) {
    elBowVignette.style.opacity = bowZoomBlend > 0.02 ? (bowZoomBlend * 0.92).toFixed(3) : '0';
    elBowVignette.classList.toggle('full-charge', bowState.drawing && bowState.charge >= 0.85);
  }

  // Camera FOV zoom when pulling the Mythical Bow (or dash/wallrun widen)
  const baseFpFov = settings.fov || 78;
  const targetFov = freeCam.enabled
    ? 64
    : fpMode && !inHomeScreen
    ? isDashing || isDashSlashing
      ? baseFpFov + 10
      : isWallRunning
        ? baseFpFov + 5
        : baseFpFov - bowZoomBlend * 30
    : isDashing || isDashSlashing
      ? 39.5
      : isWallRunning
        ? 38.0
        : 36 - bowZoomBlend * 13;
  if (Math.abs(camera.fov - targetFov) > 0.02) {
    camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-14 * realDt));
    camera.updateProjectionMatrix();
  }

  // Crosshair pulse & charge glow while drawing bow in 1st-person
  if (fpMode && currentWeapon.isRanged && bowState.drawing) {
    const full = bowState.charge >= 0.85;
    elCrosshair.style.transform = `scale(${(1.6 - bowState.charge * 0.7).toFixed(2)})`;
    elCrosshair.style.background = full ? '#ffe066' : '#45e8ff';
    elCrosshair.style.boxShadow = full ? '0 0 10px #ffe066' : '0 0 6px #45e8ff';
  } else {
    elCrosshair.style.transform = '';
    elCrosshair.style.background = '';
    elCrosshair.style.boxShadow = '';
  }

  fpView.update(realDt, {
    horizSpeed,
    grounded: player.grounded,
    mode: player.mode,
    stance: player.stance,
    hidden: isHidden,
    dashing: isDashing,
    bowDraw: bowState,
    guarding: isGuarding,
    parryActive: isParryActive,
  });

  // Update live movement state pill
  if (freeCam.enabled) {
    elState.textContent = `FREECAM (${Math.round(freeCam.x)}, ${Math.round(freeCam.y)}, ${Math.round(freeCam.z)})`;
    elState.style.color = '#ffe066';
  } else if (koTimer > 0) {
    elState.textContent = 'ELIMINATED';
    elState.style.color = '#ff5a5f';
  } else if (arrowDeflectToastTimer > 0) {
    elState.textContent = 'ARROW DEFLECT!';
    elState.style.color = '#ffe066';
  } else if (parryToastTimer > 0) {
    elState.textContent = 'PARRY CLASH!';
    elState.style.color = '#ffe066';
  } else if (parryBowTimer > 0 && currentWeapon.isRanged) {
    elState.textContent = 'PARRY NOVA READY!';
    elState.style.color = '#ffe066';
  } else if (wallSplatToastTimer > 0) {
    elState.textContent = 'WALL-SPLAT!';
    elState.style.color = '#ffd166';
  } else if (isGuarding) {
    elState.textContent = isParryActive ? 'PARRY STANCE' : 'GUARD';
    elState.style.color = isParryActive ? '#ffe066' : '#38e8ff';
  } else if (bowState.drawing && currentWeapon.isRanged) {
    const pct = Math.round(bowState.charge * 100);
    elState.textContent = pct >= 85 ? 'FULL DRAW [RMB CANCEL]' : `DRAWING ${pct}%`;
    elState.style.color = pct >= 85 ? '#ffe066' : '#45e8ff';
  } else if (bowState.releaseTimer > 0 && currentWeapon.isRanged) {
    elState.textContent = bowState.lastShotCharge >= 0.85 ? 'STARFALL NOVA!' : 'ASTRAL SHOT!';
    elState.style.color = '#6ef6ff';
  } else if (isHidden) {
    elState.textContent = player.stance === 'prone' ? 'HIDDEN (PRONE)' : 'HIDDEN (TALL)';
    elState.style.color = '#48e59b';
  } else if (character.isSwinging && character.comboStep === 5) {
    elState.textContent = 'DASH SLASH';
    elState.style.color = '#6ef6ff';
  } else if (character.isSwinging && character.comboStep === 6) {
    elState.textContent = 'WALL SLASH';
    elState.style.color = '#ff9d3b';
  } else if (isDashing) {
    elState.textContent = 'DASH';
    elState.style.color = '#4cf2ff';
  } else if (isWallRunning) {
    elState.textContent = 'WALL-RUN';
    elState.style.color = '#5cf2b8';
  } else if (character.isSwinging) {
    const step = character.comboStep;
    elState.textContent =
      step === 4
        ? 'AIR SLASH'
        : currentWeapon.comboNames?.[step - 1] || `SLASH ${step}/3`;
    elState.style.color = `#${currentWeapon.edgeColor.toString(16).padStart(6, '0')}`;
  } else if (player.mode === 'climb') {
    elState.textContent = 'CLIMB UP';
    elState.style.color = '#ffb14d';
  } else if (player.mode === 'hang') {
    if (player.hang?.oneHand || character.isSwordDrawn) {
      elState.textContent = 'ONE-HAND HANG';
      elState.style.color = '#ff7b47';
    } else if (Math.abs(player.hang?.shimmyVel || 0) > 0.2) {
      elState.textContent = 'SHIMMY';
      elState.style.color = '#ffd166';
    } else {
      elState.textContent = 'DEAD HANG';
      elState.style.color = '#ffd166';
    }
  } else if (activeBoat) {
    elState.textContent = `SAILING 2P BOAT (${Math.round(horizSpeed)} m/s) · [E] LEAVE`;
    elState.style.color = '#38e8ff';
  } else if (!character.isSwinging && !isGuarding && findNearestBoat(player.x, player.z, 3.0)) {
    elState.textContent = '[E] BOARD 2P BOAT';
    elState.style.color = '#ffe066';
  } else if (player.swimming) {
    elState.textContent = 'SWIMMING';
    elState.style.color = '#38e8ff';
  } else if (player.inWater && horizSpeed > 0.35) {
    elState.textContent = 'WADING';
    elState.style.color = '#47d8ff';
  } else if (!player.grounded) {
    elState.textContent = 'AIRBORNE';
    elState.style.color = '#8ce8ff';
  } else if (player.stance === 'prone') {
    elState.textContent = 'PRONE';
    elState.style.color = '#7fd8a8';
  } else if (player.stance === 'crouch') {
    elState.textContent = 'SNEAK';
    elState.style.color = '#7fd8a8';
  } else if (horizSpeed > 8.5) {
    elState.textContent = 'SPRINT';
    elState.style.color = '#5cf2b8';
  } else if (horizSpeed > 0.35) {
    elState.textContent = 'RUN';
    elState.style.color = '#7ee8ff';
  } else {
    elState.textContent = 'READY';
    elState.style.color = '#c8dae6';
  }

  // Animate & distance-cull beacons & practice targets around active camera focus
  const nowSec = performance.now() * 0.001;
  const beaconCullR2 = freeCam.enabled ? 220 * 220 : 68 * 68;
  for (let i = 0; i < beacons.length; i++) {
    const b = beacons[i];
    const bdx = focusX - b.x;
    const bdz = focusZ - b.z;
    const vis = bdx * bdx + bdz * bdz <= beaconCullR2;
    b.group.visible = vis;
    if (!vis) continue;
    b.tip.position.y = 2.58 + Math.sin(nowSec * 3.2 + b.id) * 0.09;
    const pulse = 1 + Math.sin(nowSec * 4.0 + b.id) * 0.08;
    b.ring.scale.set(pulse, pulse, 1);
  }
  const targetCullR2 = freeCam.enabled ? 200 * 200 : 66 * 66;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const tdx = focusX - t.x;
    const tdz = focusZ - t.z;
    const vis = tdx * tdx + tdz * tdz <= targetCullR2;
    if (t.core.parent) t.core.parent.visible = vis;
    if (!vis) continue;
    if (t.cooldown > 0) {
      t.cooldown = Math.max(0, t.cooldown - dt);
      if (t.cooldown === 0) {
        t.core.visible = true;
        spawnDust(t.x, t.y, t.z, 6, 2.0);
      }
    } else {
      t.core.rotation.y += dt * 2.2;
      t.core.position.y = 1.28 + Math.sin(nowSec * 3.0 + t.x) * 0.07;
    }
  }

  // Handle KO death ragdoll countdown & respawn
  if (koTimer > 0) {
    koTimer = Math.max(0, koTimer - realDt);
    elKoTimer.textContent = `Respawning in ${koTimer.toFixed(1)}s...`;
    if (koTimer <= 0) {
      elKoBanner.classList.add('hidden');
      localRagdollHandle = null;
      respawnAtCheckpoint();
      multiplayer.resetHp();
      character.root.visible = !fpMode;
      fpView.setVisible(fpMode);
      elCrosshair.classList.toggle('hidden', !fpMode);
      vfx.spawnRing(player.x, player.y + 0.12, player.z, { color: 0x38e8ff, startScale: 0.3, endScale: 2.4, life: 0.32 });
    }
  }

  // Update pooled VFX, ragdolls & dust particles (use realDt so effects stay lively during brief hit-stop)
  ragdollSystem.step(realDt);
  vfx.update(realDt, rx, rz);
  for (const p of dustPool) {
    if (p.life <= 0) continue;
    p.life -= realDt;
    if (p.life <= 0) {
      p.mesh.visible = false;
      continue;
    }
    p.vy -= 5.0 * realDt;
    p.mesh.position.x += p.vx * realDt;
    p.mesh.position.y += p.vy * realDt;
    p.mesh.position.z += p.vz * realDt;
    const k = p.life / p.maxLife;
    p.mesh.scale.setScalar(k);
    p.mesh.material.opacity = k * 0.7;
  }

  // Toast fadeout
  if (toastTimer > 0) {
    toastTimer -= realDt;
    if (toastTimer <= 0) {
      elToast.classList.add('hidden');
    }
  }

  // Update camera (slow orbital diorama on Home Screen, Dev Free-Cam, 1st-person eye-rig, OR 3rd-person follow)
  if (inHomeScreen) {
    homeOrbitYaw += realDt * 0.14;
    pipeline.setEnabled(tiltEnabled);
    character.root.visible = true;
    fpView.setVisible(false);
    camState.focus.set(rx, ry + 1.15 + character.getCamLift(), rz);
    const horizDist = Math.cos(0.72) * 20.5;
    const vertDist = Math.sin(0.72) * 20.5;
    camera.position.set(
      camState.focus.x + Math.sin(homeOrbitYaw) * horizDist,
      camState.focus.y + vertDist,
      camState.focus.z + Math.cos(homeOrbitYaw) * horizDist
    );
    camera.lookAt(camState.focus);
  } else if (freeCam.enabled) {
    character.root.visible = true;
    fpView.setVisible(false);
    elCrosshair.classList.add('hidden');
    camera.position.set(freeCam.x, freeCam.y, freeCam.z);
    camera.rotation.set(freeCam.pitch, freeCam.yaw, 0, 'YXZ');
  } else if (koTimer > 0) {
    // Watch own tumbling cannon-es physics ragdoll in 3rd-person death cam during 2.2s countdown
    const rp = localRagdollHandle?.getPelvisPos?.() || { x: rx, y: ry + 0.9, z: rz };
    pipeline.setEnabled(tiltEnabled);
    _tmpVecA.set(rp.x, rp.y + 0.3, rp.z);
    camState.focus.lerp(_tmpVecA, 1 - Math.exp(-8 * realDt));
    const deathYaw = camState.yaw + (2.2 - koTimer) * 0.45;
    const horizDist = Math.cos(0.55) * 14.5;
    const vertDist = Math.sin(0.55) * 14.5;
    camera.position.set(
      camState.focus.x + Math.sin(deathYaw) * horizDist,
      camState.focus.y + vertDist,
      camState.focus.z + Math.cos(deathYaw) * horizDist
    );
    camera.lookAt(camState.focus);
  } else if (fpMode) {
    const isHangingNow = player.mode === 'hang' || player.mode === 'climb';
    if (player.hang) {
      hangCamNx = player.hang.nx;
      hangCamNz = player.hang.nz;
    } else if (player.climb && typeof player.climb.nx === 'number') {
      hangCamNx = player.climb.nx;
      hangCamNz = player.climb.nz;
    }
    if (isHangingNow && !wasHangingCam) {
      // Orient slightly over-the-shoulder facing the ledge so the player sees the ninja + top rim clearly
      fpYaw = Math.atan2(hangCamNx, hangCamNz) + 0.24;
      fpPitch = -0.22;
    } else if (!isHangingNow && wasHangingCam) {
      // Level pitch & center view cleanly onto roof/drop upon exiting hang/climb
      fpYaw = Math.atan2(hangCamNx, hangCamNz);
      fpPitch = -0.05;
    }
    wasHangingCam = isHangingNow;
    hangCamBlend += ((isHangingNow ? 1 : 0) - hangCamBlend) * (1 - Math.exp(-(isHangingNow ? 12 : 14) * realDt));

    const targetEye =
      player.mode === 'hang'
        ? 1.50
        : player.stance === 'prone'
          ? 0.36
          : player.stance === 'crouch'
            ? 0.94
            : 1.56;
    fpEyeHeight += (targetEye - fpEyeHeight) * (1 - Math.exp(-14 * realDt));

    const movingOnSurface = (player.grounded || isWallRunning) && horizSpeed > 0.4;
    if (movingOnSurface) {
      fpBobPhase += realDt * (8.0 + horizSpeed * 0.5);
    }
    const bobOffset = movingOnSurface ? Math.sin(fpBobPhase) * 0.032 : 0;

    const targetRoll = isWallRunning ? -(player.wallrun?.wallSide || 1) * 0.21 : 0;
    fpRoll += (targetRoll - fpRoll) * (1 - Math.exp(-12 * realDt));

    let shakePitch = 0;
    let shakeYaw = 0;
    if (camState.trauma > 0) {
      camState.trauma = Math.max(0, camState.trauma - 1.6 * realDt);
      camState.shakeTime += realDt * 32;
      const shake = camState.trauma * camState.trauma;
      shakePitch = Math.sin(camState.shakeTime * 1.9) * 0.028 * shake;
      shakeYaw = Math.cos(camState.shakeTime * 2.3) * 0.024 * shake;
    }

    const eyePos = _tmpVecA.set(rx, ry + fpEyeHeight + bobOffset, rz);
    resolveFpWallClearance(eyePos, 0.24);

    if (hangCamBlend > 0.015) {
      // Smoothly pull back into an over-the-shoulder parkour hang POV showing the ninja & ledge
      const showHangBody = hangCamBlend > 0.14;
      character.root.visible = showHangBody;
      fpView.setVisible(!showHangBody);
      elCrosshair.classList.toggle('hidden', showHangBody);

      const backDist = 2.75;
      const tanX = hangCamNz;
      const tanZ = -hangCamNx;
      const hangPos = _tmpVecB.set(
        rx + Math.sin(fpYaw) * backDist + tanX * 0.42,
        ry + 2.02 - Math.sin(fpPitch) * 0.95,
        rz + Math.cos(fpYaw) * backDist + tanZ * 0.42
      );
      // Guarantee stepped-back camera never clips inside the wall face when panning sideways
      const outDist = (hangPos.x - rx) * hangCamNx + (hangPos.z - rz) * hangCamNz;
      if (outDist < 1.35) {
        hangPos.x += hangCamNx * (1.35 - outDist);
        hangPos.z += hangCamNz * (1.35 - outDist);
      }
      resolveFpWallClearance(hangPos, 0.28);

      camera.position.copy(eyePos).lerp(hangPos, hangCamBlend);

      const lookAnchor = _tmpVecC.set(
        rx - hangCamNx * 0.45 - Math.sin(fpYaw) * 0.85,
        ry + 1.48 + Math.sin(fpPitch) * 1.25,
        rz - hangCamNz * 0.45 - Math.cos(fpYaw) * 0.85
      );
      camera.lookAt(lookAnchor);
    } else {
      hangCamBlend = 0;
      character.root.visible = false;
      fpView.setVisible(true);
      elCrosshair.classList.remove('hidden');
      camera.position.copy(eyePos);
      camera.rotation.set(fpPitch + shakePitch, fpYaw + shakeYaw, fpRoll, 'YXZ');
    }
  } else {
    hangCamBlend = 0;
    wasHangingCam = false;
    const isHanging3rd = player.mode === 'hang' || player.mode === 'climb';
    if (player.hang) {
      hangCamNx = player.hang.nx;
      hangCamNz = player.hang.nz;
    } else if (player.climb && typeof player.climb.nx === 'number') {
      hangCamNx = player.climb.nx;
      hangCamNz = player.climb.nz;
    }
    const wallPush = isHanging3rd ? 0.75 : 0;
    const bowAimLead = bowZoomBlend * 2.1;
    const targetFocusX = rx + player.vx * 0.14 + hangCamNx * wallPush + Math.sin(player.yaw) * bowAimLead;
    const targetFocusY = ry + (isHanging3rd ? 1.45 : 1.15) + bowZoomBlend * 0.28 + character.getCamLift();
    const targetFocusZ = rz + player.vz * 0.14 + hangCamNz * wallPush + Math.cos(player.yaw) * bowAimLead;
    const followBlend = 1 - Math.exp(-8.5 * realDt);
    camState.focus.x += (targetFocusX - camState.focus.x) * followBlend;
    camState.focus.y += (targetFocusY - camState.focus.y) * followBlend;
    camState.focus.z += (targetFocusZ - camState.focus.z) * followBlend;

    const effDistance = Math.max(10.5, camState.distance - bowZoomBlend * 5.2);
    const effPitch = camState.pitch - bowZoomBlend * 0.11;
    const horizDist = Math.cos(effPitch) * effDistance;
    const vertDist = Math.sin(effPitch) * effDistance;
    const desiredCamX = camState.focus.x + Math.sin(camState.yaw) * horizDist;
    const desiredCamY = Math.max(ry + 0.65, camState.focus.y + vertDist);
    const desiredCamZ = camState.focus.z + Math.cos(camState.yaw) * horizDist;

    // Occlusion ray-march against roofs, walls, trunks & tree canopies so leaves/structures never blind combat
    let hitT = 1.0;
    const rayDx = desiredCamX - camState.focus.x;
    const rayDy = desiredCamY - camState.focus.y;
    const rayDz = desiredCamZ - camState.focus.z;
    const qMinX = Math.min(camState.focus.x, desiredCamX) - 0.6;
    const qMaxX = Math.max(camState.focus.x, desiredCamX) + 0.6;
    const qMinZ = Math.min(camState.focus.z, desiredCamZ) - 0.6;
    const qMaxZ = Math.max(camState.focus.z, desiredCamZ) + 0.6;
    const rayNear = colliders.spatialGrid
      ? colliders.spatialGrid.query(qMinX, qMinZ, qMaxX, qMaxZ, _camRayQueryTmp)
      : colliders;
    const canopies = activeMapId === 'samurai' ? samuraiMap.canopyOccluders || [] : [];
    const CAM_STEPS = 10;
    for (let si = 2; si <= CAM_STEPS; si++) {
      const t = si / CAM_STEPS;
      const px = camState.focus.x + rayDx * t;
      const py = camState.focus.y + rayDy * t;
      const pz = camState.focus.z + rayDz * t;
      let blocked = false;
      for (let ci = 0; ci < rayNear.length; ci++) {
        const c = rayNear[ci];
        if (c.type === 'box') {
          if (c.maxY - c.minY <= 0.45) continue;
          if (px > c.minX - 0.28 && px < c.maxX + 0.28 && py > c.minY - 0.2 && py < c.maxY + 0.25 && pz > c.minZ - 0.28 && pz < c.maxZ + 0.28) {
            blocked = true;
            break;
          }
        } else if (c.type === 'cylinder') {
          if (py < c.minY || py > c.maxY) continue;
          const sr = (c.radius || 0.5) + 0.28;
          if ((px - c.cx) * (px - c.cx) + (pz - c.cz) * (pz - c.cz) < sr * sr) {
            blocked = true;
            break;
          }
        } else if (c.type === 'trimesh') {
          if (py > c.minY - 0.2 && py < c.maxY + 0.25 && px > c.minX - 0.35 && px < c.maxX + 0.35 && pz > c.minZ - 0.35 && pz < c.maxZ + 0.35) {
            if (trimeshContainsPoint(px, py, pz, 0.32, c)) {
              blocked = true;
              break;
            }
          }
        }
      }
      if (!blocked && t >= 0.20 && canopies.length > 0) {
        const canopyPad = t >= 0.65 ? 1.05 : 0.25;
        for (let oi = 0; oi < canopies.length; oi++) {
          const o = canopies[oi];
          if (py < o.minY - 0.35 || py > o.maxY + 0.35) continue;
          const dxo = px - o.x;
          const dzo = pz - o.z;
          const rr = o.r + canopyPad;
          if (dxo * dxo + dzo * dzo < rr * rr) {
            blocked = true;
            break;
          }
        }
      }
      if (blocked) {
        hitT = Math.max(Math.min(1.0, 2.8 / effDistance), t - 0.08);
        break;
      }
    }
    const camPullRate = hitT < camDistFrac ? 16 : 6.5;
    camDistFrac += (hitT - camDistFrac) * (1 - Math.exp(-camPullRate * realDt));
    let camX = camState.focus.x + rayDx * camDistFrac;
    let camY = Math.max(ry + 0.65, camState.focus.y + rayDy * camDistFrac);
    let camZ = camState.focus.z + rayDz * camDistFrac;

    if (camState.trauma > 0) {
      camState.trauma = Math.max(0, camState.trauma - 1.6 * realDt);
      camState.shakeTime += realDt * 32;
      const shake = camState.trauma * camState.trauma;
      camX += Math.sin(camState.shakeTime * 1.7) * 0.25 * shake;
      camY += Math.cos(camState.shakeTime * 2.3) * 0.2 * shake;
    }

    camera.position.set(camX, camY, camZ);
    camera.lookAt(camState.focus);
  }

  // Rate-limit directional shadow re-renders using 6-texel snapping to keep traversal buttery-smooth
  shadowTick = (shadowTick + 1) % 60;
  if (shadowMinCooldown > 0) shadowMinCooldown--;
  const animStride = perfStats.fps < 50 ? 34 : 24;
  if (settings.shadows && !chunkBusy) {
    const texelStep = (40 / 768) * 8;
    const shX = freeCam.enabled ? freeCam.x : rx;
    const shY = freeCam.enabled ? Math.min(ry, Math.max(0, freeCam.y - 6)) : ry;
    const shZ = freeCam.enabled ? freeCam.z : rz;
    const sxSnap = Math.round(shX / texelStep) * texelStep;
    const sySnap = Math.round(shY / texelStep) * texelStep;
    const szSnap = Math.round(shZ / texelStep) * texelStep;
    const moved = sxSnap !== lastShadowSnapX || szSnap !== lastShadowSnapZ;
    const timed = inHomeScreen ? shadowTick % 24 === 0 : shadowTick % animStride === 0;
    if ((moved && shadowMinCooldown <= 0) || timed) {
      lastShadowSnapX = sxSnap;
      lastShadowSnapZ = szSnap;
      shadowMinCooldown = freeCam.enabled ? 10 : 16;
      sun.target.position.set(sxSnap, sySnap, szSnap);
      sun.position.set(sxSnap + sunOffset.x, sySnap + sunOffset.y, szSnap + sunOffset.z);
      renderer.shadowMap.needsUpdate = true;
    }
  }

  // Rolling FPS & adaptive resolution telemetry
  perfAccumMs += realDt * 1000;
  perfFrames++;
  if (realDt * 1000 > perfMaxMs) perfMaxMs = realDt * 1000;
  if (perfAccumMs >= 1000) {
    const avgMs = perfAccumMs / perfFrames;
    perfStats.fps = Math.round(1000 / Math.max(1, avgMs));
    perfStats.frameMs = +avgMs.toFixed(2);
    perfStats.maxFrameMs = +perfMaxMs.toFixed(2);
    perfStats.drawCalls = renderer.info.render.calls;
    perfStats.triangles = renderer.info.render.triangles;
    perfStats.colliders = colliders.length;
    perfStats.pixelRatio = +currentPixelRatio.toFixed(2);
    if (activeMapId === 'samurai') {
      if (ragdollCollidersDirty && !chunkBusy) {
        ragdollCollidersDirty = false;
        ragdollSystem.rebuildWorldColliders(colliders);
      }
      const st = samuraiMap.getStreamProgress();
      perfStats.loadedChunks = st.loadedChunks;
      perfStats.totalChunks = st.totalChunks;
      perfStats.deferredAssets = st.deferredAssets;
    }
    // Dynamically pace resolution under load (<50 FPS) and restore toward native 1.0 when smooth
    if (!inHomeScreen && !settingsOpen) {
      if (avgMs > 20 && currentPixelRatio > 0.78) {
        currentPixelRatio = Math.max(0.78, +(currentPixelRatio - 0.08).toFixed(2));
        renderer.setPixelRatio(currentPixelRatio);
        pipeline.setSize(window.innerWidth, window.innerHeight, currentPixelRatio);
      } else if (avgMs < 13.5 && currentPixelRatio < 1.0) {
        currentPixelRatio = Math.min(1.0, +(currentPixelRatio + 0.08).toFixed(2));
        renderer.setPixelRatio(currentPixelRatio);
        pipeline.setSize(window.innerWidth, window.innerHeight, currentPixelRatio);
      }
    }
    perfAccumMs = 0;
    perfFrames = 0;
    perfMaxMs = 0;
  }

  const _tr0 = performance.now();
  if (skyDome.visible) skyDome.position.copy(camera.position);
  pipeline.render();
  _tRen = performance.now() - _tr0;
  frameProf.renderMs = +_tRen.toFixed(1);
  frameProf.mapMs = +_tMap.toFixed(1);
  frameProf.enemyMs = +_tEnemy.toFixed(1);
  frameProf.lastEnd = performance.now();
  frameProf.rafMs = +(frameProf.lastEnd - _tRaf0).toFixed(1);
  frameProf.gapMs = +frameProf.gapMs.toFixed(1);
});

// Expose hooks for automated inspection and debugging
Object.assign(window, {
  renderer,
  scene,
  game: {
    get player() {
      return player;
    },
    get perf() {
      return perfStats;
    },
    get diagState() {
      return {
        shadersPrewarmed,
        shadersPrewarming,
        enemyReady: enemySystem.isReady?.(),
        enemyStats: enemySystem.getDiag?.(),
        grassReady: grassSystem.isReady?.(),
      };
    },
    frameProf,
    beacons,
    resetCourse,
    toggleTiltShift,
    toggleFreeCam,
    freeCam,
    setTimeOfDay,
    getTimeOfDay: () => lastTodSnapshot,
    camState,
    samuraiMap,
    testPlaneMap,
    character,
    selectHeroVariant,
    cycleHeroVariant,
    setActiveMap,
    enemySystem,
    boardNearestBoat: () => {
      const b = findNearestBoat(player.x, player.z, 12.0) || (samuraiMap.boats || [])[0];
      return b ? boardBoat(b) : false;
    },
    exitBoat: () => disembarkBoat(),
    get activeBoat() { return activeBoat; },
    async exportMapGlb(download = true) {
      if (activeMapId !== 'samurai') throw new Error('Switch to Samurai map before exporting');
      samuraiMap.loadAllChunks();
      for (let i = 0; i < 160; i++) {
        const sp = samuraiMap.getStreamProgress();
        if (sp.pending === 0 && sp.deferredAssets === 0) break;
        samuraiMap.update(0.016, 0, 0, false, true);
        await new Promise((r) => setTimeout(r, 150));
      }
      const prevVis = samuraiMap.setAllChunksVisible(true);
      samuraiMap.mapGroup.updateMatrixWorld(true);
      const exporter = new GLTFExporter();
      let buf;
      samuraiMap.setWaterExportTint(true);
      try {
        buf = await exporter.parseAsync(samuraiMap.mapGroup, { binary: true, onlyVisible: false });
      } finally {
        samuraiMap.setWaterExportTint(false);
        samuraiMap.restoreChunksVisible(prevVis);
      }
      if (download) {
        const blob = new Blob([buf], { type: 'model/gltf-binary' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'SamuraiWorld_Map.glb';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
      return buf.byteLength;
    },
  },
});
