// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
import { kernel, MAX_HITS } from './kernel.js'
import { Tree } from './tree.js'
import { profile, pack, columns, KIND } from './profile.js'
import { OBJECT, ARRAY, value, text, plain, brief } from './walk.js'
import { sample } from './sample.js'

const BINS = 4096
const unquote = t => { try { return JSON.parse(t) } catch { return t } }
const LONG = 1 << 18 // a record above this is read field by field
const ready = WebAssembly.compileStreaming(fetch('onegig.wasm')).then(kernel).catch(() => { postMessage({ ev: 'dead' }); return new Promise(() => {}) })
let file, trees = {}, lists = [], hits = new Float64Array(0), nhits = 0, search = 0, load = 0, recs = 0

const ident = k => /^[A-Za-z_$][\w$]*$/.test(k) ? '.' + k : `[${JSON.stringify(k)}]`

const scale = (f, by) => { f.count *= by; if (f.one) scale(f.one, by); for (const k of f.kids) scale(k, by) }

/** Lists worth a place in the sidebar: every array, or very wide object, not inside another list. */
async function findLists(tree, top) {
  const out = []
  const add = (box, f, keys, name) => {
    if (f?.one?.est && f.kinds[ARRAY] === 1) scale(f.one, box.n / f.one.count)
    const item = f?.one, share = item ? item.kinds[OBJECT] / (item.count || 1) : 0
    out.push({ box, keys, name, rows: box.n, from: box.marks[0].pos, to: box.node.end, bytes: f?.bytes ?? box.node.end - box.node.start, table: share > 0.8 && item.kids.length > 0, columns: item ? columns(item) : [] })
  }
  const visit = async (node, box, f, keys, depth) => {
    if (node.kind === 'array' || node.count > 200) { if (node.count) add(box, f, keys, keys.at(-1) ?? ''); return }
    if (node.kind !== 'object' || depth > 4) return
    for (let i = 0; i < box.n; i++) {
      const kid = await tree.child(box, i)
      if (!kid.count || !kid.key) continue
      const name = await tree.key(kid)
      await visit(kid, tree.boxOf(kid, box), f?.kids.find(k => k.name === name), [...keys, name], depth + 1)
    }
  }
  if (tree.root.n > 1) add(tree.root, top, [], '')
  else if (tree.root.n) { const n = await tree.child(tree.root, 0); await visit(n, tree.boxOf(n, tree.root), top, [], 0) }
  return out.sort((a, b) => b.bytes - a.bytes).slice(0, 40)
}

// Picks the wanted columns out of one record.
class Cells {
  constructor(want, got, path = '') { this.want = want; this.got = got; this.path = path }
  kid(b, s, e) { return new Cells(this.want, this.got, this.path + '\n' + plain(text(b, s, e))) }
  item() { return QUIET }
  leaf(kind, b, from, s, e) {
    const c = this.want.get(this.path)
    if (c !== undefined) this.got[c] = [kind, brief(kind, b, s, e)]
  }
  box(kind, b, from, s, e, n) {
    const c = this.want.get(this.path)
    if (c !== undefined) this.got[c] = [kind, n]
  }
}
async function longCells(tree, node, parent, want, got, path = '') {
  const box = tree.boxOf(node, parent)
  for (let i = 0; i < Math.min(box.n, 1000); i++) { // shortcut: columns come from an object's first 200 keys, so 1000 is plenty
    const n = await tree.child(box, i), kind = KIND[n.kind]
    if (!n.key) continue
    const p = path + '\n' + await tree.key(n), c = want.get(p)
    if (c !== undefined) got[c] = [kind, kind === OBJECT || kind === ARRAY ? n.count : brief(kind, await tree.rd.bytes(n.start, Math.min(n.end, n.start + 400)), 0, n.end - n.start)]
    else if (kind === OBJECT && [...want.keys()].some(k => k.startsWith(p + '\n'))) await longCells(tree, n, box, want, got, p)
  }
}

const QUIET = { kid: () => QUIET, item: () => QUIET, leaf() {}, box() {} }

