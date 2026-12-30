import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { kernel, CHUNK } from '../web/kernel.js'
import { Tree } from '../web/tree.js'

const mod = new WebAssembly.Module(fs.readFileSync(new URL('../web/onegig.wasm', import.meta.url)))
const k = kernel(mod)
const load = async t => { const f = new Blob([t]); const idx = await k.index(f); return { f, idx, tree: new Tree(f, idx) } }

let s = 11
const r = n => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) % n
const STR = ['', 'a', 'שלום 🎉', 'q"uote', 'back\\slash', '\\', '\\"', '{[,]}', 'line\nbreak', 'x'.repeat(70), '\u0001']
const rnd = d => {
  const t = r(d > 5 ? 4 : 7)
  if (t === 0) return STR[r(STR.length)] + r(100)
  if (t === 1) return r(1e6) / 100 - 500
  if (t === 2) return [true, false, null][r(3)]
  if (t === 3) return STR[r(STR.length)]
  if (t === 4 || t === 6) return Array.from({ length: r(6) }, () => rnd(d + 1))
  return Object.fromEntries(Array.from({ length: r(6) }, (_, i) => [STR[r(STR.length)] + i, rnd(d + 1)]))
}

// Opens every container and rebuilds the value from rows alone.
async function rebuild(tree, box) {
  const vals = []
  for (let i = 0; i < box.n; i++) {
    const node = await tree.child(box, i)
    assert.equal(node.err, null)
    let v
    if (node.kind === 'object' || node.kind === 'array') {
      const b = await tree.open(box, i)
      const inner = b ? await rebuild(tree, b) : []
      v = node.kind === 'array' ? inner.map(x => x[1]) : Object.fromEntries(inner)
    } else v = JSON.parse(await tree.rd.text(node.start, node.end))
    vals.push([node.key ? await tree.key(node) : i, v])
  }
  return vals
}

test('random values come back the same, minified and indented', async () => {
  for (let i = 0; i < 400; i++) {
    const v = rnd(0), { tree, idx } = await load(JSON.stringify(v, null, i % 3))
    assert.equal(idx.error, null)
    assert.deepEqual((await rebuild(tree, tree.root)).map(x => x[1]), [v])
  }
})

test('json lines, with scalars in between', async () => {
  for (let i = 0; i < 100; i++) {
    const vs = Array.from({ length: 1 + r(30) }, () => rnd(3)), { tree, idx } = await load(vs.map(v => JSON.stringify(v)).join('\n') + '\n')
    assert.equal(idx.records, vs.length)
    assert.deepEqual((await rebuild(tree, tree.root)).map(x => x[1]), vs)
  }
})

test('big file: every jump lands on the right row', async () => {
  const recs = Array.from({ length: 60000 }, (_, i) => ({ id: i, v: rnd(2), pad: 'p'.repeat(r(300)) }))
  recs[777].blob = 'z'.repeat(3 << 20)
  recs[888].list = Array.from({ length: 400000 }, (_, i) => i)
  const text = JSON.stringify({ meta: { n: 1 }, data: { rows: recs } }), { tree, idx } = await load(text)
  const raw = Buffer.from(text)
  assert.ok(raw.length > CHUNK * 2)
  assert.ok(idx.bytes < 100_000)
  const top = await tree.open(tree.root, 0), data = await tree.open(top, 1), rows = await tree.open(data, 0)
  assert.equal(rows.n, recs.length)
  for (const i of [0, 1, 776, 777, 778, 888, 889, 59999, ...Array.from({ length: 300 }, () => r(60000)).slice(0, 80)]) {
    const n = await tree.child(rows, i)
    assert.deepEqual(JSON.parse(await tree.rd.text(n.start, n.end)), recs[i])
  }
  for (let j = 0; j < 60; j++) {
    const i = r(60000), mark = `{"id":${i},`, byte = raw.indexOf(mark) + 7
    const row = await tree.rowAt(byte, true)
    assert.equal(await tree.path(row), `.data.rows[${i}].id`)
    const [d] = await tree.view(row, 1)
    assert.equal(d.text, String(i))
  }
  const row = await tree.rowAt(raw.indexOf('399998'), true)
  assert.equal(await tree.path(row), '.data.rows[888].list[399998]')
  const before = tree.root.rows
  tree.close(tree.root, 0)
  assert.equal(tree.root.rows, 1)
  assert.ok(before > 400000)
})

