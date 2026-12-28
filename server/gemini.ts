import http from 'node:http'
import https from 'node:https'
import type { Readable } from 'node:stream'
import { QUIZ_SCHEMA, SYSTEM } from './quiz.ts'

export interface StoredFile {
  name: string // "files/abc"
  uri: string
  mime: string
}

export class GeminiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function fail(res: Response): Promise<never> {
  const body = await res.text()
  let message = body.slice(0, 300)
  try {
    const json = JSON.parse(body)
    message = (Array.isArray(json) ? json[0] : json).error.message
  } catch {}
  throw new GeminiError(res.status, message)
}

export class Gemini {
  private key: string
  private base: string
  constructor(key: string, base = 'https://generativelanguage.googleapis.com') {
    this.key = key
    this.base = base
  }

  private headers(extra: Record<string, string> = {}) {
    return { 'x-goog-api-key': this.key, 'Content-Type': 'application/json', ...extra }
  }

  /** Streams a file straight through to the Gemini Files API without holding it in memory. */
  async upload(body: Readable, size: number, mime: string): Promise<StoredFile> {
    const start = await fetch(`${this.base}/upload/v1beta/files`, {
      method: 'POST',
      headers: this.headers({
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(size),
        'X-Goog-Upload-Header-Content-Type': mime,
      }),
      body: JSON.stringify({ file: { display_name: 'notes' } }),
      signal: AbortSignal.timeout(30_000),
    })
    if (!start.ok) await fail(start)
    const target = start.headers.get('x-goog-upload-url')
    if (!target) throw new GeminiError(502, 'Gemini did not return an upload address')

    const { status, text } = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      const send = target.startsWith('https:') ? https.request : http.request
      const req = send(
        target,
        {
          method: 'POST',
          headers: { 'Content-Length': size, 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
          timeout: 120_000,
        },
        (res) => {
          let text = ''
          res.setEncoding('utf8')
          res.on('data', (c) => (text += c))
          res.on('end', () => resolve({ status: res.statusCode ?? 502, text }))
          res.on('error', reject)
        },
      )
      req.on('timeout', () => req.destroy(new Error('Upload to Gemini timed out')))
      req.on('error', reject)
      const stop = () => req.destroy(new Error('Visitor cancelled the upload'))
      body.on('aborted', stop)
      body.on('error', stop)
      body.pipe(req)
    })
    if (status !== 200) throw new GeminiError(status, text.slice(0, 300))
    let file = JSON.parse(text).file

    for (let i = 0; file.state === 'PROCESSING' && i < 30; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      const res = await fetch(`${this.base}/v1beta/${file.name}`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) })
      if (!res.ok) await fail(res)
      file = await res.json()
    }
    if (file.state === 'FAILED' || file.state === 'PROCESSING') throw new GeminiError(400, 'Gemini could not process the file')
    return { name: file.name, uri: file.uri, mime }
  }

  async remove(name: string) {
    await fetch(`${this.base}/v1beta/${name}`, { method: 'DELETE', headers: this.headers(), signal: AbortSignal.timeout(15_000) })
  }

  /** Gemini answers 503 during short spikes in demand, so those are worth another try. */
  async generate(model: string, files: StoredFile[], notes: string, instruction: string, waits = [2000, 5000]): Promise<string> {
    for (const wait of waits) {
      try {
        return await this.request(model, files, notes, instruction)
      } catch (err) {
        if (!(err instanceof GeminiError) || err.status !== 503) throw err
        await new Promise((r) => setTimeout(r, wait))
      }
    }
    return this.request(model, files, notes, instruction)
  }

  private async request(model: string, files: StoredFile[], notes: string, instruction: string): Promise<string> {
    const input: object[] = files.map((f) => ({
      type: f.mime.startsWith('image/') ? 'image' : 'document',
      uri: f.uri,
      mime_type: f.mime,
    }))
    if (notes) input.push({ type: 'text', text: `<notes>\n${notes}\n</notes>` })
    input.push({ type: 'text', text: instruction })

    const res = await fetch(`${this.base}/v1beta/interactions`, {
      method: 'POST',
      headers: this.headers({ 'Api-Revision': '2026-05-20' }),
      body: JSON.stringify({
        model,
        input,
        system_instruction: SYSTEM,
        store: false,
        response_format: { type: 'text', mime_type: 'application/json', schema: QUIZ_SCHEMA },
      }),
      signal: AbortSignal.timeout(240_000),
    })
    if (!res.ok) await fail(res)
    const data: any = await res.json()
    return (data.steps ?? [])
      .filter((s: any) => s.type === 'model_output')
      .flatMap((s: any) => s.content ?? [])
      .filter((c: any) => c.type === 'text')
      .map((c: any) => c.text)
      .join('')
  }
}
