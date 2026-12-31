# onegig

**[onegig.eladser.dev](https://onegig.eladser.dev)**

[![HOL Blood scan](https://img.shields.io/endpoint?url=https%3A%2F%2Fhol.org%2Fapi%2Fregistry%2Fbadges%2Fblood%2Fawesome-onegig)](https://hol.org/registry/blood-lang/awesome-onegig/trust)

Open a 1 GB JSON file in a browser tab. See what makes it so big, then browse and search it.

![Opening a 984 MB file, reading its size map, browsing orders and searching](docs/onegig.gif)

The file is read inside the tab and stays on your computer.

- **Size map.** Every field as a block, sized by how much of the file it takes. Click one for its values, range or split.
- **Tables.** Lists of records open as tables, with nested fields as columns and a small chart in each header.
- **Search.** Goes through the whole file and jumps to the matching record. It also finds text the file wrote with escapes, like `Jos\u00e9` or `https:\/\/`.
- **Copy.** Any value or record, or its path: `.orders[17].customer.name`.
- **Broken files.** They open up to the break, with the position and what was expected there.

It reads `.json`, `.jsonl`, `.ndjson`, `.geojson` and `.har`. Values in the tables and the nested view keep the digits the file has, so 64-bit IDs aren't rounded.

Keys: `/` search, `Enter` or `n` next match, `N` previous, `c` copy the selected value or record, `p` copy its path, arrows to move and open.

## Speed

Three made-up files, opened in the real page in Chrome 159 on a Core i9-14900K. The files were already in the system's memory cache, so a first open from disk takes longer. The ranges cover 9 to 12 runs per file.

| File | Size | Open | Search the whole file |
|---|---|---|---|
| shop-export.json, orders with photos inside | 984 MB | 0.9 to 1.6 s | 0.5 to 0.9 s |
| events-1g.json, GitHub-style events | 1.00 GB | 0.8 to 1.5 s | 0.5 to 0.9 s |
| dense-1g.json, short numbers, indented | 1.00 GB | 0.8 to 1.8 s | 0.5 to 0.8 s |

"Open" runs from picking the file to a finished size map. To repeat it with Node 24 and Chrome (the files need 3 GB of disk):

```
mkdir bench/data
node bench/gen.mjs
node bench/chrome.mjs
```

## How it works

The part that reads the file is written in [Blood](https://github.com/anomalyco/blood) and compiled to an 8 KB WebAssembly module. It goes through the file in 8 MB chunks, 64 bytes at a time with SIMD, and saves a position about every 64 KB inside long lists. The index is all that stays in memory. Rows on screen are read back from the file when you scroll to them.

The rest is plain JavaScript with no dependencies and no build step.

The same reader in C, compiled the same way, ran at the same speed.

## Limits

- Sizes inside long lists are estimates, measured from about 160 samples of 64 KB. On the shop file the largest fields are within 0.3% of the real numbers.
- A JSON Lines record that was cut off takes the lines after it with it.
- You can step through the first 4 million matches of a search. All of them are counted.
- It needs Chrome 111, Firefox 119, Safari 16.4 or newer.

## Working on it

Build the Blood part first. It takes Docker, runs the kernel tests and writes `web/onegig.wasm`:

```
docker build -t onegig-kernel kernel
docker run --rm -v "$PWD/kernel:/src:ro" -v "$PWD/web:/out" onegig-kernel
```

Then:

```
npm start    # http://localhost:4700
npm test     # needs Chrome
```

CI builds it the same way on every push, and the live site runs that build.

## License

Copyright (C) 2026 Elad Sertshuk. The code is under the [GNU AGPL v3](LICENSE): if you host a changed version, publish its source under the same license and keep the copyright notices.

The onegig name and the block-letter logo aren't covered by that license. Use your own for a fork.

The font is IBM Plex Sans, under the [SIL Open Font License](web/fonts/OFL.txt).
