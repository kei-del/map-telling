// 部屋の中身。id ごとに「あとから書いた方が勝つ」規則で統合するので、
// 届く順番が違っても、途中で切れても、全員が最後に同じ状態になる。
// 参加者やファイルから来る値は信用せず、ここに書いた形に合わないものは受け取らない。
// 値の種類は下の CHECK。? が付いたものは、なくてもよい
const SCHEMA = {
  paper: {w: 'n', h: 'n'}, // 以前の版の紙の大きさ。いまは使わない
  ink: {p: 'p', c: 'color', w: 'size', t: 'n'},
  text: {x: 'xy', y: 'xy', w: 'size', s: 's', c: 'color', size: 'size', z: 'n'}, // 以前の版のテキストボックス。開くときにメモへ直す
  board: {grid: 'grid', last: 'grid?'}, // ます目の大きさ。0 なら出さない
  bg: {c: 'color', img: 'img', x: 'xy', y: 'xy', w: 'xy', h: 'xy'}, // 背景。c は画像の外側の色（画像がなければ全体の色）
  memo: {x: 'xy', y: 'xy', w: 'size', h: 'size', title: 's', s: 's', c: 'color', size: 'size', z: 'n'},
  shape: {k: 's', x: 'xy', y: 'xy', w: 'size', h: 'size', c: 'color', lw: 'size', f: 'n', z: 'n'},
  die: {x: 'xy', y: 'xy', sides: 'sides', val: 'n', c: 'color', z: 'n'},
  token: {x: 'xy', y: 'xy', label: 's', c: 'color', z: 'n', size: 'size?', img: 'img?'},
  deck: {name: 's', t: 'n', x: 'xy?', y: 'xy?', z: 'n?', ratio: 'size?', w: 'size?', back: 'img?'},
  // 山札に属さない1枚もののカードは、同じ deck の山札がなく、cdef が裏面と大きさを持つ
  cdef: {deck: 's', cid: 's', g: 's', name: 's', text: 's', i: 'n', ratio: 'size?', w: 'size?', img: 'img?', back: 'img?'},
  // loc: deck 山札 / table 紙の上 / discard 捨てたカード / out 使わない。紙の上で up でないカードは、own の人だけに見える（空なら誰にも見えない）
  card: {deck: 's', cid: 's', loc: 's', own: 's', o: 'n', x: 'xy', y: 'xy', z: 'n?'},
  who: {name: 's', c: 'color'},
  log: {t: 'n', at: 'n', by: 's', kind: 's', s: 's?', card: 's?', rolls: 'rolls?'},
}
const between = (v, a, b) => Number.isFinite(v) && v >= a && v <= b
export const isColor = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const CHECK = {
  n: v => between(v, -1e16, 1e16),
  xy: v => between(v, -1e7, 1e7),
  size: v => between(v, 0.1, 1e5),
  sides: v => Number.isInteger(v) && between(v, 2, 1000),
  grid: v => v === 0 || between(v, 10, 2000),
  s: v => typeof v === 'string' && v.length <= 20000,
  color: isColor, // 色の欄に URL などを書けると、見た人が外部へ接続させられる
  img: v => v === '' || (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)),
  p: v => Array.isArray(v) && v.length >= 2 && v.length <= 200000 && v.length % 2 === 0 && v.every(CHECK.xy),
  rolls: v => Array.isArray(v) && v.length > 0 && v.length <= 1000 && v.every(r => Array.isArray(r) && r.length === 2 && r.every(CHECK.n)),
}
const fits = (kind, v) => kind.endsWith('?') ? v === undefined || CHECK[kind.slice(0, -1)](v) : CHECK[kind](v)

export const typeOf = id => id.slice(0, id.indexOf('/'))
export const newId = (len = 12) => {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(len)), b => abc[b % abc.length]).join('')
}

export function valid(id, v) {
  if (typeof id !== 'string' || id.length > 160) return false
  if (!Object.hasOwn(SCHEMA, typeOf(id))) return false
  const schema = SCHEMA[typeOf(id)]
  if (v === null) return true
  if (typeof v !== 'object' || Array.isArray(v)) return false
  return Object.entries(schema).every(([k, kind]) => fits(kind, v[k])) && !(v.kind === 'dice' && !v.rolls)
}

function hash(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}
const newer = (n, a, cur) => !cur || n > cur.n || (n === cur.n && a > cur.a)

