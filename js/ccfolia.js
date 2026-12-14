// ココフォリアが書き出した zip から、カードデッキや部屋の中身を読む
const LIMIT = 60e6 // 中の1ファイルの大きさの上限

// zip の中身を 名前 → 取り出す関数 にする
export function readZip(buf) {
  const v = new DataView(buf), name = new TextDecoder()
  let end = buf.byteLength - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('zip ではない')
  const files = new Map()
  let p = v.getUint32(end + 16, true)
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('zip が壊れている')
    const method = v.getUint16(p + 10, true), packed = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true)
    const n = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true)
    files.set(name.decode(new Uint8Array(buf, p + 46, n)), async () => {
      if (size > LIMIT || (method !== 0 && method !== 8)) throw new Error('読めない形式のファイルがある')
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true)
      const bytes = new Uint8Array(buf, from, packed)
      if (method === 0) return bytes
      return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())
    })
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
  }
  return files
}

// メモの1行目をカードの名前、残りを本文にする。長い1行だけのメモは本文にする
export function splitMemo(memo, n) {
  const lines = String(memo ?? '').trim().split(/\r?\n/), first = lines[0].trim()
  if (!first) return {name: `カード${n}`, text: ''}
  if (first.length > 40) return {name: `カード${n}`, text: lines.join('\n').slice(0, 5000)}
  return {name: first, text: lines.slice(1).join('\n').trim().slice(0, 5000)}
}

// 部屋の中身を、このツールの物に読み替える。位置と大きさの単位はマス、画像は zip の中のファイル名（なければ空）
//   decks  カードデッキ / cards 裏面のある1枚もの / tokens 固定されていないパネル
//   back   いちばん奥の背景 / layers 前景と固定されたパネル（奥から順）
export async function readCcfolia(files) {
  const main = files.get('__data.json')
  if (!main) throw new Error('ココフォリアのデータではない')
  const e = JSON.parse(new TextDecoder().decode(await main())).entities ?? {}, room = e.room ?? {}
  const has = x => typeof x === 'string' && files.has(x) ? x : ''
  const num = (v, or = 0) => Number.isFinite(v) ? v : or
  const box = v => ({x: num(v.x), y: num(v.y), w: Math.max(0.5, num(v.width, 1)), h: Math.max(0.5, num(v.height, 1))})
  const decks = Object.values(e.decks ?? {}).map(d => ({
    ...box(d), lock: !!d.locked, back: has(d.coverImageUrl),
    cards: Object.values(d.items ?? {}).map((c, i) => ({...splitMemo(c.memo, i + 1), img: has(c.imageUrl)})),
  })).filter(d => d.cards.length)
  const panels = [...Object.values(room.markers ?? {}), ...Object.values(e.items ?? {})]
    .filter(p => p && p.visible !== false && p.active !== false)
    .sort((a, b) => num(a.z) - num(b.z) || num(a.order) - num(b.order))
  const cards = [], tokens = [], layers = []
  const w = num(room.fieldWidth), h = num(room.fieldHeight), front = has(room.foregroundUrl)
  if (front && w > 0 && h > 0) layers.push({img: front, x: -w / 2, y: -h / 2, w, h, angle: 0})
  for (const p of panels) {
    const img = has(p.imageUrl), back = has(p.coverImageUrl)
    if (img && back) cards.push({...box(p), ...splitMemo(p.memo, cards.length + 1), img, back})
    else if (img && p.locked) layers.push({...box(p), img, angle: num(p.angle)})
    else if (img) tokens.push({...box(p), img})
  }
  return {decks, cards, tokens, layers, back: has(room.backgroundUrl)}
}
