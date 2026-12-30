// The real page in headless Chrome: node test/page.mjs
import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
import { launch } from '../bench/cdp.mjs'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onegig-files-')), put = (n, t) => { fs.writeFileSync(path.join(dir, n), t); return path.join(dir, n) }
const long = 'x'.repeat(500) + 'Haystack end', recs = Array.from({ length: 50000 }, (_, i) => ({ id: i, name: i === 43210 ? 'the Needle' : 'row ' + i, sub: { a: [i, null, 12345678901234567890n + ''] }, big: i % 9 ? 9007199254740993n + '' : null }))
const big = put('big.json', JSON.stringify({ note: long, shop: 'Fjell', rows: recs, tags: ['a', 'b'] })), broken = put('broken.json', '{"a":[1,2}'), lines = put('l.jsonl', '{"a":1,"b.c":"<b>x</b>"}\n{"a":2}\n[3]\n'), empty = put('empty.json', ''), junk = put('scalar.json', '"just text"')
const wide = put('wide.json', JSON.stringify(Object.fromEntries(Array.from({ length: 900 }, (_, i) => ['user ' + i, { age: i, on: i % 2 === 0 }]))))
const b = await launch('/web/'), $ = e => b.evaluate(e), txt = id => $(`document.getElementById('${id}').textContent`)
const open = async f => { await $(`document.title='x'`); await b.setFile('#file', f); await b.until(`document.title!=='x'`); await b.sleep(500) }
const tab = async to => { await $(`document.querySelector('[data-to=${to}]').click()`); await b.sleep(150) }
const rows = (id, sel = '.row') => $(`[...document.querySelectorAll('#${id} ${sel}')].filter(r=>!r.hidden).map(r=>r.innerText.replace(/\\s+/g,' ').trim())`)
const on = async id => (await rows(id, '.row.on'))[0]
const keys = async (...ks) => { for (const k of ks) await b.key(k); await b.sleep(150) }
const clip = () => $(`navigator.clipboard.readText()`)
let fail = 0
const check = async (name, f) => { try { await f(); console.log('ok  ', name) } catch (e) { fail++; console.log('FAIL', name, '\n    ', e.message) } }
await b.until(`document.querySelector('#pick2')`); await b.sleep(300)

