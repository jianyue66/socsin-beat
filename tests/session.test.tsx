// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from '../src/app/App'
import { writeMidi } from 'midi-file'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
let now: number
let nextFrame: FrameRequestCallback | undefined

beforeEach(() => {
  localStorage.clear()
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

it('rebinds a lane by keyboard, rejects conflicts, and uses the saved key after reload', () => {
  press('ArrowRight')
  press('ArrowRight')
  press('Enter')
  expect(host.querySelector('h2')?.textContent).toBe('键位设置')
  press('Enter')
  press('f', 'KeyF')
  expect(host.querySelector('[role="status"]')?.textContent).toContain('已用于轨道 2')
  press('r', 'KeyR')
  expect(host.querySelector('[role="status"]')?.textContent).toContain('不能绑定')
  press('Enter')
  expect(document.activeElement?.textContent).toContain('等待按键')
  press('a', 'KeyA')
  expect(document.activeElement?.textContent).toBe('轨道 1：A')

  act(() => root.unmount())
  root = createRoot(host)
  act(() => root.render(<App />))
  press('Enter')
  expect(host.querySelector('.lane-key')?.textContent).toBe('A')
  frame(2200)
  press('d', 'KeyD')
  expect(host.querySelector('.score')?.textContent).toBe('0000000')
  press('a', 'KeyA')
  expect(host.querySelector('.score')?.textContent).toBe('0001000')
  act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA' })) })
  expect(host.querySelector('.input-zone.pressed')).toBeNull()
})

it('cancels a pending change with Escape and restores the defaults', () => {
  press('ArrowRight')
  press('ArrowRight')
  press('Enter')
  press('Enter')
  press('Escape')
  expect(document.activeElement?.textContent).toBe('轨道 1：D')
  press('Enter')
  press('z', 'KeyZ')
  press('ArrowDown')
  press('Enter')
  expect(host.querySelector('[role="status"]')?.textContent).toBe('已恢复默认键位。')
  press('Escape')
  press('Enter')
  expect([...host.querySelectorAll('.lane-key')].map((key) => key.textContent)).toEqual(['D', 'F', 'J', 'K'])
})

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
  act(() => host.querySelector<HTMLButtonElement>('.main-menu [data-default]')!.click())
  expect(host.querySelector('.session-buttons .button-impact')).not.toBeNull()
  press('Escape')
  expect(host.querySelector('.pause-menu')).not.toBeNull()
  act(() => host.querySelector<HTMLButtonElement>('.pause-menu [data-default]')!.click())
  expect(host.querySelector('.session-buttons .button-impact')).not.toBeNull()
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

it('keeps a failed hold visible in gray briefly after a tail timeout', () => {
  press('Enter')
  frame(3200)
  press('j', 'KeyJ')
  frame(4400)
  expect(host.querySelector('.lane:nth-child(3) .input-zone > .lane-impact.miss')).not.toBeNull()
  expect(host.querySelector('.lane:nth-child(3) .note.hold.invalid')).not.toBeNull()
  frame(4600)
  expect(host.querySelector('.lane:nth-child(3) .note.hold')).toBeNull()
})

it('keeps a missed hold gray while its tail continues to the judgment line', () => {
  press('Enter')
  frame(3321)
  const invalid = () => host.querySelector<HTMLElement>('.lane:nth-child(3) .note.hold.invalid')
  expect(invalid()).not.toBeNull()
  const initialTop = parseFloat(invalid()!.style.top)
  frame(3800)
  expect(parseFloat(invalid()!.style.top)).toBeGreaterThan(initialTop)
  press('j', 'KeyJ')
  expect(invalid()).not.toBeNull()
  expect(host.querySelector('.score')?.textContent).toBe('0000000')
  frame(4200)
  expect(invalid()).toBeNull()
})

it('counts an early release as a hit and awards only the held proportion', () => {
  press('Enter')
  frame(3200)
  press('j', 'KeyJ')
  frame(3600)
  act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ' })) })
  expect(host.querySelector('.note.hold.invalid')).not.toBeNull()
  expect(host.querySelector('.note.hold.charging')).toBeNull()
  expect(host.querySelector('.score')?.textContent).toBe('0000400')
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')
  expect(host.querySelector('.combo-display.active strong')?.textContent).toBe('1')
  frame(4400)
  expect(host.querySelector('.score')?.textContent).toBe('0000400')
  expect(host.querySelector('.combo-display.active strong')?.textContent).toBe('1')
})

it.each([[4080, '0001000'], [4079, '0000879']])('settles an early release at %i ms with score %s', (releaseAt, expectedScore) => {
  press('Enter')
  frame(3200)
  press('j', 'KeyJ')
  frame(releaseAt)
  act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ' })) })
  expect(host.querySelector('.score')?.textContent).toBe(expectedScore)
  expect(Boolean(host.querySelector('.note.hold.invalid'))).toBe(releaseAt < 4080)
})

it('shows the combo counter above the playfield, not in the left panel', () => {
  press('Enter')
  frame(2150)
  press('d', 'KeyD')
  expect(host.querySelector('.combo-display.active strong')?.textContent).toBe('1')
  expect(host.querySelector('.combo-display.active span')?.textContent).toBe('COMBO')
  expect(host.querySelector('.side-panel')?.textContent).not.toContain('COMBO')
})

it('tracks level progress using the session clock and resets on restart', () => {
  const progress = () => Number(host.querySelector('[role="progressbar"][aria-label="关卡进度"]')?.getAttribute('aria-valuenow'))
  press('Enter')
  expect(progress()).toBe(0)
  frame(16200) // 1.2 s countdown + halfway through the 30 s session.
  expect(progress()).toBe(50)
  press('Escape')
  frame(21200)
  expect(progress()).toBe(50)
  press('Escape')
  frame(24200)
  expect(progress()).toBe(60)
  press('r', 'KeyR')
  expect(progress()).toBe(0)
})

it('shows final stats once per note and resets them on a keyboard retry', () => {
  press('Enter')
  frame(2200)
  press('d', 'KeyD')
  frame(2700)
  press('f', 'KeyF')
  frame(3200)
  press('j', 'KeyJ')
  frame(3600)
  act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ' })) })
  press('k', 'KeyK') // An empty strike breaks combo but does not count as a chart note.
  frame(31200)
  const stat = (key: string) => host.querySelector(`[data-result="${key}"]`)?.textContent
  expect(host.querySelector('h2')?.textContent).toBe('本局统计')
  expect(host.querySelector('.result-caption')?.textContent).toBe('月影幻奏 · 普通')
  expect(host.querySelector('.playfield')).toBeNull()
  expect(stat('score')).toBe('2418')
  expect(stat('combo')).toBe('3')
  expect(stat('Perfect')).toBe('3')
  expect(stat('Miss')).toBe('27')
  expect(host.querySelector('.result-stats')?.textContent).toContain('10.0%')
  expect(document.activeElement?.textContent).toContain('再玩一次')
  press('Enter')
  frame(62400)
  expect(stat('score')).toBe('0')
  expect(stat('combo')).toBe('0')
  expect(stat('Miss')).toBe('30')
  press('ArrowRight')
  press('Enter')
  expect(host.querySelector('h2')?.textContent).toBe('主菜单')
})

it('plays the selected chart and allows returning to level selection', () => {
  const click = (label: string) => {
    act(() => menuButton(label)!.click())
  }
  click('选择关卡')
  click('虚空花火')
  expect(menuButton('虚空花火')?.getAttribute('aria-pressed')).toBe('true')
  act(() => host.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="Escape"]')!.click())
  click('困难')
  click('开始游戏')
  expect(host.querySelector('.game-layout .eyebrow')?.textContent).toContain('困难')
  expect(host.querySelector('.main-menu')).toBeNull()
  frame(2200)
  press('f', 'KeyF') // Void Bloom begins on lane F, not lane D.
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')
  press('Escape')
  act(() => host.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="Q"]')?.click())
  expect(host.querySelector('.level-preview h3')?.textContent).toBe('虚空花火')
  expect(menuButton('困难')?.getAttribute('aria-pressed')).toBe('true')
})

it('navigates the main, level selection, and pause menus with the keyboard', () => {
  expect(document.activeElement?.textContent).toBe('开始游戏')
  expect(host.querySelector('#level-search')).toBeNull()
  expect(host.querySelector('#level-options')).toBeNull()
  press('ArrowDown'); press('Enter')
  expect(host.querySelector('h2')?.textContent).toBe('选择关卡')
  press('ArrowDown')
  expect(document.activeElement).toBe(host.querySelector('#level-search'))
  for (let index = 0; index < 3; index++) press('ArrowDown')
  expect(document.activeElement).toBe(menuButton('虚空花火'))
  expect(menuButton('月影幻奏')?.getAttribute('aria-pressed')).toBe('true')
  press('Enter')
  expect(host.querySelector('h2')?.textContent).toBe('选择关卡')
  expect(document.activeElement).toBe(menuButton('虚空花火'))
  expect(menuButton('虚空花火')?.getAttribute('aria-pressed')).toBe('true')
  press('Escape')
  expect(host.querySelector('h2')?.textContent).toBe('主菜单')
  expect(document.activeElement).toBe(menuButton('选择关卡'))
  press('ArrowUp'); press('ArrowUp'); press('ArrowUp')
  press('ArrowLeft')
  expect(document.activeElement?.textContent).toBe('困难')
  press('Enter')
  press('ArrowDown')
  expect(document.activeElement?.textContent).toBe('轨道 3')
  press('ArrowDown')
  press('ArrowLeft')
  press('ArrowLeft')
  expect(document.activeElement?.textContent).toBe('开始游戏')
  press('Enter')
  expect(host.querySelector('.playfield')?.getAttribute('data-phase')).toBe('running')
  press('q', 'KeyQ')
  expect(host.querySelector('.main-menu')).toBeNull()
  press('Escape')
  expect(document.activeElement?.textContent).toContain('继续游戏')
  press('ArrowRight')
  expect(document.activeElement?.textContent).toContain('重新开始')
  press('Enter')
  expect(host.querySelector('.playfield')?.getAttribute('data-phase')).toBe('running')
  press('Escape')
  press('ArrowUp')
  expect(document.activeElement?.textContent).toContain('返回主菜单')
  press('Enter')
  expect(host.querySelector('.level-preview h3')?.textContent).toBe('虚空花火')
  expect(menuButton('困难')?.getAttribute('aria-pressed')).toBe('true')
  expect(document.activeElement?.textContent).toBe('开始游戏')
})

function menuButton(label: string) {
  return [...host.querySelectorAll('button')].find((button) => (button.querySelector('.level-option-title') ?? button).textContent === label)
}

function openLevelPicker() {
  act(() => menuButton('选择关卡')!.click())
}

function searchLevels(query: string) {
  const input = host.querySelector<HTMLInputElement>('#level-search')!
  act(() => {
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  return input
}

async function chooseMidi(file: File) {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
    // Allow jsdom's native FileReader task to complete before assertions.
    await new Promise<void>((resolve) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve()
      reader.readAsArrayBuffer(file)
    })
  })
}

function importedMidiFile() {
  const bytes = Uint8Array.from(writeMidi({
    header: { format: 0, numTracks: 1, ticksPerBeat: 480 },
    tracks: [[
      { type: 'noteOn', deltaTime: 480, channel: 0, noteNumber: 64, velocity: 100 },
      { type: 'noteOff', deltaTime: 240, channel: 0, noteNumber: 64, velocity: 0 },
      { type: 'endOfTrack', deltaTime: 0 },
    ]],
  }))
  return new File([bytes], '外部曲目.mid')
}

it('imports a MIDI from the main menu and persists it until deletion is confirmed', async () => {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
  const open = vi.spyOn(input, 'click')
  press('ArrowRight'); press('ArrowRight'); press('ArrowRight'); press('Enter')
  expect(open).toHaveBeenCalledOnce()
  openLevelPicker()
  searchLevels('内置')
  press('Escape')
  await chooseMidi(importedMidiFile())
  expect(host.querySelector('.level-notice[role="status"]')?.textContent).toContain('已导入')
  openLevelPicker()
  expect(menuButton('外部曲目')?.getAttribute('aria-pressed')).toBe('true')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(4)
  press('Escape')
  act(() => menuButton('开始游戏')!.click())
  expect(host.querySelector('.playfield')?.getAttribute('data-phase')).toBe('running')
  expect(host.querySelector('.track-title h1')?.textContent).toBe('外部曲目')
  frame(1700) // 1200 ms countdown + the MIDI's 500 ms onset.
  const hitLane = [...host.querySelectorAll('.lane')].findIndex((lane) => lane.querySelector('.note'))
  expect(hitLane).toBeGreaterThanOrEqual(0)
  const key = 'dfjk'[hitLane]
  press(key, `Key${key.toUpperCase()}`)
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')

  act(() => root.unmount())
  root = createRoot(host)
  act(() => root.render(<App />))
  openLevelPicker()
  searchLevels('外部曲目 导入')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(1)
  press('ArrowDown')
  expect(document.activeElement).toBe(menuButton('外部曲目'))
  press('Enter')
  expect(host.querySelector('.level-preview h3')?.textContent).toBe('外部曲目')
  press('Escape')
  act(() => menuButton('关卡管理')!.click())
  expect(host.querySelector('h2')?.textContent).toBe('关卡管理')
  const builtIn = menuButton('月影幻奏（不可删除）')!
  expect(builtIn.getAttribute('aria-disabled')).toBe('true')
  act(() => { builtIn.focus(); builtIn.click() })
  press('Enter')
  expect(host.querySelector('h2')?.textContent).toBe('关卡管理')
  press('Escape')
  act(() => menuButton('关卡管理')!.click())
  press('ArrowUp'); press('Enter')
  expect(host.querySelector('h2')?.textContent).toBe('确认删除关卡')
  press('Enter') // Cancel is focused by default.
  expect(menuButton('删除：外部曲目')).toBeDefined()
  const failedSave = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Storage denied') })
  press('ArrowUp'); press('Enter'); press('ArrowRight'); press('Enter')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('无法保存关卡')
  expect(host.querySelector('h2')?.textContent).toBe('确认删除关卡')
  failedSave.mockRestore()
  press('Enter')
  expect(host.querySelector('[role="status"]')?.textContent).toContain('已删除')
  expect(menuButton('月影幻奏（不可删除）')).toBeDefined()
  press('Enter')
  openLevelPicker()
  expect(menuButton('外部曲目')).toBeUndefined()
  expect(menuButton('月影幻奏')?.getAttribute('aria-pressed')).toBe('true')

  act(() => root.unmount())
  root = createRoot(host)
  act(() => root.render(<App />))
  openLevelPicker()
  expect(menuButton('外部曲目')).toBeUndefined()
})

it('reports an invalid import without changing the selection', async () => {
  await chooseMidi(new File(['invalid'], '错误.mid'))
  expect(host.querySelector('[role="alert"]')).not.toBeNull()
  openLevelPicker()
  expect(menuButton('错误')).toBeUndefined()
  expect(menuButton('月影幻奏')?.getAttribute('aria-pressed')).toBe('true')
})

it('does not change the library if the browser refuses to save', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Quota exceeded', 'QuotaExceededError') })
  await chooseMidi(importedMidiFile())
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('无法保存关卡')
  openLevelPicker()
  expect(menuButton('外部曲目')).toBeUndefined()
  expect(menuButton('月影幻奏')?.getAttribute('aria-pressed')).toBe('true')
})

