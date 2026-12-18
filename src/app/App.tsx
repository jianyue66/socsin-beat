import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { difficultyLabels } from '../shared/sampleChart'
import { levelCatalog, sessionEndMs as getSessionEndMs } from '../shared/midiCatalog'
import { MidiTransport, type SongTransport } from '../audio/MidiTransport'
import { renderDurationMs } from '../audio/synth'
import { classifyJudgment, WINDOWS } from '../gameplay/judgment'
import { beatAt } from '../gameplay/rhythm'
import { NOTE_TRAVEL_MS, noteY } from '../gameplay/timing'
import type { Difficulty, JudgmentGrade, Lane, NoteData } from '../shared/types'
import { SessionMenu } from './SessionMenu'
import { KeySettings } from './KeySettings'
import { LlmSettings } from './LlmSettings'
import { FlowExport } from './FlowExport'
import { FlowSession, type FlowExportBatch } from '../flow/session'
import { FLOW_BATCH_BARS } from '../flow/music'
import { loadFlowSettings } from '../flow/settings'
import { LevelManager } from './LevelManager'
import { LevelPicker } from './LevelPicker'
import { importLevel, loadImportedLevels, readMidiFile, removeImportedLevel, storageKey } from '../shared/importedLevels'
import { keyLabel, loadBindings } from '../input/keyBindings'

type Runtime = NoteData & { resolved: boolean; finalGrade?: JudgmentGrade; hold?: JudgmentGrade; invalidUntilMs?: number }
type SessionPhase = 'idle' | 'level-select' | 'flow-menu' | 'loading' | 'running' | 'paused' | 'result' | 'settings' | 'manage' | 'llm' | 'flow-export'
type GameTransport = Omit<SongTransport, 'start' | 'resume'> & {
  start: (...args: Parameters<SongTransport['start']>) => void | Promise<void>
  resume: () => void | Promise<void>
}
const createMidiTransport = () => new MidiTransport()
type HitEffect = { id: string; lane: Lane; atMs: number; grade: JudgmentGrade }
const lanes = [0, 1, 2, 3] as const
const difficulties = ['easy', 'normal', 'hard'] as const
const countdownMs = 1200
const hitDurationMs = 360
const invalidHoldMinMs = 200

function chartEndMs(notes: NoteData[]) {
  return notes.reduce((end, note) => Math.max(end, note.type === 'hold' ? note.endTimeMs : note.timeMs), 0)
}

function invalidateHold(note: Runtime, timeMs: number) {
  if (note.type === 'hold') note.invalidUntilMs = Math.max(note.endTimeMs, timeMs + invalidHoldMinMs)
}

