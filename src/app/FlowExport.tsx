import { useState } from 'react'
import { makeFlowDownload } from '../flow/export'
import { maxArchiveBatches, type FlowExportBatch } from '../flow/session'
import { SessionMenu } from './SessionMenu'

export function FlowExport({ batches, onBack }: { batches: FlowExportBatch[]; onBack: () => void }) {
  const [selected, setSelected] = useState<number[]>([])
  const [error, setError] = useState('')

  const download = () => {
    try {
      const { filename, bytes, type } = makeFlowDownload(batches.filter((batch) => selected.includes(batch.number)))
      const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type }))
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      document.body.append(link)
      try { link.click() }
      finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
      setError('')
    } catch { setError('无法下载 MIDI，请重试。') }
  }

  return <SessionMenu title="保存本次心流音乐" rows={[
    { label: '批次选择', buttons: [
      { id: 'all', label: '全选', action: () => setSelected(batches.map(({ number }) => number)), unavailable: !batches.length },
      { id: 'none', label: '全不选', action: () => setSelected([]), unavailable: !selected.length },
    ] },
    { label: '操作', buttons: [
      { id: 'download', label: '下载所选', action: download, unavailable: !selected.length },
      { id: 'back', label: '返回主菜单', action: onBack },
    ] },
  ]} defaultButtonId="all">
    <p>仅保留最近 {maxArchiveBatches} 批。已选择 {selected.length} / {batches.length} 批。单批下载 MIDI，多批打包为 ZIP。</p>
    <ul className="flow-export-batches">{batches.map(({ number, title }) => <li key={number}>
      <label><input type="checkbox" checked={selected.includes(number)} onChange={(event) => {
        const checked = event.currentTarget.checked
        setSelected((current) => checked ? [...current, number] : current.filter((value) => value !== number))
      }} /> 第 {number} 批 · {title}</label>
    </li>)}</ul>
    {error && <p role="alert">{error}</p>}
  </SessionMenu>
}
