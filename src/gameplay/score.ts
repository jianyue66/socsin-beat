import type { JudgmentGrade } from '../shared/types'
import { multiplier } from './judgment'

export function tapScore(grade: JudgmentGrade, combo: number): number {
  return Math.round(1000 * multiplier[grade] * (1 + Math.min(combo, 100) * 0.01))
}
export function holdEarlyScore(grade: JudgmentGrade, ratio: number, combo: number): number {
  const head = 300 * multiplier[grade]
  const sustained = 500 * Math.min(Math.max(ratio, 0), 1) * 0.8
  const comboMultiplier = 1 + Math.min(combo, 100) * 0.01
  return Math.round((head + sustained) * comboMultiplier)
}
