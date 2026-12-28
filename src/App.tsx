import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_TEXT_CHARS, TEXT_TYPES, extensionOf, type Quiz, type SiteConfig } from '../shared/files.ts'
import { ApiError, getConfig, makeQuiz, uploadFile } from './api.ts'
import { Maker, type Settings } from './Maker.tsx'
import { QuizView, Results } from './Quiz.tsx'
import { NetworkScene, type Mark, type Phase } from './scene.ts'

async function readText(file: File) {
  const raw = await file.text()
  if (!extensionOf(file.name).startsWith('htm')) return raw
  const doc = new DOMParser().parseFromString(raw, 'text/html')
  doc.querySelectorAll('script, style').forEach((n) => n.remove())
  return doc.body.textContent ?? ''
}

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<NetworkScene | null>(null)
  const job = useRef<AbortController | null>(null)
  const uploaded = useRef(new WeakMap<File, string>())
  const [phase, setPhase] = useState<Phase>('home')
  const [config, setConfig] = useState<SiteConfig | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [settings, setSettings] = useState<Settings>({ notes: '', model: '', difficulty: 'medium', count: 10, language: '' })
  const [status, setStatus] = useState({ label: '', progress: 0 })
  const [error, setError] = useState('')
  const [quiz, setQuiz] = useState<Quiz | null>(null)
  const [answers, setAnswers] = useState<number[]>([])
  const [current, setCurrent] = useState(0)
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const check = () => setScrolled(scrollY > 12)
    addEventListener('scroll', check, { passive: true })
    return () => removeEventListener('scroll', check)
  }, [])

  useEffect(() => {
    try {
      scene.current = new NetworkScene(canvas.current!)
    } catch (e) {
      console.warn('3D is not available, showing the plain background.', e)
    }
    getConfig().then(
      (c) => {
        setConfig(c)
        setSettings((s) => ({ ...s, model: c.models[0]?.id ?? '' }))
      },
      (e) => setError(e.message),
    )
    return () => {
      scene.current?.dispose()
      scene.current = null
    }
  }, [])

  useEffect(() => {
    scene.current?.setPhase(phase)
    scrollTo({ top: 0, behavior: 'instant' })
    if (phase !== 'home') document.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true })
  }, [phase])

  useEffect(() => {
    const marks: Mark[] = quiz?.questions.map((q, i) => (answers[i] === undefined ? 'open' : answers[i] === q.answer ? 'right' : 'wrong')) ?? []
    scene.current?.setPath(marks, current)
  }, [quiz, answers, current])

  const generate = useCallback(async () => {
    const control = new AbortController()
    job.current = control
    setError('')
    setStatus({ label: 'Reading your notes', progress: 0 })
    setPhase('thinking')
    try {
      const isText = (f: File) => TEXT_TYPES.includes(extensionOf(f.name))
      const texts = await Promise.all(files.filter(isText).map(readText))
      const notes = [settings.notes, ...texts].map((t) => t.trim()).filter(Boolean).join('\n\n')
      if (notes.length > MAX_TEXT_CHARS)
        throw new ApiError(`Your text is ${notes.length.toLocaleString()} characters long. The limit is ${MAX_TEXT_CHARS.toLocaleString()}.`)

      const binaries = files.filter((f) => !isText(f))
      const send = async () => {
        const total = binaries.reduce((sum, f) => sum + f.size, 0)
        let done = 0
        const ids: string[] = []
        for (const file of binaries) {
          let id = uploaded.current.get(file)
          if (!id) {
            setStatus({ label: `Uploading ${file.name}`, progress: done / total })
            id = await uploadFile(file, control.signal, (sent) =>
              setStatus({ label: `Uploading ${file.name}`, progress: Math.min(1, (done + sent) / total) }),
            )
            uploaded.current.set(file, id)
          }
          done += file.size
          ids.push(id)
        }
        setStatus({ label: 'Gemini is writing your questions', progress: 1 })
        return makeQuiz({ ...settings, notes, files: ids }, control.signal)
      }
      const result = await send().catch((e) => {
        if (e.code !== 'expired') throw e
        binaries.forEach((f) => uploaded.current.delete(f))
        return send()
      })
      binaries.forEach((f) => uploaded.current.delete(f)) // the server deletes them once the quiz is made
      setConfig((c) => c && { ...c, remaining: result.remaining })
      setQuiz(result)
      setAnswers([])
      setCurrent(0)
      setPhase('quiz')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(e instanceof ApiError ? e.message : 'Could not read one of your files. Remove it and try again.')
      setPhase('home')
      getConfig().then(setConfig, () => {})
    }
  }, [files, settings])

  const restart = () => {
    setQuiz(null)
    setAnswers([])
    setCurrent(0)
    setPhase('home')
  }

  const leave = () => {
    if (confirm('Leave this quiz? Your answers will be lost.')) restart()
  }

  return (
    <>
      <canvas ref={canvas} className="scene" aria-hidden="true" />
      <header className={scrolled ? 'bar scrolled' : 'bar'}>
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault()
            if (phase === 'home') scrollTo({ top: 0 })
            else if (phase === 'results') restart()
            else if (phase === 'quiz') leave()
          }}
        >
          <img src="/favicon.svg" alt="" width="36" height="36" />
          NEXUSai
        </a>
        {phase === 'home' && (
          <nav aria-label="Page sections">
            <a href="#how">How it works</a>
            <a href="#files" className="extra">Files and privacy</a>
          </nav>
        )}
        {phase === 'quiz' && (
          <button className="link" onClick={leave}>
            Leave quiz
          </button>
        )}
      </header>
      {phase === 'home' && (
        <Maker {...{ config, files, setFiles, settings, setSettings, error, setError }} onGenerate={generate} />
      )}
      {phase === 'thinking' && (
        <main className="thinking">
          <h1 tabIndex={-1} data-focus>Building your quiz</h1>
          <p role="status">{status.label}</p>
          {status.progress < 1 && files.length > 0 ? (
            <progress value={status.progress} aria-label="Upload progress" />
          ) : (
            <p className="muted">Long documents can take a minute or two.</p>
          )}
          <button className="secondary" onClick={() => job.current?.abort()}>Cancel</button>
        </main>
      )}
      {phase === 'quiz' && quiz && (
        <QuizView
          quiz={quiz}
          current={current}
          chosen={answers[current]}
          asked={settings.count}
          onAnswer={(a) => setAnswers((all) => [...all, a])}
          onNext={() => (current + 1 < quiz.questions.length ? setCurrent(current + 1) : setPhase('results'))}
        />
      )}
      {phase === 'results' && quiz && (
        <Results
          quiz={quiz}
          answers={answers}
          onRetake={() => {
            setAnswers([])
            setCurrent(0)
            setPhase('quiz')
          }}
          onNew={restart}
        />
      )}
      {(phase === 'home' || phase === 'results') && (
        <footer>
          <p>© {new Date().getFullYear()} <strong>Bharat Kumar Yadav</strong>. All rights reserved.</p>
          <p className="extra">Questions are written by AI. Check important answers.</p>
        </footer>
      )}
    </>
  )
}
