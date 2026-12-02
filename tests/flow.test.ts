import { describe, expect, it } from 'vitest'
import { composePlan, makeFallbackPlan } from '../src/flow/composer'
import { planSchema } from '../src/flow/planSchema'
import { flowCompositionToMidiBytes } from '../src/flow/midiWriter'
import { readSongMidi } from '../src/audio/midi'

const difficulties: Difficulty[] = ['easy', 'normal', 'hard']

describe('flow mode plan', () => {
  it('fallback plan 满足 schema', () => {
    for (const difficulty of difficulties) {
      for (let batch = 0; batch < 3; batch++) {
        expect(() => planSchema.parse(makeFallbackPlan(difficulty, 1, batch))).not.toThrow()
      }
    }
  })

  it('composer 输出的谱面无同轨重叠且时间递增', () => {
    for (const difficulty of difficulties) {
      const plan = planSchema.parse(makeFallbackPlan(difficulty, 2, 1))
      const { chart } = composePlan(plan, 1, 12345)
      const laneEnds: Record<number, number> = { 0: -1, 1: -1, 2: -1, 3: -1 }
      for (const note of [...chart].sort((a, b) => a.timeMs - b.timeMs)) {
        expect(note.timeMs).toBeGreaterThan(laneEnds[note.lane])
        laneEnds[note.lane] = note.type === 'hold' ? note.endTimeMs! : note.timeMs
      }
      expect(chart.length).toBeGreaterThan(0)
    }
  })

  it('midi writer 输出真实 .mid 字节且可被解析回等量音符', () => {
    const plan = planSchema.parse(makeFallbackPlan('normal', 0, 0))
    const composition = composePlan(plan, 0, 999)
    const bytes = flowCompositionToMidiBytes(composition, plan.bpm)
    // SMF 魔数 "MThd"
    expect(bytes[0]).toBe(0x4d)
    expect(bytes[1]).toBe(0x54)
    expect(bytes[2]).toBe(0x68)
    expect(bytes[3]).toBe(0x64)
    const parsed = readSongMidi(bytes, 'flow-test')
    expect(parsed.music.length).toBe(composition.music.length)
    expect(parsed.bpm).toBe(plan.bpm)
  })
})
