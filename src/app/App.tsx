import { useEffect, useRef, useState } from 'react'
import { sampleChart, sampleSessionEndMs } from '../shared/sampleChart'
import { classifyJudgment, WINDOWS } from '../gameplay/judgment'
import { holdEarlyScore, tapScore } from '../gameplay/score'
import { NOTE_TRAVEL_MS, noteY } from '../gameplay/timing'
import type { JudgmentGrade, Lane, NoteData } from '../shared/types'

type Runtime = NoteData & { resolved: boolean; holding: boolean; score: number }
type SessionPhase = 'idle' | 'running' | 'paused'
type HitEffect = { id: string; lane: Lane; atMs: number; grade: JudgmentGrade }
type NoteFlash = { id: string; lane: Lane; atMs: number; type: NoteData['type']; grade: JudgmentGrade }
const keyToLane: Record<string, Lane> = { KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3 }
const lanes = [0, 1, 2, 3] as const
const countdownMs = 1200
const hitDurationMs = 360

export function App() {
  const [phase, setPhase] = useState<SessionPhase>('idle')
  const [time, setTime] = useState(0)
  const [combo, setCombo] = useState(0)
  const [score, setScore] = useState(0)
  const [lastJudgment, setLastJudgment] = useState<JudgmentGrade | 'READY'>('READY')
  const [held, setHeld] = useState<Record<number, boolean>>({})
  const [hits, setHits] = useState<HitEffect[]>([])
  const [noteFlashes, setNoteFlashes] = useState<NoteFlash[]>([])
  const [buttonPulses, setButtonPulses] = useState({ primary: 0, restart: 0 })
  const startedAt = useRef(0)
  const pausedAtMs = useRef(0)
  const pausedReleases = useRef(new Set<Lane>())
  const notes = useRef<Runtime[]>(sampleChart.notes.map((n) => ({ ...n, resolved: false, holding: false, score: 0 })))
  const raf = useRef<number | undefined>(undefined)

  const pulseButton = (button: keyof typeof buttonPulses) => {
    setButtonPulses((previous) => ({ ...previous, [button]: previous[button] + 1 }))
  }

  const start = () => {
    pulseButton(phase === 'idle' ? 'primary' : 'restart')
    notes.current = sampleChart.notes.map((n) => ({ ...n, resolved: false, holding: false, score: 0 }))
    startedAt.current = performance.now() + countdownMs
    pausedReleases.current.clear()
    setHits([])
    setNoteFlashes([])
    setTime(-countdownMs); setCombo(0); setScore(0); setHeld({}); setLastJudgment('READY'); setPhase('running')
  }
  useEffect(() => {
    if (phase !== 'running') return
    const tick = () => {
      const songTime = performance.now() - startedAt.current
      // Resolve notes that passed the final input window. This keeps misses
      // deterministic even when the render loop is under load.
      for (const note of notes.current) {
        const expired = note.type === 'hold' && note.holding
          ? songTime > note.endTimeMs + WINDOWS.tail
          : songTime > note.timeMs + WINDOWS.good
        if (!note.resolved && expired) {
          note.resolved = true
          note.holding = false
          setHits((previous) => [...previous.filter((hit) => songTime - hit.atMs < hitDurationMs), {
            id: `${note.id}-miss`, lane: note.lane, atMs: songTime, grade: 'Miss',
          }])
          setNoteFlashes((previous) => [...previous.filter((flash) => songTime - flash.atMs < hitDurationMs), {
            id: `${note.id}-miss`, lane: note.lane, atMs: songTime, type: note.type, grade: 'Miss',
          }])
          setCombo(0)
          setLastJudgment('Miss')
        }
      }
      setTime(Math.min(songTime, sampleSessionEndMs))
      if (songTime >= sampleSessionEndMs) { setPhase('idle'); setHeld({}); return }
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => { if (raf.current) cancelAnimationFrame(raf.current) }
  }, [phase])

  const showHit = (note: NoteData, action: 'down' | 'up', atMs: number, grade: JudgmentGrade) => {
    const hit = { id: `${note.id}-${action}`, lane: note.lane, atMs, grade }
    setHits((previous) => [...previous.filter((h) => atMs - h.atMs < hitDurationMs), hit])
    setNoteFlashes((previous) => [...previous.filter((flash) => atMs - flash.atMs < hitDurationMs), {
      id: `${note.id}-${action}`, lane: note.lane, atMs, type: note.type, grade,
    }])
  }

  const judge = (lane: Lane, action: 'down' | 'up', time: number) => {
    if (time < 0 || time >= sampleSessionEndMs) return
    const candidate = notes.current.filter((n) => !n.resolved && n.lane === lane && (action === 'down' ? !n.holding && Math.abs(n.timeMs - time) <= WINDOWS.good : n.type === 'hold' && n.holding)).sort((a, b) => Math.abs(a.timeMs - time) - Math.abs(b.timeMs - time))[0]
    if (action === 'down') {
      if (!candidate) { setCombo(0); setLastJudgment('Miss'); return }
      const grade = classifyJudgment(time - candidate.timeMs)
      showHit(candidate, 'down', time, grade)
      if (candidate.type === 'tap') candidate.resolved = true
      else { candidate.holding = grade !== 'Miss'; candidate.score = holdEarlyScore(grade, 0, combo) }
      const gained = candidate.type === 'tap' ? tapScore(grade, combo) : 0
      setScore((v) => v + gained); setCombo((v) => grade === 'Miss' ? 0 : v + 1); setLastJudgment(grade)
    } else if (candidate?.type === 'hold') {
      const ratio = Math.min(1, Math.max(0, (time - candidate.timeMs) / (candidate.endTimeMs - candidate.timeMs)))
      candidate.holding = false; candidate.resolved = true
      const grade = classifyJudgment(time - candidate.endTimeMs)
      showHit(candidate, 'up', time, grade)
      setScore((v) => v + holdEarlyScore(grade, ratio, combo)); setLastJudgment(grade)
    }
  }

  const laneInput = (lane: Lane, action: 'down' | 'up') => {
    if (phase === 'paused' && action === 'up') {
      // Resolve releases during the pause at the frozen song time, after resuming.
      pausedReleases.current.add(lane)
      setHeld((v) => ({ ...v, [lane]: false }))
    }
    if (phase !== 'running') return
    setHeld((v) => ({ ...v, [lane]: action === 'down' }))
    judge(lane, action, performance.now() - startedAt.current)
  }

  const togglePause = () => {
    pulseButton('primary')
    if (phase === 'running') {
      pausedAtMs.current = Math.min(performance.now() - startedAt.current, sampleSessionEndMs)
      setTime(pausedAtMs.current)
      setPhase('paused')
    } else if (phase === 'paused') {
      startedAt.current = performance.now() - pausedAtMs.current
      for (const lane of pausedReleases.current) judge(lane, 'up', pausedAtMs.current)
      pausedReleases.current.clear()
      setPhase('running')
    }
  }

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === 'Enter') {
        if (event.repeat) { event.preventDefault(); return }
        // Focused buttons already support Enter through native activation.
        if (phase === 'idle' && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault()
          start()
        }
        return
      }
      if (event.repeat) return
      if (event.key === 'Escape' && phase !== 'idle') {
        event.preventDefault()
        togglePause()
      } else if (event.code === 'KeyR' && phase !== 'idle') {
        event.preventDefault()
        start()
      } else {
        const lane = keyToLane[event.code]
        if (lane !== undefined) laneInput(lane, 'down')
      }
    }
    const up = (event: KeyboardEvent) => {
      const lane = keyToLane[event.code]
      if (lane !== undefined) laneInput(lane, 'up')
    }
    window.addEventListener('keydown', down); window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  })

  const visibleNotes = phase !== 'idle' ? notes.current.filter((n) => {
    const visibleUntil = n.type === 'hold' && n.holding ? n.endTimeMs + WINDOWS.tail : n.timeMs + WINDOWS.good
    return !n.resolved && n.timeMs <= time + NOTE_TRAVEL_MS && time <= visibleUntil
  }) : []
  const visibleHits = phase !== 'idle' ? hits.filter((hit) => time - hit.atMs < hitDurationMs) : []
  const visibleNoteFlashes = phase !== 'idle' ? noteFlashes.filter((flash) => time - flash.atMs < hitDurationMs) : []
  return <main className="app-shell">
    <div className="stars" />
    <header className="topbar"><span className="logo">NEON<span>//</span>BEAT</span><span className="status">SYSTEM ONLINE · 4 LANES</span></header>
    <section className="game-layout">
      <aside className="side-panel"><div className="eyebrow">MUSIC UNIT 01</div><h1>月影<br /><em>幻奏</em></h1><p className="artist">ORIGINAL CIRCUIT / 128 BPM</p><div className="meter"><span style={{ width: `${Math.min(100, score / 40)}%` }} /></div><div className="score">{String(score).padStart(7, '0')}</div><div className="combo">{combo}<small> COMBO</small></div></aside>
      <div className="playfield" data-phase={phase}>
        <div className="lane-grid">{lanes.map((lane) => <div className="lane" key={lane}>
          <div className="note-track" aria-hidden="true">
            {visibleNotes.filter((n) => n.lane === lane).map((n) => {
              const headY = noteY(time, n.timeMs)
              const tailY = n.type === 'hold' ? noteY(time, n.endTimeMs) : headY
              return <div className={`note ${n.type}${n.holding ? ' charging' : ''}`} key={n.id} style={{ top: `${tailY}%`, height: n.type === 'hold' ? `max(8px, ${headY - tailY}%)` : undefined }} />
            })}
            {visibleNoteFlashes.filter((flash) => flash.lane === lane).map((flash) =>
              <div className={`note note-flash ${flash.type} ${flash.grade.toLowerCase()}`} key={flash.id} />
            )}
          </div>
          <button className={`input-zone ${held[lane] ? 'pressed' : ''}`} tabIndex={-1}
            onPointerDown={(e) => {
              if (phase !== 'running') return
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              laneInput(lane, 'down')
            }}
            onPointerUp={() => laneInput(lane, 'up')}
            onPointerCancel={() => laneInput(lane, 'up')}>
            {['D', 'F', 'J', 'K'][lane]}
          </button>
        </div>)}
          <div className="judge-line" />
          <div className="impact-track" aria-hidden="true">{lanes.map((lane) => <div className="impact-lane" key={lane}>
            {visibleHits.filter((hit) => hit.lane === lane).map((hit) =>
              <div className={`note-impact ${hit.grade.toLowerCase()}`} key={hit.id}
                style={{ animationDuration: `${hitDurationMs}ms` }} />
            )}
          </div>)}</div>
        </div>
        <div className={`judgment ${lastJudgment.toLowerCase()}`}>{phase === 'paused' ? 'PAUSED' : lastJudgment}</div>
      </div>
    </section>
    <footer className="controls">
      <span>D / F / J / K · HIT OR HOLD</span>
      <div className="session-buttons">
        <button type="button" onClick={phase === 'idle' ? start : togglePause} aria-keyshortcuts={phase === 'idle' ? 'Enter' : 'Escape'}>
          {phase === 'idle' ? 'START SESSION' : phase === 'paused' ? 'RESUME' : 'PAUSE'} <kbd>{phase === 'idle' ? 'Enter' : 'Esc'}</kbd>
          {buttonPulses.primary > 0 && <span className="button-impact" key={buttonPulses.primary} aria-hidden="true" />}
        </button>
        {phase !== 'idle' && <button type="button" onClick={start} aria-keyshortcuts="R">RESTART <kbd>R</kbd>
          {buttonPulses.restart > 0 && <span className="button-impact" key={buttonPulses.restart} aria-hidden="true" />}
        </button>}
      </div>
    </footer>
  </main>
}
