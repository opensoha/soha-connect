import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/api'
import { DesktopApp } from '@/app'
import { assistantApi } from '@/assistant-api'
import * as host from '@/native/host'
import { mfaApi } from '@/portal/mfa-api'
import { onboardingApi } from '@/portal/onboarding-api'
import { useAppStore } from '@/store'
import type { Bootstrap, HostState, Session } from '@/types'

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api')
  return {
    ...actual,
    getBootstrap: vi.fn(),
    restoreSession: vi.fn(),
    getAnnouncementInbox: vi.fn(),
    getPortalBootstrap: vi.fn(),
    getPortalColleagueApps: vi.fn(),
    listPortalInboxItems: vi.fn(),
    registerEndpointDevice: vi.fn(),
    getNetworkAdmissionChoices: vi.fn(),
    getProfile: vi.fn(),
    logoutServer: vi.fn().mockResolvedValue(undefined),
    getLoginOptions: vi.fn().mockResolvedValue({ passwordEnabled: true }),
    getAuthProviders: vi.fn().mockResolvedValue({ items: [] }),
  }
})

vi.mock('@/native/host', async () => {
  const actual = await vi.importActual<typeof import('@/native/host')>('@/native/host')
  return {
    ...actual,
    getHostState: vi.fn(),
    checkServer: vi.fn(),
    getUpdateStatus: vi.fn(),
    updateHostTrayState: vi.fn().mockResolvedValue({ status: 'updated' }),
    getWindowState: vi.fn().mockResolvedValue({ maximized: false, customControls: true, platform: 'windows' }),
    minimizeMainWindow: vi.fn().mockResolvedValue({ status: 'minimized' }),
    toggleMaximizeMainWindow: vi.fn().mockResolvedValue({ status: 'ok', maximized: true }),
    closeMainWindow: vi.fn().mockResolvedValue({ status: 'closed' }),
    endpointOnboarding: vi.fn().mockResolvedValue({ state: 'enrolled' }),
    getNetworkStatus: vi.fn().mockResolvedValue({ available: true, platform: 'darwin', managed: true, enrolled: true, connected: false, profiles: [] }),
    getNetworkLinkStatus: vi.fn().mockResolvedValue({ available: true, wifi: { connected: false }, wired: { connected: false } }),
    getMihomoAppStatus: vi.fn().mockResolvedValue({ available: false, running: false }),
    getEndpointChannelsStatus: vi.fn().mockResolvedValue({ available: true, channels: [] }),
  }
})

function makeHost(platform: 'darwin' | 'windows' | 'linux'): HostState {
  return {
    serverUrl: 'https://soha.example.com',
    configurationSource: 'saved',
    managedByEnvironment: false,
    app: {
      name: 'Soha App',
      version: '0.2.0',
      platform,
      arch: 'arm64',
      deviceId: 'dev-123',
      hostname: 'workstation-01',
      logDirectory: '/tmp/soha-logs',
      updateSupported: false,
    },
  }
}

const testSession: Session = {
  accessToken: 'tok-rail',
  user: {
    userId: 'u-1',
    userName: 'lin',
    displayName: 'Lin Chen',
    email: 'lin@example.com',
    roles: [],
    teams: [],
    projects: [],
    tags: [],
  },
}

const testBootstrap: Bootstrap = {
  user: testSession.user,
  currentUser: testSession.user,
  permissionSnapshot: {
    permissionKeys: ['identity.portal.view', 'observe.ai.chat'],
  },
  branding: {},
}

let container: HTMLDivElement
let root: Root | null = null

