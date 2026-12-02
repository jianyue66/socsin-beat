import { planSchema, type MusicPlan } from './planSchema'
import type { LlmConfig } from './llmSettings'

export type BatchGameplayStats = {
  batchIndex: number
  /** 滚动窗口命中率（0..1） */
  hitRate: number
  /** 全批次累计命中率（0..1） */
  totalHitRate: number
  /** 判定分布 */
  counts: { perfect: number; great: number; good: number; miss: number }
  /** 平均时间误差（毫秒，正=偏晚），无数据时为 0 */
  meanErrorMs: number
  /** 本批难度标量 */
  difficultyScalar: number
  /** 会话内最大连击 */
  maxCombo: number
  /** 本批已游玩秒数 */
  playedSeconds: number
}

const SYSTEM_PROMPT = `你是一名游戏音乐总监，为一款 4 轨下落式音游设计"心流模式"的无限音乐。
你会收到玩家的游玩数据（命中率、判定分布、平均击打偏差、当前难度标量）。
你的目标是：把玩家的命中率维持在 ${'80%'} 左右——玩家表现好就逐步提升音符密度与模式复杂度，表现差就放缓。
你必须输出严格的 JSON（不要 markdown 代码块），结构如下：
{
  "bpm": 整数 60..200,
  "key": 主音, 如 "C"、"A"、"F#",
  "scale": "major"|"minor"|"dorian"|"phrygian"|"mixolydian",
  "mood": 40 字内的风格标签,
  "sections": [{ "name": 段落名, "bars": 1..8 }],  // 各段落小节数之和必须为 8
  "bars": 恰好 8 个元素, 每个为 {
    "chord": 和弦, 如 "Am"、"F"、"G7"、"Dm",
    "density": 0..1 的音符密度,
    "rhythm": "steady"|"syncopated"|"sparse"|"burst",
    "holdRatio": 0..1 的长按占比,
    "drums": "none"|"basic"|"full"|"breakdown"
  },
  "motifs": 1..4 个动机, 每个为 {
    "name": 名称,
    "notes": 2..12 个音符, 每个为 { "degree": 相对音级 -7..14 的整数, "beat": 小节内位置 0..4, "length": 持续拍数 0.1..4 }
  }
}
注意：与上一批保持音乐上的连贯性（可沿用调性或近关系转调），难度变化要平缓。`

function buildUserPrompt(stats: BatchGameplayStats, prevPlan: MusicPlan | null): string {
  const lines = [
    `当前批次序号: ${stats.batchIndex + 1}`,
    `玩家滚动窗口命中率: ${(stats.hitRate * 100).toFixed(1)}%`,
    `累计命中率: ${(stats.totalHitRate * 100).toFixed(1)}%`,
    `判定分布: Perfect=${stats.counts.perfect}, Great=${stats.counts.great}, Good=${stats.counts.good}, Miss=${stats.counts.miss}`,
    `平均击打偏差: ${stats.meanErrorMs.toFixed(1)}ms（正数表示玩家普遍打晚）`,
    `当前难度标量: ${stats.difficultyScalar.toFixed(2)}`,
    `本批最大连击: ${stats.maxCombo}`,
    `本批已游玩时长: ${stats.playedSeconds.toFixed(0)} 秒`,
  ]
  if (prevPlan) {
    lines.push(
      `上一批音乐概要: bpm=${prevPlan.bpm}, key=${prevPlan.key}, scale=${prevPlan.scale}, mood=${prevPlan.mood}, 和弦=[${prevPlan.bars.map((b) => b.chord).join(',')}]`,
    )
  } else {
    lines.push('这是本局第一批音乐。')
  }
  lines.push('请输出下一批 8 小节的 JSON 音乐方案。')
  return lines.join('\n')
}

function extractJson(content: string): unknown {
  const text = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  return JSON.parse(text)
}

/** 调用 OpenAI 兼容的云端 API 生成 Music Plan。失败时抛错，由调用方降级。 */
export async function generatePlan(
  stats: BatchGameplayStats,
  prevPlan: MusicPlan | null,
  config: LlmConfig,
): Promise<MusicPlan> {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const body = {
    model: config.model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(stats, prevPlan) },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.9,
  }

  const attempt = async (): Promise<MusicPlan> => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`LLM API 返回 ${response.status}`)
    const data = await response.json()
    const content: string = data.choices?.[0]?.message?.content
    if (typeof content !== 'string') throw new Error('LLM 响应格式异常')
    return planSchema.parse(extractJson(content))
  }

  try {
    return await attempt()
  } catch (error) {
    // 一次带错误反馈的重试
    try {
      const retryBody = {
        ...body,
        messages: [
          ...body.messages,
          { role: 'assistant', content: String(error) },
          { role: 'user', content: '上面的输出无效，请严格按 schema 重新输出 JSON。' },
        ],
      }
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(retryBody),
      })
      if (!response.ok) throw new Error(`LLM API 返回 ${response.status}`)
      const data = await response.json()
      const content: string = data.choices?.[0]?.message?.content
      if (typeof content !== 'string') throw new Error('LLM 响应格式异常')
      return planSchema.parse(extractJson(content))
    } catch {
      throw error instanceof Error ? error : new Error('LLM 生成失败')
    }
  }
}
