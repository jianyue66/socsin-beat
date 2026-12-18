import { afterEach, expect, it, vi } from 'vitest'
import { readSongMidi } from '../src/audio/midi'
import { parseMidi } from 'midi-file'
import { prepareFlowBatch } from '../src/flow/music'
import { flowPlan, flowReply } from './flowFixture'

const local = { baseUrl: '', apiKey: '', model: '' }
const remote = { baseUrl: 'https://example.com/v1', apiKey: 'key', model: 'model' }

it('uses a single slash when the service is hosted at the domain root', async () => {
  const fetch = vi.fn(async () => flowReply(flowPlan()))
  vi.stubGlobal('fetch', fetch)
  await prepareFlowBatch('easy', [0], 0, .5, null, [], { ...remote, baseUrl: 'https://example.com/' }, new AbortController().signal)
  expect(fetch).toHaveBeenCalledWith('https://example.com/chat/completions', expect.anything())
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('round-trips playable LLM MIDI and adapts chart density without overlapping holds', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => flowReply(flowPlan())))
  const signal = new AbortController().signal
  const low = await prepareFlowBatch('hard', [2], 0, 0, .4, [], remote, signal)
  const high = await prepareFlowBatch('hard', [2], 7, 1, 1, [], remote, signal)
  expect(low.plan?.bars).toHaveLength(8)
  expect(low.durationMs).toBe(15000)
  expect(high.durationMs).toBe(low.durationMs)
  expect(high.notes.length).toBeGreaterThan(low.notes.length)
  expect(low.notes[0].timeMs).toBe(0)
  expect(high.notes[0].timeMs).toBe(0)
  expect(high.notes[0].id).not.toBe(low.notes[0].id)
  const decoded = readSongMidi(high.midi, 'test')
  expect(high.music).toEqual(decoded.music)
  expect(high.notes.map(({ id, ...note }) => ({ ...note, id: id.replace('flow-7-', '') }))).toEqual(decoded.charts.hard.notes)
  let lastEnd = -1
  for (const note of high.notes) {
    expect(note.lane).toBe(2)
    expect(note.timeMs).toBeGreaterThan(lastEnd)
    lastEnd = note.type === 'hold' ? note.endTimeMs : note.timeMs
    expect(lastEnd).toBeLessThan(high.durationMs)
  }
})

it('keeps generated chart tracks in the MIDI file but marks them silent', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => flowReply(flowPlan())))
  const batch = await prepareFlowBatch('hard', [0, 1], 0, .5, .8, [], remote, new AbortController().signal)
  const decoded = readSongMidi(batch.midi, 'test')
  const tracks = parseMidi(batch.midi).tracks
  for (const name of ['CHART_EASY', 'CHART_NORMAL', 'CHART_HARD']) {
    const track = tracks.find((events) => events.some((event) => event.type === 'trackName' && event.text === name))!
    expect(track).toContainEqual(expect.objectContaining({ type: 'controller', controllerType: 7, value: 0 }))
  }
  expect(decoded.music.length).toBeGreaterThan(0)
})

it('changes tempo, lead instrument and drum rhythm across successive batches', async () => {
  let index = 0
  vi.stubGlobal('fetch', vi.fn(async () => flowReply(flowPlan(index++))))
  const signal = new AbortController().signal
  const history: NonNullable<Awaited<ReturnType<typeof prepareFlowBatch>>['plan']>[] = []
  const batches = []
  for (let i = 0; i < 15; i++) {
    const batch = await prepareFlowBatch('normal', [0, 1], i, .5, .8, history, remote, signal)
    expect(history.slice(-5).map((plan) => plan.mood)).not.toContain(batch.plan!.mood)
    history.push(batch.plan!)
    batches.push(batch)
  }
  for (const property of [
    (batch: typeof batches[number]) => batch.durationMs,
    (batch: typeof batches[number]) => batch.music.find((note) => note.channel === 2)?.program,
    (batch: typeof batches[number]) => JSON.stringify(batch.music.filter((note) => note.channel === 9).map((note) => [note.pitch, note.startMs])),
  ]) {
    expect(new Set(batches.slice(0, 4).map(property)).size).toBe(4)
    expect(property(batches[4])).not.toBe(property(batches[3]))
  }
})

it('uses a validated remote plan and rejects invalid or repeated plans', async () => {
  const signal = new AbortController().signal
  const fetch = vi.fn().mockResolvedValueOnce(flowReply(flowPlan())).mockResolvedValueOnce(flowReply({ bars: [] })).mockResolvedValueOnce(flowReply(flowPlan(1)))
  vi.stubGlobal('fetch', fetch)
  const alternate = flowPlan(1) as NonNullable<Awaited<ReturnType<typeof prepareFlowBatch>>['plan']>
  const history = Array.from({ length: 6 }, (_, i) => ({ ...alternate, mood: `past-${i}` }))
  expect((await prepareFlowBatch('easy', [0, 1], 1, .5, null, history, remote, signal)).source).toBe('llm')
  expect(fetch).toHaveBeenCalledWith('https://example.com/v1/chat/completions', expect.objectContaining({ method: 'POST' }))
  const body = JSON.parse(fetch.mock.calls[0][1].body)
  expect(JSON.parse(body.messages[1].content).recentMusic).toEqual(history.slice(-5))
  await expect(prepareFlowBatch('easy', [0, 1], 2, .5, null, history, remote, signal)).rejects.toThrow('无效')
  await expect(prepareFlowBatch('easy', [0, 1], 2, .5, null, history, remote, signal)).rejects.toThrow('重复')
  await expect(prepareFlowBatch('easy', [0, 1], 2, .5, null, history, local, signal)).rejects.toThrow('API Key')
})

it('times out stalled endpoints and propagates caller cancellation', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  const controller = new AbortController()
  const pending = prepareFlowBatch('easy', [0], 0, .5, null, [], remote, controller.signal)
  const timedOut = expect(pending).rejects.toThrow('超时')
  await vi.advanceTimersByTimeAsync(60_000)
  await timedOut
  const next = prepareFlowBatch('easy', [0], 1, .5, null, [], remote, controller.signal)
  const rejected = expect(next).rejects.toMatchObject({ name: 'AbortError' })
  controller.abort()
  await rejected
})
