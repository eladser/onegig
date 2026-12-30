// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
import { Rows } from './rows.js'
import { ask, make, num, put } from './util.js'

/** Nested rows that open and close: a whole file ('all') or one record ('rec'). */
export class Outline extends Rows {
  constructor(el, which, height) {
    super(el, height)
    this.which = which
    this.focus = -1 // a byte to keep in sight inside long text
    this.body.addEventListener('click', e => {
      const d = this.under(e)
      if (!d || getSelection().toString()) return
      d.count && (e.target.className === 'tip' || d.row === this.sel) ? this.toggle(d.row) : this.select(d.row)
    })
  }

  load(first, n) { return ask('view', this.which, first, n, this.focus) }
  seek(byte) { return ask('seek', this.which, byte) }

  create() {
    const el = make('div', 'row', ...['tip', 'key', 'val', 'pre', 'err'].map(c => make('span', c)))
    el.setAttribute('role', 'treeitem')
    return el
  }

  fill(el, d) {
    const [tip, key, val, pre, err] = el.children, box = d.kind === 'object' || d.kind === 'array'
    el.style.setProperty('--in', Math.min(d.depth, 24))
    el.className = 'row ' + d.kind + (box ? ' box' : '') + (d.open ? ' open' : '')
    tip.hidden = !(box && d.count)
    put(key, d.name ?? (d.depth || d.siblings > 1 ? num(d.i) : ''))
    key.classList.toggle('n', d.name === null)
    if (box) val.textContent = d.count ? num(d.count) + (d.kind === 'array' ? d.count === 1 ? ' item' : ' items' : d.count === 1 ? ' field' : ' fields') : 'empty'
    else put(val, (d.kind === 'string' && !d.err ? d.text.replace(/^"/, '').replace(d.cut ? /$^/ : /"$/, '') || '""' : d.text) + (d.cut ? '…' : ''))
    put(pre, box ? d.text : '')
    err.textContent = d.err ?? ''
    el.setAttribute('aria-level', d.depth + 1)
    el.setAttribute('aria-posinset', d.i + 1)
    el.setAttribute('aria-setsize', d.siblings)
    box && d.count ? el.setAttribute('aria-expanded', d.open) : el.removeAttribute('aria-expanded')
  }

  async toggle(row, want) {
    const gen = this.gen, total = await ask('toggle', this.which, row, want)
    if (gen !== this.gen) return
    this.total = total
    await this.select(row)
  }

  /** Opens whatever hides a byte and selects its row. */
  async reveal(byte) {
    const gen = this.gen
    this.focus = byte
    const row = await ask('reveal', this.which, byte), { total } = await ask('view', this.which, row, 1)
    if (gen !== this.gen) return
    this.total = total
    this.center(row)
    return this.select(row)
  }

  keys(k) {
    const d = this.shown.find(d => d.row === this.sel)
    return {
      ArrowRight: () => d?.open ? this.select(this.sel + 1) : d?.count && this.toggle(this.sel, true),
      ArrowLeft: async () => d?.open ? this.toggle(this.sel, false) : this.sel >= 0 && this.select(await ask('parent', this.which, this.sel)),
      Enter: () => d?.count && this.toggle(this.sel),
      ' ': () => d?.count && this.toggle(this.sel),
    }[k] ?? super.keys(k)
  }
}
