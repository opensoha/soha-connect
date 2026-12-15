import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ManagedVPNPanel } from './vpn-panel'
import { useAppStore } from './store'
import * as api from '@/api'
import * as host from '@/native/host'
import type { HostState, Session } from '@/types'

type VPNProfileOption = Awaited<ReturnType<typeof api.getVPNConnectionOptions>>[number]

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api')
  return {
    ...actual,
    getVPNConnectionOptions: vi.fn(),
    getVPNCurrentConnection: vi.fn(),
    createVPNIntent: vi.fn(),
  }
})

vi.mock('@/native/host', async () => {
  const actual = await vi.importActual<typeof import('@/native/host')>('@/native/host')
  return {
    ...actual,
    getNetworkStatus: vi.fn(),
    connectNetwork: vi.fn(),
    disconnectNetwork: vi.fn(),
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
    deviceId: 'device-vpn-1',
    logDirectory: '/tmp/soha-logs',
    updateSupported: false,
  },
}

const testSession: Session = {
  accessToken: 'tok-vpn',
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

const baseStatus = {
  state: 'disconnected' as const,
  runtimeId: 'endpoint-1',
  deviceId: 'device-vpn-1',
  configurationVersion: 0,
  policyVersion: 0,
  uptimeSeconds: 10,
}

const sampleProfile: VPNProfileOption = {
  profileId: 'corp-vpn',
  profileRevision: 1,
  name: '企业全网接入',
  siteId: 'site-1',
  networkSpaceId: 'space-1',
  mode: 'external_vpn_ztna',
  allowManualSelection: true,
  selectionPolicyId: 'policy-1',
  selectionPolicyRevision: 1,
  selectionStrategy: 'latency',
  available: true,
  reasonCode: '',
  candidates: [
    {
      gatewayId: 'gw-sh',
      name: '上海网关',
      region: '华东',
      providerCode: 'ctcc',
      providerName: '电信',
      available: true,
      reasonCode: '',
      priority: 100,
    },
    {
      gatewayId: 'gw-bj',
      name: '北京网关',
      region: '华北',
      providerCode: 'cucc',
      providerName: '联通',
      available: true,
      reasonCode: '',
      priority: 90,
    },
    {
      gatewayId: 'gw-offline',
      name: '深圳灾备网关',
      region: '华南',
      providerCode: 'cmcc',
      providerName: '移动',
      available: false,
      reasonCode: 'gateway_offline',
      priority: 50,
    },
  ],
}

let container: HTMLDivElement
let root: Root | null = null

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  root = createRoot(container)
  act(() => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <AntdApp>
          <section className="vpn-panel">
            <ManagedVPNPanel />
          </section>
        </AntdApp>
      </QueryClientProvider>,
    )
  })
}

function findButton(label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (btn) => btn.textContent?.trim() === label,
  )
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  useAppStore.setState({
    host: testHost,
    session: testSession,
    locale: 'zh_CN',
    connection: { status: 'online', serverUrl: testHost.serverUrl },
  })
  vi.clearAllMocks()
  vi.mocked(host.getNetworkStatus).mockResolvedValue(baseStatus)
  vi.mocked(api.getVPNCurrentConnection).mockResolvedValue(null)
  vi.mocked(api.createVPNIntent).mockResolvedValue({
    intentId: 'intent-vpn-1',
    token: 'opaque-token',
    expiresAt: '2026-12-13T00:00:00Z',
  })
  vi.mocked(host.disconnectNetwork).mockResolvedValue(baseStatus)
  vi.mocked(host.connectNetwork).mockResolvedValue({
    ...baseStatus,
    state: 'connected',
    sessionId: 'sess-1',
    profileId: 'corp-vpn',
    gatewayId: 'gw-bj',
    selection: 'manual',
    tunnelIP: '10.8.0.12',
  })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  container.remove()
})

