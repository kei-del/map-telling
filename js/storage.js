let dbp
const db = () => dbp ??= new Promise((ok, ng) => {
  const r = indexedDB.open('chizutaku', 1)
  r.onupgradeneeded = () => { r.result.createObjectStore('rooms'); r.result.createObjectStore('assets') }
  r.onsuccess = () => ok(r.result)
  r.onerror = () => ng(r.error)
})
async function tx(store, mode, fn) {
  const d = await db()
  return new Promise((ok, ng) => {
    const t = d.transaction(store, mode)
    const req = fn(t.objectStore(store))
    t.oncomplete = () => ok(req?.result)
    t.onerror = t.onabort = () => ng(t.error)
  })
}
export const loadRoom = id => tx('rooms', 'readonly', s => s.get(id))
export const saveRoom = (id, data) => tx('rooms', 'readwrite', s => s.put(data, id))
export const getAsset = h => tx('assets', 'readonly', s => s.get(h))
export const putAsset = (h, blob) => tx('assets', 'readwrite', s => s.put(blob, h))

export async function listRooms() {
  const [keys, vals] = await Promise.all([
    tx('rooms', 'readonly', s => s.getAllKeys()), tx('rooms', 'readonly', s => s.getAll())])
  return keys.map((id, i) => ({id, ...vals[i]})).sort((a, b) => b.savedAt - a.savedAt)
}
export async function deleteRoom(id) {
  await tx('rooms', 'readwrite', s => s.delete(id))
  // どの部屋からも使われなくなった画像を消す
  const used = new Set()
  for (const r of await listRooms()) for (const [, v] of r.ops) for (const h of [v?.img, v?.back]) if (h) used.add(h)
  for (const h of await tx('assets', 'readonly', s => s.getAllKeys())) if (!used.has(h)) await tx('assets', 'readwrite', s => s.delete(h))
}
