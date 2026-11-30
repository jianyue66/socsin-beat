import type { Chart } from './types'
export const sampleChart: Chart = { schemaVersion: 1, id: 'neon-demo-normal', songId: 'neon-demo', difficulty: 'normal', bpm: 128, offsetMs: 0, lanes: 4, notes: [
  { id: 'n1', type: 'tap', lane: 0, timeMs: 1000 }, { id: 'n2', type: 'tap', lane: 1, timeMs: 1500 },
  { id: 'n3', type: 'hold', lane: 2, timeMs: 2000, endTimeMs: 3000 }, { id: 'n4', type: 'tap', lane: 3, timeMs: 3500 },
  { id: 'n5', type: 'tap', lane: 1, timeMs: 4000 }, { id: 'n6', type: 'hold', lane: 0, timeMs: 4500, endTimeMs: 5600 },
  { id: 'n7', type: 'tap', lane: 2, timeMs: 6200 }, { id: 'n8', type: 'tap', lane: 3, timeMs: 6800 },
  { id: 'n9', type: 'tap', lane: 0, timeMs: 7400 }, { id: 'n10', type: 'hold', lane: 1, timeMs: 8000, endTimeMs: 9300 },
  { id: 'n11', type: 'tap', lane: 3, timeMs: 9900 }, { id: 'n12', type: 'tap', lane: 2, timeMs: 10500 },
  { id: 'n13', type: 'tap', lane: 1, timeMs: 11100 }, { id: 'n14', type: 'hold', lane: 0, timeMs: 11700, endTimeMs: 13200 },
  { id: 'n15', type: 'tap', lane: 2, timeMs: 13800 }, { id: 'n16', type: 'tap', lane: 3, timeMs: 14400 },
  { id: 'n17', type: 'tap', lane: 0, timeMs: 15000 }, { id: 'n18', type: 'hold', lane: 2, timeMs: 15600, endTimeMs: 17000 },
  { id: 'n19', type: 'tap', lane: 1, timeMs: 17600 }, { id: 'n20', type: 'tap', lane: 3, timeMs: 18200 },
  { id: 'n21', type: 'hold', lane: 0, timeMs: 18800, endTimeMs: 20200 }, { id: 'n22', type: 'tap', lane: 2, timeMs: 20800 },
  { id: 'n23', type: 'tap', lane: 1, timeMs: 21400 }, { id: 'n24', type: 'tap', lane: 3, timeMs: 22000 },
  { id: 'n25', type: 'hold', lane: 2, timeMs: 22600, endTimeMs: 24200 }, { id: 'n26', type: 'tap', lane: 0, timeMs: 24800 },
  { id: 'n27', type: 'tap', lane: 1, timeMs: 25400 }, { id: 'n28', type: 'tap', lane: 3, timeMs: 26000 },
  { id: 'n29', type: 'hold', lane: 0, timeMs: 26600, endTimeMs: 28200 }, { id: 'n30', type: 'tap', lane: 2, timeMs: 28800 },
] }

export const sampleSessionEndMs = Math.max(...sampleChart.notes.map((note) => note.type === 'hold' ? note.endTimeMs : note.timeMs)) + 1200
