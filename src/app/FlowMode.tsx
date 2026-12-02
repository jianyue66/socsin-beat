import { useEffect, useRef, useState } from 'react'
import { classifyJudgment, WINDOWS } from '../gameplay/judgment'
import { holdScore, tapScore } from '../gameplay/score'
import { NOTE_TRAVEL_MS, noteY } from '../gameplay/timing'
import { renderSong } from '../audio/synth'
import { readSongMidi } from '../audio/midi'
import type { Difficulty, JudgmentGrade, Lane } from '../shared/types'
import { difficultyLabels } from '../shared/sampleChart'
import { SessionMenu } from './SessionMenu'
import {
  composePlan,
  FLOW_TARGET_HIT_RATE,
  makeFallbackPlan,
} from '../flow/composer'
import type { MusicPlan } from '../flow/planSchema'
import { generatePlan, type BatchGameplayStats } from '../flow/llmClient'
import { flowCompositionToMidiBytes } from '../flow/midiWriter'
import { loadLlmConfig, saveLlmConfig, type LlmConfig } from '../flow/llmSettings'
import type { KeyBindings } from '../input/keyBindings'

/**
 * 心流模式：无进度条、无结束、分批生成音符。
 * 玩家游玩第 k 批时，后台基于第 k 批的游戏数据用 LLM 生成第 k+1 批 plan，
 * 离线渲染为 AudioBuffer 后无缝衔接播放。
 */
