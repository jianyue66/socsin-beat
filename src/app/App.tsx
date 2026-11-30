import { useEffect, useMemo, useRef, useState } from 'react'
import { sampleChart } from '../shared/sampleChart'
import { classifyJudgment } from '../gameplay/judgment'
import { holdEarlyScore, tapScore } from '../gameplay/score'
import { noteY } from '../gameplay/timing'
import type { JudgmentGrade, Lane, NoteData } from '../shared/types'

type Runtime = NoteData & { resolved: boolean; holding: boolean; score: number }
const keyToLane: Record<string, Lane> = { KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3 }

export function App() {
  const [started, setStarted] = useState(false)
  const [time, setTime] = useState(0)
  const [combo, setCombo] = useState(0)
  const [score, setScore] = useState(0)
  const [lastJudgment, setLastJudgment] = useState<JudgmentGrade | 'READY'>('READY')
  const [held, setHeld] = useState<Record<number, boolean>>({})
  const startedAt = useRef(0)
  const notes = useRef<Runtime[]>(sampleChart.notes.map((n) => ({ ...n, resolved: false, holding: false, score: 0 })))
  const raf = useRef<number | undefined>(undefined)

  const reset = () => { notes.current = sampleChart.notes.map((n) => ({ ...n, resolved: false, holding: false, score: 0 })); setTime(0); setCombo(0); setScore(0); setLastJudgment('READY') }
  const start = () => { reset(); startedAt.current = performance.now() + 1200; setStarted(true) }
  useEffect(() => {
    if (!started) return
    const tick = () => { const songTime = Math.max(0, performance.now() - startedAt.current); setTime(songTime); if (songTime > 6500) setStarted(false); raf.current = requestAnimationFrame(tick) }
    raf.current = requestAnimationFrame(tick)
    return () => { if (raf.current) cancelAnimationFrame(raf.current) }
  }, [started])

  const judge = (lane: Lane, action: 'down' | 'up') => {
    if (!started) return
    const candidate = notes.current.filter((n) => !n.resolved && n.lane === lane && (action === 'down' ? n.timeMs >= time - 120 && n.timeMs <= time + 120 : n.type === 'hold' && n.holding)).sort((a, b) => Math.abs(a.timeMs - time) - Math.abs(b.timeMs - time))[0]
    if (action === 'down') {
      if (!candidate) { setCombo(0); setLastJudgment('Miss'); return }
      const grade = classifyJudgment(time - candidate.timeMs)
      if (candidate.type === 'tap') candidate.resolved = true
      else { candidate.holding = grade !== 'Miss'; candidate.score = holdEarlyScore(grade, 0, combo) }
      const gained = candidate.type === 'tap' ? tapScore(grade, combo) : 0
      setScore((v) => v + gained); setCombo((v) => grade === 'Miss' ? 0 : v + 1); setLastJudgment(grade)
    } else if (candidate?.type === 'hold') {
      const ratio = Math.min(1, Math.max(0, (time - candidate.timeMs) / (candidate.endTimeMs - candidate.timeMs)))
      candidate.holding = false; candidate.resolved = true
      const grade = classifyJudgment(time - candidate.endTimeMs)
      setScore((v) => v + holdEarlyScore(grade, ratio, combo)); setLastJudgment(grade)
    }
  }
  useEffect(() => {
    const down = (event: KeyboardEvent) => { const lane = keyToLane[event.code]; if (lane !== undefined && !event.repeat) { setHeld((v) => ({ ...v, [lane]: true })); judge(lane, 'down') } }
    const up = (event: KeyboardEvent) => { const lane = keyToLane[event.code]; if (lane !== undefined) { setHeld((v) => ({ ...v, [lane]: false })); judge(lane, 'up') } }
    window.addEventListener('keydown', down); window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  })

  const visibleNotes = useMemo(() => notes.current.filter((n) => !n.resolved && n.timeMs < time + 2200 && (n.type === 'tap' || n.endTimeMs > time - 200)), [time])
  return <main className="app-shell">
    <div className="stars" />
    <header className="topbar"><span className="logo">NEON<span>//</span>BEAT</span><span className="status">SYSTEM ONLINE · 4 LANES</span></header>
    <section className="game-layout">
      <aside className="side-panel"><div className="eyebrow">MUSIC UNIT 01</div><h1>月影<br /><em>幻奏</em></h1><p className="artist">ORIGINAL CIRCUIT / 128 BPM</p><div className="meter"><span style={{ width: `${Math.min(100, score / 40)}%` }} /></div><div className="score">{String(score).padStart(7, '0')}</div><div className="combo">{combo}<small> COMBO</small></div></aside>
      <div className="playfield"><div className="countdown">{started ? '' : 'STANDBY'}</div><div className="lane-grid">{[0, 1, 2, 3].map((lane) => <div className="lane" key={lane}>{visibleNotes.filter((n) => n.lane === lane).map((n) => <div className={`note ${n.type}`} key={n.id} style={{ top: `${((noteY(time, n.timeMs) + 3) / 11) * 100}%`, height: n.type === 'hold' ? `${Math.max(7, ((n.endTimeMs - n.timeMs) / 1800) * 100)}%` : undefined }} />)}<button className={`input-zone ${held[lane] ? 'pressed' : ''}`} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setHeld((v) => ({ ...v, [lane]: true })); judge(lane as Lane, 'down') }} onPointerUp={() => { setHeld((v) => ({ ...v, [lane]: false })); judge(lane as Lane, 'up') }}>{['D', 'F', 'J', 'K'][lane]}</button></div>)}</div><div className="judge-line" /><div className={`judgment ${lastJudgment.toLowerCase()}`}>{lastJudgment}</div></div>
    </section>
    <footer className="controls"><span>HOLD TO CHARGE · RELEASE WITHIN TAIL WINDOW</span><button onClick={start}>{started ? 'RESTART SESSION' : 'START SESSION'}</button></footer>
  </main>
}
