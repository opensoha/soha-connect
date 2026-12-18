import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App as AntdApp } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ManagedVPNPanel } from './vpn-panel'
import { useVPNNetworkEnvironment } from './vpn-network-environment'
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
    getNetworkAdmissionChoices: vi.fn(),
  }
})

vi.mock('@/native/host', async () => {
  const actual = await vi.importActual<typeof import('@/native/host')>('@/native/host')
  return {
    ...actual,
    getNetworkStatus: vi.fn(),
    getNetworkLinkStatus: vi.fn(),
    getAdmissionStatus: vi.fn(),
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

function EnvironmentProbe() {
  const environment = useVPNNetworkEnvironment('test', baseStatus.deviceId, true)
  return <output>{environment}</output>
}

function renderPanel(probeEnvironment = false) {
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
            {probeEnvironment && <EnvironmentProbe />}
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

function entranceOption(name: string) {
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent?.includes(name))
}

async function openAccessPoints() {
  const input = container.querySelector<HTMLInputElement>('[aria-label="接入点"]')
  expect(input?.getAttribute('aria-expanded')).toBe('false')
  await act(async () => {
    input!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  })
  await vi.waitFor(() => expect(input?.getAttribute('aria-expanded')).toBe('true'))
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
  vi.mocked(host.getNetworkLinkStatus).mockResolvedValue({ known: false, connected: false, dnsServers: [] })
  vi.mocked(host.getAdmissionStatus).mockResolvedValue({ supported: false, profiles: [], adapters: [] })
  vi.mocked(api.getNetworkAdmissionChoices).mockResolvedValue({ items: [], bootstrapNetworks: [] })
  vi.mocked(api.getVPNCurrentConnection).mockResolvedValue(null)
  vi.mocked(api.createVPNIntent).mockResolvedValue({
    intentId: 'intent-vpn-1',
    token: 'opaque-token',
    expiresAt: new Date(Date.now() + 120000).toISOString(),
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

describe('ManagedVPNPanel connection status and access point selection', () => {
  it('shows the server-selected fallback gateway and its latency on AUTO', async () => {
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([sampleProfile])
    vi.mocked(host.getNetworkStatus).mockResolvedValue({
      ...baseStatus,
      state: 'connected',
      sessionId: 'connected-after-failover',
      profileId: 'corp-vpn',
      selection: 'auto',
      selectionReason: 'auto_gateway_retry',
      gatewayId: 'gw-bj',
      recoveryPreviousGatewayId: 'gw-sh',
      probeMeasuredAt: new Date().toISOString(),
      probeResults: [
        { gatewayId: 'gw-sh', sentCount: 3, rttSamplesMs: [17, 18, 19] },
        { gatewayId: 'gw-bj', sentCount: 3, rttSamplesMs: [66, 68, 70] },
      ],
    })
    renderPanel()
    await vi.waitFor(() => {
      expect(container.textContent).toContain('首选节点不可用')
      expect(container.textContent).toContain('中断前网关上海网关')
      expect(container.querySelector('.vpn-entrance-select .vpn-entrance-latency')?.textContent).toBe('68 ms')
      expect(container.querySelector('.vpn-connection-server')?.textContent).toContain('北京网关')
    })
  })

  it.each([
    { age: 0, interfaceName: 'en0', label: 'enterprise' },
    { age: 121_000, interfaceName: 'en0', label: 'unknown' },
    { age: 0, interfaceName: 'en4', label: 'unknown' },
  ])('binds enterprise evidence to the active interface ($interfaceName, $age ms)', async ({ age, interfaceName, label }) => {
    vi.mocked(host.getNetworkLinkStatus).mockResolvedValue({ known: true, connected: true, medium: 'wired', interfaceName, dnsServers: [] })
    vi.mocked(host.getAdmissionStatus).mockResolvedValue({
      supported: true,
      validUntil: new Date(Date.now() + 60_000).toISOString(),
      profiles: [{ id: 'eligible-wired', siteId: 'site-1', state: 'installed', accessMedium: 'wired', adapterId: 'authorised-adapter', eapMethod: 'tls' }],
      adapters: [{ id: 'authorised-adapter', name: 'en0', medium: 'wired', macAddress: '02:00:00:00:00:01', enabled: true, linkUp: true }],
    })
    vi.mocked(api.getNetworkAdmissionChoices).mockResolvedValue({
      items: [{
        accessNetworkId: 'eligible-wired', siteId: 'site-1', siteName: 'Office', accessMedium: 'wired',
        accessProfile: 'full', authentication: 'radius_802_1x', policyVersion: 1,
        nasSession: { state: 'observed', lastReceivedAt: new Date(Date.now() - age).toISOString() },
      }],
      bootstrapNetworks: [],
    })
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([sampleProfile])
    renderPanel(true)
    await vi.waitFor(() => expect(host.getAdmissionStatus).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(container.querySelector('output')?.textContent).toBe(label))
  })

  it('shows an unrecognized open Wi-Fi as external without changing the authorized selection', async () => {
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([sampleProfile])
    vi.mocked(host.getNetworkLinkStatus).mockResolvedValue({
      known: true, connected: true, medium: 'wifi', openWifiSsid: 'Guest hotspot', ipAddress: '192.168.0.4', dnsServers: [],
    })
    renderPanel(true)
    await vi.waitFor(() => expect(container.querySelector('output')?.textContent).toBe('external'))
    const connectButton = container.querySelector<HTMLButtonElement>('button[aria-label="连接内网"]')
    await vi.waitFor(() => expect(connectButton?.disabled).toBe(false))
    await act(async () => connectButton?.click())
    await vi.waitFor(() => expect(api.createVPNIntent).toHaveBeenCalledExactlyOnceWith({
      deviceId: 'device-vpn-1', profileId: 'corp-vpn', selection: 'auto',
    }))
  })

  it('keeps access point selection collapsed initially and connects using the chosen manual gateway', async () => {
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
      expect(container.querySelector('.vpn-entrance-select')?.textContent).toContain('AUTO')
    })
    expect(container.textContent).not.toContain('当前网络环境')
    expect(container.querySelector('.vpn-connection-facts')).toBeNull()
    expect(host.getNetworkLinkStatus).not.toHaveBeenCalled()
    expect(entranceOption('上海网关')).toBeUndefined()
    await openAccessPoints()
    const shanghai = entranceOption('上海网关')
    expect(shanghai?.textContent).toContain('华东 · 电信')
    expect(shanghai?.querySelector('[data-bars="3"]')?.textContent).toContain('18 ms')
    expect(entranceOption('北京网关')?.querySelector('[data-bars="2"]')?.textContent).toContain('68 ms')
    expect(entranceOption('深圳灾备网关')?.textContent).toContain('不可用')
    expect(entranceOption('深圳灾备网关')?.getAttribute('aria-disabled')).toBe('true')
    await act(async () => entranceOption('北京网关')!.click())
    expect(container.querySelector('.vpn-entrance-select')?.textContent).toContain('北京网关')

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

  it.each([
    { age: 0, bars: '1', label: '140 ms' },
    { age: 65_000, bars: '0', label: '已过期' },
  ])('uses fresh latency only for signal strength ($label)', async ({ age, bars, label }) => {
    vi.mocked(host.getNetworkStatus).mockResolvedValue({
      ...baseStatus, probeMeasuredAt: new Date(Date.now() - age).toISOString(),
      probeResults: [{ gatewayId: 'gw-sh', sentCount: 3, rttSamplesMs: [141, 139, 140] }],
    })
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([sampleProfile])
    renderPanel()
    await vi.waitFor(() => expect(container.querySelector('.vpn-entrance-select')).toBeTruthy())
    await openAccessPoints()
    expect(entranceOption('上海网关')?.querySelector(`[data-bars="${bars}"]`)?.textContent).toBe(label)
  })

  it('disables manual candidates and shows policy hint when allowManualSelection is false', async () => {
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([
      { ...sampleProfile, allowManualSelection: false },
    ])

    renderPanel()
    await vi.waitFor(() => {
      expect(container.textContent).toContain('当前组织策略仅允许自动选择接入点')
    })

    await openAccessPoints()
    expect(entranceOption('自动选择')?.getAttribute('aria-selected')).toBe('true')
    expect(entranceOption('上海网关')?.getAttribute('aria-disabled')).toBe('true')
    await act(async () => entranceOption('上海网关')!.click())
    expect(container.querySelector('.vpn-entrance-select')?.textContent).toContain('AUTO')
  })

  it('highlights the active gateway and supports switching with cancel reset', async () => {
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
      expect(container.querySelector('.vpn-connection-server')?.textContent).toContain('上海网关')
    })
    await openAccessPoints()
    expect(entranceOption('上海网关')?.textContent).toContain('当前连接')
    await act(async () => entranceOption('北京网关')!.click())
    expect(container.querySelector('.vpn-connection-server')?.textContent).toContain('上海网关')
    expect(container.querySelector('.vpn-entrance-select')?.textContent).toContain('北京网关')
    await act(async () => findButton('取消变更')!.click())
    expect(container.querySelector('.vpn-entrance-select')?.textContent).toContain('AUTO')
    expect(findButton('取消变更')).toBeUndefined()
    expect(host.disconnectNetwork).not.toHaveBeenCalled()
    await openAccessPoints()
    await act(async () => entranceOption('北京网关')!.click())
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

  it('shows a single waiting state when no VPN profiles are available', async () => {
    vi.mocked(api.getVPNConnectionOptions).mockResolvedValue([])
    renderPanel()
    await vi.waitFor(() => expect(container.textContent).toContain('等待组织连接配置'))
    expect(container.querySelector('.vpn-connection-facts, details')).toBeNull()
    expect(container.querySelector('.vpn-panel input')).toBeNull()
    expect(container.querySelector('.vpn-panel .ant-segmented')).toBeNull()
  })
})
