// QuickJS に無い Web の API を、本体が使う分だけ用意する (change android-sync-engine の design の Decision 2)。
// native は globalThis.__n (Rust の src/natives.rs)。本体の bundle より前に評価する。本体からは __nomie (外との約束) だけが見える
const n = globalThis.__n
delete globalThis.__n
const g = globalThis

g.console = {
  log: (...a) => n.log('log', a.map(fmt).join(' ')),
  info: (...a) => n.log('info', a.map(fmt).join(' ')),
  warn: (...a) => n.log('warn', a.map(fmt).join(' ')),
  error: (...a) => n.log('error', a.map(fmt).join(' ')),
  debug: () => {},
}
function fmt(v) {
  if (typeof v === 'string') return v
  if (v instanceof Error) return `${v.name}: ${v.message}\n${v.stack ?? ''}`
  try { return JSON.stringify(v) } catch { return String(v) }
}

// timers
let nextTimer = 1
const live = new Set()
g.setTimeout = (fn, ms = 0, ...args) => {
  const id = nextTimer++
  live.add(id)
  n.sleep(Math.max(0, Number(ms) || 0)).then(() => {
    if (live.delete(id)) fn(...args)
  })
  return id
}
g.clearTimeout = (id) => { live.delete(id) }
g.setInterval = (fn, ms, ...args) => {
  const id = nextTimer++
  live.add(id)
  const tick = () => n.sleep(ms).then(() => { if (live.has(id)) { fn(...args); tick() } })
  tick()
  return id
}
g.clearInterval = g.clearTimeout
g.queueMicrotask ??= (fn) => { Promise.resolve().then(fn) }
g.performance = { now: () => n.now() }

