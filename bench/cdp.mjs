// A static server plus a throwaway headless Chrome, driven over the DevTools protocol.
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'
const CHROME = process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome')
const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }

export async function launch(url, { width = 1280, height = 800 } = {}) {
  const srv = http.createServer((q, r) => {
    let f = path.join('.', path.normalize(new URL(q.url, 'http://x').pathname)); if (f.endsWith(path.sep)) f += 'index.html'
    if (!fs.existsSync(f)) { r.writeHead(404); return r.end() }
    r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'text/plain' }); r.end(fs.readFileSync(f))
  }).listen(0, '127.0.0.1')
  await new Promise(r => srv.on('listening', r))
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'onegig-')), ch = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--mute-audio', `--window-size=${width},${height}`, ...(process.env.CI ? ['--no-sandbox'] : []), '--user-data-dir=' + prof, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const ws = new WebSocket(await new Promise(r => { let b = ''; ch.stderr.on('data', d => { b += d; const m = b.match(/ws:\/\/\S+/); m && r(m[0]) }) }))
  await new Promise(r => ws.onopen = r)
  let id = 0; const wait = new Map, errors = []
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text + ' ' + (m.params.entry.url ?? ''))
    wait.get(m.id)?.(m); wait.delete(m.id)
  }
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { wait.set(++id, m => m.error ? no(new Error(method + ': ' + m.error.message)) : ok(m.result)); ws.send(JSON.stringify({ id, method, params, sessionId })) })
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const S = (m, p) => send(m, p, sessionId)
  await S('Runtime.enable'); await S('Log.enable'); await S('Page.enable')
  await S('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await S('Page.navigate', { url: `http://127.0.0.1:${srv.address().port}${url}` })
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const evaluate = async expression => { const x = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (x.exceptionDetails) throw new Error(x.exceptionDetails.exception?.description ?? x.exceptionDetails.text); return x.result.value }
  const until = async (expr, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(30)) if (await evaluate(expr).catch(() => 0)) return; throw new Error('timed out: ' + expr) }
  await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] })
  return {
    S, sleep, evaluate, until, errors, version: (await send('Browser.getVersion')).product,
    async setFile(sel, f) { const { root } = await S('DOM.getDocument'), { nodeId } = await S('DOM.querySelector', { nodeId: root.nodeId, selector: sel }); await S('DOM.setFileInputFiles', { nodeId, files: [path.resolve(f)] }) },
    async key(key, mods = 0) { const text = key.length === 1 ? key : key === 'Enter' ? '\r' : undefined; await S('Input.dispatchKeyEvent', { type: 'keyDown', key, text, modifiers: mods, windowsVirtualKeyCode: key === 'Enter' ? 13 : 0 }); await S('Input.dispatchKeyEvent', { type: 'keyUp', key }); await sleep(60) },
    type: text => S('Input.insertText', { text }),
    async click(x, y, n = 1) { for (const type of ['mousePressed', 'mouseReleased']) await S('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: n }); await sleep(80) },
    async shot(f) { fs.writeFileSync(f, Buffer.from((await S('Page.captureScreenshot')).data, 'base64')) },
    async close() { await send('Browser.close').catch(() => {}); srv.close(); await sleep(1200); try { fs.rmSync(prof, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) } catch {} },
  }
}
