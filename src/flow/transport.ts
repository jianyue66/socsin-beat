import { renderSong } from '../audio/synth'
import type { MusicNote } from '../audio/midi'

export class FlowTransport {
  private context: AudioContext
  private origin: number | null = null
  private frozen = 0
  private generation = 0
  private entries: { start: number; duration: number; buffer: AudioBuffer; source?: AudioBufferSourceNode }[] = []

  constructor() {
    const Constructor = globalThis.AudioContext ??
      (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Constructor) throw new Error('MIDI playback requires a browser with Web Audio (AudioContext).')
    this.context = new Constructor()
  }

  unlock() { return this.context.resume() }

  start(countdown: number) {
    this.frozen = -countdown
    this.play()
  }

  async append(music: MusicNote[], earliest: number, duration: number, signal: AbortSignal, lead: number) {
    let buffer: AudioBuffer
    try {
      buffer = await renderSong(music, duration)
    } catch (cause) {
      throw this.audioError('音频合成失败', cause)
    }
    signal.throwIfAborted()
    const start = Math.max(earliest, this.getTimeMs() + lead)
    const entry = { start, duration, buffer }
    try {
      this.entries.push(entry)
      this.schedule(entry)
    } catch (cause) {
      this.entries = this.entries.filter((candidate) => candidate !== entry)
      throw this.audioError('音频排程失败', cause)
    }
    return start
  }

  getTimeMs() { return this.origin === null ? this.frozen : (this.context.currentTime - this.origin) * 1000 }

  beatAt(time: number, beatsPerBatch: number) {
    const entry = this.entries.find(({ start, duration }) => time >= start && time < start + duration)
    return entry ? (time - entry.start) * beatsPerBatch / entry.duration : null
  }

  prune(time: number) {
    this.entries = this.entries.filter((entry) =>
      entry.start + Math.max(entry.duration, entry.buffer.duration * 1000) > time)
  }

  pause() {
    this.generation++
    this.frozen = this.getTimeMs()
    this.origin = null
    for (const entry of this.entries) {
      if (!entry.source) continue
      entry.source.onended = null
      entry.source.stop()
      entry.source.disconnect()
      entry.source = undefined
    }
    return this.frozen
  }

  async resume() {
    const generation = ++this.generation
    await this.unlock()
    if (this.generation === generation) this.play()
  }
  stop() { this.pause(); this.entries = [] }
  dispose() { this.stop(); void this.context.close().catch(() => {}) }

  private play() {
    this.origin = this.context.currentTime - this.frozen / 1000
    const started: { entry: FlowTransport['entries'][number]; source: AudioBufferSourceNode }[] = []
    try {
      for (const entry of this.entries) this.schedule(entry, started)
    } catch (cause) {
      for (const { entry, source } of started) {
        source.onended = null
        try { source.stop() } catch { /* already stopped */ }
        try { source.disconnect() } catch { /* already disconnected */ }
        if (entry.source === source) entry.source = undefined
      }
      this.origin = null
      throw this.audioError('音频排程失败', cause)
    }
  }

  private schedule(entry: FlowTransport['entries'][number], started?: { entry: FlowTransport['entries'][number]; source: AudioBufferSourceNode }[]) {
    if (this.origin === null) return
    const time = this.getTimeMs()
    const offset = Math.max(0, time - entry.start)
    const audioDuration = entry.buffer.duration * 1000
    if (offset >= audioDuration) return
    const source = this.context.createBufferSource()
    try {
      source.buffer = entry.buffer
      source.connect(this.context.destination)
      source.onended = () => { source.disconnect(); entry.source = undefined }
      source.start(Math.max(this.context.currentTime, this.origin + entry.start / 1000), offset / 1000,
        (audioDuration - offset) / 1000)
      entry.source = source
      started?.push({ entry, source })
    } catch (cause) {
      source.disconnect()
      throw cause
    }
  }

  private audioError(kind: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    const error = new Error(`心流${kind}：${detail}`)
    ;(error as Error & { cause?: unknown }).cause = cause
    return error
  }
}
