import { writeMidi, type MidiEvent } from 'midi-file'
import { z } from 'zod'
import { chartTracks, readSongMidi, type MusicNote } from '../audio/midi'
import type { Difficulty, Lane, NoteData } from '../shared/types'

const ppq = 480
const stepTicks = ppq / 4
const barSteps = 16
export const FLOW_BATCH_BARS = 8
const barCount = FLOW_BATCH_BARS
const batchTicks = barCount * barSteps * stepTicks
const difficulties = ['easy', 'normal', 'hard'] as const
const scales = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
}
const chordPattern = /^([A-G])([#b]?)(maj7|m7|dim|m|7)?$(?!\s)/
const planSchema = z.object({
  key: z.string().regex(/^[A-G][#b]?$(?!\s)/),
  scale: z.enum(['major', 'minor', 'dorian', 'phrygian', 'mixolydian']),
  mood: z.string().min(1).max(40),
  title: z.string().trim().min(1).max(48).optional(),
  bars: z.array(z.object({
    chord: z.string().regex(chordPattern),
    density: z.number().min(0).max(1),
    rhythm: z.enum(['steady', 'syncopated', 'sparse', 'burst']),
    holdRatio: z.number().min(0).max(1),
    drums: z.enum(['none', 'basic', 'full', 'breakdown']),
  })).length(barCount),
  motifs: z.array(z.object({
    name: z.string().min(1).max(20),
    notes: z.array(z.object({
      degree: z.number().int().min(-7).max(14),
      beat: z.number().min(0).max(3.75).multipleOf(.25),
      length: z.number().min(.25).max(4).multipleOf(.25),
    }).refine((note) => note.beat + note.length <= 4)).min(2).max(12),
  }).refine(({ notes }) => new Set(notes.map((note) => note.beat)).size === notes.length)).min(1).max(4),
})

type Plan = z.infer<typeof planSchema>
const styles = [
  { name: '合成器舞曲', bpm: 128, key: 'A', scale: 'minor', chords: ['Am', 'F', 'C', 'G'], programs: [38, 89, 81], bass: [0, 4, 8, 12], harmony: [0], kick: [0, 4, 8, 12], snare: [4, 12], hats: [2, 6, 10, 14], motif: [0, 4, 7, 4], beats: [0, 1, 2, 3] },
  { name: '酒廊爵士', bpm: 96, key: 'C', scale: 'major', chords: ['Dm7', 'G7', 'Cmaj7', 'Am7'], programs: [32, 4, 65], bass: [0, 6, 8, 14], harmony: [2, 10], kick: [0, 10], snare: [6, 14], hats: [0, 3, 4, 7, 8, 11, 12, 15], motif: [2, 5, 4, 1], beats: [0, .75, 1.75, 3.5] },
  { name: '车库摇滚', bpm: 156, key: 'E', scale: 'minor', chords: ['Em', 'G', 'A', 'B7'], programs: [34, 29, 30], bass: [0, 2, 4, 6, 8, 10, 12, 14], harmony: [0, 4, 8, 12], kick: [0, 6, 8, 10], snare: [4, 12], hats: [0, 2, 4, 6, 8, 10, 12, 14], motif: [0, 0, 3, -2], beats: [0, .5, 1.5, 3] },
  { name: '氛围民谣', bpm: 84, key: 'D', scale: 'dorian', chords: ['Dm', 'G', 'C', 'Dm'], programs: [42, 24, 73], bass: [0, 8], harmony: [0, 6, 12], kick: [], snare: [], hats: [], motif: [0, 2, 5, 2], beats: [0, 1.5, 2.5, 3.5] },
  { name: '雷鬼', bpm: 90, key: 'G', scale: 'mixolydian', chords: ['G', 'C', 'Dm', 'G7'], programs: [33, 17, 57], bass: [0, 3, 10], harmony: [2, 6, 10, 14], kick: [8], snare: [8], hats: [2, 6, 10, 14], motif: [4, 2, 0, 1], beats: [.5, 1.5, 2.5, 3.5] },
  { name: '碎拍电子', bpm: 171, key: 'F#', scale: 'phrygian', chords: ['F#m', 'G', 'Bm', 'G'], programs: [39, 98, 87], bass: [0, 5, 11, 14], harmony: [0, 9], kick: [0, 10], snare: [4, 12, 15], hats: [0, 2, 5, 6, 8, 10, 13, 14], motif: [0, 1, -2, 4], beats: [0, 1.25, 2.75, 3.5] },
  { name: '室内乐', bpm: 112, key: 'F', scale: 'major', chords: ['F', 'Bb', 'Gm', 'C7'], programs: [43, 46, 68], bass: [0, 12], harmony: [0, 4, 10], kick: [], snare: [], hats: [], motif: [0, 2, 4, 6], beats: [0, .5, 2, 3] },
] as const satisfies readonly { name: string; bpm: number; key: string; scale: Plan['scale']; chords: readonly string[]; programs: readonly number[]; bass: readonly number[]; harmony: readonly number[]; kick: readonly number[]; snare: readonly number[]; hats: readonly number[]; motif: readonly number[]; beats: readonly number[] }[]
type Style = typeof styles[number]
export type FlowConfig = { baseUrl: string; apiKey: string; model: string }
export type FlowBatch = {
  title: string
  music: MusicNote[]
  notes: NoteData[]
  durationMs: number
  midi: Uint8Array
  plan?: Plan
  source: 'llm'
}

const systemPrompt = `Compose a coherent ${barCount}-bar (4/4) phrase for a rhythm game. Return only JSON with:
 - title: a distinctive song title (1..48 characters); key: tonic (A–G optionally followed by # or b); scale: major, minor, dorian, phrygian or mixolydian; mood: short label (1..40 characters).
- bars: exactly ${barCount} objects with chord (e.g. Bb, Am, F#dim, Cmaj7, Dm7 or G7), density and holdRatio (0..1), rhythm (steady, syncopated, sparse or burst), drums (none, basic, full or breakdown).
- motifs: 1..4 objects with name (1..20 characters) and notes (2..12 objects with degree: integer -7..14, beat: unique sixteenth-note position 0..3.75, length: .25..4 beats in .25 increments). No note may end after beat 4.
Follow the assigned style and tempo. Review recentMusic (up to five actual plans) and avoid reusing their chord progressions or melodic motifs. Write a contrasting phrase. Local code controls actual gameplay density.`

async function requestPlan(config: FlowConfig, context: object, signal: AbortSignal): Promise<Plan | null> {
  if (!config.apiKey.trim() || !config.baseUrl.trim() || !config.model.trim()) return null
  let url: URL
  try {
    url = new URL(config.baseUrl.trim())
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null
    url.pathname = url.pathname.replace(/\/+$/, '')
    if (!url.pathname.endsWith('/chat/completions')) url.pathname += '/chat/completions'
  } catch {
    return null
  }

  const controller = new AbortController()
  let stopWaiting!: () => void
  const stopped = new Promise<null>((resolve) => { stopWaiting = () => resolve(null) })
  const stop = () => { controller.abort(); stopWaiting() }
  const timeout = setTimeout(stop, 60_000)
  signal.addEventListener('abort', stop, { once: true })
  const load = async () => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (config.apiKey.trim()) headers.Authorization = `Bearer ${config.apiKey.trim()}`
    const response = await fetch(url.href, {
      method: 'POST', headers, signal: controller.signal, redirect: 'error', credentials: 'omit',
      body: JSON.stringify({
        model: config.model.trim(), response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: JSON.stringify(context) }],
      }),
    })
    if (!response.ok) return null
    const content: unknown = (await response.json())?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || content.length > 32_768) return null
    return planSchema.parse(JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')))
  }
  try {
    signal.throwIfAborted()
    return await Promise.race([load(), stopped])
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', stop)
  }
}

const mod = (n: number, d: number) => ((n % d) + d) % d
const unit = (n: number) => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : .5
const pitchClasses: Record<string, number> = { A: 9, B: 11, C: 0, D: 2, E: 4, F: 5, G: 7 }
const rootOf = (letter: string, accidental: string) => mod(pitchClasses[letter] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0), 12)
const chordTones: Record<string, number[]> = {
  '': [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6], '7': [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11],
}
const rhythms = {
  steady: [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15],
  syncopated: [0, 10, 6, 14, 4, 12, 2, 8, 3, 11, 7, 15, 1, 9, 5, 13],
  sparse: [0, 8, 4, 12, 2, 6, 10, 14, 1, 5, 9, 13, 3, 7, 11, 15],
  burst: [0, 8, 4, 12, 5, 6, 13, 14, 2, 10, 7, 15, 1, 3, 9, 11],
}

