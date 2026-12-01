import type { MusicNote } from './midi'
import { renderSong } from './synth'

export interface SongTransport {
  start(notes: MusicNote[], durationMs: number, countdownMs: number): Promise<void>
  getTimeMs(): number
  pause(): number
  resume(): Promise<void>
  stop(): void
  dispose(): void
}

export class MidiTransport implements SongTransport {
  private context: AudioContext | undefined
  private source: AudioBufferSourceNode | undefined
  private runningSince: number | undefined
  private frozenMs = 0
  private generation = 0
  private disposed = false
  private pendingBuffer: Promise<AudioBuffer> | undefined
  private cache = new WeakMap<MusicNote[], { durationMs: number; buffer: Promise<AudioBuffer> }>()

  async start(notes: MusicNote[], durationMs: number, countdownMs: number): Promise<void> {
    this.stop()
    const generation = this.generation
    try {
      const context = this.getContext()
      this.frozenMs = -Math.max(0, countdownMs)
      // This call must run in the initiating user gesture, not after rendering.
      const unlocked = context.resume()
      this.pendingBuffer = this.getBuffer(notes, Math.max(0, durationMs))
      const [, buffer] = await Promise.all([unlocked, this.pendingBuffer])
      if (generation === this.generation) this.play(context, buffer)
    } catch (error) {
      if (generation !== this.generation) return
      this.stop()
      throw error
    }
  }

  getTimeMs(): number {
    return this.runningSince === undefined || !this.context
      ? this.frozenMs
      : (this.context.currentTime - this.runningSince) * 1000 + this.frozenMs
  }

  pause(): number {
    this.generation++
    this.frozenMs = this.getTimeMs()
    this.runningSince = undefined
    this.stopSource()
    return this.frozenMs
  }

  async resume(): Promise<void> {
    const context = this.context
    if (!context || !this.pendingBuffer || this.runningSince !== undefined) return
    const generation = ++this.generation
    try {
      const [, buffer] = await Promise.all([context.resume(), this.pendingBuffer])
      if (generation === this.generation) this.play(context, buffer)
    } catch (error) {
      if (generation === this.generation) throw error
    }
  }

  stop(): void {
    this.generation++
    this.runningSince = undefined
    this.frozenMs = 0
    this.pendingBuffer = undefined
    this.stopSource()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stop()
    this.cache = new WeakMap()
    const context = this.context
    this.context = undefined
    if (context && context.state !== 'closed') void context.close().catch(() => {})
  }

  private getContext(): AudioContext {
    if (this.disposed) throw new Error('This MIDI transport has been disposed.')
    if (this.context) return this.context
    const Constructor = globalThis.AudioContext ??
      (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Constructor) throw new Error('MIDI playback requires a browser with Web Audio (AudioContext).')
    this.context = new Constructor()
    return this.context
  }

  private getBuffer(notes: MusicNote[], durationMs: number): Promise<AudioBuffer> {
    const cached = this.cache.get(notes)
    if (cached && cached.durationMs >= durationMs) return cached.buffer
    const buffer = renderSong(notes, durationMs)
    const entry = { durationMs, buffer }
    this.cache.set(notes, entry)
    void buffer.catch(() => {
      if (this.cache.get(notes) === entry) this.cache.delete(notes)
    })
    return buffer
  }

  private play(context: AudioContext, buffer: AudioBuffer): void {
    const now = context.currentTime
    const offset = Math.max(0, this.frozenMs / 1000)
    if (offset < buffer.duration) {
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = () => {
        if (this.source !== source) return
        this.source = undefined
        source.disconnect()
      }
      try {
        source.start(now + Math.max(0, -this.frozenMs / 1000), offset)
      } catch (error) {
        source.disconnect()
        throw error
      }
      this.source = source
    }
    // The game may have judgment windows after the buffer ends. Keep the
    // clock moving until it stops the transport explicitly.
    this.runningSince = now
  }

  private stopSource(): void {
    const source = this.source
    if (!source) return
    this.source = undefined
    source.onended = null
    source.stop()
    source.disconnect()
  }
}
