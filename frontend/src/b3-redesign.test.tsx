import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InboxPage } from './inbox-page'
import { NetworkPage, ProxyPage } from './network-page'
import { SettingsPage } from './settings-page'
import { SoftwarePage } from './software-page'
import { useAppStore } from './store'
import { updateNotificationPreferences } from './notification-preferences'
import * as api from '@/api'
import * as host from '@/native/host'
import type { Bootstrap, HostState, PortalInboxItem, Session, SoftwarePackage } from '@/types'

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api')
  return {
    ...actual,
    listPortalInboxItems: vi.fn(),
    getNetworkAdmissionChoices: vi.fn(),
  }
})

vi.mock('@/native/host', async () => {
  const actual = await vi.importActual<typeof import('@/native/host')>('@/native/host')
  return {
    ...actual,
    listSoftware: vi.fn(),
    getNetworkStatus: vi.fn(),
    getNetworkLinkStatus: vi.fn(),
    getMihomoAppStatus: vi.fn(),
    getUpdateStatus: vi.fn(),
    getNotificationCapability: vi.fn(),
    runNetworkDoctor: vi.fn(),
  }
})

const testHost: HostState = {
  serverUrl: 'https://soha.example.com',
  configurationSource: 'saved',
  managedByEnvironment: false,
  app: {
    name: 'Soha App',
    version: '0.2.0',
    platform: 'darwin',
    arch: 'arm64',
    logDirectory: '/tmp/soha-logs',
    updateSupported: false,
  },
}

const testSession: Session = {
  accessToken: 'tok-b3',
  user: {
    userId: 'user-1',
    userName: 'lin',
    displayName: 'Lin Chen',
    email: 'lin@example.com',
    roles: [],
    teams: [],
    projects: [],
    tags: [],
  },
}

const softwareItems: SoftwarePackage[] = [
  {
    id: 'sw-1',
    name: 'Cursor IDE',
    version: '1.2.0',
    category: '开发工具',
    publisher: 'Anysphere',
    description: 'AI code editor',
    size: 120 * 1024 * 1024,
  },
  {
    id: 'sw-2',
    name: 'Figma Desktop',
    version: '124.0',
    category: '设计协作',
    publisher: 'Figma',
    description: 'Interface design tool',
    size: 95 * 1024 * 1024,
  },
]

const inboxItems: PortalInboxItem[] = [
  {
    id: 'inb-1',
    sourceId: 'dep-1',
    category: 'delivery',
    subKind: 'release_approval',
    title: '批准生产发布 v2.4',
    summary: '需要负责人确认生产发布窗口',
    status: 'pending',
    priority: 'high',
    canApprove: true,
    canReject: true,
    requiresReasonOnReject: true,
    targetPath: '/delivery/releases/dep-1',
    createdAt: '2026-12-11T09:00:00Z',
    requesterName: 'Alice',
  },
  {
    id: 'inb-2',
    sourceId: 'dev-9',
    category: 'network_access',
    subKind: 'device_enrollment',
    title: '终端入网申请',
    summary: 'MacBook Pro 申请加入研发无线网',
    status: 'pending',
    priority: 'normal',
    canApprove: true,
    canReject: true,
    requiresReasonOnReject: false,
    targetPath: '/network/devices/dev-9',
    createdAt: '2026-12-11T08:30:00Z',
    requesterName: 'Bob',
  },
]

let container: HTMLDivElement
let root: Root | null = null

function renderWithProviders(element: React.ReactNode, initialEntries = ['/']) {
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
          <MemoryRouter initialEntries={initialEntries}>{element}</MemoryRouter>
        </AntdApp>
      </QueryClientProvider>,
    )
  })
}

