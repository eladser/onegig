// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
import { $, ask, events, make, num, put, query, size } from './util.js'
import { SizeMap } from './map.js'
import { Table } from './table.js'
import { Outline } from './outline.js'

const phone = matchMedia('(max-width: 760px)')
const map = new SizeMap($('map'), $('side'), $('crumbs')), table = new Table($('table')), all = new Outline($('all'), 'all', 28), rec = new Outline($('rec'), 'rec', 30)

const fill = document.querySelector('#poster .fill')
let bytes = 1    // size of the file being read
let doc = null   // facts about the open file
let list = null  // the list on screen, or null for the whole file
let at = -1      // which match
let picked = null // what the copy buttons act on

const VIEWS = { start: 'start', load: 'load', map: 'mapv', browse: 'browse' }
function show(view) {
  if (view === 'start') fill.style.clipPath = ''
  document.body.dataset.view = view
  for (const v in VIEWS) $(VIEWS[v]).hidden = v !== view
  $('poster').hidden = view !== 'start' && view !== 'load'
  for (const b of $('tabs').children) b.ariaPressed = b.dataset.to === view
}

// opening

Object.assign(events, {
  dead: () => say('This browser could not start the reader. It needs WebAssembly SIMD: Chrome 111, Firefox 119, Safari 16.4 or newer.'),
  loading(m) {
    doc = list = query.found = null
    turn++
    detail(null)
    $('browse').dataset.of = ''
    for (const r of [table, all, rec]) r.stop()
    $('facts').replaceChildren()
    $('what').textContent = `${m.name}, ${size(m.size)}`
    bytes = m.size || 1
    events.progress({ done: 0 })
    for (const id of ['tabs', 'search', 'note', 'pick']) $(id).hidden = true
    show('load')
  },
  progress({ done }) {
    const f = done / bytes
    fill.style.clipPath = `inset(0 ${100 - f * 100}% 0 0)`
    $('pct').textContent = Math.floor(f * 100) + '%'
  },
  found(m) {
    if (m.id < (query.found?.id ?? 0)) return
    query.found = m
    count()
    for (const r of [table, all, rec]) r.mark()
  },
})

async function open(file) {
  $('q').value = query.text = ''
  at = -1
  const d = await ask('open', file).catch(e => { show('start'); say(e.message) })
  if (!d) return
  doc = d
  $('facts').replaceChildren(make('b', '', d.name), make('span', '', `${size(d.size)}, opened in ${d.ms < 995 ? (d.ms / 1000).toFixed(2) : (d.ms / 1000).toFixed(1)} seconds`))
  $('facts').firstChild.title = d.name
  document.title = d.name + ' - onegig'
  $('pick').hidden = false
  if (!d.records) { show('start'); return say(d.error ? `This doesn't look like JSON: ${d.error.why}.` : 'This file is empty.') }
  $('tabs').hidden = $('search').hidden = false
  count()
  const letters = fill.parentElement.hidden ? [] : [...fill.children].map(svg => ({ svg, r: svg.getBoundingClientRect() }))
  show('map')
  map.show(d)
  map.land(letters)
  all.reset({ total: 1, from: 0, to: d.size, file: d.size })
  sidebar()
  choose(d.lists.find(l => l.table) ?? null)
  if (d.error) say(`Broken at byte ${num(d.error.at)}: ${d.error.why}. Everything before it is here.`, d.error.at)
}

let spot = 0
function say(text, byte) {
  $('note').hidden = false
  $('note').firstElementChild.textContent = text
  $('there').hidden = byte === undefined
  spot = byte
}
$('there').onclick = () => { choose(null); go(Math.max(0, spot - 1)) }
$('hush').onclick = () => { $('note').hidden = true }

// browsing

function paint(el, keys) {
  const { bg, fg } = keys ? map.tone(keys) : { bg: '#14202b', fg: '#fff' }
  el.style.setProperty('--hue', bg)
  el.style.setProperty('--fg', fg)
}

