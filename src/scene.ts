import * as THREE from 'three'

export type Phase = 'home' | 'thinking' | 'quiz' | 'results'
export type Mark = 'open' | 'right' | 'wrong'

const HUES = ['#ff7a66', '#ffc24b', '#5fe0b0', '#6cb8ff', '#d99bff'].map((c) => new THREE.Color(c))
const RIGHT = new THREE.Color('#5fe0b0')
const WRONG = new THREE.Color('#ff7a66')
const OPEN = new THREE.Color('#59629c')
const CURRENT = new THREE.Color('#ffc24b')
const BG = new THREE.Color('#10142f')
const NODES = 170
const PULSES = 60
const MAX_PATH = 30

const damp = THREE.MathUtils.damp

/** Seeded so the network has the same, hand-checked shape on every visit. */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function softDot() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  r.addColorStop(0, 'rgba(255,255,255,1)')
  r.addColorStop(0.3, 'rgba(255,255,255,.35)')
  r.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = r
  g.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

export class NetworkScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(45, 1, 0.1, 60)
  private net = new THREE.Group()
  private path = new THREE.Group()
  private home: THREE.Vector3[] = []
  private live: THREE.Vector3[] = []
  private size: number[] = []
  private swell: number[] = []
  private edges: [number, number][] = []
  private balls: THREE.InstancedMesh
  private halos: THREE.Points
  private lines: THREE.LineSegments
  private pulses: THREE.Points
  private pulse: { edge: number; t: number; speed: number }[] = []
  private stops: THREE.InstancedMesh
  private stopColor: THREE.Color[] = []
  private stopSize: number[] = []
  private trail: THREE.Line
  private phase: Phase = 'home'
  private marks: Mark[] = []
  private current = 0
  private pointer = new THREE.Vector2(9, 9)
  private lean = new THREE.Vector2()
  private ray = new THREE.Raycaster()
  private gather = 0
  private energy = 0.3
  private spin = 0
  private focus = 0
  private time = 0
  private last = performance.now()
  private frame = 0
  private still = matchMedia('(prefers-reduced-motion: reduce)')
  private stop = new AbortController()

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.scene.background = BG
    this.scene.fog = new THREE.Fog(BG, 8, 24)
    this.scene.add(this.net, this.path, new THREE.HemisphereLight('#dfe4ff', '#2a2158', 1.6))
    const key = new THREE.DirectionalLight('#ffffff', 2.6)
    key.position.set(-4, 6, 8)
    this.scene.add(key)

    this.layout()
    const ball = new THREE.SphereGeometry(1, 24, 16)
    this.balls = new THREE.InstancedMesh(ball, new THREE.MeshStandardMaterial({ roughness: 0.38 }), NODES)
    this.balls.frustumCulled = false
    const colors = new Float32Array(NODES * 3)
    for (let i = 0; i < NODES; i++) {
      const c = HUES[i % 5]!
      this.balls.setColorAt(i, c)
      c.toArray(colors, i * 3)
    }
    const dot = softDot()
    this.halos = this.points(NODES, 1.1, dot, 0.34, colors)
    this.pulses = this.points(PULSES, 0.3, dot, 1)
    for (let i = 0; i < PULSES; i++)
      this.pulse.push({ edge: (i * 37) % this.edges.length, t: (i * 0.37) % 1, speed: 0.5 + ((i * 13) % 10) / 14 })

    const lineGeo = new THREE.BufferGeometry()
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.edges.length * 6), 3))
    const lineColors = new Float32Array(this.edges.length * 6)
    this.edges.forEach(([a, b], i) => {
      HUES[a % 5]!.toArray(lineColors, i * 6)
      HUES[b % 5]!.toArray(lineColors, i * 6 + 3)
    })
    lineGeo.setAttribute('color', new THREE.BufferAttribute(lineColors, 3))
    this.lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.65 }))
    this.lines.frustumCulled = false
    this.net.add(this.lines, this.balls, this.halos, this.pulses)

    this.stops = new THREE.InstancedMesh(ball, new THREE.MeshStandardMaterial({ roughness: 0.3 }), MAX_PATH)
    this.stops.frustumCulled = false
    for (let i = 0; i < MAX_PATH; i++) {
      this.stopColor.push(OPEN.clone())
      this.stopSize.push(0)
      this.stops.setColorAt(i, OPEN)
    }
    this.stops.count = 0
    this.trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#8b95d6', transparent: true, opacity: 0.7 }))
    this.trail.frustumCulled = false
    this.path.add(this.stops, this.trail)
    this.path.visible = false
    this.path.rotation.order = 'ZYX'

    const signal = this.stop.signal
    addEventListener('resize', this.resize, { signal })
    addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType !== 'touch') this.pointer.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2)
      },
      { signal, passive: true },
    )
    this.resize()
    this.camera.position.set(0, 0, 15)
    this.frame = requestAnimationFrame(this.tick)
  }

  private points(count: number, size: number, map: THREE.Texture, opacity: number, colors?: Float32Array) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    if (colors) geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    const mat = new THREE.PointsMaterial({
      size, map, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: !!colors,
    })
    const p = new THREE.Points(geo, mat)
    p.frustumCulled = false
    return p
  }

  /** Five loose clusters, one per colour, joined to their neighbours and by a few long bridges. */
  private layout() {
    const rnd = seeded(11)
    const bell = () => (rnd() + rnd() + rnd() - 1.5) / 1.5
    const centers = HUES.map((_, i) => {
      const a = (i / 5) * Math.PI * 2 + 0.5
      return new THREE.Vector3(Math.cos(a) * 2.5, Math.sin(a) * 2.3, Math.sin(a * 2) * 1.5)
    })
    for (let i = 0; i < NODES; i++) {
      const p = new THREE.Vector3(bell(), bell(), bell()).multiplyScalar(2.1).add(centers[i % 5]!)
      this.home.push(p)
      this.live.push(p.clone())
      this.size.push(i < 10 ? 0.2 + rnd() * 0.1 : 0.045 + rnd() ** 2 * 0.11)
      this.swell.push(1)
    }
    const seen = new Set<string>()
    const link = (a: number, b: number) => {
      const id = a < b ? `${a}-${b}` : `${b}-${a}`
      if (a !== b && !seen.has(id)) {
        seen.add(id)
        this.edges.push([a, b])
      }
    }
    this.home.forEach((p, i) => {
      const near = this.home.map((q, j) => [p.distanceToSquared(q), j] as const).sort((a, b) => a[0] - b[0])
      const reach = i < 10 ? 8 : 2
      for (let k = 1; k <= reach; k++) link(i, near[k]![1])
    })
    for (let i = 0; i < 10; i++) link(i, (i + 1) % 10)
  }

  private resize = () => {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, innerWidth < 800 ? 1.5 : 2))
    this.renderer.setSize(innerWidth, innerHeight, false)
    this.camera.aspect = innerWidth / innerHeight
    this.camera.updateProjectionMatrix()
  }

  setPhase(phase: Phase) {
    this.phase = phase
  }

  setPath(marks: Mark[], current: number) {
    const count = Math.min(marks.length, MAX_PATH)
    if (count !== this.marks.length) {
      this.trail.geometry.dispose()
      this.trail.geometry = new THREE.BufferGeometry().setFromPoints(
        count > 1 ? new THREE.CatmullRomCurve3(Array.from({ length: count }, (_, i) => this.stopAt(i))).getPoints(count * 10) : [],
      )
      this.stopSize.fill(0)
    }
    this.marks = marks.slice(0, count)
    this.current = current
    this.stops.count = count
  }

  private stopAt(i: number) {
    const a = i * 0.95
    return new THREE.Vector3(Math.cos(a) * 1.7, -i * 0.72, Math.sin(a) * 1.7)
  }

  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick)
    const dt = Math.min((now - this.last) / 1000, 0.05)
    this.last = now
    const still = this.still.matches
    const flow = still ? 0 : dt
    const ease = (from: number, to: number, rate: number) => (still ? to : damp(from, to, rate, dt))
    const { phase } = this
    this.time += flow

    const wide = innerWidth >= 900
    // World height of a point this many pixels from the top, for the strip reserved on narrow screens.
    const fromTop = (px: number) => 5.38 - (px * 10.77) / innerHeight
    const onPath = phase === 'quiz' || phase === 'results'
    const thinking = phase === 'thinking'
    const scroll = phase === 'home' ? Math.min(1, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)) : 0

    this.gather = ease(this.gather, 1, 1.6)
    this.energy = ease(this.energy, thinking ? 1 : 0.3, 2)
    this.spin += flow * (0.05 + (this.energy - 0.3) * 0.9)
    this.lean.x = ease(this.lean.x, Math.abs(this.pointer.x) > 1 ? 0 : this.pointer.x, 3)
    this.lean.y = ease(this.lean.y, Math.abs(this.pointer.y) > 1 ? 0 : this.pointer.y, 3)

    // The network sits beside the text on wide screens and rises above it on narrow ones.
    const n = this.net
    n.position.x = ease(n.position.x, thinking ? 0 : wide ? 3.7 - scroll * 1.6 : 0, 2.5)
    // On narrow screens it scrolls away with the page header, then returns behind the sections below.
    const atTop = !wide && phase === 'home' && scrollY < 600
    n.position.y = ease(n.position.y, thinking ? 1.1 : wide ? 0 : atTop ? fromTop(165 - scrollY) : 0, atTop ? 14 : 2.5)
    n.position.z = ease(n.position.z, onPath ? -9 : 0, 2)
    n.scale.setScalar(ease(n.scale.x, thinking ? 0.62 : wide ? 1 : 0.4 + scroll * 0.5, 2.5))
    n.rotation.y = this.spin + scroll * 2.4 + this.lean.x * 0.22
    n.rotation.x = scroll * 0.5 - this.lean.y * 0.16
    const cam = this.camera
    cam.position.z = ease(cam.position.z, phase === 'home' ? 13 - scroll * 7 : 13, 2.5)

    n.updateMatrixWorld()
    this.ray.setFromCamera(this.pointer, cam)
    const reactive = !onPath && Math.abs(this.pointer.x) <= 1
    const m = new THREE.Matrix4()
    const w = new THREE.Vector3()
    const halo = this.halos.geometry.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < NODES; i++) {
      const h = this.home[i]!
      const p = this.live[i]!
      const spread = 1 + (1 - this.gather) * (1.2 + (i % 7) * 0.35)
      const sway = 0.09 + this.energy * 0.06
      p.set(
        h.x * spread + Math.sin(this.time * 0.6 + i) * sway,
        h.y * spread + Math.cos(this.time * 0.5 + i * 1.7) * sway,
        h.z * spread + Math.sin(this.time * 0.4 + i * 2.3) * sway,
      )
      const near = reactive ? Math.max(0, 1 - this.ray.ray.distanceToPoint(w.copy(p).applyMatrix4(n.matrixWorld)) / 1.3) : 0
      const s = (this.swell[i] = ease(this.swell[i]!, 1 + near * 1.3, 7))
      m.makeScale(this.size[i]! * s, this.size[i]! * s, this.size[i]! * s).setPosition(p)
      this.balls.setMatrixAt(i, m)
      halo.setXYZ(i, p.x, p.y, p.z)
    }
    this.balls.instanceMatrix.needsUpdate = true
    halo.needsUpdate = true

    const seg = this.lines.geometry.attributes.position as THREE.BufferAttribute
    this.edges.forEach(([a, b], i) => {
      const p = this.live[a]!
      const q = this.live[b]!
      seg.setXYZ(i * 2, p.x, p.y, p.z)
      seg.setXYZ(i * 2 + 1, q.x, q.y, q.z)
    })
    seg.needsUpdate = true

    const dots = this.pulses.geometry.attributes.position as THREE.BufferAttribute
    this.pulse.forEach((d, i) => {
      d.t += flow * d.speed * (0.4 + this.energy * 2)
      if (d.t > 1) {
        d.t = 0
        d.edge = (d.edge + 53) % this.edges.length
      }
      const [a, b] = this.edges[d.edge]!
      w.lerpVectors(this.live[a]!, this.live[b]!, d.t)
      dots.setXYZ(i, w.x, w.y, w.z)
    })
    dots.needsUpdate = true

    this.path.visible = onPath && this.marks.length > 0
    if (this.path.visible) {
      const all = phase === 'results'
      const count = this.marks.length
      this.focus = ease(this.focus, all ? (count - 1) / 2 : this.current, 3)
      const fit = !wide ? (all ? Math.min(0.42, 4 / (count * 0.72)) : 0.42) : all ? Math.min(1, 9 / (count * 0.72 + 2)) : 1.25
      this.path.scale.setScalar(ease(this.path.scale.x, fit, 3))
      const turn = all ? this.time * 0.15 : this.focus * 0.95 - Math.PI / 2 + this.lean.x * 0.25
      this.path.rotation.y = ease(this.path.rotation.y, turn, 4)
      // The path runs down beside the card on wide screens and across the top on narrow ones.
      const along = this.focus * 0.72 * this.path.scale.x
      this.path.rotation.z = wide ? 0 : Math.PI / 2
      if (wide) this.path.position.set(3.6, along, 0)
      else this.path.position.set(-along, fromTop(120), 0)
      this.marks.forEach((mark, i) => {
        const now = !all && i === this.current && mark === 'open'
        this.stopSize[i] = ease(this.stopSize[i]!, now ? 0.46 : mark === 'open' ? 0.2 : 0.34, 5)
        this.stopColor[i]!.lerp(now ? CURRENT : mark === 'right' ? RIGHT : mark === 'wrong' ? WRONG : OPEN, still ? 1 : 1 - Math.exp(-6 * dt))
        const s = this.stopSize[i]!
        m.makeScale(s, s, s).setPosition(this.stopAt(i))
        this.stops.setMatrixAt(i, m)
        this.stops.setColorAt(i, this.stopColor[i]!)
      })
      this.stops.instanceMatrix.needsUpdate = true
      this.stops.instanceColor!.needsUpdate = true
    } else this.focus = 0

    this.renderer.render(this.scene, cam)
  }

  dispose() {
    cancelAnimationFrame(this.frame)
    this.stop.abort()
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      mesh.geometry?.dispose()
      const mat = mesh.material as THREE.Material | undefined
      mat?.dispose()
    })
    this.renderer.dispose()
  }
}
