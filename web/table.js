// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
import { Rows } from './rows.js'
import { ask, make, num, put } from './util.js'

const KIND = ['str', 'num', 'bool', 'nil', 'box', 'box', 'bad']
const day = t => new Date(t).toISOString().slice(0, 10)
const pct = f => f > 0.995 && f < 1 ? '99%' : f < 0.01 ? '<1%' : Math.round(f * 100) + '%'

function chart(c) {
  const el = make('div', 'chart')
  if (c?.bars) {
    el.title = c.date ? `${day(c.lo)} to ${day(c.hi)}` : `${num(c.lo)} to ${num(c.hi)}`
    el.append(...c.bars.map(b => { const i = make('i'); i.style.height = b ? Math.max(6, b * 100) + '%' : 0; return i }))
  } else if (c?.top) el.append(...c.top.map(([t, f]) => make('span', '', make('b', '', t), ' ' + pct(f))))
  return el
}

export class Table extends Rows {
  constructor(el) {
    super(el, 32)
    this.head = el.querySelector('.head')
    this.body.addEventListener('click', e => { const d = this.under(e); if (d && !getSelection().toString()) this.select(d.row) })
  }

  show(list, file, paint) {
    this.list = list
    const wide = list.columns.map(c => {
      const name = c.keys.join('.').length * 7.6, top = c.chart?.top ? Math.max(...c.chart.top.map(([t]) => t.length + 5)) * 6.6 : 0
      return Math.round(Math.max(68, Math.min(280, Math.max(c.chars * (c.kind === 'number' ? 8.8 : 7.8), top) + 28), Math.min(220, name + 28)))
    })
    const lead = Math.max(64, num(list.rows).length * 8 + 28)
    this.el.style.setProperty('--cols', `${lead}px ${wide.map(w => w + 'px').join(' ')} 1fr`)
    this.el.style.setProperty('--wide', lead + wide.reduce((a, b) => a + b, 0) + 'px')
    this.head.replaceChildren(make('span', 'n'), ...list.columns.map(c => {
      const name = c.keys.join('.'), h = make('span', c.kind === 'number' ? 'num' : '', chart(c.chart), make('b', 'key', name))
      h.setAttribute('role', 'columnheader')
      paint(h, [...list.keys, null, ...c.keys])
      h.lastChild.title = name
      return h
    }))
    this.head.firstChild.setAttribute('role', 'columnheader')
    this.head.firstChild.setAttribute('aria-label', 'row')
    this.el.setAttribute('aria-rowcount', list.rows + 1)
    this.el.setAttribute('aria-label', list.name || 'records')
    this.el.scrollLeft = 0
    this.body.replaceChildren()
    this.pool = []
    this.reset({ total: list.rows, from: list.from, to: list.to, file })
  }

  async load(first, n) {
    const rows = await ask('rows', this.list.id, first, n)
    return { total: this.list.rows, rows: rows.map(r => ({ ...r, row: r.i, start: r.at })) }
  }
  seek(byte) { return ask('rowAt', this.list.id, byte) }

  create() {
    const el = make('div', 'row', make('span', 'n'), ...this.list.columns.map(() => make('span')))
    el.setAttribute('role', 'row')
    for (const c of el.children) c.setAttribute('role', 'gridcell')
    return el
  }

  fill(el, d) {
    el.setAttribute('aria-rowindex', d.row + 2)
    el.classList.toggle('odd', d.other !== null)
    el.firstChild.textContent = el.firstChild.title = d.name ?? num(d.row)
    this.list.columns.forEach((c, i) => {
      const cell = el.children[i + 1], v = d.other !== null ? i ? undefined : [6, d.other] : d.cells[i]
      cell.className = v ? KIND[v[0]] + (c.kind === 'number' ? ' num' : '') : ''
      if (!v) cell.textContent = ''
      else if (v[0] === 5) cell.textContent = num(v[1]) + (v[1] === 1 ? ' item' : ' items')
      else if (v[0] === 4) cell.textContent = num(v[1]) + (v[1] === 1 ? ' field' : ' fields')
      else put(cell, v[1])
    })
  }

  keys(k) {
    return {
      ArrowRight: () => this.el.scrollBy(120, 0),
      ArrowLeft: () => this.el.scrollBy(-120, 0),
      Enter: () => this.onenter?.(),
    }[k] ?? super.keys(k)
  }
}
