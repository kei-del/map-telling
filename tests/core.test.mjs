import test from 'node:test'
import assert from 'node:assert/strict'
import {Doc, migrate} from '../js/doc.js'
import {parseCSV, toCSV, readCardRows, decodeText} from '../js/csv.js'
import {randInt} from '../js/dice.js'
import {readZip, readCcfolia, splitMemo} from '../js/ccfolia.js'
import {mergeText, moveCaret} from '../js/merge.js'
import {makeTrump, makeSingles, shuffleChanges, cardsOf, defsOf, cardKey, mergeRows} from '../js/decks.js'

const who = name => ({name, c: '#000000'})
const trump = () => { const d = new Doc('a'); const {deck, changes} = makeTrump(1); d.set(changes); return {d, deck} }

test('届く順番が違っても同じ状態になる', () => {
  const a = new Doc('a'), b = new Doc('b'), c = new Doc('c')
  const ops = [...a.set([['who/1', who('あ')]]), ...b.set([['who/1', who('い')]]), ...b.set([['who/2', who('う')]]), ...a.set([['who/2', null]])]
  for (const d of [a, b, c]) d.apply([...ops].sort(() => Math.random() - 0.5))
  assert.deepEqual(a.values(), b.values()); assert.deepEqual(a.values(), c.values())
  assert.equal(a.sum, b.sum); assert.equal(a.sum, c.sum)
})
test('途中参加は足りない分だけ受け取る', () => {
  const a = new Doc('a'), b = new Doc('b')
  b.apply(a.set([['who/1', who('あ')]])); a.set([['who/2', who('い')]])
  const miss = a.missing(b.digest())
  assert.equal(miss.length, 1); b.apply(miss); assert.equal(a.sum, b.sum)
})
test('壊れたデータは受け付けない', () => {
  const d = new Doc('a')
  assert.equal(d.apply([['ink/1', {p: ['x', 1], c: '#000', w: 1, t: 1}, 1, 'z'], ['zzz/1', {}, 1, 'z'], null, ['who/1', who('a'), Infinity, 'z']]).length, 0)
})
test('replaceAll は読み込んだ内容だけにする', () => {
  const d = new Doc('a'); d.set([['who/1', who('a')], ['who/2', who('b')]])
  d.replaceAll({'who/3': who('c')}); assert.deepEqual(Object.keys(d.values()), ['who/3'])
})
test('CSV の往復（改行・引用符・カンマ）', () => {
  const rows = [['ID', '本文'], ['HA', '一行目\n"二"行目, 終わり']]
  assert.deepEqual(parseCSV(toCSV(rows)), rows)
})
test('Shift_JIS の CSV を読める', () => {
  assert.equal(decodeText(new Uint8Array([0x96, 0xbc, 0x91, 0x4f]).buffer), '名前')
})
test('サイコロ', () => {
  for (let i = 0; i < 500; i++) { const v = randInt(6); assert.ok(v >= 1 && v <= 6) }
})
test('トランプは52枚で重複なし', () => {
  const {d, deck} = trump()
  assert.equal(cardsOf(d, deck, 'deck').length, 52)
  assert.equal(new Set(cardsOf(d, deck).map(([, c]) => c.o)).size, 52)
})
test('グループごとに切って重ねる', () => {
  const {d, deck} = trump()
  d.set(shuffleChanges(d, deck, 'all', ['ハート', 'ダイヤ', 'クラブ', 'スペード']))
  assert.equal(cardsOf(d, deck, 'deck').map(([, c]) => c.cid[0]).join(''), 'H'.repeat(13) + 'D'.repeat(13) + 'C'.repeat(13) + 'S'.repeat(13))
})
test('山だけ切るとき、手持ちのカードと除外は動かない', () => {
  const {d, deck} = trump()
  const [[h, hv], [o, ov]] = cardsOf(d, deck)
  d.set([[h, {...hv, loc: 'table', own: 'u'}], [o, {...ov, loc: 'out'}]])
  d.set(shuffleChanges(d, deck, 'deck')); assert.equal(d.get(h).loc, 'table')
  d.set(shuffleChanges(d, deck, 'all')); assert.equal(d.get(h).loc, 'deck'); assert.equal(d.get(o).loc, 'out')
})
test('カードの書き方の揺れ', () => {
  for (const s of ['♥A', '♥️A', 'ハートのA', 'ハートA', 'ＨＡ', 'A♥', 'H1', 'ace of hearts', 'HA.png']) assert.equal(cardKey(s), 'HA', s)
  for (const s of ['♠10', 'スペード10', 'S10']) assert.equal(cardKey(s), 'S10', s)
  assert.equal(cardKey('スペードのK'), 'SK'); assert.equal(cardKey('クローバー3'), 'C3')
  assert.notEqual(cardKey('1-1'), cardKey('11'))
})
test('CSV でトランプの文章を差し替える', () => {
  const {d, deck} = trump()
  const r = mergeRows(d, deck, readCardRows(parseCSV('カード,本文\nハートのA,春の問い\n♠K,終わり\n')))
  assert.deepEqual([r.updated, r.added], [2, 0]); d.set(r.changes)
  assert.equal(d.get(`cdef/${deck}.HA`).text, '春の問い'); assert.equal(d.get(`cdef/${deck}.HA`).name, '♥A'); assert.equal(d.get(`cdef/${deck}.HA`).g, 'ハート')
})
test('CSV から新しい山札（枚数つき、同名あり）', () => {
  const d = new Doc('a'); const deck = 'x'; d.set([['deck/x', {name: 'x', t: 1}]])
  const r = mergeRows(d, deck, readCardRows(parseCSV('名前,本文,枚数\n嵐,荒れる,3\n凪,静か,1\n')))
  d.set(r.changes); assert.equal(r.added, 4)
  assert.deepEqual(defsOf(d, deck).map(x => x.name), ['嵐', '嵐', '嵐', '凪']); assert.equal(cardsOf(d, deck, 'deck').length, 4)
})
test('同時に書いたメモは、両方の書き込みを残す', () => {
  assert.equal(mergeText('北の森\n南の海', '北の深い森\n南の海', '北の森\n南の青い海'), '北の深い森\n南の青い海')
  assert.equal(mergeText('北の森\n南の海', '北の森\n南の青い海', '北の深い森\n南の海'), '北の深い森\n南の青い海')
  assert.equal(mergeText('あ', 'あい', 'あ'), 'あい'); assert.equal(mergeText('あ', 'あ', 'う'), 'う')
  assert.equal(mergeText('', '甲', ''), '甲')
  const both = mergeText('x', 'x甲', 'x乙'); assert.ok(both.includes('甲') && both.includes('乙'))
  assert.equal(moveCaret('abc', 'XXabc', 2), 4); assert.equal(moveCaret('abc', 'abcXX', 2), 2)
})
test('以前の部屋を開くと、テキストはメモになり、山札は紙に置かれる', () => {
  const d = new Doc('a')
  d.set([['text/1', {x: 1, y: 2, w: 100, s: '森', c: '#000000', size: 20, z: 1}], ['deck/q', {name: 'x', t: 1}]])
  migrate(d)
  assert.equal(d.get('text/1'), null); assert.equal(d.get('memo/1').s, '森'); assert.ok(Number.isFinite(d.get('deck/q').x))
  const sum = d.sum; migrate(d); assert.equal(d.sum, sum)
})
test('以前の部屋の手持ちのカードは、持ち主だけに見えるカードとして紙に出る', () => {
  const d = new Doc('a'), {changes} = makeTrump(1)
  d.set(changes)
  const [id, v] = [...d.all('card')][0]
  d.set([[id, {...v, loc: 'hand', own: 'u'}]])
  migrate(d)
  const c = d.get(id); assert.deepEqual([c.loc, c.own, c.up], ['table', 'u', false]); assert.ok(c.y > 200)
})
test('ココフォリアの zip からカードデッキを読む', async () => {
  const {deflateRawSync} = await import('node:zlib')
  const data = {entities: {decks: {a: {coverImageUrl: 'b.png', items: {x: {imageUrl: 'c.png', memo: '嵐\n橋が落ちる'}, y: {imageUrl: 'https://example.com/z.png', memo: ''}}}}}}
  const parts = [], dir = []
  let at = 0
  for (const [name, raw, method] of [['__data.json', Buffer.from(JSON.stringify(data)), 8], ['b.png', Buffer.from('B'), 0], ['c.png', Buffer.from('CC'), 8]]) {
    const body = method ? deflateRawSync(raw) : raw, l = Buffer.alloc(30), c = Buffer.alloc(46)
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(name.length, 26)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(method, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42)
    parts.push(l, Buffer.from(name), body); dir.push(c, Buffer.from(name)); at += 30 + name.length + body.length
  }
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(3, 10); e.writeUInt32LE(at, 16)
  const zip = readZip(new Uint8Array(Buffer.concat([...parts, ...dir, e])).buffer)
  assert.equal(Buffer.from(await zip.get('c.png')()).toString(), 'CC')
  const [deck] = (await readCcfolia(zip)).decks
  assert.deepEqual([deck].map(({back, cards}) => ({back, cards})), [{back: 'b.png', cards: [{name: '嵐', text: '橋が落ちる', img: 'c.png'}, {name: 'カード2', text: '', img: ''}]}])
  assert.equal(splitMemo('あ'.repeat(50), 3).name, 'カード3')
  assert.throws(() => readZip(new ArrayBuffer(40)))
})

