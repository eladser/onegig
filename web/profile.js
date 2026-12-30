// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
// Where the bytes go. Big containers have exact sizes from the index; inside long lists it reads
// about SAMPLE bytes, picked by position so large records count for as much as they weigh.
import { STRING, NUMBER, BOOL, NULL, OBJECT, ARRAY, BAD, value, list, text, plain } from './walk.js'

const PIECES = 160 // of roughly 64 KB each
const ALL = 24     // lists with fewer pieces than this are read whole
const WIDE = 200   // an object with more keys than this is treated as a list
export const KIND = { string: STRING, number: NUMBER, bool: BOOL, null: NULL, object: OBJECT, array: ARRAY, bad: BAD }

// What one walk is worth and where it started.
let w = 1, base = 0, piece = 0, est = false

class Field {
  constructor(name, raw = null) {
    this.name = name
    this.raw = raw
    this.kids = []
    this.one = null
    this.bytes = this.self = this.count = 0
    this.kinds = new Float64Array(7)
    this.est = est
    this.wide = false
    this.seen = []
    this.seenIn = -1
    this.tally = new Map()
    this.nums = []
    this.met = 0
    this.words = ''
    this.dates = 0
  }
  item() { return this.one ??= new Field('[]') }
  kid(b, s, e, n) {
    if (this.wide) return this.item()
    const same = k => { const r = k?.raw; if (!r || r.length !== e - s) return false; for (let i = 0; i < r.length; i++) if (r[i] !== b[s + i]) return false; return true }
    if (same(this.kids[n])) return this.kids[n]
    const hit = this.kids.find(same)
    if (hit) return hit
    if (this.kids.length >= WIDE) return this.item()
    const k = new Field(plain(text(b, s, e)), b.slice(s, e))
    this.kids.push(k)
    return k
  }
  named(name) {
    let k = this.kids.find(k => k.name === name)
    if (!k) this.kids.push(k = new Field(name, new TextEncoder().encode(JSON.stringify(name).slice(1, -1))))
    return k
  }
  leaf(kind, b, from, s, e) {
    this.add(kind, e - from)
    if (this.seen.length < 8 && (this.seenIn !== piece || this.seen.length < 2)) {
      this.seenIn = piece
      this.seen.push({ at: base + s, text: text(b, s, Math.min(e, s + 160)), cut: e - s > 160 })
    }
    if (kind === STRING && this.words.length < 4000) this.words += plain(text(b, s + 1, Math.min(e - 1, s + 900))) + '   '
    if (kind === BOOL) this.tally?.set(b[s] === 116 ? 'true' : 'false', (this.tally.get(b[s] === 116 ? 'true' : 'false') ?? 0) + w)
    if (kind === NUMBER) this.num(+text(b, s, e))
    else if (kind === STRING && (this.tally || this.dates)) {
      if (e - s > 42) { this.tally = null; return }
      const t = text(b, s + 1, e - 1)
      this.tally?.set(t, (this.tally.get(t) ?? 0) + w)
      if (/^\d{4}-\d\d-\d\d/.test(t)) { const d = Date.parse(t); if (d === d) { this.num(d); this.dates++ } }
      if (this.tally?.size > 40) this.tally = null
    }
  }
  box(kind, b, from, s, e, n, inner) {
    this.add(kind, e - from)
    this.self += (e - from - inner) * w
    if (kind === ARRAY) this.num(n)
  }
  /** Keeps 4000 numbers, each one met having the same chance to stay. */
  num(n) {
    const i = this.met++ < 4000 ? this.nums.length : Math.floor(Math.random() * this.met)
    if (i < 4000) this.nums[i] = n
  }
  add(kind, size) { this.bytes += size * w; this.count += w; this.kinds[kind] += w }
}