const ops = {
  async open(f) {
    const mine = ++load
    search++
    nhits = 0
    const k = await ready, next = f ?? sample()
    if (!next.size) await next.arrayBuffer() // a deleted file also reports size 0, but reading it throws
    postMessage({ ev: 'loading', name: next.name, size: next.size })
    const t = performance.now()
    let shown = 0
    const idx = await k.index(next, done => {
      if (performance.now() - shown < 30 || mine !== load) return
      shown = performance.now()
      postMessage({ ev: 'progress', done })
    }, () => mine !== load)
    if (!idx || mine !== load) return null
    const all = new Tree(next, idx), top = await profile(all), found = await findLists(all, top)
    if (idx.records === 1) await all.open(all.root, 0)
    if (mine !== load) return null
    const ms = performance.now() - t
    file = next
    trees = { all }
    lists = found
    return { ms, name: file.name, size: file.size, records: idx.records, error: idx.error, profile: pack(top), lists: lists.map(({ box, ...l }, i) => ({ ...l, id: i })) }
  },

  // nested rows, for the whole file ('all') or the selected record ('rec')
  async view(which, top, n, focus) { const t = trees[which]; return { rows: await t.view(top, n, focus), total: t.root.rows } },
  async toggle(which, row, want) {
    const tree = trees[which], { box, i } = tree.find(row), has = tree.kid(box, i)
    if (has && want !== true) tree.close(box, i)
    else if (!has && want !== false) await tree.open(box, i)
    return tree.root.rows
  },
  parent(which, row) {
    const tree = trees[which], { box } = tree.find(row)
    return box.parent ? tree.rowOf(box.parent, box.i) : row
  },
  seek: (which, byte) => trees[which].rowAt(byte, false),
  reveal: (which, byte) => trees[which].rowAt(byte, true),
  path: (which, row) => trees[which].path(row),
  async peek(which, row) {
    const t = trees[which], { box, i } = t.find(row), n = await t.child(box, i), raw = await t.rd.text(n.start, Math.min(n.end, n.start + 20000)), cut = n.end > n.start + 20000
    return { path: await t.path(row), text: n.kind === 'string' && !cut && !n.err ? unquote(raw) : raw, cut, long: n.kind === 'string' && n.end - n.start > 28 }
  },
  raw: (which, row) => trees[which].raw(row, 64e6),

  // tables
  async rows(id, top, n) {
    const { box, columns } = lists[id], tree = trees.all, want = new Map(columns.map((c, i) => ['\n' + c.keys.join('\n'), i]))
    const read = async i => {
      const node = await tree.child(box, i), got = []
      const long = node.end - node.start > LONG, b = await tree.rd.bytes(node.start, long ? node.start + 400 : node.end)
      if (node.kind === 'object' && long) await longCells(tree, node, box, want, got)
      else if (node.kind === 'object') value(b, 0, b.length, new Cells(want, got))
      return { i, at: node.start, end: node.end, name: node.key ? await tree.key(node) : null, cells: got, other: node.kind === 'object' ? null : text(b, 0, Math.min(b.length, 200)), err: node.err }
    }
    return Promise.all(Array.from({ length: Math.max(0, Math.min(n, box.n - top)) }, (_, j) => read(top + j)))
  },
  async rowAt(id, byte) { return (await trees.all.childAt(lists[id].box, byte)).i },
  /** Makes one record the 'rec' tree, with its smaller parts already open. */
  async record(id, i) {
    const mine = ++recs, { box, keys } = lists[id], all = trees.all, node = await all.child(box, i)
    const path = keys.map(ident).join('') + (node.key ? ident(await all.key(node)) : `[${i}]`)
    let rec = null
    if (node.count) {
      rec = new Tree(file, all.idx, node, path, all.rd)
      for (let c = Math.min(rec.root.n, 40) - 1; c >= 0 && rec.root.rows < 60; c--) {
        const kid = await rec.child(rec.root, c)
        if (kid.count && kid.count <= 12) {
          const b = await rec.open(rec.root, c)
          if (b && kid.kind === 'array') for (let j = Math.min(b.n, 6) - 1; j >= 0 && rec.root.rows < 60; j--) await rec.open(b, j)
        }
      }
    }
    if (mine === recs) trees.rec = rec
    return { path, size: node.end - node.start, plain: node.count ? null : await all.rd.text(node.start, Math.min(node.end, node.start + 2000)), at: node.start, end: node.end, rows: rec?.root.rows ?? 0 }
  },
  async rawRecord(id, i) {
    const node = await trees.all.child(lists[id].box, i)
    return node.end - node.start > 64e6 ? null : trees.all.rd.text(node.start, node.end)
  },
  /** Which list and record hold a byte. */
  async where(byte) {
    const id = lists.findIndex(l => l.table && byte >= l.from && byte < l.to)
    return id < 0 ? null : { id, i: (await trees.all.childAt(lists[id].box, byte)).i }
  },

  async find(query, fold) {
    const mine = ++search, k = await ready, bins = new Uint32Array(BINS), f = file
    let total = 0, shown = 0
    nhits = 0
    const report = end => postMessage({ ev: 'found', id: mine, total, usable: nhits, end, bins })
    if (!query) return report(true)
    await k.find(f, query, fold, at => {
      if (mine !== search) return false
      total += at.length
      if (nhits + at.length > hits.length && hits.length < MAX_HITS) {
        const more = new Float64Array(Math.min(MAX_HITS, Math.max(1 << 16, (nhits + at.length) * 2)))
        more.set(hits.subarray(0, nhits))
        hits = more
      }
      const fit = at.subarray(0, hits.length - nhits)
      hits.set(fit, nhits)
      nhits += fit.length
      for (const p of at) bins[Math.floor(p / f.size * BINS)]++
      if (performance.now() - shown > 60) { shown = performance.now(); report(false) }
    })
    if (mine === search) report(true)
  },
  hit: i => hits[i],
  /** First hit at or after a byte. */
  hitFrom(byte) {
    let a = 0, b = nhits
    while (a < b) { const m = (a + b) >> 1; hits[m] < byte ? a = m + 1 : b = m }
    return a < nhits ? a : 0
  },
}

onmessage = async ({ data: { id, op, args } }) => {
  try { postMessage({ id, ok: await ops[op](...args) }) } catch (e) {
    postMessage({ id, err: /^Not(Readable|Found)Error$/.test(e.name) ? 'The browser can no longer read this file. It was probably moved or changed. Open it again.' : e.message })
  }
}