export function FlowMode({ exit, bindings, difficulty }: { exit: () => void; bindings: KeyBindings; difficulty: Difficulty }) {
  const [subphase, setSubphase] = useState<'config' | 'loading' | 'playing' | 'paused' | 'summary'>('config')
  const [config, setConfig] = useState<LlmConfig>(loadLlmConfig)
  const [loadingMessage, setLoadingMessage] = useState('')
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
  const [hits, setHits] = useState<{ id: string; lane: Lane; atMs: number; grade: JudgmentGrade }[]>([])
  const [liveHitRate, setLiveHitRate] = useState(0)
  const [notice, setNotice] = useState('')
  const useLlmRef = useRef(false)
  useEffect(() => { useLlmRef.current = Boolean(config.apiKey) }, [config])

  const lanes = [0, 1, 2, 3] as const
  const countdownMs = 3000
  const hitDurationMs = 360
  const prefetchLeadMs = 10000

  const ctxRef = useRef<AudioContext | null>(null)
  const T0Ref = useRef(0)
  const batchesRef = useRef<{ buffer: AudioBuffer; startMs: number; durationMs: number }[]>([])
  const scheduledRef = useRef(new Set<number>())
  const sourcesRef = useRef<AudioBufferSourceNode[]>([])
  const notesRef = useRef<FlowNote[]>([])
  const planRef = useRef<MusicPlan | null>(null)
  const batchIndexRef = useRef(0)
  const difficultyScalarRef = useRef(0)
  const generatingRef = useRef(false)
  const rafRef = useRef<number | undefined>(undefined)
  const sessionCountsRef = useRef({ perfect: 0, great: 0, good: 0, miss: 0 })
  const windowCountsRef = useRef({ hit: 0, total: 0 })
  const errorSumRef = useRef({ sum: 0, count: 0 })
  const startedAtRef = useRef(0)
  const totalPlayedMsRef = useRef(0)

  type FlowNote = {
    id: string
    lane: Lane
    type: 'tap' | 'hold'
    timeMs: number
    endTimeMs?: number
    resolved: boolean
    finalGrade?: JudgmentGrade
    hold?: { pressedAtMs: number; grade: JudgmentGrade; fullScore: number }
    invalidUntilMs?: number
  }

  const ensureContext = () => {
    if (!ctxRef.current) {
      const Constructor = globalThis.AudioContext ??
        (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Constructor) throw new Error('需要支持 Web Audio 的浏览器。')
      ctxRef.current = new Constructor()
    }
    return ctxRef.current
  }

  const statsOf = (batchIndex: number): BatchGameplayStats => {
    const window = windowCountsRef.current
    const session = sessionCountsRef.current
    const totalNotes = session.perfect + session.great + session.good + session.miss
    const errors = errorSumRef.current
    return {
      batchIndex,
      hitRate: window.total ? window.hit / window.total : FLOW_TARGET_HIT_RATE,
      totalHitRate: totalNotes ? (session.perfect + session.great + session.good) / totalNotes : FLOW_TARGET_HIT_RATE,
      counts: { perfect: session.perfect, great: session.great, good: session.good, miss: session.miss },
      meanErrorMs: errors.count ? errors.sum / errors.count : 0,
      difficultyScalar: difficultyScalarRef.current,
      maxCombo,
      playedSeconds: totalPlayedMsRef.current / 1000,
    }
  }

  /** 生成第 k 批：LLM plan（失败降级为程序化 plan）→ 作曲 → .mid 字节 → 解析 → 离线渲染 → 排期播放。 */
  const prepareBatch = async (k: number, useLlm: boolean): Promise<void> => {
    const prevPlan = planRef.current
    let plan: MusicPlan
    if (useLlm) {
      try {
        plan = await generatePlan(statsOf(k - 1), prevPlan, config)
        setNotice('')
      } catch {
        plan = makeFallbackPlan(difficulty, difficultyScalarRef.current, k)
        setNotice('LLM 生成失败，本批使用程序化音乐。')
      }
    } else {
      plan = makeFallbackPlan(difficulty, difficultyScalarRef.current, k)
    }
    planRef.current = plan
    const composition = composePlan(plan, k, 0xbeef + k * 7919)
    const midiBytes = flowCompositionToMidiBytes(composition, plan.bpm)
    const song = readSongMidi(midiBytes, `flow-${k}`)
    const buffer = await renderSong(song.music, song.musicEndMs + 180)
    batchesRef.current.push({ buffer, startMs: k * composition.batchMs, durationMs: composition.batchMs })
    notesRef.current = [...notesRef.current, ...composition.chart.map((n): FlowNote => ({ ...n, resolved: false }))]
    // 依据命中率更新难度标量（围绕目标 80%）
    const rate = statsOf(k).hitRate
    if (rate > FLOW_TARGET_HIT_RATE) difficultyScalarRef.current = Math.min(5, difficultyScalarRef.current + (rate - FLOW_TARGET_HIT_RATE) * 2)
    else difficultyScalarRef.current = Math.max(0, difficultyScalarRef.current - (FLOW_TARGET_HIT_RATE - rate) * 2)
    schedulePending()
  }

  /** 把尚未排期的批次按 T0 时间轴无缝排期。 */
  const schedulePending = () => {
    const ctx = ctxRef.current
    if (!ctx) return
    for (const batch of batchesRef.current) {
      const key = batch.startMs
      if (scheduledRef.current.has(key)) continue
      const when = T0Ref.current + batch.startMs / 1000
      if (when > ctx.currentTime - 0.05) {
        const source = ctx.createBufferSource()
        source.buffer = batch.buffer
        source.connect(ctx.destination)
        source.start(Math.max(when, ctx.currentTime))
        sourcesRef.current.push(source)
        scheduledRef.current.add(key)
      }
    }
  }

  const updateLiveStats = () => {
    const session = sessionCountsRef.current
    const totalNotes = session.perfect + session.great + session.good + session.miss
    setLiveHitRate(totalNotes ? (session.perfect + session.great + session.good) / totalNotes : 0)
  }

  const judge = (lane: Lane, action: 'down' | 'up', songTime: number) => {
    if (action === 'down') {
      const candidate = notesRef.current
        .filter((n) => !n.resolved && !n.hold && n.lane === lane && Math.abs(n.timeMs - songTime) <= WINDOWS.good)
        .sort((a, b) => Math.abs(a.timeMs - songTime) - Math.abs(b.timeMs - songTime))[0]
      if (!candidate) return
      const grade = classifyJudgment(songTime - candidate.timeMs)
      errorSumRef.current.sum += songTime - candidate.timeMs
      errorSumRef.current.count++
      if (candidate.type === 'tap') {
        candidate.resolved = true
        candidate.finalGrade = grade
        setScore((v) => v + tapScore(grade, combo))
        setCombo((v) => grade === 'Miss' ? 0 : v + 1)
        sessionCountsRef.current[grade === 'Perfect' ? 'perfect' : grade === 'Great' ? 'great' : grade === 'Good' ? 'good' : 'miss']++
        windowCountsRef.current.total++
        if (grade !== 'Miss') windowCountsRef.current.hit++
      } else {
        candidate.hold = { pressedAtMs: songTime, grade, fullScore: tapScore(grade, combo) }
        setCombo((v) => grade === 'Miss' ? 0 : v + 1)
        sessionCountsRef.current[grade === 'Perfect' ? 'perfect' : grade === 'Great' ? 'great' : grade === 'Good' ? 'good' : 'miss']++
        windowCountsRef.current.total++
        if (grade !== 'Miss') windowCountsRef.current.hit++
      }
      setLastJudgment(grade)
      setHits((previous) => [...previous.filter((h) => songTime - h.atMs < hitDurationMs), { id: `${candidate.id}-down`, lane, atMs: songTime, grade }])
      updateLiveStats()
    } else {
      const candidate = notesRef.current.find((n) => n.type === 'hold' && n.hold && n.lane === lane)
      if (!candidate?.hold || !candidate.endTimeMs) return
      const { pressedAtMs, grade: headGrade, fullScore } = candidate.hold
      candidate.hold = undefined
      candidate.resolved = true
      if (songTime > candidate.endTimeMs + WINDOWS.tail) return
      const tailError = songTime - candidate.endTimeMs
      const completed = Math.abs(tailError) <= WINDOWS.tail
      const grade = completed ? classifyJudgment(tailError) : headGrade
      candidate.finalGrade = grade
      const gained = completed ? fullScore : holdScore(fullScore, candidate.timeMs, candidate.endTimeMs, pressedAtMs, songTime)
      setScore((v) => v + gained)
      setLastJudgment(grade)
      setHits((previous) => [...previous.filter((h) => songTime - h.atMs < hitDurationMs), { id: `${candidate.id}-up`, lane, atMs: songTime, grade }])
      updateLiveStats()
    }
  }

  const laneInput = (lane: Lane, action: 'down' | 'up') => {
    if (subphase === 'paused' && action === 'up') return
    if (subphase !== 'playing') return
    setHeld((v) => ({ ...v, [lane]: action === 'down' }))
    judge(lane, action, (ctxRef.current!.currentTime - T0Ref.current) * 1000)
  }

  const togglePause = () => {
    if (subphase === 'playing') {
      const ctx = ctxRef.current!
      const frozen = (ctx.currentTime - T0Ref.current) * 1000
      for (const source of sourcesRef.current) { source.onended = null; try { source.stop() } catch { /* already ended */ } source.disconnect() }
      sourcesRef.current = []
      totalPlayedMsRef.current += frozen - (batchIndexRef.current * 0) // played time tracked via clock
      setTime(frozen)
      setSubphase('paused')
    } else if (subphase === 'paused') {
      const ctx = ctxRef.current!
      const frozen = time
      T0Ref.current = ctx.currentTime - frozen / 1000
      scheduledRef.current.clear()
      schedulePending()
      setSubphase('playing')
    }
  }

  const quitToSummary = () => {
    for (const source of sourcesRef.current) { source.onended = null; try { source.stop() } catch { /* already ended */ } source.disconnect() }
    sourcesRef.current = []
    setSubphase('summary')
  }

  const beginSession = async (useLlm: boolean) => {
    setSubphase('loading')
    setLoadingMessage('正在生成第一批音符…')
    try {
      const ctx = ensureContext()
      await ctx.resume()
      if (useLlm) saveLlmConfig(config)
      batchIndexRef.current = 0
      notesRef.current = []
      batchesRef.current = []
      scheduledRef.current.clear()
      difficultyScalarRef.current = 0
      sessionCountsRef.current = { perfect: 0, great: 0, good: 0, miss: 0 }
      windowCountsRef.current = { hit: 0, total: 0 }
      errorSumRef.current = { sum: 0, count: 0 }
      startedAtRef.current = Date.now()
      totalPlayedMsRef.current = 0
      setTime(0); setStreak({ current: 0, best: 0 }); setScore(0); setLastJudgment('READY'); setHits([]); setLiveHitRate(0)
      T0Ref.current = ctx.currentTime + countdownMs / 1000
      await prepareBatch(0, useLlm)
      setLoadingMessage('')
      setSubphase('playing')
    } catch (cause) {
      setLoadingMessage('')
      setNotice(`无法开始：${cause instanceof Error ? cause.message : '未知错误'}`)
      setSubphase('config')
    }
  }

  // 渲染循环：读音频时钟 → Miss 扫描 → 预取下一批
  useEffect(() => {
    if (subphase !== 'playing') return
    const tick = () => {
      const songTime = (ctxRef.current!.currentTime - T0Ref.current) * 1000
      for (const note of notesRef.current) {
        if (note.resolved) continue
        const expired = note.type === 'hold' && note.hold
          ? songTime > (note.endTimeMs ?? note.timeMs) + WINDOWS.tail
          : songTime > note.timeMs + WINDOWS.good
        if (expired) {
          note.resolved = true
          note.finalGrade = 'Miss'
          note.hold = undefined
          setHits((previous) => [...previous.filter((h) => songTime - h.atMs < hitDurationMs), { id: `${note.id}-miss`, lane: note.lane, atMs: songTime, grade: 'Miss' }])
          setCombo(0)
          setLastJudgment('Miss')
          sessionCountsRef.current.miss++
          windowCountsRef.current.total++
          updateLiveStats()
        }
      }
      setTime(songTime)
      const currentBatch = Math.floor(Math.max(0, songTime) / (batchesRef.current[0]?.durationMs ?? 1))
      const nextStart = batchesRef.current.length * (batchesRef.current[0]?.durationMs ?? 0)
      if (!generatingRef.current && batchesRef.current.length <= currentBatch + 1 && songTime > nextStart - prefetchLeadMs) {
        generatingRef.current = true
        void prepareBatch(batchesRef.current.length, useLlmRef.current)
          .catch(() => setNotice('本批生成失败，使用程序化音乐。'))
          .finally(() => { generatingRef.current = false })
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current) }
  }, [subphase])

  // 键盘输入
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!event.repeat) togglePause()
        return
      }
      if (event.repeat) return
      const lane = lanes.find((lane) => bindings[lane] === event.code)
      if (lane !== undefined && subphase === 'playing') {
        event.preventDefault()
        laneInput(lane, 'down')
      }
    }
    const up = (event: KeyboardEvent) => {
      const lane = lanes.find((lane) => bindings[lane] === event.code)
      if (lane !== undefined && subphase === 'playing') laneInput(lane, 'up')
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up)
    }
  })

  // 卸载清理
  useEffect(() => () => {
    for (const source of sourcesRef.current) { source.onended = null; try { source.stop() } catch { /* already ended */ } source.disconnect() }
    void ctxRef.current?.close().catch(() => {})
  }, [])

  const sessionSeconds = Math.round((Date.now() - startedAtRef.current) / 1000)

  const showingPlayfield = subphase === 'playing' || subphase === 'paused'
  const visibleNotes = showingPlayfield ? notesRef.current.filter((n) => {
    if (n.resolved) return n.invalidUntilMs !== undefined && time < n.invalidUntilMs
    const visibleUntil = n.type === 'hold' && n.hold ? (n.endTimeMs ?? n.timeMs) + WINDOWS.tail : n.timeMs + WINDOWS.good
    return n.timeMs <= time + NOTE_TRAVEL_MS && time <= visibleUntil
  }) : []
  const visibleHits = showingPlayfield ? hits.filter((hit) => time - hit.atMs < hitDurationMs) : []

  return <main className="app-shell">
    <div className="stars" />
    <header className="topbar"><span className="logo">socsin<span>-</span>beat</span><span className="status">FLOW MODE · ENDLESS</span></header>

    {subphase === 'config' && <div className="main-menu-wrap"><SessionMenu title="心流模式" rows={[
      { label: '开始', buttons: [
        { id: 'flow-start-llm', label: '使用 LLM 开始', unavailable: !config.apiKey, action: () => void beginSession(true) },
        { id: 'flow-start-fallback', label: '直接开始（程序化）', action: () => void beginSession(false) },
      ] },
      { label: '返回', buttons: [{ id: 'flow-back', label: '返回主菜单', action: exit }] },
    ]}>
      <p className="flow-intro">心流模式没有终点：音符会根据你的表现持续生成，系统目标是将你的命中率维持在 {(FLOW_TARGET_HIT_RATE * 100).toFixed(0)}%。</p>
      <FlowConfig config={config} onChange={setConfig} />
      {notice && <p className="level-notice" role="alert">{notice}</p>}
    </SessionMenu></div>}

    {subphase === 'loading' && <div className="main-menu-wrap"><SessionMenu title="准备心流" rows={[]}>
      <p role="status">{loadingMessage || '加载中…'}</p>
    </SessionMenu></div>}

    {(subphase === 'playing' || subphase === 'paused') && <section className="game-layout" aria-hidden={subphase === 'paused' || undefined}>
      <div className="play-column">
        <div className="side-panel"><div className="scoreboard">
          <div className="eyebrow">FLOW SESSION · {difficultyLabels[difficulty]}</div>
          <p className="artist">{planRef.current?.mood ?? ''} / {planRef.current?.bpm ?? ''} BPM</p>
          <div className="meter"><span style={{ width: `${Math.min(100, score / 40)}%` }} /></div>
          <div className="score">{String(score).padStart(7, '0')}</div>
          <div className="flow-rate">命中 {(liveHitRate * 100).toFixed(1)}%</div>
        </div></div>
        <div className="playfield" data-phase={subphase}>
          <div className={`combo-display ${combo > 0 ? 'active' : ''}`} aria-live="polite"><strong>{combo}</strong><span>COMBO</span></div>
          <div className="lane-grid">{lanes.map((lane) => <div className="lane" key={lane}>
            <div className="note-track" aria-hidden="true">
              {visibleNotes.filter((n) => n.lane === lane).map((n) => {
                const headY = noteY(time, n.timeMs)
                const tailY = n.type === 'hold' ? noteY(time, n.endTimeMs ?? n.timeMs) : headY
                const stateClass = n.invalidUntilMs !== undefined ? ' invalid' : n.hold ? ' charging' : ''
                return <div className={`note ${n.type}${stateClass}`} key={n.id} style={{ top: `${tailY}%`, height: n.type === 'hold' ? `max(8px, ${headY - tailY}%)` : undefined }} />
              })}
            </div>
            <button className={`input-zone ${held[lane] ? 'pressed' : ''}`} tabIndex={-1} aria-label={`轨道 ${lane + 1}`}
              onPointerDown={(e) => { if (subphase !== 'playing') return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); laneInput(lane, 'down') }}
              onPointerUp={() => laneInput(lane, 'up')}
              onPointerCancel={() => laneInput(lane, 'up')}>
              {visibleHits.filter((hit) => hit.lane === lane).map((hit) => <span className={`lane-impact ${hit.grade.toLowerCase()}`} key={hit.id} aria-hidden="true" />)}
            </button>
          </div>)}
          </div>
          <div className="judge-line" />
        </div>
        <div className={`judgment ${lastJudgment.toLowerCase()}`}>{subphase === 'paused' ? 'PAUSED' : lastJudgment}</div>
      </div>
    </section>}

    {subphase === 'paused' && <div className="pause-menu-wrap"><SessionMenu paused rows={[
      { label: '暂停操作', buttons: [
        { id: 'flow-resume', label: '继续游戏', shortcut: 'Escape', action: togglePause },
        { id: 'flow-quit', label: '结束本局', shortcut: 'Q', action: quitToSummary },
      ] },
    ]}>{notice && <p role="alert">{notice}</p>}</SessionMenu></div>}

    {subphase === 'summary' && <div className="main-menu-wrap"><SessionMenu title="心流统计" rows={[
      { label: '结算操作', buttons: [
        { id: 'flow-retry', label: '再来一局', shortcut: 'R', action: () => setSubphase('config') },
        { id: 'flow-exit', label: '返回主菜单', shortcut: 'Q', action: exit },
      ] },
    ]}>
      <dl className="result-stats">
        <div><dt>总分</dt><dd data-result="score">{score}</dd></div>
        <div><dt>最高连击</dt><dd data-result="combo">{maxCombo}</dd></div>
        <div><dt>命中率</dt><dd data-result="hit-rate">{(liveHitRate * 100).toFixed(1)}%</dd></div>
        <div><dt>游玩时长</dt><dd data-result="duration">{Math.floor(sessionSeconds / 60)}:{String(sessionSeconds % 60).padStart(2, '0')}</dd></div>
      </dl>
    </SessionMenu></div>}
  </main>
}

function FlowConfig({ config, onChange }: { config: LlmConfig; onChange: (config: LlmConfig) => void }) {
  const update = (patch: Partial<LlmConfig>) => onChange({ ...config, ...patch })
  return <div className="flow-config">
    <label>
      Base URL（OpenAI 兼容）
      <input type="url" value={config.baseUrl} onChange={(e) => update({ baseUrl: e.currentTarget.value })} />
    </label>
    <label>
      模型
      <input type="text" value={config.model} onChange={(e) => update({ model: e.currentTarget.value })} />
    </label>
    <label>
      API Key（仅保存在本机浏览器）
      <input type="password" value={config.apiKey} onChange={(e) => update({ apiKey: e.currentTarget.value })} placeholder="sk-…" />
    </label>
  </div>
}
