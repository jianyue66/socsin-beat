export function noteY(songTimeMs: number, noteTimeMs: number, spawnY = 8, judgeY = -3, travelMs = 1800): number {
  const progress = Math.min(1, Math.max(0, (songTimeMs - (noteTimeMs - travelMs)) / travelMs))
  return spawnY + progress * (judgeY - spawnY)
}
