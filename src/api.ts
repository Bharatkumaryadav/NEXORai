import type { Difficulty, Quiz, SiteConfig } from '../shared/files.ts'

export class ApiError extends Error {
  code: string
  constructor(message: string, code = '') {
    super(message)
    this.code = code
  }
}
const OFFLINE = 'Could not reach NEXUSai. Check your connection and try again.'

async function read(res: Response) {
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new ApiError(data?.error ?? OFFLINE, data?.code)
  return data
}
const online = (e: unknown) => {
  if ((e as Error).name === 'AbortError') throw e
  throw new ApiError(OFFLINE)
}

export const getConfig = (): Promise<SiteConfig> => fetch('/api/config').catch(online).then(read)

/**
 * Gets a one-time address from the server, then sends the file straight to Gemini.
 * XMLHttpRequest because fetch cannot report upload progress. Resolves to Gemini's name for the file.
 */
export async function uploadFile(file: File, signal: AbortSignal, onProgress: (sent: number) => void): Promise<string> {
  const { url } = await fetch('/api/files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: file.name, size: file.size }),
    signal,
  })
    .catch(online)
    .then(read)
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.setRequestHeader('X-Goog-Upload-Offset', '0')
    xhr.setRequestHeader('X-Goog-Upload-Command', 'upload, finalize')
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    const failed = () => reject(new ApiError(`${file.name} could not be uploaded. Check your connection and try again.`))
    xhr.onerror = failed
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'))
    xhr.onload = () => {
      try {
        resolve(JSON.parse(xhr.responseText).file.name)
      } catch {
        failed()
      }
    }
    signal.addEventListener('abort', () => xhr.abort())
    xhr.send(file)
  })
}

export interface QuizRequest {
  files: string[]
  notes: string
  model: string
  difficulty: Difficulty
  count: number
  language: string
}
export const makeQuiz = (body: QuizRequest, signal: AbortSignal): Promise<Quiz & { remaining: number }> =>
  fetch('/api/quiz', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
    .catch(online)
    .then(read)
