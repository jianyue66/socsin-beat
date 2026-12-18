// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from '../src/app/App'
import { writeMidi } from 'midi-file'
import { flowPlan, flowReply } from './flowFixture'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
let now: number
let nextFrame: FrameRequestCallback | undefined

function createClockTransport() {
  let startedAt = 0, frozen = 0, running = false
  const getTimeMs = () => frozen + (running ? now - startedAt : 0)
  return {
    start: (_notes: unknown, _duration: number, countdown: number) => { frozen = -countdown; startedAt = now; running = true },
    getTimeMs,
    pause: () => { frozen = getTimeMs(); running = false; return frozen },
    resume: () => { startedAt = now; running = true },
    stop: () => { running = false; frozen = 0 },
    dispose: () => { running = false },
  }
}

function renderApp() { act(() => root.render(<App createTransport={createClockTransport} />)) }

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
  renderApp()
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

function expectRhythmHud() {
  expect(host.querySelector('[aria-label="节奏条"]')).not.toBeNull()
  expect(host.querySelector('.score')).toBeNull()
  expect(host.querySelector('.combo-display')).not.toBeNull()
}

it('opens LLM settings separately and does not persist the API key', () => {
  localStorage.setItem('socsin-beat:llm-settings', JSON.stringify({ model: 'old-model', apiKey: 'old-key' }))
  act(() => root.unmount())
  root = createRoot(host)
  renderApp()
  expect(localStorage.getItem('socsin-beat:llm-settings')).not.toContain('old-key')
  openLlmSettings()
  expect(host.querySelector('h2')?.textContent).toBe('LLM 设置')
  const key = host.querySelector<HTMLInputElement>('input[type="password"]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(key, 'test-key')
    key.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => menuButton('保存')!.click())
  expect(host.querySelector('h2')?.textContent).toBe('主菜单')
  expect(localStorage.getItem('socsin-beat:llm-settings')).not.toContain('test-key')
  openLlmSettings()
  expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('test-key')
  act(() => root.unmount())
  root = createRoot(host)
  renderApp()
  openLlmSettings()
  expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('')
})

it('starts flow with one batch and plays beyond it without a progress bar', async () => {
  let index = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => {
    const batch = index++
    await gate
    return flowReply(flowPlan(batch))
  })
  vi.stubGlobal('fetch', fetch)
  openLlmSettings()
  const key = host.querySelector<HTMLInputElement>('input[type="password"]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(key, 'test-key')
    key.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => menuButton('保存')!.click())
  const clock = { currentTime: 0, resume: async () => {}, close: async () => {}, destination: {},
    createBufferSource: () => ({ start() {}, stop() {}, connect() {}, disconnect() {} }) }
  vi.stubGlobal('AudioContext', function () { return clock })
  vi.stubGlobal('OfflineAudioContext', class {
    constructor(_channels: number, readonly length: number) {}
    createBuffer() { return { duration: this.length / 32000, getChannelData: () => new Float32Array(this.length) } }
    createBufferSource() { return { connect() {}, start() {} } }
    async startRendering() { return this.createBuffer() }
  })
  clickMenu('心流模式')
  await act(async () => { menuButton('开始心流')!.click() })
  expect(fetch).toHaveBeenCalledTimes(1)
  await act(async () => release())
  await vi.waitFor(async () => {
    await act(async () => {})
    expect(host.querySelector('.playfield')?.getAttribute('data-phase')).toBe('running')
  })
  expect(host.querySelector('.playfield')?.getAttribute('data-phase')).toBe('running')
  expectRhythmHud()
  expect(host.querySelector('[role="progressbar"]')).toBeNull()
  expect(host.querySelector('.track-title')?.textContent).toContain('已生成 1 批 · 每批 8 小节')
  clock.currentTime = 4
  await act(async () => nextFrame?.(4000))
  expect(host.querySelector('.track-title')?.textContent).toContain('已生成 2 批')
  clock.currentTime = 17
  await act(async () => nextFrame?.(17000))
  expect(host.querySelector('.track-title')?.textContent).toContain('已生成 3 批')
  const payload = JSON.parse(String(fetch.mock.calls[2][1].body))
  expect(JSON.parse(payload.messages[1].content).recentBatchHitRates).toEqual([0])
  expect(host.querySelector('.playfield')?.getAttribute('data-phase')).toBe('running')
  expect(host.textContent).toContain('最近 32 个音符）：0.0%')
  press('Escape')
  act(() => host.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="Q"]')!.click())
  expect(host.querySelector('h2')?.textContent).toBe('保存本次心流音乐')
  const choices = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  expect(choices).toHaveLength(3)
  expect(choices[0].labels?.[0].textContent).toContain('星轨 1')
  expect(menuButton('下载所选')?.getAttribute('aria-disabled')).toBe('true')
  act(() => choices[0].click())
  expect(choices.filter((choice) => choice.checked)).toHaveLength(1)
  act(() => menuButton('全选')!.click())
  expect(choices.every((choice) => choice.checked)).toBe(true)
  act(() => menuButton('全不选')!.click())
  expect(choices.every((choice) => !choice.checked)).toBe(true)
  act(() => menuButton('返回主菜单')!.click())
  expect(host.querySelector('h2')?.textContent).toBe('主菜单')
})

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
  renderApp()
  press('Enter')
  expect(host.querySelector('.lane-key')?.textContent).toBe('A')
  frame(2200)
  press('d', 'KeyD')
  expect(host.querySelector('.lane:first-child .note.tap')).not.toBeNull()
  expect(host.querySelector('.lane-impact')).toBeNull()
  press('a', 'KeyA')
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')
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
  expect(host.querySelector('.judgment')?.textContent).toBe('PAUSED')
  press('Escape')
  frame(7200)
  press('d', 'KeyD')
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')
})

