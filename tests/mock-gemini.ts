/** Stand-in for the Gemini API: used by the tests and by `npm run dev:mock`, so no key is needed. */
import http from 'node:http'
import type { AddressInfo } from 'node:net'

const BANK: [string, string, string, string[], string][] = [
  ['Cell structure', 'Which part of a plant cell captures light for photosynthesis?', 'Chloroplast', ['Mitochondrion', 'Nucleus', 'Ribosome'], 'Chloroplasts contain chlorophyll, the pigment that absorbs light energy.'],
  ['Light reactions', 'What splits to release oxygen during the light reactions?', 'Water', ['Carbon dioxide', 'Glucose', 'ATP'], 'Light energy splits water, which releases oxygen, protons and electrons.'],
  ['Calvin cycle', 'Where does the Calvin cycle take place?', 'In the stroma', ['In the thylakoid space', 'In the cytoplasm', 'In the cell wall'], 'The enzymes of the Calvin cycle sit in the stroma, the fluid around the thylakoids.'],
  ['Light reactions', 'Which two energy carriers do the light reactions supply to the Calvin cycle?', 'ATP and NADPH', ['ADP and NADP+', 'Glucose and oxygen', 'Water and carbon dioxide'], 'ATP provides energy and NADPH provides electrons for building sugar.'],
  ['Calvin cycle', 'Which enzyme fixes carbon dioxide?', 'Rubisco', ['Amylase', 'ATP synthase', 'Catalase'], 'Rubisco joins carbon dioxide to a five-carbon sugar.'],
]

export async function startMock(port = 0, delay = 0) {
  const state = { seen: [] as { method: string; path: string; key: string; bytes: number; body: any }[], failWith: 0, failTimes: Infinity, reply: '', file: { mimeType: 'application/pdf', sizeBytes: '1' } as Record<string, unknown> }
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []
    try {
      for await (const c of req) chunks.push(c)
    } catch {
      return
    }
    const buf = Buffer.concat(chunks)
    let body: any = null
    try {
      body = JSON.parse(buf.toString())
    } catch {}
    const path = req.url!
    state.seen.push({ method: req.method!, path, key: String(req.headers['x-goog-api-key'] ?? ''), bytes: buf.length, body })
    const send = (status: number, data: object, headers = {}) =>
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(data))
    const self = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    if (path === '/put') res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*')
    if (req.method === 'OPTIONS') return void res.writeHead(200).end()
    if (path === '/upload/v1beta/files') {
      Object.assign(state.file, { mimeType: req.headers['x-goog-upload-header-content-type'], sizeBytes: req.headers['x-goog-upload-header-content-length'] })
      return send(200, {}, { 'x-goog-upload-url': `${self}/put` })
    }
    const file = { name: 'files/abc', uri: `${self}/v1beta/files/abc`, ...state.file }
    if (path === '/put') return send(200, { file: { ...file, state: 'PROCESSING' } })
    if (path === '/v1beta/files/abc') return send(200, { ...file, state: 'ACTIVE' })
    if (path === '/v1beta/interactions') {
      if (state.failWith && state.failTimes-- > 0) return send(state.failWith, { error: { code: state.failWith, message: 'mock failure' } })
      await new Promise((r) => setTimeout(r, delay))
      const count = Number(/exactly (\d+)/.exec(JSON.stringify(body))?.[1] ?? 5)
      const questions = Array.from({ length: count }, (_, i) => {
        const [topic, question, correct, wrong, explanation] = BANK[i % BANK.length]!
        return { topic, question: i < BANK.length ? question : `${question} (${i + 1})`, correct, wrong, explanation }
      })
      const text = state.reply || JSON.stringify({ title: 'Photosynthesis basics', questions })
      return send(200, { status: 'completed', steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text }] }] })
    }
    send(404, { error: { message: 'unknown path' } })
  })
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))
  return { state, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }
}
