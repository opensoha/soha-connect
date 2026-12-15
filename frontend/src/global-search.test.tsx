import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/api'
import { DesktopApp } from '@/app'
import { assistantApi } from '@/assistant-api'
import * as host from '@/native/host'
import { myAppsApi } from '@/portal/my-apps-api'
import { mfaApi } from '@/portal/mfa-api'
import { onboardingApi } from '@/portal/onboarding-api'
import { spaceApi } from '@/space/space-api'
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
    listSoftware: vi.fn(),
    updateHostTrayState: vi.fn().mockResolvedValue({ status: 'updated' }),
    getWindowState: vi.fn().mockResolvedValue({ maximized: false, customControls: false, platform: 'darwin' }),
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

const testHost: HostState = {
  serverUrl: 'https://soha.example.com',
  configurationSource: 'saved',
  managedByEnvironment: false,
  app: {
    name: 'Soha',
    version: '0.2.0',
    platform: 'darwin',
    arch: 'arm64',
    deviceId: 'dev-123',
    hostname: 'workstation-01',
    logDirectory: '/tmp/soha-logs',
    updateSupported: false,
  },
}

const testSession: Session = {
  accessToken: 'tok-search',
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
    host: testHost,
    connection: { status: 'online', serverUrl: 'https://soha.example.com' },
    session: testSession,
    bootstrap: testBootstrap,
    locale: 'zh_CN',
    themeMode: 'light',
    portalCardSize: 'standard',
  })
  vi.mocked(host.getHostState).mockResolvedValue(testHost)
  vi.mocked(host.checkServer).mockResolvedValue({ status: 'online', serverUrl: 'https://soha.example.com' })
  vi.mocked(host.getUpdateStatus).mockResolvedValue({ state: 'idle' } as never)
  vi.mocked(host.listSoftware).mockResolvedValue({
    items: [
      {
        id: 'sw-cursor',
        name: 'Cursor IDE',
        version: '1.2.0',
        category: '开发工具',
        publisher: 'Anysphere',
        description: 'AI Editor',
        size: 120 * 1024 * 1024,
      },
    ],
  })
  vi.mocked(api.getBootstrap).mockResolvedValue(testBootstrap)
  vi.mocked(api.restoreSession).mockResolvedValue(testSession)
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
    favorites: [],
    recent: [],
    security: {
      principal: { ...testSession.user, permissionKeys: ['identity.portal.view'] },
      mfaEnabled: false,
      linkedSources: [],
      activeSession: 1,
    },
  })
  vi.mocked(api.getPortalColleagueApps).mockResolvedValue({
    items: [],
    authors: [],
    myAppsCount: 0,
    total: 0,
  })
  vi.mocked(api.listPortalInboxItems).mockResolvedValue({
    items: [
      {
        id: 'inb-search-1',
        sourceId: 'src-1',
        category: 'delivery',
        subKind: 'release',
        title: '生产发布窗口审批',
        summary: '请确认发布时间窗',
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
    ],
    counts: {
      totalActionable: 1,
      submittedPending: 0,
      delivery: 1,
      appHosting: 0,
      networkAccess: 0,
      heya: 0,
      aiGateway: 0,
    },
    degradedSources: [],
  })
  vi.mocked(api.registerEndpointDevice).mockResolvedValue(undefined as never)
  vi.mocked(api.getNetworkAdmissionChoices).mockResolvedValue({ items: [] } as never)
  vi.spyOn(myAppsApi, 'listMyApps').mockResolvedValue({ items: [], total: 0 })
  vi.spyOn(onboardingApi, 'getChecklist').mockRejectedValue(new api.ApiError(404, 'not_found', 'Not found'))
  vi.spyOn(mfaApi, 'listCredentials').mockResolvedValue([])
  vi.spyOn(assistantApi, 'access').mockResolvedValue({
    userId: 'u-1',
    status: 'approved',
    version: 1,
  })
  vi.spyOn(assistantApi, 'chatSessions').mockResolvedValue([] as never)
  vi.spyOn(assistantApi, 'sessions').mockResolvedValue([] as never)
  vi.spyOn(spaceApi, 'listFloors').mockResolvedValue({
    floors: [{ id: 'hq-2f', name: '总部 2F', kind: 'office', version: 1 }],
    canManage: false,
    canViewMachineRoom: false,
  })
  vi.spyOn(spaceApi, 'getFloor').mockResolvedValue({
    item: {
      id: 'hq-2f',
      name: '总部 2F',
      kind: 'office',
      version: 1,
      widthMeters: 30,
      heightMeters: 20,
      placements: [
        {
          id: 'seat-201',
          seatCode: '2F-A08',
          label: '2F-A08',
          x: 10,
          y: 10,
          userId: 'u-alice',
          kind: 'seat',
        },
      ],
      people: [
        {
          userId: 'u-alice',
          displayName: 'Alice Lin',
          activity: 'active',
        },
      ],
    } as never,
  })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  container?.remove()
  vi.restoreAllMocks()
})

describe('Unified Feishu/Raycast Global Search Hub', () => {
  it('opens on Cmd+K with scoped tabs, switches sources via Tab, and surfaces Heya quick ask on colleague matches', async () => {
    renderDesktop(['/home'])
    await vi.waitFor(() => expect(container.querySelector('.rail-sidebar')).toBeTruthy())

    // 1. Open Global Search via Cmd+K
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))
    })
    const dialog = container.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog).toBeTruthy()

    const tabs = Array.from(dialog.querySelectorAll('[role="tab"]'))
    expect(tabs.length).toBeGreaterThanOrEqual(5)
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    expect(tabs[0].textContent).toContain('综合')

    // Wait for indexed colleague & inbox sources to hydrate
    await vi.waitFor(() => expect(dialog.textContent).toContain('Alice Lin'))

    // 2. Press Tab twice to move to "同事与工位" (All -> Apps -> People)
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    })
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    })
    const peopleTab = tabs.find((tab) => tab.textContent?.includes('同事与工位'))
    expect(peopleTab?.getAttribute('aria-selected')).toBe('true')
    expect(dialog.textContent).toContain('Alice Lin')
    expect(dialog.textContent).toContain('问 TA 的助手')

    // Close via Escape
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('opens contextual Cmd+F pre-scoped to Software on /software and navigates to open the Store Detail Drawer', async () => {
    renderDesktop(['/software'])
    await vi.waitFor(() => expect(container.textContent).toContain('Cursor IDE'))

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true }))
    })
    const dialog = container.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog).toBeTruthy()
    const softwareTab = Array.from(dialog.querySelectorAll('[role="tab"]')).find((tab) =>
      tab.textContent?.includes('软件'),
    )
    expect(softwareTab?.getAttribute('aria-selected')).toBe('true')

    const cursorBtn = Array.from(dialog.querySelectorAll('.command-palette-item')).find((btn) =>
      btn.textContent?.includes('Cursor IDE'),
    ) as HTMLButtonElement
    expect(cursorBtn).toBeTruthy()
    await act(async () => {
      cursorBtn.click()
    })

    // Selecting Cursor IDE navigates to /software?highlight=sw-cursor and opens the Store Detail Drawer
    await vi.waitFor(() => expect(document.body.textContent).toContain('软件详情'))
    expect(document.body.textContent).toContain('官方校验')
  })
})
