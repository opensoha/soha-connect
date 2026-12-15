import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { App as AntApp, ConfigProvider } from 'antd'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveBranding } from '@/branding'
import { CommandPalette, type CommandPaletteItem } from '@/components/command-palette'
import { MeshCompanion } from '@/mesh-companion'
import { useAppStore } from '@/store'
import { buildAntdTheme, DARK_PALETTE, LIGHT_PALETTE } from '@/theme'

vi.mock('@/api', () => ({
  invalidateServerRequests: vi.fn(),
  setAccessToken: vi.fn(),
  getBootstrap: vi.fn().mockResolvedValue({
    user: { userId: 'u-1', username: 'alice', displayName: 'Alice', email: 'alice@example.com' },
    currentUser: { userId: 'u-1', username: 'alice', displayName: 'Alice', email: 'alice@example.com' },
    permissionSnapshot: { permissionKeys: ['identity.portal.view'] },
    branding: {},
  }),
  restoreSession: vi.fn().mockResolvedValue({
    accessToken: 'tok-1',
    user: { userId: 'u-1', username: 'alice', displayName: 'Alice', email: 'alice@example.com' },
  }),
}))

const mockHideCompanion = vi.fn().mockResolvedValue({ status: 'hidden' })
const mockOpenMeshInbox = vi.fn().mockResolvedValue({ status: 'opened' })

vi.mock('@/native/host', () => ({
  getHostState: vi.fn().mockResolvedValue({
    serverUrl: 'https://soha.example.com',
    configurationSource: 'saved',
    managedByEnvironment: false,
    app: { name: 'Soha', version: 'test', platform: 'darwin', arch: 'arm64' },
  }),
  openMeshInboxWindow: () => mockOpenMeshInbox(),
  hideCompanionWindow: () => mockHideCompanion(),
}))

const mockMeshInquiries = vi.fn()
vi.mock('@/assistant-mesh-api', () => ({
  meshApi: {
    inquiries: (...args: unknown[]) => mockMeshInquiries(...args),
  },
}))

describe('Task150 B1 redesign primitives', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({
      host: null,
      connection: null,
      session: null,
      bootstrap: null,
      themeMode: 'system',
      locale: 'zh_CN',
      portalCardSize: 'standard',
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    delete document.documentElement.dataset.surface
  })

  it('builds single-source neutral graphite dark and monochrome light themes without legacy blues', () => {
    const light = buildAntdTheme(false)
    const dark = buildAntdTheme(true)

    expect(LIGHT_PALETTE.actionPrimaryBg).toBe('#18181b')
    expect(DARK_PALETTE.surfaceCanvas).toBe('#0f0f11')
    expect(DARK_PALETTE.surfaceElevated).toBe('#17171a')
    expect(DARK_PALETTE.actionPrimaryBg).toBe('#f4f4f6')
    expect(DARK_PALETTE.actionPrimaryText).toBe('#111214')
    expect(light.token?.colorPrimary).not.toBe('#1677ff')
    expect(dark.token?.colorBgBase).not.toBe('#07111f')
    expect(dark.components?.Button?.primaryColor).toBe('#111214')
  })

  it('resolves Branding fields safely and drops unsafe image schemes', () => {
    const resolved = resolveBranding({
      appTitle: 'Acme Workspace',
      sidebarTitle: 'Acme',
      slogan: 'Fast internal tools',
      loginLogoUrl: 'https://cdn.acme.example/login.svg',
      expandedLogoUrl: 'javascript:alert(1)',
      collapsedLogoUrl: '/assets/mini.svg',
    })

    expect(resolved.appTitle).toBe('Acme Workspace')
    expect(resolved.sidebarTitle).toBe('Acme')
    expect(resolved.slogan).toBe('Fast internal tools')
    expect(resolved.loginLogoUrl).toBe('https://cdn.acme.example/login.svg')
    expect(resolved.expandedLogoUrl).toBeNull()
    expect(resolved.collapsedLogoUrl).toBe('/assets/mini.svg')
  })

  it('filters and executes commands via keyboard in CommandPalette', async () => {
    const onClose = vi.fn()
    const onSelectHome = vi.fn()
    const onSelectInbox = vi.fn()
    const items: CommandPaletteItem[] = [
      { id: 'home', group: '前往页面', label: '首页', keywords: ['home'], onSelect: onSelectHome },
      { id: 'inbox', group: '前往页面', label: '收件箱', keywords: ['inbox'], onSelect: onSelectInbox },
    ]

    await act(async () => {
      root.render(
        <CommandPalette
          emptyText="无结果"
          items={items}
          onClose={onClose}
          open
          placeholder="搜索页面..."
        />,
      )
    })

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    await act(async () => {
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    await act(async () => {
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })

    expect(onClose).toHaveBeenCalledOnce()
    expect(onSelectInbox).toHaveBeenCalledOnce()
    expect(onSelectHome).not.toHaveBeenCalled()
  })

  it('renders Liquid Glass MeshCompanion with localized drag header, hide action, and pending items', async () => {
    mockMeshInquiries.mockResolvedValue([
      {
        id: 'inq-1',
        callerId: 'u-2',
        ownerId: 'u-1',
        callerName: 'Bob',
        ownerName: 'Alice',
        question: '线上配置如何回滚？',
        status: 'pending',
        createdAt: '2026-12-11T10:00:00Z',
        dueAt: '2026-12-11T12:00:00Z',
      },
    ])
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    await act(async () => {
      root.render(
        <ConfigProvider>
          <AntApp>
            <QueryClientProvider client={queryClient}>
              <MeshCompanion />
            </QueryClientProvider>
          </AntApp>
        </ConfigProvider>,
      )
    })

    await vi.waitFor(() => {
      expect(container.textContent).toContain('Bob')
      expect(container.textContent).toContain('线上配置如何回滚？')
    })

    expect(document.documentElement.dataset.surface).toBe('companion')
    expect(container.querySelector('.companion-card.soha-glass-chrome')).not.toBeNull()
    expect(container.querySelector('.companion-header')).not.toBeNull()

    const hideBtn = container.querySelector<HTMLButtonElement>('button[aria-label="隐藏伴随窗"]')
    expect(hideBtn).not.toBeNull()
    await act(async () => hideBtn?.click())
    expect(mockHideCompanion).toHaveBeenCalledOnce()

    // Switch to English and verify zero hardcoded Chinese in companion chrome
    await act(async () => useAppStore.getState().setLocale('en_US'))
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Soha Companion')
      expect(container.textContent).toContain('Open inbox')
      expect(container.querySelector('button[aria-label="Hide companion"]')).not.toBeNull()
    })
  })
})
