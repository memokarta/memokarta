import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const target = 'http://127.0.0.1:8080'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    proxy: {
      '/rpc': target,
      '/auth': target,
      '/files': target,
      '/live': { target, ws: true },
      '/oauth': target,
      '/mcp': target,
      '/.well-known': target,
    },
  },
  build: {
    outDir: process.env.MIND_WEB_ROOT || 'dist',
    emptyOutDir: true,
  },
})
