import { maxMidiBytes, readImportedMidi } from '../audio/midi'

export const storageKey = 'neon-beat:imported-levels:v1'
const nextIdKey = `${storageKey}:next-id`
const lockName = `${storageKey}:lock`
export const maxImportedLevels = 8
const maxEncodedLength = Math.ceil(maxMidiBytes / 3) * 4
type StoredMidi = { id: string; title: string; encoded: string }

function toLevel(record: StoredMidi, bytes: Uint8Array) {
  return { ...readImportedMidi(bytes, record.id), id: record.id, title: record.title, subtitle: '外部 MIDI' }
}

export type ImportedLevel = { record: StoredMidi; level: ReturnType<typeof toLevel> }

export function loadImportedLevels(): ImportedLevel[] {
  return readImportedLevels(false)
}

function readImportedLevels(forWrite: boolean): ImportedLevel[] {
  try {
    const raw = localStorage.getItem(storageKey)
    if (raw === null) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('Invalid library')
    const seen = new Set<string>()
    const levels = parsed.flatMap((item) => {
      if (!item || typeof item.id !== 'string' || !/^imported-[1-9]\d*$/.test(item.id) || seen.has(item.id) ||
          typeof item.title !== 'string' || !item.title.trim() || item.title.length > 80 ||
          typeof item.encoded !== 'string' || item.encoded.length > maxEncodedLength) return []
      const record: StoredMidi = { id: item.id, title: item.title, encoded: item.encoded }
      try {
        const bytes = Uint8Array.from(atob(record.encoded), (character) => character.charCodeAt(0))
        const level = toLevel(record, bytes)
        seen.add(record.id)
        return [{ record, level }]
      } catch { return [] }
    })
    if (forWrite && levels.length !== parsed.length) throw new Error('Incomplete library')
    return levels
  } catch {
    if (forWrite) throw new Error('无法完整读取已导入的关卡，本次更改未保存。')
    return []
  }
}

function createImportedLevelWithId(name: string, bytes: Uint8Array, id: string): ImportedLevel {
  const title = name.trim().replace(/\.midi?$/i, '').trim().slice(0, 80) || '未命名 MIDI'
  const record = { id, title, encoded: '' }
  const level = toLevel(record, bytes)
  record.encoded = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
  return { record, level }
}

type StorageOperation<T> = () => T | Promise<T>

async function withStorageLock<T>(operation: StorageOperation<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (locks) return locks.request(lockName, operation)
  // shortcut: no cross-tab lock primitive, so only same-task writes are serialized; use Web Locks when true concurrency matters.
  const previous = fallbackLock
  let release!: () => void
  fallbackLock = new Promise<void>((resolve) => { release = resolve })
  await previous
  try { return await operation() } finally { release() }
}

let fallbackLock = Promise.resolve()

function writeRecords(records: StoredMidi[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(records))
  } catch {
    throw new Error('无法保存关卡。请检查浏览器存储权限或剩余空间。')
  }
}

export async function importLevel(name: string, bytes: Uint8Array): Promise<{ item: ImportedLevel; items: ImportedLevel[] }> {
  return withStorageLock(() => {
    const items = readImportedLevels(true)
    if (items.length >= maxImportedLevels) throw new Error(`最多只能导入 ${maxImportedLevels} 个关卡。`)
    let nextId = Number(localStorage.getItem(nextIdKey))
    if (!Number.isSafeInteger(nextId) || nextId < 1) nextId = 1
    nextId = Math.max(nextId, ...items.map(({ record }) => Number(record.id.slice(9)) + 1))
    const item = createImportedLevelWithId(name, bytes, `imported-${nextId}`)
    const next = [...items, item]
    try { localStorage.setItem(nextIdKey, String(nextId + 1)) }
    catch { throw new Error('无法保存关卡。请检查浏览器存储权限或剩余空间。') }
    writeRecords(next.map(({ record }) => record))
    return { item, items: next }
  })
}

export async function removeImportedLevel(id: string): Promise<ImportedLevel[]> {
  return withStorageLock(() => {
    const items = readImportedLevels(true)
    const next = items.filter(({ record }) => record.id !== id)
    if (next.length !== items.length) writeRecords(next.map(({ record }) => record))
    return next
  })
}

export function readMidiFile(file: File): Promise<Uint8Array> {
  if (file.size > maxMidiBytes) return Promise.reject(new Error(`MIDI 文件不能超过 ${maxMidiBytes / 1024} KB。`))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = reader.onabort = () => reject(new Error('无法读取 MIDI 文件。'))
    reader.readAsArrayBuffer(file)
  })
}
