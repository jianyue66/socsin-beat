export type FlowSettings = { baseUrl: string; apiKey: string; model: string }

const defaults = { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }
const storageKey = 'socsin-beat:llm-settings'

export function loadFlowSettings(): FlowSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    const settings = { baseUrl: typeof saved.baseUrl === 'string' ? saved.baseUrl : defaults.baseUrl,
      model: typeof saved.model === 'string' ? saved.model : defaults.model,
      apiKey: '' }
    if (Object.prototype.hasOwnProperty.call(saved, 'apiKey')) {
      const { baseUrl, model } = settings
      try { localStorage.setItem(storageKey, JSON.stringify({ baseUrl, model })) }
      catch { /* Storage is unavailable; never reuse the old key. */ }
    }
    return settings
  } catch { return { ...defaults, apiKey: '' } }
}

export function saveFlowSettings(draft: FlowSettings): FlowSettings {
  const url = new URL(draft.baseUrl.trim())
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('请输入不含账号、查询参数或片段的 HTTPS Base URL。')
  }
  const model = draft.model.trim()
  if (!model) throw new Error('请输入模型名称。')
  const baseUrl = url.href.replace(/\/+$/, '')
  const apiKey = draft.apiKey.trim()
  localStorage.setItem(storageKey, JSON.stringify({ baseUrl, model }))
  return { baseUrl, model, apiKey }
}
