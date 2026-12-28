const HOUR = 3_600_000

/** Sliding one-hour window per visitor. In memory, so it resets when the server restarts. */
export class HourlyLimit {
  private hits = new Map<string, number[]>()
  private max: number
  private now: () => number
  constructor(max: number, now: () => number = Date.now) {
    this.max = max
    this.now = now
  }
  private recent(key: string) {
    const list = (this.hits.get(key) ?? []).filter((t) => t > this.now() - HOUR)
    if (list.length) this.hits.set(key, list)
    else this.hits.delete(key)
    return list
  }
  remaining(key: string) {
    return Math.max(0, this.max - this.recent(key).length)
  }
  take(key: string) {
    const list = this.recent(key)
    if (list.length >= this.max) return false
    if (this.hits.size > 1000) for (const k of this.hits.keys()) this.recent(k)
    this.hits.set(key, [...list, this.now()])
    return true
  }
  refund(key: string) {
    this.hits.get(key)?.pop()
  }
}

/** Site-wide cap per UTC day: the backstop that protects the owner's Gemini bill. */
export class DailyLimit {
  private day = ''
  private used = 0
  private max: number
  private now: () => number
  constructor(max: number, now: () => number = Date.now) {
    this.max = max
    this.now = now
  }
  remaining() {
    const today = new Date(this.now()).toISOString().slice(0, 10)
    if (today !== this.day) {
      this.day = today
      this.used = 0
    }
    return Math.max(0, this.max - this.used)
  }
  take() {
    if (!this.remaining()) return false
    this.used++
    return true
  }
  refund() {
    this.used = Math.max(0, this.used - 1)
  }
}
