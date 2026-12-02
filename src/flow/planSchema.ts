import { z } from 'zod'

/**
 * Music Plan —— LLM 输出的结构化音乐方案（路线三：Plan + 动机展开）。
 * LLM 负责高层决策（速度、调性、和声进行、结构、密度曲线、动机素材），
 * 确定性代码负责把 plan 渲染成精确的音符事件与谱面。
 */
export const rhythmSchema = z.enum(['steady', 'syncopated', 'sparse', 'burst'])
export const drumsSchema = z.enum(['none', 'basic', 'full', 'breakdown'])
export const scaleSchema = z.enum(['major', 'minor', 'dorian', 'phrygian', 'mixolydian'])

export const barPlanSchema = z.object({
  /** 本小节和弦，如 "Am"、"F"、"G7"、"Dm" */
  chord: z.string().min(1).max(8),
  /** 音符密度 0..1，映射到每小节约 1..8 个音符 */
  density: z.number().min(0).max(1),
  rhythm: rhythmSchema,
  /** 长按音符占比 0..1 */
  holdRatio: z.number().min(0).max(1),
  drums: drumsSchema,
})

export const motifNoteSchema = z.object({
  /** 相对音级：调式音阶的级数，0=主音，可为负或超出一个八度 */
  degree: z.number().int().min(-7).max(14),
  /** 在小节内的节拍位置 0..4 */
  beat: z.number().min(0).max(4),
  /** 持续长度（拍） */
  length: z.number().min(0.1).max(4),
})

export const motifSchema = z.object({
  name: z.string().min(1).max(20),
  notes: z.array(motifNoteSchema).min(2).max(12),
})

export const planSchema = z.object({
  bpm: z.number().int().min(60).max(200),
  /** 调性主音，如 "C"、"A"、"F#" */
  key: z.string().min(1).max(3),
  scale: scaleSchema,
  /** 情绪/风格标签，仅用于展示 */
  mood: z.string().min(1).max(40),
  /** 本批（8 小节）内的段落划分 */
  sections: z
    .array(z.object({ name: z.string().min(1).max(20), bars: z.number().int().min(1).max(8) }))
    .min(1),
  /** 必须恰好 8 小节 */
  bars: z.array(barPlanSchema).length(8),
  /** 1..4 个动机素材 */
  motifs: z.array(motifSchema).min(1).max(4),
})

export type MusicPlan = z.infer<typeof planSchema>
export type BarPlan = z.infer<typeof barPlanSchema>
export type Motif = z.infer<typeof motifSchema>
export type MotifNote = z.infer<typeof motifNoteSchema>
