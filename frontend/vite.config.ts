import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createBackend } from './dev/backend.ts'

const backend = createBackend('127.0.0.1:8080')

export default defineConfig({
  plugins: [react(), tailwindcss(), backend.plugin],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      // Local authentication checks the browser's original Host and Origin.
      '/rpc': backend.proxy,
      '/auth': backend.proxy,
      '/files': backend.proxy,
      '/health': backend.proxy,
      '/live': { ...backend.proxy, ws: true },
      '/oauth': backend.proxy,
      '/mcp': backend.proxy,
      '/.well-known': backend.proxy,
    },
  },
  build: {
    outDir: process.env.MIND_WEB_ROOT || 'dist',
    emptyOutDir: true,
  },
})
