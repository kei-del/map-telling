// 線の計算。点列は [x, y, x, y, …] で持つ。
export const round = n => Math.round(n * 10) / 10
export const clamp = (n, a, b) => Math.min(b, Math.max(a, n))

export function pathOf(p) {
  const s = new Path2D()
  s.moveTo(p[0], p[1])
  if (p.length === 2) { s.lineTo(p[0] + 0.01, p[1]); return s }
  for (let i = 2; i < p.length - 2; i += 2) s.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2)
  s.lineTo(p[p.length - 2], p[p.length - 1])
  return s
}

export function segDist(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const t = dx || dy ? clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0, 1) : 0
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}

// (x0,y0)-(x1,y1) となぞった跡が、点列 p に tol 以内まで近づいたか
export function touches(p, x0, y0, x1, y1, tol, step) {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step)), last = p.length / 2 - 1
  for (let k = 0; k <= n; k++) {
    const x = x0 + (x1 - x0) * k / n, y = y0 + (y1 - y0) * k / n
    for (let i = 0; i < Math.max(1, last); i++) {
      const j = Math.min(i + 1, last)
      if (segDist(x, y, p[i * 2], p[i * 2 + 1], p[j * 2], p[j * 2 + 1]) <= tol) return true
    }
  }
  return false
}

// 見た目がほとんど変わらない点を間引く（Ramer–Douglas–Peucker）
export function simplify(p, tol) {
  const n = p.length / 2
  if (n < 3) return p
  const keep = new Uint8Array(n)
  keep[0] = keep[n - 1] = 1
  const stack = [[0, n - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    let max = tol, at = -1
    for (let i = a + 1; i < b; i++) {
      const d = segDist(p[i * 2], p[i * 2 + 1], p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1])
      if (d > max) { max = d; at = i }
    }
    if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]) }
  }
  const out = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1])
  return out
}
