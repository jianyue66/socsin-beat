export type Difficulty = 'easy' | 'normal' | 'hard'
export type Lane = 0 | 1 | 2 | 3
export type JudgmentGrade = 'Perfect' | 'Great' | 'Good' | 'Miss'
export type NoteData = TapNote | HoldNote
export type TapNote = { id: string; type: 'tap'; lane: Lane; timeMs: number }
export type HoldNote = { id: string; type: 'hold'; lane: Lane; timeMs: number; endTimeMs: number }
export type Chart = { schemaVersion: 1; id: string; songId: string; difficulty: Difficulty; bpm: number; offsetMs: number; lanes: 4; notes: NoteData[] }