it('restarts a paused session by keyboard and resets its countdown', () => {
  press('Enter')
  frame(2200)
  press('d', 'KeyD')
  expect(host.querySelector('.side-panel')?.textContent).toContain('实时命中率：100.0%')
  press('Escape')
  press('r', 'KeyR')
  expect(host.querySelector('.judgment')?.textContent).toBe('READY')
  expect(host.querySelector('.side-panel')?.textContent).toContain('实时命中率：—')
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
  expect(host.querySelector('.lane:nth-child(3) .lane-impact:not(.miss)')).toBeNull()
  frame(4200)
  expect(invalid()).toBeNull()
})

it('counts an early release using the head judgment while leaving the hold invalid', () => {
  press('Enter')
  frame(3150)
  press('j', 'KeyJ')
  frame(3600)
  act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ' })) })
  expect(host.querySelector('.note.hold.invalid')).not.toBeNull()
  expect(host.querySelector('.note.hold.charging')).toBeNull()
  expect(host.querySelector('.judgment')?.textContent).toBe('Great')
  expect(host.querySelector('.lane:nth-child(3) .lane-impact.great')).not.toBeNull()
})

it.each([[4080, 'Good', false], [4079, 'Perfect', true]] as const)(
  'settles a hold released at %i ms as %s', (releaseAt, grade, invalid) => {
    press('Enter')
    frame(3200)
    press('j', 'KeyJ')
    frame(releaseAt)
    act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ' })) })
    expect(Boolean(host.querySelector('.note.hold.invalid'))).toBe(invalid)
    expect(host.querySelector('.judgment')?.textContent).toBe(grade)
    frame(31200)
    expect(host.querySelector(`[data-result="${grade}"]`)?.textContent).toBe('1')
    expect(host.querySelector('[data-result="Miss"]')?.textContent).toBe('29')
  },
)

