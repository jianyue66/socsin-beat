import type { Motif, MotifNote } from './planSchema'

/** 确定性 PRNG（mulberry32），保证同一批种子生成结果可复现。 */
export function makeRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 动机发展操作：同一路线三中的确定性展开手段。 */
export type DevelopmentOp =
  | { kind: 'transpose'; steps: number }
  | { kind: 'sequence'; offsetBeats: number }
  | { kind: 'invert' }
  | { kind: 'augment'; factor: number }

export function applyOp(notes: readonly MotifNote[], op: DevelopmentOp): MotifNote[] {
  switch (op.kind) {
    case 'transpose':
      return notes.map((n) => ({ ...n, degree: n.degree + op.steps }))
    case 'sequence':
      return notes.map((n) => ({ ...n, beat: n.beat + op.offsetBeats })).map((n) => ({
        ...n,
        beat: n.beat % 4,
      }))
    case 'invert':
      return notes.map((n) => ({ ...n, degree: -n.degree }))
    case 'augment':
      return notes.map((n) => ({ ...n, length: n.length * op.factor }))
  }
}

/**
 * 把动机展开到一小节：随机挑选一个动机，随机施加 1~2 个发展操作，
 * 并按密度过滤。所有随机都来自传入的 rng，保持确定性。
 */
export function developMotif(
  motifs: readonly Motif[],
  density: number,
  rng: () => number,
): MotifNote[] {
  const motif = motifs[Math.floor(rng() * motifs.length)]
  let notes = motif.notes.map((n) => ({ ...n }))
  const opCount = rng() < 0.5 ? 1 : 2
  const ops: DevelopmentOp[] = [
    { kind: 'transpose', steps: Math.floor(rng() * 5) - 2 },
    { kind: 'sequence', offsetBeats: rng() < 0.5 ? 1 : 2 },
    { kind: 'invert' },
    { kind: 'augment', factor: rng() < 0.5 ? 1.5 : 2 },
  ]
  for (let i = 0; i < opCount; i++) notes = applyOp(notes, ops[Math.floor(rng() * ops.length)])
  // 密度过滤：keep 概率随密度上升
  const keep = 0.35 + 0.65 * Math.max(0, Math.min(1, density))
  return notes.filter(() => rng() < keep).sort((a, b) => a.beat - b.beat)
}
