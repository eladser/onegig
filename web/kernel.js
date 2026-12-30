// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
// Runs the Blood module over a file, chunk by chunk, and turns its tables into a small index.
export const CHUNK = 8 << 20
const AHEAD = 3
const LOG = 2 << 20, BIG = 200_000, DEPTH = 60_000, HITS = 1 << 20
const QUERY = 8192 // bytes, enough for 1000 characters written as \u escapes
export const MAX_HITS = 4 << 20

/** The ways a file may spell a text: as it is, or with quotes, slashes and other characters escaped. */
export function spellings(text) {
  const esc = JSON.stringify(text).slice(1, -1), uni = esc.replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  return [...new Set([text, esc, uni, esc.replaceAll('/', '\\/'), uni.replaceAll('/', '\\/')])]
}

const WHY = { 1: 'this bracket closes nothing', 2: 'a comma outside any list', 3: `nested deeper than ${DEPTH} levels` }

export function kernel(module) {
  const w = new WebAssembly.Instance(module, {}).exports
  w.__wasm_call_ctors?.()
  const alloc = bytes => {
    const p = w.blood_alloc(bytes, 16) >>> 0
    if (!p) throw new Error('The browser refused the memory this needs')
    return p
  }
  const bytes = (p, n) => new Uint8Array(w.memory.buffer, p, n)
  const words = (p, n) => new BigUint64Array(w.memory.buffer, p, n)
  const chunk = alloc(CHUNK + QUERY)
  const st = alloc(128)
  let tables, needle, hits

  async function* chunks(file, overlap = 0) {
    const read = p => file.slice(p, Math.min(file.size, p + CHUNK + overlap)).arrayBuffer()
    const queue = []
    let next = 0
    for (let p = 0; p < file.size; p += CHUNK) {
      while (queue.length < AHEAD && next < file.size) { queue.push(read(next)); next += CHUNK }
      yield [p, new Uint8Array(await queue.shift())]
    }
  }

  let last = Promise.resolve()
  /** One scan at a time: they share the tables. Resolves to null if stop() turns true. */
  function index(...args) {
    const mine = last.then(() => scan(...args))
    last = mine.catch(() => {})
    return mine
  }

  async function scan(file, onProgress = () => {}, stop = () => false) {
    if (stop()) return null
    tables ??= { stack: alloc(DEPTH * 40), log: alloc(LOG * 16), big: alloc(BIG * 40) }
    const { stack, log, big } = tables
    words(st, 16).fill(0n)
    let err = 0, bom = 0
    for await (const [p, buf] of chunks(file)) {
      if (stop()) return null
      const n = buf.length, padded = (n + 63) & ~63, mem = bytes(chunk, padded)
      mem.set(buf)
      mem.fill(32, n)
      if (p === 0 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) { mem.fill(32, 0, 3); bom = 3 }
      err = Number(w.og_index(chunk, padded, BigInt(p), st, 16, stack, DEPTH * 5, log, LOG * 2, big, BIG * 5))
      if (err) break
      onProgress(p + n)
    }

    const s = Array.from(words(st, 16), Number)
    const [inString, , depth, containers, maxDepth, nlog, nbig] = s
    const idx = { bom, size: file.size, limit: file.size, containers, maxDepth, records: s[8], error: null, big: new Map(), marks: null }
    if (err) idx.error = { at: s[7], why: WHY[err] }
    else if (inString) idx.error = { at: file.size, why: 'the file ends inside a string' }
    else if (depth) idx.error = { at: file.size, why: `the file ends with ${depth} bracket${depth > 1 ? 's' : ''} still open` }
    if (err) idx.limit = s[7]

    const L = words(log, nlog * 2), at = new Float64Array(nlog), level = new Uint16Array(nlog), child = new Float64Array(nlog)
    for (let i = 0; i < nlog; i++) {
      at[i] = Number(L[i * 2] & 0xffffffffffffn)
      level[i] = Number(L[i * 2] >> 48n)
      child[i] = Number(L[i * 2 + 1])
    }
    idx.marks = { at, level, child }
    const B = words(big, nbig * 5)
    for (let i = 0; i < nbig; i++) {
      const r = B.subarray(i * 5, i * 5 + 5)
      idx.big.set(Number(r[0]), { end: Number(r[1]), commas: Number(r[2]), depth: Number(r[3] & 0xffffn), from: Number(r[3] >> 16n), to: Number(r[4]) })
    }
    // Brackets still open at the end (or at the break) are browsable up to there.
    const S = words(stack, depth * 5)
    for (let d = 0; d < depth; d++) {
      const commas = d + 1 < depth ? Number(S[(d + 1) * 5 + 1]) : s[8]
      idx.big.set(Number(S[d * 5]), { end: idx.limit, commas, depth: d + 1, from: Number(S[d * 5 + 3]), to: nlog, open: true })
    }
    if (depth) idx.records = Number(S[1])
    if (err === 1 && depth) idx.error.why = `expected ${S[(depth - 1) * 5 + 4] === 123n ? '}' : ']'} here`
    idx.root = { from: 0, to: nlog }
    idx.bytes = nlog * 18 + idx.big.size * 100
    return idx
  }

  /** Calls onHits(positions, bytesDone) as it goes. Return false from it to stop. Resolves to the total count. */
  async function find(file, text, fold, onHits) {
    const nds = text ? spellings(text).map(t => new TextEncoder().encode(fold ? t.replace(/[A-Z]/g, c => c.toLowerCase()) : t)).filter(nd => nd.length <= QUERY) : []
    if (!nds.length) return 0
    needle ??= alloc(QUERY)
    hits ??= alloc(HITS * 8)
    let total = 0, before = -9
    for await (const [p, buf] of chunks(file, Math.max(...nds.map(nd => nd.length)) - 1)) {
      bytes(chunk, buf.length).set(buf)
      // HITS bytes at a time, so there's room even if every byte is a hit.
      for (let o = 0; o < Math.min(CHUNK, buf.length); o += HITS) {
        const found = nds.map(nd => {
          bytes(needle, nd.length).set(nd)
          const n = Number(w.og_find(chunk + o, Math.min(HITS + nd.length - 1, buf.length - o), needle, nd.length, fold ? 1 : 0, BigInt(p + o), hits, HITS, 0n))
          return Float64Array.from(words(hits, n), Number)
        }).filter(at => at.length)
        let at = found[0] ?? new Float64Array(0)
        if (nds.length > 1 && at.length) {
          if (found.length > 1) at = Float64Array.from(found.flatMap(f => [...f])).sort()
          // An escaped quote is found as \" and again as the " inside it. That's one hit.
          at = at.filter(p => { const twin = p - before < 2; if (!twin) before = p; return !twin })
        }
        total += at.length
        if (onHits(at, Math.min(p + o + HITS, file.size)) === false) return total
      }
    }
    return total
  }

  return { index, find, memory: () => w.memory.buffer.byteLength }
}
