import {Doc, newId, typeOf, migrate} from './doc.js'
import {Net} from './net.js'
import {Assets} from './assets.js'
import {Board, COLORS} from './board.js'
import {Cards} from './cards.js'
import {makeTrump} from './decks.js'
import {loadRoom, saveRoom, listRooms, deleteRoom} from './storage.js'
import {h, icon, toast, dialog, confirmBox, pickFiles, download, stamp} from './ui.js'

const app = document.getElementById('app')
const me = JSON.parse(localStorage.getItem('chizutaku.me') ?? 'null') ?? {uid: newId(), name: '', c: COLORS[1 + Math.floor(Math.random() * 9)]}
const saveMe = () => localStorage.setItem('chizutaku.me', JSON.stringify(me))
saveMe()
const NAME = 'マップテリングツール'

const hashRoom = () => /^#([A-Za-z0-9]{16,40})$/.exec(location.hash)?.[1] ?? null
window.addEventListener('hashchange', () => location.reload())
window.addEventListener('pageshow', e => { if (e.persisted) location.reload() })

// ---- 入口 ----
function nameFields() {
  const name = h('input', {value: me.name, maxLength: 20, placeholder: '例：アオイ', required: true, autocomplete: 'nickname'})
  let c = me.c
  const colors = h('div', {class: 'colors'})
  const draw = () => colors.replaceChildren(...COLORS.map(x => h('button', {type: 'button', class: 'color', style: {background: x}, 'aria-label': `色 ${x}`, 'aria-pressed': String(x === c), onclick: () => { c = x; draw() }})))
  draw()
  return {
    els: [h('label', {class: 'field'}, '名前', name), h('div', {class: 'field'}, 'あなたの色', colors)],
    save() {
      if (!name.value.trim()) { name.focus(); toast('名前を入れてください。'); return false }
      Object.assign(me, {name: name.value.trim(), c})
      saveMe()
      return true
    },
  }
}

async function startPage() {
  const f = nameFields()
  const list = h('div')
  const drawList = async () => {
    const rooms = await listRooms().catch(() => [])
    list.replaceChildren(rooms.length ? h('section', {class: 'box'}, h('h2', {}, 'このブラウザに残っている部屋'),
      h('ul', {class: 'rooms'}, rooms.map(r => h('li', {},
        h('a', {href: `#${r.id}`}, new Date(r.savedAt).toLocaleString('ja-JP', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'})),
        h('span', {}, r.ops.filter(o => typeOf(o[0]) === 'who' && o[1]).map(o => o[1].name).join('、')),
        h('button', {class: 'small', onclick: async () => {
          if (!await confirmBox('部屋を消す', 'この部屋の地図とカードを、このブラウザから消します。ほかの人も持っていなければ元に戻せません。', '消す', true)) return
          await deleteRoom(r.id)
          drawList()
        }}, '消す'))))) : '')
  }
  app.replaceChildren(h('main', {class: 'entry'},
    h('h1', {}, NAME),
    h('p', {class: 'lead'}, 'みんなで1枚の地図を描きながら遊ぶためのツールです。登録はいりません。'),
    h('form', {class: 'box', onsubmit: e => { e.preventDefault(); if (f.save()) create() }},
      ...f.els, h('div', {class: 'actions start'},
        h('button', {class: 'primary'}, '新しい部屋を作る'),
        h('button', {type: 'button', onclick: async () => {
          if (!f.save()) return
          const [file] = await pickFiles('.json,application/json')
          if (file) create(file)
        }}, '保存したファイルから再開する'))),
    list))
  drawList()
}
async function create(file) {
  const assets = new Assets()
  let values = null
  if (file) {
    try { values = await readSave(file, assets) } catch { return toast('このファイルは読めませんでした。このツールで保存した .json を選んでください。') }
  }
  const id = newId(24)
  history.pushState(null, '', `#${id}`)
  enter(id, {assets, values, fresh: !values})
}
function joinPage(id) {
  const f = nameFields()
  app.replaceChildren(h('main', {class: 'entry'}, h('h1', {}, NAME), h('p', {class: 'lead'}, '部屋に招待されています。名前を決めて入ってください。'),
    h('form', {class: 'box', onsubmit: e => { e.preventDefault(); if (f.save()) enter(id) }}, ...f.els,
      h('div', {class: 'actions start'}, h('button', {class: 'primary'}, '部屋に入る')))))
}

// ---- 保存ファイル ----
const b64 = blob => new Promise((ok, ng) => {
  const r = new FileReader()
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1))
  r.onerror = ng
  r.readAsDataURL(blob)
})
async function writeSave(doc, assets) {
  const values = doc.values(), out = {}
  let lost = 0
  for (const v of Object.values(values)) for (const x of [v.img, v.back]) {
    if (!x || out[x]) continue
    const b = await assets.blob(x)
    b ? out[x] = {type: b.type, data: await b64(b)} : lost++
  }
  if (lost) toast(`まだ受け取れていない画像が${lost}枚あり、ファイルに入っていません。`, 8000)
  return new Blob([JSON.stringify({app: 'chizutaku', v: 1, values, assets: out})], {type: 'application/json'})
}
async function readSave(file, assets) {
  const d = JSON.parse(await file.text())
  if (d.app !== 'chizutaku' || typeof d.values !== 'object') throw new Error('形式が違う')
  for (const [x, a] of Object.entries(d.assets ?? {})) await assets.receive(x, a.type, Uint8Array.from(atob(a.data), ch => ch.charCodeAt(0)))
  return d.values
}