export class Doc {
  constructor(actor = newId(8)) {
    this.actor = actor
    this.clock = 0
    this.map = new Map() // id → {v, n, a}
    this.live = new Map(Object.keys(SCHEMA).map(t => [t, new Map()]))
    this.sum = 0
    this.listeners = new Set()
  }
  get(id) { return this.map.get(id)?.v ?? null }
  all(type) { return this.live.get(type) }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }

  #put(id, v, n, a) {
    const cur = this.map.get(id)
    if (cur) this.sum = (this.sum - hash(`${id}|${cur.n}|${cur.a}`)) >>> 0
    this.sum = (this.sum + hash(`${id}|${n}|${a}`)) >>> 0
    this.map.set(id, {v, n, a})
    const m = this.live.get(typeOf(id))
    v === null ? m.delete(id) : m.set(id, v)
    if (n > this.clock) this.clock = n
  }
  #emit(ops, local) {
    if (!ops.length) return
    const ids = new Set(ops.map(o => o[0]))
    // 1か所の失敗で、ほかの画面の更新や保存まで止めない
    for (const fn of this.listeners) { try { fn(ids, {ops, local}) } catch (e) { console.error(e) } }
  }
  // changes: [[id, 値 または null(削除)], …]
  set(changes) {
    const n = this.clock + 1
    const ops = []
    for (const [id, v] of changes) {
      if (!valid(id, v)) throw new Error(`不正なデータ: ${id}`)
      this.#put(id, v, n, this.actor)
      ops.push([id, v, n, this.actor])
    }
    this.#emit(ops, true)
    return ops
  }
  // 他の人から届いた変更。採用したものだけ返す。
  apply(ops) {
    const taken = []
    if (!Array.isArray(ops)) return taken
    for (const op of ops) {
      if (!Array.isArray(op)) continue
      const [id, v, n, a] = op
      if (!Number.isSafeInteger(n) || n < 0 || n > this.clock + 1e9 || typeof a !== 'string' || !valid(id, v)) continue // 極端に新しい番号を認めると、以後だれも書き込めなくなる
      if (!newer(n, a, this.map.get(id))) continue
      this.#put(id, v, n, a)
      taken.push(op)
    }
    this.#emit(taken, false)
    return taken
  }
  ops() { return [...this.map].map(([id, {v, n, a}]) => [id, v, n, a]) }
  digest() { return [...this.map].map(([id, {n, a}]) => [id, n, a]) }
  // 相手の digest と比べて、相手に足りないものを返す
  missing(digest) {
    const theirs = new Map(digest.map(([id, n, a]) => [id, {n, a}]))
    return this.ops().filter(([id, , n, a]) => newer(n, a, theirs.get(id)))
  }
  values() {
    const out = {}
    for (const [id, {v}] of this.map) if (v !== null) out[id] = v
    return out
  }
  replaceAll(values) {
    const changes = Object.entries(values).filter(([id, v]) => v !== null && valid(id, v))
    const keep = new Set(changes.map(c => c[0]))
    for (const [id, {v}] of this.map) if (v !== null && !keep.has(id)) changes.push([id, null])
    this.set(changes)
  }
}

// 以前の版で作った部屋やファイルを、いまの形に直す
export function migrate(doc) {
  const out = []
  for (const [id, v] of doc.all('text')) {
    const w = Math.max(200, v.w), per = Math.floor((w - 28) / 24) // 1行に入る文字数の見込み
    const lines = Math.max(2, v.s.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / per)), 0))
    out.push([id, null], [`memo/${id.slice(5)}`, {x: v.x, y: v.y, w, h: 80 + lines * 40, title: '', s: v.s, c: v.c, size: 24, z: v.z}])
  }
  let n = 0
  for (const [id, v] of doc.all('deck')) if (!Number.isFinite(v.x)) out.push([id, {...v, x: 1200 + n * 30, y: 30 + n++ * 30, z: v.z ?? 1}])
  const rows = new Map() // 以前の版の手持ちのカードは、山札の下に並べる
  for (const [id, v] of doc.all('card')) {
    if (v.loc !== 'hand') continue
    const d = out.find(o => o[0] === `deck/${v.deck}`)?.[1] ?? doc.get(`deck/${v.deck}`), k = rows.get(v.deck) ?? 0
    rows.set(v.deck, k + 1)
    out.push([id, {...v, loc: 'table', up: false, x: (d?.x ?? 1200) - k * 60, y: (d?.y ?? 30) + 260, z: doc.clock + 1 + k}])
  }
  if (out.length) doc.set(out)
}
