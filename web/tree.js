// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
// The tree on top of the index: which rows exist, what each one says, and where a byte lives.
// The file stays on disk. Only the 64 KB or so around the rows on screen is read.
const PAGE = 1 << 18
const WS = c => c === 32 || c === 10 || c === 13 || c === 9
const NUM = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/
const PREVIEW = 400
const REVEAL = 500 // levels opened by one jump

export class Reader {
  constructor(file, limit) { this.file = file; this.limit = limit; this.pages = new Map() }

  async page(k) {
    let p = this.pages.get(k)
    if (p) this.pages.delete(k)
    else p = this.file.slice(k * PAGE, Math.min(this.limit, (k + 1) * PAGE)).arrayBuffer().then(b => new Uint8Array(b))
    this.pages.set(k, p)
    if (this.pages.size > 64) this.pages.delete(this.pages.keys().next().value)
    return p
  }

  async bytes(from, to) {
    to = Math.min(to, this.limit)
    if (to - from > PAGE * 4) return new Uint8Array(await this.file.slice(from, to).arrayBuffer())
    const out = new Uint8Array(Math.max(0, to - from))
    for (let p = from; p < to;) {
      const k = Math.floor(p / PAGE), pg = await this.page(k), a = p - k * PAGE
      const part = pg.subarray(a, a + to - p)
      out.set(part, p - from)
      p += part.length
    }
    return out
  }

  async text(from, to) { return new TextDecoder().decode(await this.bytes(from, to)) }
}

// Walks bytes; `c` is the current byte, or -1 at the end.
class Cursor {
  constructor(rd, pos) { this.rd = rd; this.pos = pos; this.buf = new Uint8Array(0); this.base = pos }
  async peek() {
    const i = this.pos - this.base
    if (i >= 0 && i < this.buf.length) return this.buf[i]
    if (this.pos >= this.rd.limit) return -1
    const k = Math.floor(this.pos / PAGE)
    this.buf = await this.rd.page(k)
    this.base = k * PAGE
    return this.buf[this.pos - this.base]
  }
  /** Moves to the first byte where stop(byte) is true. */
  async until(stop) {
    while (await this.peek() !== -1) {
      const { buf, base } = this
      let i = this.pos - base
      while (i < buf.length && !stop(buf[i])) i++
      this.pos = base + i
      if (i < buf.length) return buf[i]
    }
    return -1
  }
  ws() { return this.until(c => !WS(c)) }
  /** From an opening quote to just past the closing one. False if the file ends first. */
  async string() {
    this.pos++
    for (;;) {
      const c = await this.until(c => c === 34 || c === 92)
      if (c === -1) return false
      this.pos += c === 34 ? 1 : 2
      if (c === 34) return true
    }
  }
  /** Past a container under 1 MB; returns its child count. */
  async container() {
    let depth = 0, commas = 0, solid = false, str = false, esc = false
    while (await this.peek() !== -1) {
      const { buf, base } = this
      for (let i = this.pos - base; i < buf.length; i++) {
        const c = buf[i], b = c | 32
        if (str) {
          if (esc) esc = false
          else if (c === 92) esc = true
          else if (c === 34) str = false
          continue
        }
        if (b === 125 && --depth === 0) {
          this.pos = base + i + 1
          return { count: solid ? commas + 1 : 0 }
        }
        if (depth === 1 && b !== 125 && !WS(c)) { solid = true; if (c === 44) commas++ }
        if (c === 34) str = true
        else if (b === 123) depth++
      }
      this.pos = base + buf.length
    }
    return { count: solid ? commas + 1 : 0, open: true }
  }
}

export class Tree {
  /** The whole file, or just `node` from another tree over the same file. */
  constructor(file, idx, node = null, prefix = '', rd = null) {
    this.idx = idx
    this.rd = rd ?? new Reader(file, idx.limit)
    this.segs = new Map()
    this.prefix = prefix
    const big = node && idx.big.get(node.start)
    this.root = node ? this.box(node, big?.depth ?? 0, big) : this.box({ start: idx.bom - 1, end: idx.limit, kind: 'root', count: idx.records }, 0, idx.root)
    this.root.rows = this.root.n
  }

  /** An expandable container: its children, its saved positions, and which children are open. */
  box(node, depth, range, parent = null, i = 0) {
    const { at, level, child } = this.idx.marks, marks = [{ i: 0, pos: node.start + 1 }]
    if (range) for (let k = range.from; k < range.to; k++) if (level[k] === depth && at[k] >= node.start && at[k] < node.end) marks.push({ i: child[k], pos: at[k] })
    return { node, depth, level: parent ? parent.level + 1 : 0, marks, parent, i, n: node.count, kids: [], rows: 0 }
  }

