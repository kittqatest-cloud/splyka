import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const target = 'http://localhost:4790'
export default defineConfig({
  plugins: [react()],
  server: { port: 4791, proxy: { '/api': target, '/media': target, '/exports': target } },
  build: { chunkSizeWarningLimit: 1500 },
})
