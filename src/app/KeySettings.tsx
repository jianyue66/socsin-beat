import { useEffect, useState } from 'react'
import { defaultBindings, isBindableKey, keyLabel, saveBindings, type KeyBindings } from '../input/keyBindings'
import type { Lane } from '../shared/types'
import { SessionMenu } from './SessionMenu'

const lanes = [0, 1, 2, 3] as const

export function KeySettings({ bindings, onChange, onBack }: { bindings: KeyBindings; onChange: (bindings: KeyBindings) => void; onBack: () => void }) {
  const [editing, setEditing] = useState<Lane | null>(null)
  const [status, setStatus] = useState('选择轨道后按下新键，设置会自动保存。')

  const apply = (next: KeyBindings, message: string) => {
    onChange(next)
    setStatus(saveBindings(next) ? message : '键位已生效，但无法保存到浏览器，刷新后可能还原。')
  }

  useEffect(() => {
    const capture = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (event.repeat) return
        if (editing === null) onBack()
        else { setEditing(null); setStatus('已取消改键。') }
        return
      }
      if (editing === null) return
      // Leave Tab and browser shortcuts alone, and don't let captured keys activate the menu.
      if (event.key === 'Tab') { setEditing(null); setStatus('已取消改键。'); return }
      if (event.shiftKey) { event.preventDefault(); return }
      event.preventDefault()
      if (event.repeat) return
      if (!isBindableKey(event.code)) { setStatus('这个键不能绑定，请按其他键，或按 Esc 取消。'); return }
      const duplicate = bindings.indexOf(event.code)
      if (duplicate !== -1 && duplicate !== editing) {
        setStatus(`此键已用于轨道 ${duplicate + 1}，请选择其他键。`)
        return
      }
      const next: [string, string, string, string] = [...bindings]
      next[editing] = event.code
      apply(next, `轨道 ${editing + 1} 已设为 ${keyLabel(event.code)}。`)
      setEditing(null)
    }
    window.addEventListener('keydown', capture, true)
    return () => window.removeEventListener('keydown', capture, true)
  })

  return <SessionMenu title="键位设置" defaultButtonId="lane-0" rows={[
    { label: '轨道键位（从左到右）', buttons: lanes.map((lane) => ({
      id: `lane-${lane}`,
      label: editing === lane ? `轨道 ${lane + 1}：等待按键` : `轨道 ${lane + 1}：${keyLabel(bindings[lane])}`,
      action: () => { setEditing(lane); setStatus(`请按轨道 ${lane + 1} 的新键，Esc 取消。`) },
    })) },
    { label: '设置操作', buttons: [
      { id: 'defaults', label: '恢复默认', action: () => { setEditing(null); apply(defaultBindings, '已恢复默认键位。') } },
      { id: 'back', label: '返回主菜单', shortcut: 'Escape', action: onBack },
    ] },
  ]}>
    <p className="key-settings-status" role="status">{status}</p>
    <p className="menu-label">支持字母、数字与常用标点。菜单键及 Q、R 不可绑定。</p>
  </SessionMenu>
}