test('ココフォリアの部屋を、背景・トークン・カードに分ける', async () => {
  const at = {x: 1, y: 2, width: 3, height: 4}, box = {x: 1, y: 2, w: 3, h: 4}
  const data = {entities: {room: {backgroundUrl: 'b', foregroundUrl: 'f', fieldWidth: 10, fieldHeight: 6}, decks: {}, items: {
    1: {...at, z: 5, imageUrl: 'top', locked: true}, 2: {...at, z: 1, imageUrl: 'low', locked: true, angle: 90},
    3: {...at, z: 2, imageUrl: 'p'}, 4: {...at, z: 2, imageUrl: 'c', coverImageUrl: 'cb', closed: true, memo: '名前\n本文'},
    5: {...at, imageUrl: 'p', visible: false}, 6: {...at, imageUrl: 'https://example.com/x.png'}}}}
  const files = new Map(['b', 'f', 'top', 'low', 'p', 'c', 'cb'].map(k => [k, null]))
  files.set('__data.json', async () => new TextEncoder().encode(JSON.stringify(data)))
  const r = await readCcfolia(files)
  assert.equal(r.back, 'b')
  assert.deepEqual(r.layers, [{img: 'f', x: -5, y: -3, w: 10, h: 6, angle: 0}, {...box, img: 'low', angle: 90}, {...box, img: 'top', angle: 0}])
  assert.deepEqual(r.tokens, [{...box, img: 'p'}])
  assert.deepEqual(r.cards, [{...box, name: '名前', text: '本文', img: 'c', back: 'cb'}])
})

