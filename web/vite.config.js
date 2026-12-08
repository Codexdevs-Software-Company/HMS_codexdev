import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API = process.env.VITE_DEV_API || 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Same-origin API in development: cookies work without extra CORS setup.
    proxy: {
      '/api': {
        target: API,
        // Keep the browser's Host (e.g. citycare.localhost:5173) so the API knows which clinic it is.
        changeOrigin: false,
        configure: (proxy) => {
          // API not running: answer with a clear message instead of a bare 500.
          proxy.on('error', (err, _req, res) => {
            if (res.headersSent || typeof res.writeHead !== 'function') return;
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `The API server isn't running at ${API}. Start it with "npm run dev" in the server folder and check that terminal for errors (${err.code || err.message}).`, code: 'api_down' }));
          });
        },
      },
    },
  },
});
