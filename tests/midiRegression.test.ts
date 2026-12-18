import { expect, it } from 'vitest'
import { parseMidi, writeMidi, type MidiEvent } from 'midi-file'
import { readImportedMidi, readSongMidi } from '../src/audio/midi'
import { beatAt } from '../src/gameplay/rhythm'
import { sessionEndMs } from '../src/shared/midiCatalog'

const noteTrack = (name: string, notes: [start: number, end: number, pitch: number][], channel: number): MidiEvent[] => {
  const events: MidiEvent[] = [
    { deltaTime: 0, type: 'trackName', text: name },
    { deltaTime: 0, type: 'programChange', channel, programNumber: 0 },
  ]
  let previous = 0
  for (const note of notes.flatMap(([start, end, noteNumber]) => [
    { tick: start, type: 'noteOn' as const, noteNumber, velocity: 80 },
    { tick: end, type: 'noteOff' as const, noteNumber, velocity: 0 },
  ]).sort((a, b) => a.tick - b.tick || Number(a.type === 'noteOn') - Number(b.type === 'noteOn'))) {
    events.push({ ...note, channel, deltaTime: note.tick - previous })
    previous = note.tick
  }
  return [...events, { deltaTime: 0, type: 'endOfTrack' }]
}

function midi(chartNotes: [number, number, number][]): Uint8Array {
  const tracks: MidiEvent[][] = [
    [{ deltaTime: 0, type: 'setTempo', microsecondsPerBeat: 500_000 }, { deltaTime: 960, type: 'endOfTrack' }],
    noteTrack('Music', [[0, 480, 72]], 0),
    ...(['EASY', 'NORMAL', 'HARD'] as const).map((difficulty) => noteTrack(`CHART_${difficulty}`, chartNotes, 15)),
  ]
  return Uint8Array.from(writeMidi({ header: { format: 1, ticksPerBeat: 480, numTracks: tracks.length }, tracks }))
}

it('accepts adjacent chart notes on one lane in both MIDI readers', () => {
  const bytes = midi([[0, 120, 60], [120, 240, 60]])
  const bundled = readSongMidi(bytes, 'adjacent')
  const imported = readImportedMidi(bytes, 'adjacent')
  expect(bundled.charts.easy.notes.map(({ timeMs }) => timeMs)).toEqual([0, 125])
  expect(imported.charts.easy.notes).toEqual(bundled.charts.easy.notes)
})

it('rejects real chart overlap while preserving authored chart semantics', () => {
  const bytes = midi([[0, 240, 60], [120, 360, 60]])
  expect(() => readSongMidi(bytes, 'overlap')).toThrow(/Overlapping (MIDI note|chart notes)/)
  expect(() => readImportedMidi(bytes, 'overlap')).toThrow('Overlapping chart notes')
})

it('does not turn chart tracks into audible playback notes', () => {
  const bytes = midi([[0, 120, 60], [120, 240, 60]])
  const parsed = parseMidi(bytes)
  const chart = parsed.tracks.find((track) => track.some((event) => event.type === 'trackName' && event.text === 'CHART_EASY'))!
  expect(chart.some((event) => event.type === 'noteOn' && event.velocity > 0)).toBe(true)
  expect(readSongMidi(bytes, 'silent').music.every((note) => note.channel !== 15)).toBe(true)
})

it('lets settlement include the rendered release tail without breaking old calls', () => {
  expect(sessionEndMs(1000, 0)).toBe(1200)
  expect(sessionEndMs(1000, 0, 1300)).toBe(1480)
})

it('keeps beat count continuous across a non-integral tempo change', () => {
  const tempos = [{ ms: 0, us: 750_000 }, { ms: 1500, us: 500_000 }]
  expect(beatAt(750, tempos)).toBe(1)
  expect(beatAt(1500, tempos)).toBe(2)
  expect(beatAt(1750, tempos)).toBe(2.5)
})
