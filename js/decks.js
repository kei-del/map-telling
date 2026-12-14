import {newId} from './doc.js'
import {randInt} from './dice.js'

export const SUITS = [['H', '♥', 'ハート'], ['D', '♦', 'ダイヤ'], ['C', '♣', 'クラブ'], ['S', '♠', 'スペード']]
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']

export function shuffle(list) {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(i + 1) - 1
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const cardPair = (deck, cid, o, def) => [
  [`cdef/${deck}.${cid}`, {deck, cid, g: '', name: cid, text: '', img: '', i: o, ...def}],
  [`card/${deck}.${cid}`, {deck, cid, loc: 'deck', own: '', o, x: 0, y: 0, up: false}],
]

export function makeTrump(t, {name = 'トランプ', x = 1200, y = 30} = {}) {
  const deck = newId(6)
  const defs = SUITS.flatMap(([k, mark, g]) => RANKS.map(r => ({cid: k + r, name: mark + r, g})))
  const order = shuffle(defs.map((_, i) => i))
  const out = [[`deck/${deck}`, {name, back: '', t, x, y, z: t}]]
  defs.forEach((d, i) => {
    const [a, b] = cardPair(deck, d.cid, i, {g: d.g, name: d.name})
    b[1].o = order[i]
    out.push(a, b)
  })
  return {deck, changes: out}
}

// 中身の決まったカードから山札を作る。cards: [{name, text, img}]
export function makeDeck(t, {name, back = '', cards, ...rest}) {
  const deck = newId(6), order = shuffle(cards.map((_, i) => i))
  return {deck, changes: [[`deck/${deck}`, {name, back, t, z: t, ...rest}],
    ...cards.flatMap((c, i) => {
      const pair = cardPair(deck, `C${i + 1}`, i, c)
      pair[1][1].o = order[i]
      return pair
    })]}
}

// 山札に属さない1枚もののカードを、公開した状態で紙に置く。cards: [{name, text, img, back, ratio, w, x, y}]
export function makeSingles(t, cards) {
  const deck = newId(6)
  return cards.flatMap(({x, y, ...def}, i) => {
    const [a, b] = cardPair(deck, `S${i + 1}`, i, def)
    Object.assign(b[1], {loc: 'table', up: true, x, y, z: t})
    return [a, b]
  })
}

export const defsOf = (doc, deck) =>
  [...doc.all('cdef').values()].filter(d => d.deck === deck).sort((a, b) => a.i - b.i || (a.cid < b.cid ? -1 : 1))
export const cardsOf = (doc, deck, loc) =>
  [...doc.all('card')].filter(([, c]) => c.deck === deck && (!loc || c.loc === loc))
    .sort((a, b) => b[1].o - a[1].o || (a[0] < b[0] ? -1 : 1)) // 先頭が一番上

// scope: 'deck' 山だけ / 'discard' 捨てたカードも / 'all' 紙の上も
// groups: 上に来る順のグループ名。null なら全体をまとめて切る
export function shuffleChanges(doc, deck, scope, groups = null) {
  const locs = {deck: ['deck'], discard: ['deck', 'discard'], all: ['deck', 'discard', 'table']}[scope]
  let cards = shuffle(cardsOf(doc, deck).filter(([, c]) => locs.includes(c.loc)))
  if (groups) {
    const rank = ([, c]) => {
      const i = groups.indexOf(doc.get(`cdef/${deck}.${c.cid}`)?.g ?? '')
      return i < 0 ? groups.length : i
    }
    cards = cards.map(c => [rank(c), c]).sort((a, b) => a[0] - b[0]).map(x => x[1])
  }
  return cards.map(([id, c], i) => [id, {...c, loc: 'deck', own: '', up: false, o: cards.length - i}])
}

// 「♥A」「ハートのA」「ＨＡ」「A♥」などを同じカードとみなす
export function cardKey(s) {
  const plain = String(s ?? '').normalize('NFKC').toUpperCase().trim().replace(/\.(PNG|JPE?G|WEBP|GIF|AVIF)$/, '')
  let k = plain.replace(/[\s_のー・\uFE0E\uFE0F-]/g, '')
  const suit = [['H', /♥|♡|ハト|HEARTS?/], ['D', /♦|♢|ダイヤ|DIAMONDS?/], ['C', /♣|♧|クラブ|クロバ|CLUBS?/], ['S', /♠|♤|スペド|SPADES?/]]
  for (const [c, re] of suit) if (re.test(k)) { k = c + k.replace(re, ''); break }
  const rank = '(ACE|KING|QUEEN|JACK|1[0-3]|0?[1-9]|[AJQK])'
  const a = new RegExp(`^([HDCS])(?:OF)?${rank}(?:OF)?$`).exec(k)
  const b = new RegExp(`^${rank}(?:OF)?([HDCS])$`).exec(k)
  if (!a && !b) return plain
  const [c, r] = a ? [a[1], a[2].replace(/^0/, '')] : [b[2], b[1].replace(/^0/, '')]
  return c + ({1: 'A', 11: 'J', 12: 'Q', 13: 'K', ACE: 'A', KING: 'K', QUEEN: 'Q', JACK: 'J'}[r] ?? r)
}

// CSV の行を山札に当てはめる。images: ファイル名のキー → 画像ハッシュ
export function mergeRows(doc, deck, rows, images = new Map()) {
  const defs = defsOf(doc, deck)
  const byKey = new Map()
  for (const d of defs) { byKey.set(cardKey(d.name), d) }
  for (const d of defs) byKey.set(cardKey(d.cid), d)
  const used = new Set(defs.map(d => d.cid))
  let i = Math.max(-1, ...defs.map(d => d.i)) + 1
  let low = Math.min(1, ...cardsOf(doc, deck).map(([, c]) => c.o))
  const changes = []
  let updated = 0, added = 0
  const missingImages = new Set()
  for (const r of rows) {
    let img
    if (r.img) {
      img = images.get(cardKey(r.img))
      if (!img) missingImages.add(r.img)
    }
    const hit = (r.id && byKey.get(cardKey(r.id))) || (!r.id && r.name && byKey.get(cardKey(r.name)))
    const put = {}
    for (const k of ['g', 'name', 'text']) if (r[k] !== undefined && !(k === 'name' && r[k] === '')) put[k] = r[k]
    if (img) put.img = img
    if (hit && !r.id) delete put.name // 名前で探したカードは、元の表記（♥A など）を残す
    if (hit) { changes.push([`cdef/${deck}.${hit.cid}`, {...hit, ...put}]); updated++; continue }
    const n = Math.min(99, Math.max(1, parseInt(r.count, 10) || 1))
    for (let c = 0; c < n; c++) {
      let base = (r.id || String(i + 1)).slice(0, 40)
      let cid = base
      for (let x = 2; used.has(cid); x++) cid = `${base}-${x}`
      used.add(cid)
      low -= 1
      const pair = cardPair(deck, cid, i++, {name: r.id || cid, ...put})
      pair[1][1].o = low
      changes.push(...pair)
      added++
    }
  }
  return {changes, updated, added, missingImages: [...missingImages]}
}
