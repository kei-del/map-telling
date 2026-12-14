import test from 'node:test'
import assert from 'node:assert/strict'
import {Doc} from '../js/doc.js'
import {Net} from '../js/net.js'

// 通信の代わり。links にある組だけが直接つながる
function mesh() {
  const rooms = new Map()
  const link = (a, b) => { rooms.get(a).join(b); rooms.get(b).join(a) }
  const make = id => () => {
    const acts = new Map(), peers = new Set()
    let onJoin, onLeave
    const r = {
      acts, peers, lossy: false,
      makeAction: name => ({
        onMessage: fn => acts.set(name, fn),
        send: async (data, {target, metadata} = {}) => {
          const to = target ? [target].flat() : [...peers]
          const copy = data instanceof ArrayBuffer ? new Uint8Array(data) : JSON.parse(JSON.stringify(data))
          if (!r.lossy || name !== 'ops') for (const t of to) if (peers.has(t)) queueMicrotask(() => rooms.get(t).acts.get(name)(copy, {peerId: id, metadata}))
        },
      }),
      onPeerJoin: f => { onJoin = f }, onPeerLeave: f => { onLeave = f }, onError() {}, async leave() {},
      join: p => { peers.add(p); onJoin({peerId: p}) }, part: p => { peers.delete(p); onLeave({peerId: p}) },
    }
    rooms.set(id, r)
    return r
  }
  return {rooms, link, make}
}
const settle = () => new Promise(r => setTimeout(r, 20))
function people(names) {
  const m = mesh(), out = {m}
  for (const n of names) {
    const doc = new Doc(n)
    const assets = {wanted: () => [], blob: async () => null}
    out[n] = {doc, net: new Net('r', doc, assets, `u-${n}`, m.make(n))}
  }
  out.close = () => names.forEach(n => out[n].net.leave())
  return out
}
const who = name => ({name, c: '#000000'})

test('入室すると、それまでの中身が届く', async () => {
  const p = people(['a', 'b'])
  p.a.doc.set([['who/1', who('あ')]]); p.b.doc.set([['who/2', who('い')]])
  p.m.link('a', 'b'); await settle()
  assert.equal(p.a.doc.map.size, 2); assert.equal(p.a.doc.sum, p.b.doc.sum)
  assert.equal(p.a.net.online().size, 2); p.close()
})
test('直接つながらない2人の間を、もう1人が中継する', async () => {
  const p = people(['a', 'b', 'c'])
  p.m.link('a', 'c'); p.m.link('b', 'c'); await settle()
  p.a.doc.set([['who/1', who('あ')]]); await settle()
  assert.equal(p.b.doc.get('who/1')?.name, 'あ'); p.close()
})
test('届かなかった変更は、あとで埋め合わせる', async () => {
  const p = people(['a', 'b'])
  p.m.link('a', 'b'); await settle()
  p.m.rooms.get('a').lossy = true; p.a.doc.set([['who/1', who('あ')]]); await settle()
  assert.equal(p.b.doc.get('who/1'), null)
  p.m.rooms.get('a').lossy = false
  for (let i = 0; i < 2; i++) { p.a.net.hi(); p.b.net.hi(); await settle() }
  assert.equal(p.b.doc.get('who/1')?.name, 'あ'); p.close()
})
