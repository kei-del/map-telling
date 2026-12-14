import {getAsset, putAsset} from './storage.js'

const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('')
export const sha256 = async buf => hex(await crypto.subtle.digest('SHA-256', buf))
const OK_TYPES = ['image/webp', 'image/jpeg', 'image/png']

export class Assets {
  constructor() { this.mem = new Map(); this.urls = new Map(); this.waiting = new Map(); this.onWant = () => {} }
  async blob(h) {
    if (this.mem.has(h)) return this.mem.get(h)
    const b = await getAsset(h).catch(() => null)
    if (b) this.mem.set(h, b)
    return b ?? null
  }
  // 画像の URL。手元になければ、参加者から届いた時点で解決する
  url(h) {
    if (!this.urls.has(h)) this.urls.set(h, (async () => {
      const b = await this.blob(h) ?? await new Promise(ok => { this.waiting.set(h, ok); this.onWant(h) })
      return URL.createObjectURL(b)
    })())
    return this.urls.get(h)
  }
  wanted() { return [...this.waiting.keys()] }
  async add(blob) {
    const h = await sha256(await blob.arrayBuffer())
    await this.#keep(h, blob)
    return h
  }
  async receive(h, type, bytes) {
    if (!OK_TYPES.includes(type) || bytes.byteLength > 30e6 || await sha256(bytes) !== h) return false
    await this.#keep(h, new Blob([bytes], {type}))
    return true
  }
  async #keep(h, blob) {
    this.mem.set(h, blob)
    await putAsset(h, blob).catch(e => console.warn('画像を保存できませんでした', e))
    this.waiting.get(h)?.(blob)
    this.waiting.delete(h)
  }
  // 読み込んだ画像を、共有しやすい大きさに縮めて登録する
  async addFile(file, max = 900) {
    const bmp = await createImageBitmap(file)
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(bmp.width * k))
    c.height = Math.max(1, Math.round(bmp.height * k))
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
    return this.addCanvas(c, /jpe?g/.test(file.type))
  }
  // opaque: 透明な所がない絵か
  async addCanvas(c, opaque) {
    const to = t => new Promise(ok => c.toBlob(ok, t, 0.86))
    let b = await to('image/webp')
    // WebP にできないブラウザでは、透明な所が黒くならないよう PNG にする
    if (b?.type !== 'image/webp') b = await to(opaque ? 'image/jpeg' : 'image/png')
    return this.add(b)
  }
}
