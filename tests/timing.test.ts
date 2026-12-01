import { describe, expect, it } from 'vitest'
import { classifyJudgment } from '../src/gameplay/judgment'
import { holdScore } from '../src/gameplay/score'
import { NOTE_TRAVEL_MS, noteY } from '../src/gameplay/timing'
import { levelCatalog, sampleChart, sampleSessionEndMs } from '../src/shared/sampleChart'
import { parseChart } from '../src/chart/chartSchema'

describe('judgment', () => {
  it('classifies exact timing boundaries', () => { expect(classifyJudgment(0)).toBe('Perfect'); expect(classifyJudgment(35)).toBe('Perfect'); expect(classifyJudgment(75)).toBe('Great'); expect(classifyJudgment(120)).toBe('Good'); expect(classifyJudgment(121)).toBe('Miss') })
  it('awards hold score by the covered duration ratio', () => { expect(holdScore(1000, 1000, 3000, 1000, 2000)).toBe(500); expect(holdScore(1000, 1000, 3000, 1000, 3000)).toBe(1000); expect(holdScore(1000, 1000, 3000, 1000, 900)).toBe(0) })
  it('does not count time held before the head or after the tail', () => {
    expect(holdScore(1000, 1000, 3000, 900, 2000)).toBe(500)
    expect(holdScore(1000, 1000, 3000, 1100, 3100)).toBe(950)
  })
})

it('provides three distinct levels with valid, increasingly dense charts', () => {
  expect(levelCatalog).toHaveLength(3)
  const chartIds = new Set<string>()
  const patterns = new Set<string>()
  for (const level of levelCatalog) {
    const { easy, normal, hard } = level.charts
    patterns.add(normal.notes.map((note) => note.lane).join(','))
    expect(easy.notes.length).toBeLessThan(normal.notes.length)
    expect(normal.notes.length).toBeLessThan(hard.notes.length)
    for (const chart of [easy, normal, hard]) {
      expect(parseChart(chart)).toEqual(chart)
      expect(chart.bpm).toBe(level.bpm)
      expect(chart.notes.some((note) => note.type === 'hold')).toBe(true)
      chartIds.add(chart.id)
      const laneEnds = [-1, -1, -1, -1]
      for (const note of chart.notes) {
        expect(note.timeMs).toBeGreaterThan(laneEnds[note.lane])
        laneEnds[note.lane] = note.type === 'hold' ? note.endTimeMs : note.timeMs
      }
    }
  }
  expect(chartIds.size).toBe(9)
  expect(patterns.size).toBe(3)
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