function renderDesktop(initialEntries = ['/home']) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <AntdApp>
          <DesktopApp initialEntries={initialEntries} />
        </AntdApp>
      </QueryClientProvider>,
    )
  })
}

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  }
  useAppStore.setState({
    host: makeHost('darwin'),
    connection: { status: 'online', serverUrl: 'https://soha.example.com' },
    session: testSession,
    bootstrap: testBootstrap,
    locale: 'zh_CN',
    themeMode: 'light',
    portalCardSize: 'standard',
  })
  vi.mocked(api.getAnnouncementInbox).mockResolvedValue({ items: [], unreadCount: 0 })
  vi.mocked(api.getPortalBootstrap).mockResolvedValue({
    principal: { ...testSession.user, permissionKeys: ['identity.portal.view'] },
    categories: ['DevOps'],
    applications: [
      {
        id: 'app-console',
        name: 'Soha Console',
        slug: 'soha-console',
        description: 'Internal platform',
        category: 'DevOps',
        providerType: 'oidc',
        status: 'active',
        favorite: true,
      } as never,
    ],
    favorites: [
      {
        id: 'app-console',
        name: 'Soha Console',
        slug: 'soha-console',
        description: 'Internal platform',
        category: 'DevOps',
        providerType: 'oidc',
        status: 'active',
        favorite: true,
      } as never,
    ],
    recent: [],
    security: {
      principal: { ...testSession.user, permissionKeys: ['identity.portal.view'] },
      mfaEnabled: false,
      linkedSources: [],
      activeSession: 1,
    },
  })
  vi.mocked(api.getPortalColleagueApps).mockResolvedValue({
    items: [
      {
        id: 'hosted-1',
        name: '灰度排班工具',
        description: '团队值班发布排期表',
        kind: 'static',
        dnsLabel: 'gray-1',
        host: 'gray-1.apps.soha.local',
        url: 'https://gray-1.apps.soha.local/',
        author: { userId: 'u-2', displayName: 'Alice Lin', teamNames: ['平台研发'] },
        updatedAt: '2026-12-10T08:00:00Z',
      },
    ],
    authors: [{ userId: 'u-2', displayName: 'Alice Lin', teamNames: ['平台研发'], visibleAppCount: 1 }],
    myAppsCount: 0,
    total: 1,
  })
  vi.mocked(api.listPortalInboxItems).mockResolvedValue({
    items: [],
    counts: {
      totalActionable: 0,
      submittedPending: 0,
      delivery: 0,
      appHosting: 0,
      networkAccess: 0,
      heya: 0,
      aiGateway: 0,
    },
    degradedSources: [],
  })
  vi.mocked(api.registerEndpointDevice).mockResolvedValue(undefined as never)
  vi.mocked(api.getNetworkAdmissionChoices).mockResolvedValue({ items: [] } as never)
  vi.mocked(api.getProfile).mockResolvedValue({
    id: 'u-1',
    username: 'lin',
    displayName: 'Lin Chen',
    email: 'lin@example.com',
    phone: '',
    avatarUrl: '',
    avatarFit: 'cover',
    status: 'active',
    roles: ['member'],
    teams: ['platform'],
    projects: [],
    identities: [],
  } as never)
  vi.spyOn(onboardingApi, 'getChecklist').mockRejectedValue(new api.ApiError(404, 'not_found', 'Not found'))
  vi.spyOn(mfaApi, 'listCredentials').mockResolvedValue([])
  vi.spyOn(assistantApi, 'access').mockResolvedValue({
    userId: 'u-1',
    status: 'not_requested',
    version: 1,
  })
  vi.spyOn(assistantApi, 'chatMain').mockResolvedValue({
    id: 'sess-main',
    title: 'Main',
  } as never)
  vi.spyOn(assistantApi, 'chatSessions').mockResolvedValue([] as never)
  vi.spyOn(assistantApi, 'catalog').mockResolvedValue({
    models: [],
    providers: [],
  } as never)
  vi.spyOn(assistantApi, 'runtimeProfiles').mockResolvedValue([] as never)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  container?.remove()
  vi.restoreAllMocks()
})

