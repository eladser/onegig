// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
import { make, num, size, pathText } from './util.js'

const HUES = ['#0f5c4d', '#d93a1e', '#f5b82e', '#2a4bb0', '#f3a6b4', '#6b2d5c', '#8fc4e8'], PALE = [HUES[2], HUES[4], HUES[6]], REST = '#56646f', INK = '#14202b'
const CALM = matchMedia('(prefers-reduced-motion: reduce)'), GROUPS = 14, TILES = 36
const round = n => { const p = 10 ** Math.max(0, Math.floor(Math.log10(n || 1)) - 2); return Math.round(n / p) * p }

/** Squarified treemap: [item, x, y, w, h] for items sorted by size. */
function lay(items, x, y, w, h) {
  const out = [], scale = w * h / items.reduce((a, i) => a + i.b, 0)
  for (let k = 0; k < items.length;) {
    const side = Math.min(w, h), row = []
    let area = 0, best = Infinity
    while (k < items.length) {
      const v = items[k].b * scale, t = (area + v) / side, worst = Math.max(...[...row, v].map(q => Math.max(t * t / q, q / (t * t))))
      if (worst > best) break
      best = worst
      row.push(v)
      area += v
      k++
    }
    const t = area / side
    let o = 0
    row.forEach((q, i) => {
      const len = q / t, it = items[k - row.length + i]
      out.push(w >= h ? [it, x, y + o, t, len] : [it, x + o, y, len, t])
      o += len
    })
    w >= h ? (x += t, w -= t) : (y += t, h -= t)
  }
  return out
}

const bySize = (a, b) => !!a.syntax - !!b.syntax || b.b - a.b
const shown = s => { const t = s.text.replace(/^"/, ''); if (t === s.text) return t; if (!s.cut) try { return JSON.parse(s.text) || '""' } catch {} return t.replace(/"$/, '') + (s.cut ? '…' : '') }
const share = f => f > 0.995 && f < 1 ? '99%' : f < 0.01 ? '<1%' : Math.round(f * 100) + '%'

/** What a block holds, drawn inside it: a spread of numbers, a split of values, or the text itself. */
function inside(t, w, h, top) {
  if (w < 56 || h < 26) return ''
  const { chart, words } = t.f ?? {}
  let el
  if (chart?.bars) {
    el = make('span', 'bars', ...chart.bars.map(b => { const i = make('i'); i.style.height = b ? Math.max(3, b * 100) + '%' : 0; return i }))
    el.style.height = Math.min(h, 40 + h * 0.6) + 'px'
  } else if (chart?.top) {
    const room = Math.floor(h / 19), many = chart.top.length > room, top = chart.top.slice(0, many ? Math.max(1, room - 1) : room), rest = 1 - top.reduce((a, [, f]) => a + f, 0)
    if (rest > 0.01 && top.length < room) top.push(['other', rest])
    if (!top.length) return ''
    const most = Math.max(...top.map(([, f]) => f))
    el = make('span', 'split', ...top.map(([name, f]) => {
      const i = make('i', '', make('b', '', name), w > name.length * 6.6 + 54 ? make('em', '', share(f)) : '')
      i.style.setProperty('--w', f / most * 100 + '%')
      return i
    }))
    el.style.height = Math.min(h, top.length * 38) + 'px'
  } else {
    const s = t.syntax ? '},{:,:,[{:,:},{:,:}],:' : words
    if (!s) return ''
    el = make('span', 'words', s.repeat(Math.min(400, Math.ceil(w * h / 78 / s.length))).slice(0, Math.ceil(w * h / 60)))
    el.style.top = top + 'px'
    el.style.height = Math.floor(h / 16) * 16 + 'px'
  }
  el.setAttribute('aria-hidden', 'true')
  return el
}
const starts = (path, p) => p.length <= path.length && p.every((k, i) => k === path[i])

