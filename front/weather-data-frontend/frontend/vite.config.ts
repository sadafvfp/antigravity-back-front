import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const apiTarget = process.env.VITE_DEV_API_PROXY ?? 'http://127.0.0.1:8002'

export default defineConfig({
  appType: 'spa',
  plugins: [react()],
  server: {
    proxy: {
      '/auth': { target: apiTarget, changeOrigin: true },
      '/accounts': { target: apiTarget, changeOrigin: true },
      '/api': { target: apiTarget, changeOrigin: true },
      '/kwz': { target: apiTarget, changeOrigin: true },
    },
  },
})
