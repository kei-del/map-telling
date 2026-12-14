// 紙に置く物の見た目。画面用（content）と、画像に書き出す用（paint）
import {h} from './ui.js'

export const CARD_W = 150, CARD_H = 210
export const SHAPES = [['丸', 'circle'], ['四角', 'rect'], ['三角', 'tri']]
export const FILLS = [['線だけ', 0], ['うすく塗る', 1], ['塗る', 2]]
export const WIDTHS = [['細', 3], ['中', 7], ['太', 16], ['極太', 44]]
export const SIZES = [['小', 18], ['中', 24], ['大', 36]]
export const TOKENS = [['小', 36], ['中', 80], ['大', 160], ['特大', 320]]
export const DICE = [4, 6, 8, 10, 12, 20, 100].map(n => [`d${n}`, n])
export const HEAD = 1.9 // メモの見出しの高さ（文字の大きさの何倍か）
export const FONT = '"Noto Sans JP","Noto Sans",sans-serif'
const ALPHA = [0, 0.25, 1]

export const nameOfType = {memo: '共有メモ', shape: '図形', token: 'トークン', die: 'ダイス', card: 'カード', deck: '山札', ink: '線'}

// 色の上に文字を載せるとき、白と黒のどちらが読みやすいか
export function inkOn(c) {
  const n = parseInt(String(c).slice(1), 16) || 0
  return (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) > 150 ? '#1c2b2d' : '#ffffff'
}

export function shapePath(k, w, ht) {
  if (k === 'circle') return `M0 ${ht / 2}A${w / 2} ${ht / 2} 0 1 1 ${w} ${ht / 2}A${w / 2} ${ht / 2} 0 1 1 0 ${ht / 2}Z`
  if (k === 'tri') return `M${w / 2} 0L${w} ${ht}L0 ${ht}Z`
  return `M0 0H${w}V${ht}H0Z`
}

function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  el.append(...kids)
  return el
}

const grip = () => h('div', {class: 'grip', title: '大きさを変える'})

export function content(t, id, v, cards) {
  if (t === 'card') return cards.onPaper(id)
  if (t === 'deck') return cards.pile(id.slice(5))
  if (t === 'token') return [v.img ? cards.image(v.img) : h('i'), v.label ? h('span', {}, v.label) : '']
  if (t === 'die') return [h('b', {}, String(v.val)), h('small', {}, `d${v.sides}`)]
  if (t === 'memo') return [h('div', {class: 'memo-head'}, v.title || 'メモ'), h('div', {class: 'body'}, v.s), grip()]
  if (t === 'shape') {
    const d = shapePath(v.k, v.w, v.h)
    return [svg('svg', {width: v.w, height: v.h},
      // 見えない太い線で、細い線の図形もつかみやすくする
      svg('path', {d, class: 'hit', 'stroke-width': Math.max(v.lw, 20), 'pointer-events': v.f ? 'all' : 'stroke'}),
      svg('path', {d, fill: v.f ? v.c : 'none', 'fill-opacity': ALPHA[v.f] ?? 0, stroke: v.c, 'stroke-width': v.lw, 'stroke-linejoin': 'round', 'pointer-events': 'none'})), grip()]
  }
  return []
}

// 物が占める範囲 [左, 上, 右, 下]
export function extent(t, v, [cardW, cardH] = [CARD_W, CARD_H]) {
  if (t === 'card' || t === 'deck') return [v.x, v.y, v.x + cardW, v.y + cardH + (t === 'deck' && v.name ? 36 : 0)]
  if (t === 'memo') return [v.x, v.y, v.x + v.w, v.y + v.h]
  if (t === 'shape') return [v.x - v.lw / 2, v.y - v.lw / 2, v.x + v.w + v.lw / 2, v.y + v.h + v.lw / 2]
  const r = (v.size ?? 36) / 2
  return [v.x - Math.max(60, r), v.y - r - 10, v.x + Math.max(60, r), v.y + r + Math.max(42, r * 0.6)]
}

