// Writes the 1 GB test files into bench/data: node bench/gen.mjs
import fs from 'node:fs'
import './shop.mjs'
let s = 7
const r = n => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) % n
const W = 'update fix parser cache "quoted" path\\dir שלום error timeout user commit merge\nline build, [test] {x} deploy release'.split(' ')
const txt = n => Array.from({ length: n }, () => W[r(W.length)]).join(' ')
const event = i => JSON.stringify({ id: String(1e10 + i), type: ['PushEvent', 'IssueEvent', 'PullEvent'][r(3)], actor: { id: r(1e8), login: 'user' + r(1e6), url: 'https://api.example.com/users/' + r(1e6) }, repo: { id: r(1e8), name: 'org/repo' + r(1e5) }, payload: { ref: 'refs/heads/main', size: r(9), commits: Array.from({ length: r(4) }, () => ({ sha: (r(2 ** 24) * 65536).toString(16).padStart(40, 'a'), message: txt(4 + r(20)), distinct: true })) }, public: true, created_at: '2026-12-29T10:00:00Z' })
const dense = i => JSON.stringify({ t: i, xy: [r(1e6) / 100, r(1e6) / 100], tags: [r(9), r(9), r(9)], ok: !!r(2), m: { a: r(99), b: r(99), c: null } }, null, 2)
function write(f, make, total) {
  const parts = []; let n = 0, i = 0
  while (n < 32e6) { const t = make(i++); parts.push(t); n += t.length }
  const block = Buffer.from(',\n' + parts.join(',\n')), fd = fs.openSync(f, 'w')
  fs.writeSync(fd, '['); fs.writeSync(fd, block, 2)
  let w = block.length - 1
  while (w + block.length < total) w += fs.writeSync(fd, block)
  fs.writeSync(fd, ']'); fs.closeSync(fd)
  console.log(f, fs.statSync(f).size)
}
write('bench/data/events-1g.json', event, 1.02e9); write('bench/data/dense-1g.json', dense, 1.02e9)