function sidebar() {
  const item = (l, name, sub) => {
    const b = make('button', l ? '' : 'plain', make('b', '', name), make('span', '', sub))
    const parts = l ? map.parts(l) : []
    if (parts.length) b.append(make('span', 'parts', ...parts.map(p => { const i = make('i', '', p.name); paint(i, p.path); i.style.flexGrow = p.bytes / l.bytes * 100; return i })))
    if (l) { paint(b, l.keys); b.style.flexGrow = l.bytes / doc.size * 100 }
    b.title = name
    b.list = l
    b.onclick = () => { choose(l); (l ? table : all).el.focus() }
    return b
  }
  $('lists').replaceChildren(
    ...doc.lists.filter(l => l.table).map(l => item(l, l.name || 'All records', `${num(l.rows)} rows, ${size(l.bytes)}`)),
    item(null, 'Whole file', 'as nested values'))
}

function choose(l) {
  const same = list === l && (l ? table.list === l && table.live : all.live && $('browse').dataset.of === 'all')
  list = l
  $('browse').dataset.of = l ? 'table' : 'all'
  for (const b of $('lists').children) b.list === l ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')
  if (same) return
  paint($('browse'), l?.keys)
  $('browse').classList.remove('deep')
  detail(null)
  if (l) {
    table.show(l, doc.size, paint)
  }
  const r = l ? table : all
  if (!phone.matches) r.select(Math.max(0, r.sel))
}

function browse(l) { show('browse'); choose(l) }
/** Draws a list that was filled while hidden, and makes sure something is selected. */
const settle = r => picked || phone.matches ? r.draw() : r.select(Math.max(0, r.sel))
map.onbrowse = l => {
  const go = async () => { browse(l); table.el.focus(); await settle(table) }
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return go()
  document.body.classList.add('morph') // the chosen block grows into the table
  document.startViewTransition(go).finished.finally(() => document.body.classList.remove('morph'))
}
map.onjump = byte => go(byte)
for (const b of $('tabs').children) b.onclick = () => {
  show(b.dataset.to)
  if (b.dataset.to === 'map') return map.draw()
  settle(list ? table : all)
}

/** Shows the byte in the best place for it: its row in a table, or the nested view. */
async function go(byte) {
  const here = $('browse').hidden || list, w = here ? await ask('where', byte) : null
  show('browse')
  choose(w ? doc.lists.find(l => l.id === w.id) : null)
  if (!w) { await all.reveal(byte); if (phone.matches) $('browse').classList.remove('deep'); return }
  table.center(w.i)
  aim = byte
  await table.select(w.i)
}

// the panel on the right

const title = p => { $('dpath').textContent = $('dpath').title = p === '.' ? doc.name : p?.replace(/^\./, '') ?? '' }
let turn = 0, aim = -1
function detail(d) {
  picked = null
  title(d?.path)
  $('dsize').textContent = d ? size(d.end - d.at) : ''
  $('full').hidden = true
}
table.onselect = async d => {
  const mine = ++turn, l = list, byte = aim
  aim = -1
  const r = await ask('record', l.id, d.row)
  if (mine !== turn || list !== l) return
  detail(r)
  picked = { which: null, id: l.id, row: d.row, path: r.path }
  $('copyv').textContent = 'Copy record'
  if (r.plain !== null) { rec.stop(); $('rpane').hidden = true; full(r.plain) } else {
    $('rpane').hidden = false
    rec.reset({ total: r.rows, from: r.at, to: r.end, file: doc.size })
    rec.focus = -1
    if (byte > r.at && byte < r.end) await rec.reveal(byte)
    else await rec.draw()
  }
}
table.onenter = () => { if (rec.live) { deep(); rec.el.focus(); if (rec.sel < 0) rec.select(0) } }
const deep = () => phone.matches && $('browse').classList.add('deep')
$('table').addEventListener('click', e => e.target.closest('.row') && deep())
$('back').onclick = () => { $('browse').classList.remove('deep'); table.draw() }

