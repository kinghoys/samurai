import { defineConfig } from 'vite';
import { attachMultiplayerRelay } from './server/relay.js';

function multiplayerRelayPlugin() {
  return {
    name: 'greybox-multiplayer-relay',
    configureServer(server) {
      if (server.httpServer) {
        attachMultiplayerRelay(server.httpServer, { path: '/ws' });
      }
    },
    configurePreviewServer(server) {
      if (server.httpServer) {
        attachMultiplayerRelay(server.httpServer, { path: '/ws' });
      }
    },
  };
}

export default defineConfig({
  plugins: [multiplayerRelayPlugin()],
  server: {
    host: true,
  },
});
