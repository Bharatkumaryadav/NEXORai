import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  ACCEPT, LANGUAGES, MAX_FILES, MAX_QUESTIONS, MAX_TOTAL_BYTES, MIN_QUESTIONS, TEXT_TYPES, UPLOAD_TYPES, extensionOf,
  type Difficulty, type SiteConfig,
} from '../shared/files.ts'

export interface Settings {
  notes: string
  model: string
  difficulty: Difficulty
  count: number
  language: string
}
interface Props {
  config: SiteConfig | null
  files: File[]
  setFiles: (f: File[]) => void
  settings: Settings
  setSettings: Dispatch<SetStateAction<Settings>>
  error: string
  setError: (e: string) => void
  onGenerate: () => void
}

const LEVELS: { id: Difficulty; name: string; note: string }[] = [
  { id: 'easy', name: 'Easy', note: 'Key terms and facts' },
  { id: 'medium', name: 'Medium', note: 'Understanding and applying ideas' },
  { id: 'hard', name: 'Hard', note: 'Reasoning across several ideas' },
]

const sizeOf = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

export function Maker({ config, files, setFiles, settings, setSettings, error, setError, onGenerate }: Props) {
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const set = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }))

  const add = (incoming: File[]) => {
    const next = [...files]
    let problem = ''
    for (const f of incoming) {
      const ext = extensionOf(f.name)
      if (!UPLOAD_TYPES[ext] && !TEXT_TYPES.includes(ext)) problem = `${f.name} is not a supported file type.`
      else if (!f.size) problem = `${f.name} is empty.`
      else if (next.some((g) => g.name === f.name && g.size === f.size && g.lastModified === f.lastModified)) continue
      else if (next.length >= MAX_FILES) problem = `You can add up to ${MAX_FILES} files.`
      else if (next.reduce((s, g) => s + g.size, f.size) > MAX_TOTAL_BYTES) problem = `${f.name} (${sizeOf(f.size)}) goes over the 50 MB limit.`
      else next.push(f)
    }
    setError(problem)
    setFiles(next)
  }
  const latest = useRef(add)
  latest.current = add

  // Files can be dropped anywhere on the page, so a near miss never opens the file in the tab.
  useEffect(() => {
    const stop = new AbortController()
    const on = (type: 'dragover' | 'dragleave' | 'drop', fn: (e: DragEvent) => void) => addEventListener(type, fn, { signal: stop.signal })
    on('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      setOver(true)
    })
    on('dragleave', (e) => !e.relatedTarget && setOver(false))
    on('drop', (e) => {
      if (!e.dataTransfer?.files.length) return
      e.preventDefault()
      setOver(false)
      latest.current([...e.dataTransfer.files])
    })
    return () => stop.abort()
  }, [])

  const empty = !files.length && !settings.notes.trim()
  const blocked = config && (!config.ready ? 'NEXUSai is not connected to Gemini yet. The site owner needs to add an API key.'
    : config.remaining < 1 ? 'The quiz limit has been reached for now. Try again later.' : '')
  const model = config?.models.find((m) => m.id === settings.model)

  return (
    <main>
      <section className="hero">
        <div className="intro">
          <h1>Turn your notes into a quiz</h1>
          <p>Add your study material and Gemini writes the questions. Answer them here, and see what to revise.</p>
        </div>

        <form
          className="maker"
          onSubmit={(e) => {
            e.preventDefault()
            if (empty) setError('Add a file or paste some notes first.')
            else onGenerate()
          }}
        >
          <div className="field">
            <label htmlFor="notes">Paste your notes</label>
            <textarea id="notes" placeholder="Enter your notes or study material here" value={settings.notes} onChange={(e) => set({ notes: e.target.value })} />
          </div>

          <div className="field">
            <p className="label" id="upload-label">Or upload files</p>
            <button type="button" className={`drop ${over ? 'over' : ''}`} aria-describedby="upload-label" onClick={() => picker.current?.click()}>
              <span className="drop-text">
                <strong>{over ? 'Drop to add' : 'Drag and drop files here'}</strong>
                <span>PDF, Word, PowerPoint, Excel, text or images. Up to 50 MB.</span>
              </span>
              <span className="browse">Browse files</span>
            </button>
          </div>
          <input
            ref={picker} type="file" multiple hidden accept={ACCEPT} aria-label="Choose files"
            onChange={(e) => {
              add([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
          {files.length > 0 && (
            <ul className="files">
              {files.map((f) => (
                <li key={f.name + f.lastModified + f.size}>
                  <span className="name">{f.name}</span>
                  <span className="muted">{sizeOf(f.size)}</span>
                  <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((g) => g !== f))}>Remove</button>
                </li>
              ))}
            </ul>
          )}

          <fieldset>
            <legend>Difficulty</legend>
            <div className="levels">
              {LEVELS.map((l) => (
                <label key={l.id}>
                  <input type="radio" name="difficulty" checked={settings.difficulty === l.id} onChange={() => set({ difficulty: l.id })} />
                  <span>{l.name}</span>
                </label>
              ))}
            </div>
            <p className="hint">{LEVELS.find((l) => l.id === settings.difficulty)!.note}</p>
          </fieldset>

          <div className="pair">
            <div className="field">
              <label htmlFor="model">Gemini model</label>
              <select id="model" value={settings.model} disabled={!config} onChange={(e) => set({ model: e.target.value })}>
                {config?.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <p className="hint">{model?.note}</p>
            </div>
            <div className="field">
              <label htmlFor="count">Questions <output htmlFor="count">{settings.count}</output></label>
              <input
                id="count" type="range" min={MIN_QUESTIONS} max={MAX_QUESTIONS} value={settings.count}
                style={{ '--fill': `${((settings.count - MIN_QUESTIONS) / (MAX_QUESTIONS - MIN_QUESTIONS)) * 100}%` } as React.CSSProperties}
                onChange={(e) => set({ count: Number(e.target.value) })}
              />
              <p className="hint">{MIN_QUESTIONS} to {MAX_QUESTIONS}</p>
            </div>
          </div>

          <div className="field">
            <label htmlFor="language">Quiz language</label>
            <select id="language" value={settings.language} onChange={(e) => set({ language: e.target.value })}>
              <option value="">Same as my notes</option>
              {LANGUAGES.map(([code, english, own]) => (
                <option key={code} value={code}>{own === english ? english : `${english} (${own})`}</option>
              ))}
            </select>
          </div>

          <p className="error" role="alert">{error || blocked}</p>
          <button className="primary" disabled={!config || !!blocked}>Generate quiz</button>
        </form>
      </section>

      <section className="how" id="how">
        <h2>How it works</h2>
        <ol>
          <li><h3>Add your notes</h3><p>Upload up to {MAX_FILES} files, or paste text. Slides, scans and photos of handwriting work too.</p></li>
          <li><h3>Set the challenge</h3><p>Choose the difficulty, the number of questions, the language and the Gemini model.</p></li>
          <li><h3>Follow the path</h3><p>Each question is a node. Answer it to see the explanation, then get a score for every topic.</p></li>
        </ol>
      </section>

      <section className="facts" id="files">
        <div>
          <h2>Files it can read</h2>
          <dl>
            <dt>Documents</dt><dd>PDF, DOCX, DOC, ODT</dd>
            <dt>Slides</dt><dd>PPTX, PPT, ODP</dd>
            <dt>Spreadsheets</dt><dd>XLSX, XLS, CSV</dd>
            <dt>Text</dt><dd>TXT, MD, HTML</dd>
            <dt>Images</dt><dd>PNG, JPG, WEBP</dd>
          </dl>
        </div>
        <div>
          <h2>What happens to your notes</h2>
          <p>NEXUSai sends your notes to Google Gemini to write the quiz and does not keep a copy. Uploaded files are normally deleted from Gemini as soon as your quiz is ready, and after 48 hours at most.</p>
          <p>Please don't upload anything private or confidential. AI can make mistakes, so check important answers against your notes.</p>
        </div>
      </section>
    </main>
  )
}
