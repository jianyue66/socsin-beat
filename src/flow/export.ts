import { zipSync } from 'three/addons/libs/fflate.module.js'
import type { FlowExportBatch } from './session'

function midiName(batch: FlowExportBatch) {
  const title = batch.title.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/[.\s]+$/u, '').trim()
  return `${String(batch.number).padStart(2, '0')}-${title || '心流音乐'}.mid`
}

export function makeFlowDownload(batches: readonly FlowExportBatch[]) {
  if (!batches.length) throw new Error('请先选择要下载的批次。')
  if (batches.length === 1) return { filename: midiName(batches[0]), bytes: batches[0].midi, type: 'audio/midi' }
  const files = Object.fromEntries(batches.map((batch) => [midiName(batch), batch.midi]))
  return { filename: '心流音乐.zip', bytes: zipSync(files, { level: 0 }), type: 'application/zip' }
}
