import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// In development the Vite dev server proxies /api to the Express server, so cookies stay same-origin.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:4000' } },
});