type TickNote = { start: number; end: number; pitch: number; velocity: number }

function noteTrack(name: string, channel: number, program: number, notes: TickNote[]): MidiEvent[] {
  const events: MidiEvent[] = [
    { deltaTime: 0, type: 'trackName', text: name },
    { deltaTime: 0, type: 'programChange', channel, programNumber: program },
  ]
  if (name.startsWith('CHART_')) events.push({ deltaTime: 0, type: 'controller', channel, controllerType: 7, value: 0 })
  const timed = notes.flatMap(({ start, end, pitch, velocity }) => [
    { tick: start, type: 'noteOn' as const, noteNumber: pitch, velocity },
    { tick: end, type: 'noteOff' as const, noteNumber: pitch, velocity: 0 },
  ]).sort((a, b) => a.tick - b.tick || Number(a.type === 'noteOn') - Number(b.type === 'noteOn'))
  let previousTick = 0
  for (const { tick, ...event } of timed) {
    events.push({ ...event, channel, deltaTime: tick - previousTick })
    previousTick = tick
  }
  events.push({ deltaTime: batchTicks - previousTick, type: 'endOfTrack' })
  return events
}

function renderMidi(plan: Plan, style: Style, tempo: number, lanes: Lane[], index: number, intensity: number) {
  const bass: TickNote[] = [], pads: TickNote[] = [], lead: TickNote[] = [], drums: TickNote[] = []
  const charts = { easy: [] as TickNote[], normal: [] as TickNote[], hard: [] as TickNote[] }
  const tonic = rootOf(plan.key[0], plan.key.slice(1))
  const scale = scales[plan.scale]
  for (const [i, bar] of plan.bars.entries()) {
    const start = i * barSteps * stepTicks
    const add = (track: TickNote[], step: number, length: number, pitch: number, velocity: number) => {
      track.push({ start: start + step * stepTicks, end: start + Math.min(barSteps, step + length) * stepTicks, pitch, velocity })
    }
    const [, letter, accidental, quality = ''] = chordPattern.exec(bar.chord)!
    const root = rootOf(letter, accidental)
    style.bass.forEach((step, j) => add(bass, step, (style.bass[j + 1] ?? barSteps) - step - .5, 36 + root, j % 2 ? 76 : 88))
    style.harmony.forEach((step, j) => {
      for (const tone of chordTones[quality]) add(pads, step, (style.harmony[j + 1] ?? barSteps) - step - .5, 48 + root + tone, 60)
    })
    if (bar.drums !== 'none') {
      for (const step of style.kick) add(drums, step, 1, 36, 100)
      for (const step of style.snare) add(drums, step, 1, 38, 87)
      if (bar.drums === 'full') for (const step of style.hats) add(drums, step, 1, 42, 57)
    }

    const motif = plan.motifs[mod(i + index, plan.motifs.length)].notes
    const byStep = new Map(motif.map((note) => [note.beat * 4, note]))
    const priority = [...rhythms[bar.rhythm]].sort((a, b) => {
      // Keep the downbeat as an anchor and give motif attacks first claim on the remaining slots.
      const weight = (step: number) => step === 0 ? 2 : Number(byStep.has(step))
      return weight(b) - weight(a)
    })
    const chosen = difficulties.map((difficulty, level) => {
      const min = [2, 3, 4][level], span = [3, 5, 8][level]
      const count = min + Math.round(span * (.8 * intensity + .2 * bar.density))
      const steps = priority.slice(0, count).sort((a, b) => a - b)
      for (const [j, step] of steps.entries()) {
        // Round-robin and only hold when there's room before this lane recurs.
        const lane = lanes[mod(index + i + j, lanes.length)]
        const nextSameLane = steps[j + lanes.length] ?? barSteps
        const hold = nextSameLane - step > 4 && mod(index * 7 + i * 13 + step * 3, 17) / 17 < bar.holdRatio
        const length = hold ? 4 : .5
        add(charts[difficulty], step, length, 60 + lane, 80)
      }
      return steps
    })
    // Use the densest chart's attacks as the musical layer, plus any remaining motif attacks.
    const melody = [...new Set([...chosen[2], ...byStep.keys()])].sort((a, b) => a - b)
    for (const [j, step] of melody.entries()) {
      const note = byStep.get(step)
      const degree = note?.degree ?? motif[j % motif.length].degree
      const pitch = 60 + tonic + scale[mod(degree, 7)] + 12 * Math.floor(degree / 7)
      add(lead, step, Math.min(note ? note.length * 4 : 1.5, (melody[j + 1] ?? barSteps) - step), pitch, step === 0 ? 94 : 80)
    }
  }

  const tracks: MidiEvent[][] = [
    [{ deltaTime: 0, type: 'setTempo', microsecondsPerBeat: tempo }, { deltaTime: batchTicks, type: 'endOfTrack' }],
    noteTrack('Bass', 0, style.programs[0], bass), noteTrack('Harmony', 1, style.programs[1], pads),
    noteTrack('Lead', 2, style.programs[2], lead), noteTrack('Drums', 9, 0, drums),
    ...difficulties.map((difficulty) => noteTrack(chartTracks[difficulty], 15, 0, charts[difficulty])),
  ]
  return Uint8Array.from(writeMidi({ header: { format: 1, ticksPerBeat: ppq, numTracks: tracks.length }, tracks }))
}

