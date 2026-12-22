import { defineConfig } from 'vite';
import { attachMultiplayerRelay } from './server/relay.js';
import { handleRoomsHttp } from './server/roomRegistry.js';

function multiplayerRelayPlugin() {
  return {
    name: 'greybox-multiplayer-relay',
    configureServer(server) {
      server.middlewares.use('/api/rooms', handleRoomsHttp);
      if (server.httpServer) {
        attachMultiplayerRelay(server.httpServer, { path: '/ws' });
      }
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/rooms', handleRoomsHttp);
      if (server.httpServer) {
        attachMultiplayerRelay(server.httpServer, { path: '/ws' });
      }
    },
  };
}

export default defineConfig({
  plugins: [multiplayerRelayPlugin()],
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/examples')) return 'vendor-three-addons';
          if (id.includes('node_modules/three')) return 'vendor-three';
          if (id.includes('node_modules/cannon-es')) return 'vendor-physics';
          if (id.includes('node_modules/peerjs')) return 'vendor-net';
        },
      },
    },
  },
  server: {
    host: true,
  },
});
