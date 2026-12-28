import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { nodeApi } from './node.ts'

if (existsSync('.env')) process.loadEnvFile('.env')

const root = path.resolve(import.meta.dirname, '../dist')
const port = Number(process.env.PORT) || 3000
const api = nodeApi()
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon',
}
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://generativelanguage.googleapis.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
}

const server = http.createServer(async (req, res) => {
  if (await api(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end()
  let file: string
  try {
    file = path.join(root, path.normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!)))
  } catch {
    return void res.writeHead(400).end()
  }
  if (file !== root && !file.startsWith(root + path.sep)) return void res.writeHead(403).end()
  if (file === root || file === root + path.sep) file = path.join(root, 'index.html')
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return void res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
  res.writeHead(200, {
    ...SECURITY,
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') return void res.end()
  createReadStream(file).pipe(res)
})
server.listen(port, () => {
  console.log(`NEXUSai is running at http://localhost:${port}`)
  if (!process.env.GEMINI_API_KEY) console.warn('GEMINI_API_KEY is not set, so quizzes cannot be generated yet.')
})
