// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from '../src/app/App'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
let now: number
let nextFrame: FrameRequestCallback | undefined

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { nextFrame = callback; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => { nextFrame = undefined })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(<App />))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function press(key: string, code = key, repeat = false) {
  act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, repeat, bubbles: true, cancelable: true })) })
}

function frame(at: number) {
  now = at
  act(() => nextFrame?.(at))
}

it('starts, pauses, and resumes by keyboard without advancing the chart during pause', () => {
  press('Enter')
  frame(2000)
  press('Escape')
  const frozenNotes = host.querySelector('.note-track')?.innerHTML
  expect(frozenNotes).toContain('note tap')
  expect(host.textContent).toContain('PAUSED')
  expect(nextFrame).toBeUndefined()
  press('Escape', 'Escape', true)
  frame(7000)
  press('d', 'KeyD')
  expect(host.querySelector('.note-track')?.innerHTML).toBe(frozenNotes)
  expect(host.querySelector('.score')?.textContent).toBe('0000000')
  press('Escape')
  frame(7200)
  press('d', 'KeyD')
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')
  expect(host.querySelector('.score')?.textContent).toBe('0001000')
})

it('restarts a paused session by keyboard and resets its countdown', () => {
  press('Enter')
  frame(2200)
  press('d', 'KeyD')
  press('Escape')
  press('r', 'KeyR')
  expect(host.querySelector('.judgment')?.textContent).toBe('READY')
  expect(host.querySelector('.score')?.textContent).toBe('0000000')
  expect(nextFrame).toBeDefined()
})

it('shows a short impact in the hit lane, but not on an empty strike', () => {
  press('Enter')
  frame(2150)
  press('f', 'KeyF')
  expect(host.querySelector('.lane-impact')).toBeNull()
  press('d', 'KeyD')
  expect(host.querySelector('.lane:first-child .input-zone > .lane-impact.great')).not.toBeNull()
  expect(host.querySelector('.lane:first-child .note.tap')).toBeNull()
  expect(host.querySelector('.impact-track, .note-track .lane-impact, .note-flash')).toBeNull()
  frame(2510)
  expect(host.querySelector('.lane-impact')).toBeNull()
})

it('lights a hold while pressed and shows an impact on a timed release', () => {
  press('Enter')
  frame(3200)
  press('j', 'KeyJ')
  expect(host.querySelector('.note.hold.charging')).not.toBeNull()
  frame(4200)
  act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ' })) })
  expect(host.querySelector('.note.hold.charging')).toBeNull()
  expect(host.querySelector('.lane:nth-child(3) .input-zone > .lane-impact.perfect')).not.toBeNull()
})

it('replays button feedback on clicks and shortcuts', () => {
  const primary = host.querySelector<HTMLButtonElement>('.session-buttons button')!
  act(() => primary.click())
  const startPulse = primary.querySelector('.button-impact')
  expect(startPulse).not.toBeNull()
  press('Escape')
  const pausePulse = primary.querySelector('.button-impact')
  expect(pausePulse).not.toBeNull()
  expect(pausePulse).not.toBe(startPulse)
  act(() => primary.click())
  expect(primary.querySelector('.button-impact')).not.toBe(pausePulse)
  press('r', 'KeyR')
  expect(host.querySelector('button[aria-keyshortcuts="R"] .button-impact')).not.toBeNull()
})

it('shows a red impact when an unhit note expires', () => {
  press('Enter')
  frame(2320)
  expect(host.querySelector('.lane-impact.miss')).toBeNull()
  frame(2500)
  expect(host.querySelector('.lane:first-child .input-zone > .lane-impact.miss')).not.toBeNull()
  expect(host.querySelector('.lane:first-child .note.tap')).toBeNull()
})

it('shows a miss flash when a hold note expires at its tail', () => {
  press('Enter')
  frame(3200)
  press('j', 'KeyJ')
  frame(4400)
  expect(host.querySelector('.lane:nth-child(3) .input-zone > .lane-impact.miss')).not.toBeNull()
  expect(host.querySelector('.lane:nth-child(3) .note.hold')).toBeNull()
})

it('shows the combo counter above the playfield after a successful hit', () => {
  press('Enter')
  frame(2150)
  press('d', 'KeyD')
  expect(host.querySelector('.combo-display.active strong')?.textContent).toBe('1')
  expect(host.querySelector('.combo-display.active span')?.textContent).toBe('COMBO')
})
