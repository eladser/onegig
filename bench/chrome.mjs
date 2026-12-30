// Times the real page in a separate headless Chrome, three runs per file: node bench/chrome.mjs [file ...]
import path from 'node:path'
import { launch } from './cdp.mjs'
const files = process.argv.length > 2 ? process.argv.slice(2) : ['shop-export', 'events-1g', 'dense-1g'].map(f => `bench/data/${f}.json`)
const b = await launch('/web/')
console.log(b.version)
await b.until(`document.querySelector('#pick2')?.onclick`)
for (const f of files) for (let i = 0; i < 3; i++) {
  await b.evaluate(`document.title = ''`)
  await b.setFile('#file', f)
  await b.until(`document.title`, 120000)
  const search = await b.evaluate(`import('/web/util.js').then(async ({ ask }) => { const t = performance.now(); await ask('find', 'not in here', true); return performance.now() - t })`)
  console.log(path.basename(f), (await b.evaluate(`facts.lastChild.textContent`)).padEnd(34), `searched in ${(search / 1000).toFixed(2)} seconds`)
}
await b.close()
process.exit()
