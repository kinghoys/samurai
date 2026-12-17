import {
  listLiveRooms,
  removeLiveRoom,
  sanitizeRoomCode,
  sanitizeText,
  upsertLiveRoom,
} from '../server/roomRegistry.js';

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const ROOM_HASH_KEY = 'samurai:live-rooms:v1';
const ROOM_TTL_MS = 16000;

async function redisCmd(args) {
  const res = await fetch(`${REDIS_URL.replace(/\/+$/, '')}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`Redis REST HTTP ${res.status}`);
  return res.json();
}

async function listFromStore() {
  if (!REDIS_URL || !REDIS_TOKEN) return listLiveRooms();
  const data = await redisCmd(['HGETALL', ROOM_HASH_KEY]);
  const arr = Array.isArray(data?.result) ? data.result : [];
  const now = Date.now();
  const out = [];
  const staleCodes = [];

  for (let i = 0; i < arr.length; i += 2) {
    const code = arr[i];
    try {
      const room = JSON.parse(arr[i + 1]);
      if (room && now - room.updatedAt <= ROOM_TTL_MS) {
        out.push({
          code: room.code,
          roomName: room.roomName,
          hostName: room.hostName,
          map: room.map,
          players: room.players,
          maxPlayers: room.maxPlayers,
          transport: room.transport,
          createdAt: room.createdAt,
          updatedAt: room.updatedAt,
        });
      } else {
        staleCodes.push(code);
      }
    } catch {
      staleCodes.push(code);
    }
  }
  if (staleCodes.length > 0) {
    redisCmd(['HDEL', ROOM_HASH_KEY, ...staleCodes]).catch(() => {});
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}

async function upsertToStore(payload) {
  if (!REDIS_URL || !REDIS_TOKEN) return upsertLiveRoom(payload);
  const code = sanitizeRoomCode(payload?.code);
  if (!code) return null;
  const now = Date.now();
  const entry = {
    code,
    hostId: sanitizeText(payload.hostId, code, 48),
    roomName: sanitizeText(payload.roomName, `${sanitizeText(payload.hostName, 'Ninja', 16)}'s Arena`, 32),
    hostName: sanitizeText(payload.hostName, 'Ninja', 16),
    map: payload.map === 'greybox' ? 'greybox' : 'samurai',
    players: Math.max(1, Math.min(16, Number(payload.players) || 1)),
    maxPlayers: Math.max(2, Math.min(16, Number(payload.maxPlayers) || 6)),
    transport: sanitizeText(payload.transport, 'WebRTC P2P', 24),
    createdAt: Number(payload.createdAt) || now,
    updatedAt: now,
  };
  await redisCmd(['HSET', ROOM_HASH_KEY, code, JSON.stringify(entry)]);
  return entry;
}

async function removeFromStore(codeRaw, hostIdRaw = '') {
  if (!REDIS_URL || !REDIS_TOKEN) return removeLiveRoom(codeRaw, hostIdRaw);
  const code = sanitizeRoomCode(codeRaw);
  if (!code) return false;
  const hostId = sanitizeText(hostIdRaw, '', 48);
  if (hostId) {
    const cur = await redisCmd(['HGET', ROOM_HASH_KEY, code]);
    if (cur?.result) {
      try {
        const parsed = JSON.parse(cur.result);
        if (parsed.hostId && parsed.hostId !== hostId) return false;
      } catch {}
    }
  }
  await redisCmd(['HDEL', ROOM_HASH_KEY, code]);
  return true;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  try {
    if (req.method === 'GET') {
      const rooms = await listFromStore();
      res.status(200).json({ rooms });
      return;
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};

    if (req.method === 'POST') {
      const action = req.query?.action || body.action;
      if (action === 'delete') {
        const removed = await removeFromStore(body.code || req.query?.code, body.hostId || req.query?.hostId);
        res.status(200).json({ ok: true, removed });
        return;
      }
      const room = await upsertToStore(body);
      if (!room) {
        res.status(400).json({ ok: false, error: 'Missing room code' });
        return;
      }
      res.status(200).json({ ok: true, room });
      return;
    }

    if (req.method === 'DELETE') {
      const removed = await removeFromStore(req.query?.code, req.query?.hostId);
      res.status(200).json({ ok: true, removed });
      return;
    }

    res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err?.message || 'Room registry error' });
  }
}
