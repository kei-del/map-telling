export function randInt(max) { // 1〜max を偏りなく
  const lim = Math.floor(2 ** 32 / max) * max
  const buf = new Uint32Array(1)
  do crypto.getRandomValues(buf); while (buf[0] >= lim)
  return (buf[0] % max) + 1
}