it('changes the rhythm indicator as the session clock advances', () => {
  const transforms = () => [...host.querySelectorAll<HTMLElement>('[aria-label="节奏条"] [style]')]
    .map((segment) => segment.style.transform).filter(Boolean)
  press('Enter')
  expectRhythmHud()
  frame(1200)
  const onStart = transforms()
  expect(onStart.length).toBeGreaterThan(0)
  frame(1350)
  expect(transforms()).toHaveLength(onStart.length)
  expect(transforms()).not.toEqual(onStart)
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
  press('k', 'KeyK') // An empty strike does not count as a chart note.
  frame(31200)
  const stat = (key: string) => host.querySelector(`[data-result="${key}"]`)?.textContent
  expect(host.querySelector('h2')?.textContent).toBe('本局统计')
  expect(host.querySelector('.result-caption')?.textContent).toBe('月影幻奏 · 普通')
  expect(host.querySelector('.playfield')).toBeNull()
  expect(stat('Perfect')).toBe('3')
  expect(stat('Miss')).toBe('27')
  expect(host.querySelector('.result-stats')?.textContent).toContain('10.0%')
  expect(host.querySelector('[data-result="score"]')).toBeNull()
  expect(host.querySelector('[data-result="combo"]')).not.toBeNull()
  expect(document.activeElement?.textContent).toContain('再玩一次')
  press('Enter')
  frame(62400)
  expect(stat('Perfect')).toBe('0')
  expect(stat('Miss')).toBe('30')
  expect(host.querySelector('.result-stats')?.textContent).toContain('0.0%')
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
  click('返回主菜单')
  click('困难')
  click('开始游戏')
  expect(host.querySelector('.game-layout .eyebrow')?.textContent).toContain('困难')
  expect(host.querySelector('.main-menu')).toBeNull()
  frame(2200)
  press('f', 'KeyF') // Void Bloom begins on lane F, not lane D.
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')
  press('Escape')
  act(() => host.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="Q"]')?.click())
  click('选择关卡')
  expect(menuButton('虚空花火')?.getAttribute('aria-pressed')).toBe('true')
  click('返回主菜单')
  expect(menuButton('困难')?.getAttribute('aria-pressed')).toBe('true')
})

