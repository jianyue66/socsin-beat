import type { JudgmentGrade } from '../shared/types'

export const WINDOWS = { perfect: 35, great: 75, good: 120, tail: 120 } as const
export function classifyJudgment(errorMs: number): JudgmentGrade {
  const error = Math.abs(errorMs)
  if (error <= WINDOWS.perfect) return 'Perfect'
  if (error <= WINDOWS.great) return 'Great'
  if (error <= WINDOWS.good) return 'Good'
  return 'Miss'
}
export const multiplier: Record<JudgmentGrade, number> = { Perfect: 1, Great: 0.85, Good: 0.6, Miss: 0 }
