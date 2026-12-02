import type { MusicNote } from '../audio/midi'
import type { Difficulty, Lane, NoteData } from '../shared/types'
import { planSchema, type MusicPlan, type MotifNote } from './planSchema'
import { developMotif, makeRng } from './motifEngine'

/** 心流模式目标命中率（后续可能调整，抽成常量便于修改）。 */
export const FLOW_TARGET_HIT_RATE = 0.8

/** 每批 8 小节，4/4 拍。 */
export const FLOW_BARS_PER_BATCH = 8
export const FLOW_BEATS_PER_BAR = 4

const NOTE_NAMES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

const SCALES: Record<MusicPlan['scale'], number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
}

function keyPitch(key: string): number {
  const letter = key[0].toUpperCase()
  let pitch = NOTE_NAMES[letter] ?? 0
  if (key.endsWith('#')) pitch += 1
  if (key.endsWith('b')) pitch -= 1
  return ((pitch % 12) + 12) % 12
}

type ChordQuality = 'major' | 'minor' | 'dim' | 'seven'

function parseChord(chord: string): { root: number; quality: ChordQuality } {
  const letter = chord[0].toUpperCase()
  let root = NOTE_NAMES[letter] ?? 0
  const rest = chord.slice(1)
  if (rest.startsWith('#')) { root += 1 }
  if (rest.startsWith('b') && rest !== 'b') { root -= 1 }
  let quality: ChordQuality = 'major'
  if (/dim/.test(rest)) quality = 'dim'
  else if (rest.includes('7')) quality = 'seven'
  else if (/m(?!aj)/.test(rest)) quality = 'minor'
  return { root: ((root % 12) + 12) % 12, quality }
}

const CHORD_TONES: Record<ChordQuality, number[]> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  dim: [0, 3, 6],
  seven: [0, 4, 7, 10],
}

/** 程序化兜底方案：LLM 不可用/失败时保证游戏不中断。 */
export function makeFallbackPlan(
  difficulty: Difficulty,
  difficultyScalar: number,
  batchIndex: number,
): MusicPlan {
  const bpm = difficulty === 'easy' ? 110 : difficulty === 'normal' ? 128 : 148
  const progression =
    difficulty === 'easy'
      ? ['C', 'G', 'Am', 'F', 'C', 'G', 'F', 'C']
      : ['Am', 'F', 'C', 'G', 'Am', 'F', 'Dm', 'E']
  const base = difficulty === 'easy' ? 0.3 : difficulty === 'normal' ? 0.45 : 0.55
  return planSchema.parse({
    bpm,
    key: difficulty === 'easy' ? 'C' : 'A',
    scale: difficulty === 'easy' ? 'major' : 'minor',
    mood: `AUTO SESSION ${String(batchIndex + 1).padStart(2, '0')}`,
    sections: [{ name: 'loop', bars: 8 }],
    bars: progression.map((chord, index) => ({
      chord,
      // 难度标量驱动密度曲线，中间小节略高形成起伏
      density: Math.max(
        0,
        Math.min(1, base + difficultyScalar * 0.15 + (index % 4 === 2 ? 0.12 : 0)),
      ),
      rhythm: index % 4 === 3 ? 'syncopated' : 'steady',
      holdRatio: index % 2,
      drums: difficulty === 'easy' ? 'basic' : index === 4 ? 'breakdown' : 'full',
    })),
    motifs: [
      { name: 'main', notes: [{ degree: 0, beat: 0, length: 1 }, { degree: 2, beat: 1, length: 0.5 }, { degree: 4, beat: 1.5, length: 0.5 }, { degree: 3, beat: 2, length: 1 }] },
      { name: 'answer', notes: [{ degree: 4, beat: 0, length: 0.5 }, { degree: 5, beat: 0.5, length: 0.5 }, { degree: 7, beat: 1, length: 1.5 }] },
    ],
  })
}

export type FlowComposition = {
  /** 伴奏音符（鼓/低音/和声/旋律），供 midiWriter 输出真实 .mid 字节。 */
  music: MusicNote[]
  /** 玩家谱面音符，时间与音乐共用同一时间轴。 */
  chart: NoteData[]
  /** 本批时长（毫秒）。 */
  batchMs: number
}

/**
 * 路线三核心：把 Music Plan 渲染为音符事件。
 * 每小节用 developMotif 生成旋律节奏型，音高对齐和弦音与调式音阶；
 * 低音走和弦根音，鼓按风格套用固定 pattern。
 */
