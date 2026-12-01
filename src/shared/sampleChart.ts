import type { Chart, Difficulty, Lane, NoteData } from './types'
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

export type SongDefinition = { id: string; title: string; subtitle: string; bpm: number }
export type LevelDefinition = SongDefinition & { charts: Record<Difficulty, Chart> }

type Step = [beat: number, lane: Lane, length?: number]

function buildNotes(bpm: number, phrases: Step[][], bars: number): NoteData[] {
  const beatMs = 60_000 / bpm
  return Array.from({ length: bars }, (_, bar) => phrases[bar % phrases.length].map(([beat, lane, length], index): NoteData => {
    const id = `b${bar}-${index}`
    const timeMs = 1000 + Math.round((bar * 4 + beat) * beatMs)
    return length === undefined
      ? { id, type: 'tap', lane, timeMs }
      : { id, type: 'hold', lane, timeMs, endTimeMs: 1000 + Math.round((bar * 4 + beat + length) * beatMs) }
  })).flat()
}

const songs: (SongDefinition & { notes: NoteData[] })[] = [
  { id: 'neon-demo', title: '月影幻奏', subtitle: 'ORIGINAL CIRCUIT', bpm: 128, notes: sampleChart.notes },
  { id: 'crimson-orbit', title: '朱月軌道', subtitle: 'CRIMSON ORBIT', bpm: 142, notes: buildNotes(142, [
    [[0, 0], [1, 3], [2, 1, 1.5], [3, 2]],
    [[0, 3], [1, 0], [2, 2], [3, 1]],
    [[0, 3, 2], [1, 0], [2, 1], [3, 2]],
    [[0, 1], [1, 2], [2, 0], [3, 3]],
  ], 20) },
  { id: 'void-bloom', title: '虚空花火', subtitle: 'VOID BLOOM', bpm: 156, notes: buildNotes(156, [
    [[0, 1], [0.5, 2], [1.5, 3], [2, 0, 1.5], [3, 2]],
    [[0, 2], [1, 3], [1.5, 0], [2.5, 1], [3, 3]],
    [[0, 2, 2], [0.5, 0], [1.5, 1], [2, 3], [3, 0]],
    [[0, 3], [1, 0], [1.5, 3], [2.5, 2], [3, 1]],
  ], 24) },
]

function chartFor(song: typeof songs[number], difficulty: Difficulty): Chart {
  let notes = song.notes.map((note) => ({ ...note }))
  if (difficulty === 'easy') {
    notes = notes.filter((_, index) => index % 2 === 0 || index === notes.length - 1)
  } else if (difficulty === 'hard') {
    const extras: NoteData[] = []
    notes.forEach((note, index) => {
      if (index % 2 !== 0 || note.type !== 'tap') return
      const timeMs = note.timeMs + Math.round(30_000 / song.bpm)
      if (timeMs >= (notes[index + 1]?.timeMs ?? note.timeMs)) return
      const lane = ([0, 1, 2, 3] as const).find((lane) => lane !== note.lane && ![...notes, ...extras].some((other) =>
        other.lane === lane && timeMs >= other.timeMs - 240 && timeMs <= (other.type === 'hold' ? other.endTimeMs : other.timeMs) + 240,
      ))
      if (lane !== undefined) extras.push({ id: `${note.id}-extra`, lane, timeMs, type: 'tap' })
    })
    notes = [...notes, ...extras].sort((a, b) => a.timeMs - b.timeMs)
  }
  return { schemaVersion: 1, id: `${song.id}-${difficulty}`, songId: song.id, difficulty, bpm: song.bpm, offsetMs: 0, lanes: 4, notes }
}

export const difficultyLabels: Record<Difficulty, string> = { easy: '简单', normal: '普通', hard: '困难' }
export const levelCatalog: LevelDefinition[] = songs.map((song) => {
  const { id, title, subtitle, bpm } = song
  return { id, title, subtitle, bpm, charts: { easy: chartFor(song, 'easy'), normal: chartFor(song, 'normal'), hard: chartFor(song, 'hard') } }
})