export async function paint(c, t, id, v, el, cards) {
  c.save()
  c.translate(v.x, v.y)
  if (t === 'card' || t === 'deck') {
    c.save()
    await cards.paint(c, id, v.up)
    c.restore()
    if (t === 'deck') {
      const [w, ht] = cards.size(id)
      Object.assign(c, {fillStyle: '#1c2b2d', font: `400 20px ${FONT}`, textAlign: 'center', textBaseline: 'top', lineWidth: 5, lineJoin: 'round', strokeStyle: '#fff'})
      c.strokeText(v.name, w / 2, ht + 13, w)
      c.fillText(v.name, w / 2, ht + 13, w)
    }
  }
  else if (t === 'shape') {
    const p = new Path2D(shapePath(v.k, v.w, v.h))
    Object.assign(c, {fillStyle: v.c, strokeStyle: v.c, lineWidth: v.lw, lineJoin: 'round', globalAlpha: ALPHA[v.f] ?? 0})
    c.fill(p)
    c.globalAlpha = 1
    c.stroke(p)
  } else if (t === 'memo') {
    const head = v.size * HEAD
    c.beginPath()
    c.roundRect(0, 0, v.w, v.h, 8)
    Object.assign(c, {fillStyle: '#fff', strokeStyle: v.c, lineWidth: 3})
    c.fill()
    c.stroke()
    c.clip()
    Object.assign(c, {fillStyle: v.c, globalAlpha: 0.1})
    c.fillRect(0, 0, v.w, v.h)
    c.globalAlpha = 1
    c.fillRect(0, 0, v.w, head)
    Object.assign(c, {fillStyle: inkOn(v.c), font: `700 ${v.size}px ${FONT}`, textBaseline: 'middle'})
    c.fillText(v.title || 'メモ', 12, head / 2, v.w - 24)
    Object.assign(c, {fillStyle: '#1c2b2d', font: `400 ${v.size}px ${FONT}`})
    linesOf(el?.querySelector('.body')).forEach((s, n) => c.fillText(s, 12, head + 8 + v.size * 1.6 * (n + 0.5)))
  } else if (t === 'token') {
    const s = v.size ?? 36, blob = v.img && await cards.assets.blob(v.img)
    if (blob) {
      const b = await createImageBitmap(blob), k = s / Math.max(b.width, b.height)
      c.drawImage(b, -b.width * k / 2, s / 2 - b.height * k, b.width * k, b.height * k)
    } else {
      Object.assign(c, {fillStyle: v.c, strokeStyle: '#fff', lineWidth: 3})
      c.beginPath()
      c.arc(0, 0, s / 2 - 1, 0, 7)
      c.fill()
      c.stroke()
    }
    Object.assign(c, {font: `700 ${Math.max(24, s * 0.2)}px ${FONT}`, textAlign: 'center', textBaseline: 'top', lineWidth: 5, lineJoin: 'round', strokeStyle: '#fff'})
    c.strokeText(v.label, 0, s / 2 + 7)
    c.fillStyle = '#1c2b2d'
    c.fillText(v.label, 0, s / 2 + 7)
  } else if (t === 'die') {
    Object.assign(c, {fillStyle: '#fff', strokeStyle: v.c, lineWidth: 4})
    c.beginPath()
    c.roundRect(-25, -25, 50, 50, 9)
    c.fill()
    c.stroke()
    Object.assign(c, {fillStyle: v.c, font: `700 26px ${FONT}`, textAlign: 'center', textBaseline: 'middle'})
    c.fillText(String(v.val), 0, 1)
  }
  c.restore()
}

// 画面に出ている折り返しのとおりに、文章を行へ分ける
function linesOf(el) {
  const node = el?.firstChild
  if (!node) return []
  const lines = [], r = document.createRange()
  let top = null, cur = ''
  for (let i = 0; i < node.length; i++) {
    const ch = node.data[i]
    if (ch === '\n') { lines.push(cur); cur = ''; top = null; continue }
    r.setStart(node, i)
    r.setEnd(node, i + 1)
    const b = r.getBoundingClientRect()
    if (top !== null && b.height && b.top > top + b.height / 2) { lines.push(cur); cur = '' }
    if (b.height) top = b.top
    cur += ch
  }
  lines.push(cur)
  return lines
}