export function composePlan(plan: MusicPlan, batchIndex: number, seed: number): FlowComposition {
  const beatMs = 60_000 / plan.bpm
  const barMs = FLOW_BEATS_PER_BAR * beatMs
  const rng = makeRng(seed)
  const music: MusicNote[] = []
  const chart: NoteData[] = []
  const lanes = [0, 1, 2, 3] as const
  // 轨道占用状态跨小节维护，避免相邻小节音符同轨重叠
  const laneBusyUntil = [-1, -1, -1, -1]

  plan.bars.forEach((bar, barIndex) => {
    const barStart = (batchIndex * FLOW_BARS_PER_BATCH + barIndex) * barMs
    const { root, quality } = parseChord(bar.chord)
    const tones = CHORD_TONES[quality]

    // --- 低音：根音，一小节两个二分音符 ---
    if (bar.drums !== 'none' || quality !== 'dim') {
      for (const offset of [0, 2]) {
        music.push({
          startMs: barStart + offset * beatMs,
          endMs: barStart + (offset + 2) * beatMs,
          pitch: 36 + root,
          velocity: 92,
          channel: 0,
          program: 4,
        })
      }
    }

    // --- 和声铺垫：整小节和弦长音 ---
    tones.forEach((interval, index) => {
      music.push({
        startMs: barStart,
        endMs: barStart + barMs,
        pitch: 60 + root + interval,
        velocity: 48 + index * 4,
        channel: 1,
        program: 11,
      })
    })

    // --- 鼓 ---
    const drums = bar.drums
    if (drums !== 'none') {
      const kick = drums === 'breakdown' ? [0, 2.5] : [0, 2]
      const snare = drums === 'basic' ? [2] : drums === 'breakdown' ? [1.75, 3.5] : [1, 3]
      const hats = drums === 'basic' ? [0, 1, 2, 3] : [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]
      for (const beat of kick) {
        music.push({ startMs: barStart + beat * beatMs, endMs: barStart + beat * beatMs + 60, pitch: 36, velocity: 110, channel: 9, program: 0 })
      }
      for (const beat of snare) {
        music.push({ startMs: barStart + beat * beatMs, endMs: barStart + beat * beatMs + 60, pitch: 38, velocity: 100, channel: 9, program: 0 })
      }
      for (const beat of hats) {
        music.push({ startMs: barStart + beat * beatMs, endMs: barStart + beat * beatMs + 40, pitch: 42, velocity: 64, channel: 9, program: 0 })
      }
    }

    // --- 旋律（同时就是谱面来源）---
    let motifNotes = developMotif(plan.motifs, bar.density, rng).filter((n) => n.beat < 4)
    if (bar.rhythm === 'sparse') motifNotes = motifNotes.filter((_, i) => i % 2 === 0)
    if (bar.rhythm === 'burst' && motifNotes.length) {
      const extra: MotifNote[] = motifNotes.map((n) => ({ ...n, beat: n.beat + 0.25, length: 0.25 }))
      motifNotes = [...motifNotes, ...extra].sort((a, b) => a.beat - b.beat)
    }
    motifNotes.forEach((mn, noteIndex) => {
      const scale = SCALES[plan.scale]
      const degreeMod = ((mn.degree % scale.length) + scale.length) % scale.length
      const octave = Math.floor(mn.degree / scale.length)
      const pitch = 60 + keyPitch(plan.key) + scale[degreeMod] + 12 * octave
      const clampedPitch = Math.max(60, Math.min(84, pitch))
      const startMs = Math.round(barStart + mn.beat * beatMs)
      const isHold = rng() < bar.holdRatio
      const endMs = Math.round(
        isHold ? Math.max(startMs + beatMs, startMs + mn.length * beatMs) : startMs + 80,
      )

      // 选轨：优先音高映射，冲突时换轨，全部冲突则丢弃该音符
      const preferred = (degreeMod + noteIndex) % 4
      let chosen: Lane | undefined
      for (let attempt = 0; attempt < 4; attempt++) {
        const lane = lanes[(preferred + attempt) % 4]
        if (laneBusyUntil[lane] < startMs) { chosen = lane; break }
      }
      if (chosen === undefined) return
      laneBusyUntil[chosen] = endMs

      music.push({
        startMs,
        endMs,
        pitch: clampedPitch,
        velocity: 96,
        channel: 2,
        program: 10,
      })
      chart.push(
        isHold
          ? { id: `f${batchIndex}-${barIndex}-${noteIndex}`, type: 'hold', lane: chosen, timeMs: startMs, endTimeMs: endMs }
          : { id: `f${batchIndex}-${barIndex}-${noteIndex}`, type: 'tap', lane: chosen, timeMs: startMs },
      )
    })
  })

  return { music, chart, batchMs: FLOW_BARS_PER_BATCH * barMs }
}
