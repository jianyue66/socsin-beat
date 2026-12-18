import { useState } from 'react'
import { saveFlowSettings, type FlowSettings } from '../flow/settings'
import { SessionMenu } from './SessionMenu'

export function LlmSettings({ value, onSave, onBack }: {
  value: FlowSettings; onSave: (value: FlowSettings) => void; onBack: () => void
}) {
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState('')
  return <SessionMenu title="LLM 设置" rows={[{ label: '操作', buttons: [
    { id: 'save', label: '保存', action: () => {
      try { onSave(saveFlowSettings(draft)); onBack() }
      catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存设置。') }
    } },
    { id: 'back', label: '返回主菜单', action: onBack },
  ] }]}>
    <p>只保存 Base URL 和模型。刷新页面后需要重新输入 API Key。游玩时，API Key 和命中率等数据会发送到下方 Base URL，请只填写你信任的服务地址。</p>
    <div className="llm-fields">
      <label>Base URL（OpenAI 兼容）<input type="url" value={draft.baseUrl} onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} /></label>
      <label>模型<input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} /></label>
      <label>API Key<input type="password" autoComplete="off" value={draft.apiKey} onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
  </SessionMenu>
}
