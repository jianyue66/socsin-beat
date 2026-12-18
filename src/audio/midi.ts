import { parseMidi } from 'midi-file'
import type { Chart, Difficulty, Lane, NoteData } from '../shared/types'
import { parseChart } from '../chart/chartSchema'

export type MusicNote = { startMs: number; endMs: number; pitch: number; velocity: number; channel: number; program: number }
export const chartTracks = { easy: 'CHART_EASY', normal: 'CHART_NORMAL', hard: 'CHART_HARD' } as const
/** Maximum size accepted by the user-facing MIDI importer. */
export const maxMidiBytes = 256 * 1024
const maxMidiEvents = 100_000
// Keep the offline buffer bounded: renderSong allocates one full five-stem
// buffer, so accepting very long imports can otherwise exhaust the tab.
const maxPlayableDurationMs = 5 * 60 * 1000
const maxEstimatedSynthWork = 250_000_000
type TrackNote = { start: number; end: number; pitch: number; velocity: number; channel: number; program: number }

export function readSongMidi(bytes: Uint8Array, songId: string) {
  const { header, tracks } = parseMidi(bytes)
  const ppq = header.ticksPerBeat
  if (header.format !== 1 || !ppq) throw new Error('Expected PPQ MIDI Type 1')
  const tempos: { tick: number; us: number; ms: number }[] = [{ tick: 0, us: 500_000, ms: 0 }]
  const music: TrackNote[] = []
  const chartNotes = new Map<string, TrackNote[]>()

  for (const events of tracks) {
    let tick = 0
    const trackName = events.find((event) => event.type === 'trackName')?.text ?? ''
    const notes: TrackNote[] = []
    const pending = new Map<number, Array<Omit<TrackNote, 'end'>>>()
    const programs = new Array<number>(16).fill(0)
    for (const event of events) {
      tick += event.deltaTime
      if (event.type === 'setTempo') {
        if (event.microsecondsPerBeat <= 0) throw new Error('Invalid MIDI tempo')
        tempos.push({ tick, us: event.microsecondsPerBeat, ms: 0 })
      }
      if (event.type === 'programChange') programs[event.channel] = event.programNumber
      if (event.type !== 'noteOn' && event.type !== 'noteOff') continue
      const key = event.channel * 128 + event.noteNumber
      if (event.type === 'noteOn' && event.velocity > 0) {
        const queue = pending.get(key) ?? []
        queue.push({ start: tick, pitch: event.noteNumber, channel: event.channel, program: programs[event.channel], velocity: event.velocity })
        pending.set(key, queue)
      } else {
        const queue = pending.get(key) ?? []
        const start = queue.shift()
        if (!start || start.start >= tick) throw new Error(`Invalid MIDI note ending in ${trackName}`)
        notes.push({ ...start, end: tick })
        if (queue.length) pending.set(key, queue)
        else pending.delete(key)
      }
    }
    if (pending.size) throw new Error(`Unclosed MIDI notes in ${trackName}`)
    if (trackName.startsWith('CHART_')) {
      if (chartNotes.has(trackName)) throw new Error(`Duplicate ${trackName}`)
      chartNotes.set(trackName, notes)
    } else music.push(...notes)
  }

  tempos.sort((a, b) => a.tick - b.tick)
  for (let index = 1; index < tempos.length; index++) {
    const before = tempos[index - 1]
    const current = tempos[index]
    current.ms = before.ms + (current.tick - before.tick) * before.us / ppq / 1000
  }
  const toMs = (tick: number) => {
    let index = tempos.length - 1
    while (tempos[index].tick > tick) index--
    const tempo = tempos[index]
    return Math.round(tempo.ms + (tick - tempo.tick) * tempo.us / ppq / 1000)
  }
  let initialTempo = 0
  while (tempos[initialTempo + 1]?.tick === 0) initialTempo++
  const bpm = Math.round(60_000_000 / tempos[initialTempo].us)
  const chart = (difficulty: Difficulty): Chart => {
    const track = chartNotes.get(chartTracks[difficulty])
    if (!track?.length) throw new Error(`Missing or empty ${chartTracks[difficulty]}`)
    const laneEnds = [-1, -1, -1, -1]
    const notes = track.sort((a, b) => a.start - b.start).map((note, index): NoteData => {
      if (note.pitch < 60 || note.pitch > 63) throw new Error('Expected chart pitches 60–63')
      const lane = (note.pitch - 60) as Lane
      const timeMs = toMs(note.start)
      // Compare source ticks, not rounded milliseconds.  Notes that end exactly
      // where the next note starts are adjacent, even when both map to one ms.
      if (note.start < laneEnds[lane]) throw new Error('Overlapping chart notes')
      const id = `n${index + 1}`
      laneEnds[lane] = note.end
      if (note.end - note.start < ppq) {
        return { id, lane, timeMs, type: 'tap' }
      }
      const endTimeMs = toMs(note.end)
      return { id, lane, timeMs, endTimeMs, type: 'hold' }
    })
    return parseChart({ id: `${songId}-${difficulty}`, songId, schemaVersion: 1, difficulty, bpm, lanes: 4, offsetMs: 0, notes })
  }
  const playback: MusicNote[] = music.sort((a, b) => a.start - b.start).map(({ start, end, ...note }) => ({ ...note, startMs: toMs(start), endMs: toMs(end) })).filter((note) => note.endMs > note.startMs)
  if (!playback.length) throw new Error('Missing music tracks')
  return { bpm, tempos, music: playback, musicEndMs: playback.reduce((end, note) => Math.max(end, note.endMs), 0), charts: { easy: chart('easy'), normal: chart('normal'), hard: chart('hard') } }
}

