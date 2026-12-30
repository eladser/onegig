// A made-up shop export of about 1 GB, plus the exact size of every field for test/profile.test.mjs.
import fs from 'node:fs'; import crypto from 'node:crypto'
let s = 42
const r = n => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) % n, pick = a => a[r(a.length)]
const first = ['Maya', 'Tomasz', 'Ayelet', 'Jun', 'Priya', 'Oskar', 'Lucía', 'Noam', 'Freya', 'Mateo', 'Hanna', 'Idan'], last = ['Levi', 'Nowak', 'Okafor', 'Sato', 'Iyer', 'Berg', 'Romero', 'Katz', 'Lind', 'Duarte', 'Weiss', 'Haddad']
const city = [['Haifa', 'IL'], ['Kraków', 'PL'], ['Osaka', 'JP'], ['Bergen', 'NO'], ['Porto', 'PT'], ['Leeds', 'GB'], ['Austin', 'US'], ['Lyon', 'FR']]
const item = [['Enamel mug', 1400], ['Desk lamp', 6900], ['Wool blanket', 11900], ['Cast iron pan', 5400], ['Notebook, dotted', 900], ['Linen apron', 3800], ['Pour-over kettle', 8800], ['Oak shelf', 14500], ['Rain jacket', 12900]]
const notes = ['Leave it with the neighbour if nobody answers.', 'Gift, please skip the invoice.', 'Second try, the first box arrived crushed.', 'Call before delivery.', 'Swap the grey one for green if it is in stock.']
const review = ['Bigger than I expected but we kept it.', 'Arrived two days early, well packed.', 'The handle gets hot. Otherwise a great pan.', 'Third one we have bought. They last.', 'Colour is a bit off compared to the photo.']
const who = () => pick(first) + ' ' + pick(last), day = () => `2026-${String(1 + r(12)).padStart(2, '0')}-${String(1 + r(28)).padStart(2, '0')}T${String(r(24)).padStart(2, '0')}:${String(r(60)).padStart(2, '0')}:00Z`
const customer = i => { const n = who(), c = pick(city); return { id: 'c_' + (100000 + i), name: n, email: n.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(' ', '.') + r(90) + '@example.com', city: c[0], country: c[1], since: day(), newsletter: r(3) > 0 } }
const order = i => { const lines = Array.from({ length: 1 + r(4) }, () => { const p = pick(item); return { sku: 'SKU-' + (1000 + r(9000)), name: p[0], qty: 1 + r(3), price: p[1] } }), c = pick(city); return { id: 5400000 + i, status: pick(['paid', 'paid', 'paid', 'shipped', 'shipped', 'delivered', 'refunded']), customer: { id: 'c_' + (100000 + r(90000)), name: who() }, total: lines.reduce((a, l) => a + l.qty * l.price, 0), currency: c[1] === 'US' ? 'USD' : 'EUR', placed_at: day(), items: lines, ship_to: { street: `${1 + r(180)} ${pick(['Harbour', 'Mill', 'Station', 'Garden'])} St`, city: c[0], country: c[1] }, note: r(4) ? null : pick(notes) } }
const rev = i => ({ order: 5400000 + r(1e6), stars: 1 + r(5), text: pick(review) + (r(2) ? ' ' + pick(review) : ''), by: who() })
const photo = i => ({ sku: 'SKU-' + (1000 + r(9000)), type: 'image/webp', data: crypto.createHash('shake256', { outputLength: 30000 + r(50000) }).update('p' + i).digest('base64') })
const plan = [['customers', customer, 72e6], ['orders', order, 560e6], ['reviews', rev, 96e6], ['photos', photo, 272e6]]
const out = 'bench/data/shop-export.json', fd = fs.openSync(out, 'w'), sizes = new Map
let total = 0; const w = t => { total += fs.writeSync(fd, t) }
const add = (p, n) => sizes.set(p, (sizes.get(p) ?? 0) + n)
const walk = (p, v, times) => { // bytes per field path, keys and punctuation included with the field
  if (Array.isArray(v)) v.forEach(x => walk(p + '[]', x, times))
  else if (v && typeof v === 'object') for (const k in v) { const q = p + '.' + k; if (v[k] && typeof v[k] === 'object') { walk(q, v[k], times) } else add(q, times * (Buffer.byteLength(JSON.stringify(v[k])) + k.length + 4)) }
}
w('{"shop":"Fjell & Co","exported_at":"2026-12-30T06:00:00Z","schema":4')
for (const [name, make, bytes] of plan) {
  const parts = []; let n = 0, i = 0
  while (n < Math.min(24e6, bytes)) { const o = make(i), t = JSON.stringify(o); parts.push([t, o]); n += Buffer.byteLength(t) + 1; i++ }
  const times = Math.round(bytes / n), block = Buffer.from(parts.map(p => p[0]).join(',')); parts.forEach(p => walk(name + '[]', p[1], times))
  w(`,"${name}":[`); for (let k = 0; k < times; k++) { if (k) w(','); w(block) } w(']')
}
w('}'); fs.closeSync(fd)
fs.writeFileSync('bench/data/shop-export.sizes.json', JSON.stringify(Object.fromEntries(sizes)))
console.log(out, total)
