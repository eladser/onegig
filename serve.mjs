// node serve.mjs [folder] [port], then open http://localhost:4700
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'
const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
const web = path.join(import.meta.dirname, process.argv[2] ?? 'web')
http.createServer((q, r) => {
  const f = path.join(web, path.normalize(new URL(q.url, 'http://x').pathname).replace(/[\\/]$/, '/index.html'))
  if (!f.startsWith(web) || !fs.existsSync(f)) { r.writeHead(404); return r.end() }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
  fs.createReadStream(f).pipe(r)
}).listen(+(process.argv[3] ?? 4700), '127.0.0.1', function () { console.log(`http://localhost:${this.address().port}`) })
