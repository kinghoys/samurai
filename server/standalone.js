import http from 'node:http';
import { attachMultiplayerRelay } from './relay.js';

const PORT = Number(process.env.PORT) || 8787;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Greybox Parkour WebSocket Relay OK\n');
});

attachMultiplayerRelay(server, { path: '/ws' });

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Greybox Parkour WS relay listening on :${PORT}/ws`);
});
