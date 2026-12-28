import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  extensionOf, LANGUAGES, MAX_FILES, MAX_QUESTIONS, MAX_TEXT_CHARS, MAX_TOTAL_BYTES, MIN_QUESTIONS, UPLOAD_TYPES,
  type Difficulty, type Model, type SiteConfig,
} from '../shared/files.ts'
import { Gemini, GeminiError, type StoredFile } from './gemini.ts'
import { DailyLimit, HourlyLimit } from './limits.ts'
import { instruction, parseQuiz } from './quiz.ts'

const MODELS: Model[] = [
  { id: 'gemini-helium', name: 'Gemini Helium', note: 'Fast and accurate' },
  { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen', note: 'Quick, for everyday notes' },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', note: 'Lightest, for short notes' },
  { id: 'gemini-4-neon', name: 'Gemini Neon', note: 'For complex material' },
  { id: 'gemini-4-carbon', name: 'Gemini Carbon', note: 'Deepest reasoning, slowest' },
]
const DEFAULT_MODELS = 'gemini-helium,gemini-4-hydrogen,gemini-3.5-flash-lite'
const FILE_LIFETIME = 30 * 60_000

class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = '') {
    super(message)
    this.status = status
    this.code = code
  }
}

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value)
  return value && Number.isInteger(n) && n >= 0 ? n : fallback
}

async function readJson(req: IncomingMessage, max: number): Promise<any> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > max) throw new HttpError(413, 'That is too much text. Shorten the notes and try again.')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'The request was not valid.')
  }
}

/** Turns upstream failures into messages a visitor can act on. Details stay in the server log. */
function friendly(err: unknown): HttpError {
  if (err instanceof HttpError) return err
  if (err instanceof GeminiError) {
    console.error(`[gemini ${err.status}] ${err.message}`)
    if (err.status === 401 || err.status === 403 || /api key/i.test(err.message))
      return new HttpError(503, 'NEXUSai is not connected to Gemini right now. Please try again later.')
    if (err.status === 429) return new HttpError(429, 'Gemini is at its limit right now. Wait a minute, or choose another model.')
    if (err.status === 503) return new HttpError(503, 'This Gemini model is very busy right now. Choose another model, or try again in a minute.')
    if (err.status === 404) return new HttpError(400, 'That model is not available right now. Choose another one.')
    if (err.status === 400)
      return new HttpError(422, 'Gemini could not read these notes. Check that no file is damaged, password-protected or over 1,000 pages.')
    return new HttpError(502, 'Gemini is having trouble. Try again in a minute, or choose another model.')
  }
  console.error(err)
  if ((err as Error)?.name === 'TimeoutError')
    return new HttpError(504, 'Gemini took too long. Try fewer questions, a smaller file or a faster model.')
  return new HttpError(502, 'Something went wrong while making the quiz. Please try again.')
}

