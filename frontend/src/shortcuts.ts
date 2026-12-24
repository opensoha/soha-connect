export interface ShortcutConfig {
  toggleWindow: string
  commandPalette: string
  contextSearch: string
  quickNavDigits: boolean
}

export const DEFAULT_SHORTCUTS: ShortcutConfig = {
  toggleWindow: 'CmdOrCtrl+Alt+S',
  commandPalette: 'CmdOrCtrl+G',
  contextSearch: 'CmdOrCtrl+F',
  quickNavDigits: true,
}

export const RAIL_QUICK_NAV_PATHS = [
  '/home',
  '/network',
  '/vpn',
  '/proxy',
  '/security',
  '/software',
  '/settings',
] as const

const CANONICAL_MODIFIER_ORDER = ['CmdOrCtrl', 'Ctrl', 'Alt', 'Shift', 'Super'] as const
type CanonicalModifier = (typeof CANONICAL_MODIFIER_ORDER)[number]

const NAMED_KEY_MAP: Record<string, string> = {
  space: 'Space',
  ' ': 'Space',
  tab: 'Tab',
  enter: 'Enter',
  return: 'Enter',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
  f1: 'F1',
  f2: 'F2',
  f3: 'F3',
  f4: 'F4',
  f5: 'F5',
  f6: 'F6',
  f7: 'F7',
  f8: 'F8',
  f9: 'F9',
  f10: 'F10',
  f11: 'F11',
  f12: 'F12',
}

const CODE_KEY_MAP: Record<string, string> = {
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Enter',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  Backslash: '\\',
}

const ALLOWED_PUNCTUATION = new Set(['-', '=', '[', ']', ';', "'", ',', '.', '/', '`', '\\'])
const MODIFIER_ONLY_KEYS = new Set([
  'meta',
  'control',
  'ctrl',
  'alt',
  'option',
  'shift',
  'super',
  'os',
  'capslock',
])

function canonicalizeModifier(raw: string): CanonicalModifier | null {
  switch (raw.toLowerCase()) {
    case 'cmdorctrl':
    case 'cmd':
    case 'command':
      return 'CmdOrCtrl'
    case 'ctrl':
    case 'control':
      return 'Ctrl'
    case 'alt':
    case 'option':
    case 'optionoralt':
      return 'Alt'
    case 'shift':
      return 'Shift'
    case 'super':
    case 'meta':
    case 'win':
      return 'Super'
    default:
      return null
  }
}

function canonicalizeKey(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const named = NAMED_KEY_MAP[trimmed.toLowerCase()]
  if (named) return named
  if (trimmed.length === 1) {
    if (/^[a-zA-Z]$/.test(trimmed)) return trimmed.toUpperCase()
    if (/^[0-9]$/.test(trimmed)) return trimmed
    if (ALLOWED_PUNCTUATION.has(trimmed)) return trimmed
  }
  return null
}

function codeToCanonicalKey(code: string): string | null {
  if (!code) return null
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^F([1-9]|1[0-2])$/.test(code)) return code
  return CODE_KEY_MAP[code] ?? null
}

export function normalizeAccelerator(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  const parts = trimmed.split('+')
  if (parts.length < 2) return null
  const mods: CanonicalModifier[] = []
  const seen = new Set<CanonicalModifier>()
  for (let i = 0; i < parts.length - 1; i += 1) {
    const mod = canonicalizeModifier(parts[i].trim())
    if (!mod || seen.has(mod)) return null
    seen.add(mod)
    mods.push(mod)
  }
  const key = canonicalizeKey(parts[parts.length - 1])
  if (!key || mods.length === 0) return null
  mods.sort((a, b) => CANONICAL_MODIFIER_ORDER.indexOf(a) - CANONICAL_MODIFIER_ORDER.indexOf(b))
  return [...mods, key].join('+')
}

export function sanitizeShortcuts(raw: unknown): ShortcutConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SHORTCUTS }
  }
  const src = raw as Record<string, unknown>
  const toggleWindow = normalizeAccelerator(src.toggleWindow)
  const commandPalette = normalizeAccelerator(src.commandPalette)
  const contextSearch = normalizeAccelerator(src.contextSearch)
  return {
    toggleWindow: toggleWindow !== null ? toggleWindow : DEFAULT_SHORTCUTS.toggleWindow,
    commandPalette: commandPalette !== null ? commandPalette : DEFAULT_SHORTCUTS.commandPalette,
    contextSearch: contextSearch !== null ? contextSearch : DEFAULT_SHORTCUTS.contextSearch,
    quickNavDigits:
      typeof src.quickNavDigits === 'boolean'
        ? src.quickNavDigits
        : DEFAULT_SHORTCUTS.quickNavDigits,
  }
}

