import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { difficultyLabels } from '../shared/sampleChart'
import { levelCatalog, sessionEndMs as getSessionEndMs } from '../shared/midiCatalog'
import { MidiTransport, type SongTransport } from '../audio/MidiTransport'
import { classifyJudgment, WINDOWS } from '../gameplay/judgment'
import { holdScore, tapScore } from '../gameplay/score'
import { NOTE_TRAVEL_MS, noteY } from '../gameplay/timing'
import type { Difficulty, JudgmentGrade, Lane, NoteData } from '../shared/types'
import { SessionMenu } from './SessionMenu'
import { KeySettings } from './KeySettings'
import { LevelManager } from './LevelManager'
import { LevelPicker } from './LevelPicker'
import { FlowMode } from './FlowMode'
import { createImportedLevel, loadImportedLevels, readMidiFile, saveImportedLevels } from '../shared/importedLevels'
import { keyLabel, loadBindings } from '../input/keyBindings'

type Runtime = NoteData & { resolved: boolean; finalGrade?: JudgmentGrade; hold?: { pressedAtMs: number; grade: JudgmentGrade; fullScore: number }; invalidUntilMs?: number }
type SessionPhase = 'idle' | 'levels' | 'loading' | 'running' | 'paused' | 'result' | 'settings' | 'manage' | 'flow'
type GameTransport = Omit<SongTransport, 'start' | 'resume'> & {
  start: (...args: Parameters<SongTransport['start']>) => void | Promise<void>
  resume: () => void | Promise<void>
}
function createClockTransport(): GameTransport {
  let startedAt = 0
  let frozen = 0
  let running = false
  return {
    start: (_notes, _duration, countdown) => { frozen = -countdown; startedAt = performance.now(); running = true },
    getTimeMs: () => running ? frozen + performance.now() - startedAt : frozen,
    pause: () => { frozen = frozen + performance.now() - startedAt; running = false; return frozen },
    resume: () => { startedAt = performance.now(); running = true },
    stop: () => { running = false; frozen = 0 },
    dispose: () => { running = false },
  }
}

