const ROOM_TTL_MS = 12000;
const liveRooms = new Map();

export function sanitizeRoomCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

export function sanitizeText(raw, fallback = '', maxLen = 28) {
  const s = String(raw || '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

export function pruneExpiredRooms(now = Date.now()) {
  for (const [code, room] of liveRooms.entries()) {
    if (!room || now - room.updatedAt > ROOM_TTL_MS) {
      liveRooms.delete(code);
    }
  }
}

export function listLiveRooms(now = Date.now()) {
  pruneExpiredRooms(now);
  return Array.from(liveRooms.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ code, roomName, hostName, map, players, maxPlayers, transport, createdAt, updatedAt }) => ({
      code,
      roomName,
      hostName,
      map,
      players,
      maxPlayers,
      transport,
      createdAt,
      updatedAt,
    }));
}

export function upsertLiveRoom(payload = {}, now = Date.now()) {
  pruneExpiredRooms(now);
  const code = sanitizeRoomCode(payload.code);
  if (!code) return null;

  const existing = liveRooms.get(code);
  const hostId = sanitizeText(payload.hostId, existing?.hostId || code, 48);
  const entry = {
    code,
    hostId,
    roomName: sanitizeText(payload.roomName, `${sanitizeText(payload.hostName, 'Ninja', 16)}'s Arena`, 32),
    hostName: sanitizeText(payload.hostName, 'Ninja', 16),
    map: payload.map === 'greybox' ? 'greybox' : 'samurai',
    players: Math.max(1, Math.min(16, Number(payload.players) || 1)),
    maxPlayers: Math.max(2, Math.min(16, Number(payload.maxPlayers) || 6)),
    transport: sanitizeText(payload.transport, 'WebRTC P2P', 24),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  liveRooms.set(code, entry);
  return entry;
}

export function removeLiveRoom(codeRaw, hostIdRaw = '') {
  const code = sanitizeRoomCode(codeRaw);
  if (!code) return false;
  const existing = liveRooms.get(code);
  if (!existing) return false;
  const hostId = sanitizeText(hostIdRaw, '', 48);
  if (hostId && existing.hostId && existing.hostId !== hostId) {
    return false;
  }
  liveRooms.delete(code);
  return true;
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 16384) raw = raw.slice(0, 16384);
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

/**
 * Shared Node HTTP handler for `/api/rooms` across Vite dev/preview & standalone relay.
 */
export async function handleRoomsHttp(req, res) {
  const url = new URL(req.url || '/api/rooms', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method === 'GET') {
    sendJson(res, 200, { rooms: listLiveRooms() });
    return;
  }

  if (req.method === 'POST') {
    const body = await readJsonBody(req);
    const action = url.searchParams.get('action') || body.action;
    if (action === 'delete') {
      const removed = removeLiveRoom(body.code || url.searchParams.get('code'), body.hostId || url.searchParams.get('hostId'));
      sendJson(res, 200, { ok: true, removed });
      return;
    }
    const entry = upsertLiveRoom(body);
    if (!entry) {
      sendJson(res, 400, { ok: false, error: 'Missing room code' });
      return;
    }
    sendJson(res, 200, { ok: true, room: entry, rooms: listLiveRooms() });
    return;
  }

  if (req.method === 'DELETE') {
    const removed = removeLiveRoom(url.searchParams.get('code'), url.searchParams.get('hostId'));
    sendJson(res, 200, { ok: true, removed });
    return;
  }

  sendJson(res, 405, { ok: false, error: 'Method not allowed' });
}