// ---- 部屋 ----
async function enter(roomId, {assets = new Assets(), values = null, fresh = false} = {}) {
  const doc = new Doc()
  const saved = await loadRoom(roomId).catch(() => { toast('このブラウザでは自動保存が使えません。終わる前にファイルへ保存してください。', 9000); return null })
  if (saved) doc.apply(saved.ops)
  if (values) doc.replaceAll(values)
  if (fresh) doc.set(makeTrump(1).changes)
  migrate(doc)
  const setWho = () => {
    const w = doc.get(`who/${me.uid}`)
    if (w?.name !== me.name || w?.c !== me.c) doc.set([[`who/${me.uid}`, {name: me.name, c: me.c}]])
  }
  setWho()

  const say = e => doc.set([[`log/${newId()}`, {t: doc.clock + 1, at: Date.now(), by: me.uid, ...e}]])
  const nameOf = uid => doc.get(`who/${uid}`)?.name ?? '誰か'
  const cards = new Cards({doc, uid: me.uid, assets, say})
  let net = null
  const quiet = {live: d => net?.peers.size && net.send.live(d), cursor: d => net?.peers.size && net.send.cursor(d)}
  const board = new Board({doc, uid: me.uid, cards, say, send: quiet})
  cards.board = board

  // 上の帯
  const status = h('span', {class: 'status'}), players = h('div', {class: 'players'})
  const invite = async () => {
    const url = location.href
    try { await navigator.clipboard.writeText(url); toast('招待URLをコピーしました。遊ぶ人に送ってください。') }
    catch { dialog('招待URL', [h('p', {}, 'このURLを遊ぶ人に送ってください。'), h('input', {value: url, readOnly: true, onfocus: e => e.target.select()})]) }
  }
  const drawPlayers = () => {
    const on = net?.online() ?? new Set([me.uid])
    const all = [...doc.all('who')].map(([id, v]) => [id.slice(4), v]).filter(([u]) => on.has(u) || cards.handCount(u))
      .sort((a, b) => (b[0] === me.uid) - (a[0] === me.uid) || (a[0] < b[0] ? -1 : 1))
    players.replaceChildren(...all.map(([u, v]) => {
      const n = cards.handCount(u), here = on.has(u)
      return h('button', {class: `player${here ? '' : ' away'}`, title: here ? v.name : `${v.name}（退室中）`, onclick: () => u === me.uid ? profileBox() : here ? toast(`${v.name}だけが見ているカードは${n}枚です。`) : awayBox(u, v.name)},
        h('i', {style: {background: v.c}}), v.name, n ? h('small', {title: 'この人だけが見ているカード'}, `カード${n}`) : null)
    }))
    const others = on.size - 1
    status.className = `status ${others ? 'ok' : ''}`
    status.textContent = others ? `${on.size}人が参加中` : !net ? '準備中' : net.relayOpen() ? 'ほかの参加者を待っています' : '接続しています…'
  }
  const profileBox = () => {
    const f = nameFields()
    const d = dialog('あなたの名前と色', [...f.els, h('div', {class: 'actions'}, h('button', {class: 'primary', onclick: () => { if (f.save()) { setWho(); d.close() } }}, '保存する'))])
  }
  const awayBox = async (u, name) => {
    if (await confirmBox(`${name}は退室中です`, `${name}だけが見ているカード${cards.handCount(u)}枚を片づけますか？ 同じブラウザで戻れば続きから使えるので、戻る予定なら残しておけます。`, '片づける')) cards.discardHand(u, name)
  }

  // できごとを文にする。画面の上の知らせで使う
  const eventText = e => {
    if (e.kind === 'dice') {
      const vals = e.rolls.map(r => r[1])
      return vals.length === 1 ? `d${e.rolls[0][0]} → ${vals[0]}` : `ダイス${vals.length}個 → ${vals.join(', ')}（合計 ${vals.reduce((a, b) => a + b, 0)}）`
    }
    if (e.kind === 'card') {
      const d = doc.get(`cdef/${String(e.card).slice(5)}`)
      return `${e.s}「${d?.name ?? 'カード'}」`
    }
    return e.s ?? ''
  }

  // メニュー
  const menuBox = () => {
    const busy = fn => async () => { try { await fn() } catch (e) { console.error(e); toast('うまくいきませんでした。もう一度試してください。') } }
    const d = dialog('メニュー', [
      h('section', {class: 'box'}, h('h3', {}, '保存'),
        h('p', {class: 'hint'}, '部屋の中身は、参加者それぞれのブラウザに自動で残ります。大事な地図はファイルにも保存してください。'),
        h('div', {class: 'actions start'},
          h('button', {class: 'primary', onclick: busy(async () => { download(await writeSave(doc, assets), `マップテリング-${stamp()}.json`) })}, 'ファイルに保存する'),
          h('button', {onclick: busy(async () => { d.close(); download(await board.toPNG(), `地図-${stamp()}.png`) })}, '画像にする'),
          h('button', {onclick: async () => {
            const [file] = await pickFiles('.json,application/json')
            if (!file) return
            let v
            try { v = await readSave(file, assets) } catch { return toast('このファイルは読めませんでした。このツールで保存した .json を選んでください。') }
            if (!await confirmBox('ファイルを読み込む', 'いまの地図とカードは、全員の画面でファイルの中身に置き換わります。', '置き換える', true)) return
            doc.replaceAll(v)
            migrate(doc)
            setWho()
            board.refresh()
            d.close()
          }}, 'ファイルを読み込む'),
          h('button', {class: 'danger', onclick: async () => {
            if (!await confirmBox('白紙にする', '全員の画面から、線・図形・メモ・トークン・ダイスをすべて消します。背景、山札、カードは残ります。自分の「取り消す」で戻せます。', '白紙にする', true)) return
            const ids = ['ink', 'shape', 'memo', 'token', 'die'].flatMap(t => [...doc.all(t).keys()])
            if (ids.length) { board.finishEdit(); board.commit(ids.map(id => [id, null])); say({kind: 'act', s: '紙を白紙にした'}) }
            d.close()
          }}, '白紙にする'))),
      h('div', {class: 'actions'}, h('button', {onclick: () => { location.hash = '' }}, '退出する'))])
  }

  app.classList.add('room')
  app.replaceChildren(
    h('header', {class: 'bar'}, h('strong', {}, NAME), status, players, h('span', {class: 'grow'}),
      h('button', {class: 'primary', onclick: invite}, icon('link'), h('span', {}, '招待URL')),
      h('button', {class: 'icon-btn', 'aria-label': 'メニュー', title: 'メニュー', onclick: menuBox}, icon('menu'))),
    h('div', {class: 'mid'}, board.el))
  board.mount()

  // 自動保存
  let timer = null
  const save = () => {
    clearTimeout(timer)
    timer = null
    return saveRoom(roomId, {savedAt: Date.now(), ops: doc.ops()}).catch(e => console.warn('保存できませんでした', e))
  }
  const later = () => { timer ??= setTimeout(save, 1500) }
  document.addEventListener('visibilitychange', () => { if (document.hidden && timer) save() })
  later()

  // 画面への反映はまとめて行う
  let raf = null
  doc.onChange((ids, {ops, local}) => {
    later()
    const logs = []
    let redraw = false
    for (const id of ids) {
      const t = typeOf(id)
      if (t === 'log' && doc.get(id)) logs.push(doc.get(id))
      else if (t === 'who' || t === 'card') redraw = true
    }
    if (logs.length === 1 && ops.length < 8) { // 途中参加でまとめて届いた分は知らせない
      const e = logs[0], text = `${nameOf(e.by)}　${eventText(e)}`
      if (e.kind === 'dice') toast(text, 5000, 'big')
      else if (!local) toast(text)
    }
    if (redraw) raf ??= requestAnimationFrame(() => { raf = null; drawPlayers() })
  })

  try { net = new Net(roomId, doc, assets, me.uid) }
  catch (e) {
    console.error(e)
    toast('通信を始められませんでした。ブラウザを新しくするか、別のブラウザで開いてください。', 12000)
    return drawPlayers()
  }
  // まだ表に出ていないカードの画像も、持っている人がいるうちに受け取っておく
  const gather = ids => {
    for (const id of ids) {
      const v = doc.get(id)
      for (const x of [v?.img, v?.back]) if (x) assets.url(x)
    }
  }
  gather([...doc.all('cdef').keys(), ...doc.all('deck').keys()])
  doc.onChange(gather)
  let warned = 0
  Object.assign(net.handlers, {
    peers: drawPlayers,
    live: (d, p) => board.live(d, p),
    cursor: (d, p, u) => board.cursor(d, p, u),
    leave: p => board.peerLeft(p),
    error: e => {
      console.warn('通信', e.code, e)
      if (e.code === 'peer-connect-failed' && Date.now() - warned > 60000) {
        warned = Date.now()
        toast('直接つながれない参加者がいます。回線を変える（Wi-Fiとスマホ回線を切り替えるなど）と、つながることがあります。', 12000)
      }
    },
  })
  setInterval(drawPlayers, 4000)
  drawPlayers()
  window.addEventListener('pagehide', () => { if (timer) save(); net.leave() })
  if (fresh) toast('部屋を作りました。「招待URL」を押して、遊ぶ人に送ってください。', 7000)
}

const room = hashRoom()
if (!room) startPage()
else if (me.name) enter(room)
else joinPage(room)
