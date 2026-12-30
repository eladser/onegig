// Copyright (C) 2026 Elad Sertshuk. AGPL-3.0, source and license: https://github.com/eladser/onegig
// A small byte walker for pieces of JSON already in memory. It reports to a visitor:
//   kid(b, s, e, n)  the visitor for a key's value        item(n)  the visitor for a list item
//   leaf(kind, b, from, s, e)                             box(kind, b, from, s, e, n, inner)
// `from` is where the key starts, so sizes include the key. Cut-off input is fine.
export const STRING = 0, NUMBER = 1, BOOL = 2, NULL = 3, OBJECT = 4, ARRAY = 5, BAD = 6
const DEEP = 64
const ws = c => c === 32 || c === 10 || c === 13 || c === 9

const afterString = (b, i, end) => {
  for (i++; i < end && b[i] !== 34;) i += b[i] === 92 ? 2 : 1
  return Math.min(i + 1, end)
}

function skip(b, i, end) {
  for (let d = 0; i < end;) {
    const c = b[i] | 32
    if (b[i] === 34) { i = afterString(b, i, end); continue }
    i++
    if (c === 123) d++
    else if (c === 125 && --d === 0) break
  }
  return i
}

export function value(b, i, end, v, from = i, depth = 0) {
  const c = b[i]
  if (c === 34) {
    const e = afterString(b, i, end)
    v.leaf(STRING, b, from, i, e)
    return e
  }
  if (c === 123 || c === 91) {
    const kind = c === 123 ? OBJECT : ARRAY
    if (depth > DEEP) {
      const e = skip(b, i, end)
      v.leaf(kind, b, from, i, e)
      return e
    }
    const r = list(b, i + 1, end, v, kind === OBJECT, depth + 1)
    v.box(kind, b, from, i, r.e, r.n, r.inner)
    return r.e
  }
  let e = i
  while (e < end && !ws(b[e]) && b[e] !== 44 && b[e] !== 34 && (b[e] | 32) !== 125 && (b[e] | 32) !== 123) e++
  if (e === i) e++
  v.leaf(c === 116 || c === 102 ? BOOL : c === 110 ? NULL : c === 45 || (c >= 48 && c <= 57) ? NUMBER : BAD, b, from, i, e)
  return e
}

/** Items up to the closing bracket or `end`. `inner` is the bytes the items took. */
export function list(b, i, end, v, keyed, depth = 0) {
  let n = 0, inner = 0
  for (;;) {
    while (i < end && (ws(b[i]) || b[i] === 44)) i++
    if (i >= end) return { e: end, n, inner }
    if ((b[i] | 32) === 125) return { e: i + 1, n, inner }
    const from = i
    let to
    if (keyed) {
      if (b[i] !== 34) { i++; continue }
      i = afterString(b, i, end)
      to = v.kid(b, from + 1, i - 1, n)
      while (i < end && (ws(b[i]) || b[i] === 58)) i++
      if (i >= end || b[i] === 44 || (b[i] | 32) === 125) continue
    } else to = v.item(n)
    i = value(b, i, end, to, from, depth)
    inner += i - from
    n++
  }
}

const dec = new TextDecoder()
export const text = (b, s, e) => {
  if (e - s > 48) return dec.decode(b.subarray(s, e))
  let t = ''
  for (; s < e; s++) {
    if (b[s] > 126) return t + dec.decode(b.subarray(s, e))
    t += String.fromCharCode(b[s])
  }
  return t
}
/** The text between two quotes, unescaped when possible. */
export const plain = t => { if (t.includes('\\')) try { return JSON.parse(`"${t}"`) } catch {} return t }

const SHOWN = 300
/** A value from s to e as a table cell, with … when it's too long to show whole. `b` may stop early. */
export function brief(kind, b, s, e) {
  if (kind === STRING) { s++; e-- }
  if (e - s <= SHOWN) return kind === STRING ? plain(text(b, s, e)) : text(b, s, e)
  const t = text(b, s, s + SHOWN).replace(/\ufffd+$/, '')
  if (kind !== STRING) return t + '…'
  const half = /(\\*)(u[\da-f]{0,3})?$/i.exec(t) // an escape cut in two
  return plain(half[1].length % 2 ? t.slice(0, half.index + half[1].length - 1) : t).replace(/[\ud800-\udbff]$/, '') + '…'
}
