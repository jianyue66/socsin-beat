export type TempoPoint = { ms: number; us: number }

export function beatAt(time: number, tempos: readonly TempoPoint[]): number | null {
  if (time < 0 || !tempos.length) return null
  let beats = 0
  for (let i = 0; i < tempos.length; i++) {
    const point = tempos[i]
    const next = tempos[i + 1]
    if (time < point.ms) return i === 0 ? null : beats
    if (next && next.ms <= time) {
      beats += (next.ms - point.ms) * 1000 / point.us
      continue
    }
    return beats + (time - point.ms) * 1000 / point.us
  }
  return null
}
