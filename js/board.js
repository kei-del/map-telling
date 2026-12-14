import {newId, typeOf, isColor} from './doc.js'
import {randInt} from './dice.js'
import {h, icon, contextMenu, askText, pickFiles, toast} from './ui.js'
import {round, clamp, pathOf, touches, simplify} from './geom.js'
import {BACKS, edgeColor} from './back.js'
import {mergeText, moveCaret} from './merge.js'
import {SHAPES, FILLS, WIDTHS, SIZES, TOKENS, DICE, nameOfType, inkOn, content, extent, paint} from './items.js'

export const COLORS = ['#1c2b2d', '#8a9496', '#7a5230', '#c23b2e', '#e08a2b', '#e3bd22', '#4a8b4f', '#2c6fb0', '#79b6d6', '#7a4fa0']
const ERASERS = [['小', 16], ['中', 44], ['大', 110]]
const GRIDS = [['小', 40], ['中', 80], ['大', 160]]
const TOOLS = [
  ['select', '選ぶ・動かす', 'V'],
  ['pen', 'ペン', 'P'],
  ['erase', '消しゴム（なぞった所を消す）', 'E'],
  ['shape', '図形（丸・四角・三角）', 'S'],
  ['memo', '共有メモを置く', 'M'],
  ['token', 'トークンを置く', 'K'],
  ['die', 'ダイスを置く', 'D'],
]
const PLACED = ['shape', 'memo', 'die', 'token', 'card', 'deck']
const HOME = [0, 0, 1600, 1000] // 最初に見える範囲。紙そのものに端はない

export class Board {
  constructor({doc, uid, send, cards, say}) {
    Object.assign(this, {doc, uid, send, cards, say})
    this.cam = {x: 0, y: 0, z: 1}
    this.tool = 'pen'
    this.color = COLORS[0]
    this.memoColor = COLORS[5]
    this.width = 7
    this.eraseWidth = 44
    this.dieSides = 6
    this.shape = 'circle'
    this.fill = 0
    this.undoStack = []
    this.redoStack = []
    this.els = new Map() // 紙の上の物 id → 要素
    this.paths = new Map()
    this.lives = new Map() // 他の人が描いている途中の線
    this.cursors = new Map()
    this.ptrs = new Map()
    this.sel = null
    this.back = h('div', {class: 'world'}) // 背景の画像
    this.under = h('div', {class: 'world'}) // 図形は線の下に敷く
    this.grid = h('div', {class: 'grid', hidden: true})
    this.canvas = h('canvas')
    this.base = document.createElement('canvas')
    this.over = h('div', {class: 'world'})
    this.curLayer = h('div', {class: 'cursors'})
    this.stage = h('div', {class: 'stage', data: {tool: this.tool}}, this.back, this.under, this.grid, this.canvas, this.over, this.curLayer)
    this.tools = this.#toolbar()
    this.options = h('div', {class: 'options'})
    this.peekBox = h('div', {class: 'peek', hidden: true, title: '押すと閉じます', onclick: () => this.select(null)})
    this.el = h('div', {class: 'board'}, this.stage, this.tools, this.options, this.peekBox, this.#zoombar())
    this.#bind()
    this.#renderOptions()
    doc.onChange(ids => this.#changed(ids))
  }
  mount() {
    new ResizeObserver(() => this.#resize()).observe(this.stage)
    this.refresh()
    this.#resize()
  }

  // ---- 画面の移動と拡大 ----
  // 描いた物がすべて入る範囲 [左, 上, 右, 下]。何もなければ null
  bounds() {
    const b = [Infinity, Infinity, -Infinity, -Infinity]
    const add = (x0, y0, x1, y1) => {
      b[0] = Math.min(b[0], x0)
      b[1] = Math.min(b[1], y0)
      b[2] = Math.max(b[2], x1)
      b[3] = Math.max(b[3], y1)
    }
    const bg = this.doc.get('bg/main')
    if (bg?.img) add(bg.x, bg.y, bg.x + bg.w, bg.y + bg.h)
    for (const v of this.doc.all('ink').values()) {
      if (v.e) continue
      const r = v.w / 2
      for (let i = 0; i < v.p.length; i += 2) add(v.p[i] - r, v.p[i + 1] - r, v.p[i] + r, v.p[i + 1] + r)
    }
    for (const id of this.els.keys()) {
      const v = this.doc.get(id)
      if (v) add(...extent(typeOf(id), v, ['card', 'deck'].includes(typeOf(id)) ? this.cards.size(id) : undefined))
    }
    return b[0] === Infinity ? null : b
  }
  fit() {
    const b = this.bounds() ?? HOME
    const x0 = Math.min(b[0], HOME[0]), y0 = Math.min(b[1], HOME[1])
    const w = Math.max(b[2], HOME[2]) - x0, ph = Math.max(b[3], HOME[3]) - y0
    const r = this.stage.getBoundingClientRect()
    if (!r.width) return
    const left = r.width > 600 ? 76 : 12, top = 66, right = 20, bottom = 24
    const vw = r.width - left - right, vh = Math.max(80, r.height - top - bottom)
    this.cam.z = clamp(Math.min(vw / w, vh / ph), 0.1, 2)
    this.cam.x = left + (vw - w * this.cam.z) / 2 - x0 * this.cam.z
    this.cam.y = top + (vh - ph * this.cam.z) / 2 - y0 * this.cam.z
    this.#camera()
    this.fitted = true // 自分で動かすまでは、窓の大きさに合わせて収め直す
  }
  // 最初に見える範囲の真ん中
  home() { return [(HOME[0] + HOME[2]) / 2, (HOME[1] + HOME[3]) / 2] }
  // いま見えている範囲の真ん中
  center() {
    const r = this.stage.getBoundingClientRect()
    return [(r.width / 2 - this.cam.x) / this.cam.z, (r.height / 2 - this.cam.y) / this.cam.z]
  }
  zoomAt(f, sx, sy) {
    const z = clamp(this.cam.z * f, 0.1, 6)
    this.cam.x = sx - (sx - this.cam.x) * z / this.cam.z
    this.cam.y = sy - (sy - this.cam.y) * z / this.cam.z
    this.cam.z = z
    this.#camera()
  }
  world(e) {
    const r = this.stage.getBoundingClientRect()
    return [(e.clientX - r.left - this.cam.x) / this.cam.z, (e.clientY - r.top - this.cam.y) / this.cam.z]
  }
  #camera() {
    const t = `translate(${this.cam.x}px,${this.cam.y}px) scale(${this.cam.z})`
    this.back.style.transform = this.under.style.transform = this.over.style.transform = t
    this.stage.style.setProperty('--z', this.cam.z)
    this.fitted = false
    this.zoomLabel.textContent = `${Math.round(this.cam.z * 100)}%`
    this.#drawGrid()
    this.#dirty(true)
    for (const c of this.cursors.values()) this.#placeCursor(c)
  }
  #resize() {
    const r = this.stage.getBoundingClientRect(), d = devicePixelRatio || 1
    if (!r.width) return
    for (const c of [this.canvas, this.base]) {
      c.width = Math.round(r.width * d)
      c.height = Math.round(r.height * d)
    }
    this.fitted !== false ? this.fit() : this.#camera()
    this.draw()
  }

  // ---- グリッド（全員に同じものが出る） ----
  gridSize() { return this.doc.get('board/main')?.grid ?? 0 }
  setGrid(size) {
    const cur = this.doc.get('board/main')
    this.doc.set([['board/main', {...cur, grid: size, last: size || cur?.grid || cur?.last || 80}]])
  }
  toggleGrid() { this.setGrid(this.gridSize() ? 0 : this.doc.get('board/main')?.last ?? 80) }
  #drawGrid() {
    const size = this.gridSize()
    this.grid.hidden = !size
    this.gridBtn?.setAttribute('aria-pressed', String(!!size))
    if (!size) return
    let s = size * this.cam.z
    while (s < 10) s *= 2 // 縮小しすぎて塗りつぶれるのを防ぐ
    this.grid.style.backgroundSize = `${s}px ${s}px`
    this.grid.style.backgroundPosition = `${this.cam.x}px ${this.cam.y}px`
  }