export function repeatsFlowPlan(plan: Plan, history: readonly Plan[]) {
  const chordsOf = (item: Plan) => JSON.stringify(item.bars.map((bar) => bar.chord))
  const motifsOf = (item: Plan) => JSON.stringify(item.motifs.map((motif) => [...motif.notes].sort((a, b) => a.beat - b.beat)))
  return history.slice(-5).some((past) => chordsOf(past) === chordsOf(plan) || motifsOf(past) === motifsOf(plan))
}

export async function prepareFlowBatch(
  difficulty: Difficulty, lanes: Lane[], index: number, challenge: number, hitRate: number | null,
  history: readonly NonNullable<FlowBatch['plan']>[], config: FlowConfig, signal: AbortSignal, recentBatchHitRates: readonly number[] = [],
): Promise<FlowBatch> {
  signal.throwIfAborted()
  if (!config.apiKey.trim() || !config.baseUrl.trim() || !config.model.trim()) {
    throw new Error('请先在「LLM 设置」中填写 Base URL、模型和 API Key。')
  }
  const activeLanes = [...new Set(lanes)].filter((lane) => Number.isInteger(lane) && lane >= 0 && lane < 4)
  if (!activeLanes.length) throw new RangeError('Flow requires at least one active lane')
  const intensity = unit(unit(challenge) + (hitRate === null ? 0 : .25 * (unit(hitRate) - .8)))
  const recentMusic = history.slice(-5)
  const style = styles.map((_, offset) => styles[mod(index + offset, styles.length)])
    .find((candidate) => recentMusic.every((plan) => plan.mood !== candidate.name))!
  const remote = await requestPlan(config, { difficulty, index, challenge: unit(challenge), hitRate,
    style: style.name, bpm: style.bpm, recentMusic, recentBatchHitRates }, signal)
  signal.throwIfAborted()
  if (!remote) throw new Error('LLM 请求失败、超时或返回了无效的音乐计划。')
  if (repeatsFlowPlan(remote, recentMusic)) {
    throw new Error('LLM 返回的音乐计划与近期批次重复。')
  }
  const plan = remote
  const bpm = style.bpm
  const tempo = Math.round(60_000_000 / bpm)
  const midi = renderMidi(plan, style, tempo, activeLanes, index, intensity)
  const { music, charts } = readSongMidi(midi, `flow-${index}`)
  return {
    title: plan.title ?? `${style.name} ${index + 1}`,
    music, notes: charts[difficulty].notes.map((note) => ({ ...note, id: `flow-${index}-${note.id}` })),
    durationMs: Math.round(batchTicks * tempo / ppq / 1000),
    midi, plan: { ...plan, mood: style.name }, source: 'llm',
  }
}
