import { Peer } from 'peerjs';

const LOBBY_PEER_ID = 'gbp-v1-global-lobby';
const LOBBY_TTL_MS = 16000;
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

/**
 * Live Server Rooms Directory:
 * - Primary: REST `/api/rooms` (Vite middleware locally, standalone WS relay, or Vercel Serverless + optional KV)
 * - Cross-state Vercel P2P fallback: when deployed online, also syncs rooms across a lightweight
 *   PeerJS global lobby slot (`gbp-v1-global-lobby`) so rooms remain visible even without Redis env vars.
 */
export function createRoomDirectory() {
  const isLocalHost =
    typeof location !== 'undefined' &&
    (location.hostname === 'localhost' || location.hostname === '127.0.0.1');

  const p2pRooms = new Map();
  let lobbyPeer = null;
  let lobbyRole = 'idle'; // 'idle' | 'coordinator' | 'client'
  let lobbyConn = null;
  let hostWatchWs = null;
  let hostWatchKey = '';
  let lastHostedRoom = null;
  let reconnectTimer = null;
  let onRoomsUpdated = null;

  function openHostWatchSocket(code, hostId) {
    if (!isLocalHost || typeof WebSocket === 'undefined' || !code || !hostId) return;
    const key = `${code}|${hostId}`;
    if (hostWatchKey === key && hostWatchWs && hostWatchWs.readyState <= WebSocket.OPEN) return;
    closeHostWatchSocket();
    hostWatchKey = key;
    try {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      hostWatchWs = new WebSocket(
        `${proto}//${location.host}/ws?role=host-watch&code=${encodeURIComponent(code)}&hostId=${encodeURIComponent(hostId)}`
      );
      hostWatchWs.addEventListener('error', () => {});
    } catch {
      hostWatchWs = null;
      hostWatchKey = '';
    }
  }

  function closeHostWatchSocket() {
    hostWatchKey = '';
    if (hostWatchWs) {
      try { hostWatchWs.close(); } catch {}
      hostWatchWs = null;
    }
  }

  function pruneMap(now = Date.now()) {
    for (const [code, room] of p2pRooms.entries()) {
      if (!room || now - room.updatedAt > LOBBY_TTL_MS) {
        p2pRooms.delete(code);
      }
    }
  }

  function mergeRooms(restList = [], p2pList = []) {
    const merged = new Map();
    const now = Date.now();
    for (const r of p2pList) {
      if (!r?.code || now - (r.updatedAt || now) > LOBBY_TTL_MS) continue;
      merged.set(r.code, r);
    }
    for (const r of restList) {
      if (!r?.code) continue;
      const prev = merged.get(r.code);
      if (!prev || (r.updatedAt || 0) >= (prev.updatedAt || 0)) {
        merged.set(r.code, r);
      }
    }
    return Array.from(merged.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function ensureP2PLobby() {
    if (isLocalHost || lobbyPeer) return;
    lobbyRole = 'client';
    try {
      lobbyPeer = new Peer(LOBBY_PEER_ID, {
        debug: 0,
        config: { iceServers: ICE_SERVERS },
      });
    } catch {
      lobbyPeer = null;
      lobbyRole = 'idle';
      return;
    }

    lobbyPeer.on('open', () => {
      lobbyRole = 'coordinator';
      if (lastHostedRoom) {
        p2pRooms.set(lastHostedRoom.code, { ...lastHostedRoom, updatedAt: Date.now() });
      }
    });

    lobbyPeer.on('connection', (conn) => {
      conn.on('open', () => {
        pruneMap();
        conn.send({ type: 'rooms-sync', rooms: Array.from(p2pRooms.values()) });
      });
      conn.on('data', (msg) => {
        if (!msg || typeof msg.type !== 'string') return;
        if (msg.type === 'room-upsert' && msg.room?.code) {
          p2pRooms.set(msg.room.code, { ...msg.room, updatedAt: Date.now() });
          onRoomsUpdated?.();
        } else if (msg.type === 'room-remove' && msg.code) {
          const cur = p2pRooms.get(msg.code);
          if (!cur || !msg.hostId || !cur.hostId || cur.hostId === msg.hostId) {
            p2pRooms.delete(msg.code);
            onRoomsUpdated?.();
          }
        } else if (msg.type === 'rooms-get') {
          pruneMap();
          conn.send({ type: 'rooms-sync', rooms: Array.from(p2pRooms.values()) });
        }
      });
    });

    lobbyPeer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        try { lobbyPeer?.destroy(); } catch {}
        lobbyPeer = new Peer({ debug: 0, config: { iceServers: ICE_SERVERS } });
        lobbyRole = 'client';
        lobbyPeer.on('open', () => connectToLobbyCoordinator());
        lobbyPeer.on('error', () => {});
      }
    });
  }

  function connectToLobbyCoordinator() {
    if (!lobbyPeer || lobbyRole !== 'client') return;
    if (lobbyConn?.open) return;
    const conn = lobbyPeer.connect(LOBBY_PEER_ID, { reliable: true });
    lobbyConn = conn;
    conn.on('open', () => {
      if (lastHostedRoom) {
        conn.send({ type: 'room-upsert', room: lastHostedRoom });
      }
      conn.send({ type: 'rooms-get' });
    });
    conn.on('data', (msg) => {
      if (msg?.type === 'rooms-sync' && Array.isArray(msg.rooms)) {
        p2pRooms.clear();
        for (const r of msg.rooms) {
          if (r?.code) p2pRooms.set(r.code, r);
        }
        onRoomsUpdated?.();
      }
    });
    conn.on('close', () => {
      lobbyConn = null;
      if (lastHostedRoom && !reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          try { lobbyPeer?.destroy(); } catch {}
          lobbyPeer = null;
          ensureP2PLobby();
        }, 1200);
      }
    });
    conn.on('error', () => {
      lobbyConn = null;
    });
  }

  async function publishRoom(room) {
    if (!room?.code) return;
    const entry = {
      ...room,
      updatedAt: Date.now(),
    };
    lastHostedRoom = entry;
    openHostWatchSocket(entry.code, entry.hostId);

    if (!isLocalHost) {
      ensureP2PLobby();
      if (lobbyRole === 'coordinator') {
        p2pRooms.set(entry.code, entry);
      } else if (lobbyConn?.open) {
        lobbyConn.send({ type: 'room-upsert', room: entry });
      }
    }

    try {
      await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
      });
    } catch {}
  }

  async function removeRoom(code, hostId = '', useBeacon = false) {
    if (!code) return;
    lastHostedRoom = null;
    p2pRooms.delete(code);
    closeHostWatchSocket();

    if (!isLocalHost) {
      if (lobbyRole === 'coordinator') {
        p2pRooms.delete(code);
      } else if (lobbyConn?.open) {
        try {
          lobbyConn.send({ type: 'room-remove', code, hostId });
        } catch {}
      }
    }

    const deleteUrl = `/api/rooms?action=delete&code=${encodeURIComponent(code)}&hostId=${encodeURIComponent(hostId)}`;
    const payload = JSON.stringify({ action: 'delete', code, hostId });
    if (useBeacon && typeof navigator !== 'undefined' && navigator.sendBeacon) {
      try {
        // Use plain string (text/plain) — application/json Blobs are blocked by Chromium sendBeacon rules!
        navigator.sendBeacon(deleteUrl, payload);
      } catch {}
    }

    try {
      await fetch(`/api/rooms?code=${encodeURIComponent(code)}&hostId=${encodeURIComponent(hostId)}`, {
        method: 'DELETE',
        keepalive: true,
      });
    } catch {}
  }

  async function fetchRooms() {
    if (!isLocalHost) {
      ensureP2PLobby();
      if (lobbyConn?.open) {
        try { lobbyConn.send({ type: 'rooms-get' }); } catch {}
      }
    }

    let restRooms = [];
    try {
      const res = await fetch('/api/rooms', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.rooms)) {
          restRooms = data.rooms;
        }
      }
    } catch {}

    pruneMap();
    return mergeRooms(restRooms, Array.from(p2pRooms.values()));
  }

  function setUpdateListener(fn) {
    onRoomsUpdated = typeof fn === 'function' ? fn : null;
  }

  return {
    publishRoom,
    removeRoom,
    fetchRooms,
    setUpdateListener,
  };
}
