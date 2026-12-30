// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
// About 200 MB of a made-up shop export: a few MB of distinct records, repeated.
export function sample() {
  let s = 42
  const r = n => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) % n, pick = a => a[r(a.length)], two = n => String(n).padStart(2, '0')
  const first = ['Maya', 'Tomasz', 'Ayelet', 'Jun', 'Priya', 'Oskar', 'Lucía', 'Noam', 'Freya', 'Mateo', 'Hanna', 'Idan'], last = ['Levi', 'Nowak', 'Okafor', 'Sato', 'Iyer', 'Berg', 'Romero', 'Katz', 'Lind', 'Duarte', 'Weiss', 'Haddad']
  const city = [['Haifa', 'IL'], ['Kraków', 'PL'], ['Osaka', 'JP'], ['Bergen', 'NO'], ['Porto', 'PT'], ['Leeds', 'GB'], ['Austin', 'US'], ['Lyon', 'FR']]
  const goods = [['Enamel mug', 1400], ['Desk lamp', 6900], ['Wool blanket', 11900], ['Cast iron pan', 5400], ['Notebook, dotted', 900], ['Linen apron', 3800], ['Pour-over kettle', 8800], ['Oak shelf', 14500], ['Rain jacket', 12900]]
  const notes = ['Leave it with the neighbour if nobody answers.', 'Gift, please skip the invoice.', 'Second try, the first box arrived crushed.', 'Call before delivery.', 'Swap the grey one for green if it is in stock.']
  const said = ['Bigger than I expected but we kept it.', 'Arrived two days early, well packed.', 'The handle gets hot. Otherwise a great pan.', 'Third one we have bought. They last.', 'Colour is a bit off compared to the photo.']
  const who = () => pick(first) + ' ' + pick(last), day = () => `2026-${two(1 + r(12))}-${two(1 + r(28))}T${two(r(24))}:${two(r(60))}:00Z`
  const make = {
    customers: i => { const n = who(), c = pick(city); return { id: 'c_' + (100000 + i), name: n, email: n.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(' ', '.') + r(90) + '@example.com', city: c[0], country: c[1], since: day(), newsletter: r(3) > 0 } },
    orders: i => {
      const items = Array.from({ length: 1 + r(4) }, () => { const p = pick(goods); return { sku: 'SKU-' + (1000 + r(9000)), name: p[0], qty: 1 + r(3), price: p[1] } }), c = pick(city)
      return { id: 5400000 + i, status: pick(['paid', 'paid', 'paid', 'shipped', 'shipped', 'delivered', 'refunded']), customer: { id: 'c_' + (100000 + r(9000)), name: who() }, total: items.reduce((a, l) => a + l.qty * l.price, 0), currency: c[1] === 'US' ? 'USD' : 'EUR', placed_at: day(), items, ship_to: { street: `${1 + r(180)} ${pick(['Harbour', 'Mill', 'Station', 'Garden'])} St`, city: c[0], country: c[1] }, note: r(4) ? null : pick(notes) }
    },
    reviews: () => ({ order: 5400000 + r(1e6), stars: 1 + r(5), text: pick(said) + (r(2) ? ' ' + pick(said) : ''), by: who() }),
    photos: () => ({ sku: 'SKU-' + (1000 + r(9000)), type: 'image/webp', data: btoa(String.fromCharCode(...Array.from({ length: 9000 }, () => r(256)))).repeat(3 + r(4)) }),
  }
  const parts = ['{"shop":"Fjell & Co","exported_at":"2026-12-30T06:00:00Z","schema":4']
  for (const [name, times, unit] of [['customers', 7, 2e6], ['orders', 14, 8e6], ['reviews', 10, 2e6], ['photos', 9, 6e6]]) {
    const out = []
    for (let n = 0, i = 0; n < unit; i++) { const t = JSON.stringify(make[name](i)); out.push(t); n += t.length + 1 }
    const block = new Blob([out.join(',')])
    parts.push(`,"${name}":[`)
    for (let k = 0; k < times; k++) parts.push(k ? ',' : '', block)
    parts.push(']')
  }
  return new File([...parts, '}'], 'shop-export.json')
}