test('rows and find agree after opening and closing', async () => {
  const { tree } = await load(JSON.stringify(Array.from({ length: 50 }, () => rnd(0))))
  await tree.open(tree.root, 0)
  for (let i = 0; i < 200; i++) {
    const { box, i: c } = tree.find(r(tree.root.rows))
    tree.kid(box, c) && r(2) && box !== tree.root ? tree.close(box, c) : await tree.open(box, c)
    for (let j = 0; j < tree.root.rows; j++) { const f = tree.find(j); assert.equal(tree.rowOf(f.box, f.i), j) }
  }
})

test('broken files', async () => {
  const at = async (t, pos, re) => { const { idx } = await load(t); assert.equal(idx.error?.at, pos, t); assert.match(idx.error.why, re) }
  await at('{"a":[1,2}', 9, /expected ]/)
  await at('[1,2]]', 5, /closes nothing/)
  await at('[1,2', 4, /1 bracket still open/)
  await at('[1,"ab', 6, /inside a string/)
  await at('1,2', 1, /comma/)
  for (const [t, n] of [['1\n2\n3,\n4', 3], ['"a","b"', 1], ['{"a":1},{"a":2}', 1]]) assert.equal((await load(t)).idx.records, n, t)
  const errs = async t => { const { tree } = await load(t); const b = await tree.open(tree.root, 0); return Promise.all(Array.from({ length: b.n }, async (_, i) => (await tree.child(b, i)).err)) }
  assert.deepEqual(await errs('[1,,2]'), [null, 'missing value', null])
  assert.deepEqual(await errs('[1,2,]'), [null, null, 'missing value'])
  assert.deepEqual(await errs('[1 2,3]'), ['expected a comma after the value', null])
  assert.deepEqual(await errs('{"a" 1,"b":2,c:3}'), ['expected a colon after the key', null, 'expected a key in quotes'])
  assert.deepEqual(await errs('[tru,01,1]'), ['not a JSON value', 'not a JSON value', null])
  const { tree } = await load('{"a":[1,2,{"b":3')
  assert.equal(tree.root.n, 1)
  const o = await tree.open(tree.root, 0), a = await tree.open(o, 0), b = await tree.open(a, 2)
  assert.equal((await tree.child(b, 0)).kind, 'number')
})

test('empty, spaces, BOM, deep nesting', async () => {
  for (const t of ['', '  \n ']) assert.equal((await load(t)).idx.records, 0)
  const bom = await load('\ufeff{"a":1}')
  assert.equal(bom.idx.records, 1)
  const deep = await load('['.repeat(10000) + ']'.repeat(10000))
  assert.equal(deep.idx.maxDepth, 10000)
  assert.equal(deep.idx.error, null)
  assert.match((await load('['.repeat(70000))).idx.error.why, /deeper/)
})

test('search matches a plain scan, across chunk edges', async () => {
  const words = ['Timeout', 'timeout', 'TIMEOUT', 'time', 'שלום', '"id":', 'a', 'xyzzy']
  let t = Array.from({ length: 3e6 }, () => words[r(8)]).join(' ')
  t = t.slice(0, CHUNK - 3) + 'needle' + t.slice(CHUNK - 3)
  const buf = Buffer.from(t), f = new Blob([buf]), low = Buffer.from(t.replace(/[A-Z]/g, c => c.toLowerCase()))
  for (const [q, fold] of [['timeout', true], ['Timeout', false], ['xyzzy', true], ['needle', true], ['שלום', true], ['nothing here', true]]) {
    const got = []
    const n = await k.find(f, q, fold, at => { for (const x of at) got.push(x) })
    const want = [], hay = fold ? low : buf
    for (let p = -1; (p = hay.indexOf(q, p + 1)) >= 0;) want.push(p)
    assert.equal(n, want.length, q)
    assert.deepEqual(got, want)
  }
})

