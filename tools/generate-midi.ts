import { mkdirSync, writeFileSync } from 'node:fs'
import { writeMidi, type MidiEvent } from 'midi-file'
import { levelCatalog } from '../src/shared/sampleChart'
import { chartTracks, readSongMidi } from '../src/audio/midi'
import type { Difficulty } from '../src/shared/types'

const ppq = 9600
type Note = [startMs: number, endMs: number, pitch: number, velocity: number]

const arrangements = [
  { roots: [50, 46, 48, 45], melody: [74, 77, 79, 81, 84, 81, 79, 77], program: 10 },
  { roots: [52, 48, 50, 47], melody: [76, 79, 83, 81, 86, 83, 81, 79], program: 81 },
  { roots: [54, 50, 52, 49], melody: [78, 81, 85, 88, 86, 85, 81, 83], program: 4 },
]

for (const [index, level] of levelCatalog.entries()) {
  const tempo = Math.round(60_000_000 / level.bpm)
  const beat = tempo / 1000
  const tick = (ms: number) => Math.round(ms * ppq / beat)
  const track = (name: string, channel: number, program: number, notes: Note[]): MidiEvent[] => {
    const events: MidiEvent[] = [{ deltaTime: 0, type: 'trackName', text: name }, { deltaTime: 0, type: 'programChange', channel, program }]
    if (name.startsWith('CHART_')) events.push({ deltaTime: 0, type: 'controller', channel, controllerType: 7, value: 0 })
    const queue = notes.flatMap(([start, end, noteNumber, velocity]) => [
      { time: tick(start), type: 'noteOn' as const, noteNumber, velocity },
      { time: tick(end), type: 'noteOff' as const, noteNumber, velocity: 0 },
    ]).sort((a, b) => a.time - b.time || Number(a.type === 'noteOn') - Number(b.type === 'noteOn'))
    let previous = 0
    for (const { time, ...event } of queue) {
      events.push({ ...event, deltaTime: time - previous, channel })
      previous = time
    }
    return [...events, { deltaTime: 0, type: 'endOfTrack' }]
  }

  const { roots, melody, program } = arrangements[index]
  const normalNotes = level.charts.normal.notes
  const pulseTimes = [...new Set(normalNotes.map((note) => note.timeMs))].sort((a, b) => a - b)
  const lead: Note[] = [], bass: Note[] = [], drums: Note[] = [], accents: Note[] = []
  // Use the normal chart as the musical pulse. The previous generator used a
  // separate half-beat loop, which was visibly out of sync with the hand-made
  // neon chart (its notes are not on a strict 128 BPM grid). Every audible
  // attack below now starts at an actual chart note time.
  for (let step = 0; step < pulseTimes.length; step++) {
    const at = pulseTimes[step]
    const next = pulseTimes[step + 1] ?? at + beat
    const duration = Math.max(45, Math.min(next - at - 8, beat * .45))
    const chartNote = normalNotes.find((note) => note.timeMs === at)!
    const root = roots[Math.floor(step / 8) % roots.length]
    const pitch = melody[(step + chartNote.lane * 2) % melody.length]
    lead.push([at, at + duration, pitch, step % 2 ? 57 : 73])
    if (step % 4 === 0) bass.push([at, at + Math.min(next - at - 8, beat * .76), root - 12, 76])
    if (step % 4 === 0) drums.push([at, at + 100, 36, 90])
    if (step % 4 === 2) drums.push([at, at + 100, 38, 68])
    drums.push([at, at + 44, 42, step % 2 ? 49 : 39])
  }
  // Audible bell accents are shared by all difficulties and land at chart heads.
  const accentTimes = [...new Set(level.charts.normal.notes.map((note) => note.timeMs))]
  for (const [i, at] of accentTimes.entries()) {
    accents.push([at, Math.min(at + 82, accentTimes[i + 1] ?? at + 82), melody[i % melody.length] + 12, 53])
  }
  const tracks: MidiEvent[][] = [[
    { deltaTime: 0, type: 'setTempo', microsecondsPerBeat: tempo },
    { deltaTime: 0, type: 'endOfTrack' },
  ], track('Lead', 0, program, lead), track('Bass', 1, 38, bass), track('Drums', 9, 0, drums), track('Chart accents', 2, 14, accents)]
  for (const difficulty of Object.keys(chartTracks) as Difficulty[]) {
    tracks.push(track(chartTracks[difficulty], 15, 0, level.charts[difficulty].notes.map((note) =>
      [note.timeMs, note.type === 'hold' ? note.endTimeMs : Math.min(note.timeMs + 60, level.charts[difficulty].notes.find((next) => next.lane === note.lane && next.timeMs > note.timeMs)?.timeMs ?? Infinity), 60 + note.lane, 80],
    )))
  }
  const bytes = Uint8Array.from(writeMidi({ header: { format: 1, numTracks: tracks.length, ticksPerBeat: ppq }, tracks }))
  readSongMidi(bytes, level.id)
  mkdirSync('src/assets/midi', { recursive: true })
  writeFileSync(`src/assets/midi/${level.id}.mid`, bytes)
}
