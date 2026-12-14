// 背景。単色か、紙に貼り付けた1枚の画像
export const BACKS = ['#ffffff', '#f6efdd', '#e3d3ae', '#e4ede0', '#dde9f0', '#c9cfcd', '#b98f5c', '#2f5a45', '#22364f', '#1b1b1d']

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), {width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h))})

// 画像のふちの平均の色。画像の外側をこの色で塗ると、境目が目立たない
export function edgeColor(img) {
  const n = 24, c = canvasOf(n, n).getContext('2d', {willReadFrequently: true}), sum = [0, 0, 0]
  c.fillStyle = '#fff'
  c.fillRect(0, 0, n, n)
  c.drawImage(img, 0, 0, n, n)
  const d = c.getImageData(0, 0, n, n).data
  let k = 0
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (x && y && x < n - 1 && y < n - 1) continue
    k++
    for (let i = 0; i < 3; i++) sum[i] += d[(y * n + x) * 4 + i]
  }
  return '#' + sum.map(v => Math.round(v / k).toString(16).padStart(2, '0')).join('')
}

// ココフォリアの部屋の背景・前景・固定パネルを1枚に重ねる。
// box: 描く範囲 [左, 上, 右, 下]（マス）、pad: そのうち外側の余白、layers: 奥から順に [{img, x, y, w, h, angle}]、load: ファイル名 → 画像（読めなければ null）
export async function compose(box, pad, back, layers, load) {
  const [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0
  const k = Math.min(20, 4000 / w, 4000 / h, Math.sqrt(12e6 / (w * h))) // ブラウザが作れる大きさに収める
  const out = canvasOf(w * k, h * k), c = out.getContext('2d')
  c.imageSmoothingQuality = 'high'
  c.fillStyle = '#ffffff'
  c.fillRect(0, 0, out.width, out.height)
  const far = back && await load(back)
  if (far) { // いちばん奥の背景は、ココフォリアと同じく全体を覆ってぼかす
    const blur = out.width / 240, s = Math.max((out.width + blur * 6) / far.width, (out.height + blur * 6) / far.height)
    c.filter = `blur(${blur}px)`
    c.drawImage(far, (out.width - far.width * s) / 2, (out.height - far.height * s) / 2, far.width * s, far.height * s)
    c.filter = 'none'
  }
  // 画像の端が四角く見えないよう、余白を外側の色へなじませる
  const color = edgeColor(out), W = out.width, H = out.height, f = pad * k
  for (const [x, y, tx, ty] of [[0, 0, f, 0], [W, 0, W - f, 0], [0, 0, 0, f], [0, H, 0, H - f]]) {
    const g = c.createLinearGradient(x, y, tx, ty)
    g.addColorStop(0, color)
    g.addColorStop(1, color + '00')
    c.fillStyle = g
    c.fillRect(0, 0, W, H)
  }
  for (const p of layers) {
    const img = await load(p.img)
    if (!img) continue
    c.save()
    c.translate((p.x + p.w / 2 - x0) * k, (p.y + p.h / 2 - y0) * k)
    c.rotate((p.angle ?? 0) * Math.PI / 180)
    c.drawImage(img, -p.w * k / 2, -p.h * k / 2, p.w * k, p.h * k)
    c.restore()
    img.close?.()
  }
  return {canvas: out, color}
}
