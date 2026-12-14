import {h, icon, dialog, confirmBox, pickFiles, download, toast} from './ui.js'
import {makeTrump, makeDeck, makeSingles, defsOf, cardsOf, shuffleChanges, mergeRows, cardKey} from './decks.js'
import {parseCSV, toCSV, readCardRows, decodeText} from './csv.js'
import {newId, typeOf} from './doc.js'
import {readZip, readCcfolia} from './ccfolia.js'
import {compose} from './back.js'
import {CARD_W, CARD_H, FONT} from './items.js'

const SUIT = /^[♥♦♣♠]/
const red = def => /^[♥♦]/.test(def.name)
const CELL = 20 // ココフォリアの1マスを、紙の上でこの大きさにする
const stem = name => name.replace(/\.[^.]+$/, '')

export class Cards {
  constructor({doc, uid, assets, say}) {
    Object.assign(this, {doc, uid, assets, say})
  }
  def(id) {
    return this.doc.get(`cdef/${id.slice(5)}`) ?? {name: '？', text: '', g: '', img: ''}
  }

  // ---- カードの見た目 ----
  // カードや山札の縦横比と、紙の上での大きさ [幅, 高さ]。id は card/… か deck/…
  #shape(id) {
    const v = typeOf(id) === 'card' ? this.def(id) : {}, d = this.#deckOf(id)
    return {ratio: Math.min(2.5, Math.max(0.4, v.ratio ?? d?.ratio ?? CARD_H / CARD_W)), w: Math.min(1500, Math.max(30, v.w ?? d?.w ?? CARD_W))}
  }
  #deckOf(id) { return this.doc.get(typeOf(id) === 'deck' ? id : `deck/${this.doc.get(id)?.deck}`) }
  size(id) { const {w, ratio} = this.#shape(id); return [w, w * ratio] }
  // 裏面の画像。1枚もののカードは自分で持っている
  #backOf(id) { return (typeOf(id) === 'card' && this.def(id).back) || this.#deckOf(id)?.back }
  // 山札に属さない1枚もののカードか
  isSingle(id) { return typeOf(id) === 'card' && !this.#deckOf(id) }
  #img(hash, alt = '') {
    const el = h('img', {alt, draggable: false})
    this.assets.url(hash).then(u => { el.src = u })
    return el
  }
  // 紙の上のトークンの画像
  image(hash) {
    const el = this.#img(hash)
    el.addEventListener('load', () => el.style.setProperty('--ir', el.naturalHeight / el.naturalWidth || 1))
    return el
  }
  // 見た目を決める中身。これが変わったときだけ描き直す
  look(id) {
    if (typeOf(id) === 'deck') return cardsOf(this.doc, id.slice(5), 'deck').length
    const c = this.doc.get(id)
    return [this.def(id), this.#backOf(id), this.#shape(id), this.ownerName(c)]
  }
  // 紙の上のカードを、いま自分だけ（またはほかの誰かだけ）が見ているか
  isPrivate(c) { return c?.loc === 'table' && !c.up && !!c.own }
  ownerName(c) { return this.isPrivate(c) ? this.doc.get(`who/${c.own}`)?.name ?? '誰か' : '' }
  canSee(id) {
    const c = this.doc.get(id)
    return c?.loc === 'table' && (c.up || c.own === this.uid)
  }
  onPaper(id) {
    const c = this.doc.get(id), el = this.face(id, this.canSee(id)), name = this.ownerName(c)
    el.style.setProperty('--cw', `${this.size(id)[0]}px`)
    if (name) el.append(c.own === this.uid ? h('span', {class: 'owner me'}, '自分だけ') : h('span', {class: 'owner'}, name))
    el.title = c.up ? 'ダブルクリックで裏面に戻す' : c.own === this.uid ? 'ダブルクリックで全員に公開' : name ? `${name}だけが見ています` : 'ダブルクリックで自分だけ見る'
    return [el]
  }
  // 選んだカードの中身を読むための大きな表示。文章も画像もないカードでは出さない
  peek(id) {
    if (!id || typeOf(id) !== 'card' || !this.canSee(id)) return null
    const d = this.def(id)
    if (!d.text && !d.img) return null
    return [d.img ? this.#img(d.img, d.name) : '', d.text || !d.img ? h('h3', {class: red(d) ? 'red' : ''}, d.name) : '', d.text ? h('p', {}, d.text) : '']
  }
  face(id, up = true) {
    const el = this.#face(id, up)
    el.style.setProperty('--r', this.#shape(id).ratio)
    return el
  }
  #face(id, up) {
    const d = this.def(id)
    if (!up) {
      const back = this.#backOf(id)
      return h('div', {class: `card back${back ? ' pic' : ''}`, 'aria-label': '伏せたカード'}, back ? this.#img(back) : null)
    }
    if (d.img) return h('div', {class: 'card pic', 'aria-label': d.name}, this.#img(d.img, d.name))
    return h('div', {class: `card${red(d) ? ' red' : ''}`},
      h('div', {class: `card-name${d.text ? '' : ' alone'}`}, d.name),
      d.text ? h('div', {class: 'card-text'}, d.text) : SUIT.test(d.name) ? h('div', {class: 'pip'}, d.name[0]) : null)
  }
  pile(deck) {
    const v = this.doc.get(`deck/${deck}`), n = cardsOf(this.doc, deck, 'deck').length
    const top = h('div', {class: `card back${!n ? ' none' : v.back ? ' pic' : ''}`, title: n ? 'ダブルクリックで1枚引く（自分だけに見えます）' : ''}, v.back && n ? this.#img(v.back) : null, h('b', {class: 'count'}, String(n)))
    const {ratio, w} = this.#shape(`deck/${deck}`)
    top.style.setProperty('--r', ratio)
    top.style.setProperty('--cw', `${w}px`)
    return [top, v.name ? h('span', {class: 'deck-name'}, v.name) : '']
  }
  // 地図の画像を書き出すときの簡略版
  async paint(ctx, id, up) {
    const pile = typeOf(id) === 'deck'
    const c = pile ? {deck: id.slice(5)} : this.doc.get(id), d = pile ? null : this.def(id), [W, H] = this.size(id)
    if (pile) up = false
    const hash = up ? d.img : this.#backOf(id)
    Object.assign(ctx, {fillStyle: up ? '#fff' : '#24557a', strokeStyle: '#8fa09c', lineWidth: 1.5})
    ctx.beginPath()
    ctx.roundRect(0, 0, W, H, W * 0.06)
    ctx.fill()
    ctx.stroke()
    ctx.clip()
    const blob = hash && await this.assets.blob(hash)
    if (blob) {
      const b = await createImageBitmap(blob), k = Math.max(W / b.width, H / b.height)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(b, (W - b.width * k) / 2, (H - b.height * k) / 2, b.width * k, b.height * k)
    } else if (up) {
      Object.assign(ctx, {fillStyle: red(d) ? '#b5342a' : '#1c2b2d', font: `700 22px ${FONT}`, textBaseline: 'top'})
      ctx.fillText(d.name, 12, 12, W - 24)
    }
    const name = pile ? '' : this.ownerName(c)
    if (name) {
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.roundRect(10, 6, W - 20, 32, 6)
      ctx.fill()
      Object.assign(ctx, {fillStyle: '#1c2b2d', font: `700 20px ${FONT}`, textAlign: 'center', textBaseline: 'middle'})
      ctx.fillText(name, W / 2, 23, W - 32)
    }
    if (pile) {
      const y = blob ? H - 27 : H / 2 // 裏面に絵があるときは、絵の真ん中を隠さない
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.roundRect(W / 2 - 34, y - 20, 68, 40, 20)
      ctx.fill()
      Object.assign(ctx, {fillStyle: '#1c2b2d', font: `700 26px ${FONT}`, textAlign: 'center', textBaseline: 'middle'})
      ctx.fillText(String(cardsOf(this.doc, c.deck, 'deck').length), W / 2, y)
    }
  }

  // ---- カードを動かす ----
  #top(deck) { return (cardsOf(this.doc, deck, 'deck')[0]?.[1].o ?? 0) + 1 }
  #bottom(deck) { return (cardsOf(this.doc, deck, 'deck').at(-1)?.[1].o ?? 0) - 1 }
  // 新しく出すカードの場所。山札のすぐ右。すでにあれば、上の端が見えるように右下へ少しずつずらす
  #spot(deck) {
    const d = this.doc.get(`deck/${deck}`), W = this.size(`deck/${deck}`)[0], s = W / CARD_W
    const at = n => ({x: d.x + (1 + Math.floor(n / 10)) * (W + 24) + n % 10 * 14 * s, y: d.y + n % 10 * 50 * s})
    const cards = [...this.doc.all('card').values()].filter(c => c.loc === 'table')
    let next = 0 // 動かされていないカードのうち、いちばん手前の次
    for (let n = 0; n < 60; n++) {
      const p = at(n)
      if (cards.some(c => Math.abs(c.x - p.x) < 7 && Math.abs(c.y - p.y) < 12)) next = n + 1
    }
    return {...at(next), z: this.doc.clock + 1}
  }
  // to: open 全員に公開 / mine 自分だけ見る / down 伏せる / discard / top / bottom / out / in
  move(id, to) {
    const c = this.doc.get(id)
    if (!c) return
    const table = c.loc === 'table'
    const was = table ? (c.up ? '紙の上のカード' : c.own ? '自分だけ見ていたカード' : '伏せたカード') : {discard: '捨てたカード', out: '使わないカード'}[c.loc] ?? '山札'
    const set = p => this.doc.set([[id, {...c, own: '', up: false, ...p}]])
    const act = s => this.say({kind: 'act', s})
    const show = s => this.say({kind: 'card', s, card: id})
    if (to === 'open' || to === 'mine' || to === 'down') {
      const at = table ? {} : this.#spot(c.deck)
      set({loc: 'table', up: to === 'open', own: to === 'mine' ? this.uid : '', ...at})
      if (to === 'open') show('公開した')
      else if (to === 'down') act('紙の上のカードを伏せた')
      else act(c.loc === 'deck' ? '山札から1枚引いた' : `${was}を1枚、自分だけ見た`)
    } else if (to === 'discard') {
      set({loc: 'discard', o: this.doc.clock + 1})
      show('捨てた')
    } else if (to === 'top' || to === 'bottom') {
      set({loc: 'deck', o: to === 'top' ? this.#top(c.deck) : this.#bottom(c.deck)})
      act(`${was}を1枚、山札の${to === 'top' ? '上' : '下'}に戻した`)
    } else if (to === 'out') {
      set({loc: 'out'})
      act('山札から1枚を使わないカードにした')
    } else if (to === 'in') {
      set({loc: 'deck', o: this.#bottom(c.deck)})
      act('使わないカードを1枚、山札の下に戻した')
    }
  }
  // 山札をダブルクリック：1枚引いて、自分だけ見る
  draw(deck) {
    const top = cardsOf(this.doc, deck, 'deck')[0]
    if (!top) return toast('山札にカードがありません。山札を右クリックして「集めてシャッフル」を選ぶと戻せます。')
    this.move(top[0], 'mine')
    this.board.select(top[0])
  }
  // カードをダブルクリック：裏面 → 自分だけ見る → 全員に公開 → 裏面 … とくり返す
  flip(id) {
    const c = this.doc.get(id)
    if (c.up) this.move(id, 'down')
    else if (!c.own) this.move(id, 'mine')
    else if (c.own === this.uid) this.move(id, 'open')
    else toast(`${this.ownerName(c)}だけが見ているカードです。`)
  }

  // ---- 右クリックでできること ----
  cardMenu(id) {
    const c = this.doc.get(id), go = (label, to) => ({label, run: () => this.move(id, to)})
    if (this.isPrivate(c) && c.own !== this.uid) return [{title: `${this.ownerName(c)}だけが見ているカード`}]
    if (this.isSingle(id)) return [(c.up || c.own) && go('伏せる', 'down'), {label: '消す', danger: true, run: () => this.removeSingle(id)}]
    return [(c.up || c.own) && go('伏せる', 'down'), go('捨てる', 'discard'), go('山札の上に戻す', 'top'), go('山札の下に戻す', 'bottom')]
  }
  deckMenu(deck) {
    const dis = cardsOf(this.doc, deck, 'discard').length
    return [
      {label: '集めてシャッフル', run: () => this.gather(deck)},
      dis && {label: `捨てたカードを見る（${dis}枚）`, run: () => this.discardBox(deck)},
      {label: '山札の中を見る', run: () => this.lookBox(deck)},
      {label: 'カードの編集（CSV・画像）…', run: () => this.editBox(deck)}]
  }
  // 山札は残して中身だけ空にする。トランプを使わず、自作のカードだけにしたいとき
  async clearDeck(deck) {
    if (!await confirmBox('カードをすべて消す', 'この山札のカードをすべて消して、空の山札にします。そのあとCSVや画像を取り込むと、自作のカードだけの山札になります。', 'すべて消す', true)) return
    this.doc.set([...defsOf(this.doc, deck).map(x => [`cdef/${deck}.${x.cid}`, null]), ...cardsOf(this.doc, deck).map(([id]) => [id, null])])
    this.say({kind: 'act', s: `「${this.#name(deck)}」のカードをすべて消した`})
  }
  removeSingle(id) {
    const c = this.doc.get(id)
    if (!c || (this.isPrivate(c) && c.own !== this.uid)) return
    this.board.commit([[id, null], [`cdef/${id.slice(5)}`, null]])
    this.say({kind: 'act', s: 'カードを1枚消した'})
  }
  async removeDeck(deck) {
    const v = this.doc.get(`deck/${deck}`)
    if (!v || !await confirmBox('山札を消す', `「${v.name || '山札'}」のカードをすべて消します。紙の上にあるカードも消え、元に戻せません。`, '山札を消す', true)) return
    this.doc.set([[`deck/${deck}`, null], ...defsOf(this.doc, deck).map(x => [`cdef/${deck}.${x.cid}`, null]), ...cardsOf(this.doc, deck).map(([id]) => [id, null])])
    this.say({kind: 'act', s: `山札「${v.name || '山札'}」を消した`})
  }

  // その人だけが見ているカード
  #held(uid) { return [...this.doc.all('card')].filter(([, c]) => this.isPrivate(c) && c.own === uid) }
  handCount(uid) { return this.#held(uid).length }
  discardHand(uid, name) {
    const t = this.doc.clock + 1, ch = this.#held(uid).map(([id, c], i) => [id, this.isSingle(id) ? {...c, own: ''} : {...c, loc: 'discard', own: '', o: t + i}])
    if (!ch.length) return
    this.doc.set(ch)
    this.say({kind: 'act', s: `${name}だけが見ていたカード${ch.length}枚を片づけた`})
  }

  // 紙の上・捨てたカード・山札のカードを全部集めて切る。取り消しで元に戻せる
  gather(deck) {
    this.board.commit(shuffleChanges(this.doc, deck, 'all'))
    this.say({kind: 'act', s: `「${this.#name(deck)}」を集めてシャッフルした`})
    toast('カードを集めてシャッフルしました。')
  }
  // 捨てたカードは全員が見てよいカード。押すと紙の上に戻る
  discardBox(deck) {
    const d = dialog('捨てたカード', [h('p', {class: 'hint'}, '押したカードは、公開した状態で紙の上に出ます。'),
      h('div', {class: 'card-grid'}, cardsOf(this.doc, deck, 'discard').map(([id]) =>
        h('button', {class: 'hand-card', 'aria-label': this.def(id).name, title: this.def(id).text, onclick: () => { d.close(); this.move(id, 'open'); this.board.select(id) }}, this.face(id))))], {wide: true})
  }
  // 見たことは、ほかの人の画面にも出る
  lookBox(deck) {
    this.say({kind: 'act', s: '山札の中を見た'})
    const body = h('div')
    const row = (id, acts) => h('li', {}, this.def(id).img ? this.#img(this.def(id).img) : null, h('span', {class: red(this.def(id)) ? 'red' : ''}, this.def(id).name), h('small', {}, this.def(id).text), h('span', {class: 'row-acts'}, acts))
    const btn = (label, id, to) => h('button', {class: 'small', onclick: () => this.move(id, to)}, label)
    const draw = () => {
      const order = defsOf(this.doc, deck).map(x => `card/${deck}.${x.cid}`)
      const at = loc => order.filter(id => this.doc.get(id)?.loc === loc)
      const out = at('out')
      body.replaceChildren(
        h('p', {class: 'hint'}, '並びはカードの一覧順です。山の中の順番ではありません。'),
        h('ul', {class: 'rows'}, at('deck').map(id => row(id, [btn('自分だけ見る', id, 'mine'), btn('公開', id, 'open'), btn('使わない', id, 'out')]))),
        out.length ? h('h3', {}, '使わないカード') : '',
        h('ul', {class: 'rows'}, out.map(id => row(id, [btn('山札へ', id, 'in')]))))
    }
    const off = this.doc.onChange(draw)
    draw()
    dialog('山札の中', body, {wide: true, onclose: () => off()})
  }

  // ---- 山札を作る・編集する ----
  // 部屋zipから来た山札には名前がない
  #name(deck) { return this.doc.get(`deck/${deck}`)?.name || '山札' }
  // at: 置く場所。省くと、いま見えている範囲の真ん中
  newDeck(at = this.board.center()) {
    this.board.commit(makeTrump(this.doc.clock + 1, this.#place(at)).changes)
    this.say({kind: 'act', s: 'カードデッキを追加した'})
  }
  // 真ん中が at に来る場所。ほかの山札とぴったり重なるときはずらす
  #place(at, H = CARD_H) {
    let x = Math.round(at[0] - CARD_W / 2), y = Math.round(at[1] - H / 2)
    const taken = () => [...this.doc.all('deck').values()].some(v => Math.abs(v.x - x) < 25 && Math.abs(v.y - y) < 25)
    while (taken()) { x += 40; y += 40 }
    return {x, y}
  }
  // 紙に落とされた zip（ココフォリアの書き出し）を読む。カードデッキだけなら at に置き、部屋なら元の配置で並べる
  async importZip(file, at) {
    let files, r
    try { files = readZip(await file.arrayBuffer()); r = await readCcfolia(files) }
    catch (e) { console.warn(e); return toast(`${file.name}は読めませんでした。ココフォリアから書き出した、部屋かカードデッキのzipをドロップしてください。`) }
    const room = !!(r.back || r.layers.length || r.cards.length || r.tokens.length)
    if (!room && !r.decks.length) return toast(`${file.name}には、読み込めるものが入っていませんでした。`)
    const title = stem(file.name).slice(0, 40)
    toast(`「${title}」を読み込んでいます…`)
    const hashes = new Map(), blob = async name => new Blob([await files.get(name)()])
    let lost = 0
    const load = async name => {
      try { hashes.set(name, await this.assets.addFile(await blob(name))) } catch (e) { lost++; console.warn(name, e) }
    }
    const names = [...new Set([...r.decks.flatMap(d => [d.back, ...d.cards.map(c => c.img)]), ...r.cards.flatMap(c => [c.img, c.back]), ...r.tokens.map(t => t.img)].filter(Boolean))]
    for (let i = 0; i < names.length; i += 6) await Promise.all(names.slice(i, i + 6).map(load))
    const hash = name => hashes.get(name) ?? '', pics = d => d.cards.map(c => ({...c, img: hash(c.img)}))
    if (room) {
      const bitmap = async name => { try { return await createImageBitmap(await blob(name)) } catch (e) { lost++; console.warn(name, e); return null } }
      await this.#placeRoom(r, hash, pics, bitmap)
      this.say({kind: 'act', s: `部屋「${title}」を読み込んだ`})
      this.board.fit()
    } else for (const [i, d] of r.decks.entries()) {
      const name = title + (r.decks.length > 1 ? ` ${i + 1}` : ''), ratio = Math.round(d.h / d.w * 1000) / 1000
      const spot = this.#place([at[0] + i * (CARD_W + 24), at[1]], CARD_W * ratio)
      this.board.commit(makeDeck(this.doc.clock + 1, {name, back: hash(d.back), ratio, ...spot, cards: pics(d)}).changes)
      this.say({kind: 'act', s: `カードデッキ「${name}」（${d.cards.length}枚）を追加した`})
    }
    toast(`${room ? '部屋' : 'カードデッキ'}を読み込みました。${lost ? `画像${lost}枚は読めませんでした。` : ''}`)
  }
  // 部屋の中身をまとめて置く。1回の「取り消す」で全部戻せる
  async #placeRoom(r, hash, pics, bitmap) {
    const all = [...r.layers, ...r.decks, ...r.cards, ...r.tokens]
    const b = all.length ? [Math.min(...all.map(p => p.x)), Math.min(...all.map(p => p.y)), Math.max(...all.map(p => p.x + p.w)), Math.max(...all.map(p => p.y + p.h))] : [-40, -25, 40, 25]
    const pad = (b[2] - b[0]) * 0.04, box = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad]
    // 最初に見える範囲の真ん中に、部屋の真ん中を合わせる
    const [cx, cy] = this.board.home(), ox = cx - (b[0] + b[2]) / 2 * CELL, oy = cy - (b[1] + b[3]) / 2 * CELL
    const px = v => Math.round(v * CELL * 10) / 10
    const at = p => ({x: Math.round(ox + p.x * CELL), y: Math.round(oy + p.y * CELL)})
    const size = p => ({w: px(p.w), ratio: Math.round(p.h / p.w * 1000) / 1000})
    const changes = []
    if (r.back || r.layers.length) {
      const pic = await compose(box, pad, r.back, r.layers, bitmap)
      changes.push(['bg/main', {c: pic.color, img: await this.assets.addCanvas(pic.canvas, true), ...at({x: box[0], y: box[1]}), w: px(box[2] - box[0]), h: px(box[3] - box[1])}])
    }
    const t = this.doc.clock + 1 // 重ね順。全部同じにして、このあと動かす物や引くカードが必ず手前に来るようにする
    for (const d of r.decks) changes.push(...makeDeck(t, {name: '', back: hash(d.back), ...size(d), ...at(d), ...(d.lock ? {lock: true} : {}), cards: pics(d)}).changes)
    for (const p of r.tokens) {
      const s = Math.max(p.w, p.h), {x, y} = at({x: p.x + p.w / 2, y: p.y + p.h - s / 2}) // トークンの絵は下ぞろえ
      changes.push([`token/${newId()}`, {x, y, label: '', c: '#1c2b2d', img: hash(p.img), size: px(s), z: t}])
    }
    changes.push(...makeSingles(t, r.cards.map(c => ({name: c.name, text: c.text, img: hash(c.img), back: hash(c.back), ...size(c), ...at(c)}))))
    this.board.commit(changes)
  }
  editBox(deck) {
    const key = `deck/${deck}`
    const body = h('div')
    const draw = () => {
      const v = this.doc.get(key)
      if (!v) return d.close()
      if (body.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return
      const defs = defsOf(this.doc, deck)
      body.replaceChildren(
        h('label', {class: 'field'}, '山札の名前', h('input', {value: v.name, maxLength: 40, onchange: e => this.doc.set([[key, {...this.doc.get(key), name: e.target.value.trim()}]])})),
        h('section', {class: 'box'},
          h('h3', {}, 'まとめて入れ替える'),
          h('p', {class: 'hint'}, 'CSVは「ID・グループ・名前・本文・画像」の列を読みます。IDか名前が同じカードは中身だけ変わり、ないカードは追加されます。画像はファイル名がIDか名前と同じカードに入ります（例：HA.png、♥A.jpg）。'),
          h('div', {class: 'actions start'},
            h('button', {class: 'primary', onclick: () => this.importFiles(deck)}, 'CSV・画像を取り込む'),
            h('button', {onclick: () => this.exportCSV(deck)}, 'いまのカードをCSVに書き出す'),
            h('button', {onclick: () => this.setBack(deck)}, '裏面の画像を選ぶ'),
            v.back ? h('button', {onclick: () => this.doc.set([[key, {...v, back: ''}]])}, '裏面を元に戻す') : null)),
        h('div', {class: 'head'}, h('h3', {}, `カード ${defs.length}枚`), h('button', {class: 'small', onclick: () => this.addCard(deck)}, icon('plus'), '1枚追加')),
        h('div', {class: 'card-grid'}, defs.map(x => h('button', {class: 'hand-card', 'aria-label': `${x.name}を編集`, onclick: () => this.cardBox(`cdef/${deck}.${x.cid}`)}, this.face(`card/${deck}.${x.cid}`)))),
        h('div', {class: 'actions'},
          defs.length ? h('button', {class: 'danger', onclick: () => this.clearDeck(deck)}, 'カードをすべて消す') : null,
          h('button', {class: 'danger', onclick: () => this.removeDeck(deck)}, 'この山札を消す')))
    }
    const off = this.doc.onChange(ids => { for (const id of ids) if (id === key || id.startsWith(`cdef/${deck}.`)) return draw() })
    const d = dialog('カードの編集', body, {wide: true, onclose: () => off()})
    draw()
  }
  addCard(deck) {
    const r = mergeRows(this.doc, deck, [{name: '新しいカード'}].map(x => ({...x, id: `N${this.doc.clock + 1}`})))
    this.doc.set(r.changes)
    this.cardBox(r.changes[0][0])
  }
  cardBox(key) {
    const v = this.doc.get(key)
    if (!v) return
    let img = v.img
    const name = h('input', {value: v.name, maxLength: 80}), g = h('input', {value: v.g, maxLength: 40})
    const text = h('textarea', {value: v.text, rows: 8, maxLength: 5000})
    const pic = h('div', {class: 'pic-edit'})
    const drawPic = () => pic.replaceChildren(
      img ? this.#img(img, 'いまの画像') : h('span', {class: 'hint'}, '画像なし'),
      h('button', {onclick: async () => {
        const [f] = await pickFiles('image/*')
        if (!f) return
        try { img = await this.assets.addFile(f); drawPic() } catch { toast(`${f.name} は画像として読めませんでした。`) }
      }}, '画像を選ぶ'),
      img ? h('button', {onclick: () => { img = ''; drawPic() }}, '画像を外す') : '')
    drawPic()
    const d = dialog(`カード「${v.name}」`, [
      h('label', {class: 'field'}, '名前', name), h('label', {class: 'field'}, 'グループ', g),
      h('label', {class: 'field'}, '本文', text), h('div', {class: 'field'}, '画像', pic),
      h('div', {class: 'actions'},
        h('button', {class: 'danger', onclick: () => { this.doc.set([[key, null], [`card/${key.slice(5)}`, null]]); d.close() }}, 'このカードを消す'),
        h('button', {class: 'primary', onclick: () => {
          const cur = this.doc.get(key)
          if (cur) this.doc.set([[key, {...cur, name: name.value.trim() || v.cid, g: g.value.trim(), text: text.value, img}]])
          d.close()
        }}, '保存する'))])
  }
  async setBack(deck) {
    const [f] = await pickFiles('image/*')
    if (!f) return
    try {
      const back = await this.assets.addFile(f)
      this.doc.set([[`deck/${deck}`, {...this.doc.get(`deck/${deck}`), back}]])
    } catch { toast(`${f.name} は画像として読めませんでした。`) }
  }
  exportCSV(deck) {
    const rows = [['ID', 'グループ', '名前', '本文', '画像'], ...defsOf(this.doc, deck).map(x => [x.cid, x.g, x.name, x.text, ''])]
    download(new Blob([toCSV(rows)], {type: 'text/csv'}), `${this.#name(deck)}.csv`)
  }
  async importFiles(deck) {
    const files = await pickFiles('.csv,.tsv,.txt,text/csv,image/*', true)
    if (!files.length) return
    const isImg = f => f.type.startsWith('image/')
    const pics = files.filter(isImg), tables = files.filter(f => !isImg(f))
    if (pics.length > 5) toast(`画像${pics.length}枚を準備しています…`)
    const images = new Map(), fails = []
    for (const f of pics) {
      try { images.set(cardKey(f.name), {hash: await this.assets.addFile(f), name: f.name}) } catch { fails.push(f.name) }
    }
    let updated = 0, added = 0
    const used = new Set(), missing = []
    const hashes = new Map([...images].map(([k, v]) => [k, v.hash]))
    for (const f of tables) {
      const rows = readCardRows(parseCSV(decodeText(await f.arrayBuffer())))
      const r = mergeRows(this.doc, deck, rows, hashes)
      if (r.changes.length) this.doc.set(r.changes)
      updated += r.updated
      added += r.added
      missing.push(...r.missingImages)
      for (const row of rows) if (row.img) used.add(cardKey(row.img))
    }
    // CSV で指定されなかった画像は、ファイル名でカードを探す
    const defs = new Map(defsOf(this.doc, deck).flatMap(x => [[cardKey(x.name), x], [cardKey(x.cid), x]]))
    const rest = [], hit = []
    for (const [k, v] of images) if (!used.has(k)) defs.has(k) ? hit.push([defs.get(k), v.hash]) : rest.push(v)
    if (hit.length) this.doc.set(hit.map(([x, img]) => [`cdef/${deck}.${x.cid}`, {...x, img}]))
    if (rest.length && await confirmBox('新しいカードにしますか', `画像${rest.length}枚は、ファイル名に合うカードがありませんでした。それぞれ新しいカードとして追加しますか？`, '追加する')) {
      const t = this.doc.clock + 1
      const r = mergeRows(this.doc, deck, rest.map((v, i) => ({id: `P${t}-${i + 1}`, name: stem(v.name)})))
      const changes = r.changes.map(([id, v]) => [id, v])
      rest.forEach((v, i) => { changes[i * 2][1].img = v.hash })
      this.doc.set(changes)
      added += r.added
    }
    const msg = [updated && `${updated}枚の中身を変更`, hit.length && `${hit.length}枚に画像を設定`, added && `${added}枚を追加`].filter(Boolean)
    toast(msg.length ? `${msg.join('、')}しました。` : '取り込めるカードがありませんでした。列の名前を確かめてください。')
    if (msg.length) this.say({kind: 'act', s: `「${this.#name(deck)}」にカードの中身を取り込んだ`})
    if (missing.length) toast(`見つからない画像：${missing.slice(0, 5).join('、')}${missing.length > 5 ? ' ほか' : ''}。CSVと一緒に選んでください。`, 9000)
    if (fails.length) toast(`画像として読めませんでした：${fails.slice(0, 5).join('、')}`, 9000)
  }
}
