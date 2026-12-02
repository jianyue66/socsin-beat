import { writeMidi, type MidiData, type MidiEvent } from 'midi-file'
import type { FlowComposition } from './composer'

const PPQ = 480

type Timed = { tick: number; event: MidiEvent }

function buildTrack(name: string, events: readonly Timed[]): MidiEvent[] {
  const rank = (event: MidiEvent): number => (event.type === 'noteOff' ? 0 : 1)
  const sorted = [...events].sort((a, b) => a.tick - b.tick || rank(a.event) - rank(b.event))
  const track: MidiEvent[] = [{ type: 'trackName', deltaTime: 0, text: name }]
  let lastTick = 0
  for (const { tick, event } of sorted) {
    track.push({ ...event, deltaTime: tick - lastTick })
    lastTick = tick
  }
  track.push({ type: 'endOfTrack', deltaTime: 0 })
  return track
}

/**
 * 把一整批心流模式的组合（伴奏音乐 + 玩家谱面）写成真实 SMF Type 1 的 .mid 字节：
 * Track 0 = 伴奏（鼓/低音/和声/旋律），Track 1..3 = CHART_EASY/NORMAL/HARD。
 * 之后用项目现有的 readSongMidi 解析回来，完成「plan → MIDI → AudioBuffer」全链路。
 */
export function flowCompositionToMidiBytes(composition: FlowComposition, bpm: number): Uint8Array {
  const ticksPerMs = (bpm / 60 / 1000) * PPQ
  const toTick = (ms: number) => Math.max(0, Math.round(ms * ticksPerMs))

  const tempoTrack = buildTrack('MUSIC', [
    { tick: 0, event: { type: 'setTempo', deltaTime: 0, microsecondsPerBeat: Math.round(60_000_000 / bpm) } },
  ])

  const musicTrack = buildTrack(
    'MUSIC',
    composition.music.flatMap((note): Timed[] => [
      { tick: toTick(note.startMs), event: { type: 'noteOn', deltaTime: 0, noteNumber: note.pitch, velocity: note.velocity, channel: note.channel } },
      { tick: toTick(note.endMs), event: { type: 'noteOff', deltaTime: 0, noteNumber: note.pitch, velocity: 0, channel: note.channel } },
    ]),
  )

  const chartTrack = (name: string) =>
    buildTrack(
      name,
      composition.chart.flatMap((note): Timed[] => [
        { tick: toTick(note.timeMs), event: { type: 'noteOn', deltaTime: 0, noteNumber: 60 + note.lane, velocity: 100, channel: 3 } },
        { tick: toTick(note.type === 'hold' ? note.endTimeMs : note.timeMs + 80), event: { type: 'noteOff', deltaTime: 0, noteNumber: 60 + note.lane, velocity: 0, channel: 3 } },
      ]),
    )

  const midi: MidiData = {
    header: { format: 1, ticksPerBeat: PPQ, numTracks: 5 },
    tracks: [
      tempoTrack,
      musicTrack,
      chartTrack('CHART_EASY'),
      chartTrack('CHART_NORMAL'),
      chartTrack('CHART_HARD'),
    ],
  }
  return new Uint8Array(writeMidi(midi))
}
