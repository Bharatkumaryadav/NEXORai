import { existsSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createApi } from './server/app.ts'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'nexusai-api',
      configureServer(server) {
        if (existsSync('.env')) process.loadEnvFile('.env')
        const api = createApi()
        server.middlewares.use((req, res, next) => void api(req, res).then((done) => done || next(), next))
      },
    },
  ],
  build: { chunkSizeWarningLimit: 900 },
})
