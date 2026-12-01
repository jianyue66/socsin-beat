import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MidiTransport } from '../src/audio/MidiTransport'
import type { MusicNote } from '../src/audio/midi'
import { renderSong } from '../src/audio/synth'

vi.mock('../src/audio/synth', () => ({ renderSong: vi.fn() }))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

class FakeSource {
  buffer?: AudioBuffer
  onended: (() => void) | null = null
  connect = vi.fn()
  disconnect = vi.fn()
  start = vi.fn()
  stop = vi.fn()
}

class FakeContext {
  static instance: FakeContext
  currentTime = 10
  destination = {}
  sources: FakeSource[] = []
  resume = vi.fn(() => Promise.resolve())
  close = vi.fn(() => Promise.resolve())

  constructor() { FakeContext.instance = this }

  createBufferSource() {
    const source = new FakeSource()
    this.sources.push(source)
    return source
  }
}

const buffer = { duration: 2 } as AudioBuffer
const notes: MusicNote[] = [{ startMs: 0, endMs: 900, pitch: 60, velocity: 100, channel: 0, program: 0 }]

describe('MIDI transport', () => {
  beforeEach(() => {
    vi.stubGlobal('AudioContext', FakeContext)
    vi.mocked(renderSong).mockReset().mockResolvedValue(buffer)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('unlocks synchronously and starts countdown only after offline rendering', async () => {
    const render = deferred<AudioBuffer>()
    vi.mocked(renderSong).mockReturnValueOnce(render.promise)
    const transport = new MidiTransport()
    const pending = transport.start(notes, 2000, 1200)
    const context = FakeContext.instance
    expect(context.resume).toHaveBeenCalledOnce()
    context.currentTime = 20
    expect(transport.getTimeMs()).toBe(-1200)
    expect(context.sources).toHaveLength(0)
    render.resolve(buffer)
    await pending
    expect(context.sources[0].start).toHaveBeenCalledWith(21.2, 0)
    context.currentTime = 21.5
    expect(transport.getTimeMs()).toBeCloseTo(300)
  })

  it('pauses and resumes from both countdown and playback time', async () => {
    const transport = new MidiTransport()
    await transport.start(notes, 2000, 1000)
    const context = FakeContext.instance
    context.currentTime = 10.25
    expect(transport.pause()).toBe(-750)
    expect(context.sources[0].stop).toHaveBeenCalledOnce()
    context.currentTime = 20
    expect(transport.getTimeMs()).toBe(-750)
    const resume = transport.resume()
    expect(context.resume).toHaveBeenCalledTimes(2)
    await resume
    expect(context.sources[1].start).toHaveBeenCalledWith(20.75, 0)
    context.currentTime = 21.25
    expect(transport.pause()).toBe(500)
    context.currentTime = 30
    await transport.resume()
    expect(context.sources[2].start).toHaveBeenCalledWith(30, .5)
    context.currentTime = 30.5
    expect(transport.getTimeMs()).toBe(1000)
  })

  it('cancels pending starts and resumes, sharing offline renders across restarts', async () => {
    const render = deferred<AudioBuffer>()
    vi.mocked(renderSong).mockReturnValueOnce(render.promise)
    const transport = new MidiTransport()
    const first = transport.start(notes, 2000, 1000)
    const context = FakeContext.instance
    transport.stop()
    const second = transport.start(notes, 2000, 500)
    render.resolve(buffer)
    await Promise.all([first, second])
    expect(context.sources).toHaveLength(1)
    expect(context.sources[0].start).toHaveBeenCalledWith(10.5, 0)
    expect(renderSong).toHaveBeenCalledOnce()
    transport.pause()
    const unlock = deferred<void>()
    context.resume.mockReturnValueOnce(unlock.promise)
    const pending = transport.resume()
    transport.stop()
    unlock.resolve(undefined)
    await pending
    expect(context.sources).toHaveLength(1)
    expect(context.close).not.toHaveBeenCalled()
    expect(transport.getTimeMs()).toBe(0)
    transport.dispose()
    expect(context.close).toHaveBeenCalledOnce()
  })

  it('evicts failed renders and reports unsupported Web Audio at start', async () => {
    vi.mocked(renderSong).mockRejectedValueOnce(new Error('render failed'))
    const transport = new MidiTransport()
    await expect(transport.start(notes, 2000, 0)).rejects.toThrow('render failed')
    await expect(transport.start(notes, 2000, 0)).resolves.toBeUndefined()
    expect(renderSong).toHaveBeenCalledTimes(2)
    vi.stubGlobal('AudioContext', undefined)
    await expect(new MidiTransport().start(notes, 2000, 0)).rejects.toThrow('Web Audio (AudioContext)')
  })
})