it('selects tracks before play, keeps the last track enabled, and excludes inactive lanes from judgment', () => {
  const laneOptions = () => [...host.querySelectorAll<HTMLButtonElement>('[aria-labelledby="menu-row-1"] button')]
  expect(laneOptions().every((button) => button.getAttribute('aria-pressed') === 'true')).toBe(true)

  // Turn lane 2 off and back on with the keyboard, then turn off lanes 2–4.
  press('ArrowUp')
  press('ArrowRight')
  press('Enter')
  expect(laneOptions()[1].getAttribute('aria-pressed')).toBe('false')
  press('Enter')
  expect(laneOptions()[1].getAttribute('aria-pressed')).toBe('true')
  for (const button of laneOptions().slice(1)) act(() => button.click())
  press('ArrowLeft')
  expect(document.activeElement).toBe(laneOptions()[0])
  expect(laneOptions()[0].getAttribute('aria-disabled')).toBe('true')
  press('Enter')
  expect(laneOptions().map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false'])
  expect(host.querySelector('.level-preview')?.textContent).toContain('短音符4长音符4')

  press('ArrowDown')
  press('Enter')
  frame(2200)
  expect(host.querySelectorAll('.lane.disabled')).toHaveLength(3)
  expect(host.querySelector('.lane.disabled .note')).toBeNull()
  expect(host.querySelectorAll('.input-zone:disabled')).toHaveLength(3)
  press('d', 'KeyD')
  frame(2700)
  press('f', 'KeyF')
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')
  expect(host.querySelector('.combo-display strong')?.textContent).toBe('1')
  frame(31200)
  expect(host.querySelector('[data-result="Perfect"]')?.textContent).toBe('1')
  expect(host.querySelector('[data-result="Miss"]')?.textContent).toBe('7')
  expect(host.querySelector('.result-stats')?.textContent).toContain('12.5%')
  press('q', 'KeyQ')
  expect(laneOptions().map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false'])
})

it('previews the focused level and difficulty without changing the confirmed selection', () => {
  const info = () => host.querySelector('.level-preview')?.textContent
  expect(info()).toContain('月影幻奏')
  expect(info()).toContain('128 BPM')
  expect(info()).toContain('0:30')
  expect(info()).toContain('短音符22长音符8')
  openLevelPicker()
  act(() => menuButton('朱月軌道')!.focus())
  expect(info()).toContain('朱月軌道')
  expect(info()).toContain('142 BPM')
  expect(info()).toContain('预览 · 普通')
  press('Enter')
  expect(info()).toContain('已选 · 普通')
  press('Escape')
  act(() => menuButton('困难')!.focus())
  expect(info()).toContain('预览 · 困难')
  act(() => menuButton('普通')!.focus())
  expect(info()).toContain('已选 · 普通')
})

it('filters the unified list by keywords without changing the confirmed level', () => {
  openLevelPicker()
  const input = searchLevels('  ｃｒｉｍｓｏｎ  内置  ')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(1)
  expect(menuButton('朱月軌道')).toBeDefined()
  expect(host.querySelector('.level-preview h3')?.textContent).toBe('月影幻奏')
  press('ArrowRight')
  expect(document.activeElement).toBe(input)
  press('ArrowDown'); press('Enter')
  expect(host.querySelector('.level-preview h3')?.textContent).toBe('朱月軌道')
  expect(input.value).toBe('  ｃｒｉｍｓｏｎ  内置  ')
  expect(menuButton('朱月軌道')?.getAttribute('aria-pressed')).toBe('true')
  searchLevels('不存在的关卡')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(0)
  expect(host.querySelector('.level-search-count')?.textContent).toContain('没有匹配')
  expect(host.querySelector('.level-preview h3')?.textContent).toBe('朱月軌道')
  press('ArrowDown')
  expect(document.activeElement?.textContent).toContain('返回主菜单')
  press('Escape')
  expect(document.activeElement).toBe(menuButton('选择关卡'))
  openLevelPicker()
  expect(host.querySelector<HTMLInputElement>('#level-search')?.value).toBe('不存在的关卡')
  searchLevels('')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(3)
  expect(menuButton('朱月軌道')?.getAttribute('aria-pressed')).toBe('true')
})
