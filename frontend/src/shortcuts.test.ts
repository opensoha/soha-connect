import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SHORTCUTS,
  eventToAccelerator,
  formatAccelerator,
  matchesAccelerator,
  matchQuickNavDigit,
  normalizeAccelerator,
  sanitizeShortcuts,
} from '@/shortcuts'

describe('shortcuts helpers', () => {
  it('normalizes canonical accelerators and accepts empty disable strings', () => {
    expect(normalizeAccelerator('')).toBe('')
    expect(normalizeAccelerator('  ')).toBe('')
    expect(normalizeAccelerator('option+cmd+s')).toBe('CmdOrCtrl+Alt+S')
    expect(normalizeAccelerator('Shift+Ctrl+g')).toBe('Ctrl+Shift+G')
    expect(normalizeAccelerator('g')).toBeNull()
    expect(normalizeAccelerator('Cmd+')).toBeNull()
    expect(normalizeAccelerator('Cmd+Command+G')).toBeNull()
  })

  it('formats accelerators for macOS and Windows/Linux', () => {
    expect(formatAccelerator('CmdOrCtrl+G', true)).toBe('⌘G')
    expect(formatAccelerator('CmdOrCtrl+Alt+S', true)).toBe('⌘⌥S')
    expect(formatAccelerator('CmdOrCtrl+Alt+S', false)).toBe('Ctrl+Alt+S')
    expect(formatAccelerator('CmdOrCtrl+1', true)).toBe('⌘1')
    expect(formatAccelerator('CmdOrCtrl+1', false)).toBe('Ctrl+1')
    expect(formatAccelerator('', true)).toBe('')
  })

  it('prefers event.code over macOS Option-composed unicode characters', () => {
    const optS = new KeyboardEvent('keydown', {
      key: 'ß',
      code: 'KeyS',
      metaKey: true,
      altKey: true,
    })
    expect(eventToAccelerator(optS, true)).toBe('CmdOrCtrl+Alt+S')
    expect(matchesAccelerator(optS, 'CmdOrCtrl+Alt+S', true)).toBe(true)
    expect(matchesAccelerator(optS, 'CmdOrCtrl+S', true)).toBe(false)
  })

  it('matches Cmd+1..7 on macOS and Ctrl+1..7 on non-macOS', () => {
    const mac2 = new KeyboardEvent('keydown', { key: '2', code: 'Digit2', metaKey: true })
    expect(matchQuickNavDigit(mac2, true)).toBe(1)
    expect(matchQuickNavDigit(mac2, false)).toBeNull()

    const win7 = new KeyboardEvent('keydown', { key: '7', code: 'Digit7', ctrlKey: true })
    expect(matchQuickNavDigit(win7, false)).toBe(6)
    expect(matchQuickNavDigit(win7, true)).toBeNull()

    const outOfRange = new KeyboardEvent('keydown', { key: '8', code: 'Digit8', metaKey: true })
    expect(matchQuickNavDigit(outOfRange, true)).toBeNull()
  })

  it('sanitizes persisted shortcut configs while keeping explicit empty strings', () => {
    expect(sanitizeShortcuts(undefined)).toEqual(DEFAULT_SHORTCUTS)
    expect(
      sanitizeShortcuts({
        toggleWindow: '',
        commandPalette: 'invalid',
        contextSearch: 'option+command+f',
        quickNavDigits: false,
      }),
    ).toEqual({
      toggleWindow: '',
      commandPalette: DEFAULT_SHORTCUTS.commandPalette,
      contextSearch: 'CmdOrCtrl+Alt+F',
      quickNavDigits: false,
    })
  })
})