  // ---- 背景（全員に同じものが出る） ----
  #drawBack() {
    const v = this.doc.get('bg/main'), c = v?.c ?? '#ffffff'
    this.stage.style.backgroundColor = c
    this.stage.style.setProperty('--grid', inkOn(c) === '#ffffff' ? 'rgb(255 255 255 / .28)' : 'rgb(28 43 45 / .15)')
    if (this.backHash !== (v?.img ?? '')) {
      this.backHash = v?.img ?? ''
      this.back.replaceChildren(this.backHash ? this.cards.image(this.backHash) : '')
    }
    if (v?.img) Object.assign(this.back.firstChild.style, {transform: `translate(${v.x}px,${v.y}px)`, width: `${v.w}px`, height: `${v.h}px`})
  }
  #setBack(v) {
    this.commit([['bg/main', {img: '', x: 0, y: 0, w: 0, h: 0, ...v}]])
    this.say({kind: 'act', s: '背景を変えた'})
  }
  async #backImage() {
    const [f] = await pickFiles('image/*')
    if (!f) return
    try {
      const b = await createImageBitmap(f), [cx, cy] = this.home(), k = Math.max((HOME[2] - HOME[0]) / b.width, (HOME[3] - HOME[1]) / b.height)
      const w = round(b.width * k), ht = round(b.height * k)
      this.#setBack({c: edgeColor(b), img: await this.cards.assets.addFile(f, 3000), x: round(cx - w / 2), y: round(cy - ht / 2), w, h: ht})
      this.fit()
    } catch (e) { console.warn(e); toast(`${f.name} は画像として読めませんでした。`) }
  }
  #backMenu(btn) {
    const r = btn.getBoundingClientRect(), v = this.doc.get('bg/main')
    contextMenu(r.right + 10, r.top, [{title: '背景'}, {colors: BACKS, cur: v?.img ? '' : v?.c ?? BACKS[0], set: c => this.#setBack({c})},
      {label: '画像を選ぶ…', run: () => this.#backImage()}])
  }

  // ---- 線の描画 ----
  // 確定した線は base に描いておき、描いている途中の線だけを毎回重ねる
  #order() {
    return this.sorted ??= [...this.doc.all('ink')].sort((a, b) => a[1].t - b[1].t || (a[0] < b[0] ? -1 : 1))
  }
  #setup(ctx) {
    const {x, y, z} = this.cam, d = devicePixelRatio || 1
    ctx.setTransform(z * d, 0, 0, z * d, x * d, y * d)
    ctx.lineCap = ctx.lineJoin = 'round'
  }
  #stroke(ctx, s, path) {
    ctx.globalCompositeOperation = s.e ? 'destination-out' : 'source-over'
    ctx.strokeStyle = s.e ? '#000' : s.c
    ctx.lineWidth = s.w
    ctx.stroke(path)
  }
  #path(id, v) {
    let p = this.paths.get(id)
    if (p?.v !== v) this.paths.set(id, p = {v, path: pathOf(v.p)})
    return p.path
  }
  #dirty(all = false) {
    if (all) this.baseDirty = true
    this.raf ??= requestAnimationFrame(() => this.draw())
  }
  draw() {
    cancelAnimationFrame(this.raf)
    this.raf = null
    if (this.baseDirty !== false) {
      const b = this.base.getContext('2d')
      b.save()
      b.setTransform(1, 0, 0, 1, 0, 0)
      b.clearRect(0, 0, this.base.width, this.base.height)
      this.#setup(b)
      for (const [id, v] of this.#order()) this.#stroke(b, v, this.#path(id, v))
      b.restore()
      this.baseDirty = false
    }
    const c = this.canvas.getContext('2d')
    c.save()
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, this.canvas.width, this.canvas.height)
    if (this.base.width) c.drawImage(this.base, 0, 0)
    this.#setup(c)
    for (const s of this.lives.values()) this.#stroke(c, s, pathOf(s.p))
    if (this.cur?.kind === 'ink') this.#stroke(c, this.cur.s, pathOf(this.cur.s.p))
    c.restore()
  }
  live(d, peerId) {
    if (typeof d?.id !== 'string') return
    if (d.x) this.lives.delete(d.id)
    else if (Array.isArray(d.p) && d.p.length % 2 === 0 && d.p.every(Number.isFinite) && !this.doc.map.has(d.id)) {
      const s = this.lives.get(d.id) ?? {p: [], c: isColor(d.c) ? d.c : COLORS[0], w: clamp(Number(d.w) || 1, 1, 1000), e: d.e ? 1 : 0, peerId}
      if (d.p.length + s.p.length > 200000) return
      s.p.push(...d.p)
      s.at = Date.now()
      if (s.p.length) this.lives.set(d.id, s)
    }
    for (const [id, s] of this.lives) if (Date.now() - s.at > 20000) this.lives.delete(id)
    this.#dirty()
  }
  peerLeft(peerId) {
    for (const [id, s] of this.lives) if (s.peerId === peerId) this.lives.delete(id)
    this.cursors.get(peerId)?.el.remove()
    this.cursors.delete(peerId)
    this.#dirty()
  }
  cursor(d, peerId, uid) {
    if (!uid || !Array.isArray(d) || d.length !== 2 || !d.every(Number.isFinite)) return
    let c = this.cursors.get(peerId)
    if (!c) {
      c = {el: h('div', {class: 'cursor'}, icon('select'), h('span'))}
      this.cursors.set(peerId, c)
      this.curLayer.append(c.el)
    }
    const who = this.doc.get(`who/${uid}`)
    c.el.style.color = who?.c ?? '#555555'
    c.el.lastChild.textContent = who?.name ?? ''
    c.x = d[0]
    c.y = d[1]
    c.el.classList.remove('idle')
    clearTimeout(c.timer)
    c.timer = setTimeout(() => c.el.classList.add('idle'), 5000)
    this.#placeCursor(c)
  }
  #placeCursor(c) {
    c.el.style.transform = `translate(${c.x * this.cam.z + this.cam.x}px,${c.y * this.cam.z + this.cam.y}px)`
  }

  // ---- 変更の反映 ----
  refresh() {
    this.sorted = null
    this.#drawBack()
    this.#drawGrid()
    this.#dirty(true)
    for (const t of PLACED) for (const id of this.doc.all(t).keys()) this.renderObj(id)
  }
  #changed(ids) {
    let ink = false
    const decks = new Set()
    for (const id of ids) {
      const t = typeOf(id)
      if (t === 'ink') {
        ink = true
        this.lives.delete(id)
        if (!this.doc.get(id)) this.paths.delete(id)
      } else if (t === 'board') this.#drawGrid()
      else if (t === 'bg') this.#drawBack()
      else if (t === 'who') { // 名前が変わったら、裏に出している名前も変える
        for (const [cid, c] of this.doc.all('card')) if (this.cards.isPrivate(c)) this.renderObj(cid)
      }
      else if (t === 'deck') {
        decks.add(id)
        for (const [cid, c] of this.doc.all('card')) if (`deck/${c.deck}` === id && c.loc === 'table') this.renderObj(cid)
      } else if (t === 'cdef') this.renderObj(`card/${id.slice(5)}`)
      else if (PLACED.includes(t)) {
        this.renderObj(id)
        if (t === 'card') decks.add(`deck/${id.slice(5, id.indexOf('.'))}`) // 山札の枚数も変わる
      }
    }
    for (const id of decks) this.renderObj(id)
    if (this.sel && (ids.has(this.sel) || ids.has(`cdef/${this.sel.slice(5)}`))) this.#peek()
    if (ink) { this.sorted = null; this.#dirty(true) }
    if (this.fitted && !this.cur && (ids.size > 20 || ids.has('bg/main'))) this.fit() // 途中参加でまとめて届いたら、全体を見せる
  }
  #onBoard(id) {
    const v = this.doc.get(id), t = typeOf(id)
    return v && (t === 'card' ? v.loc === 'table' : t !== 'deck' || Number.isFinite(v.x)) ? v : null
  }
  renderObj(id) {
    const t = typeOf(id)
    let v = this.#onBoard(id), el = this.els.get(id)
    if (!v) {
      el?.remove()
      this.els.delete(id)
      if (this.sel === id) this.select(null)
      if (this.editing?.id === id) this.editing = null
      return
    }
    if (!el) {
      el = h('div', {class: `obj o-${t}`, data: {id}})
      this.els.set(id, el)
      ;(t === 'shape' ? this.under : this.over).append(el)
    }
    if (this.cur?.id === id && this.cur.moved) v = {...v, ...this.cur.patch}
    el.style.transform = `translate(${v.x}px,${v.y}px)`
    el.style.zIndex = Math.round(clamp(v.z ?? 0, -2e9, 2e9))
    el.classList.toggle('locked', !!v.lock)
    if (t === 'memo' || t === 'shape') Object.assign(el.style, {width: `${v.w}px`, height: `${v.h}px`})
    if (v.c) {
      el.style.setProperty('--c', v.c)
      el.style.setProperty('--on', inkOn(v.c))
    }
    if (t === 'token') el.style.setProperty('--s', `${clamp(v.size ?? 36, 10, 2000)}px`)
    if (t === 'memo') {
      el.style.fontSize = `${v.size}px`
      if (this.editing?.id === id) return this.#remoteEdit(v)
    }
    // 中身が同じなら作り直さない（動かすたびに画像がちらつくのを防ぐ）
    const {x, y, z, lock, ...rest} = v
    const sig = JSON.stringify([rest, t === 'card' || t === 'deck' ? this.cards.look(id) : 0])
    if (el.sig === sig) return
    el.sig = sig
    el.replaceChildren(...content(t, id, v, this.cards))
    if (t === 'die' && v.n && el.rolled !== undefined && el.rolled !== v.n) {
      el.firstChild.animate([{transform: 'rotate(-200deg) scale(1.5)'}, {transform: 'none'}], {duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420, easing: 'ease-out'})
    }
    el.rolled = v.n ?? 0
  }

  // ---- 取り消し ----
  commit(changes) {
    const step = changes.map(([id, v]) => [id, this.doc.get(id), v])
    this.doc.set(changes)
    this.#push(step)
  }
  #push(step) {
    this.undoStack.push(step)
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
  }
  #flip(from, to, now, want) {
    const step = from.pop()
    if (!step) return
    // 他の人がその後に変えた物は巻き戻さない
    const ok = step.filter(s => JSON.stringify(this.doc.get(s[0])) === JSON.stringify(s[now]))
    if (ok.length) this.doc.set(ok.map(s => [s[0], s[want]]))
    to.push(step)
  }
  undo() { this.finishEdit(); this.#flip(this.undoStack, this.redoStack, 2, 1) }
  redo() { this.finishEdit(); this.#flip(this.redoStack, this.undoStack, 1, 2) }

  // ---- 操作 ----
  setTool(t) {
    this.finishEdit()
    this.tool = t
    this.stage.dataset.tool = t
    this.select(null)
    for (const b of this.tools.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === t))
    this.#renderOptions()
  }
  #bind() {
    const s = this.stage, field = el => /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName)
    // ブラウザの右クリックメニューは部屋の中では出さない。自作のメニューの上で起きる分もあるので、画面全体で止める
    // 例外は、窓の中の入力欄と、指で文章を選ぶとき
    window.addEventListener('contextmenu', e => {
      if (!(field(e.target) && (e.target.closest('dialog') || e.pointerType === 'touch'))) e.preventDefault()
    }, true)
    s.addEventListener('pointerdown', e => this.#down(e))
    s.addEventListener('pointermove', e => this.#move(e))
    s.addEventListener('pointerup', e => this.#up(e))
    s.addEventListener('pointercancel', e => this.#up(e, true))
    s.addEventListener('wheel', e => {
      const sc = e.target.closest('.body, textarea')
      if (sc && sc.scrollHeight > sc.clientHeight + 1 && !e.ctrlKey) return // 長いメモは中を送る
      e.preventDefault()
      const r = s.getBoundingClientRect()
      const px = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY
      this.zoomAt(Math.exp(-clamp(px, -240, 240) * (e.ctrlKey ? 0.008 : 0.0015)), e.clientX - r.left, e.clientY - r.top)
    }, {passive: false})
    // 何かを落としてもページが移動しないよう、画面全体で受ける
    const drop = on => s.classList.toggle('dropping', on)
    window.addEventListener('dragover', e => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      drop(true)
    })
    window.addEventListener('dragleave', e => { if (!e.relatedTarget) drop(false) })
    window.addEventListener('drop', async e => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      drop(false)
      const files = [...e.dataTransfer.files], zips = files.filter(f => /\.zip$/i.test(f.name)), [x, y] = this.world(e)
      if (zips.length < files.length) toast('ここにドロップできるのは、ココフォリアから書き出した、部屋かカードデッキのzipです。')
      for (const [i, f] of zips.entries()) await this.cards.importZip(f, [x + i * 174, y])
    })
    const pan = on => { this.space = on; s.classList.toggle('panning', on) }
    window.addEventListener('keydown', e => {
      if (document.querySelector('dialog[open], .menu') || field(document.activeElement) || e.isComposing) return
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey
      if (mod && (k === 'z' || k === 'y')) {
        e.preventDefault()
        k === 'y' || e.shiftKey ? this.redo() : this.undo()
        return
      }
      if (mod || e.altKey) return
      if (k === ' ') {
        if (document.activeElement?.tagName === 'BUTTON') return
        e.preventDefault()
        pan(true)
      } else if (k === '0') this.fit()
      else if (k === 'g') this.toggleGrid()
      else if ((k === 'delete' || k === 'backspace') && this.sel) this.remove(this.sel)
      else if (k === 'escape') this.select(null)
      else {
        const t = TOOLS.find(x => x[2].toLowerCase() === k)
        if (t) this.setTool(t[0])
      }
    })
    window.addEventListener('keyup', e => { if (e.key === ' ') pan(false) })
    window.addEventListener('blur', () => pan(false))
  }
  #down(e) {
    if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.button !== 2) return
    const wasEditing = !!this.editing
    this.finishEdit()
    if (document.activeElement !== document.body) document.activeElement?.blur()
    e.preventDefault()
    this.ptrs.set(e.pointerId, [e.clientX, e.clientY])
    try { this.stage.setPointerCapture(e.pointerId) } catch { /* 合成イベントでは取れない */ }
    clearTimeout(this.hold)
    if (this.ptrs.size === 2) { this.#cancel(); this.cur = {kind: 'pinch'}; return }
    if (this.cur || this.ptrs.size > 2) return
    if (e.pointerType === 'touch') this.#holdMenu(e.clientX, e.clientY)
    const [x, y] = this.world(e), id = e.target.closest('.obj')?.dataset.id
    const c = {pid: e.pointerId, sx: e.clientX, sy: e.clientY}
    const pan = more => { this.cur = {...c, kind: 'pan', cx: this.cam.x, cy: this.cam.y, ...more} }
    const tap = run => { this.cur = {...c, kind: 'tap', run} }
    if (e.button === 2) return pan({right: true})
    if (this.sel && this.sel !== id) this.select(null)
    if (e.button === 1 || this.space) pan()
    else if (id) {
      const v = this.doc.get(id)
      if (v.lock) pan({tapId: id})
      else this.cur = {...c, kind: e.target.classList.contains('grip') ? 'resize' : 'drag', id, before: v}
    } else if (this.tool === 'memo') { if (!wasEditing) tap(() => this.newMemo(x, y)) }
    else if (this.tool === 'token') tap(() => this.newToken(x, y))
    else if (this.tool === 'die') tap(() => this.newDie(x, y))
    else if (this.tool === 'shape') this.cur = {...c, kind: 'shape', x, y}
    else if (this.tool === 'pen' || this.tool === 'erase') {
      const er = this.tool === 'erase'
      const s = {p: [round(x), round(y)], c: er ? '#000000' : this.color, w: er ? this.eraseWidth : this.width, e: er ? 1 : 0}
      this.cur = {...c, kind: 'ink', id: `ink/${newId()}`, s, sent: 0}
      this.#sendLive()
      this.#dirty()
    } else pan()
  }
  // 指では、長押しを右クリックの代わりにする
  #holdMenu(x, y) {
    this.hold = setTimeout(() => {
      if (this.ptrs.size !== 1 || this.cur?.moved) return
      if (['pen', 'erase'].includes(this.tool) && !this.#pick(x, y)) return
      this.#cancel()
      this.openMenu(x, y)
    }, 550)
  }
  #move(e) {
    const now = performance.now()
    if (now - (this.cursorAt ?? 0) > 60) {
      this.cursorAt = now
      this.send.cursor(this.world(e).map(round))
    }
    const prev = this.ptrs.get(e.pointerId), c = this.cur
    if (!prev || !c) return
    if (c.kind === 'pinch') return this.#pinch(e, prev)
    if (e.pointerId !== c.pid) return
    const dx = e.clientX - c.sx, dy = e.clientY - c.sy, z = this.cam.z
    if (Math.hypot(dx, dy) > 8) clearTimeout(this.hold)
    if (c.kind === 'ink') {
      const p = c.s.p, evs = e.getCoalescedEvents?.() ?? []
      for (const q of evs.length ? evs : [e]) {
        const [x, y] = this.world(q)
        if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) * z >= 1.5) p.push(round(x), round(y))
      }
      if (now - c.at > 50) this.#sendLive()
      this.#dirty()
      return
    }
    if (c.kind === 'tap' || (!c.moved && Math.hypot(dx, dy) < 4)) return
    if (c.kind === 'pan') {
      c.moved = true
      this.cam.x = c.cx + dx
      this.cam.y = c.cy + dy
      this.#camera()
    } else if (c.kind === 'shape') {
      c.moved = true
      const [x, y] = this.world(e)
      let w = x - c.x, ht = y - c.y
      if (e.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(ht)); w = Math.sign(w || 1) * m; ht = Math.sign(ht || 1) * m }
      c.v = this.#shapeOf(Math.min(c.x, c.x + w), Math.min(c.y, c.y + ht), Math.abs(w), Math.abs(ht))
      c.ghost ??= this.under.appendChild(h('div', {class: 'obj o-shape'}))
      Object.assign(c.ghost.style, {transform: `translate(${c.v.x}px,${c.v.y}px)`, zIndex: 2e9})
      c.ghost.replaceChildren(content('shape', '', c.v)[0])
    } else if (c.kind === 'drag' || c.kind === 'resize') {
      if (!this.#onBoard(c.id)) { this.cur = null; return } // 動かしている間に他の人が片づけた
      c.moved = true
      const b = c.before
      if (c.kind === 'drag') c.patch = {x: round(b.x + dx / z), y: round(b.y + dy / z), z: c.patch?.z ?? this.doc.clock + 1}
      else {
        const min = typeOf(c.id) === 'memo' ? [120, 80] : [12, 12]
        let w = Math.max(min[0], b.w + dx / z), ht = Math.max(min[1], b.h + dy / z)
        if (e.shiftKey) { const k = Math.max(w / b.w, ht / b.h); w = b.w * k; ht = b.h * k }
        c.patch = {w: round(w), h: round(ht)}
      }
      this.renderObj(c.id)
      if (now - (c.at ?? 0) > 70) { c.at = now; this.#applyDrag(c) }
    }
  }
  #pinch(e, prev) {
    const other = [...this.ptrs].find(([k]) => k !== e.pointerId)?.[1]
    this.ptrs.set(e.pointerId, [e.clientX, e.clientY])
    if (!other) return
    const r = this.stage.getBoundingClientRect()
    const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]), d1 = Math.hypot(e.clientX - other[0], e.clientY - other[1])
    this.cam.x += (e.clientX - prev[0]) / 2
    this.cam.y += (e.clientY - prev[1]) / 2
    this.zoomAt(d0 ? d1 / d0 : 1, (e.clientX + other[0]) / 2 - r.left, (e.clientY + other[1]) / 2 - r.top)
  }
  #applyDrag(c) {
    const v = this.#onBoard(c.id)
    if (v) this.doc.set([[c.id, {...v, ...c.patch}]])
    return !!v
  }
  #up(e, cancelled = false) {
    clearTimeout(this.hold)
    this.ptrs.delete(e.pointerId)
    const c = this.cur
    if (!c) return
    if (c.kind === 'pinch') { if (!this.ptrs.size) this.cur = null; return }
    if (c.pid !== e.pointerId) return
    if (cancelled) return this.#cancel()
    this.cur = null
    if (c.kind === 'ink') {
      const p = simplify(c.s.p, 0.5 / Math.max(this.cam.z, 0.5))
      this.commit([[c.id, {...c.s, p, t: this.doc.clock + 1, by: this.uid}]])
    } else if (c.kind === 'tap') { if (Math.hypot(e.clientX - c.sx, e.clientY - c.sy) < 8) c.run() }
    else if (c.kind === 'shape') {
      c.ghost?.remove()
      const v = c.v && Math.max(c.v.w, c.v.h) * this.cam.z > 8 ? c.v : this.#shapeOf(c.x - 80, c.y - 70, 160, 140)
      this.commit([[`shape/${newId()}`, v]])
    } else if (c.kind === 'pan') {
      if (c.moved) return
      if (c.right) this.openMenu(e.clientX, e.clientY)
      else if (c.tapId) this.#tap(c.tapId)
    } else if (c.moved) this.#endDrag(c)
    else this.#tap(c.id)
  }
  #tap(id) {
    const t = typeOf(id), twice = this.tapped?.id === id && Date.now() - this.tapped.at < 450
    this.tapped = {id, at: twice ? 0 : Date.now()}
    this.select(id)
    if (!twice) return
    if (t === 'memo') this.edit(id)
    else if (t === 'die') this.roll([id])
    else if (t === 'token') this.rename(id)
    else if (t === 'deck') this.cards.draw(id.slice(5))
    else if (t === 'card') this.cards.flip(id)
  }
  #endDrag(c) {
    const ok = this.#applyDrag(c)
    if (ok && typeOf(c.id) !== 'card') this.#push([[c.id, c.before, this.doc.get(c.id)]])
    this.renderObj(c.id)
    if (ok && !['card', 'deck'].includes(typeOf(c.id))) this.select(c.id)
  }
  #cancel() {
    const c = this.cur
    this.cur = null
    c?.ghost?.remove()
    if (c?.kind === 'ink') { this.send.live({id: c.id, x: 1}); this.#dirty() }
    else if (c?.id && c.moved) this.#endDrag(c)
  }
  #sendLive() {
    const c = this.cur
    this.send.live({id: c.id, c: c.s.c, w: c.s.w, e: c.s.e, p: c.s.p.slice(c.sent)})
    c.sent = c.s.p.length
    c.at = performance.now()
  }

  // ---- 物を置く ----
  #z() { return this.doc.clock + 1 }
  #shapeOf(x, y, w, ht) {
    return {k: this.shape, x: round(x), y: round(y), w: round(Math.max(w, 1)), h: round(Math.max(ht, 1)), c: this.color, lw: this.width, f: this.fill, z: this.#z()}
  }
  newToken(x, y) {
    this.commit([[`token/${newId()}`, {x: round(x), y: round(y), label: '', c: this.color, size: 36, z: this.#z()}]])
  }
  newDie(x, y) {
    this.commit([[`die/${newId()}`, {x: round(x), y: round(y), sides: this.dieSides, val: this.dieSides, c: this.color, z: this.#z()}]])
  }
  newMemo(x, y) {
    const id = `memo/${newId()}`
    this.doc.set([[id, {x: round(x), y: round(y), w: 340, h: 240, title: '', s: '', c: this.memoColor, size: 24, z: this.#z()}]])
    this.edit(id, true)
  }
  roll(ids) {
    const rolls = ids.map(id => [id, this.doc.get(id)]).filter(r => r[1]).map(([id, v]) => [id, {...v, val: randInt(v.sides), n: (v.n ?? 0) + 1}])
    if (!rolls.length) return
    this.commit(rolls)
    this.say({kind: 'dice', rolls: rolls.map(([, v]) => [v.sides, v.val])})
  }
  async rename(id) {
    const s = await askText('トークンの名前', this.doc.get(id)?.label ?? '', 20)
    if (s !== null) this.#patch(id, {label: s})
  }

  async tokenImage(id) {
    const [f] = await pickFiles('image/*')
    if (!f) return
    try {
      const img = await this.cards.assets.addFile(f), size = this.doc.get(id)?.size ?? 36
      this.#patch(id, {img, size: Math.max(80, size)}) // 点の大きさのままでは絵が見えない
    } catch { toast(`${f.name} は画像として読めませんでした。`) }
  }

  // ---- 共有メモ ----
  edit(id, isNew = false) {
    this.finishEdit()
    const v = this.doc.get(id), el = this.els.get(id)
    if (!v || !el) return
    this.select(null)
    const title = h('input', {value: v.title, placeholder: '題名', 'aria-label': 'メモの題名', maxLength: 60})
    const body = h('textarea', {value: v.s, placeholder: 'ここに書いたことは、全員にそのまま見えます', 'aria-label': 'メモの本文', maxLength: 15000})
    // seen: 編集中に見た版 → そのときの文章。同時に書かれたときの合流に使う
    const ed = this.editing = {id, before: isNew ? null : v, title, body, rev: v.rev ?? '', seen: new Map([[v.rev ?? '', v]])}
    ed.push = () => {
      clearTimeout(ed.timer)
      ed.timer = null
      const cur = this.doc.get(id)
      if (!cur || (cur.s === body.value && cur.title === title.value)) return
      const next = {...cur, title: title.value, s: body.value, rev: newId(6), from: ed.rev}
      ed.rev = next.rev
      ed.seen.set(next.rev, next)
      this.doc.set([[id, next]])
    }
    const later = () => { ed.timer ??= setTimeout(ed.push, 250) }
    const keys = e => { if (e.key === 'Escape' && !e.isComposing) this.finishEdit() }
    for (const f of [title, body]) {
      f.addEventListener('input', later)
      f.addEventListener('keydown', keys)
    }
    ed.later = later
    el.addEventListener('focusout', ed.out = e => {
      if (this.editing === ed && document.hasFocus() && !el.contains(e.relatedTarget)) this.finishEdit()
    })
    el.sig = null
    el.classList.add('editing')
    el.replaceChildren(title, body)
    ;(isNew ? title : body).focus()
  }
  // 自分が書いている間に、他の人の書き込みが届いた
  #remoteEdit(v) {
    const ed = this.editing
    if ((v.rev ?? '') === ed.rev) return
    const base = ed.seen.get(v.from ?? '') ?? ed.seen.get(ed.rev)
    for (const [f, k] of [[ed.title, 'title'], [ed.body, 's']]) {
      const mine = f.value, next = mergeText(base[k], mine, v[k])
      if (next === mine) continue
      const a = moveCaret(mine, next, f.selectionStart), b = moveCaret(mine, next, f.selectionEnd), top = f.scrollTop
      f.value = next
      if (document.activeElement === f) f.setSelectionRange(a, b)
      f.scrollTop = top
    }
    ed.rev = v.rev ?? ''
    ed.seen.set(ed.rev, v)
    if (ed.title.value !== v.title || ed.body.value !== v.s) ed.later()
  }
  finishEdit() {
    const ed = this.editing
    if (!ed) return
    ed.push()
    this.editing = null
    const el = this.els.get(ed.id), v = this.doc.get(ed.id)
    el?.removeEventListener('focusout', ed.out)
    el?.classList.remove('editing')
    if (!v) return
    if (!ed.before && !v.s.trim() && !v.title.trim()) return this.doc.set([[ed.id, null]]) // 何も書かなかった新しいメモは残さない
    this.renderObj(ed.id)
    if (JSON.stringify(v) !== JSON.stringify(ed.before)) this.#push([[ed.id, ed.before, v]])
  }

  // ---- 選ぶ・右クリック ----
  select(id) {
    if (this.sel) this.els.get(this.sel)?.classList.remove('sel')
    this.sel = id
    if (id) this.els.get(id)?.classList.add('sel')
    this.#peek()
  }
  #peek() {
    const kids = this.cards.peek(this.sel)
    this.peekBox.hidden = !kids
    this.peekBox.replaceChildren(...kids ?? [])
    if (!kids) return
    // 見ているカードそのものを隠さない側に出す
    this.peekBox.classList.remove('other')
    const p = this.peekBox.getBoundingClientRect(), c = this.els.get(this.sel).getBoundingClientRect()
    // 画像はまだ読み込み中かもしれないので、いちばん高くなったときの範囲で比べる
    const top = p.bottom - Math.min(460, this.stage.clientHeight * 0.6)
    this.peekBox.classList.toggle('other', c.left < p.right && c.right > p.left && c.bottom > top && c.top < p.bottom)
  }
  #patch(id, p) {
    const cur = this.doc.get(id)
    if (cur) this.commit([[id, {...cur, ...p}]])
  }
  remove(id) {
    if (this.doc.get(id)?.lock) return
    this.select(null)
    const t = typeOf(id)
    if (t === 'deck') return this.cards.removeDeck(id.slice(5))
    if (this.cards.isSingle(id)) return this.cards.removeSingle(id)
    if (t === 'card') return this.cards.canSee(id) ? this.cards.move(id, 'discard') : undefined // カードそのものは消さない
    this.commit([[id, null]])
  }
  // どの道具を持っていても、その場所にある物を探す
  #pick(x, y) {
    this.stage.classList.add('pick')
    const id = document.elementFromPoint(x, y)?.closest('.obj')?.dataset.id
    this.stage.classList.remove('pick')
    if (id) return id
    const [wx, wy] = this.world({clientX: x, clientY: y}), z = this.cam.z
    return this.#order().findLast(([, v]) => !v.e && touches(v.p, wx, wy, wx, wy, v.w / 2 + 5 / z, 1))?.[0] ?? null
  }
  openMenu(x, y) {
    const id = this.#pick(x, y)
    this.select(id && typeOf(id) !== 'ink' ? id : null)
    contextMenu(x, y, id ? this.#objMenu(id) : this.#paperMenu(...this.world({clientX: x, clientY: y})))
  }
  #paperMenu(x, y) {
    const dice = [...this.doc.all('die').keys()], grid = this.gridSize()
    return [
      {label: '共有メモを置く', run: () => this.newMemo(x, y)},
      {label: 'トークンを置く', run: () => this.newToken(x, y)},
      {label: `ダイスを置く（d${this.dieSides}）`, run: () => this.newDie(x, y)},
      {label: 'カードデッキを追加', run: () => this.cards.newDeck([x, y])},
      '-',
      dice.length > 1 && {label: `ダイスを全部振る（${dice.length}個）`, run: () => this.roll(dice)},
      {label: grid ? 'グリッドを隠す' : 'グリッドを表示', run: () => this.toggleGrid()},
      grid && {row: 'ます目', options: GRIDS, cur: grid, set: v => this.setGrid(v)},
      {label: '全体を表示', run: () => this.fit()},
    ]
  }
  #objMenu(id) {
    const t = typeOf(id), v = this.doc.get(id), patch = p => this.#patch(id, p)
    const color = {colors: COLORS, cur: v.c, set: c => patch({c})}
    const own = {
      ink: () => [color],
      memo: () => [{row: '文字', options: SIZES, cur: v.size, set: size => patch({size})}, color],
      shape: () => [{row: '形', options: SHAPES, cur: v.k, set: k => patch({k})}, {row: '塗り', options: FILLS, cur: v.f, set: f => patch({f})},
        {row: '線', options: WIDTHS, cur: v.lw, set: lw => patch({lw})}, color],
      token: () => [{label: '名前を付ける…', run: () => this.rename(id)},
        {label: v.img ? '画像を変える…' : '画像を付ける…', run: () => this.tokenImage(id)},
        v.img && {label: '画像を外す', run: () => patch({img: ''})},
        {row: '大きさ', options: TOKENS, cur: v.size ?? 36, set: size => patch({size})}, !v.img && color],
      die: () => [{select: '出目', options: Array.from({length: v.sides}, (_, i) => i + 1), cur: v.val, set: val => patch({val})},
        {row: '面の数', options: DICE, cur: v.sides, set: sides => patch({sides, val: clamp(v.val, 1, sides)})}, color],
      card: () => this.cards.cardMenu(id),
      deck: () => this.cards.deckMenu(id.slice(5)),
    }[t]()
    if (t === 'card') return own
    const mine = !['deck', 'ink'].includes(t)
    const zs = [...this.doc.all(t).values()].map(o => o.z ?? 0)
    return [
      {title: nameOfType[t]}, ...own,
      t !== 'ink' && '-',
      mine && {label: '複製する', run: () => {
        const {rev, from, lock, ...rest} = this.doc.get(id) ?? v
        this.commit([[`${t}/${newId()}`, {...rest, x: v.x + 30, y: v.y + 30, z: this.#z()}]])
      }},
      mine && {label: 'いちばん奥へ', run: () => patch({z: Math.min(0, ...zs) - 1})},
      t !== 'ink' && {label: v.lock ? '固定を外す' : '動かないように固定', run: () => patch({lock: !v.lock})},
      t === 'deck' && {label: '山札を消す…', danger: true, run: () => this.cards.removeDeck(id.slice(5))},
      (mine || t === 'ink') && {label: t === 'ink' ? 'この線を消す' : '消す', danger: true, disabled: !!v.lock, run: () => this.remove(id)},
    ]
  }

  // ---- 左の道具箱 ----
  #toolbar() {
    const btn = (name, label, props) => h('button', {class: 'icon-btn', title: label, 'aria-label': label, ...props}, icon(name))
    this.gridBtn = btn('grid', 'グリッドの表示・非表示（G）', {'aria-pressed': 'false', onclick: () => this.toggleGrid()})
    return h('div', {class: 'tools', role: 'toolbar', 'aria-label': '道具'},
      TOOLS.map(([t, label, key]) => btn(t, `${label}（${key}）`, {'aria-pressed': String(t === this.tool), data: {tool: t}, onclick: () => this.setTool(t)})),
      h('hr'),
      btn('deck', 'カードデッキを追加', {onclick: () => this.cards.newDeck()}),
      this.gridBtn,
      btn('back', '背景を変える', {onclick: e => this.#backMenu(e.currentTarget)}),
      h('hr'),
      btn('undo', '取り消す（Ctrl+Z）', {onclick: () => this.undo()}),
      btn('redo', 'やり直す（Ctrl+Y）', {onclick: () => this.redo()}))
  }
  #renderOptions() {
    const t = this.tool, kids = []
    const seg = (label, list, cur, set) => h('div', {class: 'seg', role: 'group', 'aria-label': label},
      list.map(([n, v]) => h('button', {'aria-pressed': String(v === cur), onclick: () => { set(v); this.#renderOptions() }}, n)))
    if (t === 'shape') kids.push(seg('形', SHAPES, this.shape, v => { this.shape = v }))
    if (['pen', 'shape', 'memo', 'token', 'die'].includes(t)) {
      const key = t === 'memo' ? 'memoColor' : 'color', cur = this[key], custom = !COLORS.includes(cur)
      const set = c => { this[key] = c; this.#renderOptions() }
      kids.push(h('div', {class: 'colors', role: 'group', 'aria-label': '色'},
        COLORS.map(c => h('button', {class: 'color', style: {background: c}, 'aria-label': `色 ${c}`, 'aria-pressed': String(c === cur), onclick: () => set(c)})),
        h('label', {class: `color custom${custom ? ' on' : ''}`, title: '好きな色', style: custom ? {background: cur} : {}},
          h('input', {type: 'color', value: cur, 'aria-label': '好きな色', onchange: e => set(e.target.value)}))))
    }
    if (t === 'pen' || t === 'shape') kids.push(seg('太さ', WIDTHS, this.width, v => { this.width = v }))
    if (t === 'shape') kids.push(seg('塗り', FILLS, this.fill, v => { this.fill = v }))
    if (t === 'erase') kids.push(seg('消しゴムの大きさ', ERASERS, this.eraseWidth, v => { this.eraseWidth = v }))
    if (t === 'die') kids.push(seg('面の数', DICE, this.dieSides, v => { this.dieSides = v }))
    this.options.hidden = !kids.length
    this.options.replaceChildren(...kids)
  }
  #zoombar() {
    const mid = f => { const r = this.stage.getBoundingClientRect(); this.zoomAt(f, r.width / 2, r.height / 2) }
    this.zoomLabel = h('span', {}, '100%')
    return h('div', {class: 'zoom'},
      h('button', {class: 'icon-btn', 'aria-label': '縮小', onclick: () => mid(1 / 1.25)}, icon('minus')), this.zoomLabel,
      h('button', {class: 'icon-btn', 'aria-label': '拡大', onclick: () => mid(1.25)}, icon('plus')),
      h('button', {class: 'icon-btn', 'aria-label': '全体を表示', title: '全体を表示（0）', onclick: () => this.fit()}, icon('fit')))
  }

  // ---- 画像にする ----
  async toPNG() {
    this.finishEdit()
    this.select(null)
    await document.fonts?.ready
    const b = this.bounds() ?? HOME, pad = 40
    const x0 = b[0] - pad, y0 = b[1] - pad, w = Math.ceil(b[2] - x0 + pad), ph = Math.ceil(b[3] - y0 + pad)
    const k = Math.min(2, 8000 / w, 8000 / ph, Math.sqrt(16e6 / (w * ph))) // ブラウザが作れる画像の大きさに収める
    const size = {width: Math.floor(w * k), height: Math.floor(ph * k)}, out = h('canvas', size), ink = h('canvas', size)
    const c = out.getContext('2d'), i = ink.getContext('2d')
    const bg = this.doc.get('bg/main'), pic = bg?.img && await this.cards.assets.blob(bg.img)
    c.fillStyle = bg?.c ?? '#fff'
    c.fillRect(0, 0, out.width, out.height)
    for (const g of [c, i]) { g.scale(k, k); g.translate(-x0, -y0) }
    if (pic) c.drawImage(await createImageBitmap(pic), bg.x, bg.y, bg.w, bg.h)
    i.lineCap = i.lineJoin = 'round'
    for (const [id, v] of this.#order()) this.#stroke(i, v, this.#path(id, v))
    const objs = [...this.els].map(([id, el]) => [typeOf(id), id, this.doc.get(id), el]).sort((p, q) => (p[2].z ?? 0) - (q[2].z ?? 0))
    for (const [t, id, v, el] of objs) if (t === 'shape') await paint(c, t, id, v, el, this.cards)
    const g = this.gridSize()
    if (g) {
      Object.assign(c, {strokeStyle: inkOn(bg?.c ?? '#ffffff') === '#ffffff' ? 'rgb(255 255 255 / .28)' : 'rgb(28 43 45 / .15)', lineWidth: 1})
      c.beginPath()
      for (let x = Math.ceil(x0 / g) * g; x < x0 + w; x += g) { c.moveTo(x, y0); c.lineTo(x, y0 + ph) }
      for (let y = Math.ceil(y0 / g) * g; y < y0 + ph; y += g) { c.moveTo(x0, y); c.lineTo(x0 + w, y) }
      c.stroke()
    }
    c.drawImage(ink, x0, y0, w, ph)
    for (const [t, id, v, el] of objs) if (t !== 'shape') await paint(c, t, id, v, el, this.cards)
    return new Promise(ok => out.toBlob(ok, 'image/png'))
  }
}
