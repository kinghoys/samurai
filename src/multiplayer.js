import * as THREE from 'three';
import { Peer } from 'peerjs';
import { createCharacter } from './character.js';
import { WEAPONS } from './weapons.js';

const NINJA_COLORS = [
  '#38e8ff', // Cyan
  '#ff5a5f', // Crimson
  '#4ce88a', // Emerald
  '#c77dff', // Violet
  '#ffd166', // Gold
  '#ff7eb6', // Sakura
];

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const ENV = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
if (ENV.VITE_TURN_URL) {
  const turnEntry = { urls: ENV.VITE_TURN_URL };
  if (ENV.VITE_TURN_USER) turnEntry.username = ENV.VITE_TURN_USER;
  if (ENV.VITE_TURN_PASS) turnEntry.credential = ENV.VITE_TURN_PASS;
  ICE_SERVERS.push(turnEntry);
}

const round3 = (n) => Math.round((n || 0) * 1000) / 1000;

function packCompactState(s, extra) {
  const out = {
    x: round3(s.x),
    y: round3(s.y),
    z: round3(s.z),
    vx: round3(s.vx),
    vy: round3(s.vy),
    vz: round3(s.vz),
    yaw: round3(s.yaw),
    seq: extra.seq,
    hp: extra.hp,
  };
  if (extra.rtt > 0) out.rtt = extra.rtt;
  if (s.grounded) out.grounded = 1;
  if (s.dashing) out.dashing = 1;
  if (s.stance && s.stance !== 'stand') out.stance = s.stance;
  if (s.hidden) out.hidden = 1;
  if (s.mode && s.mode !== 'normal') out.mode = s.mode;
  if (s.hang) out.hang = s.hang;
  if (s.climb) out.climb = s.climb;
  if (s.wallrun) out.wallrun = s.wallrun;
  if (s.weaponId && s.weaponId !== 'katana') out.weaponId = s.weaponId;
  else out.weaponId = 'katana';
  if (s.beacons > 0) out.beacons = s.beacons;
  if (extra.guarding) out.guarding = 1;
  if (extra.parryActive) out.parryActive = 1;
  if (s.bowDraw && (s.bowDraw.drawing || s.bowDraw.releaseTimer > 0)) {
    out.bowDraw = {
      drawing: !!s.bowDraw.drawing,
      charge: round3(s.bowDraw.charge),
      releaseTimer: round3(s.bowDraw.releaseTimer),
      lastShotCharge: round3(s.bowDraw.lastShotCharge),
    };
  }
  return out;
}

export function generateRoomCode(len = 5) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function sanitizeRoom(raw) {
  return String(raw || 'ARENA1')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12) || 'ARENA1';
}

function sanitizeName(raw, fallback) {
  const s = String(raw || '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 16);
  return s || fallback;
}

/**
 * Creates a floating 3D nameplate + HP bar sprite for remote players.
 */
function createNameplateSprite(name, colorHex) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.7, 0.48, 1);
  sprite.position.set(0, 2.22, 0);

  let lastName = '';
  let lastHp = -1;
  let lastColor = '';

  function redraw(nextName, hp, nextColor) {
    const clampedHp = Math.max(0, Math.min(100, Math.round(hp)));
    if (nextName === lastName && clampedHp === lastHp && nextColor === lastColor) return;
    lastName = nextName;
    lastHp = clampedHp;
    lastColor = nextColor;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Pill backdrop
    ctx.fillStyle = 'rgba(10, 20, 30, 0.78)';
    ctx.beginPath();
    ctx.roundRect(14, 8, 228, 52, 12);
    ctx.fill();
    ctx.strokeStyle = nextColor;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Color dot + name
    ctx.fillStyle = nextColor;
    ctx.beginPath();
    ctx.arc(34, 27, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f2f7fb';
    ctx.font = 'bold 20px Inter, Segoe UI, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(nextName, 48, 27, 182);

    // HP bar
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.roundRect(28, 43, 200, 8, 4);
    ctx.fill();

    const pct = clampedHp / 100;
    ctx.fillStyle = pct > 0.45 ? '#4ce88a' : pct > 0.22 ? '#ffd166' : '#ff5a5f';
    if (pct > 0) {
      ctx.beginPath();
      ctx.roundRect(28, 43, Math.max(8, 200 * pct), 8, 4);
      ctx.fill();
    }

    tex.needsUpdate = true;
  }

  redraw(name, 100, colorHex);
  return { sprite, redraw, dispose: () => { tex.dispose(); mat.dispose(); } };
}

const INTERP_DELAY_MS = 58;
const MAX_EXTRAP_SEC = 0.14;
const PARRY_WINDOW_MS = 260;

