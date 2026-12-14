import {joinRoom, getRelaySockets} from '../vendor/trystero.js'

// 他のアプリと部屋が混ざらないための名前。変えると、古い版の人とはつながらなくなる。
const APP_ID = 'chizutaku-map-table/v1-k7q2'

export class Net {
  constructor(roomId, doc, assets, uid, join = joinRoom) {
    Object.assign(this, {doc, assets, uid})
    this.peers = new Map() // peerId → {uid, links, bad}
    this.handlers = {peers: () => {}, live: () => {}, cursor: () => {}, leave: () => {}, error: () => {}}
    this.room = join({appId: APP_ID, identity: 'none', relayConfig: {redundancy: 6, warnOnRelayFailure: false}}, roomId)
    const act = (name, fn) => {
      const a = this.room.makeAction(name)
      a.onMessage((data, ctx) => { try { fn(data, ctx) } catch (e) { console.warn('受信データを処理できませんでした', name, e) } })
      return (data, opt) => a.send(data, opt).catch(e => { if (e.kind !== 'disconnected') console.warn(name, e) })
    }
    this.send = {
      hi: act('hi', (d, {peerId}) => this.#onHi(d, peerId)),
      digest: act('digest', (d, {peerId}) => {
        const ops = doc.missing(d)
        if (ops.length) this.send.ops(ops, {target: peerId})
      }),
      ops: act('ops', (ops, {peerId}) => this.#relay(doc.apply(ops), peerId)),
      live: act('live', (d, {peerId}) => this.handlers.live(d, peerId)),
      cursor: act('cursor', (d, {peerId}) => this.handlers.cursor(d, peerId, this.peers.get(peerId)?.uid)),
      want: act('want', async (h, {peerId}) => {
        const b = typeof h === 'string' ? await assets.blob(h) : null
        if (b) this.send.blob(await b.arrayBuffer(), {target: peerId, metadata: {h, type: b.type}})
        else this.send.nope(h, {target: peerId})
      }),
      nope: act('nope', (h, {peerId}) => this.#nextSource(h, peerId)),
      blob: act('blob', async (bytes, {metadata}) => {
        await assets.receive(metadata.h, metadata.type, bytes)
        this.#finish(metadata.h)
      }),
    }
    this.room.onPeerJoin(({peerId}) => {
      this.peers.set(peerId, {uid: null, links: null, bad: 0})
      this.hi()
      this.handlers.peers()
      for (const h of assets.wanted()) this.fetch(h)
    })
    this.room.onPeerLeave(({peerId}) => {
      this.peers.delete(peerId)
      this.handlers.leave(peerId)
      this.handlers.peers()
      this.hi()
    })
    this.room.onError(e => this.handlers.error(e))
    doc.onChange((ids, {ops, local}) => { if (local && this.peers.size) this.send.ops(ops) })
    this.fetching = new Map()
    this.queue = []
    assets.onWant = h => this.fetch(h)
    this.timer = setInterval(() => { this.hi(); for (const h of assets.wanted()) this.fetch(h) }, 10000)
  }
  hi() {
    if (!this.peers.size) return
    this.send.hi({uid: this.uid, links: [...this.peers.keys()], size: this.doc.map.size, sum: this.doc.sum})
  }
  #onHi(d, peerId) {
    const p = this.peers.get(peerId)
    if (!p || typeof d?.uid !== 'string') return
    const first = p.uid === null
    p.uid = d.uid
    p.links = new Set(Array.isArray(d.links) ? d.links : [])
    const same = d.sum === this.doc.sum && d.size === this.doc.map.size
    p.bad = same ? 0 : p.bad + 1
    // 初対面、または続けて食い違っているときに、足りない分を送ってもらう
    if (!same && (first || p.bad >= 2)) { p.bad = 0; this.send.digest(this.doc.digest(), {target: peerId}) }
    if (first) this.handlers.peers()
  }
  // 直接つながっていない人同士がいれば、間に立って変更を渡す
  #relay(ops, from) {
    const links = this.peers.get(from)?.links
    if (!ops.length || !links) return
    const target = [...this.peers.keys()].filter(q => q !== from && !links.has(q))
    if (target.length) this.send.ops(ops, {target})
  }
  fetch(h) {
    if (this.fetching.has(h) || this.queue.includes(h) || !this.peers.size) return
    this.queue.push(h)
    this.#pump()
  }
  #pump() {
    while (this.fetching.size < 4 && this.queue.length) {
      const h = this.queue.shift()
      this.fetching.set(h, {left: [...this.peers.keys()].sort(() => Math.random() - 0.5)})
      this.#nextSource(h)
    }
  }
  #nextSource(h, from) {
    const f = this.fetching.get(h)
    if (!f || (from && f.now !== from)) return
    clearTimeout(f.timer)
    f.now = f.left.pop()
    if (!f.now) return this.#finish(h)
    f.timer = setTimeout(() => this.#nextSource(h), 30000)
    this.send.want(h, {target: f.now})
  }
  #finish(h) {
    clearTimeout(this.fetching.get(h)?.timer)
    this.fetching.delete(h)
    this.#pump()
  }
  online() { return new Set([this.uid, ...[...this.peers.values()].map(p => p.uid).filter(Boolean)]) }
  relayOpen() { return Object.values(getRelaySockets()).some(s => s?.readyState === 1) }
  leave() { clearInterval(this.timer); return this.room.leave() }
}
