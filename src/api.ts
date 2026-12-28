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

/** XMLHttpRequest because fetch cannot report upload progress. */
export function uploadFile(file: File, signal: AbortSignal, onProgress: (sent: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/files')
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name))
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onerror = () => reject(new ApiError(OFFLINE))
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'))
    xhr.onload = () => {
      let data: any = null
      try {
        data = JSON.parse(xhr.responseText)
      } catch {}
      if (xhr.status === 200 && data?.id) resolve(data.id)
      else reject(new ApiError(data?.error ?? OFFLINE, data?.code))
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
