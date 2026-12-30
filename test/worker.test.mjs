// The real worker, with the browser parts it needs stubbed.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const wait = new Map()
let calls = 0
globalThis.fetch = async () => new Response(fs.readFileSync(new URL('../web/onegig.wasm', import.meta.url)), { headers: { 'content-type': 'application/wasm' } })
globalThis.onmessage = null
globalThis.postMessage = m => { if (m.id && !m.ev) { wait.get(m.id)(m); wait.delete(m.id) } }
await import('../web/worker.js')
const ask = (op, ...args) => new Promise((ok, no) => { wait.set(++calls, m => 'err' in m ? no(new Error(m.err)) : ok(m.ok)); globalThis.onmessage({ data: { id: calls, op, args } }) })
const open = async v => { const d = await ask('open', new File([typeof v === 'string' ? v : JSON.stringify(v)], 'f.json')); return { ...d, col: name => d.lists[0].columns.findIndex(c => c.keys.join('.') === name) } }
const small = i => ({ id: i, items: [i], ship: { city: 'Oslo' }, status: 'paid' })

test('cells of a record too long to read in one go', async () => {
  const long = { id: 7, items: Array.from({ length: 60000 }, (_, i) => i), ship: { city: 'Bergen' }, status: 'late' }
  const d = await open([long, ...Array.from({ length: 50 }, (_, i) => small(i))]), [r] = await ask('rows', 0, 0, 1)
  assert.ok(r.end - r.at > 1 << 18)
  assert.deepEqual(['id', 'items', 'ship.city', 'status'].map(c => r.cells[d.col(c)]), [[1, '7'], [5, 60000], [0, 'Bergen'], [0, 'late']])
})

test('a slow record never replaces a newer one', async () => {
  const slow = { id: 0, ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['p' + i, [[1], [2], [3]]])) }
  await open([slow, ...Array.from({ length: 50 }, (_, i) => small(i + 1))])
  await Promise.all([ask('record', 0, 0), ask('record', 0, 1)])
  const { rows } = await ask('view', 'rec', 0, 1)
  assert.equal(rows[0].text, '1')
})

test('cut cells say so', async () => {
  const digits = '1234567890'.repeat(8), heb = '\\u05e9'.repeat(100), odd = 'x'.repeat(298) + '\\\\'.repeat(9)
  const d = await open(`[${Array(9).fill(`{"n":${digits},"huge":${'9'.repeat(400)},"s":"${heb}","o":"${odd}","ok":"\\u05e9"}`).join()}]`), [r] = await ask('rows', 0, 0, 1), cell = c => r.cells[d.col(c)][1]
  assert.equal(cell('n'), digits)
  assert.match(cell('huge'), /^9+…$/)
  assert.match(cell('s'), /^ש+…$/)
  assert.match(cell('o'), /^x+\\*…$/)
  assert.equal(cell('ok'), 'ש')
})

test('a browser that cannot compile the reader is told once', async () => {
  const sent = [], { fetch, postMessage } = globalThis
  globalThis.fetch = async () => new Response('nope', { headers: { 'content-type': 'application/wasm' } })
  globalThis.postMessage = m => sent.push(m)
  await import('../web/worker.js?broken')
  globalThis.onmessage({ data: { id: 1, op: 'open', args: [new File(['[1]'], 'f.json')] } })
  await new Promise(r => setTimeout(r, 100))
  Object.assign(globalThis, { fetch, postMessage })
  assert.deepEqual(sent, [{ ev: 'dead' }])
})
