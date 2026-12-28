import { QUIZ_SCHEMA, SYSTEM } from './quiz.ts'

export interface StoredFile {
  name: string // "files/abc"
  uri: string
  mime: string
  size: number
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

  /**
   * Opens a one-time upload address for a single file of exactly this size and type.
   * The browser sends the file there itself: the address does not contain the key, and
   * large files never pass through this server (hosts such as Vercel cap request sizes).
   */
  async startUpload(size: number, mime: string, origin: string): Promise<string> {
    const res = await fetch(`${this.base}/upload/v1beta/files`, {
      method: 'POST',
      headers: this.headers({
        ...(origin ? { Origin: origin } : {}),
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(size),
        'X-Goog-Upload-Header-Content-Type': mime,
      }),
      body: JSON.stringify({ file: { display_name: 'notes' } }),
      signal: AbortSignal.timeout(30_000),
    })
    if (!res.ok) await fail(res)
    const url = res.headers.get('x-goog-upload-url')
    if (!url) throw new GeminiError(502, 'Gemini did not return an upload address')
    return url
  }

  /** Looks up an uploaded file, waiting until Gemini has finished processing it. Null when it no longer exists. */
  async file(name: string): Promise<StoredFile | null> {
    for (let i = 0; i < 30; i++) {
      const res = await fetch(`${this.base}/v1beta/${name}`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) })
      if (res.status === 403 || res.status === 404) return null
      if (!res.ok) await fail(res)
      const file: any = await res.json()
      if (file.state === 'ACTIVE') return { name: file.name, uri: file.uri, mime: file.mimeType, size: Number(file.sizeBytes) }
      if (file.state === 'FAILED') break
      await new Promise((r) => setTimeout(r, 1000))
    }
    throw new GeminiError(400, 'Gemini could not process the file')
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