beforeEach(() => {
  localStorage.clear()
  updateNotificationPreferences({
    enabled: true,
    approvals: true,
    meshInquiries: true,
    delegations: true,
  })
  const testBootstrap: Bootstrap = {
    user: testSession.user,
    currentUser: testSession.user,
    permissionSnapshot: { permissionKeys: ['identity.portal.view'] },
    branding: {},
  }
  useAppStore.setState({
    host: testHost,
    session: testSession,
    bootstrap: testBootstrap,
    locale: 'zh_CN',
    themeMode: 'light',
    portalCardSize: 'standard',
  })
  vi.mocked(host.listSoftware).mockResolvedValue({ items: softwareItems })
  vi.mocked(api.listPortalInboxItems).mockResolvedValue({
    items: inboxItems,
    counts: {
      totalActionable: 2,
      submittedPending: 0,
      delivery: 1,
      appHosting: 0,
      networkAccess: 1,
      heya: 0,
      aiGateway: 0,
    },
    degradedSources: [],
  })
  vi.mocked(api.getNetworkAdmissionChoices).mockResolvedValue({
    items: [],
  } as never)
  vi.mocked(host.getNetworkStatus).mockResolvedValue({
    available: true,
    platform: 'darwin',
    managed: true,
    enrolled: true,
    connected: false,
    profiles: [],
  } as never)
  vi.mocked(host.getNetworkLinkStatus).mockResolvedValue({
    available: true,
    wifi: { connected: false },
    wired: { connected: false },
  } as never)
  vi.mocked(host.getMihomoAppStatus).mockResolvedValue({
    available: false,
    running: false,
  } as never)
  vi.mocked(host.getNotificationCapability).mockResolvedValue({
    supported: true,
    platform: 'darwin',
    permission: 'granted',
    clickNavigationSupported: true,
    reason: '',
  })
  vi.mocked(host.runNetworkDoctor).mockResolvedValue({
    checkedAt: '2026-12-11T09:00:00Z',
    overallStatus: 'ok',
    platform: 'darwin',
    arch: 'arm64',
    appVersion: '0.2.0',
    serverUrl: 'https://soha.example.com',
    checks: [],
  })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  container?.remove()
  vi.clearAllMocks()
})

