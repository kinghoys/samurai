import http from 'node:http';
import { attachMultiplayerRelay } from './relay.js';
import { handleRoomsHttp } from './roomRegistry.js';

const PORT = Number(process.env.PORT) || 8787;

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.url && req.url.startsWith('/api/rooms')) {
    handleRoomsHttp(req, res);
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Greybox Parkour WebSocket Relay OK\n');
});

attachMultiplayerRelay(server, { path: '/ws' });

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Greybox Parkour WS relay listening on :${PORT}/ws`);
});
