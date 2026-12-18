import { useEffect, useState } from 'react'
import type { ImportedLevel } from '../shared/importedLevels'
import type { LevelDefinition } from '../shared/sampleChart'
import { SessionMenu } from './SessionMenu'

export function LevelManager({ builtInLevels, levels, onDelete, onBack }: {
  builtInLevels: readonly Pick<LevelDefinition, 'id' | 'title'>[]
  levels: ImportedLevel[]
  onDelete: (id: string) => Promise<void>
  onBack: () => void
}) {
  const [pending, setPending] = useState<ImportedLevel | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const cancel = () => { setPending(null); setError('') }

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
      event.preventDefault()
      if (deleting) return
      if (pending) cancel()
      else onBack()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [pending, onBack, deleting])

  if (pending) return <SessionMenu key="confirm" title="确认删除关卡" defaultButtonId="cancel" rows={[
    { label: '删除操作', buttons: [
      { id: 'cancel', label: '取消', shortcut: 'Escape', action: cancel, unavailable: deleting },
      { id: 'delete', label: '确认删除', unavailable: deleting, action: async () => {
        setDeleting(true)
        try {
          await onDelete(pending.record.id)
          setMessage(`已删除「${pending.level.title}」。`)
          setPending(null)
        } catch (cause) { setError((cause as Error).message) }
        finally { setDeleting(false) }
      } },
    ] },
  ]}>
    <p className="level-notice">从此浏览器移除「{pending.level.title}」？原始 MIDI 文件不会被删除。</p>
    {error && <p className="level-notice" role="alert">{error}</p>}
  </SessionMenu>

  return <SessionMenu key="manage" title="关卡管理" rows={[
    ...builtInLevels.map((level, index) => ({ label: `内置关卡 ${index + 1}`, buttons: [{
      id: level.id,
      label: `${level.title}（不可删除）`,
      unavailable: true,
      action: () => {},
    }] })),
    ...levels.map((item, index) => ({ label: `导入关卡 ${index + 1}`, buttons: [{
      id: item.level.id,
      label: `删除：${item.level.title}`,
      action: () => { setMessage(''); setPending(item) },
    }] })),
    { label: '管理操作', buttons: [{ id: 'back', label: '返回关卡选择', shortcut: 'Escape', action: onBack }] },
  ]}>
    {message && <p role="status" className="level-notice">{message}</p>}
    <p className="level-notice">只有导入关卡可以删除。{!levels.length && '当前还没有导入关卡。'}</p>
  </SessionMenu>
}