export async function profile(tree) {
  const { idx, rd, root } = tree, top = new Field('')

  async function node(f, n, weight, guess) {
    const size = n.end - n.from, big = idx.big.get(n.start)
    if (!big) {
      w = weight; est = guess
      if (size > 1 << 20) { // one enormous value: its first bytes are enough
        f.add(KIND[n.kind], size)
        if (f.seen.length < 8) f.seen.push({ at: n.start, text: await rd.text(n.start, n.start + 160), cut: true })
        return
      }
      const b = await rd.bytes(n.from, n.end)
      w = weight; est = guess; base = n.from; piece++
      if (b.length) value(b, n.start - n.from, b.length, f, 0)
      return
    }
    w = weight
    f.add(KIND[n.kind], size)
    if (n.kind === 'array') f.num(n.count)
    await inside(f, tree.box(n, big.depth, big), n.start - n.from + 1, size, weight, guess)
  }

  /** The children of a big container (or of the file itself). */
  async function inside(f, box, lead, size, weight, guess) {
    const { marks } = box, keyed = box.node.kind === 'object', end = Math.max(box.node.end, marks[0].pos), span = end - marks[0].pos
    f.self += lead * weight
    if (keyed && box.n > WIDE) f.wide = true
    if (!f.wide && keyed) {
      let kids = 0
      for (let i = 0; i < box.n; i++) {
        const n = await tree.child(box, i)
        kids += n.end - n.from
        await node(n.key ? f.named(await tree.key(n)) : f.item(), n, weight, guess)
      }
      f.self += (span - kids) * weight
      return
    }
    const share = Math.max(6, Math.round(PIECES * span / idx.size * weight)), all = marks.length <= Math.max(ALL, share)
    for (let j = 0, n = all ? marks.length : share; j < n; j++) {
      let k = j
      if (!all) {
        const at = marks[0].pos + (j + Math.random()) / share * span
        let hi = marks.length - 1
        for (k = 0; k < hi;) { const m = (k + hi + 1) >> 1; marks[m].pos <= at ? k = m : hi = m - 1 }
      }
      const a = marks[k].pos, b = marks[k + 1]?.pos ?? end, len = b - a, wt = all ? weight : weight * span / (share * len), g = guess || !all
      if (len <= 1 << 20) {
        const buf = await rd.bytes(a, b)
        w = wt; est = g; base = a; piece++
        const r = list(buf, 0, buf.length, f, keyed)
        f.self += (len - r.inner) * wt
        continue
      }
      let kids = 0
      for (let i = marks[k].i; i < (marks[k + 1]?.i ?? box.n); i++) {
        const n = await tree.child(box, i)
        kids += n.end - n.from
        est = g
        await node(f.item(), n, wt, g)
      }
      f.self += (len - kids) * wt
    }
  }

  if (root.n === 1) await node(top, await tree.child(root, 0), 1, false)
  else if (root.n) {
    top.wide = true
    top.bytes = idx.size
    top.kinds[ARRAY] = 1
    top.count = 1
    await inside(top, root, 0, idx.size, 1, false)
  }
  return top
}

const NAMES = ['string', 'number', 'bool', 'null', 'object', 'array', 'bad']
export const mainKind = f => { let m = 0; for (let i = 1; i < 7; i++) if (i !== NULL && f.kinds[i] > f.kinds[m]) m = i; return f.kinds[m] ? NAMES[m] : 'null' }

/** Plain data for the page: sorted by size, small fields folded together. */
export function pack(f, depth = 0) {
  const kids = f.one ? [f.one, ...f.kids] : f.kids
  let list = kids.slice().sort((a, b) => b.bytes - a.bytes)
  const rest = list.splice(depth > 8 ? 0 : 60)
  const out = { name: f.name, bytes: f.bytes, self: f.self, count: f.count, est: f.est, kind: mainKind(f), seen: f.seen, ...(kids.length ? {} : { chart: chart(f, 9), words: f.words }), kids: list.map(k => pack(k, depth + 1)), item: false }
  if (f.one) { const i = list.indexOf(f.one); if (i >= 0) out.kids[i].item = true }
  if (rest.length) out.kids.push({ name: `${rest.length} smaller fields`, fold: true, bytes: rest.reduce((a, k) => a + k.bytes, 0), self: 0, count: 0, est: true, kind: 'object', seen: [], kids: [] })
  return out
}

/** A tiny summary for a column header: bars for numbers and dates, the top two for repeated text. */
export function chart(f, most = 2) {
  if (f.nums.length > 7 && f.count && (!f.dates || f.dates === f.met)) {
    let lo = Infinity, hi = -Infinity
    for (const n of f.nums) { if (n < lo) lo = n; if (n > hi) hi = n }
    if (hi > lo && Number.isFinite(hi - lo)) {
      const whole = f.nums.every(Number.isInteger) && !f.dates, bins = whole ? Math.min(12, hi - lo + 1) : 12, bars = Array(bins).fill(0)
      for (const n of f.nums) bars[Math.min(bins - 1, Math.floor((n - lo) / (hi - lo + (whole ? 1 : 0)) * bins))]++
      const max = Math.max(...bars)
      return { bars: bars.map(b => b / max), lo, hi, date: !!f.dates }
    }
  }
  const nil = f.kinds[NULL] / f.count, top = []
  if (f.tally && f.tally.size && f.tally.size <= 40 && f.count > 7 * f.tally.size) for (const [t, n] of f.tally) top.push([plain(t) || '""', n / f.count])
  if (nil > 0.005) top.push(['null', nil])
  return top.length ? { top: top.sort((a, b) => b[1] - a[1]).slice(0, most) } : null
}

/** Columns for a list of records: plain fields, one level of nested objects opened up. */
export function columns(item) {
  const out = []
  const add = (f, keys) => {
    if (mainKind(f) === 'object' && keys.length < 3 && f.kids.length && f.kids.length <= 12 && !f.one) return f.kids.forEach(k => add(k, [...keys, k.name]))
    const long = f.seen.reduce((m, s) => Math.max(m, s.cut ? 40 : s.text.length), mainKind(f) === 'number' ? f.nums.reduce((m, n) => Math.max(m, String(n).length), 0) : 0)
    out.push({ keys, kind: mainKind(f), chars: Math.max(long, mainKind(f) === 'array' ? 8 : 0), chart: chart(f) })
  }
  for (const k of item.kids) add(k, [k.name])
  return out.slice(0, 60)
}
