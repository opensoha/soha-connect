import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as host from '@/native/host'
import { SettingsPage } from '@/settings-page'
import { DEFAULT_SHORTCUTS } from '@/shortcuts'
import { useAppStore } from '@/store'

vi.mock('@/native/host', async () => {
  const actual = await vi.importActual<typeof import('@/native/host')>('@/native/host')
  return {
    ...actual,
    getUpdateStatus: vi.fn().mockResolvedValue({ state: 'idle' }),
    getHostGlobalShortcut: vi.fn().mockResolvedValue({
      accelerator: 'CmdOrCtrl+Alt+S',
      registered: true,
      supported: true,
    }),
    setHostGlobalShortcut: vi.fn().mockResolvedValue({
      accelerator: 'CmdOrCtrl+Alt+K',
      registered: true,
      supported: true,
    }),
  }
})

let container: HTMLDivElement
let root: Root | null = null

function renderSettings() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root!.render(
      <QueryClientProvider client={client}>
        <AntdApp>
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsPage />
          </MemoryRouter>
        </AntdApp>
      </QueryClientProvider>,
    )
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState({
    host: {
      serverUrl: 'https://soha.example.com',
      configurationSource: 'saved',
      managedByEnvironment: false,
      app: {
        name: 'Soha Connect',
        version: '0.2.0',
        platform: 'darwin',
        arch: 'arm64',
        logDirectory: '/tmp/logs',
        updateSupported: false,
      },
    },
    locale: 'zh_CN',
    themeMode: 'light',
    shortcuts: { ...DEFAULT_SHORTCUTS },
  })
  vi.mocked(host.getHostGlobalShortcut).mockResolvedValue({
    accelerator: 'CmdOrCtrl+Alt+S',
    registered: true,
    supported: true,
  })
  vi.mocked(host.setHostGlobalShortcut).mockImplementation(async (accelerator) => ({
    accelerator,
    registered: Boolean(accelerator),
    supported: true,
  }))
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  container?.remove()
})

describe('SettingsPage shortcuts section', () => {
  it('renders defaults, records custom shortcuts, handles OS conflict, and resets', async () => {
    renderSettings()
    await vi.waitFor(() => expect(container.textContent).toContain('快捷键'))
    expect(container.textContent).toContain('⌘⌥S')
    expect(container.textContent).toContain('⌘G')
    expect(container.textContent).toContain('⌘F')

    // Record custom Command Palette shortcut -> Cmd+P
    const paletteBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="全局搜索与命令面板"]',
    )!
    await act(async () => paletteBtn.click())
    expect(paletteBtn.getAttribute('data-shortcut-recorder')).toBe('true')
    await act(async () => {
      paletteBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', metaKey: true, bubbles: true }),
      )
    })
    expect(useAppStore.getState().shortcuts.commandPalette).toBe('CmdOrCtrl+P')
    expect(container.textContent).toContain('⌘P')

    // Simulate OS conflict on global shortcut
    vi.mocked(host.setHostGlobalShortcut).mockRejectedValueOnce(new Error('occupied'))
    const globalBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="全局呼出 / 隐藏窗口"]',
    )!
    await act(async () => globalBtn.click())
    await act(async () => {
      globalBtn.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'k',
          code: 'KeyK',
          metaKey: true,
          altKey: true,
          bubbles: true,
        }),
      )
    })
    await vi.waitFor(() =>
      expect(container.textContent).toContain('快捷键已被其他应用占用'),
    )
    expect(useAppStore.getState().shortcuts.toggleWindow).toBe('CmdOrCtrl+Alt+S')

    // Toggle quick nav digits off
    const quickNavSwitch = container.querySelector<HTMLButtonElement>(
      'button[aria-label="数字键快速切换页面"]',
    )!
    await act(async () => quickNavSwitch.click())
    expect(useAppStore.getState().shortcuts.quickNavDigits).toBe(false)

    // Reset defaults
    const resetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('恢复默认'),
    )!
    await act(async () => resetBtn.click())
    await vi.waitFor(() =>
      expect(host.setHostGlobalShortcut).toHaveBeenLastCalledWith('CmdOrCtrl+Alt+S'),
    )
    expect(useAppStore.getState().shortcuts).toEqual(DEFAULT_SHORTCUTS)
  })

  it('focuses on click, records accelerator, and cancels recording on outside pointerdown', async () => {
    renderSettings()
    await vi.waitFor(() => expect(container.textContent).toContain('快捷键'))

    const contextBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="当前页面搜索"]',
    )!
    const focusSpy = vi.spyOn(contextBtn, 'focus')
    await act(async () => contextBtn.click())
    expect(focusSpy).toHaveBeenCalled()
    expect(contextBtn.getAttribute('data-shortcut-recorder')).toBe('true')

    // Outside click exits recording mode without changing shortcut
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(contextBtn.getAttribute('data-shortcut-recorder')).toBeNull()
    expect(useAppStore.getState().shortcuts.contextSearch).toBe(DEFAULT_SHORTCUTS.contextSearch)

    // Re-enter recording and save a custom shortcut
    await act(async () => contextBtn.click())
    await act(async () => {
      contextBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', metaKey: true, bubbles: true }),
      )
    })
    expect(useAppStore.getState().shortcuts.contextSearch).toBe('CmdOrCtrl+J')
  })
})
