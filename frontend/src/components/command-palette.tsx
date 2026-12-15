import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { LoadingOutlined, SearchOutlined } from '@ant-design/icons'

export type CommandScope =
  | 'all'
  | 'apps'
  | 'people'
  | 'inbox'
  | 'software'
  | 'chat'
  | 'commands'

export interface CommandScopeTab {
  id: CommandScope
  label: string
  count?: number
}

export interface CommandPaletteItem {
  id: string
  group: string
  scope?: Exclude<CommandScope, 'all'>
  label: string
  subtitle?: string
  badge?: string
  keywords?: string[]
  icon?: ReactNode
  shortcut?: string
  secondaryAction?: {
    label: string
    icon?: ReactNode
    onSelect: () => void
  }
  onSelect: () => void
}

export const GLOBAL_SEARCH_EVENT = 'soha-open-global-search'

export function openGlobalSearch(options?: { scope?: CommandScope; query?: string }) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(GLOBAL_SEARCH_EVENT, { detail: options ?? {} }))
}

export function CommandPalette({
  open,
  onClose,
  items,
  placeholder,
  emptyText,
  scopes,
  activeScope = 'all',
  onScopeChange,
  query: controlledQuery,
  onQueryChange,
  loading = false,
  footerHint,
}: {
  open: boolean
  onClose: () => void
  items: CommandPaletteItem[]
  placeholder: string
  emptyText: string
  scopes?: CommandScopeTab[]
  activeScope?: CommandScope
  onScopeChange?: (scope: CommandScope) => void
  query?: string
  onQueryChange?: (value: string) => void
  loading?: boolean
  footerHint?: string
}) {
  const [uncontrolledQuery, setUncontrolledQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const isControlledQuery = controlledQuery !== undefined
  const query = isControlledQuery ? controlledQuery : uncontrolledQuery

  const setQuery = (next: string) => {
    if (!isControlledQuery) setUncontrolledQuery(next)
    onQueryChange?.(next)
  }

  const filtered = useMemo(() => {
    const scopeMatched =
      activeScope === 'all'
        ? items
        : items.filter((item) => !item.scope || item.scope === activeScope)
    const normalized = query.trim().toLowerCase()
    if (!normalized) return scopeMatched
    return scopeMatched.filter((item) => {
      const haystack = [item.label, item.subtitle ?? '', item.badge ?? '', ...(item.keywords ?? [])]
        .join(' ')
        .toLowerCase()
      return haystack.includes(normalized)
    })
  }, [activeScope, items, query])

  const grouped = useMemo(() => {
    const groups: { name: string; entries: { item: CommandPaletteItem; index: number }[] }[] = []
    const byName = new Map<
      string,
      { name: string; entries: { item: CommandPaletteItem; index: number }[] }
    >()
    filtered.forEach((item, index) => {
      let group = byName.get(item.group)
      if (!group) {
        group = { name: item.group, entries: [] }
        byName.set(item.group, group)
        groups.push(group)
      }
      group.entries.push({ item, index })
    })
    return groups
  }, [filtered])

  useEffect(() => {
    if (!open) return
    if (!isControlledQuery) setUncontrolledQuery('')
    setActiveIndex(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [isControlledQuery, open])

  useEffect(() => {
    setActiveIndex(0)
  }, [activeScope, query])

  if (!open) return null

  const execute = (item: CommandPaletteItem) => {
    onClose()
    item.onSelect()
  }

  const cycleScope = (direction: 1 | -1) => {
    if (!scopes?.length || !onScopeChange) return
    const idx = Math.max(
      0,
      scopes.findIndex((scope) => scope.id === activeScope),
    )
    const nextIdx = (idx + direction + scopes.length) % scopes.length
    onScopeChange(scopes[nextIdx].id)
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key === 'Tab' && scopes?.length && onScopeChange) {
      event.preventDefault()
      cycleScope(event.shiftKey ? -1 : 1)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (filtered.length) setActiveIndex((current) => (current + 1) % filtered.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (filtered.length) setActiveIndex((current) => (current - 1 + filtered.length) % filtered.length)
      return
    }
    if (event.key === 'Enter' && filtered[activeIndex]) {
      event.preventDefault()
      execute(filtered[activeIndex])
    }
  }

  return (
    <div
      aria-modal="true"
      className="command-palette-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onKeyDown={handleKeyDown}
      role="dialog"
    >
      <div className="command-palette soha-glass-chrome">
        <div className="command-palette-input-row">
          <SearchOutlined className="command-palette-search-icon" />
          <input
            aria-label={placeholder}
            autoComplete="off"
            className="command-palette-input"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={placeholder}
            ref={inputRef}
            spellCheck={false}
            type="text"
            value={query}
          />
          {loading ? <LoadingOutlined className="command-palette-loading-icon" spin /> : null}
          <kbd className="command-kbd">ESC</kbd>
        </div>

        {scopes?.length ? (
          <div aria-label="Search sources" className="command-palette-scopes" role="tablist">
            {scopes.map((scope) => {
              const selected = scope.id === activeScope
              return (
                <button
                  aria-selected={selected}
                  className={`command-scope-pill${selected ? ' active' : ''}`}
                  key={scope.id}
                  onClick={() => {
                    onScopeChange?.(scope.id)
                    inputRef.current?.focus()
                  }}
                  role="tab"
                  type="button"
                >
                  <span>{scope.label}</span>
                  {typeof scope.count === 'number' && scope.count > 0 ? (
                    <span className="command-scope-count tabular-nums">{scope.count}</span>
                  ) : null}
                </button>
              )
            })}
          </div>
        ) : null}

        <div className="command-palette-list" role="listbox">
          {grouped.length === 0 ? (
            <div className="command-palette-empty">{emptyText}</div>
          ) : (
            grouped.map((group) => (
              <div className="command-palette-group" key={group.name}>
                <div className="command-palette-group-title">{group.name}</div>
                {group.entries.map(({ item, index }) => (
                  <div
                    className={`command-palette-row${index === activeIndex ? ' active' : ''}`}
                    key={item.id}
                    onMouseEnter={() => setActiveIndex(index)}
                  >
                    <button
                      aria-selected={index === activeIndex}
                      className={`command-palette-item${index === activeIndex ? ' active' : ''}`}
                      onClick={() => execute(item)}
                      role="option"
                      type="button"
                    >
                      <span className="command-palette-item-icon">{item.icon}</span>
                      <span className="command-palette-item-body">
                        <strong>{item.label}</strong>
                        {item.subtitle ? <small>{item.subtitle}</small> : null}
                      </span>
                      {item.badge ? <span className="command-item-badge">{item.badge}</span> : null}
                      {item.shortcut ? <kbd className="command-kbd">{item.shortcut}</kbd> : null}
                    </button>
                    {item.secondaryAction ? (
                      <button
                        className="command-item-secondary-btn"
                        onClick={(event) => {
                          event.stopPropagation()
                          onClose()
                          item.secondaryAction?.onSelect()
                        }}
                        type="button"
                      >
                        {item.secondaryAction.icon}
                        <span>{item.secondaryAction.label}</span>
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ))
          )}
        </div>

        {footerHint ? (
          <div className="command-palette-footer">
            <span>{footerHint}</span>
          </div>
        ) : null}
      </div>
    </div>
  )
}
