export type KeyBindings = readonly [string, string, string, string]

export const defaultBindings: KeyBindings = ['KeyD', 'KeyF', 'KeyJ', 'KeyK']
const storageKey = 'neon-beat:key-bindings:v1'
const punctuation: Record<string, string> = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
}

export function isBindableKey(code: string): boolean {
  return !['KeyQ', 'KeyR'].includes(code) && (/^(Key[A-Z]|Digit[0-9]|Numpad[0-9])$/.test(code) || Object.prototype.hasOwnProperty.call(punctuation, code))
}

export function keyLabel(code: string): string {
  return punctuation[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, '小键盘 ')
}

export function loadBindings(): KeyBindings {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (Array.isArray(stored) && stored.length === 4 && new Set(stored).size === 4 &&
      stored.every((code) => typeof code === 'string' && isBindableKey(code))) return stored as unknown as KeyBindings
  } catch { /* Storage may be unavailable or corrupted. */ }
  return defaultBindings
}

export function saveBindings(bindings: KeyBindings): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(bindings))
    return true
  } catch {
    return false
  }
}