const full = (t, cut) => { $('full').hidden = false; put($('full'), t + (cut ? '…' : '')); $('full').scrollTop = 0 }
async function field(which, d) {
  const mine = ++turn, p = await ask('peek', which, d.row)
  if (mine !== turn) return
  picked = { which, row: d.row, path: p.path }
  $('copyv').textContent = 'Copy value'
  if (which === 'all') { detail({ path: p.path, at: d.start, end: d.end }); picked = { which, row: d.row, path: p.path }; $('rpane').hidden = true; full(p.text, p.cut) } else {
    title(p.path)
    p.long ? full(p.text, p.cut) : $('full').hidden = true
  }
}
rec.onselect = d => field('rec', d)
all.onselect = d => field('all', d)

async function copy(what) {
  if (!picked) return
  const { which, id, row, path } = picked, btn = $(what === 'path' ? 'copyp' : 'copyv'), old = btn.textContent
  if (old === 'Copied') return
  const text = what === 'path' ? path : which ? await ask('raw', which, row) : await ask('rawRecord', id, row)
  if (text === null) return say('That value is over 64 MB, too big for the clipboard.')
  await navigator.clipboard.writeText(text)
  btn.textContent = 'Copied'
  setTimeout(() => { if (btn.textContent === 'Copied') btn.textContent = old }, 900)
}
$('copyv').onclick = () => copy('raw')
$('copyp').onclick = () => copy('path')

// search

let typing
function search() {
  at = -1
  Object.assign(query, { text: $('q').value, fold: $('case').ariaPressed !== 'true', found: null })
  count()
  for (const r of [table, all, rec]) r.mark()
  clearTimeout(typing)
  typing = setTimeout(async () => { await ask('find', query.text, query.fold); for (const r of [table, all, rec]) r.draw() }, 180)
}
$('q').oninput = search
$('case').onclick = () => { $('case').ariaPressed = $('case').ariaPressed !== 'true'; if ($('q').value) search() }
$('q').onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1) }
  if (e.key === 'Escape') { if ($('q').value) { $('q').value = ''; search() } else $('q').blur() }
}
$('search').onsubmit = e => e.preventDefault()
$('next').onclick = () => step(1)
$('prev').onclick = () => step(-1)

function count() {
  const f = query.found
  $('count').textContent = !query.text || !f ? '' : !f.total && f.end ? 'no matches' : (at >= 0 ? num(at + 1) + ' of ' : '') + num(f.total) + (f.end ? '' : '…')
  $('next').disabled = $('prev').disabled = !f?.usable
}

async function step(by) {
  const f = query.found
  if (!f?.usable) return
  const on = $('browse').hidden ? null : list ? table.shown[0] : all.shown[0]
  at = at < 0 ? await ask('hitFrom', on?.start ?? 0) : (at + by + f.usable) % f.usable
  count()
  await go(await ask('hit', at))
}

addEventListener('keydown', e => {
  if (!doc || e.ctrlKey || e.metaKey || e.altKey || e.target === $('q')) return
  const act = { '/': () => $('q').select(), n: () => step(1), N: () => step(-1), c: () => copy('raw'), p: () => copy('path') }[e.key]
  if (act) { e.preventDefault(); act() }
})
addEventListener('unhandledrejection', e => { say(e.reason?.message ?? String(e.reason)); e.preventDefault() })

// getting a file in

$('pick').onclick = $('pick2').onclick = () => $('file').click()
$('try').onclick = () => open(null)
$('file').onchange = e => { if (e.target.files[0]) open(e.target.files[0]); e.target.value = '' }
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('over') })
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('over') })
addEventListener('drop', e => {
  e.preventDefault()
  document.body.classList.remove('over')
  const f = e.dataTransfer.files[0]
  if (f) open(f)
})
