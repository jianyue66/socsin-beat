import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'

export type MenuButton = {
  id: string
  label: string
  action: () => void
  selected?: boolean
  unavailable?: boolean
  shortcut?: string
  onFocusChange?: (focused: boolean) => void
}

type MenuRow = { label: string; buttons: MenuButton[] }

export function SessionMenu({ paused = false, title, rows, children, childrenBottom, defaultButtonId }: { paused?: boolean; title?: string; rows: MenuRow[]; children?: ReactNode; childrenBottom?: ReactNode; defaultButtonId?: string }) {
  const panel = useRef<HTMLElement>(null)

  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('[data-default]')?.focus()
  }, [paused])

  useEffect(() => {
    const navigate = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
      const groups = [...(panel.current?.querySelectorAll('[data-menu-row]') ?? [])]
        .map((row) => [...row.querySelectorAll<HTMLElement>('button, [data-menu-search]')]).filter((group) => group.length)
      const row = groups.findIndex((buttons) => buttons.some((button) => button === document.activeElement))
      if (row < 0) return
      const col = groups[row].findIndex((button) => button === document.activeElement)
      if (groups[row][col].hasAttribute('data-menu-search') && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      if (!groups[row][col].hasAttribute('data-menu-search') && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        // The selection controls and the play controls act like adjacent tabs.
        // From either edge, horizontal navigation can also reach the search box.
        const isChoice = row === 0 || row === 1
        const isSearch = groups[row][col].hasAttribute('data-menu-search')
        const searchRow = groups.findIndex((group) => group.some((element) => element.hasAttribute('data-menu-search')))
        const targetRow = isChoice && event.key === 'ArrowRight' && col === groups[row].length - 1 ? 2
          : row === 1 && event.key === 'ArrowLeft' && col === 0 ? searchRow
          : isSearch && event.key === 'ArrowLeft' ? 0
          : -1
        if (targetRow >= 0 && targetRow !== row && groups[targetRow]?.length) {
          event.preventDefault()
          groups[targetRow][Math.min(col, groups[targetRow].length - 1)].focus()
          return
        }
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        if (!event.repeat) groups[row][col].click()
      } else if (groups.length > 1 && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault()
        const next = groups[(row + (event.key === 'ArrowUp' ? -1 : 1) + groups.length) % groups.length]
        next[Math.min(col, next.length - 1)].focus()
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault()
        const buttons = groups[row]
        const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
        buttons[(col + step + buttons.length) % buttons.length].focus()
      }
    }
    window.addEventListener('keydown', navigate)
    return () => window.removeEventListener('keydown', navigate)
  }, [])

  return <section ref={panel} className={`menu-panel ${paused ? 'pause-menu' : 'main-menu'}`} aria-labelledby="menu-title">
    <p className="eyebrow">socsin-beat</p>
    <h2 id="menu-title">{title ?? (paused ? '游戏暂停' : '主菜单')}</h2>
    {children}
    {rows.map((row, index) => <div className="menu-group" key={row.label}>
      <div className="menu-label" id={`menu-row-${index}`}>{row.label}</div>
      <div className="menu-row" data-menu-row data-menu-section={index} role="group" aria-labelledby={`menu-row-${index}`}>
        {row.buttons.map((button, column) => <button key={button.id} type="button" onClick={button.unavailable ? undefined : button.action}
          onFocus={() => button.onFocusChange?.(true)} onBlur={() => button.onFocusChange?.(false)}
          data-default={(defaultButtonId ? button.id === defaultButtonId : index === rows.length - 1 && column === 0) ? '' : undefined}
          aria-pressed={button.selected} aria-disabled={button.unavailable || undefined} aria-keyshortcuts={button.shortcut}>
          {button.label}{button.shortcut && <kbd>{button.shortcut === 'Escape' ? 'Esc' : button.shortcut}</kbd>}
        </button>)}
      </div>
    </div>)}
    {childrenBottom}
    <p className="menu-help">方向键移动 · Enter 确认</p>
  </section>
}