function hermite(p0, v0, p1, v1, t, spanSec) {
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * p0 + h10 * (v0 * spanSec) + h01 * p1 + h11 * (v1 * spanSec);
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function pushHistorySample(list, sample, maxAgeMs = 1100, maxCount = 64) {
  list.push(sample);
  const cutoff = sample.t - maxAgeMs;
  while (list.length > maxCount || (list.length > 2 && list[0].t < cutoff)) {
    list.shift();
  }
}

function sampleHistory(list, targetTimeMs) {
  if (!list || list.length === 0) return null;
  if (targetTimeMs <= list[0].t) return list[0];
  const last = list[list.length - 1];
  if (targetTimeMs >= last.t) return last;
  for (let i = list.length - 2; i >= 0; i--) {
    const a = list[i];
    const b = list[i + 1];
    if (a.t <= targetTimeMs && targetTimeMs <= b.t) {
      const span = b.t - a.t;
      const alpha = span > 0.001 ? (targetTimeMs - a.t) / span : 0;
      return {
        t: targetTimeMs,
        x: a.x + (b.x - a.x) * alpha,
        y: a.y + (b.y - a.y) * alpha,
        z: a.z + (b.z - a.z) * alpha,
        guarding: alpha >= 0.5 ? b.guarding : a.guarding,
        parryUntil: Math.max(a.parryUntil || 0, b.parryUntil || 0),
      };
    }
  }
  return last;
}

/**
 * Vercel-compatible Multiplayer System:
 * Uses WebRTC P2P DataChannels (PeerJS Cloud signaling + public STUN) with:
 * - Timestamped Snapshot Entity Interpolation (~78ms) + short Dead-Reckoning Extrapolation
 * - Host-Rewind Lag Compensation (RTT / 2 hitbox history) for Mythical Bow arrows
 * - Rollback-window Sword Parry/Block Clash detection
 */
export function createMultiplayerSystem(scene, vfx, callbacks = {}) {
  let active = false;
  let connected = false;
  let role = 'offline'; // 'host' | 'guest' | 'offline'
  let roomCode = 'ARENA1';
  let roomTitle = '';
  let roomIsPublic = true;
  let roomMaxPlayers = 6;
  let localHostToken = '';
  let transportLabel = 'WebRTC P2P';

  let localId = '';
  let localName = localStorage.getItem('greybox_ninja_name') || `Ninja-${Math.floor(10 + Math.random() * 89)}`;
  let localColor = NINJA_COLORS[0];
  let localHp = 100;
  let localKills = 0;
  let localDeaths = 0;
  let localInvuln = 0;
  let localGuarding = false;
  let localParryStartMs = 0;
  let rttMs = 0;

  let peer = null;
  let hostConn = null; // guest -> host connection
  const guestConns = new Map(); // host only: peerId -> DataConnection
  const peers = new Map(); // peerId -> remote avatar & synced state
  const hitCooldowns = new Map(); // peerId -> timestamp ms
  const localHistory = [];
  let nextSlot = 1;
  let localSeq = 0;
  let lastSentMetaKey = '';
  let lastSentPos = null;
  let lastSentYaw = 0;

  // Fallback WS if WebRTC cloud signaling cannot be reached on localhost
  let wsFallback = null;

  let sendAccum = 0;
  let pingAccum = 0;
  let directoryBeatAccum = 0;
  let lastPublishedKey = '';

  function notifyChange() {
    callbacks.onChange?.(getPublicState());
  }

  function createRemotePeer(id, meta, initialState = null) {
    if (!id || id === localId || peers.has(id)) return peers.get(id);

    const char = createCharacter();
    const color = meta?.color || NINJA_COLORS[peers.size % NINJA_COLORS.length];
    const name = sanitizeName(meta?.name, 'Ninja');
    const weaponId = meta?.weaponId || initialState?.weaponId || 'katana';
    if (WEAPONS[weaponId]) {
      char.setWeapon(WEAPONS[weaponId]);
    }

    const plate = createNameplateSprite(name, color);
    char.root.add(plate.sprite);

    // Subtle colored ground halo ring (hidden when stealth-hidden in grass!)
    const ringGeom = new THREE.RingGeometry(0.42, 0.54, 24);
    ringGeom.rotateX(-Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeom, ringMat);
    ring.position.y = 0.03;
    char.root.add(ring);

    scene.add(char.root);

    const p = {
      id,
      meta: {
        id,
        name,
        color,
        kills: meta?.kills || 0,
        deaths: meta?.deaths || 0,
        beacons: meta?.beacons || 0,
        weaponId,
      },
      char,
      plate,
      ring,
      ringGeom,
      ringMat,
      bladeBasePos: new THREE.Vector3(),
      bladeTipPos: new THREE.Vector3(),
      x: initialState?.x ?? 0,
      y: initialState?.y ?? 0,
      z: initialState?.z ?? 12,
      targetX: initialState?.x ?? 0,
      targetY: initialState?.y ?? 0,
      targetZ: initialState?.z ?? 12,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: initialState?.yaw ?? Math.PI,
      targetYaw: initialState?.yaw ?? Math.PI,
      grounded: true,
      dashing: false,
      stance: 'stand',
      hidden: false,
      mode: 'normal',
      hang: null,
      climb: null,
      wallrun: null,
      guarding: false,
      parryUntil: 0,
      rttMs: 0,
      lastSeq: -1,
      afterimageTimer: 0,
      snapshots: [
        {
          t: performance.now(),
          x: initialState?.x ?? 0,
          y: initialState?.y ?? 0,
          z: initialState?.z ?? 12,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: initialState?.yaw ?? Math.PI,
        },
      ],
      worldHistory: [],
      deadTimer: 0,
      hp: initialState?.hp ?? 100,
    };

    char.root.position.set(p.x, p.y, p.z);
    char.root.rotation.y = p.yaw;
    peers.set(id, p);
    return p;
  }

  function removeRemotePeer(id) {
    const p = peers.get(id);
    if (!p) return;
    scene.remove(p.char.root);
    p.plate.dispose();
    p.ringGeom.dispose();
    p.ringMat.dispose();
    peers.delete(id);
    notifyChange();
  }

  function clearAllPeers() {
    for (const id of Array.from(peers.keys())) {
      removeRemotePeer(id);
    }
  }

  function teardownNetwork() {
    connected = false;
    role = 'offline';
    rttMs = 0;

    for (const conn of guestConns.values()) {
      try { conn.close(); } catch {}
    }
    guestConns.clear();

    if (hostConn) {
      try { hostConn.close(); } catch {}
      hostConn = null;
    }
    if (peer) {
      try { peer.destroy(); } catch {}
      peer = null;
    }
    if (wsFallback) {
      try { wsFallback.close(); } catch {}
      wsFallback = null;
    }
    clearAllPeers();
  }

  function sendPacket(packet) {
    if (!active || !connected) return;

    if (wsFallback && wsFallback.readyState === WebSocket.OPEN) {
      wsFallback.send(JSON.stringify(packet));
      return;
    }

    if (role === 'host') {
      // Tag Host packets with localId so Guests identify the Host cleanly
      const outgoing = packet.id ? packet : { ...packet, id: localId };
      for (const conn of guestConns.values()) {
        if (conn.open) {
          conn.send(outgoing);
        }
      }
    } else if (role === 'guest' && hostConn?.open) {
      hostConn.send(packet);
    }
  }

  function relayFromHost(senderId, packet) {
    for (const [gid, conn] of guestConns.entries()) {
      if (gid === senderId || !conn.open) continue;
      conn.send(packet);
    }
  }

  function applyRemoteState(id, st) {
    if (!st) return;
    const p = peers.get(id) || createRemotePeer(id, { name: 'Ninja' }, st);
    if (!p) return;
    if (typeof st.seq === 'number') {
      if (st.seq <= p.lastSeq) return;
      p.lastSeq = st.seq;
    }

    const now = performance.now();
    const nextX = st.x ?? p.targetX;
    const nextY = st.y ?? p.targetY;
    const nextZ = st.z ?? p.targetZ;
    const jumpDist = Math.hypot(nextX - p.targetX, nextY - p.targetY, nextZ - p.targetZ);

    p.targetX = nextX;
    p.targetY = nextY;
    p.targetZ = nextZ;
    p.vx = st.vx ?? 0;
    p.vy = st.vy ?? 0;
    p.vz = st.vz ?? 0;
    p.targetYaw = st.yaw ?? p.targetYaw;
    p.grounded = !!st.grounded;
    p.dashing = !!st.dashing;
    p.stance = st.stance || 'stand';
    p.hidden = !!st.hidden;
    p.mode = st.mode || 'normal';
    p.hang = st.hang || null;
    p.climb = st.climb || null;
    p.wallrun = st.wallrun || null;
    if (typeof st.rtt === 'number') p.rttMs = st.rtt;

    const nextGuard = !!st.guarding;
    if (nextGuard && !p.guarding) {
      p.parryUntil = now + PARRY_WINDOW_MS;
    } else if (!nextGuard) {
      p.parryUntil = 0;
    }
    p.guarding = nextGuard;
    if (st.parryActive) {
      p.parryUntil = Math.max(p.parryUntil, now + 90);
    }

    const snapSample = {
      t: now,
      x: p.targetX,
      y: p.targetY,
      z: p.targetZ,
      vx: p.vx,
      vy: p.vy,
      vz: p.vz,
      yaw: p.targetYaw,
    };
    if (jumpDist > 3.5) {
      // Clean teleport/respawn snap instead of interpolating across the arena
      p.x = nextX;
      p.y = nextY;
      p.z = nextZ;
      p.yaw = p.targetYaw;
      p.snapshots = [snapSample];
    } else {
      const prevSnap = p.snapshots[p.snapshots.length - 1];
      if (prevSnap && now - prevSnap.t > 120) {
        pushHistorySample(p.snapshots, { ...prevSnap, t: now - 35 }, 900, 32);
      }
      pushHistorySample(p.snapshots, snapSample, 900, 32);
    }
    pushHistorySample(
      p.worldHistory,
      {
        t: now,
        x: p.targetX,
        y: p.targetY,
        z: p.targetZ,
        guarding: p.guarding,
        parryUntil: p.parryUntil,
      },
      1100,
      44
    );

    const prevHp = p.hp;
    const prevBeacons = p.meta.beacons;
    p.bowDraw = st.bowDraw || null;
    p.hp = typeof st.hp === 'number' ? st.hp : p.hp;
    if (typeof st.hp === 'number' && st.hp > 0 && p.deadTimer > 0 && p.deadTimer < 2.0) {
      p.deadTimer = 0;
    }
    if (prevHp <= 0 && p.hp > 0) {
      p.x = nextX;
      p.y = nextY;
      p.z = nextZ;
      p.snapshots = [snapSample];
      vfx.spawnRing(nextX, nextY + 0.14, nextZ, { color: 0x38e8ff, startScale: 0.35, endScale: 2.4, life: 0.32 });
    }
    if (typeof st.beacons === 'number') p.meta.beacons = st.beacons;

    if (st.weaponId && st.weaponId !== p.meta.weaponId) {
      p.meta.weaponId = st.weaponId;
      if (WEAPONS[st.weaponId]) {
        p.char.setWeapon(WEAPONS[st.weaponId]);
      }
    }

    p.plate.redraw(p.meta.name, p.hp, p.meta.color);
    if (p.hp !== prevHp || p.meta.beacons !== prevBeacons) {
      notifyChange();
    }
  }

  function handleIncomingPacket(msg, senderIdFromHost = null) {
    if (!msg || typeof msg.type !== 'string') return;

    // If we are Host receiving from a Guest, attach senderId and relay where needed
    const effectiveSender = senderIdFromHost || msg.id;

    switch (msg.type) {
      case 'welcome': {
        localId = msg.id;
        localColor = msg.meta?.color || localColor;
        connected = true;
        if (msg.map) {
          callbacks.onRoomMap?.(msg.map);
        }
        for (const entry of msg.peers || []) {
          createRemotePeer(entry.id, entry.meta, entry.state);
        }
        callbacks.onStatus?.(`Joined Room ${roomCode} (${peers.size + 1} online)`);
        notifyChange();
        break;
      }

      case 'peer-join': {
        if (msg.id === localId) break;
        createRemotePeer(msg.id, msg.meta);
        callbacks.onStatus?.(`${msg.meta?.name || 'A ninja'} joined the arena!`);
        notifyChange();
        break;
      }

      case 'peer-leave': {
        const leaving = peers.get(msg.id);
        if (leaving) {
          callbacks.onStatus?.(`${leaving.meta.name} left the arena`);
          removeRemotePeer(msg.id);
        }
        break;
      }

      case 'peer-meta': {
        if (msg.id === localId && msg.meta) {
          localName = msg.meta.name;
          notifyChange();
          break;
        }
        const p = peers.get(msg.id);
        if (p && msg.meta) {
          Object.assign(p.meta, msg.meta);
          p.plate.redraw(p.meta.name, p.hp, p.meta.color);
          notifyChange();
        }
        break;
      }

      case 'state': {
        if (effectiveSender === localId) break;
        applyRemoteState(effectiveSender, msg.state);
        if (role === 'host') {
          relayFromHost(effectiveSender, { type: 'state', id: effectiveSender, state: msg.state });
        }
        break;
      }

      case 'event': {
        if (effectiveSender === localId) break;
        const p = peers.get(effectiveSender);
        if (p && msg.event) {
          if (msg.event.kind === 'swing') {
            p.char.triggerSwing(p.mode, p.grounded, p.wallrun?.wallSide, null, !!msg.event.isDashSlash);
          } else if (msg.event.kind === 'bow-release') {
            p.bowDraw = {
              drawing: false,
              charge: 0,
              releaseTimer: 0.28,
              lastShotCharge: msg.event.charge || 0,
            };
          } else if (msg.event.kind === 'dash') {
            vfx.spawnRing(p.x, p.y + 0.15, p.z, { color: 0x52ebff, startScale: 0.35, endScale: 2.4, life: 0.24 });
            vfx.spawnAfterimage(p.x, p.y, p.z, p.yaw, 0x52ebff);
            vfx.swirlBlossoms(p.x, p.y + 0.8, p.z, 1.15);
          } else if (msg.event.kind === 'sound-ripple') {
            vfx.spawnSoundRipple(
              msg.event.x ?? p.x,
              msg.event.y ?? p.y + 0.06,
              msg.event.z ?? p.z,
              {
                radius: msg.event.radius || 5.0,
                color: msg.event.color || 0xe8f6ff,
                opacity: msg.event.opacity ?? 0.72,
                life: msg.event.life ?? 0.56,
              }
            );
          } else if (msg.event.kind === 'jump') {
            p.char.triggerJumpStretch();
          } else if (msg.event.kind === 'land') {
            p.char.triggerLandSquash(msg.event.strength || 0.7);
          } else if (msg.event.kind === 'beacon') {
            p.meta.beacons = msg.event.count || p.meta.beacons;
            callbacks.onStatus?.(`${p.meta.name} tagged Beacon ${p.meta.beacons}/6!`);
            notifyChange();
          }
        }
        if (role === 'host') {
          relayFromHost(effectiveSender, { type: 'event', id: effectiveSender, event: msg.event });
        }
        break;
      }

      case 'fire-arrow': {
        if (effectiveSender === localId && !msg.reflected) break;
        const shooter = peers.get(effectiveSender);
        if (role === 'host' && senderIdFromHost) {
          relayFromHost(effectiveSender, { ...msg, shooterId: effectiveSender });
        }
        if (!msg.reflected && shooter) {
          vfx.spawnSoundRipple(msg.x ?? shooter.x, Math.max(0.06, (msg.y ?? shooter.y) - 0.9), msg.z ?? shooter.z, {
            radius: msg.isNova ? 6.2 : 4.2,
            color: msg.isNova ? 0xffe066 : 0x45e8ff,
            opacity: 0.72,
            life: 0.55,
          });
        }
        const shooterRtt = shooter?.rttMs || Number(msg.rtt) || 40;
        callbacks.onRemoteArrow?.({
          ...msg,
          shooterId: msg.shooterId || effectiveSender,
          isAuthoritative: role === 'host' && !msg.reflected,
          rewindMs: shooterRtt * 0.5,
        });
        break;
      }

      case 'parry-clash': {
        callbacks.onParryClash?.(msg);
        break;
      }

      case 'hit-confirmed': {
        callbacks.onHitConfirmed?.(msg);
        break;
      }

      case 'hit': {
        if (role === 'host' && msg.targetId && msg.targetId !== localId) {
          const targetConn = guestConns.get(msg.targetId);
          const attacker = peers.get(effectiveSender);
          if (targetConn?.open) {
            targetConn.send({
              ...msg,
              fromId: effectiveSender,
              fromName: attacker?.meta.name || msg.fromName || 'Ninja',
              fromColor: attacker?.meta.color || msg.fromColor || '#ff5a5f',
            });
          }
          break;
        }
        // Hit aimed at us
        if (msg.targetId && msg.targetId !== localId) break;
        applyLocalHit({ ...msg, fromId: msg.fromId || effectiveSender });
        break;
      }

      case 'ko': {
        if (role === 'host') {
          const victim = peers.get(effectiveSender);
          if (victim) {
            victim.meta.deaths += 1;
            victim.deadTimer = 2.2;
            victim.hp = 0;
            victim.plate.redraw(victim.meta.name, 0, victim.meta.color);
          }
          if (msg.killerId === localId) {
            localKills += 1;
          } else {
            const killer = peers.get(msg.killerId);
            if (killer) killer.meta.kills += 1;
          }
          const relayKo = {
            type: 'ko',
            victimId: effectiveSender,
            victimName: victim?.meta.name || msg.victimName || 'Ninja',
            killerId: msg.killerId,
            killerName:
              msg.killerId === localId
                ? localName
                : peers.get(msg.killerId)?.meta.name || 'Ninja',
            stealthStrike: !!msg.stealthStrike,
            x: msg.x ?? victim?.x ?? 0,
            y: msg.y ?? victim?.y ?? 0,
            z: msg.z ?? victim?.z ?? 0,
            yaw: msg.yaw ?? victim?.yaw ?? 0,
            kvx: msg.kvx ?? 0,
            kvy: msg.kvy ?? 4.5,
            kvz: msg.kvz ?? 0,
          };
          relayFromHost(effectiveSender, relayKo);
          if (victim) {
            callbacks.onRemoteKO?.({
              x: relayKo.x,
              y: relayKo.y,
              z: relayKo.z,
              yaw: relayKo.yaw,
              vx: relayKo.kvx,
              vy: relayKo.kvy,
              vz: relayKo.kvz,
              color: victim.meta.color,
              showSword: victim.meta.weaponId !== 'bow',
            });
          }
          callbacks.onStatus?.(
            `${relayKo.killerName} KO'd ${relayKo.victimName}${relayKo.stealthStrike ? ' [STEALTH AMBUSH]' : ''}!`
          );
          notifyChange();
        } else {
          if (msg.killerId === localId) localKills += 1;
          const killer = peers.get(msg.killerId);
          if (killer) killer.meta.kills += 1;
          const victim = peers.get(msg.victimId);
          if (victim) {
            victim.meta.deaths += 1;
            victim.deadTimer = 2.2;
            victim.hp = 0;
            victim.plate.redraw(victim.meta.name, 0, victim.meta.color);
            callbacks.onRemoteKO?.({
              x: msg.x ?? victim.x,
              y: msg.y ?? victim.y,
              z: msg.z ?? victim.z,
              yaw: msg.yaw ?? victim.yaw,
              vx: msg.kvx ?? 0,
              vy: msg.kvy ?? 4.5,
              vz: msg.kvz ?? 0,
              color: victim.meta.color,
              showSword: victim.meta.weaponId !== 'bow',
            });
          }
          callbacks.onStatus?.(
            `${msg.killerName || 'Ninja'} KO'd ${msg.victimName || 'Ninja'}${msg.stealthStrike ? ' [STEALTH AMBUSH]' : ''}!`
          );
          notifyChange();
        }
        break;
      }

      case 'ping': {
        if (role === 'host' && senderIdFromHost) {
          guestConns.get(senderIdFromHost)?.send({ type: 'pong', t: msg.t });
        } else if (wsFallback) {
          wsFallback.send(JSON.stringify({ type: 'pong', t: msg.t }));
        }
        break;
      }

      case 'rename': {
        if (role === 'host' && effectiveSender) {
          const p = peers.get(effectiveSender);
          const clean = sanitizeName(msg.name, p?.meta?.name || 'Ninja');
          if (p && clean) {
            p.meta.name = clean;
            p.plate.redraw(p.meta.name, p.hp, p.meta.color);
            const metaMsg = { type: 'peer-meta', id: effectiveSender, meta: p.meta };
            relayFromHost(effectiveSender, metaMsg);
            notifyChange();
          }
        }
        break;
      }

      case 'pong': {
        if (typeof msg.t === 'number') {
          rttMs = Math.max(1, Math.round(performance.now() - msg.t));
          notifyChange();
        }
        break;
      }
    }
  }

  function setupHostPeer(targetRoom) {
    const hostPeerId = `gbp-v1-host-${targetRoom.toLowerCase()}`;
    transportLabel = 'WebRTC Host';
    peer = new Peer(hostPeerId, {
      debug: 0,
      config: { iceServers: ICE_SERVERS },
    });

    peer.on('open', (id) => {
      if (!active) return;
      role = 'host';
      connected = true;
      localId = id;
      localColor = NINJA_COLORS[0];
      localHp = 100;
      nextSlot = 1;
      publishRoomNow();
      callbacks.onStatus?.(`Hosting Room ${roomCode} — share link with a friend!`);
      notifyChange();
    });

    peer.on('connection', (conn) => {
      if (!active) {
        conn.close();
        return;
      }
      const slot = nextSlot++;
      const color = NINJA_COLORS[slot % NINJA_COLORS.length];
      const meta = {
        id: conn.peer,
        name: sanitizeName(conn.metadata?.name, `Ninja-${slot + 1}`),
        color,
        kills: 0,
        deaths: 0,
        beacons: 0,
        weaponId: 'katana',
      };

      conn.on('open', () => {
        if (!active) {
          conn.close();
          return;
        }
        // Snapshot existing room members before adding newcomer
        const existingPeers = [
          {
            id: localId,
            meta: {
              id: localId,
              name: localName,
              color: localColor,
              kills: localKills,
              deaths: localDeaths,
              beacons: callbacks.getLocalBeacons?.() || 0,
              weaponId: callbacks.getLocalWeaponId?.() || 'katana',
            },
            state: callbacks.getLocalSnapshot?.() || null,
          },
        ];
        for (const [pid, p] of peers.entries()) {
          existingPeers.push({
            id: pid,
            meta: p.meta,
            state: {
              x: p.targetX,
              y: p.targetY,
              z: p.targetZ,
              yaw: p.targetYaw,
              hp: p.hp,
              weaponId: p.meta.weaponId,
            },
          });
        }

        guestConns.set(conn.peer, conn);
        createRemotePeer(conn.peer, meta);

        conn.send({
          type: 'welcome',
          id: conn.peer,
          room: roomCode,
          roomName: roomTitle || `${localName}'s Arena`,
          map: callbacks.getLocalMap?.() || 'samurai',
          meta,
          peers: existingPeers,
        });

        relayFromHost(conn.peer, {
          type: 'peer-join',
          id: conn.peer,
          meta,
        });

        callbacks.onStatus?.(`${meta.name} joined your room!`);
        publishRoomNow();
        notifyChange();
      });

      conn.on('data', (data) => handleIncomingPacket(data, conn.peer));

      conn.on('close', () => {
        guestConns.delete(conn.peer);
        const leaving = peers.get(conn.peer);
        if (leaving) {
          callbacks.onStatus?.(`${leaving.meta.name} left the room`);
          removeRemotePeer(conn.peer);
          publishRoomNow();
        }
        relayFromHost(conn.peer, { type: 'peer-leave', id: conn.peer });
      });

      conn.on('error', () => {
        guestConns.delete(conn.peer);
        removeRemotePeer(conn.peer);
      });
    });

    peer.on('error', (err) => {
      if (!active) return;
      if (err.type === 'unavailable-id') {
        // Room already has a host -> cleanly connect as Guest!
        try { peer.destroy(); } catch {}
        peer = null;
        setupGuestPeer(targetRoom);
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        tryLocalWebSocketFallback(targetRoom);
      } else {
        callbacks.onStatus?.(`Multiplayer notice: ${err.type || err.message}`);
        notifyChange();
      }
    });
  }

  function setupGuestPeer(targetRoom) {
    const hostPeerId = `gbp-v1-host-${targetRoom.toLowerCase()}`;
    transportLabel = 'WebRTC Guest';
    peer = new Peer({
      debug: 0,
      config: { iceServers: ICE_SERVERS },
    });

    peer.on('open', () => {
      if (!active) return;
      role = 'guest';
      const conn = peer.connect(hostPeerId, {
        reliable: true,
        metadata: { name: localName },
      });
      hostConn = conn;

      conn.on('data', (data) => handleIncomingPacket(data));
      conn.on('close', () => {
        if (!active) return;
        connected = false;
        clearAllPeers();
        callbacks.onStatus?.(`Host left Room ${roomCode} — click Host/Join to reconnect`);
        notifyChange();
      });
      conn.on('error', () => {
        if (!active) return;
        callbacks.onStatus?.(`Could not reach Host in Room ${roomCode}`);
        notifyChange();
      });
    });

    peer.on('error', (err) => {
      if (!active) return;
      if (err.type === 'peer-unavailable') {
        // Host vanished between check and connect -> promote self to Host!
        try { peer.destroy(); } catch {}
        peer = null;
        setupHostPeer(targetRoom);
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        tryLocalWebSocketFallback(targetRoom);
      } else {
        callbacks.onStatus?.(`Connection error: ${err.type || err.message}`);
        notifyChange();
      }
    });
  }

  function tryLocalWebSocketFallback(targetRoom) {
    const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    const customWsBase = ENV.VITE_WS_URL ? String(ENV.VITE_WS_URL).replace(/\/+$/, '') : '';
    if (!isLocal && !customWsBase) {
      callbacks.onStatus?.('Signaling server unreachable — check internet or set TURN/WS');
      notifyChange();
      return;
    }
    try { peer?.destroy(); } catch {}
    peer = null;
    transportLabel = customWsBase ? 'Relay WS' : 'Local WS';
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const baseUrl = customWsBase || `${proto}//${location.host}/ws`;
    const sep = baseUrl.includes('?') ? '&' : '?';
    const ws = new WebSocket(
      `${baseUrl}${sep}room=${encodeURIComponent(targetRoom)}&name=${encodeURIComponent(localName)}`
    );
    wsFallback = ws;
    ws.addEventListener('open', () => {
      role = 'guest';
      notifyChange();
    });
    ws.addEventListener('message', (ev) => {
      try {
        handleIncomingPacket(JSON.parse(ev.data));
      } catch {}
    });
    ws.addEventListener('close', () => {
      connected = false;
      clearAllPeers();
      notifyChange();
    });
  }

  function buildRoomListing() {
    return {
      code: roomCode,
      hostId: localHostToken,
      roomName: roomTitle || `${localName}'s Arena`,
      hostName: localName,
      map: callbacks.getLocalMap?.() || 'samurai',
      players: peers.size + 1,
      maxPlayers: roomMaxPlayers,
      transport: transportLabel,
    };
  }

  function publishRoomNow() {
    if (!active || !connected || role !== 'host' || !roomIsPublic) return;
    lastPublishedKey = `${roomCode}|${localName}|${callbacks.getLocalMap?.()}|${peers.size + 1}|${roomTitle}`;
    callbacks.roomDirectory?.publishRoom?.(buildRoomListing());
  }

  function unregisterRoomNow(useBeacon = false) {
    if (role !== 'host' || !roomCode || !localHostToken) return;
    callbacks.roomDirectory?.removeRoom?.(roomCode, localHostToken, useBeacon);
  }

  function connect(targetRoom = roomCode, playerName = localName, forceMode = 'auto', options = {}) {
    unregisterRoomNow(false);
    teardownNetwork();
    active = true;
    roomCode = sanitizeRoom(targetRoom);
    localName = sanitizeName(playerName, localName);
    roomTitle = String(options.roomName || `${localName}'s Arena`).replace(/[<>]/g, '').trim().slice(0, 32);
    roomIsPublic = options.isPublic !== false;
    roomMaxPlayers = Math.max(2, Math.min(16, Number(options.maxPlayers) || 6));
    localHostToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    directoryBeatAccum = 0;
    lastPublishedKey = '';
    localStorage.setItem('greybox_ninja_name', localName);
    localHp = 100;
    localInvuln = 0;

    // Update URL query ?room=... cleanly without reloading page so link can be shared
    try {
      const u = new URL(window.location.href);
      u.searchParams.set('room', roomCode);
      window.history.replaceState({}, '', u.toString());
    } catch {}

    callbacks.onStatus?.(`Connecting to Room ${roomCode}...`);
    notifyChange();

    if (forceMode === 'guest') {
      setupGuestPeer(roomCode);
    } else {
      setupHostPeer(roomCode);
    }
  }

  function disconnect() {
    unregisterRoomNow(false);
    active = false;
    localHostToken = '';
    teardownNetwork();
    try {
      const u = new URL(window.location.href);
      if (u.searchParams.has('room')) {
        u.searchParams.delete('room');
        window.history.replaceState({}, '', u.toString());
      }
    } catch {}
    callbacks.onStatus?.('Multiplayer OFF — Solo Parkour Mode');
    notifyChange();
  }

  function setLocalName(next) {
    localName = sanitizeName(next, localName);
    localStorage.setItem('greybox_ninja_name', localName);
    if (connected) {
      if (role === 'host') {
        sendPacket({
          type: 'peer-meta',
          id: localId,
          meta: {
            id: localId,
            name: localName,
            color: localColor,
            kills: localKills,
            deaths: localDeaths,
            beacons: callbacks.getLocalBeacons?.() || 0,
            weaponId: callbacks.getLocalWeaponId?.() || 'katana',
          },
        });
      } else {
        sendPacket({ type: 'rename', name: localName });
      }
    }
    notifyChange();
  }

  function sendSwing(isDashSlash = false) {
    if (!active || !connected) return;
    sendPacket({ type: 'event', event: { kind: 'swing', isDashSlash } });
  }

  function sendEvent(kind, extra = {}) {
    if (!active || !connected) return;
    sendPacket({ type: 'event', event: { kind, ...extra } });
  }

  function applyLocalHit(msg) {
    if (localInvuln > 0 || localHp <= 0) return false;
    const now = performance.now();
    const snap = callbacks.getLocalSnapshot?.() || {};
    const oneWayBias = Math.min(180, (Number(msg.fromPingMs) || rttMs) * 0.5 + 75);
    const inParryRollback =
      localParryStartMs > 0 && now - localParryStartMs <= PARRY_WINDOW_MS + oneWayBias;

    if (inParryRollback) {
      // Rollback-window Perfect Parry: negate all damage and trigger synchronized Clash sparks + hit-stop!
      const clash = {
        type: 'parry-clash',
        x: snap.x ?? 0,
        y: (snap.y ?? 0) + 1.05,
        z: snap.z ?? 0,
        attackerId: msg.fromId,
        defenderId: localId,
        defenderName: localName,
        perfect: true,
        arrowDeflect: !!msg.arrowDeflect,
      };
      sendPacket(clash);
      callbacks.onParryClash?.(clash);
      return true;
    }

    const rawDmg = (Number(msg.damage) || 2) * 18;
    let dmg = msg.stealthStrike ? 100 : Math.min(100, rawDmg);
    let kbScale = 1.0;

    if (localGuarding && !msg.stealthStrike) {
      dmg = Math.max(4, Math.round(dmg * 0.3));
      kbScale = 0.45;
      const clash = {
        type: 'parry-clash',
        x: snap.x ?? 0,
        y: (snap.y ?? 0) + 1.05,
        z: snap.z ?? 0,
        attackerId: msg.fromId,
        defenderId: localId,
        defenderName: localName,
        perfect: false,
      };
      sendPacket(clash);
      callbacks.onParryClash?.(clash);
    }

    localHp = Math.max(0, localHp - dmg);
    callbacks.onLocalDamaged?.({
      fromId: msg.fromId,
      fromName: msg.fromName || 'Enemy Ninja',
      damage: dmg,
      stealthStrike: !!msg.stealthStrike,
      isHeavy: !!msg.isHeavy,
      blocked: localGuarding && !msg.stealthStrike,
      knockbackX: (Number(msg.knockbackX) || 0) * kbScale,
      knockbackY: (Number(msg.knockbackY) || 0) * kbScale,
      knockbackZ: (Number(msg.knockbackZ) || 0) * kbScale,
      ko: localHp <= 0,
    });

    if (localHp <= 0) {
      const killerId = msg.fromId;
      localDeaths += 1;
      localInvuln = 3.8; // 2.2s KO ragdoll + 1.6s spawn protection
      const koPayload = {
        type: 'ko',
        victimId: localId,
        victimName: localName,
        killerId,
        stealthStrike: !!msg.stealthStrike,
        x: snap.x ?? 0,
        y: snap.y ?? 0,
        z: snap.z ?? 0,
        yaw: snap.yaw ?? 0,
        kvx: (snap.vx ?? 0) + (Number(msg.knockbackX) || 0) * 0.9,
        kvy: Math.max(4.5, (Number(msg.knockbackY) || 3) + 2.5),
        kvz: (snap.vz ?? 0) + (Number(msg.knockbackZ) || 0) * 0.9,
      };
      if (role === 'host') {
        const killer = peers.get(killerId);
        if (killer) killer.meta.kills += 1;
        const koMsg = {
          ...koPayload,
          killerName: killer?.meta.name || msg.fromName || 'Ninja',
        };
        sendPacket(koMsg);
        callbacks.onStatus?.(
          `${koMsg.killerName} KO'd ${localName}${msg.stealthStrike ? ' [STEALTH AMBUSH]' : ''}!`
        );
      } else {
        sendPacket(koPayload);
      }
    }
    notifyChange();
    return false;
  }

  function resolvePlayerSlash(px, py, pz, aimX, aimZ, hitRadius, knockback, damage, isHeavy, wasStealth) {
    if (!active || !connected || peers.size === 0) return [];
    const now = performance.now();
    const hits = [];

    for (const p of peers.values()) {
      if (p.deadTimer > 0 || p.hp <= 0) continue;
      const lastHit = hitCooldowns.get(p.id) || 0;
      if (now - lastHit < 280) continue;

      const dx = p.x - px;
      const dz = p.z - pz;
      const dy = p.y - py;
      const dist = Math.hypot(dx, dz);
      if (dist > hitRadius + 0.55 || Math.abs(dy) > 1.9) continue;

      const invD = dist > 0.001 ? 1 / dist : 0;
      const dot = (dx * invD) * aimX + (dz * invD) * aimZ;
      if (dist > 0.85 && dot < -0.1) continue;

      hitCooldowns.set(p.id, now);
      const kbX = (dist > 0.05 ? dx * invD : aimX) * knockback;
      const kbZ = (dist > 0.05 ? dz * invD : aimZ) * knockback;
      const kbY = isHeavy ? 5.2 : 3.2;

      sendPacket({
        type: 'hit',
        targetId: p.id,
        fromId: localId,
        fromName: localName,
        fromColor: localColor,
        fromPingMs: rttMs,
        damage,
        knockbackX: kbX,
        knockbackY: kbY,
        knockbackZ: kbZ,
        stealthStrike: wasStealth,
        isHeavy,
      });

      hits.push({
        peer: p,
        x: p.x,
        y: p.y + 1.0,
        z: p.z,
        finisher: isHeavy || wasStealth,
        stealthKill: wasStealth,
      });
    }

    return hits;
  }

  function fireArrow(arrowData) {
    if (!active || !connected) return;
    sendPacket({
      type: 'fire-arrow',
      ...arrowData,
      shooterId: localId,
      rtt: rttMs,
    });
  }

  function setGuardState(guarding, parryStartMs = 0) {
    localGuarding = !!guarding;
    if (parryStartMs > 0) {
      localParryStartMs = parryStartMs;
    } else if (!localGuarding) {
      localParryStartMs = 0;
    }
  }

  function resolveLagCompensatedArrow({
    x,
    y,
    z,
    aimX,
    aimY = 0,
    aimZ,
    speed = 48,
    hitRadius = 1.15,
    knockback = 11,
    damage = 2,
    isHeavy = false,
    shooterId = localId,
    rewindMs = 0,
    reflected = false,
  }) {
    if (!active || !connected || role !== 'host') return { hits: [], parried: false };
    const now = performance.now();
    const targetTime = now - Math.min(250, Math.max(0, rewindMs));
    const shooter = shooterId === localId ? { meta: { name: localName, color: localColor } } : peers.get(shooterId);
    const shooterName = shooter?.meta?.name || 'Archer';
    const shooterColor = shooter?.meta?.color || '#38e8ff';

    const spawnReflectedArrow = (defenderPos, defenderId) => {
      const targetPos = shooterId === localId ? callbacks.getLocalSnapshot?.() : peers.get(shooterId);
      let rdx = -(aimX || 0);
      let rdy = -(aimY || 0) * 0.5;
      let rdz = -(aimZ || 1);
      if (targetPos) {
        rdx = targetPos.x - defenderPos.x;
        rdy = (targetPos.y + 1.05) - (defenderPos.y + 1.1);
        rdz = targetPos.z - defenderPos.z;
      }
      const rlen = Math.hypot(rdx, rdy, rdz) || 1;
      const sx = defenderPos.x + (rdx / rlen) * 0.9;
      const sy = defenderPos.y + 1.12;
      const sz = defenderPos.z + (rdz / rlen) * 0.9;
      const reflectPayload = {
        type: 'fire-arrow',
        id: defenderId,
        shooterId: defenderId,
        x: sx,
        y: sy,
        z: sz,
        dirX: rdx / rlen,
        dirY: rdy / rlen,
        dirZ: rdz / rlen,
        speed: Math.min(76, Math.max(48, speed * 1.38)),
        damage: Math.max(2, damage + 1),
        knockback: knockback * 1.18,
        color: 0xffe066,
        accentColor: 0xffffff,
        isNova: true,
        reflected: true,
      };
      sendPacket(reflectPayload);
      callbacks.onRemoteArrow?.({
        ...reflectPayload,
        isAuthoritative: true,
        rewindMs: 0,
      });
    };

    const sendHitConfirmation = (hx, hy, hz) => {
      const conf = {
        type: 'hit-confirmed',
        toId: shooterId,
        x: hx,
        y: hy,
        z: hz,
        isHeavy,
      };
      if (shooterId === localId) {
        callbacks.onHitConfirmed?.(conf);
      } else {
        const sc = guestConns.get(shooterId);
        if (sc?.open) sc.send(conf);
        else if (wsFallback?.readyState === WebSocket.OPEN) wsFallback.send(JSON.stringify(conf));
      }
    };

    // 1. Check Host self (when a Guest shot the arrow -> rewind localHistory!)
    if (shooterId !== localId && localHp > 0 && localInvuln <= 0) {
      const rewoundSelf = sampleHistory(localHistory, targetTime) || callbacks.getLocalSnapshot?.();
      if (rewoundSelf) {
        const dx = rewoundSelf.x - x;
        const dz = rewoundSelf.z - z;
        const dy = rewoundSelf.y + 0.9 - y;
        if (dx * dx + dz * dz < hitRadius * hitRadius && Math.abs(dy) < 1.25) {
          const dist = Math.hypot(dx, dz) || 1;
          const parried = applyLocalHit({
            fromId: shooterId,
            fromName: shooterName,
            fromColor: shooterColor,
            fromPingMs: rewindMs * 2,
            damage,
            knockbackX: (dx / dist) * knockback,
            knockbackY: isHeavy ? 5.2 : 3.2,
            knockbackZ: (dz / dist) * knockback,
            stealthStrike: false,
            isHeavy,
            arrowDeflect: !reflected,
          });
          if (parried && !reflected) {
            spawnReflectedArrow(rewoundSelf, localId);
          } else if (!parried) {
            sendHitConfirmation(rewoundSelf.x, rewoundSelf.y + 1.0, rewoundSelf.z);
          }
          return {
            hits: parried ? [] : [{ x: rewoundSelf.x, y: rewoundSelf.y + 1.0, z: rewoundSelf.z, finisher: isHeavy }],
            parried,
          };
        }
      }
    }

    // 2. Check remote peers rewound to shooter's view time (now - RTT/2)
    const hits = [];
    for (const p of peers.values()) {
      if (p.id === shooterId || p.deadTimer > 0 || p.hp <= 0) continue;
      const rewound = sampleHistory(p.worldHistory, targetTime) || { x: p.x, y: p.y, z: p.z, guarding: p.guarding, parryUntil: p.parryUntil };
      const dx = rewound.x - x;
      const dz = rewound.z - z;
      const dy = rewound.y + 0.9 - y;
      if (dx * dx + dz * dz >= hitRadius * hitRadius || Math.abs(dy) >= 1.25) continue;

      if (rewound.guarding && Math.max(p.parryUntil || 0, rewound.parryUntil || 0) >= targetTime) {
        const clash = {
          type: 'parry-clash',
          x: rewound.x,
          y: rewound.y + 1.05,
          z: rewound.z,
          attackerId: shooterId,
          defenderId: p.id,
          defenderName: p.meta.name,
          perfect: true,
          arrowDeflect: !reflected,
        };
        sendPacket(clash);
        callbacks.onParryClash?.(clash);
        if (!reflected) {
          spawnReflectedArrow(rewound, p.id);
        }
        return { hits: [], parried: true };
      }

      const dist = Math.hypot(dx, dz) || 1;
      const hitMsg = {
        type: 'hit',
        targetId: p.id,
        fromId: shooterId,
        fromName: shooterName,
        fromColor: shooterColor,
        fromPingMs: rewindMs * 2,
        damage,
        knockbackX: (dx / dist) * knockback,
        knockbackY: isHeavy ? 5.2 : 3.2,
        knockbackZ: (dz / dist) * knockback,
        stealthStrike: false,
        isHeavy,
      };
      const conn = guestConns.get(p.id);
      if (conn?.open) conn.send(hitMsg);
      else if (wsFallback?.readyState === WebSocket.OPEN) wsFallback.send(JSON.stringify(hitMsg));

      sendHitConfirmation(rewound.x, rewound.y + 1.0, rewound.z);
      hits.push({ peer: p, x: rewound.x, y: rewound.y + 1.0, z: rewound.z, finisher: isHeavy });
      break;
    }

    return { hits, parried: false };
  }

  function step(realDt, localSnapshot) {
    if (localInvuln > 0) {
      localInvuln = Math.max(0, localInvuln - realDt);
    }

    const now = performance.now();
    if (localSnapshot) {
      pushHistorySample(
        localHistory,
        {
          t: now,
          x: localSnapshot.x ?? 0,
          y: localSnapshot.y ?? 0,
          z: localSnapshot.z ?? 0,
          guarding: !!localSnapshot.guarding,
          parryUntil: localParryStartMs > 0 ? localParryStartMs + PARRY_WINDOW_MS : 0,
        },
        1100,
        64
      );
    }

    // Cubic Hermite Entity Interpolation (~58ms buffer) + micro-smoothing + Dead-Reckoning Extrapolation
    const renderTime = now - INTERP_DELAY_MS;
    const microBlend = 1 - Math.exp(-38 * realDt);
    for (const p of peers.values()) {
      const snaps = p.snapshots;
      let tx = p.targetX;
      let ty = p.targetY;
      let tz = p.targetZ;
      let tYaw = p.targetYaw;
      let animVx = p.vx;
      let animVy = p.vy;
      let animVz = p.vz;

      if (snaps && snaps.length >= 2) {
        while (snaps.length > 2 && snaps[1].t < renderTime) {
          snaps.shift();
        }
        const s0 = snaps[0];
        const s1 = snaps[1];
        if (s0 && s1 && renderTime <= s1.t) {
          const spanMs = s1.t - s0.t;
          const spanSec = Math.min(0.15, Math.max(0.001, spanMs * 0.001));
          const alpha = spanMs > 0.001 ? Math.max(0, Math.min(1, (renderTime - s0.t) / spanMs)) : 1;
          tx = hermite(s0.x, s0.vx, s1.x, s1.vx, alpha, spanSec);
          ty = hermite(s0.y, s0.vy, s1.y, s1.vy, alpha, spanSec);
          tz = hermite(s0.z, s0.vz, s1.z, s1.vz, alpha, spanSec);
          tYaw = lerpAngle(s0.yaw, s1.yaw, alpha);
          animVx = s0.vx + (s1.vx - s0.vx) * alpha;
          animVy = s0.vy + (s1.vy - s0.vy) * alpha;
          animVz = s0.vz + (s1.vz - s0.vz) * alpha;
        } else {
          const latest = snaps[snaps.length - 1];
          const extrapSec = Math.min(MAX_EXTRAP_SEC, Math.max(0, (renderTime - latest.t) * 0.001));
          tx = latest.x + latest.vx * extrapSec;
          ty = latest.y + latest.vy * extrapSec * 0.5;
          tz = latest.z + latest.vz * extrapSec;
          tYaw = latest.yaw;
          animVx = latest.vx;
          animVy = latest.vy;
          animVz = latest.vz;
        }
        p.x += (tx - p.x) * microBlend;
        p.y += (ty - p.y) * microBlend;
        p.z += (tz - p.z) * microBlend;
        p.yaw = lerpAngle(p.yaw, tYaw, microBlend);
      } else {
        const posBlend = 1 - Math.exp(-20 * realDt);
        p.x += (p.targetX - p.x) * posBlend;
        p.y += (p.targetY - p.y) * posBlend;
        p.z += (p.targetZ - p.z) * posBlend;
        p.yaw = lerpAngle(p.yaw, p.targetYaw, posBlend);
      }

      p.char.root.position.set(p.x, p.y, p.z);

      if (p.deadTimer > 0) {
        p.deadTimer = Math.max(0, p.deadTimer - realDt);
      }
      const isDead = p.deadTimer > 0 || p.hp <= 0;
      p.char.root.visible = !isDead;
      // Hide nameplate & floor ring when dead OR hidden in grass so PvP grass stealth actually conceals!
      p.plate.sprite.visible = !isDead && !p.hidden;
      p.ring.visible = !isDead && !p.hidden;

      const hSpeed = Math.hypot(animVx, animVz);
      if (p.bowDraw && p.bowDraw.releaseTimer > 0) {
        p.bowDraw.releaseTimer = Math.max(0, p.bowDraw.releaseTimer - realDt);
      }
      p.char.update(realDt, {
        horizSpeed: hSpeed,
        velY: animVy,
        grounded: p.grounded,
        dashing: p.dashing,
        stance: p.stance,
        hidden: p.hidden,
        mode: p.mode,
        hang: p.hang,
        climb: p.climb,
        wallrun: p.wallrun,
        yaw: p.yaw,
        maxRunSpeed: 9.2,
        bowDraw: p.bowDraw,
        guarding: p.guarding,
        parryActive: p.guarding && now <= p.parryUntil,
      });

      const w = WEAPONS[p.meta.weaponId] || WEAPONS.katana;
      if (!isDead && p.dashing) {
        p.afterimageTimer -= realDt;
        if (p.afterimageTimer <= 0) {
          p.afterimageTimer = 0.045;
          vfx.spawnAfterimage(p.x, p.y, p.z, p.yaw, w.dashTrailColor);
          vfx.spawnSparks(p.x, p.y + 0.85, p.z, {
            count: 2,
            color: w.dashTrailColor,
            speed: 2.2,
            up: 0.9,
            life: 0.2,
            scale: 0.85,
          });
        }
      } else if (!isDead && p.mode === 'wallrun' && Math.random() < 0.35) {
        vfx.spawnSparks(p.x, p.y + 0.35, p.z, {
          count: 1,
          color: w.trailColor,
          speed: 2.2,
          up: 1.2,
          life: 0.18,
          scale: 0.75,
        });
      }

      if (!isDead && p.char.isSwinging) {
        p.char.getBladeTipWorldPos(p.bladeTipPos);
        vfx.spawnSparks(p.bladeTipPos.x, p.bladeTipPos.y, p.bladeTipPos.z, {
          count: 1,
          color: p.char.comboStep === 5 ? w.dashTrailColor : w.trailColor,
          speed: 2.2,
          up: 1.1,
          life: 0.16,
          scale: 0.85,
        });
      }
    }

    if (!active || !connected) return;

    // 40 Hz active / 2 Hz idle broadcast + compact packed state + instant flush on transitions
    const metaKey = `${localSnapshot?.weaponId}|${localGuarding}|${!!localSnapshot?.dashing}|${localSnapshot?.mode}|${localSnapshot?.stance}|${!!localSnapshot?.bowDraw?.drawing}|${localHp}`;
    const movedDist = lastSentPos
      ? Math.hypot(
          (localSnapshot?.x ?? 0) - lastSentPos.x,
          (localSnapshot?.y ?? 0) - lastSentPos.y,
          (localSnapshot?.z ?? 0) - lastSentPos.z
        )
      : 99;
    let yawDiff = Math.abs((localSnapshot?.yaw ?? 0) - lastSentYaw);
    if (yawDiff > Math.PI) yawDiff = Math.PI * 2 - yawDiff;
    const isMoving =
      movedDist > 0.003 ||
      yawDiff > 0.004 ||
      Math.hypot(localSnapshot?.vx || 0, localSnapshot?.vy || 0, localSnapshot?.vz || 0) > 0.05 ||
      !!localSnapshot?.dashing ||
      !!localSnapshot?.bowDraw?.drawing ||
      (localSnapshot?.bowDraw?.releaseTimer || 0) > 0;
    const forceFlush = metaKey !== lastSentMetaKey || movedDist > 2.5;
    const interval = isMoving ? 1 / 40 : 0.5;

    sendAccum += realDt;
    if (sendAccum >= interval || forceFlush) {
      sendAccum = 0;
      lastSentMetaKey = metaKey;
      lastSentPos = { x: localSnapshot?.x ?? 0, y: localSnapshot?.y ?? 0, z: localSnapshot?.z ?? 0 };
      lastSentYaw = localSnapshot?.yaw ?? 0;
      sendPacket({
        type: 'state',
        state: packCompactState(localSnapshot || {}, {
          seq: ++localSeq,
          hp: localHp,
          rtt: rttMs,
          guarding: localGuarding,
          parryActive: localGuarding && now - localParryStartMs <= PARRY_WINDOW_MS,
        }),
      });
    }

    // 4s Server Directory heartbeat + instant publish on count/map/name changes while Hosting
    if (role === 'host' && roomIsPublic) {
      directoryBeatAccum += realDt;
      const curKey = `${roomCode}|${localName}|${callbacks.getLocalMap?.()}|${peers.size + 1}|${roomTitle}`;
      if (directoryBeatAccum >= 4.0 || curKey !== lastPublishedKey) {
        directoryBeatAccum = 0;
        publishRoomNow();
      }
    }

    // 0.5 Hz RTT ping measurement
    pingAccum += realDt;
    if (pingAccum >= 2.0) {
      pingAccum = 0;
      if (role === 'guest' && hostConn?.open) {
        hostConn.send({ type: 'ping', t: performance.now() });
      } else if (wsFallback?.readyState === WebSocket.OPEN) {
        wsFallback.send(JSON.stringify({ type: 'ping', t: performance.now() }));
      }
    }
  }

  function getPublicState() {
    const roster = [];
    if (active) {
      roster.push({
        id: localId || 'self',
        name: localName,
        color: localColor,
        hp: localHp,
        kills: localKills,
        deaths: localDeaths,
        beacons: callbacks.getLocalBeacons?.() || 0,
        weaponId: callbacks.getLocalWeaponId?.() || 'katana',
        isSelf: true,
      });
      for (const p of peers.values()) {
        roster.push({
          id: p.id,
          name: p.meta.name,
          color: p.meta.color,
          hp: p.hp,
          kills: p.meta.kills,
          deaths: p.meta.deaths,
          beacons: p.meta.beacons,
          weaponId: p.meta.weaponId,
          isSelf: false,
        });
      }
    }

    return {
      active,
      connected,
      role,
      roomCode,
      transportLabel,
      localName,
      localColor,
      localHp,
      localKills,
      localDeaths,
      peerCount: peers.size,
      rttMs,
      roster,
    };
  }

  return {
    connect,
    disconnect,
    unregisterRoomNow,
    publishRoomNow,
    setLocalName,
    sendSwing,
    sendEvent,
    fireArrow,
    setGuardState,
    resolvePlayerSlash,
    resolveLagCompensatedArrow,
    step,
    getPublicState,
    get isActive() {
      return active;
    },
    get isConnected() {
      return connected;
    },
    get isHost() {
      return role === 'host';
    },
    get localId() {
      return localId;
    },
    get hp() {
      return localHp;
    },
    resetHp() {
      localHp = 100;
      localInvuln = 1.0;
      notifyChange();
    },
  };
}
