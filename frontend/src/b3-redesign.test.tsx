import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NetworkPage, ProxyPage } from './network-page'
import { SettingsPage } from './settings-page'
import { SoftwarePage } from './software-page'
import { useAppStore } from './store'
import * as api from '@/api'
import * as host from '@/native/host'
import type { Bootstrap, HostState, Session, SoftwarePackage } from '@/types'

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api')
  return {
    ...actual,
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
    proxyStatus: vi.fn().mockRejectedValue(new Error('unavailable')),
    getLocalProxyInterception: vi.fn().mockRejectedValue(new Error('unavailable')),
    getUpdateStatus: vi.fn(),
    runNetworkDoctor: vi.fn(),
  }
})

const testHost: HostState = {
  serverUrl: 'https://soha.example.com',
  configurationSource: 'saved',
  managedByEnvironment: false,
  app: {
    name: 'Soha Connect',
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
  it('renders SoftwarePage as an App Store with local search, category filtering and a detail drawer', async () => {
    renderWithProviders(<SoftwarePage />)
    await vi.waitFor(() => expect(container.textContent).toContain('Cursor IDE'))
    expect(container.textContent).toContain('Figma Desktop')
    expect(container.textContent).toContain('120 MB')
    expect(container.querySelector('.store-spotlight')).toBeTruthy()
    expect(container.querySelector('.store-grid')).toBeTruthy()
    expect(container.querySelector('.store-header-bar input[aria-label="搜索软件"]')).toBeTruthy()

    expect(container.textContent).not.toContain('全局搜索')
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
    expect(document.body.textContent).toContain('安装包校验')
  })

  it('narrows the current software list locally and clears only the search text', async () => {
    vi.mocked(host.listSoftware).mockResolvedValueOnce({
      items: [{ ...softwareItems[0], installedVersion: '1.1', updateAvailable: true }, softwareItems[1]],
    })
    renderWithProviders(<SoftwarePage />)
    await vi.waitFor(() => expect(container.textContent).toContain('Cursor IDE'))
    const input = container.querySelector<HTMLInputElement>('input[aria-label="搜索软件"]')!
    const search = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await search('cID anySphere editor')
    expect(container.textContent).toContain('Cursor IDE')
    expect(container.textContent).not.toContain('Figma Desktop')
    expect(container.querySelector('.store-spotlight')).toBeNull()

    await search('fig')
    const updates = container.querySelectorAll<HTMLElement>('.ant-segmented-item')[2]
    await act(async () => updates.click())
    expect(container.textContent).toContain('没有匹配的软件')
    await act(async () => container.querySelector<HTMLButtonElement>('.store-empty-actions button')!.click())
    expect(input.value).toBe('')
    expect(container.textContent).toContain('Cursor IDE')
    expect(container.textContent).not.toContain('Figma Desktop')
    expect(host.listSoftware).toHaveBeenCalledOnce()
  })

  it('keeps manual installation available when local versions cannot be compared', async () => {
    vi.mocked(host.listSoftware).mockResolvedValueOnce({
      items: [{ ...softwareItems[0], installedVersion: '1.0-1', version: '1.0-2' }],
    })
    renderWithProviders(<SoftwarePage />)
    const action = () => container.querySelector<HTMLButtonElement>('[aria-label="安装 Cursor IDE"]')
    await vi.waitFor(() => expect(action()?.disabled).toBe(false))
    expect(container.textContent).toContain('可更新 0')
    await act(async () => action()?.click())
    await vi.waitFor(() => expect(document.querySelector('.ant-modal')?.textContent).toContain('1.0-1'))
    expect(document.querySelector('.ant-modal')?.textContent).toContain('1.0-2')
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

  it('renders SettingsPage grouped cards without page-bar, omits approval notifications, and opens Doctor drawer', async () => {
    renderWithProviders(<SettingsPage />)
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain('网络体检'))
    })

    expect(container.querySelector('.page-bar')).toBeNull()

    const syncBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('配置同步'),
    )
    expect(syncBtn).toBeUndefined()

    expect(container.textContent).not.toMatch(/桌面系统通知|新审批到达/)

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
    renderWithProviders(<LocationSpy />, ['/space?floorId=f1&seatId=s1'])
    expect(container.querySelector('[data-testid="loc"]')?.textContent).toBe('/space?floorId=f1&seatId=s1')
  })

  it('renders the Software Store showcase skeleton when the device catalog is empty', async () => {
    vi.mocked(host.listSoftware).mockResolvedValueOnce({ items: [] })

    renderWithProviders(<SoftwarePage />)
    await vi.waitFor(() => expect(container.textContent).toContain('当前没有适用于此设备的软件'))

    expect(container.querySelector('.software-workbench')).toBeTruthy()
    expect(container.querySelector('.store-header-bar')).toBeTruthy()
    expect(container.querySelector('.store-header-bar input[aria-label="搜索软件"]')).toBeTruthy()
    const categoryButtons = Array.from(container.querySelectorAll('.software-categories button'))
    expect(categoryButtons.length).toBe(1)
    expect(categoryButtons[0].textContent?.replace(/\s+/g, '')).toBe('全部')
    expect(container.querySelector('.store-empty-showcase')).toBeTruthy()
    expect(container.textContent).toContain('macOS · Apple Silicon')
    expect(container.textContent).not.toContain('查找工作台应用')
    expect(container.querySelectorAll('.store-empty-actions button')).toHaveLength(1)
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
    const takeover = Array.from(container.querySelectorAll<HTMLElement>('.proxy-workbench [role="tab"]'))
      .find((tab) => tab.textContent?.includes('网络接管'))
    expect(takeover).toBeTruthy()
    await act(async () => takeover!.click())
    expect(container.querySelector('.proxy-interception-panel')).toBeTruthy()
    expect(container.querySelector('.proxy-interception-panel h3')).toBeNull()
  })
})
