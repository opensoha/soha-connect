import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/api'
import { assistantApi } from '@/assistant-api'
import { InboxPage } from '@/inbox-page'
import { MeshCompanion } from '@/mesh-companion'
import * as host from '@/native/host'
import { PortalPage } from '@/portal-pages'
import { useAppStore } from '@/store'
import type { Bootstrap, HostState, PortalHostedAppCatalog, PortalInboxItem, Session } from '@/types'
import { spaceApi, type SpaceMapFloor, type SpaceMapFloorListEnvelope, type SpaceMapSeatShowcaseEnvelope } from './space-api'
import { SpacePage } from './space-page'
import { clearSpaceReturnContext } from './space-return-context'

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api')
  return {
    ...actual,
    getBootstrap: vi.fn(),
    restoreSession: vi.fn(),
    getPortalBootstrap: vi.fn(),
    getPortalColleagueApps: vi.fn(),
    listPortalInboxItems: vi.fn(),
  }
})

vi.mock('@/native/host', async () => {
  const actual = await vi.importActual<typeof import('@/native/host')>('@/native/host')
  return {
    ...actual,
    getHostState: vi.fn(),
    openBrowserURL: vi.fn().mockResolvedValue(undefined),
    focusMainWindow: vi.fn().mockResolvedValue({ status: 'focused' }),
    hideCompanionWindow: vi.fn().mockResolvedValue({ status: 'hidden' }),
    openMeshInboxWindow: vi.fn().mockResolvedValue({ status: 'opened' }),
  }
})

