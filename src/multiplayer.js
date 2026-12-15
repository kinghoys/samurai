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

/**
 * Vercel-compatible Multiplayer System:
 * Uses WebRTC P2P DataChannels via PeerJS Cloud signaling + public STUN servers,
 * with a deterministic Room Host Relay (`gbp-v1-host-<ROOM>`) so 2+ friends across
 * different states can connect with a single Room Code or `?room=` link with zero backend server.
 */
export function createMultiplayerSystem(scene, vfx, callbacks = {}) {
  let active = false;
  let connected = false;
  let role = 'offline'; // 'host' | 'guest' | 'offline'
  let roomCode = 'ARENA1';
  let transportLabel = 'WebRTC P2P';

  let localId = '';
  let localName = localStorage.getItem('greybox_ninja_name') || `Ninja-${Math.floor(10 + Math.random() * 89)}`;
  let localColor = NINJA_COLORS[0];
  let localHp = 100;
  let localKills = 0;
  let localDeaths = 0;
  let localInvuln = 0;
  let rttMs = 0;

  let peer = null;
  let hostConn = null; // guest -> host connection
  const guestConns = new Map(); // host only: peerId -> DataConnection
  const peers = new Map(); // peerId -> remote avatar & synced state
  const hitCooldowns = new Map(); // peerId -> timestamp ms
  let nextSlot = 1;

  // Fallback WS if WebRTC cloud signaling cannot be reached on localhost
  let wsFallback = null;

  let sendAccum = 0;
  let pingAccum = 0;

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
      // Host broadcasts directly to all connected guests
      for (const conn of guestConns.values()) {
        if (conn.open) {
          conn.send(packet);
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

    p.targetX = st.x ?? p.targetX;
    p.targetY = st.y ?? p.targetY;
    p.targetZ = st.z ?? p.targetZ;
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
    const prevHp = p.hp;
    const prevBeacons = p.meta.beacons;
    p.bowDraw = st.bowDraw || null;
    p.hp = typeof st.hp === 'number' ? st.hp : p.hp;
    if (typeof st.hp === 'number' && st.hp > 0 && p.deadTimer > 0 && p.deadTimer < 2.0) {
      p.deadTimer = 0;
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
        if (localInvuln > 0 || localHp <= 0) break;

        const baseDmg = (Number(msg.damage) || 2) * 18;
        const dmg = msg.stealthStrike ? 100 : Math.min(100, baseDmg);
        localHp = Math.max(0, localHp - dmg);
        callbacks.onLocalDamaged?.({
          fromId: msg.fromId || effectiveSender,
          fromName: msg.fromName || 'Enemy Ninja',
          damage: dmg,
          stealthStrike: !!msg.stealthStrike,
          isHeavy: !!msg.isHeavy,
          knockbackX: Number(msg.knockbackX) || 0,
          knockbackY: Number(msg.knockbackY) || 0,
          knockbackZ: Number(msg.knockbackZ) || 0,
          ko: localHp <= 0,
        });

        if (localHp <= 0) {
          const killerId = msg.fromId || effectiveSender;
          localDeaths += 1;
          localInvuln = 3.8; // 2.2s KO ragdoll + 1.6s spawn protection
          const snap = callbacks.getLocalSnapshot?.() || {};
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
          meta,
          peers: existingPeers,
        });

        relayFromHost(conn.peer, {
          type: 'peer-join',
          id: conn.peer,
          meta,
        });

        callbacks.onStatus?.(`${meta.name} joined your room!`);
        notifyChange();
      });

      conn.on('data', (data) => handleIncomingPacket(data, conn.peer));

      conn.on('close', () => {
        guestConns.delete(conn.peer);
        const leaving = peers.get(conn.peer);
        if (leaving) {
          callbacks.onStatus?.(`${leaving.meta.name} left the room`);
          removeRemotePeer(conn.peer);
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
    if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      callbacks.onStatus?.('Signaling server unreachable — check internet connection');
      notifyChange();
      return;
    }
    try { peer?.destroy(); } catch {}
    peer = null;
    transportLabel = 'Local WS';
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(
      `${proto}//${location.host}/ws?room=${encodeURIComponent(targetRoom)}&name=${encodeURIComponent(localName)}`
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

  function connect(targetRoom = roomCode, playerName = localName, forceMode = 'auto') {
    teardownNetwork();
    active = true;
    roomCode = sanitizeRoom(targetRoom);
    localName = sanitizeName(playerName, localName);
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
    active = false;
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

  function step(realDt, localSnapshot) {
    if (localInvuln > 0) {
      localInvuln = Math.max(0, localInvuln - realDt);
    }

    // Update & interpolate remote avatars
    const posBlend = 1 - Math.exp(-16 * realDt);
    for (const p of peers.values()) {
      p.x += (p.targetX - p.x) * posBlend;
      p.y += (p.targetY - p.y) * posBlend;
      p.z += (p.targetZ - p.z) * posBlend;

      // Shortest angular interpolation for yaw
      let dyaw = p.targetYaw - p.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      p.yaw += dyaw * posBlend;

      p.char.root.position.set(p.x, p.y, p.z);

      if (p.deadTimer > 0) {
        p.deadTimer = Math.max(0, p.deadTimer - realDt);
      }
      const isDead = p.deadTimer > 0 || p.hp <= 0;
      p.char.root.visible = !isDead;
      // Hide nameplate & floor ring when dead OR hidden in grass so PvP grass stealth actually conceals!
      p.plate.sprite.visible = !isDead && !p.hidden;
      p.ring.visible = !isDead && !p.hidden;

      const hSpeed = Math.hypot(p.vx, p.vz);
      if (p.bowDraw && p.bowDraw.releaseTimer > 0) {
        p.bowDraw.releaseTimer = Math.max(0, p.bowDraw.releaseTimer - realDt);
      }
      p.char.update(realDt, {
        horizSpeed: hSpeed,
        velY: p.vy,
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
      });

      if (p.char.isSwinging) {
        p.char.getBladeTipWorldPos(p.bladeTipPos);
        const w = WEAPONS[p.meta.weaponId] || WEAPONS.katana;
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

    // 24 Hz local state broadcast
    sendAccum += realDt;
    if (sendAccum >= 1 / 24) {
      sendAccum = 0;
      sendPacket({
        type: 'state',
        state: {
          ...localSnapshot,
          hp: localHp,
        },
      });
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
    setLocalName,
    sendSwing,
    sendEvent,
    resolvePlayerSlash,
    step,
    getPublicState,
    get isActive() {
      return active;
    },
    get isConnected() {
      return connected;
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
