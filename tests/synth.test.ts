import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MusicNote } from '../src/audio/midi'
import { renderDurationMs, renderSong } from '../src/audio/synth'

class MonoBuffer {
  private samples: Float32Array

  constructor(length: number) { this.samples = new Float32Array(length) }

  getChannelData() { return this.samples }
}

class FakeOfflineContext {
  destination = {}
  private stems: MonoBuffer[] = []

  constructor(_channels: number, readonly length: number) {}

  createBuffer(_channels: number, length: number) { return new MonoBuffer(length) }

  createBufferSource() {
    const source = {
      buffer: undefined as MonoBuffer | undefined,
      connect: vi.fn(),
      start: () => { if (source.buffer) this.stems.push(source.buffer) },
    }
    return source
  }

  async startRendering() {
    const buffer = new MonoBuffer(this.length)
    const mix = buffer.getChannelData()
    for (const stem of this.stems) {
      const samples = stem.getChannelData()
      for (let i = 0; i < mix.length; i++) mix[i] += samples[i]
    }
    return buffer
  }
}

const note: MusicNote = { startMs: 60, endMs: 200, pitch: 60, velocity: 110, channel: 0, program: 0 }

beforeEach(() => vi.stubGlobal('OfflineAudioContext', FakeOfflineContext))
afterEach(() => vi.unstubAllGlobals())

it('places audible MIDI notes at their timestamps and keeps their release tails', async () => {
  const samples = (await renderSong([note], 500)).getChannelData(0)
  expect(samples).toHaveLength(16000)
  expect(samples.slice(0, 1920).every((value) => value === 0)).toBe(true)
  expect(samples.slice(1920, 6400).some((value) => Math.abs(value) > .02)).toBe(true)
  expect(samples.slice(6400, 9000).some((value) => Math.abs(value) > .001)).toBe(true)
  expect(samples.slice(9280).every((value) => value === 0)).toBe(true)
})

it('varies timbre by program and MIDI drum pitch', async () => {
  const render = async (notes: MusicNote[]) => (await renderSong(notes, 500)).getChannelData(0).slice(1920, 2240)
  const piano = await render([note])
  expect(await render([{ ...note, program: 5 }])).not.toEqual(piano)
  expect(await render([{ ...note, program: 81 }])).not.toEqual(piano)
  const kick = await render([{ ...note, channel: 9, pitch: 36 }])
  expect(await render([{ ...note, channel: 9, pitch: 42 }])).not.toEqual(kick)
})

it('normalizes a dense mix without clipping', async () => {
  const buffer = await renderSong(Array.from({ length: 32 }, () => note), 500)
  const peak = buffer.getChannelData(0).reduce((max, sample) => Math.max(max, Math.abs(sample)), 0)
  expect(peak).toBeCloseTo(.92, 5)
})

it('shares the rendered tail duration with callers', () => {
  expect(renderDurationMs([note], 0)).toBe(290)
  expect(renderDurationMs([note], 500)).toBe(500)
})

it('uses the same rounded duration for the offline buffer', async () => {
  const samples = (await renderSong([note], 0)).getChannelData(0)
  expect(samples).toHaveLength(renderDurationMs([note]) * 32)
})
