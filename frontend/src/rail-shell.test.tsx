import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/api'
import { DesktopApp } from '@/app'
import * as host from '@/native/host'
import { mfaApi } from '@/portal/mfa-api'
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
    setPortalFavorite: vi.fn(),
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
    getHostGlobalShortcut: vi.fn().mockResolvedValue({ accelerator: 'CmdOrCtrl+Alt+S', registered: true, supported: true }),
    setHostGlobalShortcut: vi.fn().mockResolvedValue({ accelerator: 'CmdOrCtrl+Alt+S', registered: true, supported: true }),
    getWindowState: vi.fn().mockResolvedValue({ maximized: false, customControls: true, platform: 'windows' }),
    minimizeMainWindow: vi.fn().mockResolvedValue({ status: 'minimized' }),
    toggleMaximizeMainWindow: vi.fn().mockResolvedValue({ status: 'ok', maximized: true }),
    closeMainWindow: vi.fn().mockResolvedValue({ status: 'closed' }),
    endpointOnboarding: vi.fn().mockResolvedValue({ state: 'enrolled' }),
    getNetworkStatus: vi.fn().mockResolvedValue({ available: true, platform: 'darwin', managed: true, enrolled: true, connected: false, profiles: [] }),
    getNetworkLinkStatus: vi.fn().mockResolvedValue({ available: true, wifi: { connected: false }, wired: { connected: false } }),
    getMihomoAppStatus: vi.fn().mockResolvedValue({ available: false, running: false }),
  }
})

