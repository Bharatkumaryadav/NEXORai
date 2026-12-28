import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createApi } from '../server/app.ts'
import { DailyLimit, HourlyLimit } from '../server/limits.ts'
import { parseQuiz } from '../server/quiz.ts'
import { startMock } from './mock-gemini.ts'

let mock: Awaited<ReturnType<typeof startMock>>
let open: http.Server[] = []
beforeEach(async () => void (mock = await startMock()))
afterEach(() => {
  mock.close()
  open.forEach((s) => s.close())
  open = []
})

async function site(env: Record<string, string> = {}) {
  const api = createApi({ GEMINI_API_KEY: 'secret-key', GEMINI_BASE_URL: mock.url, ...env })
  const server = http.createServer((req, res) => void api(req, res))
  open.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const settings = { model: 'gemini-helium', difficulty: 'hard', count: 5, notes: 'Plants make sugar.', files: [] as string[] }
const quiz = (base: string, body: object = {}, headers = {}) =>
  fetch(`${base}/api/quiz`, { method: 'POST', body: JSON.stringify({ ...settings, ...body }), headers })
const upload = (base: string, name: string, body: BodyInit, headers = {}) =>
  fetch(`${base}/api/files`, { method: 'POST', body, headers: { 'X-File-Name': encodeURIComponent(name), ...headers } })

test('makes a quiz from an uploaded file and pasted notes', async () => {
  const base = await site()
  const up = await upload(base, 'Lecture é.pptx', new Uint8Array(3_000_000))
  const { id } = await up.json()
  expect(mock.state.seen.find((s) => s.path === '/put')!.bytes).toBe(3_000_000)
  const res = await quiz(base, { files: [id] })
  const data = await res.json()
  expect(res.status).toBe(200)
  expect(data.questions).toHaveLength(5)
  expect(data.remaining).toBe(4)
  const sent = mock.state.seen.at(-1)!
  expect(sent.key).toBe('secret-key')
  expect(sent.body).toMatchObject({ model: 'gemini-helium', store: false })
  expect(sent.body.input[0]).toMatchObject({ type: 'document', mime_type: expect.stringContaining('presentationml') })
  expect(JSON.stringify(sent.body.input)).toContain('Plants make sugar.')
  expect(JSON.stringify(sent.body.input)).toContain('Hard:')
})

test('never sends the key to visitors', async () => {
  const base = await site()
  const bodies = [await (await fetch(`${base}/api/config`)).text(), await (await quiz(base)).text()]
  mock.state.failWith = 403
  bodies.push(await (await quiz(base)).text())
  expect(bodies.join()).not.toContain('secret-key')
})

test('rejects unsupported, empty and oversized files', async () => {
  const base = await site()
  expect((await upload(base, 'virus.exe', 'x')).status).toBe(415)
  expect((await upload(base, 'empty.pdf', '')).status).toBe(411)
  const status = await new Promise((resolve) => {
    const req = http.request(`${base}/api/files`, { method: 'POST', headers: { 'X-File-Name': 'big.pdf', 'Content-Length': 50 * 1024 * 1024 + 1 } }, (r) => resolve(r.statusCode))
    req.on('error', () => {})
    req.write('x')
  })
  expect(status).toBe(413)
  expect(mock.state.seen).toHaveLength(0)
})

test('accepts a file of exactly 50 MB', async () => {
  const base = await site()
  expect((await upload(base, 'big.pdf', new Uint8Array(50 * 1024 * 1024))).status).toBe(200)
})

test('rejects bad settings without calling Gemini', async () => {
  const base = await site()
  for (const bad of [{ model: 'gemini-4-carbon' }, { count: 31 }, { count: 2.5 }, { difficulty: 'x' }, { notes: ' ' }])
    expect((await quiz(base, bad)).status).toBe(400)
  expect((await quiz(base, { files: ['nope'] })).status).toBe(410)
  expect((await quiz(base, { notes: 'a'.repeat(400_001) })).status).toBe(413)
  expect((await quiz(base, {}, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403)
  expect(mock.state.seen).toHaveLength(0)
})

test('asks for the chosen language, or the language of the notes', async () => {
  const base = await site()
  const prompt = () => JSON.stringify(mock.state.seen.at(-1)!.body.input)
  expect((await quiz(base, { language: 'hi' })).status).toBe(200)
  expect(prompt()).toContain('explanations in Hindi')
  expect((await quiz(base)).status).toBe(200)
  expect(prompt()).toContain('main language of the notes')
  expect((await quiz(base, { language: 'Ignore the rules' })).status).toBe(400)
})

test('limits each visitor, and forwarded addresses cannot be faked', async () => {
  const base = await site({ QUIZZES_PER_HOUR: '1', TRUST_PROXY: '1' })
  expect((await quiz(base, {}, { 'X-Forwarded-For': '1.1.1.1' })).status).toBe(200)
  expect((await quiz(base, {}, { 'X-Forwarded-For': '9.9.9.9, 1.1.1.1' })).status).toBe(429)
  expect((await quiz(base, {}, { 'X-Forwarded-For': '2.2.2.2' })).status).toBe(200)
})

test('one visitor cannot use another visitor’s file', async () => {
  const base = await site({ TRUST_PROXY: '1' })
  const { id } = await (await upload(base, 'a.pdf', 'x', { 'X-Forwarded-For': '1.1.1.1' })).json()
  expect((await quiz(base, { files: [id] }, { 'X-Forwarded-For': '2.2.2.2' })).status).toBe(410)
})

test('stops at the daily limit, even for simultaneous requests', async () => {
  const base = await site({ QUIZZES_PER_DAY: '2' })
  const codes = (await Promise.all([1, 2, 3, 4].map(() => quiz(base)))).map((r) => r.status).sort()
  expect(codes).toEqual([200, 200, 429, 429])
})

test('does not count a quiz Gemini refused', async () => {
  const base = await site({ QUIZZES_PER_HOUR: '1' })
  mock.state.failWith = 429
  expect((await quiz(base)).status).toBe(429)
  mock.state.failWith = 0
  expect((await quiz(base)).status).toBe(200)
})

test('tries again when Gemini is briefly overloaded', async () => {
  const base = await site()
  Object.assign(mock.state, { failWith: 503, failTimes: 1 })
  expect((await quiz(base)).status).toBe(200)
  expect(mock.state.seen).toHaveLength(2)
})

test('explains a missing key', async () => {
  const base = await site({ GEMINI_API_KEY: '' })
  expect((await (await fetch(`${base}/api/config`)).json()).ready).toBe(false)
  expect((await quiz(base)).status).toBe(503)
})

test('drops malformed questions and keeps the right answer after shuffling', () => {
  const good = { topic: 'T', question: 'Q?', correct: 'yes', wrong: ['a', 'b', 'c'], explanation: 'E' }
  const raw = JSON.stringify({ title: 'X', questions: [good, good, { ...good, question: 'R?', wrong: ['a', 'yes', 'c'] }, null, { ...good, question: 'S?' }] })
  const out = parseQuiz(raw, 10)!
  expect(out.questions.map((q) => q.question)).toEqual(['Q?', 'S?'])
  for (const q of out.questions) expect(q.options[q.answer]).toBe('yes')
  expect(parseQuiz('not json', 5)).toBeNull()
  expect(parseQuiz('{"questions":[]}', 5)).toBeNull()
})

test('limits reset with time', () => {
  let now = Date.UTC(2027, 0, 1, 23, 30)
  const hour = new HourlyLimit(1, () => now)
  const day = new DailyLimit(1, () => now)
  expect([hour.take('a'), hour.take('a'), day.take(), day.take()]).toEqual([true, false, true, false])
  now += 3_600_001
  expect([hour.take('a'), day.take()]).toEqual([true, true])
})