const createMidiTransport = () => typeof globalThis.AudioContext === 'function' ? new MidiTransport() : createClockTransport()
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
  const [homeFocus, setHomeFocus] = useState('start')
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
  const [{ current: combo, best: maxCombo }, setStreak] = useState({ current: 0, best: 0 })
  const setCombo = (update: number | ((current: number) => number)) => {
    setStreak(({ current, best }) => {
      const next = typeof update === 'function' ? update(current) : update
      return { current: next, best: Math.max(best, next) }
    })
  }
  const [score, setScore] = useState(0)
  const [lastJudgment, setLastJudgment] = useState<JudgmentGrade | 'READY'>('READY')
  const [held, setHeld] = useState<Record<number, boolean>>({})
  const [hits, setHits] = useState<HitEffect[]>([])
  const [buttonPulses, setButtonPulses] = useState({ primary: 0, restart: 0 })
  const transport = useRef<GameTransport | null>(null)
  const audioRequest = useRef(0)
  const resuming = useRef(false)
  const [audioError, setAudioError] = useState('')
  const pausedAtMs = useRef(0)
  const pausedReleases = useRef(new Set<Lane>())
  const notes = useRef<Runtime[]>([])
  const raf = useRef<number | undefined>(undefined)
  const pauseButton = useRef<HTMLButtonElement>(null)
  const levels = [...levelCatalog, ...importedLevels.map(({ level }) => level)]
  const levelIndex = Math.max(0, levels.findIndex(({ id }) => id === selectedSong))
  const level = levels[levelIndex]
  const chart = level.charts[difficulty]
  const playableNotes = chart.notes.filter((note) => selectedLanes[note.lane])
  const sessionEndMs = getSessionEndMs(level.musicEndMs, chartEndMs(chart.notes))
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
      const item = createImportedLevel(file.name, await readMidiFile(file), importedLevels)
      const next = [...importedLevels, item]
      saveImportedLevels(next)
      setImportedLevels(next)
      setSelectedSong(item.level.id)
      setLevelQuery('')
      setPreview(null)
      setImportMessage(`已导入「${item.level.title}」，可以开始游戏。`)
    } catch (cause) {
      setImportError(`导入失败：${cause instanceof Error ? cause.message : '无法导入此 MIDI 文件。'}`)
    } finally { setImporting(false) }
  }

  const deleteImportedLevel = (id: string) => {
    if (!importedLevels.some(({ record }) => record.id === id)) throw new Error('只能删除已导入的关卡。')
    const next = importedLevels.filter(({ record }) => record.id !== id)
    saveImportedLevels(next)
    setImportedLevels(next)
    if (selectedSong === id) setSelectedSong(levelCatalog[0].id)
    setLevelQuery('')
    setPreview(null)
  }

  useEffect(() => {
    if (phase === 'running') pauseButton.current?.focus()
  }, [phase])

  useEffect(() => () => {
    audioRequest.current++
    transport.current?.dispose()
    transport.current = null
  }, [])

  const runAudio = (operation: () => void | Promise<void>, ready: () => void, fallback: 'idle' | 'paused') => {
    const request = ++audioRequest.current
    setAudioError('')
    const success = () => { if (request === audioRequest.current) ready() }
    const failure = () => {
      if (request !== audioRequest.current) return
      resuming.current = false
      setAudioError('音乐无法播放。请检查浏览器的音频权限后重试。')
      setPhase(fallback)
    }
    try {
      const pending = operation()
      if (pending) void pending.then(success, failure)
      else success()
    } catch { failure() }
  }

  const pulseButton = (button: keyof typeof buttonPulses) => {
    setButtonPulses((previous) => ({ ...previous, [button]: previous[button] + 1 }))
  }

  const start = () => {
    if (importing || !playableNotes.length) return
    setPreview(null)
    pulseButton(phase === 'idle' ? 'primary' : 'restart')
    notes.current = playableNotes.map((n) => ({ ...n, resolved: false, hold: undefined }))
    pausedReleases.current.clear()
    setHits([])
    setTime(-countdownMs); setStreak({ current: 0, best: 0 }); setScore(0); setHeld({}); setLastJudgment('READY')
    resuming.current = false
    setPhase('loading')
    runAudio(() => {
      transport.current ??= createTransport()
      return transport.current.start(level.music, level.musicEndMs + 180, countdownMs)
    }, () => {
      if (document.hidden) {
        pausedAtMs.current = transport.current!.pause()
        setPhase('paused')
      } else setPhase('running')
    }, 'idle')
  }
  useEffect(() => {
    if (phase !== 'running') return
    const tick = () => {
      const songTime = transport.current!.getTimeMs()
      // Resolve notes that passed the final input window. This keeps misses
      // deterministic even when the render loop is under load.
      for (const note of notes.current) {
        const expired = note.type === 'hold' && note.hold
          ? songTime > note.endTimeMs + WINDOWS.tail
          : songTime > note.timeMs + WINDOWS.good
        if (!note.resolved && expired) {
          note.resolved = true
          note.finalGrade = 'Miss'
          note.hold = undefined
          invalidateHold(note, songTime)
          setHits((previous) => [...previous.filter((hit) => songTime - hit.atMs < hitDurationMs), {
            id: `${note.id}-miss`, lane: note.lane, atMs: songTime, grade: 'Miss',
          }])
          setCombo(0)
          setLastJudgment('Miss')
        }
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
    const candidate = notes.current.filter((n) => !n.resolved && n.lane === lane && (action === 'down' ? !n.hold && Math.abs(n.timeMs - time) <= WINDOWS.good : n.type === 'hold' && n.hold)).sort((a, b) => Math.abs(a.timeMs - time) - Math.abs(b.timeMs - time))[0]
    if (action === 'down') {
      if (!candidate) { setCombo(0); setLastJudgment('Miss'); return }
      const grade = classifyJudgment(time - candidate.timeMs)
      showHit(candidate, 'down', time, grade)
      if (candidate.type === 'tap') { candidate.resolved = true; candidate.finalGrade = grade }
      else candidate.hold = { pressedAtMs: time, grade, fullScore: tapScore(grade, combo) }
      const gained = candidate.type === 'tap' ? tapScore(grade, combo) : 0
      setScore((v) => v + gained); setCombo((v) => grade === 'Miss' ? 0 : v + 1); setLastJudgment(grade)
    } else if (candidate?.type === 'hold' && candidate.hold) {
      if (time > candidate.endTimeMs + WINDOWS.tail) return // The timeout path will resolve this miss.
      const { pressedAtMs, grade: headGrade, fullScore } = candidate.hold
      candidate.hold = undefined; candidate.resolved = true
      const tailError = time - candidate.endTimeMs
      const completed = Math.abs(tailError) <= WINDOWS.tail
      const grade = completed ? classifyJudgment(tailError) : headGrade
      candidate.finalGrade = grade
      if (!completed) invalidateHold(candidate, time)
      showHit(candidate, 'up', time, grade)
      const gained = completed ? fullScore : holdScore(fullScore, candidate.timeMs, candidate.endTimeMs, pressedAtMs, time)
      setScore((v) => v + gained); setLastJudgment(grade)
    }
  }

  const laneInput = (lane: Lane, action: 'down' | 'up') => {
    if (!selectedLanes[lane]) return
    if (phase === 'paused' && action === 'up') {
      // Resolve releases during the pause at the frozen song time, after resuming.
      pausedReleases.current.add(lane)
      setHeld((v) => ({ ...v, [lane]: false }))
    }
    if (phase !== 'running') return
    setHeld((v) => ({ ...v, [lane]: action === 'down' }))
    judge(lane, action, transport.current!.getTimeMs())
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
    audioRequest.current++
    resuming.current = false
    transport.current?.stop()
    setAudioError('')
    setHomeFocus('start')
    setHeld({}); setCombo(0); setPhase('idle')
  }

  const closeLevelPicker = () => {
    setPreview(null)
    setHomeFocus('levels')
    setPhase('idle')
  }

  useEffect(() => {
    if (phase === 'levels') {
      const back = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
        event.preventDefault()
        closeLevelPicker()
      }
      window.addEventListener('keydown', back)
      return () => window.removeEventListener('keydown', back)
    }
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
      if (event.key === 'Escape' && (phase === 'running' || phase === 'paused')) {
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
          laneInput(lane, 'down')
        }
      }
    }
    const up = (event: KeyboardEvent) => {
      const lane = lanes.find((lane) => bindings[lane] === event.code)
      if (lane !== undefined) laneInput(lane, 'up')
    }
    window.addEventListener('keydown', down); window.addEventListener('keyup', up)
    const visibility = () => {
      if (document.hidden && phase === 'running') {
        for (const lane of lanes) pausedReleases.current.add(lane)
        setHeld({})
        togglePause()
      }
    }
    document.addEventListener('visibilitychange', visibility)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); document.removeEventListener('visibilitychange', visibility) }
  })

  const showingPlayfield = phase === 'running' || phase === 'paused'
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
      <div className="play-column">
        <div className="side-panel"><div className="scoreboard"><div className="eyebrow">MUSIC UNIT {String(levelIndex + 1).padStart(2, '0')} · {difficultyLabels[difficulty]}</div><p className="artist">{level.subtitle} / {level.bpm} BPM</p><div className="meter"><span style={{ width: `${Math.min(100, score / 40)}%` }} /></div><div className="score">{String(score).padStart(7, '0')}</div></div></div>
      <div className="playfield" data-phase={phase}>
        <div className={`combo-display ${combo > 0 ? 'active' : ''}`} aria-live="polite"><strong>{combo}</strong><span>COMBO</span></div>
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
              laneInput(lane, 'down')
            }}
             onPointerUp={() => laneInput(lane, 'up')}
             onPointerCancel={() => laneInput(lane, 'up')}>
            {visibleHits.filter((hit) => hit.lane === lane).map((hit) => <span className={`lane-impact ${hit.grade.toLowerCase()}`} key={hit.id} aria-hidden="true" />)}
             <span className="lane-key">{selectedLanes[lane] ? keyLabel(bindings[lane]) : '—'}</span>
           </button>
        </div>)}
          <div className="judge-line" />
        </div>
        <div className={`judgment ${lastJudgment.toLowerCase()}`}>{phase === 'paused' ? 'PAUSED' : lastJudgment}</div>
        <div className="session-progress" role="progressbar" aria-label="关卡进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(progress)}>
          <span style={{ height: `${progress}%` }} />
        </div>
      </div>
        <div className="track-title"><h1>{level.title}</h1><p>{level.subtitle}</p></div>
      </div>
    </section>}
    {phase === 'running' && <footer className="controls">
      <span>{bindings.filter((_, lane) => selectedLanes[lane]).map(keyLabel).join(' / ')} · HIT OR HOLD</span>
      <div className="session-buttons">
        <button ref={pauseButton} type="button" onClick={togglePause} aria-keyshortcuts="Escape">
          暂停 <kbd>Esc</kbd>
          {buttonPulses.primary > 0 && <span className="button-impact" key={buttonPulses.primary} aria-hidden="true" />}
        </button>
        <button type="button" onClick={start} aria-keyshortcuts="R">重开 <kbd>R</kbd>
          {buttonPulses.restart > 0 && <span className="button-impact" key={buttonPulses.restart} aria-hidden="true" />}
        </button>
      </div>
    </footer>}
    {phase === 'idle' && <div className="main-menu-wrap level-selection"><SessionMenu defaultButtonId={homeFocus} rows={[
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
        { id: 'flow', label: '心流模式', unavailable: importing, action: () => setPhase('flow') },
        { id: 'settings', label: '设置', unavailable: importing, action: () => { setPreview(null); setPhase('settings') } },
        { id: 'import', label: '导入 MIDI', unavailable: importing, action: () => midiInput.current?.click() },
        { id: 'manage', label: '关卡管理', unavailable: importing, action: () => {
          setPreview(null); setImportMessage(''); setImportError(''); setPhase('manage')
        } },
      ] },
      { label: '曲库', buttons: [{ id: 'levels', label: '选择关卡', unavailable: importing, action: () => { setPreview(null); setPhase('levels') } }] },
    ]}>
      {audioError && <p role="alert">{audioError}</p>}
      <input ref={midiInput} type="file" accept=".mid,.midi,audio/midi,audio/x-midi" hidden aria-label="选择 MIDI 文件" onChange={importMidi} />
      {(importing || importMessage) && <p className="level-notice" role="status">{importing ? '正在导入 MIDI…' : importMessage}</p>}
      {importError && <p className="level-notice" role="alert">{importError}</p>}
      {!playableNotes.length && <p className="level-notice">当前选中的轨道没有音符，请更换轨道或难度。</p>}
      <LevelPreview level={previewLevel} difficulty={previewDifficulty} selectedLanes={selectedLanes} confirmed={previewLevel === level && previewDifficulty === difficulty} />
    </SessionMenu></div>}
    {phase === 'levels' && <div className="main-menu-wrap level-selection"><SessionMenu title="选择关卡" rows={[
      { label: '返回', buttons: [{ id: 'back', label: '返回主菜单', shortcut: 'Escape', action: closeLevelPicker }] },
    ]} childrenBottom={<LevelPicker levels={levels.map((item, index) => ({ ...item, source: index < levelCatalog.length ? '内置' : '导入' }))}
      selectedId={selectedSong} query={levelQuery} onQuery={setLevelQuery} onSelect={setSelectedSong}
      onPreview={(id) => setPreview(id ? { song: id } : null)} />}>
      <LevelPreview level={previewLevel} difficulty={previewDifficulty} selectedLanes={selectedLanes} confirmed={previewLevel === level} />
    </SessionMenu></div>}
    {phase === 'manage' && <div className="main-menu-wrap"><LevelManager builtInLevels={levelCatalog} levels={importedLevels} onDelete={deleteImportedLevel} onBack={returnToSelection} /></div>}
    {phase === 'settings' && <div className="main-menu-wrap"><KeySettings bindings={bindings} onChange={setBindings} onBack={returnToSelection} /></div>}
    {phase === 'paused' && <div className="pause-menu-wrap"><SessionMenu paused rows={[
      { label: '暂停操作', buttons: [
        { id: 'resume', label: '继续游戏', shortcut: 'Escape', action: togglePause },
        { id: 'restart', label: '重新开始', shortcut: 'R', action: start },
        { id: 'exit', label: '返回主菜单', shortcut: 'Q', action: returnToSelection },
      ] },
    ]}>{audioError && <p role="alert">{audioError}</p>}</SessionMenu></div>}
    {phase === 'loading' && <div className="main-menu-wrap"><SessionMenu title="准备 MIDI 音乐" rows={[
      { label: '加载操作', buttons: [{ id: 'cancel', label: '取消', shortcut: 'Escape', action: returnToSelection }] },
    ]}><p role="status">正在合成 {level.title}…</p></SessionMenu></div>}
    {phase === 'flow' && <FlowMode exit={returnToSelection} bindings={bindings} difficulty={difficulty} />}
    {phase === 'result' && <div className="main-menu-wrap"><SessionMenu title="本局统计" rows={[
      { label: '结算操作', buttons: [
        { id: 'retry', label: '再玩一次', shortcut: 'R', action: start },
        { id: 'exit', label: '返回主菜单', shortcut: 'Q', action: returnToSelection },
      ] },
    ]}>
      <p className="result-caption">{level.title} · {difficultyLabels[difficulty]}</p>
      <dl className="result-stats">
        <div><dt>总分</dt><dd data-result="score">{score}</dd></div>
        <div><dt>最高连击</dt><dd data-result="combo">{maxCombo}</dd></div>
        <div><dt>命中率</dt><dd>{(total ? hitCount / total * 100 : 0).toFixed(1)}%</dd></div>
        <div><dt>命中音符</dt><dd>{hitCount} / {total}</dd></div>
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
  const seconds = Math.round(getSessionEndMs(level.musicEndMs, chartEndMs(notes)) / 1000)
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
