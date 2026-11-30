import type { Chart } from './types'
export const sampleChart: Chart = { schemaVersion: 1, id: 'neon-demo-normal', songId: 'neon-demo', difficulty: 'normal', bpm: 128, offsetMs: 0, lanes: 4, notes: [
  { id: 'n1', type: 'tap', lane: 0, timeMs: 1000 }, { id: 'n2', type: 'tap', lane: 1, timeMs: 1500 },
  { id: 'n3', type: 'hold', lane: 2, timeMs: 2000, endTimeMs: 3000 }, { id: 'n4', type: 'tap', lane: 3, timeMs: 3500 },
  { id: 'n5', type: 'tap', lane: 1, timeMs: 4000 }, { id: 'n6', type: 'hold', lane: 0, timeMs: 4500, endTimeMs: 5600 },
] }
