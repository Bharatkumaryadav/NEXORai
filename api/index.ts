import { createApi } from '../server/app.ts'

const handle = createApi()

/** Vercel sends every /api request here (see vercel.json). */
export default {
  fetch(request: Request) {
    const url = new URL(request.url)
    const route = url.searchParams.get('route')
    if (route) url.pathname = `/api/${route}`
    // Vercel sets this header itself and discards any value sent by the visitor.
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    return handle(new Request(url, request), ip)
  },
}