function makeHost(platform: 'darwin' | 'windows' | 'linux'): HostState {
  return {
    serverUrl: 'https://soha.example.com',
    configurationSource: 'saved',
    managedByEnvironment: false,
    app: {
      name: 'Soha Connect',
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
  vi.spyOn(mfaApi, 'listCredentials').mockResolvedValue([])
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  container?.remove()
  vi.restoreAllMocks()
})

describe('FeiLian/iOA Rail Shell, Split Security, OS Window Controls', () => {
  it('renders 38px pure window chrome, left-rail search trigger, grouped navigation, and Home Option A workbench', async () => {
    renderDesktop(['/home'])
    await vi.waitFor(() => expect(container.querySelector('.rail-sidebar')).toBeTruthy())

    const navLabels = Array.from(container.querySelectorAll('.rail-nav-label')).map((el) =>
      el.textContent?.trim(),
    )
    // Exact grouped order without standalone Portal item and zero "A与B" labels
    expect(navLabels).toEqual([
      '首页',
      '网络',
      'VPN',
      '代理',
      '安全',
      '软件',
      '设置',
    ])
    expect(navLabels).not.toContain('门户')
    expect(navLabels.every((label) => !label?.includes('与'))).toBe(true)

    const middle = container.querySelector('.rail-middle')
    expect(middle?.querySelector('.rail-search-btn')).toBeNull()
    expect(middle?.querySelector('a')?.getAttribute('href')).toBe('/home')

    const railSearch = container.querySelector<HTMLButtonElement>('.rail-search-btn')
    expect(railSearch).toBeTruthy()
    expect(container.querySelectorAll('.rail-divider').length).toBe(0)
    expect(container.querySelector('.rail-brand img')?.getAttribute('src')).toBe('/logo.svg')

    // Footer contains search trigger, announcement bell, connection pill, and profile avatar in order
    const footer = container.querySelector('.rail-footer')
    expect(footer?.querySelector('.rail-search-btn')).toBeTruthy()
    expect(footer?.querySelector('.rail-bell-btn')).toBeTruthy()
    expect(footer?.querySelector('.rail-status-btn .rail-status-label')).toBeTruthy()
    expect(footer?.querySelector('a[href="/profile"]')).toBeTruthy()
    expect(footer?.querySelector('a[href="/settings"]')).toBeNull()
    expect(footer?.querySelector('button[aria-label="退出登录"]')).toBeNull()
    const footerControls = Array.from(
      footer?.querySelectorAll('.rail-search-btn, .rail-bell-btn, .rail-status-btn, a[href="/profile"]') ?? [],
    ).map((el) =>
      el.classList.contains('rail-search-btn')
        ? 'search'
        : el.classList.contains('rail-bell-btn')
          ? 'bell'
          : el.classList.contains('rail-status-btn')
            ? 'status'
            : 'profile',
    )
    expect(footerControls).toEqual(['search', 'bell', 'status', 'profile'])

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

    await vi.waitFor(() => expect(container.querySelector('.connect-overview')).toBeTruthy())
    expect(container.querySelector('.connect-overview-hero')).toBeNull()
    expect(container.textContent).not.toContain('连接总览')
    expect(container.querySelectorAll('.connect-overview-card')).toHaveLength(4)
    expect(container.textContent).toContain('打开 Soha 门户')
    await vi.waitFor(() => expect(container.textContent).toContain('常用收藏'))
    expect(container.textContent).toContain('Soha Console')
    expect(container.textContent).not.toContain('新建对话')
    expect(container.querySelector('.home-quick-pills')).toBeNull()
    expect(container.querySelector('.home-announcements-bar')).toBeNull()
    expect(container.querySelector('.portal-workbench')).toBeNull()
    expect(container.textContent).not.toContain('新员工引导')

    expect(navLabels).not.toContain('Heya')
    expect(container.textContent).not.toMatch(/同事作品|我的作品|我的应用|问 TA 的助手/)

    // On macOS, no custom right-hand window control buttons are rendered
    expect(container.querySelector('.window-controls')).toBeNull()
  })

  it('shows compact available apps below pinned favorites with category filtering and favorite toggle', async () => {
    const consoleApp = {
      id: 'app-console',
      name: 'Soha Console',
      slug: 'soha-console',
      description: 'Internal platform',
      category: 'DevOps',
      providerType: 'oidc',
      status: 'active',
      favorite: true,
    }
    const grafanaApp = {
      id: 'app-grafana',
      name: 'Grafana',
      slug: 'grafana',
      description: 'Metrics dashboard',
      category: 'Observability',
      providerType: 'oidc',
      status: 'active',
      favorite: false,
    }
    vi.mocked(api.getPortalBootstrap).mockResolvedValue({
      principal: { ...testSession.user, permissionKeys: ['identity.portal.view'] },
      categories: ['DevOps', 'Observability'],
      applications: [consoleApp, grafanaApp] as never,
      favorites: [consoleApp] as never,
      recent: [],
      security: {
        principal: { ...testSession.user, permissionKeys: ['identity.portal.view'] },
        mfaEnabled: false,
        linkedSources: [],
        activeSession: 1,
      },
    })
    vi.mocked(api.setPortalFavorite).mockResolvedValue(undefined as never)

    renderDesktop(['/home'])

    await vi.waitFor(() => {
      expect(container.querySelector('section[aria-label="常用收藏"]')).toBeTruthy()
      expect(container.querySelector('section[aria-label="可用应用"]')).toBeTruthy()
    })

    const favoritesSection = container.querySelector('section[aria-label="常用收藏"]')!
    const appsSection = container.querySelector('section[aria-label="可用应用"]')!
    expect(favoritesSection.querySelectorAll('.connect-shortcut-item')).toHaveLength(1)
    expect(appsSection.querySelectorAll('.connect-shortcut-item')).toHaveLength(2)

    // Filter available apps by Observability category
    const obsPill = Array.from(
      appsSection.querySelectorAll<HTMLButtonElement>('.connect-category-pill'),
    ).find((btn) => btn.textContent === 'Observability')
    expect(obsPill).toBeTruthy()
    await act(async () => obsPill!.click())

    expect(appsSection.querySelectorAll('.connect-shortcut-item')).toHaveLength(1)
    expect(appsSection.textContent).toContain('Grafana')
    expect(appsSection.textContent).not.toContain('Soha Console')

    // Toggle favorite on Grafana
    const favBtn = appsSection.querySelector<HTMLButtonElement>(
      'button[aria-label="收藏 Grafana"]',
    )
    expect(favBtn).toBeTruthy()
    await act(async () => favBtn!.click())
    await vi.waitFor(() =>
      expect(api.setPortalFavorite).toHaveBeenCalledWith('app-grafana', true),
    )
  })

  it.each(['/assistant', '/chat', '/companion', '/inbox'])('returns to the catalog from removed route %s', async (path) => {
    vi.mocked(host.getHostState).mockResolvedValue(makeHost('darwin'))
    vi.mocked(host.checkServer).mockResolvedValue({ status: 'online', serverUrl: 'https://soha.example.com' })
    vi.mocked(api.restoreSession).mockResolvedValue(testSession)
    vi.mocked(api.getBootstrap).mockResolvedValue(testBootstrap)
    renderDesktop([path])
    await vi.waitFor(() => expect(container.textContent).toContain('Soha Console'))
    expect(container.querySelector('.rail-nav-item.active .rail-nav-label')?.textContent).toBe('首页')
    expect(container.textContent).not.toMatch(/Heya|对话|伴随窗|收件箱/)
  })

  it.each(['colleague_works', 'my_apps'])('opens the app catalog for retired portal tab %s', async (tab) => {
    renderDesktop([`/portal?tab=${tab}`])
    await vi.waitFor(() => expect(container.textContent).toContain('Soha Console'))
    expect(container.querySelector('.rail-nav-item.active .rail-nav-label')?.textContent).toBe('首页')
    expect(container.textContent).not.toMatch(/同事作品|我的作品|我的应用/)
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
    expect(container.querySelector('#security')?.textContent).toContain('账号安全')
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

  it.each(['windows', 'linux'] as const)('dispatches host actions from the %s title bar', async (platform) => {
    useAppStore.setState({ host: makeHost(platform) })
    renderDesktop(['/home'])
    await vi.waitFor(() =>
      expect(container.querySelector(`.window-chrome-bar .window-controls-${platform}`)).toBeTruthy(),
    )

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

  it('opens and scrolls to account security at its Profile link', async () => {
    renderDesktop(['/profile#security'])
    await vi.waitFor(() => expect(container.querySelector('.profile-summary')).toBeTruthy())
    expect(container.querySelector('#security')?.textContent).toContain('账号安全')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
  })

  it('navigates cleanly to dedicated SecurityPage without redundant top header/description', async () => {
    useAppStore.setState({ host: makeHost('windows') })
    renderDesktop(['/security'])
    await vi.waitFor(() =>
      expect(container.querySelector('.page > h1.visually-hidden')?.textContent).toBe('安全中心'),
    )
    expect(container.querySelector('.page-bar')).toBeNull()
    expect(container.querySelector('section[aria-label="设备信息"]')?.textContent).toContain('workstation-01')
    expect(container.textContent).not.toContain('终端通道管控')
    expect(container.textContent).not.toContain('账号安全')
    expect(container.querySelector('#security')).toBeNull()
  })

  it('previews scan scopes and checkup items without reporting successful checks', async () => {
    renderDesktop(['/security'])
    const scan = container.querySelector('section[aria-label="病毒扫描"]')
    const checkup = container.querySelector('section[aria-label="安全体检"]')
    expect(scan?.textContent).toContain('检测引擎待接入')
    expect(checkup?.querySelectorAll('li')).toHaveLength(4)

    const [quickScan, fullScan] = Array.from(scan?.querySelectorAll('button') ?? [])
    await act(async () => quickScan.click())
    expect(scan?.querySelector('[role="status"]')?.textContent).toContain('下载目录')
    await act(async () => fullScan.click())
    expect(scan?.querySelector('[role="status"]')?.textContent).toContain('当前未执行扫描')
    expect(fullScan.getAttribute('aria-pressed')).toBe('true')

    const previewCheckup = checkup?.querySelector('button')
    await act(async () => previewCheckup?.click())
    expect(checkup?.querySelector('[role="status"]')?.textContent).toContain('未读取系统设置')
    expect(checkup?.querySelectorAll('.security-checkup-state')).toHaveLength(4)
  })
})
