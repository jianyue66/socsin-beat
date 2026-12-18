import { afterEach, expect, it, vi } from 'vitest'
import { FlowTransport } from '../src/flow/transport'

vi.mock('../src/audio/synth', () => ({ renderSong: vi.fn(async (_music: unknown, duration: number) => ({ duration: duration / 1000 })) }))
afterEach(() => vi.unstubAllGlobals())

it('schedules batches on one timeline and resumes the current batch at its frozen offset', async () => {
  const start = vi.fn()
  const clock = {
    currentTime: 10,
    resume: async () => {},
    close: async () => {},
    destination: {},
    createBufferSource: () => ({ start, stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }),
  }
  vi.stubGlobal('AudioContext', function () { return clock })
  const transport = new FlowTransport()
  const { signal } = new AbortController()
  await transport.append([], 0, 15000, signal, 0)
  transport.start(2000)
  await transport.append([], 15000, 18000, signal, 1900)
  expect(start.mock.calls).toEqual([[12, 0, 15], [27, 0, 18]])
  clock.currentTime = 16
  expect(transport.pause()).toBe(4000)
  clock.currentTime = 20
  await transport.resume()
  expect(start.mock.calls.slice(2)).toEqual([[20, 4, 11], [31, 0, 18]])
  transport.dispose()
})

it('rolls back sources when a later source cannot start and keeps the clock frozen', async () => {
  const starts: ReturnType<typeof vi.fn>[] = []
  const sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = []
  let fail = false
  const clock = {
    currentTime: 10,
    resume: async () => {},
    close: async () => {},
    destination: {},
    createBufferSource: () => {
      const index = sources.length
      const source = { start: vi.fn(() => { if (fail && index === 3) throw new Error('start failed') }), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }
      starts.push(source.start)
      sources.push(source)
      return source
    },
  }
  vi.stubGlobal('AudioContext', function () { return clock })
  const transport = new FlowTransport()
  const { signal } = new AbortController()
  await transport.append([], 0, 1000, signal, 0)
  await transport.append([], 1000, 1000, signal, 0)
  transport.start(500)
  expect(starts).toHaveLength(2)
  transport.pause()
  fail = true
  await expect(transport.resume()).rejects.toThrow('心流音频排程失败')
  expect(sources[2].stop).toHaveBeenCalledOnce()
  expect(transport.getTimeMs()).toBe(-500)
  transport.dispose()
})

it('keeps the nominal 32-beat timeline while pruning and resuming by buffer tail', async () => {
  const start = vi.fn()
  const clock = {
    currentTime: 10,
    resume: async () => {},
    close: async () => {},
    destination: {},
    createBufferSource: () => ({ start, stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }),
  }
  vi.stubGlobal('AudioContext', function () { return clock })
  const { renderSong } = await import('../src/audio/synth')
  vi.mocked(renderSong).mockResolvedValueOnce({ duration: 16 } as AudioBuffer)
  const transport = new FlowTransport()
  const { signal } = new AbortController()
  await transport.append([], 0, 15000, signal, 0)
  transport.start(0)
  expect(start).toHaveBeenCalledWith(10, 0, 16)
  transport.prune(15000)
  expect(transport.beatAt(14999, 32)).toBeCloseTo(31.997866, 5)
  expect(transport.beatAt(15000, 32)).toBeNull()
  clock.currentTime = 12
  expect(transport.pause()).toBe(2000)
  clock.currentTime = 20
  await transport.resume()
  expect(start).toHaveBeenLastCalledWith(20, 2, 14)
  transport.dispose()
})

it('uses the WebKit AudioContext fallback', async () => {
  const clock = { currentTime: 0, resume: async () => {}, close: async () => {}, destination: {}, createBufferSource: () => ({}) }
  vi.stubGlobal('AudioContext', undefined)
  vi.stubGlobal('webkitAudioContext', function () { return clock })
  const transport = new FlowTransport()
  await expect(transport.unlock()).resolves.toBeUndefined()
  transport.dispose()
})
