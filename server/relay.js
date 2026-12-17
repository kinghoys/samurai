import { WebSocketServer, WebSocket } from 'ws';
import { removeLiveRoom } from './roomRegistry.js';

const NINJA_COLORS = [
  '#38e8ff', // Cyan
  '#ff5a5f', // Crimson
  '#4ce88a', // Emerald
  '#c77dff', // Violet
  '#ffd166', // Gold
  '#ff7eb6', // Sakura
];

/**
 * Attaches a lightweight WebSocket room relay onto an HTTP server at `/ws`.
 * Leaves Vite HMR and all other upgrade paths untouched.
 */
export function attachMultiplayerRelay(httpServer, { path = '/ws' } = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });
  const rooms = new Map(); // roomCode -> Map<id, { ws, meta, lastState }>
  let nextPlayerNum = 1;

  function getRoom(roomCode) {
    let room = rooms.get(roomCode);
    if (!room) {
      room = new Map();
      rooms.set(roomCode, room);
    }
    return room;
  }

  function broadcast(room, senderId, payload) {
    const raw = JSON.stringify(payload);
    for (const [id, client] of room.entries()) {
      if (id === senderId) continue;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(raw);
      }
    }
  }

  function send(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      pathname = url.pathname;
    } catch {
      return;
    }
    if (pathname !== path) return;

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    if (url.searchParams.get('role') === 'host-watch') {
      const watchCode = url.searchParams.get('code') || '';
      const watchHostId = url.searchParams.get('hostId') || '';
      ws.on('close', () => {
        removeLiveRoom(watchCode, watchHostId);
      });
      return;
    }
    const rawRoom = (url.searchParams.get('room') || 'ARENA-1')
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 18);
    const roomCode = rawRoom || 'ARENA-1';

    const id = `ninja-${nextPlayerNum++}`;
    const numMatch = id.match(/\d+/);
    const num = numMatch ? Number(numMatch[0]) : 1;
    const rawName = (url.searchParams.get('name') || `Ninja-${num}`)
      .replace(/[<>]/g, '')
      .trim()
      .slice(0, 18);
    const name = rawName || `Ninja-${num}`;
    const color = NINJA_COLORS[(num - 1) % NINJA_COLORS.length];

    const room = getRoom(roomCode);
    const meta = {
      id,
      name,
      color,
      kills: 0,
      deaths: 0,
      beacons: 0,
      weaponId: 'katana',
    };

    const existingPeers = [];
    for (const [peerId, peer] of room.entries()) {
      existingPeers.push({
        id: peerId,
        meta: peer.meta,
        state: peer.lastState || null,
      });
    }

    room.set(id, { ws, meta, lastState: null });

    send(ws, {
      type: 'welcome',
      id,
      room: roomCode,
      meta,
      peers: existingPeers,
    });

    broadcast(room, id, {
      type: 'peer-join',
      id,
      meta,
    });

    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      const self = room.get(id);
      if (!self) return;

      switch (msg.type) {
        case 'ping':
          send(ws, { type: 'pong', t: msg.t });
          break;

        case 'state':
          self.lastState = msg.state;
          if (msg.state?.weaponId) self.meta.weaponId = msg.state.weaponId;
          if (typeof msg.state?.beacons === 'number') self.meta.beacons = msg.state.beacons;
          broadcast(room, id, {
            type: 'state',
            id,
            state: msg.state,
          });
          break;

        case 'event':
          broadcast(room, id, {
            type: 'event',
            id,
            event: msg.event,
          });
          break;

        case 'fire-arrow':
          broadcast(room, id, {
            ...msg,
            type: 'fire-arrow',
            shooterId: id,
          });
          break;

        case 'parry-clash':
          broadcast(room, null, {
            ...msg,
            type: 'parry-clash',
          });
          break;

        case 'hit-confirmed': {
          const shooter = msg.toId ? room.get(msg.toId) : null;
          if (shooter && shooter.ws.readyState === WebSocket.OPEN) {
            send(shooter.ws, msg);
          }
          break;
        }

        case 'hit': {
          const target = room.get(msg.targetId);
          if (target && target.ws.readyState === WebSocket.OPEN) {
            send(target.ws, {
              type: 'hit',
              fromId: id,
              fromName: self.meta.name,
              fromColor: self.meta.color,
              fromPingMs: Number(msg.fromPingMs) || 0,
              damage: Number(msg.damage) || 25,
              knockbackX: Number(msg.knockbackX) || 0,
              knockbackY: Number(msg.knockbackY) || 0,
              knockbackZ: Number(msg.knockbackZ) || 0,
              stealthStrike: !!msg.stealthStrike,
              isHeavy: !!msg.isHeavy,
            });
          }
          break;
        }

        case 'ko': {
          self.meta.deaths += 1;
          const killer = msg.killerId ? room.get(msg.killerId) : null;
          if (killer && killer !== self) {
            killer.meta.kills += 1;
          }
          broadcast(room, null, {
            type: 'ko',
            victimId: id,
            victimName: self.meta.name,
            killerId: killer ? msg.killerId : null,
            killerName: killer ? killer.meta.name : null,
            stealthStrike: !!msg.stealthStrike,
            x: msg.x ?? 0,
            y: msg.y ?? 0,
            z: msg.z ?? 0,
            yaw: msg.yaw ?? 0,
            kvx: msg.kvx ?? 0,
            kvy: msg.kvy ?? 4.5,
            kvz: msg.kvz ?? 0,
            scores: Array.from(room.values()).map((c) => ({
              id: c.meta.id,
              kills: c.meta.kills,
              deaths: c.meta.deaths,
            })),
          });
          break;
        }

        case 'rename': {
          const clean = String(msg.name || '')
            .replace(/[<>]/g, '')
            .trim()
            .slice(0, 18);
          if (clean) {
            self.meta.name = clean;
            broadcast(room, null, {
              type: 'peer-meta',
              id,
              meta: self.meta,
            });
          }
          break;
        }
      }
    });

    ws.on('close', () => {
      room.delete(id);
      if (room.size === 0) {
        rooms.delete(roomCode);
      } else {
        broadcast(room, id, { type: 'peer-leave', id });
      }
    });
  });

  return { wss, rooms };
}
