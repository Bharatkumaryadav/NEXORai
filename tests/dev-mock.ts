import { createServer } from 'vite'
import { startMock } from './mock-gemini.ts'

const mock = await startMock(0, 3500)
Object.assign(process.env, { GEMINI_API_KEY: 'mock', GEMINI_BASE_URL: mock.url, QUIZZES_PER_HOUR: '100' })
const server = await createServer({ server: { port: Number(process.env.PORT) || 5174 } })
await server.listen()
server.printUrls()
console.log('Using sample questions instead of Gemini.')