export class SizeMap {
  constructor(el, side, crumbs) {
    Object.assign(this, { el, side, crumbs })
    el.addEventListener('click', e => {
      const t = e.target.closest('button')
      if (t) t.zoom ? this.zoomTo(t.zoom) : this.pick(t)
    })
    el.addEventListener('dblclick', e => { const t = e.target.closest('.tile'); if (t?.tile.group?.kids.length && !this.zoomed(t.tile.group)) this.zoomTo(t.tile.group) })
    el.addEventListener('keydown', e => {
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], from = e.target.closest('.tile')
      if (!dir || !from) return
      e.preventDefault()
      const mid = t => { const r = t.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }, [x, y] = mid(from)
      let best = null, least = Infinity
      for (const t of el.querySelectorAll('.tile')) {
        const [a, b] = mid(t), along = (a - x) * dir[0] + (b - y) * dir[1], off = Math.abs((a - x) * dir[1]) + Math.abs((b - y) * dir[0])
        if (along > 1 && along + off * 2 < least) { least = along + off * 2; best = t }
      }
      if (best) { this.pick(best); best.focus() }
    })
    new ResizeObserver(() => this.draw()).observe(el)
  }

  show(doc) {
    this.doc = doc
    const label = (f, path) => { f.path = path; for (const k of f.kids) label(k, k.fold ? [...path, k.name] : [...path, k.item ? null : k.name]) }
    label(doc.profile, [])
    this.home = this.at = this.down(doc.profile)
    this.hues = new Map(this.home.kids.filter(k => !k.fold).slice(0, HUES.length).map((k, i) => [k, HUES[i]]))
    this.chosen = null
    this.draw()
  }

  /** Steps through wrappers: list items, and a child holding nearly everything. */
  down(f) {
    for (;;) {
      const k = f.kids[0]
      if (!k?.kids.length || !(k.item && f.kids.length === 1 || k.bytes >= 0.97 * f.bytes)) return f
      f = k
    }
  }

  hue(path) {
    for (const [f, c] of this.hues) if (starts(path, f.path)) return c
    return path.length > this.home.path.length ? REST : INK
  }

  /** A path's colour. Nested objects inside a group get their own darker (or, on pale colours, lighter) shade. */
  tone(path) {
    const base = this.hue(path), g = [...this.hues.keys()].find(f => starts(path, f.path)), pale = PALE.includes(base)
    let f = g
    while (f && f.kids.length === 1 && f.kids[0].item) f = f.kids[0]
    const nest = f?.kids.filter(k => k.kids.length) ?? [], i = nest.findIndex(k => starts(path, k.path))
    const lift = pale || i % 3 === 1 && base !== HUES[1] // white text on a lighter red would be hard to read
    return { bg: i < 0 ? base : `color-mix(in oklab, ${base}, ${lift ? '#fff' : '#000'} ${[13, pale ? 26 : 12, pale ? 38 : 24][i % 3]}%)`, fg: pale ? INK : '#fff', pale }
  }

  /** Groups inside a list, for lists that are the whole map. */
  parts(list) { return starts(this.home.path, [...list.keys, null]) ? this.home.kids.filter(k => !k.fold) : [] }

  zoomed(f) { return this.at === this.down(f) }
  zoomTo(f) {
    const old = this.at, area = p => this.areas.find(a => a.f && (starts(a.f.path, p) || starts(p, a.f.path)))
    const next = f === this.doc.profile ? this.home : this.down(f), into = starts(next.path, old.path), from = into && area(next.path)
    this.at = next
    this.chosen = null
    this.draw()
    this.el.querySelector('.on')?.focus()
    const to = into ? from : area(old.path)
    if (!to || CALM.matches) return
    const W = this.el.clientWidth, H = this.el.clientHeight, sx = to.w / W, sy = to.h / H
    const start = into ? `translate(${to.x}px, ${to.y}px) scale(${sx}, ${sy})` : `scale(${1 / sx}, ${1 / sy}) translate(${-to.x}px, ${-to.y}px)`
    this.el.parentElement.classList.add('moving')
    this.el.animate([{ transform: start, opacity: into ? 0.4 : 1 }, { transform: 'none', opacity: 1 }], { duration: 340, easing: 'cubic-bezier(.2, .8, .2, 1)' }).finished.finally(() => this.el.parentElement.classList.remove('moving'))
  }

  /** The loading logo's letters stretch into the groups that share their colour. */
  land(letters) {
    if (CALM.matches) return
    const box = this.el.getBoundingClientRect(), left = this.areas.filter(a => a.f)
    letters.forEach(({ svg, r }, i) => {
      const hue = HUES[i === 5 ? 6 : i], a = left.find(a => this.hue(a.f.path) === hue), ghost = svg.cloneNode(true)
      const x = a ? box.x + a.x : r.x, y = a ? box.y + a.y : r.y, w = a ? a.w - 8 : r.width, h = a ? a.h - 8 : r.height
      ghost.classList.add('ghost')
      ghost.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`
      document.body.append(ghost)
      const easing = 'cubic-bezier(.5, 0, .1, 1)', delay = i * 25
      ghost.animate([{ transform: `translate(${r.x - x}px, ${r.y - y}px) scale(${r.width / w}, ${r.height / h})` }, { transform: 'none' }], { duration: 560, delay, easing, fill: 'backwards' })
      ghost.animate([{ opacity: 1 }, { opacity: a ? 1 : 0, offset: a ? 0.7 : 0.2 }, { opacity: 0 }], { duration: 800, delay, fill: 'both' }).finished.finally(() => ghost.remove())
    })
    this.el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 1 }], 800)
  }


  groups() {
    const { at, home, doc } = this, out = []
    for (const f of at.kids.slice(0, GROUPS)) {
      const leaves = [], g = { f, b: f.bytes }
      let self = 0
      const walk = k => { self += k.kids.length ? k.self : 0; k.kids.length ? k.kids.forEach(walk) : leaves.push({ f: k, b: k.bytes, name: k.path.slice(f.path.length).filter(p => p !== null).join(' › ') || f.path.findLast(p => p !== null) || 'items', group: f }) }
      walk(f)
      leaves.sort(bySize)
      const rest = leaves.splice(TILES)
      if (rest.length) leaves.push({ b: rest.reduce((a, l) => a + l.b, 0), name: rest.length + ' smaller fields', group: f, note: `The ${rest.length} smallest fields in ${pathText(f.path)}.` })
      if (self > f.bytes * 0.002) leaves.push({ b: self, name: 'brackets, commas', group: f, syntax: true, note: `Brackets, commas and spaces around the values in ${pathText(f.path)}.` })
      g.tiles = leaves.filter(l => l.b > 0).sort(bySize)
      if (g.tiles.length) out.push(g)
    }
    const lone = (b, name, note, syntax) => { if (b > at.bytes * 0.002) out.push({ b, tiles: [{ b, name, note, syntax }] }) }
    lone(at.kids.slice(GROUPS).reduce((a, k) => a + k.bytes, 0), `${at.kids.length - GROUPS} smaller fields`, 'The smallest fields at this level.')
    lone(at.self, 'brackets, commas', 'Brackets, commas and spaces between the values.', true)
    if (at === home) lone(doc.profile.bytes - at.bytes, 'everything else', `The small part of the file outside ${pathText(at.path)}.`)
    if (!out.length) out.push({ b: at.bytes || 1, tiles: [{ f: at, b: at.bytes, name: at.path.findLast(p => p !== null) ?? this.doc.name }] })
    return out.sort(bySize)
  }

  draw() {
    const W = this.el.clientWidth, H = this.el.clientHeight
    if (!this.doc || !W || !H) return
    const kids = [], tiles = []
    this.areas = []
    let on = null
    for (const [g, x, y, w, h] of lay(this.groups(), 0, 0, W + 8, H + 8)) {
      if (w < 11 || h < 11) continue // a few bytes: nothing to see or click
      this.areas.push({ f: g.f, x, y, w, h })
      const bare = g.tiles.length === 1 || h < 60 || w < 40, top = bare ? 0 : 28
      if (!bare) {
        const b = make('button', 'group', make('b', '', g.f.path.slice(this.at.path.length).filter(p => p !== null).join('.') || 'items'), w > 150 ? make('span', '', size(g.b)) : '')
        b.zoom = this.zoomed(g.f) ? null : g.f
        b.title = 'Zoom in'
        b.style.cssText = `left:${x}px;top:${y}px;width:${w - 8}px`
        kids.push(b)
      }
      for (const [t, a, b, c, d] of lay(g.tiles, x, y + top, w - 6, h - top - 6)) {
        const el = make('button', 'tile'), fs = Math.max(12, Math.min(34, Math.sqrt(c * d) / 9)), p = t.f?.path ?? t.group?.path, tone = p ? this.tone(p) : { bg: REST }
        el.tile = t
        el.tabIndex = -1
        el.style.cssText = `left:${a}px;top:${b}px;width:${Math.max(1, c - 2)}px;height:${Math.max(1, d - 2)}px;font-size:${fs}px;background-color:${tone.bg}`
        if (tone.pale) el.classList.add('pale')
        if (t.syntax) el.classList.add('syntax')
        const label = bare && t.group && g.tiles.length > 1 ? t.group.path.at(-1) + ' › ' + t.name : t.name
        el.setAttribute('aria-label', `${label}, ${size(t.b)}`)
        el.title = `${label}, ${size(t.b)}`
        if (c > 50 && d > 24) el.append(make('b', '', label))
        if (c > size(t.b).length * fs * 0.56 + 16 && d > fs * 2.5 + 14) el.append(make('span', '', size(t.b)))
        if (c > 50) el.append(inside(t, c - 2, d - fs * 2.5 - 16, fs * 2.5 + 12))
        kids.push(el)
        tiles.push(el)
        if (this.chosen && t.name === this.chosen.name && t.group === this.chosen.group) on = el
      }
    }
    this.el.replaceChildren(...kids)
    this.trail()
    on ??= tiles.reduce((a, b) => b.tile.b > a.tile.b && !b.tile.syntax ? b : a)
    this.pick(on)
  }

  trail() {
    const { at, home, doc } = this
    this.crumbs.hidden = at === home
    if (at === home) return
    const steps = []
    let f = doc.profile
    while (f && f !== at) {
      f = f.kids.find(k => starts(at.path, k.path))
      if (f && !f.item && f.path.length > home.path.length) steps.push(f)
    }
    const link = (text, to) => { const b = make('button', '', text); b.onclick = () => this.zoomTo(to); return b }
    this.crumbs.replaceChildren(link('Whole file', doc.profile), ...steps.map(s => link(s.name, s)))
    this.crumbs.lastChild.setAttribute('aria-current', 'true')
  }

  pick(el) {
    const old = this.el.querySelector('.on')
    if (old) { old.classList.remove('on'); old.tabIndex = -1; old.removeAttribute('aria-current') }
    el.classList.add('on')
    el.tabIndex = 0
    el.setAttribute('aria-current', 'true')
    this.chosen = el.tile
    this.tell(el.tile)
  }

  tell(t) {
    const { f, b, group } = t, total = this.doc.size, part = b / total * 100, about = f?.est
    const out = [make('p', 'big', part >= 10 ? part.toFixed(0) : part >= 0.1 ? part.toFixed(1) : '<0.1', make('sup', '', '%'))]
    out.push(make('h2', '', f ? pathText(f.path) || this.doc.name : t.name))
    let say = t.note ? `${t.note} ${size(b)} in all.` : `${about ? 'About ' : ''}${size(b)} of ${size(total)}.`
    if (f && f.count > 1.5) say += ` ${num(about && !this.doc.lists.some(l => l.rows === Math.round(f.count)) ? round(f.count) : Math.round(f.count))} values, ${size(b / f.count)} each on average.`
    out.push(make('p', '', say))
    const go = make('p', 'act'), list = this.doc.lists.filter(l => l.table && f && starts(f.path, l.keys)).sort((a, b) => b.keys.length - a.keys.length)[0]
    if (list) { const open = make('button', 'main', `Browse ${list.name || 'the records'}`); open.onclick = () => this.onbrowse(list); go.append(open) }
    if (group?.kids.length && !this.zoomed(group)) { const z = make('button', '', 'Zoom in'); z.onclick = () => this.zoomTo(group); go.append(z) }
    if (go.childNodes.length) out.push(go)
    const c = f?.chart, day = n => new Date(n).toISOString().slice(0, 10)
    if (c?.bars) out.push(make('h3', '', 'Range'), make('p', '', c.date ? `${day(c.lo)} to ${day(c.hi)}` : `${num(c.lo)} to ${num(c.hi)}`))
    else if (c?.top) {
      const list = make('ul', 'shares', ...c.top.map(([name, s]) => { const li = make('li', '', make('span', '', name), make('b', '', share(s))); li.style.setProperty('--w', s / c.top[0][1] * 100 + '%'); return li }))
      list.style.setProperty('--hue', this.hue(f.path))
      out.push(make('h3', '', 'Split'), list)
    }
    if (f?.seen.length) {
      out.push(make('h3', '', f.count > f.seen.length ? 'A few of them' : f.seen.length > 1 ? 'Values' : 'Value'), make('ul', 'seen', ...f.seen.slice(0, c?.top ? 3 : 8).map(s => {
        const go = make('button', '', shown(s))
        go.title = 'Show it in the file'
        go.onclick = () => this.onjump(s.at)
        return make('li', '', go)
      })))
    }
    this.side.replaceChildren(...out)
    this.side.scrollTop = 0
  }
}
