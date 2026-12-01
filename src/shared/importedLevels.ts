import { maxMidiBytes, readImportedMidi } from '../audio/midi'

const storageKey = 'neon-beat:imported-levels:v1'
export const maxImportedLevels = 8
const maxEncodedLength = Math.ceil(maxMidiBytes / 3) * 4
type StoredMidi = { id: string; title: string; encoded: string }

function toLevel(record: StoredMidi, bytes: Uint8Array) {
  return { ...readImportedMidi(bytes, record.id), id: record.id, title: record.title, subtitle: '外部 MIDI' }
}

export type ImportedLevel = { record: StoredMidi; level: ReturnType<typeof toLevel> }

export function loadImportedLevels(): ImportedLevel[] {
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    return parsed.flatMap((item) => {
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
  } catch { return [] }
}

export function createImportedLevel(name: string, bytes: Uint8Array, existing: ImportedLevel[]): ImportedLevel {
  const used = new Set(existing.map(({ record }) => record.id))
  let index = 1
  while (used.has(`imported-${index}`)) index++
  const id = `imported-${index}`
  const title = name.trim().replace(/\.midi?$/i, '').trim().slice(0, 80) || '未命名 MIDI'
  const record = { id, title, encoded: '' }
  const level = toLevel(record, bytes)
  record.encoded = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
  return { record, level }
}

export function saveImportedLevels(items: ImportedLevel[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(items.map(({ record }) => record)))
  } catch {
    throw new Error('无法保存关卡。请检查浏览器存储权限或剩余空间。')
  }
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
