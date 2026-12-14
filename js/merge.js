// 同じメモを2人が同時に書いたときに、両方の書き込みを残す

// a から b への変更を「どこからどこまでを、何に置き換えたか」で表す
function edit(a, b) {
  let p = 0, s = 0
  const n = Math.min(a.length, b.length)
  while (p < n && a[p] === b[p]) p++
  while (s < n - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  return {from: p, to: a.length - s, text: b.slice(p, b.length - s)}
}

// base から分かれた mine と theirs を1つにする。同じ所を書き換えていたら mine を採る
export function mergeText(base, mine, theirs) {
  if (mine === base) return theirs
  if (theirs === base || theirs === mine) return mine
  let a = edit(base, mine), b = edit(base, theirs)
  if (a.to > b.from && b.to > a.from) return mine
  if (b.to <= a.from && !(a.to <= b.from)) [a, b] = [b, a]
  return base.slice(0, a.from) + a.text + base.slice(a.to, b.from) + b.text + base.slice(b.to)
}

// 文章が from から to に変わったとき、カーソルをどこへ動かすか
export function moveCaret(from, to, at) {
  const e = edit(from, to)
  if (at <= e.from) return at
  return at >= e.to ? at + e.text.length - (e.to - e.from) : e.from + e.text.length
}
