import type { JudgmentGrade } from '../shared/types'
import { multiplier } from './judgment'

export function tapScore(grade: JudgmentGrade, combo: number): number {
  return Math.round(1000 * multiplier[grade] * (1 + Math.min(combo, 100) * 0.01))
}
export function holdScore(fullScore: number, startMs: number, endMs: number, pressedAtMs: number, releasedAtMs: number): number {
  const coveredMs = Math.max(0, Math.min(releasedAtMs, endMs) - Math.max(pressedAtMs, startMs))
  return Math.floor(fullScore * (coveredMs / (endMs - startMs)))
}