vi.mock('@/assistant-mesh-api', async () => {
  const actual = await vi.importActual<typeof import('@/assistant-mesh-api')>('@/assistant-mesh-api')
  return {
    ...actual,
    meshApi: {
      ...actual.meshApi,
      inquiries: vi.fn().mockResolvedValue([]),
    },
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
  accessToken: 'tok-space',
  user: {
    userId: 'user-me',
    userName: 'me',
    displayName: 'Me User',
    email: 'me@example.com',
    roles: [],
    teams: ['platform'],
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

const mockFloors: SpaceMapFloorListEnvelope = {
  floors: [
    { id: 'hq-1f', name: '1F 大堂与运营', kind: 'office', version: 2 },
    { id: 'hq-2f', name: '2F 研发中心', kind: 'office', version: 3 },
    { id: 'custom-bj-5f', name: '北京 5F 自定义区', kind: 'office', version: 1 },
  ],
  canManage: false,
  canViewMachineRoom: false,
}

const floor1: SpaceMapFloor = {
  id: 'hq-1f',
  name: '1F 大堂与运营',
  kind: 'office',
  version: 2,
  width: 36,
  depth: 24,
  placements: [
    { id: 'seat-101', label: 'OPS-01', kind: 'seat', x: 10, y: 10, userId: 'u-bob' },
  ],
  people: [{ userId: 'u-bob', displayName: 'Bob Ops', activity: 'inactive' }],
}

const floor2: SpaceMapFloor = {
  id: 'hq-2f',
  name: '2F 研发中心',
  kind: 'office',
  version: 3,
  width: 36,
  depth: 24,
  placements: [
    { id: 'seat-201', label: 'DEV-08', kind: 'seat', x: 24, y: 11, userId: 'u-alice' },
    { id: 'seat-202', label: 'DEV-09', kind: 'seat', x: 26, y: 11 },
  ],
  people: [{ userId: 'u-alice', displayName: 'Alice Lin', activity: 'active' }],
}

const customFloor: SpaceMapFloor = {
  id: 'custom-bj-5f',
  name: '北京 5F 自定义区',
  kind: 'office',
  version: 1,
  width: 22,
  depth: 14,
  placements: [
    { id: 'seat-bj-1', label: 'BJ-01', kind: 'seat', x: 5, y: 6, userId: 'u-chen' },
  ],
  people: [{ userId: 'u-chen', displayName: 'Chen Wei', activity: 'active' }],
}

const aliceShowcase: SpaceMapSeatShowcaseEnvelope = {
  skills: [{ id: 'sk-1', title: 'K8s 故障排查', summary: '快速定位 Pod 崩溃原因' }],
  experienceCards: [{ id: 'exp-1', title: '网关灰度回滚经验', summary: '先切流量再恢复配置' }],
  demos: [{ id: 'demo-1', title: '灰度发布面板', accessUrl: 'https://soha.example.com/apps/canary' }],
  unavailableSources: [],
}

const colleagueCatalog: PortalHostedAppCatalog = {
  items: [
    {
      id: 'app-1',
      name: '灰度发布工具',
      dnsLabel: 'canary',
      host: 'canary.soha.example.com',
      description: '研发团队灰度监控面板',
      kind: 'dynamic',
      url: 'https://soha.example.com/apps/canary',
      updatedAt: '2026-12-11T09:00:00Z',
      author: {
        userId: 'u-alice',
        displayName: 'Alice Lin',
        teamNames: ['平台研发'],
      },
    },
    {
      id: 'app-2',
      name: '无作者标识工具',
      dnsLabel: 'anon',
      host: 'anon.soha.example.com',
      description: '用于验证缺少 userId 时不显示定位按钮',
      kind: 'static',
      url: 'https://soha.example.com/apps/anon',
      updatedAt: '2026-12-11T08:00:00Z',
      author: {
        userId: '',
        displayName: '系统内置',
        teamNames: [],
      },
    },
  ],
  authors: [
    {
      userId: 'u-alice',
      displayName: 'Alice Lin',
      teamNames: ['平台研发'],
      visibleAppCount: 1,
    },
  ],
  total: 2,
  myAppsCount: 0,
}

let container: HTMLDivElement
let root: Root | null = null

function LocationEcho() {
  const loc = useLocation()
  return <div data-testid="location-echo">{`${loc.pathname}${loc.search}`}</div>
}

function renderTree(element: React.ReactNode, initialEntries: string[]) {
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
  sessionStorage.clear()
  clearSpaceReturnContext()
  useAppStore.setState({
    host: testHost,
    session: testSession,
    bootstrap: testBootstrap,
    locale: 'zh_CN',
    themeMode: 'light',
    portalCardSize: 'standard',
  })

  vi.spyOn(spaceApi, 'listFloors').mockResolvedValue(mockFloors)
  vi.spyOn(spaceApi, 'getFloor').mockImplementation(async (floorId: string) => {
    if (floorId === 'hq-2f') return { item: floor2 }
    if (floorId === 'custom-bj-5f') return { item: customFloor }
    return { item: floor1 }
  })
  vi.spyOn(spaceApi, 'getSeatShowcase').mockResolvedValue(aliceShowcase)
  vi.spyOn(spaceApi, 'recordActivity').mockResolvedValue(undefined)
  vi.spyOn(assistantApi, 'access').mockResolvedValue({
    userId: 'user-me',
    status: 'approved',
    version: 1,
  })

  vi.mocked(api.getBootstrap).mockResolvedValue(testBootstrap)
  vi.mocked(api.restoreSession).mockResolvedValue(testSession)
  vi.mocked(host.getHostState).mockResolvedValue(testHost)
  vi.mocked(api.getPortalBootstrap).mockResolvedValue({
    principal: testSession.user,
    applications: [],
    favorites: [],
    recent: [],
    categories: [],
    security: {
      principal: testSession.user,
      mfaEnabled: false,
      linkedSources: [],
      activeSession: 1,
    },
  })
  vi.mocked(api.getPortalColleagueApps).mockResolvedValue(colleagueCatalog)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  container?.remove()
  vi.restoreAllMocks()
})

describe('B4a Office Space 2D & North-Star Loop (V08)', () => {
  it('completes the North-Star loop: Portal colleague card -> Locate Author -> 2F seat + showcase -> Ask Assistant & Return restores Portal filter', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    renderTree(
      <>
        <LocationEcho />
        <Routes>
          <Route element={<PortalPage />} path="/portal" />
          <Route element={<SpacePage />} path="/space" />
          <Route element={<div data-testid="assistant-landing">Assistant Ready</div>} path="/assistant" />
        </Routes>
      </>,
      ['/portal?tab=colleague_works&q=灰度'],
    )

    // 1. Portal renders colleague works; app WITH authorUserId shows "定位作者", app WITHOUT authorUserId does NOT
    await vi.waitFor(() => expect(container.textContent).toContain('灰度发布工具'))
    const locateButtons = Array.from(container.querySelectorAll('button')).filter((btn) =>
      btn.textContent?.includes('定位作者'),
    )
    expect(locateButtons.length).toBe(1)

    // 2. Click "定位作者" on Alice Lin's colleague work
    await act(async () => {
      locateButtons[0].click()
    })

    // 3. SpacePage switches to 2F, highlights Alice's seat, renders exact activity copy & showcase cards
    await vi.waitFor(() => expect(container.textContent).toContain('Alice Lin'))
    await vi.waitFor(() => expect(container.textContent).toContain('最近 5 分钟在 Soha 活跃'))
    await vi.waitFor(() => expect(container.textContent).toContain('网关灰度回滚经验'))
    expect(container.textContent).toContain('K8s 故障排查')
    expect(container.querySelector('[data-seat-id="seat-201"]')?.classList.contains('is-selected')).toBe(true)

    // 4. Click "返回 门户" restores exact original Portal URL with tab & search filter intact
    const returnBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('返回'),
    )
    expect(returnBtn).toBeTruthy()
    await act(async () => {
      returnBtn!.click()
    })
    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="location-echo"]')?.textContent).toBe(
        '/portal?tab=colleague_works&q=%E7%81%B0%E5%BA%A6',
      ),
    )

    // 5. Re-enter Space for Alice and click "问 TA 的助手" -> navigates to /assistant?mesh=find&query=Alice+Lin
    await vi.waitFor(() => expect(container.textContent).toContain('定位作者'))
    const locateAgain = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('定位作者'),
    )
    await act(async () => {
      locateAgain!.click()
    })
    await vi.waitFor(() => expect(container.textContent).toContain('问 TA 的助手'))
    const askBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('问 TA 的助手'),
    )
    await act(async () => {
      askBtn!.click()
    })
    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="location-echo"]')?.textContent).toContain(
        '/assistant?mesh=find&query=Alice',
      ),
    )
  })

  it('shows graceful unseated colleague fallback and preserves View Works / Ask Assistant actions', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 960, configurable: true })
    renderTree(
      <Routes>
        <Route element={<SpacePage />} path="/space" />
      </Routes>,
      ['/space?locateUserId=u-remote&name=Remote%20Colleague'],
    )

    await vi.waitFor(() => expect(document.body.textContent).toContain('暂未分配可见工位'))
    expect(document.body.textContent).toContain('Remote Colleague')
    expect(document.body.textContent).toContain('看 TA 的作品')
    await vi.waitFor(() => expect(document.body.textContent).toContain('问 TA 的助手'))
  })

  it('renders custom enterprise floor with generic coordinate grid when no HQ blueprint matches', async () => {
    renderTree(
      <Routes>
        <Route element={<SpacePage />} path="/space" />
      </Routes>,
      ['/space?floorId=custom-bj-5f'],
    )

    await vi.waitFor(() => expect(container.querySelector('[data-seat-id="seat-bj-1"]')).toBeTruthy())
    expect(container.querySelector('.space-canvas-card')?.getAttribute('data-blueprint')).toBe('generic')
    expect(container.textContent).toContain('22m × 14m')
  })

  it('shows Locate Requester in Inbox only when requesterId is present', async () => {
    const inboxItems: PortalInboxItem[] = [
      {
        id: 'inb-req-1',
        sourceId: 'src-1',
        category: 'delivery',
        subKind: 'release',
        title: '有申请人 ID 的审批',
        summary: '验证定位申请人按钮',
        status: 'pending',
        priority: 'high',
        canApprove: true,
        canReject: true,
        requiresReasonOnReject: false,
        targetPath: '/delivery/1',
        createdAt: '2026-12-11T09:00:00Z',
        requesterId: 'u-alice',
        requesterName: 'Alice Lin',
      },
      {
        id: 'inb-req-2',
        sourceId: 'src-2',
        category: 'delivery',
        subKind: 'release',
        title: '无申请人 ID 的审批',
        summary: '不应显示定位申请人按钮',
        status: 'pending',
        priority: 'normal',
        canApprove: true,
        canReject: true,
        requiresReasonOnReject: false,
        targetPath: '/delivery/2',
        createdAt: '2026-12-11T08:00:00Z',
        requesterName: '未知系统',
      },
    ]
    vi.mocked(api.listPortalInboxItems).mockResolvedValue({
      items: inboxItems,
      counts: {
        totalActionable: 2,
        submittedPending: 0,
        delivery: 2,
        appHosting: 0,
        networkAccess: 0,
        heya: 0,
        aiGateway: 0,
      },
      degradedSources: [],
    })

    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    renderTree(
      <Routes>
        <Route element={<InboxPage />} path="/inbox" />
      </Routes>,
      ['/inbox?id=inb-req-1'],
    )
    await vi.waitFor(() => expect(container.textContent).toContain('定位申请人'))

    const secondOption = container.querySelectorAll('[role="option"]')[1] as HTMLElement
    await act(async () => {
      secondOption.click()
    })
    await vi.waitFor(() => expect(container.textContent).toContain('无申请人 ID 的审批'))
    const locateRequesterBtns = Array.from(container.querySelectorAll('button')).filter((btn) =>
      btn.textContent?.includes('定位申请人'),
    )
    expect(locateRequesterBtns).toHaveLength(0)
  })

  it('supports Companion quick-find focusing the main window on the colleague seat', async () => {
    renderTree(
      <Routes>
        <Route element={<MeshCompanion />} path="/companion" />
      </Routes>,
      ['/companion'],
    )

    await vi.waitFor(() => expect(container.querySelector('input')).toBeTruthy())
    const input = container.querySelector('input') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      input.focus()
      setter?.call(input, 'Alice')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await vi.waitFor(() => expect(container.textContent).toContain('Alice Lin'))
    const resultBtn = container.querySelector('.companion-quick-result-btn') as HTMLButtonElement
    expect(resultBtn).toBeTruthy()
    await act(async () => {
      resultBtn.click()
    })
    expect(host.focusMainWindow).toHaveBeenCalledWith(
      '/space?locateUserId=u-alice&name=Alice%20Lin',
    )
  })
})
