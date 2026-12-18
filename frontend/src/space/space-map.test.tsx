import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { Bootstrap, HostState, Session } from '@/types'
import { spaceApi, type SpaceMapFloor, type SpaceMapFloorListEnvelope } from './space-api'
import { SpacePage } from './space-page'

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
    permissionKeys: ['identity.portal.view'],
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

let container: HTMLDivElement
let root: Root | null = null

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
  vi.spyOn(spaceApi, 'recordActivity').mockResolvedValue(undefined)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  container?.remove()
  vi.restoreAllMocks()
})

describe('Office space', () => {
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

  it('shows the colleague and activity for a selected seat', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    renderTree(
      <Routes>
        <Route element={<SpacePage />} path="/space" />
      </Routes>,
      ['/space?floorId=hq-2f&seatId=seat-201'],
    )

    await vi.waitFor(() => expect(container.querySelector('[data-seat-id="seat-201"].is-selected')).toBeTruthy())
    const personPanel = container.querySelector('.space-person-dock')
    expect(personPanel?.textContent).toContain('Alice Lin')
    expect(personPanel?.textContent).toContain('最近 5 分钟在 Soha 活跃')
    expect(personPanel?.textContent).not.toContain('工位作品展示')
    expect(personPanel?.textContent).not.toContain('问 TA 的助手')
  })
})