test('search finds text the file wrote with escapes', async () => {
  const t = '["José","Jos\\u00e9","Jos\\u00E9","say \\"hi\\"","https:\\/\\/x.io\\/a","https://x.io/a","C:\\\\dir","\\ud83c\\udf89"]'
  assert.equal(JSON.parse(t)[6], 'C:\\dir')
  for (const [q, n] of [['José', 3], ['say "hi"', 1], ['https://x.io/a', 2], ['C:\\dir', 1], ['🎉', 1], ['"hi', 1], ['u00e9', 2]]) assert.equal(await k.find(new Blob([t]), q, true, () => {}), n, q)
  const slashes = 'a\\/b '.repeat(2e6), at = []
  assert.equal(await k.find(new Blob([slashes]), '/', true, p => { for (const x of p) at.push(x) }), 2e6)
  assert.ok(at.every((p, i) => p === i * 5 + 1))
})

test('a number with thousands of digits is still a number', async () => {
  const { tree } = await load('[' + '9'.repeat(5000) + ']')
  assert.equal((await tree.child(await tree.open(tree.root, 0), 0)).err, null)
})

test('BOM files open, not just count', async () => {
  const { tree } = await load('\ufeff{"a":1,"b":2}')
  assert.deepEqual((await rebuild(tree, tree.root)).map(x => x[1]), [{ a: 1, b: 2 }])
})

test('two files at once: the first stops, the second is right', async () => {
  const a = new Blob(['[' + '{"a":[1,2]},'.repeat(3e6) + '1]']), b = new Blob(['[' + '7,'.repeat(6e6) + '7]'])
  let stop = false
  const first = k.index(a, () => {}, () => stop)
  stop = true
  const second = await k.index(b)
  assert.equal(await first, null)
  assert.equal(second.error, null)
  assert.equal(second.containers, 1)
})

test('millions of bare values stay cheap', async () => {
  const { tree, idx } = await load('12345\n'.repeat(1e6))
  assert.equal(idx.records, 1e6)
  assert.ok(tree.root.marks.length > 50)
  const [d] = await tree.view(777777, 1)
  assert.equal(d.text, '12345')
  assert.equal(d.i, 777777)
  assert.ok(tree.segs.size < 3)
})

test('very deep nesting: jumping in stops at a sane depth', async () => {
  const { tree } = await load('['.repeat(10000) + ']'.repeat(10000))
  const t = performance.now(), row = await tree.rowAt(10001, true), path = await tree.path(row)
  assert.ok(row >= 400 && row < 1000, 'row ' + row)
  assert.match(path, /^(\[0\])+$/)
  assert.ok(performance.now() - t < 3000)
})

test('closing a parent while a child is opening', async () => {
  const { tree } = await load('{"a":[1,2,3]}')
  const o = await tree.open(tree.root, 0)
  tree.segs.clear()
  const late = tree.open(o, 0)
  tree.close(tree.root, 0)
  assert.equal(await late, null)
  assert.equal(tree.root.rows, 1)
})

test('search keeps every position when hits are dense', async () => {
  let n = 0, last = -1
  const total = await k.find(new Blob(['a'.repeat(9e6)]), 'aa', true, at => { for (const p of at) { if (p === last + 1) n++; last = p } })
  assert.equal(total, 9e6 - 1)
  assert.equal(n, total)
})

test('long keys keep their full path', async () => {
  const key = 'k'.repeat(3000) + ' "x', { tree } = await load(JSON.stringify({ [key]: 1 }))
  await tree.open(tree.root, 0)
  assert.equal(await tree.path(1), `[${JSON.stringify(key)}]`)
})
