export function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '')
  const sep = !text.split('\n', 1)[0].includes(',') && text.split('\n', 1)[0].includes('\t') ? '\t' : ','
  const rows = []
  let row = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (text[i + 1] === '"') { cell += '"'; i++ }
      else quoted = false
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.map(r => r.map(c => c.replace(/\r\n?/g, '\n').trim())).filter(r => r.some(c => c !== ''))
}

export const toCSV = rows => '\uFEFF' + rows.map(r => r.map(c => {
  c = String(c ?? '')
  return /[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c
}).join(',')).join('\r\n') + '\r\n'

// Excel が保存する Shift_JIS にも対応する
export function decodeText(buf) {
  const b = new Uint8Array(buf)
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf)
  try { return new TextDecoder('utf-8', {fatal: true}).decode(buf) }
  catch { return new TextDecoder('shift_jis').decode(buf) }
}

const HEAD = {
  id: ['id', '番号', '記号'],
  g: ['グループ', 'スート', '季節', '種類', 'group', 'suit'],
  name: ['名前', 'カード', 'カード名', '札', '題', 'タイトル', 'name', 'card', 'title'],
  text: ['本文', 'テキスト', '文章', '内容', '説明', 'text', 'body', 'description'],
  img: ['画像', '画像ファイル', 'image', 'img'],
  count: ['枚数', 'count', 'qty'],
}

// CSV の行を {id?, g?, name?, text?, img?, count?} に直す。列がなければ undefined。
export function readCardRows(rows) {
  if (!rows.length) return []
  const cols = rows[0].map(c => {
    const k = c.normalize('NFKC').toLowerCase().trim()
    return Object.keys(HEAD).find(key => HEAD[key].includes(k))
  })
  const hasHead = cols.some(Boolean) && (cols.includes('id') || cols.includes('name') || cols.includes('text'))
  const use = hasHead ? cols : rows[0].length === 1 ? ['text'] : ['name', 'text']
  return (hasHead ? rows.slice(1) : rows).map(r => {
    const o = {}
    use.forEach((k, i) => { if (k) o[k] = r[i] ?? '' })
    return o
  })
}