/*
 * This is deliberately separate from readSongMidi.  The latter reads our
 * shipped files and its strictness is part of the old catalogue format.  In
 * particular, real MIDI files quite commonly retrigger a note before its
 * previous note-off, which is legal enough for an importer but not for the
 * catalogue parser above.
 */
export function readImportedMidi(bytes: Uint8Array, songId: string) {
  if (bytes.byteLength > maxMidiBytes) throw new Error(`MIDI file exceeds ${maxMidiBytes} bytes`)
  let parsed: ReturnType<typeof parseMidi>
  try {
    parsed = parseMidi(bytes)
  } catch {
    throw new Error('Invalid MIDI file')
  }
  if (parsed.header.format !== 0 && parsed.header.format !== 1) throw new Error('Expected MIDI Type 0 or Type 1')
  const parsedPpq = parsed.header.ticksPerBeat
  if (typeof parsedPpq !== 'number' || !Number.isInteger(parsedPpq) || parsedPpq <= 0 || parsedPpq > 32_767) throw new Error('Expected PPQ MIDI')
  const ppq: number = parsedPpq
  const eventCount = parsed.tracks.reduce((total, track) => total + track.length, 0)
  if (eventCount > maxMidiEvents) throw new Error('MIDI contains too many events')

  const tempos: { tick: number; us: number; ms: number }[] = [{ tick: 0, us: 500_000, ms: 0 }]
  const music: TrackNote[] = []
  const chartNotes = new Map<string, TrackNote[]>()
  for (const events of parsed.tracks) {
    let tick = 0
    const name = events.find((event) => event.type === 'trackName')?.text ?? ''
    const notes: TrackNote[] = []
    // A queue, rather than a single pending note, handles repeated notes on
    // synths which omit a note-off between two note-ons.
    const pending = new Map<number, Array<Omit<TrackNote, 'end'>>>()
    const programs = new Array<number>(16).fill(0)
    for (const event of events) {
      if (!Number.isSafeInteger(event.deltaTime) || event.deltaTime < 0) throw new Error('Invalid MIDI delta time')
      tick += event.deltaTime
      if (!Number.isSafeInteger(tick) || tick > 10_000_000_000) throw new Error('MIDI timeline is too long')
      if (event.type === 'setTempo') {
        if (!Number.isInteger(event.microsecondsPerBeat) || event.microsecondsPerBeat <= 0) throw new Error('Invalid MIDI tempo')
        tempos.push({ tick, us: event.microsecondsPerBeat, ms: 0 })
      } else if (event.type === 'programChange') {
        programs[event.channel] = event.programNumber
      } else if (event.type === 'noteOn' || event.type === 'noteOff') {
        if (event.noteNumber < 0 || event.noteNumber > 127 || event.channel < 0 || event.channel > 15) throw new Error('Invalid MIDI note')
        const key = event.channel * 128 + event.noteNumber
        const queue = pending.get(key) ?? []
        if (event.type === 'noteOn' && event.velocity > 0) {
          queue.push({ start: tick, pitch: event.noteNumber, channel: event.channel, program: programs[event.channel], velocity: event.velocity })
          pending.set(key, queue)
        } else {
          const start = queue.shift()
          if (!start || start.start >= tick) throw new Error(`Invalid MIDI note ending in ${name}`)
          notes.push({ ...start, end: tick })
          if (queue.length) pending.set(key, queue)
          else pending.delete(key)
        }
      }
    }
    if (pending.size) throw new Error(`Unclosed MIDI notes in ${name}`)
    if (name.startsWith('CHART_')) {
      if (chartNotes.has(name)) throw new Error(`Duplicate ${name}`)
      chartNotes.set(name, notes)
    } else music.push(...notes)
  }
  if (tempos.length > maxMidiEvents) throw new Error('MIDI contains too many tempo events')
  tempos.sort((a, b) => a.tick - b.tick)
  for (let i = 1; i < tempos.length; i++) {
    const previous = tempos[i - 1]
    tempos[i].ms = previous.ms + (tempos[i].tick - previous.tick) * previous.us / ppq / 1000
  }
  const toMs = (tick: number) => {
    let lo = 0
    let hi = tempos.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (tempos[mid].tick <= tick) lo = mid
      else hi = mid
    }
    return Math.round(tempos[lo].ms + (tick - tempos[lo].tick) * tempos[lo].us / ppq / 1000)
  }
  let initialTempo = tempos[0]
  for (const tempo of tempos) if (tempo.tick === 0) initialTempo = tempo
  const bpm = Math.round(60_000_000 / initialTempo.us)
  const playback = music
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
    .map(({ start, end, ...note }) => ({ ...note, startMs: toMs(start), endMs: toMs(end) }))
    .filter((note) => note.endMs > note.startMs)
  if (!playback.length) throw new Error('Missing music tracks')
  const musicEndMs = playback.reduce((end, note) => Math.max(end, note.endMs), 0)
  if (!Number.isFinite(musicEndMs) || musicEndMs > maxPlayableDurationMs) throw new Error('MIDI playable duration is too long')
  // mixTone's inner loop is proportional to every note's audible length.
  // Bound that work independently of the file's event count (many overlapping
  // notes can make a short file expensive too).
  const estimatedSynthWork = playback.reduce((work, note) => work + Math.max(9, note.endMs - note.startMs) * 48, 0)
  if (!Number.isFinite(estimatedSynthWork) || estimatedSynthWork > maxEstimatedSynthWork) throw new Error('MIDI requires too much synthesis work')

  const authored = parsed.tracks.some((events) => (events.find((event) => event.type === 'trackName')?.text ?? '').startsWith('CHART_'))
  const makeChart = (difficulty: Difficulty): Chart => {
    const source = chartNotes.get(chartTracks[difficulty])
    if (authored) {
      if (!source?.length) throw new Error(`Missing or empty ${chartTracks[difficulty]}`)
      const laneEnds = [-1, -1, -1, -1]
      const notes = source.sort((a, b) => a.start - b.start).map((note, index): NoteData => {
        if (note.pitch < 60 || note.pitch > 63) throw new Error('Expected chart pitches 60–63')
        const lane = note.pitch - 60 as Lane
        const timeMs = toMs(note.start)
        if (note.start < laneEnds[lane]) throw new Error('Overlapping chart notes')
        const endTimeMs = toMs(note.end)
        laneEnds[lane] = note.end
        // Match the bundled parser: a hold is one PPQ or longer.  Do not use
        // a wall-clock threshold here; authored files intentionally encode
        // their chart semantics in ticks.
        if (endTimeMs > maxPlayableDurationMs) throw new Error('Authored chart is too long')
        return note.end - note.start < ppq
          ? { id: `n${index + 1}`, lane, timeMs, type: 'tap' }
          : { id: `n${index + 1}`, lane, timeMs, endTimeMs, type: 'hold' }
      })
      return parseChart({ id: `${songId}-${difficulty}`, songId, schemaVersion: 1, difficulty, bpm, lanes: 4, offsetMs: 0, notes })
    }
    const density = difficulty === 'easy' ? 4 : difficulty === 'normal' ? 2 : 1
    const candidates = playback.filter((note, index) => index % density === 0)
    const laneEnds = [-1, -1, -1, -1]
    const notes: NoteData[] = []
    for (const [index, note] of candidates.entries()) {
      const preferred = note.pitch % 4
      let lane = preferred
      for (let attempt = 0; attempt < 4 && note.startMs <= laneEnds[lane]; attempt++) lane = (preferred + attempt + 1) % 4 as Lane
      if (note.startMs <= laneEnds[lane]) continue
      const hold = note.endMs - note.startMs >= Math.max(120, Math.round(60_000 / bpm / 2))
      const endTimeMs = Math.min(note.endMs, musicEndMs)
      laneEnds[lane] = endTimeMs
      notes.push(hold
        ? { id: `n${index + 1}`, lane: lane as Lane, timeMs: note.startMs, endTimeMs, type: 'hold' }
        : { id: `n${index + 1}`, lane: lane as Lane, timeMs: note.startMs, type: 'tap' })
    }
    if (!notes.length) throw new Error('Unable to generate playable charts')
    return parseChart({ id: `${songId}-${difficulty}`, songId, schemaVersion: 1, difficulty, bpm, lanes: 4, offsetMs: 0, notes })
  }
  return { bpm, tempos, music: playback, musicEndMs, charts: { easy: makeChart('easy'), normal: makeChart('normal'), hard: makeChart('hard') } }
}
