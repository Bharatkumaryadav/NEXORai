import {
  extensionOf, LANGUAGES, MAX_FILES, MAX_QUESTIONS, MAX_TEXT_CHARS, MAX_TOTAL_BYTES, MIN_QUESTIONS, UPLOAD_TYPES,
  type Difficulty, type Model, type SiteConfig,
} from '../shared/files.ts'
import { Gemini, GeminiError } from './gemini.ts'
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
const FILE_NAME = /^files\/[a-z0-9-]{1,64}$/
const MAX_BODY = MAX_TEXT_CHARS * 4 + 10_000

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

async function readJson(req: Request): Promise<any> {
  const text = await req.text()
  if (text.length > MAX_BODY) throw new HttpError(413, 'That is too much text. Shorten the notes and try again.')
  try {
    return JSON.parse(text)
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
  const remaining = (ip: string) => Math.min(quizzes.remaining(ip), daily.remaining())

  function assertOpen(ip: string) {
    if (!gemini) throw new HttpError(503, 'NEXUSai is not connected to Gemini yet. The site owner needs to add an API key.')
    if (!daily.remaining()) throw new HttpError(429, 'NEXUSai has reached its limit for today. Come back tomorrow.')
    if (!quizzes.remaining(ip)) throw new HttpError(429, `You can make ${perHour} quizzes an hour. Try again a little later.`)
    return gemini
  }

  /** Checks a file's name and size, then hands the browser a one-time address to send it to. */
  async function upload(req: Request, ip: string) {
    const client = assertOpen(ip)
    const { name, size } = (await readJson(req)) ?? {}
    const mime = UPLOAD_TYPES[extensionOf(String(name ?? ''))]
    if (!mime) throw new HttpError(415, 'That file type is not supported.')
    if (!Number.isInteger(size) || size <= 0) throw new HttpError(400, 'That file is empty.')
    if (size > MAX_TOTAL_BYTES) throw new HttpError(413, 'Files can be up to 50 MB in total.')
    if (!uploads.take(ip)) throw new HttpError(429, 'Too many uploads. Try again a little later.')
    return { url: await client.startUpload(size, mime, req.headers.get('origin') ?? '') }
  }

  async function quiz(req: Request, ip: string) {
    const client = assertOpen(ip)
    const body = await readJson(req)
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

    if (!ids.every((id) => typeof id === 'string' && FILE_NAME.test(id))) throw new HttpError(400, 'The request was not valid.')
    const chosen = (await Promise.all((ids as string[]).map((id) => client.file(id)))).map((f) => {
      if (!f) throw new HttpError(410, 'Your files have expired. Please try again.', 'expired')
      if (!Object.values(UPLOAD_TYPES).includes(f.mime)) throw new HttpError(415, 'That file type is not supported.')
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
    // The notes are no longer needed. Google also deletes every upload itself after 48 hours.
    const removed = await Promise.allSettled(chosen.map((f) => client.remove(f.name)))
    if (removed.some((x) => x.status === 'rejected')) console.error('Could not delete a file from Gemini.')
    return { ...result, remaining: remaining(ip) }
  }

  /** Answers one /api request. `ip` identifies the visitor for the usage limits. */
  return async function handle(req: Request, ip: string): Promise<Response> {
    const send = (status: number, data: object) =>
      Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
    try {
      // Browsers label cross-site calls, so other sites cannot spend this key through their visitors.
      if (req.headers.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'Not allowed.')
      const route = `${req.method} ${new URL(req.url).pathname}`
      if (route === 'GET /api/config') {
        const config: SiteConfig = { ready: !!gemini, models, remaining: remaining(ip), perHour }
        return send(200, config)
      }
      if (route === 'POST /api/files') return send(200, await upload(req, ip))
      if (route === 'POST /api/quiz') return send(200, await quiz(req, ip))
      throw new HttpError(404, 'Not found.')
    } catch (err) {
      const e = friendly(err)
      return send(e.status, { error: e.message, code: e.code })
    }
  }
}
