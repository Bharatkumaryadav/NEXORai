import type { IncomingMessage, ServerResponse } from 'node:http'
import { createApi } from './app.ts'

const MAX_BODY = 2_000_000

/** Runs the API inside a Node server. Returns false for anything outside /api. */
export function nodeApi(env: Record<string, string | undefined> = process.env) {
  const handle = createApi(env)
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    if (!req.url?.startsWith('/api/')) return false
    const chunks: Buffer[] = []
    let size = 0
    try {
      for await (const chunk of req) {
        size += chunk.length
        if (size > MAX_BODY) {
          res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' })
          res.end(JSON.stringify({ error: 'That is too much text. Shorten the notes and try again.' }))
          return true
        }
        chunks.push(chunk)
      }
    } catch {
      return true // the visitor went away
    }
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, String(v))
    // Behind a host's proxy the last X-Forwarded-For entry is the one the proxy added itself.
    const ip =
      (env.TRUST_PROXY === '1' && headers.get('x-forwarded-for')?.split(',').pop()?.trim()) || req.socket.remoteAddress || 'unknown'
    const body = size ? Buffer.concat(chunks) : undefined
    const out = await handle(new Request(new URL(req.url, 'http://localhost'), { method: req.method, headers, body }), ip)
    res.writeHead(out.status, Object.fromEntries(out.headers))
    res.end(await out.text())
    return true
  }
}