test('1枚もののカードは、公開した状態で紙に置かれる', () => {
  const d = new Doc('a')
  d.set(makeSingles(5, [{name: '共謀者', text: '', img: 'a'.repeat(64), back: 'b'.repeat(64), w: 200, ratio: 1.7, x: 10, y: 20}]))
  const [[id, c]] = d.all('card')
  assert.deepEqual([c.loc, c.up, c.own, c.x, c.y], ['table', true, '', 10, 20])
  assert.equal(d.get(`cdef/${id.slice(5)}`).back, 'b'.repeat(64))
})

test('悪意のある値は受け取らない', () => {
  const d = new Doc('a')
  const token = {x: 0, y: 0, label: '', c: '#112233', z: 1}
  const bad = {
    'who/x': {name: 'x', c: 'url(https://example.invalid/x)'}, // 色に見せかけた URL
    'token/a': {...token, c: 'red;background:url(x)'}, 'token/b': {...token, img: 'https://example.invalid/x.png'},
    'token/c': {...token, x: 1e300}, 'token/d': {...token, size: -5},
    'board/main': {grid: -80}, 'board/b': {grid: 1e-9}, 'board/c': {grid: 0, last: -1}, // ます目の計算が終わらなくなる値
    'die/a': {x: 0, y: 0, sides: 1e9, val: 1, c: '#112233', z: 1},
    'log/a': {t: 1, at: 1, by: 'x', kind: 'dice'}, 'log/b': {t: 1, at: 1, by: 'x', kind: 'dice', rolls: [1]},
    'constructor/x': {}, '__proto__/x': {}, 'toString/x': {}, // 種類の名前に見せかけたもの
  }
  assert.deepEqual(d.apply(Object.entries(bad).map(([id, v]) => [id, v, 1, 'z'])), [])
  assert.equal(d.apply([['token/z', token, Number.MAX_SAFE_INTEGER, 'z']]).length, 0)
  assert.equal(d.apply([['token/ok', token, 1, 'z'], ['board/main', {grid: 80, last: 80}, 1, 'z']]).length, 2)
})

test('画面の一部で失敗しても、ほかの部分には変更が伝わる', () => {
  const d = new Doc('a'), err = console.error
  let got = 0
  console.error = () => {}
  d.onChange(() => { throw new Error('x') })
  d.onChange(() => { got++ })
  d.set([['board/main', {grid: 80}]])
  console.error = err
  assert.equal(got, 1)
})
