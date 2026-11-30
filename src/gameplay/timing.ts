export const NOTE_TRAVEL_MS = 1800

// 0% is the top of the lane; 100% is the judgment line.
export function noteY(songTimeMs: number, noteTimeMs: number): number {
  return 100 * Math.min(1, Math.max(0, 1 - (noteTimeMs - songTimeMs) / NOTE_TRAVEL_MS))
}
