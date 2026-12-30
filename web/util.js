// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
import { spellings } from './kernel.js'

export const $ = id => document.getElementById(id)
export const num = n => Math.abs(n) > 2 ** 53 ? n.toExponential(2) : n.toLocaleString('en-US', n && Math.abs(n) < 1 ? { maximumSignificantDigits: 3 } : {})
export const size = n => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e8 ? Math.round(n / 1e6) + ' MB' : n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ' MB' : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : Math.round(n) + ' bytes'

export function make(tag, cls = '', ...kids) {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (tag === 'button') el.type = 'button'
  el.append(...kids)
  return el
}

const ident = k => /^[A-Za-z_$][\w$]*$/.test(k)
/** Keys as you'd type them; null stands for "each item". */
export const pathText = keys => keys.map((k, i) => k === null ? '[]' : ident(k) ? (i ? '.' : '') + k : `[${JSON.stringify(k)}]`).join('')

const worker = new Worker('worker.js', { type: 'module' }), waiting = new Map()
let calls = 0
export const events = {}
export const ask = (op, ...args) => new Promise((ok, no) => {
  waiting.set(++calls, [ok, no])
  worker.postMessage({ id: calls, op, args })
})
worker.onmessage = ({ data: m }) => {
  if (m.ev) return events[m.ev](m)
  const [ok, no] = waiting.get(m.id)
  waiting.delete(m.id)
  'err' in m ? no(new Error(m.err)) : ok(m.ok)
}
worker.onerror = () => events.dead()

// The current search, shared by everything that shows text or a scrollbar.
export const query = { text: '', fold: true, found: null }

/** Text with the search term marked. */
export function put(el, text) {
  if (!query.text || !query.found) { el.textContent = text; return }
  const low = s => query.fold ? s.replace(/[A-Z]/g, c => c.toLowerCase()) : s
  const hay = low(text), nds = spellings(query.text).map(low), out = []
  let p = 0
  for (;;) {
    let i = -1, n = 0
    for (const nd of nds) { const at = hay.indexOf(nd, p); if (at >= 0 && (i < 0 || at < i)) { i = at; n = nd.length } }
    if (i < 0) break
    out.push(text.slice(p, i), make('mark', '', text.slice(i, i + n)))
    p = i + n
  }
  el.replaceChildren(...out, text.slice(p))
}