  boxOf(node, parent) { const big = this.idx.big.get(node.start); return this.box(node, big?.depth ?? parent.depth + 1, big, parent, node.i) }

  async segment(box, k) {
    const from = box.marks[k], to = box.marks[k + 1]?.i ?? box.n, key = from.pos + ':' + box.depth
    let seg = this.segs.get(key)
    if (seg) { this.segs.delete(key); this.segs.set(key, seg); return seg }
    seg = await this.parse(box, from, to)
    this.segs.set(key, seg)
    if (this.segs.size > 48) this.segs.delete(this.segs.keys().next().value)
    return seg
  }

  async parse(box, from, to) {
    const c = new Cursor(this.rd, from.pos), out = [], top = box.node.kind === 'root', inObj = box.node.kind === 'object'
    const over = x => x === -1 || x === 44 || (x | 32) === 125
    for (let i = from.i; i < to; i++) {
      const n = { i, key: null, from: 0, start: 0, end: 0, kind: 'bad', count: 0, err: null }
      out.push(n)
      let x = await c.ws()
      n.from = n.start = n.end = c.pos
      if (!top && over(x)) n.err = 'missing value'
      if (inObj && !n.err) {
        if (x === 34) {
          const a = c.pos
          await c.string()
          n.key = [a, c.pos]
          x = await c.ws()
          if (x === 58) { c.pos++; x = await c.ws() } else n.err = 'expected a colon after the key'
        } else n.err = 'expected a key in quotes'
        n.start = n.end = c.pos
        if (!n.err && over(x)) n.err = 'missing value'
      }
      if (!n.err) {
        await this.value(c, n, x)
        n.end = Math.min(c.pos, this.rd.limit)
      }
      if (top) {
        x = await c.peek()
        if (x !== -1 && !WS(x) && (x | 32) !== 123 && n.kind !== 'object' && n.kind !== 'array') {
          n.err ??= 'unexpected text after the value'
          await c.until(x => WS(x) || (x | 32) === 123)
        }
        continue
      }
      x = await c.ws()
      if (!over(x)) {
        n.err ??= 'expected a comma after the value'
        while (!over(x)) {
          if (x === 34) await c.string()
          else if ((x | 32) === 123) await this.skip(c)
          else c.pos++
          x = await c.until(x => x === 34 || over(x) || (x | 32) === 123)
        }
        n.end = Math.min(c.pos, this.rd.limit)
      }
      if (x === 44) c.pos++
    }
    return out
  }

  async skip(c) {
    const big = this.idx.big.get(c.pos)
    if (!big) return c.container()
    const p = c.pos
    c.pos = big.end
    if (big.count === undefined) {
      big.count = big.commas + 1
      if (!big.commas) {
        const inner = new Cursor(this.rd, p + 1), x = await inner.ws()
        if (inner.pos >= big.end || (x | 32) === 125) big.count = 0
      }
    }
    return big
  }

  async value(c, n, x) {
    if (x === 34) {
      n.kind = 'string'
      if (!await c.string()) n.err = 'this string never ends'
    } else if ((x | 32) === 123) {
      n.kind = x === 123 ? 'object' : 'array'
      const r = await this.skip(c)
      n.count = r.count
      n.open = !!r.open
    } else {
      const a = c.pos
      await c.until(x => WS(x) || x === 44 || x === 34 || (x | 32) === 125 || (x | 32) === 123)
      const t = c.pos - a > 1 << 20 ? '' : await this.rd.text(a, c.pos)
      n.kind = t === 'true' || t === 'false' ? 'bool' : t === 'null' ? 'null' : NUM.test(t) ? 'number' : 'bad'
      if (n.kind === 'bad') n.err = 'not a JSON value'
    }
  }

  async child(box, i) {
    let lo = 0, hi = box.marks.length - 1
    while (lo < hi) { const m = (lo + hi + 1) >> 1; box.marks[m].i <= i ? lo = m : hi = m - 1 }
    return (await this.segment(box, lo))[i - box.marks[lo].i]
  }

  /** Splits a row number inside `box` into the open boxes above it and a child index. */
  find(row) {
    for (let box = this.root; ;) {
      let before = 0, into = null
      for (const k of box.kids) {
        const at = k.i + before
        if (row <= at) break
        if (row <= at + k.rows) { into = k; row -= at + 1; break }
        before += k.rows
      }
      if (!into) return { box, i: row - before }
      box = into
    }
  }

