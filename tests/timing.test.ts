import { describe, expect, it } from 'vitest'
import { classifyJudgment } from '../src/gameplay/judgment'
import { holdEarlyScore } from '../src/gameplay/score'
import { NOTE_TRAVEL_MS, noteY } from '../src/gameplay/timing'
import { sampleChart, sampleSessionEndMs } from '../src/shared/sampleChart'

describe('judgment', () => {
  it('classifies exact timing boundaries', () => { expect(classifyJudgment(0)).toBe('Perfect'); expect(classifyJudgment(35)).toBe('Perfect'); expect(classifyJudgment(75)).toBe('Great'); expect(classifyJudgment(120)).toBe('Good'); expect(classifyJudgment(121)).toBe('Miss') })
  it('caps early hold release below full hold score', () => { expect(holdEarlyScore('Perfect', .5, 0)).toBeLessThan(1000); expect(holdEarlyScore('Perfect', 1, 0)).toBeLessThan(1000) })
})

describe('prototype session', () => {
  it('moves notes from the top to the judgment line at hit time', () => {
    const hitMs = 2000
    expect(noteY(hitMs - NOTE_TRAVEL_MS, hitMs)).toBe(0)
    expect(noteY(hitMs - NOTE_TRAVEL_MS / 2, hitMs)).toBe(50)
    expect(noteY(hitMs, hitMs)).toBe(100)
  })

  it('keeps the session running through all notes and hold tails', () => {
    expect(sampleSessionEndMs).toBe(30_000)
    for (const note of sampleChart.notes) {
      expect(note.type === 'hold' ? note.endTimeMs : note.timeMs).toBeLessThan(sampleSessionEndMs)
    }
  })
})