describe('B3 redesign verification', () => {
  it('renders SoftwarePage as an App Store with category filtering, detail drawer, and global search trigger', async () => {
    renderWithProviders(<SoftwarePage />)
    await vi.waitFor(() => expect(container.textContent).toContain('Cursor IDE'))
    expect(container.textContent).toContain('Figma Desktop')
    expect(container.textContent).toContain('120 MB')
    expect(container.querySelector('.store-spotlight')).toBeTruthy()
    expect(container.querySelector('.store-grid')).toBeTruthy()
    expect(container.querySelector('.store-header-bar input')).toBeNull()

    const designBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === '设计协作',
    )
    expect(designBtn).toBeTruthy()
    await act(async () => {
      designBtn!.click()
    })
    expect(container.textContent).toContain('Figma Desktop')
    expect(container.textContent).not.toContain('Cursor IDE')

    const allBtn = container.querySelector('.software-categories button') as HTMLButtonElement
    expect(allBtn).toBeTruthy()
    await act(async () => {
      allBtn.click()
    })
    expect(container.textContent).toContain('Cursor IDE')

    // Click card opens Store Detail Drawer
    const figmaCard = container.querySelector('.store-app-card') as HTMLElement
    expect(figmaCard).toBeTruthy()
    await act(async () => {
      figmaCard.click()
    })
    await vi.waitFor(() => expect(document.body.textContent).toContain('软件详情'))
    expect(document.body.textContent).toContain('官方校验')
  })

  it('supports narrow-viewport list -> detail -> back navigation preserving Inbox filter', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 960, configurable: true })
    window.dispatchEvent(new Event('resize'))

    renderWithProviders(<InboxPage />, ['/inbox?q=%E7%94%9F%E4%BA%A7%E5%8F%91%E5%B8%83'])
    await vi.waitFor(() => expect(container.textContent).toContain('批准生产发布 v2.4'))
    expect(container.querySelector('.inbox-toolbar input:not([type="radio"])')).toBeNull()
    expect(container.textContent).toContain('筛选: 生产发布')

    let firstOption: HTMLElement | null = null
    await vi.waitFor(() => {
      firstOption = container.querySelector('[role="option"]') as HTMLElement | null
      expect(firstOption).toBeTruthy()
    })
    await act(async () => {
      firstOption!.click()
    })

    await vi.waitFor(() => expect(container.textContent).toContain('返回列表'))
    expect(container.textContent).toContain('需要负责人确认生产发布窗口')

    const backBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('返回列表'),
    )
    await act(async () => {
      backBtn!.click()
    })

    await vi.waitFor(() => expect(container.querySelector('[role="listbox"]')).toBeTruthy())
    expect(container.textContent).toContain('筛选: 生产发布')
  })

  it('renders NetworkPage cleanly without page-bar or overview strip', async () => {
    const onboardingCtx = {
      status: { state: 'active' as const },
      working: false,
      retry: vi.fn(),
      change: vi.fn(),
    }
    renderWithProviders(
      <Routes>
        <Route element={<Outlet context={onboardingCtx} />} path="/">
          <Route element={<NetworkPage />} index />
        </Route>
      </Routes>,
    )

    await act(async () => {
      await vi.waitFor(() => expect(container.querySelectorAll('.page').length).toBe(1))
    })
    expect(container.querySelector('.page-bar')).toBeNull()
    expect(container.querySelector('.network-overview-bar')).toBeNull()
  })

  it('renders SettingsPage grouped cards without page-bar, preserves notification toggles, and opens Doctor drawer', async () => {
    renderWithProviders(<SettingsPage />)
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain('桌面系统通知'))
    })

    expect(container.querySelector('.page-bar')).toBeNull()

    const syncBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('配置同步'),
    )
    expect(syncBtn).toBeUndefined()

    const switches = container.querySelectorAll<HTMLButtonElement>('[role="switch"]')
    expect(switches.length).toBeGreaterThanOrEqual(4)
    expect(switches[0].getAttribute('aria-checked')).toBe('true')
    await act(async () => {
      switches[0].click()
    })
    expect(switches[0].getAttribute('aria-checked')).toBe('false')
    expect(JSON.parse(localStorage.getItem('soha-app-notification-preferences') || '{}').enabled).toBe(
      false,
    )

    const doctorBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('网络体检'),
    )
    expect(doctorBtn).toBeTruthy()
    await act(async () => {
      doctorBtn!.click()
    })
    await act(async () => {
      await vi.waitFor(() => expect(document.querySelector('.ant-drawer')).toBeTruthy())
    })
  })

  it('validates deep-link query path preservation via router location', async () => {
    function LocationSpy() {
      const loc = useLocation()
      return <div data-testid="loc">{`${loc.pathname}${loc.search}`}</div>
    }
    renderWithProviders(<LocationSpy />, ['/inbox?item=inb-1'])
    expect(container.querySelector('[data-testid="loc"]')?.textContent).toBe('/inbox?item=inb-1')
  })

  it('renders the Software Store showcase skeleton when the device catalog is empty', async () => {
    vi.mocked(host.listSoftware).mockResolvedValueOnce({ items: [] })

    renderWithProviders(<SoftwarePage />)
    await vi.waitFor(() => expect(container.textContent).toContain('当前没有适用于此设备的软件'))

    expect(container.querySelector('.software-workbench')).toBeTruthy()
    expect(container.querySelector('.store-header-bar')).toBeTruthy()
    expect(container.querySelector('.store-header-bar input')).toBeNull()
    const categoryButtons = Array.from(container.querySelectorAll('.software-categories button'))
    expect(categoryButtons.length).toBe(1)
    expect(categoryButtons[0].textContent?.replace(/\s+/g, '')).toBe('全部')
    expect(container.querySelector('.store-empty-showcase')).toBeTruthy()
    expect(container.textContent).toContain('macOS · Apple Silicon')
    expect(container.textContent).toContain('查找工作台应用')
  })

  it('renders ProxyPage without nested .page wrappers or duplicate interception headings', async () => {
    const onboardingCtx = {
      status: { state: 'active' as const },
      working: false,
      retry: vi.fn(),
      change: vi.fn(),
    }
    renderWithProviders(
      <Routes>
        <Route element={<Outlet context={onboardingCtx} />} path="/">
          <Route element={<ProxyPage />} index />
        </Route>
      </Routes>,
    )

    await vi.waitFor(() => expect(container.querySelector('.proxy-workbench')).toBeTruthy())
    expect(container.querySelectorAll('.page').length).toBe(1)
    expect(container.querySelector('.proxy-workbench')?.classList.contains('page')).toBe(false)
    expect(container.querySelector('.proxy-disclosure > summary')?.textContent).toContain('网络接管')
    expect(container.querySelector('.proxy-interception-panel h3')).toBeNull()
  })
})