  rowOf(box, i) {
    let row = 0
    for (; ; i = box.i, box = box.parent, row++) {
      row += i
      for (const k of box.kids) { if (k.i >= i) break; row += k.rows }
      if (!box.parent) return row
    }
  }

  grow(box, by) { for (let b = box; b; b = b.parent) b.rows += by }

  attached(box) {
    for (; box.parent; box = box.parent) if (!box.parent.kids.includes(box)) return false
    return true
  }

  kid(box, i) { return box.kids.find(k => k.i === i) }

  async open(box, i) {
    const had = this.kid(box, i)
    if (had) return had
    const node = await this.child(box, i)
    if (!node?.count || !this.attached(box)) return null
    const again = this.kid(box, i)
    if (again) return again
    const k = this.boxOf(node, box)
    box.kids.push(k)
    box.kids.sort((a, b) => a.i - b.i)
    this.grow(k, k.n)
    return k
  }

  close(box, i) {
    const k = this.kid(box, i)
    if (!k) return
    this.grow(box, -k.rows)
    box.kids.splice(box.kids.indexOf(k), 1)
  }

  async view(top, n, focus = -1) {
    const out = []
    for (let r = top; r < Math.min(top + n, this.root.rows); r++) {
      const { box, i } = this.find(r)
      out.push(this.describe(await this.child(box, i), box, r, focus))
    }
    return Promise.all(out)
  }

  /** `focus` is a byte to keep in sight when a long string has to be cut. */
  async describe(node, box, row, focus = -1) {
    const d = { row, depth: box.level, i: node.i, name: null, kind: node.kind, count: node.count, open: !!this.kid(box, node.i), start: node.start, end: node.end, err: node.err, text: '', cut: false, siblings: box.n }
    if (node.key) d.name = await this.key(node)
    if (node.kind === 'object' || node.kind === 'array') {
      if (!d.open && node.count) d.text = (await this.rd.text(node.start, Math.min(node.end, node.start + PREVIEW))).replace(/\s+/g, ' ').replace(/\ufffd+$/, '')
    } else {
      const from = focus > node.start + PREVIEW - 80 && focus < node.end ? focus - 60 : node.start
      d.text = (await this.rd.text(from, Math.min(node.end, from + PREVIEW))).replace(/^\ufffd+|\ufffd+$/g, '')
      d.cut = from + PREVIEW < node.end
      if (from > node.start) d.text = '…' + d.text
    }
    return d
  }

  async key(node, max = 2000) {
    const raw = await this.rd.text(node.key[0], Math.min(node.key[1], node.key[0] + max))
    try { return JSON.parse(raw) } catch { return raw }
  }

  /** Path of a row, written the way you'd type it in JavaScript or jq. */
  async path(row) {
    let { box, i } = this.find(row), node = await this.child(box, i)
    const parts = []
    for (; box; node = box.node, i = box.i, box = box.parent) {
      if (box.node.kind === 'root') { if (box.n > 1) parts.push(`[${i}]`); break }
      if (!node.key) { parts.push(`[${i}]`); continue }
      const k = await this.key(node, 1 << 20)
      parts.push(/^[A-Za-z_$][\w$]*$/.test(k) ? '.' + k : `[${JSON.stringify(k)}]`)
    }
    return this.prefix + parts.reverse().join('') || '.'
  }

  async raw(row, max) {
    const { box, i } = this.find(row), node = await this.child(box, i)
    if (node.end - node.start > max) return null
    const t = await this.rd.text(node.start, node.end)
    if (node.kind === 'string') try { return JSON.parse(t) } catch {}
    return t
  }

  async childAt(box, byte) {
    let lo = 0, hi = box.marks.length - 1
    while (lo < hi) { const m = (lo + hi + 1) >> 1; box.marks[m].pos <= byte ? lo = m : hi = m - 1 }
    const seg = await this.segment(box, lo)
    let a = 0, b = seg.length - 1
    while (a < b) { const m = (a + b + 1) >> 1; seg[m].from <= byte ? a = m : b = m - 1 }
    return seg[a]
  }

  /** Row holding a byte. With `expand`, opens whatever is in the way; otherwise stops at the closest visible row. */
  async rowAt(byte, expand) {
    let box = this.root
    if (!box.n) return 0
    for (let level = 0; ; level++) {
      const node = await this.childAt(box, byte)
      const inside = node.count && byte > node.start && byte < node.end
      const next = inside && (expand && level < REVEAL ? await this.open(box, node.i) : this.kid(box, node.i))
      if (!next) return this.rowOf(box, node.i)
      box = next
    }
  }
}