export function createApi(env: Record<string, string | undefined> = process.env) {
  const key = env.GEMINI_API_KEY?.trim()
  const gemini = key ? new Gemini(key, env.GEMINI_BASE_URL || undefined) : null
  const allowed = (env.GEMINI_MODELS || DEFAULT_MODELS).split(',').map((s) => s.trim()).filter(Boolean)
  const models = allowed.map((id) => MODELS.find((m) => m.id === id) ?? { id, name: id, note: '' })
  const perHour = positive(env.QUIZZES_PER_HOUR, 5)
  const quizzes = new HourlyLimit(perHour)
  const uploads = new HourlyLimit(perHour * MAX_FILES)
  const daily = new DailyLimit(positive(env.QUIZZES_PER_DAY, 100))
  const files = new Map<string, StoredFile & { size: number; owner: string; expires: number }>()

  const sweep = setInterval(() => {
    quizzes.sweep()
    uploads.sweep()
    for (const [id, f] of files) {
      if (f.expires > Date.now()) continue
      files.delete(id)
      // Google also deletes every upload itself after 48 hours.
      gemini?.remove(f.name).catch((e) => console.error('Could not delete a file from Gemini:', e.message))
    }
  }, 60_000)
  sweep.unref()

  // Behind a host's proxy the last X-Forwarded-For entry is the one the proxy added itself.
  const visitor = (req: IncomingMessage) =>
    (env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim()) ||
    req.socket.remoteAddress ||
    'unknown'

  const remaining = (ip: string) => Math.min(quizzes.remaining(ip), daily.remaining())

  function assertOpen(ip: string) {
    if (!gemini) throw new HttpError(503, 'NEXUSai is not connected to Gemini yet. The site owner needs to add an API key.')
    if (!daily.remaining()) throw new HttpError(429, 'NEXUSai has reached its limit for today. Come back tomorrow.')
    if (!quizzes.remaining(ip)) throw new HttpError(429, `You can make ${perHour} quizzes an hour. Try again a little later.`)
    return gemini
  }

  async function upload(req: IncomingMessage) {
    const ip = visitor(req)
    const client = assertOpen(ip)
    let name = ''
    try {
      name = decodeURIComponent(String(req.headers['x-file-name'] ?? ''))
    } catch {}
    const mime = UPLOAD_TYPES[extensionOf(name)]
    if (!mime) throw new HttpError(415, 'That file type is not supported.')
    const size = Number(req.headers['content-length'])
    if (!Number.isInteger(size) || size <= 0) throw new HttpError(411, 'That file is empty.')
    if (size > MAX_TOTAL_BYTES) throw new HttpError(413, 'Files can be up to 50 MB in total.')
    if (!uploads.take(ip)) throw new HttpError(429, 'Too many uploads. Try again a little later.')
    const stored = await client.upload(req, size, mime)
    const id = randomUUID()
    files.set(id, { ...stored, size, owner: ip, expires: Date.now() + FILE_LIFETIME })
    return { id }
  }

  async function quiz(req: IncomingMessage) {
    const ip = visitor(req)
    const client = assertOpen(ip)
    const body = await readJson(req, MAX_TEXT_CHARS * 4 + 10_000)
    const { model, difficulty, count, language = '' } = body ?? {}
    const chosenLanguage = LANGUAGES.find(([code]) => code === language)
    const notes = typeof body?.notes === 'string' ? body.notes.trim() : ''
    const ids: unknown[] = Array.isArray(body?.files) ? [...new Set(body.files)] : []

    if (!allowed.includes(model)) throw new HttpError(400, 'Choose one of the listed models.')
    if (!['easy', 'medium', 'hard'].includes(difficulty)) throw new HttpError(400, 'Choose a difficulty level.')
    if (language !== '' && !chosenLanguage) throw new HttpError(400, 'Choose one of the listed languages.')
    if (!Number.isInteger(count) || count < MIN_QUESTIONS || count > MAX_QUESTIONS)
      throw new HttpError(400, `Choose between ${MIN_QUESTIONS} and ${MAX_QUESTIONS} questions.`)
    if (notes.length > MAX_TEXT_CHARS) throw new HttpError(413, 'That is too much text. Shorten the notes and try again.')
    if (ids.length > MAX_FILES) throw new HttpError(400, `Add up to ${MAX_FILES} files.`)
    if (!ids.length && !notes) throw new HttpError(400, 'Add a file or paste some notes first.')

    const chosen = ids.map((id) => {
      const f = files.get(String(id))
      if (!f || f.owner !== ip || f.expires < Date.now()) throw new HttpError(410, 'Your files have expired. Please try again.', 'expired')
      return f
    })
    if (chosen.reduce((sum, f) => sum + f.size, 0) > MAX_TOTAL_BYTES) throw new HttpError(413, 'Files can be up to 50 MB in total.')

    if (!quizzes.take(ip)) throw new HttpError(429, `You can make ${perHour} quizzes an hour. Try again a little later.`)
    if (!daily.take()) {
      quizzes.refund(ip)
      throw new HttpError(429, 'NEXUSai has reached its limit for today. Come back tomorrow.')
    }
    let raw: string
    try {
      raw = await client.generate(model, chosen, notes, instruction(count, difficulty as Difficulty, chosenLanguage?.[1]))
    } catch (err) {
      // Gemini refused the request, so it does not count against anyone's limit.
      if (err instanceof GeminiError) {
        quizzes.refund(ip)
        daily.refund()
      }
      throw err
    }
    const result = parseQuiz(raw, count)
    if (!result) throw new HttpError(502, 'Gemini could not make questions from these notes. Try adding more detail or another model.')
    return { ...result, remaining: remaining(ip) }
  }

  /** Handles /api/* and returns false for anything else. */
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const path = (req.url ?? '').split('?')[0]
    if (!path?.startsWith('/api/')) return false
    const send = (status: number, data: object) => {
      if (res.headersSent || res.destroyed) return
      const unread = !req.complete
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...(unread ? { Connection: 'close' } : {}),
      })
      res.end(JSON.stringify(data))
      if (unread) req.resume()
    }
    try {
      // Browsers label cross-site calls, so other sites cannot spend this key through their visitors.
      if (req.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, 'Not allowed.')
      const route = `${req.method} ${path}`
      if (route === 'GET /api/config') {
        const config: SiteConfig = { ready: !!gemini, models, remaining: remaining(visitor(req)), perHour }
        send(200, config)
      } else if (route === 'POST /api/files') send(200, await upload(req))
      else if (route === 'POST /api/quiz') send(200, await quiz(req))
      else throw new HttpError(404, 'Not found.')
    } catch (err) {
      const e = friendly(err)
      send(e.status, { error: e.message, code: e.code })
    }
    return true
  }
}
