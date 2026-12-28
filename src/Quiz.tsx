import { useEffect, useRef } from 'react'
import type { Quiz } from '../shared/files.ts'

interface QuizProps {
  quiz: Quiz
  current: number
  chosen: number | undefined
  asked: number
  onAnswer: (option: number) => void
  onNext: () => void
}

export function QuizView({ quiz, current, chosen, asked, onAnswer, onNext }: QuizProps) {
  const q = quiz.questions[current]!
  const total = quiz.questions.length
  const heading = useRef<HTMLHeadingElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const done = chosen !== undefined

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    scrollTo({ top: 0, behavior: 'instant' })
  }, [current])
  useEffect(() => {
    if (!done) return
    // Scroll only as far as needed, so the question stays in view under the fixed header.
    next.current?.focus({ preventScroll: true })
    next.current?.scrollIntoView({ block: 'nearest' })
  }, [done])

  return (
    <main className="quiz">
      <p className="where"><strong>{quiz.title}</strong><span>Question {current + 1} of {total}</span></p>
      {current === 0 && total < asked && <p className="hint">Your notes had enough material for {total} questions, not {asked}.</p>}
      <article className="card" key={current} dir="auto">
        <p className="topic">{q.topic}</p>
        <h1 ref={heading} tabIndex={-1} data-focus>{q.question}</h1>
        <div className="options">
          {q.options.map((option, i) => {
            const state = !done ? '' : i === q.answer ? 'right' : i === chosen ? 'wrong' : 'other'
            return (
              <button key={i} className={state} disabled={done} onClick={() => onAnswer(i)}>
                <span>{option}</span>
                {state === 'right' && <em>{chosen === i ? 'Correct' : 'Correct answer'}</em>}
                {state === 'wrong' && <em>Your answer</em>}
              </button>
            )
          })}
        </div>
        <div aria-live="polite">
          {done && (
            <div className="why">
              <p><strong>{chosen === q.answer ? 'Correct.' : 'Not quite.'}</strong> {q.explanation}</p>
              <button ref={next} className="primary" onClick={onNext}>{current + 1 < total ? 'Next question' : 'See your score'}</button>
            </div>
          )}
        </div>
      </article>
    </main>
  )
}

interface ResultsProps {
  quiz: Quiz
  answers: number[]
  onRetake: () => void
  onNew: () => void
}

export function Results({ quiz, answers, onRetake, onNew }: ResultsProps) {
  const total = quiz.questions.length
  const score = quiz.questions.filter((q, i) => answers[i] === q.answer).length
  const topics = new Map<string, { right: number; total: number }>()
  quiz.questions.forEach((q, i) => {
    const t = topics.get(q.topic) ?? { right: 0, total: 0 }
    t.total++
    if (answers[i] === q.answer) t.right++
    topics.set(q.topic, t)
  })
  const ranked = [...topics].sort(([, a], [, b]) => a.right / a.total - b.right / b.total)
  const weakest = ranked[0]!
  const missed = quiz.questions.map((q, i) => ({ q, i })).filter(({ q, i }) => answers[i] !== q.answer)

  return (
    <main className="quiz results">
      <p className="where"><strong>{quiz.title}</strong></p>
      <h1 tabIndex={-1} data-focus>You got {score} of {total}</h1>
      <p className="lead">{score === total ? 'Every answer was right. Try a harder level next.' : `Revise ${weakest[0]} first.`}</p>
      <div className="actions">
        <button className="primary" onClick={onNew}>Make another quiz</button>
        <button className="secondary" onClick={onRetake}>Retake this quiz</button>
      </div>
      <section className="card">
        <h2>Score by topic</h2>
        <ul className="topics">
          {ranked.map(([name, t]) => (
            <li key={name}>
              <span>{name}</span><span>{t.right} of {t.total}</span>
              <i aria-hidden="true"><b style={{ width: `${(t.right / t.total) * 100}%` }} /></i>
            </li>
          ))}
        </ul>
      </section>
      {missed.length > 0 && (
        <section className="card">
          <h2>Questions to revise</h2>
          <ol className="review" dir="auto">
            {missed.map(({ q, i }) => (
              <li key={i}>
                <h3>{q.question}</h3>
                <p><span className="muted">You chose</span> {q.options[answers[i]!]}</p>
                <p><span className="muted">Correct answer</span> <strong>{q.options[q.answer]}</strong></p>
                <p className="muted">{q.explanation}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </main>
  )
}