it('navigates both menus by arrows and activates the focused button with Enter', () => {
  expect(document.activeElement?.textContent).toBe('开始游戏')
  press('ArrowDown')
  expect(document.activeElement).toBe(menuButton('心流模式'))
  press('ArrowUp')
  press('ArrowRight'); press('Enter')
  press('ArrowDown')
  expect(document.activeElement).toBe(host.querySelector('#level-search'))
  for (let index = 0; index < 3; index++) press('ArrowDown')
  expect(document.activeElement).toBe(menuButton('虚空花火'))
  expect(menuButton('月影幻奏')?.getAttribute('aria-pressed')).toBe('true')
  press('Enter')
  expect(menuButton('虚空花火')?.getAttribute('aria-pressed')).toBe('true')
  press('ArrowDown'); press('Enter')
  press('ArrowUp'); press('ArrowUp'); press('ArrowRight'); press('ArrowRight')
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

function clickMenu(label: string) {
  act(() => menuButton(label)!.click())
}

function openLlmSettings() {
  clickMenu('心流模式')
  clickMenu('LLM 设置')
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

it('imports a MIDI from the selection menu and persists it until deletion is confirmed', async () => {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
  const open = vi.spyOn(input, 'click')
  press('ArrowRight'); press('ArrowRight'); press('ArrowRight'); press('Enter')
  expect(open).toHaveBeenCalledOnce()
  await chooseMidi(importedMidiFile())
  expect(host.querySelector('.level-notice[role="status"]')?.textContent).toContain('已导入')
  clickMenu('选择关卡')
  expect(menuButton('外部曲目')?.getAttribute('aria-pressed')).toBe('true')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(4)
  clickMenu('返回主菜单')
  act(() => menuButton('开始游戏')!.click())
  expect(host.querySelector('.playfield')?.getAttribute('data-phase')).toBe('running')
  expectRhythmHud()
  expect(host.querySelector('.track-title h1')?.textContent).toBe('外部曲目')
  frame(1700) // 1200 ms countdown + the MIDI's 500 ms onset.
  const hitLane = [...host.querySelectorAll('.lane')].findIndex((lane) => lane.querySelector('.note'))
  expect(hitLane).toBeGreaterThanOrEqual(0)
  const key = 'dfjk'[hitLane]
  press(key, `Key${key.toUpperCase()}`)
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')

  act(() => root.unmount())
  root = createRoot(host)
  renderApp()
  clickMenu('选择关卡')
  searchLevels('外部曲目 导入')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(1)
  press('ArrowDown')
  expect(document.activeElement).toBe(menuButton('外部曲目'))
  press('Enter')
  expect(menuButton('外部曲目')?.getAttribute('aria-pressed')).toBe('true')
  clickMenu('返回主菜单')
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
  press('ArrowUp'); press('Enter'); press('ArrowRight'); await act(async () => press('Enter'))
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('无法保存关卡')
  expect(host.querySelector('h2')?.textContent).toBe('确认删除关卡')
  failedSave.mockRestore()
  await act(async () => press('Enter'))
  expect(host.querySelector('[role="status"]')?.textContent).toContain('已删除')
  expect(menuButton('月影幻奏（不可删除）')).toBeDefined()
  press('Enter')
  clickMenu('选择关卡')
  expect(menuButton('外部曲目')).toBeUndefined()
  expect(menuButton('月影幻奏')?.getAttribute('aria-pressed')).toBe('true')

  act(() => root.unmount())
  root = createRoot(host)
  renderApp()
  clickMenu('选择关卡')
  expect(menuButton('外部曲目')).toBeUndefined()
})

it('reports an invalid import without changing the selection', async () => {
  await chooseMidi(new File(['invalid'], '错误.mid'))
  expect(host.querySelector('[role="alert"]')).not.toBeNull()
  clickMenu('选择关卡')
  expect(menuButton('错误')).toBeUndefined()
  expect(menuButton('月影幻奏')?.getAttribute('aria-pressed')).toBe('true')
})

it('rejects a ninth MIDI without removing any saved levels', async () => {
  for (let i = 0; i < 8; i++) await chooseMidi(importedMidiFile())
  await chooseMidi(importedMidiFile())
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('最多只能导入 8 个关卡')
  clickMenu('选择关卡')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(11)
})

it('does not change the library if the browser refuses to save', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Quota exceeded', 'QuotaExceededError') })
  await chooseMidi(importedMidiFile())
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('无法保存关卡')
  clickMenu('选择关卡')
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
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')
  frame(2700)
  press('f', 'KeyF')
  expect(host.querySelector('.judgment')?.textContent).toBe('Perfect')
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
  clickMenu('选择关卡')
  act(() => menuButton('朱月軌道')!.focus())
  expect(info()).toContain('朱月軌道')
  expect(info()).toContain('142 BPM')
  expect(info()).toContain('预览 · 普通')
  press('Enter')
  expect(info()).toContain('已选 · 普通')
  clickMenu('返回主菜单')
  act(() => menuButton('困难')!.focus())
  expect(info()).toContain('预览 · 困难')
  act(() => menuButton('普通')!.focus())
  expect(info()).toContain('已选 · 普通')
})

it('filters the unified list by keywords without changing the confirmed level', () => {
  clickMenu('选择关卡')
  const input = searchLevels('  ｃｒｉｍｓｏｎ  内置  ')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(1)
  expect(menuButton('朱月軌道')).toBeDefined()
  expect(host.querySelector('.level-preview h3')?.textContent).toBe('月影幻奏')
  press('ArrowRight')
  expect(document.activeElement).toBe(input)
  press('ArrowDown'); press('Enter')
  expect(menuButton('朱月軌道')?.getAttribute('aria-pressed')).toBe('true')
  searchLevels('不存在的关卡')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(0)
  expect(host.querySelector('.level-search-count')?.textContent).toContain('没有匹配')
  expect(host.querySelector('.level-preview h3')?.textContent).toBe('朱月軌道')
  press('ArrowDown')
  expect(document.activeElement).toBe(menuButton('返回主菜单'))
  searchLevels('')
  expect(host.querySelectorAll('#level-options li')).toHaveLength(3)
  expect(menuButton('朱月軌道')?.getAttribute('aria-pressed')).toBe('true')
})

it('settles an expired note before judging the next hit between frames', async () => {
  const bytes = Uint8Array.from(writeMidi({
    header: { format: 0, numTracks: 1, ticksPerBeat: 480 },
    tracks: [[
      { type: 'noteOn', deltaTime: 480, channel: 0, noteNumber: 60, velocity: 100 },
      { type: 'noteOff', deltaTime: 48, channel: 0, noteNumber: 60, velocity: 0 },
      { type: 'noteOn', deltaTime: 432, channel: 0, noteNumber: 61, velocity: 100 },
      { type: 'noteOff', deltaTime: 48, channel: 0, noteNumber: 61, velocity: 0 },
      { type: 'noteOn', deltaTime: 72, channel: 0, noteNumber: 62, velocity: 100 },
      { type: 'noteOff', deltaTime: 48, channel: 0, noteNumber: 62, velocity: 0 },
      { type: 'endOfTrack', deltaTime: 0 },
    ]],
  }))
  await chooseMidi(new File([bytes], 'combo-demo.mid'))
  clickMenu('困难'); clickMenu('开始游戏')
  frame(1700); press('d', 'KeyD')
  frame(2319); now = 2325; press('j', 'KeyJ')
  frame(2336); frame(4000)
  expect(host.querySelector('[data-result="Perfect"]')?.textContent).toBe('2')
  expect(host.querySelector('[data-result="Miss"]')?.textContent).toBe('1')
  expect(host.querySelector('[data-result="combo"]')?.textContent).toBe('1')
})

it('keeps a hold active until all input sources release the lane', () => {
  press('Enter'); frame(3200); press('j', 'KeyJ')
  const zone = host.querySelector<HTMLButtonElement>('.lane:nth-child(3) .input-zone')!
  zone.setPointerCapture = () => {}
  frame(3300)
  act(() => zone.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true })))
  act(() => zone.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true })))
  expect(host.querySelector('.lane:nth-child(3) .note.hold.charging')).not.toBeNull()
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyJ' })))
  expect(zone.classList.contains('pressed')).toBe(false)
})

