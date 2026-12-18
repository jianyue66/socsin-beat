import { expect, it } from 'vitest'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { makeFlowDownload } from '../src/flow/export'

it('preserves MIDI bytes and packages multiple named batches in one download', () => {
  const first = { number: 1, title: '星/轨', midi: Uint8Array.of(1, 2) }
  const second = { number: 2, title: '星/轨', midi: Uint8Array.of(3, 4) }
  expect(makeFlowDownload([first])).toEqual({ filename: '01-星_轨.mid', bytes: first.midi, type: 'audio/midi' })
  const archive = makeFlowDownload([first, second])
  expect(archive.filename).toBe('心流音乐.zip')
  expect(unzipSync(archive.bytes)).toEqual({ '01-星_轨.mid': first.midi, '02-星_轨.mid': second.midi })
})