// events
class Event {
  constructor(type, init = {}) { this.type = type; this.defaultPrevented = false; this.cancelable = !!init.cancelable; this.target = null }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true }
  stopImmediatePropagation() { this._stop = true }
}
class CustomEvent extends Event { constructor(type, init = {}) { super(type, init); this.detail = init.detail ?? null } }
class EventTarget {
  #l = new Map()
  addEventListener(type, fn, opts) {
    if (!fn) return
    const once = typeof opts === 'object' && !!opts?.once
    const list = this.#l.get(type) ?? []
    if (list.some((e) => e.fn === fn)) return
    list.push({ fn, once })
    this.#l.set(type, list)
    const signal = typeof opts === 'object' ? opts?.signal : undefined
    signal?.addEventListener('abort', () => this.removeEventListener(type, fn), { once: true })
  }
  removeEventListener(type, fn) {
    const list = this.#l.get(type)
    if (list) this.#l.set(type, list.filter((e) => e.fn !== fn))
  }
  dispatchEvent(ev) {
    ev.target ??= this
    ev.currentTarget = this
    for (const e of [...(this.#l.get(ev.type) ?? [])]) {
      if (e.once) this.removeEventListener(ev.type, e.fn)
      try { if (typeof e.fn === 'function') e.fn.call(this, ev); else e.fn.handleEvent(ev) } catch (err) { console.error('listener failed', err) }
      if (ev._stop) break
    }
    const on = this['on' + ev.type]
    if (typeof on === 'function') on.call(this, ev)
    return !ev.defaultPrevented
  }
}
class DOMException extends Error {
  constructor(message = '', name = 'Error') { super(message); this.name = name }
}
class AbortSignal extends EventTarget {
  constructor() { super(); this.aborted = false; this.reason = undefined; this.onabort = null }
  throwIfAborted() { if (this.aborted) throw this.reason }
  static abort(reason) { const c = new AbortController(); c.abort(reason); return c.signal }
  static timeout(ms) { const c = new AbortController(); setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms); return c.signal }
  static any(signals) {
    const c = new AbortController()
    for (const s of signals) {
      if (s.aborted) { c.abort(s.reason); break }
      s.addEventListener('abort', () => c.abort(s.reason), { once: true })
    }
    return c.signal
  }
}
class AbortController {
  constructor() { this.signal = new AbortSignal() }
  abort(reason = new DOMException('This operation was aborted', 'AbortError')) {
    const s = this.signal
    if (s.aborted) return
    s.aborted = true
    s.reason = reason
    s.dispatchEvent(new Event('abort'))
  }
}
Object.assign(g, { Event, CustomEvent, EventTarget, DOMException, AbortSignal, AbortController })

// text
class TextEncoder {
  get encoding() { return 'utf-8' }
  encode(s = '') { return new Uint8Array(n.utf8Encode(String(s))) }
}
class TextDecoder {
  constructor(_label = 'utf-8', opts = {}) { this.fatal = !!opts.fatal }
  decode(b) {
    if (b === undefined) return ''
    const u = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
    return n.utf8Decode(u.slice().buffer, this.fatal)
  }
}
Object.assign(g, { TextEncoder, TextDecoder })

// crypto
// 鍵の中身は Rust にだけ渡す。readHostStart が instanceof で確かめる
class CryptoKey {
  #raw
  constructor(algorithm, extractable, usages, raw) {
    this.type = 'secret'; this.algorithm = algorithm; this.extractable = extractable; this.usages = usages; this.#raw = raw
  }
  static raw(key) {
    if (!(key instanceof CryptoKey)) throw new TypeError('not a CryptoKey')
    return key.#raw
  }
}
g.CryptoKey = CryptoKey
const bytesOf = (b) => (b instanceof ArrayBuffer ? b : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
g.crypto = {
  getRandomValues(arr) {
    const r = new Uint8Array(n.random(arr.byteLength))
    new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength).set(r)
    return arr
  },
  randomUUID() {
    const b = new Uint8Array(n.random(16))
    b[6] = (b[6] & 0x0f) | 0x40
    b[8] = (b[8] & 0x3f) | 0x80
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  },
  subtle: {
    async digest(alg, data) {
      const name = typeof alg === 'string' ? alg : alg.name
      if (name !== 'SHA-256') throw new DOMException(`unsupported ${name}`, 'NotSupportedError')
      return n.sha256(bytesOf(data))
    },
    async importKey(format, keyData, alg, extractable, usages) {
      const name = typeof alg === 'string' ? alg : alg.name
      if (format !== 'raw' || !['AES-GCM', 'PBKDF2', 'HKDF'].includes(name)) throw new DOMException(`unsupported key ${name}`, 'NotSupportedError')
      return new CryptoKey({ name }, extractable, usages, bytesOf(keyData).slice(0))
    },
    async deriveBits(alg, key, length) {
      const hash = typeof alg.hash === 'string' ? alg.hash : alg.hash?.name
      if (hash !== 'SHA-256') throw new DOMException('unsupported hash', 'NotSupportedError')
      if (alg.name === 'PBKDF2') return n.pbkdf2(CryptoKey.raw(key), bytesOf(alg.salt).slice(0), alg.iterations, length / 8)
      if (alg.name === 'HKDF') return n.hkdf(CryptoKey.raw(key), bytesOf(alg.salt).slice(0), bytesOf(alg.info).slice(0), length / 8)
      throw new DOMException(`unsupported ${alg.name}`, 'NotSupportedError')
    },
    async deriveKey(alg, key, derived, extractable, usages) {
      const raw = await g.crypto.subtle.deriveBits(alg, key, derived.length)
      return new CryptoKey({ name: derived.name, length: derived.length }, extractable, usages, raw)
    },
    async encrypt(alg, key, data) {
      return n.aesGcm(true, CryptoKey.raw(key), bytesOf(alg.iv).slice(0), bytesOf(alg.additionalData ?? new ArrayBuffer(0)).slice(0), bytesOf(data).slice(0))
    },
    async decrypt(alg, key, data) {
      try {
        return n.aesGcm(false, CryptoKey.raw(key), bytesOf(alg.iv).slice(0), bytesOf(alg.additionalData ?? new ArrayBuffer(0)).slice(0), bytesOf(data).slice(0))
      } catch { throw new DOMException('decrypt failed', 'OperationError') }
    },
  },
}

// WebSocket (binaryType arraybuffer だけ)
class WebSocket extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
  constructor(url) {
    super()
    this.url = String(url); this.readyState = 0; this.binaryType = 'arraybuffer'
    this.onopen = this.onmessage = this.onclose = this.onerror = null
    n.wsOpen(this.url).then(
      (id) => {
        this._id = id
        if (this.readyState === 2) { n.wsClose(id); return }
        this.readyState = 1
        this.dispatchEvent(new Event('open'))
        this.#pump()
      },
      (e) => {
        console.warn('WebSocket could not connect', this.url, String(e))
        this.readyState = 3
        const err = new Event('error'); err.message = String(e)
        this.dispatchEvent(err)
        this.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: '', wasClean: false }))
      }
    )
  }
  async #pump() {
    for (;;) {
      const [kind, data] = await n.wsRecv(this._id)
      if (kind === 'close') {
        this.readyState = 3
        this.dispatchEvent(Object.assign(new Event('close'), { code: data ?? 1005, reason: '', wasClean: true }))
        return
      }
      const ev = new Event('message'); ev.data = data
      this.dispatchEvent(ev)
    }
  }
  send(data) {
    if (this.readyState !== 1) throw new DOMException('not open', 'InvalidStateError')
    if (typeof data === 'string') n.wsSend(this._id, data)
    else n.wsSend(this._id, bytesOf(data).slice(0))
  }
  close() {
    if (this.readyState >= 2) return
    this.readyState = 2
    if (this._id !== undefined) n.wsClose(this._id)
  }
}
g.WebSocket = WebSocket
g.self = g
g.Blob ??= class Blob {}; g.File ??= class File extends g.Blob {}
// TransformStream: 書いた塊を transform に通し、読む側に 1 つずつ渡すだけの最小の形 (tsutil の binary-message-codec が使う)
g.TransformStream ??= class TransformStream {
  constructor(t = {}) {
    const queue = [], waiting = []
    let closed = false
    const controller = {
      enqueue: (v) => { const w = waiting.shift(); if (w) w({ value: v, done: false }); else queue.push(v) },
      terminate: () => { closed = true; for (const w of waiting.splice(0)) w({ value: undefined, done: true }) },
    }
    t.start?.(controller)
    this.writable = { getWriter: () => ({
      write: async (chunk) => { await (t.transform ? t.transform(chunk, controller) : controller.enqueue(chunk)) },
      close: async () => { await t.flush?.(controller); controller.terminate() },
      releaseLock() {},
    }) }
    this.readable = { getReader: () => ({
      read: () => queue.length ? Promise.resolve({ value: queue.shift(), done: false })
        : closed ? Promise.resolve({ value: undefined, done: true })
        : new Promise((r) => waiting.push(r)),
      releaseLock() {},
    }) }
  }
}
