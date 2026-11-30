import { z } from 'zod'
import type { Chart } from '../shared/types'

const note = z.object({ id: z.string().min(1), lane: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]), timeMs: z.number().int().nonnegative() })
const schema = z.object({ schemaVersion: z.literal(1), id: z.string(), songId: z.string(), difficulty: z.enum(['easy', 'normal', 'hard']), bpm: z.number().positive(), offsetMs: z.number(), lanes: z.literal(4), notes: z.array(z.union([note.extend({ type: z.literal('tap') }), note.extend({ type: z.literal('hold'), endTimeMs: z.number().int().positive() })])) })

export function parseChart(value: unknown): Chart {
  const chart = schema.parse(value) as Chart
  for (let i = 0; i < chart.notes.length; i += 1) {
    const current = chart.notes[i]
    if (current.type === 'hold' && current.endTimeMs <= current.timeMs) throw new Error(`Hold ${current.id} has invalid end time`)
    const previous = chart.notes[i - 1]
    if (previous && current.timeMs < previous.timeMs) throw new Error('Notes must be sorted by timeMs')
  }
  return chart
}
