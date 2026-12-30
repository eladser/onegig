import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { kernel } from '../web/kernel.js'
import { Tree } from '../web/tree.js'
import { profile, pack, columns } from '../web/profile.js'

const k = kernel(new WebAssembly.Module(fs.readFileSync(new URL('../web/onegig.wasm', import.meta.url))))
const load = async f => { const idx = await k.index(f), tree = new Tree(f, idx); return { idx, tree, top: await profile(tree) } }
const at = (f, path) => path.split('.').reduce((n, s) => s === '[]' ? n.one : n.kids.find(k => k.name === s), f)
const sum = f => f.self + [f.one, ...f.kids].filter(Boolean).reduce((a, k) => a + k.bytes, 0)
const adds = f => { if (f.one || f.kids.length) { assert.ok(Math.abs(sum(f) - f.bytes) < 1 + f.bytes * 1e-9, `${f.name}: ${sum(f)} vs ${f.bytes}`); [f.one, ...f.kids].filter(Boolean).forEach(adds) } }

test('small file: exact sizes, keys included', async () => {
  const { top } = await load(new Blob(['{"a":[{"n":"xx","v":1},{"n":"y","v":22}],"b":null}']))
  assert.equal(top.bytes, 50)
  assert.equal(at(top, 'a.[].n').bytes, 8 + 7)
  assert.equal(at(top, 'a.[].v').bytes, 5 + 6)
  assert.equal(at(top, 'b').bytes, 8)
  assert.equal(at(top, 'a.[]').count, 2)
  adds(top)
})

test('sampled sizes land close to the truth, and always add up', async () => {
  const enc = s => new TextEncoder().encode(s).length, truth = { small: 0, blob: 0, tag: 0 }, recs = []
  for (let i = 0; i < 90000; i++) {
    const r = { id: i, small: 's'.repeat(i % 90), tag: ['red', 'green', 'red'][i % 3] }
    if (i % 1000 === 0) r.blob = 'b'.repeat(40000 + i)
    for (const f in truth) if (f in r) truth[f] += enc(`"${f}":"${r[f]}"`)
    recs.push(JSON.stringify(r))
  }
  const { top, idx } = await load(new Blob(['{"v":1,"rows":[', recs.join(','), ']}']))
  adds(top)
  assert.equal(Math.round(top.bytes), idx.size)
  for (const f in truth) { const got = at(top, 'rows.[].' + f).bytes; assert.ok(Math.abs(got / truth[f] - 1) < 0.15, `${f}: ${got} vs ${truth[f]}`) }
  const tag = columns(at(top, 'rows.[]')).find(c => c.keys[0] === 'tag')
  assert.equal(tag.chart.top[0][0], 'red')
  assert.ok(Math.abs(tag.chart.top[0][1] - 2 / 3) < 0.05)
})

test('odd shapes: json lines, wide objects, giant strings, deep nesting, scalars, broken', async () => {
  const lines = await load(new Blob(['{"a":1}\n{"a":2}\n{"a":3}\n']))
  assert.equal(at(lines.top, '[].a').count, 3)
  const wide = await load(new Blob([JSON.stringify(Object.fromEntries(Array.from({ length: 60000 }, (_, i) => ['k' + i, { x: i, pad: 'p'.repeat(20) }])))]))
  assert.ok(at(wide.top, '[].x').count > 50000)
  adds(wide.top)
  const str = await load(new Blob(['["', 'z'.repeat(5e6), '",7]']))
  assert.equal(str.top.one.bytes, 5e6 + 3)
  await load(new Blob(['['.repeat(10000) + ']'.repeat(10000)]))
  assert.equal((await load(new Blob(['42']))).top.bytes, 2)
  assert.equal((await load(new Blob(['']))).top.bytes, 0)
  for (const t of ['{"a":[1,2}', '[1,,2]', '{"a" 1,b:2}', '[tru', '{"a":"x', '{"a"', '{"a":']) pack((await load(new Blob([t]))).top)
})

test('charts describe the whole list, not its first part', async () => {
  const n = 300000, { top } = await load(new Blob([JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: i, at: new Date(1.7e12 + i * 6e4), ok: i % 4 > 0 })))])), c = columns(top.one)
  assert.ok(c[0].chart.lo < n * 0.02 && c[0].chart.hi > n * 0.98, 'id from ' + c[0].chart.lo + ' to ' + c[0].chart.hi)
  for (const i of [0, 1]) assert.ok(Math.min(...c[i].chart.bars) > 0.6, c[i].chart.bars.map(b => b.toFixed(2)).join(' '))
  assert.equal(c[1].chart.date, true)
  assert.equal(c[2].chart.top[0][0], 'true')
  assert.ok(Math.abs(c[2].chart.top[0][1] - 0.75) < 0.02)
})

test('dates mixed with numbers get no chart', async () => {
  const mix = Array.from({ length: 40 }, (_, i) => ({ v: i % 2 ? '2024-01-0' + (1 + i % 9) : 1e18 + i * 1e15 })), { top } = await load(new Blob([JSON.stringify(mix)]))
  assert.equal(columns(top.one)[0].chart?.bars, undefined)
})

test('paths and trees rooted inside the file', async () => {
  const { tree, idx } = await load(new Blob(['{"data":{"rows":[{"a":{"b":[5,6]}}]}}']))
  const row = await tree.child(await tree.open(await tree.open(await tree.open(tree.root, 0), 0), 0), 0)
  const sub = new Tree(tree.rd.file, idx, row, '.data.rows[0]', tree.rd)
  await sub.open(await sub.open(sub.root, 0), 0)
  assert.equal(await sub.path(3), '.data.rows[0].a.b[1]')
  assert.deepEqual((await sub.view(0, 9)).map(d => d.depth), [0, 1, 2, 2])
})

if (fs.existsSync('bench/data/shop-export.sizes.json')) test('the 1 GB shop file, against sizes counted while writing it', async () => {
  const f = await fs.openAsBlob('bench/data/shop-export.json'), idx = await k.index(f), tree = new Tree(f, idx)
  const t = performance.now(), top = await profile(tree), ms = performance.now() - t
  const sizes = JSON.parse(fs.readFileSync('bench/data/shop-export.sizes.json'))
  let worst = 0
  for (const [p, n] of Object.entries(sizes)) if (n > 5e6) { const g = at(top, p.replaceAll('[]', '.[]')); worst = Math.max(worst, Math.abs((g.bytes + g.count) / n - 1)) } // the writer counted commas
  console.log(`# profile ${ms.toFixed(0)} ms, worst field off by ${(worst * 100).toFixed(1)}%`)
  assert.ok(worst < 0.05)
})
