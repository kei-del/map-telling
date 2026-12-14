export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'style') Object.assign(el.style, v)
    else if (k === 'data') Object.assign(el.dataset, v)
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  el.append(...kids.flat(9).filter(x => x !== null && x !== undefined && x !== false))
  return el
}

const ICONS = {
  select: 'M6 3l13 9-6 1-3 6z',
  pen: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  erase: 'M9 19l-5-5 9-9 6 6-8 8zM8 10l6 6M9 19h11',
  shape: 'M8 3a5 5 0 100 10A5 5 0 008 3zM12 12h9v9h-9zM17 3l4 6h-8z',
  memo: 'M5 4h14v11l-5 5H5zM5 8h14M14 20v-5h5M8 12h6',
  deck: 'M4 8l9-3 4 12-9 3zM13 5h6v12h-2M9 11v4M7 13h4',
  grid: 'M4 4h16v16H4zM4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16',
  back: 'M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9h.01',
  token: 'M12 21s-6-6-6-11a6 6 0 0112 0c0 5-6 11-6 11zM12 12a2 2 0 100-4 2 2 0 000 4z',
  die: 'M5 5h14v14H5zM9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01',
  undo: 'M9 5L4 10l5 5M4 10h10a5 5 0 010 10h-3',
  redo: 'M15 5l5 5-5 5M20 10H10a5 5 0 000 10h3',
  link: 'M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  menu: 'M5 7h14M5 12h14M5 17h14',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
}
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const s = document.createElementNS(ns, 'svg')
  s.setAttribute('viewBox', '0 0 24 24')
  s.setAttribute('aria-hidden', 'true')
  s.classList.add('icon')
  const p = document.createElementNS(ns, 'path')
  p.setAttribute('d', ICONS[name])
  s.append(p)
  return s
}

export function toast(msg, ms = 4200, cls = '') {
  const el = h('div', {class: `toast ${cls}`}, msg)
  const box = document.getElementById('toasts')
  box.append(el)
  while (box.children.length > 4) box.firstChild.remove()
  if (box.showPopover) { // 開いている窓より手前に出す
    box.popover = 'manual'
    if (box.matches(':popover-open')) box.hidePopover()
    box.showPopover()
  }
  setTimeout(() => el.remove(), ms)
}

export function dialog(title, body, {wide = false, onclose} = {}) {
  const d = h('dialog', {class: wide ? 'wide' : ''},
    h('header', {}, h('h2', {}, title),
      h('button', {class: 'icon-btn', 'aria-label': '閉じる', onclick: () => d.close()}, icon('close'))),
    h('div', {class: 'dialog-body'}, body))
  d.addEventListener('pointerdown', e => { if (e.target === d) d.close() })
  d.addEventListener('close', () => { d.remove(); onclose?.() })
  document.body.append(d)
  d.showModal()
  return d
}

export function confirmBox(title, text, yes, danger = false) {
  return new Promise(ok => {
    let ans = false
    const d = dialog(title, [h('p', {}, text), h('div', {class: 'actions'},
      h('button', {onclick: () => d.close()}, 'やめる'),
      h('button', {class: danger ? 'danger' : 'primary', onclick: () => { ans = true; d.close() }}, yes))],
    {onclose: () => ok(ans)})
  })
}

export function askText(title, value, maxLength) {
  return new Promise(ok => {
    let ans = null
    const input = h('input', {value, maxLength, 'aria-label': title})
    const d = dialog(title, h('form', {onsubmit: e => { e.preventDefault(); ans = input.value.trim(); d.close() }},
      h('div', {class: 'field'}, input), h('div', {class: 'actions'}, h('button', {class: 'primary'}, '決める'))), {onclose: () => ok(ans)})
    input.select()
  })
}

// 右クリックのメニュー。items の要素は次のどれか（偽の値は飛ばす）
//   '-'  区切り / {title} 見出し / {label, run, danger, disabled} 項目
//   {row, options: [[名前, 値]], cur, set} 選択肢の並び / {select, options: [数], cur, set} プルダウン / {colors, cur, set} 色
let closeMenu = null
export function contextMenu(x, y, items) {
  closeMenu?.()
  items = items.filter(Boolean).filter((it, i, a) => it !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'))
  const el = h('div', {class: 'menu', role: 'menu'})
  const close = closeMenu = () => {
    if (closeMenu !== close) return
    closeMenu = null
    window.removeEventListener('pointerdown', outside, true)
    window.removeEventListener('keydown', keys, true)
    window.removeEventListener('resize', close)
    window.removeEventListener('wheel', wheel, true)
    el.remove()
  }
  const pick = fn => () => { close(); fn() }
  const outside = e => {
    if (el.contains(e.target)) return
    close()
    if (e.button === 0 && e.target.closest?.('.stage')) { e.stopPropagation(); e.preventDefault() } // 閉じるための一押しで線を描かない
  }
  const wheel = e => { if (!el.contains(e.target)) close() }
  const keys = e => {
    if (e.target.tagName === 'SELECT' && e.key !== 'Escape') return // プルダウンの中の移動はブラウザに任せる
    const list = [...el.querySelectorAll('button:not(:disabled)')], i = list.indexOf(document.activeElement)
    if (e.key === 'Escape' || e.key === 'Tab') close()
    else if (e.key === 'ArrowDown') list[(i + 1) % list.length]?.focus()
    else if (e.key === 'ArrowUp') list[(i - 1 + list.length) % list.length]?.focus()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  el.append(...items.map(it => {
    if (it === '-') return h('hr')
    if (it.title) return h('div', {class: 'menu-title'}, it.title)
    if (it.row) return h('div', {class: 'menu-row'}, h('span', {}, it.row), h('div', {class: 'seg'}, it.options.map(([n, v]) =>
      h('button', {'aria-pressed': String(v === it.cur), onclick: pick(() => it.set(v))}, n))))
    if (it.select) return h('label', {class: 'menu-row'}, h('span', {}, it.select), h('select', {onchange: e => { const v = Number(e.target.value); close(); it.set(v) }},
      it.options.map(v => h('option', {value: v, selected: v === it.cur}, String(v)))))
    if (it.colors) return h('div', {class: 'menu-row colors'}, it.colors.map(c =>
      h('button', {class: 'color', style: {background: c}, 'aria-label': `色 ${c}`, 'aria-pressed': String(c === it.cur), onclick: pick(() => it.set(c))})),
      h('label', {class: 'color custom', title: '好きな色'}, h('input', {type: 'color', value: it.cur, 'aria-label': '好きな色', onchange: e => { const c = e.target.value; close(); it.set(c) }})))
    return h('button', {class: `menu-item${it.danger ? ' danger' : ''}`, role: 'menuitem', disabled: it.disabled, onclick: pick(it.run)}, it.label)
  }))
  document.body.append(el)
  const r = el.getBoundingClientRect()
  el.style.left = `${Math.max(6, Math.min(x, innerWidth - r.width - 6))}px`
  el.style.top = `${Math.max(6, Math.min(y, innerHeight - r.height - 6))}px`
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('keydown', keys, true)
  window.addEventListener('resize', close)
  window.addEventListener('wheel', wheel, true)
}

export const pickFiles = (accept, multiple = false) => new Promise(ok => {
  const i = h('input', {type: 'file', accept, multiple, hidden: true})
  i.addEventListener('change', () => { ok([...i.files]); i.remove() })
  i.addEventListener('cancel', () => { ok([]); i.remove() })
  document.body.append(i)
  i.click()
})

export function download(blob, name) {
  const a = h('a', {href: URL.createObjectURL(blob), download: name})
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

export const stamp = () => {
  const d = new Date(), p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
}
