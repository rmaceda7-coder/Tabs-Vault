import react from '@vitejs/plugin-react'
import { alphaTab } from '@coderline/alphatab-vite'
import { defineConfig } from 'vitest/config'

// Set by `tauri android dev` so the phone can reach the dev server over the network.
const host = process.env.TAURI_DEV_HOST

export default defineConfig({
  plugins: [react(), alphaTab()],
  clearScreen: false,
  server: {
    port: 5317,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 5318 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