await check('opens on the size map', async () => {
  await open(big); assert.match(await txt('facts'), /big\.json[\d.]+ MB, opened in/); assert.equal(await $('mapv.hidden'), false)
  assert.ok(await $(`document.querySelectorAll('.tile').length`) > 5); assert.match(await txt('side'), /rows\[\]\.[\w.[\]]+.*Browse rows/)
})
await check('Browse straight from the map shows the first record', async () => {
  await $(`[...document.querySelectorAll('#side button')].find(b => b.textContent.startsWith('Browse')).click()`); await b.until('!browse.hidden'); await b.sleep(700)
  assert.equal(await txt('dpath'), 'rows[0]'); assert.match((await rows('rec')).join('|'), /id 0\|name row 0/); await tab('map')
})
await check('tiles fill the map without overlapping', async () => {
  const a = await $(`[...document.querySelectorAll('.tile')].map(t=>[t.offsetLeft,t.offsetTop,t.offsetWidth,t.offsetHeight])`), W = await $('map.clientWidth'), H = await $('map.clientHeight')
  for (const [x, y, w, h] of a) assert.ok(x > -1 && y > -1 && x + w <= W + 1 && y + h <= H + 1, [x, y, w, h].join())
  for (const [i, p] of a.entries()) for (const q of a.slice(i + 1)) assert.ok(p[0] + p[2] <= q[0] + 1 || q[0] + q[2] <= p[0] + 1 || p[1] + p[3] <= q[1] + 1 || q[1] + q[3] <= p[1] + 1, p + ' over ' + q)
})
await check('text is readable on every shade', async () => {
  const low = await $(`(()=>{const c=document.createElement('canvas').getContext('2d',{willReadFrequently:true}),px=s=>{c.fillStyle=s;c.fillRect(0,0,1,1);return [...c.getImageData(0,0,1,1).data]},lum=p=>{const v=p.slice(0,3).map(x=>x/255).map(x=>x<=.03928?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2]};return Math.min(...[...document.querySelectorAll('.tile')].map(t=>{const s=getComputedStyle(t),a=lum(px(s.backgroundColor)),b=lum(px(s.color));return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)}))})()`)
  assert.ok(low >= 4.5, 'lowest contrast ' + low.toFixed(2))
})
await check('arrow keys move between tiles', async () => { const was = await txt('side'); await $(`document.querySelector('.tile.on').focus()`); await keys('ArrowRight'); if (await txt('side') === was) await keys('ArrowDown'); assert.notEqual(await txt('side'), was) })
await check('a sample value opens its record', async () => {
  await $(`[...document.querySelectorAll('.tile')].find(t=>t.getAttribute('aria-label').startsWith('name')).click()`); const v = await $(`document.querySelector('.seen button').textContent`)
  await $(`document.querySelector('.seen button').click()`); await b.sleep(400); assert.equal(await $('browse.hidden'), false); assert.ok((await on('table')).includes(v)); assert.equal(await on('rec'), 'name ' + v)
})
await check('table: keyboard, exact numbers, record panel', async () => {
  await $('table.focus()'); await keys('Home'); assert.equal(await on('table'), '0 0 row 0 3 items null')
  await keys('ArrowDown'); assert.equal(await on('table'), '1 1 row 1 3 items 9007199254740993'); assert.equal(await txt('dpath'), 'rows[1]'); assert.match((await rows('rec')).join('|'), /id 1\|name row 1\|sub 1 field/)
  await keys('End'); assert.match(await on('table'), /^49,999 49999/); await b.sleep(100); assert.equal(await txt('dpath'), 'rows[49999]')
})
await check('scrollbar drag lands by position', async () => { const [x, y, h] = await $(`(r=>[r.x+7,r.y,r.height])(document.querySelector('#tpane .bar').getBoundingClientRect())`); await b.click(x, y + h / 2); await b.sleep(150); const n = +(await rows('table'))[1].match(/[\d,]+/)[0].replace(/,/g, ''); assert.ok(n > 23000 && n < 27000, 'landed on ' + n) })
await check('search jumps to the record and marks it', async () => {
  await keys('/'); await b.type('needle'); await b.until(`count.textContent==='1'`); await keys('Enter'); await b.sleep(300)
  assert.match(await on('table'), /^43,210 .*the Needle/); assert.equal(await on('rec'), 'name the Needle'); assert.equal(await $(`document.querySelector('#table .on mark').textContent`), 'Needle'); assert.equal(await txt('dpath'), 'rows[43210].name')
  await $(`document.getElementById('case').click()`); await b.until(`count.textContent==='no matches'`); await $(`document.getElementById('case').click()`)
})
await check('a hit outside the lists goes to the nested view', async () => {
  await $(`q.value='haystack';q.oninput()`); await b.until(`count.textContent==='1'`); await $('next.click()'); await b.sleep(400)
  assert.equal(await $('browse.dataset.of'), 'all'); assert.match(await on('all'), /^note ….*Haystack end/); assert.match(await txt('full'), /Haystack end$/)
  await $(`q.value='';q.oninput()`)
})
await check('nested view: open, walk, close', async () => {
  await $('all.focus()'); await keys('Home', 'ArrowDown', 'ArrowDown', 'ArrowDown'); assert.match(await on('all'), /^rows 50,000 items/)
  await keys('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight'); assert.equal(await on('all'), 'id 0'); assert.equal(await txt('dpath'), 'rows[0].id')
  await keys('ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'); assert.match(await on('all'), /^rows/)
})
await check('copies record, value and path', async () => {
  await b.S('Page.bringToFront'); await $('lists.firstChild.click()'); await b.sleep(200); await keys('Home', 'c'); assert.deepEqual(JSON.parse(await clip()), { ...recs[0] })
  await b.sleep(900); await keys('p'); assert.equal(await clip(), '.rows[0]')
  await $(`document.querySelectorAll('#rec .row')[1].click()`); await b.sleep(1000); await keys('c'); assert.equal(await clip(), 'row 0')
})
await check('held arrow key keeps the panel in step', async () => {
  await $('table.focus()'); await keys('Home'); await $(`for(let i=0;i<60;i++)table.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}))`)
  await b.sleep(500); assert.match(await on('table'), /^60 60 /); assert.equal(await txt('dpath'), 'rows[60]'); assert.equal((await rows('rec'))[0], 'id 60')
})
await check('the Browse button on the map opens the table', async () => { await tab('map'); await $(`document.querySelector('#side .main').click()`); await b.until('!browse.hidden'); await b.sleep(600); assert.match((await rows('table'))[0], / row \d+ /); assert.equal(await $(`document.body.className`), '') })
await check('zooms in and back', async () => {
  await tab('map'); await $(`document.querySelector('.group').click()`); await b.sleep(100); const n = await $(`crumbs.hidden`); if (!n) { await $('crumbs.firstChild.click()'); await b.sleep(100) } assert.equal(await $('crumbs.hidden'), true)
})
await check('broken file says where and shows it', async () => { await open(broken); assert.match(await txt('note'), /byte 9: expected \] here/); await $('there.click()'); await b.sleep(300); assert.match((await rows('all')).join('|'), /a 2 items/) })
await check('json lines, odd rows, no markup from the file', async () => {
  await open(lines); await tab('browse'); await b.sleep(200)
  if (await $(`lists.children.length`) > 1) assert.match((await rows('table')).join('|'), /<b>x<\/b>/); else assert.match((await rows('all')).join('|'), /3/)
  assert.equal(await $(`document.querySelectorAll('.row b').length`), 0)
})
await check('an object with 900 keys is a table named by key', async () => { await open(wide); await tab('browse'); await b.sleep(300); assert.equal((await rows('table'))[0], 'user 0 0 true'); assert.equal(await txt('dpath'), '["user 0"]') })
await check('a file that is one string', async () => { await open(junk); await tab('browse'); await b.sleep(200); assert.equal((await rows('all'))[0], 'just text') })
await check('nothing of the last file stays selected', async () => { await open(put('one.json', '{"only":1}')); await tab('browse'); await b.sleep(200); assert.match((await rows('all')).join('|'), /only 1/); assert.doesNotMatch(await txt('dpath'), /scalar/); assert.doesNotMatch(await txt('full'), /just text/) })
await check('empty file', async () => { await open(empty); assert.match(await txt('note'), /empty/); assert.equal(await $('start.hidden'), false) })
await check('sample', async () => { await $(`document.title='x';document.getElementById('try').click()`); await b.until(`document.title!=='x'`); assert.match(await txt('facts'), /shop-export\.json(19|20)\d MB/) })
await check('a second file replaces one still loading', async () => {
  await $(`document.title="x";{const m=new Blob(['{"a":[1,2]},'.repeat(1e6)]);const h=f=>document.getElementById("file").onchange({target:{files:[f]}});h(new File(["[",...Array(20).fill(m),"1]"],"slow.json"));setTimeout(()=>h(new File(["[1,2,3]"],"quick.json")),40)}`)
  await b.until(`document.title!=="x"`); await b.sleep(500); assert.match(await txt('facts'), /quick\.json7 bytes/); await tab('browse'); assert.equal((await rows('all')).length, 4)
})
await check('a file that vanished leaves a way back', async () => {
  const gone = put('gone.json', '[1]')
  await $(`window.h=document.getElementById("file").onchange;document.getElementById("file").onchange=null`); await b.setFile('#file', gone); fs.rmSync(gone)
  await $(`{const i=document.getElementById("file");i.onchange=h;h({target:{files:[i.files[0]]}})}`); await b.sleep(500)
  assert.match(await txt('note'), /no longer read/); assert.equal(await $('start.hidden'), false); await open(lines); assert.match(await txt('facts'), /l\.jsonl/)
})
await check('no console errors', () => assert.deepEqual(b.errors, []))
await check('says so when the browser cannot run the reader', async () => { await $(`import('/web/util.js').then(m => m.events.dead())`); assert.match(await txt('note'), /WebAssembly SIMD/) })
await b.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(fail ? 1 : 0)
