// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import { writeMidi } from 'midi-file'
import { importLevel, loadImportedLevels, removeImportedLevel } from '../src/shared/importedLevels'

const midi = Uint8Array.from(writeMidi({
  header: { format: 0, numTracks: 1, ticksPerBeat: 480 },
  tracks: [[
    { type: 'noteOn', deltaTime: 0, channel: 0, noteNumber: 60, velocity: 100 },
    { type: 'noteOff', deltaTime: 480, channel: 0, noteNumber: 60, velocity: 0 },
    { type: 'endOfTrack', deltaTime: 0 },
  ]],
}))

beforeEach(() => localStorage.clear())

it('preserves both imports and does not resurrect deleted records', async () => {
  const [a, b] = await Promise.all([importLevel('A.mid', midi), importLevel('B.mid', midi)])
  expect(loadImportedLevels().map(({ level }) => level.title)).toEqual(['A', 'B'])
  await removeImportedLevel(a.item.record.id)
  const c = await importLevel('C.mid', midi)
  expect(c.item.record.id).not.toBe(a.item.record.id)
  await removeImportedLevel(a.item.record.id)
  expect(loadImportedLevels().map(({ record }) => record.id)).toEqual([b.item.record.id, c.item.record.id])
})

it('does not overwrite the saved library when a write fails', async () => {
  await importLevel('A.mid', midi)
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage denied') })
  try { await expect(importLevel('B.mid', midi)).rejects.toThrow('无法保存关卡') }
  finally { write.mockRestore() }
  expect(loadImportedLevels().map(({ level }) => level.title)).toEqual(['A'])
})