it('clears held inputs when a paused page becomes hidden', () => {
  press('Enter'); frame(3200); press('j', 'KeyJ'); frame(3500); press('Escape')
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  act(() => document.dispatchEvent(new Event('visibilitychange')))
  hidden.mockReturnValue(false)
  press('Escape')
  expect(host.querySelector('.input-zone.pressed')).toBeNull()
  expect(host.querySelector('.note.hold.charging')).toBeNull()
})

it('pauses and clears held inputs on window blur', () => {
  press('Enter'); frame(3200); press('j', 'KeyJ')
  act(() => window.dispatchEvent(new Event('blur')))
  expect(host.querySelector('.playfield')?.getAttribute('data-phase')).toBe('paused')
  press('Escape')
  expect(host.querySelector('.input-zone.pressed')).toBeNull()
  expect(host.querySelector('.note.hold.charging')).toBeNull()
})

it('reports unsupported Web Audio instead of silently starting the real app', async () => {
  vi.stubGlobal('AudioContext', undefined)
  vi.stubGlobal('webkitAudioContext', undefined)
  act(() => root.unmount())
  root = createRoot(host)
  act(() => root.render(<App />))
  await act(async () => press('Enter'))
  expect(host.querySelector('.playfield')).toBeNull()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('AudioContext')
})

it('does not hide the generation failure on pause and resume', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(flowReply(flowPlan())).mockResolvedValue(flowReply({ bars: [] }))
  vi.stubGlobal('fetch', fetch)
  openLlmSettings()
  const key = host.querySelector<HTMLInputElement>('input[type="password"]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(key, 'test-key')
    key.dispatchEvent(new Event('input', { bubbles: true }))
  })
  clickMenu('保存')
  const clock = { currentTime: 0, resume: async () => {}, close: async () => {}, destination: {}, createBufferSource: () => ({start() {}, stop() {}, connect() {}, disconnect() {}}) }
  vi.stubGlobal('AudioContext', function () { return clock })
  vi.stubGlobal('OfflineAudioContext', class {
    constructor(_channels: number, readonly length: number) {}
    createBuffer() { return { duration: this.length / 32000, getChannelData: () => new Float32Array(this.length) } }
    createBufferSource() { return { connect() {}, start() {} } }
    async startRendering() { return this.createBuffer() }
  })
  clickMenu('心流模式')
  await act(async () => { menuButton('开始心流')!.click() })
  await vi.waitFor(() => expect(host.querySelector('.playfield')?.getAttribute('data-phase')).toBe('running'))
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  try {
    clock.currentTime = 4
    await act(async () => { nextFrame?.(4000); await vi.advanceTimersByTimeAsync(10000) })
    expect(fetch).toHaveBeenCalledTimes(7)
    expect(host.textContent).toContain('LLM 生成失败，已重试 5 次')
    press('Escape')
    await act(async () => press('Escape'))
    clock.currentTime = 30
    await act(async () => nextFrame?.(30000))
    expect(fetch).toHaveBeenCalledTimes(7)
    expect(host.textContent).toContain('LLM 生成失败，已重试 5 次')
  } finally { vi.useRealTimers() }
})