describe('ManagedVPNPanel inline multi-access-point workbench', () => {
  it('renders AUTO and multi-gateway latencies inline and connects using selected manual gateway', async () => {
    vi.mocked(host.getNetworkStatus).mockResolvedValue({
      ...baseStatus,
      probeMeasuredAt: new Date().toISOString(),
      probeResults: [
        { gatewayId: 'gw-sh', sentCount: 3, rttSamplesMs: [18, 19, 17] },
        { gatewayId: 'gw-bj', sentCount: 3, rttSamplesMs: [68, 70, 66] },
      ],
    })
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([sampleProfile])

    renderPanel()
    await vi.waitFor(() => {
      expect(container.querySelector('.vpn-access-points-card')).toBeTruthy()
      expect(container.textContent).toContain('上海网关')
    })

    expect(document.querySelector('.ant-modal')).toBeNull()
    expect(container.textContent).toContain('3 个接入点')
    expect(container.textContent).toContain('18 ms')
    expect(container.textContent).toContain('68 ms')
    expect(container.textContent).toContain('华东 · 电信')
    expect(container.textContent).toContain('不可用')

    const offlineRadio = container.querySelector<HTMLInputElement>('input[value="gw-offline"]')
    expect(offlineRadio?.disabled).toBe(true)

    const bjRadio = container.querySelector<HTMLInputElement>('input[value="gw-bj"]')
    expect(bjRadio).toBeTruthy()
    await act(async () => {
      bjRadio!.click()
    })
    await vi.waitFor(() => expect(bjRadio!.checked).toBe(true))

    const connectBtn = container.querySelector<HTMLButtonElement>('button[aria-label="连接内网"]')
    expect(connectBtn).toBeTruthy()
    await act(async () => {
      connectBtn!.click()
    })

    await vi.waitFor(() =>
      expect(api.createVPNIntent).toHaveBeenCalledWith({
        deviceId: 'device-vpn-1',
        profileId: 'corp-vpn',
        selection: 'manual',
        gatewayId: 'gw-bj',
      }),
    )
  })

  it('disables manual candidate cards and shows policy hint when allowManualSelection is false', async () => {
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([
      { ...sampleProfile, allowManualSelection: false },
    ])

    renderPanel()
    await vi.waitFor(() => {
      expect(container.textContent).toContain('当前组织策略仅允许自动选择接入点')
    })

    const autoRadio = container.querySelector<HTMLInputElement>('input[value="auto"]')
    const shRadio = container.querySelector<HTMLInputElement>('input[value="gw-sh"]')
    expect(autoRadio?.disabled).toBe(false)
    expect(autoRadio?.checked).toBe(true)
    expect(shRadio?.disabled).toBe(true)
  })

  it('highlights the active gateway badge and supports inline switching with cancel reset', async () => {
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([sampleProfile])
    vi.mocked(host.getNetworkStatus).mockResolvedValue({
      ...baseStatus,
      state: 'connected',
      sessionId: 'sess-live',
      profileId: 'corp-vpn',
      gatewayId: 'gw-sh',
      selection: 'auto',
      tunnelIP: '10.8.0.5',
      probeMeasuredAt: new Date().toISOString(),
      probeResults: [
        { gatewayId: 'gw-sh', sentCount: 1, rttSamplesMs: [21] },
        { gatewayId: 'gw-bj', sentCount: 1, rttSamplesMs: [55] },
      ],
    })

    renderPanel()
    await vi.waitFor(() => {
      expect(container.textContent).toContain('当前连接 · 上海网关')
      expect(container.querySelector('.vpn-entrance-card.is-live')?.textContent).toContain('上海网关')
    })

    const bjRadio = container.querySelector<HTMLInputElement>('input[value="gw-bj"]')
    expect(bjRadio).toBeTruthy()
    await act(async () => {
      bjRadio!.click()
    })
    await vi.waitFor(() => expect(findButton('取消变更')).toBeTruthy())

    await act(async () => {
      findButton('取消变更')!.click()
    })
    await vi.waitFor(() => {
      expect(container.querySelector<HTMLInputElement>('input[value="auto"]')?.checked).toBe(true)
      expect(findButton('取消变更')).toBeUndefined()
    })

    await act(async () => {
      bjRadio!.click()
    })
    await vi.waitFor(() => expect(findButton('确认切换')).toBeTruthy())
    await act(async () => {
      findButton('确认切换')!.click()
    })

    await vi.waitFor(() => {
      expect(host.disconnectNetwork).toHaveBeenCalledOnce()
      expect(api.createVPNIntent).toHaveBeenCalledWith({
        deviceId: 'device-vpn-1',
        profileId: 'corp-vpn',
        selection: 'manual',
        gatewayId: 'gw-bj',
      })
    })
  })

  it('renders an input-free skeleton card when no VPN profiles are available', async () => {
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([])

    renderPanel()
    await vi.waitFor(() => {
      expect(container.querySelector('.vpn-access-points-empty')).toBeTruthy()
      expect(container.textContent).toContain('暂无可用接入点')
    })
    expect(container.querySelector('.vpn-panel input')).toBeNull()
    expect(container.querySelector('.vpn-panel .ant-segmented')).toBeNull()
  })
})
