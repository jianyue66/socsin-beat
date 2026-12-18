import type { Difficulty, Lane, NoteData } from '../shared/types'
import { prepareFlowBatch, type FlowBatch } from './music'
import type { FlowSettings } from './settings'
import { FlowTransport } from './transport'

export const FLOW_TARGET = .8
const reserve = 5
const maxRetries = 5
// shortcut: keep the latest 50 batches in memory; use disk storage if full-session export is needed.
export const maxArchiveBatches = 50

export type FlowExportBatch = { number: number; title: string; midi: Uint8Array }

export class FlowSession {
  readonly transport = new FlowTransport()
  private abort = new AbortController()
  private end = 0
  private index = 0
  private pending = false
  private generationExhausted = false
  private history: NonNullable<FlowBatch['plan']>[] = []
  private results: boolean[] = []
  private upcomingStarts: number[] = []
  private scores = new Map<number, { remaining: number; total: number; hits: number }>()
  private completed: { index: number; rate: number }[] = []
  private archive: FlowExportBatch[] = []
  private challenge: number

  constructor(private difficulty: Difficulty, private lanes: Lane[], private settings: FlowSettings,
    private append: (notes: NoteData[]) => void, private showHitRate: (rate: number) => void) {
    this.challenge = { easy: .2, normal: .5, hard: .8 }[difficulty]
  }

  record(noteId: string, hit: boolean) {
    this.results.push(hit)
    if (this.results.length > 32) this.results.shift()
    this.showHitRate(this.results.filter(Boolean).length / this.results.length)
    const index = Number(/^flow-(\d+)-/.exec(noteId)?.[1])
    const score = this.scores.get(index)
    if (!score) return
    if (hit) score.hits++
    if (--score.remaining === 0) {
      this.scores.delete(index)
      this.completed = [...this.completed, { index, rate: score.hits / score.total }]
        .sort((a, b) => a.index - b.index).slice(-5)
    }
  }

  async start(countdown: number) {
    if (!this.settings.apiKey.trim() || !this.settings.baseUrl.trim() || !this.settings.model.trim()) {
      throw new Error('请先在「LLM 设置」中填写 Base URL、模型和 API Key。')
    }
    await this.transport.unlock()
    const signal = this.abort.signal
    try {
      await this.generate()
      signal.throwIfAborted()
      this.transport.start(countdown)
    } catch (cause) {
      this.abort.abort()
      this.transport.stop()
      throw cause
    }
  }

  update(time: number, onError: (cause: unknown) => void) {
    this.transport.prune(time)
    this.upcomingStarts = this.upcomingStarts.filter((start) => start > time)
    if (!this.pending && !this.generationExhausted && this.upcomingStarts.length < reserve) {
      this.pending = true
      void this.generate().catch((cause) => {
        this.generationExhausted = true
        if (!this.abort.signal.aborted) onError(cause)
      })
        .finally(() => { this.pending = false })
    }
  }

  dispose() { this.abort.abort(); this.transport.dispose() }

  getExportBatches() { return [...this.archive] }

  private async generate() {
    const signal = this.abort.signal
    signal.throwIfAborted()
    const rates = this.completed.map(({ rate }) => rate)
    const hitRate = rates.length ? rates.reduce((sum, rate) => sum + rate, 0) / rates.length : null
    const challenge = hitRate === null ? this.challenge : Math.max(0, Math.min(1, this.challenge + (hitRate - FLOW_TARGET) * .65))
    const batch = await this.requestBatch(this.index, challenge, hitRate, rates)
    await this.enqueue(batch)
    this.challenge = challenge
  }

  private async requestBatch(index: number, challenge: number, hitRate: number | null, rates: number[]) {
    let attempts = 0
    const signal = this.abort.signal
    let cause: unknown
    while (attempts <= maxRetries) {
      signal.throwIfAborted()
      if (attempts > 0) await new Promise<void>((resolve) => {
        const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve() }
        const timer = setTimeout(finish, attempts * 500)
        signal.addEventListener('abort', finish, { once: true })
      })
      signal.throwIfAborted()
      attempts++
      try {
        return await prepareFlowBatch(this.difficulty, this.lanes, index, challenge, hitRate,
          this.history, this.settings, signal, rates)
      } catch (error) { cause = error }
    }
    signal.throwIfAborted()
    throw new Error(`本批 LLM 生成失败，已重试 ${maxRetries} 次。${cause instanceof Error ? cause.message : ''}`)
  }

  private async enqueue(batch: FlowBatch) {
    const signal = this.abort.signal
    const start = await this.transport.append(batch.music, this.end, batch.durationMs, signal, this.index ? 1900 : 0)
    signal.throwIfAborted()
    if (this.index) this.upcomingStarts.push(start)
    this.archive.push({ number: this.index + 1, title: batch.title, midi: batch.midi })
    if (this.archive.length > maxArchiveBatches) this.archive.shift()
    this.scores.set(this.index, { remaining: batch.notes.length, total: batch.notes.length, hits: 0 })
    this.append(batch.notes.map((note) => {
      const common = { id: `flow-${this.index}-${note.id}`, timeMs: start + note.timeMs }
      return note.type === 'hold' ? { ...note, ...common, endTimeMs: start + note.endTimeMs } : { ...note, ...common }
    }))
    if (batch.plan) this.history = [...this.history, batch.plan].slice(-5)
    this.end = start + batch.durationMs
    this.index++
  }
}
