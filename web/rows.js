// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
import { make, query } from './util.js'

/** Rows scrolled by number. A native scroll area can't hold ten million of them. */
export class Rows {
  // Subclasses supply load(first, n) -> {rows, total}, create(), fill(el, row, i) and seek(byte) -> row.
  // Every row carries `row`, `start` and `end`.
  constructor(el, height) {
    Object.assign(this, { el, h: height, body: el.querySelector('.body'), top: 0, total: 0, sel: -1, shown: [], pool: [], gen: 0, live: false, from: 0, to: 1, file: 1 })
    this.thumb = make('i')
    this.ticks = make('canvas')
    this.bar = make('div', 'bar', this.ticks, this.thumb)
    this.bar.setAttribute('aria-hidden', 'true') // the keyboard moves the rows themselves
    el.after(this.bar)
    el.addEventListener('wheel', e => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      e.preventDefault()
      this.scroll(this.top + (e.deltaMode === 1 ? e.deltaY : e.deltaMode === 2 ? e.deltaY * this.fits() : e.deltaY / this.h))
    }, { passive: false })
    this.touch()
    this.drag()
    el.addEventListener('keydown', e => {
      if (!this.live || e.ctrlKey || e.metaKey || e.altKey) return
      const go = this.keys(e.key)
      if (go) { e.preventDefault(); go() }
    })
    new ResizeObserver(() => { this.draw(); this.mark() }).observe(el)
  }

  fits() { return Math.max(1, Math.floor(this.body.clientHeight / this.h)) }
  clamp(r) { return Math.max(0, Math.min(r, this.total - this.fits())) }
  scroll(to) { this.top = this.clamp(to); return this.draw() }
  center(row) { if (row < this.top + 1 || row > this.top + this.fits() - 3) this.top = this.clamp(row - Math.floor(this.fits() / 3)) }

  reset({ total, from, to, file }) {
    this.gen++
    Object.assign(this, { top: 0, sel: -1, shown: [], live: true, total, from, to, file })
    this.mark()
  }
  stop() { this.gen++; this.live = false; this.shown = []; for (const r of this.pool) r.hidden = true }

  /** Resolves once the rows on screen match `top`, also when a draw was already running. */
  draw() {
    if (!this.live || !this.body.clientHeight) return
    this.again = true
    return this.drawing ??= this.redraw().finally(() => { this.drawing = null })
  }
  async redraw() {
    while (this.again && this.live) {
      this.again = false
      this.top = this.clamp(this.top)
      const gen = this.gen, first = Math.floor(this.top), v = await this.load(first, this.fits() + 2)
      if (gen !== this.gen) { this.again = this.live; continue }
      this.total = v.total
      this.shown = v.rows
      this.paint(first)
    }
  }
  paint(first) {
    while (this.pool.length < this.shown.length) {
      const el = this.create()
      el.id = `${this.el.id}-${this.pool.length}`
      this.pool.push(el)
      this.body.append(el)
    }
    let active = ''
    this.pool.forEach((el, i) => {
      const d = this.shown[i]
      el.hidden = !d
      if (!d) return
      el.style.transform = `translateY(${(i - this.top + first) * this.h}px)`
      this.fill(el, d)
      const on = d.row === this.sel
      el.classList.toggle('on', on)
      el.setAttribute('aria-selected', on)
      if (on) active = el.id
    })
    active ? this.el.setAttribute('aria-activedescendant', active) : this.el.removeAttribute('aria-activedescendant')
    const all = this.total <= this.fits(), H = this.bar.clientHeight, last = this.shown[Math.min(this.shown.length, this.fits()) - 1]
    this.thumb.hidden = all || !last
    if (all || !last) return
    const at = b => H * (b - this.from) / (this.to - this.from), h = Math.max(28, at(last.open ? last.start : last.end) - at(this.shown[0].start))
    this.thumb.style.height = h + 'px'
    this.thumb.style.transform = `translateY(${this.top >= this.total - this.fits() ? H - h : Math.max(0, Math.min(at(this.shown[0].start), H - h))}px)`
  }

  under(e) { const el = e.target.closest('.row'); return el && this.shown[this.pool.indexOf(el)] }

  keys(k) {
    const page = this.fits() - 1
    return {
      ArrowDown: () => this.select(this.sel + 1),
      ArrowUp: () => this.select(this.sel - 1),
      PageDown: () => { this.top = this.clamp(this.top + page); this.select(this.sel + page) },
      PageUp: () => { this.top = this.clamp(this.top - page); this.select(this.sel - page) },
      Home: () => this.select(0),
      End: () => this.select(this.total - 1),
    }[k]
  }

  async select(row) {
    if (!this.total) return null
    this.sel = Math.max(0, Math.min(row, this.total - 1))
    if (this.sel < this.top) this.top = this.sel
    else if (this.sel > this.top + this.fits() - 1) this.top = this.sel - this.fits() + 1
    const want = this.sel, gen = this.gen
    await this.draw()
    if (gen !== this.gen || want !== this.sel) return null
    const d = this.shown.find(d => d.row === want)
    if (d) this.onselect?.(d)
    return d
  }

  touch() {
    let a = null, spin = 0
    const { el } = this
    el.addEventListener('touchstart', e => { cancelAnimationFrame(spin); a = { y: e.touches[0].clientY, t: e.timeStamp, v: 0 } }, { passive: true })
    el.addEventListener('touchmove', e => {
      const y = e.touches[0].clientY, by = (a.y - y) / this.h, dt = Math.max(1, e.timeStamp - a.t)
      a = { y, t: e.timeStamp, v: a.v * 0.6 + by / dt * 0.4 }
      this.scroll(this.top + by)
    }, { passive: true })
    el.addEventListener('touchend', e => {
      let { v, t } = a
      if (e.timeStamp - t > 60) return
      t = performance.now()
      const go = now => {
        this.scroll(this.top + v * (now - t))
        v *= 0.996 ** (now - t)
        t = now
        if (Math.abs(v) > 0.002) spin = requestAnimationFrame(go)
      }
      spin = requestAnimationFrame(go)
    })
  }

  drag() {
    let on = false
    const seek = async e => {
      const r = this.bar.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)), gen = this.gen
      const row = f > 0.995 ? this.total : await this.seek(this.from + f * (this.to - this.from))
      if (gen === this.gen) this.scroll(row)
    }
    this.bar.onpointerdown = e => { if (!this.live) return; e.preventDefault(); on = true; this.bar.setPointerCapture(e.pointerId); seek(e) }
    this.bar.onpointermove = e => on && seek(e)
    this.bar.onpointerup = this.bar.onpointercancel = () => { on = false }
  }

  /** Search hits along the scrollbar. */
  mark() {
    const c = this.ticks, dpr = devicePixelRatio, W = this.bar.clientWidth, H = this.bar.clientHeight, g = c.getContext('2d'), { found } = query
    c.width = W * dpr
    c.height = H * dpr
    if (!found?.total || !this.live || !H) return
    g.scale(dpr, dpr)
    g.fillStyle = '#d93a1e'
    const per = this.file / found.bins.length
    const first = Math.floor(this.from / per), some = found.bins.subarray(first, Math.ceil(this.to / per))
    g.globalAlpha = some.reduce((a, n) => a + !!n, 0) > some.length / 2 ? 0.35 : 1 // hits everywhere: keep the thumb visible
    for (let b = first; b < found.bins.length && b * per < this.to; b++) {
      if (found.bins[b]) g.fillRect(3, Math.min(H - 2, Math.max(0, H * (b * per - this.from) / (this.to - this.from))), W - 6, 2)
    }
  }
}
