export type LlmConfig = {
  /** OpenAI 兼容 Base URL，如 https://api.openai.com/v1 */
  baseUrl: string
  apiKey: string
  model: string
}

const storageKey = 'neon-beat:llm:v1'

export const defaultLlmConfig: LlmConfig = {
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
}

export function loadLlmConfig(): LlmConfig {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (stored && typeof stored === 'object') {
      const partial = stored as Partial<LlmConfig>
      return {
        baseUrl: typeof partial.baseUrl === 'string' && partial.baseUrl ? partial.baseUrl : defaultLlmConfig.baseUrl,
        apiKey: typeof partial.apiKey === 'string' ? partial.apiKey : '',
        model: typeof partial.model === 'string' && partial.model ? partial.model : defaultLlmConfig.model,
      }
    }
  } catch { /* Storage may be unavailable or corrupted. */ }
  return { ...defaultLlmConfig }
}

export function saveLlmConfig(config: LlmConfig): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(config))
    return true
  } catch {
    return false
  }
}