export function App({ createTransport = createMidiTransport }: { createTransport?: () => GameTransport }) {
  const [phase, setPhase] = useState<SessionPhase>('idle')
  const [bindings, setBindings] = useState(loadBindings)
  const [selectedSong, setSelectedSong] = useState(levelCatalog[0].id)
  const [levelQuery, setLevelQuery] = useState('')
  const [importedLevels, setImportedLevels] = useState(loadImportedLevels)
  const [importing, setImporting] = useState(false)
  const [importMessage, setImportMessage] = useState('')
  const [importError, setImportError] = useState('')
  const midiInput = useRef<HTMLInputElement>(null)
  const [difficulty, setDifficulty] = useState<Difficulty>('normal')
  const [selectedLanes, setSelectedLanes] = useState<boolean[]>([true, true, true, true])
  const [preview, setPreview] = useState<{ song: string } | { difficulty: Difficulty } | null>(null)
  const [time, setTime] = useState(0)
  const [judged, setJudged] = useState({ hits: 0, total: 0 })
  const [{ current: combo, best: maxCombo }, setStreak] = useState({ current: 0, best: 0 })
  const setCombo = (update: number | ((current: number) => number)) => {
    setStreak(({ current, best }) => {
      const next = typeof update === 'function' ? update(current) : update
      return { current: next, best: Math.max(best, next) }
    })
  }
  const [lastJudgment, setLastJudgment] = useState<JudgmentGrade | 'READY'>('READY')
  const [held, setHeld] = useState<Record<number, boolean>>({})
  const [hits, setHits] = useState<HitEffect[]>([])
  const [buttonPulses, setButtonPulses] = useState({ primary: 0, restart: 0 })
  const transport = useRef<GameTransport | FlowSession['transport'] | null>(null)
  const flow = useRef<FlowSession | null>(null)
  const [isFlow, setIsFlow] = useState(false)
  const [generatedBatches, setGeneratedBatches] = useState(0)
  const [exportBatches, setExportBatches] = useState<FlowExportBatch[]>([])
  const [flowHitRate, setFlowHitRate] = useState<number | null>(null)
  const [flowError, setFlowError] = useState('')
  const [llm, setLlm] = useState(loadFlowSettings)
  const audioRequest = useRef(0)
  const resuming = useRef(false)
  const [audioError, setAudioError] = useState('')
  const pausedAtMs = useRef(0)
  const pausedReleases = useRef(new Set<Lane>())
  const activeInputs = useRef(new Map<Lane, Set<string>>())
  const notes = useRef<Runtime[]>([])
  const raf = useRef<number | undefined>(undefined)
  const pauseButton = useRef<HTMLButtonElement>(null)
  const levels = [...levelCatalog, ...importedLevels.map(({ level }) => level)]
  const levelIndex = Math.max(0, levels.findIndex(({ id }) => id === selectedSong))
  const level = levels[levelIndex]
  const chart = level.charts[difficulty]
  const playableNotes = chart.notes.filter((note) => selectedLanes[note.lane])
  const renderedEndMs = useMemo(() => renderDurationMs(level.music), [level.music])
  const sessionEndMs = isFlow ? Infinity : getSessionEndMs(level.musicEndMs, chartEndMs(chart.notes), renderedEndMs)
  const previewLevel = preview && 'song' in preview ? levels.find(({ id }) => id === preview.song) ?? level : level
  const previewDifficulty = preview && 'difficulty' in preview ? preview.difficulty : difficulty

  const importMidi = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || importing) return
    setImportMessage('')
    setImportError('')
    setImporting(true)
    try {
      const { item, items } = await importLevel(file.name, await readMidiFile(file))
      setImportedLevels(items)
      setSelectedSong(item.level.id)
      setLevelQuery('')
      setPreview(null)
      setImportMessage(`已导入「${item.level.title}」，可以开始游戏。`)
    } catch (cause) {
      setImportError(`导入失败：${cause instanceof Error ? cause.message : '无法导入此 MIDI 文件。'}`)
    } finally { setImporting(false) }
  }

  const deleteImportedLevel = async (id: string) => {
    if (!importedLevels.some(({ record }) => record.id === id)) throw new Error('只能删除已导入的关卡。')
    const next = await removeImportedLevel(id)
    setImportedLevels(next)
    if (selectedSong === id) setSelectedSong(levelCatalog[0].id)
    setLevelQuery('')
    setPreview(null)
  }

  useEffect(() => {
    if (phase === 'running' || phase === 'paused' || phase === 'loading' || phase === 'result') return
    const sync = () => {
      const items = loadImportedLevels()
      setImportedLevels(items)
      setSelectedSong((id) => id.startsWith('imported-') && !items.some(({ record }) => record.id === id) ? levelCatalog[0].id : id)
    }
    const changed = (event: StorageEvent) => { if (event.key === storageKey || event.key === null) sync() }
    sync()
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [phase])

  useEffect(() => {
    if (phase === 'running') pauseButton.current?.focus()
  }, [phase])

  useEffect(() => () => {
    audioRequest.current++
    if (flow.current) flow.current.dispose()
    else transport.current?.dispose()
    flow.current = null
    transport.current = null
  }, [])

  const runAudio = (operation: () => void | Promise<void>, ready: () => void, fallback: 'idle' | 'paused', showCause = false) => {
    const request = ++audioRequest.current
    setAudioError('')
    const success = () => { if (request === audioRequest.current) ready() }
    const failure = (cause: unknown) => {
      if (request !== audioRequest.current) return
      resuming.current = false
      if (fallback === 'idle') {
        notes.current = []
        if (flow.current) flow.current.dispose()
        else transport.current?.dispose()
        flow.current = null
        transport.current = null
      }
      setAudioError(showCause && cause instanceof Error ? cause.message : '音乐无法播放。请检查浏览器的音频权限后重试。')
      setPhase(fallback)
    }
    try {
      const pending = operation()
      if (pending) void pending.then(success, failure)
      else success()
    } catch (cause) { failure(cause) }
  }

  const pulseButton = (button: keyof typeof buttonPulses) => {
    setButtonPulses((previous) => ({ ...previous, [button]: previous[button] + 1 }))
  }

  const startSession = (endless: boolean) => {
    if (importing || (!endless && !playableNotes.length)) return
    if (flow.current) {
      flow.current.dispose()
      flow.current = null
      transport.current = null
    }
    setIsFlow(endless)
    setGeneratedBatches(0)
    setFlowHitRate(null)
    setFlowError('')
    setPreview(null)
    pulseButton(phase === 'idle' ? 'primary' : 'restart')
    notes.current = endless ? [] : playableNotes.map((n) => ({ ...n, resolved: false, hold: undefined }))
    pausedReleases.current.clear()
    activeInputs.current.clear()
    setHits([])
    setTime(-countdownMs); setJudged({ hits: 0, total: 0 }); setStreak({ current: 0, best: 0 }); setHeld({}); setLastJudgment('READY')
    resuming.current = false
    setPhase('loading')
    runAudio(() => {
      if (endless) {
        transport.current?.dispose()
        transport.current = null
        const session = new FlowSession(difficulty, lanes.filter((lane) => selectedLanes[lane]), llm,
          (batch) => {
            notes.current.push(...batch.map((note) => ({ ...note, resolved: false })))
            setGeneratedBatches((count) => count + 1)
          }, setFlowHitRate)
        flow.current = session
        transport.current = session.transport
        return session.start(Math.max(countdownMs, NOTE_TRAVEL_MS))
      }
      if (!transport.current || 'unlock' in transport.current) transport.current = createTransport()
      return transport.current.start(level.music, level.musicEndMs + 180, countdownMs)
    }, () => {
      if (document.hidden) {
        pausedAtMs.current = transport.current!.pause()
        setPhase('paused')
      } else setPhase('running')
    }, 'idle', true)
  }
  const start = () => startSession(phase !== 'idle' && isFlow)
  const expireNotes = (songTime: number) => {
    for (const note of notes.current) {
      const expired = note.type === 'hold' && note.hold
        ? songTime > note.endTimeMs + WINDOWS.tail
        : songTime > note.timeMs + WINDOWS.good
      if (!note.resolved && expired) {
        note.resolved = true
        note.finalGrade = 'Miss'
        if (flow.current) flow.current.record(note.id, false)
        else setJudged(({ hits, total }) => ({ hits, total: total + 1 }))
        setCombo(0)
        note.hold = undefined
        invalidateHold(note, songTime)
        setHits((previous) => [...previous.filter((hit) => songTime - hit.atMs < hitDurationMs), {
          id: `${note.id}-miss`, lane: note.lane, atMs: songTime, grade: 'Miss',
        }])
        setLastJudgment('Miss')
      }
    }
  }
  useEffect(() => {
    if (phase !== 'running') return
    const tick = () => {
      const songTime = transport.current!.getTimeMs()
      expireNotes(songTime)
      if (flow.current) {
        notes.current = notes.current.filter((note) => !note.resolved || (note.invalidUntilMs ?? 0) > songTime)
        flow.current.update(songTime, (cause) => setFlowError(`${cause instanceof Error ? cause.message : '心流音乐生成失败。'} 剩余批次仍可游玩；可暂停后重开或退出。`))
      }
      setTime(Math.min(songTime, sessionEndMs))
      if (songTime >= sessionEndMs) { transport.current?.stop(); setPhase('result'); setHeld({}); return }
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => { if (raf.current) cancelAnimationFrame(raf.current) }
  }, [phase, chart, sessionEndMs])

  const showHit = (note: NoteData, action: 'down' | 'up', atMs: number, grade: JudgmentGrade) => {
    const hit = { id: `${note.id}-${action}`, lane: note.lane, atMs, grade }
    setHits((previous) => [...previous.filter((h) => atMs - h.atMs < hitDurationMs), hit])
  }

  const judge = (lane: Lane, action: 'down' | 'up', time: number) => {
    if (time < 0 || time >= sessionEndMs) return
    expireNotes(time)
    const candidate = notes.current.filter((n) => !n.resolved && n.lane === lane && (action === 'down' ? !n.hold && Math.abs(n.timeMs - time) <= WINDOWS.good : n.type === 'hold' && n.hold)).sort((a, b) => Math.abs(a.timeMs - time) - Math.abs(b.timeMs - time))[0]
    if (action === 'down') {
      if (!candidate) { setCombo(0); setLastJudgment('Miss'); return }
      const grade = classifyJudgment(time - candidate.timeMs)
      showHit(candidate, 'down', time, grade)
      if (candidate.type === 'tap') settleHit(candidate, grade)
      else candidate.hold = grade
      setCombo((current) => grade === 'Miss' ? 0 : current + 1)
      setLastJudgment(grade)
    } else if (candidate?.type === 'hold' && candidate.hold) {
      if (time > candidate.endTimeMs + WINDOWS.tail) return // The timeout path will resolve this miss.
      const headGrade = candidate.hold
      candidate.hold = undefined
      const tailError = time - candidate.endTimeMs
      const completed = Math.abs(tailError) <= WINDOWS.tail
      const grade = completed ? classifyJudgment(tailError) : headGrade
      settleHit(candidate, grade)
      if (!completed) invalidateHold(candidate, time)
      showHit(candidate, 'up', time, grade)
      setLastJudgment(grade)
    }
  }

  const settleHit = (note: Runtime, grade: JudgmentGrade) => {
    note.resolved = true
    note.finalGrade = grade
    if (flow.current) flow.current.record(note.id, grade !== 'Miss')
    else setJudged(({ hits, total }) => ({ hits: hits + Number(grade !== 'Miss'), total: total + 1 }))
    if (grade === 'Miss') setCombo(0)
  }

  const laneInput = (lane: Lane, action: 'down' | 'up', source: string) => {
    if (!selectedLanes[lane]) return
    const inputs = activeInputs.current.get(lane) ?? new Set<string>()
    if (action === 'down') {
      if (phase !== 'running' || inputs.has(source)) return
      const first = inputs.size === 0
      inputs.add(source)
      activeInputs.current.set(lane, inputs)
      if (!first) return
      setHeld((v) => ({ ...v, [lane]: true }))
      judge(lane, 'down', transport.current!.getTimeMs())
      return
    }
    if (!inputs.delete(source) || inputs.size) return
    activeInputs.current.delete(lane)
    setHeld((v) => ({ ...v, [lane]: false }))
    if (phase === 'paused') {
      // Resolve releases during the pause at the frozen song time, after resuming.
      pausedReleases.current.add(lane)
    } else if (phase === 'running') judge(lane, 'up', transport.current!.getTimeMs())
  }

  const togglePause = () => {
    pulseButton('primary')
    if (phase === 'running') {
      pausedAtMs.current = Math.min(transport.current!.pause(), sessionEndMs)
      setTime(pausedAtMs.current)
      setPhase('paused')
    } else if (phase === 'paused' && !resuming.current) {
      resuming.current = true
      runAudio(() => transport.current!.resume(), () => {
        resuming.current = false
        if (document.hidden) { transport.current?.pause(); return }
        for (const lane of pausedReleases.current) judge(lane, 'up', pausedAtMs.current)
        pausedReleases.current.clear()
        setPhase('running')
      }, 'paused')
    }
  }

  const returnToSelection = () => {
    const finished = phase === 'paused' ? flow.current?.getExportBatches() : undefined
    audioRequest.current++
    resuming.current = false
    if (flow.current) { flow.current.dispose(); flow.current = null; transport.current = null }
    else transport.current?.stop()
    notes.current = []
    setPreview(null)
    setIsFlow(false)
    setAudioError('')
    setFlowError('')
    activeInputs.current.clear()
    pausedReleases.current.clear()
    setExportBatches(finished ?? [])
    setHeld({}); setPhase(finished?.length ? 'flow-export' : 'idle')
  }

  useEffect(() => {
    if (phase === 'loading') {
      const cancel = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.repeat) returnToSelection()
      }
      window.addEventListener('keydown', cancel)
      return () => window.removeEventListener('keydown', cancel)
    }
    if (phase !== 'running' && phase !== 'paused' && phase !== 'result') return
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === 'Enter' && event.repeat) { event.preventDefault(); return }
      if (event.repeat) return
      if ((event.key === 'Escape' || event.code === 'Space') && (phase === 'running' || phase === 'paused')) {
        event.preventDefault()
        togglePause()
      } else if ((event.code === 'KeyQ' && (phase === 'paused' || phase === 'result')) || (event.key === 'Escape' && phase === 'result')) {
        event.preventDefault()
        returnToSelection()
      } else if (event.code === 'KeyR') {
        event.preventDefault()
        start()
      } else {
        const lane = lanes.find((lane) => bindings[lane] === event.code)
        if (lane !== undefined && phase === 'running') {
          event.preventDefault()
          laneInput(lane, 'down', `key:${event.code}`)
        }
      }
    }
    const up = (event: KeyboardEvent) => {
      const lane = lanes.find((lane) => bindings[lane] === event.code)
      if (lane !== undefined) laneInput(lane, 'up', `key:${event.code}`)
    }
    window.addEventListener('keydown', down); window.addEventListener('keyup', up)
    const loseFocus = () => {
      if (phase !== 'running' && phase !== 'paused') return
      for (const lane of activeInputs.current.keys()) pausedReleases.current.add(lane)
      activeInputs.current.clear()
      setHeld({})
      if (phase === 'running') togglePause()
      else if (resuming.current) {
        audioRequest.current++
        resuming.current = false
        transport.current?.pause()
      }
    }
    const visibility = () => { if (document.hidden) loseFocus() }
    window.addEventListener('blur', loseFocus)
    document.addEventListener('visibilitychange', visibility)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', loseFocus); document.removeEventListener('visibilitychange', visibility) }
  })

  const showingPlayfield = phase === 'running' || phase === 'paused'
  const beat = !showingPlayfield ? null : isFlow
    ? flow.current?.transport.beatAt(time, FLOW_BATCH_BARS * 4) ?? null
    : time < level.musicEndMs ? beatAt(time, level.tempos) : null
  const pulse = beat === null ? 0 : (1 - (beat % 1)) ** 3
  const rate = isFlow ? flowHitRate : judged.total ? judged.hits / judged.total : null
  const visibleNotes = showingPlayfield ? notes.current.filter((n) => {
    if (n.resolved) return n.invalidUntilMs !== undefined && time < n.invalidUntilMs
    const visibleUntil = n.type === 'hold' && n.hold ? n.endTimeMs + WINDOWS.tail : n.timeMs + WINDOWS.good
    return n.timeMs <= time + NOTE_TRAVEL_MS && time <= visibleUntil
  }) : []
  const visibleHits = showingPlayfield ? hits.filter((hit) => time - hit.atMs < hitDurationMs) : []
  const counts = { Perfect: 0, Great: 0, Good: 0, Miss: 0 }
  if (phase === 'result') {
    for (const note of notes.current) if (note.finalGrade) counts[note.finalGrade]++
  }
  const total = playableNotes.length
  const hitCount = counts.Perfect + counts.Great + counts.Good
  const progress = Math.min(100, Math.max(0, time / sessionEndMs * 100))
  return <main className="app-shell">
    <div className="stars" />
    <header className="topbar"><span className="logo">socsin<span>-</span>beat</span><span className="status">SYSTEM ONLINE · 4 LANES</span></header>
    {showingPlayfield && <section className="game-layout" aria-hidden={phase === 'paused' || undefined}>
      <div className="side-panel"><div className="scoreboard">
        <div className="eyebrow">{isFlow ? 'FLOW MODE' : `MUSIC UNIT ${String(levelIndex + 1).padStart(2, '0')}`} · {difficultyLabels[difficulty]}</div>
        {!isFlow && <p className="artist">{level.subtitle} / {level.bpm} BPM</p>}
        <div className="rhythm-bar" role="img" aria-label="节奏条">
          <span style={{ opacity: .25 + .75 * pulse, transform: `scaleY(${1 + pulse * .65})` }} />
        </div>
        <p className="hit-rate">实时命中率{isFlow && '（最近 32 个音符）'}：{rate === null ? '—' : `${(rate * 100).toFixed(1)}%`}</p>
      </div></div>
      <div className="play-column">
      <div className="playfield" data-phase={phase}>
        <div className="lane-grid">{lanes.map((lane) => <div className={selectedLanes[lane] ? 'lane' : 'lane disabled'} key={lane}>
          <div className="note-track" aria-hidden="true">
            {visibleNotes.filter((n) => n.lane === lane).map((n) => {
              const headY = noteY(time, n.timeMs)
              const tailY = n.type === 'hold' ? noteY(time, n.endTimeMs) : headY
              const stateClass = n.invalidUntilMs !== undefined ? ' invalid' : n.hold ? ' charging' : ''
              return <div className={`note ${n.type}${stateClass}`} key={n.id} style={{ top: `${tailY}%`, height: n.type === 'hold' ? `max(8px, ${headY - tailY}%)` : undefined }} />
            })}
          </div>
          <button className={`input-zone ${held[lane] ? 'pressed' : ''}`} disabled={!selectedLanes[lane]} tabIndex={-1} aria-label={`轨道 ${lane + 1}：${keyLabel(bindings[lane])}`}
            onPointerDown={(e) => {
              if (phase !== 'running' || !selectedLanes[lane]) return
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              laneInput(lane, 'down', `pointer:${e.pointerId}`)
            }}
            onPointerUp={(e) => laneInput(lane, 'up', `pointer:${e.pointerId}`)}
            onPointerCancel={(e) => laneInput(lane, 'up', `pointer:${e.pointerId}`)}
            onLostPointerCapture={(e) => laneInput(lane, 'up', `pointer:${e.pointerId}`)}>
            {visibleHits.filter((hit) => hit.lane === lane).map((hit) => <span className={`lane-impact ${hit.grade.toLowerCase()}`} key={hit.id} aria-hidden="true" />)}
             <span className="lane-key">{selectedLanes[lane] ? keyLabel(bindings[lane]) : '—'}</span>
           </button>
        </div>)}
          <div className="judge-line" />
        </div>
        <div className={`combo-display ${combo > 0 ? 'active' : ''}`} aria-live="polite"><strong>{combo}</strong><span>COMBO</span></div>
        <div className={`judgment ${lastJudgment.toLowerCase()}`}>{phase === 'paused' ? 'PAUSED' : lastJudgment}</div>
        {!isFlow && <div className="session-progress" role="progressbar" aria-label="关卡进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(progress)}>
          <span style={{ height: `${progress}%` }} />
        </div>}
      </div>
        <div className="track-title"><h1>{isFlow ? '心流模式' : level.title}</h1><p>{isFlow ? `已生成 ${generatedBatches} 批 · 每批 ${FLOW_BATCH_BARS} 小节` : level.subtitle}</p></div>
        {isFlow && phase === 'running' && flowError && <p role="status">{flowError}</p>}
      </div>
    </section>}
    {phase === 'running' && <footer className="controls">
      <span>{bindings.filter((_, lane) => selectedLanes[lane]).map(keyLabel).join(' / ')} · HIT OR HOLD</span>
      <div className="session-buttons">
        <button ref={pauseButton} type="button" onClick={togglePause} aria-keyshortcuts="Escape Space">
          暂停 <kbd>Space / Esc</kbd>
          {buttonPulses.primary > 0 && <span className="button-impact" key={buttonPulses.primary} aria-hidden="true" />}
        </button>
        <button type="button" onClick={start} aria-keyshortcuts="R">重开 <kbd>R</kbd>
          {buttonPulses.restart > 0 && <span className="button-impact" key={buttonPulses.restart} aria-hidden="true" />}
        </button>
      </div>
    </footer>}
    {phase === 'idle' && <div className="main-menu-wrap level-selection"><SessionMenu defaultButtonId="start" rows={[
       { label: '选择难度', buttons: difficulties.map((id) => ({ id, label: difficultyLabels[id], selected: id === difficulty, action: () => setDifficulty(id), onFocusChange: (focused) => setPreview(focused ? { difficulty: id } : null) })) },
       { label: '选择游玩轨道（至少一条）', buttons: lanes.map((lane) => ({
         id: `play-lane-${lane}`,
         label: `轨道 ${lane + 1}`,
         selected: selectedLanes[lane],
         unavailable: selectedLanes[lane] && selectedLanes.filter(Boolean).length === 1,
         action: () => setSelectedLanes((current) => current[lane] && current.filter(Boolean).length === 1
           ? current
           : current.map((selected, index) => index === lane ? !selected : selected)),
       })) },
       { label: '游玩', buttons: [
         { id: 'start', label: '开始游戏', action: start, unavailable: importing || !playableNotes.length },
        { id: 'levels', label: '选择关卡', action: () => { setPreview(null); setPhase('level-select') } },
         { id: 'settings', label: '设置', unavailable: importing, action: () => { setPreview(null); setPhase('settings') } },
         { id: 'import', label: '导入 MIDI', unavailable: importing, action: () => midiInput.current?.click() },
         { id: 'manage', label: '关卡管理', unavailable: importing, action: () => {
           setPreview(null); setImportMessage(''); setImportError(''); setPhase('manage')
         } },
       ] },
       { label: '心流', buttons: [
         { id: 'flow', label: '心流模式', unavailable: importing, action: () => setPhase('flow-menu') },
       ] },
    ]}>
      {audioError && <p role="alert">{audioError}</p>}
      <input ref={midiInput} type="file" accept=".mid,.midi,audio/midi,audio/x-midi" hidden aria-label="选择 MIDI 文件" onChange={importMidi} />
      {(importing || importMessage) && <p className="level-notice" role="status">{importing ? '正在导入 MIDI…' : importMessage}</p>}
      {importError && <p className="level-notice" role="alert">{importError}</p>}
      {!playableNotes.length && <p className="level-notice">当前选中的轨道没有音符，请更换轨道或难度。</p>}
      <LevelPreview level={previewLevel} difficulty={previewDifficulty} selectedLanes={selectedLanes} confirmed={previewLevel === level && previewDifficulty === difficulty} />
    </SessionMenu></div>}
    {phase === 'level-select' && <div className="main-menu-wrap level-selection"><SessionMenu title="选择关卡" defaultButtonId="back" childrenBottom={<LevelPicker levels={levels.map((item, index) => ({ ...item, source: index < levelCatalog.length ? '内置' : '导入' }))}
      selectedId={selectedSong} query={levelQuery} onQuery={setLevelQuery} onSelect={setSelectedSong}
      onPreview={(id) => setPreview(id ? { song: id } : null)} />} rows={[
       { label: '操作', buttons: [{ id: 'back', label: '返回主菜单', action: returnToSelection }] },
     ]}>
       <LevelPreview level={previewLevel} difficulty={previewDifficulty} selectedLanes={selectedLanes} confirmed={previewLevel === level && previewDifficulty === difficulty} />
     </SessionMenu></div>}
    {phase === 'flow-menu' && <div className="main-menu-wrap"><SessionMenu title="心流模式" defaultButtonId="start-flow" rows={[
      { label: '心流操作', buttons: [
        { id: 'start-flow', label: '开始心流', unavailable: importing, action: () => startSession(true) },
        { id: 'llm', label: 'LLM 设置', action: () => setPhase('llm') },
        { id: 'back', label: '返回主菜单', action: returnToSelection },
      ] },
    ]}>
      <p>持续生成音乐并根据最近批次的命中率动态调整。</p>
    </SessionMenu></div>}
    {phase === 'manage' && <div className="main-menu-wrap"><LevelManager builtInLevels={levelCatalog} levels={importedLevels} onDelete={deleteImportedLevel} onBack={returnToSelection} /></div>}
    {phase === 'settings' && <div className="main-menu-wrap"><KeySettings bindings={bindings} onChange={setBindings} onBack={returnToSelection} /></div>}
    {phase === 'llm' && <div className="main-menu-wrap"><LlmSettings value={llm} onSave={setLlm} onBack={returnToSelection} /></div>}
    {phase === 'flow-export' && <div className="main-menu-wrap"><FlowExport batches={exportBatches} onBack={returnToSelection} /></div>}
    {phase === 'paused' && <div className="pause-menu-wrap"><SessionMenu paused rows={[
      { label: '暂停操作', buttons: [
        { id: 'resume', label: '继续游戏', shortcut: 'Space / Escape', action: togglePause },
        { id: 'restart', label: '重新开始', shortcut: 'R', action: start },
        { id: 'exit', label: isFlow ? '退出心流模式' : '返回主菜单', shortcut: 'Q', action: returnToSelection },
      ] },
    ]}>{audioError && <p role="alert">{audioError}</p>}{flowError && <p role="status">{flowError}</p>}</SessionMenu></div>}
    {phase === 'loading' && <div className="main-menu-wrap"><SessionMenu title="准备 MIDI 音乐" rows={[
      { label: '加载操作', buttons: [{ id: 'cancel', label: '取消', shortcut: 'Escape', action: returnToSelection }] },
    ]}><p role="status">{isFlow ? `正在准备心流音乐 · 已生成 ${generatedBatches} 批` : `正在合成 ${level.title}…`}</p></SessionMenu></div>}
    {phase === 'result' && <div className="main-menu-wrap"><SessionMenu title="本局统计" rows={[
      { label: '结算操作', buttons: [
        { id: 'retry', label: '再玩一次', shortcut: 'R', action: start },
        { id: 'exit', label: '返回主菜单', shortcut: 'Q', action: returnToSelection },
      ] },
    ]}>
      <p className="result-caption">{level.title} · {difficultyLabels[difficulty]}</p>
      <dl className="result-stats">
        <div><dt>命中率</dt><dd>{(total ? hitCount / total * 100 : 0).toFixed(1)}%</dd></div>
        <div><dt>命中音符</dt><dd>{hitCount} / {total}</dd></div>
        <div><dt>最高连击</dt><dd data-result="combo">{maxCombo}</dd></div>
      </dl>
      <dl className="result-judgments" aria-label="判定统计">
        {Object.entries(counts).map(([grade, count]) => <div key={grade}><dt>{grade}</dt><dd data-result={grade}>{count}</dd></div>)}
      </dl>
    </SessionMenu></div>}
  </main>
}

function LevelPreview({ level, difficulty, selectedLanes, confirmed }: { level: (typeof levelCatalog)[number]; difficulty: Difficulty; selectedLanes: boolean[]; confirmed: boolean }) {
  const { bpm, notes } = level.charts[difficulty]
  const playableNotes = notes.filter((note) => selectedLanes[note.lane])
  const holds = playableNotes.filter((note) => note.type === 'hold').length
  const seconds = Math.round(getSessionEndMs(level.musicEndMs, chartEndMs(notes), renderDurationMs(level.music)) / 1000)
  const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return <section className="level-preview" aria-label="关卡基本信息" aria-live="polite" aria-atomic="true">
    <div className="level-preview-heading">
      <div><h3>{level.title}</h3><p>{level.subtitle}</p></div>
      <span>{confirmed ? '已选' : '预览'} · {difficultyLabels[difficulty]}</span>
    </div>
    <dl className="level-preview-stats">
      <div><dt>节拍</dt><dd>{bpm} BPM</dd></div>
      <div><dt>预计时长</dt><dd>{duration}</dd></div>
      <div><dt>短音符</dt><dd>{playableNotes.length - holds}</dd></div>
      <div><dt>长音符</dt><dd>{holds}</dd></div>
    </dl>
  </section>
}