describe('FeiLian/iOA Rail Shell, Split Security, OS Window Controls & Heya Gating', () => {
  it('renders 38px pure window chrome, left-rail search trigger, grouped navigation, and Home Option A workbench', async () => {
    renderDesktop(['/home'])
    await vi.waitFor(() => expect(container.querySelector('.rail-sidebar')).toBeTruthy())

    const navLabels = Array.from(container.querySelectorAll('.rail-nav-label')).map((el) =>
      el.textContent?.trim(),
    )
    // Exact grouped order without standalone Portal item and zero "A与B" labels
    expect(navLabels).toEqual([
      '首页',
      '对话',
      '收件箱',
      '办公区',
      '网络',
      'VPN',
      '代理',
      '安全',
      '软件',
      '设置',
    ])
    expect(navLabels).not.toContain('门户')
    expect(navLabels.every((label) => !label?.includes('与'))).toBe(true)

    // Left rail houses Search Cmd+K trigger & group dividers, NO redundant Soha logo
    const railSearch = container.querySelector<HTMLButtonElement>('.rail-search-btn')
    expect(railSearch).toBeTruthy()
    expect(container.querySelectorAll('.rail-divider').length).toBeGreaterThanOrEqual(2)
    expect(container.querySelector('.rail-brand')).toBeNull()

    // Footer contains ONLY connection pill and profile avatar
    const footer = container.querySelector('.rail-footer')
    expect(footer?.querySelector('.rail-status-btn .rail-status-label')).toBeTruthy()
    expect(footer?.querySelector('a[href="/profile"]')).toBeTruthy()
    expect(footer?.querySelector('a[href="/settings"]')).toBeNull()
    expect(footer?.querySelector('button[aria-label="退出登录"]')).toBeNull()

    // Top 38px chrome bar spans full width ABOVE .shell-body and contains ZERO title/extra/search
    const chromeBar = container.querySelector('.window-chrome-bar')
    const shellBody = container.querySelector('.shell-body')
    expect(chromeBar).toBeTruthy()
    expect(shellBody).toBeTruthy()
    expect(shellBody?.contains(chromeBar)).toBe(false)
    expect(chromeBar?.textContent).toBe('')
    expect(container.querySelector('.workspace-header')).toBeNull()

    // Click left-rail search button -> opens Command Palette
    await act(async () => railSearch!.click())
    expect(container.querySelector('[role="dialog"]')).toBeTruthy()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })

    // Option A Home workbench merges Portal applications + pinned favorites + colleague works
    await vi.waitFor(() => expect(container.textContent).toContain('常用收藏'))
    expect(container.textContent).toContain('Soha Console')
    expect(container.textContent).not.toContain('新建对话')
    expect(container.querySelector('.home-quick-pills')).toBeNull()

    // Heya is NOT approved -> hidden in nav, Home quick pills, and colleague cards
    expect(navLabels).not.toContain('Heya')
    expect(container.textContent).not.toContain('打开 Heya 助手')
    const colleagueTab = [...container.querySelectorAll<HTMLElement>('.ant-segmented-item')].find(
      (item) => item.textContent?.includes('同事作品'),
    )
    expect(colleagueTab).toBeTruthy()
    await act(async () => colleagueTab!.click())
    await vi.waitFor(() => expect(container.textContent).toContain('灰度排班工具'))
    expect(container.textContent).not.toContain('问 TA 的助手')

    // On macOS, no custom right-hand window control buttons are rendered
    expect(container.querySelector('.window-controls')).toBeNull()
  })

  it('redirects /portal?tab=colleague_works into /home Option A workbench', async () => {
    renderDesktop(['/portal?tab=colleague_works'])
    await vi.waitFor(() => expect(container.textContent).toContain('灰度排班工具'))
    expect(container.querySelector('.rail-nav-item.active .rail-nav-label')?.textContent).toBe('首页')
  })

  it('shows Win/Linux window controls on StartupPage even before host state loads via getWindowState fallback', async () => {
    useAppStore.setState({ host: null, session: null, bootstrap: null })
    vi.mocked(host.getHostState).mockImplementation(() => new Promise(() => {}))
    vi.mocked(host.getWindowState).mockResolvedValue({
      maximized: false,
      customControls: true,
      platform: 'linux',
    })

    renderDesktop(['/'])
    await vi.waitFor(() =>
      expect(container.querySelector('.window-controls-linux')).toBeTruthy(),
    )

    const dragStrip = container.querySelector<HTMLElement>('.auth-drag-strip')
    expect(dragStrip).toBeTruthy()
    await act(async () => {
      dragStrip!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(host.toggleMaximizeMainWindow).toHaveBeenCalledOnce()
  })

  it('places Sign Out inside ProfilePage and exposes clean Network/VPN/Proxy/Settings/Software routes without redundant top headers', async () => {
    renderDesktop(['/profile'])
    await vi.waitFor(() =>
      expect(container.querySelector('.page > h1.visually-hidden')?.textContent).toBe('个人资料'),
    )
    expect(container.querySelector('.page-bar')).toBeNull()
    await vi.waitFor(() =>
      expect(container.querySelector<HTMLButtonElement>('.profile-logout-btn')).toBeTruthy(),
    )
    expect(container.querySelector('.profile-summary')).toBeTruthy()
    const logoutBtn = container.querySelector<HTMLButtonElement>('.profile-logout-btn')
    expect(logoutBtn?.textContent).toContain('退出登录')

    // Network, VPN, Proxy, Settings, Software omit top .page-bar and .network-overview-bar
    for (const [href, hiddenHeading] of [
      ['/network', '网络'],
      ['/vpn', 'VPN'],
      ['/proxy', '代理'],
      ['/settings', '设置'],
      ['/software', '软件库'],
    ] as const) {
      const link = container.querySelector<HTMLAnchorElement>(`.rail-nav a[href="${href}"]`)
      expect(link).toBeTruthy()
      await act(async () => link!.click())
      await vi.waitFor(() =>
        expect(container.querySelector('.page > h1.visually-hidden')?.textContent).toBe(hiddenHeading),
      )
      expect(container.querySelector('.page-bar')).toBeNull()
      expect(container.querySelector('.network-overview-bar')).toBeNull()
    }
  })

  it('shows Heya in rail, Home quick pills, and colleague works when personal agent access is approved', async () => {
    vi.spyOn(assistantApi, 'access').mockResolvedValue({
      userId: 'u-1',
      status: 'approved',
      version: 2,
    })

    renderDesktop(['/home'])
    await vi.waitFor(() => {
      const labels = Array.from(container.querySelectorAll('.rail-nav-label')).map((el) =>
        el.textContent?.trim(),
      )
      expect(labels).toContain('Heya')
      expect(labels).toContain('对话')
    })
    expect(container.querySelector('.home-quick-pills')?.textContent).toContain('Heya')
    expect(container.querySelector('.home-quick-pills')?.textContent).not.toContain('新建对话')

    const colleagueTab = [...container.querySelectorAll<HTMLElement>('.ant-segmented-item')].find(
      (item) => item.textContent?.includes('同事作品'),
    )
    await act(async () => colleagueTab!.click())
    await vi.waitFor(() => expect(container.textContent).toContain('问 TA 的助手'))

    const askBtn = [...container.querySelectorAll('button')].find((btn) =>
      btn.textContent?.includes('问 TA 的助手'),
    )
    expect(askBtn).toBeTruthy()
    await act(async () => askBtn!.click())
    await vi.waitFor(() =>
      expect(container.querySelector('.page > h1.visually-hidden')?.textContent).toBe('Heya'),
    )
  })

  it('redirects /assistant to /chat when Heya is not approved', async () => {
    renderDesktop(['/assistant'])
    await vi.waitFor(() =>
      expect(container.querySelector('.page > h1.visually-hidden')?.textContent).toBe('对话'),
    )
  })

  it('renders native-aligned custom window controls inside slim chrome bar on Windows/Linux and dispatches host actions', async () => {
    useAppStore.setState({ host: makeHost('windows') })
    renderDesktop(['/home'])
    await vi.waitFor(() => expect(container.querySelector('.window-controls-windows')).toBeTruthy())
    expect(container.querySelector('.window-chrome-bar .window-controls-windows')).toBeTruthy()

    const minBtn = container.querySelector<HTMLButtonElement>('button[aria-label="最小化"]')
    const maxBtn = container.querySelector<HTMLButtonElement>('button[aria-label="最大化"]')
    const closeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="关闭窗口"]')
    expect(minBtn).toBeTruthy()
    expect(maxBtn).toBeTruthy()
    expect(closeBtn).toBeTruthy()

    await act(async () => minBtn!.click())
    await act(async () => maxBtn!.click())
    await act(async () => closeBtn!.click())

    expect(host.minimizeMainWindow).toHaveBeenCalledOnce()
    expect(host.toggleMaximizeMainWindow).toHaveBeenCalledOnce()
    expect(host.closeMainWindow).toHaveBeenCalledOnce()
  })

  it('navigates cleanly to dedicated SecurityPage without redundant top header/description', async () => {
    renderDesktop(['/security'])
    await vi.waitFor(() =>
      expect(container.querySelector('.page > h1.visually-hidden')?.textContent).toBe('安全中心'),
    )
    expect(container.querySelector('.page-bar')).toBeNull()
    expect(container.textContent).toContain('终端合规与设备信息')
    expect(container.textContent).toContain('终端通道管控')
    expect(container.textContent).toContain('账号安全')
  })
})
