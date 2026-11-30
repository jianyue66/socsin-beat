import { describe, expect, it } from 'vitest'
import { classifyJudgment } from '../src/gameplay/judgment'
import { holdEarlyScore } from '../src/gameplay/score'

describe('judgment', () => {
  it('classifies exact timing boundaries', () => { expect(classifyJudgment(0)).toBe('Perfect'); expect(classifyJudgment(35)).toBe('Perfect'); expect(classifyJudgment(75)).toBe('Great'); expect(classifyJudgment(120)).toBe('Good'); expect(classifyJudgment(121)).toBe('Miss') })
  it('caps early hold release below full hold score', () => { expect(holdEarlyScore('Perfect', .5, 0)).toBeLessThan(1000); expect(holdEarlyScore('Perfect', 1, 0)).toBeLessThan(1000) })
})