export function formatAccelerator(accel: string, isMac: boolean): string {
  const normalized = normalizeAccelerator(accel)
  if (!normalized) return ''
  const parts = normalized.split('+')
  const key = parts[parts.length - 1]
  const mods = parts.slice(0, -1)
  if (isMac) {
    const macModMap: Record<string, string> = {
      CmdOrCtrl: '⌘',
      Ctrl: '⌃',
      Alt: '⌥',
      Shift: '⇧',
      Super: '⌘',
    }
    const macKeyMap: Record<string, string> = {
      Space: 'Space',
      Up: '↑',
      Down: '↓',
      Left: '←',
      Right: '→',
      Enter: '↵',
    }
    return mods.map((m) => macModMap[m] ?? m).join('') + (macKeyMap[key] ?? key)
  }
  const winModMap: Record<string, string> = {
    CmdOrCtrl: 'Ctrl',
    Ctrl: 'Ctrl',
    Alt: 'Alt',
    Shift: 'Shift',
    Super: 'Win',
  }
  return [...mods.map((m) => winModMap[m] ?? m), key].join('+')
}

export function eventToAccelerator(event: KeyboardEvent, isMac: boolean): string | null {
  const rawKey = (event.key || '').toLowerCase()
  if (MODIFIER_ONLY_KEYS.has(rawKey)) return null
  const key = codeToCanonicalKey(event.code) ?? canonicalizeKey(event.key)
  if (!key) return null

  const mods: CanonicalModifier[] = []
  if (isMac) {
    if (event.metaKey) mods.push('CmdOrCtrl')
    if (event.ctrlKey) mods.push('Ctrl')
  } else {
    if (event.ctrlKey) mods.push('CmdOrCtrl')
    if (event.metaKey) mods.push('Super')
  }
  if (event.altKey) mods.push('Alt')
  if (event.shiftKey) mods.push('Shift')
  if (mods.length === 0) return null

  mods.sort((a, b) => CANONICAL_MODIFIER_ORDER.indexOf(a) - CANONICAL_MODIFIER_ORDER.indexOf(b))
  return [...mods, key].join('+')
}

export function matchesAccelerator(event: KeyboardEvent, accel: string, isMac: boolean): boolean {
  const normalized = normalizeAccelerator(accel)
  if (!normalized) return false
  const parts = normalized.split('+')
  const expectedKey = parts[parts.length - 1]
  const expectedMods = new Set(parts.slice(0, -1))

  const wantCmdOrCtrl = expectedMods.has('CmdOrCtrl')
  const wantCtrl = expectedMods.has('Ctrl')
  const wantAlt = expectedMods.has('Alt')
  const wantShift = expectedMods.has('Shift')
  const wantSuper = expectedMods.has('Super')

  const actualMeta = Boolean(event.metaKey)
  const actualCtrl = Boolean(event.ctrlKey)
  const actualAlt = Boolean(event.altKey)
  const actualShift = Boolean(event.shiftKey)

  if (actualAlt !== wantAlt || actualShift !== wantShift) return false
  if (isMac) {
    if (actualMeta !== (wantCmdOrCtrl || wantSuper)) return false
    if (actualCtrl !== wantCtrl) return false
  } else {
    if (actualCtrl !== (wantCmdOrCtrl || wantCtrl)) return false
    if (actualMeta !== wantSuper) return false
  }

  const actualKey = codeToCanonicalKey(event.code) ?? canonicalizeKey(event.key)
  return actualKey === expectedKey
}

export function matchQuickNavDigit(event: KeyboardEvent, isMac: boolean): number | null {
  if (event.altKey || event.shiftKey) return null
  if (isMac) {
    if (!event.metaKey || event.ctrlKey) return null
  } else {
    if (!event.ctrlKey || event.metaKey) return null
  }
  const key = codeToCanonicalKey(event.code) ?? canonicalizeKey(event.key)
  if (!key || !/^[1-7]$/.test(key)) return null
  return Number.parseInt(key, 10) - 1
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

export function isShortcutRecorderActive(): boolean {
  if (typeof document === 'undefined') return false
  const active = document.activeElement
  return Boolean(active instanceof HTMLElement && active.closest('[data-shortcut-recorder="true"]'))
}
